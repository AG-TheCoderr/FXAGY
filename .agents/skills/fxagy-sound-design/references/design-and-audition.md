# Design and audition

## Build a sound that matches the action

Choose a target the ear can judge: “one fast swing, no impact, mostly air with a faint blade edge” is more useful than “realistic SFX.” Separate the layers by what they contribute. Set duration and envelope before chasing a preset. The numbers below are starting points, not quality targets.

### Example: dry melee swing for a game, from silence

- **Air body:** Build filtered broadband noise, not a steady oscillator. Shape it with a quick rise, a clear crest, and a short falling tail. Move the filter with the envelope so the air changes color as it passes.
- **Blade edge:** Add a brief, quieter burst of higher detail around the crest. A lightly excited, quickly damped resonator can give an edge, but the blade should not keep ringing after the swing. When it sounds like a laser, reduce or remove the resonator before adding effects.
- **Movement:** Add only subtle stereo motion if the game benefits from it. Keep a centered version when the game engine handles position itself. No impact layer unless the sound represents contact.
- Start with a roughly 0.25–0.5-second candidate. Compare an air-only take and one with a low metallic accent. If the user says the old version sounds electronic, change the source/envelope or remove that layer. Do not submit an EQ-only variation as a redesign.

### Other quick reference briefs

- **UI selection:** One soft transient with no long tail; test at intended playback volume and after repeat triggers. Use a short pitched layer only if the interface calls for tonal feedback.
- **Metallic pickup or magic cue:** Separate the initial strike from the pitched decay. Give the two layers different envelopes and tune them for the cue instead of increasing the limiter.
- **Voice cleanup:** Fix unwanted edges and peaks first; preserve consonants and natural pauses. Start with clear or warm. Compare midrange cut, compression and loudness at matched playback level. Edge trimming is not de-noise, de-essing, or transcript-aware editing.
- **Spatial flyby:** Make a convincing centered source first, then tune trajectory and depth. Confirm that the motion follows the brief and that the quietest moment is intentional.

## Acceptance before share

1. Decode the exact output. Check duration, channel layout, peak, unsafe clipping, unexpected silence, DC offset and whether the end stops sharply at a high level. `wav_report.py` provides inexpensive checks. Metrics are evidence of file behavior, not of realism or timbre.
2. If you can actually audition, compare at similar playback level. Listen for onset, body, tail, unwanted ringing, awkward edits, and whether a layer masks what matters. For spatial effects, listen in stereo; for game/UI cues, also check whether the centered version still reads.
3. Revise the specific issue once identified. If two reasonable variants remain or you cannot audition, give the user the choices and say what is unverified. Do not claim an effect matches an external reference without comparing to the authorized reference.
4. Preserve the exact chosen render. Label previews and finals honestly. Creation seeds its noise and room. Other tools can generate fresh modulation or reverb, and changing bit depth changes the encoded samples. A dry-first short preview can also differ from the same stretch of an effect rendered over the whole clip.

## Verify the specific revision

For a timed accent, read the recipe's start, attack and length. Check the crest and compare neighboring frequency bands in the same time window. A spectral peak can suggest a ringing mode but cannot tell you whether the glint sounds right. Compare the air outside that window with levels matched. Changing or disabling metal can change global normalization even if the air tracks are identical.

For a sweep, compare channel energy in the first and last active portions. A whole-file average near zero can hide motion. If FFmpeg is available, these commands show per-channel RMS for a 330 ms example. The original WAV is read only.

```sh
ffmpeg -hide_banner -i take.wav -af 'atrim=start=0.03:end=0.09,astats=reset=0' -f null -
ffmpeg -hide_banner -i take.wav -af 'atrim=start=0.21:end=0.27,astats=reset=0' -f null -
```

For left to right, channel 1 should dominate early and channel 2 late. Verify your chosen file's digest before and after copying it for delivery.
