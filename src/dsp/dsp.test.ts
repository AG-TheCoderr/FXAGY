import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeForensicReport,
  detectPitchFromFrame,
  encodeChannelsToWavBytes,
  freqToNoteAndCents,
} from './analysis';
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
