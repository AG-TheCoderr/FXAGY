# FXAGY local MCP

A desktop MCP client can run **render_preview** to apply an FXAGY rack preset to a range of a WAV file. The tool writes a new WAV, returns its local path, and never modifies the input. It does not connect to the hosted FXAGY app, scan your projects, or upload audio.

## Install

From the repository checkout:

```sh
npm --prefix tools/mcp ci
npm --prefix tools/mcp run install:browser
```

Use Node.js 22.12+ and the Playwright Chromium installed by the second command. If you already have a compatible Chromium binary, you can set `FXAGY_CHROMIUM` to its absolute path instead. Linux may also need Playwright's browser system dependencies.

Create separate input and output folders. Keep only WAVs you want the agent to use in the input folder. Adapt this local **stdio** configuration to your desktop MCP client's settings:

```json
{
  "mcpServers": {
    "fxagy": {
      "command": "node",
      "args": ["/absolute/path/to/FXAGY/tools/mcp/server.mjs"],
      "env": {
        "FXAGY_INPUT_DIR": "/absolute/path/to/fxagy-input",
        "FXAGY_OUTPUT_DIR": "/absolute/path/to/fxagy-output"
      }
    }
  }
}
```

For clients that don't see Node on their PATH, use the absolute path to the Node executable.

## Try it

Copy `voice.wav` into the input folder, then ask your agent: **“Use FXAGY to apply Transistor to seconds 2–12 of voice.wav and give me the output path.”**

The tool arguments are:

```json
{"file":"voice.wav","preset":"telephone","startSeconds":2,"endSeconds":12}
```

Use a filename, not a path. Preset IDs are listed in `src/dsp/fxChain.ts`. Examples: `telephone` (Transistor), `radio` (Broadcast), and `titan` (Sub Titan). Optional output settings are `sampleRate` (44100, 48000 or 96000), `bitDepth` (16, 24 or 32 float), and `channels` (1 or 2). Defaults are 48 kHz, 32-bit float, stereo. The tool renders 30 seconds of source per call at most, with tails disabled. Speed-changing effects can change the output duration. The rack receives a mono downmix, like editor import. Use a mono or stereo PCM or 32-bit float WAV, no longer than two minutes and no larger than 32 MiB. MP3 and project editing are not part of this tool.

Chromium runs in an offline context. Only direct regular WAV files in the configured input folder are accepted; the server does not accept file paths or URLs. Each successful call creates a uniquely named file in the separate output folder. No local HTTP server or GitHub Pages change is needed.

## Tests

`npm --prefix tools/mcp test` starts the server over stdio from an MCP SDK client, lists and calls the tool, checks the decoded WAV format and validates that the source stays unchanged. To compare against the actual FXAGY Export button, also run the browser parity test from the root README with `FXAGY_CHECK_MCP=1`.
