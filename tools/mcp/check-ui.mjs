import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export async function assertMcpMatchesUi(fixture, uiWav, duration) {
  const root = await mkdtemp(join(tmpdir(), 'fxagy-mcp-ui-'));
  const input = join(root, 'in'), output = join(root, 'out');
  let client;
  try {
    await Promise.all([mkdir(input), mkdir(output)]);
    await writeFile(join(input, 'fixture-voice.wav'), fixture);
    const transport = new StdioClientTransport({
      command: process.execPath, args: [fileURLToPath(new URL('server.mjs', import.meta.url))],
      env: {
        FXAGY_INPUT_DIR: input, FXAGY_OUTPUT_DIR: output,
        ...(process.env.FXAGY_CHROMIUM ? { FXAGY_CHROMIUM: process.env.FXAGY_CHROMIUM } : {}),
      },
      stderr: 'inherit',
    });
    client = new Client({ name: 'fxagy-ui-parity-test', version: '1' });
    await client.connect(transport);
    const result = await client.callTool({
      name: 'render_preview',
      arguments: { file: 'fixture-voice.wav', preset: 'telephone', startSeconds: 0, endSeconds: duration },
    });
    assert(!result.isError, JSON.stringify(result.content));
    assert(uiWav.equals(await readFile(result.structuredContent.outputPath)), 'MCP WAV must match the real Export button');
    const compactEdit = await client.callTool({
      name: 'edit_audio',
      arguments: { file: 'fixture-voice.wav', style: 'telephone' },
    });
    assert(!compactEdit.isError, JSON.stringify(compactEdit.content));
    assert(uiWav.equals(await readFile(JSON.parse(compactEdit.content[0].text).wav)), 'One-call edit must match the real Export button');
    console.log('Both stdio render tools and the FXAGY Export button produced byte-identical WAVs.');
  } finally {
    await client?.close();
    await rm(root, { recursive: true, force: true });
  }
}
