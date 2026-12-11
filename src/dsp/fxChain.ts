export type FxModuleType =
  | 'pitch'
  | 'formant'
  | 'filter'
  | 'eq'
  | 'drive'
  | 'ringcomb'
  | 'dynamics'
  | 'chorus'
  | 'space'
  | 'spatial3d';

export interface DspParams {
  pitchSemitones: number;
  detuneCents: number;
  speed: number;
  reverse: boolean;
  vibDepth: number;
  vibRateHz: number;
  jitterPercent: number;
  subOctaveMix: number;

  formantShift: number;
  f1Hz: number;
  f2Hz: number;
  f3Hz: number;
  formantQ: number;
  breathMix: number;

  lowpassHz: number;
  highpassHz: number;
  filterQ: number;
  spectralTiltDb: number;

  combFreqHz: number;
  combMix: number;
  ringFreqHz: number;
  ringMix: number;

  gainPercent: number;
  gateDb: number;
  transientPunch: number;
  compPercent: number;
  tremDepth: number;
  tremRateHz: number;

  bassDb: number;
  midDb: number;
  trebleDb: number;

  drivePercent: number;
  wavefoldPercent: number;
  bitDepth: number;
  decimateFactor: number;

  pan: number;
  haasWidth: number;
  chorusMix: number;

  delayTimeMs: number;
  reverbPercent: number;
  delayPercent: number;
}

export interface FxRackItem {
  id: FxModuleType;
  bypassed: boolean;
}

export interface FxParamSpec {
  key: keyof DspParams;
  label: string;
  min: number;
  max: number;
  step: number;
  defaultVal: number;
  format: (v: number) => string;
}

export interface FxModuleDef {
  id: FxModuleType;
  name: string;
  shortName: string;
  accent: string;
  category: 'Pitch' | 'Tone' | 'Texture' | 'Dynamics' | 'Space';
  controls: FxParamSpec[];
}

export const DEFAULT_DSP_PARAMS: DspParams = {
  pitchSemitones: 0,
  detuneCents: 0,
  speed: 1.0,
  reverse: false,
  vibDepth: 0,
  vibRateHz: 5.5,
  jitterPercent: 0,
  subOctaveMix: 0,

  formantShift: 0,
  f1Hz: 520,
  f2Hz: 1480,
  f3Hz: 2550,
  formantQ: 5.5,
  breathMix: 0,

  lowpassHz: 18000,
  highpassHz: 20,
  filterQ: 0.7,
  spectralTiltDb: 0,

  combFreqHz: 220,
  combMix: 0,
  ringFreqHz: 50,
  ringMix: 0,

  gainPercent: 100,
  gateDb: -70,
  transientPunch: 0,
  compPercent: 25,
  tremDepth: 0,
  tremRateHz: 6.0,

  bassDb: 0,
  midDb: 0,
  trebleDb: 0,

  drivePercent: 0,
  wavefoldPercent: 0,
  bitDepth: 16,
  decimateFactor: 1,

  pan: 0,
  haasWidth: 0,
  chorusMix: 0,

  delayTimeMs: 240,
  reverbPercent: 10,
  delayPercent: 0,
};

