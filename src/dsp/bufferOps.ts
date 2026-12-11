import { detectPitchFromFrame } from './analysis';

export const GRAIN_SIZE = 2048;

export const HANN_WINDOW = (() => {
  const win = new Float32Array(GRAIN_SIZE);
  for (let i = 0; i < GRAIN_SIZE; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (GRAIN_SIZE - 1)));
  }
  return win;
})();

export function normalizeSamples(data: Float32Array, targetPeak = 0.9): Float32Array {
  const out = new Float32Array(data);
  let maxPeak = 0;
  for (let i = 0; i < out.length; i++) {
    const abs = Math.abs(out[i]);
    if (abs > maxPeak) maxPeak = abs;
  }
  if (maxPeak > 0.0001) {
    const scale = targetPeak / maxPeak;
    for (let i = 0; i < out.length; i++) out[i] *= scale;
  }
  return out;
}

export function synthesizeVoicePhrase(sampleRate = 48000): Float32Array {
  const duration = 4.0;
  const totalSamples = Math.floor(sampleRate * duration);
  const data = new Float32Array(totalSamples);

  const syllables = [
    { start: 0.08, end: 0.62, f0Start: 130, f0End: 145, f1: 730, f2: 1090, f3: 2440 },
    { start: 0.7, end: 1.3, f0Start: 145, f0End: 165, f1: 530, f2: 1840, f3: 2480 },
    { start: 1.38, end: 2.08, f0Start: 165, f0End: 138, f1: 300, f2: 870, f3: 2240 },
    { start: 2.18, end: 2.86, f0Start: 140, f0End: 175, f1: 270, f2: 2290, f3: 3010 },
    { start: 2.95, end: 3.9, f0Start: 175, f0End: 115, f1: 640, f2: 1190, f3: 2390 },
  ];

  let phase = 0;
  const res1 = { y1: 0, y2: 0 };
  const res2 = { y1: 0, y2: 0 };
  const res3 = { y1: 0, y2: 0 };

  const stepResonator = (
    res: { y1: number; y2: number },
    x: number,
    freq: number,
    bw: number
  ) => {
    const r = Math.exp((-Math.PI * bw) / sampleRate);
    const c = 2 * r * Math.cos((2 * Math.PI * freq) / sampleRate);
    const y = (1 - r) * x + c * res.y1 - r * r * res.y2;
    res.y2 = res.y1;
    res.y1 = y;
    return y;
  };

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    let active = null;
    for (const s of syllables) {
      if (t >= s.start && t <= s.end) {
        active = s;
        break;
      }
    }
    if (!active) continue;

    const prog = (t - active.start) / (active.end - active.start);
    const f0 =
      active.f0Start +
      (active.f0End - active.f0Start) * prog +
      Math.sin(2 * Math.PI * 5.5 * t) * 2.2;

    phase += f0 / sampleRate;
    if (phase >= 1) phase -= 1;

    let glottal = 0;
    for (let h = 1; h <= 24; h++) {
      if (h * f0 > sampleRate * 0.45) break;
      glottal += Math.sin(2 * Math.PI * h * phase) / Math.pow(h, 0.85);
    }
    glottal += (Math.sin(i * 12.9898) * 43758.5453 % 1) * 0.04;

    const v1 = stepResonator(res1, glottal, active.f1, 70);
    const v2 = stepResonator(res2, glottal, active.f2, 95);
    const v3 = stepResonator(res3, glottal, active.f3, 130);

    const attack = Math.min(1, (t - active.start) / 0.04);
    const release = Math.min(1, (active.end - t) / 0.07);
    data[i] = (v1 + v2 * 0.7 + v3 * 0.4) * attack * release;
  }

  return normalizeSamples(data, 0.88);
}

export function getRegionBounds(length: number, inRatio: number, outRatio: number) {
  const sIn = Math.max(0, Math.min(length - 2, Math.floor(inRatio * length)));
  const sOut = Math.max(sIn + 1, Math.min(length, Math.floor(outRatio * length)));
  return { sIn, sOut, span: sOut - sIn };
}

