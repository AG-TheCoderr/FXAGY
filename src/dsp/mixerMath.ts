import {
  applyTruePeakLimiter,
  encodeChannelsToWavBytes,
  measureSamplesDynamics,
  normalizeStereoChannels,
  resampleAudioChannel,
  WavBitDepth,
} from './analysis';
import { normalizeSamples, synthesizeVoicePhrase } from './bufferOps';

export interface MediaPoolAsset {
  id: string;
  name: string;
  origin: string;
  sampleRate: number;
  channels: number;
  durationSec: number;
  createdAt: number;
  left: Float32Array;
  right: Float32Array;
  mono: Float32Array;
  peaks: Float32Array;
}

export interface MixerClip {
  id: string;
  assetId: string;
  name: string;
  startSec: number;
  trimStartSec: number;
  trimEndSec: number; // relative to asset start; clip duration = trimEndSec - trimStartSec
  fadeInSec: number;
  fadeOutSec: number;
  gainDb: number;
  reversed: boolean;
}

export interface MixerTrack {
  id: string;
  name: string;
  color: string;
  gainDb: number; // -60 to +12 dB
  pan: number; // -1 to +1
  eqLowDb: number; // -12 to +12 dB (120 Hz)
  eqMidDb: number; // -12 to +12 dB (1200 Hz)
  eqHighDb: number; // -12 to +12 dB (6000 Hz)
  phaseInvert: boolean;
  muted: boolean;
  solo: boolean;
  clips: MixerClip[];
}

export interface MixerMasterBus {
  gainDb: number;
  pan: number;
  limiterEnabled: boolean;
  limiterCeilingDb: number;
}

export interface MixerProjectState {
  bpm: number;
  snapToGrid: boolean;
  timeFormat: 'time' | 'bars';
  loopEnabled: boolean;
  loopStartSec: number;
  loopEndSec: number;
  tracks: MixerTrack[];
  master: MixerMasterBus;
}

export const TRACK_SWATCHES = [
  '#ffffff',
  '#d4d4d8',
  '#a1a1aa',
  '#e4e4e7',
  '#71717a',
  '#f4f4f5',
];

export const DEFAULT_MIXER_MASTER: MixerMasterBus = {
  gainDb: 0,
  pan: 0,
  limiterEnabled: true,
  limiterCeilingDb: -0.3,
};

export const DEFAULT_MIXER_PROJECT: MixerProjectState = {
  bpm: 120,
  snapToGrid: true,
  timeFormat: 'time',
  loopEnabled: true,
  loopStartSec: 0,
  loopEndSec: 8,
  tracks: [],
  master: { ...DEFAULT_MIXER_MASTER },
};

export function dbToLinear(db: number): number {
  if (db <= -59.5) return 0;
  return Math.pow(10, db / 20);
}

export function linearToDb(lin: number): number {
  if (lin <= 1e-5) return -60;
  return 20 * Math.log10(lin);
}

/**
 * Constant-power -3dB center stereo pan law.
 */
export function constantPowerPan(pan: number): { left: number; right: number } {
  const clamped = Math.max(-1, Math.min(1, pan));
  const angle = ((clamped + 1) * Math.PI) / 4;
  return {
    left: Math.cos(angle),
    right: Math.sin(angle),
  };
}

export function computeWaveformPeaks(mono: Float32Array, buckets = 240): Float32Array {
  const count = Math.max(16, buckets);
  const peaks = new Float32Array(count);
  if (mono.length === 0) return peaks;
  const step = mono.length / count;
  for (let b = 0; b < count; b++) {
    const start = Math.floor(b * step);
    const end = Math.min(mono.length, Math.max(start + 1, Math.floor((b + 1) * step)));
    let maxVal = 0;
    for (let i = start; i < end; i++) {
      const a = Math.abs(mono[i]);
      if (a > maxVal) maxVal = a;
    }
    peaks[b] = maxVal;
  }
  return peaks;
}

