import React, { useEffect, useRef } from 'react';
import {
  Check,
  Mic,
  Pause,
  Play,
  Redo2,
  Repeat,
  Square,
  Undo2,
  Upload,
  Waves,
} from 'lucide-react';
import { studioEngine } from '../dsp/audioEngine';

interface BottomTransportDockProps {
  clipName: string;
  durationSec: number;
  sampleRate: number;
  hasAudio: boolean;
  isPlaying: boolean;
  isRecording: boolean;
  isLooping: boolean;
  peakDb: string;
  rmsDb: string;
  detectedF0: number | null;
  detectedNote: string;
  regionInRatio: number;
  regionOutRatio: number;
  bufferRevision: number;
  undoCount: number;
  redoCount: number;
  saveStatus: 'saved' | 'saving';
  lastSavedTime: string;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onToggleRecord: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onUploadFile: (file: File) => void;
  onSynthVoice: () => void;
}

const VU_ROWS = 8;

export const BottomTransportDock: React.FC<BottomTransportDockProps> = React.memo(({
  clipName,
  durationSec,
  sampleRate,
  hasAudio,
  isPlaying,
  isRecording,
  isLooping,
  peakDb,
  rmsDb,
  detectedF0,
  detectedNote,
  regionInRatio,
  regionOutRatio,
  bufferRevision,
  undoCount,
  redoCount,
  saveStatus,
  lastSavedTime,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onToggleRecord,
  onUndo,
  onRedo,
  onUploadFile,
  onSynthVoice,
}) => {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);
  const vuRowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const scrubPointerIdRef = useRef<number | null>(null);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const peakCacheRef = useRef<{
    rev: number;
    barCount: number;
    peaks: Float32Array;
  }>({ rev: -1, barCount: 0, peaks: new Float32Array(0) });
  const dirtyRef = useRef(true);
  const drawNowRef = useRef<(() => void) | null>(null);
  const durationRef = useRef(durationSec);
  durationRef.current = durationSec;

  // Track canvas container dimensions via ResizeObserver (avoids per-frame layout reflow)
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const syncSize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width * dpr));
      const h = Math.max(40, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      sizeRef.current = { w, h, dpr };
      dirtyRef.current = true;
      drawNowRef.current?.();
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // Zero-re-render RAF loop with peak caching and idle skip
  useEffect(() => {
    dirtyRef.current = true;
    let rafId = 0;
    let lastPlayhead = -1;
    let lastLitRows = -1;
    let smoothVu = 0;
    const timeData = new Uint8Array(256);

    const drawFrame = () => {
      const canvas = waveCanvasRef.current;
      const samples = studioEngine.sourceSamples;
      const curPlayhead = studioEngine.readPlayhead;
      const needsCanvasDraw =
        dirtyRef.current || (samples && samples.length > 0 && curPlayhead !== lastPlayhead);

      if (canvas && needsCanvasDraw) {
        dirtyRef.current = false;
        lastPlayhead = curPlayhead;
        const { w, h, dpr } = sizeRef.current;
        if (w > 0 && h > 0) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#000000';
            ctx.fillRect(0, 0, w, h);

            // Monochrome dotted baseline
            ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
            for (let dx = 4 * dpr; dx < w; dx += 6 * dpr) {
              ctx.fillRect(dx, h / 2 - 0.75 * dpr, 1.5 * dpr, 1.5 * dpr);
            }

            if (samples && samples.length > 0) {
              const rx1 = regionInRatio * w;
              const rx2 = regionOutRatio * w;
              if (regionInRatio > 0.002 || regionOutRatio < 0.998) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
                ctx.fillRect(rx1, 0, Math.max(2, rx2 - rx1), h);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(rx1, 0, 2 * dpr, h);
                ctx.fillRect(Math.max(0, rx2 - 2 * dpr), 0, 2 * dpr, h);
              }

              // Cached bar peaks (computed once per buffer/resize instead of 60x/sec)
              const barSpacing = Math.max(2.5 * dpr, 3 * dpr);
              const barCount = Math.max(48, Math.floor(w / barSpacing));
              let cache = peakCacheRef.current;
              if (cache.rev !== bufferRevision || cache.barCount !== barCount) {
                const peaks = new Float32Array(barCount);
                const step = Math.max(1, Math.floor(samples.length / barCount));
                const innerStride = Math.max(1, Math.floor(step / 64));
                for (let b = 0; b < barCount; b++) {
                  const start = Math.floor((b / barCount) * samples.length);
                  const end = Math.min(samples.length, start + step);
                  let peak = 0;
                  for (let i = start; i < end; i += innerStride) {
                    const a = Math.abs(samples[i]);
                    if (a > peak) peak = a;
                  }
                  peaks[b] = peak;
                }
                cache = { rev: bufferRevision, barCount, peaks };
                peakCacheRef.current = cache;
              }

              const ratioNow = curPlayhead / Math.max(1, samples.length);
              const bw = Math.max(1.4 * dpr, barSpacing - 1.4 * dpr);
              const maxBarH = h - 10 * dpr;

              for (let b = 0; b < barCount; b++) {
                const x = (b / barCount) * w + 1 * dpr;
                const bh = Math.max(2 * dpr, cache.peaks[b] * maxBarH);
                const played = b / barCount <= ratioNow;
                ctx.fillStyle = played ? '#ffffff' : 'rgba(255, 255, 255, 0.34)';
                ctx.fillRect(x, (h - bh) / 2, bw, bh);
              }

              // Stark white playhead needle with cap dot
              const px = Math.max(1 * dpr, Math.min(w - 2 * dpr, ratioNow * w));
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(px - 0.85 * dpr, 0, 1.8 * dpr, h);
              ctx.beginPath();
              ctx.arc(px, 4.5 * dpr, 2.8 * dpr, 0, Math.PI * 2);
              ctx.fill();

              if (timeLabelRef.current) {
                const curTime = curPlayhead / Math.max(1, studioEngine.sourceSampleRate);
                timeLabelRef.current.textContent = `${curTime.toFixed(2)}s / ${durationRef.current.toFixed(2)}s`;
              }
            } else {
              if (timeLabelRef.current) {
                timeLabelRef.current.textContent = `0.00s / ${durationRef.current.toFixed(2)}s`;
              }
              // Only show centered hint on wide desktop canvas (mobile shows quick buttons cleanly)
              if (w >= 460 * dpr) {
                ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
                ctx.font = `500 ${10 * dpr}px "JetBrains Mono", monospace`;
                ctx.textAlign = 'center';
                ctx.fillText('DROP AUDIO · REC · SYNTH', w / 2, h / 2 + 3.5 * dpr);
              }
            }
          }
        }
      }

      // Direct DOM VU LED update (zero React state churn)
      let litRows = 0;
      if (studioEngine.analyser && (isPlaying || isRecording)) {
        studioEngine.analyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const s = (timeData[i] - 128) / 128;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        smoothVu = smoothVu * 0.72 + Math.min(1, rms * 2.5) * 0.28;
        litRows = Math.round(smoothVu * VU_ROWS);
      } else if (smoothVu > 0.01) {
        smoothVu *= 0.82;
        litRows = Math.round(smoothVu * VU_ROWS);
      } else {
        smoothVu = 0;
        litRows = 0;
      }

      if (litRows !== lastLitRows) {
        lastLitRows = litRows;
        for (let idx = 0; idx < VU_ROWS; idx++) {
          const rowEl = vuRowRefs.current[idx];
          if (!rowEl) continue;
          const active = idx < litRows;
          rowEl.dataset.active = active ? '1' : '0';
        }
      }

      if (isPlaying || isRecording || smoothVu > 0.01) {
        rafId = requestAnimationFrame(drawFrame);
      } else {
        rafId = 0;
      }
    };

    drawNowRef.current = drawFrame;
    rafId = requestAnimationFrame(drawFrame);
    return () => {
      drawNowRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [bufferRevision, regionInRatio, regionOutRatio, isPlaying, isRecording, durationSec]);

  const scrub = (clientX: number) => {
    const canvas = waveCanvasRef.current;
    const samples = studioEngine.sourceSamples;
    if (!canvas || !samples || samples.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(0.999, (clientX - rect.left) / rect.width));
    studioEngine.readPlayhead = Math.floor(ratio * samples.length);
    dirtyRef.current = true;
    drawNowRef.current?.();
  };

  return (
    <section
      aria-label="Timeline and Transport"
      className="bento-panel rounded-[20px] px-3 py-2.5 shrink-0"
    >
      <div className="flex flex-col lg:flex-row lg:items-center gap-2.5">
        {/* Left Edge Transport Cluster */}
        <div className="flex items-center justify-between lg:justify-start gap-1.5 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={!hasAudio}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              className={`inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] px-4 sm:px-5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                isPlaying
                  ? 'hw-key-accent'
                  : hasAudio
                    ? 'hw-key-ink'
                    : 'hw-key text-[var(--studio-muted)]'
              }`}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{isPlaying ? 'Pause' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={onStop}
              disabled={!hasAudio}
              aria-label="Stop"
              className="inline-flex items-center justify-center h-11 w-11 rounded-full hw-key text-[var(--studio-ink)] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleRecord}
              aria-label={isRecording ? 'Stop Recording' : 'Record Mic'}
              className={`inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                isRecording ? 'hw-key-accent' : 'hw-key text-[var(--studio-ink)]'
              }`}
            >
              <Mic className="w-4 h-4" />
              <span className="hidden sm:inline">{isRecording ? 'Stop' : 'Rec'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleLoop}
              aria-label="Toggle Loop"
              aria-pressed={isLooping}
              className={`inline-flex items-center justify-center h-11 w-11 rounded-full cursor-pointer shrink-0 ${
                isLooping
                  ? 'hw-recess text-[var(--studio-ink)] border-[var(--studio-border-strong)]'
                  : 'hw-key text-[var(--studio-muted)]'
              }`}
            >
              <Repeat className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 lg:ml-1">
            <button
              type="button"
              disabled={undoCount === 0}
              onClick={onUndo}
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              className="inline-flex items-center justify-center h-11 w-11 rounded-full hw-key text-[var(--studio-ink)] disabled:opacity-30 cursor-pointer shrink-0"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={redoCount === 0}
              onClick={onRedo}
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
              className="inline-flex items-center justify-center h-11 w-11 rounded-full hw-key text-[var(--studio-ink)] disabled:opacity-30 cursor-pointer shrink-0"
            >
              <Redo2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center Master Scrubbable AMOLED Waveform Timeline + Monochrome LED VU */}
        <div className="flex-1 min-w-0 flex items-center gap-2">
          <div className="relative flex-1 h-12 lg:h-14 rounded-[14px] overflow-hidden oled-well">
            <canvas
              ref={waveCanvasRef}
              data-testid="transport-waveform"
              className="w-full h-full block touch-canvas cursor-crosshair"
              onPointerDown={(e) => {
                if (!hasAudio) return;
                scrubPointerIdRef.current = e.pointerId;
                e.currentTarget.setPointerCapture(e.pointerId);
                scrub(e.clientX);
              }}
              onPointerMove={(e) => {
                if (scrubPointerIdRef.current === e.pointerId) {
                  scrub(e.clientX);
                }
              }}
              onPointerUp={(e) => {
                if (scrubPointerIdRef.current === e.pointerId) {
                  scrubPointerIdRef.current = null;
                }
              }}
              onPointerCancel={() => {
                scrubPointerIdRef.current = null;
              }}
            />
            <span className="pointer-events-none absolute top-1.5 left-2.5 text-[10px] font-mono text-white/60 truncate max-w-[130px] sm:max-w-[180px]">
              {clipName}
            </span>
            <span
              ref={timeLabelRef}
              className="pointer-events-none absolute bottom-1.5 right-2.5 text-[10px] font-mono tabular-nums text-white/85"
            >
              0.00s / {durationSec.toFixed(2)}s
            </span>
          </div>

          {/* 2x8 Monochrome AMOLED Stereo LED VU Array */}
          <div
            aria-label="Output Level"
            className="w-5 h-12 lg:h-14 rounded-[10px] oled-well p-1 overflow-hidden flex flex-col-reverse justify-between shrink-0"
          >
            {Array.from({ length: VU_ROWS }).map((_, idx) => (
              <div
                key={idx}
                ref={(el) => {
                  vuRowRefs.current[idx] = el;
                }}
                data-active="0"
                className="group flex items-center justify-between gap-0.5"
              >
                <span className="w-[4.5px] h-[4.5px] rounded-full bg-white/15 group-data-[active=1]:bg-white transition-opacity duration-75" />
                <span className="w-[4.5px] h-[4.5px] rounded-full bg-white/15 group-data-[active=1]:bg-white transition-opacity duration-75" />
              </div>
            ))}
          </div>
        </div>

        {/* Mobile Quick Audio Load Row when Empty (immediately usable above the fold on touch devices) */}
        {!hasAudio && (
          <div className="lg:hidden grid grid-cols-2 gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onUploadFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={onSynthVoice}
              className="h-11 px-4 rounded-full text-xs font-semibold hw-key-accent inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Waves className="w-4 h-4" />
              <span>Synth Voice</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-11 px-4 rounded-full text-xs font-semibold hw-key text-[var(--studio-ink)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Load Audio</span>
            </button>
          </div>
        )}

        {/* Right Telemetry + Local Auto-Save Status */}
        <div className="flex items-center justify-between lg:flex-col lg:items-end lg:justify-center gap-1 shrink-0 text-[11px] font-mono tabular-nums text-[var(--studio-muted)] lg:min-w-[180px]">
          <div className="flex items-center gap-1.5">
            <span className="text-[var(--studio-ink)] font-medium">
              {detectedF0 ? `${Math.round(detectedF0)}Hz ${detectedNote}` : 'F0 --'}
            </span>
            <span>·</span>
            <span>{(sampleRate / 1000).toFixed(1)}kHz</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="hidden sm:inline">Pk {peakDb} / RMS {rmsDb}dB</span>
            <span className="hidden sm:inline">·</span>
            <span
              data-testid="autosave-status"
              className="inline-flex items-center gap-1 text-[var(--studio-ink)]"
            >
              <Check className="w-3 h-3 text-[var(--studio-ink)]" />
              <span>{saveStatus === 'saving' ? 'Saving' : `Saved ${lastSavedTime}`}</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
});
