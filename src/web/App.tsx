import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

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

function SignalDisplay({ analyser, listening }: { analyser: AnalyserNode | null; listening: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const bins = new Uint8Array(analyser?.frequencyBinCount ?? 0);
    let frame = 0;
    const draw = () => {
      const bounds = element.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const size = Math.min(bounds.width, bounds.height);
      if (!size) return;
      const width = Math.round(bounds.width * ratio), height = Math.round(bounds.height * ratio);
      if (element.width !== width || element.height !== height) {
        element.width = width;
        element.height = height;
      }
      context.setTransform(ratio, 0, 0, ratio, width / 2, height / 2);
      context.clearRect(-bounds.width / 2, -bounds.height / 2, bounds.width, bounds.height);
      const radius = size * .39;
      const base = context.createRadialGradient(0, 0, radius * .08, 0, 0, radius);
      base.addColorStop(0, "#282b31");
      base.addColorStop(1, "#202228");
      context.fillStyle = base;
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.fill();
      for (let ring = 1; ring <= 5; ring++) {
        context.beginPath();
        context.arc(0, 0, radius * ring / 5, 0, Math.PI * 2);
        context.strokeStyle = ring === 5 ? "#ffffff25" : "#ffffff18";
        context.lineWidth = 1;
        context.stroke();
      }
      const turn = Math.PI * 2;
      for (let tick = 0; tick < 60; tick++) {
        const angle = tick * turn / 60;
        const long = tick % 10 === 0;
        context.beginPath();
        context.moveTo(Math.cos(angle) * radius * (long ? .91 : .97), Math.sin(angle) * radius * (long ? .91 : .97));
        context.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
        context.strokeStyle = long ? "#ffffff45" : "#ffffff27";
        context.stroke();
        if (!long) continue;
        context.beginPath();
        context.moveTo(0, 0);
        context.lineTo(Math.cos(angle) * radius * .9, Math.sin(angle) * radius * .9);
        context.strokeStyle = "#ffffff15";
        context.stroke();
      }
      if (listening && analyser) analyser.getByteFrequencyData(bins);
      const points = Array.from({ length: 100 }, (_, i) => {
        const angle = i / 100 * turn;
        const signal = listening && bins.length ? bins[Math.floor((1 - Math.abs(Math.cos(angle / 2))) * (bins.length - 1))]! / 255 : 0;
        const profile = .63 + .12 * Math.sin(3 * angle + .9) + .085 * Math.sin(5 * angle - .8) + .07 * Math.cos(angle - 1.8);
        const distance = radius * (listening ? .31 + .36 * signal + .3 * (profile - .45) : profile);
        return [Math.cos(angle) * distance, Math.sin(angle) * distance] as const;
      });
      const tint = context.createLinearGradient(-radius, radius * .3, radius, -radius * .6);
      tint.addColorStop(0, "#61edec");
      tint.addColorStop(.44, "#55b9f1");
      tint.addColorStop(1, "#e587ae");
      context.beginPath();
      points.forEach((point, i) => {
        if (i === 0) context.moveTo(...point);
        else context.lineTo(...point);
      });
      context.closePath();
      context.fillStyle = "#3ebbd60b";
      context.fill();
      context.strokeStyle = tint;
      context.lineWidth = 2.4;
      context.shadowColor = "#50c8e16b";
      context.shadowBlur = 11;
      context.stroke();
      context.shadowBlur = 0;
      if (listening) frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(() => { if (!listening) draw(); });
    observer.observe(element);
    draw();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [analyser, listening]);
  return <div className="scope-graphic" aria-hidden="true">
    <canvas ref={canvas} />
    <div className="scope-center"><i /><i /><i /><i /><i /></div>
  </div>;
}

function Dashboard() {
  const [status, setStatus] = useState<Status | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [online, setOnline] = useState<boolean | null>(null);
  const [format, setFormat] = useState<AudioFormat>("opus");
  const [listening, setListening] = useState(false);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [volume, setVolume] = useState(70);
  const [working, setWorking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [key, setKey] = useState("");
  const [songPath, setSongPath] = useState("");
  const [folderPath, setFolderPath] = useState("");
  const audio = useRef<HTMLAudioElement>(null);
  const audioContext = useRef<AudioContext | null>(null);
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
    if (!audioContext.current && typeof AudioContext !== "undefined") {
      const context = new AudioContext();
      audioContext.current = context;
      const meter = context.createAnalyser();
      meter.fftSize = 512;
      context.createMediaElementSource(player).connect(meter);
      meter.connect(context.destination);
      setAnalyser(meter);
    }
    try {
      await audioContext.current?.resume();
      if (player.dataset.format !== codec || !player.getAttribute("src")) {
        player.dataset.format = codec;
        player.src = streamUrl(codec);
      }
      player.volume = volume / 100;
      await player.play();
      setListening(true);
    } catch {
      setListening(false);
      setNotice({ text: "No se pudo abrir el monitor de audio.", error: true });
    }
  }

  function listen() {
    if (listening) {
      audio.current?.pause();
      setListening(false);
    } else void play();
  }

  function selectFormat(codec: AudioFormat) {
    setFormat(codec);
    if (listening && codec !== selectedFormat) void play(codec);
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
            <div className="module-head"><h2 id="analyzer-title"><span className="module-light" />Analizador de señal</h2><span className="module-note">{listening ? "Monitor activo" : "Monitor en pausa"}</span></div>
            <div className="scope">
              <SignalDisplay analyser={analyser} listening={listening} />
              <div className="scope-label scope-top"><span>ENTRADA SRT</span><strong>{live ? "En directo" : status?.sourceConnected ? "Escuchando" : "En espera"}</strong></div>
              <div className="scope-label scope-left"><span>SALIDA MP3</span><strong>{status?.fallbackBitrateKbps ?? 320} kbps</strong></div>
              <div className="scope-label scope-right"><span>SALIDA OPUS</span><strong>{status?.opusTierEnabled === false ? "Inactiva" : (status?.opusTierBitrateKbps ?? 96) + " kbps"}</strong></div>
              <div className="scope-label scope-bottom"><span>BUFFER OPUS</span><strong>{status?.engine?.latency?.prebufferSecondsOpus ?? "—"} s</strong></div>
            </div>
            <div className="transport">
              <audio ref={audio} crossOrigin="anonymous" preload="none" onPause={() => setListening(false)} onEnded={() => setListening(false)} onError={() => setListening(false)} />
              <button className={"play-button " + (listening ? "playing" : "")} type="button" onClick={listen} aria-label={listening ? "Pausar monitor" : "Escuchar monitor"} aria-pressed={listening}><i /></button>
              <div className="track"><span>EN REPRODUCCIÓN</span><strong title={track?.display}>{live ? "Entrada en directo" : fallback ? track?.title || track?.display || "Música de respaldo" : "Silencio"}</strong><small>{track?.artist || (live ? "OBS Studio" : "Señal de salida")}</small></div>
              <div className="timeline"><progress value={Math.max(0, Math.min(1, track?.progress ?? 0))} /><small>{clock(track?.elapsed)} <span>/</span> {clock(track?.duration)}</small></div>
              <label className="volume"><span>NIVEL</span><input type="range" min="0" max="100" value={volume} onChange={event => { const next = Number(event.currentTarget.value); setVolume(next); if (audio.current) audio.current.volume = next / 100; }} aria-label="Volumen del monitor" /></label>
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