export function spliceSegment(
  src: Float32Array,
  sIn: number,
  sOut: number,
  replacement: Float32Array
): { data: Float32Array; newInRatio: number; newOutRatio: number } {
  const headLen = sIn;
  const tailLen = src.length - sOut;
  const totalLen = Math.max(256, headLen + replacement.length + tailLen);
  const dst = new Float32Array(totalLen);

  if (headLen > 0) dst.set(src.subarray(0, headLen), 0);
  if (replacement.length > 0) dst.set(replacement, headLen);
  if (tailLen > 0) dst.set(src.subarray(sOut), headLen + replacement.length);

  const fadeN = 48;
  if (headLen > fadeN && headLen + fadeN < totalLen) {
    for (let k = -fadeN; k < fadeN; k++) {
      const idx = headLen + k;
      if (idx > 0 && idx < totalLen - 1) {
        dst[idx] = 0.25 * dst[idx - 1] + 0.5 * dst[idx] + 0.25 * dst[idx + 1];
      }
    }
  }

  let newInRatio = headLen / totalLen;
  let newOutRatio = Math.min(1.0, (headLen + replacement.length) / totalLen);
  if (newOutRatio - newInRatio < 0.02) {
    newInRatio = 0;
    newOutRatio = 1;
  }
  return { data: dst, newInRatio, newOutRatio };
}

export function cropSamples(src: Float32Array, sIn: number, sOut: number): Float32Array {
  const span = Math.max(256, sOut - sIn);
  const dst = new Float32Array(span);
  dst.set(src.subarray(sIn, Math.min(src.length, sIn + span)));
  const edge = Math.min(64, Math.floor(span / 4));
  for (let i = 0; i < edge; i++) {
    const g = i / edge;
    dst[i] *= g;
    dst[span - 1 - i] *= g;
  }
  return dst;
}

export function stripSilenceSamples(src: Float32Array, sampleRate: number): Float32Array | null {
  const thresh = 0.018;
  let firstIdx = 0;
  let lastIdx = src.length - 1;
  while (firstIdx < src.length && Math.abs(src[firstIdx]) < thresh) firstIdx++;
  while (lastIdx > firstIdx && Math.abs(src[lastIdx]) < thresh) lastIdx--;

  const pad = Math.floor(sampleRate * 0.025);
  firstIdx = Math.max(0, firstIdx - pad);
  lastIdx = Math.min(src.length - 1, lastIdx + pad);

  if (lastIdx - firstIdx < 512 || (firstIdx === 0 && lastIdx === src.length - 1)) {
    return null;
  }
  return new Float32Array(src.subarray(firstIdx, lastIdx + 1));
}

export function reverseSamples(seg: Float32Array): Float32Array {
  const out = new Float32Array(seg);
  out.reverse();
  return out;
}

export function duplicateSamples(seg: Float32Array): Float32Array {
  const out = new Float32Array(seg.length * 2);
  out.set(seg, 0);
  out.set(seg, seg.length);
  return out;
}

export function fadeSamples(seg: Float32Array, direction: 'in' | 'out'): Float32Array {
  const out = new Float32Array(seg);
  const denom = Math.max(1, out.length - 1);
  for (let i = 0; i < out.length; i++) {
    const norm = direction === 'in' ? i / denom : 1 - i / denom;
    out[i] *= norm * norm;
  }
  return out;
}

export function applyGainDbSamples(seg: Float32Array, db: number): Float32Array {
  const lin = Math.pow(10, db / 20);
  const out = new Float32Array(seg.length);
  for (let i = 0; i < seg.length; i++) {
    out[i] = Math.max(-0.99, Math.min(0.99, seg[i] * lin));
  }
  return out;
}

export function invertPhaseSamples(seg: Float32Array): Float32Array {
  const out = new Float32Array(seg.length);
  for (let i = 0; i < seg.length; i++) out[i] = -seg[i];
  return out;
}

export function removeDcOffsetSamples(seg: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < seg.length; i++) sum += seg[i];
  const mean = sum / Math.max(1, seg.length);
  const out = new Float32Array(seg.length);
  for (let i = 0; i < seg.length; i++) {
    out[i] = Math.max(-1, Math.min(1, seg[i] - mean));
  }
  return out;
}