export function createMediaPoolAsset(params: {
  id?: string;
  name: string;
  origin: string;
  sampleRate: number;
  channels: number;
  left: Float32Array;
  right?: Float32Array;
}): MediaPoolAsset {
  const left = new Float32Array(params.left);
  const right = params.right ? new Float32Array(params.right) : new Float32Array(left);
  const mono = new Float32Array(left.length);
  for (let i = 0; i < left.length; i++) {
    mono[i] = 0.5 * (left[i] + right[i]);
  }
  return {
    id: params.id ?? `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: params.name,
    origin: params.origin,
    sampleRate: params.sampleRate,
    channels: params.channels,
    durationSec: left.length / Math.max(1, params.sampleRate),
    createdAt: Date.now(),
    left,
    right,
    mono,
    peaks: computeWaveformPeaks(mono, 240),
  };
}

export function createClipFromAsset(asset: MediaPoolAsset, startSec = 0, id?: string): MixerClip {
  return {
    id: id ?? `clip_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    assetId: asset.id,
    name: asset.name,
    startSec: Math.max(0, startSec),
    trimStartSec: 0,
    trimEndSec: Math.max(0.05, asset.durationSec),
    fadeInSec: 0,
    fadeOutSec: 0,
    gainDb: 0,
    reversed: false,
  };
}

