import { describe, expect, it } from 'vitest';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { defaultScenarioCMO123 } from '../src/cargo/scenario';
import { initHistory, reducer } from '../src/state/store';
import { stepDrive, type DriveCarParams, type DriveState } from '../src/physics/drive';
import {
  computeSawtoothChart,
  computeTractiveEffortChart,
  evaluateBsfc_gPerKwh,
  evaluateEngineAtRpm,
  evaluateRetarderAtRpm,
  gearEfficiency,
  gearShiftTiming,
  POWERTRAIN_CONSTANTS,
  resolveDriveTyreRadius,
  resolvePowertrain,
  rotationalInertiaFactor,
  rpmAtSpeed,
  stepClutch,
  stepEngineThermalAndFuel,
} from '../src/physics/powertrain';

describe('Realistiska drivlinor (powertrain.ts – v1.4.0)', () => {
  it('löser upp EAO533 korrekt: 16,35 l V8 (2 700 Nm), GRSO925R överväxel 0,80 × R780 3,27:1', () => {
    const pt = resolvePowertrain(EAO533);
    expect(pt.architecture).toBe('v8_diesel');
    expect(pt.cylinders).toBe(8);
    expect(pt.fuelKind).toBe('diesel');
    expect(pt.power_kW).toBe(382);
    expect(pt.torque_Nm).toBe(2700);
    expect(pt.gearboxFamily).toBe('overdrive_12');
    expect(pt.directGear).toBe(11);
    expect(pt.rearAxleRatio).toBeCloseTo(3.27, 4);
    expect(pt.gearboxRatios[10]).toBeCloseTo(1.0, 4);
    expect(pt.gearboxRatios[11]).toBeCloseTo(0.8, 4);
    expect(pt.totalRatios[11]).toBeCloseTo(0.8 * 3.27, 4);
    // Verkningsgrad: 11:an direktväxel = 0,97, 12:an överväxel = 0,955
    expect(gearEfficiency(pt, 11)).toBeCloseTo(0.97, 4);
    expect(gearEfficiency(pt, 12)).toBeCloseTo(0.955, 4);

    // Exakt 2 700 Nm på vridmomentsplatån (1 000–1 350 rpm)
    expect(evaluateEngineAtRpm(pt, 1000).torque_Nm).toBeCloseTo(2700, 1);
    expect(evaluateEngineAtRpm(pt, 1200).torque_Nm).toBeCloseTo(2700, 1);
    expect(evaluateEngineAtRpm(pt, 1350).torque_Nm).toBeCloseTo(2700, 1);
    // Konstant märkeffekt 382 kW i effektbandet (1 450–1 900 rpm)
    expect(evaluateEngineAtRpm(pt, 1650).power_kW).toBeCloseTo(382, 1);
    expect(evaluateEngineAtRpm(pt, 1900).power_kW).toBeCloseTo(382, 1);

    // Handräkning varvtal i 80 km/h: v = 22,2222 m/s, r_rull = 0,975 * 0,50625 = 0,49359375 m
    const expectedR = 0.975 * (POWERTRAIN_CONSTANTS.defaultTyreDiameter_m / 2);
    const expectedRpm80 = ((80 / 3.6) / (2 * Math.PI * expectedR)) * 60 * (0.8 * 3.27);
    const saw = computeSawtoothChart(pt);
    expect(saw.topGearRpmAt80_kmh).toBeCloseTo(expectedRpm80, 1);
    expect(saw.topGearRpmAt80_kmh).toBeGreaterThan(1080);
    expect(saw.topGearRpmAt80_kmh).toBeLessThan(1160);
    expect(saw.topGearInGreenAt80).toBe(true);
  });

  it('löser upp CMO123 korrekt: rak 6:a HPDI LNG, överväxel ATO2612-typ (65 t tågvikt), 315/70 R22,5 och VEB+-kurva', () => {
    const pt = resolvePowertrain(CMO123);
    expect(pt.architecture).toBe('inline6_lng_hpdi');
    expect(pt.cylinders).toBe(6);
    expect(pt.fuelKind).toBe('lng');
    expect(pt.power_kW).toBe(345);
    expect(pt.gearboxFamily).toBe('overdrive_12');
    expect(pt.directGear).toBe(11);
    expect(gearEfficiency(pt, 11)).toBeCloseTo(0.97, 4);
    expect(gearEfficiency(pt, 12)).toBeCloseTo(0.955, 4);
    expect(pt.provenance.gearbox.status).toBe('estimated');
    expect(pt.provenance.rearAxleRatio.note).toContain('3,08:1');

    // Handräknad däckdiameter för 315/70 R22,5: 22,5*0,0254 + 2*0,315*0,70 = 0,5715 + 0,441 = 1,0125 m
    const tyre = resolveDriveTyreRadius(CMO123);
    expect(tyre.freeTyreRadius_m).toBeCloseTo(1.0125 / 2, 5);
    expect(tyre.rollingRadius_m).toBeCloseTo(0.975 * (1.0125 / 2), 5);
    expect(tyre.provenance.status).toBe('calculated');
    expect(pt.provenance.torque_Nm.status).toBe('estimated');
    expect(pt.provenance.rearAxleRatio.status).toBe('estimated');

    // Verifierar VEB+-kurvans punkter (327 kW @ 2 100, 357 kW @ 2 300)
    expect(evaluateRetarderAtRpm(pt, 2100)).toBeCloseTo(327, 1);
    expect(evaluateRetarderAtRpm(pt, 2300)).toBeCloseTo(357, 1);
    expect(evaluateRetarderAtRpm(pt, 2200)).toBeCloseTo(342, 1);
    // Registerprofilen får inte ha ändrats
    expect(CMO123.powertrain?.torque_Nm).toBeNull();
    expect(CMO123.powertrain?.rearAxleRatio).toBeNull();
  });

  it('handräknar rotationsmasstillägg γ_m(g) med strikt ordning γ_m(C1) > γ_m(D1) > γ_m(D6) > γ_m(D12)', () => {
    const pt = resolvePowertrain(CMO123);
    const m = 26_000;
    const gC1 = rotationalInertiaFactor(pt, 0, m);
    const g1 = rotationalInertiaFactor(pt, 1, m);
    const g6 = rotationalInertiaFactor(pt, 6, m);
    const g12 = rotationalInertiaFactor(pt, 12, m);

    const exact12 =
      1 +
      (POWERTRAIN_CONSTANTS.wheelInertia_kgm2 +
        pt.flywheelInertia_kgm2 * pt.totalRatios[11]! * pt.totalRatios[11]! * gearEfficiency(pt, 12)) /
        (m * pt.rollingRadius_m * pt.rollingRadius_m);
    expect(g12).toBeCloseTo(exact12, 5);
    expect(gC1).toBeGreaterThan(g1);
    expect(g1).toBeGreaterThan(g6);
    expect(g6).toBeGreaterThan(g12);
    expect(g12).toBeGreaterThan(1.01);
    expect(g12).toBeLessThan(1.05);
  });

  it('skiljer på split-halvsteg (0,15 s), huvudväxel (0,21 s) och range-skifte 6 ↔ 7 (0,34 s)', () => {
    const split = gearShiftTiming(7, 8);
    expect(split.duration_s).toBeCloseTo(0.15, 3);
    expect(split.isRangeShift).toBe(false);

    const main = gearShiftTiming(8, 9);
    expect(main.duration_s).toBeCloseTo(0.21, 3);
    expect(main.isRangeShift).toBe(false);

    const rangeUp = gearShiftTiming(6, 7);
    expect(rangeUp.duration_s).toBeCloseTo(0.34, 3);
    expect(rangeUp.isRangeShift).toBe(true);

    const rangeDown = gearShiftTiming(7, 6);
    expect(rangeDown.duration_s).toBeCloseTo(0.34, 3);
    expect(rangeDown.isRangeShift).toBe(true);
  });

  it('torrlamellkopplingen värms kraftigt vid tung start på hög växel men förblir sval på krypväxel C1', () => {
    const pt = resolvePowertrain(CMO123, { gearboxFamily: 'direct_12' });
    const ratioD4 = pt.totalRatios[3]!; // ~18,7
    const ratioC1 = pt.crawlerFwdTotalRatio; // ~84,6

    // Simulera 14 s tung krypkörning 0,5 m/s (1,8 km/h) i motlut med 2 300 Nm på D4 (slirar tungt) vs C1 (redan låst över 780 rpm)
    let tempD4 = 45;
    let warnD4 = false;
    for (let i = 0; i < 140; i++) {
      const r = stepClutch(tempD4, 1150, 0.5, ratioD4, pt.rollingRadius_m, 2300, 1, false, 20, 0.1);
      tempD4 = r.clutchTemp_C;
      warnD4 = r.clutchOverheatWarn;
    }

    let tempC1 = 45;
    for (let i = 0; i < 140; i++) {
      const r = stepClutch(tempC1, 1150, 0.5, ratioC1, pt.rollingRadius_m, 2300, 1, false, 20, 0.1);
      tempC1 = r.clutchTemp_C;
    }

    expect(tempD4).toBeGreaterThan(220);
    expect(warnD4).toBe(true);
    expect(tempC1).toBeLessThan(60);
    expect(tempD4).toBeGreaterThan(tempC1 + 160);

    // Skyddsbegränsning aktiveras över 360 °C
    const hot = stepClutch(410, 1200, 0.2, ratioD4, pt.rollingRadius_m, 2300, 1, false, 20, 0.1);
    expect(hot.torqueLimitScale).toBeLessThan(0.85);
  });

  it('motortermik & kylfläkthysteres (96 °C till / 91 °C från) samt 2D BSFC & 0,0 fuel cut-off', () => {
    const ptDiesel = resolvePowertrain(EAO533);
    const ptLng = resolvePowertrain(CMO123);

    // BSFC minimum ligger i gröna bandet (1 200 rpm, 75 % last), högre vid låg last eller högt varvtal
    const bsfcOpt = evaluateBsfc_gPerKwh(ptDiesel, 1200, 0.75);
    const bsfcLowLoad = evaluateBsfc_gPerKwh(ptDiesel, 1200, 0.15);
    const bsfcHighRpm = evaluateBsfc_gPerKwh(ptDiesel, 2100, 0.75);
    expect(bsfcOpt).toBeLessThan(196);
    expect(bsfcLowLoad).toBeGreaterThan(bsfcOpt + 40);
    expect(bsfcHighRpm).toBeGreaterThan(bsfcOpt + 35);

    // Fuel cut-off vid motorbromsning i växel > 750 rpm ger exakt 0,0 l/h och 0,0 kg/h
    const cut = stepEngineThermalAndFuel(
      { coolantTemp_C: 88, oilTemp_C: 96, egt_C: 420, fanActive: false },
      ptDiesel,
      2100,
      0,
      0,
      300,
      0,
      0,
      18,
      false,
      20,
      0.5,
    );
    expect(cut.fuelCutOff).toBe(true);
    expect(cut.dieselRate_lph).toBe(0);
    expect(cut.lngRate_kgph).toBe(0);
    expect(cut.fuelPer100km).toBe(0);

    // LNG-bil redovisar LNG (kg/h) + liten tänddieselmängd (l/h), Diesel-bil redovisar enbart diesel (l/h)
    const lngCruise = stepEngineThermalAndFuel(
      { coolantTemp_C: 87, oilTemp_C: 94, egt_C: 350, fanActive: false },
      ptLng,
      1150,
      160,
      0,
      0,
      0.65,
      0.65,
      22.2,
      false,
      20,
      1.0,
    );
    expect(lngCruise.fuelCutOff).toBe(false);
    expect(lngCruise.lngRate_kgph).toBeGreaterThan(20);
    expect(lngCruise.dieselRate_lph).toBeGreaterThan(1);
    expect(lngCruise.dieselRate_lph).toBeLessThan(6);

    // Kylfläkthysteres: full backklättring värmer över 96 °C → fläkt slår på; håller sig PÅ vid 93 °C; slår AV under 91 °C
    let st = { coolantTemp_C: 94, oilTemp_C: 102, egt_C: 520, fanActive: false };
    for (let i = 0; i < 60; i++) {
      st = stepEngineThermalAndFuel(st, ptDiesel, 1650, 380, 0, 0, 1.0, 1.0, 7.5, false, 20, 0.5).state;
      if (st.fanActive) break;
    }
    expect(st.fanActive).toBe(true);
    expect(st.coolantTemp_C).toBeGreaterThanOrEqual(96);

    // Vid 93 °C ska fläkten fortsatt vara PÅ (hysteres)
    const mid = stepEngineThermalAndFuel(
      { coolantTemp_C: 93, oilTemp_C: 100, egt_C: 260, fanActive: true },
      ptDiesel,
      1200,
      40,
      12,
      0,
      0.2,
      0.2,
      20,
      false,
      20,
      0.1,
    );
    expect(mid.state.fanActive).toBe(true);

    // När kylvätskan svalnat under 91 °C slår fläkten AV
    const cooled = stepEngineThermalAndFuel(
      { coolantTemp_C: 90.5, oilTemp_C: 96, egt_C: 220, fanActive: true },
      ptDiesel,
      1200,
      40,
      12,
      0,
      0.2,
      0.2,
      20,
      false,
      20,
      0.5,
    );
    expect(cooled.state.fanActive).toBe(false);
  });

  it('dragkrafts- & backtagningsdiagram: handräknad hjulkraft och tydlig skillnad mellan 460 LNG och 730 V8', () => {
    const pt460 = resolvePowertrain(CMO123);
    const pt730 = resolvePowertrain(CMO123, { enginePresetId: 'scania_dc16_730_v8', rearAxleRatio: 3.27, gearboxFamily: 'overdrive_12' });
    const tr460 = computeTractiveEffortChart(pt460, 40_000, { driveLoad_kg: 11_500, mu: 0.8 });
    const tr730 = computeTractiveEffortChart(pt730, 40_000, { driveLoad_kg: 11_500, mu: 0.8 });

    // Handräkning peak hjulkraft på D1 för pt460
    const d1 = tr460.gears[1]!;
    const expectedPeak_kN = (pt460.torque_Nm * pt460.totalRatios[0]! * 0.955) / pt460.rollingRadius_m / 1000;
    expect(d1.peakForce_kN).toBeCloseTo(expectedPeak_kN, 2);

    // C1 har högre motor-backtagning än D1 (och i båda begränsas effektiv lutning av drivgreppet)
    expect(tr460.gears[0]!.engineMaxGrade_pct).toBeGreaterThan(tr460.gears[1]!.engineMaxGrade_pct);
    // 730 V8 håller klart högre jämviktsfart i +8 % motlut med 40 t än 460 LNG
    const bal8_460 = tr460.gradeBalances.find((b) => b.gradePct === 8)!;
    const bal8_730 = tr730.gradeBalances.find((b) => b.gradePct === 8)!;
    expect(bal8_730.balanceSpeed_kmh).toBeGreaterThan(bal8_460.balanceSpeed_kmh + 8);
  });

  it('Drivlinelabb i store.ts (setPowertrainLab) är icke-förstörande och stöder ångra/gör om', () => {
    const h0 = initHistory(defaultScenarioCMO123());
    const h1 = reducer(h0, {
      type: 'setPowertrainLab',
      override: { enginePresetId: 'scania_dc16_730_v8', rearAxleRatio: 3.67 },
    });
    expect(h1.present.powertrainLab?.enginePresetId).toBe('scania_dc16_730_v8');
    expect(h1.present.powertrainLab?.rearAxleRatio).toBe(3.67);

    const hUndo = reducer(h1, { type: 'undo' });
    expect(hUndo.present.powertrainLab).toBeUndefined();

    const hReset = reducer(h1, { type: 'setPowertrainLab', override: undefined });
    expect(hReset.present.powertrainLab).toBeUndefined();
  });

  it('stepDrive med powertrain integrerar varvtal, V8-moment, fuel cut-off och ackumulerad bränsleförbrukning', () => {
    const pt = resolvePowertrain(EAO533);
    const params: DriveCarParams = {
      mass_kg: 26_000,
      power_kW: pt.power_kW,
      driveLoad_kg: 11_000,
      frontLoad_kg: 7_500,
      rearNonDrivenLoad_kg: 7_500,
      wheelbase: 5.2,
      mu: 0.8,
      frontArea: 10.5,
      rolloverAy: null,
      wheelLiftAy: null,
      cargoAy: null,
      cargoAx: null,
      engineBrake_kW: pt.engineBrake_kW,
      powertrain: pt,
      chassis: {
        a_m: 3.0,
        b_m: 2.2,
        izz_kgm2: 180_000,
        ixx_kgm2: 32_000,
        iyy_kgm2: 170_000,
        rollArm_m: 1.1,
        cogHeight_m: 1.8,
        cogY_m: 0,
        rollStiffness_NmPerRad: 1_100_000,
        frontRollStiffnessShare: 0.35,
        rollDamping_NmsPerRad: 95_000,
        frontTrack_m: 2.05,
        rearTrack_m: 1.83,
        frontTwin: false,
        driveTwin: true,
        tagTwin: false,
        tagSteered: true,
        scrubArm_kgm: 0,
      },
    };

    // Marschfart 80 km/h (22,22 m/s) på 12:an (överväxel 0,80 × 3,27) under gas
    let st: DriveState = { x: 0, z: 0, heading: 0, v: 80 / 3.6, steer: 0, gear: 12, rpm: 1125 };
    const rCruise = stepDrive(st, { throttle: 0.7, brake: 0, steer: 0, reverse: false, manualGear: 12 }, params, 0.05);
    expect(rCruise.out.gearboxRatio).toBeCloseTo(0.8, 3);
    expect(rCruise.out.rearAxleRatio).toBeCloseTo(3.27, 3);
    expect(rCruise.out.totalRatio).toBeCloseTo(0.8 * 3.27, 3);
    expect(rCruise.out.rpm).toBeCloseTo(rpmAtSpeed(80, 0.8 * 3.27, pt.rollingRadius_m), 0);
    expect(rCruise.out.fuelCutOff).toBe(false);
    expect(rCruise.out.fuelRate_lph).toBeGreaterThan(20);
    expect(rCruise.out.fuelUsed_l).toBeGreaterThan(0);

    // Motorbromsning nedför −8 % utan gas → fuel cut-off = true och 0,0 l/h
    st = rCruise.state;
    const rCoast = stepDrive(
      st,
      { throttle: 0, brake: 0, steer: 0, reverse: false, retarder: 1, gradePct: -8, manualGear: 9 },
      params,
      0.05,
    );
    expect(rCoast.out.fuelCutOff).toBe(true);
    expect(rCoast.out.fuelRate_lph).toBe(0);
    expect(rCoast.out.retarderPower_kW).toBeGreaterThan(150);
  });
});
