<div align="center">

# ◈ FXAGY

### Shape sound. Sculpt space. Explore the signal.

**A real-time, browser-based digital signal processing workstation.**

[![Open FXAGY, the live browser audio studio](docs/showcase/open-fxagy.svg)](https://ag-thecoderr.github.io/FXAGY/)

[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Web Audio](https://img.shields.io/badge/Web_Audio-DSP-FF7849?style=for-the-badge)](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)

[![Deploy](https://github.com/AG-TheCoderr/FXAGY/actions/workflows/static.yml/badge.svg)](https://github.com/AG-TheCoderr/FXAGY/actions/workflows/static.yml)

[Explore the source](https://github.com/AG-TheCoderr/FXAGY) · [Report an issue](https://github.com/AG-TheCoderr/FXAGY/issues)

</div>

---

## See FXAGY in action

[![FXAGY Mixer with four demo stems, waveform tracks, and channel controls](docs/showcase/mixer.webp)](https://ag-thecoderr.github.io/FXAGY/)

**Try it:** Open FXAGY, choose **Mixer → Demo Mix**, then press **Play Mix**. No audio upload or microphone needed.

<details>
<summary>See the FX Rack and a short workspace GIF</summary>

![FXAGY effects rack with a synth clip and modular signal chain](docs/showcase/rack.webp)

![Short GIF switching between the FX Rack and the four-track Mixer](docs/showcase/workspace-tour.gif)

</details>

## A studio inside your browser

FXAGY brings audio manipulation, synthesis, spatial sound and signal analysis into a single interactive workspace. Import a recording, experiment with a signal chain, explore the physics of sound, and listen to the results without installing a desktop DAW.

Built around client-side digital signal processing, FXAGY is designed for hands-on experimentation with both the creative and mathematical sides of audio.

## Six workspaces. One signal.

| Workspace | What you can explore |
| :--- | :--- |
| **01 / FX Rack** | Build a modular effects chain, reorder modules, bypass effects and experiment with DSP parameters and presets. |
| **02 / Splicer** | Work with audio regions and waveform-based editing in a tape-inspired environment. |
| **03 / Spatial 3D** | Explore binaural spatialization and the relationship between sound position and perception. |
| **04 / Modular** | Experiment with sound synthesis through a modular workspace. |
| **05 / Lab** | Investigate Fourier waves, frequency content and audio analysis. |
| **06 / Mixer** | Arrange, balance, and play multiple audio tracks in one timeline. |

### Beyond the effects rack

- Audio import and recording controls
- Playback, looping and region selection
- Audio version history
- Peak and RMS measurements, formant detection and forensic analysis
- Session settings persisted locally
- Dark and light themes
- Audio export controls

## Signal flow

```mermaid
flowchart LR
    A[Audio input] --> B[Studio audio engine]
    B --> C[FX chain]
    C --> D[Spatial processing]
    D --> E[Playback / export]
    B -.-> F[Analysis and visualization]
    G[Workspace controls] -.-> B
```

*Conceptual overview of the workstation, rather than an exhaustive DSP implementation diagram.*

## Getting started

Use a modern browser with Web Audio support. Headphones are recommended when exploring binaural spatial audio. Microphone recording may require browser permission and a secure context.

1. Open FXAGY using the deployment link above, once GitHub Pages is configured and deployed.
2. Import an audio clip or use the available recording controls.
3. Choose a workspace and experiment with the parameters.
4. Listen, compare and export your result.

## Local development

Prerequisites: Node.js 22.12+ and npm.

```bash
git clone https://github.com/AG-TheCoderr/FXAGY.git
cd FXAGY
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:3000`).

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start the development server |
| `npm run build` | Compile the production application |
| `npm run preview` | Preview the production build |
| `npm run lint` | Run TypeScript checking |

## Project architecture

```text
FXAGY/
├── .github/workflows/static.yml   # GitHub Pages CI/CD
├── src/
│   ├── components/               # Studio workspaces and controls
│   ├── dsp/                      # Audio engine, effects and analysis
│   ├── utils/                    # Session persistence and motion utilities
│   ├── App.tsx                   # Studio orchestration
│   └── main.tsx                  # React entry point
├── index.html
├── package.json
└── vite.config.ts
```

**Technology:** React, TypeScript, Vite, Tailwind CSS, Motion, Lucide React and browser audio APIs.

## Deployment

GitHub Actions builds FXAGY on pushes to `main` and uploads the compiled `dist/` directory to GitHub Pages. The workflow also supports manual dispatch.

In repository **Settings → Pages**, select **GitHub Actions** as the build and deployment source. GitHub Pages availability depends on the repository visibility and account plan.

## Feedback

Have an idea for a new effect, a better signal visualization or a bug report? Use the repository's issue tracker. Include your browser, steps to reproduce and expected behavior when reporting bugs.

---

<div align="center">

**FXAGY** · Developed by [AG-TheCoderr](https://github.com/AG-TheCoderr)

*Sound is a signal. Make it yours.*

</div>

### Call the Rack WAV renderer

`renderRackWav` in `src/dsp/renderRackWav.ts` takes explicit mono PCM, a source sample rate, and optional rack parameters and effect chain. It returns a WAV Blob and output statistics without reading or changing the studio session, downloading anything, or uploading audio. The Rack and Region choices in **Export WAV** use this same renderer. Mixer export is separate.

In a browser, for example:

```ts
import { renderPresetWav } from './src/dsp/renderRackWav';

const result = await renderPresetWav(
  { samples: monoPcm, sampleRate: 48000 },
  'telephone', // The Transistor preset in the rack
  { bitDepth: 32, range: { startFrame: 0, endFrame: 48000 } }
);
const wav = result.blob;
```

Ranges are half-open source sample indices, before speed changes or tails. The renderer requires Web Audio's `OfflineAudioContext`. The local MCP server provides that environment through offline Chromium. Effects that add noise or random reverb, and 16/24-bit dither, are not expected to be byte-identical across calls.

For the parity test, start Vite with `npm run dev`, make the `playwright` package and its Chromium available, and run `node tests/render-wav-parity.mjs`. The harness can also use an existing `playwright-core` install via `FXAGY_PLAYWRIGHT_MODULE` and a browser binary via `FXAGY_CHROMIUM`.

### Use FXAGY from a desktop AI agent

The [local MCP companion](tools/mcp/README.md) exposes `create_sfx` for original effects from silence and `edit_audio` for existing WAVs over stdio. Full mode adds `render_preview` and studio controls. Use the [sound design skill](.agents/skills/fxagy-sound-design/SKILL.md) with the connected server. No change to the static host is needed.

The companion also supports an isolated, offline editor session. It can inspect and operate the actual controls in all six workspaces through [studio tools](tools/mcp/README.md#operate-the-whole-studio), including controls that need a canvas gesture.
