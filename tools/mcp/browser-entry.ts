import { renderSfx } from './sfx';
import { renderPresetWav, renderRackWav, type SpatialMotion } from '../../src/dsp/renderRackWav';
import { DEFAULT_DSP_PARAMS, FX_MODULE_CATALOG, VOICE_PRESETS, type DspParams, type FxModuleType } from '../../src/dsp/fxChain';
import { encodeChannelsToWavBytes } from '../../src/dsp/analysis';
import { DEFAULT_SPATIAL_PARAMS } from '../../src/dsp/spatialMath';

interface PreviewRequest {
  wavBase64: string;
  preset: string;
  startSeconds: number;
  endSeconds: number;
  bitDepth: 16 | 24 | 32;
  sampleRate: 44100 | 48000 | 96000;
  channels: 1 | 2;
}

export async function renderPreview(request: PreviewRequest) {
  const preset = VOICE_PRESETS.find((item) => item.id === request.preset);
  if (!preset) throw new Error('Unknown preset. Use a preset ID from the FX Rack.');
  const decoded = await decodeWav(request.wavBase64);
  const sourceRate = decoded.sampleRate;
  const startFrame = Math.round(request.startSeconds * sourceRate);
  const endFrame = boundedEnd(request.endSeconds, decoded);
  if (startFrame < 0 || endFrame > decoded.length || endFrame <= startFrame) {
    throw new Error('Choose a non-empty range inside the source audio.');
  }
  const left = decoded.getChannelData(0);
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
  const samples = new Float32Array(endFrame - startFrame);
  for (let i = 0; i < samples.length; i++) {
    const frame = startFrame + i;
    samples[i] = 0.5 * (left[frame] + right[frame]);
  }
  const { blob, ...info } = await renderPresetWav({ samples, sampleRate: sourceRate }, preset.id, {
    bitDepth: request.bitDepth, sampleRate: request.sampleRate, channels: request.channels,
    includeTail: false, limiter: true, normalize: false,
  });
  return { ...info, wavBase64: await toBase64(blob), presetName: preset.name, sourceRate };
}

async function decodeWav(wavBase64: string, nativeRate = false): Promise<AudioBuffer> {
  const bytes = Uint8Array.from(atob(wavBase64), (c) => c.charCodeAt(0));
  // File import in the UI decodes at the real-time context's sample rate.
  let sourceRate: number | undefined;
  if (nativeRate) {
    const header = new DataView(bytes.buffer);
    for (let pos = 12; pos + 24 <= header.byteLength;) {
      const size = header.getUint32(pos + 4, true);
      if (header.getUint32(pos, false) === 0x666d7420 && size >= 16) {
        sourceRate = header.getUint32(pos + 12, true);
        break;
      }
      pos += 8 + size + (size & 1);
    }
  }
  if (!sourceRate) {
    const device = new AudioContext();
    sourceRate = device.sampleRate;
    await device.close();
  }
  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(2, 1, sourceRate).decodeAudioData(bytes.buffer);
  } catch {
    throw new Error('Chromium could not decode this WAV file.');
  }
  return decoded;
}

function boundedEnd(seconds: number | undefined, decoded: AudioBuffer) {
  if (seconds === undefined) return decoded.length;
  const want = Math.round(seconds * decoded.sampleRate);
  // A decoder can resample an exact EOF to one fewer frame. Keep the tolerance at one source sample.
  return want === decoded.length + 1 ? decoded.length : want;
}

function toBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to encode the WAV.'));
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.readAsDataURL(blob);
  });
}

const styles: Partial<Record<string, { chain: FxModuleType[]; params: Partial<DspParams> }>> = {
  clear: { chain: ['filter', 'eq', 'dynamics'], params: {
    highpassHz: 85, bassDb: -2, midDb: 2, trebleDb: 2, compPercent: 15,
  } },
  warm: { chain: ['filter', 'eq', 'dynamics'], params: {
    highpassHz: 65, bassDb: 3, midDb: -1, trebleDb: -2, compPercent: 15,
  } },
};

interface EditRequest {
  wavBase64: string;
  start?: number;
  end?: number;
  silence?: boolean;
  style?: string;
  chain?: string[];
  knobs?: Record<string, number | boolean>;
  tail?: boolean;
  spatial?: { az?: number; el?: number; distance?: number; room?: number; sweep?: [number, number]; orbit?: number };
}

