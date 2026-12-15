# Studio slider guide

For a WAV effect such as pitch or saturation use the [rack guide](rack-sliders.md). For synth nodes see [Modular](modular-sliders.md). Select a workspace and the relevant track, region or source before changing anything. Read the current range, step and value from `studio_inspect` or the latest action. Send a numeric `set` to the current range ID and confirm the returned value. For example, a display of 16 kHz can mean a raw slider value of 16000.

In full mode follow the [studio workflow](studio-workflow.md) through export and verification. Mixer, Splicer, Lab and Modular slider names are studio controls. Never pass them as `edit_audio.knobs`.

## Spatial 3D

For an existing WAV, put the listed keys in `edit_audio.spatial`. The room defaults to 20%. Use `room: 0` for dry movement. For new sounds only the `sweep` pair is available directly, at the top level of `create_sfx`.

| Slider | Edit key | Range | What changes |
| --- | --- | --- | --- |
| Azimuth | `az` | −180 to 180° | 0 faces front. Negative angles move left, positive right. ±180 is behind. |
| Elevation | `el` | −85 to 85° | Upward angles raise the simulated ear notch. Headphone localization varies. |
| Distance | `distance` | 0.25–10 m | Farther means more propagation delay and loss of highs. Level falls beyond 1 m. |
| Room | `room` | 0–100% | Raises short early reflections. Use Space in the rack for a sustained reverb tail. |
| Orbit Hz | `orbit` | −1.5 to 1.5 Hz | Signed turns per second. At 0.5 from the front, motion goes right first and completes a turn in 2 seconds. Reverse the sign to reverse direction. |
| Head Yaw | Studio | −90 to 90° | Turns the listener left or right relative to the source. |
| Head Pitch | Studio | −60 to 60° | Tilts the listener and changes front/back shadowing. |
| Head Radius | Studio | 6.5–12.5 cm | A larger head generally increases ear timing differences and lowers shadow cutoffs. |
| Source Yaw | Studio | −180 to 180° | Rotates the emitter. Requires nonzero Directivity. |
| Directivity | Studio | 0–100% | 0 radiates equally, 50 gives strong rear rejection, 100 also picks up the rear lobe. |
| Rolloff | Studio | 0.2–3 | Higher increases loss of level and highs with distance. |

For a single pass, use `"sweep":[-70,70]` inside `spatial`. Omit `az` and `orbit` when sweeping. For a moving export use the direct motion fields. The studio Orbit button animates the live position and its speed slider alone does not record a trajectory.

## Mixer

| Slider | Range | What changes |
| --- | --- | --- |
| Start Time | 0 to timeline limit, s | Moves one clip. Delay a secondary layer slightly to separate its attack. |
| Clip Gain | −24 to 12 dB | Levels one clip without moving the other clips on its track. |
| Fade In | 0 to half the clip, s | Rounds the leading edge. Keep short to preserve a click. |
| Fade Out | 0 to half the clip, s | Smooths the end. Longer fades remove more of the decay. |
| Volume | −48 to 12 dB | Scales the whole track. The named track fader controls the same gain. |
| Pan | −100 to 100 | Track balance from left to right, 0 centered. |
| Low 120Hz | −12 to 12 dB | Adds weight or reduces boom on this track. |
| Mid 1.2kHz | −12 to 12 dB | Adds presence or reduces a nasal edge. |
| High 6kHz | −12 to 12 dB | Adds detail or reduces hiss and sharpness. |
| Master Gain | −36 to 6 dB | Scales the entire mix. Also labeled Master Output Volume. |
| Master Pan | −100 to 100 | Shifts the entire mix. Keep centered when only a single source should move. |

For “less metal, same air,” lower the metallic clip or track. Master Gain would turn down both. Check solo and mute states, then export Mixdown.

## Splicer

Select a region first. Sliders set the amount. The action button applies it to the selection.

| Slider | Range | Action and effect |
| --- | --- | --- |
| Region Gain | −24 to 18 dB | **Apply Gain** changes the level of that region. |
| Time Stretch | 0.25–3× | Above 1 lengthens the selection. **Granular** aims to preserve pitch. **Varispeed** lowers pitch as it lengthens. Rack Speed runs in the opposite direction for duration. |
| Transpose | −12 to 12 st | **Shift Pitch** changes the note while keeping the region length. Auto-Tune is separate. |
| Chopper Rate | 2–40 Hz | **Apply Chop** creates rhythmic cuts. Higher means faster. |

## Lab

| Slider | Range | What changes |
| --- | --- | --- |
| Harmonics (N) | 1–24 | Includes more Fourier partials for finer waveform detail when those harmonics exist. |
| Fundamental F0 | 55–880 Hz | Sets the synth’s base pitch. Doubling it raises one octave. |
| Render Duration | 0.2–4 s | Sets the length of the synthesized event. Send to Tape to retain the result. |
| Bandwidth | 4000–48000 Hz | **Resample Bandwidth** reduces detail by downsampling and returning to the working rate. This is separate from WAV export rate. |
| Target RMS | −30 to −6 dB | **Calibrate RMS** moves average level toward the target. A less negative value is louder. Check peaks too. |
| Bit Depth | 4–16 bits | **Quantize** reduces amplitude precision on Tape. Lower values give stronger grit. |
| Target F0 | 75–440 Hz | **Retune** shifts the tape using estimated median pitch, limited to half through twice the original pitch. Unreliable on unpitched sounds. |

The transport’s **Mic Input Gain** (−12 to 24 dB) applies to recording. The MCP session blocks microphone access.
