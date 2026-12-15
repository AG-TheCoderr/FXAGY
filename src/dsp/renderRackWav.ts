import {
  applyTruePeakLimiter,
  encodeChannelsToWavBytes,
  measureSamplesDynamics,
  normalizeStereoChannels,
  resampleAudioChannel,
  WavBitDepth,
} from './analysis';
import { GRAIN_SIZE, HANN_WINDOW } from './bufferOps';
import { DEFAULT_ACTIVE_CHAIN, DEFAULT_DSP_PARAMS, VOICE_PRESETS, type DspParams, type FxModuleType, type FxRackItem } from './fxChain';
import { computeBinauralPhysics, DEFAULT_SPATIAL_PARAMS, type SpatialParams } from './spatialMath';

export interface ExportWavOptions {
  sampleRate?: number;
  bitDepth?: WavBitDepth;
  channels?: 1 | 2;
  limiter?: boolean;
  normalize?: boolean;
  includeTail?: boolean;
  regionOnly?: boolean;
}

export interface RenderedWavResult {
  blob: Blob;
  peakDb: string;
  rmsDb: string;
  clippedSamples: number;
  durationSec: number;
  sampleRate: number;
  bitDepth: WavBitDepth;
  channels: 1 | 2;
  byteLength: number;
}

export function makeDistortionCurve(amount = 0): Float32Array<ArrayBuffer> {
  const nSamples = 8192;
  const curve = new Float32Array(new ArrayBuffer(nSamples * 4));
  if (amount <= 0.5) {
    for (let i = 0; i < nSamples; i++) curve[i] = (i * 2) / nSamples - 1;
    return curve;
  }
  const k = amount * 2.5;
  const deg = Math.PI / 180;
  for (let i = 0; i < nSamples; i++) {
    const x = (i * 2) / nSamples - 1;
    curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
  }
  return curve;
}

export function createReverbImpulse(ctx: BaseAudioContext, duration = 2.0, decay = 2.5, random = Math.random): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * duration);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

export type SpatialMotion =
  | { sweep: readonly [number, number]; orbitHz?: never }
  | { orbitHz: number; sweep?: never };

export interface RackWavInput {
  /** Mono PCM, matching the FX Rack input. Samples and settings are not modified. */
  samples: Float32Array;
  sampleRate: number;
  params?: Partial<DspParams>;
  chain?: readonly FxRackItem[];
  spatial?: SpatialParams;
  /** Optional short, repeatable room for one-shots. */
  reverb?: { seconds: number; random: () => number };
  /** Optional azimuth motion over the rendered dry duration. */
  spatialMotion?: SpatialMotion;
  /** Preserve the Spatial workspace's implicit stage when it is not already in the chain. */
  forceSpatial?: boolean;
}

export interface RackWavOptions extends Omit<ExportWavOptions, 'regionOnly'> {
  /** Half-open range in source samples, before pitch, speed, and effect tails. */
  range?: { startFrame: number; endFrame: number };
  /** Smooth a one-shot boundary after filters and per-ear propagation delays. */
  fadeOutSec?: number;
}

