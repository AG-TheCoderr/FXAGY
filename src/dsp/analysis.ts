export interface NoteInfo {
  note: string;
  cents: number;
  centsStr: string;
}

export interface DynamicsMetrics {
  peak: number;
  rms: number;
  peakDb: string;
  rmsDb: string;
  crestDb: string;
}

export interface FormantPeaks {
  f1: number;
  f2: number;
  f3: number;
  avgF0: number | null;
}

export interface ForensicReport {
  timestamp: string;
  clipName: string;
  origin: string;
  format: string;
  sampleRate: number;
  nyquistHz: number;
  durationSec: number;
  totalSamples: number;
  memoryFloat32KB: number;
  memoryPcm16KB: number;
  dynamics: {
    truePeakLinear: number;
    truePeakDb: string;
    rmsDb: string;
    crestFactorDb: string;
    dynamicSpreadDb: number;
    dcOffset: number;
    clippedSamples: number;
    silenceRatioPct: number;
  };
  pitchAndCadence: {
    medianF0Hz: number | null;
    meanF0Hz: number | null;
    sigmaF0Hz: number;
    minF0Hz: number | null;
    maxF0Hz: number | null;
    spanSemitones: number;
    voicedRatioPct: number;
    meanZcrPerSec: number;
    syllableOnsets: number;
    onsetRatePerSec: number;
    estimatedCadenceBpm: number;
  };
  formantsAndSpectrum: {
    f1Hz: number;
    f2Hz: number;
    f3Hz: number;
    spectralCentroidHz: number;
    spectralRolloff85Hz: number;
    bandsPct: {
      sub: number;
      low: number;
      mid: number;
      pres: number;
      air: number;
    };
  };
  timeline: {
    numFrames: number;
    hopSize: number;
    rms: Float32Array;
    f0: Float32Array;
    zcr: Float32Array;
  };
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function freqToNoteAndCents(freq: number | null): NoteInfo {
  if (!freq || freq < 25 || freq > 4500) {
    return { note: '--', cents: 0, centsStr: '' };
  }
  const exactMidi = 12 * Math.log2(freq / 440) + 69;
  const nearestMidi = Math.round(exactMidi);
  const cents = Math.round((exactMidi - nearestMidi) * 100);
  const note = NOTE_NAMES[((nearestMidi % 12) + 12) % 12];
  const octave = Math.floor(nearestMidi / 12) - 1;
  const centsSign = cents > 0 ? `+${cents}c` : `${cents}c`;
  return { note: `${note}${octave}`, cents, centsStr: ` ${centsSign}` };
}

export function measureSamplesDynamics(data: Float32Array): DynamicsMetrics {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    const abs = Math.abs(data[i]);
    if (abs > peak) peak = abs;
    sumSq += data[i] * data[i];
  }
  const rms = Math.sqrt(sumSq / Math.max(1, data.length));
  const peakDb = peak > 0.00001 ? (20 * Math.log10(peak)).toFixed(1) : '-∞';
  const rmsDb = rms > 0.00001 ? (20 * Math.log10(rms)).toFixed(1) : '-∞';
  const crestDb =
    peak > 0.00001 && rms > 0.00001
      ? (20 * Math.log10(peak / rms)).toFixed(1)
      : '0.0';
  return { peak, rms, peakDb, rmsDb, crestDb };
}

export function detectPitchFromFrame(
  frame: Float32Array,
  sampleRate: number
): number | null {
  const n = frame.length;
  let sumSq = 0;
  for (let i = 0; i < n; i++) sumSq += frame[i] * frame[i];
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  if (rms < 0.008) return null;

  const minFreq = 60;
  const maxFreq = 900;
  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / minFreq));
  if (maxLag <= minLag + 2) return null;

  const corrArray = new Float32Array(maxLag + 2);
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let normA = 0;
    let normB = 0;
    const limit = n - lag;
    for (let i = 0; i < limit; i++) {
      const a = frame[i];
      const b = frame[i + lag];
      sum += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB);
    corrArray[lag] = denom > 1e-8 ? sum / denom : 0;
  }

  let bestCorr = 0;
  let bestLag = -1;
  let passedDip = false;

  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corrArray[lag] < 0.3) passedDip = true;
    if (
      passedDip &&
      corrArray[lag] > 0.55 &&
      corrArray[lag] > corrArray[lag - 1] &&
      corrArray[lag] >= corrArray[lag + 1]
    ) {
      if (corrArray[lag] > bestCorr) {
        bestCorr = corrArray[lag];
        bestLag = lag;
        break;
      }
    }
  }

  if (bestLag <= 0) return null;

  const y1 = corrArray[bestLag - 1];
  const y2 = corrArray[bestLag];
  const y3 = corrArray[bestLag + 1];
  const denom = 2 * (2 * y2 - y1 - y3);
  const delta = Math.abs(denom) > 1e-6 ? (y3 - y1) / denom : 0;
  const refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, delta));

  return sampleRate / refinedLag;
}

