import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const { chromium } = await import(process.env.FXAGY_PLAYWRIGHT_MODULE ?? 'playwright');
const browser = await chromium.launch({
  executablePath: process.env.FXAGY_CHROMIUM,
  args: ['--autoplay-policy=no-user-gesture-required'],
});
const base = process.env.FXAGY_TEST_URL ?? 'http://localhost:3000/';
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
  await page.goto(base);
  const fixture = Buffer.from(await page.evaluate(async () => {
    const root = new URL('.', location.href);
    const { synthesizeVoicePhrase } = await import(new URL('src/dsp/bufferOps.ts', root).href);
    const { encodeChannelsToWavBytes } = await import(new URL('src/dsp/analysis.ts', root).href);
    return Array.from(encodeChannelsToWavBytes([synthesizeVoicePhrase(48000)], 48000, { bitDepth: 16, dither: false }));
  }));
  await page.locator('input[type=file][accept^="audio/"]').first().setInputFiles({
    name: 'fixture-voice.wav', mimeType: 'audio/wav', buffer: fixture,
  });
  await page.getByText('fixture-voice', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: 'Transistor', exact: true }).click();
  await page.getByRole('button', { name: 'Export WAV', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export Studio WAV' });
  await dialog.getByRole('button', { name: '48k', exact: true }).click();
  await dialog.getByRole('button', { name: '32f', exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('confirm-export-wav').click(),
  ]);
  const uiWav = await fs.readFile(await download.path());
  const direct = await page.evaluate(async bytes => {
    const root = new URL('.', location.href);
    const { renderPresetWav } = await import(new URL('src/dsp/renderRackWav.ts', root).href);
    const { studioEngine } = await import(new URL('src/dsp/audioEngine.ts', root).href);
    // Match the device sample rate chosen by the editor's import, then render independently.
    const sr = studioEngine.ctx.sampleRate;
    const decoded = await new OfflineAudioContext(1, 1, sr).decodeAudioData(Uint8Array.from(bytes).buffer);
    const input = { samples: decoded.getChannelData(0), sampleRate: decoded.sampleRate };
    const original = input.samples.slice();
    const options = { bitDepth: 32, sampleRate: 48000, channels: 2 };
    const full = await renderPresetWav(input, 'telephone', options);
    const range = await renderPresetWav(input, 'telephone', {
      ...options, range: { startFrame: Math.round(sr / 10), endFrame: Math.round(sr / 10) + sr },
    });
    let invalidRangeRejected = false;
    let unknownPresetRejected = false;
    try { await renderPresetWav(input, 'telephone', { range: { startFrame: 20, endFrame: 10 } }); }
    catch (error) { invalidRangeRejected = error instanceof RangeError; }
    try { await renderPresetWav(input, 'missing'); }
    catch (error) { unknownPresetRejected = error instanceof RangeError; }
    const chunk = new OfflineAudioContext(2, 1, 48000);
    const audio = await chunk.decodeAudioData(await full.blob.arrayBuffer());
    return {
      wav: Array.from(new Uint8Array(await full.blob.arrayBuffer())),
      rangeDuration: range.durationSec, invalidRangeRejected, unknownPresetRejected,
      sourceUnchanged: original.every((sample, i) => sample === input.samples[i]),
      peak: audio.getChannelData(0).reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0),
      sourceRate: sr, duration: audio.duration, sampleRate: audio.sampleRate, channels: audio.numberOfChannels,
    };
  }, Array.from(fixture));
  console.log({ uiBytes: uiWav.length, directBytes: direct.wav.length, sourceRate: direct.sourceRate });
  assert(uiWav.equals(Buffer.from(direct.wav)), 'Export button and API must produce identical float WAV bytes for the Transistor preset');
  assert.equal(direct.rangeDuration, 1);
  assert(direct.invalidRangeRejected && direct.unknownPresetRejected && direct.sourceUnchanged);
  assert(direct.peak > 0.01 && direct.duration > 1);
  assert.equal(direct.sampleRate, 48000);
  assert.equal(direct.channels, 2);
  assert.deepEqual(errors, []);
  if (process.env.FXAGY_CHECK_MCP === '1') {
    const { assertMcpMatchesUi } = await import('../tools/mcp/check-ui.mjs');
    await assertMcpMatchesUi(fixture, uiWav, direct.duration);
  }
  console.log('UI/API WAV bytes match; 48 kHz stereo, audible preset, 1 s range, source intact, invalid inputs rejected.');
} finally {
  await browser.close();
}
