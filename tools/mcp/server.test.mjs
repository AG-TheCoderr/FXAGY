import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// A deterministic, speech-like harmonic fixture; no microphone or external files.
function wav(seconds, rate = 44100) {
  const count = rate * seconds;
  const bytes = Buffer.alloc(44 + count * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) {
    const t = i / rate;
    const sample = (0.6 + 0.4 * Math.sin(9 * t)) * (0.12 * Math.sin(1382.3 * t) + 0.08 * Math.sin(2764.6 * t));
    bytes.writeInt16LE(Math.round(sample * 32767), 44 + 2 * i);
  }
  return bytes;
}

test('stdio client renders seconds 2–12 and cannot escape the approved input folder', { timeout: 90000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'fxagy-mcp-'));
  const input = join(root, 'in'), output = join(root, 'out');
  let client;
  try {
    await Promise.all([mkdir(input), mkdir(output)]);
    const original = wav(14);
    await writeFile(join(input, 'voice.wav'), original);
    await writeFile(join(root, 'outside.wav'), original);
    await writeFile(join(input, 'invalid.wav'), Buffer.alloc(50));
    if (process.platform !== 'win32') await symlink(join(root, 'outside.wav'), join(input, 'linked.wav'));

    const transport = new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('server.mjs', import.meta.url))],
      env: {
        FXAGY_INPUT_DIR: input, FXAGY_OUTPUT_DIR: output,
        ...(process.env.FXAGY_CHROMIUM ? { FXAGY_CHROMIUM: process.env.FXAGY_CHROMIUM } : {}),
      },
      stderr: 'inherit',
    });
    client = new Client({ name: 'fxagy-integration-test', version: '1' });
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), ['edit_audio', 'render_preview', 'studio_inspect', 'studio_action', 'studio_import', 'studio_export']);
    const args = { file: 'voice.wav', preset: 'telephone', startSeconds: 2, endSeconds: 12 };
    const call = (overrides = {}) => client.callTool({ name: 'render_preview', arguments: { ...args, ...overrides } });
    for (const invalid of [
      { file: '../outside.wav' }, { file: join(root, 'outside.wav') }, { file: 'missing.wav' },
      { file: 'invalid.wav' }, { endSeconds: 1 }, { endSeconds: 33 },
      ...(process.platform === 'win32' ? [] : [{ file: 'linked.wav' }]),
    ]) {
      assert((await call(invalid)).isError, JSON.stringify(invalid));
    }
    assert.equal((await readdir(output)).length, 0);
    const render = await call();
    assert(!render.isError, JSON.stringify(render.content));
    const result = render.structuredContent;
    assert.equal(result.presetName, 'Transistor');
    assert.equal(result.durationSec, 10);
    assert.equal(result.sampleRate, 48000);
    assert.equal(result.channels, 2);
    assert.equal(result.bitDepth, 32);
    const files = await readdir(output);
    assert.equal(files.length, 1);
    assert.equal(result.outputPath, join(await import('node:fs/promises').then(m => m.realpath(output)), files[0]));
    const bytes = await readFile(result.outputPath);
    assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    assert.equal(bytes.readUInt16LE(20), 3); // IEEE float PCM
    assert.equal(bytes.readUInt16LE(22), 2);
    assert.equal(bytes.readUInt32LE(24), 48000);
    assert.equal(bytes.readUInt32LE(40), 10 * 48000 * 2 * 4);
    assert(Math.abs(bytes.readFloatLE(44 + 4800 * 8)) > 0.0001, 'render is not silent');
    assert.deepEqual(await readFile(join(input, 'voice.wav')), original);
  } finally {
    await client?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('MCP controls operate six FXAGY workspaces, import audio, and save the real UI export', {
  skip: process.env.FXAGY_TEST_STUDIO !== '1', timeout: 90000,
}, async () => {
  const root = await mkdtemp(join(tmpdir(), 'fxagy-studio-'));
  const input = join(root, 'in'), output = join(root, 'out');
  let client;
  try {
    await Promise.all([mkdir(input), mkdir(output)]);
    const original = wav(2);
    await writeFile(join(input, 'voice.wav'), original);
    client = new Client({ name: 'fxagy-studio-acceptance', version: '1' });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('server.mjs', import.meta.url))],
      env: { FXAGY_INPUT_DIR: input, FXAGY_OUTPUT_DIR: output,
        ...(process.env.FXAGY_CHROMIUM ? { FXAGY_CHROMIUM: process.env.FXAGY_CHROMIUM } : {}),
        ...(process.env.FXAGY_STUDIO_DIST ? { FXAGY_STUDIO_DIST: process.env.FXAGY_STUDIO_DIST } : {}),
      }, stderr: 'inherit',
    }));
    const call = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      assert(!result.isError, JSON.stringify(result.content));
      return result;
    };
    const inspect = async () => (await call('studio_inspect')).structuredContent;
    const act = async (action) => (await call('studio_action', { action })).structuredContent;
    const click = (c) => act({ kind: 'click', id: c.id });
    const find = (s, name, kind = null) => {
      const target = s.controls.find(c => c.name === name && (!kind || c.type === kind || c.role === kind));
      assert(target, 'No control: ' + name + ' in ' + s.selectedWorkspace);
      return target;
    };
    let s = await inspect();
    assert.equal(s.selectedWorkspace, 'FX Rack');
    for (const workspace of ['Mixer', 'Splicer', 'Spatial 3D', 'Modular', 'Lab', 'FX Rack']) {
      s = await click(find(s, workspace, 'tab'));
      assert.equal(s.selectedWorkspace, workspace);
      assert(s.controls.length > 6);
    }
    const chooser = s.controls.find(c => c.type === 'file' && c.accept.includes('audio'));
    await call('studio_import', { id: chooser.id, file: 'voice.wav' });
    for (let i = 0; i < 12; i++) {
      s = await inspect();
      if (!find(s, 'Export WAV', 'button').disabled) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    s = await click(find(s, 'Transistor', 'button'));
    assert.equal(s.selectedWorkspace, 'FX Rack');
    s = await click(find(s, 'Select Filter & Tilt', 'button'));
    for (let i = 0; i < 12 && !s.controls.some(c => c.name === 'LPF' && c.type === 'range'); i++) {
      await new Promise(resolve => setTimeout(resolve, 80));
      s = await inspect();
    }
    const lowpass = find(s, 'LPF', 'range');
    assert.equal(lowpass.value, '3200');
    s = await act({ kind: 'set', id: lowpass.id, value: 2600 });
    assert(s.controls.some(c => c.type === 'button' && c.text === '2.6 kHz'), 'React should show the tuned LPF');
    const xy = find(s, 'Pitch and Formant XY Pad', 'slider');
    const [x, y, w, h] = xy.rect;
    s = await act({ kind: 'drag', from: { x: x + w * .49, y: y + h * .5 }, to: { x: x + w * .69, y: y + h * .48 } });
    assert.notEqual(find(s, 'Pitch and Formant XY Pad', 'slider').value, xy.value);
    assert.equal(find(s, 'LPF', 'range').value, '2600');

    const visual = await call('studio_inspect', { screenshot: true });
    assert(visual.content.some(item => item.type === 'image' && item.data.length > 1000));
    s = await click(find(visual.structuredContent, 'Export WAV', 'button'));
    const field = s.controls.find(c => c.name === 'File Name' && c.type === 'text');
    assert(field);
    s = await act({ kind: 'set', id: field.id, value: 'studio-test' });
    assert.equal(s.controls.find(c => c.name === 'File Name' && c.type === 'text').value, 'studio-test');
    const render = s.controls.find(c => /^Render & Download /.test(c.name));
    assert(render);
    const result = (await call('studio_export', { id: render.id })).structuredContent;
    assert.equal(result.filename, 'studio-test.wav');
    assert.equal((await readFile(result.outputPath)).toString('ascii', 0, 4), 'RIFF');
    assert.deepEqual(await readFile(join(input, 'voice.wav')), original);
  } finally {
    await client?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('compact mode uses one tool for clean trims, silence trim, and custom effects', { timeout: 90000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'fxagy-compact-'));
  const input = join(root, 'in'), output = join(root, 'out');
  let client;
  try {
    await Promise.all([mkdir(input), mkdir(output)]);
    const source = wav(5, 48000);
    for (const [start, end] of [[0, 1], [2, 3], [4, 5]]) source.fill(0, 44 + 96000 * start, 44 + 96000 * end);
    await writeFile(join(input, 'voice.wav'), source);
    client = new Client({ name: 'fxagy-compact-test', version: '1' });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('server.mjs', import.meta.url))],
      env: { FXAGY_INPUT_DIR: input, FXAGY_OUTPUT_DIR: output, FXAGY_COMPACT: '1',
        ...(process.env.FXAGY_CHROMIUM ? { FXAGY_CHROMIUM: process.env.FXAGY_CHROMIUM } : {}),
      }, stderr: 'inherit',
    }));
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(t => t.name), ['edit_audio']);
    console.log('Compact tool catalog: ' + JSON.stringify(tools).length + ' JSON characters');
    const call = (options = {}) => client.callTool({ name: 'edit_audio', arguments: { file: 'voice.wav', ...options } });
    assert((await call({ style: 'warm', knobs: { bassDb: 1000 } })).isError);
    assert((await call({ end: 5.02 })).isError);
    assert.equal((await readdir(output)).length, 0);
    async function render(options) {
      const r = await call(options);
      assert(!r.isError, JSON.stringify(r.content));
      assert.equal(r.content.length, 1);
      const result = JSON.parse(r.content[0].text);
      const bytes = await readFile(result.wav);
      assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
      assert.equal(bytes.readUInt32LE(24), 48000);
      return { result, bytes };
    }
    const full = await render({ end: 5, style: 'telephone' });
    assert.equal(full.result.seconds, 5);
    const dry = await render({ start: 1, end: 4 });
    assert.equal(dry.result.seconds, 3);
    assert.equal(dry.bytes.readUInt16LE(22), 1);
    for (const i of [0, 51, 1000, 47999, 48000, 50011, 143999]) {
      const expected = source.readInt16LE(44 + (48000 + i) * 2) / 32768;
      assert(Math.abs(dry.bytes.readFloatLE(44 + i * 4) - expected) <= 1 / 32768);
    }
    const wet = await render({ start: 1, end: 4, style: 'warm', knobs: { bassDb: 4, compPercent: 20 } });
    assert.equal(wet.result.seconds, 3);
    assert.equal(wet.bytes.readUInt16LE(22), 2);
    const plainWet = await render({ start: 1, end: 4, style: 'warm' });
    assert.notDeepEqual(wet.bytes, plainWet.bytes, 'knob changes must reach the renderer');
    const auto = await render({ silence: true, style: 'telephone' });
    assert(auto.result.sourceRange[0] > 0.85 && auto.result.sourceRange[0] < 1);
    assert(auto.result.sourceRange[1] > 4 && auto.result.sourceRange[1] < 4.2);
    assert(auto.result.seconds > 3 && auto.result.seconds < 3.3);
    assert.deepEqual(await readFile(join(input, 'voice.wav')), source);
    assert((await call({ spatial: { az: 10, sweep: [-70, 70] } })).isError);
    assert((await call({ spatial: { sweep: [-70, 70], orbit: .5 } })).isError);
    const tone = wav(3);
    await writeFile(join(input, 'tone.wav'), tone);
    const ratio = (bytes, from, to) => {
      const total = [0, 0];
      for (let frame = Math.floor(from * 48000); frame < Math.floor(to * 48000); frame++) {
        for (let ch = 0; ch < 2; ch++) total[ch] += bytes.readFloatLE(44 + frame * 8 + ch * 4) ** 2;
      }
      return 10 * Math.log10(total[0] / total[1]);
    };
    const parked = await render({ file: 'tone.wav', end: 2, spatial: { az: -70, distance: 1.5, room: 0 } });
    const moving = await render({ file: 'tone.wav', end: 2, spatial: { sweep: [-70, 70], distance: 1.5, room: 0 } });
    const orbit = await render({ file: 'tone.wav', end: 2, spatial: { az: 0, orbit: 1, distance: 1.5, room: 0 } });
    assert.equal(moving.bytes.readUInt16LE(22), 2);
    assert.equal(moving.result.seconds, 2);
    assert(ratio(parked.bytes, 0.3, 0.5) > 3 && ratio(parked.bytes, 1.5, 1.7) > 3);
    const sweepDb = [ratio(moving.bytes, .15, .35), ratio(moving.bytes, 1.65, 1.85)];
    assert(sweepDb[0] > 3 && sweepDb[1] < -3, 'The same stereo WAV must move from the left ear to the right');
    const orbitDb = [ratio(orbit.bytes, .18, .32), ratio(orbit.bytes, .68, .82)];
    assert(orbitDb[0] < -3 && orbitDb[1] > 3, 'A positive orbit must pass the right ear then the left');
    assert.deepEqual(await readFile(join(input, 'tone.wav')), tone);
    console.log({ sweepDb, orbitDb });
    console.log('Compact edit response: ' + JSON.stringify(auto.result).length + ' JSON characters');
  } finally {
    await client?.close();
    await rm(root, { recursive: true, force: true });
  }
});
