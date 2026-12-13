import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Mic,
  Pause,
  Play,
  Redo2,
  Repeat,
  SlidersHorizontal,
  Square,
  Undo2,
  Upload,
  Waves,
  X,
} from 'lucide-react';
import { studioEngine } from '../dsp/audioEngine';
import {
  formatRecordingClock,
  MicDeviceOption,
  MicRecordingOptions,
} from '../dsp/recordingUtils';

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
  micOptions: MicRecordingOptions;
  micDevices: MicDeviceOption[];
  activeMicLabel: string;
  onChangeMicOptions: (patch: Partial<MicRecordingOptions>) => void;
  onRefreshMicDevices: () => void;
  onTogglePlay: () => void;
  onStop: () => void;
  onToggleLoop: () => void;
  onToggleRecord: () => void;
  onCancelRecord: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onUploadFile: (files: FileList | File[]) => void;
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
  micOptions,
  micDevices,
  activeMicLabel,
  onChangeMicOptions,
  onRefreshMicDevices,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onToggleRecord,
  onCancelRecord,
  onUndo,
  onRedo,
  onUploadFile,
  onSynthVoice,
}) => {
  const [micMenuOpen, setMicMenuOpen] = useState(false);
  const micMenuRef = useRef<HTMLDivElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);
  const clipBadgeRef = useRef<HTMLSpanElement | null>(null);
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

  // Close mic setup popover on outside click or Escape
  useEffect(() => {
    if (!micMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (micMenuRef.current && !micMenuRef.current.contains(e.target as Node)) {
        setMicMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMicMenuOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [micMenuOpen]);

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
        isRecording ||
        dirtyRef.current ||
        (samples && samples.length > 0 && curPlayhead !== lastPlayhead);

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

            if (isRecording) {
              // Live scrolling monochrome recording waveform
              const peaks = studioEngine.liveRecPeaks;
              const barSpacing = Math.max(2.5 * dpr, 3 * dpr);
              const barCount = Math.max(48, Math.floor(w / barSpacing));
              const bw = Math.max(1.4 * dpr, barSpacing - 1.4 * dpr);
              const maxBarH = h - 10 * dpr;
              const startIdx = Math.max(0, peaks.length - barCount);
              const visibleCount = Math.min(barCount, peaks.length);
              const rightOffset = barCount - visibleCount;

              for (let b = 0; b < visibleCount; b++) {
                const pk = peaks[startIdx + b] ?? 0;
                const x = ((rightOffset + b) / barCount) * w + 1 * dpr;
                const bh = Math.max(2 * dpr, Math.min(1, pk * 1.15) * maxBarH);
                const isHot = pk >= 0.96;
                ctx.fillStyle = isHot ? '#ffffff' : 'rgba(255, 255, 255, 0.85)';
                ctx.fillRect(x, (h - bh) / 2, bw, bh);
              }

              // Live recording edge cursor on right
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(w - 2 * dpr, 0, 2 * dpr, h);

              if (timeLabelRef.current) {
                const elapsed =
                  studioEngine.recordingStartedAt > 0
                    ? (performance.now() - studioEngine.recordingStartedAt) / 1000
                    : 0;
                timeLabelRef.current.textContent = `REC ${formatRecordingClock(elapsed)}`;
              }
              if (clipBadgeRef.current) {
                clipBadgeRef.current.style.opacity = studioEngine.recordingClipped ? '1' : '0';
              }
            } else if (samples && samples.length > 0) {
              if (clipBadgeRef.current) {
                clipBadgeRef.current.style.opacity = '0';
              }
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
              if (clipBadgeRef.current) {
                clipBadgeRef.current.style.opacity = '0';
              }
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

      // Direct DOM VU LED update (zero React state churn) using isolated active analyser
      let litRows = 0;
      const activeAnalyser = studioEngine.getActiveAnalyser();
      if (activeAnalyser && (isPlaying || isRecording)) {
        activeAnalyser.getByteTimeDomainData(timeData);
        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const s = (timeData[i] - 128) / 128;
          sumSq += s * s;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        smoothVu = smoothVu * 0.72 + Math.min(1, rms * 2.8) * 0.28;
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
    drawFrame();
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
              disabled={!hasAudio || isRecording}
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
              onClick={isRecording ? onToggleRecord : onStop}
              disabled={!hasAudio && !isRecording}
              aria-label={isRecording ? 'Stop & Save Recording' : 'Stop'}
              className="inline-flex items-center justify-center h-11 w-11 rounded-full hw-key text-[var(--studio-ink)] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0"
            >
              <Square className="w-3.5 h-3.5" />
            </button>

            {/* Record Button + Mic Settings Popover + Discard */}
            <div ref={micMenuRef} className="relative flex items-center gap-1">
              <button
                type="button"
                onClick={onToggleRecord}
                aria-label={isRecording ? 'Stop Recording' : 'Record Mic'}
                aria-pressed={isRecording}
                data-testid="transport-rec-btn"
                className={`inline-flex items-center justify-center gap-1.5 h-11 min-w-[44px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  isRecording ? 'hw-key-accent' : 'hw-key text-[var(--studio-ink)]'
                }`}
              >
                {isRecording ? (
                  <span className="w-2.5 h-2.5 rounded-full bg-current animate-pulse shrink-0" />
                ) : (
                  <Mic className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{isRecording ? 'Stop' : 'Rec'}</span>
              </button>

              {isRecording ? (
                <button
                  type="button"
                  onClick={onCancelRecord}
                  aria-label="Discard Recording"
                  title="Discard Take"
                  data-testid="transport-discard-rec-btn"
                  className="inline-flex items-center justify-center h-11 w-10 rounded-full hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const next = !micMenuOpen;
                    setMicMenuOpen(next);
                    if (next) onRefreshMicDevices();
                  }}
                  aria-label="Mic Setup"
                  aria-expanded={micMenuOpen}
                  data-testid="mic-settings-btn"
                  title="Microphone Input & Gain Setup"
                  className={`inline-flex items-center justify-center h-11 w-10 rounded-full cursor-pointer shrink-0 ${
                    micMenuOpen
                      ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                      : 'hw-key text-[var(--studio-muted)] hover:text-[var(--studio-ink)]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                </button>
              )}

              {micMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 bg-black/50 backdrop-blur-[2px] z-[65] lg:hidden"
                    onClick={() => setMicMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    role="dialog"
                    aria-label="Microphone Setup"
                    data-testid="mic-settings-popover"
                    className="fixed inset-x-3 top-16 z-[70] lg:absolute lg:inset-x-auto lg:left-0 lg:top-auto lg:bottom-14 lg:w-[300px] lg:z-50 bento-panel rounded-2xl p-3.5 border border-[var(--studio-border-strong)] shadow-2xl space-y-3"
                  >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 text-[var(--studio-ink)]" />
                      <span className="text-xs font-semibold text-[var(--studio-ink)]">
                        Mic Setup
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMicMenuOpen(false)}
                      aria-label="Close Mic Setup"
                      className="w-6 h-6 rounded-full hw-key flex items-center justify-center text-[var(--studio-muted)] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Input Device Selector */}
                  <div className="space-y-1">
                    <label
                      htmlFor="mic-device-select"
                      className="block text-[10px] font-medium uppercase tracking-wider text-[var(--studio-muted)]"
                    >
                      Input Device
                    </label>
                    <select
                      id="mic-device-select"
                      value={micOptions.deviceId}
                      onChange={(e) => onChangeMicOptions({ deviceId: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-xl bg-[var(--studio-well)] border border-[var(--studio-border)] text-xs text-[var(--studio-ink)] outline-none focus:border-[var(--studio-ink)]"
                    >
                      <option value="default">System Default Mic</option>
                      {micDevices
                        .filter((d) => d.deviceId !== 'default')
                        .map((d) => (
                          <option key={d.deviceId} value={d.deviceId}>
                            {d.label}
                          </option>
                        ))}
                    </select>
                  </div>

                  {/* Capture Mode: Voice Clean vs Raw Studio */}
                  <div className="space-y-1">
                    <span className="block text-[10px] font-medium uppercase tracking-wider text-[var(--studio-muted)]">
                      Capture Profile
                    </span>
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-full hw-recess">
                      <button
                        type="button"
                        onClick={() => onChangeMicOptions({ mode: 'voice' })}
                        className={`h-7 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                          micOptions.mode === 'voice'
                            ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                            : 'text-[var(--studio-muted)]'
                        }`}
                      >
                        Voice Clean
                      </button>
                      <button
                        type="button"
                        onClick={() => onChangeMicOptions({ mode: 'studio' })}
                        className={`h-7 rounded-full text-[11px] font-semibold cursor-pointer transition ${
                          micOptions.mode === 'studio'
                            ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                            : 'text-[var(--studio-muted)]'
                        }`}
                      >
                        Raw Studio
                      </button>
                    </div>
                  </div>

                  {/* Input Gain Slider */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[var(--studio-muted)] font-medium">Input Gain</span>
                      <span className="font-mono text-[var(--studio-ink)] tabular-nums">
                        {micOptions.inputGainDb > 0
                          ? `+${micOptions.inputGainDb}`
                          : micOptions.inputGainDb}{' '}
                        dB
                      </span>
                    </div>
                    <div className="relative h-7 flex items-center">
                      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-1.5 rounded-full bg-[var(--studio-border-strong)] overflow-hidden pointer-events-none">
                        <div
                          className="h-full bg-[var(--studio-ink)]"
                          style={{
                            width: `${((micOptions.inputGainDb + 12) / 36) * 100}%`,
                          }}
                        />
                      </div>
                      <input
                        type="range"
                        aria-label="Mic Input Gain"
                        min={-12}
                        max={24}
                        step={1}
                        value={micOptions.inputGainDb}
                        onChange={(e) => onChangeMicOptions({ inputGainDb: Number(e.target.value) })}
                        className="studio-fader w-full"
                      />
                    </div>
                  </div>

                  {/* Smart Auto-Level + Mixer Overdub Monitoring */}
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      aria-pressed={micOptions.autoLevel}
                      onClick={() => onChangeMicOptions({ autoLevel: !micOptions.autoLevel })}
                      className={`h-8 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer ${
                        micOptions.autoLevel
                          ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                          : 'hw-key text-[var(--studio-muted)]'
                      }`}
                    >
                      Auto-Level
                    </button>
                    <button
                      type="button"
                      aria-pressed={micOptions.monitorBacking}
                      onClick={() =>
                        onChangeMicOptions({ monitorBacking: !micOptions.monitorBacking })
                      }
                      className={`h-8 rounded-full px-2.5 text-[11px] font-semibold cursor-pointer ${
                        micOptions.monitorBacking
                          ? 'hw-key-ink text-[var(--studio-accent-ink)]'
                          : 'hw-key text-[var(--studio-muted)]'
                      }`}
                    >
                      Monitor Mix
                    </button>
                  </div>
                </div>
                </>
              )}
            </div>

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
          <div
            className={`relative flex-1 h-12 lg:h-14 rounded-[14px] overflow-hidden oled-well ${
              isRecording ? 'ring-1 ring-white/80' : ''
            }`}
          >
            <canvas
              ref={waveCanvasRef}
              data-testid="transport-waveform"
              className="w-full h-full block touch-canvas cursor-crosshair"
              onPointerDown={(e) => {
                if (!hasAudio || isRecording) return;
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
            <span className="pointer-events-none absolute top-1.5 left-2.5 text-[10px] font-mono text-white/75 truncate max-w-[160px] sm:max-w-[220px] inline-flex items-center gap-1.5">
              {isRecording && (
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse shrink-0" />
              )}
              <span className="truncate">
                {isRecording ? `LIVE · ${activeMicLabel || 'Mic'}` : clipName}
              </span>
            </span>
            <span
              ref={clipBadgeRef}
              style={{ opacity: 0 }}
              className="pointer-events-none absolute top-1.5 right-2.5 px-1.5 py-0.5 rounded bg-white text-black text-[9px] font-mono font-bold tracking-wider transition-opacity"
            >
              CLIP
            </span>
            <span
              ref={timeLabelRef}
              data-testid="transport-time-label"
              className="pointer-events-none absolute bottom-1.5 right-2.5 text-[10px] font-mono tabular-nums text-white/90"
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
