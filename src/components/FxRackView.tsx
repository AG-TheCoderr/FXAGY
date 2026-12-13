import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Crosshair,
  GripVertical,
  Mic,
  Plus,
  RotateCcw,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import { studioEngine } from '../dsp/audioEngine';
import {
  DEFAULT_DSP_PARAMS,
  DspParams,
  FX_MODULE_CATALOG,
  FxModuleType,
  FxPreset,
  FxRackItem,
  VOICE_PRESETS,
} from '../dsp/fxChain';
import { IOS_SPRING_CARD, IOS_SPRING_PILL, IOS_VIEW_TRANSITION } from '../utils/iosMotion';
import { ParamSlider } from './ParamSlider';
import { StudioPaneLayout, StudioShellSlotProps } from './StudioPaneLayout';

interface FxRackViewProps extends StudioShellSlotProps {
  chain: FxRackItem[];
  selectedFxId: FxModuleType;
  dspParams: DspParams;
  activePresetId: string;
  isPlaying: boolean;
  isRecording: boolean;
  detectedFormants: { f1: number; f2: number; f3: number } | null;
  spatialSummary: string;
  onSelectFx: (id: FxModuleType) => void;
  onUpdateParam: <K extends keyof DspParams>(key: K, value: DspParams[K]) => void;
  onReorderChain: (fromIndex: number, toIndex: number) => void;
  onAddModule: (id: FxModuleType, insertIndex?: number) => void;
  onRemoveModule: (id: FxModuleType) => void;
  onToggleBypass: (id: FxModuleType) => void;
  onApplyPreset: (preset: FxPreset) => void;
  onMatchFormants: () => void;
  onOpenSpatialTab: () => void;
  onToggleRecord: () => void;
  onUploadFile: (files: FileList | File[]) => void;
  onSynthVoice: () => void;
}

const ALL_MODULE_IDS = Object.keys(FX_MODULE_CATALOG) as FxModuleType[];

// Sculpted 3D machined rotary encoder dial inside a live illuminated parameter arc groove
const ModuleArcGauge: React.FC<{
  ratio: number;
  color: string;
  bypassed: boolean;
  index: number;
}> = ({ ratio, color, bypassed, index }) => {
  const clamped = Math.max(0.04, Math.min(1, ratio));
  const r = 17;
  const circ = 2 * Math.PI * r;
  const arcLen = circ * 0.76;
  const dashOffset = arcLen * (1 - clamped);
  const pointerAngle = -135 + clamped * 270;

  return (
    <div className="relative w-11 h-11 shrink-0 flex items-center justify-center" aria-hidden="true">
      <svg viewBox="0 0 44 44" className="w-11 h-11 -rotate-[225deg]">
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke="var(--hw-recess-shadow)"
          strokeWidth="3.2"
          strokeDasharray={`${arcLen} ${circ}`}
          strokeLinecap="round"
        />
        <circle
          cx="22"
          cy="22"
          r={r}
          fill="none"
          stroke={bypassed ? 'var(--studio-muted)' : color}
          strokeWidth="2.6"
          strokeDasharray={`${arcLen} ${circ}`}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          className="transition-[stroke-dashoffset] duration-150"
        />
      </svg>
      {/* Physical 3D anodized rotary knob cap with rotating indicator tick */}
      <div className="absolute w-7 h-7 rounded-full hw-knob-cap flex items-center justify-center">
        <div
          className="absolute inset-0 transition-transform duration-150"
          style={{ transform: `rotate(${pointerAngle}deg)` }}
        >
          <span
            className="block w-[2px] h-[5px] mx-auto mt-[2px] rounded-full"
            style={{ backgroundColor: bypassed ? 'var(--studio-muted)' : color }}
          />
        </div>
        <span className="relative text-[10px] font-mono font-semibold tabular-nums text-[var(--studio-ink)]">
          {index + 1}
        </span>
      </div>
    </div>
  );
};

