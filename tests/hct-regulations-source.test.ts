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
const tsfs2026Text = readFileSync(
  resolve(process.cwd(), 'docs/sources/tsfs_2026_74_skylt_utdrag_2026-12-02.txt'),
  'utf8',
);
const tsfs2018Text = readFileSync(
  resolve(process.cwd(), 'docs/sources/tsfs_2018_40_over64t_utdrag_2026-12-02.txt'),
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

  it('F17/T3 orakel: ordagranna primärkällor TSFS 2025:17, TSFS 2026:74 och TSFS 2018:40 matchar regelkonstanterna', () => {
    // TSFS 2025:17 (ordagranna nyckelparagrafer 5–46 §§)
    expect(tsfsText).toContain('5 § Lastbilen ska ha minst tre axlar');
    expect(tsfsText).toContain('6 § Ingen axel utom lastbilens framaxel eller framaxlar får vara styrande vid hastigheter över 40 kilometer i timmen');
    expect(tsfsText).toContain('7 § Fordon med högst tre axlar ska ha ett stabilitetssystem enligt ECE-reglemente 13');
    expect(tsfsText).toContain('9 § Samtliga fordon i fordonståget ska vara utrustade med elektroniska bromssystem');
    expect(tsfsText).toContain('14 § Om den främre påhängsvagnen har två axlar');
    expect(tsfsText).toContain('minst 7,0 meter');
    expect(tsfsText).toContain('15 § På den främre påhängsvagnen får avståndet mellan centrum på den sista axeln och centrum på bygelkopplingen inte vara större än 1,4 meter');
    expect(tsfsText).toContain('16 § Om den främre påhängsvagnen har minst tre axlar ska den första axeln vara lyftbar');
    expect(tsfsText).toContain('17 § På den bakre påhängsvagnen ska avståndet mellan centrum på kopplingstappen och centrum på den första axeln vara minst 6,2 meter');
    expect(tsfsText).toContain('34 § Om avståndet mellan centrum på kopplingstappen och centrum på den första axeln på link-påhängsvagnen är mindre än 7,0 meter');
    expect(tsfsText).toContain('37 § Lastbilen och fordonstågets kopplingsanordningar ska ha ett D-värde på minst 135 kN');
    expect(tsfsText).toContain('44 § Lastbilen och dess kopplingsanordning ska ha ett DC-värde på minst 156 kN');

    // TSFS 2026:74 (11 § skyltändring fr.o.m. 14 juli 2026)
    expect(tsfs2026Text).toContain('14 juli 2026');
    expect(tsfs2026Text).toContain('EMS2');

    // TSFS 2018:40 (konsoliderad t.o.m. TSFS 2023:44, > 64 t och ≤ 25,25 m)
    expect(tsfs2018Text).toContain('överstiger 64 ton och vars längd är högst 25,25 meter');
    expect(tsfs2018Text).toContain('19,6 grader');
    expect(tsfs2018Text).toContain('3,5 meter per sekundkvadrat');
    expect(tsfs2018Text).toContain('faktor på 2,4');
    expect(tsfs2018Text).toContain('12 procents lutning');
    expect(tsfs2018Text).toContain('5 kW per 1 000 kg');
    expect(tsfs2018Text).toContain('2 kW per 1 000 kg');
    expect(tsfs2018Text).toContain('minst 20 procent av fordontågets sammanlagda bruttovikt');
  });

  it('F11 + F12 + F13 orakel: bredd kräver explicit temperaturkontroll, 25,25 m gäller på allmän väg och längdkontroller tillämpas korrekt', () => {
    // F11: 2,60 m standardkaross (isTemperatureControlled = false) i > 24 m tåg → OVER (17 § 8 / 17 f § 6)
    const nonThermo260 = evaluateHct({
      combinationKind: 'a_double',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 32.0,
      width_m: 2.6,
      isTemperatureControlled: false,
      trainGross_kg: 62_000,
      drivenAxleCount: 2,
      enginePower_kW: 400,
    });
    expect(nonThermo260.checks.find((c) => c.id === 'hct.width')?.status).toBe('over');

    // F11: Okänd temperaturkontroll (null) vid 2,59 m i > 24 m tåg → indeterminate
    const unkThermo259 = evaluateHct({
      combinationKind: 'nordic_combination',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 26.2,
      width_m: 2.59,
      isTemperatureControlled: null,
      trainGross_kg: 60_000,
      drivenAxleCount: 1,
      enginePower_kW: 345,
    });
    expect(unkThermo259.checks.find((c) => c.id === 'hct.width')?.status).toBe('indeterminate');

    // F12: 25,25 m på allmän väg ('public_road') utan särskilt vägnät ska godkännas när villkoren i 4 kap. 17 § 1–11 är uppfyllda
    const ems1Public = evaluateHct({
      combinationKind: 'full_trailer_24_2525',
      routeAllowance: 'public_road',
      roadClass: 'BK1',
      totalLength_m: 25.25,
      cargoLength_m: 21.5,
      outerCargoSpan_m: 22.8,
      motorVehicleLength_m: 9.9,
      nonSemiTrailerLength_m: 12.0,
      width_m: 2.55,
      isTemperatureControlled: false,
      trainGross_kg: 60_000,
      drivenAxleCount: 1,
      enginePower_kW: 345,
    });
    expect(ems1Public.status).not.toBe('over');

    // F13: 21,86 m / 22,9 m (17 § 6–7) får INTE prövas för tåg ≤ 24,0 m
    const under24 = evaluateHct({
      combinationKind: 'full_trailer_24_2525',
      routeAllowance: 'public_road',
      roadClass: 'BK1',
      totalLength_m: 23.8,
      cargoLength_m: 22.0, // > 21,86 m, men tåget är ≤ 24,0 m där 17 § 6 inte gäller!
      outerCargoSpan_m: 23.1, // > 22,9 m, gäller inte ≤ 24,0 m!
      trainGross_kg: 56_000,
      drivenAxleCount: 1,
      enginePower_kW: 345,
    });
    expect(under24.checks.find((c) => c.id === 'hct.length.cargo')).toBeUndefined();
    expect(under24.checks.find((c) => c.id === 'hct.length.outerCargoSpan')).toBeUndefined();

    // F13: 17 § / 17 f § delmått (motorVehicle > 12 m, nonSemiTrailer > 12 m, kingpinToRear > 12 m, kingpinToFront > 2,04 m, outerCargoSpan > 22,9 m)
    const badSubDims = evaluateHct({
      combinationKind: 'full_trailer_24_2525',
      routeAllowance: 'public_road',
      roadClass: 'BK1',
      totalLength_m: 25.1,
      cargoLength_m: 21.5,
      outerCargoSpan_m: 23.2,
      motorVehicleLength_m: 12.3,
      nonSemiTrailerLength_m: 12.2,
      maxKingpinToRear_m: 12.2,
      maxKingpinToFrontRadius_m: 2.08,
      trainGross_kg: 60_000,
      drivenAxleCount: 1,
      enginePower_kW: 345,
    });
    expect(badSubDims.checks.find((c) => c.id === 'hct.length.outerCargoSpan')?.status).toBe('over');
    expect(badSubDims.checks.find((c) => c.id === 'hct.length.motorVehicle')?.status).toBe('over');
    expect(badSubDims.checks.find((c) => c.id === 'hct.length.nonSemiTrailer')?.status).toBe('over');
    expect(badSubDims.checks.find((c) => c.id === 'hct.length.kingpinToRear')?.status).toBe('over');
    expect(badSubDims.checks.find((c) => c.id === 'hct.length.kingpinToFront')?.status).toBe('over');
  });

  it('F14 orakel: TSFS 2018:40 (> 64 t och ≤ 25,25 m) samt TSFS 2025:17 5–9, 13–17, 33–35 §§ kontrolleras', () => {
    // TSFS 2018:40: CMO123 (6×2, 345 kW) vid 65 t och 24,5 m:
    //  - 13 §: 44*5 + (64-44)*2 = 260 kW → 345 kW klarar effektkravet;
    //  - 14 §: drivaxeln max 11,5 t = 17,7 % < 20 % → punkt 2 uppfylls ej, punkt 1 (EU 1230/2012) okänd → 'indeterminate'!
    const cmo65 = evaluateHct({
      combinationKind: 'full_trailer_24_2525',
      routeAllowance: 'public_road',
      roadClass: 'BK4',
      totalLength_m: 24.5,
      trainGross_kg: 65_000,
      drivenAxleCount: 1,
      drivenAxleLoad_kg: 11_500,
      enginePower_kW: 345,
      staticStabilityAy_ms2: null,
      rwa80: null,
      parkingBrake12PctOk: null,
    });
    expect(cmo65.checks.find((c) => c.id === 'tsfs2018.13.power')?.status).toBe('ok');
    expect(cmo65.checks.find((c) => c.id === 'tsfs2018.14.hillStart')?.status).toBe('indeterminate');
    expect(cmo65.checks.find((c) => c.id === 'tsfs2018.7.staticStability')?.status).toBe('indeterminate');
    expect(cmo65.checks.find((c) => c.id === 'tsfs2018.8.rwa')?.status).toBe('indeterminate');
    expect(cmo65.checks.find((c) => c.id === 'tsfs2018.10.parkingBrake')?.status).toBe('indeterminate');
    expect(cmo65.status).toBe('indeterminate');

    // TSFS 2018:40: 240 kW på 65 t understiger 260 kW (13 §) → 'over'; RWA 2,6 > 2,4 (8 §) → 'over'
    const bad2018 = evaluateHct({
      combinationKind: 'full_trailer_24_2525',
      routeAllowance: 'public_road',
      roadClass: 'BK4',
      totalLength_m: 24.5,
      trainGross_kg: 65_000,
      drivenAxleCount: 2,
      drivenAxleLoad_kg: 16_000,
      enginePower_kW: 240,
      staticStabilityAy_ms2: 3.2,
      hasRollStabilitySystem: false,
      rwa80: 2.6,
      parkingBrake12PctOk: false,
    });
    expect(bad2018.checks.find((c) => c.id === 'tsfs2018.13.power')?.status).toBe('over');
    expect(bad2018.checks.find((c) => c.id === 'tsfs2018.7.staticStability')?.status).toBe('over');
    expect(bad2018.checks.find((c) => c.id === 'tsfs2018.8.rwa')?.status).toBe('over');
    expect(bad2018.checks.find((c) => c.id === 'tsfs2018.10.parkingBrake')?.status).toBe('over');
    expect(bad2018.status).toBe('over');

    // TSFS 2025:17: 5 §, 6 §, 7 §, 9 § samt 14–16 §§ på A-dubbel
    const badTsfs2025 = evaluateHct({
      combinationKind: 'a_double',
      routeAllowance: 'hct_345m',
      roadClass: 'BK4',
      totalLength_m: 32.3,
      trainGross_kg: 62_000,
      drivenAxleCount: 2,
      enginePower_kW: 400,
      tractorAxleCount: 2, // < 3 axlar (5 §) → over
      minTrailerAxleCount: 1, // < 2 axlar (5 §) → over
      hasNonFrontSteerOver40: true, // 6 § → over
      hasEsc: null, // 7 § → indeterminate
      hasEbs: null, // 9 § → indeterminate
      unitGeometry: {
        frontSemiAxleCount: 3,
        frontSemiKingpinToFirstAxle_m: 6.39, // < 7,0 m (14 §) → over
        frontSemiLastAxleToCoupling_m: 2.89, // > 1,4 m (15 §) → over
        frontSemiLiftableFirstAxle: false, // 16 § → over
        rearSemiKingpinToFirstAxle_m: 5.9, // < 6,2 m (17 §) → over
      },
    });
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.5.tractorAxles')?.status).toBe('over');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.5.trailerAxles')?.status).toBe('over');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.6.steerOver40')?.status).toBe('over');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.7.esc')?.status).toBe('indeterminate');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.9.ebs')?.status).toBe('indeterminate');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.14.frontSemiKingpinToA1')?.status).toBe('over');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.15.frontSemiLastAxleToCoupling')?.status).toBe('over');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.16.frontSemiLiftableA1')?.status).toBe('over');
    expect(badTsfs2025.checks.find((c) => c.id === 'tsfs2025.17.rearSemiKingpinToA1')?.status).toBe('over');
  });
});
