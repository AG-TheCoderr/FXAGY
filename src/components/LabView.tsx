import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  Copy,
  Disc,
  Download,
  Play,
  Sliders,
  Sparkles,
  Square,
  Waves,
} from 'lucide-react';
import { ForensicReport } from '../dsp/analysis';
import { studioEngine } from '../dsp/audioEngine';
import {
  autoTuneSegment,
  calibrateRmsSamples,
  pitchShiftSegment,
  quantizeAndZeroDc,
  resampleBandwidth,
} from '../dsp/bufferOps';
import {
  computeFourierSeries,
  EQ_ENV_POINTS,
  EQ_MAX_HARMONICS,
  EQ_WAVE_POINTS,
  EquationNotation,
  evaluateMathExpression,
  formatEquation,
  generatePresetEnvelope,
  generatePresetWave,
  reconstructFromHarmonics,
} from '../dsp/fourier';
import { ParamSlider } from './ParamSlider';
import { StudioPaneLayout, StudioShellSlotProps } from './StudioPaneLayout';

interface LabViewProps extends StudioShellSlotProps {
  hasAudio: boolean;
  sampleRate: number;
  forensicReport: ForensicReport | null;
  onCommitTape: (samples: Float32Array, name: string) => void;
  onSyncFormantsToRack: (f1: number, f2: number, f3: number) => void;
}

