/**
 * Enheter. Internt används SI: massa i kg, längd i m, kraft i N.
 * Presentation sker i kg / ton / mm / m.
 */

/** Standardtyngdacceleration (m/s²), ISO 80000-3 / CGPM 1901. */
export const G = 9.80665;

export const kgToN = (kg: number): number => kg * G;
export const nToKg = (n: number): number => n / G;
export const mmToM = (mm: number): number => mm / 1000;
export const mToMm = (m: number): number => m * 1000;
export const kgToTon = (kg: number): number => kg / 1000;

/** Formatera kg med svenskt tusentalsavgränsare (smalt mellanslag) */
export function fmtKg(kg: number, decimals = 0): string {
  return `${formatNumber(kg, decimals)} kg`;
}

export function fmtTon(kg: number, decimals = 2): string {
  return `${formatNumber(kg / 1000, decimals)} t`;
}

export function fmtMm(m: number): string {
  return `${formatNumber(m * 1000, 0)} mm`;
}

export function fmtPct(fraction: number, decimals = 1): string {
  return `${formatNumber(fraction * 100, decimals)} %`;
}

export function formatNumber(v: number, decimals = 0): string {
  if (!Number.isFinite(v)) return '–';
  return v.toLocaleString('sv-SE', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}
