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
    assert.deepEqual((await client.listTools()).tools.map(t => t.name), ['render_preview']);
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
