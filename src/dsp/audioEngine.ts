import {
  applyTruePeakLimiter,
  encodeChannelsToWavBytes,
  measureSamplesDynamics,
  normalizeStereoChannels,
  resampleAudioChannel,
  WavBitDepth,
} from './analysis';
import { GRAIN_SIZE, HANN_WINDOW } from './bufferOps';
import {
  buildAudioWorkletRecorderSource,
  DEFAULT_MIC_OPTIONS,
  MicDeviceOption,
  MicRecordingOptions,
  ProcessedTakeResult,
  processRecordedTake,
} from './recordingUtils';
import {
  DEFAULT_ACTIVE_CHAIN,
  DEFAULT_DSP_PARAMS,
  DspParams,
  FxModuleType,
  FxRackItem,
} from './fxChain';
import {
  evaluateSynthGraphBlock,
  NodeDspState,
  SynthConnection,
  SynthNodeInstance,
} from './modularCompiler';
import {
  computeBinauralPhysics,
  DEFAULT_SPATIAL_PARAMS,
  SpatialParams,
  SpatialPhysicsResult,
} from './spatialMath';

export interface DecodedAudioAsset {
  name: string;
  samples: Float32Array;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  channels: number;
  durationSec: number;
}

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

interface StageIO {
  input: GainNode;
  output: GainNode;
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

function createReverbImpulse(ctx: BaseAudioContext, duration = 2.0, decay = 2.5): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * duration);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

export class StudioAudioEngine {
  ctx: AudioContext | null = null;
  sourceSamples: Float32Array | null = null;
  sourceSampleRate = 48000;

  isPlaying = false;
  isLooping = true;
  isRecording = false;
  readPlayhead = 0;
  regionInRatio = 0;
  regionOutRatio = 1;

  dspParams: DspParams = { ...DEFAULT_DSP_PARAMS };
  spatialParams: SpatialParams = { ...DEFAULT_SPATIAL_PARAMS };
  spatialPhysics: SpatialPhysicsResult = computeBinauralPhysics(DEFAULT_SPATIAL_PARAMS);
  fxChain: FxRackItem[] = [...DEFAULT_ACTIVE_CHAIN];

  // Live modes flags
  activeTab: 'rack' | 'mixer' | 'splicer' | 'spatial' | 'modular' | 'lab' = 'rack';
  synthRunning = false;
  synthPlan: SynthNodeInstance[] = [];
  synthConnections: SynthConnection[] = [];
  synthStateMap = new Map<string, NodeDspState>();
  synthManualGate = 0;
  synthManualTrig = 0;

  // Equation mode real-time synth
  eqWaveTable: Float32Array = new Float32Array(256);
  eqAmpContour: Float32Array = new Float32Array(128).fill(1);
  eqPitchContour: Float32Array = new Float32Array(128).fill(1);
  eqFundHz = 220;
  eqSfxDuration = 1.5;
  eqLiveTone = false;
  eqOneShotPlaying = false;
  eqOneShotProgress = 0;
  private eqOscPhase = 0;

  // Spatial test beacon
  spatialBeaconActive = false;

  // Granular & per-sample state
  private grainPhase = 0;
  private vibLfoPhase = 0;
  private subOctaveSign = 1;
  private prevZeroCrossSample = 0;
  private subOctaveFilterState = 0;
  private fastEnvState = 0;
  private slowEnvState = 0;
  private decimateCounter = 0;
  private decimateHoldSample = 0;
  private breathNoiseState = 0;

  // Web Audio nodes
  analyser: AnalyserNode | null = null;
  micAnalyser: AnalyserNode | null = null;
  spatialEarAnalyserL: AnalyserNode | null = null;
  spatialEarAnalyserR: AnalyserNode | null = null;

  private granularNode: ScriptProcessorNode | null = null;
  private synthProcNode: ScriptProcessorNode | null = null;
  private eqProcNode: ScriptProcessorNode | null = null;
  private masterGain: GainNode | null = null;

  // Modular FX Stage IO wrappers for true dynamic drag-and-drop re-routing
  private stages: Partial<Record<FxModuleType, StageIO>> = {};

  // Specific DSP nodes inside stages
  private highpassNode!: BiquadFilterNode;
  private lowpassNode!: BiquadFilterNode;
  private tiltLowNode!: BiquadFilterNode;
  private tiltHighNode!: BiquadFilterNode;

  private formantF1!: BiquadFilterNode;
  private formantF2!: BiquadFilterNode;
  private formantF3!: BiquadFilterNode;
  private formantDryGain!: GainNode;
  private formantWetGain!: GainNode;

  private combDelayNode!: DelayNode;
  private combFeedbackGain!: GainNode;
  private combWetGain!: GainNode;
  private ringOsc!: OscillatorNode;
  private ringModGain!: GainNode;
  private ringDryGain!: GainNode;
  private ringWetGain!: GainNode;

  private bassEqNode!: BiquadFilterNode;
  private midEqNode!: BiquadFilterNode;
  private trebleEqNode!: BiquadFilterNode;

  private waveShaperNode!: WaveShaperNode;

  private tremoloOsc!: OscillatorNode;
  private tremoloDepthGain!: GainNode;
  private tremoloBaseGain!: GainNode;
  private compressorNode!: DynamicsCompressorNode;

  private chorusDelayNode!: DelayNode;
  private chorusWetGain!: GainNode;
  private haasDelayR!: DelayNode;
  private stereoPannerNode!: StereoPannerNode;

  private delayNode!: DelayNode;
  private delayFeedbackGain!: GainNode;
  private delayWetGain!: GainNode;
  private convolverNode!: ConvolverNode;
  private reverbDryGain!: GainNode;
  private reverbWetGain!: GainNode;

  // 3D Binaural Spatializer nodes
  private spatialBypassGain!: GainNode;
  private spatialActiveGain!: GainNode;
  private spatialDirectivityFilter!: BiquadFilterNode;
  private spatialAirLpNode!: BiquadFilterNode;
  private spatialPinnaNotchNode!: BiquadFilterNode;
  private spatialDelayL!: DelayNode;
  private spatialDelayR!: DelayNode;
  private spatialShadowFilterL!: BiquadFilterNode;
  private spatialShadowFilterR!: BiquadFilterNode;
  private spatialEarGainL!: GainNode;
  private spatialEarGainR!: GainNode;
  private spatialRoomGain!: GainNode;
  private spatialBeaconGain!: GainNode;

  // Mic recording (isolated from master output to guarantee zero feedback & never mute playback)
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micGainNode: GainNode | null = null;
  private micWorkletNode: AudioWorkletNode | null = null;
  private micRecNode: ScriptProcessorNode | null = null;
  private silentSink: GainNode | null = null;
  private workletLoaded = false;
  private isStartingRecording = false;
  private mediaRecorder: MediaRecorder | null = null;
  private mediaRecBlobs: Blob[] = [];
  private recChunksL: Float32Array[] = [];
  private recChunksR: Float32Array[] = [];
  private recOptions: MicRecordingOptions = { ...DEFAULT_MIC_OPTIONS };

