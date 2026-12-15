import { z } from 'zod';

const unit = z.number().min(0).max(1);
const angle = z.number().min(-180).max(180);
const cutoff = z.number().min(40).max(8000);

export const sfxSchema = z.strictObject({
  type: z.enum(['air_whoosh', 'metallic_impact', 'ui_click', 'pickup_chime', 'custom']),
  duration: z.number().min(.04).max(3).optional().describe('Dry seconds'),
  brightness: unit.optional(),
  weight: unit.optional(),
  edge: unit.optional().describe('Whoosh only, metallic accent from 0 (off) to 1'),
  seed: z.number().int().min(0).max(0xffffffff).optional(),
  sweep: z.tuple([angle, angle]).optional().describe('Start/end degrees, negative left'),
  tail: z.boolean().optional().describe('Add a short room decay'),
  layers: z.array(z.strictObject({
    generator: z.enum(['noise', 'pink', 'metal', 'sine']),
    hz: z.number().min(50).max(4000).optional().describe('Required for metal (max 2400) or sine'),
    start: z.number().min(0).max(3).optional(),
    length: z.number().min(.012).max(3).optional(),
    attack: z.number().min(.002).max(2.5).optional(),
    gainDb: z.number().min(-48).max(0).optional(),
    highpass: cutoff.optional(),
    lowpass: cutoff.optional(),
  })).min(1).max(8).optional().describe('Custom only. Times in seconds, filters in Hz. Omit brightness/weight.'),
});