export const FX_MODULE_CATALOG: Record<FxModuleType, FxModuleDef> = {
  pitch: {
    id: 'pitch',
    name: 'Pitch & Time',
    shortName: 'Pitch',
    accent: 'var(--studio-ink)',
    category: 'Pitch',
    controls: [
      { key: 'pitchSemitones', label: 'Pitch', min: -12, max: 12, step: 0.5, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v} st` },
      { key: 'detuneCents', label: 'Fine', min: -50, max: 50, step: 1, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v} c` },
      { key: 'speed', label: 'Speed', min: 0.4, max: 2.0, step: 0.02, defaultVal: 1.0, format: (v) => `${v.toFixed(2)}x` },
      { key: 'subOctaveMix', label: 'Sub Oct', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'vibDepth', label: 'Vibrato', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'vibRateHz', label: 'Vib Hz', min: 1, max: 14, step: 0.1, defaultVal: 5.5, format: (v) => `${v.toFixed(1)} Hz` },
      { key: 'jitterPercent', label: 'Jitter', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
    ],
  },
  formant: {
    id: 'formant',
    name: 'Formant Tract',
    shortName: 'Formant',
    accent: 'var(--studio-ink)',
    category: 'Tone',
    controls: [
      { key: 'formantShift', label: 'Throat', min: -100, max: 100, step: 1, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v}%` },
      { key: 'f1Hz', label: 'F1', min: 250, max: 950, step: 10, defaultVal: 520, format: (v) => `${v} Hz` },
      { key: 'f2Hz', label: 'F2', min: 700, max: 2600, step: 20, defaultVal: 1480, format: (v) => `${v} Hz` },
      { key: 'f3Hz', label: 'F3', min: 1800, max: 3800, step: 25, defaultVal: 2550, format: (v) => `${v} Hz` },
      { key: 'formantQ', label: 'Resonance', min: 1.5, max: 14, step: 0.5, defaultVal: 5.5, format: (v) => `${v.toFixed(1)} Q` },
      { key: 'breathMix', label: 'Breath', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
    ],
  },
  filter: {
    id: 'filter',
    name: 'Filter & Tilt',
    shortName: 'Filter',
    accent: 'var(--studio-ink)',
    category: 'Tone',
    controls: [
      { key: 'highpassHz', label: 'HPF', min: 20, max: 2400, step: 10, defaultVal: 20, format: (v) => `${v} Hz` },
      { key: 'lowpassHz', label: 'LPF', min: 600, max: 18000, step: 100, defaultVal: 18000, format: (v) => (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${v} Hz`) },
      { key: 'filterQ', label: 'Q Peak', min: 0.5, max: 10, step: 0.1, defaultVal: 0.7, format: (v) => `${v.toFixed(1)}` },
      { key: 'spectralTiltDb', label: 'Tilt', min: -12, max: 12, step: 0.5, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v} dB` },
    ],
  },
  eq: {
    id: 'eq',
    name: '3-Band EQ',
    shortName: 'EQ',
    accent: 'var(--studio-ink)',
    category: 'Tone',
    controls: [
      { key: 'bassDb', label: 'Bass', min: -18, max: 18, step: 0.5, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v} dB` },
      { key: 'midDb', label: 'Mid', min: -18, max: 18, step: 0.5, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v} dB` },
      { key: 'trebleDb', label: 'Treble', min: -18, max: 18, step: 0.5, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v} dB` },
    ],
  },
  drive: {
    id: 'drive',
    name: 'Drive & Crush',
    shortName: 'Drive',
    accent: 'var(--studio-ink)',
    category: 'Texture',
    controls: [
      { key: 'drivePercent', label: 'Saturation', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'wavefoldPercent', label: 'Wavefold', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'bitDepth', label: 'Bit Depth', min: 2, max: 16, step: 1, defaultVal: 16, format: (v) => `${v}-bit` },
      { key: 'decimateFactor', label: 'Decimate', min: 1, max: 24, step: 1, defaultVal: 1, format: (v) => `${v}x` },
    ],
  },
  ringcomb: {
    id: 'ringcomb',
    name: 'Ring & Comb',
    shortName: 'Ring/Comb',
    accent: 'var(--studio-ink)',
    category: 'Texture',
    controls: [
      { key: 'ringFreqHz', label: 'Ring Hz', min: 10, max: 600, step: 2, defaultVal: 50, format: (v) => `${v} Hz` },
      { key: 'ringMix', label: 'Ring Mix', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'combFreqHz', label: 'Comb Hz', min: 60, max: 1200, step: 5, defaultVal: 220, format: (v) => `${v} Hz` },
      { key: 'combMix', label: 'Comb Mix', min: 0, max: 90, step: 1, defaultVal: 0, format: (v) => `${v}%` },
    ],
  },
  dynamics: {
    id: 'dynamics',
    name: 'Dynamics',
    shortName: 'Dynamics',
    accent: 'var(--studio-ink)',
    category: 'Dynamics',
    controls: [
      { key: 'compPercent', label: 'Comp', min: 0, max: 100, step: 1, defaultVal: 25, format: (v) => `${v}%` },
      { key: 'transientPunch', label: 'Punch', min: -100, max: 100, step: 2, defaultVal: 0, format: (v) => `${v > 0 ? '+' : ''}${v}%` },
      { key: 'gateDb', label: 'Gate', min: -70, max: -18, step: 1, defaultVal: -70, format: (v) => (v <= -68 ? 'Off' : `${v} dB`) },
      { key: 'tremDepth', label: 'Tremolo', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'tremRateHz', label: 'Trem Hz', min: 0.5, max: 20, step: 0.5, defaultVal: 6.0, format: (v) => `${v.toFixed(1)} Hz` },
      { key: 'gainPercent', label: 'Output', min: 0, max: 250, step: 5, defaultVal: 100, format: (v) => `${v}%` },
    ],
  },
  chorus: {
    id: 'chorus',
    name: 'Chorus & Width',
    shortName: 'Width',
    accent: 'var(--studio-ink)',
    category: 'Space',
    controls: [
      { key: 'chorusMix', label: 'Chorus', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'haasWidth', label: 'Haas Width', min: 0, max: 100, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'pan', label: 'Pan', min: -100, max: 100, step: 2, defaultVal: 0, format: (v) => (v === 0 ? 'Center' : v < 0 ? `${Math.abs(v)}L` : `${v}R`) },
    ],
  },
  space: {
    id: 'space',
    name: 'Space & Echo',
    shortName: 'Space',
    accent: 'var(--studio-ink)',
    category: 'Space',
    controls: [
      { key: 'reverbPercent', label: 'Reverb', min: 0, max: 100, step: 1, defaultVal: 10, format: (v) => `${v}%` },
      { key: 'delayPercent', label: 'Delay Mix', min: 0, max: 85, step: 1, defaultVal: 0, format: (v) => `${v}%` },
      { key: 'delayTimeMs', label: 'Delay ms', min: 40, max: 750, step: 10, defaultVal: 240, format: (v) => `${v} ms` },
    ],
  },
  spatial3d: {
    id: 'spatial3d',
    name: '3D Binaural',
    shortName: '3D Field',
    accent: 'var(--studio-ink)',
    category: 'Space',
    controls: [],
  },
};