/** Render directly in a Web Audio environment, without the live engine or a download. */
export async function renderRackWav(input: RackWavInput, options?: RackWavOptions): Promise<RenderedWavResult> {
  const sr = input.sampleRate;
  const targetSr = options?.sampleRate ?? sr;
  if (!Number.isInteger(sr) || sr <= 0 || !Number.isInteger(targetSr) || targetSr <= 0) {
    throw new RangeError('Sample rates must be positive integers.');
  }
  const bitDepth: WavBitDepth = options?.bitDepth ?? 24;
  const targetChannels = options?.channels ?? 2;
  const useLimiter = options?.limiter ?? true;
  const useNormalize = options?.normalize ?? false;
  const includeTail = options?.includeTail ?? true;
  const { startFrame, endFrame } = options?.range ?? { startFrame: 0, endFrame: input.samples.length };
  if (!Number.isInteger(startFrame) || !Number.isInteger(endFrame) ||
      startFrame < 0 || endFrame <= startFrame || endFrame > input.samples.length) {
    throw new RangeError('Render range must be non-empty and inside the audio source.');
  }
  const srcData = input.samples.subarray(startFrame, endFrame);
  const p = { ...DEFAULT_DSP_PARAMS, ...input.params };
  const chain = input.chain ?? DEFAULT_ACTIVE_CHAIN;
  const spatial = input.spatial ?? DEFAULT_SPATIAL_PARAMS;
  const forceSpatial = input.forceSpatial ?? false;
  const isModuleActive = (id: FxModuleType) => {
    const item = chain.find((m) => m.id === id);
    return Boolean(item && !item.bypassed);
  };
  const pitchActive = isModuleActive('pitch');
  const formantActive = isModuleActive('formant');
  const driveActive = isModuleActive('drive');
  const dynActive = isModuleActive('dynamics');
  const spaceActive = isModuleActive('space');

  const speed = pitchActive ? p.speed : 1.0;
  if (!Number.isFinite(speed) || speed <= 0) throw new RangeError('Playback speed must be positive and finite.');
  const reverse = pitchActive ? p.reverse : false;
  const dir = reverse ? -1 : 1;

  const hasTailFx =
    includeTail &&
    ((spaceActive && (p.reverbPercent > 1 || p.delayPercent > 1)) ||
      (isModuleActive('ringcomb') && p.combMix > 1));
  const room = input.reverb;
  if (room && !(room.seconds >= 0.01 && room.seconds <= 2)) {
    throw new RangeError('Room impulse must be between 0.01 and 2 seconds.');
  }
  const roomOnly = room && spaceActive && p.delayPercent === 0 && !isModuleActive('ringcomb');
  const effectTail = Math.min(2.4, Math.max(0.6, (p.delayTimeMs / 1000) * 2.5 + (p.reverbPercent / 100) * 1.6));
  const tailSec = !hasTailFx ? 0 : roomOnly ? room.seconds : effectTail;

  const outFrames = Math.max(1024, Math.floor(srcData.length / speed) + Math.floor(sr * tailSec));
  const offlineCtx = new OfflineAudioContext(2, outFrames, sr);
  const preBuf = offlineCtx.createBuffer(1, outFrames, sr);
  const preOut = preBuf.getChannelData(0);

  let offPlayhead = reverse ? srcData.length - 2 : 0;
  let offGrain = 0;
  let offVib = 0;
  let offSubSign = 1;
  let offPrevZero = 0;
  let offSubFilter = 0;
  let offFast = 0;
  let offSlow = 0;
  let offDecCount = 0;
  let offDecHold = 0;
  let offBreath = 0;

  const baseSemis = pitchActive ? p.pitchSemitones + p.detuneCents / 100 : 0;
  const gateEnabled = dynActive && p.gateDb > -68;
  const gateThresh = gateEnabled ? Math.pow(10, p.gateDb / 20) : 0;
  const quantSteps = driveActive && p.bitDepth < 16 ? Math.pow(2, p.bitDepth) : 0;
  const decN = driveActive ? Math.max(1, Math.round(p.decimateFactor)) : 1;
  const foldGain = driveActive ? 1 + (p.wavefoldPercent / 100) * 4.5 : 1;

  const read = (pos: number) => {
    if (pos < 0 || pos >= srcData.length - 1) return 0;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    return srcData[idx] * (1 - frac) + srcData[idx + 1] * frac;
  };

  for (let i = 0; i < outFrames; i++) {
    if ((!reverse && offPlayhead >= srcData.length - 1) || (reverse && offPlayhead <= 1)) {
      preOut[i] = 0;
      continue;
    }
    offVib += p.vibRateHz / sr;
    if (offVib >= 1) offVib -= 1;
    const vibSemis = pitchActive ? Math.sin(2 * Math.PI * offVib) * (p.vibDepth / 100) * 1.2 : 0;
    const jitterSemis =
      pitchActive && p.jitterPercent > 0
        ? (Math.random() * 2 - 1) * (p.jitterPercent / 100) * 0.45
        : 0;
    const totalSemis = baseSemis + vibSemis + jitterSemis;
    const pitchRatio = Math.pow(2, totalSemis / 12);

    let s = 0;
    if (!reverse && Math.abs(totalSemis) < 0.01 && Math.abs(speed - 1.0) < 0.01) {
      s = read(offPlayhead);
      offPlayhead += 1;
    } else {
      const pA = offGrain;
      const pB = (offGrain + 0.5) % 1;
      const oA = (pA - 0.5) * GRAIN_SIZE * (pitchRatio - speed * dir);
      const oB = (pB - 0.5) * GRAIN_SIZE * (pitchRatio - speed * dir);
      s =
        read(offPlayhead + oA) * HANN_WINDOW[Math.floor(pA * (GRAIN_SIZE - 1))] +
        read(offPlayhead + oB) * HANN_WINDOW[Math.floor(pB * (GRAIN_SIZE - 1))];
      offPlayhead += speed * dir;
      offGrain += 1 / GRAIN_SIZE;
      if (offGrain >= 1) offGrain -= 1;
    }

    const absIn = Math.abs(s);
    offFast = absIn > offFast ? offFast + 0.08 * (absIn - offFast) : offFast + 0.002 * (absIn - offFast);
    offSlow = absIn > offSlow ? offSlow + 0.004 * (absIn - offSlow) : offSlow + 0.0008 * (absIn - offSlow);
    if (gateEnabled && offFast < gateThresh) s *= Math.pow(offFast / (gateThresh + 1e-6), 3);
    if (dynActive && Math.abs(p.transientPunch) > 0.5) {
      s *= Math.max(0.15, 1 + (p.transientPunch / 100) * Math.max(0, offFast - offSlow) * 6.5);
    }
    if (pitchActive && p.subOctaveMix > 0) {
      if (offPrevZero < 0 && s >= 0) offSubSign = -offSubSign;
      offPrevZero = s;
      offSubFilter += 0.035 * (offSubSign * offFast - offSubFilter);
      const subMix = p.subOctaveMix / 100;
      s = s * (1 - subMix * 0.35) + offSubFilter * subMix * 1.4;
    }
    if (formantActive && p.breathMix > 0) {
      const white = Math.random() * 2 - 1;
      s += (white - offBreath) * offFast * (p.breathMix / 100) * 1.35;
      offBreath = white * 0.55;
    }
    if (driveActive && p.wavefoldPercent > 0) s = Math.sin(s * foldGain);
    offDecCount++;
    if (offDecCount >= decN) {
      offDecCount = 0;
      offDecHold = s;
    }
    let outS = offDecHold;
    if (quantSteps > 0) outS = Math.round(outS * quantSteps) / quantSteps;
    preOut[i] = Math.max(-1, Math.min(1, outS));
  }

  const srcNode = offlineCtx.createBufferSource();
  srcNode.buffer = preBuf;
  let tail: AudioNode = srcNode;

  for (const item of chain) {
    if (item.bypassed || item.id === 'pitch') continue;
    if (item.id === 'filter') {
      const hp = offlineCtx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = p.highpassHz;
      hp.Q.value = p.filterQ;
      const lp = offlineCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = p.lowpassHz;
      lp.Q.value = p.filterQ;
      const tl = offlineCtx.createBiquadFilter();
      tl.type = 'lowshelf';
      tl.frequency.value = 950;
      tl.gain.value = -p.spectralTiltDb;
      const th = offlineCtx.createBiquadFilter();
      th.type = 'highshelf';
      th.frequency.value = 1050;
      th.gain.value = p.spectralTiltDb;
      tail.connect(hp);
      hp.connect(lp);
      lp.connect(tl);
      tl.connect(th);
      tail = th;
    } else if (item.id === 'formant') {
      const ratio = Math.pow(2, (p.formantShift / 100) * 0.85);
      const f1 = offlineCtx.createBiquadFilter();
      f1.type = 'bandpass'; f1.frequency.value = p.f1Hz * ratio; f1.Q.value = p.formantQ;
      const f2 = offlineCtx.createBiquadFilter();
      f2.type = 'bandpass'; f2.frequency.value = p.f2Hz * ratio; f2.Q.value = p.formantQ + 1;
      const f3 = offlineCtx.createBiquadFilter();
      f3.type = 'bandpass'; f3.frequency.value = p.f3Hz * ratio; f3.Q.value = p.formantQ + 2;
      const moved = Math.abs(p.f1Hz - 520) + Math.abs(p.f2Hz - 1480) + Math.abs(p.f3Hz - 2550) > 25;
      const intensity = Math.max(Math.abs(p.formantShift) / 100, moved ? 0.65 : 0);
      const dry = offlineCtx.createGain(); dry.gain.value = 1 - intensity * 0.75;
      const wet = offlineCtx.createGain(); wet.gain.value = intensity * 2.4;
      const merge = offlineCtx.createGain();
      tail.connect(dry); dry.connect(merge);
      tail.connect(f1); tail.connect(f2); tail.connect(f3);
      f1.connect(wet); f2.connect(wet); f3.connect(wet);
      wet.connect(merge);
      tail = merge;
    } else if (item.id === 'eq') {
      const b = offlineCtx.createBiquadFilter(); b.type = 'lowshelf'; b.frequency.value = 220; b.gain.value = p.bassDb;
      const m = offlineCtx.createBiquadFilter(); m.type = 'peaking'; m.frequency.value = 1350; m.Q.value = 1.1; m.gain.value = p.midDb;
      const t = offlineCtx.createBiquadFilter(); t.type = 'highshelf'; t.frequency.value = 4200; t.gain.value = p.trebleDb;
      tail.connect(b); b.connect(m); m.connect(t);
      tail = t;
    } else if (item.id === 'drive') {
      const ws = offlineCtx.createWaveShaper();
      ws.curve = makeDistortionCurve(p.drivePercent);
      ws.oversample = '2x';
      tail.connect(ws);
      tail = ws;
    } else if (item.id === 'ringcomb') {
      const merge = offlineCtx.createGain();
      const cd = offlineCtx.createDelay(0.1);
      cd.delayTime.value = 1 / Math.max(40, p.combFreqHz);
      const cfb = offlineCtx.createGain(); cfb.gain.value = (p.combMix / 100) * 0.88;
      const cw = offlineCtx.createGain(); cw.gain.value = (p.combMix / 100) * 0.85;
      tail.connect(merge);
      tail.connect(cd); cd.connect(cfb); cfb.connect(cd); cd.connect(cw); cw.connect(merge);

      const rOsc = offlineCtx.createOscillator();
      rOsc.frequency.value = p.ringFreqHz;
      rOsc.start(0);
      const rMod = offlineCtx.createGain(); rMod.gain.value = 0;
      rOsc.connect(rMod.gain);
      const rDry = offlineCtx.createGain(); rDry.gain.value = 1 - p.ringMix / 100;
      const rWet = offlineCtx.createGain(); rWet.gain.value = (p.ringMix / 100) * 1.4;
      const rMerge = offlineCtx.createGain();
      merge.connect(rDry); rDry.connect(rMerge);
      merge.connect(rMod); rMod.connect(rWet); rWet.connect(rMerge);
      tail = rMerge;
    } else if (item.id === 'dynamics') {
      const tremBase = offlineCtx.createGain();
      const tremNorm = (p.tremDepth / 100) * 0.5;
      tremBase.gain.value = 1.0 - tremNorm;
      if (tremNorm > 0.001) {
        const tremOsc = offlineCtx.createOscillator();
        tremOsc.type = 'sine';
        tremOsc.frequency.value = p.tremRateHz;
        tremOsc.start(0);
        const tremDepth = offlineCtx.createGain();
        tremDepth.gain.value = tremNorm;
        tremOsc.connect(tremDepth);
        tremDepth.connect(tremBase.gain);
      }
      const comp = offlineCtx.createDynamicsCompressor();
      const cn = p.compPercent / 100;
      comp.threshold.value = -8 - cn * 36;
      comp.ratio.value = 1 + cn * 11;
      tail.connect(tremBase);
      tremBase.connect(comp);
      tail = comp;
    } else if (item.id === 'chorus') {
      const chMid = offlineCtx.createGain();
      tail.connect(chMid);
      if (p.chorusMix > 0.5) {
        const chDel = offlineCtx.createDelay(0.1);
        chDel.delayTime.value = 0.018;
        const chLfo = offlineCtx.createOscillator();
        chLfo.type = 'sine';
        chLfo.frequency.value = 1.6;
        chLfo.start(0);
        const chDepth = offlineCtx.createGain();
        chDepth.gain.value = 0.0035;
        chLfo.connect(chDepth);
        chDepth.connect(chDel.delayTime);
        const chWet = offlineCtx.createGain();
        chWet.gain.value = (p.chorusMix / 100) * 0.75;
        tail.connect(chDel);
        chDel.connect(chWet);
        chWet.connect(chMid);
      }
      const pan = offlineCtx.createStereoPanner();
      pan.pan.value = p.pan / 100;
      const haas = offlineCtx.createDelay(0.05);
      haas.delayTime.value = (p.haasWidth / 100) * 0.018;
      const hm = offlineCtx.createChannelMerger(2);
      chMid.connect(hm, 0, 0);
      chMid.connect(haas);
      haas.connect(hm, 0, 1);
      hm.connect(pan);
      tail = pan;
    } else if (item.id === 'space') {
      const rev = offlineCtx.createConvolver();
      rev.buffer = createReverbImpulse(offlineCtx, room?.seconds, 2.5, room?.random);
      const rn = p.reverbPercent / 100;
      const rd = offlineCtx.createGain(); rd.gain.value = 1 - rn * 0.4;
      const rw = offlineCtx.createGain(); rw.gain.value = rn * 1.25;
      const del = offlineCtx.createDelay(2.0); del.delayTime.value = p.delayTimeMs / 1000;
      const dfb = offlineCtx.createGain(); dfb.gain.value = (p.delayPercent / 100) * 0.55;
      const dw = offlineCtx.createGain(); dw.gain.value = (p.delayPercent / 100) * 0.85;
      const sm = offlineCtx.createGain();
      tail.connect(rd); rd.connect(sm);
      tail.connect(rev); rev.connect(rw); rw.connect(sm);
      tail.connect(del); del.connect(dfb); dfb.connect(del); del.connect(dw); dw.connect(sm);
      tail = sm;
    } else if (item.id === 'spatial3d' && spatial.enabled) {
      tail = appendOfflineSpatialStage(offlineCtx, tail, spatial, input.spatialMotion, srcData.length / speed / sr);
    }
  }

  const spatialInChain = chain.some((m) => m.id === 'spatial3d' && !m.bypassed);
  if (!spatialInChain && forceSpatial && spatial.enabled) {
    tail = appendOfflineSpatialStage(offlineCtx, tail, spatial, input.spatialMotion, srcData.length / speed / sr);
  }

  const outGain = offlineCtx.createGain();
  const makeup = dynActive ? 1 + (p.compPercent / 100) * 0.45 : 1;
  outGain.gain.value = (dynActive ? p.gainPercent / 100 : 1) * makeup;
  tail.connect(outGain);
  outGain.connect(offlineCtx.destination);

  srcNode.start(0);
  const rendered = await offlineCtx.startRendering();
  let chL: Float32Array = new Float32Array(rendered.getChannelData(0));
  let chR: Float32Array = new Float32Array(rendered.getChannelData(1));

  if (targetSr !== sr) {
    chL = resampleAudioChannel(chL, sr, targetSr);
    chR = resampleAudioChannel(chR, sr, targetSr);
  }

  let outChannels: Float32Array[] =
    targetChannels === 1
      ? [
          (() => {
            const m = new Float32Array(chL.length);
            for (let i = 0; i < chL.length; i++) m[i] = 0.5 * (chL[i] + chR[i]);
            return m;
          })(),
        ]
      : [chL, chR];

  if (options?.fadeOutSec) {
    const frames = Math.min(outChannels[0].length, Math.round(options.fadeOutSec * targetSr));
    for (const channel of outChannels) {
      for (let i = 0; i < frames; i++) channel[channel.length - 1 - i] *= i / frames;
    }
  }
  if (useNormalize) {
    outChannels = normalizeStereoChannels(outChannels, -1.0);
  }
  if (useLimiter) {
    outChannels = applyTruePeakLimiter(outChannels, targetSr, -0.3);
  }

  // Measure post-master telemetry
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
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  return {
    blob,
    peakDb,
    rmsDb,
    clippedSamples,
    durationSec: (outChannels[0]?.length ?? 0) / Math.max(1, targetSr),
    sampleRate: targetSr,
    bitDepth,
    channels: targetChannels,
    byteLength: wavBytes.byteLength,
  };
}