export function extractFormantsFromSpectrum(
  magSpectrum: ArrayLike<number>,
  binHz: number
): { f1: number; f2: number; f3: number } {
  const numBins = magSpectrum.length;
  const smoothRadius = Math.max(2, Math.round(160 / Math.max(1, binHz)));
  const env = new Float32Array(numBins);

  for (let i = 0; i < numBins; i++) {
    let sum = 0;
    let count = 0;
    for (let k = -smoothRadius; k <= smoothRadius; k++) {
      const idx = i + k;
      if (idx >= 0 && idx < numBins) {
        sum += magSpectrum[idx];
        count++;
      }
    }
    env[i] = count > 0 ? sum / count : 0;
  }

  const findBandPeakHz = (minHz: number, maxHz: number, fallbackHz: number) => {
    const startBin = Math.max(2, Math.ceil(minHz / binHz));
    const endBin = Math.min(numBins - 2, Math.floor(maxHz / binHz));
    let bestBin = -1;
    let bestVal = -Infinity;
    for (let b = startBin; b <= endBin; b++) {
      if (env[b] >= env[b - 1] && env[b] >= env[b + 1] && env[b] > bestVal) {
        bestVal = env[b];
        bestBin = b;
      }
    }
    if (bestBin === -1) {
      for (let b = startBin; b <= endBin; b++) {
        if (env[b] > bestVal) {
          bestVal = env[b];
          bestBin = b;
        }
      }
    }
    return bestBin > 0 ? Math.round(bestBin * binHz) : fallbackHz;
  };

  const f1 = findBandPeakHz(240, 920, 500);
  const f2 = findBandPeakHz(Math.max(880, f1 + 250), 2580, 1480);
  const f3 = findBandPeakHz(Math.max(1950, f2 + 350), 3800, 2550);
  return { f1, f2, f3 };
}

export function findNearestZeroCrossing(
  data: Float32Array,
  centerIdx: number,
  maxSearch = 512
): number {
  const len = data.length;
  for (let offset = 0; offset < maxSearch; offset++) {
    const r = centerIdx + offset;
    if (
      r > 0 &&
      r < len &&
      ((data[r - 1] <= 0 && data[r] >= 0) || (data[r - 1] >= 0 && data[r] <= 0))
    ) {
      return r;
    }
    const l = centerIdx - offset;
    if (
      l > 0 &&
      l < len &&
      ((data[l - 1] <= 0 && data[l] >= 0) || (data[l - 1] >= 0 && data[l] <= 0))
    ) {
      return l;
    }
  }
  return Math.max(0, Math.min(len - 1, centerIdx));
}

export function detectNextWordBounds(
  data: Float32Array,
  sampleRate: number,
  startCursorRatio: number
): { inRatio: number; outRatio: number; nextCursorRatio: number } | null {
  const win = Math.max(128, Math.floor(sampleRate * 0.015));
  let maxRms = 0;
  for (let i = 0; i < data.length - win; i += win) {
    let s = 0;
    for (let k = 0; k < win; k++) s += data[i + k] * data[i + k];
    const r = Math.sqrt(s / win);
    if (r > maxRms) maxRms = r;
  }
  const onsetThresh = Math.max(0.015, maxRms * 0.16);
  const releaseThresh = onsetThresh * 0.55;

  let startSample = Math.floor(startCursorRatio * data.length);
  if (startSample >= data.length - win * 4) startSample = 0;

  let foundIn = -1;
  let foundOut = -1;

  for (let i = startSample; i < data.length - win; i += Math.floor(win / 2)) {
    let s = 0;
    for (let k = 0; k < win; k++) s += data[i + k] * data[i + k];
    const r = Math.sqrt(s / win);
    if (foundIn === -1 && r >= onsetThresh) {
      foundIn = Math.max(0, i - win);
    } else if (foundIn !== -1 && r < releaseThresh && i - foundIn > sampleRate * 0.08) {
      foundOut = Math.min(data.length, i + win * 2);
      break;
    }
  }

  if (foundIn === -1) return null;
  if (foundOut === -1) foundOut = data.length;

  const snappedIn = findNearestZeroCrossing(data, foundIn);
  const snappedOut = Math.max(snappedIn + 64, findNearestZeroCrossing(data, foundOut));
  const inRatio = snappedIn / data.length;
  const outRatio = Math.min(1.0, snappedOut / data.length);
  return {
    inRatio,
    outRatio,
    nextCursorRatio: outRatio >= 0.98 ? 0 : outRatio,
  };
}