function getRack(request: EditRequest) {
  const style = request.style;
  const preset = style && style !== 'dry' && (Object.hasOwn(styles, style) ? styles[style] : VOICE_PRESETS.find(p => p.id === style));
  if (style && style !== 'dry' && !preset) throw new Error('Unknown style. Try clear, warm, telephone (gritty radio), or a preset ID.');
  const ids = [...(request.chain ?? (preset ? preset.chain : []))];
  if (request.spatial && !ids.includes('spatial3d')) ids.push('spatial3d');
  if (new Set(ids).size !== ids.length || ids.some(id => !Object.hasOwn(FX_MODULE_CATALOG, id))) {
    throw new Error('Use unique FX Rack module IDs in chain.');
  }
  const chain = ids as FxModuleType[];
  const controls = new Map(chain.flatMap(id => FX_MODULE_CATALOG[id].controls.map(control => [control.key, control] as const)));
  const safe: Partial<DspParams> = {};
  for (const [key, value] of Object.entries(request.knobs ?? {})) {
    if (key === 'reverse' && chain.includes('pitch') && typeof value === 'boolean') {
      safe.reverse = value;
      continue;
    }
    const knob = controls.get(key as keyof DspParams);
    if (!knob || typeof value !== 'number' || !Number.isFinite(value) || value < knob.min || value > knob.max) {
      throw new Error(knob ? key + ' must be between ' + knob.min + ' and ' + knob.max + '.' : 'Unknown knob for the active chain: ' + key);
    }
    Object.assign(safe, { [key]: value });
  }
  return { chain, params: { ...DEFAULT_DSP_PARAMS, ...(preset ? preset.params : {}), ...safe } };
}

function trimQuietEdges(decoded: AudioBuffer, start: number, end: number) {
  const size = Math.max(1, Math.round(decoded.sampleRate * 0.02));
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, channel) => decoded.getChannelData(channel));
  // 20 ms RMS blocks, -45 dBFS threshold, and 60 ms padding. Interior pauses are untouched.
  const thresholdSquared = 10 ** (-45 / 10);
  let first = -1;
  let last = -1;
  for (let i = start; i < end; i += size) {
    const to = Math.min(i + size, end);
    if (channels.some(samples => {
      let energy = 0;
      for (let frame = i; frame < to; frame++) energy += samples[frame] ** 2;
      return energy / (to - i) >= thresholdSquared;
    })) {
      if (first < 0) first = i;
      last = to;
    }
  }
  if (first < 0) throw new Error('No audio above the silence threshold in this range.');
  return [Math.max(start, first - 3 * size), Math.min(end, last + 3 * size)] as const;
}

export async function editAudio(request: EditRequest) {
  const { chain, params } = getRack(request);
  const position = request.spatial;
  if (position?.sweep && position.orbit !== undefined) throw new Error('Choose either a sweep or an orbit.');
  if (position?.sweep && position.az !== undefined) throw new Error('A sweep already sets the starting and ending angles.');
  const spatialMotion: SpatialMotion | undefined = position?.sweep
    ? { sweep: position.sweep }
    : position?.orbit ? { orbitHz: position.orbit } : undefined;
  const decoded = await decodeWav(request.wavBase64, !chain.length);
  const sr = decoded.sampleRate;
  let start = Math.round((request.start ?? 0) * sr);
  let end = boundedEnd(request.end, decoded);
  if (start < 0 || end > decoded.length || end <= start) throw new Error('Choose a non-empty range inside the source WAV.');
  if (request.silence) [start, end] = trimQuietEdges(decoded, start, end);
  const sourceSeconds = (end - start) / sr;
  const speed = chain.includes('pitch') ? params.speed : 1;
  if (sourceSeconds / speed + (request.tail ? 2.4 : 0) > 120.01) {
    throw new Error('This render would exceed two minutes. Use a shorter range or a faster speed.');
  }
  const range = [Math.round(start / sr * 1000) / 1000, Math.round(end / sr * 1000) / 1000];
  const left = decoded.getChannelData(0).subarray(start, end);
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1).subarray(start, end) : left;
  if (!chain.length) {
    // A dry cut keeps stereo and bypasses all rack processing and mastering.
    const channels = decoded.numberOfChannels > 1 ? [left, right] : [left];
    const bytes = encodeChannelsToWavBytes(channels, sr, { bitDepth: 32, dither: false });
    return {
      wavBase64: await toBase64(new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' })),
      seconds: channels[0].length / sr, range,
    };
  }
  if (end - start < 1024) throw new Error('Use at least 1024 source samples when applying rack effects.');
  const samples = Float32Array.from(left, (value, i) => 0.5 * (value + right[i]));
  const rendered = await renderRackWav({
    samples, sampleRate: sr, params, chain: chain.map(id => ({ id, bypassed: false })),
    spatial: {
      ...DEFAULT_SPATIAL_PARAMS, enabled: chain.includes('spatial3d'),
      azimuthDeg: position?.az ?? DEFAULT_SPATIAL_PARAMS.azimuthDeg,
      elevationDeg: position?.el ?? DEFAULT_SPATIAL_PARAMS.elevationDeg,
      distanceM: position?.distance ?? DEFAULT_SPATIAL_PARAMS.distanceM,
      roomReflectPct: position?.room ?? DEFAULT_SPATIAL_PARAMS.roomReflectPct,
    },
    spatialMotion,
  }, { bitDepth: 32, sampleRate: 48000, channels: 2, limiter: true, includeTail: request.tail ?? false });
  return { wavBase64: await toBase64(rendered.blob), seconds: rendered.durationSec, range };
}

export async function createSfx(request: Parameters<typeof renderSfx>[0]) {
  const { blob, ...details } = await renderSfx(request);
  return { ...details, wavBase64: await toBase64(blob) };
}
