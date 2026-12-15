# Modular slider guide

Use full studio mode. Select the node and inspect its current sliders for exact bounds, step and value. The tables use parameter names as written in patch JSON. The inspector capitalizes the first letter, e.g. `modIndex` appears as **ModIndex**. These settings belong to nodes. For compact synthesis use [creation controls](create-sfx.md).

## Sources

For oscillators, `frequency` is the fundamental in Hz and `amplitude` scales the source. A connected frequency input replaces the frequency slider on the oscillator or string. Doubling frequency raises pitch by an octave.

| Node | What to change |
| --- | --- |
| Sine Osc | Raise `fmDepth` for stronger pitch modulation in Hz when the FM input is connected. With no modulation use `frequency` and `amplitude` for a pure tone. |
| Sawtooth Osc | Set `frequency` and `amplitude`. Offset `detune` in cents against another oscillator for beating or thickness. |
| Pulse Osc | Set `frequency` and `amplitude`. At `pulseWidth` 0.5 the wave is square. Move toward either extreme for a narrower, more nasal pulse. |
| FM Synth | Set carrier `frequency` and `amplitude`. `ratio` sets modulator frequency relative to the carrier. `modIndex` adds sidebands. Use a noninteger ratio for bell-like color and lower the index if it becomes harsh. |
| Noise Gen | `colorTilt` moves from bright white noise at 0 toward darker pink noise at 1. Rebalance `amplitude` after changing color. |
| Impulse Exciter | `rateHz` sets retrigger rate. More `brightness` slows the decay of each impulse. `amplitude` sets excitation strength. |
| Granular Cloud | `position` selects the tape area. `densityHz` changes grain rate, `pitchRatio` changes reading speed, `amplitude` sets level. Without more than 2048 tape samples the node substitutes a synthetic carrier. Disclose that limitation. |
| Karplus String | `frequency` tunes the pluck. Higher `damping` retains more energy and rings longer here. Higher `stiffness` smooths adjacent samples in the loop. The node can retrigger automatically. |
| Modal Resonator | Feed the excitation input. `frequency` tunes the lower mode, `structure` raises the second mode relative to it, and `decay` increases ringing. Shorten decay for a brief metallic edge. |
| Tape Player | `speed` changes reading rate and pitch together. `gain` sets playback level. Silent without Tape. |

## Motion and envelopes

| Node | What to change |
| --- | --- |
| ADSR Envelope | `attack` is rise time, `decay` the fall toward `sustain` level, and `release` the fade after gate off. Times are seconds. `loopAuto` 1 cycles without an external gate. Use 0 for a triggered one-shot. |
| LFO | `rateHz` controls repetition, `depth` the excursion. `shape` selects 0 sine, 1 triangle, 2 rising ramp or 3 square. Connect to a modulation input. |
| 8-Step Seq | `rateHz` sets steps per second. `baseFreq` tunes the pattern, `spreadSt` scales its range in semitones. |
| Random S&H | `rateHz` sets random updates per second. Higher `slew` smooths jumps, `depth` increases excursion. |
| Clock | Despite its name, `bpmHz` is cycles per second. At 2 Hz expect 120 pulses per minute. `gateDuty` sets the fraction held high. |
| Env Follower | Raise `sensitivity` to track quieter input. Increase `releaseMs` for a slower falling control signal. |
| Ctrl → Freq | `baseHz` is pitch at zero control. `octaveSpan` sets the octaves covered by a 0–1 signal. |
| Math Add | `scalarOffset` adds a fixed bias to the sum of both incoming controls. |

## Filters, effects and levels

For nodes with `mix`, 0 is dry and 1 fully processed. Confirm the signal actually passes through the node.

| Node | What to change |
| --- | --- |
| SVF Filter | `cutoffHz` sets the filter frequency. Choose LP, BP or HP output for lows, a band or highs. `resonance` emphasizes the cutoff. Signed `envModDepth` sets the sweep amount in Hz with cutoff modulation connected. |
| Ladder LP | Lower `cutoffHz` for less top end. Higher `resonance` emphasizes cutoff. More `drive` pushes the input into saturation. |
| VCA Amp | `baseGain` is the floor at zero modulation. `modAmount` scales the connected control. With no control, gain is the sum of both. |
| Audio Mixer | `gain1`, `gain2` and `gain3` scale the respective inputs before summing. Reduce individual contributions if the sum overloads. |
| Wavefolder | Higher `drive` adds folds, `asymmetry` biases the waveform, `mix` blends the result. |
| Freq Shifter | `shiftHz` sets sideband spacing. This node multiplies by a cosine, so both sidebands appear. Use `mix` for metallic texture. For musical transposition use Pitch instead. |
| Bitcrusher | Lower `bits` for coarser levels or raise `downsample` to hold samples longer and add aliasing. |
| Feedback Delay | `delayMs` sets repeat spacing, `feedback` increases repeat persistence, `mix` controls the wet balance. |
| Hall Reverb | Higher `decaySize` increases feedback. Higher `damping` shortens the tail. `mix` blends the reflections. |
| Compressor | Lower the linear `threshold` to catch more signal. Increase `ratio` for stronger reduction. `makeup` scales the result. |
| Master Output | `masterGain` controls the output level. `limiter` 1 soft-saturates peaks, 0 hard-clamps them. Reduce upstream level before either flattens the attack. |

**If the sound never stops**, route the source through VCA Amp into Master Output. Connect ADSR to gain modulation. Set BaseGain 0, ModAmount 1, Sustain 0 and LoopAuto 0. Trigger the patch. Check for a parallel ungated route if the source persists. [Bounce, export and verify](studio-workflow.md).
