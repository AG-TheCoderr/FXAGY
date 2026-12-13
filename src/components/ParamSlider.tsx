import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { parseFlexibleNumber } from '../utils/parseValue';

interface ParamSliderProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultVal: number;
  accentColor?: string;
  format: (v: number) => string;
  onChange: (v: number) => void;
}

export const ParamSlider: React.FC<ParamSliderProps> = React.memo(({
  id,
  label,
  value,
  min,
  max,
  step,
  defaultVal,
  format,
  onChange,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const commitDraft = () => {
    const parsed = parseFlexibleNumber(draft, min, max, step);
    if (parsed !== null) {
      onChange(parsed);
    }
    setEditing(false);
  };

  const isModified = Math.abs(value - defaultVal) > step * 0.4;
  const pct = Math.max(0, Math.min(100, ((value - min) / Math.max(1e-6, max - min)) * 100));

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between gap-2 text-xs min-h-[26px]">
        <label
          htmlFor={id}
          onDoubleClick={() => onChange(defaultVal)}
          title="Double-click to reset"
          className={`font-medium select-none cursor-pointer transition-colors ${
            isModified ? 'text-[var(--studio-ink)]' : 'text-[var(--studio-muted)]'
          }`}
        >
          {label}
        </label>

        <div className="flex items-center gap-1">
          {isModified && !editing && (
            <button
              type="button"
              onClick={() => onChange(defaultVal)}
              aria-label={`Reset ${label}`}
              title={`Reset ${label}`}
              className="h-6 w-6 lg:h-5 lg:w-5 inline-flex items-center justify-center rounded-full text-[var(--studio-muted)] hover:text-[var(--studio-ink)] hover:bg-[var(--studio-well)] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          )}

          {editing ? (
            <input
              type="text"
              inputMode="decimal"
              aria-label={`Edit ${label} value`}
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitDraft();
                } else if (e.key === 'Escape') {
                  setEditing(false);
                }
              }}
              className="w-20 h-7 lg:h-6 px-2 text-right font-mono text-[11px] tabular-nums rounded-md bg-[var(--studio-well)] border border-[var(--studio-ink)] text-[var(--studio-ink)] outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setDraft(String(value));
                setEditing(true);
              }}
              title="Tap to enter exact value"
              className={`min-h-[28px] lg:min-h-[22px] px-2 -mr-1.5 rounded-md font-mono text-[11px] tabular-nums hover:bg-[var(--studio-well)] transition-colors cursor-text ${
                isModified ? 'text-[var(--studio-ink)] font-semibold' : 'text-[var(--studio-muted)]'
              }`}
            >
              {format(value)}
            </button>
          )}
        </div>
      </div>

      {/* Milled physical fader channel with monochrome groove fill */}
      <div className="relative flex items-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 h-[8px] rounded-full hw-fader-slot"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-[2px] h-[4px] rounded-full"
          style={{
            width: `calc(${pct}% - ${pct > 4 ? 4 : 0}px)`,
            background: 'var(--studio-ink)',
            opacity: isModified ? 1 : 0.48,
          }}
        />
        <input
          id={id}
          type="range"
          className="studio-fader"
          min={min}
          max={max}
          step={step}
          value={value}
          onDoubleClick={() => onChange(defaultVal)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </div>
    </div>
  );
});
