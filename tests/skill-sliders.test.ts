import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DEFAULT_DSP_PARAMS, FX_MODULE_CATALOG } from '../src/dsp/fxChain';
import { SYNTH_NODE_REGISTRY } from '../src/dsp/modularCompiler';

function reference(name: string) {
  return readFileSync(new URL(`../.agents/skills/fxagy-sound-design/references/${name}-sliders.md`, import.meta.url), 'utf8');
}

test('skill maps each rack slider to its module, MCP key, range, step and default', () => {
  const guide = reference('rack');
  for (const { id, name, controls } of Object.values(FX_MODULE_CATALOG)) {
    const section = guide.split(`### ${name} · \`${id}\``)[1]?.split('### ')[0];
    assert(section, `Missing module ${id}`);
    for (const { key, label, min, max, step, defaultVal } of controls) {
      const row = section.split('\n').find(line => line.startsWith(`| ${label} | \`${key}\` |`));
      assert(row, `Missing ${id}.${key} (${label})`);
      const [, , , range, increment, initial, effect] = row.split('|').map(cell => cell.trim());
      assert.equal(range.split(' ')[0], `${min}…${max}`, key);
      assert.equal(increment, String(step), key);
      assert.equal(initial, String(defaultVal), key);
      assert.equal(defaultVal, DEFAULT_DSP_PARAMS[key], key);
      assert(effect, `Missing explanation for ${key}`);
    }
  }
});

test('skill covers the parameters of each Modular node', () => {
  const lines = reference('modular').split('\n');
  for (const { title, params } of Object.values(SYNTH_NODE_REGISTRY)) {
    const row = lines.find(line => line.startsWith(`| ${title} |`));
    assert(row, `Missing node ${title}`);
    for (const key of Object.keys(params)) {
      assert(row.includes('`' + key + '`'), `Missing ${title}.${key}`);
    }
  }
});
