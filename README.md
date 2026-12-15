<div align="center">

# ◈ FXAGY

**Design sound in your browser. Give your AI agent the same tools.**

Build synth patches, edit recordings and mix in 3D. Connect an agent over MCP to turn a brief into a local stereo WAV.

[![Open FXAGY in your browser](docs/showcase/open-fxagy.svg)](https://ag-thecoderr.github.io/FXAGY/)

[Try the studio](#try-the-studio) · [Make your first sound](#make-your-first-sound) · [Set up MCP](#connect-an-ai-agent) · [Sound design skill](#sound-design-skill) · [Developer guide](#developer-guide)

</div>

[![FXAGY Mixer showing four demo stems, the track timeline and channel strip](docs/showcase/mixer.webp)](https://ag-thecoderr.github.io/FXAGY/)

## Try the studio

Open [FXAGY](https://ag-thecoderr.github.io/FXAGY/) and choose **Mixer → Demo Mix → Play Mix**. Solo the drums, bring the bass back in, then choose **Export WAV → Mixdown** to save your version. You can try it without a recording or microphone.

<details>
<summary>Explore all six workspaces and watch the studio tour</summary>

| If you want to… | Start here |
| --- | --- |
| Build a sound from oscillators, noise and envelopes | **Modular** |
| Hear how individual harmonics change a tone | **Lab** |
| Cut a region and fade its edges | **Splicer** |
| Shape a recording with filters, pitch, dynamics and space | **FX Rack** |
| Move a sound around your head with headphones | **Spatial 3D** |
| Arrange layers, balance tracks and export the mix | **Mixer** |

The studio also supports microphone recording, audio history, looping, peak and RMS meters, and frequency analysis. Recording requires browser permission.

![FX Rack with a synth clip and its processing chain](docs/showcase/rack.webp)

![Switching between the FX Rack and Mixer](docs/showcase/workspace-tour.gif)

</details>

## Make your first sound

With [FXAGY connected to your agent](#connect-an-ai-agent), try this brief. The input folder can be empty.

> Make a dry, 320 ms sword swing for a game. Let it pass from left to right. Mostly rushing air, with a faint glint of steel at the crest. No impact or room sound. Use seed 42 and give me the WAV and recipe paths.

Your agent translates the brief into one `create_sfx` call.

```json
{"type":"air_whoosh","duration":0.32,"edge":0.4,"sweep":[-70,70],"seed":42}
```

![Measured left and right channel envelopes of the 320 ms swing. The left channel leads into the crest and the right channel dominates the decay.](docs/showcase/swing-envelope.svg)

The chart shows the actual render. The left channel’s RMS level was 10.2 dB higher in the first quarter. The right channel led by 8.8 dB in the last. The bracket marks the metallic layer over two layers of filtered air.

Open the `wav` path and listen on headphones. You get a **48 kHz stereo float32 WAV** and a separate JSON recipe with the seed and layer settings.

**Try a revision.** Ask for the same swing with `edge` set to `0`. Keep the seed and sweep fixed so you can hear what the metal contributed. Save the exact WAV you prefer. Each call writes a new take.

| Your next brief | Tool and starting point |
| --- | --- |
| “A soft, rounded menu tick.” | `create_sfx` · `ui_click`, 0.06 s, low brightness |
| “A heavy steel strike with a short ring.” | `create_sfx` · `metallic_impact`, 0.44 s, high weight |
| “Three rising notes for collecting a gem.” | `create_sfx` · `pickup_chime`, 0.58 s, `tail: true` |
| “Trim the silence around voice.wav and warm it up.” | `edit_audio` · Put `voice.wav` in the input folder, use `silence: true` and `style: "warm"` |

For precise timing, use [custom layers and parameter ranges](.agents/skills/fxagy-sound-design/references/create-sfx.md). Set the generator, envelope, timing, gain and filters independently for up to eight layers. Direct creation supports 0.04–3 seconds plus an optional 160 ms room tail. Repeatability assumes the same build and Chromium runtime.

## Connect an AI agent

FXAGY includes a local [Model Context Protocol (MCP) server](tools/mcp/README.md). Your agent interprets the brief. FXAGY runs the audio processing in an offline Chromium session and writes new files to your output folder. The server never uploads audio or calls another AI model.

**Compact mode** gives your agent two tools. You can use both without building the studio or opening the website.

| Tool | Give it | Get back |
| --- | --- | --- |
| `create_sfx` | A sound type, timing and optional layer or motion controls | A new WAV path, duration and JSON recipe path |
| `edit_audio` | An approved WAV filename and the edits to apply | A new WAV path, duration and source range |

### 1. Install the local server

Use **Node.js 22.12+**, npm and an MCP client that can launch a local **stdio** process. The commands below use Bash or Zsh. If you already have an up-to-date checkout of `main`, skip the first two lines and run the remaining commands from the repository root.

```bash
git clone https://github.com/AG-TheCoderr/FXAGY.git
cd FXAGY
npm --prefix tools/mcp ci
npm --prefix tools/mcp run install:browser
mkdir -p "$HOME/fxagy-input" "$HOME/fxagy-output"
```

Keep the two folders separate, with neither inside the other. Leave the input folder empty for your first sound. For edits, put only files you want the agent to use there.

### 2. Register FXAGY with your client

**Codex CLI** · Run this from the repository root.

```bash
codex mcp add fxagy \
  --env FXAGY_INPUT_DIR="$HOME/fxagy-input" \
  --env FXAGY_OUTPUT_DIR="$HOME/fxagy-output" \
  --env FXAGY_COMPACT=1 \
  -- node "$PWD/tools/mcp/server.mjs"

codex mcp get fxagy
```

<details>
<summary><strong>Other desktop clients</strong> · Copy the JSON configuration</summary>

For clients that use `mcpServers`, merge this entry into the existing settings. Replace all three paths with absolute paths on the machine running the client. On Windows, forward slashes work in JSON paths such as `C:/Users/Alex/fxagy-output`.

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

If your client uses another configuration format, use the same command, arguments and environment variables.

</details>

### 3. Check the connection

Start a new client session, look for `create_sfx` and `edit_audio` under **fxagy**, then [render the example](#make-your-first-sound).

## Sound design skill

In Codex, open this checkout and invoke [`$fxagy-sound-design`](.agents/skills/fxagy-sound-design/SKILL.md) to guide the agent through sound design and revision. The skill is optional. The [MCP connection](#connect-an-ai-agent) gives the agent access to the tools. If you already use FXAGY, update your local checkout of `main` and start a fresh agent session. If you installed a separate copy of the skill, refresh the entire `fxagy-sound-design` folder, including its references and scripts.

Try a scene brief. **“An old stone door unlocks in a quiet puzzle game. I should know I can push it now. The door hasn’t moved. No victory tune.”**

The [artist guide](.agents/skills/fxagy-sound-design/references/art-direction.md) shows two ways to tell that story in 340 ms. One uses the knock of a latch. The other uses a sudden gap as a seal lets go. Both include runnable `create_sfx` requests.

For a quieter scene, try **“Soft wind outside a closed window. A lamp clicks on close to me.”** The [ambience and foreground guide](.agents/skills/fxagy-sound-design/references/ambience-and-foreground.md) includes a three-second mix you can render in one call and shows how to keep the wind behind the click.

Try asking **“What’s the difference between Jitter and Vibrato, and which one should I use for an uneven pitch wobble?”** The skill can explain controls without rendering audio. Browse the [FX Rack sliders](.agents/skills/fxagy-sound-design/references/rack-sliders.md), [studio controls](.agents/skills/fxagy-sound-design/references/studio-sliders.md) or [Modular nodes](.agents/skills/fxagy-sound-design/references/modular-sliders.md).

## Full studio controls

For a custom patch, a surgical edit or a take that misses the brief, give the agent access to the editor. From the repo root, build the studio once and rebuild after UI changes.

```bash
npm install --no-save --package-lock=false esbuild@^0.28.0
VITE_BASE_PATH=/FXAGY/ npm run build
```

Remove `FXAGY_COMPACT` from the server’s environment and reconnect. For Codex, edit the `fxagy` entry in `~/.codex/config.toml`. Full mode keeps the two direct tools and adds `render_preview`, `studio_inspect`, `studio_action`, `studio_import` and `studio_export`.

The agent works in an isolated local studio. Export before disconnecting to keep the result. See the [studio walkthrough](.agents/skills/fxagy-sound-design/references/studio-workflow.md) for routing, patching and export.

<details>
<summary><strong>Troubleshooting</strong> · Connection, browser, import and sound quality</summary>

| Symptom | What to check |
| --- | --- |
| The client cannot launch FXAGY | Use absolute paths for Node and `server.mjs`. Confirm both folders exist and are separate. |
| Chromium fails to start | Run `npm --prefix tools/mcp run install:browser` or set `FXAGY_CHROMIUM` to a compatible browser executable. |
| The agent sees only two tools | Compact mode is active. Follow [full studio setup](#full-studio-controls) and reconnect. |
| A WAV cannot be imported | Supply the filename alone. Use a regular mono or stereo PCM or float32 WAV up to 32 MiB and two minutes. |
| The WAV plays but misses the brief | Compare at similar loudness and revise the layer responsible. [Read the audition guide](.agents/skills/fxagy-sound-design/references/design-and-audition.md). |

</details>

## Developer guide

The studio uses React, TypeScript, Vite and Web Audio. The [MCP server](tools/mcp/server.mjs) shares the studio’s [Modular compiler](src/dsp/modularCompiler.ts), [offline mixer](src/dsp/mixerMath.ts) and [rack renderer](src/dsp/renderRackWav.ts).

```bash
npm install --no-save --package-lock=false esbuild@^0.28.0
npm run dev
```

Open the URL printed by Vite, normally `http://localhost:3000`. Use `npm run build` for a production build and `npm run preview` to serve it locally.

<details>
<summary><strong>Run checks and verify a WAV</strong></summary>

Run from the repo root after installing both sets of dependencies and Chromium.

```bash
npm run lint
node --import tsx src/dsp/dsp.test.ts
node --import tsx tests/skill-sliders.test.ts
npm --prefix tools/mcp test
VITE_BASE_PATH=/FXAGY/ npm run build
FXAGY_TEST_STUDIO=1 npm --prefix tools/mcp test
```

The MCP suite starts a real stdio client and checks rendered samples, movement, repeatability and source preservation. It also renders the two door cues and the wind and lamp scene directly from the skill examples. The studio flag also tests import, editing and export through the built UI.

With the Vite dev server running, compare the rack and MCP renders with the editor’s export.

```bash
FXAGY_PLAYWRIGHT_MODULE="$PWD/tools/mcp/node_modules/playwright/index.mjs" \
  FXAGY_CHECK_MCP=1 node tests/render-wav-parity.mjs
```

To check an individual file’s duration, channel levels and quiet edges, substitute its actual path below. Listen to the file to judge the sound.

```bash
python3 .agents/skills/fxagy-sound-design/scripts/wav_report.py /absolute/path/to/take.wav
```

</details>

<details>
<summary><strong>Use the rack renderer in browser code</strong></summary>

`renderRackWav` accepts mono PCM, sample rate, rack parameters and a chain. `renderPresetWav` selects an existing rack preset. Both use Web Audio’s `OfflineAudioContext` and return a WAV Blob with measurements. This example renders the first second of a 48 kHz `Float32Array` named `monoPcm`.

```ts
import { renderPresetWav } from './src/dsp/renderRackWav';

const result = await renderPresetWav(
  { samples: monoPcm, sampleRate: 48000 },
  'telephone',
  { bitDepth: 32, range: { startFrame: 0, endFrame: 48000 } }
);
const wav = result.blob;
```

The start frame is inclusive and the end frame exclusive. FXAGY selects the range before applying speed changes and tails. Rack and Region export share this renderer. Mixdown uses the mixer. Random rack effects can change between renders.

</details>

The [Pages workflow](.github/workflows/static.yml) publishes the static studio on pushes to `main` or manual dispatch. The MCP server runs locally.

---

Built by [AG-TheCoderr](https://github.com/AG-TheCoderr) · [Report a bug or suggest a feature](https://github.com/AG-TheCoderr/FXAGY/issues)