export const DEFAULT_ACTIVE_CHAIN: FxRackItem[] = [
  { id: 'pitch', bypassed: false },
  { id: 'formant', bypassed: false },
  { id: 'filter', bypassed: false },
  { id: 'drive', bypassed: false },
  { id: 'dynamics', bypassed: false },
  { id: 'space', bypassed: false },
];

export interface FxPreset {
  id: string;
  name: string;
  chain: FxModuleType[];
  params: Partial<DspParams>;
}

export const VOICE_PRESETS: FxPreset[] = [
  {
    id: 'reset',
    name: 'Bypass',
    chain: ['pitch', 'formant', 'filter', 'drive', 'dynamics', 'space'],
    params: { ...DEFAULT_DSP_PARAMS },
  },
  {
    id: 'titan',
    name: 'Sub Titan',
    chain: ['pitch', 'formant', 'filter', 'eq', 'drive', 'dynamics', 'chorus', 'space'],
    params: {
      pitchSemitones: -5.5,
      detuneCents: -10,
      speed: 0.92,
      subOctaveMix: 55,
      formantShift: -55,
      lowpassHz: 9500,
      highpassHz: 30,
      spectralTiltDb: -4,
      gainPercent: 130,
      transientPunch: 35,
      compPercent: 65,
      bassDb: 10,
      midDb: -2,
      trebleDb: 3,
      drivePercent: 22,
      haasWidth: 45,
      reverbPercent: 32,
      delayPercent: 15,
    },
  },
  {
    id: 'helium',
    name: 'Micro Tract',
    chain: ['pitch', 'formant', 'filter', 'eq', 'dynamics', 'space'],
    params: {
      pitchSemitones: 7.0,
      speed: 1.15,
      vibDepth: 15,
      formantShift: 65,
      breathMix: 15,
      lowpassHz: 18000,
      highpassHz: 180,
      spectralTiltDb: 4,
      gainPercent: 115,
      compPercent: 40,
      bassDb: -8,
      midDb: 4,
      trebleDb: 6,
      reverbPercent: 8,
    },
  },
  {
    id: 'robot',
    name: 'Ring Droid',
    chain: ['pitch', 'formant', 'ringcomb', 'drive', 'eq', 'dynamics', 'space'],
    params: {
      pitchSemitones: -1.5,
      formantShift: -20,
      combFreqHz: 180,
      combMix: 55,
      lowpassHz: 7500,
      highpassHz: 120,
      ringFreqHz: 58,
      ringMix: 78,
      gainPercent: 125,
      compPercent: 75,
      tremDepth: 15,
      tremRateHz: 14.0,
      bassDb: 2,
      midDb: 9,
      trebleDb: 4,
      drivePercent: 30,
      bitDepth: 10,
      reverbPercent: 18,
      delayPercent: 22,
    },
  },
  {
    id: 'radio',
    name: 'Broadcast',
    chain: ['pitch', 'formant', 'filter', 'eq', 'drive', 'dynamics', 'chorus'],
    params: {
      pitchSemitones: -0.5,
      subOctaveMix: 20,
      formantShift: -12,
      lowpassHz: 15000,
      highpassHz: 85,
      spectralTiltDb: 2,
      gainPercent: 130,
      gateDb: -45,
      transientPunch: 50,
      compPercent: 85,
      bassDb: 7,
      midDb: 3,
      trebleDb: 8,
      drivePercent: 12,
      haasWidth: 30,
      reverbPercent: 5,
    },
  },
  {
    id: 'ghost',
    name: 'Tape Ghost',
    chain: ['pitch', 'formant', 'filter', 'ringcomb', 'dynamics', 'chorus', 'space'],
    params: {
      pitchSemitones: -3.0,
      detuneCents: 18,
      speed: 0.78,
      vibDepth: 45,
      vibRateHz: 4.5,
      jitterPercent: 35,
      formantShift: -35,
      breathMix: 65,
      lowpassHz: 6000,
      highpassHz: 140,
      ringFreqHz: 42,
      ringMix: 20,
      gainPercent: 125,
      compPercent: 50,
      tremDepth: 65,
      tremRateHz: 5.5,
      chorusMix: 65,
      haasWidth: 80,
      reverbPercent: 78,
      delayPercent: 55,
    },
  },
  {
    id: 'telephone',
    name: 'Transistor',
    chain: ['filter', 'eq', 'drive', 'dynamics'],
    params: {
      formantShift: 15,
      lowpassHz: 3200,
      highpassHz: 420,
      filterQ: 3.5,
      gainPercent: 140,
      compPercent: 85,
      bassDb: -15,
      midDb: 12,
      trebleDb: -12,
      drivePercent: 48,
      bitDepth: 12,
      reverbPercent: 0,
    },
  },
  {
    id: 'arcade',
    name: '8-Bit Crush',
    chain: ['pitch', 'drive', 'filter', 'dynamics', 'space'],
    params: {
      pitchSemitones: 2.0,
      formantShift: 25,
      lowpassHz: 6500,
      highpassHz: 160,
      gainPercent: 125,
      compPercent: 60,
      wavefoldPercent: 35,
      bitDepth: 4,
      decimateFactor: 7,
      reverbPercent: 5,
      delayTimeMs: 120,
      delayPercent: 30,
    },
  },
  {
    id: 'whisper',
    name: 'Breath Choir',
    chain: ['pitch', 'formant', 'filter', 'chorus', 'space'],
    params: {
      vibDepth: 25,
      jitterPercent: 25,
      formantShift: 18,
      formantQ: 9.5,
      breathMix: 90,
      lowpassHz: 14000,
      highpassHz: 260,
      spectralTiltDb: 7,
      gainPercent: 135,
      compPercent: 65,
      chorusMix: 75,
      haasWidth: 70,
      reverbPercent: 65,
      delayPercent: 35,
    },
  },
  {
    id: 'flange',
    name: 'Comb Vortex',
    chain: ['pitch', 'ringcomb', 'filter', 'chorus', 'space'],
    params: {
      pitchSemitones: -1.0,
      subOctaveMix: 30,
      combFreqHz: 135,
      combMix: 82,
      filterQ: 4.0,
      gainPercent: 120,
      chorusMix: 60,
      haasWidth: 65,
      reverbPercent: 25,
      delayTimeMs: 180,
      delayPercent: 40,
    },
  },
];

