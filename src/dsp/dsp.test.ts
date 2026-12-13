import test from 'node:test';
import assert from 'node:assert/strict';

import {
  applyTruePeakLimiter,
  computeForensicReport,
  detectPitchFromFrame,
  encodeChannelsToWavBytes,
  freqToNoteAndCents,
  resampleAudioChannel,
} from './analysis';
import {
  constantPowerPan,
  createClipFromAsset,
  createDemoMultiTrackAssets,
  createTrack,
  DEFAULT_MIXER_MASTER,
  getAudibleTrackIds,
  renderMixerOffline,
  splitClipAtTime,
} from './mixerMath';
import {
  buildAudioWorkletRecorderSource,
  classifyMicError,
  formatRecordingClock,
  processRecordedTake,
} from './recordingUtils';
import {
  cropSamples,
  granularTimeStretch,
  normalizeSamples,
  reverseSamples,
  spliceSegment,
  synthesizeVoicePhrase,
} from './bufferOps';
import {
  computeFourierSeries,
  evaluateMathExpression,
  reconstructFromHarmonics,
} from './fourier';
import {
  addModuleToChain,
  DEFAULT_ACTIVE_CHAIN,
  removeModuleFromChain,
  reorderChain,
  toggleModuleBypass,
} from './fxChain';
import {
  compileSynthGraph,
  evaluateSynthGraphBlock,
  instantiatePatch,
  NodeDspState,
  validatePortConnection,
} from './modularCompiler';
import { computeBinauralPhysics, DEFAULT_SPATIAL_PARAMS } from './spatialMath';

test('pitch detection and musical note conversion', () => {
  const a4 = freqToNoteAndCents(440);
  assert.equal(a4.note, 'A4');
  assert.equal(a4.cents, 0);

  const sr = 48000;
  const n = 2048;
  const sine220 = new Float32Array(n);
  const sine440 = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sine220[i] = Math.sin((2 * Math.PI * 220 * i) / sr) * 0.8;
    sine440[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.8;
  }

  const f220 = detectPitchFromFrame(sine220, sr);
  const f440 = detectPitchFromFrame(sine440, sr);
  assert.ok(f220 !== null && Math.abs(f220 - 220) < 2.5, `Expected ~220Hz, got ${f220}`);
  assert.ok(f440 !== null && Math.abs(f440 - 440) < 3.5, `Expected ~440Hz, got ${f440}`);
});

test('WAV encoder writes valid RIFF/WAVE header and exact byte length', () => {
  const chL = new Float32Array(1000).fill(0.25);
  const chR = new Float32Array(1000).fill(-0.25);
  const bytes = encodeChannelsToWavBytes([chL, chR], 48000);

  assert.equal(bytes.length, 44 + 1000 * 2 * 2);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const format = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  assert.equal(magic, 'RIFF');
  assert.equal(format, 'WAVE');
});

test('buffer synthesis, splicing, crop, reverse, normalize, and granular time stretch', () => {
  const voice = synthesizeVoicePhrase(48000);
  assert.equal(voice.length, 48000 * 4);

  const cropped = cropSamples(voice, 1000, 5000);
  assert.equal(cropped.length, 4000);

  const rev = reverseSamples(new Float32Array([1, 2, 3, 4]));
  assert.deepEqual(Array.from(rev), [4, 3, 2, 1]);

  const norm = normalizeSamples(new Float32Array([0.1, -0.25, 0.05]), 0.8);
  assert.ok(Math.abs(Math.abs(norm[1]) - 0.8) < 1e-5);

  const spliced = spliceSegment(new Float32Array(1000).fill(0.5), 200, 400, new Float32Array(100));
  assert.equal(spliced.data.length, 900);

  const stretched = granularTimeStretch(cropped, 1.5);
  assert.equal(stretched.length, 6000);

  const forensic = computeForensicReport(voice, 48000, 'Synth', 'Synth', 'PCM');
  assert.ok(forensic.report.pitchAndCadence.medianF0Hz !== null);
  assert.ok(forensic.report.formantsAndSpectrum.f1Hz >= 240);
});

