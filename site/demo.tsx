import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { SignalDisplay, visualPresets, type VisualPreset } from "../src/web/SignalDisplay";

type Preview = { context: AudioContext; interval: number };
const notes = [130.81, 196, 164.81, 261.63, 146.83, 220, 174.61, 293.66];

function PreviewConsole() {
  const [preset, setPreset] = useState<VisualPreset>("pulse");
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const preview = useRef<Preview | null>(null);

  function stop() {
    if (!preview.current) return;
    clearInterval(preview.current.interval);
    void preview.current.context.close();
    preview.current = null;
    setAnalyser(null);
  }

  useEffect(() => () => {
    if (preview.current) {
      clearInterval(preview.current.interval);
      void preview.current.context.close();
    }
  }, []);

  async function toggle() {
    if (preview.current) { stop(); return; }
    setPending(true);
    setError(false);
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      await context.resume();
      const meter = context.createAnalyser();
      meter.fftSize = 2048;
      meter.smoothingTimeConstant = .35;
      const volume = context.createGain();
      volume.gain.value = .20;
      meter.connect(volume).connect(context.destination);

      const voice = (at: number, frequency: number, peak: number, length: number, sweep?: number) => {
        const oscillator = context!.createOscillator();
        const envelope = context!.createGain();
        oscillator.type = sweep ? "sine" : "triangle";
        oscillator.frequency.setValueAtTime(frequency, at);
        if (sweep) oscillator.frequency.exponentialRampToValueAtTime(sweep, at + length * .7);
        envelope.gain.setValueAtTime(.001, at);
        envelope.gain.linearRampToValueAtTime(peak, at + .018);
        envelope.gain.exponentialRampToValueAtTime(.001, at + length);
        oscillator.connect(envelope).connect(meter);
        oscillator.start(at);
        oscillator.stop(at + length);
      };

      let beat = 0;
      let next = context.currentTime + .03;
      const schedule = () => {
        if (next < context!.currentTime) next = context!.currentTime + .025;
        while (next < context!.currentTime + .14) {
          const note = notes[beat % notes.length]!;
          if (beat % 2 === 0) voice(next, 121, .46, .19, 46);
          voice(next + .012, note, beat % 2 ? .13 : .20, .23);
          voice(next + .028, note * 4, .034, .125);
          next += .27;
          beat++;
        }
      };
      schedule();
      preview.current = { context, interval: window.setInterval(schedule, 70) };
      setAnalyser(meter);
    } catch {
      void context?.close();
      setError(true);
    } finally {
      setPending(false);
    }
  }

  return <>
    <div className="demo-scope">
      <SignalDisplay analyser={analyser} listening={!!analyser} preset={preset} />
      <span className="scope-tag left">MP3</span><span className="scope-tag right">OPUS</span>
      <span className="scope-tag bottom" role="status">{error ? "El navegador bloqueó el audio" : analyser ? "Señal de muestra activa" : "Señal de muestra"}</span>
    </div>
    <div className="demo-tools">
      <button className="demo-play" type="button" disabled={pending} aria-pressed={!!analyser} onClick={() => void toggle()}>{pending ? "Conectando…" : analyser ? "Detener muestra" : "Probar señal"}</button>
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
