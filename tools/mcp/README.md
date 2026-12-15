# FXAGY local MCP

Use **create_sfx** for a new sound from silence or **edit_audio** for an existing WAV. Both work in one local stdio call. The AI client translates the brief into controls. FXAGY renders in an offline Chromium context with no model calls, microphone, hosted app or uploads. The [Agent Skill](../../.agents/skills/fxagy-sound-design/SKILL.md) guides a connected agent. Installing a skill alone does not grant MCP access.

## Install

From the repository checkout:

```sh
npm --prefix tools/mcp ci
npm --prefix tools/mcp run install:browser
```

Use Node.js 22.12+ and the Playwright Chromium installed by the second command. If you already have a compatible Chromium binary, you can set `FXAGY_CHROMIUM` to its absolute path instead. Linux may also need Playwright's browser system dependencies.

Create separate input and output folders that are not nested. For example, run `mkdir -p "$HOME/fxagy-input" "$HOME/fxagy-output"` and use their actual absolute paths below. The input folder may be empty. Keep only WAVs you want the agent to use in the input folder. Adapt this local **stdio** configuration to your desktop MCP client's settings:

```json
{
  "mcpServers": {
    "fxagy": {
      "command": "node",
      "args": ["/absolute/path/to/FXAGY/tools/mcp/server.mjs"],
      "env": {
        "FXAGY_INPUT_DIR": "/absolute/path/to/fxagy-input",
        "FXAGY_OUTPUT_DIR": "/absolute/path/to/fxagy-output",
        "FXAGY_COMPACT": "1"
      }
    }
  }
}
```

For clients that don't see Node on their PATH, use the absolute path to the Node executable.

Restart or reconnect the client. Check that the server lists exactly `create_sfx` and `edit_audio`. Remove `FXAGY_COMPACT` and reconnect for all seven tools, including preview and studio. Only the studio tools require a UI build.

## Make a sound with no input

Ask the agent for a short dry sword swing passing left to right with a faint metallic edge. Example `create_sfx` arguments

```json
{"type":"air_whoosh","duration":0.33,"brightness":0.7,"weight":0.38,"edge":0.42,"sweep":[-60,60],"seed":17}
```

Other families are `metallic_impact`, `ui_click` and `pickup_chime`. Use `custom` for up to eight independently timed and filtered Modular layers. See [ranges and recipes](../../.agents/skills/fxagy-sound-design/references/create-sfx.md). Unsupported generators and incompatible options return errors. This interface does not synthesize speech, clone recordings, run arbitrary graphs or take free text.

A single text result gives `wav`, `seconds` and a local `recipe` JSON path. The recipe contains the original request, resolved layers, dry duration and seed. Each call creates new files. Keep the actual chosen WAV unchanged. To revise a layer, copy the resolved layers into a new custom request, keeping the seed, duration, sweep and tail settings. Do not import the recipe as a studio patch.

FXAGY renders separate Modular graphs to mono Mixer tracks, scales the mix for rack headroom, then applies the rack filter, optional binaural sweep and optional short room. Dry length is 0.04–3 seconds. `tail:true` adds 160 ms. Stereo 48 kHz float WAVs use linked −1 dBFS sample peak normalization without compression or dither. Seeded noise and room streams repeat on the same build and Chromium platform. Cross-runtime byte identity and repeatability of studio or edit effects are not guaranteed.

To check a file, run `python3 .agents/skills/fxagy-sound-design/scripts/wav_report.py /absolute/path/to/render.wav` from the checkout. Listen to the actual file to judge the brief.

## Try a preset preview in full mode

Copy `voice.wav` into the input folder, then ask your agent: **“Use FXAGY to apply Transistor to seconds 2–12 of voice.wav and give me the output path.”**

The tool arguments are:

```json
{"file":"voice.wav","preset":"telephone","startSeconds":2,"endSeconds":12}
```

