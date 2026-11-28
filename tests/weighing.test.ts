/**
 * Kontrollvägning och överlastavgift.
 * Avgifterna är handräknade enligt lag (1972:435) om överlastavgift 2, 3 och 5 §§ (lydelse t.o.m. SFS 2024:1090):
 *   avrunda överlasten nedåt till hela 100 kg, dra 1 000 kg per axel (bruttovikt: fördela lika, dra 500 kg per axel),
 *   grundbelopp 2 000 kr + 400/600/800/1 000 kr per 100 kg för delarna 100–2 000/2 100–4 000/4 100–6 000/6 100– kg.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import { feeFromOverloads, overloadFee, overloadProbability, tableFee, weigh } from '../src/game/weighing';
import { evaluate } from '../src/regulations/evaluate';
import { cloneProfile } from '../src/vehicles/registry';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const o = { roadClass: 'BK1' as const, lifted: [] as string[] };

describe('Avgiftstabellen (2 § andra stycket)', () => {
  it('progressiv per del av överlasten', () => {
    expect(tableFee(0)).toBe(0);
    expect(tableFee(100)).toBe(400);
    expect(tableFee(2000)).toBe(8000); // 20 × 400
    expect(tableFee(2100)).toBe(8600); // + 1 × 600
    expect(tableFee(4000)).toBe(20000); // 8 000 + 20 × 600
    expect(tableFee(4100)).toBe(20800); // + 1 × 800
    expect(tableFee(6000)).toBe(36000); // 20 000 + 20 × 800
    expect(tableFee(6300)).toBe(39000); // + 3 × 1 000
  });
});

describe('Avgiftspliktig överlast', () => {
  it('axel 3 050 kg över: 3 000 − 1 000 = 2 000 kg → 8 000 + grundbelopp 2 000 = 10 000 kr', () => {
    const f = feeFromOverloads([{ label: 'A1', overKg: 3050, axles: 1 }], null);
    expect(f.axleLines[0]).toMatchObject({ roundedKg: 3000, deductionKg: 1000, chargeableKg: 2000, fee: 8000 });
    expect(f.total).toBe(10000);
    expect(f.basis).toBe('axle');
  });

  it('boggi 3 250 kg över: 3 200 − 2 × 1 000 = 1 200 kg → 4 800 + 2 000 = 6 800 kr', () => {
    expect(feeFromOverloads([{ label: 'Boggi', overKg: 3250, axles: 2 }], null).total).toBe(6800);
  });

  it('överlast inom avdraget ger ingen avgift (1 099 kg på en axel → 1 000 − 1 000 = 0)', () => {
    const f = feeFromOverloads([{ label: 'A2', overKg: 1099, axles: 1 }], null);
    expect(f.total).toBe(0);
    expect(f.basis).toBeNull();
  });

  it('bruttovikt 3 000 kg över på 3 axlar: 1 000 per axel − 500 = 500 kg → 3 × 2 000 + 2 000 = 8 000 kr', () => {
    const f = feeFromOverloads([], { overKg: 3000, nAxles: 3 });
    expect(f.grossLines.map((l) => l.chargeableKg)).toEqual([500, 500, 500]);
    expect(f.total).toBe(8000);
  });

  it('bruttovikt 1 400 kg över på 3 axlar: 466 kg per axel → 400 − 500 < 0 → ingen avgift', () => {
    expect(feeFromOverloads([], { overKg: 1400, nAxles: 3 }).total).toBe(0);
  });

  it('både axel och bruttovikt överskridna: det högsta beloppet (5 §)', () => {
    const f = feeFromOverloads([{ label: 'A1', overKg: 3050, axles: 1 }], { overKg: 3000, nAxles: 3 });
    expect(f.axleBased).toBe(10000);
    expect(f.grossBased).toBe(8000);
    expect(f.total).toBe(10000);
  });

  it('flera enheter: ett grundbelopp, avgift per enhet', () => {
    const f = feeFromOverloads(
      [
        { label: 'A1', overKg: 3050, axles: 1 }, // 2 000 kg → 8 000
        { label: 'Boggi', overKg: 2350, axles: 2 }, // 2 300 − 2 000 = 300 → 1 200
      ],
      null,
    );
    expect(f.total).toBe(2000 + 8000 + 1200);
  });
});

describe('Avgift ur regelutvärdering för CMO123 (BK1)', () => {
  const ev = (a1: number, a2: number, a3: number) => {
    const g = a1 + a2 + a3;
    return evaluate({
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      axleLoads: { A1: { nominal: a1, low: a1, high: a1 }, A2: { nominal: a2, low: a2, high: a2 }, A3: { nominal: a3, low: a3, high: a3 } },
      gross: { nominal: g, low: g, high: g },
      payload: { nominal: 0, low: 0, high: 0 },
      physicallyValid: true,
    });
  };

  it('A1 12 050 kg mot registrets 9 000 kg (lägre än vägens 10 000): 10 000 kr', () => {
    const f = overloadFee(CMO123, ev(12050, 8000, 5000), []);
    expect(f.axleLines.map((l) => [l.label, l.overKg])).toEqual([['Axeltryck A1', 3050]]);
    expect(f.total).toBe(10000);
  });

  it('boggi 21 300 kg mot 19 000 kg (A2 12 000 över 11 500 med 500 kg): bara boggin blir avgiftspliktig, 3 200 kr', () => {
    const f = overloadFee(CMO123, ev(6000, 12000, 9300), []);
    const lines = Object.fromEntries(f.axleLines.map((l) => [l.label, l.chargeableKg]));
    expect(lines['Axeltryck A2']).toBe(0); // 500 − 1 000
    expect(lines['Boggitryck A2+A3']).toBe(300); // 2 300 − 2 000
    expect(f.total).toBe(2000 + 1200);
  });

  it('inom alla gränser: ingen avgift', () => {
    expect(overloadFee(CMO123, ev(6000, 9000, 5000), []).total).toBe(0);
  });
});

describe('Vägning', () => {
  const items = defaultScenarioCMO123().items;

  it('samma frö ger samma avläsning; summan av axlarna är bruttovikten', () => {
    const a = weigh(CMO123, items, o, 42)!;
    const b = weigh(CMO123, items, o, 42)!;
    expect(a.axles.map((x) => x.kg)).toEqual(b.axles.map((x) => x.kg));
    expect(a.gross.kg).toBe(a.axles.reduce((s, x) => s + x.kg, 0));
    expect(a.axles.every((x) => x.kg % 10 === 0)).toBe(true);
  });

  it('utan osäkerhet i profilen visar vågen exakt det beräknade värdet (avrundat till 10 kg)', () => {
    const exact = cloneProfile(CMO123);
    exact.uncertainty = { tarePerAxle_kg: 0, axlePosition_mm: 0, cargoMassFraction: 0, cargoPosition_mm: 0 };
    for (const k of Object.keys(exact.provenance)) if (exact.provenance[k]!.uncertainty !== undefined) exact.provenance[k]!.uncertainty = 0;
    exact.groups = exact.groups.map((g) => ({ ...g, shareUncertainty: 0 })) as typeof exact.groups;
    const w = weigh(exact, items, o, 7)!;
    const nominal = analyze(exact, items, { ...o, samples: 0 });
    for (const a of w.axles) expect(a.kg).toBe(Math.round(nominal.axles.find((x) => x.id === a.id)!.load / 10) * 10);
  });

  it('grundscenariot (boggin 876 kg över) visar överlast på vågen och avgiften blir 0 kr (inom avdraget)', () => {
    const w = weigh(CMO123, items, o, 1)!;
    expect(w.over.length).toBeGreaterThan(0);
    expect(w.fee.total).toBe(0);
  });

  // 12 EUR-pallar à 1 000 kg i rader om tre från u = off (CMO123, BK1)
  const rowsFrom = (off: number, mass = 1000, n = 12) =>
    Array.from({ length: n }, (_, k) => ({ ...makePallet('EUR', mass, off + Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `P${k}`), id: `P${k}` }));

  it('risken skattad med stickprov stämmer med andelen vägningar som visar överlast', () => {
    // 1,0 m från framstammen: A2 ≈ 11,3 t och boggin ≈ 18,5 t – nominellt inom gräns men bandet når över.
    const its = rowsFrom(1.0);
    const risk = overloadProbability(CMO123, its, o, 400, 11);
    expect(risk).toBeGreaterThan(0.2);
    expect(risk).toBeLessThan(0.7);
    let over = 0;
    const N = 300;
    for (let s = 1000; s < 1000 + N; s++) if (weigh(CMO123, its, o, s)!.over.length) over++;
    expect(Math.abs(over / N - risk)).toBeLessThan(0.12);
    // Analysens egen riskskattning (200 stickprov) pekar åt samma håll
    expect(Math.abs(analyze(CMO123, its, o).overRisk! - risk)).toBeLessThan(0.15);
  });

  it('en lätt last med stor marginal har ingen risk; en överlastad last har risk 1', () => {
    expect(analyze(CMO123, rowsFrom(0, 600, 8), o).overRisk).toBe(0);
    expect(analyze(CMO123, rowsFrom(2.0), o).overRisk).toBe(1);
  });
});

describe('Samlad dom', () => {
  it('en känd teknisk gräns som är nära ger "nära gräns" även om alla juridiska gränser är OK', async () => {
    const { overallStatus } = await import('../src/ui/components/limits');
    // 12 × 1 000 kg från framstammen: A1 ≈ 8,93 t mot registrets 9 000 kg (juridiskt 10 t)
    const items = Array.from({ length: 12 }, (_, k) => ({ ...makePallet('EUR', 1000, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `P${k}`), id: `P${k}` }));
    const a = analyze(CMO123, items, o);
    expect(a.evaluation!.legal).toBe('ok');
    expect(overallStatus(a.evaluation).status).toBe('near');
    expect(a.overRisk!).toBeGreaterThan(0.1); // och risken vid vägning är påtaglig
  });
});
