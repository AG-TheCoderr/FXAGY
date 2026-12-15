---
name: fxagy-sound-design
description: Create, edit, audition, spatialize, and deliver audio with FXAGY MCP. Use for generating game or UI sound effects, tuning or trimming recordings, building synth patches, or operating the FXAGY editor. Do not use for unrelated audio tools or to configure a live microphone.
---

# FXAGY sound design

Use FXAGY to do the audio work. The MCP tool is the operator, not an audio judge. A file that encodes correctly can still sound wrong.

## Route the job

- **One existing WAV, one edit:** Use `edit_audio` once with the desired range and style, chain, or knob overrides. Omit the chain and style for a dry trim. `silence` removes quiet edges, not internal pauses. Add `spatial` in the same call when requested.
- **A quick preset audition or export-format choice:** Use `render_preview`. It processes dry selection first and omits tails. It is not necessarily an excerpt of a full wet render. Keep the exact WAV when the user approves that take.
- **No source, layers, surgical changes, or custom design:** Use the full studio tools. Start with [studio workflow](references/studio-workflow.md) for workspace routing and controls. For original SFX and subjective revisions, use [sound design and auditioning](references/design-and-audition.md). Compact mode only exposes `edit_audio`; it cannot synthesize or layer a sound.
- Read the repo’s [MCP setup and current inputs](../../../tools/mcp/README.md) only when needed. If a tool or parameter differs, the live tool schema and the current rack catalog win. Do not invent unavailable capabilities.

## Work in short passes

1. Translate the request into a few audible targets: source or synthesis, action, character, duration, and use. For unclear aesthetic choices, make a reasonable first take or two meaningfully different variants before asking for more detail.
2. Preserve the source, work in the isolated session, and make new outputs in the approved folder. A no-sample request means generate inside FXAGY; do not import audio, substitute an external renderer, or use a microphone. A verified FXAGY output may be reprocessed internally without introducing new audio material.
3. For a new SFX, design the source and the envelope first. For a revision, identify what sounds wrong and change that layer or stage. If it sounds like a synth tone instead of an object moving, go back to the patch or mix rather than repeatedly EQing the same take. Apply FX or spatial movement only if they help the intended sound.
4. Audition the actual rendered WAV when audio playback or audio understanding is available. Compare against the brief or authorized reference at similar perceived loudness. If playback is unavailable, say so. Check file integrity, onset, decay, level, and stereo balance with the report below, and let the user judge the subjective quality. Never equate a decode or meter check with listening.
5. Deliver the chosen take, or up to two clearly labeled alternatives when useful. Include a patch or recipe only if it is useful to reopen, and describe what was actually tested. Keep the exact approved take; changing the render range, random FX, or dither can change a new render. Do not rerender and call it the same take.

## Keep tool use lean

Use the compact route for known edits. In the studio, reuse the state returned by actions, and get a screenshot only for a visual gesture or ambiguous control. Refresh stale IDs or a panel that is still transitioning. Inspect multiple controls from the same snapshot rather than querying separately. Do not send audio bytes or repeated screenshots to the model merely to show progress.

For an inexpensive objective check run `python3 scripts/wav_report.py /path/to/render.wav` from this skill folder. The report does not listen, identify the sound, or infer realism. For subjective results, no available audition is a verification limit, not a reason to claim success.
