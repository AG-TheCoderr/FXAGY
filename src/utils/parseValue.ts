/**
 * Postel's Law flexible numeric parameter parser:
 * Accepts human-entered shorthand such as "1.5k", "440Hz", "+6 dB", "-3.5st", "50%", "240ms"
 * and clamps cleanly into the module's valid [min, max] range snapped to step.
 */
export function parseFlexibleNumber(
  raw: string,
  min: number,
  max: number,
  step = 0.01
): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  // Match optional sign, number, optional 'k' multiplier, ignoring trailing units (hz, db, st, c, %, ms, x, q, s)
  const match = cleaned.match(/^([+-]?(?:\d+\.?\d*|\.\d+))\s*(k)?\s*(?:hz|db|st|c|%|ms|s|x|q|deg|°|m|cm)?$/);
  if (!match) return null;

  let val = Number(match[1]);
  if (!Number.isFinite(val)) return null;
  if (match[2] === 'k') {
    val *= 1000;
  }

  const clamped = Math.max(min, Math.min(max, val));
  if (step > 0) {
    const snapped = Math.round((clamped - min) / step) * step + min;
    const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
    return Number(Math.max(min, Math.min(max, snapped)).toFixed(decimals));
  }
  return clamped;
}
