import type { infer as Infer } from 'zod';
import type { sfxSchema } from './sfx-schema.mjs';
import { normalizeStereoChannels } from '../../src/dsp/analysis';
import { compileSynthGraph, evaluateSynthGraphBlock, type SynthConnection, type SynthNodeInstance } from '../../src/dsp/modularCompiler';
import { createClipFromAsset, createMediaPoolAsset, createTrack, DEFAULT_MIXER_MASTER, renderMixerOffline } from '../../src/dsp/mixerMath';
import { renderRackWav } from '../../src/dsp/renderRackWav';
import { DEFAULT_SPATIAL_PARAMS } from '../../src/dsp/spatialMath';
import type { FxRackItem } from '../../src/dsp/fxChain';

type Request = Infer<typeof sfxSchema>;
type Layer = NonNullable<Request['layers']>[number];
const sampleRate = 48000;
const defaults = { air_whoosh: .34, metallic_impact: .52, ui_click: .075, pickup_chime: .66, custom: .5 };

// Mulberry32. Give each track its own stream so a longer first layer never
// advances the noise in the next one. Keep the room independent of track count.
function stream(seed: number, index: number) {
  let state = seed ^ Math.imul(index + 1, 0x9e3779b9);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function design(request: Request, d: number): Layer[] {
  const { type, brightness: b = .5, weight: w = .5, edge = 0, layers } = request;
  if (request.edge !== undefined && type !== 'air_whoosh') throw new Error('edge applies only to air_whoosh.');
  if (layers && type !== 'custom') throw new Error('Use type custom to specify layers.');
  switch (type) {
    case 'custom':
      if (!layers) throw new Error('Provide at least one custom layer.');
      if (request.brightness !== undefined || request.weight !== undefined) {
        throw new Error('Set filters and gain per custom layer instead of brightness or weight.');
      }
      return layers;
    case 'air_whoosh': {
      const air: Layer[] = [
        { generator: 'pink', highpass: 180 - 120*w, lowpass: 600 + 900*b, attack: d*.46, gainDb: -9 + 9*w },
        { generator: 'noise', highpass: 550 + 950*b, lowpass: 2400 + 5200*b, start: d*.09, length: d*.8, attack: d*.44, gainDb: -6 + 6*b },
      ];
      if (edge) air.push({
        generator: 'metal', hz: 1490 + 740*b, highpass: 1100, lowpass: 6200,
        start: d*.39, length: Math.max(.015, d*.27), attack: Math.min(.04, d*.11), gainDb: -36 + 27*edge,
      });
      return air;
    }
    case 'metallic_impact': {
      const base = 530 - 320*w;
      return [
        { generator: 'noise', length: Math.max(.012, d*.07), highpass: 750, lowpass: 3200 + 4700*b, gainDb: -2 },
        { generator: 'pink', length: Math.max(.012, d*.23), lowpass: 460, gainDb: -12 + 12*w },
        { generator: 'metal', hz: base, lowpass: 3200, gainDb: -4 },
        { generator: 'metal', hz: base*2.76, length: d*.66, highpass: 440, gainDb: -10 + 8*b },
        { generator: 'metal', hz: base*4.23, length: d*.38, highpass: 600, gainDb: -16 + 10*b },
      ];
    }
    case 'ui_click':
      return [
        { generator: 'noise', length: d*.43, highpass: 800, lowpass: 2300 + 5500*b },
        { generator: 'pink', start: .002, lowpass: 900 - 540*w, gainDb: -12 + 10*w },
        { generator: 'sine', hz: 1050 + 950*b, length: d*.35, gainDb: -17 + 6*b },
      ];
    case 'pickup_chime': {
      const root = 523.25 * 2 ** ((.5 - w) / 2);
      const notes: Layer[] = [{ generator: 'noise', length: Math.max(.012, d*.045), highpass: 1300, gainDb: -22 + 9*b }];
      for (const [i, ratio] of [1, 1.5, 2].entries()) {
        const start = d*i*.17;
        notes.push({ generator: 'sine', start, hz: root*ratio, attack: Math.min(.007, d*.08), gainDb: -2*i });
        notes.push({ generator: 'sine', start, hz: root*ratio*2.01, length: d*.34, gainDb: -24 + 12*b - 2*i });
      }
      return notes;
    }
  }
}

function resolveLayer(layer: Layer, duration: number) {
  const { generator, hz, start = 0, length = duration - start, attack = .002,
    gainDb = 0, highpass = 40, lowpass = 7800 } = layer;
  if (start + length > duration + 1e-9 || length < .012 - 1e-9 || attack + .01 > length + 1e-9) {
    throw new Error('Fit each layer inside duration and leave at least 10 ms after attack.');
  }
  if (highpass >= lowpass) throw new Error('highpass must be below lowpass.');
  if ((generator === 'sine' || generator === 'metal') !== (hz !== undefined) || (generator === 'metal' && hz! > 2400)) {
    throw new Error('Specify hz only for sine (50–4000) or metal (50–2400).');
  }
  return { generator, hz, start, length, attack, gainDb, highpass, lowpass };
}

// Build an independent one-shot Modular patch per track. The air filter
// opens into the crest. Metal is broadband excitation of two inharmonic modes.
function synthesize(layer: ReturnType<typeof resolveLayer>, random: () => number, hold: boolean) {
  const { generator, hz, length, attack, highpass, lowpass } = layer;
  const nodes: SynthNodeInstance[] = [];
  const connections: SynthConnection[] = [];
  function add(id: string, type: string, params: Record<string, number>) {
    nodes.push({ id, type, params, x: 0, y: 0, w: 160, muted: false, bypass: false, solo: false });
  }
  function wire(srcNode: string, srcPort: string, dstNode: string, dstPort = 'audio_in') {
    connections.push({ id: String(connections.length), srcNode, srcPort, dstNode, dstPort,
      type: srcPort === 'ctrl' ? 'CONTROL' : 'AUDIO' });
  }

  if (generator === 'sine') add('source', 'sine_osc', { frequency: hz!, amplitude: .1 });
  else add('source', 'noise_gen', { amplitude: .1, colorTilt: generator === 'pink' ? 1 : 0 });
  if (generator === 'metal') {
    add('modes', 'modal_resonator', { frequency: hz!, structure: .64, decay: .86 });
    wire('source', 'audio', 'modes');
  }
  add('env', 'adsr_env', { attack, decay: length - attack, sustain: hold ? .18 : 0, release: .01, loopAuto: 0 });
  add('hp', 'svf_filter', { cutoffHz: highpass, resonance: .08, envModDepth: 0 });
  const depth = generator === 'noise' || generator === 'pink' ? (lowpass - highpass)*.68 : 0;
  add('lp', 'svf_filter', { cutoffHz: lowpass - depth, resonance: .08, envModDepth: depth });
  add('amp', 'vca_amplifier', { baseGain: 0, modAmount: 1 });
  add('out', 'audio_output', { masterGain: 1, limiter: 0 });
  wire(generator === 'metal' ? 'modes' : 'source', 'audio', 'hp');
  wire('hp', 'hp', 'lp');
  wire('env', 'ctrl', 'lp', 'cutoff_mod');
  wire('lp', 'lp', 'amp');
  wire('env', 'ctrl', 'amp', 'gain_mod');
  wire('amp', 'audio', 'out');

  const { plan, valid } = compileSynthGraph(nodes, connections);
  if (!valid) throw new Error('Invalid Modular graph.');
  const samples = new Float32Array(Math.round(length * sampleRate));
  evaluateSynthGraphBlock(plan, connections, new Map(), samples, sampleRate, { manualGate: 1, manualTrig: 1, random });
  return normalizeStereoChannels([samples], -3)[0];
}

export async function renderSfx(request: Request) {
  const { type, duration = defaults[type], seed = 1, sweep, tail = false } = request;
  const layers = design(request, duration).map(layer => resolveLayer(layer, duration));
  // Leave a little excitation for the optional room instead of appending
  // silence after a fully faded source. Earlier transients stay dry-shaped.
  const hold = layers.map(l => tail && Math.abs(l.start + l.length - duration) < 1 / sampleRate);
  const assets = layers.map((layer, index) => createMediaPoolAsset({
    id: String(index), name: layer.generator, origin: 'Modular', sampleRate, channels: 1,
    left: synthesize(layer, stream(seed, index), hold[index]),
  }));
  const tracks = assets.map((asset, index) => {
    const { start, length, gainDb } = layers[index];
    const clip = createClipFromAsset(asset, start, asset.id);
    clip.gainDb = gainDb;
    clip.fadeOutSec = hold[index] ? .005 : length * .35;
    return createTrack(asset.name, index, [clip], asset.id);
  });
  const pool = new Map(assets.map(asset => [asset.id, asset]));
  const mix = renderMixerOffline(tracks, pool, DEFAULT_MIXER_MASTER, { bitDepth: 32, channels: 1, limiter: false });
  // The studio mixer pads short projects to 250 ms. Honor the requested
  // window including intentional gaps, and scale before the rack input clamp.
  const window = new Float32Array(Math.round(duration * sampleRate));
  window.set(mix.left.subarray(0, window.length));
  const [samples] = normalizeStereoChannels([window], -6);
  const chain: FxRackItem[] = [{ id: 'filter', bypassed: false }];
  if (sweep) chain.push({ id: 'spatial3d', bypassed: false });
  if (tail) chain.push({ id: 'space', bypassed: false });
  const rendered = await renderRackWav({
    samples, sampleRate, chain,
    params: { highpassHz: 35, lowpassHz: 16000, filterQ: 0, spectralTiltDb: 0, reverbPercent: 23, delayPercent: 0 },
    reverb: tail ? { seconds: .16, random: stream(seed, -1) } : undefined,
    spatial: { ...DEFAULT_SPATIAL_PARAMS, distanceM: .65, roomReflectPct: 0 },
    spatialMotion: sweep ? { sweep } : undefined,
  }, { bitDepth: 32, channels: 2, normalize: true, limiter: false, includeTail: tail, fadeOutSec: .003 });
  if (rendered.clippedSamples || !(Number(rendered.peakDb) > -60)) throw new Error('Silent or overloaded mix. Check layer settings.');
  return { blob: rendered.blob, seconds: rendered.durationSec, recipe: { request, duration, seed, layers } };
}
