/**
 * Osäkerhetsanalys: Monte Carlo med deterministiskt frö (reproducerbart).
 * Indataparametrar varieras likformigt inom ±osäkerhet. Generisk: anroparen
 * levererar en funktion som bygger modell + laster från ett slumptal.
 */

/** Mulberry32 – liten, snabb, deterministisk PRNG (period 2^32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Likformigt i [−1, 1] */
export const sym = (rng: () => number): number => rng() * 2 - 1;

export interface Stats {
  mean: number;
  min: number;
  max: number;
  p025: number;
  p975: number;
  n: number;
}

export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function stats(values: number[]): Stats {
  const s = [...values].sort((a, b) => a - b);
  return {
    mean: s.reduce((a, b) => a + b, 0) / (s.length || 1),
    min: s[0] ?? NaN,
    max: s[s.length - 1] ?? NaN,
    p025: quantile(s, 0.025),
    p975: quantile(s, 0.975),
    n: s.length,
  };
}

/**
 * Kör n stickprov. sample(rng) returnerar en post med namngivna utfall (eller null om
 * stickprovet var ogiltigt, t.ex. orimligt lastfall). Resultat: statistik per nyckel.
 */
export function monteCarlo(n: number, seed: number, sample: (rng: () => number) => Record<string, number> | null): {
  stats: Record<string, Stats>;
  invalid: number;
} {
  const rng = mulberry32(seed);
  const acc: Record<string, number[]> = {};
  let invalid = 0;
  for (let i = 0; i < n; i++) {
    const r = sample(rng);
    if (!r) {
      invalid++;
      continue;
    }
    for (const [k, v] of Object.entries(r)) (acc[k] ??= []).push(v);
  }
  const out: Record<string, Stats> = {};
  for (const [k, v] of Object.entries(acc)) out[k] = stats(v);
  return { stats: out, invalid };
}