export function reorderChain(
  chain: FxRackItem[],
  fromIndex: number,
  toIndex: number
): FxRackItem[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= chain.length ||
    toIndex >= chain.length ||
    fromIndex === toIndex
  ) {
    return chain;
  }
  const next = [...chain];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function addModuleToChain(
  chain: FxRackItem[],
  moduleId: FxModuleType,
  insertIndex?: number
): FxRackItem[] {
  const existingIdx = chain.findIndex((item) => item.id === moduleId);
  if (existingIdx !== -1) {
    if (insertIndex === undefined) return chain;
    const clampedTarget = Math.max(0, Math.min(chain.length - 1, insertIndex));
    return reorderChain(chain, existingIdx, clampedTarget);
  }
  const next = [...chain];
  const item: FxRackItem = { id: moduleId, bypassed: false };
  if (insertIndex === undefined || insertIndex >= next.length) {
    next.push(item);
  } else {
    next.splice(Math.max(0, insertIndex), 0, item);
  }
  return next;
}

export function removeModuleFromChain(
  chain: FxRackItem[],
  moduleId: FxModuleType
): FxRackItem[] {
  return chain.filter((item) => item.id !== moduleId);
}

export function toggleModuleBypass(
  chain: FxRackItem[],
  moduleId: FxModuleType
): FxRackItem[] {
  return chain.map((item) =>
    item.id === moduleId ? { ...item, bypassed: !item.bypassed } : item
  );
}