  // Live recording telemetry for zero-rerender canvas & HUD
  recordingStartedAt = 0;
  recordingClipped = false;
  recordingPeakLinear = 0;
  liveRecPeaks: number[] = [];

  onPlaybackEnded?: () => void;
  onRecordingInterrupted?: (reason: string) => void;

  getActiveAnalyser(): AnalyserNode | null {
    if (this.isRecording && this.micAnalyser) return this.micAnalyser;
    return this.analyser;
  }

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();
      this.sourceSampleRate = this.ctx.sampleRate;
      this.buildGraph();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private isModuleActive(id: FxModuleType): boolean {
    const item = this.fxChain.find((m) => m.id === id);
    return Boolean(item && !item.bypassed);
  }

  private buildGraph(): void {
    const ctx = this.ctx!;

    // 1. Granular Source + Per-Sample Processor (Pitch, Sub, Gate, Punch, Wavefold, Bitcrush)
    this.granularNode = ctx.createScriptProcessor(2048, 0, 1);
    this.granularNode.onaudioprocess = (e) => this.processGranularBlock(e);

    // 2. Build Each Reroutable FX Stage
    // --- FILTER & TILT ---
    const filterIn = ctx.createGain();
    const filterOut = ctx.createGain();
    this.highpassNode = ctx.createBiquadFilter();
    this.highpassNode.type = 'highpass';
    this.lowpassNode = ctx.createBiquadFilter();
    this.lowpassNode.type = 'lowpass';
    this.tiltLowNode = ctx.createBiquadFilter();
    this.tiltLowNode.type = 'lowshelf';
    this.tiltLowNode.frequency.value = 950;
    this.tiltHighNode = ctx.createBiquadFilter();
    this.tiltHighNode.type = 'highshelf';
    this.tiltHighNode.frequency.value = 1050;
    filterIn.connect(this.highpassNode);
    this.highpassNode.connect(this.lowpassNode);
    this.lowpassNode.connect(this.tiltLowNode);
    this.tiltLowNode.connect(this.tiltHighNode);
    this.tiltHighNode.connect(filterOut);
    this.stages.filter = { input: filterIn, output: filterOut };

    // --- FORMANT TRACT ---
    const formantIn = ctx.createGain();
    const formantOut = ctx.createGain();
    this.formantF1 = ctx.createBiquadFilter();
    this.formantF1.type = 'bandpass';
    this.formantF2 = ctx.createBiquadFilter();
    this.formantF2.type = 'bandpass';
    this.formantF3 = ctx.createBiquadFilter();
    this.formantF3.type = 'bandpass';
    this.formantDryGain = ctx.createGain();
    this.formantWetGain = ctx.createGain();
    formantIn.connect(this.formantDryGain);
    this.formantDryGain.connect(formantOut);
    formantIn.connect(this.formantF1);
    formantIn.connect(this.formantF2);
    formantIn.connect(this.formantF3);
    this.formantF1.connect(this.formantWetGain);
    this.formantF2.connect(this.formantWetGain);
    this.formantF3.connect(this.formantWetGain);
    this.formantWetGain.connect(formantOut);
    this.stages.formant = { input: formantIn, output: formantOut };

    // --- 3-BAND EQ ---
    const eqIn = ctx.createGain();
    const eqOut = ctx.createGain();
    this.bassEqNode = ctx.createBiquadFilter();
    this.bassEqNode.type = 'lowshelf';
    this.bassEqNode.frequency.value = 220;
    this.midEqNode = ctx.createBiquadFilter();
    this.midEqNode.type = 'peaking';
    this.midEqNode.frequency.value = 1350;
    this.midEqNode.Q.value = 1.1;
    this.trebleEqNode = ctx.createBiquadFilter();
    this.trebleEqNode.type = 'highshelf';
    this.trebleEqNode.frequency.value = 4200;
    eqIn.connect(this.bassEqNode);
    this.bassEqNode.connect(this.midEqNode);
    this.midEqNode.connect(this.trebleEqNode);
    this.trebleEqNode.connect(eqOut);
    this.stages.eq = { input: eqIn, output: eqOut };

    // --- DRIVE & CRUSH (Tube WaveShaper stage; wavefold/bitcrush run in granular stage) ---
    const driveIn = ctx.createGain();
    const driveOut = ctx.createGain();
    this.waveShaperNode = ctx.createWaveShaper();
    this.waveShaperNode.oversample = '2x';
    driveIn.connect(this.waveShaperNode);
    this.waveShaperNode.connect(driveOut);
    this.stages.drive = { input: driveIn, output: driveOut };

    // --- RING & COMB ---
    const rcIn = ctx.createGain();
    const rcOut = ctx.createGain();
    const rcMid = ctx.createGain();
    this.combDelayNode = ctx.createDelay(0.1);
    this.combFeedbackGain = ctx.createGain();
    this.combWetGain = ctx.createGain();
    rcIn.connect(rcMid);
    rcIn.connect(this.combDelayNode);
    this.combDelayNode.connect(this.combFeedbackGain);
    this.combFeedbackGain.connect(this.combDelayNode);
    this.combDelayNode.connect(this.combWetGain);
    this.combWetGain.connect(rcMid);

    this.ringOsc = ctx.createOscillator();
    this.ringOsc.type = 'sine';
    this.ringOsc.frequency.value = 50;
    this.ringOsc.start();
    this.ringModGain = ctx.createGain();
    this.ringModGain.gain.value = 0;
    this.ringOsc.connect(this.ringModGain.gain);
    this.ringDryGain = ctx.createGain();
    this.ringWetGain = ctx.createGain();
    rcMid.connect(this.ringDryGain);
    this.ringDryGain.connect(rcOut);
    rcMid.connect(this.ringModGain);
    this.ringModGain.connect(this.ringWetGain);
    this.ringWetGain.connect(rcOut);
    this.stages.ringcomb = { input: rcIn, output: rcOut };

    // --- DYNAMICS & TREMOLO ---
    const dynIn = ctx.createGain();
    const dynOut = ctx.createGain();
    this.tremoloBaseGain = ctx.createGain();
    this.tremoloBaseGain.gain.value = 1.0;
    this.tremoloOsc = ctx.createOscillator();
    this.tremoloOsc.type = 'sine';
    this.tremoloOsc.frequency.value = 6.0;
    this.tremoloOsc.start();
    this.tremoloDepthGain = ctx.createGain();
    this.tremoloDepthGain.gain.value = 0;
    this.tremoloOsc.connect(this.tremoloDepthGain);
    this.tremoloDepthGain.connect(this.tremoloBaseGain.gain);
    this.compressorNode = ctx.createDynamicsCompressor();
    this.compressorNode.attack.value = 0.005;
    this.compressorNode.release.value = 0.18;
    dynIn.connect(this.tremoloBaseGain);
    this.tremoloBaseGain.connect(this.compressorNode);
    this.compressorNode.connect(dynOut);
    this.stages.dynamics = { input: dynIn, output: dynOut };

    // --- CHORUS & WIDTH ---
    const chIn = ctx.createGain();
    const chOut = ctx.createGain();
    const chMid = ctx.createGain();
    this.chorusDelayNode = ctx.createDelay(0.1);
    this.chorusDelayNode.delayTime.value = 0.018;
    const chorusLfo = ctx.createOscillator();
    chorusLfo.type = 'sine';
    chorusLfo.frequency.value = 1.6;
    chorusLfo.start();
    const chorusDepth = ctx.createGain();
    chorusDepth.gain.value = 0.0035;
    chorusLfo.connect(chorusDepth);
    chorusDepth.connect(this.chorusDelayNode.delayTime);
    this.chorusWetGain = ctx.createGain();
    chIn.connect(chMid);
    chIn.connect(this.chorusDelayNode);
    this.chorusDelayNode.connect(this.chorusWetGain);
    this.chorusWetGain.connect(chMid);

    this.haasDelayR = ctx.createDelay(0.05);
    const haasMerger = ctx.createChannelMerger(2);
    this.stereoPannerNode = ctx.createStereoPanner();
    chMid.connect(haasMerger, 0, 0);
    chMid.connect(this.haasDelayR);
    this.haasDelayR.connect(haasMerger, 0, 1);
    haasMerger.connect(this.stereoPannerNode);
    this.stereoPannerNode.connect(chOut);
    this.stages.chorus = { input: chIn, output: chOut };

    // --- SPACE & ECHO ---
    const spIn = ctx.createGain();
    const spOut = ctx.createGain();
    this.convolverNode = ctx.createConvolver();
    this.convolverNode.buffer = createReverbImpulse(ctx, 2.0, 2.5);
    this.reverbDryGain = ctx.createGain();
    this.reverbWetGain = ctx.createGain();
    this.delayNode = ctx.createDelay(2.0);
    this.delayFeedbackGain = ctx.createGain();
    this.delayWetGain = ctx.createGain();

    spIn.connect(this.reverbDryGain);
    this.reverbDryGain.connect(spOut);
    spIn.connect(this.convolverNode);
    this.convolverNode.connect(this.reverbWetGain);
    this.reverbWetGain.connect(spOut);
    spIn.connect(this.delayNode);
    this.delayNode.connect(this.delayFeedbackGain);
    this.delayFeedbackGain.connect(this.delayNode);
    this.delayNode.connect(this.delayWetGain);
    this.delayWetGain.connect(spOut);
    this.stages.space = { input: spIn, output: spOut };

    // --- 3D BINAURAL SPATIALIZER ---
    const binIn = ctx.createGain();
    const binOut = ctx.createGain();
    this.spatialBypassGain = ctx.createGain();
    this.spatialActiveGain = ctx.createGain();
    this.spatialDirectivityFilter = ctx.createBiquadFilter();
    this.spatialDirectivityFilter.type = 'lowpass';
    this.spatialAirLpNode = ctx.createBiquadFilter();
    this.spatialAirLpNode.type = 'lowpass';
    this.spatialPinnaNotchNode = ctx.createBiquadFilter();
    this.spatialPinnaNotchNode.type = 'peaking';
    this.spatialPinnaNotchNode.Q.value = 4.2;
    this.spatialPinnaNotchNode.gain.value = -7.5;

    this.spatialDelayL = ctx.createDelay(0.15);
    this.spatialDelayR = ctx.createDelay(0.15);
    this.spatialShadowFilterL = ctx.createBiquadFilter();
    this.spatialShadowFilterL.type = 'lowpass';
    this.spatialShadowFilterR = ctx.createBiquadFilter();
    this.spatialShadowFilterR.type = 'lowpass';
    this.spatialEarGainL = ctx.createGain();
    this.spatialEarGainR = ctx.createGain();
    this.spatialEarAnalyserL = ctx.createAnalyser();
    this.spatialEarAnalyserL.fftSize = 256;
    this.spatialEarAnalyserR = ctx.createAnalyser();
    this.spatialEarAnalyserR.fftSize = 256;

    const roomDelayL = ctx.createDelay(0.1);
    roomDelayL.delayTime.value = 0.023;
    const roomDelayR = ctx.createDelay(0.1);
    roomDelayR.delayTime.value = 0.031;
    this.spatialRoomGain = ctx.createGain();
    const stereoMerger = ctx.createChannelMerger(2);

    // Built-in acoustic test beacon for 3D localization
    const beaconOsc = ctx.createOscillator();
    beaconOsc.type = 'sawtooth';
    beaconOsc.frequency.value = 220;
    beaconOsc.start();
    this.spatialBeaconGain = ctx.createGain();
    this.spatialBeaconGain.gain.value = 0;
    beaconOsc.connect(this.spatialBeaconGain);
    this.spatialBeaconGain.connect(binIn);

    binIn.connect(this.spatialBypassGain);
    this.spatialBypassGain.connect(binOut);

    binIn.connect(this.spatialDirectivityFilter);
    this.spatialDirectivityFilter.connect(this.spatialAirLpNode);
    this.spatialAirLpNode.connect(this.spatialPinnaNotchNode);

    this.spatialPinnaNotchNode.connect(this.spatialDelayL);
    this.spatialDelayL.connect(this.spatialShadowFilterL);
    this.spatialShadowFilterL.connect(this.spatialEarGainL);
    this.spatialEarGainL.connect(this.spatialEarAnalyserL);
    this.spatialEarGainL.connect(stereoMerger, 0, 0);

    this.spatialPinnaNotchNode.connect(this.spatialDelayR);
    this.spatialDelayR.connect(this.spatialShadowFilterR);
    this.spatialShadowFilterR.connect(this.spatialEarGainR);
    this.spatialEarGainR.connect(this.spatialEarAnalyserR);
    this.spatialEarGainR.connect(stereoMerger, 0, 1);

    this.spatialPinnaNotchNode.connect(roomDelayL);
    this.spatialPinnaNotchNode.connect(roomDelayR);
    roomDelayL.connect(this.spatialRoomGain);
    roomDelayR.connect(this.spatialRoomGain);
    this.spatialRoomGain.connect(this.spatialActiveGain);

    stereoMerger.connect(this.spatialActiveGain);
    this.spatialActiveGain.connect(binOut);
    this.stages.spatial3d = { input: binIn, output: binOut };

    // Master Output & Analyser
    this.masterGain = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.8;

    this.masterGain.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // Modular Synth Processor -> Master Analyser
    this.synthProcNode = ctx.createScriptProcessor(512, 0, 1);
    const synthBuf = new Float32Array(512);
    this.synthProcNode.onaudioprocess = (e) => {
      const out = e.outputBuffer.getChannelData(0);
      if (this.activeTab !== 'modular' || !this.synthRunning || this.isRecording || this.synthPlan.length === 0) {
        out.fill(0);
        return;
      }
      evaluateSynthGraphBlock(
        this.synthPlan,
        this.synthConnections,
        this.synthStateMap,
        synthBuf,
        ctx.sampleRate,
        {
          manualGate: this.synthManualGate,
          manualTrig: this.synthManualTrig,
          tapeSamples: this.sourceSamples,
        }
      );
      this.synthManualTrig = 0;
      out.set(synthBuf);
    };
    this.synthProcNode.connect(this.analyser);

    // Equation Lab Processor -> Master Analyser
    this.eqProcNode = ctx.createScriptProcessor(512, 0, 1);
    this.eqProcNode.onaudioprocess = (e) => {
      const out = e.outputBuffer.getChannelData(0);
      if (this.activeTab !== 'lab' || (!this.eqLiveTone && !this.eqOneShotPlaying) || this.isRecording) {
        out.fill(0);
        return;
      }
      const sr = ctx.sampleRate;
      const dt = 1 / sr;
      const waveLen = this.eqWaveTable.length;
      const envLen = this.eqAmpContour.length;

      for (let i = 0; i < out.length; i++) {
        let freq = this.eqFundHz;
        let amp = 0.75;
        if (this.eqOneShotPlaying) {
          const envIdx = Math.min(envLen - 1, Math.floor(this.eqOneShotProgress * (envLen - 1)));
          amp = this.eqAmpContour[envIdx];
          freq = this.eqFundHz * this.eqPitchContour[envIdx];
          this.eqOneShotProgress += dt / Math.max(0.1, this.eqSfxDuration);
          if (this.eqOneShotProgress >= 1.0) {
            this.eqOneShotPlaying = false;
            this.eqOneShotProgress = 0;
          }
        }
        this.eqOscPhase += freq * dt;
        if (this.eqOscPhase >= 1) this.eqOscPhase -= Math.floor(this.eqOscPhase);
        const pos = this.eqOscPhase * (waveLen - 1);
        const idx = Math.floor(pos);
        const frac = pos - idx;
        const s0 = this.eqWaveTable[idx];
        const s1 = this.eqWaveTable[(idx + 1) % waveLen];
        out[i] = Math.max(-0.98, Math.min(0.98, (s0 + frac * (s1 - s0)) * amp * 0.85));
      }
    };
    this.eqProcNode.connect(this.analyser);

    this.rewireFxChain();
    this.syncDspParams();
    this.syncSpatialParams();
  }

