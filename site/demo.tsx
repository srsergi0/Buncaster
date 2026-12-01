import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SignalDisplay, visualPresets, type VisualPreset } from "../src/web/SignalDisplay";

const streamUrl = "https://radio-bloom.taptapp.xyz/radiobloom";
const listeningLevel = .34;
type PlaybackState = "idle" | "connecting" | "playing" | "error";
type AudioGraph = { context: AudioContext; volume: GainNode };

function PreviewConsole() {
  const [preset, setPreset] = useState<VisualPreset>("pulse");
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [state, setState] = useState<PlaybackState>("idle");
  const audio = useRef<HTMLAudioElement>(null);
  const graph = useRef<AudioGraph | null>(null);
  const attempt = useRef(0);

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
        const volume = context.createGain();
        meter.fftSize = 2048;
        meter.smoothingTimeConstant = .35;
        player.volume = 1;
        context.createMediaElementSource(player).connect(meter).connect(volume).connect(context.destination);
        graph.current = { context, volume };
        setAnalyser(meter);
      }
      const playback = graph.current;
      if (playback) {
        const now = playback.context.currentTime;
        playback.volume.gain.cancelScheduledValues(now);
        playback.volume.gain.setValueAtTime(0, now);
      } else player.volume = listeningLevel;
      player.src = streamUrl;
      const ready = Promise.all([playback?.context.resume(), player.play()]);
      await Promise.race([ready, new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error("Tiempo de conexión agotado")), 18_000);
      })]);
      if (id !== attempt.current) return;
      if (playback) {
        playback.volume.gain.linearRampToValueAtTime(listeningLevel, playback.context.currentTime + .55);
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
