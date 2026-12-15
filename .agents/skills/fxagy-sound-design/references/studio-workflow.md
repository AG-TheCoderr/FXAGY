# FXAGY studio tools

The full MCP mode runs an isolated editor. The user’s open browser, microphone, and real-time device settings are not controlled. A fresh connection is a fresh studio session. Export any work you need to retain.

For control meanings and dependencies, look up the [rack sliders](rack-sliders.md), [studio sliders](studio-sliders.md) or [Modular nodes](modular-sliders.md). Use the live range and step for the selected control.

## Use these interfaces

| Tool | Use it for |
| --- | --- |
| `create_sfx` | New sound from silence. See [creation controls](create-sfx.md). |
| `edit_audio` | A WAV edit with optional `start`/`end` in seconds, leading/trailing silence removal, a named style or explicit ordered `chain` and numeric `knobs`, and optional `spatial`. Returns a short JSON text result with the new path. Silence trim is an edge threshold, not noise removal. Rack processing downmixes to mono before effects; dry cuts preserve channel layout and source rate. |
| `render_preview` | An existing FX Rack preset on a bounded WAV excerpt with explicit sample rate, bit depth, and channels. Useful for auditioning or a portable PCM export. |
| `studio_inspect` | Current workspace, named controls, values, bounds, and optionally a screenshot. Start here for GUI work; do not invent control IDs. |
| `studio_action` | Click or set a control by current ID, or make a point, drag, scroll, or permitted keyboard gesture inside the studio. A `set` on a visible value field may need Enter to commit. Verify a changed value using returned state. |
| `studio_import` | Load an approved WAV or FXAGY JSON patch from the configured input folder via the appropriate file input. An import may complete asynchronously; check for the asset or patch before using it. Never use this for an external recording when the user wants synthesis from silence. |
| `studio_export` | Use the current ID of the actual download control. Returns a new file path in the configured output folder. Opening a dialog or bouncing to Tape is not a file export. |

IDs change with each state. After choosing a tab or node, wait for the expected controls if the returned state is still the previous panel. For a canvas use current bounds, not fixed pixels from a previous session. If a gesture fails, inspect again and retry once with fresh state. Do not escape the session by guessing selectors, driving a user’s existing tab, or sending arbitrary local paths to a file picker.

## Where the work lives

- **FX Rack:** Select a module before its knobs appear. Read its current values and ranges. Reorder or bypass while preserving intended routing. Use `src/dsp/fxChain.ts` in the repo for current module IDs, knob names, and ranges. Some presets are intentionally noisy or random.
- **Modular:** Start with Empty or a useful patch. Add sources, envelope and filters, then Master Output. Connect output to compatible input explicitly; confirm the wire count advances and no cycle/invalid port warning appears. For a true one-shot ADSR, turn off LoopAuto and use a zero sustain plus a short decay. **Bounce 4s** renders to Tape; crop the actual transient later. Patch JSON saves the graph, not a WAV. Save the patch before leaving if it needs to remain editable.
- **Lab:** Equation Synth can set harmonic content, fundamental, duration and drawn amplitude/pitch contours. **Tape** renders to Tape; Live or Fire alone is not a saved sound. Use analyzer views for diagnosis, not as a substitute for an audition.
- **Splicer:** Select the intended region from the waveform and use Crop, Fade or gain tools. Check the displayed boundaries after dragging; Zero-X can move a cut. Work non-destructively at the source-file level. Don't claim a click was repaired until the edited region and its boundaries are verified.
- **Mixer:** Place layers relative to the same time-zero. Keep an ear on each layer alone, then check the mix. Use small offsets and gain differences to create depth rather than piling on louder sounds. Choose Mixdown in Export when delivering a multi-track session, not Rack or Region. Confirm mutes/solos and start/end timestamps before rendering.
- **Spatial 3D:** Use fixed azimuth, elevation, distance and room, or animate azimuth with `edit_audio.spatial.sweep` or `orbit`. Negative azimuth is left. Do not combine sweep with orbit. Check stereo rather than collapsing it for delivery; a centered mono check may still matter for game assets.
- **Export WAV:** Set source (Rack, Region, or Mixer), sample rate, bit depth, channels, limiter, and tails as appropriate. For game playback, prefer conventional PCM if requested; use float when useful as a working master. Check that the saved file is the intended take and can be decoded.