export function createTrack(name: string, index: number, clips: MixerClip[] = [], id?: string): MixerTrack {
  return {
    id: id ?? `trk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name,
    color: TRACK_SWATCHES[index % TRACK_SWATCHES.length],
    gainDb: 0,
    pan: 0,
    eqLowDb: 0,
    eqMidDb: 0,
    eqHighDb: 0,
    phaseInvert: false,
    muted: false,
    solo: false,
    clips,
  };
}

export function getClipDurationSec(clip: MixerClip): number {
  return Math.max(0.05, clip.trimEndSec - clip.trimStartSec);
}

export function getAudibleTrackIds(tracks: MixerTrack[]): Set<string> {
  const anySolo = tracks.some((t) => t.solo);
  const audible = new Set<string>();
  for (const t of tracks) {
    if (anySolo) {
      if (t.solo && !t.muted) audible.add(t.id);
    } else if (!t.muted) {
      audible.add(t.id);
    }
  }
  return audible;
}

export function computeProjectDuration(tracks: MixerTrack[]): number {
  let maxEnd = 0;
  for (const t of tracks) {
    for (const c of t.clips) {
      const end = c.startSec + getClipDurationSec(c);
      if (end > maxEnd) maxEnd = end;
    }
  }
  return maxEnd;
}

export function splitClipAtTime(
  clip: MixerClip,
  splitTimeSec: number
): [MixerClip, MixerClip] | null {
  const dur = getClipDurationSec(clip);
  const rel = splitTimeSec - clip.startSec;
  if (rel <= 0.05 || rel >= dur - 0.05) return null;

  const leftClip: MixerClip = {
    ...clip,
    id: `${clip.id}_a_${Math.random().toString(36).slice(2, 5)}`,
    trimEndSec: clip.trimStartSec + rel,
    fadeOutSec: Math.min(clip.fadeOutSec, rel * 0.5),
  };

  const rightDur = dur - rel;
  const rightClip: MixerClip = {
    ...clip,
    id: `${clip.id}_b_${Math.random().toString(36).slice(2, 5)}`,
    startSec: splitTimeSec,
    trimStartSec: clip.trimStartSec + rel,
    fadeInSec: Math.min(clip.fadeInSec, rightDur * 0.5),
  };

  return [leftClip, rightClip];
}

export function snapTimeToGrid(timeSec: number, bpm: number, enabled: boolean, subdivision = 4): number {
  const clamped = Math.max(0, timeSec);
  if (!enabled || bpm <= 0) return Number(clamped.toFixed(3));
  const beatSec = 60 / bpm;
  const gridStep = beatSec / Math.max(1, subdivision / 2); // eighth-note grid at sub=4
  return Math.max(0, Math.round(clamped / gridStep) * gridStep);
}

interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designShelfOrPeak(
  type: 'lowshelf' | 'peaking' | 'highshelf',
  freq: number,
  sampleRate: number,
  gainDb: number,
  q = 1.0
): BiquadCoeffs {
  if (Math.abs(gainDb) < 0.05) {
    return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
  }
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * Math.min(sampleRate * 0.45, Math.max(20, freq))) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;

  if (type === 'peaking') {
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  } else if (type === 'lowshelf') {
    const beta = 2 * Math.sqrt(A) * (sinW0 / 2) * Math.sqrt(2);
    b0 = A * ((A + 1) - (A - 1) * cosW0 + beta);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosW0);
    b2 = A * ((A + 1) - (A - 1) * cosW0 - beta);
    a0 = (A + 1) + (A - 1) * cosW0 + beta;
    a1 = -2 * ((A - 1) + (A + 1) * cosW0);
    a2 = (A + 1) + (A - 1) * cosW0 - beta;
  } else {
    const beta = 2 * Math.sqrt(A) * (sinW0 / 2) * Math.sqrt(2);
    b0 = A * ((A + 1) + (A - 1) * cosW0 + beta);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW0);
    b2 = A * ((A + 1) + (A - 1) * cosW0 - beta);
    a0 = (A + 1) - (A - 1) * cosW0 + beta;
    a1 = 2 * ((A - 1) - (A + 1) * cosW0);
    a2 = (A + 1) - (A - 1) * cosW0 - beta;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

function applyBiquadInPlace(buf: Float32Array, c: BiquadCoeffs): void {
  if (c.b0 === 1 && c.b1 === 0 && c.b2 === 0 && c.a1 === 0 && c.a2 === 0) return;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
    buf[i] = y0;
  }
}

export interface OfflineMixOptions {
  sampleRate?: number;
  bitDepth?: WavBitDepth;
  channels?: 1 | 2;
  limiter?: boolean;
  normalize?: boolean;
  onlyTrackId?: string;
}

export interface OfflineMixResult {
  left: Float32Array;
  right: Float32Array;
  wavBytes: Uint8Array;
  peakDb: string;
  rmsDb: string;
  clippedSamples: number;
  durationSec: number;
  sampleRate: number;
  bitDepth: WavBitDepth;
  channels: 1 | 2;
}

/**
 * Pure deterministic sample-accurate multi-track stereo mixdown renderer.
 * Supports per-clip start offset, trim, fades, reverse, per-track 3-band EQ,
 * phase invert, constant-power pan, Mute/Solo, Master bus gain/pan,
 * optional normalization, true-peak brickwall limiter, and 16/24/32-bit WAV output.
 */
export function renderMixerOffline(
  tracks: MixerTrack[],
  assetsById: Map<string, MediaPoolAsset>,
  master: MixerMasterBus,
  options?: OfflineMixOptions
): OfflineMixResult {
  const targetSr = options?.sampleRate ?? 48000;
  const bitDepth: WavBitDepth = options?.bitDepth ?? 24;
  const targetChannels: 1 | 2 = options?.channels ?? 2;
  const useLimiter = options?.limiter ?? master.limiterEnabled;
  const useNormalize = options?.normalize ?? false;

  const activeTracks = options?.onlyTrackId
    ? tracks.filter((t) => t.id === options.onlyTrackId)
    : (() => {
        const audibleIds = getAudibleTrackIds(tracks);
        return tracks.filter((t) => audibleIds.has(t.id));
      })();

  const totalSec = Math.max(0.25, computeProjectDuration(activeTracks));
  const totalFrames = Math.max(256, Math.ceil(totalSec * targetSr));
  const masterL = new Float32Array(totalFrames);
  const masterR = new Float32Array(totalFrames);

  for (const track of activeTracks) {
    if (track.clips.length === 0) continue;
    const trkL = new Float32Array(totalFrames);
    const trkR = new Float32Array(totalFrames);

    for (const clip of track.clips) {
      const asset = assetsById.get(clip.assetId);
      if (!asset || asset.left.length === 0) continue;

      const srcL =
        asset.sampleRate === targetSr
          ? asset.left
          : resampleAudioChannel(asset.left, asset.sampleRate, targetSr);
      const srcR =
        asset.sampleRate === targetSr
          ? asset.right
          : resampleAudioChannel(asset.right, asset.sampleRate, targetSr);

      const trimStartFrame = Math.max(0, Math.min(srcL.length - 1, Math.floor(clip.trimStartSec * targetSr)));
      const trimEndFrame = Math.max(
        trimStartFrame + 1,
        Math.min(srcL.length, Math.floor(clip.trimEndSec * targetSr))
      );
      const clipFrames = trimEndFrame - trimStartFrame;
      const dstStart = Math.max(0, Math.floor(clip.startSec * targetSr));
      const clipGain = dbToLinear(clip.gainDb);
      const fadeInFrames = Math.min(Math.floor(clipFrames * 0.5), Math.floor(clip.fadeInSec * targetSr));
      const fadeOutFrames = Math.min(Math.floor(clipFrames * 0.5), Math.floor(clip.fadeOutSec * targetSr));

      for (let i = 0; i < clipFrames; i++) {
        const dstIdx = dstStart + i;
        if (dstIdx >= totalFrames) break;
        const srcIdx = clip.reversed ? trimEndFrame - 1 - i : trimStartFrame + i;
        if (srcIdx < 0 || srcIdx >= srcL.length) continue;

        let env = clipGain;
        if (fadeInFrames > 0 && i < fadeInFrames) {
          const r = i / fadeInFrames;
          env *= r * r;
        }
        if (fadeOutFrames > 0 && i >= clipFrames - fadeOutFrames) {
          const r = (clipFrames - 1 - i) / fadeOutFrames;
          env *= r * r;
        }

        trkL[dstIdx] += srcL[srcIdx] * env;
        trkR[dstIdx] += srcR[srcIdx] * env;
      }
    }

    // Apply per-track 3-band EQ
    const lowC = designShelfOrPeak('lowshelf', 120, targetSr, track.eqLowDb, 0.7);
    const midC = designShelfOrPeak('peaking', 1200, targetSr, track.eqMidDb, 1.0);
    const highC = designShelfOrPeak('highshelf', 6000, targetSr, track.eqHighDb, 0.7);
    applyBiquadInPlace(trkL, lowC);
    applyBiquadInPlace(trkL, midC);
    applyBiquadInPlace(trkL, highC);
    applyBiquadInPlace(trkR, lowC);
    applyBiquadInPlace(trkR, midC);
    applyBiquadInPlace(trkR, highC);

    const trkGain = dbToLinear(track.gainDb) * (track.phaseInvert ? -1 : 1);
    const panLaw = constantPowerPan(track.pan);
    // Stereo balance scaling: center preserves L/R unity, pan shifts smoothly
    const panScaleL = panLaw.left * Math.SQRT2;
    const panScaleR = panLaw.right * Math.SQRT2;

    for (let i = 0; i < totalFrames; i++) {
      masterL[i] += trkL[i] * trkGain * panScaleL;
      masterR[i] += trkR[i] * trkGain * panScaleR;
    }
  }

  // Apply Master Gain & Pan
  const mGain = dbToLinear(master.gainDb);
  const mPan = constantPowerPan(master.pan);
  const mScaleL = mGain * mPan.left * Math.SQRT2;
  const mScaleR = mGain * mPan.right * Math.SQRT2;
  for (let i = 0; i < totalFrames; i++) {
    masterL[i] *= mScaleL;
    masterR[i] *= mScaleR;
  }

  let outChannels: Float32Array[] =
    targetChannels === 1
      ? [
          (() => {
            const mono = new Float32Array(totalFrames);
            for (let i = 0; i < totalFrames; i++) mono[i] = 0.5 * (masterL[i] + masterR[i]);
            return mono;
          })(),
        ]
      : [masterL, masterR];

  if (useNormalize) {
    outChannels = normalizeStereoChannels(outChannels, -1.0);
  }
  if (useLimiter) {
    outChannels = applyTruePeakLimiter(outChannels, targetSr, master.limiterCeilingDb ?? -0.3);
  }

  let clippedSamples = 0;
  let peakLin = 0;
  let sumSq = 0;
  let totalCount = 0;
  for (const ch of outChannels) {
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peakLin) peakLin = a;
      if (a >= 0.999) clippedSamples++;
      sumSq += ch[i] * ch[i];
    }
    totalCount += ch.length;
  }
  const rmsLin = Math.sqrt(sumSq / Math.max(1, totalCount));
  const dyn = measureSamplesDynamics(outChannels[0]);
  const peakDb = peakLin > 1e-5 ? (20 * Math.log10(peakLin)).toFixed(1) : dyn.peakDb;
  const rmsDb = rmsLin > 1e-5 ? (20 * Math.log10(rmsLin)).toFixed(1) : dyn.rmsDb;

  const wavBytes = encodeChannelsToWavBytes(outChannels, targetSr, {
    bitDepth,
    dither: bitDepth !== 32,
  });

  return {
    left: outChannels[0],
    right: outChannels[1] ?? outChannels[0],
    wavBytes,
    peakDb,
    rmsDb,
    clippedSamples,
    durationSec: totalFrames / targetSr,
    sampleRate: targetSr,
    bitDepth,
    channels: targetChannels,
  };
}

/**
 * Generates 4 musical stereo/mono demo stems aligned at 120 BPM (4.0s = 2 bars)
 * so users can immediately test multi-track mixing, EQ, panning, solo/mute, and export.
 */
export function createDemoMultiTrackAssets(sampleRate = 48000): MediaPoolAsset[] {
  const durationSec = 4.0;
  const len = Math.floor(sampleRate * durationSec);

  // 1. Lead Voice Phrase
  const voiceMono = synthesizeVoicePhrase(sampleRate);
  const voiceAsset = createMediaPoolAsset({
    name: 'Lead Vocal',
    origin: 'Demo Stem',
    sampleRate,
    channels: 1,
    left: voiceMono,
  });

  // 2. Sub Bass Groove (120 BPM 8th-note groove)
  const bass = new Float32Array(len);
  const bassNotes = [65.41, 65.41, 77.78, 65.41, 87.31, 87.31, 73.42, 65.41]; // C2, Eb2, F2, D2
  let bassPhase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const step = Math.floor(t * 2) % bassNotes.length;
    const localT = (t * 2) % 1;
    const freq = bassNotes[step];
    bassPhase += freq / sampleRate;
    if (bassPhase >= 1) bassPhase -= 1;
    const env = Math.min(1, localT / 0.015) * Math.exp(-localT * 3.4);
    const wave = Math.sin(2 * Math.PI * bassPhase) * 0.78 + Math.sin(4 * Math.PI * bassPhase) * 0.22;
    bass[i] = Math.tanh(wave * 1.35) * env * 0.65;
  }
  const bassAsset = createMediaPoolAsset({
    name: 'Sub Bass',
    origin: 'Demo Stem',
    sampleRate,
    channels: 1,
    left: normalizeSamples(bass, 0.75),
  });

  // 3. Stereo Drum Pulse (Kick + Snare + Hat at 120 BPM)
  const drumL = new Float32Array(len);
  const drumR = new Float32Array(len);
  let rng = 987654321;
  const rand = () => {
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    return (rng / 0xffffffff) * 2 - 1;
  };
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const beatPos = (t * 2) % 1; // 120 BPM quarter notes = 0.5s
    const beatIdx = Math.floor(t * 2) % 4;
    const eighthPos = (t * 4) % 1;

    let l = 0;
    let r = 0;

    // Kick on beats 0 and 2
    if ((beatIdx === 0 || beatIdx === 2) && beatPos < 0.35) {
      const kEnv = Math.exp(-beatPos * 18);
      const kFreq = 46 + 115 * Math.exp(-beatPos * 28);
      const k = Math.sin(2 * Math.PI * kFreq * beatPos * 0.5) * kEnv * 0.85;
      l += k;
      r += k;
    }

    // Crisp Snare on beats 1 and 3
    if ((beatIdx === 1 || beatIdx === 3) && beatPos < 0.28) {
      const sEnv = Math.exp(-beatPos * 24);
      const body = Math.sin(2 * Math.PI * 195 * beatPos) * Math.exp(-beatPos * 35) * 0.45;
      const noise = rand() * sEnv * 0.48;
      l += body + noise * 0.92;
      r += body + noise * 1.05;
    }

    // Tight stereo hi-hat on 8ths
    if (eighthPos < 0.08) {
      const hEnv = Math.exp(-eighthPos * 65);
      const n = rand() * hEnv * 0.22;
      l += n * 0.75;
      r += n * 1.15;
    }

    drumL[i] = Math.max(-0.95, Math.min(0.95, l));
    drumR[i] = Math.max(-0.95, Math.min(0.95, r));
  }
  const drumAsset = createMediaPoolAsset({
    name: 'Studio Drums',
    origin: 'Demo Stem',
    sampleRate,
    channels: 2,
    left: drumL,
    right: drumR,
  });

  // 4. Wide Stereo Ambient Chord Pad (Cm9)
  const padL = new Float32Array(len);
  const padR = new Float32Array(len);
  const chordL = [261.63, 311.13, 392.0, 466.16];
  const chordR = [262.4, 310.2, 393.2, 587.33];
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const swell = Math.min(1, t / 0.6) * Math.min(1, (durationSec - t) / 0.6);
    const lfo = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.5 * t);
    let sl = 0;
    let sr = 0;
    for (let k = 0; k < chordL.length; k++) {
      sl += Math.sin(2 * Math.PI * chordL[k] * t) * 0.18;
      sr += Math.sin(2 * Math.PI * chordR[k] * t) * 0.18;
    }
    padL[i] = sl * swell * lfo;
    padR[i] = sr * swell * lfo;
  }
  const padAsset = createMediaPoolAsset({
    name: 'Stereo Pad',
    origin: 'Demo Stem',
    sampleRate,
    channels: 2,
    left: padL,
    right: padR,
  });

  return [voiceAsset, bassAsset, drumAsset, padAsset];
}
