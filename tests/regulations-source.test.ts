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

describe('Lag (2001:559) om vägtrafikdefinitioner 2 § – boggi och trippelaxel mot författningstext', () => {
  const vtd = readFileSync(new URL('../docs/sources/vagtrafikdefinitioner_lag2001-559_2026-12-01.txt', import.meta.url), 'utf8');
  const definition = (term: string) => {
    const line = vtd.split('\n').find((l) => l.startsWith(`${term}\t`));
    expect(line, term).toBeTruthy();
    return line!.slice(term.length + 1).trim();
  };

  it('källtexten är sparad med version och ordagranna definitioner', () => {
    expect(vtd).toContain('ändrad t.o.m. SFS 2017:360');
    expect(definition('Boggi')).toBe('Två hjulaxlar på ett fordon med ett inbördes avstånd som är mindre än 2 meter.');
    expect(definition('Trippelaxel')).toBe(
      'Tre hjulaxlar på ett fordon med ett inbördes avstånd mellan den första och den tredje axeln som är mindre än 5 meter.',
    );
  });

  it('kodens gränser är exakt de i lagtexten (mindre än 2 m resp. 5 m)', async () => {
    const { AXLE_GROUP_DEFINITION } = await import('../src/regulations/se-data');
    const below = (term: string) => num(/mindre än ([\d,]+) meter\.$/.exec(definition(term))![1]!);
    expect(AXLE_GROUP_DEFINITION.bogieSpacingBelow_m).toBe(below('Boggi'));
    expect(AXLE_GROUP_DEFINITION.tripleSpanBelow_m).toBe(below('Trippelaxel'));
    expect(AXLE_GROUP_DEFINITION.source.verification).toBe('primary');
    expect(AXLE_GROUP_DEFINITION.source.ref).toContain('2001:559');
  });

  it('lag (1972:435) om överlastavgift 1 a § hänvisar till samma definitioner', () => {
    const fee = readFileSync(new URL('../docs/sources/overlastavgift_lag1972-435_2026-11-28.txt', import.meta.url), 'utf8');
    const part = fee.slice(fee.indexOf('1 a §'), fee.indexOf('Lag (2024:1090)'));
    expect(part.replace(/\s+/g, ' ')).toContain('samma betydelse som i lagen (2001:559) om vägtrafikdefinitioner');
  });

  it('gränsfall: boggi vid 1,999 m men inte vid 2,000 m; trippelaxel vid 4,999 m men inte vid 5,000 m', async () => {
    const { analyze } = await import('../src/analysis');
    const { trailerProfile } = await import('../src/trailerUnit');
    const { CMO123 } = await import('../src/vehicles/profiles/CMO123');
    const groupCheck = (v: typeof CMO123, groupId: string) =>
      analyze(v, [], { roadClass: 'BK1', lifted: [], samples: 0 }).evaluation!.checks.find((c) => c.id === `legal.group.${groupId}`)!;
    const withAxleAt = (base: typeof CMO123, id: string, pos: number) => {
      const v = structuredClone(base);
      v.axles.find((a) => a.id === id)!.position_mm = pos;
      return v;
    };

    const a2 = CMO123.axles.find((a) => a.id === 'A2')!.position_mm;
    const bogie1999 = groupCheck(withAxleAt(CMO123, 'A3', a2 + 1999), 'bogie');
    const bogie2000 = groupCheck(withAxleAt(CMO123, 'A3', a2 + 2000), 'bogie');
    expect(bogie1999.category).not.toBe('advisory');
    expect(bogie1999.limit).toBe(20000); // BK1 boggi 1,8 m eller större (TrF 4 kap. 12 § 2 e)
    expect(bogie2000.category).toBe('advisory');
    expect(bogie2000.limit).toBeNull();
    expect(bogie2000.source).toEqual(expect.objectContaining({ verification: 'primary' }));

    const full38 = trailerProfile('full38');
    const triple = full38.groups.find((g) => g.axleIds.length === 3)!;
    const first = full38.axles.find((a) => a.id === triple.axleIds[0])!.position_mm;
    const last = triple.axleIds[2]!;
    const triple4999 = groupCheck(withAxleAt(full38, last, first + 4999), triple.id);
    const triple5000 = groupCheck(withAxleAt(full38, last, first + 5000), triple.id);
    expect(triple4999.category).not.toBe('advisory');
    expect(triple5000.category).toBe('advisory');
    expect(triple5000.limit).toBeNull();
  });
});

describe('Bilaga 1 och 2 – tillägg för alternativt bränsle och utsläppsfri drift mot författningstext', () => {
  it('bilaga 1 (a, c, e) och bilaga 2 (a) medger +1 t resp. +2 t i källtexten och se-data.ts', async () => {
    const { ALTERNATIVE_FUEL_GROSS_BONUS, MOTOR_VEHICLE_AXLE_COUNT_CAP } = await import('../src/regulations/se-data');
    const b1Start = text.indexOf('Bilaga 1 till trafikförordningen');
    const b2Start = text.indexOf('Bilaga 2 till trafikförordningen');
    const b3Start = text.indexOf('Bilaga 3 till trafikförordningen');
    const b1Flat = text.slice(b1Start, b2Start).replace(/\s+/g, ' ');
    const b2Flat = text.slice(b2Start, b3Start).replace(/\s+/g, ' ');

    expect(b1Flat).toContain(
      'Om ett motorfordon drivs helt eller delvis med alternativt bränsle får de bruttovikter som anges i a, c och e överskridas med den extra vikt som tekniken för det alternativa bränslet kräver. Bruttovikten får dock inte överskridas med mer än ett ton eller, om driften är utsläppsfri, två ton.',
    );
    expect(b2Flat).toContain(
      'Om ett motordrivet fordon drivs helt eller delvis med alternativt bränsle får den bruttovikt som anges i a överskridas med den extra vikt som tekniken för det alternativa bränslet kräver. Bruttovikten får dock inte överskridas med mer än ett ton eller, om driften är utsläppsfri, två ton.',
    );
    expect(ALTERNATIVE_FUEL_GROSS_BONUS.maxAlternativeFuel_kg).toBe(1000);
    expect(ALTERNATIVE_FUEL_GROSS_BONUS.maxZeroEmission_kg).toBe(2000);
    expect(ALTERNATIVE_FUEL_GROSS_BONUS.source.verification).toBe('primary');

    const cap2Bk12 = MOTOR_VEHICLE_AXLE_COUNT_CAP.find((c) => c.axles === 2 && !c.bus)!;
    const cap3Bk1 = MOTOR_VEHICLE_AXLE_COUNT_CAP.find((c) => c.axles === 3 && !c.bus)!;
    const cap4Bk1 = MOTOR_VEHICLE_AXLE_COUNT_CAP.find((c) => c.axles === 4 && !c.bus)!;
    expect(cap2Bk12.altFuelEligible).toBe(true);
    expect(cap3Bk1.altFuelEligible).toBe(true);
    expect(cap4Bk1.altFuelEligible).toBeFalsy();
  });
});
