import React, { useRef } from "react";

function SpeakerIcon({ level }: { level: number }) {
  return (
    <svg
      viewBox="0 0 20 20"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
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

export function VolumeControl({
  value,
  onChange,
  label = "Volumen",
  className = "",
  fallbackVolume = 50,
}: {
  value: number;
  onChange: (next: number) => void;
  label?: string;
  className?: string;
  fallbackVolume?: number;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)));
  const lastNonZero = useRef(clamped > 0 ? clamped : fallbackVolume);
  if (clamped > 0) lastNonZero.current = clamped;

  function toggleMute() {
    onChange(clamped === 0 ? lastNonZero.current || fallbackVolume : 0);
  }

  return (
    <div className={className ? `volume-control ${className}` : "volume-control"}>
      <button
        className="volume-mute"
        type="button"
        onClick={toggleMute}
        aria-label={clamped === 0 ? "Activar sonido" : "Silenciar"}
        aria-pressed={clamped === 0}
      >
        <SpeakerIcon level={clamped} />
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={clamped}
        style={{ ["--vol" as string]: `${clamped}%` }}
        onChange={event => onChange(Number(event.currentTarget.value))}
        aria-label={label}
      />
      <span className="volume-value" aria-hidden="true">
        {clamped}%
      </span>
    </div>
  );
}
