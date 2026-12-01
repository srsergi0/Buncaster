import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SignalDisplay, visualPresets, type VisualPreset } from "./SignalDisplay";

type Track = { display?: string; title?: string; artist?: string; elapsed?: number; duration?: number; progress?: number };
type Status = {
  broadcasting: boolean; sourceConnected: boolean; fallbackActive: boolean; nowPlaying?: Track;
  listeners: number; listenersMp3: number; listenersOpus: number; uptimeSeconds: number;
  detectedSampleRate?: number; fallbackBitrateKbps: number; opusTierEnabled: boolean; opusTierBitrateKbps: number;
  ports?: { dashboard: number; output: number; srt: number };
  engine?: { latency?: { prebufferSecondsOpus?: number } };
};
type Health = { status: string; fallback?: { queue: string[] }; memory?: { rss: number } };
type AudioFormat = "mp3" | "opus";
const audioTypes = /\.(mp3|flac|wav|m4a|aac|ogg|opus)$/i;

function clock(seconds?: number) {
  const whole = Math.max(0, Math.floor(seconds ?? 0));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function Dashboard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [format, setFormat] = useState<AudioFormat>("opus");
  const [listening, setListening] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [volume, setVolume] = useState(70);
  const [preset, setPreset] = useState<VisualPreset>("pulse");
  const [working, setWorking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [key, setKey] = useState("");
  const [songPath, setSongPath] = useState("");
  const [folderPath, setFolderPath] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const audioContext = useRef<AudioContext | null>(null);
  const monitorGain = useRef<GainNode | null>(null);
  const monitorAttempt = useRef(0);
  const tracksInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const busy = useRef(false);

  async function refresh() {
    const id = ++requestId.current;
    try {
      const [statusResponse, healthResponse] = await Promise.all([fetch("/status"), fetch("/health")]);
      if (!statusResponse.ok || !healthResponse.ok) throw new Error("Offline");
      const [nextStatus, nextHealth] = await Promise.all([statusResponse.json(), healthResponse.json()]);
      if (id === requestId.current) {
        setStatus(nextStatus);
        setHealth(nextHealth);
        setOnline(true);
      }
    } catch {
      if (id === requestId.current) setOnline(false);
    }
  }

  useEffect(() => {
    void refresh();
    const interval = setInterval(refresh, 1600);
    return () => {
      clearInterval(interval);
      ++requestId.current;
      ++monitorAttempt.current;
      void audioContext.current?.close();
    };
  }, []);

  const live = online && status?.broadcasting;
  const fallback = online && status?.fallbackActive;
  const queue = health?.fallback?.queue ?? [];
  const track = status?.nowPlaying;
  const mode = online === null ? "Conectando" : !online ? "Sin conexión" : live ? "En directo" : fallback ? "Música de respaldo" : "En espera";
  const srtPort = status?.ports?.srt ?? 1936;
  const selectedFormat = status?.opusTierEnabled === false ? "mp3" : format;

  function streamUrl(codec: AudioFormat) {
    const ports = status?.ports;
    if (!ports || ports.dashboard === ports.output) return "/" + codec;
    const url = new URL("/" + codec, location.href);
    url.port = String(ports.output);
    return url.href;
  }

  async function play(codec: AudioFormat = selectedFormat) {
    const player = audio.current;
    if (!player) return;
    const attempt = ++monitorAttempt.current;
    setConnecting(true);
    try {
      if (!audioContext.current && typeof AudioContext !== "undefined") {
        const context = new AudioContext();
        audioContext.current = context;
        const meter = context.createAnalyser();
        meter.fftSize = 2048;
        meter.smoothingTimeConstant = .56;
        const gain = context.createGain();
        gain.gain.value = volume / 100;
        player.volume = 1;
        context.createMediaElementSource(player).connect(meter).connect(gain).connect(context.destination);
        monitorGain.current = gain;
        setAnalyser(meter);
      }
      await audioContext.current?.resume();
      if (attempt !== monitorAttempt.current) return;
      if (player.dataset.format !== codec || !player.getAttribute("src")) {
        player.dataset.format = codec;
        player.src = streamUrl(codec);
      }
      if (monitorGain.current) monitorGain.current.gain.value = volume / 100;
      else player.volume = volume / 100;
      await player.play();
      if (attempt === monitorAttempt.current) setListening(true);
    } catch {
      if (attempt !== monitorAttempt.current) return;
      setListening(false);
      setNotice({ text: "No se pudo abrir el monitor de audio.", error: true });
    } finally {
      if (attempt === monitorAttempt.current) setConnecting(false);
    }
  }

  function listen() {
    if (listening || connecting) {
      ++monitorAttempt.current;
      audio.current?.pause();
      setListening(false);
      setConnecting(false);
    } else void play();
  }

  function changeVolume(value: number) {
    setVolume(value);
    if (monitorGain.current && audioContext.current) {
      monitorGain.current.gain.setTargetAtTime(value / 100, audioContext.current.currentTime, .025);
    } else if (audio.current) {
      audio.current.volume = value / 100;
    }
  }

  function selectFormat(codec: AudioFormat) {
    setFormat(codec);
    if ((listening || connecting) && codec !== selectedFormat) void play(codec);
  }

  async function action(path: string, body?: FormData | object) {
    if (busy.current) return false;
    busy.current = true;
    setWorking(true);
    setNotice(null);
    try {
      const headers = new Headers();
      if (key.trim()) headers.set("Authorization", "Bearer " + key.trim());
      if (body && !(body instanceof FormData)) headers.set("Content-Type", "application/json");
      const response = await fetch(path, { method: "POST", headers, body: body instanceof FormData ? body : body && JSON.stringify(body) });
      if (response.status === 401) throw new Error("Introduce la clave de transmisión en «Acceso al servidor».");
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.ok === false || result.success === false) throw new Error(result.message || "El servidor rechazó la operación.");
      const count = Number(result.count);
      setNotice({ text: count > 0
        ? (path.endsWith("/fallback") ? "Biblioteca de respaldo cargada: " : "Archivos enviados a la cola: ") + count
        : path.endsWith("/skip") ? "Pista omitida." : "Cambios guardados." });
      await refresh();
      return true;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "No se pudo contactar al servidor.", error: true });
      return false;
    } finally {
      setWorking(false);
      busy.current = false;
    }
  }

  function upload(files: FileList | null, target: "queue" | "fallback") {
    if (!files?.length) return;
    const accepted = Array.from(files).filter(file => audioTypes.test(file.name) && file.size > 0);
    if (!accepted.length) { setNotice({ text: "No hay archivos de audio compatibles.", error: true }); return; }
    if (accepted.length > 250 || accepted.reduce((sum, file) => sum + file.size, 0) > 100 * 1024 * 1024) {
      setNotice({ text: "Cada carga admite hasta 250 archivos y 100 MB.", error: true });
      return;
    }
    const data = new FormData();
    accepted.forEach(file => data.append("files", file));
    void action("/api/upload/" + target, data);
  }

  return (
    <div className="shell">
      <header className="topbar">
        <a className="wordmark" href="#consola" aria-label="Buncaster, inicio"><span className="brand-mark"><i /><i /><i /></span>BUN<span>CASTER</span></a>
        <nav aria-label="Navegación de la consola"><a href="#consola">Consola</a><a href="#biblioteca">Biblioteca</a><a href="#sistema">Sistema</a></nav>
        <div className={"connection " + (live ? "is-live" : !online && online !== null ? "is-offline" : "")}><i />{mode}</div>
      </header>
      <main id="consola" className="rack">
        <div className="rack-title">
          <div><h1>Consola de emisión</h1><p>Control de audio y transmisión SRT</p></div>
          <div className="uptime"><span>TIEMPO EN LÍNEA</span><strong>{status ? clock(status.uptimeSeconds) : "—"}</strong></div>
        </div>
        <div className="rack-grid">
          <section className="panel analyzer" aria-labelledby="analyzer-title">
            <div className="module-head analyzer-head">
              <h2 id="analyzer-title"><span className="module-light" />Analizador de señal</h2>
              <div className="visual-modes" role="group" aria-label="Estilo de visualización">
                {(Object.keys(visualPresets) as VisualPreset[]).map(style => <button key={style} type="button" aria-pressed={preset === style} onClick={() => setPreset(style)}>{visualPresets[style]}</button>)}
              </div>
            </div>
            <div className="scope">
              <SignalDisplay analyser={analyser} listening={listening} preset={preset} />
              <div className="scope-label scope-top"><span>ENTRADA SRT</span><strong>{live ? "En directo" : status?.sourceConnected ? "Escuchando" : "En espera"}</strong></div>
              <div className="scope-label scope-left"><span>SALIDA MP3</span><strong>{status?.fallbackBitrateKbps ?? 320} kbps</strong></div>
              <div className="scope-label scope-right"><span>SALIDA OPUS</span><strong>{status?.opusTierEnabled === false ? "Inactiva" : (status?.opusTierBitrateKbps ?? 96) + " kbps"}</strong></div>
              <div className="scope-label scope-bottom"><span>BUFFER OPUS</span><strong>{status?.engine?.latency?.prebufferSecondsOpus ?? "—"} s</strong></div>
              <small className="scope-mode">{connecting ? "Conectando monitor" : listening && analyser ? "Reactivo a la señal" : "Animación en espera"}</small>
            </div>
            <div className="transport">
              <audio ref={audio} crossOrigin="anonymous" preload="none" onPause={() => setListening(false)} onEnded={() => setListening(false)} onError={() => setListening(false)} />
              <button className={"play-button " + (listening || connecting ? "playing" : "")} type="button" onClick={listen} aria-label={connecting ? "Cancelar conexión del monitor" : listening ? "Pausar monitor" : "Escuchar monitor"} aria-pressed={listening || connecting}><i /></button>
              <div className="track"><span>EN REPRODUCCIÓN</span><strong title={track?.display}>{live ? "Entrada en directo" : fallback ? track?.title || track?.display || "Música de respaldo" : "Silencio"}</strong><small>{track?.artist || (live ? "OBS Studio" : "Señal de salida")}</small></div>
              <div className="timeline"><progress value={Math.max(0, Math.min(1, track?.progress ?? 0))} /><small>{clock(track?.elapsed)} <span>/</span> {clock(track?.duration)}</small></div>
              <label className="volume"><span>NIVEL</span><input type="range" min="0" max="100" value={volume} onChange={event => changeVolume(Number(event.currentTarget.value))} aria-label="Volumen del monitor" /></label>
            </div>
          </section>
          <aside className="side">
            <section className="panel bus" aria-labelledby="outputs-title">
              <div className="module-head"><h2 id="outputs-title"><span className="module-light" />Salidas</h2><span className="module-note">{status?.listeners ?? 0} oyentes</span></div>
              <div className="bus-list">
                {(["mp3", "opus"] as const).map(codec => {
                  const disabled = codec === "opus" && status?.opusTierEnabled === false;
                  return <div className={"bus-row " + (selectedFormat === codec ? "selected" : "")} key={codec}>
                    <button type="button" disabled={disabled} onClick={() => selectFormat(codec)} aria-pressed={selectedFormat === codec}><span className={"format-dot " + codec} /><b>{codec.toUpperCase()}</b><span>{disabled ? "Inactiva" : (codec === "mp3" ? status?.fallbackBitrateKbps ?? 320 : status?.opusTierBitrateKbps ?? 96) + " kbps"}</span></button>
                    {!disabled && <a href={streamUrl(codec)} target="_blank" rel="noreferrer" aria-label={"Abrir señal " + codec.toUpperCase()}>↗</a>}
                  </div>;
                })}
              </div>
            </section>
            <section className="panel library" id="biblioteca" aria-labelledby="library-title">
              <div className="module-head"><h2 id="library-title"><span className="module-light pink" />Biblioteca</h2></div>
              <div
                className={"drop-area " + (dragging ? "dragging" : "")}
                onDragOver={event => { event.preventDefault(); if (!working) setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={event => { event.preventDefault(); setDragging(false); upload(event.dataTransfer.files, "queue"); }}
              >
                <div className="upload-icon" aria-hidden="true">↑</div>
                <strong>Arrastra tus pistas</strong>
                <small>MP3, WAV, FLAC, AAC, M4A, OGG y Opus</small>
                <button className="pill primary" type="button" disabled={working} onClick={() => tracksInput.current?.click()}>{working ? "Procesando…" : "Elegir archivos"}</button>
                <input ref={tracksInput} type="file" multiple accept="audio/*,.mp3,.flac,.wav,.m4a,.aac,.ogg,.opus" hidden onChange={event => { upload(event.currentTarget.files, "queue"); event.currentTarget.value = ""; }} />
              </div>
              <button className="folder-button" type="button" disabled={working} onClick={() => folderInput.current?.click()}><span aria-hidden="true" className="folder-icon" /> Elegir carpeta de respaldo <span aria-hidden="true">↗</span></button>
              <input ref={folderInput} type="file" multiple {...{ webkitdirectory: "" }} hidden onChange={event => { upload(event.currentTarget.files, "fallback"); event.currentTarget.value = ""; }} />
              {notice && <p className={"notice " + (notice.error ? "error" : "")} role={notice.error ? "alert" : "status"}>{notice.text}</p>}
            </section>
          </aside>
        </div>
        <div className="bottom-grid">
          <section className="panel queue" aria-labelledby="queue-title">
            <div className="module-head"><h2 id="queue-title"><span className="module-light" />Cola de reproducción <span className="count">{queue.length}</span></h2><button className="pill subtle" disabled={working} type="button" onClick={() => void action("/api/skip")}>Omitir pista <span aria-hidden="true">⏭</span></button></div>
            {queue.length ? <ol className="queue-list">{queue.map((path, index) => <li key={path + index}><span>{path.split(/[/\\]/).pop()}</span><button type="button" disabled={working} aria-label={"Quitar " + path.split(/[/\\]/).pop()} onClick={() => void action("/api/queue/remove", { file: path })}>×</button></li>)}</ol> : <p className="queue-empty">Sin pistas pendientes</p>}
          </section>
          <section className="panel system" id="sistema" aria-labelledby="system-title">
            <div className="module-head"><h2 id="system-title"><span className="module-light" />Sistema</h2><span className="module-note">{health?.status === "ok" ? "Operativo" : health?.status === "degraded" ? "Degradado" : "—"}</span></div>
            <div className="system-info"><span>SRT / UDP {srtPort}</span><span>{health?.memory ? health.memory.rss + " MB RAM" : "—"}</span><a href="/health" target="_blank" rel="noreferrer">Estado ↗</a><a href="/metrics" target="_blank" rel="noreferrer">Métricas ↗</a></div>
            <details><summary>Acceso al servidor</summary>
              <p>En OBS, selecciona Servicio personalizado, usa la URL SRT que imprime Buncaster y deja vacía la clave de OBS.</p>
              <label>Clave de transmisión<input type="password" autoComplete="off" value={key} onChange={event => setKey(event.currentTarget.value)} /></label>
              <form onSubmit={event => { event.preventDefault(); if (songPath.trim()) void action("/api/queue/add", { file: songPath.trim() }).then(ok => { if (ok) setSongPath(""); }); }}>
                <label>Archivo en el servidor<input value={songPath} onChange={event => setSongPath(event.currentTarget.value)} /></label><button className="pill subtle" disabled={working}>Añadir</button>
              </form>
              <form onSubmit={event => { event.preventDefault(); if (folderPath.trim()) void action("/api/fallback", { folder: folderPath.trim() }); }}>
                <label>Carpeta en el servidor<input value={folderPath} onChange={event => setFolderPath(event.currentTarget.value)} /></label><button className="pill subtle" disabled={working}>Usar carpeta</button>
              </form>
              <div className="system-actions"><button className="pill subtle" type="button" disabled={working} onClick={() => void action("/api/fallback", { folder: "" })}>Quitar respaldo</button><button className="pill danger" type="button" disabled={working} onClick={() => { if (window.confirm("¿Detener Buncaster?")) void action("/api/stop"); }}>Detener emisión</button></div>
            </details>
          </section>
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Dashboard />);
