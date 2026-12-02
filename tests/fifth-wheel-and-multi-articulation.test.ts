import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import {
  HCT_PRESETS,
  initMultiArticulationState,
  multiJointSweptPath,
  solveKingpinCascade,
  stepMultiArticulation,
} from '../src/physics/multiArticulation';
import { analyzeHctCombination, hctUnitProfile } from '../src/trailerUnit';
import { validateProfile } from '../src/vehicles/adapter';
import {
  applyTruckChassisOverride,
  fifthWheelBoundsMm,
  hasTruckChassisOverride,
  setTruckFifthWheelPos,
} from '../src/vehicles/chassisLab';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';
import { BUILTIN_PROFILES, findProfile } from '../src/vehicles/registry';

describe('Typdragbil 6×4 (TYP6X4), skjutbar vändskiva & 3-leds HCT-fysik', () => {
  it('TYP6X4 passerar schemavalidering, finns i registret och innehåller inga påhittade verifierade värden', () => {
    expect(validateProfile(TYP_DRAGBIL_6X4)).toEqual([]);
    expect(findProfile(BUILTIN_PROFILES, 'TYP6X4')?.id).toBe('typ-tractor-6x4');
    expect(BUILTIN_PROFILES.some((p) => p.id === 'typ-tractor-6x4')).toBe(true);

    // Strikt proveniensregel: aldrig 'verified' på ett antaget typfordon och alla tekniska maxgränser = null
    for (const prov of Object.values(TYP_DRAGBIL_6X4.provenance)) {
      expect(prov.status).not.toBe('verified');
    }
    expect(TYP_DRAGBIL_6X4.weights.grossTechnical_kg).toBeNull();
    expect(TYP_DRAGBIL_6X4.coupling?.dValue_kN).toBeNull();
    expect(TYP_DRAGBIL_6X4.coupling?.maxTrain_kg).toBeNull();
    for (const ax of TYP_DRAGBIL_6X4.axles) {
      expect(ax.technicalMax_kg).toBeNull();
    }
  });

  it('hctUnitProfile bygger giltiga lastbara VehicleProfile för semitrailer och link-trailer', () => {
    for (const preset of Object.values(HCT_PRESETS)) {
      for (const u of preset.units) {
        if (u.boxLength_m <= 0) continue;
        const prof = hctUnitProfile(u);
        expect(validateProfile(prof)).toEqual([]);
        expect(prof.category).toBe('semi_trailer');
        expect(prof.weights.grossTechnical_kg).toBeNull();
        expect(prof.axles.reduce((s, a) => s + a.tare_kg, 0)).toBe(u.tare_kg);
      }
    }
  });

  it('skjutbar vändskiva (fifthWheelPos_mm) omfördelar kingpin-tryck mellan framaxel A1 och tandemboggi', () => {
    // Skåpbil utan vändskiva returnerar null
    expect(fifthWheelBoundsMm(CMO123)).toBeNull();

    const bounds = fifthWheelBoundsMm(TYP_DRAGBIL_6X4);
    expect(bounds).not.toBeNull();
    expect(bounds!.base_mm).toBe(3585);
    expect(bounds!.min_mm).toBeLessThan(bounds!.base_mm);
    expect(bounds!.max_mm).toBeGreaterThan(bounds!.base_mm);

    const semiLoad = [
      makePallet('EUR', 12_000, 3.5, 0.8, 'Tung maskin'),
      makePallet('EUR', 10_000, 7.0, 0.8, 'Gods bak'),
    ];

    const baseRes = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: semiLoad },
      roadClass: 'BK4',
      lifted: [],
    });

    // Skjut vändskivan framåt (-350 mm → 3 235 mm): framaxel A1 ska bli tyngre och tandemboggin lättare
    const fwdOv = setTruckFifthWheelPos(TYP_DRAGBIL_6X4, undefined, 3235);
    expect(hasTruckChassisOverride(TYP_DRAGBIL_6X4, fwdOv)).toBe(true);
    const fwdTractor = applyTruckChassisOverride(TYP_DRAGBIL_6X4, fwdOv);
    expect(fwdTractor.coupling?.position_mm).toBe(3235);
    expect(fwdTractor.provenance['coupling.position_mm']?.status).toBe('preliminary');

    const fwdRes = analyzeHctCombination({
      tractor: fwdTractor,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: semiLoad },
      roadClass: 'BK4',
      lifted: [],
    });

    // Skjut vändskivan bakåt rakt över boggicentrum (4 085 mm): A1 blir lättare (nära tomt A1 = 5 800 kg)
    const rearOv = setTruckFifthWheelPos(TYP_DRAGBIL_6X4, undefined, 4085);
    const rearTractor = applyTruckChassisOverride(TYP_DRAGBIL_6X4, rearOv);
    const rearRes = analyzeHctCombination({
      tractor: rearTractor,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: semiLoad },
      roadClass: 'BK4',
      lifted: [],
    });

    const a1 = (r: typeof baseRes) => r.tractorAnalysis.axles.find((x) => x.id === 'A1')!.load;
    const bogie = (r: typeof baseRes) =>
      r.tractorAnalysis.axles.filter((x) => x.id !== 'A1').reduce((s, x) => s + x.load, 0);

    expect(a1(fwdRes)).toBeGreaterThan(a1(baseRes) + 700);
    expect(bogie(fwdRes)).toBeLessThan(bogie(baseRes) - 700);
    expect(a1(rearRes)).toBeLessThan(a1(baseRes) - 900);
    expect(a1(rearRes)).toBeCloseTo(5800, 0); // rakt över boggimitt → noll tillskott på A1!
    // Total dragbilsvikt (inkl. kingpin-last U) bevaras exakt
    expect(a1(fwdRes) + bogie(fwdRes)).toBeCloseTo(a1(baseRes) + bogie(baseRes), 1);
    expect(a1(rearRes) + bogie(rearRes)).toBeCloseTo(a1(baseRes) + bogie(baseRes), 1);
  });

  it('handräknad kingpin-kaskad för semi136, bdouble32, nordic27 och 34,5 m adouble34 bevarar kraftjämvikt < 1e-6 kg', () => {
    // 1. Enkel semitrailer: tare 7 600 kg vid 6,1 m + 20 000 kg vid 5,0 m; xB = 7,7 m
    const semi = solveKingpinCascade(HCT_PRESETS.semi136.units, [{ payload_kg: 20_000, payloadCogFromHitch_m: 5.0 }]);
    const expectedU = (7600 * (7.7 - 6.1) + 20_000 * (7.7 - 5.0)) / 7.7;
    expect(semi.tractorCouplingLoad_kg).toBeCloseTo(expectedU, 6);
    expect(semi.balanceCheck_kg).toBeCloseTo(semi.trailedTotalMass_kg, 6);

    // 2. B-dubbel (Link + Semi): bakre kingpin bakom linkens trippelaxel avlastar dragbilens vändskiva och tynger linkens boggi
    const bdbl = solveKingpinCascade(HCT_PRESETS.bdouble32.units, [
      { payload_kg: 14_000, payloadCogFromHitch_m: 3.4 },
      { payload_kg: 22_000, payloadCogFromHitch_m: 5.4 },
    ]);
    expect(bdbl.balanceCheck_kg).toBeCloseTo(bdbl.trailedTotalMass_kg, 6);
    expect(bdbl.units[0]!.receivedFromRear_kg).toBeCloseTo(bdbl.units[1]!.transferredForward_kg, 6);
    expect(bdbl.units[0]!.axleGroupLoad_kg).toBeGreaterThan(bdbl.units[0]!.ownGross_kg);

    // 3. Nordisk kombination (Skåpbil + Dolly + Semi): dollyn tar hela S1:s kingpin-last → 0 kg på dragbilens krok
    const nord = solveKingpinCascade(HCT_PRESETS.nordic27.units, [
      { payload_kg: 0, payloadCogFromHitch_m: 3.05 },
      { payload_kg: 22_000, payloadCogFromHitch_m: 5.5 },
    ]);
    expect(nord.tractorCouplingLoad_kg).toBe(0);
    expect(nord.units[0]!.axleGroupLoad_kg).toBeCloseTo(
      HCT_PRESETS.nordic27.units[0]!.tare_kg + nord.units[1]!.transferredForward_kg,
      6,
    );
    expect(nord.balanceCheck_kg).toBeCloseTo(nord.trailedTotalMass_kg, 6);

    // 4. 34,5 m A-dubbel (3 enheter: S1 + D1 + S2)
    const adbl = solveKingpinCascade(HCT_PRESETS.adouble34.units, [
      { payload_kg: 22_000, payloadCogFromHitch_m: 5.5 },
      { payload_kg: 0, payloadCogFromHitch_m: 3.05 },
      { payload_kg: 22_000, payloadCogFromHitch_m: 5.5 },
    ]);
    expect(adbl.balanceCheck_kg).toBeCloseTo(adbl.trailedTotalMass_kg, 6);
    expect(adbl.units[1]!.receivedFromRear_kg).toBeCloseTo(adbl.units[2]!.transferredForward_kg, 6);
    expect(adbl.units[0]!.receivedFromRear_kg).toBe(0); // dolly bär bakre semitrailer på sin egen boggi
  });

  it('34,5 m A-dubbel med TYP6X4 klarar 74 t i BK4, medan 6×2 CMO123 i Nordisk kombination stoppas över 64 t (TSFS 2025:17 12 §)', () => {
    const makeSemiDeck = (palletMassKg: number) => {
      const items = [];
      for (let i = 0; i < 10; i++) {
        items.push(makePallet('EUR', palletMassKg, 0.8 + i * 1.15, 0.8, `Pall ${i + 1}`));
      }
      return items;
    };

    // TYP6X4 (10 t) + S1 (7,6 t + 22 t) + D1 (2,4 t) + S2 (7,6 t + 22 t) = 71,6 t (≤ 74 t i BK4, 2 drivaxlar, 441 kW)
    const hct72 = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: makeSemiDeck(2200), S2: makeSemiDeck(2200) },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
    });
    expect(hct72.multiCombination.trainGross_kg).toBeCloseTo(71_600, -1);
    expect(hct72.multiCombination.legal).not.toBe('over');
    // UNECE R55 § 2.6.1: D = g * 0,6 * T * R / (T + R - U) ≈ 97,3 kN för 71,6 t A-dubbel
    expect(hct72.multiCombination.requiredFifthWheelD_kN).toBeGreaterThan(90);
    expect(hct72.multiCombination.requiredFifthWheelD_kN).toBeLessThan(160);
    expect(hct72.hct.status).not.toBe('over');
    expect(hct72.totalLength_m).toBeLessThanOrEqual(34.5);
    expect(hct72.totalLength_m).toBeGreaterThan(31.0);
    // Teknisk status ska vara indeterminate eftersom TYP6X4 saknar registrerade maxgränser
    expect(hct72.multiCombination.technical).toBe('indeterminate');

    // CMO123 (6×2, bara 1 drivaxel!) + Nordisk 27 m lastad till ~67 t → stoppad av TSFS 2025:17 12 §!
    const nordOver64 = analyzeHctCombination({
      tractor: CMO123,
      tractorItems: [
        makePallet('EUR', 5000, 1.5, 0.85, 'Tung skåp 1'),
        makePallet('EUR', 5000, 3.8, 0.85, 'Tung skåp 2'),
        makePallet('EUR', 4000, 5.5, 0.85, 'Tung skåp 3'),
      ],
      presetId: 'nordic27',
      unitItems: { S1: makeSemiDeck(2900) },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
    });
    expect(nordOver64.multiCombination.trainGross_kg).toBeGreaterThan(64_000);
    const drivenCheck = nordOver64.hct.checks.find((c) => c.id === 'hct.over64t.drivenAxles');
    expect(drivenCheck?.status).toBe('over');
    expect(nordOver64.hct.status).toBe('over');
  });

  it('flerledad svepbredd visar större inskärning för 34,5 m A-dubbel än för 16,5 m semitrailer', () => {
    const semiSw = multiJointSweptPath(4.085, 1.35, 2.55, -0.5, HCT_PRESETS.semi136.units, 12.5);
    const adblSw = multiJointSweptPath(4.085, 1.35, 2.55, -0.5, HCT_PRESETS.adouble34.units, 12.5);
    expect(semiSw.sweptWidth_m).toBeGreaterThan(5.0);
    expect(adblSw.offTracking_m).toBeGreaterThan(semiSw.offTracking_m);
    expect(adblSw.sweptWidth_m).toBeGreaterThan(semiSw.sweptWidth_m);
  });

  it('3-leds realtidsstegare (34,5 m A-dubbel) är numeriskt stabil i 80 km/h kurva och vid backning med dollyspärr', () => {
    const masses = [29_600, 2_400, 29_600];
    let st = initMultiArticulationState('adouble34', 0, 0, 0);
    let hx = 0;
    let hz = 0;
    let heading = 0;
    const v = 22.2; // 80 km/h
    const yawRate = 0.08; // ~275 m motorvägskurva (ay ≈ 1,78 m/s²)
    const dt = 1 / 60;

    for (let k = 0; k < 300; k++) {
      heading += yawRate * dt;
      hx += -Math.cos(heading) * v * dt;
      hz += Math.sin(heading) * v * dt;
      const out = stepMultiArticulation(
        st,
        {
          hitchX: hx,
          hitchZ: hz,
          tractorHeading: heading,
          tractorSpeed_ms: v,
          tractorAy_ms2: v * yawRate,
          tractorYawRate_rads: yawRate,
          brake: 0,
          mu: 0.8,
          dollyLocked: false,
        },
        masses,
        dt,
      );
      st = out.state;
      expect(Number.isFinite(out.hitchLongForce_N)).toBe(true);
      expect(Number.isFinite(out.hitchLatForce_N)).toBe(true);
      expect(st.tipped).toBe(false);
      expect(st.jackknife).toBe(false);
    }
    expect(st.rwaRatio).toBeGreaterThanOrEqual(1);
    for (const u of st.units) {
      expect(Math.abs(u.articulation_rad)).toBeLessThan(0.35);
    }

    // Backning med dollyspärr aktiv (≤ 15 km/h) håller dollyns ledvinkel nära 0
    let rev = initMultiArticulationState('adouble34', 0, 0, 0);
    let rx = 0;
    let rz = 0;
    let rHead = 0;
    const vRev = -2.2; // ~8 km/h bakåt
    for (let k = 0; k < 180; k++) {
      rHead += 0.03 * dt;
      rx += -Math.cos(rHead) * vRev * dt;
      rz += Math.sin(rHead) * vRev * dt;
      const out = stepMultiArticulation(
        rev,
        {
          hitchX: rx,
          hitchZ: rz,
          tractorHeading: rHead,
          tractorSpeed_ms: vRev,
          tractorAy_ms2: vRev * 0.03,
          tractorYawRate_rads: 0.03,
          brake: 0,
          mu: 0.8,
          dollyLocked: true,
        },
        masses,
        dt,
      );
      rev = out.state;
    }
    const dollyPose = rev.units[1]!;
    expect(Math.abs(dollyPose.articulation_rad)).toBeLessThan((8 * Math.PI) / 180);
  });
});