Use a filename, not a path. Preset IDs are listed in `src/dsp/fxChain.ts`. Examples: `telephone` (Transistor), `radio` (Broadcast), and `titan` (Sub Titan). Optional output settings are `sampleRate` (44100, 48000 or 96000), `bitDepth` (16, 24 or 32 float), and `channels` (1 or 2). Defaults are 48 kHz, 32-bit float, stereo. The tool renders 30 seconds of source per call at most, with tails disabled. Speed-changing effects can change the output duration. The rack receives a mono downmix, like editor import. Use a mono or stereo PCM or 32-bit float WAV, no longer than two minutes and no larger than 32 MiB. MP3 and project editing are not part of this tool.

Chromium runs in an offline context. Only direct regular WAV files in the configured input folder are accepted; the server does not accept file paths or URLs. Each successful preview creates a uniquely named file in the separate output folder. No local HTTP server or GitHub Pages change is needed.

## Tests

`npm --prefix tools/mcp test` starts the server over stdio from an MCP SDK client, checks creation from empty input, compares compact and full JSON sizes, decodes WAV samples and tests repeatability, layer controls, stereo movement, file safety and existing edits. The size comparison counts UTF-8 bytes of the SDK's JSON results for one tools/list and one tools/call per mode. It excludes transport framing, initialization, requests and model tokens. To compare against the actual FXAGY Export button, also run the browser parity test from the root README with `FXAGY_CHECK_MCP=1`.

## Operate the whole studio

The studio tools open a **separate local FXAGY session** in Chromium. They do not attach to a tab you already have open. Session state is shared across tool calls in the same MCP connection. The requested controls are the actual editor controls, not a second list of presets.

Install the root dependencies and build the UI from the repo root before using studio tools. This mirrors the production workflow’s esbuild alignment without editing package.json.

```sh
npm install --no-save --package-lock=false esbuild@^0.28.0
VITE_BASE_PATH=/FXAGY/ npm run build
```

In Windows PowerShell, run `$env:VITE_BASE_PATH = '/FXAGY/'` and then `npm run build`. The companion uses the checkout's `dist/` folder, or `FXAGY_STUDIO_DIST` if configured. No HTTP server, login, or deploy is needed.

| Tool | What it can do |
| --- | --- |
| `studio_inspect` | Lists controls in the current workspace, values, states and coordinates. Ask for a screenshot to inspect a canvas or an unlabeled control. |
| `studio_action` | Click a current control, set native sliders and fields, or make a point, drag, scroll or keyboard gesture on the studio canvas. |
| `studio_import` | Load an approved WAV or FXAGY JSON patch through the actual editor file input. |
| `studio_export` | Activate a download button in the editor and save a new WAV, JSON, CSV or TXT file to the approved output folder. |
| `render_preview` | The direct no-session, preset-based renderer remains available. |

Start with `studio_inspect`, use the latest returned IDs, and look again after switching workspaces. IDs are refreshed with every inspection/action. Use a recent screenshot for position-based controls such as a splicer selection, spatial puck, XY pad or patch graph. To export, open and configure the dialog with `studio_action`, then pass **Render & Download** to `studio_export`.

The session has no internet access and does not grant microphone access, install the PWA, or control your existing browser. Do live recording and device permission changes in your own FXAGY window. Visible controls are reachable through the catalog or gestures; not every individual workflow has been acceptance-tested, and unsupported file types cannot be imported through the companion.

For an end-to-end control test, build the app as above and run `FXAGY_TEST_STUDIO=1 npm --prefix tools/mcp test`. The test visits all six workspaces and uses an actual MCP client to import, tune, exercise a gesture, and save the editor's WAV download.

## One-call audio edits

Use **edit_audio** when the AI already knows what the user wants. One call can trim the WAV, remove quiet beginning/end, and apply a rack chain. It returns only the output path, length, and the source range used. It never sends a screenshot, waveform, transcript, or audio bytes to the model. Audio decoding and processing stay local.

Add `"FXAGY_COMPACT": "1"` to the MCP server's `env` to expose only **create_sfx** and **edit_audio**. Leave it unset when you want the full studio controls too. Compact mode doesn't need a studio build or the hosted site.

