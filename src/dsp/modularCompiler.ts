export type PortSignalType =
  | 'AUDIO'
  | 'CONTROL'
  | 'CV'
  | 'GATE'
  | 'TRIGGER'
  | 'FREQUENCY'
  | 'PHASE'
  | 'INTEGER'
  | 'BOOLEAN';

export interface PortDef {
  id: string;
  name: string;
  type: PortSignalType;
}

export interface NodeParamDef {
  val: number;
  min: number;
  max: number;
  step: number;
  unit: string;
}

export interface SynthNodeTypeDef {
  title: string;
  category: 'AUDIO' | 'MODULATION' | 'PROCESSOR' | 'MATH' | 'LOGIC' | 'CONVERT' | 'UTILITY';
  feedbackSafe?: boolean;
  inputs: PortDef[];
  outputs: PortDef[];
  params: Record<string, NodeParamDef>;
}

export interface SynthNodeInstance {
  id: string;
  type: string;
  x: number;
  y: number;
  w: number;
  h?: number;
  params: Record<string, number>;
  bypass: boolean;
  muted: boolean;
  solo: boolean;
}

export interface SynthConnection {
  id: string;
  srcNode: string;
  srcPort: string;
  dstNode: string;
  dstPort: string;
  type: PortSignalType;
}

export const PORT_TYPES: Record<
  PortSignalType,
  { color: string; style: 'solid' | 'dashed' }
> = {
  AUDIO: { color: '#10b981', style: 'solid' },
  CONTROL: { color: '#60a5fa', style: 'solid' },
  CV: { color: '#c084fc', style: 'solid' },
  GATE: { color: '#fbbf24', style: 'dashed' },
  TRIGGER: { color: '#f97316', style: 'dashed' },
  FREQUENCY: { color: '#fb7185', style: 'solid' },
  PHASE: { color: '#f43f5e', style: 'solid' },
  INTEGER: { color: '#38bdf8', style: 'solid' },
  BOOLEAN: { color: '#a3e635', style: 'dashed' },
};

export function validatePortConnection(
  srcType: PortSignalType,
  dstType: PortSignalType
): { valid: boolean; reason: string } {
  if (srcType === dstType) {
    return { valid: true, reason: `${srcType} → ${dstType}` };
  }
  if (srcType === 'CV' && dstType === 'CONTROL') {
    return { valid: true, reason: 'CV → CONTROL' };
  }
  if (srcType === 'CONTROL' && dstType === 'CV') {
    return { valid: true, reason: 'CONTROL → CV' };
  }
  if (srcType === 'TRIGGER' && dstType === 'GATE') {
    return { valid: true, reason: 'TRIGGER → GATE' };
  }
  return {
    valid: false,
    reason: `Incompatible: ${srcType} → ${dstType}`,
  };
}

