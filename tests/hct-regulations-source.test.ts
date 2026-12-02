import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateHct, TRF_LENGTH_LIMITS, TSFS_2025_17_HCT } from '../src/regulations/hct';
import { evaluateMultiUnitCombination, requiredFifthWheelDValue_kN } from '../src/regulations/combination';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

const trfText = readFileSync(
  resolve(process.cwd(), 'docs/sources/trafikforordningen_4kap_langd_utdrag_2026-12-02.txt'),
  'utf8',
);
const tsfsText = readFileSync(
  resolve(process.cwd(), 'docs/sources/tsfs_2025_17_hct_utdrag_2026-12-02.txt'),
  'utf8',
);

describe('TrF 4 kap. 15–17 f §§ & TSFS 2025:17 – källverifiering och HCT-gränser', () => {
  it('alla längd-, bredd- och vändcirkelkonstanter i TRF_LENGTH_LIMITS matchar ordagrant författningstexten', () => {
    expect(trfText).toContain('24,0 meter');
    expect(trfText).toContain('25,25 meter');
    expect(trfText).toContain('34,5 meter');
    expect(trfText).toContain('12,0 meter');
    expect(trfText).toContain('2,04 meter');
    expect(trfText).toContain('21,86 meter');
    expect(trfText).toContain('22,9 meter');
    expect(trfText).toContain('29,25 meter');
    expect(trfText).toContain('2,55 meter');
    expect(trfText).toContain('2,60 meter');
    expect(trfText).toContain('12,5 meter');
    expect(trfText).toContain('5,3 meter');

    expect(TRF_LENGTH_LIMITS.standard_m).toBe(24.0);
    expect(TRF_LENGTH_LIMITS.ems1_m).toBe(25.25);
    expect(TRF_LENGTH_LIMITS.hct_m).toBe(34.5);
    expect(TRF_LENGTH_LIMITS.ems1MaxCargoLength_m).toBe(21.86);
    expect(TRF_LENGTH_LIMITS.ems1MaxOuterCargoSpan_m).toBe(22.9);
    expect(TRF_LENGTH_LIMITS.hctMaxCargoLength_m).toBe(29.25);
    expect(TRF_LENGTH_LIMITS.turnCircleOuter_m).toBe(12.5);
    expect(TRF_LENGTH_LIMITS.turnCircleInner_m).toBe(5.3);
  });

  it('TSFS 2025:17-kraven över 64 ton (2 drivaxlar och 310 kW) matchar källutdraget', () => {
    expect(tsfsText).toContain('64 ton');
    expect(tsfsText).toContain('minst två drivande axlar');
    expect(tsfsText).toContain('minst 310 kW');
    expect(tsfsText).toContain('A-dubbelkombination');
    expect(tsfsText).toContain('AB-dubbelkombination');
    expect(tsfsText).toContain('B-dubbelkombination');
    expect(tsfsText).toContain('Nordisk kombination');

    expect(TSFS_2025_17_HCT.heavyGrossThreshold_kg).toBe(64_000);
    expect(TSFS_2025_17_HCT.minDrivenAxlesOver64t).toBe(2);
    expect(TSFS_2025_17_HCT.minEnginePowerOver64t_kW).toBe(310);
  });

  it('gränsfall längd: 24,00 / 25,25 / 34,50 m tillåts, 1 cm över underkänns, null → indeterminate', () => {
    expect(
      evaluateHct({
        combinationKind: 'full_trailer_24_2525',
        routeAllowance: 'standard_24m',
        roadClass: 'BK1',
        totalLength_m: 24.0,
        trainGross_kg: 56_000,
        drivenAxleCount: 1,
        enginePower_kW: 345,
      }).status,
    ).not.toBe('over');

    expect(
      evaluateHct({
        combinationKind: 'full_trailer_24_2525',
        routeAllowance: 'standard_24m',
        roadClass: 'BK1',
        totalLength_m: 24.01,
        trainGross_kg: 56_000,
        drivenAxleCount: 1,
        enginePower_kW: 345,
      }).status,
    ).toBe('over');

    expect(
      evaluateHct({
        combinationKind: 'a_double',
        routeAllowance: 'ems1_2525m',
        roadClass: 'BK4',
        totalLength_m: 34.0,
        trainGross_kg: 70_000,
        drivenAxleCount: 2,
        enginePower_kW: 400,
      }).status,
    ).toBe('over');

    expect(
      evaluateHct({
        combinationKind: 'a_double',
        routeAllowance: 'hct_345m',
        roadClass: 'BK4',
        totalLength_m: null,
        trainGross_kg: 70_000,
        drivenAxleCount: 2,
        enginePower_kW: 400,
      }).status,
    ).toBe('indeterminate');
  });

  it('TSFS 2025:17 12 §: CMO123 (6×2, 1 drivaxel) får köra 27 m Nordisk kombination vid 64,0 t men underkänns vid 64,001 t; 6×4 klarar 74 t', () => {
    // 64,000 kg med 1 drivaxel -> OK
    const at64 = evaluateHct({
      combinationKind: 'nordic_combination',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 27.0,
      cargoLength_m: 20.95,
      width_m: 2.6,
      isTemperatureControlled: true,
      trainGross_kg: 64_000,
      drivenAxleCount: 1,
      enginePower_kW: 345,
    });
    expect(at64.status).not.toBe('over');

    // 64,001 kg med 1 drivaxel -> OVER (kräver minst 2 drivaxlar)
    const over64Single = evaluateHct({
      combinationKind: 'nordic_combination',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 27.0,
      trainGross_kg: 64_001,
      drivenAxleCount: 1,
      enginePower_kW: 345,
    });
    expect(over64Single.status).toBe('over');
    expect(over64Single.checks.find((c) => c.id === 'hct.over64t.drivenAxles')?.status).toBe('over');

    // 74,000 kg med 2 drivaxlar och 309 kW -> OVER (kräver ≥ 310 kW)
    const lowPwr = evaluateHct({
      combinationKind: 'a_double',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 33.8,
      cargoLength_m: 27.2,
      trainGross_kg: 74_000,
      drivenAxleCount: 2,
      enginePower_kW: 309,
    });
    expect(lowPwr.status).toBe('over');
    expect(lowPwr.checks.find((c) => c.id === 'hct.over64t.power')?.status).toBe('over');

    // 74,000 kg med 2 drivaxlar och okänd effekt -> indeterminate
    const unkPwr = evaluateHct({
      combinationKind: 'a_double',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 33.8,
      trainGross_kg: 74_000,
      drivenAxleCount: 2,
      enginePower_kW: null,
    });
    expect(unkPwr.status).toBe('indeterminate');

    // 74,000 kg med 2 drivaxlar och 397 kW -> OK
    const ok74 = evaluateHct({
      combinationKind: 'a_double',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 33.8,
      cargoLength_m: 27.2,
      trainGross_kg: 74_000,
      drivenAxleCount: 2,
      enginePower_kW: 397,
    });
    expect(ok74.status).toBe('ok');
  });

  it('UNECE R55 § 2.6.1 vändskivans D-värde och flerlänkad kombinationskontroll mot handräkning', () => {
    // Handräkning: T = 26 t, R = 38 t, U = 14 t -> D = 9,80665 * (0,6 * 26 * 38) / (26 + 38 - 14) = 116,2676 kN
    const d1 = requiredFifthWheelDValue_kN(26_000, 38_000, 14_000);
    expect(d1).toBeCloseTo(116.2676, 3);

    // 74 t A-dubbel: T = 26 t, R = 62 t, U = 14 t -> D = 9,80665 * (0,6 * 26 * 62) / (26 + 62 - 14) = 128,1754 kN
    const d2 = requiredFifthWheelDValue_kN(26_000, 62_000, 14_000);
    expect(d2).toBeCloseTo(128.1754, 3);

    // Flerlänkad kontroll med CMO123 + dolly + semitrailer (BK4, 62 t totalt, axelavstånd > 20,2 m)
    const multi = evaluateMultiUnitCombination({
      vehicle: CMO123,
      roadClass: 'BK4',
      lifted: [],
      tractorAxleLoads_kg: { A1: 7_500, A2: 10_000, A3: 6_500 },
      tractorOwnGross_kg: 24_000,
      units: [
        {
          id: 'D',
          label: 'Dolly',
          kind: 'dolly',
          gross_kg: 16_000,
          transferredLoadForward_kg: 0,
          couplingAxleSpacing_m: 4.5,
          axlePositions_m: [0, 1.36],
          axleLoads_kg: [8_000, 8_000],
          frontGroupKind: 'bogie',
          rearGroupKind: 'bogie',
        },
        {
          id: 'S1',
          label: 'Påhängsvagn',
          kind: 'semi_trailer',
          gross_kg: 35_000,
          transferredLoadForward_kg: 13_000,
          couplingAxleSpacing_m: 6.2,
          axlePositions_m: [0, 1.31, 2.62],
          axleLoads_kg: [7_333, 7_333, 7_334],
          frontGroupKind: 'triple',
          rearGroupKind: 'triple',
        },
      ],
    });
    expect(multi.trainGross_kg).toBe(62_000);
    expect(multi.totalWheelbase_m).toBeGreaterThan(20.2);
    expect(multi.legal).toBe('ok');
  });
});