  /**
   * TRUE DYNAMIC SIGNAL CHAIN ROUTING:
   * Disconnects and reconnects the Web Audio stages in the exact order
   * defined by the user's drag-and-drop FX rack.
   */
  rewireFxChain(): void {
    if (!this.ctx || !this.granularNode || !this.masterGain) return;

    // Disconnect granular source & all stage outputs
    try { this.granularNode.disconnect(); } catch {}
    Object.values(this.stages).forEach((st) => {
      if (!st) return;
      try { st.output.disconnect(); } catch {}
    });

    let currentTail: AudioNode = this.granularNode;
    let spatialInChain = false;

    for (const item of this.fxChain) {
      if (item.bypassed) continue;
      if (item.id === 'pitch') continue; // Handled in granularNode
      const stage = this.stages[item.id];
      if (!stage) continue;
      if (item.id === 'spatial3d') spatialInChain = true;
      currentTail.connect(stage.input);
      currentTail = stage.output;
    }

    // If Spatial 3D tab is active or beacon is active, ensure spatial stage is always routed at the end
    const spatialStage = this.stages.spatial3d;
    if (spatialStage && !spatialInChain) {
      currentTail.connect(spatialStage.input);
      currentTail = spatialStage.output;
    }

    currentTail.connect(this.masterGain);
  }