export function computeForensicReport(
  data: Float32Array,
  sampleRate: number,
  clipName: string,
  origin: string,
  format: string
): { report: ForensicReport; formants: FormantPeaks } {
  const totalSamples = data.length;
  const durationSec = totalSamples / sampleRate;
  const nyquistHz = sampleRate / 2;
  const dyn = measureSamplesDynamics(data);

  // Probe F0 & spectral formants across up to 16 windows
  const frameSize = 1024;
  const numProbes = Math.min(16, Math.max(1, Math.floor(totalSamples / frameSize)));
  const probeStep = Math.max(1, Math.floor((totalSamples - frameSize) / numProbes));
  const detectedF0s: number[] = [];
  const accumMag = new Float32Array(frameSize / 2);
  let voicedProbes = 0;

  for (let p = 0; p < numProbes; p++) {
    const offset = p * probeStep;
    if (offset + frameSize > totalSamples) break;
    const slice = data.subarray(offset, offset + frameSize);
    const f0 = detectPitchFromFrame(slice, sampleRate);
    if (f0 !== null) detectedF0s.push(f0);

    let e = 0;
    for (let i = 0; i < frameSize; i++) e += slice[i] * slice[i];
    if (Math.sqrt(e / frameSize) > 0.015) {
      voicedProbes++;
      const maxBin = Math.min(frameSize / 2 - 1, Math.ceil(4200 / (sampleRate / frameSize)));
      for (let k = 2; k <= maxBin; k++) {
        let re = 0;
        let im = 0;
        const omega = (2 * Math.PI * k) / frameSize;
        for (let n = 0; n < frameSize; n += 2) {
          const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (frameSize - 1)));
          const s = slice[n] * w;
          re += s * Math.cos(omega * n);
          im -= s * Math.sin(omega * n);
        }
        accumMag[k] += Math.sqrt(re * re + im * im);
      }
    }
  }

  const baseFormants =
    voicedProbes > 0
      ? extractFormantsFromSpectrum(accumMag, sampleRate / frameSize)
      : { f1: 520, f2: 1480, f3: 2550 };

  let sumVal = 0;
  let clippedCount = 0;
  for (let i = 0; i < totalSamples; i++) {
    const v = data[i];
    sumVal += v;
    if (Math.abs(v) >= 0.998) clippedCount++;
  }
  const dcOffset = sumVal / Math.max(1, totalSamples);

  const hopSize = Math.max(128, Math.floor(totalSamples / 140));
  const numFrames = Math.max(1, Math.floor(totalSamples / hopSize));
  const timelineRms = new Float32Array(numFrames);
  const timelineF0 = new Float32Array(numFrames);
  const timelineZcr = new Float32Array(numFrames);
  const frameDbList: number[] = [];
  let silentFrames = 0;
  let voicedFrameCount = 0;
  let totalZcrSum = 0;
  let onsetCount = 0;
  let prevFrameRms = 0;

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    const end = Math.min(totalSamples, start + hopSize);
    const len = Math.max(1, end - start);
    let sq = 0;
    let zc = 0;
    for (let i = start; i < end; i++) {
      sq += data[i] * data[i];
      if (
        i > start &&
        ((data[i - 1] < 0 && data[i] >= 0) || (data[i - 1] >= 0 && data[i] < 0))
      ) {
        zc++;
      }
    }
    const fRms = Math.sqrt(sq / len);
    timelineRms[f] = fRms;
    const fDb = fRms > 1e-5 ? 20 * Math.log10(fRms) : -90;
    if (fDb < -45) silentFrames++;
    else frameDbList.push(fDb);

    if (fRms > 0.04 && fRms > prevFrameRms * 1.45) onsetCount++;
    prevFrameRms = fRms;

    const zcrRate = (zc / len) * sampleRate;
    timelineZcr[f] = zcrRate;
    totalZcrSum += zcrRate;

    const pWin = Math.min(1024, totalSamples - start);
    if (pWin >= 512 && fRms > 0.012) {
      const f0 = detectPitchFromFrame(data.subarray(start, start + pWin), sampleRate);
      if (f0) {
        timelineF0[f] = f0;
        voicedFrameCount++;
      }
    }
  }

  frameDbList.sort((a, b) => a - b);
  const p10 = frameDbList.length > 2 ? frameDbList[Math.floor(frameDbList.length * 0.1)] : -60;
  const p95 = frameDbList.length > 2 ? frameDbList[Math.floor(frameDbList.length * 0.95)] : -6;
  const dynSpreadDb = Number(Math.max(0, p95 - p10).toFixed(1));
  const silencePct = Number(((silentFrames / numFrames) * 100).toFixed(1));
  const voicedPct = Number(((voicedFrameCount / numFrames) * 100).toFixed(1));
  const meanZcr = Math.round(totalZcrSum / numFrames);

  const validPitches = Array.from(timelineF0).filter((v) => v > 0);
  const allF0 = validPitches.length > 0 ? validPitches : detectedF0s;
  let medianF0: number | null = null;
  let meanF0: number | null = null;
  let sigmaF0 = 0;
  let minF0: number | null = null;
  let maxF0: number | null = null;
  let spanSemitones = 0;

  if (allF0.length > 0) {
    const sorted = [...allF0].sort((a, b) => a - b);
    medianF0 = sorted[Math.floor(sorted.length / 2)];
    minF0 = sorted[0];
    maxF0 = sorted[sorted.length - 1];
    spanSemitones = Number((12 * Math.log2(maxF0 / Math.max(1, minF0))).toFixed(1));
    meanF0 = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const variance =
      sorted.reduce((acc, v) => acc + (v - (meanF0 as number)) ** 2, 0) / sorted.length;
    sigmaF0 = Math.sqrt(variance);
  }

  const fftSize = 512;
  const halfFft = fftSize / 2;
  const binHz = sampleRate / fftSize;
  const avgSpectrum = new Float32Array(halfFft);
  const specProbes = Math.min(10, Math.max(1, Math.floor(totalSamples / fftSize)));
  const specStep = Math.max(1, Math.floor((totalSamples - fftSize) / specProbes));

  for (let p = 0; p < specProbes; p++) {
    const off = p * specStep;
    if (off + fftSize > totalSamples) break;
    for (let k = 1; k < halfFft; k++) {
      let re = 0;
      let im = 0;
      const omega = (2 * Math.PI * k) / fftSize;
      for (let n = 0; n < fftSize; n += 2) {
        const s = data[off + n];
        re += s * Math.cos(omega * n);
        im -= s * Math.sin(omega * n);
      }
      avgSpectrum[k] += Math.sqrt(re * re + im * im);
    }
  }

  let totalSpecEnergy = 0;
  let weightedFreq = 0;
  let bandSub = 0;
  let bandLow = 0;
  let bandMid = 0;
  let bandPres = 0;
  let bandAir = 0;

  for (let k = 1; k < halfFft; k++) {
    const hz = k * binHz;
    const mag = avgSpectrum[k];
    totalSpecEnergy += mag;
    weightedFreq += hz * mag;
    if (hz < 120) bandSub += mag;
    else if (hz < 500) bandLow += mag;
    else if (hz < 2000) bandMid += mag;
    else if (hz < 6000) bandPres += mag;
    else bandAir += mag;
  }

  const specCentroidHz = totalSpecEnergy > 0 ? Math.round(weightedFreq / totalSpecEnergy) : 0;
  let accumEnergy = 0;
  let specRolloffHz = 0;
  for (let k = 1; k < halfFft; k++) {
    accumEnergy += avgSpectrum[k];
    if (accumEnergy >= totalSpecEnergy * 0.85) {
      specRolloffHz = Math.round(k * binHz);
      break;
    }
  }

  const normBand = (val: number) =>
    totalSpecEnergy > 0 ? Math.round((val / totalSpecEnergy) * 100) : 0;

  const onsetRatePerSec = Number((onsetCount / Math.max(0.1, durationSec)).toFixed(1));
  const estBpm = Math.min(220, Math.max(45, Math.round((onsetCount / Math.max(0.2, durationSec)) * 30)));

  const report: ForensicReport = {
    timestamp: new Date().toISOString(),
    clipName,
    origin,
    format,
    sampleRate,
    nyquistHz,
    durationSec: Number(durationSec.toFixed(4)),
    totalSamples,
    memoryFloat32KB: Number(((totalSamples * 4) / 1024).toFixed(1)),
    memoryPcm16KB: Number(((totalSamples * 2) / 1024).toFixed(1)),
    dynamics: {
      truePeakLinear: Number(dyn.peak.toFixed(4)),
      truePeakDb: dyn.peakDb,
      rmsDb: dyn.rmsDb,
      crestFactorDb: dyn.crestDb,
      dynamicSpreadDb: dynSpreadDb,
      dcOffset: Number(dcOffset.toFixed(6)),
      clippedSamples: clippedCount,
      silenceRatioPct: silencePct,
    },
    pitchAndCadence: {
      medianF0Hz: medianF0 ? Number(medianF0.toFixed(1)) : null,
      meanF0Hz: meanF0 ? Number(meanF0.toFixed(1)) : null,
      sigmaF0Hz: Number(sigmaF0.toFixed(1)),
      minF0Hz: minF0 ? Number(minF0.toFixed(1)) : null,
      maxF0Hz: maxF0 ? Number(maxF0.toFixed(1)) : null,
      spanSemitones,
      voicedRatioPct: voicedPct,
      meanZcrPerSec: meanZcr,
      syllableOnsets: onsetCount,
      onsetRatePerSec,
      estimatedCadenceBpm: estBpm,
    },
    formantsAndSpectrum: {
      f1Hz: baseFormants.f1,
      f2Hz: baseFormants.f2,
      f3Hz: baseFormants.f3,
      spectralCentroidHz: specCentroidHz,
      spectralRolloff85Hz: specRolloffHz,
      bandsPct: {
        sub: normBand(bandSub),
        low: normBand(bandLow),
        mid: normBand(bandMid),
        pres: normBand(bandPres),
        air: normBand(bandAir),
      },
    },
    timeline: {
      numFrames,
      hopSize,
      rms: timelineRms,
      f0: timelineF0,
      zcr: timelineZcr,
    },
  };

  return {
    report,
    formants: { ...baseFormants, avgF0: medianF0 },
  };
}

