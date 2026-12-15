import { renderPresetWav } from '../../src/dsp/renderRackWav';
import { VOICE_PRESETS } from '../../src/dsp/fxChain';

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
  const bytes = Uint8Array.from(atob(request.wavBase64), (c) => c.charCodeAt(0));
  // File import in the UI decodes at the real-time context's sample rate.
  const device = new AudioContext();
  const sourceRate = device.sampleRate;
  await device.close();
  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(2, 1, sourceRate).decodeAudioData(bytes.buffer);
  } catch {
    throw new Error('Chromium could not decode this WAV file.');
  }
  const startFrame = Math.round(request.startSeconds * sourceRate);
  const endFrame = Math.round(request.endSeconds * sourceRate);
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
  const wavBase64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to encode the preview WAV.'));
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
    reader.readAsDataURL(blob);
  });
  return { ...info, wavBase64, presetName: preset.name, sourceRate };
}