  setFxChain(chain: FxRackItem[]): void {
    this.fxChain = chain;
    this.rewireFxChain();
    this.syncDspParams();
    this.syncSpatialParams();
  }

  setDspParams(params: DspParams): void {
    this.dspParams = params;
    this.syncDspParams();
  }

  setSpatialParams(params: SpatialParams): void {
    this.spatialParams = params;
    this.syncSpatialParams();
  }

  setSpatialBeacon(active: boolean): void {
    this.ensureContext();
    this.spatialBeaconActive = active;
    if (this.spatialBeaconGain && this.ctx) {
      this.spatialBeaconGain.gain.setTargetAtTime(active ? 0.22 : 0.0, this.ctx.currentTime, 0.02);
    }
    this.syncSpatialParams();
  }

  syncDspParams(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const p = this.dspParams;

    // Filter
    this.highpassNode.frequency.setTargetAtTime(p.highpassHz, now, 0.015);
    this.lowpassNode.frequency.setTargetAtTime(p.lowpassHz, now, 0.015);
    this.highpassNode.Q.setTargetAtTime(p.filterQ, now, 0.015);
    this.lowpassNode.Q.setTargetAtTime(p.filterQ, now, 0.015);
    this.tiltLowNode.gain.setTargetAtTime(-p.spectralTiltDb, now, 0.015);
    this.tiltHighNode.gain.setTargetAtTime(p.spectralTiltDb, now, 0.015);

    // Formant
    const fShiftRatio = Math.pow(2, (p.formantShift / 100) * 0.85);
    this.formantF1.frequency.setTargetAtTime(p.f1Hz * fShiftRatio, now, 0.02);
    this.formantF2.frequency.setTargetAtTime(p.f2Hz * fShiftRatio, now, 0.02);
    this.formantF3.frequency.setTargetAtTime(p.f3Hz * fShiftRatio, now, 0.02);
    this.formantF1.Q.setTargetAtTime(p.formantQ, now, 0.02);
    this.formantF2.Q.setTargetAtTime(p.formantQ + 1.0, now, 0.02);
    this.formantF3.Q.setTargetAtTime(p.formantQ + 2.0, now, 0.02);

    const customCavityMoved =
      Math.abs(p.f1Hz - 520) + Math.abs(p.f2Hz - 1480) + Math.abs(p.f3Hz - 2550) > 25;
    const formantIntensity = Math.max(Math.abs(p.formantShift) / 100, customCavityMoved ? 0.65 : 0);
    this.formantDryGain.gain.setTargetAtTime(1 - formantIntensity * 0.75, now, 0.02);
    this.formantWetGain.gain.setTargetAtTime(formantIntensity * 2.4, now, 0.02);

    // Ring & Comb
    this.combDelayNode.delayTime.setTargetAtTime(1.0 / Math.max(40, p.combFreqHz), now, 0.015);
    const combNorm = p.combMix / 100;
    this.combFeedbackGain.gain.setTargetAtTime(combNorm * 0.88, now, 0.015);
    this.combWetGain.gain.setTargetAtTime(combNorm * 0.85, now, 0.015);

    this.ringOsc.frequency.setTargetAtTime(p.ringFreqHz, now, 0.015);
    const ringMixNorm = p.ringMix / 100;
    this.ringDryGain.gain.setTargetAtTime(1 - ringMixNorm, now, 0.015);
    this.ringWetGain.gain.setTargetAtTime(ringMixNorm * 1.4, now, 0.015);

    // EQ
    this.bassEqNode.gain.setTargetAtTime(p.bassDb, now, 0.015);
    this.midEqNode.gain.setTargetAtTime(p.midDb, now, 0.015);
    this.trebleEqNode.gain.setTargetAtTime(p.trebleDb, now, 0.015);

    // Drive
    this.waveShaperNode.curve = makeDistortionCurve(p.drivePercent);

    // Dynamics
    this.tremoloOsc.frequency.setTargetAtTime(p.tremRateHz, now, 0.015);
    const tremNorm = (p.tremDepth / 100) * 0.5;
    this.tremoloBaseGain.gain.setTargetAtTime(1.0 - tremNorm, now, 0.015);
    this.tremoloDepthGain.gain.setTargetAtTime(tremNorm, now, 0.015);

    const compNorm = p.compPercent / 100;
    this.compressorNode.threshold.setTargetAtTime(-8 - compNorm * 36, now, 0.02);
    this.compressorNode.ratio.setTargetAtTime(1 + compNorm * 11, now, 0.02);

    // Chorus & Width
    this.chorusWetGain.gain.setTargetAtTime((p.chorusMix / 100) * 0.75, now, 0.02);
    this.haasDelayR.delayTime.setTargetAtTime((p.haasWidth / 100) * 0.018, now, 0.02);
    this.stereoPannerNode.pan.setTargetAtTime(p.pan / 100, now, 0.015);

    // Space & Echo
    const revNorm = p.reverbPercent / 100;
    this.reverbDryGain.gain.setTargetAtTime(1 - revNorm * 0.4, now, 0.02);
    this.reverbWetGain.gain.setTargetAtTime(revNorm * 1.25, now, 0.02);
    this.delayNode.delayTime.setTargetAtTime(p.delayTimeMs / 1000, now, 0.02);
    const delayNorm = p.delayPercent / 100;
    this.delayWetGain.gain.setTargetAtTime(delayNorm * 0.85, now, 0.02);
    this.delayFeedbackGain.gain.setTargetAtTime(delayNorm * 0.55, now, 0.02);

    // Master Output
    const dynActive = this.isModuleActive('dynamics');
    const makeup = dynActive ? 1 + compNorm * 0.45 : 1.0;
    const gainNorm = dynActive ? p.gainPercent / 100 : 1.0;
    this.masterGain?.gain.setTargetAtTime(gainNorm * makeup, now, 0.015);
  }

