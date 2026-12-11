export const EQ_WAVE_POINTS = 256;
export const EQ_MAX_HARMONICS = 24;
export const EQ_ENV_POINTS = 128;

export type EquationNotation = 'harmonic' | 'fourier' | 'symbolic' | 'code';

export interface FourierDecomposition {
  dc: number;
  cosA: Float32Array;
  sinB: Float32Array;
  ampC: Float32Array;
  phasePhi: Float32Array;
}

export interface ReconstructionResult {
  wave: Float32Array;
  rmse: number;
  fitPct: number;
}

export function computeFourierSeries(
  drawnWave: Float32Array,
  maxHarmonics = EQ_MAX_HARMONICS
): FourierDecomposition {
  const M = drawnWave.length;
  let sumDC = 0;
  for (let k = 0; k < M; k++) sumDC += drawnWave[k];
  const dc = sumDC / M;

  const cosA = new Float32Array(maxHarmonics + 1);
  const sinB = new Float32Array(maxHarmonics + 1);
  const ampC = new Float32Array(maxHarmonics + 1);
  const phasePhi = new Float32Array(maxHarmonics + 1);

  for (let n = 1; n <= maxHarmonics; n++) {
    let sumCos = 0;
    let sumSin = 0;
    const omegaN = (2 * Math.PI * n) / M;
    for (let k = 0; k < M; k++) {
      const y = drawnWave[k];
      const angle = omegaN * k;
      sumCos += y * Math.cos(angle);
      sumSin += y * Math.sin(angle);
    }
    const a_n = (2 / M) * sumCos;
    const b_n = (2 / M) * sumSin;
    cosA[n] = a_n;
    sinB[n] = b_n;
    ampC[n] = Math.sqrt(a_n * a_n + b_n * b_n);
    phasePhi[n] = Math.atan2(a_n, b_n);
  }

  return { dc, cosA, sinB, ampC, phasePhi };
}

export function reconstructFromHarmonics(
  dc: number,
  ampC: Float32Array,
  phasePhi: Float32Array,
  activeHarmonics: number,
  referenceWave?: Float32Array,
  points = EQ_WAVE_POINTS
): ReconstructionResult {
  const wave = new Float32Array(points);
  for (let k = 0; k < points; k++) {
    const theta = (2 * Math.PI * k) / points;
    let sum = dc;
    for (let n = 1; n <= activeHarmonics; n++) {
      sum += ampC[n] * Math.sin(n * theta + phasePhi[n]);
    }
    wave[k] = sum;
  }

  let errSq = 0;
  let sigSq = 0;
  if (referenceWave && referenceWave.length === points) {
    for (let k = 0; k < points; k++) {
      const diff = referenceWave[k] - wave[k];
      errSq += diff * diff;
      sigSq += referenceWave[k] * referenceWave[k];
    }
  }
  const rmse = Math.sqrt(errSq / points);
  const fitPct =
    sigSq > 1e-5
      ? Math.max(0, Math.min(100, (1 - Math.sqrt(errSq / sigSq)) * 100))
      : 100;

  return { wave, rmse, fitPct };
}

export function formatEquation(
  decomp: FourierDecomposition,
  activeHarmonics: number,
  f0: number,
  mode: EquationNotation
): string {
  const terms: string[] = [];
  if (Math.abs(decomp.dc) >= 0.015) {
    terms.push(decomp.dc.toFixed(3));
  }

  for (let n = 1; n <= activeHarmonics; n++) {
    const c = decomp.ampC[n];
    if (c < 0.012) continue;
    const phi = decomp.phasePhi[n];
    const a = decomp.cosA[n];
    const b = decomp.sinB[n];
    const freqN = (n * f0).toFixed(1);

    if (mode === 'harmonic') {
      const phiStr =
        Math.abs(phi) < 0.02
          ? ''
          : phi > 0
            ? ` + ${phi.toFixed(2)}`
            : ` - ${Math.abs(phi).toFixed(2)}`;
      terms.push(`${c.toFixed(3)}·sin(2π·${freqN}·t${phiStr})`);
    } else if (mode === 'fourier') {
      if (Math.abs(a) >= 0.012) {
        terms.push(`${a >= 0 && terms.length > 0 ? '+' : ''}${a.toFixed(3)}·cos(2π·${freqN}·t)`);
      }
      if (Math.abs(b) >= 0.012) {
        terms.push(`${b >= 0 && terms.length > 0 ? '+' : ''}${b.toFixed(3)}·sin(2π·${freqN}·t)`);
      }
    } else if (mode === 'symbolic') {
      const nStr = n === 1 ? 'ωt' : `${n}ωt`;
      const phiStr =
        Math.abs(phi) < 0.02
          ? ''
          : phi > 0
            ? ` + ${phi.toFixed(2)}`
            : ` - ${Math.abs(phi).toFixed(2)}`;
      terms.push(`${c.toFixed(3)}·sin(${nStr}${phiStr})`);
    } else {
      const omegaVal = (2 * Math.PI * n * f0).toFixed(2);
      const phiStr =
        Math.abs(phi) < 0.01
          ? ''
          : phi >= 0
            ? ` + ${phi.toFixed(3)}`
            : ` - ${Math.abs(phi).toFixed(3)}`;
      terms.push(`${c.toFixed(4)} * Math.sin(${omegaVal} * t${phiStr})`);
    }
  }

  if (terms.length === 0) return mode === 'code' ? 'const y = 0.0;' : 'y(t) = 0';
  if (mode === 'code') return `const y = ${terms.join(' + ')};`;
  if (mode === 'fourier') return `y(t) = ${terms.join(' ')}`;
  if (mode === 'symbolic') return `y(t) = ${terms.join(' + ')}   [ω = 2π·${f0}]`;
  return `y(t) = ${terms.join(' + ')}`;
}

