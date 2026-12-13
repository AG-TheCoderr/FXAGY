export type MicCaptureMode = 'voice' | 'studio';

export interface MicRecordingOptions {
  deviceId: string;
  mode: MicCaptureMode;
  inputGainDb: number;
  autoLevel: boolean;
  monitorBacking: boolean;
}

export const DEFAULT_MIC_OPTIONS: MicRecordingOptions = {
  deviceId: 'default',
  mode: 'voice',
  inputGainDb: 0,
  autoLevel: true,
  monitorBacking: false,
};

export interface MicDeviceOption {
  deviceId: string;
  label: string;
}

export interface ProcessedTakeResult {
  left: Float32Array;
  right: Float32Array;
  mono: Float32Array;
  channels: 1 | 2;
  sampleRate: number;
  durationSec: number;
  peakLinear: number;
  peakDb: string;
  rmsDb: string;
  clippedSamples: number;
  isSilent: boolean;
}

export interface MicErrorInfo {
  code: string;
  message: string;
  hint: string;
}

/**
 * Classifies getUserMedia / WebAudio recording failures into crisp, actionable messages.
 */
export function classifyMicError(err: unknown): MicErrorInfo {
  const e = err as { name?: string; message?: string } | null;
  const name = e?.name ?? '';
  const msg = (e?.message ?? '').toLowerCase();

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || msg.includes('permission')) {
    return {
      code: 'permission_denied',
      message: 'Microphone permission denied',
      hint: 'Allow microphone access in your browser site settings and retry.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || msg.includes('not found')) {
    return {
      code: 'no_device',
      message: 'No microphone found',
      hint: 'Connect a microphone or select an active input device.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || msg.includes('in use')) {
    return {
      code: 'device_busy',
      message: 'Microphone busy or unreadable',
      hint: 'Close other apps using the mic and try again.',
    };
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'overconstrained',
      message: 'Selected microphone unavailable',
      hint: 'Switched back to Default microphone — tap Rec again.',
    };
  }
  if (name === 'SecurityError' || msg.includes('secure') || msg.includes('unavailable')) {
    return {
      code: 'insecure_context',
      message: 'Microphone requires HTTPS',
      hint: 'Open this app over HTTPS or localhost with mic permissions enabled.',
    };
  }
  return {
    code: 'unknown',
    message: 'Could not start recording',
    hint: e?.message || 'Check your browser audio input settings.',
  };
}

/**
 * Removes DC bias, applies 3ms anti-click edge fades, and optionally auto-levels
 * while capping maximum boost so quiet room noise is never amplified into harsh static.
 */