  syncSpatialParams(): SpatialPhysicsResult {
    const phys = computeBinauralPhysics(this.spatialParams);
    this.spatialPhysics = phys;

    if (this.ctx && this.spatialDelayL) {
      const now = this.ctx.currentTime;
      const spatialShouldProcess =
        this.spatialParams.enabled &&
        (this.activeTab === 'spatial' ||
          this.spatialBeaconActive ||
          this.isModuleActive('spatial3d'));

      this.spatialBypassGain.gain.setTargetAtTime(spatialShouldProcess ? 0.0 : 1.0, now, 0.015);
      this.spatialActiveGain.gain.setTargetAtTime(spatialShouldProcess ? 1.0 : 0.0, now, 0.015);
      this.spatialDelayL.delayTime.setTargetAtTime(phys.delaySecL, now, 0.025);
      this.spatialDelayR.delayTime.setTargetAtTime(phys.delaySecR, now, 0.025);
      this.spatialShadowFilterL.frequency.setTargetAtTime(phys.shadowHzL, now, 0.02);
      this.spatialShadowFilterR.frequency.setTargetAtTime(phys.shadowHzR, now, 0.02);
      this.spatialEarGainL.gain.setTargetAtTime(phys.gainL * phys.directivityGain, now, 0.02);
      this.spatialEarGainR.gain.setTargetAtTime(phys.gainR * phys.directivityGain, now, 0.02);
      this.spatialPinnaNotchNode.frequency.setTargetAtTime(phys.pinnaNotchHz, now, 0.02);
      this.spatialAirLpNode.frequency.setTargetAtTime(phys.airCutoffHz, now, 0.02);
      this.spatialDirectivityFilter.frequency.setTargetAtTime(phys.directivityCutoffHz, now, 0.02);
      this.spatialRoomGain.gain.setTargetAtTime(phys.roomGain, now, 0.02);
    }
    return phys;
  }

