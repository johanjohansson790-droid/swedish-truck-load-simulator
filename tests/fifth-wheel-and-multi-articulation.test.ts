import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import { projectOntoRoute, routeWorldPoint, SWEDISH_ROUTE } from '../src/game/route';
import { forwardVector, stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import {
  HCT_PRESETS,
  hctUnitRollStiffness_NmPerRad,
  initMultiArticulationState,
  multiJointSweptPath,
  solveKingpinCascade,
  stepMultiArticulation,
} from '../src/physics/multiArticulation';
import { G } from '../src/physics/units';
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
    // T2: i stationär kurva ska RWA vara ≈ 1,0 (inte ≥ 1 som låste in dubbelräkningen F1)
    expect(st.rwaRatio).toBeGreaterThan(0.92);
    expect(st.rwaRatio).toBeLessThan(1.12);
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

  it('F1 orakel: stationär cirkel ger exakt girhastighet (= r0), ledvinkel sin ψ = L/R_h inkl. off-axle, axelradie och RWA ≈ 1', () => {
    const dt = 1 / 60;

    // 1. Semi136 i stationär cirkel R = 30 m (låg fart 2 m/s → ren icke-holonom kinematik utan däckslip):
    //    L = 7,7 m → sin ψ = 7,7/30 → ψ = 14,87° (±0,3°), R_axle = sqrt(30² − 7,7²) = 28,995 m (±1 cm),
    //    inskärning ≈ L²/(2R) = 0,988 m (exakt 1,005 m).
    {
      const R0 = 30;
      const v = 2.0;
      const r0 = v / R0;
      const L = HCT_PRESETS.semi136.units[0]!.hitchToAxle_m;
      let heading = 0;
      let st = initMultiArticulationState('semi136', 0, 0, heading);
      const cx = 0;
      const cz = R0;
      for (let k = 0; k < 2400; k++) {
        heading += r0 * dt;
        const hx = cx - R0 * Math.sin(heading);
        const hz = cz - R0 * Math.cos(heading);
        const out = stepMultiArticulation(
          st,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: heading,
            tractorSpeed_ms: v,
            tractorAy_ms2: v * r0,
            tractorYawRate_rads: r0,
            brake: 0,
            mu: 0.85,
            dollyLocked: false,
          },
          [29_600],
          dt,
        );
        st = out.state;
      }
      const u0 = st.units[0]!;
      const psiDeg = (Math.abs(u0.articulation_rad) * 180) / Math.PI;
      const expectedPsiDeg = (Math.asin(L / R0) * 180) / Math.PI;
      expect(u0.yawRate / r0).toBeCloseTo(1.0, 2);
      expect(Math.abs(psiDeg - expectedPsiDeg)).toBeLessThan(0.3);
      // Axelradie ur faktisk världskoordinat
      const axX = u0.hitchX - (-Math.cos(u0.heading)) * L;
      const axZ = u0.hitchZ - Math.sin(u0.heading) * L;
      const rAxle = Math.hypot(axX - cx, axZ - cz);
      const expectedRAxle = Math.sqrt(R0 * R0 - L * L);
      expect(Math.abs(rAxle - expectedRAxle)).toBeLessThan(0.01);
      // Inskärning ≈ L²/(2R)
      const offTrack = R0 - rAxle;
      expect(Math.abs(offTrack - (L * L) / (2 * R0))).toBeLessThan(0.05);
    }

    // 2. Semi136 med vändskivan 0,5 m framför dragbilens bakaxel (c0 = -0,5 m, bakaxel på R0 = 30 m)
    {
      const R0 = 30;
      const c0 = -0.5;
      const v = 2.0;
      const r0 = v / R0;
      const L = HCT_PRESETS.semi136.units[0]!.hitchToAxle_m;
      let heading = 0;
      const cx = 0;
      const cz = R0;
      let st = initMultiArticulationState('semi136', -c0 * -1, 0, heading);
      for (let k = 0; k < 2400; k++) {
        heading += r0 * dt;
        const p0x = cx - R0 * Math.sin(heading);
        const p0z = cz - R0 * Math.cos(heading);
        const fx0 = -Math.cos(heading);
        const fz0 = Math.sin(heading);
        const hx = p0x - c0 * fx0;
        const hz = p0z - c0 * fz0;
        const out = stepMultiArticulation(
          st,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: heading,
            tractorSpeed_ms: v,
            tractorAy_ms2: v * r0,
            tractorYawRate_rads: r0,
            hitchBehindRef_m: c0,
            brake: 0,
            mu: 0.85,
            dollyLocked: false,
          },
          [29_600],
          dt,
        );
        st = out.state;
      }
      const u0 = st.units[0]!;
      const rHitch = Math.hypot(R0, c0);
      const expectedRAxle = Math.sqrt(rHitch * rHitch - L * L);
      const axX = u0.hitchX - (-Math.cos(u0.heading)) * L;
      const axZ = u0.hitchZ - Math.sin(u0.heading) * L;
      const rAxle = Math.hypot(axX - cx, axZ - cz);
      expect(Math.abs(rAxle - expectedRAxle)).toBeLessThan(0.01);
      // Exakt ledvinkel relativt dragbilens kurs inkluderar kopplingens hastighetsvinkel atan(-c0/R0)
      const expectedPsiRelDeg = ((Math.asin(L / rHitch) - Math.atan2(-c0, R0)) * 180) / Math.PI;
      const actualPsiDeg = (Math.abs(u0.articulation_rad) * 180) / Math.PI;
      expect(Math.abs(actualPsiDeg - expectedPsiRelDeg)).toBeLessThan(0.3);
    }

    // 3. 34,5 m A-dubbel (3 enheter med off-axle bakre koppling) i stationär cirkel R = 100 m, v = 10 m/s (0,10 g):
    //    Alla 3 enheter ska ha yawRate/r0 = 1,00 (±1 %), RWA ≈ 1,0, maxRollThreat < 0,4 och axelradier enligt kaskad.
    {
      const R0 = 100;
      const v = 10.0;
      const r0 = v / R0;
      const cx = 0;
      const cz = R0;
      let heading = 0;
      let st = initMultiArticulationState('adouble34', 0, 0, heading);
      let lastOut: ReturnType<typeof stepMultiArticulation> | null = null;
      for (let k = 0; k < 2400; k++) {
        heading += r0 * dt;
        const hx = cx - R0 * Math.sin(heading);
        const hz = cz - R0 * Math.cos(heading);
        lastOut = stepMultiArticulation(
          st,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: heading,
            tractorSpeed_ms: v,
            tractorAy_ms2: v * r0,
            tractorYawRate_rads: r0,
            brake: 0,
            mu: 0.85,
            dollyLocked: false,
          },
          [29_600, 2_400, 29_600],
          dt,
        );
        st = lastOut.state;
      }
      for (const u of st.units) {
        expect(u.yawRate / r0).toBeGreaterThan(0.99);
        expect(u.yawRate / r0).toBeLessThan(1.01);
      }
      expect(st.rwaRatio).toBeGreaterThan(0.93);
      expect(st.rwaRatio).toBeLessThan(1.08);
      expect(lastOut!.maxRollThreat).toBeLessThan(0.4);
      expect(st.jackknife).toBe(false);

      // Verifiera analytisk axelradiekaskad inklusive off-axle bakre koppling på S1
      let rH = R0;
      for (let i = 0; i < HCT_PRESETS.adouble34.units.length; i++) {
        const spec = HCT_PRESETS.adouble34.units[i]!;
        const pose = st.units[i]!;
        const rAxExpected = Math.sqrt(rH * rH - spec.hitchToAxle_m * spec.hitchToAxle_m);
        const axX = pose.hitchX - (-Math.cos(pose.heading)) * spec.hitchToAxle_m;
        const axZ = pose.hitchZ - Math.sin(pose.heading) * spec.hitchToAxle_m;
        const rAxActual = Math.hypot(axX - cx, axZ - cz);
        // Dynamisk däckslip vid 0,10 g flyttar axeln ~0,15–0,25 m; ska vara inom 0,35 m (F1 gav > 3 m fel)
        expect(Math.abs(rAxActual - rAxExpected)).toBeLessThan(0.35);
        if (spec.hitchToRearCoupling_m !== null) {
          const dOff = spec.hitchToRearCoupling_m - spec.hitchToAxle_m;
          rH = Math.hypot(rAxExpected, dOff);
        }
      }
    }

    // 4. 34,5 m A-dubbel längs SWEDISH_ROUTE i 40 km/h (perfekt filföljande dragbil i kurva R ≈ 154 m):
    //    Sista axelns sidavvikelse från körfältets mitt ska vara < 0,6 m (F1 gav 2,62 m!).
    {
      const v = 40 / 3.6;
      const lane = SWEDISH_ROUTE.laneOffset_m;
      let sPos = 220;
      const pt0 = routeWorldPoint(SWEDISH_ROUTE, sPos, lane);
      let st = initMultiArticulationState('adouble34', pt0.x, pt0.z, pt0.heading);
      let prevH = pt0.heading;
      let maxRearDev = 0;
      while (sPos < 700) {
        sPos += v * dt;
        const pt = routeWorldPoint(SWEDISH_ROUTE, sPos, lane);
        let dH = pt.heading - prevH;
        while (dH > Math.PI) dH -= 2 * Math.PI;
        while (dH < -Math.PI) dH += 2 * Math.PI;
        const rNow = dH / dt;
        prevH = pt.heading;
        const out = stepMultiArticulation(
          st,
          {
            hitchX: pt.x,
            hitchZ: pt.z,
            tractorHeading: pt.heading,
            tractorSpeed_ms: v,
            tractorAy_ms2: v * rNow,
            tractorYawRate_rads: rNow,
            brake: 0,
            mu: 0.85,
            dollyLocked: false,
          },
          [29_600, 2_400, 29_600],
          dt,
        );
        st = out.state;
        const lastSpec = HCT_PRESETS.adouble34.units[2]!;
        const lastPose = st.units[2]!;
        const axX = lastPose.hitchX - (-Math.cos(lastPose.heading)) * lastSpec.hitchToAxle_m;
        const axZ = lastPose.hitchZ - Math.sin(lastPose.heading) * lastSpec.hitchToAxle_m;
        const projRear = projectOntoRoute(SWEDISH_ROUTE, axX, axZ, sPos - 25);
        const dev = Math.abs(projRear.lateralOffset_m - lane);
        if (sPos > 300 && dev > maxRearDev) maxRearDev = dev;
        expect(out.maxRollThreat).toBeLessThan(0.45);
      }
      expect(maxRearDev).toBeLessThan(0.6);
    }
  });

  it('F3 orakel: stationär sidokraft på vändskivan och girmoment stämmer med handräknad statisk friläggning (±10 %)', () => {
    const dt = 1 / 60;
    const spec = HCT_PRESETS.semi136.units[0]!;
    const L = spec.hitchToAxle_m;
    const xG = 5.5; // tyngdpunkt bakom kingpin [m]
    const mass = 30_000;
    const hitchArm = 1.2; // vändskiva bakom dragbilens CG [m]

    const runTurn = (R: number, v: number, turnSign: 1 | -1) => {
      const ay = (v * v) / R;
      const r0 = turnSign * (v / R);
      let heading = 0;
      const cx = 0;
      const cz = turnSign * R;
      let st = initMultiArticulationState('semi136', 0, 0, heading);
      let lastOut: ReturnType<typeof stepMultiArticulation> | null = null;
      for (let k = 0; k < 1200; k++) {
        heading += r0 * dt;
        const hx = cx - turnSign * R * Math.sin(heading);
        const hz = cz - turnSign * R * Math.cos(heading);
        lastOut = stepMultiArticulation(
          st,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: heading,
            tractorSpeed_ms: v,
            tractorAy_ms2: turnSign * ay,
            tractorYawRate_rads: r0,
            hitchBehindCog_m: hitchArm,
            unitCogFromHitch_m: [xG],
            brake: 0,
            mu: 0.85,
            dollyLocked: false,
          },
          [mass],
          dt,
        );
        st = lastOut.state;
      }
      return lastOut!;
    };

    // Landsvägskurva R = 160 m, v = 19,6 m/s (ay = 2,401 m/s²): minimal trippelaxelskrubb → ren statisk friläggning
    // Handräkning: kingpin-andel m_kp = m * (L - xG) / L, sidokraft på vändskivan ≈ -m_kp * ay
    const R = 160.0;
    const v = 19.6;
    const ay = (v * v) / R;
    const expectedLatMag = mass * ((L - xG) / L) * ay;

    const leftTurn = runTurn(R, v, 1);
    const rightTurn = runTurn(R, v, -1);

    // Vänstersväng (ay > 0) → släpet drar vändskivan åt höger (negativ sidokraft i bilens ram)
    expect(leftTurn.hitchLatForce_N).toBeLessThan(0);
    expect(Math.abs(leftTurn.hitchLatForce_N + expectedLatMag) / expectedLatMag).toBeLessThan(0.1);
    // Högersväng (ay < 0) → motsatt tecken (positiv sidokraft i bilens ram)
    expect(rightTurn.hitchLatForce_N).toBeGreaterThan(0);
    expect(Math.abs(rightTurn.hitchLatForce_N - expectedLatMag) / expectedLatMag).toBeLessThan(0.1);
    // Jacobian-sidomassa och girmoment (skickas till stepDrive)
    expect(leftTurn.hitchLatMass_kg).toBeGreaterThan(1000);
    expect(Math.abs(leftTurn.hitchYawTorqueNonInertial_Nm - -hitchArm * leftTurn.hitchLatForceNonInertial_N)).toBeLessThan(1e-3);

    // Skarpare kurva R = 60 m vid samma ay = 2,40 m/s² (v = 12 m/s): 3-axliga trippelns fysiska skrubbmoment
    // ökar den erforderliga motkraften på vändskivan jämfört med R = 160 m.
    const tightTurn = runTurn(60.0, 12.0, 1);
    expect(Math.abs(tightTurn.hitchLatForce_N)).toBeGreaterThan(Math.abs(leftTurn.hitchLatForce_N));
  });

  it('F2 orakel: 74 t A-dubbel i konstant −8 % backe accelererar som −g·sinθ (samma som solo) och respekterar lutning per enhet', () => {
    const dt = 1 / 60;
    const couplingU = 11_000;
    const unitMasses = [30_800, 2_400, 30_800]; // summa 64 000 kg; dragbil inkl. U = 21 000 kg → tågvikt 74 000 kg
    const trailedNet = unitMasses.reduce((a, b) => a + b, 0) - couplingU; // 53 000 kg

    // 1. Handräkning av varierande lutning per enhet: S1 och D1 på +7 %, S2 på plan väg (0 %), stillastående
    const st0 = initMultiArticulationState('adouble34', 0, 0, 0);
    const outVar = stepMultiArticulation(
      st0,
      {
        hitchX: 0,
        hitchZ: 0,
        tractorHeading: 0,
        tractorSpeed_ms: 0,
        tractorAy_ms2: 0,
        tractorYawRate_rads: 0,
        unitGradesPct: [7, 7, 0],
        couplingIncludedInTruckMass_kg: couplingU,
        brake: 0,
        mu: 0.85,
        dollyLocked: false,
      },
      unitMasses,
      dt,
    );
    const sin7 = Math.sin(Math.atan(0.07));
    const expectedGradeLong = -((unitMasses[0]! - couplingU) * G * sin7 + unitMasses[1]! * G * sin7);
    expect(outVar.hitchLongForce_N).toBeCloseTo(expectedGradeLong, 0);

    // 2. Släpp 74 t A-dubbel från stillastående utan gas och broms i konstant −8 % backe (kopplad med stepDrive)
    const baseParams: DriveCarParams = {
      mass_kg: 21_000,
      power_kW: 441,
      driveLoad_kg: 14_000,
      driveLoadPerAx: 0,
      frontLoad_kg: 7_000,
      frontLoadPerAx: 0,
      wheelbase: 4.1,
      mu: 0.85,
      frontArea: 9.5,
      rolloverAy: null,
      wheelLiftAy: null,
      cargoAy: null,
      cargoAx: null,
      engineBrake_kW: 0,
    };
    const initDrive = (): DriveState => ({
      x: 0,
      z: 0,
      heading: 0,
      v: 0,
      steer: 0,
      gear: 1,
      rpm: 650,
      brakeTemp_C: 40,
      fuelUsed_l: 0,
      lngUsed_kg: 0,
      adBlueUsed_l: 0,
      distance_m: 0,
    });

    // Referens: solo-bil i −8 %
    let soloSt = initDrive();
    for (let k = 0; k < 120; k++) {
      soloSt = stepDrive(
        soloSt,
        { throttle: 0, brake: 0, steer: 0, reverse: false, retarder: false, gradePct: -8 },
        baseParams,
        dt,
      ).state;
    }

    // 74 t A-dubbel i −8 %
    let hctDrive = initDrive();
    let hctArt = initMultiArticulationState('adouble34', 0, 0, 0);
    let lastHctOut: ReturnType<typeof stepMultiArticulation> | null = null;
    for (let k = 0; k < 120; k++) {
      const r = stepDrive(
        hctDrive,
        {
          throttle: 0,
          brake: 0,
          steer: 0,
          reverse: false,
          retarder: false,
          gradePct: -8,
          hasTrailer: true,
          externalMass_kg: trailedNet,
          externalLongForce_N: lastHctOut?.hitchLongForce_N ?? 0,
          externalHoldForce_N: lastHctOut?.hitchHoldForce_N ?? 0,
          externalLatMass_kg: lastHctOut?.hitchLatMass_kg ?? 0,
          externalLatForce_N: lastHctOut?.hitchLatForceNonInertial_N ?? 0,
          externalYawTorque_Nm: lastHctOut?.hitchYawTorqueNonInertial_Nm ?? 0,
        },
        baseParams,
        dt,
      );
      hctDrive = r.state;
      const [fx, fz] = forwardVector(hctDrive.heading);
      lastHctOut = stepMultiArticulation(
        hctArt,
        {
          hitchX: hctDrive.x - fx * 0.5,
          hitchZ: hctDrive.z - fz * 0.5,
          tractorHeading: hctDrive.heading,
          tractorSpeed_ms: hctDrive.v,
          tractorAx_ms2: r.out.ax,
          tractorAy_ms2: r.out.ay,
          tractorYawRate_rads: hctDrive.yawRate ?? 0,
          tractorYawAcc_rads2: r.out.yawAcc,
          unitGradesPct: [-8, -8, -8],
          couplingIncludedInTruckMass_kg: couplingU,
          brake: 0,
          mu: 0.85,
          dollyLocked: false,
        },
        unitMasses,
        dt,
      );
      hctArt = lastHctOut.state;
    }

    // Efter 2,0 s i −8 % backe: a ≈ −g·sin(−8 %) − C_rr·g ≈ 0,715 m/s² → v ≈ 1,43 m/s (inom ±8 % av facit och ±5 % av solo)
    const sinM8 = Math.sin(Math.atan(-0.08));
    const expectedA = -G * sinM8 - 0.0068 * G * Math.cos(Math.atan(-0.08));
    const expectedV = expectedA * 2.0;
    expect(Math.abs(hctDrive.v - expectedV) / expectedV).toBeLessThan(0.08);
    expect(Math.abs(hctDrive.v - soloSt.v) / soloSt.v).toBeLessThan(0.05);
  });

  it('F9 orakel: överlastad dollyboggi (1,36 m → 18 000 kg gräns enligt TrF 4 kap. 12 §) och axel > 10 000 kg flaggas over', () => {
    // Framtung bakre semi i A-dubbel: 28 000 kg långt fram (u = 1,2 m) → hög kingpin-last på 2-axlig dolly (tara 2 400 kg)
    const heavyFrontSemi = [
      makePallet('EUR', 7000, 0.8, 0.2, 'Fram 1'),
      makePallet('EUR', 7000, 0.8, 1.4, 'Fram 2'),
      makePallet('EUR', 7000, 2.0, 0.2, 'Fram 3'),
      makePallet('EUR', 7000, 2.0, 1.4, 'Fram 4'),
    ];
    const res = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: [], S2: heavyFrontSemi },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
    });
    const dollyCascade = res.cascade.units.find((u) => u.unitId === 'D1')!;
    expect(dollyCascade.axleGroupLoad_kg).toBeGreaterThan(20_000);

    // Dollyns 2-axliga boggi (axelavstånd 1,36 m ∈ [1,3, 1,8) m) har laggräns 18 000 kg i BK1/BK4 (TrF 4 kap. 12 § 2 c)
    const dollyGroupCheck = res.multiCombination.checks.find((c) => c.id === 'multi.legal.group.D1');
    expect(dollyGroupCheck).toBeDefined();
    expect(dollyGroupCheck!.limit).toBe(18_000);
    expect(dollyGroupCheck!.status).toBe('over');
    // Enskild axel på dolly (> 10 000 kg) ska också flaggas
    const dollyAxle1 = res.multiCombination.checks.find((c) => c.id === 'multi.legal.axle.D1.A1');
    expect(dollyAxle1).toBeDefined();
    expect(dollyAxle1!.limit).toBe(10_000);
    expect(dollyAxle1!.status).toBe('over');
    expect(res.multiCombination.legal).toBe('over');
  });

  it('F10 orakel: fullständig HCT-överlastavgift enligt lag (1972:435) 2–5 §§ (bevarar 4 §/3 § tågavdrag)', () => {
    // Fall A: 11-axlig A-dubbel med 5 600 kg tågviktsöverlast (79,6 t mot 74 t), alla axlar lagliga →
    //         4 § 1 st. ger floor100(5600/11) = 500 kg − 500 kg avdrag = 0 kr (lagtroget!)
    const evenDeck = (perPalletKg: number) =>
      Array.from({ length: 10 }, (_, i) => makePallet('EUR', perPalletKg, 1.0 + i * 1.15, 0.8, `P${i + 1}`));
    // Total: 10 t dragbil + 7,6 t S1 + 2,4 t D1 + 7,6 t S2 = 27,6 t tara; + 52 000 kg gods = 79 600 kg (+5 600 kg)
    // Jämnt fördelat 26 t per semi: varje axel ≈ 7,2–8,5 t (alla lagliga!), A1 ≈ 7,5 t, tandem ≈ 16 t (lagligt!).
    const over5600 = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: evenDeck(2600), S2: evenDeck(2600) },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
    });
    expect(over5600.multiCombination.trainGross_kg).toBeCloseTo(79_600, -1);
    expect(over5600.trainFee.trainBased).toBe(0);
    expect(over5600.trainFee.total).toBe(0);

    // Fall B: Laglig tågvikt (< 74 t) MEN grovt överlastad dollyboggi (> 21 000 kg mot 18 000 kg gräns) →
    //         4 § ger 0 kr, men 2 § + 5 § MÅSTE ta ut axel-/boggiavgift (> 2 000 kr)!
    const heavyFrontSemi = [
      makePallet('EUR', 7000, 0.8, 0.2, 'Fram 1'),
      makePallet('EUR', 7000, 0.8, 1.4, 'Fram 2'),
      makePallet('EUR', 7000, 2.0, 0.2, 'Fram 3'),
      makePallet('EUR', 7000, 2.0, 1.4, 'Fram 4'),
    ];
    const dollyOver = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: [], S2: heavyFrontSemi },
      roadClass: 'BK4',
      routeAllowance: 'hct_345m',
      lifted: [],
    });
    expect(dollyOver.multiCombination.trainGross_kg).toBeLessThan(74_000);
    expect(dollyOver.trainFee.trainBased).toBe(0);
    expect(dollyOver.trainFee.total).toBeGreaterThanOrEqual(2_000);
  });

  it('F4 + S5 orakel: alla HCT-typsläp uppfyller TSFS 2025:17-geometri, B-dubbel får aldrig negativ U, negativ U flaggas over och längder stämmer', () => {
    // 1. Alla presetter klarar sina TSFS 2025:17- och TrF 17/17 f §-geometrikrav (ingen 'over' i geometrikontrollerna)
    const cases: { presetId: 'semi136' | 'nordic27' | 'bdouble32' | 'adouble34'; tractor: typeof TYP_DRAGBIL_6X4 }[] = [
      { presetId: 'semi136', tractor: TYP_DRAGBIL_6X4 },
      { presetId: 'nordic27', tractor: CMO123 },
      { presetId: 'bdouble32', tractor: TYP_DRAGBIL_6X4 },
      { presetId: 'adouble34', tractor: TYP_DRAGBIL_6X4 },
    ];
    for (const tc of cases) {
      const preset = HCT_PRESETS[tc.presetId];
      const an = analyzeHctCombination({
        tractor: tc.tractor,
        tractorItems: [],
        presetId: tc.presetId,
        unitItems: {},
        roadClass: 'BK4',
        routeAllowance: preset.nominalTotalLength_m > 25.25 ? 'hct_345m' : 'public_road',
        lifted: [],
      });
      // Ingen geometrikontroll eller hörnradie får vara 'over'
      const geoOver = an.hct.checks.filter(
        (c) => (c.id.startsWith('tsfs2025.') || c.id.startsWith('hct.length.')) && c.status === 'over',
      );
      expect(geoOver).toEqual([]);
      // S5: nominalTotalLength_m ska stämma med beräknad totalLength_m (±0,30 m)
      expect(Math.abs(preset.nominalTotalLength_m - an.totalLength_m)).toBeLessThan(0.3);
      // Hörnradie kingpin → framkant på varje påhängsvagn/link ska vara ≤ 2,04 m (TrF 4 kap. 17 § 5 / 17 f § 4)
      for (const u of preset.units) {
        if (u.kind === 'dolly') continue;
        const cornerR = Math.hypot(u.frontOverhangFromHitch_m, u.boxWidth_m / 2);
        expect(cornerR).toBeLessThanOrEqual(2.04);
        expect(u.boxLength_m - u.frontOverhangFromHitch_m).toBeLessThanOrEqual(12.0 + 1e-6);
      }
    }

    // 2. B-dubbel med tom link och 27 t i bakre semin (xG = 5,2 m bakom kingpin) får INTE ge negativ U!
    const bdblEmptyLink = solveKingpinCascade(HCT_PRESETS.bdouble32.units, [
      { payload_kg: 0, payloadCogFromHitch_m: 4.5 },
      { payload_kg: 27_000, payloadCogFromHitch_m: 5.2 },
    ]);
    expect(bdblEmptyLink.tractorCouplingLoad_kg).toBeGreaterThan(0);

    // 3. Framtvingad negativ kopplingslast U < 0 ska flaggas som 'over' (aldrig tyst 0!)
    const badUnits = [
      { ...HCT_PRESETS.bdouble32.units[0]!, hitchToAxle_m: 6.8, hitchToRearCoupling_m: 10.5 },
      HCT_PRESETS.bdouble32.units[1]!,
    ];
    const negCascade = solveKingpinCascade(badUnits, [
      { payload_kg: 0, payloadCogFromHitch_m: 4.8 },
      { payload_kg: 27_000, payloadCogFromHitch_m: 5.2 },
    ]);
    expect(negCascade.tractorCouplingLoad_kg).toBeLessThan(0);
    expect(negCascade.hasNegativeCouplingLoad).toBe(true);
  });

  it('F15 orakel: HCT-krängning använder verklig CG-höjd, axelantalsskalad kRoll samt LTR/post-lyft-vältning på torr väg', () => {
    // 1. Verklig CG-höjd ur lasten i analyzeHctCombination: höga kollin (h = 2,2 m, cogHeight = 1,1 m, w = 0,4 m) ger tydligt högre CG än låga kollin (h = 0,4 m, cogHeight = 0,2 m)
    const lowCargo = Array.from({ length: 8 }, (_, i) => ({
      ...makePallet('EUR', 2500, 1.5 + i * 1.25, 0.8, `Låg-${i}`),
      height: 0.4,
      cogHeight: 0.2,
      w: 0,
    }));
    const highCargo = Array.from({ length: 8 }, (_, i) => ({
      ...makePallet('EUR', 2500, 1.5 + i * 1.25, 0.8, `Hög-${i}`),
      height: 2.2,
      cogHeight: 1.1,
      w: 0.4,
    }));
    const lowAn = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: lowCargo },
      roadClass: 'BK4',
      routeAllowance: 'public_road',
      lifted: [],
    });
    const highAn = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: highCargo },
      roadClass: 'BK4',
      routeAllowance: 'public_road',
      lifted: [],
    });
    expect(highAn.unitCogHeights_m[0]!).toBeGreaterThan(lowAn.unitCogHeights_m[0]! + 0.7);

    // 2. kRoll skalar med axelantalet (3-axlig > 2-axlig)
    expect(hctUnitRollStiffness_NmPerRad(3)).toBeGreaterThan(hctUnitRollStiffness_NmPerRad(2) * 1.3);

    // 3. Högre CG ger högre rollRatio i måttlig kurva (ay ≈ 2,2 m/s²)
    const runSemiCurve = (cogH: number, ayTarget: number, duration_s: number) => {
      const v = 18;
      const r0 = ayTarget / v;
      let st = initMultiArticulationState('semi136', 0, 0, 0);
      let hx = 0;
      let hz = 0;
      let hdg = 0;
      const dt = 1 / 60;
      let peakRatio = 0;
      let everTipped = false;
      for (let k = 0; k < Math.round(duration_s / dt); k++) {
        hdg += r0 * dt;
        hx += -Math.cos(hdg) * v * dt;
        hz += Math.sin(hdg) * v * dt;
        const out = stepMultiArticulation(
          st,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: hdg,
            tractorSpeed_ms: v,
            tractorAy_ms2: ayTarget,
            tractorYawRate_rads: r0,
            brake: 0,
            mu: 0.85,
            dollyLocked: false,
            unitCogHeight_m: [cogH],
          },
          [32_600],
          dt,
        );
        st = out.state;
        if (out.maxRollThreat > peakRatio) peakRatio = out.maxRollThreat;
        if (st.tipped) everTipped = true;
      }
      return { st, peakRatio, everTipped };
    };

    const modLow = runSemiCurve(1.4, 2.2, 2.5);
    const modHigh = runSemiCurve(2.5, 2.2, 2.5);
    expect(modHigh.peakRatio).toBeGreaterThan(modLow.peakRatio * 1.3);
    expect(modLow.everTipped).toBe(false);

    // 4. Ihållande kurva över statisk tippgräns på torr väg (cogH = 2,5 m → ay_tip = 9,81 × 1,02 / 2,5 ≈ 4,00 m/s²; kör ay = 5,5 m/s² < μ·g = 8,34):
    //    Släpet ska lyfta innerhjulen och faktiskt välta (tipped === true)!
    const overLimit = runSemiCurve(2.5, 5.5, 3.0);
    expect(overLimit.peakRatio).toBeGreaterThan(1.0);
    expect(overLimit.everTipped).toBe(true);
  });

  it('F16 orakel: vändcirkelkravet 12,5 / 5,3 m prövar enbart motordrivet fordon (TrF 4 kap. 17 § 10), ej hela HCT-tåget', () => {
    const semiSw = multiJointSweptPath(4.085, 1.35, 2.55, -0.5, HCT_PRESETS.semi136.units, 12.5);
    const adblSw = multiJointSweptPath(4.085, 1.35, 2.55, -0.5, HCT_PRESETS.adouble34.units, 12.5);
    // Handräkning för TYP6X4 (L + frontOverhang = 5,435 m, B = 2,55 m):
    // R0 = sqrt(12,5² − 5,435²) − 1,275 = 11,2566 − 1,275 = 9,9816 m
    // R_inre,motorfordon = R0 − 1,275 = 8,7066 m ≥ 5,30 m → GODKÄND enligt TrF 4 kap. 17 § 10!
    expect(semiSw.motorVehicleInnerRadius_m).toBeCloseTo(8.71, 1);
    expect(semiSw.motorVehiclePassesTrf17_10).toBe(true);
    expect(adblSw.motorVehicleInnerRadius_m).toBeCloseTo(8.71, 1);
    expect(adblSw.motorVehiclePassesTrf17_10).toBe(true);
    // Felaktig 17 e §-flagga ska inte längre finnas kvar
    expect('passesTrf17eCircle' in semiSw).toBe(false);
  });

  it('F17 orakel: solveKingpinCascade verifierar oberoende momentjämvikt (< 1e-6 Nm) per enhet', () => {
    const presets = ['semi136', 'bdouble32', 'nordic27', 'adouble34'] as const;
    for (const pid of presets) {
      const units = HCT_PRESETS[pid].units;
      const payloads = units.map((u) =>
        u.boxLength_m > 0
          ? { payload_kg: 18_500, payloadCogFromHitch_m: u.tareCogFromHitch_m - 0.35 }
          : { payload_kg: 0, payloadCogFromHitch_m: u.tareCogFromHitch_m },
      );
      const res = solveKingpinCascade(units, payloads);
      expect(res.unitMomentResiduals_Nm.length).toBe(units.length);
      expect(res.maxMomentResidual_Nm).toBeLessThan(1e-6);
      for (const mRes of res.unitMomentResiduals_Nm) {
        expect(Math.abs(mRes)).toBeLessThan(1e-6);
      }
    }
  });

  it('P1a orakel: HCT-bromsfysik med DUOMATIC-svälltid (EBS vs fördröjd), katastrofbroms < 4,5 bar och termisk fading i −8 %-backe', () => {
    const masses = [29_600, 2_400, 29_600];
    const dt = 1 / 60;

    // 1. Pneumatisk svälltid efter 0,25 s full broms: fördröjd ventil bygger bromstryck långsammare än EBS (särskilt på sista semin)
    let stEbs = initMultiArticulationState('adouble34', 0, 0, 0);
    let stDel = initMultiArticulationState('adouble34', 0, 0, 0);
    for (let k = 0; k < 15; k++) {
      const inpBase = {
        hitchX: -k * 20 * dt,
        hitchZ: 0,
        tractorHeading: 0,
        tractorSpeed_ms: 20,
        tractorAy_ms2: 0,
        tractorYawRate_rads: 0,
        brake: 1.0,
        mu: 0.8,
        dollyLocked: false,
      };
      stEbs = stepMultiArticulation(stEbs, { ...inpBase, brakeMode: 'ebs' }, masses, dt).state;
      stDel = stepMultiArticulation(stDel, { ...inpBase, brakeMode: 'delayed' }, masses, dt).state;
    }
    expect(stEbs.units[2]!.brakeChamber).toBeGreaterThan(0.75);
    expect(stDel.units[2]!.brakeChamber).toBeLessThan(stEbs.units[2]!.brakeChamber - 0.25);

    // 2. Katastrof-/fjäderbroms vid < 4,5 bar matartryck ansätter bromsarna automatiskt trots brake = 0
    let stEmerg = initMultiArticulationState('semi136', 0, 0, 0);
    let emergLong = 0;
    for (let k = 0; k < 30; k++) {
      const out = stepMultiArticulation(
        stEmerg,
        {
          hitchX: -k * 15 * dt,
          hitchZ: 0,
          tractorHeading: 0,
          tractorSpeed_ms: 15,
          tractorAy_ms2: 0,
          tractorYawRate_rads: 0,
          brake: 0,
          supplyPressure_bar: 3.5,
          mu: 0.8,
          dollyLocked: false,
        },
        [29_600],
        dt,
      );
      stEmerg = out.state;
      emergLong = out.hitchLongForce_N;
    }
    expect(stEmerg.units[0]!.brakeChamber).toBeGreaterThan(0.7);
    expect(emergLong).toBeLessThan(-30_000);

    // 3. Termisk bromsvärme & fading på 74 t A-dubbel i 20 m/s −8 %-backe under 15 s:
    //    Fotbroms (brake = 0,6) värmer släpens bromsar > 280 °C och ger brakeFade < 1;
    //    VEB+ utan färdbroms (brake = 0) håller släpbromsarna svala (< 65 °C, brakeFade === 1).
    let stHot = initMultiArticulationState('adouble34', 0, 0, 0);
    let stCool = initMultiArticulationState('adouble34', 0, 0, 0);
    for (let k = 0; k < 15 * 60; k++) {
      const hx = -k * 20 * dt;
      stHot = stepMultiArticulation(
        stHot,
        {
          hitchX: hx,
          hitchZ: 0,
          tractorHeading: 0,
          tractorSpeed_ms: 20,
          tractorAy_ms2: 0,
          tractorYawRate_rads: 0,
          unitGradesPct: [-8, -8, -8],
          brake: 0.6,
          mu: 0.8,
          dollyLocked: false,
        },
        masses,
        dt,
      ).state;
      stCool = stepMultiArticulation(
        stCool,
        {
          hitchX: hx,
          hitchZ: 0,
          tractorHeading: 0,
          tractorSpeed_ms: 20,
          tractorAy_ms2: 0,
          tractorYawRate_rads: 0,
          unitGradesPct: [-8, -8, -8],
          brake: 0,
          mu: 0.8,
          dollyLocked: false,
        },
        masses,
        dt,
      ).state;
    }
    expect(stHot.units[0]!.brakeTemp_C).toBeGreaterThan(330);
    expect(stHot.units[0]!.brakeFade).toBeLessThan(0.99);
    expect(stCool.units[0]!.brakeTemp_C).toBeLessThan(65);
    expect(stCool.units[0]!.brakeFade).toBe(1);
  });

  it('P1b orakel: släpsträckbroms, sidvind per skåpenhet, styrbar sista axel ≤ 30 km/h och verklig unitCogFromHitch_m', () => {
    const dt = 1 / 60;
    // 1. Släpsträckbroms (stretchBrake = 0,8) bromsar släpet utan färdbroms (brake = 0)
    let stStr = initMultiArticulationState('semi136', 0, 0, 0);
    let outStr = stepMultiArticulation(
      stStr,
      {
        hitchX: 0,
        hitchZ: 0,
        tractorHeading: 0,
        tractorSpeed_ms: 16,
        tractorAy_ms2: 0,
        tractorYawRate_rads: 0,
        brake: 0,
        stretchBrake: 0.8,
        mu: 0.8,
        dollyLocked: false,
      },
      [25_000],
      dt,
    );
    for (let k = 0; k < 25; k++) {
      outStr = stepMultiArticulation(
        outStr.state,
        {
          hitchX: -(k + 1) * 16 * dt,
          hitchZ: 0,
          tractorHeading: 0,
          tractorSpeed_ms: 16,
          tractorAy_ms2: 0,
          tractorYawRate_rads: 0,
          brake: 0,
          stretchBrake: 0.8,
          mu: 0.8,
          dollyLocked: false,
        },
        [25_000],
        dt,
      );
    }
    expect(outStr.hitchLongForce_N).toBeLessThan(-20_000);

    // 2. Aerodynamisk sidvind (21 m/s vinkelrätt mot körriktningen) skapar tydlig sidokraft och krängning på 13,55 m-skåpet
    let stCalm = initMultiArticulationState('semi136', 0, 0, 0);
    let stWind = initMultiArticulationState('semi136', 0, 0, 0);
    let latCalm = 0;
    let latWind = 0;
    for (let k = 0; k < 90; k++) {
      const hx = -k * 20 * dt;
      const base = {
        hitchX: hx,
        hitchZ: 0,
        tractorHeading: 0,
        tractorSpeed_ms: 20,
        tractorAy_ms2: 0,
        tractorYawRate_rads: 0,
        brake: 0,
        mu: 0.8,
        dollyLocked: false,
      };
      const rc = stepMultiArticulation(stCalm, base, [15_000], dt);
      const rw = stepMultiArticulation(
        stWind,
        { ...base, windSpeed_ms: 21, windDir_rad: Math.PI / 2 },
        [15_000],
        dt,
      );
      stCalm = rc.state;
      stWind = rw.state;
      latCalm = rc.hitchLatForce_N;
      latWind = rw.hitchLatForce_N;
    }
    expect(Math.abs(latWind - latCalm)).toBeGreaterThan(2_500);
    expect(Math.abs(stWind.units[0]!.roll)).toBeGreaterThan(Math.abs(stCalm.units[0]!.roll) + 0.008);

    // 3. Styrbar sista axel (TSFS 2025:17 13 § på S1 i adouble34): svänger i 18 km/h (5 m/s), låser till 0 över 30 km/h (12 m/s)
    const runSteerCheck = (v: number) => {
      let st = initMultiArticulationState('adouble34', 0, 0, 0);
      let hx = 0;
      let hz = 0;
      let hdg = 0;
      const r0 = v / 25;
      for (let k = 0; k < 180; k++) {
        hdg += r0 * dt;
        hx += -Math.cos(hdg) * v * dt;
        hz += Math.sin(hdg) * v * dt;
        st = stepMultiArticulation(
          st,
          {
            hitchX: hx,
            hitchZ: hz,
            tractorHeading: hdg,
            tractorSpeed_ms: v,
            tractorAy_ms2: v * r0,
            tractorYawRate_rads: r0,
            brake: 0,
            mu: 0.8,
            dollyLocked: false,
          },
          [22_000, 2_400, 22_000],
          dt,
        ).state;
      }
      return st.units[0]!.steeredAxleAngle_rad;
    };
    expect(Math.abs(runSteerCheck(5))).toBeGreaterThan(0.02);
    expect(runSteerCheck(12)).toBe(0);

    // 4. Verklig unitCogFromHitch_m i analyzeHctCombination flyttas framåt när last placeras långt fram vs bak
    const frontCargo = Array.from({ length: 6 }, (_, i) => makePallet('EUR', 2500, 0.2 + i * 0.9, 0.8, `Fram-${i}`));
    const rearCargo = Array.from({ length: 6 }, (_, i) => makePallet('EUR', 2500, 7.5 + i * 0.9, 0.8, `Bak-${i}`));
    const anFront = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: frontCargo },
      roadClass: 'BK4',
      routeAllowance: 'public_road',
      lifted: [],
    });
    const anRear = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'semi136',
      unitItems: { S1: rearCargo },
      roadClass: 'BK4',
      routeAllowance: 'public_road',
      lifted: [],
    });
    expect(anRear.unitCogFromHitch_m[0]!).toBeGreaterThan(anFront.unitCogFromHitch_m[0]! + 3.0);

    // 5. Regressionstest: analyzeHctCombination returnerar tractorCouplingLoads (vändskivelast U på TYP6X4)
    //    så att buildTestDriveData / körfysiken får rätt dragbilsmassa & boggigrepptryck (> 5 t på vändskivan)
    const anDouble = analyzeHctCombination({
      tractor: TYP_DRAGBIL_6X4,
      tractorItems: [],
      presetId: 'adouble34',
      unitItems: { S1: frontCargo, S2: rearCargo },
      roadClass: 'BK4',
      routeAllowance: 'public_road',
      lifted: [],
    });
    expect(anDouble.tractorCouplingLoads.length).toBe(1);
    expect(anDouble.tractorCouplingLoads[0]!.forceN / 9.81).toBeGreaterThan(5_000);
  });
});
