# Soft ambience and clear foreground

Decide what the listener should notice first and what they should notice only when it disappears. In a reading room, wind at the window can make the room feel sheltered. The small snap of a lamp switch tells us someone is still awake.

## Place the listener

| Role | Design choice | If it draws the wrong attention |
| --- | --- | --- |
| Background ambience | Give the place a continuous texture. Start with softly filtered pink noise for distant air. Overlap slow, uneven changes so it breathes without a beat. | If it sounds like repeated gusts, stagger the crests and soften the changes. If it hisses like static, tame the upper band. |
| Optional middle distance | Add one occasional detail that locates the scene, such as a faint window rattle during a gust. Leave clear gaps. | If it sounds like a second player action, soften its onset, move it away from the main cue or omit it. |
| Foreground action | Keep the identifying gesture clear and in sync. A close switch needs a short snap and a little body. A close whisper can lead through fine detail and a quiet space around it. | If it feels far away, shorten the reflections and restore the leading edge. If it hurts, soften the sharp layer while keeping the body. |

“Front” can also mean directly ahead. For that placement see [Spatial 3D](studio-sliders.md#spatial-3d) and use azimuth 0°. A source straight ahead can still be distant. For a game that positions sounds at runtime, keep the source dry and centered unless asked otherwise.

## Balance by ear

1. Set the foreground at a comfortable playback level. Bring the background up just until the place is recognizable. For an ambience-only brief, let the environment carry the scene and leave out attention-grabbing events.
2. As a starting point for similarly peaked layers, try the bed 12–20 dB below the main action. Continuous noise can mask a brief cue even at low peak levels. Adjust in 2–3 dB steps. The right balance depends on playback level, duration and frequency overlap.
3. If the action disappears, first make space where it matters. Move a background accent off the action frame or take some brightness out of the bed. For speech, protect consonants. For a soft footstep, leave room for the scuff. Avoid cutting the ambience to silence with each action.
4. Listen quietly, then check in mono. Mute the bed briefly in the Mixer. Does the place disappear while the action stays clear? Mute the action. Is the ambience still natural through that moment? Restore the intended mutes before export. For a storm that becomes the threat, let the wind take focus deliberately.

## One mixed scene from silence

> Wind outside a closed window. A lamp clicks on close to me at 1.35 seconds. The room stays quiet.

Use one `create_sfx` call. The first two layers suggest distant moving air. Their crests fall on either side of the action. The next two give the switch a short, hard edge and a lower body. The last layer suggests the mechanism settling.

```json
{"type":"custom","duration":3,"seed":73,"layers":[
  {"generator":"pink","length":2.65,"attack":0.69,"gainDb":-15,"highpass":95,"lowpass":1050},
  {"generator":"pink","start":0.38,"length":2.62,"attack":1.56,"gainDb":-17,"highpass":240,"lowpass":1580},
  {"generator":"noise","start":1.35,"length":0.026,"attack":0.002,"gainDb":-3,"highpass":1250,"lowpass":5700},
  {"generator":"pink","start":1.352,"length":0.073,"attack":0.004,"gainDb":0,"highpass":205,"lowpass":1150},
  {"generator":"metal","hz":1530,"start":1.395,"length":0.038,"attack":0.002,"gainDb":-14,"highpass":770,"lowpass":3900}
]}
```

To check the timing without audition, compare equal windows before, during and after the click. With FFmpeg installed, run this against the actual output path.

```sh
for start in 1.23 1.35 1.47; do
  ffmpeg -hide_banner -i scene.wav -af "atrim=start=$start:duration=0.08,astats=reset=0" -f null - 2>&1 | grep "RMS level dB" | tail -1
done
```

The example measured about −30, −15 and −30 dBFS RMS respectively. This shows a brief increase in the mixed signal. It cannot tell you whether the switch feels close. [Audition the saved WAV](design-and-audition.md) when possible.

## Delivery limits

- **Short scene.** [Custom layers](create-sfx.md) share a dry window of up to 3 seconds. The final mix is peak normalized. Use relative `gainDb` inside the mix. A sweep or room tail applies to the whole mix, so avoid sweeping the wind along with a moving foreground object.
- **Separate assets.** Normalization means a quiet layer rendered alone can come back at full peak. Set the balance on separate [Mixer tracks](studio-sliders.md#mixer) or in the game. For existing approved tracks, align the clips, set track Volume and Pan independently, then [export Mixdown](studio-workflow.md). Master Gain changes both. A flattened WAV has no independently adjustable layers.
- **Long ambience or seamless loops.** This example fades in and out. Repeating it would pulse and retrigger the switch. Keep triggered actions out of the loop. For a longer bed use the full studio to overlap different textures with staggered fades, then check repeated joins for a dip, click or recurring accent. If you cannot make and verify the loop, label the result as a sketch.