export type WavBitDepth = 16 | 24 | 32;

export interface WavEncodeOptions {
  bitDepth?: WavBitDepth;
  dither?: boolean;
}

/**
 * 4-point Catmull-Rom / Hermite cubic interpolation resampler for clean
 * sample-rate conversion (44.1kHz <-> 48kHz <-> 96kHz) without aliasing dullness.
 */
export function resampleAudioChannel(
  src: Float32Array,
  srcRate: number,
  dstRate: number
): Float32Array {
  if (src.length === 0 || srcRate === dstRate || srcRate <= 0 || dstRate <= 0) {
    return new Float32Array(src);
  }
  const ratio = srcRate / dstRate;
  const outLen = Math.max(1, Math.round(src.length / ratio));
  const out = new Float32Array(outLen);
  const last = src.length - 1;

  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const t = pos - idx;

    const y0 = src[Math.max(0, idx - 1)];
    const y1 = src[Math.min(last, idx)];
    const y2 = src[Math.min(last, idx + 1)];
    const y3 = src[Math.min(last, idx + 2)];

    const c0 = y1;
    const c1 = 0.5 * (y2 - y0);
    const c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);

    out[i] = ((c3 * t + c2) * t + c1) * t + c0;
  }
  return out;
}

/**
 * Transparent stereo-linked lookahead soft-knee True-Peak brickwall limiter.
 * Prevents harsh digital clipping while preserving stereo imaging.
 */
