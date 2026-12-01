import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SignalDisplay, visualPresets, type VisualPreset } from "../src/web/SignalDisplay";

const streamUrl = "https://radio-bloom.taptapp.xyz/radiobloom";
const defaultVolume = 34;
type PlaybackState = "idle" | "connecting" | "playing" | "error";
type AudioGraph = { context: AudioContext; volume: GainNode };

function SpeakerIcon({ level }: { level: number }) {
  return (
    <svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3.5 8h3l4-3.5v11l-4-3.5h-3z" fill="currentColor" stroke="none" />
      {level === 0 ? (
        <path d="M13 7.5l4 5m0-5l-4 5" />
      ) : level < 55 ? (
        <path d="M13.3 7.5a3.6 3.6 0 0 1 0 5" />
      ) : (
        <>
          <path d="M13.2 7.7a3.4 3.4 0 0 1 0 4.6" />
          <path d="M15.4 5.5a6.5 6.5 0 0 1 0 9" />
        </>
      )}
    </svg>
  );
}

function PreviewConsole() {
  const [preset, setPreset] = useState<VisualPreset>("pulse");
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [state, setState] = useState<PlaybackState>("idle");
  const [volume, setVolume] = useState(defaultVolume);
  const audio = useRef<HTMLAudioElement>(null);
  const graph = useRef<AudioGraph | null>(null);
  const volumeRef = useRef(defaultVolume);
  const lastNonZeroVolume = useRef(defaultVolume);
  const attempt = useRef(0);

  function applyGain(percent: number) {
    const gain = Math.min(1, Math.max(0, percent / 100));
    const playback = graph.current;
    if (playback) {
      const now = playback.context.currentTime;
      playback.volume.gain.cancelScheduledValues(now);
      playback.volume.gain.setTargetAtTime(gain, now, 0.025);
    } else if (audio.current) {
      audio.current.volume = gain;
    }
  }

  function changeVolume(next: number) {
    const clamped = Math.min(100, Math.max(0, Math.round(next)));
    volumeRef.current = clamped;
    if (clamped > 0) lastNonZeroVolume.current = clamped;
    setVolume(clamped);
    applyGain(clamped);
  }

  function toggleMute() {
    changeVolume(volumeRef.current === 0 ? lastNonZeroVolume.current || defaultVolume : 0);
  }

  function disconnect() {
    ++attempt.current;
    if (audio.current) {
      audio.current.pause();
      audio.current.removeAttribute("src");
      audio.current.load();
    }
  }

  function streamEnded() {
    if (!audio.current?.hasAttribute("src")) return;
    disconnect();
    setState("error");
  }

  useEffect(() => {
    const player = audio.current;
    return () => {
      ++attempt.current;
      player?.pause();
      player?.removeAttribute("src");
      player?.load();
      void graph.current?.context.close();
    };
  }, []);

  async function toggle() {
    if (state === "connecting" || state === "playing") {
      disconnect();
      setState("idle");
      return;
    }
    const player = audio.current;
    if (!player) return;
    const id = ++attempt.current;
    setState("connecting");
    let timer: number | undefined;
    try {
      if (!graph.current && typeof AudioContext !== "undefined") {
        const context = new AudioContext();
        const meter = context.createAnalyser();
        const volumeNode = context.createGain();
        meter.fftSize = 2048;
        meter.smoothingTimeConstant = .56;
        player.volume = 1;
        context.createMediaElementSource(player).connect(meter).connect(volumeNode).connect(context.destination);
        graph.current = { context, volume: volumeNode };
        setAnalyser(meter);
      }
      const playback = graph.current;
      const targetGain = volumeRef.current / 100;
      if (playback) {
        const now = playback.context.currentTime;
        playback.volume.gain.cancelScheduledValues(now);
        playback.volume.gain.setValueAtTime(0, now);
      } else player.volume = targetGain;
      player.src = streamUrl;
      const ready = Promise.all([playback?.context.resume(), player.play()]);
      await Promise.race([ready, new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("Tiempo de conexión agotado")), 18_000);
      })]);
      if (id !== attempt.current) return;
      if (playback) {
        const now = playback.context.currentTime;
        playback.volume.gain.cancelScheduledValues(now);
        playback.volume.gain.linearRampToValueAtTime(volumeRef.current / 100, now + .55);
      }
      setState("playing");
    } catch {
      if (id === attempt.current) {
        disconnect();
        setState("error");
      }
    } finally {
      clearTimeout(timer);
    }
  }

  const listening = state === "playing";
  const text = state === "error" ? "Radio Bloom no está disponible"
    : state === "connecting" ? "Conectando con Radio Bloom"
    : listening ? "Radio Bloom · En directo" : "Radio Bloom";
  return <>
    <audio ref={audio} crossOrigin="anonymous" preload="none" onError={streamEnded} onEnded={streamEnded} />
    <div className="demo-scope">
      <SignalDisplay analyser={analyser} listening={listening} preset={preset} />
      <span className="scope-tag left">RADIO</span><span className="scope-tag right">OPUS</span>
      <span className="scope-tag bottom" role="status">{text}</span>
    </div>
    <div className="demo-tools">
      <button className="demo-play" type="button" aria-pressed={listening} onClick={() => void toggle()}>{state === "connecting" ? "Cancelar conexión" : listening ? "Detener radio" : "Probar señal"}</button>
      <div className="demo-volume">
        <button
          className="demo-mute"
          type="button"
          onClick={toggleMute}
          aria-label={volume === 0 ? "Activar sonido" : "Silenciar"}
          aria-pressed={volume === 0}
        >
          <SpeakerIcon level={volume} />
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={volume}
          style={{ ["--vol" as string]: `${volume}%` }}
          onChange={event => changeVolume(Number(event.currentTarget.value))}
          aria-label="Volumen de la radio"
        />
        <span className="demo-volume-value" aria-hidden="true">{volume}%</span>
      </div>
      <div className="demo-presets" role="group" aria-label="Estilo de visualización">
        {(Object.keys(visualPresets) as VisualPreset[]).map(mode => <button key={mode} type="button" aria-pressed={mode === preset} onClick={() => setPreset(mode)}>{visualPresets[mode]}</button>)}
      </div>
    </div>
  </>;
}

createRoot(document.getElementById("demo")!).render(<PreviewConsole />);

document.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach(button => {
  button.addEventListener("click", async () => {
    const code = document.getElementById(button.dataset.copy!);
    const status = document.getElementById("copy-status")!;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      status.textContent = "Comando copiado.";
    } catch {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      status.textContent = "Selecciona y copia el comando desde el bloque de código.";
    }
  });
});
