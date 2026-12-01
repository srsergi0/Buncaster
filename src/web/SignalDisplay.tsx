import React, { useEffect, useRef } from "react";

export const visualPresets = { pulse: "Pulso", orbit: "Órbita", prism: "Prisma" } as const;
export type VisualPreset = keyof typeof visualPresets;

export function PresetSwitcher({
  preset,
  onChange,
  className,
}: {
  preset: VisualPreset;
  onChange: (next: VisualPreset) => void;
  className: string;
}) {
  return (
    <div className={className} role="group" aria-label="Estilo de visualización">
      {(Object.keys(visualPresets) as VisualPreset[]).map(mode => (
        <button key={mode} type="button" aria-pressed={mode === preset} onClick={() => onChange(mode)}>
          {visualPresets[mode]}
        </button>
      ))}
    </div>
  );
}

const BAND_COUNT = 32;
const PULSE_POINTS = 72;
const PRISM_BARS = 60;
const TRAIL_FRAMES = 18;
const TURN = Math.PI * 2;

type Energy = {
  bass: number;
  bassFloor: number;
  mids: number;
  highs: number;
  level: number;
  beat: number;
  ripple: number;
};

type Point = { x: number; y: number };

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const softCap = (value: number, knee: number, ceiling: number) =>
  value <= knee ? value : knee + (ceiling - knee) * Math.tanh((value - knee) / Math.max(1e-4, ceiling - knee));

function smooth(current: number, target: number, step: number, attack: number, release: number) {
  const rate = target > current ? attack : release;
  return current + (target - current) * (1 - Math.exp(-step * rate));
}

function buildBandEdges(sampleRate: number, fftSize: number, binCount: number) {
  const hzPerBin = sampleRate / fftSize;
  const minHz = 36;
  const maxHz = Math.min(13_500, sampleRate * 0.45);
  const edges = new Uint16Array(BAND_COUNT + 1);
  for (let i = 0; i <= BAND_COUNT; i++) {
    const hz = minHz * Math.pow(maxHz / minHz, i / BAND_COUNT);
    edges[i] = Math.min(binCount, Math.max(1, Math.round(hz / hzPerBin)));
  }
  for (let i = 1; i <= BAND_COUNT; i++) {
    if (edges[i]! <= edges[i - 1]!) edges[i] = Math.min(binCount, edges[i - 1]! + 1);
  }
  return edges;
}

function extractSpectrum(
  analyser: AnalyserNode,
  bins: Float32Array<ArrayBuffer>,
  samples: Float32Array<ArrayBuffer>,
  edges: Uint16Array,
  rawBands: Float32Array,
  bandFloors: Float32Array,
  step: number,
) {
  analyser.getFloatFrequencyData(bins);
  analyser.getFloatTimeDomainData(samples);

  let squares = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    squares += s * s;
  }
  const rms = Math.sqrt(squares / Math.max(1, samples.length));
  const gate = clamp((rms - 0.0015) * 70);

  let bassSum = 0;
  let bassCount = 0;
  let midsSum = 0;
  let midsCount = 0;
  let highsSum = 0;
  let highsCount = 0;

  for (let b = 0; b < BAND_COUNT; b++) {
    const start = edges[b]!;
    const end = Math.max(start + 1, edges[b + 1]!);
    let sum = 0;
    let peak = 0;
    // Pink-noise spectral tilt compensation (+0 dB bass -> +14 dB highs) so vocals & highs dance visibly
    const tiltDb = (b / (BAND_COUNT - 1)) * 14;

    for (let i = start; i < end; i++) {
      const db = (bins[i] ?? -100) + tiltDb;
      const strength = clamp((db + 68) / 44);
      sum += strength;
      if (strength > peak) peak = strength;
    }

    const avg = sum / (end - start);
    const absLevel = gate * (0.55 * peak + 0.45 * avg);

    // Slow adaptive baseline per band to extract musical groove/transients from compressed radio streams
    bandFloors[b] = smooth(bandFloors[b]!, absLevel, step, 1.35, 1.85);
    const dynamicBoost = clamp((absLevel - bandFloors[b]! * 0.72) * 2.15);

    // Blend absolute presence + dynamic musical movement
    const expressive = clamp(absLevel * 0.42 + dynamicBoost * 0.72);
    rawBands[b] = expressive;

    if (b < 8) {
      bassSum += expressive;
      bassCount++;
    } else if (b < 21) {
      midsSum += expressive;
      midsCount++;
    } else {
      highsSum += expressive;
      highsCount++;
    }
  }

  return {
    bass: bassSum / Math.max(1, bassCount),
    mids: midsSum / Math.max(1, midsCount),
    highs: highsSum / Math.max(1, highsCount),
    level: clamp(Math.pow(Math.max(0, rms - 0.0015), 0.65) * 3.6),
  };
}