export const SYNTH_NODE_REGISTRY: Record<string, SynthNodeTypeDef> = {
  sine_osc: {
    title: 'Sine Osc',
    category: 'AUDIO',
    inputs: [
      { id: 'freq_in', name: 'Freq', type: 'FREQUENCY' },
      { id: 'fm_in', name: 'FM', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      frequency: { val: 220, min: 20, max: 4000, step: 1, unit: 'Hz' },
      amplitude: { val: 0.75, min: 0, max: 1, step: 0.01, unit: '' },
      fmDepth: { val: 180, min: 0, max: 2000, step: 5, unit: 'Hz' },
    },
  },
  saw_osc: {
    title: 'Sawtooth Osc',
    category: 'AUDIO',
    inputs: [
      { id: 'freq_in', name: 'Freq', type: 'FREQUENCY' },
      { id: 'fm_in', name: 'FM', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      frequency: { val: 110, min: 20, max: 4000, step: 1, unit: 'Hz' },
      detune: { val: 0, min: -100, max: 100, step: 1, unit: 'c' },
      amplitude: { val: 0.7, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  square_osc: {
    title: 'Pulse Osc',
    category: 'AUDIO',
    inputs: [
      { id: 'freq_in', name: 'Freq', type: 'FREQUENCY' },
      { id: 'pwm_in', name: 'PWM', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      frequency: { val: 146.8, min: 20, max: 4000, step: 0.5, unit: 'Hz' },
      pulseWidth: { val: 0.5, min: 0.05, max: 0.95, step: 0.01, unit: '' },
      amplitude: { val: 0.65, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  fm_oscillator: {
    title: 'FM Synth',
    category: 'AUDIO',
    inputs: [
      { id: 'freq_in', name: 'Freq', type: 'FREQUENCY' },
      { id: 'ratio_mod', name: 'Ratio', type: 'CONTROL' },
      { id: 'index_mod', name: 'Index', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      frequency: { val: 180, min: 20, max: 3000, step: 1, unit: 'Hz' },
      ratio: { val: 3.5, min: 0.25, max: 12, step: 0.05, unit: 'x' },
      modIndex: { val: 3.2, min: 0, max: 15, step: 0.1, unit: '' },
      amplitude: { val: 0.75, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  noise_gen: {
    title: 'Noise Gen',
    category: 'AUDIO',
    inputs: [{ id: 'amp_mod', name: 'Amp', type: 'CONTROL' }],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      colorTilt: { val: 0.5, min: 0, max: 1, step: 0.01, unit: '' },
      amplitude: { val: 0.45, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  impulse_gen: {
    title: 'Impulse Exciter',
    category: 'AUDIO',
    inputs: [{ id: 'trig_in', name: 'Trig', type: 'TRIGGER' }],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      rateHz: { val: 1.5, min: 0.2, max: 25, step: 0.1, unit: 'Hz' },
      brightness: { val: 0.85, min: 0.1, max: 1, step: 0.05, unit: '' },
      amplitude: { val: 0.95, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  granular_gen: {
    title: 'Granular Cloud',
    category: 'AUDIO',
    inputs: [
      { id: 'pos_mod', name: 'Pos', type: 'CONTROL' },
      { id: 'dens_mod', name: 'Dens', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      position: { val: 0.35, min: 0, max: 1, step: 0.01, unit: '' },
      densityHz: { val: 18, min: 2, max: 60, step: 1, unit: 'Hz' },
      pitchRatio: { val: 1.0, min: 0.25, max: 2.5, step: 0.05, unit: 'x' },
      amplitude: { val: 0.8, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  karplus_string: {
    title: 'Karplus String',
    category: 'AUDIO',
    inputs: [
      { id: 'trig_in', name: 'Pluck', type: 'TRIGGER' },
      { id: 'freq_in', name: 'Freq', type: 'FREQUENCY' },
      { id: 'exc_in', name: 'Excite', type: 'AUDIO' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      frequency: { val: 196, min: 45, max: 1200, step: 1, unit: 'Hz' },
      damping: { val: 0.992, min: 0.9, max: 0.999, step: 0.001, unit: '' },
      stiffness: { val: 0.35, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  modal_resonator: {
    title: 'Modal Resonator',
    category: 'AUDIO',
    inputs: [
      { id: 'audio_in', name: 'Excite', type: 'AUDIO' },
      { id: 'freq_mod', name: 'Pitch', type: 'CONTROL' },
      { id: 'damp_mod', name: 'Damp', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      frequency: { val: 260, min: 50, max: 2400, step: 5, unit: 'Hz' },
      structure: { val: 0.62, min: 0, max: 1, step: 0.01, unit: '' },
      decay: { val: 0.85, min: 0.1, max: 0.99, step: 0.01, unit: '' },
    },
  },
  lfo_mod: {
    title: 'LFO',
    category: 'MODULATION',
    inputs: [{ id: 'rate_mod', name: 'Rate', type: 'CONTROL' }],
    outputs: [
      { id: 'ctrl', name: 'Ctrl', type: 'CONTROL' },
      { id: 'cv', name: 'CV', type: 'CV' },
    ],
    params: {
      rateHz: { val: 2.2, min: 0.05, max: 40, step: 0.05, unit: 'Hz' },
      depth: { val: 0.85, min: 0, max: 1, step: 0.01, unit: '' },
      shape: { val: 0, min: 0, max: 3, step: 1, unit: '' },
    },
  },
  adsr_env: {
    title: 'ADSR Envelope',
    category: 'MODULATION',
    inputs: [
      { id: 'gate_in', name: 'Gate', type: 'GATE' },
      { id: 'trig_in', name: 'Trig', type: 'TRIGGER' },
    ],
    outputs: [{ id: 'ctrl', name: 'Env', type: 'CONTROL' }],
    params: {
      attack: { val: 0.02, min: 0.002, max: 2.5, step: 0.005, unit: 's' },
      decay: { val: 0.35, min: 0.01, max: 3.0, step: 0.01, unit: 's' },
      sustain: { val: 0.55, min: 0, max: 1, step: 0.01, unit: '' },
      release: { val: 0.45, min: 0.01, max: 4.0, step: 0.01, unit: 's' },
      loopAuto: { val: 1, min: 0, max: 1, step: 1, unit: '' },
    },
  },
  step_sequencer: {
    title: '8-Step Seq',
    category: 'MODULATION',
    inputs: [{ id: 'trig_in', name: 'Clock', type: 'TRIGGER' }],
    outputs: [
      { id: 'freq', name: 'Freq', type: 'FREQUENCY' },
      { id: 'ctrl', name: 'CV', type: 'CONTROL' },
    ],
    params: {
      rateHz: { val: 6.0, min: 0.5, max: 24, step: 0.25, unit: 'Hz' },
      baseFreq: { val: 110, min: 40, max: 880, step: 5, unit: 'Hz' },
      spreadSt: { val: 12, min: 1, max: 24, step: 1, unit: 'st' },
    },
  },
  random_sh: {
    title: 'Random S&H',
    category: 'MODULATION',
    inputs: [{ id: 'trig_in', name: 'Trig', type: 'TRIGGER' }],
    outputs: [
      { id: 'ctrl', name: 'Rand', type: 'CONTROL' },
      { id: 'cv', name: 'CV', type: 'CV' },
    ],
    params: {
      rateHz: { val: 5.0, min: 0.2, max: 35, step: 0.2, unit: 'Hz' },
      slew: { val: 0.15, min: 0, max: 0.98, step: 0.01, unit: '' },
      depth: { val: 0.8, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  trigger_clock: {
    title: 'Clock',
    category: 'LOGIC',
    inputs: [],
    outputs: [
      { id: 'trig', name: 'Trig', type: 'TRIGGER' },
      { id: 'gate', name: 'Gate', type: 'GATE' },
    ],
    params: {
      bpmHz: { val: 4.0, min: 0.25, max: 25, step: 0.25, unit: 'Hz' },
      gateDuty: { val: 0.45, min: 0.05, max: 0.95, step: 0.05, unit: '' },
    },
  },
  svf_filter: {
    title: 'SVF Filter',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'cutoff_mod', name: 'Cut', type: 'CONTROL' },
    ],
    outputs: [
      { id: 'lp', name: 'LP', type: 'AUDIO' },
      { id: 'bp', name: 'BP', type: 'AUDIO' },
      { id: 'hp', name: 'HP', type: 'AUDIO' },
    ],
    params: {
      cutoffHz: { val: 1200, min: 40, max: 12000, step: 10, unit: 'Hz' },
      resonance: { val: 0.55, min: 0.05, max: 0.96, step: 0.01, unit: 'Q' },
      envModDepth: { val: 2400, min: -6000, max: 6000, step: 50, unit: 'Hz' },
    },
  },
  ladder_filter: {
    title: 'Ladder LP',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'cutoff_mod', name: 'Cut', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      cutoffHz: { val: 950, min: 40, max: 10000, step: 10, unit: 'Hz' },
      resonance: { val: 0.6, min: 0, max: 0.95, step: 0.01, unit: '' },
      drive: { val: 1.4, min: 1.0, max: 4.0, step: 0.1, unit: 'x' },
    },
  },
  vca_amplifier: {
    title: 'VCA Amp',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'gain_mod', name: 'CV', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      baseGain: { val: 0.2, min: 0, max: 1.5, step: 0.01, unit: '' },
      modAmount: { val: 0.9, min: 0, max: 1.5, step: 0.01, unit: '' },
    },
  },
  audio_mixer: {
    title: 'Audio Mixer',
    category: 'PROCESSOR',
    inputs: [
      { id: 'in_1', name: 'Ch 1', type: 'AUDIO' },
      { id: 'in_2', name: 'Ch 2', type: 'AUDIO' },
      { id: 'in_3', name: 'Ch 3', type: 'AUDIO' },
    ],
    outputs: [{ id: 'audio', name: 'Mix', type: 'AUDIO' }],
    params: {
      gain1: { val: 0.8, min: 0, max: 1.5, step: 0.05, unit: '' },
      gain2: { val: 0.8, min: 0, max: 1.5, step: 0.05, unit: '' },
      gain3: { val: 0.8, min: 0, max: 1.5, step: 0.05, unit: '' },
    },
  },
  waveshaper_fold: {
    title: 'Wavefolder',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'drive_mod', name: 'Fold', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      drive: { val: 2.6, min: 1.0, max: 10.0, step: 0.1, unit: 'x' },
      asymmetry: { val: 0.15, min: -0.8, max: 0.8, step: 0.05, unit: '' },
      mix: { val: 0.85, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  freq_shifter: {
    title: 'Freq Shifter',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'shift_mod', name: 'Shift', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      shiftHz: { val: 85, min: -800, max: 800, step: 5, unit: 'Hz' },
      mix: { val: 0.75, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  bitcrusher_proc: {
    title: 'Bitcrusher',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'crush_mod', name: 'Crush', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      bits: { val: 6, min: 2, max: 16, step: 1, unit: 'bit' },
      downsample: { val: 4, min: 1, max: 24, step: 1, unit: 'x' },
    },
  },
  feedback_delay: {
    title: 'Feedback Delay',
    category: 'PROCESSOR',
    feedbackSafe: true,
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'fb_in', name: 'FB', type: 'AUDIO' },
      { id: 'time_mod', name: 'Time', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      delayMs: { val: 180, min: 5, max: 800, step: 5, unit: 'ms' },
      feedback: { val: 0.45, min: 0, max: 0.92, step: 0.01, unit: '' },
      mix: { val: 0.45, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  hall_reverb: {
    title: 'Hall Reverb',
    category: 'PROCESSOR',
    inputs: [
      { id: 'audio_in', name: 'In', type: 'AUDIO' },
      { id: 'size_mod', name: 'Size', type: 'CONTROL' },
    ],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      decaySize: { val: 0.72, min: 0.1, max: 0.96, step: 0.01, unit: '' },
      damping: { val: 0.35, min: 0.05, max: 0.9, step: 0.01, unit: '' },
      mix: { val: 0.38, min: 0, max: 1, step: 0.01, unit: '' },
    },
  },
  compressor_proc: {
    title: 'Compressor',
    category: 'PROCESSOR',
    inputs: [{ id: 'audio_in', name: 'In', type: 'AUDIO' }],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      threshold: { val: 0.35, min: 0.05, max: 0.95, step: 0.01, unit: '' },
      ratio: { val: 4.0, min: 1.0, max: 16.0, step: 0.5, unit: ':1' },
      makeup: { val: 1.35, min: 0.5, max: 3.0, step: 0.05, unit: 'x' },
    },
  },
  math_add: {
    title: 'Math Add',
    category: 'MATH',
    inputs: [
      { id: 'in_a', name: 'A', type: 'CONTROL' },
      { id: 'in_b', name: 'B', type: 'CONTROL' },
    ],
    outputs: [{ id: 'ctrl', name: 'Sum', type: 'CONTROL' }],
    params: { scalarOffset: { val: 0, min: -1, max: 1, step: 0.01, unit: '' } },
  },
  conv_audio_to_ctrl: {
    title: 'Env Follower',
    category: 'CONVERT',
    inputs: [{ id: 'audio_in', name: 'Audio', type: 'AUDIO' }],
    outputs: [{ id: 'ctrl', name: 'Ctrl', type: 'CONTROL' }],
    params: {
      sensitivity: { val: 2.2, min: 0.2, max: 8.0, step: 0.1, unit: 'x' },
      releaseMs: { val: 60, min: 5, max: 400, step: 5, unit: 'ms' },
    },
  },
  conv_ctrl_to_freq: {
    title: 'Ctrl → Freq',
    category: 'CONVERT',
    inputs: [{ id: 'ctrl_in', name: 'Ctrl', type: 'CONTROL' }],
    outputs: [{ id: 'freq', name: 'Hz', type: 'FREQUENCY' }],
    params: {
      baseHz: { val: 110, min: 20, max: 1000, step: 1, unit: 'Hz' },
      octaveSpan: { val: 3.0, min: 0.5, max: 6.0, step: 0.25, unit: 'oct' },
    },
  },
  tape_buffer_source: {
    title: 'Tape Player',
    category: 'UTILITY',
    inputs: [{ id: 'speed_mod', name: 'Speed', type: 'CONTROL' }],
    outputs: [{ id: 'audio', name: 'Out', type: 'AUDIO' }],
    params: {
      speed: { val: 1.0, min: 0.25, max: 2.5, step: 0.05, unit: 'x' },
      gain: { val: 0.9, min: 0, max: 1.5, step: 0.05, unit: '' },
    },
  },
  audio_output: {
    title: 'Master Output',
    category: 'UTILITY',
    inputs: [{ id: 'audio_in', name: 'In', type: 'AUDIO' }],
    outputs: [],
    params: {
      masterGain: { val: 0.85, min: 0, max: 1.5, step: 0.01, unit: '' },
      limiter: { val: 1, min: 0, max: 1, step: 1, unit: '' },
    },
  },
};

export interface SynthPatchTemplate {
  id: string;
  name: string;
  nodes: Array<{ id: string; type: string; x: number; y: number; params?: Record<string, number> }>;
  connections: Array<{
    srcNode: string;
    srcPort: string;
    dstNode: string;
    dstPort: string;
    type: PortSignalType;
  }>;
}

export const SYNTH_PATCHES: SynthPatchTemplate[] = [
  {
    id: 'basic_synth',
    name: 'Subtractive',
    nodes: [
      { id: 'lfo_1', type: 'lfo_mod', x: 40, y: 40, params: { rateHz: 2.4, depth: 0.75, shape: 0 } },
      { id: 'adsr_1', type: 'adsr_env', x: 40, y: 210, params: { attack: 0.015, decay: 0.35, sustain: 0.4, release: 0.4, loopAuto: 1 } },
      { id: 'osc_1', type: 'saw_osc', x: 240, y: 50, params: { frequency: 110, detune: 8, amplitude: 0.8 } },
      { id: 'filt_1', type: 'svf_filter', x: 440, y: 60, params: { cutoffHz: 950, resonance: 0.65, envModDepth: 2800 } },
      { id: 'vca_1', type: 'vca_amplifier', x: 640, y: 120, params: { baseGain: 0.05, modAmount: 0.95 } },
      { id: 'out_1', type: 'audio_output', x: 830, y: 130, params: { masterGain: 0.85, limiter: 1 } },
    ],
    connections: [
      { srcNode: 'osc_1', srcPort: 'audio', dstNode: 'filt_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'lfo_1', srcPort: 'ctrl', dstNode: 'filt_1', dstPort: 'cutoff_mod', type: 'CONTROL' },
      { srcNode: 'filt_1', srcPort: 'lp', dstNode: 'vca_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'adsr_1', srcPort: 'ctrl', dstNode: 'vca_1', dstPort: 'gain_mod', type: 'CONTROL' },
      { srcNode: 'vca_1', srcPort: 'audio', dstNode: 'out_1', dstPort: 'audio_in', type: 'AUDIO' },
    ],
  },
  {
    id: 'metallic_scifi',
    name: 'Metallic Sci-Fi',
    nodes: [
      { id: 'rnd_1', type: 'random_sh', x: 40, y: 40, params: { rateHz: 6.5, slew: 0.2, depth: 0.85 } },
      { id: 'lfo_1', type: 'lfo_mod', x: 40, y: 210, params: { rateHz: 0.8, depth: 0.8, shape: 1 } },
      { id: 'fm_1', type: 'fm_oscillator', x: 240, y: 50, params: { frequency: 165, ratio: 3.42, modIndex: 4.5, amplitude: 0.75 } },
      { id: 'fold_1', type: 'waveshaper_fold', x: 440, y: 60, params: { drive: 3.2, asymmetry: 0.25, mix: 0.8 } },
      { id: 'res_1', type: 'modal_resonator', x: 640, y: 80, params: { frequency: 420, structure: 0.74, decay: 0.88 } },
      { id: 'out_1', type: 'audio_output', x: 840, y: 90, params: { masterGain: 0.8, limiter: 1 } },
    ],
    connections: [
      { srcNode: 'rnd_1', srcPort: 'ctrl', dstNode: 'fm_1', dstPort: 'ratio_mod', type: 'CONTROL' },
      { srcNode: 'fm_1', srcPort: 'audio', dstNode: 'fold_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'fold_1', srcPort: 'audio', dstNode: 'res_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'lfo_1', srcPort: 'ctrl', dstNode: 'res_1', dstPort: 'freq_mod', type: 'CONTROL' },
      { srcNode: 'res_1', srcPort: 'audio', dstNode: 'out_1', dstPort: 'audio_in', type: 'AUDIO' },
    ],
  },
  {
    id: 'cinematic_impact',
    name: 'Modal Impact',
    nodes: [
      { id: 'imp_1', type: 'impulse_gen', x: 40, y: 50, params: { rateHz: 0.9, brightness: 0.9, amplitude: 0.95 } },
      { id: 'res_1', type: 'modal_resonator', x: 240, y: 60, params: { frequency: 95, structure: 0.68, decay: 0.93 } },
      { id: 'drv_1', type: 'waveshaper_fold', x: 440, y: 70, params: { drive: 2.8, asymmetry: 0.1, mix: 0.7 } },
      { id: 'rev_1', type: 'hall_reverb', x: 640, y: 80, params: { decaySize: 0.88, damping: 0.3, mix: 0.55 } },
      { id: 'out_1', type: 'audio_output', x: 840, y: 90, params: { masterGain: 0.9, limiter: 1 } },
    ],
    connections: [
      { srcNode: 'imp_1', srcPort: 'audio', dstNode: 'res_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'res_1', srcPort: 'audio', dstNode: 'drv_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'drv_1', srcPort: 'audio', dstNode: 'rev_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'rev_1', srcPort: 'audio', dstNode: 'out_1', dstPort: 'audio_in', type: 'AUDIO' },
    ],
  },
  {
    id: 'karplus_pluck',
    name: 'Karplus Pluck',
    nodes: [
      { id: 'clk_1', type: 'trigger_clock', x: 40, y: 50, params: { bpmHz: 3.5, gateDuty: 0.3 } },
      { id: 'seq_1', type: 'step_sequencer', x: 230, y: 50, params: { rateHz: 3.5, baseFreq: 146.8, spreadSt: 12 } },
      { id: 'ks_1', type: 'karplus_string', x: 430, y: 70, params: { frequency: 196, damping: 0.993, stiffness: 0.28 } },
      { id: 'dly_1', type: 'feedback_delay', x: 630, y: 80, params: { delayMs: 210, feedback: 0.48, mix: 0.4 } },
      { id: 'out_1', type: 'audio_output', x: 830, y: 90, params: { masterGain: 0.9, limiter: 1 } },
    ],
    connections: [
      { srcNode: 'clk_1', srcPort: 'trig', dstNode: 'seq_1', dstPort: 'trig_in', type: 'TRIGGER' },
      { srcNode: 'clk_1', srcPort: 'trig', dstNode: 'ks_1', dstPort: 'trig_in', type: 'TRIGGER' },
      { srcNode: 'seq_1', srcPort: 'freq', dstNode: 'ks_1', dstPort: 'freq_in', type: 'FREQUENCY' },
      { srcNode: 'ks_1', srcPort: 'audio', dstNode: 'dly_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'dly_1', srcPort: 'audio', dstNode: 'out_1', dstPort: 'audio_in', type: 'AUDIO' },
    ],
  },
  {
    id: 'procedural_mech',
    name: 'Mech Engine',
    nodes: [
      { id: 'clk_1', type: 'trigger_clock', x: 35, y: 50, params: { bpmHz: 7.5, gateDuty: 0.4 } },
      { id: 'seq_1', type: 'step_sequencer', x: 215, y: 50, params: { rateHz: 7.5, baseFreq: 95, spreadSt: 14 } },
      { id: 'pls_1', type: 'square_osc', x: 405, y: 60, params: { frequency: 110, pulseWidth: 0.3, amplitude: 0.75 } },
      { id: 'fsh_1', type: 'freq_shifter', x: 595, y: 70, params: { shiftHz: 65, mix: 0.7 } },
      { id: 'bit_1', type: 'bitcrusher_proc', x: 785, y: 80, params: { bits: 5, downsample: 3 } },
      { id: 'out_1', type: 'audio_output', x: 970, y: 90, params: { masterGain: 0.8, limiter: 1 } },
    ],
    connections: [
      { srcNode: 'clk_1', srcPort: 'trig', dstNode: 'seq_1', dstPort: 'trig_in', type: 'TRIGGER' },
      { srcNode: 'seq_1', srcPort: 'freq', dstNode: 'pls_1', dstPort: 'freq_in', type: 'FREQUENCY' },
      { srcNode: 'pls_1', srcPort: 'audio', dstNode: 'fsh_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'seq_1', srcPort: 'ctrl', dstNode: 'fsh_1', dstPort: 'shift_mod', type: 'CONTROL' },
      { srcNode: 'fsh_1', srcPort: 'audio', dstNode: 'bit_1', dstPort: 'audio_in', type: 'AUDIO' },
      { srcNode: 'bit_1', srcPort: 'audio', dstNode: 'out_1', dstPort: 'audio_in', type: 'AUDIO' },
    ],
  },
  {
    id: 'empty_canvas',
    name: 'Empty',
    nodes: [],
    connections: [],
  },
];

export function instantiatePatch(patchId: string): {
  nodes: SynthNodeInstance[];
  connections: SynthConnection[];
} {
  const tpl = SYNTH_PATCHES.find((p) => p.id === patchId) ?? SYNTH_PATCHES[0];
  const nodes: SynthNodeInstance[] = tpl.nodes.map((n) => {
    const def = SYNTH_NODE_REGISTRY[n.type];
    const defaults: Record<string, number> = {};
    if (def) {
      Object.entries(def.params).forEach(([k, v]) => {
        defaults[k] = v.val;
      });
    }
    return {
      id: n.id,
      type: n.type,
      x: n.x,
      y: n.y,
      w: 164,
      params: { ...defaults, ...(n.params ?? {}) },
      bypass: false,
      muted: false,
      solo: false,
    };
  });
  const connections: SynthConnection[] = tpl.connections.map((c, idx) => ({
    id: `c_${idx}_${c.srcNode}_${c.dstNode}`,
    ...c,
  }));
  return { nodes, connections };
}

export function compileSynthGraph(
  nodes: SynthNodeInstance[],
  connections: SynthConnection[]
): { valid: boolean; plan: SynthNodeInstance[] } {
  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const n of nodes) {
    adj.set(n.id, []);
    inDegree.set(n.id, 0);
  }

  for (const conn of connections) {
    if (conn.dstPort === 'fb_in') continue;
    if (adj.has(conn.srcNode) && adj.has(conn.dstNode)) {
      adj.get(conn.srcNode)!.push(conn.dstNode);
      inDegree.set(conn.dstNode, (inDegree.get(conn.dstNode) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  inDegree.forEach((deg, id) => {
    if (deg === 0) queue.push(id);
  });

  const sortedIds: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    sortedIds.push(curr);
    for (const nxt of adj.get(curr) ?? []) {
      const nextDeg = (inDegree.get(nxt) ?? 1) - 1;
      inDegree.set(nxt, nextDeg);
      if (nextDeg === 0) queue.push(nxt);
    }
  }

  const valid = sortedIds.length === nodes.length;
  if (!valid) {
    for (const n of nodes) {
      if (!sortedIds.includes(n.id)) sortedIds.push(n.id);
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const plan = sortedIds.map((id) => nodeById.get(id)!).filter(Boolean);
  return { valid, plan };
}

export interface NodeDspState {
  phase: number;
  modPhase: number;
  pinkB0: number;
  pinkB1: number;
  envStage: 'IDLE' | 'ATK' | 'DEC' | 'SUS' | 'REL';
  envLevel: number;
  prevGate: number;
  autoTimer: number;
  seqIndex: number;
  seqTimer: number;
  shVal: number;
  shTarget: number;
  shTimer: number;
  clockTimer: number;
  svfLp: number;
  svfBp: number;
  lad1: number;
  lad2: number;
  lad3: number;
  lad4: number;
  delayBuf: Float32Array;
  delayIdx: number;
  ksBuf: Float32Array;
  ksIdx: number;
  ksPrev: number;
  modalY1: number;
  modalY2: number;
  modalB1: number;
  modalB2: number;
  revC1: Float32Array;
  revC2: Float32Array;
  revIdx1: number;
  revIdx2: number;
  decCount: number;
  decHold: number;
  envFollow: number;
  tapeCursor: number;
  historyWave: Float32Array;
  histWrite: number;
  outputs: Record<string, number>;
}

export function createNodeDspState(): NodeDspState {
  return {
    phase: 0,
    modPhase: 0,
    pinkB0: 0,
    pinkB1: 0,
    envStage: 'IDLE',
    envLevel: 0,
    prevGate: 0,
    autoTimer: 0,
    seqIndex: 0,
    seqTimer: 0,
    shVal: 0,
    shTarget: 0,
    shTimer: 0,
    clockTimer: 0,
    svfLp: 0,
    svfBp: 0,
    lad1: 0,
    lad2: 0,
    lad3: 0,
    lad4: 0,
    delayBuf: new Float32Array(48000),
    delayIdx: 0,
    ksBuf: new Float32Array(2048),
    ksIdx: 0,
    ksPrev: 0,
    modalY1: 0,
    modalY2: 0,
    modalB1: 0,
    modalB2: 0,
    revC1: new Float32Array(1600),
    revC2: new Float32Array(2100),
    revIdx1: 0,
    revIdx2: 0,
    decCount: 0,
    decHold: 0,
    envFollow: 0,
    tapeCursor: 0,
    historyWave: new Float32Array(64),
    histWrite: 0,
    outputs: {},
  };
}

export function evaluateSynthGraphBlock(
  plan: SynthNodeInstance[],
  connections: SynthConnection[],
  stateMap: Map<string, NodeDspState>,
  outSampleArray: Float32Array,
  sampleRate: number,
  controls: { manualGate: number; manualTrig: number; tapeSamples?: Float32Array | null; random?: () => number }
): void {
  const numSamples = outSampleArray.length;
  const random = controls.random ?? Math.random;
  const soloNode = plan.find((n) => n.solo);
  const dt = 1.0 / sampleRate;

  const incomingMap = new Map<string, SynthConnection[]>();
  for (const c of connections) {
    const key = `${c.dstNode}:${c.dstPort}`;
    const list = incomingMap.get(key);
    if (list) list.push(c);
    else incomingMap.set(key, [c]);
  }

  const readPortSum = (nodeId: string, portId: string, defaultVal = 0) => {
    const list = incomingMap.get(`${nodeId}:${portId}`);
    if (!list || list.length === 0) return defaultVal;
    let sum = 0;
    for (let i = 0; i < list.length; i++) {
      const srcSt = stateMap.get(list[i].srcNode);
      if (srcSt && srcSt.outputs[list[i].srcPort] !== undefined) {
        sum += srcSt.outputs[list[i].srcPort];
      }
    }
    return sum;
  };

  const hasPortConn = (nodeId: string, portId: string) => {
    const list = incomingMap.get(`${nodeId}:${portId}`);
    return Boolean(list && list.length > 0);
  };

  let trigPulse = controls.manualTrig;

  for (let s = 0; s < numSamples; s++) {
    let masterSample = 0;

    for (let nIdx = 0; nIdx < plan.length; nIdx++) {
      const node = plan[nIdx];
      let st = stateMap.get(node.id);
      if (!st) {
        st = createNodeDspState();
        stateMap.set(node.id, st);
      }
      const p = node.params;

      if (node.muted) {
        for (const k of Object.keys(st.outputs)) st.outputs[k] = 0;
        continue;
      }
      if (node.bypass) {
        const through = readPortSum(node.id, 'audio_in', 0);
        st.outputs.audio = through;
        st.outputs.lp = through;
        continue;
      }

      switch (node.type) {
        case 'sine_osc': {
          const freq = Math.max(
            10,
            (hasPortConn(node.id, 'freq_in') ? readPortSum(node.id, 'freq_in') : p.frequency) +
              readPortSum(node.id, 'fm_in', 0) * (p.fmDepth ?? 180)
          );
          st.phase = (st.phase + freq * dt) % 1.0;
          st.outputs.audio = Math.sin(2 * Math.PI * st.phase) * p.amplitude;
          break;
        }
        case 'saw_osc': {
          const detRatio = Math.pow(2, (p.detune ?? 0) / 1200);
          const freq = Math.max(
            10,
            (hasPortConn(node.id, 'freq_in') ? readPortSum(node.id, 'freq_in') : p.frequency) *
              detRatio +
              readPortSum(node.id, 'fm_in', 0) * 220
          );
          st.phase = (st.phase + freq * dt) % 1.0;
          st.outputs.audio = (2.0 * st.phase - 1.0) * p.amplitude;
          break;
        }
        case 'square_osc': {
          const freq = Math.max(
            10,
            hasPortConn(node.id, 'freq_in') ? readPortSum(node.id, 'freq_in') : p.frequency
          );
          const pw = Math.max(
            0.05,
            Math.min(0.95, p.pulseWidth + readPortSum(node.id, 'pwm_in', 0) * 0.4)
          );
          st.phase = (st.phase + freq * dt) % 1.0;
          st.outputs.audio = (st.phase < pw ? 1.0 : -1.0) * p.amplitude;
          break;
        }
        case 'fm_oscillator': {
          const baseF = hasPortConn(node.id, 'freq_in')
            ? readPortSum(node.id, 'freq_in')
            : p.frequency;
          const ratio = Math.max(0.1, p.ratio + readPortSum(node.id, 'ratio_mod', 0) * 3.0);
          const idx = Math.max(0, p.modIndex + readPortSum(node.id, 'index_mod', 0) * 6.0);
          st.modPhase = (st.modPhase + baseF * ratio * dt) % 1.0;
          const modSig = Math.sin(2 * Math.PI * st.modPhase) * idx;
          st.phase = (st.phase + baseF * dt) % 1.0;
          st.outputs.audio = Math.sin(2 * Math.PI * st.phase + modSig) * p.amplitude;
          break;
        }
        case 'noise_gen': {
          const white = random() * 2 - 1;
          st.pinkB0 = 0.997 * st.pinkB0 + white * 0.029;
          st.pinkB1 = 0.985 * st.pinkB1 + white * 0.032;
          const pink = st.pinkB0 + st.pinkB1 + white * 0.18;
          const amp = Math.max(0, p.amplitude + readPortSum(node.id, 'amp_mod', 0));
          st.outputs.audio = (white * (1 - p.colorTilt) + pink * p.colorTilt) * amp;
          break;
        }
        case 'impulse_gen': {
          const extTrig = readPortSum(node.id, 'trig_in', 0) + trigPulse;
          st.clockTimer += dt * p.rateHz;
          if (st.clockTimer >= 1.0 || extTrig > 0.5) {
            st.clockTimer = 0;
            st.envLevel = 1.0;
          }
          st.envLevel *= 0.92 + p.brightness * 0.06;
          st.outputs.audio =
            (random() * 2 - 1 + Math.sin(st.envLevel * 40)) * 0.5 * st.envLevel * p.amplitude;
          break;
        }
        case 'granular_gen': {
          const pos = Math.max(0, Math.min(1, p.position + readPortSum(node.id, 'pos_mod', 0) * 0.5));
          const dens = Math.max(1, p.densityHz + readPortSum(node.id, 'dens_mod', 0) * 25);
          st.phase = (st.phase + dens * dt) % 1.0;
          const win = 0.5 * (1 - Math.cos(2 * Math.PI * st.phase));
          if (controls.tapeSamples && controls.tapeSamples.length > 2048) {
            const buf = controls.tapeSamples;
            const baseIdx = Math.floor(pos * (buf.length - 2048));
            const rIdx = Math.max(
              0,
              Math.min(buf.length - 1, baseIdx + Math.floor(st.phase * 1400 * p.pitchRatio))
            );
            st.outputs.audio = buf[rIdx] * win * p.amplitude;
          } else {
            const fA = 165 * p.pitchRatio * (1 + pos * 0.8);
            st.modPhase = (st.modPhase + fA * dt) % 1.0;
            const carrier =
              Math.sin(2 * Math.PI * st.modPhase) + 0.5 * Math.sin(6 * Math.PI * st.modPhase);
            st.outputs.audio = carrier * win * p.amplitude * 0.7;
          }
          break;
        }
        case 'karplus_string': {
          const freq = Math.max(
            35,
            hasPortConn(node.id, 'freq_in') ? readPortSum(node.id, 'freq_in') : p.frequency
          );
          const delaySamples = Math.max(
            8,
            Math.min(st.ksBuf.length - 2, Math.floor(sampleRate / freq))
          );
          const trig = readPortSum(node.id, 'trig_in', 0) + trigPulse;
          st.autoTimer += dt;
          if (trig > 0.5 || st.autoTimer > 0.85) {
            st.autoTimer = 0;
            for (let k = 0; k < delaySamples; k++) st.ksBuf[k] = (random() * 2 - 1) * 0.9;
          }
          const readIdx = (st.ksIdx - delaySamples + st.ksBuf.length) % st.ksBuf.length;
          const delayed = st.ksBuf[readIdx];
          const filtered =
            (delayed * (1 - p.stiffness * 0.45) + st.ksPrev * (p.stiffness * 0.45)) * p.damping;
          st.ksPrev = delayed;
          st.ksBuf[st.ksIdx] = filtered + readPortSum(node.id, 'exc_in', 0) * 0.35;
          st.ksIdx = (st.ksIdx + 1) % st.ksBuf.length;
          st.outputs.audio = Math.max(-1, Math.min(1, delayed));
          break;
        }
        case 'modal_resonator': {
          const exc = readPortSum(node.id, 'audio_in', 0);
          const baseF = Math.max(50, p.frequency + readPortSum(node.id, 'freq_mod', 0) * 450);
          const damp = Math.max(0.1, Math.min(0.995, p.decay + readPortSum(node.id, 'damp_mod', 0) * 0.2));
          const r1 = Math.exp((-Math.PI * (120 * (1 - damp))) / sampleRate);
          const c1 = 2 * r1 * Math.cos((2 * Math.PI * baseF) / sampleRate);
          const yA = (1 - r1) * exc + c1 * st.modalY1 - r1 * r1 * st.modalY2;
          st.modalY2 = st.modalY1;
          st.modalY1 = yA;

          const f2 = baseF * (1.41 + p.structure * 1.15);
          const c2 = 2 * r1 * Math.cos((2 * Math.PI * f2) / sampleRate);
          const yB = (1 - r1) * exc + c2 * st.modalB1 - r1 * r1 * st.modalB2;
          st.modalB2 = st.modalB1;
          st.modalB1 = yB;
          st.outputs.audio = Math.tanh((yA + yB * 0.75) * 2.2);
          break;
        }
        case 'lfo_mod': {
          const rate = Math.max(0.02, p.rateHz + readPortSum(node.id, 'rate_mod', 0) * 10);
          st.phase = (st.phase + rate * dt) % 1.0;
          const sh = Math.round(p.shape);
          let wave = 0;
          if (sh === 0) wave = Math.sin(2 * Math.PI * st.phase);
          else if (sh === 1) wave = 1 - 4 * Math.abs(Math.round(st.phase - 0.25) - (st.phase - 0.25));
          else if (sh === 2) wave = 2 * st.phase - 1;
          else wave = st.phase < 0.5 ? 1 : -1;
          st.outputs.cv = wave * p.depth;
          st.outputs.ctrl = (wave * 0.5 + 0.5) * p.depth;
          break;
        }
        case 'adsr_env': {
          let gate = readPortSum(node.id, 'gate_in', 0) + controls.manualGate;
          const retrig = readPortSum(node.id, 'trig_in', 0) + trigPulse;
          if (p.loopAuto >= 0.5 && !hasPortConn(node.id, 'gate_in')) {
            st.autoTimer += dt;
            const cycleDur = p.attack + p.decay + p.release + 0.25;
            gate = st.autoTimer % cycleDur < p.attack + p.decay + 0.1 ? 1 : 0;
          }
          if (retrig > 0.5 || (gate > 0.5 && st.prevGate <= 0.5)) st.envStage = 'ATK';
          else if (gate <= 0.5 && st.prevGate > 0.5) st.envStage = 'REL';
          st.prevGate = gate;

          if (st.envStage === 'ATK') {
            st.envLevel += dt / Math.max(0.002, p.attack);
            if (st.envLevel >= 1.0) {
              st.envLevel = 1.0;
              st.envStage = 'DEC';
            }
          } else if (st.envStage === 'DEC') {
            st.envLevel -= (1.0 - p.sustain) * (dt / Math.max(0.01, p.decay));
            if (st.envLevel <= p.sustain) {
              st.envLevel = p.sustain;
              st.envStage = 'SUS';
            }
          } else if (st.envStage === 'SUS') {
            st.envLevel = p.sustain;
            if (gate <= 0.5) st.envStage = 'REL';
          } else {
            st.envLevel -= st.envLevel * (dt / Math.max(0.01, p.release)) * 3.5;
            if (st.envLevel < 0.0005) st.envLevel = 0;
          }
          st.outputs.ctrl = Math.max(0, Math.min(1, st.envLevel));
          break;
        }
        case 'step_sequencer': {
          const scaleSemis = [0, 3, 7, 10, 12, 7, 3, 5];
          const trig = readPortSum(node.id, 'trig_in', 0);
          st.seqTimer += dt * p.rateHz;
          if (st.seqTimer >= 1.0 || trig > 0.5) {
            st.seqTimer = 0;
            st.seqIndex = (st.seqIndex + 1) % 8;
          }
          const semi = (scaleSemis[st.seqIndex] / 12) * (p.spreadSt / 12);
          st.outputs.freq = p.baseFreq * Math.pow(2, semi);
          st.outputs.ctrl = scaleSemis[st.seqIndex] / 12;
          break;
        }
        case 'random_sh': {
          const trig = readPortSum(node.id, 'trig_in', 0);
          st.shTimer += dt * p.rateHz;
          if (st.shTimer >= 1.0 || trig > 0.5) {
            st.shTimer = 0;
            st.shTarget = (random() * 2 - 1) * p.depth;
          }
          const slewCoeff = 1.0 - Math.min(0.999, p.slew * 0.995);
          st.shVal += slewCoeff * (st.shTarget - st.shVal);
          st.outputs.cv = st.shVal;
          st.outputs.ctrl = Math.max(0, Math.min(1, st.shVal * 0.5 + 0.5));
          break;
        }
        case 'trigger_clock': {
          const prevPhase = st.phase;
          st.phase = (st.phase + p.bpmHz * dt) % 1.0;
          st.outputs.trig = st.phase < prevPhase ? 1.0 : 0.0;
          st.outputs.gate = st.phase < p.gateDuty ? 1.0 : 0.0;
          break;
        }
        case 'svf_filter': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const cutMod = readPortSum(node.id, 'cutoff_mod', 0);
          const cutHz = Math.max(30, Math.min(sampleRate * 0.42, p.cutoffHz + cutMod * p.envModDepth));
          const res = Math.max(0.05, Math.min(0.96, p.resonance));
          const f = 2 * Math.sin(Math.PI * Math.min(0.24, cutHz / sampleRate));
          const q = 1.0 - res;
          st.svfLp = st.svfLp + f * st.svfBp;
          const hp = x - st.svfLp - q * st.svfBp;
          st.svfBp = f * hp + st.svfBp;
          st.outputs.lp = Math.max(-1.5, Math.min(1.5, st.svfLp));
          st.outputs.bp = Math.max(-1.5, Math.min(1.5, st.svfBp));
          st.outputs.hp = Math.max(-1.5, Math.min(1.5, hp));
          break;
        }
        case 'ladder_filter': {
          const x = readPortSum(node.id, 'audio_in', 0) * p.drive;
          const cutHz = Math.max(
            35,
            Math.min(sampleRate * 0.4, p.cutoffHz + readPortSum(node.id, 'cutoff_mod', 0) * 2800)
          );
          const f = Math.min(0.85, (2 * Math.PI * cutHz) / sampleRate);
          const fb = p.resonance * 3.8 * (st.lad4 - 0.15 * x);
          const inp = Math.tanh(x - fb);
          st.lad1 += f * (inp - st.lad1);
          st.lad2 += f * (st.lad1 - st.lad2);
          st.lad3 += f * (st.lad2 - st.lad3);
          st.lad4 += f * (st.lad3 - st.lad4);
          st.outputs.audio = st.lad4;
          break;
        }
        case 'vca_amplifier': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const mod = hasPortConn(node.id, 'gain_mod') ? readPortSum(node.id, 'gain_mod', 0) : 1.0;
          st.outputs.audio = x * Math.max(0, p.baseGain + mod * p.modAmount);
          break;
        }
        case 'audio_mixer': {
          st.outputs.audio =
            readPortSum(node.id, 'in_1', 0) * p.gain1 +
            readPortSum(node.id, 'in_2', 0) * p.gain2 +
            readPortSum(node.id, 'in_3', 0) * p.gain3;
          break;
        }
        case 'waveshaper_fold': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const drv = Math.max(1, p.drive + readPortSum(node.id, 'drive_mod', 0) * 4.0);
          const folded = Math.sin((x + p.asymmetry * 0.25) * drv);
          st.outputs.audio = x * (1 - p.mix) + folded * p.mix;
          break;
        }
        case 'freq_shifter': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const shift = p.shiftHz + readPortSum(node.id, 'shift_mod', 0) * 300;
          st.phase = (st.phase + shift * dt) % 1.0;
          const mod = Math.cos(2 * Math.PI * st.phase);
          st.outputs.audio = x * (1 - p.mix) + x * mod * p.mix;
          break;
        }
        case 'bitcrusher_proc': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const ds = Math.max(1, Math.round(p.downsample + readPortSum(node.id, 'crush_mod', 0) * 8));
          st.decCount++;
          if (st.decCount >= ds) {
            st.decCount = 0;
            st.decHold = x;
          }
          const steps = Math.pow(2, Math.max(2, Math.round(p.bits)));
          st.outputs.audio = Math.round(st.decHold * steps) / steps;
          break;
        }
        case 'feedback_delay': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const fbLoop = readPortSum(node.id, 'fb_in', 0);
          const dMs = Math.max(2, Math.min(800, p.delayMs + readPortSum(node.id, 'time_mod', 0) * 200));
          const dSmp = Math.floor((dMs / 1000) * sampleRate);
          const rIdx = (st.delayIdx - dSmp + st.delayBuf.length) % st.delayBuf.length;
          const delayed = st.delayBuf[rIdx];
          st.delayBuf[st.delayIdx] = Math.tanh(x + (delayed + fbLoop * 0.5) * Math.min(0.92, p.feedback));
          st.delayIdx = (st.delayIdx + 1) % st.delayBuf.length;
          st.outputs.audio = x * (1 - p.mix) + delayed * p.mix;
          break;
        }
        case 'hall_reverb': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const fb = Math.min(0.95, p.decaySize + readPortSum(node.id, 'size_mod', 0) * 0.2);
          const out1 = st.revC1[st.revIdx1];
          const out2 = st.revC2[st.revIdx2];
          st.revC1[st.revIdx1] = x + out1 * fb * (1 - p.damping * 0.3);
          st.revC2[st.revIdx2] = x + out2 * fb * (1 - p.damping * 0.3);
          st.revIdx1 = (st.revIdx1 + 1) % st.revC1.length;
          st.revIdx2 = (st.revIdx2 + 1) % st.revC2.length;
          st.outputs.audio = x * (1 - p.mix) + (out1 + out2) * 0.5 * p.mix;
          break;
        }
        case 'compressor_proc': {
          const x = readPortSum(node.id, 'audio_in', 0);
          const abs = Math.abs(x);
          st.envFollow =
            abs > st.envFollow ? st.envFollow + 0.05 * (abs - st.envFollow) : st.envFollow + 0.002 * (abs - st.envFollow);
          let gain = 1.0;
          if (st.envFollow > p.threshold) {
            gain = Math.pow(st.envFollow / p.threshold, 1 / p.ratio - 1);
          }
          st.outputs.audio = x * gain * p.makeup;
          break;
        }
        case 'math_add': {
          st.outputs.ctrl = readPortSum(node.id, 'in_a', 0) + readPortSum(node.id, 'in_b', 0) + p.scalarOffset;
          break;
        }
        case 'conv_audio_to_ctrl': {
          const a = Math.abs(readPortSum(node.id, 'audio_in', 0)) * p.sensitivity;
          const rel = 1.0 / Math.max(1, (p.releaseMs / 1000) * sampleRate);
          st.envFollow = a > st.envFollow ? st.envFollow + 0.08 * (a - st.envFollow) : st.envFollow + rel * (a - st.envFollow);
          st.outputs.ctrl = Math.min(1, st.envFollow);
          break;
        }
        case 'conv_ctrl_to_freq': {
          const c = readPortSum(node.id, 'ctrl_in', 0);
          st.outputs.freq = p.baseHz * Math.pow(2, c * p.octaveSpan);
          break;
        }
        case 'tape_buffer_source': {
          if (controls.tapeSamples && controls.tapeSamples.length > 0) {
            const spd = Math.max(0.1, p.speed + readPortSum(node.id, 'speed_mod', 0));
            st.tapeCursor = (st.tapeCursor + spd) % controls.tapeSamples.length;
            st.outputs.audio = controls.tapeSamples[Math.floor(st.tapeCursor)] * p.gain;
          } else {
            st.outputs.audio = 0;
          }
          break;
        }
        case 'audio_output': {
          const raw = readPortSum(node.id, 'audio_in', 0) * p.masterGain;
          const out = p.limiter >= 0.5 ? Math.tanh(raw) : Math.max(-1, Math.min(1, raw));
          st.outputs.audio = out;
          masterSample += out;
          break;
        }
      }

      if (soloNode && soloNode.id === node.id && st.outputs.audio !== undefined) {
        masterSample = st.outputs.audio;
      }

      if ((s & 31) === 0) {
        const primarySig =
          st.outputs.audio ?? st.outputs.ctrl ?? st.outputs.cv ?? st.outputs.lp ?? st.outputs.gate ?? 0;
        st.historyWave[st.histWrite] = Math.max(-1, Math.min(1, primarySig));
        st.histWrite = (st.histWrite + 1) & 63;
      }
    }

    trigPulse = 0;
    outSampleArray[s] = Math.max(-0.98, Math.min(0.98, masterSample));
  }
}
