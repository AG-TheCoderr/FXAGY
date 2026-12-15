# FX Rack slider guide

## Start with what the user hears

| Request | First move | Check before going further |
| --- | --- | --- |
| “Lower the note, same length” | Pitch −2 st, leave Speed at 1 | If the note is right but the voice sounds too small, try Throat −10 instead. |
| “Make it unstable” | Jitter 5% for irregular pitch, or Vibrato 8% at 5 Hz for a regular wobble | Use Tremolo for regular volume pulses. |
| “Warmer, less brittle” | Tilt −1 dB for a darker balance | If the user wants grit, try Saturation 5–10%. Match playback levels before comparing. |
| “Clear up the low end” | Raise HPF from 20 to 80 Hz | Back off if the useful body disappears. For excess bass without a hard cut try Bass −2 dB. |
| “Keep the snap, tame the level” | Comp 10%, Punch +10% | Check the first few milliseconds and the decay separately. Heavy compression can hide the attack. |
| “A single short echo, no wash” | Delay Mix 12%, Delay ms 100, Reverb 0%, keep the tail | Delay Mix also feeds repeats back. Use a delayed duplicate in Mixer if exactly one repeat matters. |
| “Pass from left to right” | Set a spatial sweep | Pan sets a fixed balance. Haas Width delays one side and can cause cancellation in mono. |

These are starting points. Respect explicit values. If asked for an explanation, explain the audible change and tradeoff without rendering.

## Set a control

For an existing WAV use `edit_audio`. Put the module IDs from the headings in `chain` and the exact case-sensitive keys in `knobs`. Send plain numbers, e.g. 12 for 12%. Use each module once. A style can supply a chain and different defaults. An explicit chain replaces that list while retaining style parameters. A dry trim needs neither.

Lower the pitch, add irregular movement and saturate the result in one call

```json
{"file":"voice.wav","chain":["pitch","drive"],"knobs":{"pitchSemitones":-3,"jitterPercent":5,"drivePercent":8}}
```

For a regular volume pulse with echo and no reverb

```json
{"file":"voice.wav","chain":["dynamics","space"],"knobs":{"compPercent":0,"tremDepth":25,"tremRateHz":4,"reverbPercent":0,"delayTimeMs":100,"delayPercent":12},"tail":true}
```

Rack FX start from a mono downmix. A dry cut preserves stereo. Jitter, Breath and rack reverb use randomness. Keep the chosen WAV. A creation seed does not control these edits.

For new sounds, use [creation controls](create-sfx.md). `create_sfx` has no `chain` or `knobs`. For rack work in the full studio, select the module, check bypass, then set its visible slider using a fresh control ID. If a control differs in the installed version, use its current range.

## Read the tables

Ranges are inclusive. Step is the studio slider increment. Default is the starting value without a preset. Read only the relevant module.

### Pitch & Time · `pitch`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Pitch | `pitchSemitones` | -12…12 st | 0.5 | 0 | Negative lowers the note, positive raises it. ±12 is one octave. Speed controls duration separately. |
| Fine | `detuneCents` | -50…50 cents | 1 | 0 | Fine pitch correction. +25 raises a quarter semitone. 100 cents equal one semitone. |
| Speed | `speed` | 0.4…2 × | 0.02 | 1 | Raise for shorter playback. At 2× the selected audio lasts half as long before tails. |
| Sub Oct | `subOctaveMix` | 0…100 % | 1 | 0 | Adds a low component tracked from zero crossings. Works best on clear single notes. Noisy material can splutter. |
| Vibrato | `vibDepth` | 0…100 % | 1 | 0 | Increases periodic pitch deviation up to ±1.2 semitones. Reduce if the note sounds seasick. |
| Vib Hz | `vibRateHz` | 1…14 Hz | 0.1 | 5.5 | Sets wobble cycles per second. Has no audible effect at zero Vibrato depth. |
| Jitter | `jitterPercent` | 0…100 % | 1 | 0 | Adds irregular pitch variation up to ±0.45 semitones. Raise for roughness. Lower for stable tuning. |

The pitch module also accepts the boolean `reverse` in `knobs`. Set it to `true` to play the selected range backward.

**For exact tuning**, treat semitones and cents as requests. The granular renderer can produce several nearby peaks on sustained tones. Check the exported pitch against the intended frequency before claiming a precise interval. For a new pure tone, set `hz` directly on a custom sine layer.

### Formant Tract · `formant`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Throat | `formantShift` | -100…100 % | 1 | 0 | Moves all three vowel resonances together. Negative suggests a larger throat, positive a smaller one. Preserves the underlying note. |
| F1 | `f1Hz` | 250…950 Hz | 10 | 520 | Moves the lowest vowel band. Raise for a more open vowel, lower for a more closed one. |
| F2 | `f2Hz` | 700…2600 Hz | 20 | 1480 | Moves the middle vowel band. Higher tends toward a more forward, brighter vowel. |
| F3 | `f3Hz` | 1800…3800 Hz | 25 | 2550 | Moves upper vowel color. Sweep to relocate a nasal or piercing emphasis. |
| Resonance | `formantQ` | 1.5…14 Q | 0.5 | 5.5 | Higher narrows the three bands. Lower broadens them. Needs active formant coloration. |
| Breath | `breathMix` | 0…100 % | 1 | 0 | Adds noise that follows signal level. Raise for an airy texture, lower if hiss obscures details. |

