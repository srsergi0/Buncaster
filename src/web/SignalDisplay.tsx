import React, { useEffect, useRef } from "react";

export const visualPresets = { pulse: "Pulso", orbit: "Órbita", prism: "Prisma" } as const;
export type VisualPreset = keyof typeof visualPresets;
type Energy = { bass: number; mids: number; highs: number; level: number; hit: number };

const turn = Math.PI * 2;
const clamp = (value: number) => Math.min(1, Math.max(0, value));

function band(bins: Float32Array, hzPerBin: number, low: number, high: number) {
  const start = Math.max(1, Math.ceil(low / hzPerBin));
  const end = Math.min(bins.length, Math.ceil(high / hzPerBin));
  let sum = 0;
  let peak = 0;
  for (let i = start; i < end; i++) {
    const strength = clamp((bins[i]! + 75) / 60);
    sum += strength;
    peak = Math.max(peak, strength);
  }
  return .55 * peak + .45 * sum / Math.max(1, end - start);
}

function sense(analyser: AnalyserNode, bins: Float32Array<ArrayBuffer>, samples: Float32Array<ArrayBuffer>) {
  analyser.getFloatFrequencyData(bins);
  analyser.getFloatTimeDomainData(samples);
  let squares = 0;
  for (const value of samples) squares += value * value;
  const rms = Math.sqrt(squares / samples.length);
  const gate = clamp((rms - .0015) * 68);
  const hzPerBin = analyser.context.sampleRate / analyser.fftSize;
  return {
    bass: gate * band(bins, hzPerBin, 40, 245),
    mids: gate * band(bins, hzPerBin, 245, 2500),
    highs: gate * band(bins, hzPerBin, 2500, 12_000),
    level: clamp(Math.pow(Math.max(0, rms - .002), .66) * 4),
  };
}

function smooth(current: number, target: number, seconds: number) {
  return current + (target - current) * (1 - Math.exp(-seconds * (target > current ? 23 : 4.8)));
}

function drawReticle(context: CanvasRenderingContext2D, radius: number) {
  const face = context.createRadialGradient(0, 0, radius * .1, 0, 0, radius);
  face.addColorStop(0, "#2a2d35");
  face.addColorStop(1, "#1b1e25");
  context.fillStyle = face;
  context.beginPath();
  context.arc(0, 0, radius, 0, turn);
  context.fill();
  context.lineWidth = 1;
  for (let ring = 1; ring <= 5; ring++) {
    context.beginPath();
    context.arc(0, 0, radius * ring / 5, 0, turn);
    context.strokeStyle = ring === 5 ? "#a8b5c23d" : "#a8b5c225";
    context.stroke();
  }
  for (let tick = 0; tick < 60; tick++) {
    const angle = tick * turn / 60;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const guide = tick % 10 === 0;
    context.beginPath();
    context.moveTo(x * (guide ? .88 : .97), y * (guide ? .88 : .97));
    context.lineTo(x, y);
    context.strokeStyle = guide ? "#b2bccd68" : "#b2bccd30";
    context.stroke();
    if (guide) {
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(x * .88, y * .88);
      context.strokeStyle = "#b2bccd22";
      context.stroke();
    }
  }
}

function trace(
  context: CanvasRenderingContext2D, preset: VisualPreset, phase: number, radius: number,
  energy: Energy, samples: Float32Array, layer: number,
) {
  const swell = .94 + .1 * energy.level + .16 * energy.bass + .16 * energy.hit;
  const waveDepth = .025 + .026 * energy.mids + .04 * energy.highs;
  const offset = phase - layer * (.12 + .2 * energy.level);
  const steps = 160;
  context.beginPath();
  for (let point = 0; point <= steps; point++) {
    const fraction = (point % steps) / steps;
    const angle = turn * fraction;
    const sample = samples[Math.floor(fraction * (samples.length - 1))] || 0;
    let x: number;
    let y: number;
    if (preset === "orbit") {
      const tilt = angle * 2 + offset * .65;
      const orbit = .52 + .07 * Math.sin(angle * 3 - offset * 1.8) + .06 * energy.hit + sample * waveDepth;
      const x0 = Math.cos(angle) * orbit;
      const y0 = Math.sin(tilt) * orbit * (.68 + .14 * energy.mids);
      const rotation = offset * .48;
      x = x0 * Math.cos(rotation) - y0 * Math.sin(rotation);
      y = x0 * Math.sin(rotation) + y0 * Math.cos(rotation);
    } else {
      const lobes = preset === "prism"
        ? .13 * Math.cos(4 * angle - offset * 1.15) + (.04 + .06 * energy.highs) * Math.cos(8 * angle + offset * 2.1)
        : .14 * Math.sin(3 * angle + offset * 1.5) + (.065 + .05 * energy.mids) * Math.sin(5 * angle - offset * 1.85);
      const distance = .54 + lobes + waveDepth * Math.sin(9 * angle + offset * 2.2) + sample * (.14 + energy.level * .15);
      const rotation = angle + offset * (preset === "prism" ? -.28 : .25);
      x = Math.cos(rotation) * distance;
      y = Math.sin(rotation) * distance;
    }
    const scale = radius * swell * (1 - layer * .038);
    if (point === 0) context.moveTo(x * scale, y * scale);
    else context.lineTo(x * scale, y * scale);
  }
  context.closePath();
}