export const LabView: React.FC<LabViewProps> = ({
  hasAudio,
  sampleRate,
  forensicReport,
  onCommitTape,
  onSyncFormantsToRack,
  ...shellProps
}) => {
  const [subTab, setSubTab] = useState<'equation' | 'inspector'>('equation');

  // Equation Lab state
  const [drawnWave, setDrawnWave] = useState<Float32Array>(() => generatePresetWave('glottal'));
  const [activeHarmonics, setActiveHarmonics] = useState(12);
  const [fundHz, setFundHz] = useState(220);
  const [sfxDur, setSfxDur] = useState(1.4);
  const [notation, setNotation] = useState<EquationNotation>('harmonic');
  const [formulaInput, setFormulaInput] = useState('sin(w) + 0.5*sin(3*w) + 0.25*sin(5*w)');
  const [formulaError, setFormulaError] = useState(false);
  const [copiedEq, setCopiedEq] = useState(false);
  const [liveTone, setLiveTone] = useState(false);
  const [envTarget, setEnvTarget] = useState<'amp' | 'pitch'>('amp');
  const [ampContour, setAmpContour] = useState<Float32Array>(() => generatePresetEnvelope('pluck').amp);
  const [pitchContour, setPitchContour] = useState<Float32Array>(
    () => generatePresetEnvelope('pluck').pitch
  );

  // Forensic PCM mutators state
  const [targetSr, setTargetSr] = useState(16000);
  const [targetRmsDb, setTargetRmsDb] = useState(-14);
  const [targetBits, setTargetBits] = useState(12);
  const [targetF0, setTargetF0] = useState(150);
  const [probeInfo, setProbeInfo] = useState('Touch or hover timeline to probe');
  const [probeRatio, setProbeRatio] = useState<number | null>(null);
  const [canvasResizeTick, setCanvasResizeTick] = useState(0);

  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const harmCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const envCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const forensicCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wavePointerRef = useRef<number | null>(null);
  const harmPointerRef = useRef<number | null>(null);
  const envPointerRef = useRef<number | null>(null);
  const forensicPointerRef = useRef<number | null>(null);

  const decomp = useMemo(() => computeFourierSeries(drawnWave, EQ_MAX_HARMONICS), [drawnWave]);
  const recon = useMemo(
    () => reconstructFromHarmonics(decomp.dc, decomp.ampC, decomp.phasePhi, activeHarmonics, drawnWave),
    [decomp, activeHarmonics, drawnWave]
  );
  const equationText = useMemo(
    () => formatEquation(decomp, activeHarmonics, fundHz, notation),
    [decomp, activeHarmonics, fundHz, notation]
  );

  useEffect(() => {
    studioEngine.eqWaveTable = recon.wave;
    studioEngine.eqAmpContour = ampContour;
    studioEngine.eqPitchContour = pitchContour;
    studioEngine.eqFundHz = fundHz;
    studioEngine.eqSfxDuration = sfxDur;
    studioEngine.eqLiveTone = liveTone;
  }, [recon.wave, ampContour, pitchContour, fundHz, sfxDur, liveTone]);

  useEffect(() => {
    return () => {
      studioEngine.eqLiveTone = false;
      studioEngine.eqOneShotPlaying = false;
    };
  }, []);

  // Re-render all canvases cleanly on real container size changes (without ResizeObserver loops)
  useEffect(() => {
    const lastSizes = new WeakMap<Element, string>();
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const key = `${Math.round(entry.contentRect.width)}x${Math.round(entry.contentRect.height)}`;
        if (lastSizes.get(entry.target) !== key) {
          lastSizes.set(entry.target, key);
          changed = true;
        }
      }
      if (changed) {
        setCanvasResizeTick((t) => t + 1);
      }
    });
    const targets = [
      waveCanvasRef.current?.parentElement,
      harmCanvasRef.current?.parentElement,
      envCanvasRef.current?.parentElement,
      forensicCanvasRef.current?.parentElement,
    ];
    targets.forEach((el) => {
      if (el) ro.observe(el);
    });
    return () => ro.disconnect();
  }, [subTab]);

  useEffect(() => {
    if (subTab !== 'equation') return;
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(180, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(120, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1.5 * dpr;
    ctx.beginPath();
    for (let k = 0; k < drawnWave.length; k++) {
      const x = (k / (drawnWave.length - 1)) * w;
      const y = h / 2 - drawnWave[k] * (h * 0.42);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.2 * dpr;
    ctx.beginPath();
    for (let k = 0; k < recon.wave.length; k++) {
      const x = (k / (recon.wave.length - 1)) * w;
      const y = h / 2 - recon.wave[k] * (h * 0.42);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }, [subTab, drawnWave, recon, canvasResizeTick]);

  useEffect(() => {
    if (subTab !== 'equation') return;
    const canvas = harmCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(160, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(90, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const bars = activeHarmonics;
    const bw = w / bars;
    for (let n = 1; n <= bars; n++) {
      const amp = Math.min(1.2, decomp.ampC[n]);
      const bh = (amp / 1.2) * (h - 16 * dpr);
      ctx.fillStyle = n === 1 ? '#ffffff' : 'rgba(255, 255, 255, 0.65)';
      ctx.fillRect((n - 1) * bw + 2 * dpr, h - 12 * dpr - bh, Math.max(2, bw - 4 * dpr), bh);
      ctx.fillStyle = 'rgba(255,255,255,0.45)';
      ctx.font = `${8 * dpr}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      if (n <= 12 || n % 2 === 1) {
        ctx.fillText(String(n), (n - 0.5) * bw, h - 2 * dpr);
      }
    }
  }, [subTab, decomp, activeHarmonics, canvasResizeTick]);

  useEffect(() => {
    if (subTab !== 'equation') return;
    const canvas = envCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(160, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(90, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = (envTarget === 'amp' ? 2.4 : 1.2) * dpr;
    ctx.beginPath();
    for (let i = 0; i < ampContour.length; i++) {
      const x = (i / (ampContour.length - 1)) * w;
      const y = h - ampContour[i] * (h - 10 * dpr) - 5 * dpr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.setLineDash([4 * dpr, 3 * dpr]);
    ctx.lineWidth = (envTarget === 'pitch' ? 2.4 : 1.2) * dpr;
    ctx.beginPath();
    for (let i = 0; i < pitchContour.length; i++) {
      const x = (i / (pitchContour.length - 1)) * w;
      const norm = Math.min(1, Math.max(0, (pitchContour[i] - 0.25) / 2.25));
      const y = h - norm * (h - 10 * dpr) - 5 * dpr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }, [subTab, ampContour, pitchContour, envTarget, canvasResizeTick]);

  useEffect(() => {
    if (subTab !== 'inspector') return;
    const canvas = forensicCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(200, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(150, Math.floor(canvas.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const data = studioEngine.sourceSamples;
    if (!data || !forensicReport) {
      ctx.fillStyle = 'rgba(255,255,255,0.34)';
      ctx.font = `${12 * dpr}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('LOAD OR SYNTH AUDIO TO INSPECT', w / 2, h / 2);
      return;
    }

    const step = Math.max(1, Math.floor(data.length / w));
    const stride = Math.max(1, Math.floor(step / 32));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    for (let x = 0; x < w; x++) {
      const start = Math.floor((x / w) * data.length);
      let min = 1;
      let max = -1;
      const end = Math.min(data.length, start + step);
      for (let i = start; i < end; i += stride) {
        if (data[i] < min) min = data[i];
        if (data[i] > max) max = data[i];
      }
      const y1 = ((1 - max) * 0.5) * h;
      const y2 = ((1 - min) * 0.5) * h;
      ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }

    const { numFrames, rms, f0 } = forensicReport.timeline;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath();
    for (let f = 0; f < numFrames; f++) {
      const x = (f / Math.max(1, numFrames - 1)) * w;
      const y = h - Math.min(1, rms[f] * 2.2) * (h * 0.85) - 6 * dpr;
      if (f === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    for (let f = 0; f < numFrames; f++) {
      if (f0[f] <= 0) continue;
      const x = (f / Math.max(1, numFrames - 1)) * w;
      const norm = Math.max(0, Math.min(1, (f0[f] - 60) / 540));
      const y = h - norm * (h * 0.82) - 8 * dpr;
      ctx.fillRect(x - 1.5 * dpr, y - 1.5 * dpr, 3 * dpr, 3 * dpr);
    }

    if (probeRatio !== null) {
      const px = probeRatio * w;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.5 * dpr;
      ctx.setLineDash([4 * dpr, 3 * dpr]);
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [subTab, forensicReport, probeRatio, canvasResizeTick]);

  const paintWave = (clientX: number, clientY: number) => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(-1, Math.min(1, 1 - ((clientY - rect.top) / rect.height) * 2));
    const centerIdx = Math.floor(nx * (EQ_WAVE_POINTS - 1));
    setDrawnWave((prev) => {
      const next = new Float32Array(prev);
      for (let d = -5; d <= 5; d++) {
        const idx = centerIdx + d;
        if (idx >= 0 && idx < next.length) {
          const blend = 1 - Math.abs(d) / 6;
          next[idx] = next[idx] * (1 - blend) + ny * blend;
        }
      }
      return next;
    });
  };

  const paintHarmonic = (clientX: number, clientY: number) => {
    const canvas = harmCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(0.999, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1.15, (1 - (clientY - rect.top) / rect.height) * 1.2));
    const harmIdx = Math.max(1, Math.min(activeHarmonics, Math.floor(nx * activeHarmonics) + 1));
    const nextAmp = new Float32Array(decomp.ampC);
    nextAmp[harmIdx] = ny;
    const rebuilt = reconstructFromHarmonics(decomp.dc, nextAmp, decomp.phasePhi, activeHarmonics);
    setDrawnWave(rebuilt.wave);
  };

  const paintEnvelope = (clientX: number, clientY: number) => {
    const canvas = envCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    const idx = Math.floor(nx * (EQ_ENV_POINTS - 1));
    const updater = (prev: Float32Array, val: number) => {
      const next = new Float32Array(prev);
      for (let d = -3; d <= 3; d++) {
        const i = idx + d;
        if (i >= 0 && i < next.length) next[i] = val;
      }
      return next;
    };
    if (envTarget === 'amp') setAmpContour((prev) => updater(prev, ny));
    else setPitchContour((prev) => updater(prev, 0.25 + ny * 2.25));
  };

  const handleRenderEqToTape = () => {
    const sr = sampleRate || 48000;
    const len = Math.max(4096, Math.floor(sr * sfxDur));
    const out = new Float32Array(len);
    let phase = 0;
    const wLen = recon.wave.length;
    const eLen = ampContour.length;
    for (let i = 0; i < len; i++) {
      const eIdx = Math.min(eLen - 1, Math.floor((i / len) * (eLen - 1)));
      const freq = fundHz * pitchContour[eIdx];
      phase += freq / sr;
      if (phase >= 1) phase -= Math.floor(phase);
      const pos = phase * (wLen - 1);
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const sample = recon.wave[idx] + frac * (recon.wave[(idx + 1) % wLen] - recon.wave[idx]);
      out[i] = Math.max(-0.96, Math.min(0.96, sample * ampContour[eIdx] * 0.9));
    }
    onCommitTape(out, `Equation ${fundHz}Hz`);
  };

  const handleExtractFromVoice = () => {
    const src = studioEngine.sourceSamples;
    if (!src || src.length < 512) return;
    const mid = Math.floor(src.length * 0.45);
    const cycleLen = Math.max(64, Math.min(512, Math.floor(sampleRate / Math.max(80, fundHz))));
    const extracted = new Float32Array(EQ_WAVE_POINTS);
    let maxA = 0.001;
    for (let k = 0; k < EQ_WAVE_POINTS; k++) {
      const pos = mid + (k / EQ_WAVE_POINTS) * cycleLen;
      const idx = Math.min(src.length - 1, Math.floor(pos));
      extracted[k] = src[idx];
      if (Math.abs(extracted[k]) > maxA) maxA = Math.abs(extracted[k]);
    }
    for (let k = 0; k < EQ_WAVE_POINTS; k++) extracted[k] /= maxA;
    setDrawnWave(extracted);
  };

  const handleExportReport = (fmt: 'json' | 'csv') => {
    if (!forensicReport) return;
    let content = '';
    let mime = 'application/json';
    if (fmt === 'json') {
      const { timeline: _t, ...clean } = forensicReport;
      content = JSON.stringify(clean, null, 2);
    } else {
      mime = 'text/csv';
      const rows = [
        ['Frame', 'TimeSec', 'RMS', 'F0_Hz', 'ZCR_Hz'].join(','),
        ...Array.from({ length: forensicReport.timeline.numFrames }, (_, i) => {
          const t = ((i * forensicReport.timeline.hopSize) / forensicReport.sampleRate).toFixed(4);
          return [
            i,
            t,
            forensicReport.timeline.rms[i].toFixed(5),
            forensicReport.timeline.f0[i].toFixed(1),
            forensicReport.timeline.zcr[i].toFixed(1),
          ].join(',');
        }),
      ];
      content = rows.join('\n');
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vox-forensic.${fmt}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const probeForensicAt = (clientX: number, el: HTMLCanvasElement) => {
    if (!forensicReport) return;
    const rect = el.getBoundingClientRect();
    const r = Math.max(0, Math.min(0.999, (clientX - rect.left) / rect.width));
    setProbeRatio(r);
    const f = Math.floor(r * forensicReport.timeline.numFrames);
    const t = (r * forensicReport.durationSec).toFixed(2);
    const rmsV = forensicReport.timeline.rms[f];
    const f0V = forensicReport.timeline.f0[f];
    setProbeInfo(
      `t=${t}s · RMS ${(rmsV > 1e-5 ? 20 * Math.log10(rmsV) : -90).toFixed(1)}dB · F0 ${
        f0V > 0 ? `${Math.round(f0V)}Hz` : '--'
      }`
    );
  };

  const plotFormula = () => {
    const res = evaluateMathExpression(formulaInput);
    if (res) {
      setDrawnWave(res);
      setFormulaError(false);
    } else {
      setFormulaError(true);
    }
  };

  const btnCls =
    'h-10 lg:h-8 px-2.5 rounded-xl text-xs font-medium hw-key text-[var(--studio-ink)] whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35';

  // LEFT TOOL RAIL
  const leftContent = (
    <>
      <div className="space-y-2">
        <div className="text-[11px] font-medium text-[var(--studio-muted)]">Lab Mode</div>
        <div className="grid grid-cols-1 gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('equation')}
            className={`h-10 lg:h-9 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-2 cursor-pointer ${
              subTab === 'equation'
                ? 'hw-key-ink'
                : 'hw-key text-[var(--studio-ink)]'
            }`}
          >
            <Waves className="w-3.5 h-3.5" />
            <span>Equation Synth</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('inspector')}
            className={`h-10 lg:h-9 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-2 cursor-pointer ${
              subTab === 'inspector'
                ? 'hw-key-ink'
                : 'hw-key text-[var(--studio-ink)]'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>PCM Inspector</span>
          </button>
        </div>
      </div>

      {subTab === 'equation' ? (
        <>
          <div className="space-y-2">
            <div className="text-[11px] font-medium text-[var(--studio-muted)]">Wave Presets</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(['sine', 'saw', 'square', 'glottal'] as const).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  onClick={() => setDrawnWave(generatePresetWave(shape))}
                  className={`${btnCls} capitalize`}
                >
                  {shape}
                </button>
              ))}
              <button
                type="button"
                disabled={!hasAudio}
                onClick={handleExtractFromVoice}
                className={`col-span-2 ${btnCls}`}
              >
                From Voice
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--studio-muted)]">
              Envelopes
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(['pluck', 'laser', 'riser'] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    const env = generatePresetEnvelope(p);
                    setAmpContour(env.amp);
                    setPitchContour(env.pitch);
                  }}
                  className={`${btnCls} capitalize px-1.5`}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[var(--studio-muted)]">
              Harmonic Ops
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = new Float32Array(decomp.ampC);
                  for (let n = 2; n <= activeHarmonics; n += 2) next[n] = 0;
                  setDrawnWave(reconstructFromHarmonics(0, next, decomp.phasePhi, activeHarmonics).wave);
                }}
                className={btnCls}
              >
                Odd Only
              </button>
              <button
                type="button"
                onClick={() => {
                  const zeroPhi = new Float32Array(decomp.phasePhi.length);
                  setDrawnWave(reconstructFromHarmonics(0, decomp.ampC, zeroPhi, activeHarmonics).wave);
                }}
                className={btnCls}
              >
                Zero Ø
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <div className="text-[11px] font-medium text-[var(--studio-muted)]">
            Report Export
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!forensicReport}
              onClick={() => handleExportReport('json')}
              className={`inline-flex items-center justify-center gap-1 ${btnCls}`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>JSON</span>
            </button>
            <button
              type="button"
              disabled={!forensicReport}
              onClick={() => handleExportReport('csv')}
              className={`inline-flex items-center justify-center gap-1 ${btnCls}`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>
          </div>
          {forensicReport && (
            <button
              type="button"
              onClick={() =>
                onSyncFormantsToRack(
                  forensicReport.formantsAndSpectrum.f1Hz,
                  forensicReport.formantsAndSpectrum.f2Hz,
                  forensicReport.formantsAndSpectrum.f3Hz
                )
              }
              className="w-full h-10 lg:h-9 px-3 rounded-full hw-key-accent text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>Sync Formants</span>
            </button>
          )}
        </div>
      )}
    </>
  );

  // CENTER PRIMARY CANVAS
  const centerContent =
    subTab === 'equation' ? (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5">
        <div className="bento-panel rounded-[20px] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <h2 className="font-display text-sm font-semibold">Draw Periodic Wave</h2>
            <span className="font-mono text-[11px] tabular-nums text-[var(--studio-muted)]">
              Fit {recon.fitPct.toFixed(1)}% · RMSE {recon.rmse.toFixed(3)}
            </span>
          </div>
          <div className="h-44 rounded-[16px] overflow-hidden oled-well">
            <canvas
              ref={waveCanvasRef}
              data-testid="equation-wave-canvas"
              className="w-full h-full block touch-canvas cursor-crosshair"
              onPointerDown={(e) => {
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                wavePointerRef.current = e.pointerId;
                paintWave(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => {
                if (wavePointerRef.current === e.pointerId) paintWave(e.clientX, e.clientY);
              }}
              onPointerUp={(e) => {
                if (wavePointerRef.current === e.pointerId) wavePointerRef.current = null;
              }}
              onPointerCancel={(e) => {
                if (wavePointerRef.current === e.pointerId) wavePointerRef.current = null;
              }}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 flex-1 min-h-0">
          <div className="bento-panel rounded-[20px] p-4 flex flex-col gap-2.5">
            <span className="font-display text-xs font-semibold">Harmonic Spectrum (N={activeHarmonics})</span>
            <div className="flex-1 min-h-[120px] rounded-[14px] overflow-hidden oled-well">
              <canvas
                ref={harmCanvasRef}
                className="w-full h-full block touch-canvas cursor-ns-resize"
                onPointerDown={(e) => {
                  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                  harmPointerRef.current = e.pointerId;
                  paintHarmonic(e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (harmPointerRef.current === e.pointerId) paintHarmonic(e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (harmPointerRef.current === e.pointerId) harmPointerRef.current = null;
                }}
                onPointerCancel={(e) => {
                  if (harmPointerRef.current === e.pointerId) harmPointerRef.current = null;
                }}
              />
            </div>
          </div>

          <div className="bento-panel rounded-[20px] p-4 flex flex-col gap-2.5">
            <div className="flex items-center justify-between">
              <span className="font-display text-xs font-semibold">Time Envelopes</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setEnvTarget('amp')}
                  aria-pressed={envTarget === 'amp'}
                  className={`h-8 lg:h-6 px-3 lg:px-2.5 rounded-full text-[11px] font-mono cursor-pointer ${
                    envTarget === 'amp'
                      ? 'hw-key-ink font-semibold'
                      : 'hw-key text-[var(--studio-muted)]'
                  }`}
                >
                  A(t)
                </button>
                <button
                  type="button"
                  onClick={() => setEnvTarget('pitch')}
                  aria-pressed={envTarget === 'pitch'}
                  className={`h-8 lg:h-6 px-3 lg:px-2.5 rounded-full text-[11px] font-mono cursor-pointer ${
                    envTarget === 'pitch'
                      ? 'hw-key-ink font-semibold'
                      : 'hw-key text-[var(--studio-muted)]'
                  }`}
                >
                  f0(t)
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-[120px] rounded-[14px] overflow-hidden oled-well">
              <canvas
                ref={envCanvasRef}
                className="w-full h-full block touch-canvas cursor-crosshair"
                onPointerDown={(e) => {
                  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                  envPointerRef.current = e.pointerId;
                  paintEnvelope(e.clientX, e.clientY);
                }}
                onPointerMove={(e) => {
                  if (envPointerRef.current === e.pointerId) paintEnvelope(e.clientX, e.clientY);
                }}
                onPointerUp={(e) => {
                  if (envPointerRef.current === e.pointerId) envPointerRef.current = null;
                }}
                onPointerCancel={(e) => {
                  if (envPointerRef.current === e.pointerId) envPointerRef.current = null;
                }}
              />
            </div>
          </div>
        </div>
      </div>
    ) : (
      <div className="flex-1 min-h-0 flex flex-col gap-2.5">
        <div className="bento-panel rounded-[20px] p-4 flex-1 min-h-[200px] flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <h2 className="font-display text-sm font-semibold">PCM · RMS · F0 Timeline</h2>
            <span className="font-mono tabular-nums text-[11px] text-[var(--studio-muted)]">
              {probeInfo}
            </span>
          </div>
          <div className="flex-1 min-h-[170px] rounded-[16px] overflow-hidden oled-well">
            <canvas
              ref={forensicCanvasRef}
              data-testid="forensic-canvas"
              className="w-full h-full block touch-canvas cursor-crosshair"
              onPointerDown={(e) => {
                if (!forensicReport) return;
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                forensicPointerRef.current = e.pointerId;
                probeForensicAt(e.clientX, e.currentTarget);
              }}
              onPointerMove={(e) => {
                if (!forensicReport) return;
                if (e.pointerType === 'mouse' || forensicPointerRef.current === e.pointerId) {
                  probeForensicAt(e.clientX, e.currentTarget);
                }
              }}
              onPointerUp={(e) => {
                if (forensicPointerRef.current === e.pointerId) forensicPointerRef.current = null;
              }}
              onPointerCancel={(e) => {
                if (forensicPointerRef.current === e.pointerId) forensicPointerRef.current = null;
              }}
            />
          </div>
        </div>

        {forensicReport && (
          <div className="bento-panel rounded-[20px] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
              <span className="font-sans font-semibold text-[var(--studio-ink)]">Spectral Profile</span>
              <span className="text-[11px] text-[var(--studio-muted)]">
                F1 {forensicReport.formantsAndSpectrum.f1Hz} · F2 {forensicReport.formantsAndSpectrum.f2Hz} · F3{' '}
                {forensicReport.formantsAndSpectrum.f3Hz} Hz · Centroid{' '}
                {forensicReport.formantsAndSpectrum.spectralCentroidHz}Hz
              </span>
            </div>
            <div className="grid grid-cols-5 gap-2 text-[10px] font-mono tabular-nums">
              {Object.entries(forensicReport.formantsAndSpectrum.bandsPct).map(([band, pct]) => (
                <div key={band} className="space-y-1">
                  <div className="h-14 bg-[var(--studio-well)] rounded flex items-end overflow-hidden">
                    <div
                      className="w-full bg-[var(--studio-accent)]"
                      style={{ height: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[var(--studio-muted)] uppercase">
                    <span>{band}</span>
                    <span>{pct}%</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );

  // RIGHT CONTEXTUAL INSPECTOR
  const inspectorContent =
    subTab === 'equation' ? (
      <div className="space-y-4">
        {/* Audition & Render */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => {
              studioEngine.ensureContext();
              setLiveTone((v) => !v);
            }}
            aria-pressed={liveTone}
            className={`inline-flex items-center justify-center gap-1 h-10 lg:h-9 rounded-full text-xs font-semibold cursor-pointer ${
              liveTone ? 'hw-key-accent' : 'hw-key-ink'
            }`}
          >
            {liveTone ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>Live</span>
          </button>
          <button
            type="button"
            onClick={() => {
              studioEngine.ensureContext();
              studioEngine.eqOneShotProgress = 0;
              studioEngine.eqOneShotPlaying = true;
            }}
            className="inline-flex items-center justify-center gap-1 h-10 lg:h-9 px-2.5 rounded-full text-xs font-medium hw-key text-[var(--studio-ink)] cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[var(--studio-accent)]" />
            <span>Fire</span>
          </button>
          <button
            type="button"
            onClick={handleRenderEqToTape}
            className="inline-flex items-center justify-center gap-1 h-10 lg:h-9 rounded-full text-xs font-semibold hw-key-accent cursor-pointer"
          >
            <Disc className="w-3.5 h-3.5" />
            <span>Tape</span>
          </button>
        </div>

        {/* Synth Parameters */}
        <div className="space-y-3 pb-3 border-b border-[var(--studio-border)]">
          <ParamSlider
            id="eq-n"
            label="Harmonics (N)"
            value={activeHarmonics}
            min={1}
            max={EQ_MAX_HARMONICS}
            step={1}
            defaultVal={12}
            format={(v) => `${v}`}
            onChange={setActiveHarmonics}
          />
          <ParamSlider
            id="eq-f0"
            label="Fundamental F0"
            value={fundHz}
            min={55}
            max={880}
            step={1}
            defaultVal={220}
            format={(v) => `${v} Hz`}
            onChange={setFundHz}
          />
          <ParamSlider
            id="eq-dur"
            label="Render Duration"
            value={sfxDur}
            min={0.2}
            max={4.0}
            step={0.1}
            defaultVal={1.4}
            format={(v) => `${v.toFixed(1)} s`}
            onChange={setSfxDur}
          />
        </div>

        {/* Formula -> Graph */}
        <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[var(--studio-muted)]">
              Formula → Wave
            </span>
            {formulaError && (
              <span className="text-[10px] font-mono text-red-400">Invalid syntax</span>
            )}
          </div>
          <input
            type="text"
            aria-label="Math Formula"
            value={formulaInput}
            onChange={(e) => {
              setFormulaInput(e.target.value);
              setFormulaError(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                plotFormula();
              }
            }}
            className={`w-full h-10 lg:h-8 px-2.5 rounded-xl text-xs font-mono bg-[var(--studio-well)] border ${
              formulaError ? 'border-red-500' : 'border-[var(--studio-border)]'
            } text-[var(--studio-ink)]`}
          />
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={plotFormula}
              className={btnCls}
            >
              Plot
            </button>
            <button
              type="button"
              onClick={() => {
                const expr = 'sin(w + 2.2*sin(3*w))';
                setFormulaInput(expr);
                setFormulaError(false);
                const res = evaluateMathExpression(expr);
                if (res) setDrawnWave(res);
              }}
              className={btnCls}
            >
              FM
            </button>
            <button
              type="button"
              onClick={() => {
                const expr = 'sin(w) + 0.65*sin(3*w) + 0.45*sin(7*w)';
                setFormulaInput(expr);
                setFormulaError(false);
                const res = evaluateMathExpression(expr);
                if (res) setDrawnWave(res);
              }}
              className={btnCls}
            >
              Formant
            </button>
          </div>
        </div>

        {/* Derived Equation */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-1">
            <div className="flex gap-1">
              {(['harmonic', 'fourier', 'symbolic', 'code'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setNotation(m)}
                  className={`h-8 lg:h-6 px-2 lg:px-1.5 rounded-full text-[10px] font-mono capitalize cursor-pointer ${
                    notation === m
                      ? 'hw-key-ink font-semibold'
                      : 'hw-key text-[var(--studio-muted)]'
                  }`}
                >
                  {m.slice(0, 4)}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(equationText);
                setCopiedEq(true);
                setTimeout(() => setCopiedEq(false), 1200);
              }}
              className="inline-flex items-center gap-1 h-8 lg:h-6 px-2.5 lg:px-2 rounded-full text-[10px] hw-key text-[var(--studio-ink)] cursor-pointer"
            >
              {copiedEq ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copiedEq ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="p-2.5 rounded-xl hw-recess text-[10px] font-mono text-[var(--studio-ink)] whitespace-pre-wrap break-all max-h-24 overflow-y-auto">
            {equationText}
          </pre>
        </div>
      </div>
    ) : forensicReport ? (
      <div className="space-y-4">
        <div className="text-[11px] font-mono tabular-nums text-[var(--studio-muted)] space-y-1 pb-3 border-b border-[var(--studio-border)]">
          <div className="text-[var(--studio-ink)] font-semibold">
            {forensicReport.sampleRate}Hz · {forensicReport.totalSamples.toLocaleString()} smp
          </div>
          <div>
            Pk {forensicReport.dynamics.truePeakDb}dB · Crest {forensicReport.dynamics.crestFactorDb}dB · Clips{' '}
            {forensicReport.dynamics.clippedSamples}
          </div>
          <div>
            Med F0 {forensicReport.pitchAndCadence.medianF0Hz ?? '--'}Hz ·{' '}
            {forensicReport.pitchAndCadence.estimatedCadenceBpm} BPM · Voiced{' '}
            {forensicReport.pitchAndCadence.voicedRatioPct}%
          </div>
        </div>

        {/* Mutators */}
        <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
          <ParamSlider
            id="ins-sr"
            label="Bandwidth"
            value={targetSr}
            min={4000}
            max={48000}
            step={1000}
            defaultVal={16000}
            format={(v) => `${(v / 1000).toFixed(0)} kHz`}
            onChange={setTargetSr}
          />
          <button
            type="button"
            onClick={() => {
              if (!studioEngine.sourceSamples) return;
              onCommitTape(
                resampleBandwidth(studioEngine.sourceSamples, sampleRate, targetSr),
                `Resampled ${targetSr}Hz`
              );
            }}
            className={`w-full ${btnCls}`}
          >
            Resample Bandwidth
          </button>
        </div>

        <div className="space-y-2 pb-3 border-b border-[var(--studio-border)]">
          <ParamSlider
            id="ins-rms"
            label="Target RMS"
            value={targetRmsDb}
            min={-30}
            max={-6}
            step={1}
            defaultVal={-14}
            format={(v) => `${v} dB`}
            onChange={setTargetRmsDb}
          />
          <ParamSlider
            id="ins-bits"
            label="Bit Depth"
            value={targetBits}
            min={4}
            max={16}
            step={1}
            defaultVal={12}
            format={(v) => `${v}-bit`}
            onChange={setTargetBits}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!studioEngine.sourceSamples) return;
                onCommitTape(calibrateRmsSamples(studioEngine.sourceSamples, targetRmsDb), `RMS ${targetRmsDb}dB`);
              }}
              className={btnCls}
            >
              Calibrate RMS
            </button>
            <button
              type="button"
              onClick={() => {
                if (!studioEngine.sourceSamples) return;
                onCommitTape(quantizeAndZeroDc(studioEngine.sourceSamples, targetBits), `${targetBits}-bit`);
              }}
              className={btnCls}
            >
              Quantize
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <ParamSlider
            id="ins-f0"
            label="Target F0"
            value={targetF0}
            min={75}
            max={440}
            step={5}
            defaultVal={150}
            format={(v) => `${v} Hz`}
            onChange={setTargetF0}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (!studioEngine.sourceSamples) return;
                const cur = forensicReport.pitchAndCadence.medianF0Hz || 150;
                const ratio = Math.max(0.5, Math.min(2.0, targetF0 / cur));
                onCommitTape(pitchShiftSegment(studioEngine.sourceSamples, ratio), `Retune ${targetF0}Hz`);
              }}
              className={btnCls}
            >
              Retune
            </button>
            <button
              type="button"
              onClick={() => {
                if (!studioEngine.sourceSamples) return;
                onCommitTape(autoTuneSegment(studioEngine.sourceSamples, sampleRate), 'Hard Tune');
              }}
              className={btnCls}
            >
              Hard Tune
            </button>
          </div>
        </div>
      </div>
    ) : (
      <div className="py-8 text-center text-xs font-mono text-[var(--studio-muted)]">
        Load or synth audio to inspect
      </div>
    );

  return (
    <StudioPaneLayout
      leftTitle="Lab Tools"
      inspectorTitle={subTab === 'equation' ? 'Equation' : 'PCM DSP'}
      left={leftContent}
      center={centerContent}
      inspector={inspectorContent}
      {...shellProps}
    />
  );
};