test('Fourier series recovers exact harmonics and safe math evaluator blocks unsafe input', () => {
  const N = 256;
  const wave = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const w = (2 * Math.PI * k) / N;
    wave[k] = Math.sin(w) + 0.5 * Math.sin(3 * w);
  }
  const decomp = computeFourierSeries(wave, 12);
  assert.ok(Math.abs(decomp.ampC[1] - 1.0) < 0.01);
  assert.ok(Math.abs(decomp.ampC[3] - 0.5) < 0.01);
  assert.ok(decomp.ampC[2] < 0.01);

  const recon = reconstructFromHarmonics(decomp.dc, decomp.ampC, decomp.phasePhi, 12, wave, N);
  assert.ok(recon.fitPct > 99.5, `Expected >99.5% fit, got ${recon.fitPct}`);

  const evalWave = evaluateMathExpression('sin(w) + 0.5*sin(3*w)', N);
  assert.ok(evalWave !== null && evalWave.length === N);
  assert.equal(evaluateMathExpression('window.alert(1)', N), null);
});

test('3D binaural physics calculates Woodworth ITD, cranial shadow, and ILD correctly', () => {
  const center = computeBinauralPhysics({ ...DEFAULT_SPATIAL_PARAMS, azimuthDeg: 0, headYawDeg: 0 });
  assert.equal(center.itdMicroSec, 0);
  assert.ok(Math.abs(center.ildDb) < 0.05);

  const right = computeBinauralPhysics({ ...DEFAULT_SPATIAL_PARAMS, azimuthDeg: 90, headYawDeg: 0 });
  assert.ok(right.delaySecL > right.delaySecR, 'Left ear should receive signal later when source is at +90°');
  assert.ok(right.gainR > right.gainL, 'Right ear should be louder than left ear');
  assert.ok(right.shadowHzL < right.shadowHzR, 'Left ear should experience head shadow LPF');
  assert.ok(right.itdMicroSec > 500, `Expected ITD > 500µs at +90°, got ${right.itdMicroSec}`);
});

test('modular synth port validator, DAG topological compiler, and DSP block evaluation', () => {
  assert.equal(validatePortConnection('AUDIO', 'AUDIO').valid, true);
  assert.equal(validatePortConnection('CV', 'CONTROL').valid, true);
  assert.equal(validatePortConnection('AUDIO', 'GATE').valid, false);

  const { nodes, connections } = instantiatePatch('basic_synth');
  const compiled = compileSynthGraph(nodes, connections);
  assert.equal(compiled.valid, true);
  assert.equal(compiled.plan.length, nodes.length);

  // Cycle detection test
  const cyclic = compileSynthGraph(nodes, [
    ...connections,
    { id: 'cycle', srcNode: 'out_1', srcPort: 'audio', dstNode: 'osc_1', dstPort: 'fm_in', type: 'AUDIO' },
  ]);
  assert.equal(cyclic.valid, false);

  const stateMap = new Map<string, NodeDspState>();
  const block = new Float32Array(512);
  evaluateSynthGraphBlock(compiled.plan, connections, stateMap, block, 48000, {
    manualGate: 1,
    manualTrig: 1,
  });

  let energy = 0;
  for (let i = 0; i < block.length; i++) {
    assert.ok(Number.isFinite(block[i]));
    energy += Math.abs(block[i]);
  }
  assert.ok(energy > 1.0, `Expected audible synth output energy, got ${energy}`);
});

test('FX drag-and-drop chain reordering, addition, removal, and bypass helpers', () => {
  const reordered = reorderChain(DEFAULT_ACTIVE_CHAIN, 0, 3);
  assert.equal(reordered[3].id, DEFAULT_ACTIVE_CHAIN[0].id);

  const added = addModuleToChain(DEFAULT_ACTIVE_CHAIN, 'eq', 1);
  assert.equal(added[1].id, 'eq');
  assert.equal(added.length, DEFAULT_ACTIVE_CHAIN.length + 1);

  const bypassed = toggleModuleBypass(added, 'eq');
  assert.equal(bypassed[1].bypassed, true);

  const removed = removeModuleFromChain(bypassed, 'eq');
  assert.equal(removed.some((m) => m.id === 'eq'), false);
});