  private processGranularBlock(e: AudioProcessingEvent): void {
    const output = e.outputBuffer.getChannelData(0);
    const bufferLength = output.length;

    if (!this.isPlaying || !this.sourceSamples || this.sourceSamples.length < 64) {
      output.fill(0);
      return;
    }

    const srcData = this.sourceSamples;
    const srcLength = srcData.length;
    const sr = this.ctx ? this.ctx.sampleRate : 48000;
    const srcRateRatio = Math.max(0.25, Math.min(4.0, this.sourceSampleRate / Math.max(8000, sr)));
    const p = this.dspParams;

    const pitchActive = this.isModuleActive('pitch');
    const formantActive = this.isModuleActive('formant');
    const driveActive = this.isModuleActive('drive');
    const dynActive = this.isModuleActive('dynamics');

    const baseSemitones = pitchActive ? p.pitchSemitones + p.detuneCents / 100 : 0;
    const speed = (pitchActive ? p.speed : 1.0) * srcRateRatio;
    const reverse = pitchActive ? p.reverse : false;
    const dir = reverse ? -1 : 1;

    const gateEnabled = dynActive && p.gateDb > -68;
    const gateThreshLin = gateEnabled ? Math.pow(10, p.gateDb / 20) : 0;
    const quantSteps = driveActive && p.bitDepth < 16 ? Math.pow(2, p.bitDepth) : 0;
    const decimateN = driveActive ? Math.max(1, Math.round(p.decimateFactor)) : 1;
    const foldGain = driveActive ? 1 + (p.wavefoldPercent / 100) * 4.5 : 1;

    const readSample = (pos: number) => {
      if (pos < 0 || pos >= srcLength - 1) return 0;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      return srcData[idx] * (1 - frac) + srcData[idx + 1] * frac;
    };

    const loopStart = Math.floor(this.regionInRatio * (srcLength - 1));
    const loopEnd = Math.max(loopStart + 64, Math.floor(this.regionOutRatio * (srcLength - 1)));

    for (let i = 0; i < bufferLength; i++) {
      if (!reverse && this.readPlayhead >= loopEnd) {
        if (this.isLooping) this.readPlayhead = loopStart;
        else {
          this.isPlaying = false;
          this.readPlayhead = loopStart;
          for (let j = i; j < bufferLength; j++) output[j] = 0;
          this.onPlaybackEnded?.();
          break;
        }
      } else if (reverse && this.readPlayhead <= loopStart) {
        if (this.isLooping) this.readPlayhead = loopEnd;
        else {
          this.isPlaying = false;
          this.readPlayhead = loopEnd;
          for (let j = i; j < bufferLength; j++) output[j] = 0;
          this.onPlaybackEnded?.();
          break;
        }
      }

      this.vibLfoPhase += p.vibRateHz / sr;
      if (this.vibLfoPhase >= 1.0) this.vibLfoPhase -= 1.0;

      const vibSemis = pitchActive
        ? Math.sin(2 * Math.PI * this.vibLfoPhase) * (p.vibDepth / 100) * 1.2
        : 0;
      const jitterSemis =
        pitchActive && p.jitterPercent > 0
          ? (Math.random() * 2 - 1) * (p.jitterPercent / 100) * 0.45
          : 0;

      const totalSemitones = baseSemitones + vibSemis + jitterSemis;
      const pitchRatio = Math.pow(2, totalSemitones / 12) * srcRateRatio;

      let rawSample = 0;
      if (!reverse && Math.abs(totalSemitones) < 0.01 && Math.abs((pitchActive ? p.speed : 1.0) - 1.0) < 0.01) {
        rawSample = readSample(this.readPlayhead);
        this.readPlayhead += srcRateRatio;
      } else {
        const phaseA = this.grainPhase;
        const phaseB = (this.grainPhase + 0.5) % 1.0;
        const offsetA = (phaseA - 0.5) * GRAIN_SIZE * (pitchRatio - speed * dir);
        const offsetB = (phaseB - 0.5) * GRAIN_SIZE * (pitchRatio - speed * dir);

        const sampleA = readSample(this.readPlayhead + offsetA);
        const sampleB = readSample(this.readPlayhead + offsetB);

        const winA = HANN_WINDOW[Math.floor(phaseA * (GRAIN_SIZE - 1))];
        const winB = HANN_WINDOW[Math.floor(phaseB * (GRAIN_SIZE - 1))];

        rawSample = sampleA * winA + sampleB * winB;
        this.readPlayhead += speed * dir;
        this.grainPhase += 1.0 / GRAIN_SIZE;
        if (this.grainPhase >= 1.0) this.grainPhase -= 1.0;
      }

      const absIn = Math.abs(rawSample);
      this.fastEnvState =
        absIn > this.fastEnvState
          ? this.fastEnvState + 0.08 * (absIn - this.fastEnvState)
          : this.fastEnvState + 0.002 * (absIn - this.fastEnvState);
      this.slowEnvState =
        absIn > this.slowEnvState
          ? this.slowEnvState + 0.004 * (absIn - this.slowEnvState)
          : this.slowEnvState + 0.0008 * (absIn - this.slowEnvState);

      if (gateEnabled && this.fastEnvState < gateThreshLin) {
        rawSample *= Math.pow(this.fastEnvState / (gateThreshLin + 1e-6), 3);
      }
      if (dynActive && Math.abs(p.transientPunch) > 0.5) {
        const diff = Math.max(0, this.fastEnvState - this.slowEnvState);
        rawSample *= Math.max(0.15, 1.0 + (p.transientPunch / 100) * (diff * 6.5));
      }
      if (pitchActive && p.subOctaveMix > 0) {
        if (this.prevZeroCrossSample < 0 && rawSample >= 0) this.subOctaveSign = -this.subOctaveSign;
        this.prevZeroCrossSample = rawSample;
        this.subOctaveFilterState +=
          0.035 * (this.subOctaveSign * this.fastEnvState - this.subOctaveFilterState);
        const subMix = p.subOctaveMix / 100;
        rawSample = rawSample * (1 - subMix * 0.35) + this.subOctaveFilterState * subMix * 1.4;
      }
      if (formantActive && p.breathMix > 0) {
        const white = Math.random() * 2 - 1;
        const highAir = white - this.breathNoiseState;
        this.breathNoiseState = white * 0.55;
        rawSample += highAir * this.fastEnvState * (p.breathMix / 100) * 1.35;
      }
      if (driveActive && p.wavefoldPercent > 0) {
        rawSample = Math.sin(rawSample * foldGain);
      }

      this.decimateCounter++;
      if (this.decimateCounter >= decimateN) {
        this.decimateCounter = 0;
        this.decimateHoldSample = rawSample;
      }
      let outSample = this.decimateHoldSample;
      if (quantSteps > 0) {
        outSample = Math.round(outSample * quantSteps) / quantSteps;
      }
      output[i] = Math.max(-1, Math.min(1, outSample));
    }
  }

