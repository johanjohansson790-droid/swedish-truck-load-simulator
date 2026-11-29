/**
 * Jämför regeldatat rad för rad med den sparade författningstexten
 * (docs/sources/trafikforordningen_4kap_bilagor_2026-11-27.txt). Fångar avskrivningsfel.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RoadClass } from '../src/cargo/scenario';
import { grossTableLimit } from '../src/regulations/se-data';

const text = readFileSync(new URL('../docs/sources/trafikforordningen_4kap_bilagor_2026-11-27.txt', import.meta.url), 'utf8');
const num = (s: string) => parseFloat(s.replace(',', '.'));

function rows(bilaga: number): { from: number; to: number; ton: number }[] {
  const start = text.indexOf(`Bilaga ${bilaga} till trafikförordningen`);
  const end = text.indexOf('Bilaga', start + 20);
  let part = text.slice(start, end > 0 ? end : undefined);
  const trailer = part.indexOf('För en släpvagn');
  if (trailer > 0) part = part.slice(0, trailer);
  const out: { from: number; to: number; ton: number }[] = [];
  for (const line of part.split('\n')) {
    let m = /^mindre än\s+([\d,]+)\s+([\d,]+)\s*$/.exec(line.trim());
    if (m) out.push({ from: 0, to: num(m[1]!), ton: num(m[2]!) });
    m = /^([\d,]+) men inte\s+([\d,]+)\s+([\d,]+)\s*$/.exec(line.trim());
    if (m) out.push({ from: num(m[1]!), to: num(m[2]!), ton: num(m[3]!) });
    m = /^([\d,]+) och större\s+([\d,]+)\s*$/.exec(line.trim());
    if (m) out.push({ from: num(m[1]!), to: Infinity, ton: num(m[2]!) });
  }
  return out;
}

describe.each([
  [1, 'BK1', 46],
  [2, 'BK2', 64],
  [3, 'BK3', 51],
  [4, 'BK4', 56],
] as [number, RoadClass, number][])('Bilaga %i (%s) mot författningstext', (b, bk, expectedRows) => {
  const r = rows(b);
  it(`innehåller ${expectedRows} tabellrader`, () => expect(r.length).toBe(expectedRows));
  it('varje rad: nedre gräns, mittpunkt och strax under övre gräns', () => {
    for (const row of r) {
      const probes = [row.from, row.to === Infinity ? row.from + 0.1 : (row.from + row.to) / 2, row.to === Infinity ? row.from + 0.15 : row.to - 0.001];
      for (const d of probes) expect(grossTableLimit(bk, d).limit, `${bk} d=${d}`).toBeCloseTo(row.ton * 1000, 6);
    }
  });
});

describe('Bilaga 1 – särskild tabell för släpvagn/dolly med påhängsvagn (≥ 6,6 m)', () => {
  it('stämmer med författningstexten', async () => {
    const { BK1_TRAILER_TABLE } = await import('../src/regulations/se-data');
    const part = text.slice(text.indexOf('För en släpvagn'), text.indexOf('Bruttovikten för ett motordrivet fordon'));
    const r: [number, number, number][] = [];
    for (const line of part.split('\n')) {
      let m = /^([\d,]+) men inte\s+([\d,]+)\s+([\d,]+)\s*$/.exec(line.trim());
      if (m) r.push([num(m[1]!), num(m[2]!), num(m[3]!)]);
      m = /^([\d,]+) och större\s+([\d,]+)\s*$/.exec(line.trim());
      if (m) r.push([num(m[1]!), Infinity, num(m[2]!)]);
    }
    expect(r).toEqual(BK1_TRAILER_TABLE.map((b) => [b.from, b.to, b.ton]));
  });
});

describe('4 kap. 13 § – minsta avstånd mellan kopplade fordon mot författningstext', () => {
  it('alla 4 rader och bärighetsklasser stämmer med den sparade texten', async () => {
    const { COUPLED_AXLE_MIN_SPACING } = await import('../src/regulations/se-data');
    const start = text.indexOf('\n13 §');
    const flat = text.slice(start, text.indexOf('\n14 §', start)).replace(/\s+/g, ' ');
    expect(flat).toContain('1. Båda axlarna är enkelaxlar 3 meter 3 meter 3 meter 3 meter');
    expect(flat).toContain('2. Den ena axeln är en enkelaxel och den andra ingår i en boggi eller trippelaxel 3 meter 4 meter 4 meter 3 meter');
    expect(flat).toContain('3. Axlarna ingår i var sin boggi 4 meter 4 meter 4 meter 4 meter');
    expect(flat).toContain('4. Den ena axeln ingår i en boggi och den andra i en trippelaxel eller båda i en trippelaxel 5 meter - - 4 meter');
    expect(COUPLED_AXLE_MIN_SPACING['single-single'].min_m).toEqual({ BK1: 3, BK2: 3, BK3: 3, BK4: 3 });
    expect(COUPLED_AXLE_MIN_SPACING['single-group'].min_m).toEqual({ BK1: 3, BK2: 4, BK3: 4, BK4: 3 });
    expect(COUPLED_AXLE_MIN_SPACING['bogie-bogie'].min_m).toEqual({ BK1: 4, BK2: 4, BK3: 4, BK4: 4 });
    expect(COUPLED_AXLE_MIN_SPACING['triple-group'].min_m).toEqual({ BK1: 5, BK2: null, BK3: null, BK4: 4 });
  });
});