function appendOfflineSpatialStage(
  offlineCtx: OfflineAudioContext,
  input: AudioNode,
  spatial: SpatialParams,
  motion: SpatialMotion | undefined,
  seconds: number
): AudioNode {
  const azimuthAt = (t: number) => motion?.sweep
    ? motion.sweep[0] + (motion.sweep[1] - motion.sweep[0]) * (t / seconds)
    : spatial.azimuthDeg + (motion?.orbitHz ?? 0) * 360 * t;
  const phys = computeBinauralPhysics(motion ? { ...spatial, azimuthDeg: azimuthAt(0) } : spatial);
  const dirLp = offlineCtx.createBiquadFilter();
  dirLp.type = 'lowpass';
  dirLp.frequency.value = phys.directivityCutoffHz;
  const airLp = offlineCtx.createBiquadFilter();
  airLp.type = 'lowpass';
  airLp.frequency.value = phys.airCutoffHz;
  const pinna = offlineCtx.createBiquadFilter();
  pinna.type = 'peaking';
  pinna.Q.value = 4.2;
  pinna.gain.value = -7.5;
  pinna.frequency.value = phys.pinnaNotchHz;

  input.connect(dirLp);
  dirLp.connect(airLp);
  airLp.connect(pinna);

  const dl = offlineCtx.createDelay(0.15);
  dl.delayTime.value = phys.delaySecL;
  const dr = offlineCtx.createDelay(0.15);
  dr.delayTime.value = phys.delaySecR;
  const fl = offlineCtx.createBiquadFilter();
  fl.type = 'lowpass';
  fl.frequency.value = phys.shadowHzL;
  const fr = offlineCtx.createBiquadFilter();
  fr.type = 'lowpass';
  fr.frequency.value = phys.shadowHzR;
  const gl = offlineCtx.createGain();
  gl.gain.value = phys.gainL * phys.directivityGain;
  const gr = offlineCtx.createGain();
  gr.gain.value = phys.gainR * phys.directivityGain;

  if (motion && Number.isFinite(seconds) && seconds > 0) {
    // Sample at 50 Hz and ramp the actual per-ear filters, gains and delays instead of just stereo panning.
    const steps = Math.min(6000, Math.max(1, Math.ceil(seconds * 50)));
    const automate = (at: ReturnType<typeof computeBinauralPhysics>, time: number, initial: boolean) => {
      const entries: [AudioParam, number][] = [
        [dirLp.frequency, at.directivityCutoffHz], [dl.delayTime, at.delaySecL], [dr.delayTime, at.delaySecR],
        [fl.frequency, at.shadowHzL], [fr.frequency, at.shadowHzR],
        [gl.gain, at.gainL * at.directivityGain], [gr.gain, at.gainR * at.directivityGain],
      ];
      for (const [param, value] of entries) {
        if (initial) param.setValueAtTime(value, 0);
        else param.linearRampToValueAtTime(value, time);
      }
    };
    automate(phys, 0, true);
    for (let step = 1; step <= steps; step++) {
      const time = seconds * step / steps;
      automate(computeBinauralPhysics({ ...spatial, azimuthDeg: azimuthAt(time) }), time, false);
    }
  }

  const merger = offlineCtx.createChannelMerger(2);
  pinna.connect(dl);
  dl.connect(fl);
  fl.connect(gl);
  gl.connect(merger, 0, 0);
  pinna.connect(dr);
  dr.connect(fr);
  fr.connect(gr);
  gr.connect(merger, 0, 1);

  const out = offlineCtx.createGain();
  merger.connect(out);

  if (phys.roomGain > 0.001) {
    const rDelL = offlineCtx.createDelay(0.1);
    rDelL.delayTime.value = 0.023;
    const rDelR = offlineCtx.createDelay(0.1);
    rDelR.delayTime.value = 0.031;
    const rGain = offlineCtx.createGain();
    rGain.gain.value = phys.roomGain;
    pinna.connect(rDelL);
    pinna.connect(rDelR);
    rDelL.connect(rGain);
    rDelR.connect(rGain);
    rGain.connect(out);
  }

  return out;
}

/** Render the same named preset available in the FX Rack, without touching the session. */
export async function renderPresetWav(
  input: Pick<RackWavInput, 'samples' | 'sampleRate'>,
  presetId: string,
  options?: RackWavOptions
): Promise<RenderedWavResult> {
  const preset = VOICE_PRESETS.find((candidate) => candidate.id === presetId);
  if (!preset) throw new RangeError('Unknown FXAGY preset: ' + presetId);
  return renderRackWav({
    ...input,
    params: preset.params,
    chain: preset.chain.map((id) => ({ id, bypassed: false })),
  }, options);
}