test('WAV encoder supports 16-bit, 24-bit PCM, and 32-bit IEEE float headers & lengths', () => {
  const chL = new Float32Array(512).fill(0.4);
  const chR = new Float32Array(512).fill(-0.4);

  const wav16 = encodeChannelsToWavBytes([chL, chR], 44100, { bitDepth: 16 });
  const dv16 = new DataView(wav16.buffer);
  assert.equal(wav16.length, 44 + 512 * 2 * 2);
  assert.equal(dv16.getUint16(20, true), 1); // PCM
  assert.equal(dv16.getUint16(34, true), 16);
  assert.equal(dv16.getUint32(24, true), 44100);

  const wav24 = encodeChannelsToWavBytes([chL, chR], 48000, { bitDepth: 24 });
  const dv24 = new DataView(wav24.buffer);
  assert.equal(wav24.length, 44 + 512 * 2 * 3);
  assert.equal(dv24.getUint16(20, true), 1); // PCM
  assert.equal(dv24.getUint16(34, true), 24);
  assert.equal(dv24.getUint32(24, true), 48000);

  const wav32 = encodeChannelsToWavBytes([chL, chR], 96000, { bitDepth: 32 });
  const dv32 = new DataView(wav32.buffer);
  assert.equal(wav32.length, 44 + 512 * 2 * 4);
  assert.equal(dv32.getUint16(20, true), 3); // IEEE 754 Float
  assert.equal(dv32.getUint16(34, true), 32);
  assert.equal(dv32.getUint32(24, true), 96000);
  assert.ok(Math.abs(dv32.getFloat32(44, true) - 0.4) < 1e-6);
});