export function granularTimeStretch(srcSeg: Float32Array, stretchRatio: number): Float32Array {
  const outLen = Math.max(256, Math.floor(srcSeg.length * stretchRatio));
  const outSeg = new Float32Array(outLen);
  const weightSum = new Float32Array(outLen);

  const winSize = 1024;
  const analysisHop = 256;
  const synthHop = Math.max(16, Math.round(analysisHop * stretchRatio));
  const win = new Float32Array(winSize);
  for (let i = 0; i < winSize; i++) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (winSize - 1)));
  }

  let inPos = 0;
  let outPos = 0;
  while (outPos + winSize < outLen && inPos + winSize < srcSeg.length) {
    const baseIn = Math.floor(inPos);
    for (let i = 0; i < winSize; i++) {
      const w = win[i];
      outSeg[outPos + i] += srcSeg[baseIn + i] * w;
      weightSum[outPos + i] += w * w;
    }
    outPos += synthHop;
    inPos += synthHop / stretchRatio;
  }

  for (let i = 0; i < outLen; i++) {
    if (weightSum[i] > 1e-4) {
      outSeg[i] /= weightSum[i];
    } else {
      const fallbackIdx = Math.min(srcSeg.length - 1, Math.floor((i / outLen) * srcSeg.length));
      outSeg[i] = srcSeg[fallbackIdx];
    }
  }
  return outSeg;
}

export function varispeedResample(srcSeg: Float32Array, stretchRatio: number): Float32Array {
  const outLen = Math.max(256, Math.floor(srcSeg.length * stretchRatio));
  const outSeg = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = (i / Math.max(1, outLen - 1)) * (srcSeg.length - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = srcSeg[idx];
    const s1 = srcSeg[Math.min(srcSeg.length - 1, idx + 1)];
    outSeg[i] = s0 + frac * (s1 - s0);
  }
  return outSeg;
}

export function pitchShiftSegment(srcSeg: Float32Array, pitchRatio: number): Float32Array {
  const outSeg = new Float32Array(srcSeg.length);
  let gPhase = 0;
  const readSeg = (pos: number) => {
    if (pos < 0 || pos >= srcSeg.length - 1) return 0;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    return srcSeg[idx] * (1 - frac) + srcSeg[idx + 1] * frac;
  };
  for (let i = 0; i < srcSeg.length; i++) {
    const phaseA = gPhase;
    const phaseB = (gPhase + 0.5) % 1.0;
    const offsetA = (phaseA - 0.5) * GRAIN_SIZE * (pitchRatio - 1.0);
    const offsetB = (phaseB - 0.5) * GRAIN_SIZE * (pitchRatio - 1.0);
    const winA = HANN_WINDOW[Math.floor(phaseA * (GRAIN_SIZE - 1))];
    const winB = HANN_WINDOW[Math.floor(phaseB * (GRAIN_SIZE - 1))];
    outSeg[i] = readSeg(i + offsetA) * winA + readSeg(i + offsetB) * winB;
    gPhase += 1.0 / GRAIN_SIZE;
    if (gPhase >= 1.0) gPhase -= 1.0;
  }
  return outSeg;
}

export function autoTuneSegment(srcSeg: Float32Array, sampleRate: number): Float32Array {
  const outSeg = new Float32Array(srcSeg.length);
  const blockSize = 1024;
  let gPhase = 0;
  let currentRatio = 1.0;

  const readSeg = (pos: number) => {
    if (pos < 0 || pos >= srcSeg.length - 1) return 0;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    return srcSeg[idx] * (1 - frac) + srcSeg[idx + 1] * frac;
  };

  for (let i = 0; i < srcSeg.length; i++) {
    if (i % 512 === 0 && i + blockSize < srcSeg.length) {
      const f0 = detectPitchFromFrame(srcSeg.subarray(i, i + blockSize), sampleRate);
      if (f0 && f0 >= 65 && f0 <= 850) {
        const exactMidi = 12 * Math.log2(f0 / 440) + 69;
        const targetMidi = Math.round(exactMidi);
        const targetFreq = 440 * Math.pow(2, (targetMidi - 69) / 12);
        currentRatio = Math.max(0.84, Math.min(1.19, targetFreq / f0));
      } else {
        currentRatio = 1.0;
      }
    }
    const phaseA = gPhase;
    const phaseB = (gPhase + 0.5) % 1.0;
    const offsetA = (phaseA - 0.5) * GRAIN_SIZE * (currentRatio - 1.0);
    const offsetB = (phaseB - 0.5) * GRAIN_SIZE * (currentRatio - 1.0);
    const winA = HANN_WINDOW[Math.floor(phaseA * (GRAIN_SIZE - 1))];
    const winB = HANN_WINDOW[Math.floor(phaseB * (GRAIN_SIZE - 1))];
    outSeg[i] = readSeg(i + offsetA) * winA + readSeg(i + offsetB) * winB;
    gPhase += 1.0 / GRAIN_SIZE;
    if (gPhase >= 1.0) gPhase -= 1.0;
  }
  return outSeg;
}

