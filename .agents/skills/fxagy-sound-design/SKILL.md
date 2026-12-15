---
name: fxagy-sound-design
description: Turn scenes and creative briefs into original game and UI sound effects, edit WAV files, build custom patches, spatialize and verify audio using local FXAGY MCP. Use for FXAGY sound direction, balancing soft ambience and foreground actions, critiquing takes, explaining sliders, choosing knob values, and troubleshooting effects such as pitch, jitter and saturation.
---

# FXAGY sound design

For questions about controls, explain the audible effect, direction, units and dependencies without changing the session. For edits and renders, check the MCP connection. This skill supplies instructions only. See [server setup](https://github.com/AG-TheCoderr/FXAGY/blob/main/tools/mcp/README.md) in `tools/mcp/README.md` if tools are missing.

## Direct the sound

For creative briefs, start with [art direction](references/art-direction.md). Decide what someone should understand with their eyes closed and what they might mistake it for. Pick the moment that tells the story. Shape the attack, body, tail and movement around it. Give each layer a reason to exist. Leave space for the next action.

For [ambience and foreground](references/ambience-and-foreground.md), let the background establish the place softly. Give the main action a distinct onset and room to be heard. Keep triggered actions out of loops. Distinguish foreground emphasis from a source placed straight ahead.

For a dry game sword swing, shape filtered air first, tuck a much quieter metallic edge near the crest and finish quickly. Omit impact unless requested. If it sounds like a laser, change or remove the tonal layer before reaching for EQ.

## Choose the route

- **New sound from silence** — Translate the brief into one `create_sfx` call. Start with [creation controls and examples](references/create-sfx.md). Never import a recording or substitute a generic tone for an unsupported technique.
- **Existing WAV with a clear edit** — Use `edit_audio` once, combining range, effects and movement. Keep the original unchanged.
- **Custom patch, surgical edit or missed brief** — Use [full studio controls](references/studio-workflow.md), export, then verify the new WAV. Compact mode has only the two direct tools. If full mode is missing, explain the limit. For a specific layer correction expressible in the recipe, a targeted new `create_sfx` take is also possible.

## Find the right slider

Read only the relevant section. Start with the requested sound, then choose the smallest adjustment that addresses it. If a slider seems inactive, check bypass, mix, modulation depth and routing.

- [FX Rack](references/rack-sliders.md) maps audible goals and slider labels to `edit_audio` modules, knob keys, ranges and defaults. For example, Jitter varies pitch randomly, Vibrato varies pitch periodically, and Tremolo varies volume.
- [Studio](references/studio-sliders.md) covers Spatial 3D, Mixer, Splicer and Lab. [Modular](references/modular-sliders.md) covers synth nodes and their inputs. Confirm the selected control and live limits before setting a value.

## Judge the take

For subjective briefs make at most two meaningfully different takes. Change the layer responsible for the problem. [Design and audition](references/design-and-audition.md) covers comparisons.

Audition the actual files at similar perceived loudness if possible. Otherwise say you couldn't listen. Check the exact WAV with `python3 scripts/wav_report.py /path/to/take.wav` from this skill directory. Check motion over time when requested. Separate listening impressions from measurements. A valid WAV cannot establish a match to the brief.

Keep audio local in the approved folders. Return labeled paths. Preserve the exact approved WAV, including previews. Never silently regenerate a chosen take.