export function generatePresetWave(
  shape: 'sine' | 'saw' | 'square' | 'glottal',
  points = EQ_WAVE_POINTS
): Float32Array {
  const wave = new Float32Array(points);
  for (let k = 0; k < points; k++) {
    const theta = (2 * Math.PI * k) / points;
    const norm = k / points;
    if (shape === 'sine') {
      wave[k] = Math.sin(theta);
    } else if (shape === 'saw') {
      wave[k] = 1.0 - 2.0 * norm;
    } else if (shape === 'square') {
      wave[k] = norm < 0.5 ? 0.9 : -0.9;
    } else {
      let g = 0;
      if (norm < 0.4) {
        g = 0.5 * (1 - Math.cos((Math.PI * norm) / 0.4));
      } else if (norm < 0.6) {
        g = Math.cos((Math.PI * (norm - 0.4)) / (2 * 0.2));
      }
      wave[k] = g * 1.6 - 0.55;
    }
  }
  return wave;
}

export function generatePresetEnvelope(
  preset: 'pluck' | 'laser' | 'riser',
  points = EQ_ENV_POINTS
): { amp: Float32Array; pitch: Float32Array } {
  const amp = new Float32Array(points);
  const pitch = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const u = i / (points - 1);
    if (preset === 'pluck') {
      amp[i] = Math.pow(1 - u, 2.4);
      pitch[i] = 1.0 + 0.15 * Math.exp(-u * 18);
    } else if (preset === 'laser') {
      amp[i] = Math.pow(1 - u, 1.3);
      pitch[i] = 2.2 * Math.exp(-u * 2.8) + 0.25;
    } else {
      amp[i] = Math.sin(Math.PI * Math.pow(u, 0.85));
      pitch[i] = 0.5 + 1.5 * (u * u);
    }
  }
  return { amp, pitch };
}

export function evaluateMathExpression(
  exprStr: string,
  points = EQ_WAVE_POINTS
): Float32Array | null {
  const clean = exprStr.trim();
  // Safe allowlist check: only math tokens, identifiers, numbers, and arithmetic
  if (!clean || /[^a-zA-Z0-9_+\-*/().,\s^]/.test(clean)) return null;
  const allowedIds = new Set([
    'w',
    't',
    'sin',
    'cos',
    'tan',
    'tanh',
    'abs',
    'sign',
    'exp',
    'pow',
    'sqrt',
    'pi',
    'PI',
  ]);
  const tokens = clean.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  for (const tok of tokens) {
    if (!allowedIds.has(tok)) return null;
  }

  try {
    const normalized = clean.replace(/\bpi\b/g, 'PI').replace(/\^/g, '**');
    const fn = new Function(
      'w',
      't',
      'sin',
      'cos',
      'tan',
      'tanh',
      'abs',
      'sign',
      'exp',
      'pow',
      'sqrt',
      'PI',
      `"use strict"; return (${normalized});`
    );

    const temp = new Float32Array(points);
    let maxAbs = 0;
    for (let k = 0; k < points; k++) {
      const w = (2 * Math.PI * k) / points;
      const t = k / points;
      const val = Number(
        fn(
          w,
          t,
          Math.sin,
          Math.cos,
          Math.tan,
          Math.tanh,
          Math.abs,
          Math.sign,
          Math.exp,
          Math.pow,
          Math.sqrt,
          Math.PI
        )
      );
      temp[k] = Number.isFinite(val) ? val : 0;
      if (Math.abs(temp[k]) > maxAbs) maxAbs = Math.abs(temp[k]);
    }
    const scale = maxAbs > 1e-4 ? 1.0 / maxAbs : 1.0;
    for (let k = 0; k < points; k++) temp[k] *= scale;
    return temp;
  } catch {
    return null;
  }
}
