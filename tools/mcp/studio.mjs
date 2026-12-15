import { readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { z } from 'zod';

const origin = 'https://fxagy-mcp.local';
const entry = origin + '/FXAGY/';
const defaultDist = fileURLToPath(new URL('../../dist/', import.meta.url));
const TYPES = Object.freeze({
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2',
  '.wav': 'audio/wav', '.webp': 'image/webp',
});

function inside(root, file) {
  const rel = relative(root, file);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}
function toolResult(value, screenshot) {
  const content = [{ type: 'text', text: JSON.stringify(value) }];
  if (screenshot) content.push({ type: 'image', mimeType: 'image/jpeg', data: screenshot.toString('base64') });
  return { content, structuredContent: value };
}

export function registerStudio(server, { readStudioInput, writeStudioOutput }) {
  let browser, page, snapshotId = 0, busy = false;
  let controlTypes = new Map();
  const close = async () => {
    const active = browser;
    browser = undefined;
    page = undefined;
    controlTypes = new Map();
    await active?.close();
  };

  async function getPage() {
    if (page && !page.isClosed() && page.url() === entry) return page;
    await close();
    let root;
    try { root = await realpath(process.env.FXAGY_STUDIO_DIST || defaultDist); await readFile(resolve(root, 'index.html')); }
    catch { throw new Error('Build FXAGY before using studio tools: VITE_BASE_PATH=/FXAGY/ npm run build (see the setup guide).'); }
    try {
      browser = await chromium.launch({
        headless: true, executablePath: process.env.FXAGY_CHROMIUM || undefined, timeout: 15_000,
        args: ['--autoplay-policy=no-user-gesture-required'],
      });
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true,
        offline: true, serviceWorkers: 'block', permissions: [],
      });
      await context.addInitScript(() => {
        if (navigator.mediaDevices) {
          Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
            value: () => Promise.reject(new DOMException('Use the FXAGY window directly for recording.', 'NotAllowedError')),
          });
          Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: async () => [] });
        }
      });
      await context.route('**/*', async route => {
        try {
          const url = new URL(route.request().url());
          if (url.origin !== origin || route.request().method() !== 'GET') return await route.abort();
          let path = decodeURIComponent(url.pathname).replace(/^\/FXAGY(?=\/|$)/, '').replace(/^\/+/, '');
          path ||= 'index.html';
          if (path.includes('\\') || path.split('/').includes('..')) return await route.abort();
          const file = await realpath(resolve(root, path));
          const type = TYPES[extname(file).toLowerCase()];
          if (!inside(root, file) || !type) return await route.abort();
          await route.fulfill({
            status: 200, contentType: type, path: file,
            headers: { 'X-Content-Type-Options': 'nosniff' },
          });
        } catch {
          await route.abort().catch(() => {});
        }
      });
      page = await context.newPage();
      page.on('popup', popup => { void popup.close().catch(() => {}); });
      page.setDefaultTimeout(4500);
      await page.goto(entry, { waitUntil: 'domcontentloaded', timeout: 15000 });
      await page.getByRole('tablist', { name: 'Studio Workspaces' }).waitFor();
      return page;
    } catch (error) {
      await close().catch(() => {});
      throw new Error('Could not open the isolated FXAGY build. Run the studio build and install Chromium. ' + error.message.split('\n')[0]);
    }
  }

  async function state(tab, screenshot = false) {
    const snapshot = ++snapshotId;
    const result = await tab.evaluate((epoch) => {
      const labels = (node) => {
        const nearest = node.closest('label');
        return (node.getAttribute('aria-label') ||
          (node.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent ?? '').join(' ') ||
          node.title ||
          (node.labels ? Array.from(node.labels, l => l.textContent).join(' ') : '') ||
          nearest?.textContent || node.innerText || node.textContent || node.placeholder ||
          node.getAttribute('data-testid') || node.getAttribute('name') || node.id ||
          (node.matches('canvas') ? 'Canvas' : '')).trim().replace(/\s+/g, ' ').slice(0, 140);
      };
      const picked = [];
      const selector = 'button,summary,input:not([type=hidden]),select,textarea,[contenteditable=true],canvas,[role=slider],[role=button],[role=combobox],[role=checkbox],[role=tab],[role=switch],[role=menuitem],[tabindex="0"]';
      for (const node of document.querySelectorAll(selector)) {
        const style = getComputedStyle(node);
        const box = node.getBoundingClientRect();
        const type = node instanceof HTMLInputElement ? node.type : node.tagName.toLowerCase();
        const file = type === 'file';
        if (!file && (!box.width || !box.height || style.visibility === 'hidden' || style.display === 'none')) continue;
        const id = 'c' + epoch + '-' + (picked.length + 1);
        node.setAttribute('data-fxagy-mcp-control', id);
        const role = node.getAttribute('role') || undefined;
        const disabled = node.matches(':disabled') || node.getAttribute('aria-disabled') === 'true';
        const info = {
          id, type, role, name: labels(node), disabled,
          text: type === 'button' ? (node.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 100) : undefined,
          selected: node.getAttribute('aria-selected') ?? node.getAttribute('aria-pressed') ?? undefined,
          rect: file ? undefined : [box.x, box.y, box.width, box.height].map(Math.round),
        };
        if (node instanceof HTMLInputElement && !file && type !== 'password') {
          info.value = node.value;
          if (type === 'range' || type === 'number') {
            info.min = node.min; info.max = node.max; info.step = node.step;
          }
          if (type === 'checkbox' || type === 'radio') info.checked = node.checked;
        }
        if (role === 'slider' && type !== 'range') info.value = node.getAttribute('aria-valuenow') ?? undefined;
        if (node instanceof HTMLTextAreaElement || node instanceof HTMLSelectElement) info.value = node.value;
        if (node instanceof HTMLSelectElement) {
          info.options = Array.from(node.options, option => ({ value: option.value, label: option.label }));
        }
        if (file) info.accept = node.accept;
        picked.push(info);
      }
      return {
        snapshot: epoch,
        selectedWorkspace: document.querySelector('[role=tab][aria-selected=true]')?.textContent?.trim(),
        viewport: { width: innerWidth, height: innerHeight },
        controls: picked,
        visibleStatus: document.body.innerText.trim().split('\n').filter(Boolean).slice(-14),
      };
    }, snapshot);
    controlTypes = new Map(result.controls.map(c => [c.id, c]));
    return toolResult(result, screenshot ? await tab.screenshot({ type: 'jpeg', quality: 60, timeout: 7000 }) : undefined);
  }

  function handler(fn) {
    return async (...args) => {
      if (busy) return { isError: true, content: [{ type: 'text', text: 'A studio action is already running.' }] };
      busy = true;
      try { return await fn(await getPage(), ...args); }
      catch (error) { return { isError: true, content: [{ type: 'text', text: error.message.split('\n')[0] }] }; }
      finally { busy = false; }
    };
  }

  function control(tab, id) {
    if (!controlTypes.has(id)) throw new Error('Control ID is stale. Inspect the studio or use the latest returned state.');
    const info = controlTypes.get(id);
    if (info.disabled) throw new Error('This control is disabled.');
    return { target: tab.locator('[data-fxagy-mcp-control="' + id + '"]'), info };
  }

  const idSchema = z.string().regex(/^c[0-9]+-[0-9]+$/);
  const point = z.object({ x: z.number().finite().nonnegative(), y: z.number().finite().nonnegative() });
  function checkPoint(tab, p) {
    const v = tab.viewportSize();
    if (!v || p.x >= v.width || p.y >= v.height) throw new Error('Point is outside the studio viewport.');
  }
  server.registerTool('studio_inspect', {
    title: 'Inspect the isolated FXAGY studio',
    description: 'List current controls, values, control IDs and bounds in the FXAGY session. Request a screenshot for canvas, gestures or unlabeled knobs.',
    inputSchema: z.strictObject({ screenshot: z.boolean().default(false) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, handler((tab, { screenshot }) => state(tab, screenshot)));

  const actions = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('click'), id: idSchema }),
    z.strictObject({ kind: z.literal('set'), id: idSchema, value: z.union([z.string().max(1000), z.number().finite(), z.boolean()]) }),
    z.strictObject({ kind: z.literal('point'), at: point, clicks: z.union([z.literal(1), z.literal(2)]).default(1) }),
    z.strictObject({ kind: z.literal('drag'), from: point, to: point }),
    z.strictObject({ kind: z.literal('scroll'), at: point, dx: z.number().min(-1200).max(1200).default(0), dy: z.number().min(-1200).max(1200).default(0) }),
    z.strictObject({ kind: z.literal('key'), key: z.enum(['Escape', 'Enter', 'Space', 'Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Backspace', 'Control+z', 'Control+Shift+z']) }),
  ]);

  server.registerTool('studio_action', {
    title: 'Operate a control in FXAGY',
    description: 'Click a current control ID, set a form value, or make a point, drag, scroll or keyboard gesture in the isolated studio. Use a recent screenshot for visual controls. Use studio_import or studio_export for files.',
    inputSchema: z.strictObject({ action: actions, screenshot: z.boolean().default(false) }),
    annotations: { readOnlyHint: false, openWorldHint: false },
  }, handler(async (tab, { action, screenshot }) => {
    if (action.kind === 'key') await tab.keyboard.press(action.key);
    else if (action.kind === 'point') {
      checkPoint(tab, action.at);
      await tab.mouse.click(action.at.x, action.at.y, { clickCount: action.clicks });
    } else if (action.kind === 'scroll') {
      checkPoint(tab, action.at);
      await tab.mouse.move(action.at.x, action.at.y);
      await tab.mouse.wheel(action.dx, action.dy);
    } else if (action.kind === 'drag') {
      checkPoint(tab, action.from); checkPoint(tab, action.to);
      await tab.mouse.move(action.from.x, action.from.y);
      await tab.mouse.down();
      try { await tab.mouse.move(action.to.x, action.to.y, { steps: 16 }); }
      finally { await tab.mouse.up(); }
    } else {
      const { target, info } = control(tab, action.id);
      if (info.type === 'file' || info.type === 'password') throw new Error('Use studio_import for files.');
      if (action.kind === 'click') await target.click();
      else if (info.type === 'select') await target.selectOption(String(action.value));
      else if (info.type === 'checkbox' || info.type === 'radio') {
        if (typeof action.value !== 'boolean') throw new Error('Use true or false for a checkbox or radio button.');
        await target.setChecked(action.value);
      } else if (info.type === 'range') {
        if (typeof action.value !== 'number') throw new Error('Use a numeric value for a slider.');
        await target.evaluate((node, value) => {
          const low = Number(node.min || 0), high = Number(node.max || 100);
          if (value < low || value > high) throw new Error('Value is outside the slider range.');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, String(value));
          node.dispatchEvent(new Event('input', { bubbles: true }));
          node.dispatchEvent(new Event('change', { bubbles: true }));
        }, action.value);
      } else await target.fill(String(action.value));
    }
    return state(tab, screenshot);
  }));

  server.registerTool('studio_import', {
    title: 'Import approved audio or a patch into FXAGY',
    description: 'Load a local WAV or FXAGY JSON patch from the configured input folder into a file input from studio_inspect. Supply only a filename, not a path.',
    inputSchema: z.strictObject({
      id: idSchema,
      file: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,119}\.(wav|json)$/i),
    }),
    annotations: { readOnlyHint: false, openWorldHint: false },
  }, handler(async (tab, { id, file }) => {
    const { target, info } = control(tab, id);
    if (info.type !== 'file') throw new Error('Choose a file input ID.');
    const json = file.toLowerCase().endsWith('.json');
    if (json !== Boolean(info.accept?.includes('json'))) throw new Error('Choose the audio input for WAV or the patch input for JSON.');
    const bytes = await readStudioInput(file, json);
    await target.setInputFiles({ name: file, mimeType: json ? 'application/json' : 'audio/wav', buffer: bytes });
    // The editor decodes audio asynchronously. A new inspection can wait/retry until it appears.
    return state(tab);
  }));

  server.registerTool('studio_export', {
    title: 'Save an FXAGY studio download locally',
    description: 'Invoke the chosen download control and save a new WAV, JSON patch or text report in the approved output folder. Use studio_action to open and configure the export dialog first.',
    inputSchema: z.strictObject({ id: idSchema }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, handler(async (tab, { id }) => {
    const { target } = control(tab, id);
    const [download] = await Promise.all([tab.waitForEvent('download', { timeout: 20000 }), target.click()]);
    const extension = extname(download.suggestedFilename()).toLowerCase();
    if (!['.wav', '.json', '.csv', '.txt'].includes(extension)) throw new Error('This download type is not supported.');
    return toolResult({ outputPath: await writeStudioOutput(await download.path(), extension), filename: download.suggestedFilename() });
  }));

  return close;
}
