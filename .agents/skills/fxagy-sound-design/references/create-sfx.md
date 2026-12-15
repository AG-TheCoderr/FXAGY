# Creating from silence

Pass structured arguments to `create_sfx`. You interpret the brief. The server uses FXAGY Modular, Mixer and FX Rack locally. It accepts no source file, prompt, URL, output name or arbitrary graph. Report unsupported techniques and use the studio when feasible.

| type | Default seconds | What changes |
| --- | ---: | --- |
| air_whoosh | 0.34 | Filtered pink body and brighter moving noise. Optional damped metal near the peak. |
| metallic_impact | 0.52 | Short strike, low thump and three inharmonic resonances. More weight lowers the modes. |
| ui_click | 0.075 | Short noise transient, soft low body and faint pitched detail. |
| pickup_chime | 0.66 | Three ascending notes with short upper partials. Weight lowers the register. |
| custom | 0.5 | Provide 1–8 independent layers. |

- `duration` is dry seconds, 0.04–3. `tail` defaults to false. True adds a seeded short room with 0.16 s extra render time. Leave off for dry assets.
- `brightness` and `weight` are 0–1, default 0.5. For air only, `edge` ranges from 0 (default, off) to 1. Start near 0.4 for subtle metal. A low edge can be masked by the air.
- `seed` is an integer from 0 to 4294967295, default 1. It varies noise and room excitation. A dry pure sine has no randomness. Expect repeatable creation on the same build and Chromium runtime. Studio and file effects can be random.
- `sweep` is a pair of azimuths from −180 to 180 degrees over the dry window. Negative is left. Omit for centered audio.
- Expect one text object containing `wav`, actual `seconds` and `recipe` paths for a new take. WAVs are 48 kHz stereo float32 with linked peak normalization. Read the local recipe for the request, duration, seed and resolved layers. It is not a studio patch. Keep the WAV itself.

## Briefs

Dry quick sword pass from left to right, with a trace of steel

```json
{"type":"air_whoosh","duration":0.31,"weight":0.38,"brightness":0.7,"edge":0.42,"sweep":[-60,60],"seed":17}
```

For a heavier, air-only alternative, increase weight, extend to 0.4 seconds and set edge to zero. Keep the seed to isolate changes.

```json
{"type":"ui_click","duration":0.064,"brightness":0.3,"weight":0.65}
```
```json
{"type":"pickup_chime","duration":0.57,"brightness":0.72,"tail":true}
```
```json
{"type":"metallic_impact","duration":0.42,"weight":0.8,"seed":23}
```

## Editing individual layers

Copy the recipe's layers into a new custom request with the same duration, seed, sweep and tail. Keep the order to preserve independent seed streams. Drop family controls. Edit only the layer you mean to change. For example, a low puff followed by a brighter metal flick

```json
{"type":"custom","duration":0.23,"seed":8,"layers":[
  {"generator":"pink","attack":0.067,"highpass":100,"lowpass":1250},
  {"generator":"metal","hz":1610,"start":0.059,"length":0.05,"attack":0.006,"gainDb":-19,"highpass":950,"lowpass":5200}
]}
```

Each layer uses a rising attack and decaying envelope with a final fade. Times are seconds. Start defaults to zero. Length defaults to the remaining window and must fit, minimum 0.012. Attack defaults to 0.002, range 0.002–2.5, leaving at least 0.01 for decay. Relative gainDb is −48 to 0, default 0. Peak scaling of the mix means a single layer's gain alone won't control delivery volume.

Use noise (white), pink, sine or metal (noise-excited modes). Only sine and metal require and accept hz, 50–4000 or 50–2400 respectively. Set highpass below lowpass, both 40–8000 Hz, defaults 40 and 7800. The noise lowpass opens to its maximum at the attack crest.
