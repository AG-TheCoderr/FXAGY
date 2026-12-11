import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_ACTIVE_CHAIN, DEFAULT_DSP_PARAMS } from '../dsp/fxChain';
import { DEFAULT_SPATIAL_PARAMS } from '../dsp/spatialMath';
import { parseFlexibleNumber } from './parseValue';
import {
  deserializeStudioSession,
  PersistedStudioSession,
  serializeStudioSession,
} from './studioSession';

test('parseFlexibleNumber handles Postel shorthand inputs and clamps cleanly', () => {
  assert.equal(parseFlexibleNumber('2.4k', 600, 18000, 100), 2400);
  assert.equal(parseFlexibleNumber('440Hz', 20, 2400, 10), 440);
  assert.equal(parseFlexibleNumber('+6 dB', -18, 18, 0.5), 6);
  assert.equal(parseFlexibleNumber('-3.5st', -12, 12, 0.5), -3.5);
  assert.equal(parseFlexibleNumber('75%', 0, 100, 1), 75);
  assert.equal(parseFlexibleNumber('99999', 600, 18000, 100), 18000);
  assert.equal(parseFlexibleNumber('invalid', 0, 100, 1), null);
});

test('studioSession round-trips cleanly and recovers from corrupt input', () => {
  const sample: PersistedStudioSession = {
    version: 1,
    savedAt: 1730000000000,
    darkMode: false,
    activeTab: 'splicer',
    activePresetId: 'robot',
    selectedFxId: 'filter',
    fxChain: [
      { id: 'filter', bypassed: false },
      { id: 'drive', bypassed: true },
    ],
    dspParams: { ...DEFAULT_DSP_PARAMS, lowpassHz: 2400 },
    spatialParams: { ...DEFAULT_SPATIAL_PARAMS, azimuthDeg: 45 },
    snapZeroX: true,
  };

  const json = serializeStudioSession(sample);
  const restored = deserializeStudioSession(json);
  assert.ok(restored !== null);
  assert.equal(restored.darkMode, false);
  assert.equal(restored.activeTab, 'splicer');
  assert.equal(restored.dspParams.lowpassHz, 2400);
  assert.equal(restored.fxChain.length, 2);
  assert.equal(restored.fxChain[1].bypassed, true);

  assert.equal(deserializeStudioSession('{broken json'), null);

  const sanitized = deserializeStudioSession(
    JSON.stringify({ fxChain: [{ id: 'not_a_module', bypassed: false }], activeTab: 'bogus' })
  );
  assert.ok(sanitized !== null);
  assert.equal(sanitized.fxChain.length, DEFAULT_ACTIVE_CHAIN.length);
  assert.equal(sanitized.activeTab, 'rack');
});
