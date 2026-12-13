import React, { useEffect, useRef, useState } from 'react';
import { Copy, Download, Magnet, Play, Scissors } from 'lucide-react';
import {
  detectNextWordBounds,
  encodeChannelsToWavBytes,
  findNearestZeroCrossing,
} from '../dsp/analysis';
import { studioEngine } from '../dsp/audioEngine';
import {
  applyChopperSamples,
  applyDeEsserSamples,
  applyDePlosiveSamples,
  applyDenoiseSamples,
  applyGainDbSamples,
  applyHarmonicExciterSamples,
  applyReversePreverbSamples,
  applyStutterGlitchSamples,
  applyTapeStopSamples,
  autoTuneSegment,
  cropSamples,
  duplicateSamples,
  fadeSamples,
  getRegionBounds,
  granularTimeStretch,
  invertPhaseSamples,
  normalizeSamples,
  pitchShiftSegment,
  removeDcOffsetSamples,
  reverseSamples,
  spliceSegment,
  stripSilenceSamples,
  varispeedResample,
} from '../dsp/bufferOps';
import { ParamSlider } from './ParamSlider';
import { StudioPaneLayout, StudioShellSlotProps } from './StudioPaneLayout';

interface SplicerViewProps extends StudioShellSlotProps {
  hasAudio: boolean;
  sampleRate: number;
  regionInRatio: number;
  regionOutRatio: number;
  snapZeroX: boolean;
  bufferRevision: number;
  onToggleSnapZeroX: () => void;
  onSetRegion: (inRatio: number, outRatio: number) => void;
  onCommitEdit: (
    nextSamples: Float32Array,
    label: string,
    nextInRatio?: number,
    nextOutRatio?: number
  ) => void;
  onPlayRegion: () => void;
  onBakeFx: () => void;
}

