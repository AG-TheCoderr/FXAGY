import { constants } from 'node:fs';
import { lstat, open, realpath, stat, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { z } from 'zod';
import { sfxSchema } from './sfx-schema.mjs';
import { registerStudio } from './studio.mjs';

const MAX_WAV_BYTES = 32 * 1024 * 1024;
const MAX_SECONDS = 30;
const DEADLINE_MS = 45_000;
const here = dirname(fileURLToPath(import.meta.url));

async function configuredDir(name) {
  const raw = process.env[name];
  if (!raw || !isAbsolute(raw)) throw new Error(name + ' must be an absolute path to an existing folder.');
  const dir = await realpath(raw);
  if (!(await stat(dir)).isDirectory()) throw new Error(name + ' must be a folder.');
  return dir;
}

function contains(parent, child) {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
}

// Bound decode work before passing user-selected bytes to Chromium.
function validateWav(buffer) {
  const end = buffer.readUInt32LE(4) + 8;
  if (end > buffer.length || end < 44) throw new Error('The WAV header is incomplete.');
  let format, dataSize;
  for (let pos = 12; pos + 8 <= end;) {
    const type = buffer.toString('ascii', pos, pos + 4);
    const size = buffer.readUInt32LE(pos + 4);
    const from = pos + 8;
    if (from + size > end) throw new Error('The WAV has an incomplete chunk.');
    if (type === 'fmt ' && size >= 16 && !format) {
      const tag = buffer.readUInt16LE(from);
      format = {
        tag: tag === 0xfffe && size >= 40 ? buffer.readUInt32LE(from + 24) : tag,
        channels: buffer.readUInt16LE(from + 2), rate: buffer.readUInt32LE(from + 4),
        block: buffer.readUInt16LE(from + 12), bits: buffer.readUInt16LE(from + 14),
      };
    }
    if (type === 'data' && dataSize === undefined) dataSize = size;
    pos = from + size + (size & 1);
  }
  if (!format || !dataSize || ![1, 2].includes(format.channels) || format.rate < 8000 || format.rate > 192000 ||
      !(format.tag === 1 && [8, 16, 24, 32].includes(format.bits) || format.tag === 3 && format.bits === 32) ||
      format.block !== format.channels * format.bits / 8 || dataSize % format.block) {
    throw new Error('Use a mono or stereo PCM WAV (or 32-bit float WAV).');
  }
  if (dataSize / format.block / format.rate > 120) throw new Error('Use a source WAV no longer than two minutes.');
}

async function readInput(inputDir, file, json = false) {
  const path = join(inputDir, file);
  let handle;
  try {
    const listed = await lstat(path);
    if (!listed.isFile() || listed.nlink !== 1) throw new Error('Use a regular WAV file, not a link.');
    handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const actual = await handle.stat();
    if (!actual.isFile() || actual.dev !== listed.dev || actual.ino !== listed.ino || actual.nlink !== 1) {
      throw new Error('Use a regular WAV file, not a link.');
    }
    if (actual.size < (json ? 2 : 44) || actual.size > (json ? 1024 * 1024 : MAX_WAV_BYTES)) {
      throw new Error(json ? 'Patch JSON must be smaller than 1 MiB.' : 'WAV files must be between 44 bytes and 32 MiB.');
    }
    const buffer = Buffer.alloc(actual.size);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) throw new Error('The file changed during the read. Try again after saving it.');
      offset += bytesRead;
    }
    if (json) { JSON.parse(buffer.toString('utf8')); return buffer; }
    if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
      throw new Error('Input must be a RIFF WAV file.');
    }
    validateWav(buffer);
    return buffer;
  } catch (error) {
    if (error.code) throw new Error('Could not open that file in the configured input folder.');
    throw error;
  } finally {
    await handle?.close();
  }
}

async function launchRenderer() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.FXAGY_CHROMIUM || undefined,
    timeout: 15_000,
    args: ['--autoplay-policy=no-user-gesture-required'],
  }).catch(() => { throw new Error('Could not start Chromium. Run npm run install:browser in tools/mcp.'); });
}