With Throat at zero, the resonant bands stay dry until the sum of absolute F1, F2 and F3 offsets from defaults exceeds 25 Hz. Moving Resonance alone will not activate them. Breath works independently.

### Filter & Tilt · `filter`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| HPF | `highpassHz` | 20…2400 Hz | 10 | 20 | Raise to remove more low end. Lower to restore weight. |
| LPF | `lowpassHz` | 600…18000 Hz | 100 | 18000 | Lower to remove more high end. Raise to restore air. For a normal passband keep HPF below LPF. |
| Q Peak | `filterQ` | 0.5…10 Q | 0.1 | 0.7 | Raises emphasis near both cutoffs. Reduce if the filter whistles or rings. |
| Tilt | `spectralTiltDb` | -12…12 dB | 0.5 | 0 | Positive lifts highs and cuts lows around 1 kHz. Negative darkens the balance. |

### 3-Band EQ · `eq`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Bass | `bassDb` | -18…18 dB | 0.5 | 0 | Low shelf at 220 Hz. Add weight or cut boom. |
| Mid | `midDb` | -18…18 dB | 0.5 | 0 | Peak around 1.35 kHz. Boost for presence or cut a nasal edge. |
| Treble | `trebleDb` | -18…18 dB | 0.5 | 0 | High shelf at 4.2 kHz. Boost for detail or cut harshness. |

### Drive & Crush · `drive`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Saturation | `drivePercent` | 0…100 % | 1 | 0 | Increasing the curve bends peaks and adds harmonics. Even low settings can change level sharply. Compare at matched loudness. |
| Wavefold | `wavefoldPercent` | 0…100 % | 1 | 0 | Folds louder peaks into extra harmonics. Raise for a buzzy texture. Back off to recover a clean attack. |
| Bit Depth | `bitDepth` | 2…16 bits | 1 | 16 | Lower for coarse amplitude steps and gritty fades. 16 disables crushing. The exported WAV format is separate. |
| Decimate | `decimateFactor` | 1…24 × | 1 | 1 | Higher holds each value for more samples, increasing aliasing. 1 keeps every sample. |

### Ring & Comb · `ringcomb`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Ring Hz | `ringFreqHz` | 10…600 Hz | 2 | 50 | Higher spreads the metallic sidebands farther from the source frequencies. Needs Ring Mix above zero. |
| Ring Mix | `ringMix` | 0…100 % | 1 | 0 | Blends in ring modulation. At 100 the dry component of this stage disappears. |
| Comb Hz | `combFreqHz` | 60…1200 Hz | 5 | 220 | Higher shortens the resonating delay and widens the spacing between peaks. Needs Comb Mix above zero. |
| Comb Mix | `combMix` | 0…90 % | 1 | 0 | Adds a delayed copy and feedback. Raise for hollow ringing, lower to shorten it. |

### Dynamics · `dynamics`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Comp | `compPercent` | 0…100 % | 1 | 25 | Higher lowers the threshold, increases ratio and adds makeup gain. Use 0 for a 1:1 ratio. |
| Punch | `transientPunch` | -100…100 % | 2 | 0 | Positive accentuates fast attacks. Negative rounds them off. Check peaks after a boost. |
| Gate | `gateDb` | -70…-18 dB | 1 | -70 | Raise toward −18 to suppress more quiet signal. At −68 or lower the gate is off. Too high cuts tails. |
| Tremolo | `tremDepth` | 0…100 % | 1 | 0 | Adds rhythmic drops in volume. At 100 the troughs can reach silence. |
| Trem Hz | `tremRateHz` | 0.5…20 Hz | 0.5 | 6 | Sets volume pulses per second. Needs Tremolo depth above zero. |
| Output | `gainPercent` | 0…250 % | 5 | 100 | Scales the output. 100 is unity before compressor makeup. 0 mutes the render. |

Adding Dynamics starts with 25% compression. For tremolo or output gain alone, explicitly set `compPercent` to 0.

### Chorus & Width · `chorus`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Chorus | `chorusMix` | 0…100 % | 1 | 0 | Adds a slowly modulated delayed copy. Raise for shimmer or doubling, lower for a focused tone. |
| Haas Width | `haasWidth` | 0…100 % | 1 | 0 | Delays the right channel by up to 18 ms. Higher can widen the image or pull it left. Check mono. |
| Pan | `pan` | -100…100 | 2 | 0 | Negative favors left, positive right. Zero centers the balance. |

### Space & Echo · `space`

| Slider | Knob | Range | Step | Default | What changes |
| --- | --- | --- | ---: | ---: | --- |
| Reverb | `reverbPercent` | 0…100 % | 1 | 10 | Adds room reflections and reduces the dry level. Set 0 explicitly for delay alone. |
| Delay Mix | `delayPercent` | 0…85 % | 1 | 0 | Raises echo level and feedback together. Set 0 to remove the echo. |
| Delay ms | `delayTimeMs` | 40…750 ms | 10 | 240 | Higher spaces repeats farther apart. Needs Delay Mix above zero. Use 60000 / BPM for quarter notes within range. |

Use `tail: true` to keep decay beyond the selection when Delay Mix, Reverb or Comb Mix exceeds 1%. Tail alone adds no effect. Time changes and tails count toward the two-minute edit limit.

### 3D Binaural · `spatial3d`

Use the top-level `spatial` object. It appends this module automatically unless already in the chain. See [spatial controls](studio-sliders.md#spatial-3d) for degrees, distance and motion.

```json
{"file":"voice.wav","spatial":{"sweep":[-65,65],"distance":1,"room":0}}
```