```json
{"file":"voice.wav","start":2,"end":12,"silence":true,"style":"warm","knobs":{"bassDb":4,"compPercent":20}}
```

- Omit `start` and `end` to use the full WAV. `silence` trims only quiet edges, using −45 dBFS RMS and 60 ms of padding; it does not remove pauses inside the clip. Omit both `style` and `chain` for a dry cut. Dry cuts retain the source sample rate and mono/stereo layout; rack effects use the editor's mono downmix.
- Styles: `clear` (voice clarity), `warm` (gentle warmth), `telephone` (Transistor/radio grit), or an existing rack preset ID. The agent chooses a style and knob values from the user's request. The tool executes those settings; it does not call a separate AI service.
- To specify effects directly, use `chain: ["filter", "eq", "dynamics"]` and knobs such as `highpassHz`, `bassDb`, and `compPercent`. Knob names, valid ranges, and available module IDs are in the rack catalog in `src/dsp/fxChain.ts`. Overrides are validated against the active modules. Effect renders are new 48 kHz float WAVs; the source stays unchanged. Use `tail: true` for effect tails. Ranges are processed dry-first, so an excerpt does not carry echoes from before the cut.

This is a direct path from an already chosen task to a new file. It does not listen to, identify, or transcribe words in the audio. Use the full studio bridge for more involved editing and the original preview tool when you need configurable output sample rate or bit depth.

### One-call Spatial 3D

Add `spatial` to **edit_audio** to use the existing FXAGY binaural stage without opening the studio. This can be combined with a trim, style, or exact rack settings:

```json
{"file":"flyby.wav","start":0,"end":3,"spatial":{"sweep":[-75,75],"distance":1.5,"room":10}}
```

- **Fixed position:** `{"az":-60,"el":15,"distance":2,"room":10}`. Azimuth and elevation are degrees, distance is meters, and room is reflection percent.
- **Sweep:** `{"sweep":[-75,75]}` moves left → right across the edited duration. The two values set start and end azimuth, so omit `az`.
- **Orbit:** `{"az":0,"orbit":0.5}` starts in front and goes around once every two seconds. A negative rate reverses direction. Do not combine orbit with sweep.

The stage goes at the end of the rack unless you explicitly place `spatial3d` in the chain. Motion uses the spatial engine's per-ear delays, cutoffs, and gains. Audio remains local and the result is a stereo WAV; use headphones to hear the binaural cues. Advanced live controls such as head angle are still available through the full studio bridge.

## Agent sound-design skill

Open this checkout in Codex and invoke [`$fxagy-sound-design`](../../.agents/skills/fxagy-sound-design/SKILL.md). For other skill-capable clients, use the complete skill directory so relative links and the WAV checker work. [Connect the server](#install) separately for rendering.

| Task | Guide | Access |
| --- | --- | --- |
| Turn a scene into layers or balance a quiet background against a close action | [Art direction](../../.agents/skills/fxagy-sound-design/references/art-direction.md) · [Ambience and foreground](../../.agents/skills/fxagy-sound-design/references/ambience-and-foreground.md) | Compact mode can render the examples with `create_sfx`. |
| Choose a rack effect or adjust an existing WAV | [FX Rack sliders](../../.agents/skills/fxagy-sound-design/references/rack-sliders.md) | Compact mode accepts supported rack keys in `edit_audio.knobs`. |
| Build a patch or adjust tracks separately | [Modular nodes](../../.agents/skills/fxagy-sound-design/references/modular-sliders.md) · [Studio controls](../../.agents/skills/fxagy-sound-design/references/studio-sliders.md) | Use [full mode](../../README.md#full-studio-controls) for the editor. |
| Explain a control or review a saved WAV | [Design and audition](../../.agents/skills/fxagy-sound-design/references/design-and-audition.md) | Explanations need no render. Listening requires a client with audio playback or audition support. |