  async decodeAudioFile(file: File): Promise<DecodedAudioAsset> {
    const ctx = this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const left = new Float32Array(decoded.getChannelData(0));
    const right =
      decoded.numberOfChannels > 1
        ? new Float32Array(decoded.getChannelData(1))
        : new Float32Array(left);
    const mono = new Float32Array(decoded.length);
    for (let i = 0; i < decoded.length; i++) {
      mono[i] = 0.5 * (left[i] + right[i]);
    }
    const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, 36) || 'Audio Clip';
    return {
      name: cleanName,
      samples: mono,
      left,
      right,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      durationSec: decoded.length / Math.max(1, decoded.sampleRate),
    };
  }

  async listAudioInputDevices(): Promise<MicDeviceOption[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices.filter((d) => d.kind === 'audioinput');
      return inputs.map((d, idx) => ({
        deviceId: d.deviceId || 'default',
        label: d.label?.trim() || (d.deviceId === 'default' ? 'System Default Mic' : `Microphone ${idx + 1}`),
      }));
    } catch {
      return [];
    }
  }

  setMicInputGainDb(gainDb: number): void {
    const clamped = Math.max(-12, Math.min(24, gainDb));
    this.recOptions.inputGainDb = clamped;
    if (this.micGainNode && this.ctx) {
      const lin = Math.pow(10, clamped / 20);
      this.micGainNode.gain.setTargetAtTime(lin, this.ctx.currentTime, 0.015);
    }
  }

  private async ensureRecorderWorklet(ctx: AudioContext): Promise<boolean> {
    if (this.workletLoaded) return true;
    if (!ctx.audioWorklet || typeof AudioWorkletNode === 'undefined') return false;
    let url: string | null = null;
    try {
      const blob = new Blob([buildAudioWorkletRecorderSource()], { type: 'application/javascript' });
      url = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(url);
      this.workletLoaded = true;
      return true;
    } catch {
      return false;
    } finally {
      if (url) URL.revokeObjectURL(url);
    }
  }

  private teardownMicNodes(): void {
    try {
      this.micWorkletNode?.port.postMessage({ type: 'stop' });
    } catch {}
    try { this.micWorkletNode?.disconnect(); } catch {}
    if (this.micWorkletNode) this.micWorkletNode.port.onmessage = null;

    try { this.micRecNode?.disconnect(); } catch {}
    if (this.micRecNode) this.micRecNode.onaudioprocess = null;

    try { this.micGainNode?.disconnect(); } catch {}
    try { this.micSource?.disconnect(); } catch {}
    try { this.micAnalyser?.disconnect(); } catch {}
    try { this.silentSink?.disconnect(); } catch {}

    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => {
        t.onended = null;
        try { t.stop(); } catch {}
      });
    }

    this.micWorkletNode = null;
    this.micRecNode = null;
    this.micGainNode = null;
    this.micSource = null;
    this.micAnalyser = null;
    this.silentSink = null;
    this.micStream = null;
  }

  async startMicRecording(options?: Partial<MicRecordingOptions>): Promise<{
    label: string;
    sampleRate: number;
    engine: 'worklet' | 'processor';
  }> {
    if (this.isRecording || this.isStartingRecording) {
      throw new Error('Recording already in progress');
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      const err = new Error('Microphone API unavailable in this browser context');
      err.name = 'SecurityError';
      throw err;
    }

    this.isStartingRecording = true;
    const mergedOpts: MicRecordingOptions = { ...DEFAULT_MIC_OPTIONS, ...options };
    this.recOptions = mergedOpts;

    try {
      const ctx = this.ensureContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      this.isPlaying = false;

      const isVoiceMode = mergedOpts.mode === 'voice';
      const audioConstraints: MediaTrackConstraints = {
        echoCancellation: isVoiceMode,
        noiseSuppression: isVoiceMode,
        autoGainControl: isVoiceMode,
        channelCount: { ideal: 2 },
      };
      if (mergedOpts.deviceId && mergedOpts.deviceId !== 'default') {
        audioConstraints.deviceId = { ideal: mergedOpts.deviceId };
      }

      try {
        this.micStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      } catch (firstErr) {
        const name = (firstErr as { name?: string })?.name;
        // Retry with minimal constraints if hardware rejects advanced constraints or stale deviceId
        if (name === 'OverconstrainedError' || name === 'NotFoundError' || name === 'TypeError') {
          this.micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw firstErr;
        }
      }

      // CRITICAL: Resume AudioContext again AFTER permission prompt resolves (prevents suspended 0-sample takes on Safari/iOS/Chrome)
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const track = this.micStream.getAudioTracks()[0];
      if (!track || track.readyState !== 'live') {
        this.teardownMicNodes();
        const err = new Error('Microphone track failed to start');
        err.name = 'NotReadableError';
        throw err;
      }

      const label = track.label || 'System Mic';
      this.recChunksL = [];
      this.recChunksR = [];
      this.mediaRecBlobs = [];
      this.liveRecPeaks = [];
      this.recordingClipped = false;
      this.recordingPeakLinear = 0;

      // Isolated mic signal chain: micSource -> micGain -> micAnalyser & captureNode (NEVER touches master output)
      this.micSource = ctx.createMediaStreamSource(this.micStream);
      this.micGainNode = ctx.createGain();
      this.micGainNode.gain.value = Math.pow(10, Math.max(-12, Math.min(24, mergedOpts.inputGainDb)) / 20);

      this.micAnalyser = ctx.createAnalyser();
      this.micAnalyser.fftSize = 1024;
      this.micAnalyser.smoothingTimeConstant = 0.72;

      this.micSource.connect(this.micGainNode);
      this.micGainNode.connect(this.micAnalyser);

      const pushPcmFrame = (left: Float32Array, right: Float32Array | null) => {
        if (!this.isRecording) return;
        this.recChunksL.push(left);
        if (right) this.recChunksR.push(right);

        let blockPeak = 0;
        for (let i = 0; i < left.length; i += 4) {
          const a = Math.abs(left[i]);
          if (a > blockPeak) blockPeak = a;
        }
        this.recordingPeakLinear = blockPeak;
        if (blockPeak >= 0.985) this.recordingClipped = true;
        this.liveRecPeaks.push(blockPeak);
        if (this.liveRecPeaks.length > 600) {
          this.liveRecPeaks.shift();
        }
      };

      // Primary lossless real-time capture: AudioWorkletNode (zero main-thread glitches)
      let captureEngine: 'worklet' | 'processor' = 'processor';
      const canUseWorklet = await this.ensureRecorderWorklet(ctx);
      if (canUseWorklet) {
        try {
          this.micWorkletNode = new AudioWorkletNode(ctx, 'fxagy-mic-recorder', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          this.micWorkletNode.port.onmessage = (ev: MessageEvent<{ left: Float32Array; right: Float32Array | null }>) => {
            if (ev.data?.left) {
              pushPcmFrame(ev.data.left, ev.data.right ?? null);
            }
          };
          this.silentSink = ctx.createGain();
          this.silentSink.gain.value = 0;
          this.micGainNode.connect(this.micWorkletNode);
          this.micWorkletNode.connect(this.silentSink);
          this.silentSink.connect(ctx.destination);
          captureEngine = 'worklet';
        } catch {
          this.micWorkletNode = null;
        }
      }

      // Fallback lossless PCM capture: ScriptProcessorNode (for browsers without AudioWorklet)
      if (!this.micWorkletNode) {
        this.micRecNode = ctx.createScriptProcessor(2048, 2, 2);
        this.silentSink = ctx.createGain();
        this.silentSink.gain.value = 0;
        this.micGainNode.connect(this.micRecNode);
        this.micRecNode.connect(this.silentSink);
        this.silentSink.connect(ctx.destination);
        this.micRecNode.onaudioprocess = (ev) => {
          if (!this.isRecording) return;
          const inL = new Float32Array(ev.inputBuffer.getChannelData(0));
          const inR =
            ev.inputBuffer.numberOfChannels > 1
              ? new Float32Array(ev.inputBuffer.getChannelData(1))
              : null;
          pushPcmFrame(inL, inR);
        };
      }

      // Secondary MediaRecorder safety net (decodes cleanly if a Bluetooth/Android WebAudio node delivers silent frames)
      if (typeof MediaRecorder !== 'undefined') {
        try {
          const mimeCandidates = [
            'audio/webm;codecs=opus',
            'audio/webm',
            'audio/mp4',
            'audio/ogg;codecs=opus',
          ];
          const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m));
          this.mediaRecorder = chosenMime
            ? new MediaRecorder(this.micStream, { mimeType: chosenMime })
            : new MediaRecorder(this.micStream);
          this.mediaRecorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              this.mediaRecBlobs.push(ev.data);
            }
          };
          this.mediaRecorder.start(250);
        } catch {
          this.mediaRecorder = null;
        }
      }

      // Handle unexpected hardware mic disconnect cleanly
      track.onended = () => {
        if (this.isRecording) {
          this.isRecording = false;
          this.teardownMicNodes();
          this.onRecordingInterrupted?.('Microphone disconnected');
        }
      };

      this.recordingStartedAt = performance.now();
      this.isRecording = true;
      return { label, sampleRate: ctx.sampleRate, engine: captureEngine };
    } catch (err) {
      this.isRecording = false;
      this.teardownMicNodes();
      throw err;
    } finally {
      this.isStartingRecording = false;
    }
  }

  cancelMicRecording(): void {
    this.isRecording = false;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.ondataavailable = null;
        this.mediaRecorder.stop();
      } catch {}
    }
    this.mediaRecorder = null;
    this.mediaRecBlobs = [];
    this.recChunksL = [];
    this.recChunksR = [];
    this.liveRecPeaks = [];
    this.recordingPeakLinear = 0;
    this.recordingClipped = false;
    this.teardownMicNodes();
  }

  async stopMicRecording(options?: { autoLevel?: boolean }): Promise<ProcessedTakeResult | null> {
    if (!this.isRecording) return null;

    // Ask AudioWorklet to flush its final partial buffer before closing
    if (this.micWorkletNode) {
      try {
        this.micWorkletNode.port.postMessage({ type: 'stop' });
      } catch {}
      await new Promise((r) => setTimeout(r, 40));
    }

    this.isRecording = false;

    const sr = this.ctx ? this.ctx.sampleRate : 48000;
    const chunksL = this.recChunksL;
    const chunksR = this.recChunksR;
    const useAutoLevel = options?.autoLevel ?? this.recOptions.autoLevel;
    const totalPcm = chunksL.reduce((acc, c) => acc + c.length, 0);

    // Fast path: if lossless AudioWorklet/PCM captured valid non-silent signal, finalize immediately!
    let pcmResult: ProcessedTakeResult | null = null;
    if (totalPcm >= 512) {
      pcmResult = processRecordedTake(
        chunksL,
        chunksR.length === chunksL.length ? chunksR : null,
        sr,
        { autoLevel: useAutoLevel }
      );
      if (!pcmResult.isSilent) {
        const mr = this.mediaRecorder;
        this.mediaRecorder = null;
        if (mr && mr.state !== 'inactive') {
          try {
            mr.ondataavailable = null;
            mr.stop();
          } catch {}
        }
        this.recChunksL = [];
        this.recChunksR = [];
        this.mediaRecBlobs = [];
        this.liveRecPeaks = [];
        this.recordingPeakLinear = 0;
        this.recordingClipped = false;
        this.teardownMicNodes();
        return pcmResult;
      }
    }

    // Fallback path: finalize parallel MediaRecorder safety net if PCM came back empty/silent
    const mr = this.mediaRecorder;
    this.mediaRecorder = null;
    if (mr && mr.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 450);
        mr.onstop = () => {
          clearTimeout(timer);
          resolve();
        };
        try {
          mr.stop();
        } catch {
          clearTimeout(timer);
          resolve();
        }
      });
    }

    const blobs = this.mediaRecBlobs;
    this.recChunksL = [];
    this.recChunksR = [];
    this.mediaRecBlobs = [];
    this.liveRecPeaks = [];
    this.recordingPeakLinear = 0;
    this.recordingClipped = false;
    this.teardownMicNodes();

    if (blobs.length > 0 && this.ctx) {
      try {
        const combined = new Blob(blobs, { type: blobs[0].type || 'audio/webm' });
        const ab = await combined.arrayBuffer();
        const decoded = await this.ctx.decodeAudioData(ab.slice(0));
        const left = new Float32Array(decoded.getChannelData(0));
        const right =
          decoded.numberOfChannels > 1 ? new Float32Array(decoded.getChannelData(1)) : null;
        if (left.length >= 256) {
          return processRecordedTake([left], right ? [right] : null, decoded.sampleRate, {
            autoLevel: useAutoLevel,
          });
        }
      } catch {
        // Fallback decode failed; return PCM result if available
      }
    }

    if (pcmResult) return pcmResult;
    if (totalPcm >= 256) {
      return processRecordedTake(chunksL, chunksR.length === chunksL.length ? chunksR : null, sr, {
        autoLevel: useAutoLevel,
      });
    }
    return null;
  }

  /**
   * Renders the current source buffer through the EXACT active drag-and-drop FX chain
   * with selectable sample rate, bit depth (16/24/32-bit float), TPDF dithering,
   * transparent true-peak limiting, and accurate FX tail calculation.
   */
  async renderOfflineWav(options?: ExportWavOptions): Promise<RenderedWavResult> {
    if (!this.sourceSamples) throw new Error('No audio loaded');
    const sr = this.sourceSampleRate;
    const targetSr = options?.sampleRate ?? sr;
    const bitDepth: WavBitDepth = options?.bitDepth ?? 24;
    const targetChannels: 1 | 2 = options?.channels ?? 2;
    const useLimiter = options?.limiter ?? true;
    const useNormalize = options?.normalize ?? false;
    const includeTail = options?.includeTail ?? true;
    const regionOnly = options?.regionOnly ?? false;

    const fullData = this.sourceSamples;
    const startIdx = regionOnly
      ? Math.max(0, Math.floor(this.regionInRatio * fullData.length))
      : 0;
    const endIdx = regionOnly
      ? Math.max(startIdx + 64, Math.min(fullData.length, Math.floor(this.regionOutRatio * fullData.length)))
      : fullData.length;
    const srcData = regionOnly ? fullData.subarray(startIdx, endIdx) : fullData;
    const p = this.dspParams;

    const pitchActive = this.isModuleActive('pitch');
    const formantActive = this.isModuleActive('formant');
    const driveActive = this.isModuleActive('drive');
    const dynActive = this.isModuleActive('dynamics');
    const spaceActive = this.isModuleActive('space');

    const speed = pitchActive ? p.speed : 1.0;
    const reverse = pitchActive ? p.reverse : false;
    const dir = reverse ? -1 : 1;

    const hasTailFx =
      includeTail &&
      ((spaceActive && (p.reverbPercent > 1 || p.delayPercent > 1)) ||
        (this.isModuleActive('ringcomb') && p.combMix > 1));
    const tailSec = hasTailFx ? Math.min(2.4, Math.max(0.6, (p.delayTimeMs / 1000) * 2.5 + (p.reverbPercent / 100) * 1.6)) : 0;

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

    for (const item of this.fxChain) {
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
        rev.buffer = createReverbImpulse(offlineCtx, 2.0, 2.5);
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
      } else if (item.id === 'spatial3d' && this.spatialParams.enabled) {
        tail = this.appendOfflineSpatialStage(offlineCtx, tail);
      }
    }

    const spatialInChain = this.fxChain.some((m) => m.id === 'spatial3d' && !m.bypassed);
    if (!spatialInChain && this.activeTab === 'spatial' && this.spatialParams.enabled) {
      tail = this.appendOfflineSpatialStage(offlineCtx, tail);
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

  private appendOfflineSpatialStage(
    offlineCtx: OfflineAudioContext,
    input: AudioNode
  ): AudioNode {
    const phys = computeBinauralPhysics(this.spatialParams);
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
}

export const studioEngine = new StudioAudioEngine();