export function applyChopperSamples(
  seg: Float32Array,
  sampleRate: number,
  rateHz: number
): Float32Array {
  const out = new Float32Array(seg);
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const lfo = Math.sin(2 * Math.PI * rateHz * t);
    const gate = 1 / (1 + Math.exp(-12 * lfo));
    out[i] *= gate;
  }
  return out;
}

export function applyStutterGlitchSamples(
  src: Float32Array,
  sampleRate: number
): Float32Array {
  const out = new Float32Array(src.length);
  let writeCursor = 0;
  let sliceLen = Math.min(src.length, Math.floor(sampleRate * 0.065));
  while (writeCursor < out.length) {
    const curGrain = Math.max(128, sliceLen);
    for (let i = 0; i < curGrain && writeCursor < out.length; i++) {
      const env = i < 32 ? i / 32 : i > curGrain - 32 ? (curGrain - i) / 32 : 1;
      out[writeCursor++] = src[i % src.length] * env;
    }
    if (writeCursor > out.length * 0.45) {
      sliceLen = Math.max(220, Math.floor(sliceLen * 0.82));
    }
  }
  return out;
}

export function applyDeEsserSamples(seg: Float32Array): Float32Array {
  const out = new Float32Array(seg);
  let prev = 0;
  let sibEnv = 0;
  for (let i = 0; i < out.length; i++) {
    const hf = out[i] - prev;
    prev = out[i];
    const absHf = Math.abs(hf);
    sibEnv = absHf > sibEnv ? sibEnv + 0.2 * (absHf - sibEnv) : sibEnv + 0.01 * (absHf - sibEnv);
    if (sibEnv > 0.14) {
      const atten = 0.14 / (sibEnv + 1e-5);
      out[i] = out[i] - hf * (1 - atten) * 0.75;
    }
  }
  return out;
}

export function applyDePlosiveSamples(seg: Float32Array, sampleRate: number): Float32Array {
  const out = new Float32Array(seg);
  for (let i = 2; i < out.length - 2; i++) {
    const d1 = Math.abs(out[i] - out[i - 1]);
    const d2 = Math.abs(out[i + 1] - out[i]);
    const localAvg = 0.5 * (Math.abs(out[i - 2]) + Math.abs(out[i + 2]));
    if (d1 > 0.28 && d2 > 0.28 && Math.abs(out[i]) > localAvg * 3.2) {
      out[i] = 0.5 * (out[i - 1] + out[i + 1]);
    }
  }
  const rc = 1.0 / (2 * Math.PI * 125);
  const dt = 1.0 / sampleRate;
  const alpha = dt / (rc + dt);
  let lowState = 0;
  let lowEnv = 0;
  for (let i = 0; i < out.length; i++) {
    lowState += alpha * (out[i] - lowState);
    const absLow = Math.abs(lowState);
    lowEnv = absLow > lowEnv ? lowEnv + 0.05 * (absLow - lowEnv) : lowEnv + 0.002 * (absLow - lowEnv);
    if (lowEnv > 0.16) {
      const cutRatio = Math.min(0.88, (lowEnv - 0.16) * 3.0);
      out[i] -= lowState * cutRatio;
    }
  }
  return out;
}

export function applyDenoiseSamples(seg: Float32Array, sampleRate: number): Float32Array {
  const out = new Float32Array(seg);
  const win = Math.max(256, Math.floor(sampleRate * 0.025));
  let minRms = Infinity;
  for (let i = 0; i < out.length - win; i += win) {
    let s = 0;
    for (let k = 0; k < win; k++) s += out[i + k] * out[i + k];
    const r = Math.sqrt(s / win);
    if (r > 0.0001 && r < minRms) minRms = r;
  }
  const floorThresh = Math.min(0.08, Math.max(0.008, (minRms === Infinity ? 0.01 : minRms) * 2.4));
  let env = 0;
  let lpState = 0;
  for (let i = 0; i < out.length; i++) {
    const abs = Math.abs(out[i]);
    env = abs > env ? env + 0.08 * (abs - env) : env + 0.0015 * (abs - env);
    lpState += 0.18 * (out[i] - lpState);
    if (env < floorThresh) {
      const ratio = env / (floorThresh + 1e-6);
      out[i] = (out[i] * 0.3 + lpState * 0.7) * (ratio * ratio);
    }
  }
  return out;
}