function spatialSmooth(source: Float32Array, target: Float32Array) {
  const n = source.length;
  for (let i = 0; i < n; i++) {
    const prev = source[Math.max(0, i - 1)]!;
    const curr = source[i]!;
    const next = source[Math.min(n - 1, i + 1)]!;
    target[i] = prev * 0.2 + curr * 0.6 + next * 0.2;
  }
}

function sampleMirroredBand(bands: Float32Array, fraction: number) {
  const mirrored = fraction <= 0.5 ? fraction * 2 : (1 - fraction) * 2;
  const pos = mirrored * (bands.length - 1);
  const idx = Math.floor(pos);
  const next = Math.min(bands.length - 1, idx + 1);
  return lerp(bands[idx]!, bands[next]!, pos - idx);
}

function bandColor(t: number, alpha = 1) {
  const clamped = clamp(t);
  let r: number;
  let g: number;
  let b: number;
  if (clamped < 0.5) {
    const u = clamped * 2;
    r = lerp(105, 100, u);
    g = lerp(243, 174, u);
    b = lerp(229, 250, u);
  } else {
    const u = (clamped - 0.5) * 2;
    r = lerp(100, 245, u);
    g = lerp(174, 154, u);
    b = lerp(250, 187, u);
  }
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha.toFixed(3)})`;
}

function drawReticle(context: CanvasRenderingContext2D, radius: number) {
  const face = context.createRadialGradient(0, 0, radius * 0.1, 0, 0, radius);
  face.addColorStop(0, "#2a2d35");
  face.addColorStop(1, "#1b1e25");
  context.fillStyle = face;
  context.beginPath();
  context.arc(0, 0, radius, 0, TURN);
  context.fill();

  context.lineWidth = 1;
  for (let ring = 1; ring <= 5; ring++) {
    context.beginPath();
    context.arc(0, 0, (radius * ring) / 5, 0, TURN);
    context.strokeStyle = ring === 5 ? "#a8b5c23d" : "#a8b5c225";
    context.stroke();
  }

  for (let tick = 0; tick < 60; tick++) {
    const angle = (tick * TURN) / 60;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const guide = tick % 10 === 0;
    context.beginPath();
    context.moveTo(x * (guide ? 0.88 : 0.97), y * (guide ? 0.88 : 0.97));
    context.lineTo(x, y);
    context.strokeStyle = guide ? "#b2bccd68" : "#b2bccd30";
    context.stroke();
    if (guide) {
      context.beginPath();
      context.moveTo(0, 0);
      context.lineTo(x * 0.88, y * 0.88);
      context.strokeStyle = "#b2bccd22";
      context.stroke();
    }
  }
}

function drawSmoothClosedCurve(context: CanvasRenderingContext2D, points: Point[]) {
  const count = points.length;
  if (count < 3) return;
  const last = points[count - 1]!;
  const first = points[0]!;
  context.beginPath();
  context.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
  for (let i = 0; i < count; i++) {
    const curr = points[i]!;
    const next = points[(i + 1) % count]!;
    context.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) * 0.5, (curr.y + next.y) * 0.5);
  }
  context.closePath();
}

function drawAmbientBloom(context: CanvasRenderingContext2D, radius: number, energy: Energy) {
  const glowRadius = radius * (0.55 + 0.24 * energy.bass + 0.18 * energy.beat);
  const bloom = context.createRadialGradient(0, 0, radius * 0.08, 0, 0, glowRadius);
  bloom.addColorStop(0, `rgba(105, 243, 229, ${(0.055 + 0.13 * energy.bass + 0.09 * energy.beat).toFixed(3)})`);
  bloom.addColorStop(0.52, `rgba(100, 174, 250, ${(0.03 + 0.065 * energy.mids).toFixed(3)})`);
  bloom.addColorStop(1, "rgba(245, 154, 187, 0)");
  context.fillStyle = bloom;
  context.beginPath();
  context.arc(0, 0, glowRadius, 0, TURN);
  context.fill();
}

function drawPulsePreset(
  context: CanvasRenderingContext2D,
  radius: number,
  phase: number,
  energy: Energy,
  bands: Float32Array,
  tint: CanvasGradient,
  trailHistory: Point[][],
  trailHead: number,
  listening: boolean,
) {
  // Compute mean band energy so the contour expands/breathes as a whole while local bands sculpt deep hills & valleys
  let meanSpec = 0;
  for (let i = 0; i < bands.length; i++) meanSpec += bands[i]!;
  meanSpec /= Math.max(1, bands.length);

  const idleBreath = Math.sin(phase * 1.45) * 0.032;
  const baseRadius = radius * (0.45 + idleBreath + 0.095 * energy.bass + 0.09 * energy.beat + 0.055 * meanSpec);

  // Inner beat ring that noticeably pumps on kick drums
  const innerR = radius * (0.21 + 0.075 * energy.bass + 0.085 * energy.beat);
  context.beginPath();
  context.arc(0, 0, innerR, 0, TURN);
  context.strokeStyle = tint;
  context.lineWidth = 1.2 + 0.85 * energy.beat;
  context.globalAlpha = 0.2 + 0.34 * energy.beat + 0.12 * energy.bass;
  context.stroke();

  const primary: Point[] = new Array(PULSE_POINTS);
  const outerHalo: Point[] = new Array(PULSE_POINTS);
  const rot = phase * 0.36;

  for (let i = 0; i < PULSE_POINTS; i++) {
    const frac = i / PULSE_POINTS;
    const angle = frac * TURN;
    const spec = sampleMirroredBand(bands, frac);
    // Bipolar spectral deviation prevents ceiling flat-lining and lets hills & valleys dance freely!
    const delta = spec - meanSpec * 0.62;

    const wave2 = Math.sin(angle * 2 + phase * 1.45) * (0.045 + 0.075 * energy.bass + 0.04 * energy.beat);
    const wave3 = Math.cos(angle * 3 - phase * 1.85) * (0.035 + 0.07 * energy.mids);
    const wave5 = Math.sin(angle * 5 + phase * 2.3) * (0.015 + 0.045 * energy.highs);
    const rawR = baseRadius * (1 + wave2 + wave3 + wave5) + radius * delta * (0.34 + 0.12 * energy.beat);
    const r = softCap(Math.max(radius * 0.29, rawR), radius * 0.78, radius * 0.93);
    const a = angle + rot;
    primary[i] = { x: Math.cos(a) * r, y: Math.sin(a) * r };

    // Counter-drifting airy harmonic wave that dances with vocals & highs
    const haloWave = Math.sin(angle * 4 - phase * 2.05) * (0.04 + 0.075 * energy.highs);
    const rawHalo = r + radius * (0.045 + 0.07 * energy.highs + 0.05 * energy.beat) + radius * haloWave;
    const rHalo = softCap(rawHalo, radius * 0.84, radius * 0.965);
    const aHalo = angle - rot * 0.65;
    outerHalo[i] = { x: Math.cos(aHalo) * rHalo, y: Math.sin(aHalo) * rHalo };
  }

  // Store current contour in ring buffer for genuine liquid motion trails
  trailHistory[trailHead] = primary;

  // Draw 3 real lagged liquid echoes (propagate smoothly outward on beats!)
  context.strokeStyle = tint;
  context.lineWidth = 1.15;
  const lagOffsets = [13, 8, 4];
  for (let idx = 0; idx < lagOffsets.length; idx++) {
    const histIdx = (trailHead - lagOffsets[idx]! + TRAIL_FRAMES) % TRAIL_FRAMES;
    const past = trailHistory[histIdx];
    if (!past || past.length !== PULSE_POINTS) continue;
    const expand = 1 + (lagOffsets.length - idx) * (0.025 + 0.03 * energy.beat);
    const scaled: Point[] = new Array(PULSE_POINTS);
    for (let i = 0; i < PULSE_POINTS; i++) {
      const p = past[i]!;
      scaled[i] = { x: p.x * expand, y: p.y * expand };
    }
    drawSmoothClosedCurve(context, scaled);
    const fade = (idx + 1) / (lagOffsets.length + 1);
    context.globalAlpha = (listening ? 0.11 + 0.2 * energy.level + 0.12 * energy.beat : 0.12) * fade;
    context.stroke();
  }

  // Airy outer shimmer contour
  drawSmoothClosedCurve(context, outerHalo);
  context.lineWidth = 1.1;
  context.globalAlpha = 0.22 + 0.34 * energy.highs + 0.1 * energy.level;
  context.stroke();

  // Main silky luminous contour
  drawSmoothClosedCurve(context, primary);
  context.globalAlpha = 0.08 + 0.11 * energy.level + 0.06 * energy.beat;
  context.fillStyle = tint;
  context.fill();

  context.globalAlpha = 0.92 + 0.08 * energy.beat;
  context.lineWidth = 2.0 + 1.15 * energy.beat;
  context.shadowColor = "#68d7f2";
  context.shadowBlur = 6 + 11 * energy.level + 8 * energy.beat;
  context.stroke();
  context.shadowBlur = 0;
  context.globalAlpha = 1;
}

function drawOrbitPreset(
  context: CanvasRenderingContext2D,
  radius: number,
  phase: number,
  energy: Energy,
  bands: Float32Array,
  tint: CanvasGradient,
) {
  const pointCount = 72;
  const idleFlex = Math.sin(phase * 1.3) * 0.03;
  const rx = radius * (0.56 + idleFlex + 0.18 * energy.bass + 0.13 * energy.beat);
  const ry = radius * (0.36 - idleFlex * 0.7 + 0.14 * energy.mids + 0.08 * energy.level);

  const ribbons = [
    {
      tilt: phase * 0.48 + energy.beat * 0.14,
      wavePhase: phase * 1.45,
      bandOffset: 0,
      colorA: "#69f3e5",
      colorB: "#64aefa",
      glow: "#69f3e5",
      lift: 0.24,
    },
    {
      tilt: -phase * 0.36 + Math.PI * 0.38 - energy.beat * 0.12,
      wavePhase: -phase * 1.7 + 1.4,
      bandOffset: 0.28,
      colorA: "#64aefa",
      colorB: "#f59abb",
      glow: "#f59abb",
      lift: 0.22,
    },
  ];

  // Subtle reactive groove ring
  context.beginPath();
  context.arc(0, 0, radius * (0.54 + 0.08 * energy.beat + 0.05 * energy.bass), 0, TURN);
  context.strokeStyle = tint;
  context.lineWidth = 1;
  context.globalAlpha = 0.14 + 0.18 * energy.beat + 0.08 * energy.level;
  context.stroke();

  for (const ribbon of ribbons) {
    const grad = context.createLinearGradient(-radius * 0.7, radius * 0.6, radius * 0.7, -radius * 0.6);
    grad.addColorStop(0, ribbon.colorA);
    grad.addColorStop(1, ribbon.colorB);
    const cosR = Math.cos(ribbon.tilt);
    const sinR = Math.sin(ribbon.tilt);

    for (let layer = 2; layer >= 0; layer--) {
      const pts: Point[] = new Array(pointCount);
      const layerScale = 1 - layer * 0.065;
      const layerPhase = ribbon.wavePhase - layer * 0.36;

      for (let i = 0; i < pointCount; i++) {
        const frac = i / pointCount;
        const angle = frac * TURN;
        const spec = sampleMirroredBand(bands, (frac + ribbon.bandOffset) % 1);
        const mod =
          1 +
          Math.sin(angle * 2 + layerPhase) * (0.07 + 0.11 * energy.mids) +
          Math.cos(angle * 3 - layerPhase * 1.25) * (0.035 + 0.08 * energy.highs) +
          (spec - 0.35) * ribbon.lift;

        const x0 = Math.cos(angle) * softCap(rx * mod * layerScale, radius * 0.8, radius * 0.93);
        const y0 = Math.sin(angle) * softCap(ry * mod * layerScale, radius * 0.72, radius * 0.88);
        pts[i] = {
          x: x0 * cosR - y0 * sinR,
          y: x0 * sinR + y0 * cosR,
        };
      }

      drawSmoothClosedCurve(context, pts);
      context.strokeStyle = grad;
      if (layer === 0) {
        context.globalAlpha = 0.06 + 0.08 * energy.level + 0.04 * energy.beat;
        context.fillStyle = grad;
        context.fill();

        context.globalAlpha = 0.92;
        context.lineWidth = 1.95 + 1.0 * energy.beat;
        context.shadowColor = ribbon.glow;
        context.shadowBlur = 6 + 10 * energy.level + 6 * energy.beat;
        context.stroke();
        context.shadowBlur = 0;
      } else {
        context.lineWidth = 1.1;
        context.globalAlpha = (0.16 + 0.18 * energy.level + 0.1 * energy.beat) * (1 - layer * 0.32);
        context.stroke();
      }
    }
  }

  // Orbital cue beads gliding along the outer track with beat flare
  const orbitR = radius * (0.85 + 0.03 * energy.beat);
  const cues = [
    { angle: phase * 0.72, color: "#69f3e5", size: 2.4 + 2.0 * energy.bass },
    { angle: phase * 0.72 + Math.PI, color: "#f59abb", size: 2.2 + 1.9 * energy.highs },
  ];
  for (const cue of cues) {
    const cx = Math.cos(cue.angle) * orbitR;
    const cy = Math.sin(cue.angle) * orbitR;
    context.beginPath();
    context.arc(cx, cy, cue.size, 0, TURN);
    context.fillStyle = cue.color;
    context.globalAlpha = 0.62 + 0.38 * energy.level;
    context.shadowColor = cue.color;
    context.shadowBlur = 10 + 6 * energy.beat;
    context.fill();
  }
  context.shadowBlur = 0;
  context.globalAlpha = 1;
}

function drawPrismPreset(
  context: CanvasRenderingContext2D,
  radius: number,
  phase: number,
  energy: Energy,
  bands: Float32Array,
  peaks: Float32Array,
  tint: CanvasGradient,
) {
  // Compact baseline gives tall, unmistakable VDJ radial bar travel!
  const baseR = radius * (0.42 + 0.06 * energy.bass + 0.055 * energy.beat);
  const maxBar = radius * 0.48;
  const startAngle = -Math.PI * 0.5 + phase * 0.12;
  const outerEnvelope: Point[] = new Array(PRISM_BARS);

  context.lineCap = "round";

  // Subtle reactive baseline ring
  context.beginPath();
  context.arc(0, 0, baseR, 0, TURN);
  context.strokeStyle = tint;
  context.lineWidth = 1;
  context.globalAlpha = 0.22 + 0.2 * energy.level;
  context.stroke();

  for (let i = 0; i < PRISM_BARS; i++) {
    const frac = i / PRISM_BARS;
    const angle = startAngle + frac * TURN;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);

    const mirrored = frac <= 0.5 ? frac * 2 : (1 - frac) * 2;
    const spec = sampleMirroredBand(bands, frac);
    const idleWave = 0.055 + 0.045 * Math.sin(frac * TURN * 3 + phase * 1.8);
    // Punchy smooth curve so quiet bands drop low while active bands soar outward
    const shaped = Math.pow(clamp(spec * 1.08), 1.15);
    const magnitude = Math.min(1, shaped + idleWave * (1 - energy.level * 0.72));

    // Smooth VDJ floating peak-hold per radial bar
    peaks[i] = Math.max(magnitude, peaks[i]! * 0.962);

    const innerReach = baseR - radius * (0.025 + magnitude * 0.075);
    const outerReach = Math.min(radius * 0.93, baseR + maxBar * magnitude);
    outerEnvelope[i] = { x: cosA * outerReach, y: sinA * outerReach };

    context.beginPath();
    context.moveTo(cosA * innerReach, sinA * innerReach);
    context.lineTo(cosA * outerReach, sinA * outerReach);
    context.strokeStyle = bandColor(mirrored, 0.48 + 0.5 * magnitude);
    context.lineWidth = 2.1 + 1.2 * magnitude;
    context.stroke();

    // Floating peak dot hovering cleanly outside the active bar
    const peakReach = Math.min(radius * 0.96, baseR + maxBar * peaks[i]! + 4.5);
    context.beginPath();
    context.arc(cosA * peakReach, sinA * peakReach, 1.3, 0, TURN);
    context.fillStyle = bandColor(mirrored, 0.4 + 0.55 * peaks[i]!);
    context.fill();
  }

  // Silky contour gliding across bar tips
  drawSmoothClosedCurve(context, outerEnvelope);
  context.globalAlpha = 0.07 + 0.08 * energy.level + 0.04 * energy.beat;
  context.fillStyle = tint;
  context.fill();

  context.strokeStyle = tint;
  context.lineWidth = 1.6 + 0.7 * energy.beat;
  context.globalAlpha = 0.68 + 0.3 * energy.level;
  context.shadowColor = "#68d7f2";
  context.shadowBlur = 5 + 9 * energy.level;
  context.stroke();

  context.shadowBlur = 0;
  context.globalAlpha = 1;
}

export function SignalDisplay({ analyser, listening, preset }: {
  analyser: AnalyserNode | null;
  listening: boolean;
  preset: VisualPreset;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const energy = useRef<Energy>({ bass: 0, bassFloor: 0, mids: 0, highs: 0, level: 0, beat: 0, ripple: 0 });
  const bandsRef = useRef(new Float32Array(BAND_COUNT));
  const bandFloorsRef = useRef(new Float32Array(BAND_COUNT));
  const peaksRef = useRef(new Float32Array(PRISM_BARS));
  const trailRef = useRef<Point[][]>(new Array(TRAIL_FRAMES));
  const trailHeadRef = useRef(0);
  const phase = useRef(0.3);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;

    const reticle = document.createElement("canvas");
    const grid = reticle.getContext("2d");
    if (!grid) return;

    const binCount = analyser?.frequencyBinCount ?? 0;
    const bins = new Float32Array(binCount);
    const samples = new Float32Array(analyser?.fftSize ?? 0);
    const rawBands = new Float32Array(BAND_COUNT);
    const displayBands = new Float32Array(BAND_COUNT);
    const edges = analyser
      ? buildBandEdges(analyser.context.sampleRate, analyser.fftSize, binCount)
      : null;

    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const centerBars = centerRef.current
      ? Array.from(centerRef.current.querySelectorAll("i"))
      : [];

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
      drawReticle(grid, size * 0.40);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();

    const render = (now: number) => {
      frame = requestAnimationFrame(render);
      const elapsed = last ? (now - last) / 1000 : 1 / 60;
      if (!pixels || (motion.matches && last && elapsed < 0.08)) return;
      last = now;
      const step = Math.min(0.05, elapsed);

      const target =
        listening && analyser && edges
          ? extractSpectrum(analyser, bins, samples, edges, rawBands, bandFloorsRef.current, step)
          : (rawBands.fill(0), { bass: 0, mids: 0, highs: 0, level: 0 });

      const current = energy.current;
      // Snappy-smooth VDJ attack + silky musical release (no sluggish double-damping)
      current.bass = smooth(current.bass, target.bass, step, 17, 4.6);
      current.bassFloor = smooth(current.bassFloor, current.bass, step, 1.8, 2.2);
      current.mids = smooth(current.mids, target.mids, step, 15, 4.8);
      current.highs = smooth(current.highs, target.highs, step, 18, 5.5);
      current.level = smooth(current.level, target.level, step, 13, 3.8);

      // Expressive kick/groove detector (relative surge above local floor + sub presence)
      const beatRaw = clamp((current.bass - current.bassFloor * 0.85) * 3.1 + target.bass * 0.32);
      current.beat = smooth(current.beat, beatRaw, step, 22, 5.2);

      const smoothed = bandsRef.current;
      for (let i = 0; i < BAND_COUNT; i++) {
        smoothed[i] = smooth(smoothed[i]!, rawBands[i]!, step, 19, 4.8);
      }

      // Single silky spatial pass keeps curves liquid while preserving musical hills & valleys
      spatialSmooth(smoothed, displayBands);

      // Smooth musical groove rotation (calm idle drift, livelier flow with the beat)
      if (!motion.matches) {
        phase.current += step * (0.34 + 0.42 * current.bass + 0.24 * current.beat + 0.18 * current.level);
      }

      // Expressive reactive center hub bars
      if (centerBars.length === 5) {
        const sampleIndices = [1, 6, 12, 19, 26];
        for (let i = 0; i < 5; i++) {
          const bar = centerBars[i]!;
          if (motion.matches) {
            bar.style.transform = "";
          } else {
            const bandVal = displayBands[sampleIndices[i]!]!;
            const idleBreath = Math.sin(phase.current * 2.1 + i * 0.95) * 0.12;
            const scaleY = listening
              ? 0.55 + bandVal * 0.95 + current.beat * 0.25
              : 1 + idleBreath;
            bar.style.transform = `scaleY(${scaleY.toFixed(3)})`;
          }
        }
      }

      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, pixels, pixels);
      context.drawImage(reticle, 0, 0);
      context.setTransform(ratio, 0, 0, ratio, pixels / 2, pixels / 2);

      const radius = size * 0.40;
      const tint = context.createLinearGradient(-radius * 0.65, radius * 0.65, radius * 0.72, -radius * 0.72);
      tint.addColorStop(0, "#69f3e5");
      tint.addColorStop(0.48, "#64aefa");
      tint.addColorStop(1, "#f59abb");

      drawAmbientBloom(context, radius, current);

      trailHeadRef.current = (trailHeadRef.current + 1) % TRAIL_FRAMES;

      if (preset === "orbit") {
        drawOrbitPreset(context, radius, phase.current, current, displayBands, tint);
      } else if (preset === "prism") {
        drawPrismPreset(context, radius, phase.current, current, displayBands, peaksRef.current, tint);
      } else {
        drawPulsePreset(
          context,
          radius,
          phase.current,
          current,
          displayBands,
          tint,
          trailRef.current,
          trailHeadRef.current,
          listening,
        );
      }
    };

    frame = requestAnimationFrame(render);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [analyser, listening, preset]);

  return (
    <div className="scope-graphic" aria-hidden="true">
      <canvas ref={canvas} />
      <div className="scope-center" ref={centerRef}>
        <i /><i /><i /><i /><i />
      </div>
    </div>
  );
}