export function SignalDisplay({ analyser, listening, preset }: {
  analyser: AnalyserNode | null; listening: boolean; preset: VisualPreset;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const energy = useRef<Energy>({ bass: 0, mids: 0, highs: 0, level: 0, hit: 0 });
  const phase = useRef(.3);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const reticle = document.createElement("canvas");
    const grid = reticle.getContext("2d");
    if (!grid) return;
    const bins = new Float32Array(analyser?.frequencyBinCount ?? 0);
    const samples = new Float32Array(analyser?.fftSize ?? 0);
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let size = 0;
    let pixels = 0;
    let ratio = 1;
    let last = 0;
    let frame = 0;

    const resize = () => {
      size = element.getBoundingClientRect().width;
      ratio = Math.min(devicePixelRatio || 1, 2);
      pixels = Math.round(size * ratio);
      if (!pixels) return;
      element.width = element.height = reticle.width = reticle.height = pixels;
      grid.setTransform(ratio, 0, 0, ratio, pixels / 2, pixels / 2);
      drawReticle(grid, size * .40);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();

    const render = (now: number) => {
      frame = requestAnimationFrame(render);
      const elapsed = last ? (now - last) / 1000 : 1 / 60;
      if (!pixels || (motion.matches && last && elapsed < .07)) return;
      last = now;
      const step = Math.min(.06, elapsed);
      const target = listening && analyser
        ? sense(analyser, bins, samples) : { bass: 0, mids: 0, highs: 0, level: 0 };
      const current = energy.current;
      const onset = clamp((target.bass - current.bass) * 1.85 + (target.level - current.level) * 1.25);
      current.hit = Math.max(onset, current.hit * Math.exp(-step * 7));
      current.bass = smooth(current.bass, target.bass, step);
      current.mids = smooth(current.mids, target.mids, step);
      current.highs = smooth(current.highs, target.highs, step);
      current.level = smooth(current.level, target.level, step);
      if (!motion.matches) phase.current += step * (.38 + 1.4 * current.bass + .7 * current.level);

      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, pixels, pixels);
      context.drawImage(reticle, 0, 0);
      context.setTransform(ratio, 0, 0, ratio, pixels / 2, pixels / 2);
      const radius = size * .40;
      const tint = context.createLinearGradient(-radius * .65, radius * .65, radius * .72, -radius * .72);
      tint.addColorStop(0, "#69f3e5");
      tint.addColorStop(.48, "#64aefa");
      tint.addColorStop(1, "#f59abb");
      context.strokeStyle = tint;
      context.lineWidth = 1;
      for (let layer = 5; layer > 0; layer--) {
        trace(context, preset, phase.current, radius, current, samples, layer);
        context.globalAlpha = (.068 + .11 * current.level + .08 * current.hit) * (1 - layer * .10);
        context.stroke();
      }
      trace(context, preset, phase.current, radius, current, samples, 0);
      context.globalAlpha = .08 + .10 * current.level;
      context.fillStyle = tint;
      context.fill();
      context.globalAlpha = .91;
      context.lineWidth = 2 + 1.4 * current.hit;
      context.shadowColor = "#68d7f2";
      context.shadowBlur = 6 + 13 * current.level + 9 * current.highs;
      context.stroke();
      context.shadowBlur = 0;
      context.globalAlpha = 1;
    };
    frame = requestAnimationFrame(render);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [analyser, listening, preset]);

  return <div className="scope-graphic" aria-hidden="true">
    <canvas ref={canvas} />
    <div className="scope-center"><i /><i /><i /><i /><i /></div>
  </div>;
}