test('true-peak brickwall limiter prevents digital clipping and resampler preserves sine pitch', () => {
  const sr = 48000;
  const hotL = new Float32Array(2048);
  const hotR = new Float32Array(2048);
  for (let i = 0; i < hotL.length; i++) {
    hotL[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 1.85;
    hotR[i] = Math.cos((2 * Math.PI * 440 * i) / sr) * 1.65;
  }
  const ceilingDb = -0.3;
  const ceilingLin = Math.pow(10, ceilingDb / 20);
  const limited = applyTruePeakLimiter([hotL, hotR], sr, ceilingDb);
  let maxPeak = 0;
  for (const ch of limited) {
    for (let i = 0; i < ch.length; i++) {
      assert.ok(Number.isFinite(ch[i]));
      const a = Math.abs(ch[i]);
      if (a > maxPeak) maxPeak = a;
    }
  }
  assert.ok(maxPeak <= ceilingLin + 1e-5, `Expected peak <= ${ceilingLin}, got ${maxPeak}`);

  // Resample 44.1kHz 440Hz sine to 48kHz and verify pitch remains 440Hz
  const srcRate = 44100;
  const dstRate = 48000;
  const srcLen = 2205; // 50ms
  const sine44 = new Float32Array(srcLen);
  for (let i = 0; i < srcLen; i++) {
    sine44[i] = Math.sin((2 * Math.PI * 440 * i) / srcRate) * 0.8;
  }
  const resampled = resampleAudioChannel(sine44, srcRate, dstRate);
  assert.equal(resampled.length, Math.round((srcLen * dstRate) / srcRate));
  const f0 = detectPitchFromFrame(resampled.subarray(0, 2048), dstRate);
  assert.ok(f0 !== null && Math.abs(f0 - 440) < 4, `Expected resampled ~440Hz, got ${f0}`);
});

test('multi-track mixer math: pan law, mute/solo precedence, clip splitting, and offline 24-bit mixdown', () => {
  const center = constantPowerPan(0);
  assert.ok(Math.abs(center.left - Math.SQRT1_2) < 1e-4);
  assert.ok(Math.abs(center.right - Math.SQRT1_2) < 1e-4);

  const hardL = constantPowerPan(-1);
  assert.ok(hardL.left > 0.99 && hardL.right < 0.01);

  const demoAssets = createDemoMultiTrackAssets(24000); // fast sample rate for test speed
  assert.equal(demoAssets.length, 4);

  const tracks = demoAssets.map((a, idx) => createTrack(a.name, idx, [createClipFromAsset(a, 0)]));

  // Mute / Solo precedence
  tracks[0].muted = true;
  assert.equal(getAudibleTrackIds(tracks).has(tracks[0].id), false);
  assert.equal(getAudibleTrackIds(tracks).size, 3);

  tracks[1].solo = true;
  const soloAudible = getAudibleTrackIds(tracks);
  assert.equal(soloAudible.size, 1);
  assert.equal(soloAudible.has(tracks[1].id), true);

  // Reset mute/solo for full 4-track mixdown
  tracks[0].muted = false;
  tracks[1].solo = false;

  // Clip split at 1.5s
  const splitPair = splitClipAtTime(tracks[0].clips[0], 1.5);
  assert.ok(splitPair !== null);
  assert.ok(Math.abs(splitPair[0].trimEndSec - 1.5) < 1e-4);
  assert.ok(Math.abs(splitPair[1].startSec - 1.5) < 1e-4);
  assert.ok(Math.abs(splitPair[1].trimStartSec - 1.5) < 1e-4);

  const assetsById = new Map(demoAssets.map((a) => [a.id, a]));
  const mix = renderMixerOffline(tracks, assetsById, DEFAULT_MIXER_MASTER, {
    sampleRate: 48000,
    bitDepth: 24,
    channels: 2,
    limiter: true,
    normalize: false,
  });

  assert.equal(mix.sampleRate, 48000);
  assert.equal(mix.bitDepth, 24);
  assert.equal(mix.channels, 2);
  assert.equal(mix.clippedSamples, 0);
  assert.ok(mix.wavBytes.length > 44);
  assert.equal(String.fromCharCode(mix.wavBytes[0], mix.wavBytes[1], mix.wavBytes[2], mix.wavBytes[3]), 'RIFF');
  assert.ok(Number.isFinite(parseFloat(mix.peakDb)) && parseFloat(mix.peakDb) > -40);
});

test('recording processor removes DC bias, applies anti-click fades, caps noise boost, and preserves stereo', () => {
  const sr = 48000;
  const len = 4800; // 100ms
  const chunkL = new Float32Array(len);
  const chunkR = new Float32Array(len);
  // 220Hz sine on L, 330Hz sine on R with +0.25 DC bias
  for (let i = 0; i < len; i++) {
    chunkL[i] = 0.25 + Math.sin((2 * Math.PI * 220 * i) / sr) * 0.15;
    chunkR[i] = -0.15 + Math.sin((2 * Math.PI * 330 * i) / sr) * 0.12;
  }

  const res = processRecordedTake([chunkL.subarray(0, 2400), chunkL.subarray(2400)], [chunkR.subarray(0, 2400), chunkR.subarray(2400)], sr, {
    autoLevel: true,
    targetPeak: 0.89,
    maxBoostDb: 18,
  });

  assert.equal(res.channels, 2);
  assert.equal(res.isSilent, false);
  assert.equal(res.left.length, len);
  assert.ok(Math.abs(res.left[0]) < 1e-4, 'Leading edge fade should start near 0');
  assert.ok(Math.abs(res.left[len - 1]) < 1e-4, 'Trailing edge fade should end near 0');
  // Check DC offset removed (mean near 0)
  let meanL = 0;
  for (let i = 0; i < len; i++) meanL += res.left[i];
  meanL /= len;
  assert.ok(Math.abs(meanL) < 0.01, `Expected DC offset near 0, got ${meanL}`);
  assert.ok(res.peakLinear >= 0.85 && res.peakLinear <= 0.995, `Expected auto-leveled peak ~0.89, got ${res.peakLinear}`);

  // Verify near-silence is flagged as silent and NOT blasted to full volume
  const quiet = new Float32Array(2048).fill(0.0001);
  const quietRes = processRecordedTake([quiet], null, sr, { autoLevel: true });
  assert.equal(quietRes.isSilent, true);
  assert.ok(quietRes.peakLinear < 0.001);

  // Error classification & clock formatting & AudioWorklet source
  assert.equal(classifyMicError({ name: 'NotAllowedError' }).code, 'permission_denied');
  assert.equal(classifyMicError({ name: 'NotFoundError' }).code, 'no_device');
  assert.equal(classifyMicError({ name: 'NotReadableError' }).code, 'device_busy');
  assert.equal(classifyMicError({ name: 'OverconstrainedError' }).code, 'overconstrained');
  assert.equal(formatRecordingClock(65.4), '01:05.4');
  assert.ok(buildAudioWorkletRecorderSource().includes("registerProcessor('fxagy-mic-recorder'"));
});