export const FxRackView: React.FC<FxRackViewProps> = ({
  chain,
  selectedFxId,
  dspParams,
  activePresetId,
  isPlaying,
  isRecording,
  detectedFormants,
  spatialSummary,
  onSelectFx,
  onUpdateParam,
  onReorderChain,
  onAddModule,
  onRemoveModule,
  onToggleBypass,
  onApplyPreset,
  onMatchFormants,
  onOpenSpatialTab,
  onToggleRecord,
  onUploadFile,
  onSynthVoice,
  ...shellProps
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const xyPadRef = useRef<HTMLDivElement | null>(null);
  const scopeSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const drawScopeRef = useRef<(() => void) | null>(null);
  const xyPointerIdRef = useRef<number | null>(null);

  const [scopeMode, setScopeMode] = useState<'dual' | 'fft' | 'wave'>('dual');
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [draggedDockId, setDraggedDockId] = useState<FxModuleType | null>(null);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);

  const selectAndInspect = (id: FxModuleType) => {
    onSelectFx(id);
    shellProps.onChangeRightInspectorTab('inspector');
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      shellProps.onOpenMobileSheet('inspector');
    }
  };

  // Track scope canvas dimensions once via ResizeObserver (zero per-frame layout reflow)
  useEffect(() => {
    const canvas = scopeCanvasRef.current;
    if (!canvas) return;
    const syncSize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(160, Math.floor(rect.width * dpr));
      const h = Math.max(100, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      scopeSizeRef.current = { w, h, dpr };
      drawScopeRef.current?.();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // Zero-allocation AMOLED Monochrome Oscilloscope & Spectrum Bars (pauses RAF completely when idle)
  useEffect(() => {
    let rafId = 0;
    const freqData = new Uint8Array(512);
    const timeData = new Uint8Array(1024);

    const draw = () => {
      const canvas = scopeCanvasRef.current;
      const { w, h, dpr } = scopeSizeRef.current;
      if (canvas && w > 0 && h > 0) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, w, h);

          // Subtle monochrome dotted graticule (fillRect is 5x faster than arc paths)
          ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
          const stepX = Math.max(18 * dpr, w / 16);
          const stepY = Math.max(16 * dpr, h / 6);
          const dotSize = 1.4 * dpr;
          for (let gx = stepX; gx < w; gx += stepX) {
            for (let gy = stepY; gy < h; gy += stepY) {
              ctx.fillRect(gx, gy, dotSize, dotSize);
            }
          }

          const analyser = studioEngine.getActiveAnalyser();
          const live = Boolean(analyser && (isPlaying || isRecording));
          if (live && analyser) {
            analyser.getByteFrequencyData(freqData);
            analyser.getByteTimeDomainData(timeData);

            // Monochrome white/silver spectrum columns (zero per-bar gradient allocation)
            if (scopeMode === 'dual' || scopeMode === 'fft') {
              const barCount = 44;
              const barW = w / barCount;
              const colW = Math.max(2 * dpr, barW * 0.48);
              ctx.fillStyle =
                scopeMode === 'fft' ? 'rgba(255, 255, 255, 0.85)' : 'rgba(255, 255, 255, 0.32)';
              for (let i = 0; i < barCount; i++) {
                const bin = Math.floor(Math.pow(i / barCount, 1.45) * 240);
                const val = freqData[bin] / 255;
                const bh = Math.max(2 * dpr, val * h * 0.82);
                const bx = i * barW + barW * 0.25;
                ctx.fillRect(bx, h - bh - 4 * dpr, colW, bh);
              }
            }

            // Crisp pure white waveform trace
            if (scopeMode === 'dual' || scopeMode === 'wave') {
              ctx.strokeStyle = '#ffffff';
              ctx.lineWidth = 2 * dpr;
              ctx.beginPath();
              const stride = Math.max(1, Math.floor(timeData.length / w));
              for (let x = 0; x < w; x += 2) {
                const sample = (timeData[Math.min(timeData.length - 1, x * stride)] - 128) / 128;
                const y = h / 2 - sample * (h * 0.4);
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              }
              ctx.stroke();
            }
          } else {
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
            ctx.lineWidth = 1.5 * dpr;
            ctx.beginPath();
            ctx.moveTo(0, h / 2);
            ctx.lineTo(w, h / 2);
            ctx.stroke();
          }
        }
      }

      if (isPlaying || isRecording) {
        rafId = requestAnimationFrame(draw);
      } else {
        rafId = 0;
      }
    };

    drawScopeRef.current = draw;
    rafId = requestAnimationFrame(draw);
    return () => {
      drawScopeRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [scopeMode, isPlaying, isRecording]);

  const updateXY = (clientX: number, clientY: number) => {
    const el = xyPadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    const formantShift = Math.round((nx * 2 - 1) * 100);
    const pitchSemitones = Math.round(((1 - ny) * 2 - 1) * 12 * 2) / 2;
    onUpdateParam('formantShift', formantShift);
    onUpdateParam('pitchSemitones', pitchSemitones);
  };

  const activeIds = new Set(chain.map((item) => item.id));
  const selectedItem = chain.find((item) => item.id === selectedFxId) ?? chain[0] ?? null;
  const selectedDef = selectedItem ? FX_MODULE_CATALOG[selectedItem.id] : null;
  const selectedIndex = selectedItem ? chain.findIndex((i) => i.id === selectedItem.id) : -1;

  const handleTileDrop = (targetIdx: number) => {
    if (draggedIndex !== null && draggedIndex !== targetIdx) {
      onReorderChain(draggedIndex, targetIdx);
    } else if (draggedDockId !== null) {
      onAddModule(draggedDockId, targetIdx);
      onSelectFx(draggedDockId);
    }
    setDraggedIndex(null);
    setDraggedDockId(null);
    setDropTargetIndex(null);
  };

  const resetSelectedModule = () => {
    if (!selectedDef || !selectedItem) return;
    selectedDef.controls.forEach((ctrl) => {
      onUpdateParam(ctrl.key, ctrl.defaultVal as never);
    });
    if (selectedItem.id === 'pitch') {
      onUpdateParam('reverse', DEFAULT_DSP_PARAMS.reverse);
    }
  };

  const getModuleGaugeRatio = (id: FxModuleType): number => {
    const def = FX_MODULE_CATALOG[id];
    if (id === 'spatial3d') return 0.65;
    const primary = def.controls[0];
    if (!primary) return 0.5;
    const val = dspParams[primary.key] as number;
    return (val - primary.min) / Math.max(1e-6, primary.max - primary.min);
  };

  const xyNormX = (dspParams.formantShift + 100) / 200;
  const xyNormY = 1 - (dspParams.pitchSemitones + 12) / 24;

  // LEFT TOOL RAIL
  const leftContent = (
    <>
      {/* Chunk 1: Audio Sources */}
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Source</div>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={onToggleRecord}
            className={`h-10 lg:h-9 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer ${
              isRecording
                ? 'hw-key-accent'
                : 'hw-key text-[var(--studio-ink)]'
            }`}
          >
            <Mic className="w-3.5 h-3.5" />
            <span>{isRecording ? 'Stop' : 'Rec'}</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aac,.webm,.opus,.aif,.aiff"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFile(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-10 lg:h-9 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 hw-key text-[var(--studio-ink)] cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Load</span>
          </button>

          <button
            type="button"
            onClick={onSynthVoice}
            className="h-10 lg:h-9 rounded-full text-xs font-semibold inline-flex items-center justify-center gap-1 hw-key text-[var(--studio-ink)] cursor-pointer"
          >
            <Waves className="w-3.5 h-3.5 text-[var(--studio-accent)]" />
            <span>Synth</span>
          </button>
        </div>
      </div>

      {/* Chunk 2: Voice Presets */}
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Presets</div>
        <div className="grid grid-cols-2 gap-1.5">
          {VOICE_PRESETS.map((preset) => {
            const active = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset)}
                className={`h-10 lg:h-8 px-2.5 rounded-xl text-xs font-medium text-left truncate cursor-pointer ${
                  active
                    ? 'hw-key-ink font-semibold'
                    : 'hw-key text-[var(--studio-ink)]'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      {/* Chunk 3: FX Module Library */}
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">FX Modules</div>
        <div className="space-y-1.5">
          {ALL_MODULE_IDS.map((id) => {
            const def = FX_MODULE_CATALOG[id];
            const inChain = activeIds.has(id);
            const isSelected = selectedItem?.id === id;
            return (
              <button
                key={id}
                type="button"
                draggable={!inChain}
                onDragStart={() => {
                  if (!inChain) {
                    setDraggedDockId(id);
                    setDraggedIndex(null);
                  }
                }}
                onDragEnd={() => {
                  setDraggedDockId(null);
                  setDropTargetIndex(null);
                }}
                onClick={() => {
                  if (!inChain) {
                    onAddModule(id);
                  }
                  selectAndInspect(id);
                }}
                className={`w-full h-10 lg:h-8 px-3 rounded-xl flex items-center justify-between gap-2 text-xs cursor-pointer ${
                  isSelected
                    ? 'hw-module-selected text-[var(--studio-ink)] font-semibold'
                    : inChain
                      ? 'hw-key text-[var(--studio-ink)]'
                      : 'hw-recess text-[var(--studio-muted)] hover:text-[var(--studio-ink)] lg:cursor-grab'
                }`}
              >
                <span className="truncate">{def.name}</span>
                {inChain ? (
                  <span className="text-[10px] font-mono tabular-nums text-[var(--studio-muted)]">
                    #{chain.findIndex((c) => c.id === id) + 1}
                  </span>
                ) : (
                  <Plus className="w-3.5 h-3.5 text-[var(--studio-accent)] shrink-0" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );

  // CENTER PRIMARY STAGE (Luminous Scope + Circular Compass XY Dial + Rotary-Arc Signal Chain Bento)
  const centerContent = (
    <div className="flex flex-col gap-2.5 flex-1 min-h-0">
      {/* Visualizer & Circular XY Compass Row */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
        <div className="md:col-span-8 relative h-44 lg:h-48 rounded-[20px] overflow-hidden oled-well">
          <canvas
            ref={scopeCanvasRef}
            data-testid="transport-scope"
            className="w-full h-full block"
          />
          <span className="pointer-events-none absolute top-3 left-3.5 text-[11px] font-display font-medium text-white/65">
            Live Output · <span className="font-mono text-[10px] uppercase">{scopeMode}</span>
          </span>
          <button
            type="button"
            onClick={() =>
              setScopeMode((m) => (m === 'dual' ? 'fft' : m === 'fft' ? 'wave' : 'dual'))
            }
            className="absolute top-2.5 right-3 h-8 lg:h-6 px-3 lg:px-2.5 text-[10px] font-mono uppercase rounded-full bg-white/10 border border-white/15 text-white/85 hover:bg-white/20 transition-colors cursor-pointer"
          >
            {scopeMode}
          </button>
        </div>

        {/* Circular Compass-Style XY Pitch / Formant Dial */}
        <div
          ref={xyPadRef}
          data-testid="xy-morph-pad"
          role="slider"
          aria-label="Pitch and Formant XY Pad"
          aria-valuenow={dspParams.pitchSemitones}
          tabIndex={0}
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            xyPointerIdRef.current = e.pointerId;
            updateXY(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (xyPointerIdRef.current === e.pointerId) {
              updateXY(e.clientX, e.clientY);
            }
          }}
          onPointerUp={(e) => {
            if (xyPointerIdRef.current === e.pointerId) {
              xyPointerIdRef.current = null;
            }
          }}
          onPointerCancel={(e) => {
            if (xyPointerIdRef.current === e.pointerId) {
              xyPointerIdRef.current = null;
            }
          }}
          onDoubleClick={() => {
            onUpdateParam('pitchSemitones', 0);
            onUpdateParam('formantShift', 0);
          }}
          className="md:col-span-4 relative h-44 lg:h-48 rounded-[20px] oled-well touch-canvas cursor-crosshair overflow-hidden"
        >
          {/* True Geometric Circular Compass Reticle Rings */}
          <svg
            aria-hidden="true"
            viewBox="0 0 200 200"
            preserveAspectRatio="xMidYMid meet"
            className="pointer-events-none absolute inset-0 w-full h-full"
          >
            <circle
              cx="100"
              cy="100"
              r="76"
              fill="none"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth="1.2"
              strokeDasharray="2 5"
            />
            <circle
              cx="100"
              cy="100"
              r="44"
              fill="none"
              stroke="rgba(255,255,255,0.1)"
              strokeWidth="1"
            />
          </svg>
          {/* Crosshair & Vector Needle Aligned to Knob Coordinates */}
          <svg
            aria-hidden="true"
            viewBox="0 0 200 200"
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 w-full h-full"
          >
            <line x1="100" y1="0" x2="100" y2="200" stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
            <line x1="0" y1="100" x2="200" y2="100" stroke="rgba(255,255,255,0.07)" strokeWidth="1" />
            <line
              x1="100"
              y1="100"
              x2={xyNormX * 200}
              y2={xyNormY * 200}
              stroke="#ffffff"
              strokeWidth="1.6"
              strokeOpacity="0.85"
            />
          </svg>

          {/* Sculpted 3D Monochrome XY Joystick Puck */}
          <div
            className="pointer-events-none absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full flex items-center justify-center"
            style={{
              left: `${xyNormX * 100}%`,
              top: `${xyNormY * 100}%`,
              background: 'radial-gradient(circle at 32% 28%, #ffffff 0%, #e4e4e7 58%, #a1a1aa 100%)',
              boxShadow:
                '0 4px 12px rgba(0,0,0,0.9), 0 0 0 1px rgba(255,255,255,0.65), inset 0 1px 1px rgba(255,255,255,0.98)',
            }}
          >
            <span className="w-2 h-2 rounded-full bg-black" />
          </div>
          <span className="pointer-events-none absolute top-2.5 left-3.5 text-[11px] font-display font-medium text-white/65">
            XY Morph
          </span>
          <span className="pointer-events-none absolute top-2.5 right-3.5 text-[11px] font-mono text-white/90 tabular-nums">
            {dspParams.pitchSemitones > 0 ? '+' : ''}
            {dspParams.pitchSemitones}st
          </span>
          {(dspParams.pitchSemitones !== 0 || dspParams.formantShift !== 0) && (
            <button
              type="button"
              onClick={() => {
                onUpdateParam('pitchSemitones', 0);
                onUpdateParam('formantShift', 0);
              }}
              aria-label="Center XY Morph Pad"
              className="absolute bottom-2 left-2.5 h-7 px-2.5 rounded-full bg-white/12 border border-white/20 text-[10px] font-mono text-white/90 hover:bg-white/20 inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Zero</span>
            </button>
          )}
          <span className="pointer-events-none absolute bottom-2.5 right-3.5 text-[11px] font-mono text-white/75 tabular-nums">
            F {dspParams.formantShift > 0 ? '+' : ''}
            {dspParams.formantShift}%
          </span>
        </div>
      </div>

      {/* Bento Signal Chain Rack */}
      <section
        aria-label="Signal Chain"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (draggedDockId !== null) {
            onAddModule(draggedDockId);
            onSelectFx(draggedDockId);
            setDraggedDockId(null);
            setDropTargetIndex(null);
          }
        }}
        className="flex-1 bento-panel rounded-[20px] p-4 flex flex-col gap-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2 className="font-display text-sm font-semibold text-[var(--studio-ink)]">
              Signal Chain
            </h2>
            <span className="text-[11px] font-mono text-[var(--studio-muted)] tabular-nums">
              {chain.filter((c) => !c.bypassed).length}/{chain.length} Active · Master Bus
            </span>
          </div>
          <span className="text-[11px] text-[var(--studio-muted)] hidden sm:inline">
            Drag to reorder · Select to sculpt
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3">
          {chain.map((item, idx) => {
            const def = FX_MODULE_CATALOG[item.id];
            const isSelected = selectedItem?.id === item.id;
            const isDropTarget = dropTargetIndex === idx;
            const summaryControls = def.controls.slice(0, 2);
            const gaugeRatio = getModuleGaugeRatio(item.id);

            return (
              <motion.div
                key={item.id}
                layout="position"
                transition={IOS_SPRING_CARD}
                data-testid={`fx-card-${item.id}`}
                draggable
                onDragStart={() => {
                  setDraggedIndex(idx);
                  setDraggedDockId(null);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDropTargetIndex(idx);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  handleTileDrop(idx);
                }}
                onDragEnd={() => {
                  setDraggedIndex(null);
                  setDropTargetIndex(null);
                }}
                className={`relative rounded-[16px] p-3.5 flex flex-col gap-3 select-none ${
                  isDropTarget
                    ? 'hw-module-selected ring-2 ring-[var(--studio-ink)]/45'
                    : isSelected
                      ? 'hw-module-selected'
                      : 'hw-module'
                } ${item.bypassed ? 'opacity-55' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label={`Select ${def.name}`}
                    aria-pressed={isSelected}
                    onClick={() => selectAndInspect(item.id)}
                    className="flex-1 min-w-0 flex items-center gap-2.5 text-left cursor-pointer rounded-xl -m-1 p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--studio-accent)]"
                  >
                    <GripVertical
                      className="hidden md:block w-3.5 h-3.5 text-[var(--studio-muted)] cursor-grab shrink-0"
                      aria-hidden="true"
                    />
                    <ModuleArcGauge
                      ratio={gaugeRatio}
                      color={def.accent}
                      bypassed={item.bypassed}
                      index={idx}
                    />
                    <div className="min-w-0">
                      <div className="font-display text-xs font-semibold text-[var(--studio-ink)] truncate">
                        {def.name}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--studio-muted)]">
                        {item.bypassed ? 'Bypassed' : 'Live'}
                      </div>
                    </div>
                  </button>

                  {/* Tactile Keycaps + iOS Spring UISwitch (zero nested interactive buttons) */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => onReorderChain(idx, idx - 1)}
                      aria-label={`Move ${def.name} earlier`}
                      className="h-9 w-9 lg:h-7 lg:w-7 inline-flex items-center justify-center rounded-full hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5 md:hidden" />
                      <ArrowLeft className="w-3 h-3 hidden md:block" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === chain.length - 1}
                      onClick={() => onReorderChain(idx, idx + 1)}
                      aria-label={`Move ${def.name} later`}
                      className="h-9 w-9 lg:h-7 lg:w-7 inline-flex items-center justify-center rounded-full hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] disabled:opacity-25 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5 md:hidden" />
                      <ArrowRight className="w-3 h-3 hidden md:block" />
                    </button>

                    {/* Recessed Milled iOS Spring Slide Switch */}
                    <button
                      type="button"
                      onClick={() => onToggleBypass(item.id)}
                      aria-label={`Toggle ${def.name} power`}
                      aria-pressed={!item.bypassed}
                      className="relative w-11 h-6 lg:w-10 lg:h-5 rounded-full hw-recess cursor-pointer shrink-0 flex items-center"
                    >
                      <span
                        className="absolute left-1.5 w-1.5 h-1.5 rounded-full transition-opacity"
                        style={{
                          backgroundColor: item.bypassed ? 'transparent' : 'var(--studio-ink)',
                        }}
                      />
                      <motion.span
                        animate={{ x: item.bypassed ? 4 : 22 }}
                        transition={IOS_SPRING_PILL}
                        className={`block w-4 h-4 lg:w-3.5 lg:h-3.5 rounded-full hw-switch-thumb ${
                          item.bypassed ? 'opacity-55' : ''
                        }`}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onRemoveModule(item.id)}
                      aria-label={`Remove ${def.name}`}
                      className="h-9 w-9 lg:h-7 lg:w-7 inline-flex items-center justify-center rounded-full hw-key hover:border-[var(--studio-ink)] hover:text-[var(--studio-ink)] text-[var(--studio-muted)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5 lg:w-3 lg:h-3" />
                    </button>
                  </div>
                </div>

                {/* Clean Tabular Macro Readout (tapping selects & opens mobile inspector) */}
                <button
                  type="button"
                  onClick={() => selectAndInspect(item.id)}
                  className="w-full flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[var(--studio-muted)] pt-2 border-t border-[var(--studio-border)] text-left cursor-pointer"
                >
                  {item.id === 'spatial3d' ? (
                    <span className="truncate text-[var(--studio-ink)]">{spatialSummary}</span>
                  ) : (
                    summaryControls.map((ctrl) => {
                      const v = dspParams[ctrl.key] as number;
                      const modified = Math.abs(v - ctrl.defaultVal) > ctrl.step * 0.4;
                      return (
                        <span key={ctrl.key} className="truncate">
                          {ctrl.label}{' '}
                          <span
                            className={
                              modified ? 'text-[var(--studio-ink)] font-semibold' : 'text-[var(--studio-ink)]/80'
                            }
                          >
                            {ctrl.format(v)}
                          </span>
                        </span>
                      );
                    })
                  )}
                </button>
              </motion.div>
            );
          })}
        </div>
      </section>
    </div>
  );

  // RIGHT CONTEXTUAL INSPECTOR with iOS Fluid Cross-Fade
  const inspectorContent =
    selectedItem && selectedDef ? (
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={selectedItem.id}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={IOS_VIEW_TRANSITION}
          className="space-y-4"
          data-testid="fx-inspector"
        >
          {/* Selected Module Header with Live Arc Gauge */}
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--studio-border)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <ModuleArcGauge
                ratio={getModuleGaugeRatio(selectedItem.id)}
                color={selectedDef.accent}
                bypassed={selectedItem.bypassed}
                index={selectedIndex}
              />
              <div className="min-w-0">
                <div className="font-display text-sm font-semibold text-[var(--studio-ink)] truncate">
                  {selectedDef.name}
                </div>
                <div className="text-[11px] font-mono text-[var(--studio-muted)]">
                  Slot #{selectedIndex + 1} · {selectedItem.bypassed ? 'Bypassed' : 'Active'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleBypass(selectedItem.id)}
                aria-label={`Toggle ${selectedDef.name} bypass`}
                aria-pressed={!selectedItem.bypassed}
                className="relative w-11 h-6 lg:w-10 lg:h-5 rounded-full hw-recess cursor-pointer flex items-center"
              >
                <span
                  className="absolute left-1.5 w-1.5 h-1.5 rounded-full transition-opacity"
                  style={{
                    backgroundColor: selectedItem.bypassed ? 'transparent' : 'var(--studio-ink)',
                  }}
                />
                <motion.span
                  animate={{ x: selectedItem.bypassed ? 4 : 22 }}
                  transition={IOS_SPRING_PILL}
                  className={`block w-4 h-4 lg:w-3.5 lg:h-3.5 rounded-full hw-switch-thumb ${
                    selectedItem.bypassed ? 'opacity-55' : ''
                  }`}
                />
              </button>
              <button
                type="button"
                onClick={resetSelectedModule}
                aria-label={`Reset ${selectedDef.name}`}
                title="Reset module defaults"
                className="h-9 w-9 lg:h-7 lg:w-7 inline-flex items-center justify-center rounded-full hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

        {/* Contextual Module Actions */}
        {selectedItem.id === 'pitch' && (
          <button
            type="button"
            onClick={() => onUpdateParam('reverse', !dspParams.reverse)}
            aria-pressed={dspParams.reverse}
            className={`w-full h-10 lg:h-9 rounded-full text-xs font-semibold cursor-pointer ${
              dspParams.reverse
                ? 'hw-key-accent'
                : 'hw-key text-[var(--studio-ink)]'
            }`}
          >
            Reverse Tape
          </button>
        )}

        {selectedItem.id === 'formant' && (
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl hw-recess">
            <span className="text-[11px] font-mono tabular-nums text-[var(--studio-muted)]">
              {detectedFormants
                ? `${detectedFormants.f1}/${detectedFormants.f2}/${detectedFormants.f3}Hz`
                : '520/1480/2550Hz'}
            </span>
            <button
              type="button"
              onClick={onMatchFormants}
              className="inline-flex items-center gap-1 h-9 lg:h-7 px-3 rounded-full hw-key-ink text-[11px] font-semibold cursor-pointer"
            >
              <Crosshair className="w-3 h-3" />
              <span>Match Voice</span>
            </button>
          </div>
        )}

        {selectedItem.id === 'spatial3d' && (
          <div className="space-y-2.5 p-3 rounded-xl hw-recess">
            <div className="text-xs font-mono tabular-nums text-[var(--studio-ink)]">
              {spatialSummary}
            </div>
            <button
              type="button"
              onClick={onOpenSpatialTab}
              className="w-full h-10 lg:h-9 rounded-full hw-key-accent text-xs font-semibold cursor-pointer"
            >
              Open 3D Sphere
            </button>
          </div>
        )}

        {/* Dot-Track Precision Sliders */}
        {selectedDef.controls.length > 0 && (
          <div className="space-y-3.5">
            {selectedDef.controls.map((ctrl) => (
              <ParamSlider
                key={ctrl.key}
                id={`fx-${selectedItem.id}-${ctrl.key}`}
                label={ctrl.label}
                value={dspParams[ctrl.key] as number}
                min={ctrl.min}
                max={ctrl.max}
                step={ctrl.step}
                defaultVal={ctrl.defaultVal}
                accentColor={selectedDef.accent}
                format={ctrl.format}
                onChange={(v) => onUpdateParam(ctrl.key, v as never)}
              />
            ))}
          </div>
        )}

        <div className="pt-2.5 border-t border-[var(--studio-border)] flex items-center justify-between text-[10px] font-mono text-[var(--studio-muted)]">
          <span>Click value to type</span>
          <span>2× click resets</span>
        </div>
        </motion.div>
      </AnimatePresence>
    ) : (
      <div className="py-8 text-center text-xs font-mono text-[var(--studio-muted)]">
        Add an FX module to inspect
      </div>
    );

  return (
    <StudioPaneLayout
      leftTitle="Sources & FX"
      inspectorTitle={selectedDef ? selectedDef.shortName : 'Inspector'}
      left={leftContent}
      center={centerContent}
      inspector={inspectorContent}
      {...shellProps}
    />
  );
};