export function processRecordedTake(
  leftChunks: Float32Array[],
  rightChunks: Float32Array[] | null,
  sampleRate: number,
  options?: {
    autoLevel?: boolean;
    targetPeak?: number;
    maxBoostDb?: number;
  }
): ProcessedTakeResult {
  const sr = Math.max(8000, Math.round(sampleRate || 48000));
  const autoLevel = options?.autoLevel ?? true;
  const targetPeak = options?.targetPeak ?? 0.89; // ~ -1.0 dBFS
  const maxBoostDb = options?.maxBoostDb ?? 18;
  const maxBoostLin = Math.pow(10, maxBoostDb / 20);

  const totalL = leftChunks.reduce((acc, c) => acc + c.length, 0);
  const left = new Float32Array(totalL);
  let off = 0;
  for (const chunk of leftChunks) {
    left.set(chunk, off);
    off += chunk.length;
  }

  let hasDistinctRight = false;
  let right: Float32Array;
  if (rightChunks && rightChunks.length > 0) {
    const totalR = rightChunks.reduce((acc, c) => acc + c.length, 0);
    if (totalR === totalL && totalR > 0) {
      right = new Float32Array(totalR);
      let offR = 0;
      for (const chunk of rightChunks) {
        right.set(chunk, offR);
        offR += chunk.length;
      }
      // Check if L and R are meaningfully stereo (not identical mono duplicates)
      const stride = Math.max(1, Math.floor(totalL / 512));
      let diffEnergy = 0;
      for (let i = 0; i < totalL; i += stride) {
        diffEnergy += Math.abs(left[i] - right[i]);
      }
      hasDistinctRight = diffEnergy > 0.002;
    } else {
      right = new Float32Array(left);
    }
  } else {
    right = new Float32Array(left);
  }

  const removeDcAndFade = (buf: Float32Array) => {
    const len = buf.length;
    if (len === 0) return;
    let sum = 0;
    for (let i = 0; i < len; i++) {
      const v = buf[i];
      if (Number.isFinite(v)) sum += v;
    }
    const mean = sum / len;
    for (let i = 0; i < len; i++) {
      const v = buf[i];
      buf[i] = Number.isFinite(v) ? v - mean : 0;
    }
    // 3ms smooth raised-cosine edge fades prevent start/stop clicks
    const fadeLen = Math.min(Math.floor(len * 0.25), Math.max(16, Math.floor(sr * 0.003)));
    for (let i = 0; i < fadeLen; i++) {
      const gain = 0.5 * (1 - Math.cos((Math.PI * i) / fadeLen));
      buf[i] *= gain;
      buf[len - 1 - i] *= gain;
    }
  };

  removeDcAndFade(left);
  if (hasDistinctRight) {
    removeDcAndFade(right);
  } else {
    right.set(left);
  }

  // Measure raw peak before leveling
  let rawPeak = 0;
  for (let i = 0; i < totalL; i++) {
    const aL = Math.abs(left[i]);
    if (aL > rawPeak) rawPeak = aL;
    if (hasDistinctRight) {
      const aR = Math.abs(right[i]);
      if (aR > rawPeak) rawPeak = aR;
    }
  }

  const isSilent = rawPeak < 0.0005;

  // Smart stereo-linked auto-leveling: never blasts pure room silence (> -55 dBFS required, max +18 dB boost)
  if (autoLevel && !isSilent && rawPeak > 0.0018) {
    const desiredScale = targetPeak / rawPeak;
    const clampedScale = Math.min(maxBoostLin, desiredScale);
    // Only adjust if meaningfully quiet or clipping (>1.0)
    if (clampedScale > 1.08 || rawPeak > 0.96) {
      for (let i = 0; i < totalL; i++) {
        left[i] = Math.max(-0.995, Math.min(0.995, left[i] * clampedScale));
        if (hasDistinctRight) {
          right[i] = Math.max(-0.995, Math.min(0.995, right[i] * clampedScale));
        }
      }
      if (!hasDistinctRight) right.set(left);
    }
  }

  // Build mono mixdown + final accurate metrics
  const mono = new Float32Array(totalL);
  let peakLinear = 0;
  let sumSq = 0;
  let clippedSamples = 0;
  for (let i = 0; i < totalL; i++) {
    const l = left[i];
    const r = right[i];
    const m = hasDistinctRight ? 0.5 * (l + r) : l;
    mono[i] = m;
    const p = Math.max(Math.abs(l), Math.abs(r));
    if (p > peakLinear) peakLinear = p;
    if (p >= 0.992) clippedSamples++;
    sumSq += m * m;
  }

  const rmsLinear = Math.sqrt(sumSq / Math.max(1, totalL));
  const peakDb = peakLinear > 1e-5 ? (20 * Math.log10(peakLinear)).toFixed(1) : '-∞';
  const rmsDb = rmsLinear > 1e-5 ? (20 * Math.log10(rmsLinear)).toFixed(1) : '-∞';

  return {
    left,
    right,
    mono,
    channels: hasDistinctRight ? 2 : 1,
    sampleRate: sr,
    durationSec: totalL / sr,
    peakLinear,
    peakDb,
    rmsDb,
    clippedSamples,
    isSilent,
  };
}

/**
 * Inline AudioWorkletProcessor code that captures lossless stereo/mono Float32 PCM
 * frames directly on the browser's audio rendering thread without main-thread glitches.
 */
export function buildAudioWorkletRecorderSource(): string {
  return `
class FxagyMicRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.blockSize = 1024;
    this.bufL = new Float32Array(this.blockSize);
    this.bufR = new Float32Array(this.blockSize);
    this.offset = 0;
    this.hasStereo = false;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'stop') {
        this.flush();
        this.active = false;
      }
    };
  }

  flush() {
    if (this.offset <= 0) return;
    const outL = this.bufL.slice(0, this.offset);
    if (this.hasStereo) {
      const outR = this.bufR.slice(0, this.offset);
      this.port.postMessage({ left: outL, right: outR }, [outL.buffer, outR.buffer]);
    } else {
      this.port.postMessage({ left: outL, right: null }, [outL.buffer]);
    }
    this.offset = 0;
  }

  process(inputs) {
    if (!this.active) return false;
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const chL = input[0];
    const chR = input.length > 1 && input[1] ? input[1] : null;
    if (chR) this.hasStereo = true;

    for (let i = 0; i < chL.length; i++) {
      this.bufL[this.offset] = chL[i];
      if (chR) this.bufR[this.offset] = chR[i];
      this.offset++;
      if (this.offset >= this.blockSize) {
        this.flush();
      }
    }
    return true;
  }
}
registerProcessor('fxagy-mic-recorder', FxagyMicRecorderProcessor);
`;
}

export function formatRecordingClock(sec: number): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped % 1) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}
