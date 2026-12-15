---
name: fxagy-sound-design
description: Create original game and UI sound effects from a brief, edit WAV files, build custom patches, spatialize and verify audio using local FXAGY MCP. Use for FXAGY sound design and studio work.
---

# FXAGY sound design

Check that FXAGY MCP is connected. This skill supplies instructions only. See [server setup](../../../tools/mcp/README.md) if tools are missing.

## Choose the route

- **New sound from silence** — Translate the brief into one `create_sfx` call. Start with [creation controls and examples](references/create-sfx.md). Never import a recording or substitute a generic tone for an unsupported technique.
- **Existing WAV with a clear edit** — Use `edit_audio` once, combining range, effects and movement. Keep the original unchanged.
- **Custom patch, surgical edit or missed brief** — Use [full studio controls](references/studio-workflow.md), export, then verify the new WAV. Compact mode has only the two direct tools. If full mode is missing, explain the limit. For a specific layer correction expressible in the recipe, a targeted new `create_sfx` take is also possible.

## Design for the ear

Identify attack, body, tail and movement. For a dry game sword swing, shape filtered air first, tuck a much quieter metallic edge near the crest and finish quickly. Omit impact unless requested. If it sounds like a laser, change or remove the tonal layer before reaching for EQ.

For subjective briefs make at most two meaningfully different takes. Change the layer responsible for the problem. [Design and audition](references/design-and-audition.md) covers comparisons.

Audition the actual files at similar perceived loudness if possible. Otherwise say you couldn't listen. Check the exact WAV with `python3 scripts/wav_report.py /path/to/take.wav` from this skill directory. Check motion over time when requested. Separate listening impressions from measurements. A valid WAV cannot establish a match to the brief.

Keep audio local in the approved folders. Return labeled paths. Preserve the exact approved WAV, including previews. Never silently regenerate a chosen take.