export function applyTruePeakLimiter(
  channels: Float32Array[],
  sampleRate: number,
  ceilingDb = -0.3
): Float32Array[] {
  const numCh = channels.length;
  const len = channels[0]?.length ?? 0;
  if (numCh === 0 || len === 0) return channels.map((c) => new Float32Array(c));

  const ceiling = Math.pow(10, ceilingDb / 20);
  const out = channels.map((c) => new Float32Array(c));
  const lookahead = Math.max(8, Math.min(256, Math.floor(sampleRate * 0.002)));
  const releaseCoeff = Math.exp(-1 / Math.max(1, sampleRate * 0.06));
  const attackCoeff = Math.exp(-1 / Math.max(1, sampleRate * 0.0005));

  let gain = 1.0;

  for (let i = 0; i < len; i++) {
    // Look ahead over a tiny window for smooth pre-attack gain reduction
    let windowPeak = 0;
    const end = Math.min(len, i + lookahead);
    for (let j = i; j < end; j++) {
      for (let c = 0; c < numCh; c++) {
        const a = Math.abs(channels[c][j]);
        if (a > windowPeak) windowPeak = a;
      }
    }

    const desiredGain = windowPeak > ceiling ? ceiling / windowPeak : 1.0;
    if (desiredGain < gain) {
      gain = desiredGain + attackCoeff * (gain - desiredGain);
    } else {
      gain = desiredGain + releaseCoeff * (gain - desiredGain);
    }

    for (let c = 0; c < numCh; c++) {
      let v = channels[c][i] * gain;
      // Hard safety clamp at ceiling so true peaks never breach 0 dBFS
      if (v > ceiling) v = ceiling;
      else if (v < -ceiling) v = -ceiling;
      else if (!Number.isFinite(v)) v = 0;
      out[c][i] = v;
    }
  }

  return out;
}

