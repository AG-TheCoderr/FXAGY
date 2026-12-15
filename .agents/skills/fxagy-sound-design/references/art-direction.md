# Thinking like a sound effects artist

Use this for a scene, an evocative adjective or a take that feels wrong. Keep the planning brief. Give the user the sound and a useful listening cue.

## Direct the scene

1. **Watch the action in your head with the sound off.** What would someone miss? Decide what a listener should infer with their eyes shut. Pick one event that matters most and one plausible misreading to avoid.
2. **Choose whose ears we're using.** Up close, a fingernail catching a seam can be the whole story. Across a room, keep the larger movement and lose the tiny scrape. Leave room and positioning to the game if it supplies them.
3. **Perform the rhythm.** Tap or mouth it. Where does the effort start, what frame changes the state, and how soon can the next event happen? Put the defining accent on that frame. For a reactive button, start immediately. Only use anticipation if the action gives you time.
4. **Borrow a gesture from another object.** Imagine a jar lid breaking its seal, a wet leaf peeling off glass or a ruler flexing and snapping back. Take just the useful behavior. A seal suggests rising pressure, a sudden cut and a small release. Design that envelope from silence using [creation controls](create-sfx.md).
5. **Give each layer a job.** Choose a leading sound. Add a detail only if it changes what the listener infers about material, force, emotion or movement. Imagine muting it. If the story survives intact and the mix clears up, leave it out. Silence can mark a change of state.

## Interpret the adjective in context

| Direction | First choice to try | What to listen for |
| --- | --- | --- |
| Heavy but quiet | Let resistance build before a short, low, damped release. | Can you feel effort at low volume? A long rumble may imply a much larger object. |
| Precious, used constantly | Keep one delicate bright detail above a soft body. Shorten the detail first on repeat. | Does every selection start sounding like a reward? Save the melody for a rarer event. |
| Uncanny but familiar | Keep the recognizable attack. Put a faint answering texture slightly later than a natural rebound. | Does it feel like a second actor? Move it closer if it suggests a second input. |
| Powerful on a small speaker | Give the low body a brief midrange edge at the same instant. | Does the action still read when bass disappears? A louder sub alone won't help. |

## One scene, two interpretations

> An old stone door unlocks in a quiet puzzle game. I should know I can push it now. The door hasn't moved. No victory tune.

The listener needs to hear resistance give way. The unlock frame is 180 ms into a visible animation. Reserve the long stone scrape for a later push. Both sketches are dry and centered. Each JSON block is one complete `create_sfx` request. Pick the interpretation that fits the world. Only render both when the choice matters.

### A · A buried latch catches

Imagine a stiff drawer bolt finding its socket. A short rasp leads into a low knock with a tiny hard edge. A much smaller return tick suggests the spring settling. If it reads as two unlocks, remove the return tick and keep the first knock in sync.

```json
{"type":"custom","duration":0.34,"seed":41,"layers":[
  {"generator":"pink","length":0.178,"attack":0.132,"gainDb":-10,"highpass":240,"lowpass":1950},
  {"generator":"pink","start":0.178,"length":0.112,"attack":0.004,"gainDb":0,"highpass":90,"lowpass":620},
  {"generator":"metal","start":0.178,"length":0.047,"attack":0.002,"hz":895,"gainDb":-8,"highpass":500,"lowpass":4200},
  {"generator":"noise","start":0.276,"length":0.064,"attack":0.003,"gainDb":-14,"highpass":650,"lowpass":3100}
]}
```

### B · A seal lets go

Imagine lifting a suction cup. Air draws inward and stops at the unlock frame. Leave a little gap before a rounded low release. The abrupt loss of pressure carries the cue. If it reads as a passing gust, shorten the rise and bring the low release closer to the cut. Keep the gap audible.

```json
{"type":"custom","duration":0.34,"seed":41,"layers":[
  {"generator":"pink","length":0.18,"attack":0.15,"gainDb":-2,"highpass":125,"lowpass":1350},
  {"generator":"noise","start":0.077,"length":0.103,"attack":0.085,"gainDb":-9,"highpass":1900,"lowpass":6600},
  {"generator":"pink","start":0.211,"length":0.129,"attack":0.008,"gainDb":0,"highpass":80,"lowpass":460}
]}
```

## Direct the revision

[Audition the exact files](design-and-audition.md) at similar perceived loudness when possible. Hide the labels for the first pass. What happened? What do you expect to happen next? Then play against the picture, dialogue or music if available. For a frequent cue, repeat it at the fastest likely rate. Listen for a detail that starts to annoy or masks the next action.

Keep what the listener liked. If they say “I like the weight, but it sounds like a cash register,” keep the low knock and timing, then shorten or remove the ringing edge. Use the second take for that correction if needed. A different noise seed alone doesn't explore a new idea. After two subjective takes, stop for feedback. If you cannot listen, state the intention and measured facts separately and leave the artistic verdict open.