export const SplicerView: React.FC<SplicerViewProps> = ({
  hasAudio,
  sampleRate,
  regionInRatio,
  regionOutRatio,
  snapZeroX,
  bufferRevision,
  onToggleSnapZeroX,
  onSetRegion,
  onCommitEdit,
  onPlayRegion,
  onBakeFx,
  ...shellProps
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<'none' | 'in' | 'out' | 'sweep'>('none');
  const activePointerIdRef = useRef<number | null>(null);
  const sweepAnchorRef = useRef(0);
  const regionRef = useRef({ inR: regionInRatio, outR: regionOutRatio });
  regionRef.current = { inR: regionInRatio, outR: regionOutRatio };
  const wordCursorRef = useRef(0);

  const [clipboard, setClipboard] = useState<Float32Array | null>(null);
  const [stretchRatio, setStretchRatio] = useState(1.0);
  const [pitchSemi, setPitchSemi] = useState(0);
  const [gainDb, setGainDb] = useState(3);
  const [chopHz, setChopHz] = useState(12);
  const [statusLabel, setStatusLabel] = useState('');

  const samples = studioEngine.sourceSamples;
  const totalSec = samples ? samples.length / Math.max(1, sampleRate) : 0;
  const inSec = regionInRatio * totalSec;
  const outSec = regionOutRatio * totalSec;
  const spanSec = Math.max(0, outSec - inSec);

  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const peakCacheRef = useRef<{
    rev: number;
    w: number;
    mins: Float32Array;
    maxs: Float32Array;
  }>({ rev: -1, w: 0, mins: new Float32Array(0), maxs: new Float32Array(0) });
  const dirtyRef = useRef(true);
  const drawNowRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const syncSize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(180, Math.floor(rect.width * dpr));
      const h = Math.max(160, Math.floor(rect.height * dpr));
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

  useEffect(() => {
    dirtyRef.current = true;
    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let lastPlayhead = -1;

    const draw = () => {
      if (disposed) return;
      const canvas = canvasRef.current;
      const data = studioEngine.sourceSamples;
      const curPlayhead = studioEngine.readPlayhead;
      const shouldDraw =
        dirtyRef.current || (data && data.length > 0 && curPlayhead !== lastPlayhead);

      if (canvas && shouldDraw) {
        dirtyRef.current = false;
        lastPlayhead = curPlayhead;
        const { w, h, dpr } = sizeRef.current;
        const ctx = w > 0 && h > 0 ? canvas.getContext('2d') : null;
        if (ctx) {
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, w, h);

          ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
          ctx.lineWidth = 1;
          for (let i = 1; i < 8; i++) {
            const gx = (i / 8) * w;
            ctx.beginPath();
            ctx.moveTo(gx, 0);
            ctx.lineTo(gx, h);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.moveTo(0, h / 2);
          ctx.lineTo(w, h / 2);
          ctx.stroke();

          if (data && data.length > 0) {
            const xIn = regionInRatio * w;
            const xOut = regionOutRatio * w;

            ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
            ctx.fillRect(0, 0, xIn, h);
            ctx.fillRect(xOut, 0, w - xOut, h);

            ctx.fillStyle = 'rgba(255, 255, 255, 0.1)';
            ctx.fillRect(xIn, 0, Math.max(2, xOut - xIn), h);

            let cache = peakCacheRef.current;
            if (cache.rev !== bufferRevision || cache.w !== w) {
              const mins = new Float32Array(w);
              const maxs = new Float32Array(w);
              const step = Math.max(1, Math.floor(data.length / w));
              const stride = Math.max(1, Math.floor(step / 48));
              for (let x = 0; x < w; x++) {
                const start = Math.floor((x / w) * data.length);
                const end = Math.min(data.length, start + step);
                let min = 1;
                let max = -1;
                for (let i = start; i < end; i += stride) {
                  const v = data[i];
                  if (v < min) min = v;
                  if (v > max) max = v;
                }
                mins[x] = min;
                maxs[x] = max;
              }
              cache = { rev: bufferRevision, w, mins, maxs };
              peakCacheRef.current = cache;
            }

            const usableH = h - 16 * dpr;
            const topPad = 8 * dpr;
            for (let x = 0; x < w; x++) {
              const inside = x >= xIn && x <= xOut;
              ctx.fillStyle = inside ? '#ffffff' : '#3f3f46';
              const yTop = (1 - cache.maxs[x]) * 0.5 * usableH + topPad;
              const yBot = (1 - cache.mins[x]) * 0.5 * usableH + topPad;
              ctx.fillRect(x, yTop, 1, Math.max(1.5 * dpr, yBot - yTop));
            }

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(xIn, 0, 2.5 * dpr, h);
            ctx.fillRect(Math.max(0, xOut - 2.5 * dpr), 0, 2.5 * dpr, h);

            // Top IN/OUT handle badges
            ctx.fillRect(xIn, 0, 28 * dpr, 18 * dpr);
            ctx.fillRect(Math.max(0, xOut - 32 * dpr), 0, 32 * dpr, 18 * dpr);
            ctx.fillStyle = '#000000';
            ctx.font = `bold ${9 * dpr}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'left';
            ctx.fillText('IN', xIn + 6 * dpr, 12.5 * dpr);
            ctx.fillText('OUT', Math.max(4 * dpr, xOut - 27 * dpr), 12.5 * dpr);

            // Bottom circular thumb-grab indicators for touch handles
            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(xIn + 1.25 * dpr, h - 10 * dpr, 5.5 * dpr, 0, Math.PI * 2);
            ctx.arc(Math.max(5.5 * dpr, xOut - 1.25 * dpr), h - 10 * dpr, 5.5 * dpr, 0, Math.PI * 2);
            ctx.fill();

            const px = (curPlayhead / data.length) * w;
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.fillRect(px, 0, 1.5 * dpr, h);
          } else {
            ctx.fillStyle = 'rgba(255,255,255,0.36)';
            ctx.font = `${12 * dpr}px "JetBrains Mono", monospace`;
            ctx.textAlign = 'center';
            ctx.fillText('LOAD OR SYNTH AUDIO TO SPLICE', w / 2, h / 2 + 4 * dpr);
          }
        }
      }

      if (studioEngine.isPlaying) {
        rafId = requestAnimationFrame(draw);
      } else if (data && data.length > 0) {
        timerId = window.setTimeout(() => {
          if (!disposed) {
            rafId = requestAnimationFrame(draw);
          }
        }, 180);
      }
    };

    drawNowRef.current = draw;
    rafId = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      drawNowRef.current = null;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [regionInRatio, regionOutRatio, bufferRevision]);

  const getRatioFromClientX = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  // Tesler's Law: auto-snap region edges to nearest zero-crossing on pointer up
  const applyOptionalZeroSnap = (inR: number, outR: number) => {
    const d = studioEngine.sourceSamples;
    if (!snapZeroX || !d || d.length < 128) {
      onSetRegion(inR, outR);
      return;
    }
    const { sIn, sOut } = getRegionBounds(d.length, inR, outR);
    const zIn = findNearestZeroCrossing(d, sIn);
    const zOut = Math.max(zIn + 64, findNearestZeroCrossing(d, sOut));
    onSetRegion(zIn / d.length, Math.min(1, zOut / d.length));
  };

  const runRegionOp = (
    label: string,
    transform: (
      seg: Float32Array,
      sIn: number,
      sOut: number,
      full: Float32Array
    ) => { data: Float32Array; inR?: number; outR?: number } | null
  ) => {
    const data = studioEngine.sourceSamples;
    if (!data || data.length < 64) return;
    const { sIn, sOut } = getRegionBounds(data.length, regionInRatio, regionOutRatio);
    const seg = new Float32Array(data.subarray(sIn, sOut));
    const res = transform(seg, sIn, sOut, data);
    if (!res) return;
    onCommitEdit(res.data, label, res.inR, res.outR);
    setStatusLabel(label);
  };

  const handleSliceWav = () => {
    const data = studioEngine.sourceSamples;
    if (!data || data.length < 64) return;
    const { sIn, sOut } = getRegionBounds(data.length, regionInRatio, regionOutRatio);
    const seg = new Float32Array(data.subarray(sIn, sOut));
    const bytes = encodeChannelsToWavBytes([seg], sampleRate);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vox-slice-${Date.now()}.wav`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusLabel('Slice WAV');
  };

  const btnCls =
    'h-10 lg:h-8 px-2.5 rounded-xl text-xs font-medium hw-key text-[var(--studio-ink)] whitespace-nowrap truncate cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed';

  // LEFT TOOL RAIL (Miller's Law: 3 scannable groups of 5-7 tools)
  const leftContent = (
    <>
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">
          Region Select
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" disabled={!hasAudio} onClick={() => onSetRegion(0, 1)} className={btnCls}>
            All
          </button>
          <button type="button" disabled={!hasAudio} onClick={() => onSetRegion(0, 0.33)} className={btnCls}>
            First 1/3
          </button>
          <button type="button" disabled={!hasAudio} onClick={() => onSetRegion(0.33, 0.67)} className={btnCls}>
            Mid
          </button>
          <button type="button" disabled={!hasAudio} onClick={() => onSetRegion(0.67, 1)} className={btnCls}>
            End
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() => {
              const d = studioEngine.sourceSamples;
              if (!d) return;
              const res = detectNextWordBounds(d, sampleRate, wordCursorRef.current);
              if (res) {
                wordCursorRef.current = res.nextCursorRatio;
                applyOptionalZeroSnap(res.inRatio, res.outRatio);
                setStatusLabel('Word');
              }
            }}
            className={btnCls}
          >
            Next Word
          </button>
          <button
            type="button"
            onClick={onToggleSnapZeroX}
            aria-pressed={snapZeroX}
            className={`h-10 lg:h-8 px-2.5 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1 border transition-colors cursor-pointer ${
              snapZeroX
                ? 'hw-key-ink font-semibold'
                : 'hw-key text-[var(--studio-muted)]'
            }`}
          >
            <Magnet className="w-3 h-3" />
            <span>Zero-X</span>
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)] flex items-center gap-1.5">
          <Scissors className="w-3 h-3 text-[var(--studio-accent)]" />
          <span>Cut &amp; Splice</span>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Crop', (_, sIn, sOut, full) => ({
                data: cropSamples(full, sIn, sOut),
                inR: 0,
                outR: 1,
              }))
            }
            className={btnCls}
          >
            Crop
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Excise', (_, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, new Float32Array(0));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Excise
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Trim Head', (_, sIn, _sOut, full) => ({
                data: cropSamples(full, sIn, full.length),
                inR: 0,
                outR: 1,
              }))
            }
            className={btnCls}
          >
            Trim Head
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Trim Tail', (_, _sIn, sOut, full) => ({
                data: cropSamples(full, 0, sOut),
                inR: 0,
                outR: 1,
              }))
            }
            className={btnCls}
          >
            Trim Tail
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Mute', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, new Float32Array(seg.length));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Mute
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Strip Silence', (_, _sIn, _sOut, full) => {
                const stripped = stripSilenceSamples(full, sampleRate);
                return stripped ? { data: stripped, inR: 0, outR: 1 } : null;
              })
            }
            className={btnCls}
          >
            Strip Gap
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() => {
              const d = studioEngine.sourceSamples;
              if (!d) return;
              const { sIn, sOut } = getRegionBounds(d.length, regionInRatio, regionOutRatio);
              setClipboard(new Float32Array(d.subarray(sIn, sOut)));
              setStatusLabel('Copied');
            }}
            className={`inline-flex items-center justify-center gap-1 ${btnCls}`}
          >
            <Copy className="w-3 h-3" />
            <span>Copy</span>
          </button>
          <button
            type="button"
            disabled={!hasAudio || !clipboard}
            onClick={() =>
              runRegionOp('Paste', (_, sIn, _sOut, full) => {
                if (!clipboard) return null;
                const res = spliceSegment(full, sIn, sIn, clipboard);
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Paste
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('+0.25s Gap', (_, sIn, _sOut, full) => {
                const res = spliceSegment(full, sIn, sIn, new Float32Array(Math.floor(sampleRate * 0.25)));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            +0.25s
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Invert Phase', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, invertPhaseSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Invert Ø
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">
          Creative &amp; Master
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Reverse', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, reverseSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Reverse
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Clone 2x', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, duplicateSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Clone 2x
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Fade In', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, fadeSamples(seg, 'in'));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Fade In
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Fade Out', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, fadeSamples(seg, 'out'));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Fade Out
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Stutter', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyStutterGlitchSamples(seg, sampleRate));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Stutter
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Tape Stop', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyTapeStopSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Tape Stop
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Pre-Verb', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyReversePreverbSamples(seg, sampleRate));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Pre-Verb
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Normalize', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, normalizeSamples(seg, 0.92));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Normalize
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Zero DC', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, removeDcOffsetSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Zero DC
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('De-Esser', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyDeEsserSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            De-Esser
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('De-Plosive', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyDePlosiveSamples(seg, sampleRate));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            De-Plosive
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Denoise', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyDenoiseSamples(seg, sampleRate));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Denoise
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Exciter', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, applyHarmonicExciterSamples(seg));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Exciter
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={onBakeFx}
            className="h-10 lg:h-8 px-2.5 rounded-xl text-xs font-semibold hw-key-accent cursor-pointer disabled:opacity-40"
          >
            Bake FX
          </button>
        </div>
      </div>
    </>
  );

  // CENTER PRIMARY CANVAS (Full-Size Surgical Waveform Editor)
  const centerContent = (
    <div className="flex-1 min-h-0 bento-panel rounded-[20px] p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!hasAudio}
            onClick={onPlayRegion}
            className="inline-flex items-center gap-1.5 h-10 lg:h-8 px-4 rounded-full text-xs font-semibold hw-key-accent cursor-pointer disabled:opacity-40"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Play Region</span>
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={handleSliceWav}
            className="inline-flex items-center gap-1.5 h-10 lg:h-8 px-3.5 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] cursor-pointer disabled:opacity-35"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Slice WAV</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--studio-muted)]">
          <span>IN {inSec.toFixed(2)}s</span>
          <span>·</span>
          <span>OUT {outSec.toFixed(2)}s</span>
          <span>·</span>
          <span className="text-[var(--studio-ink)]">Span {spanSec.toFixed(2)}s</span>
          {statusLabel && (
            <>
              <span>·</span>
              <span className="text-[var(--studio-accent)]">{statusLabel}</span>
            </>
          )}
        </div>
      </div>

      <div className="flex-1 min-h-[240px] rounded-[16px] overflow-hidden oled-well">
        <canvas
          ref={canvasRef}
          data-testid="splicer-canvas"
          className="w-full h-full block touch-canvas cursor-crosshair"
          onPointerDown={(e) => {
            if (!hasAudio) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            activePointerIdRef.current = e.pointerId;
            const r = getRatioFromClientX(e.clientX);
            const tol = e.pointerType === 'touch' ? 0.075 : 0.035;
            const { inR, outR } = regionRef.current;
            const dIn = Math.abs(r - inR);
            const dOut = Math.abs(r - outR);
            if (dIn < tol && dIn <= dOut) {
              dragModeRef.current = 'in';
            } else if (dOut < tol) {
              dragModeRef.current = 'out';
            } else {
              dragModeRef.current = 'sweep';
              sweepAnchorRef.current = r;
              const nextOut = Math.min(1, r + 0.015);
              regionRef.current = { inR: r, outR: nextOut };
              onSetRegion(r, nextOut);
            }
          }}
          onPointerMove={(e) => {
            if (dragModeRef.current === 'none' || activePointerIdRef.current !== e.pointerId) return;
            const r = getRatioFromClientX(e.clientX);
            const { inR, outR } = regionRef.current;
            if (dragModeRef.current === 'in') {
              const nextIn = Math.min(outR - 0.015, r);
              regionRef.current = { inR: nextIn, outR };
              onSetRegion(nextIn, outR);
            } else if (dragModeRef.current === 'out') {
              const nextOut = Math.max(inR + 0.015, r);
              regionRef.current = { inR, outR: nextOut };
              onSetRegion(inR, nextOut);
            } else {
              const a = Math.min(sweepAnchorRef.current, r);
              const b = Math.max(sweepAnchorRef.current, r);
              const nextOut = Math.min(1, Math.max(a + 0.015, b));
              regionRef.current = { inR: a, outR: nextOut };
              onSetRegion(a, nextOut);
            }
          }}
          onPointerUp={(e) => {
            if (activePointerIdRef.current === e.pointerId && dragModeRef.current !== 'none') {
              activePointerIdRef.current = null;
              dragModeRef.current = 'none';
              applyOptionalZeroSnap(regionRef.current.inR, regionRef.current.outR);
            }
          }}
          onPointerCancel={(e) => {
            if (activePointerIdRef.current === e.pointerId) {
              activePointerIdRef.current = null;
              dragModeRef.current = 'none';
            }
          }}
        />
      </div>
    </div>
  );

  // RIGHT CONTEXTUAL INSPECTOR (Precision Region DSP Parameters)
  const inspectorContent = (
    <div className="space-y-4">
      {/* Gain */}
      <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
        <ParamSlider
          id="splicer-gain"
          label="Region Gain"
          value={gainDb}
          min={-24}
          max={18}
          step={1}
          defaultVal={0}
          format={(v) => `${v > 0 ? '+' : ''}${v} dB`}
          onChange={setGainDb}
        />
        <button
          type="button"
          disabled={!hasAudio}
          onClick={() =>
            runRegionOp(`Gain ${gainDb}dB`, (seg, sIn, sOut, full) => {
              const res = spliceSegment(full, sIn, sOut, applyGainDbSamples(seg, gainDb));
              return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
            })
          }
          className={`w-full ${btnCls}`}
        >
          Apply Gain
        </button>
      </div>

      {/* Time Stretch */}
      <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
        <ParamSlider
          id="splicer-stretch"
          label="Time Stretch"
          value={stretchRatio}
          min={0.25}
          max={3.0}
          step={0.05}
          defaultVal={1.0}
          format={(v) => `${v.toFixed(2)}x`}
          onChange={setStretchRatio}
        />
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Granular Stretch', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, granularTimeStretch(seg, stretchRatio));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Granular
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Varispeed', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, varispeedResample(seg, stretchRatio));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Varispeed
          </button>
        </div>
      </div>

      {/* Pitch Shift & Auto-Tune */}
      <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
        <ParamSlider
          id="splicer-pitch"
          label="Transpose"
          value={pitchSemi}
          min={-12}
          max={12}
          step={0.5}
          defaultVal={0}
          format={(v) => `${v > 0 ? '+' : ''}${v} st`}
          onChange={setPitchSemi}
        />
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp(`Pitch ${pitchSemi}st`, (seg, sIn, sOut, full) => {
                const ratio = Math.pow(2, pitchSemi / 12);
                const res = spliceSegment(full, sIn, sOut, pitchShiftSegment(seg, ratio));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Shift Pitch
          </button>
          <button
            type="button"
            disabled={!hasAudio}
            onClick={() =>
              runRegionOp('Auto-Tune', (seg, sIn, sOut, full) => {
                const res = spliceSegment(full, sIn, sOut, autoTuneSegment(seg, sampleRate));
                return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
              })
            }
            className={btnCls}
          >
            Auto-Tune
          </button>
        </div>
      </div>

      {/* Gate Chopper */}
      <div className="space-y-2">
        <ParamSlider
          id="splicer-chop"
          label="Chopper Rate"
          value={chopHz}
          min={2}
          max={40}
          step={1}
          defaultVal={12}
          format={(v) => `${v} Hz`}
          onChange={setChopHz}
        />
        <button
          type="button"
          disabled={!hasAudio}
          onClick={() =>
            runRegionOp(`Chop ${chopHz}Hz`, (seg, sIn, sOut, full) => {
              const res = spliceSegment(full, sIn, sOut, applyChopperSamples(seg, sampleRate, chopHz));
              return { data: res.data, inR: res.newInRatio, outR: res.newOutRatio };
            })
          }
          className={`w-full ${btnCls}`}
        >
          Apply Chop
        </button>
      </div>
    </div>
  );

  return (
    <StudioPaneLayout
      leftTitle="Splice Tools"
      inspectorTitle="Region DSP"
      left={leftContent}
      center={centerContent}
      inspector={inspectorContent}
      {...shellProps}
    />
  );
};