export function applyHarmonicExciterSamples(seg: Float32Array): Float32Array {
  const out = new Float32Array(seg);
  let lpState = 0;
  for (let i = 0; i < out.length; i++) {
    lpState += 0.25 * (out[i] - lpState);
    const highs = out[i] - lpState;
    const excited = Math.tanh(highs * 3.8) * 0.45;
    out[i] = Math.max(-0.98, Math.min(0.98, out[i] + excited));
  }
  return out;
}

export function applyReversePreverbSamples(seg: Float32Array, sampleRate: number): Float32Array {
  const out = new Float32Array(seg);
  const rev = new Float32Array(seg);
  rev.reverse();
  const d1 = Math.floor(sampleRate * 0.029);
  const d2 = Math.floor(sampleRate * 0.037);
  const d3 = Math.floor(sampleRate * 0.043);
  const wet = new Float32Array(rev.length);
  for (let i = 0; i < rev.length; i++) {
    const c1 = i >= d1 ? wet[i - d1] * 0.55 : 0;
    const c2 = i >= d2 ? wet[i - d2] * 0.48 : 0;
    const c3 = i >= d3 ? wet[i - d3] * 0.42 : 0;
    wet[i] = rev[i] * 0.5 + (c1 + c2 + c3) * 0.48;
  }
  wet.reverse();
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.max(-0.98, Math.min(0.98, out[i] * 0.78 + wet[i] * 0.52));
  }
  return out;
}

export function applyTapeStopSamples(src: Float32Array): Float32Array {
  const outLen = Math.floor(src.length * 1.35);
  const out = new Float32Array(outLen);
  let readCursor = 0;
  for (let i = 0; i < outLen; i++) {
    const prog = i / outLen;
    const instSpeed = Math.max(0.03, Math.pow(1 - prog, 2.2));
    const idx = Math.min(src.length - 1, Math.floor(readCursor));
    const frac = readCursor - idx;
    const s0 = src[idx];
    const s1 = src[Math.min(src.length - 1, idx + 1)];
    const env = prog > 0.85 ? (1 - prog) / 0.15 : 1.0;
    out[i] = (s0 + frac * (s1 - s0)) * env;
    readCursor += instSpeed;
    if (readCursor >= src.length - 1) break;
  }
  return out;
}

export function resampleBandwidth(src: Float32Array, curSr: number, targetSr: number): Float32Array {
  const nyqRatio = Math.min(1.0, targetSr / curSr);
  const decLen = Math.max(128, Math.floor(src.length * nyqRatio));
  const down = new Float32Array(decLen);
  for (let i = 0; i < decLen; i++) {
    const pos = (i / Math.max(1, decLen - 1)) * (src.length - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    down[i] = src[idx] * (1 - frac) + src[Math.min(src.length - 1, idx + 1)] * frac;
  }
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const pos = (i / Math.max(1, src.length - 1)) * (decLen - 1);
    const idx = Math.floor(pos);
    const frac = pos - idx;
    out[i] = down[idx] * (1 - frac) + down[Math.min(decLen - 1, idx + 1)] * frac;
  }
  return out;
}

export function quantizeAndZeroDc(src: Float32Array, bits: number): Float32Array {
  let sum = 0;
  for (let i = 0; i < src.length; i++) sum += src[i];
  const mean = sum / Math.max(1, src.length);
  const out = new Float32Array(src.length);
  const steps = bits < 32 ? Math.pow(2, bits - 1) : 0;
  for (let i = 0; i < src.length; i++) {
    let v = src[i] - mean;
    if (steps > 0) v = Math.round(v * steps) / steps;
    out[i] = Math.max(-1, Math.min(1, v));
  }
  return out;
}

export function calibrateRmsSamples(src: Float32Array, targetRmsDb: number): Float32Array {
  const targetRmsLin = Math.pow(10, Math.max(-45, Math.min(-4, targetRmsDb)) / 20);
  let sq = 0;
  for (let i = 0; i < src.length; i++) sq += src[i] * src[i];
  const curRms = Math.sqrt(sq / Math.max(1, src.length));
  if (curRms < 1e-5) return new Float32Array(src);
  const gain = targetRmsLin / curRms;
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const scaled = src[i] * gain;
    out[i] = Math.abs(scaled) > 0.96 ? Math.tanh(scaled) : scaled;
  }
  return out;
}