// Share the browser process across takes, never the page or audio state.
async function renderInChromium(browser, bundle, request, operation) {
  let timer;
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  try {
    await context.route('**/*', route => route.abort());
    const page = await context.newPage();
    await page.addScriptTag({ content: bundle });
    return await Promise.race([
      page.evaluate(({ request, operation }) => globalThis.FXAGYPreview[operation](request), { request, operation }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Audio preview timed out. Try a shorter range.')), DEADLINE_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    await context.close();
  }
}

async function writeNewFile(outputDir, bytes, prefix = 'fxagy-preview-', extension = '.wav') {
  if (await realpath(outputDir) !== outputDir) throw new Error('The configured output folder changed.');
  const path = join(outputDir, prefix + randomUUID() + extension);
  const handle = await open(path, 'wx', 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.close();
  } catch (error) {
    await handle.close().catch(() => {});
    await unlink(path).catch(() => {});
    throw error;
  }
  return path;
}

async function main() {
  const inputDir = await configuredDir('FXAGY_INPUT_DIR');
  const outputDir = await configuredDir('FXAGY_OUTPUT_DIR');
  if (contains(inputDir, outputDir) || contains(outputDir, inputDir)) {
    throw new Error('Set separate input and output folders that are not nested.');
  }

  let bundlePromise, renderer;
  let busy = false;
  const server = new McpServer({ name: 'fxagy-local', version: '0.1.0' });
  const compact = process.env.FXAGY_COMPACT === '1';
  const failure = (message) => ({ isError: true, content: [{ type: 'text', text: message }] });
  const basename = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}\.wav$/i);
  const moduleName = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);

  async function renderFile(operation, request, file) {
    if (busy) return failure('FXAGY is already rendering.');
    busy = true;
    try {
      if (file !== undefined) {
        if (await realpath(inputDir) !== inputDir) throw new Error('The configured input folder changed.');
        request = { ...request, wavBase64: (await readInput(inputDir, file)).toString('base64') };
      }
      bundlePromise ??= build({
        entryPoints: [resolve(here, 'browser-entry.ts')], platform: 'browser',
        bundle: true, format: 'iife', globalName: 'FXAGYPreview', write: false, logLevel: 'silent',
      }).then(result => result.outputFiles[0].text).catch(error => { bundlePromise = undefined; throw error; });
      const bundle = await bundlePromise;
      if (!renderer?.isConnected()) renderer = await launchRenderer();
      const { wavBase64, ...details } = await renderInChromium(renderer, bundle, request, operation);
      const bytes = Buffer.from(wavBase64, 'base64');
      if (operation === 'createSfx') {
        validateWav(bytes);
        const wav = await writeNewFile(outputDir, bytes, 'fxagy-sfx-');
        const recipe = await writeNewFile(outputDir, JSON.stringify(details.recipe, null, 2), 'fxagy-recipe-', '.json');
        return { content: [{ type: 'text', text: JSON.stringify({ wav, seconds: details.seconds, recipe }) }] };
      }
      const edit = operation === 'editAudio';
      const outputPath = await writeNewFile(outputDir, bytes, edit ? 'fxagy-edit-' : 'fxagy-preview-');
      if (edit) {
        const result = { wav: outputPath, seconds: Math.round(details.seconds * 1000) / 1000, sourceRange: details.range };
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
      const result = { outputPath, sourceFile: file, startSeconds: request.startSeconds, endSeconds: request.endSeconds, ...details };
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    } catch (error) {
      return failure(error instanceof Error ? error.message.replace(/^page.evaluate: Error: /, '').split('\n')[0] : 'Could not render the WAV.');
    } finally {
      busy = false;
    }
  }

  server.registerTool('create_sfx', {
    description: 'Synthesize a new local WAV from silence. Returns wav, seconds and a local recipe path. Reuse the exact file for an approved take.',
    inputSchema: sfxSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, request => renderFile('createSfx', request));

  server.registerTool('edit_audio', {
    description: 'Trim and apply FX to a local WAV in one call. No style or chain = dry trim. Styles: clear, warm, telephone (radio grit), or a rack preset ID. For custom tuning, pass module IDs in chain and exact FXAGY knob values. Use spatial for binaural position, sweep or orbit. Returns a new local WAV path.',
    inputSchema: z.strictObject({
      file: basename,
      start: z.number().finite().min(0).max(120).optional().describe('Start seconds; default 0'),
      end: z.number().finite().positive().max(120).optional().describe('End seconds; default end of source'),
      silence: z.boolean().optional().describe('Trim quiet leading and trailing audio only'),
      style: moduleName.optional(),
      chain: z.array(moduleName).max(10).optional().describe('Ordered module IDs, e.g. filter, eq, dynamics'),
      knobs: z.record(z.string().regex(/^[a-z][A-Za-z0-9]{0,31}$/), z.union([z.number().finite(), z.boolean()])).optional().describe('Overrides like highpassHz, bassDb, or compPercent'),
      tail: z.boolean().optional().describe('Keep delay/reverb tail; default false'),
      spatial: z.strictObject({
        az: z.number().min(-180).max(180).optional().describe('Azimuth degrees: negative left, positive right'),
        el: z.number().min(-85).max(85).optional(),
        distance: z.number().min(0.25).max(10).optional().describe('Distance in meters'),
        room: z.number().min(0).max(100).optional().describe('Room reflection percent'),
        sweep: z.tuple([z.number().min(-180).max(180), z.number().min(-180).max(180)]).optional().describe('Start/end degrees over the edited audio'),
        orbit: z.number().min(-1.5).max(1.5).optional().describe('Signed revolutions per second; alternative to sweep'),
      }).optional(),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ file, ...request }) => {
    if (request.end !== undefined && request.end <= (request.start ?? 0)) return failure('End must be after start.');
    return renderFile('editAudio', request, file);
  });

  if (!compact) server.registerTool('render_preview', {
    title: 'Render an FXAGY WAV preview',
    description: 'Apply a named FX Rack preset to part of a local WAV. Supply the filename only from the approved input folder. Examples: telephone (Transistor), radio (Broadcast), titan (Sub Titan), reset (Bypass). Writes a new WAV in the output folder and returns its path. No uploads.',
    inputSchema: z.strictObject({
      file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}\.wav$/i).describe('WAV filename, not a path'),
      preset: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).default('telephone'),
      startSeconds: z.number().finite().nonnegative().default(0),
      endSeconds: z.number().finite().positive(),
      sampleRate: z.union([z.literal(44100), z.literal(48000), z.literal(96000)]).default(48000),
      bitDepth: z.union([z.literal(16), z.literal(24), z.literal(32)]).default(32),
      channels: z.union([z.literal(1), z.literal(2)]).default(2),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ file, ...request }) => {
    if (request.endSeconds <= request.startSeconds || request.endSeconds - request.startSeconds > MAX_SECONDS) {
      return failure('Choose a range longer than zero and no longer than 30 seconds.');
    }
    return renderFile('renderPreview', request, file);
  });

  const closeStudio = compact ? null : registerStudio(server, {
    readStudioInput: async (file, json) => {
      if (await realpath(inputDir) !== inputDir) throw new Error('The configured input folder changed.');
      return readInput(inputDir, file, json);
    },
    writeStudioOutput: async (path, extension) => {
      const info = await stat(path);
      if (!info.isFile() || info.size > 128 * 1024 * 1024) throw new Error('Studio download exceeds 128 MiB.');
      const handle = await open(path, 'r');
      try { return await writeNewFile(outputDir, await handle.readFile(), 'fxagy-studio-', extension); }
      finally { await handle.close(); }
    },
  });
  server.server.onclose = () => {
    void closeStudio?.().catch(() => {});
    void renderer?.close().catch(() => {});
  };
  process.stdin.once('end', () => { void server.close(); });
  await server.connect(new StdioServerTransport());
}

main().catch(error => {
  console.error('FXAGY MCP:', error.message);
  process.exitCode = 1;
});