/**
 * Stereo-linked peak normalization preserving L/R balance.
 */
export function normalizeStereoChannels(
  channels: Float32Array[],
  targetDb = -1.0
): Float32Array[] {
  const out = channels.map((c) => new Float32Array(c));
  let maxPeak = 0;
  for (let c = 0; c < out.length; c++) {
    const ch = out[c];
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > maxPeak) maxPeak = a;
    }
  }
  if (maxPeak > 1e-5) {
    const targetLin = Math.pow(10, targetDb / 20);
    const scale = targetLin / maxPeak;
    for (let c = 0; c < out.length; c++) {
      const ch = out[c];
      for (let i = 0; i < ch.length; i++) {
        ch[i] *= scale;
      }
    }
  }
  return out;
}

export function encodeChannelsToWavBytes(
  channels: Float32Array[],
  sampleRate: number,
  options?: WavEncodeOptions
): Uint8Array {
  const numChannels = channels.length;
  const numSamples = channels[0]?.length ?? 0;
  const bitDepth: WavBitDepth = options?.bitDepth ?? 16;
  const useDither = options?.dither ?? (bitDepth !== 32);
  const bytesPerSample = bitDepth / 8;
  const audioFormat = bitDepth === 32 ? 3 : 1; // 1 = Linear PCM, 3 = IEEE 754 Float
  const blockAlign = numChannels * bytesPerSample;
  const dataByteLength = numSamples * blockAlign;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeString(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  // Deterministic lightweight LCG for clean TPDF dithering without noisy bias
  let rng = 0x12345678;
  const nextRand = () => {
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    return rng / 0xffffffff;
  };

  if (bitDepth === 32) {
    for (let i = 0; i < numSamples; i++) {
      for (let c = 0; c < numChannels; c++) {
        const s = channels[c][i];
        view.setFloat32(offset, Number.isFinite(s) ? s : 0, true);
        offset += 4;
      }
    }
  } else if (bitDepth === 24) {
    const scale = 8388607; // 2^23 - 1
    for (let i = 0; i < numSamples; i++) {
      for (let c = 0; c < numChannels; c++) {
        let s = channels[c][i];
        if (!Number.isFinite(s)) s = 0;
        const dither = useDither ? (nextRand() - nextRand()) / scale : 0;
        const clamped = Math.max(-1, Math.min(1, s + dither));
        let intVal = Math.round(clamped * scale);
        if (intVal > 8388607) intVal = 8388607;
        if (intVal < -8388608) intVal = -8388608;
        view.setUint8(offset, intVal & 0xff);
        view.setUint8(offset + 1, (intVal >> 8) & 0xff);
        view.setUint8(offset + 2, (intVal >> 16) & 0xff);
        offset += 3;
      }
    }
  } else {
    const scale = 32767; // 2^15 - 1
    for (let i = 0; i < numSamples; i++) {
      for (let c = 0; c < numChannels; c++) {
        let s = channels[c][i];
        if (!Number.isFinite(s)) s = 0;
        const dither = useDither ? (nextRand() - nextRand()) / scale : 0;
        const clamped = Math.max(-1, Math.min(1, s + dither));
        const intVal = Math.max(-32768, Math.min(32767, Math.round(clamped * scale)));
        view.setInt16(offset, intVal, true);
        offset += 2;
      }
    }
  }
  return new Uint8Array(buffer);
}
