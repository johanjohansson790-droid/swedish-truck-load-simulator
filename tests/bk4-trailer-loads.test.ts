/**
 * Handräknade fysiktester för 5-axligt 25,25 m BK4-fullsläp (full38) och live lastfördelning
 * på släp (applyTrailerLoadPreset, computeTrailerAxleLoads, 2-leds inskärning, RWA och krängning).
 */
import { describe, expect, it } from 'vitest';
import {
  analyzeTrailerCombination,
  applyTrailerLoadPreset,
  computeTrailerAxleLoads,
  fullTrailerOffTracking,
  initTrailerState,
  stepTrailer,
  TRAILER_PRESETS,
} from '../src/physics/trailer';

const TRUCK_MASS_KG = 25_600;
const TRUCK_WB_M = 5.3;
const HITCH_BEHIND_A1_M = 8.6; // d_oh = 8,6 − 5,3 = 3,3 m

describe('5-axligt 25,25 m BK4-fullsläp (full38) – geometri och 2-leds inskärning', () => {
  it('handräknad 2-leds inskärning i R 16 m: R_T = √(R² + a_bak² − L_d² − L_w²) ≈ 13,684 m → ΔR ≈ 2,316 m (> 24 m full32)', () => {
    const bk4 = TRAILER_PRESETS.full38;
    expect(bk4.kind).toBe('full_trailer');
    expect(bk4.mass_kg).toBe(38_000);
    expect(bk4.couplingLoad_kg).toBe(0);
    expect(bk4.rearBogieAxles).toBe(3);
    expect(bk4.dollyHitchToAxle_m).toBe(3.15);
    expect(bk4.turntableToRearAxle_m).toBe(8.35);

    // Exakt handräkning: R_D² = 16² + 3,3² − 3,15² = 256,9675; R_T = √(256,9675 − 8,35²) = √187,245 ≈ 13,68375 m
    const expectedRd = Math.sqrt(16 * 16 + 3.3 * 3.3 - 3.15 * 3.15);
    const expectedRt = Math.sqrt(expectedRd * expectedRd - 8.35 * 8.35);
    const expectedR16 = 16 - expectedRt;
    const actualR16 = fullTrailerOffTracking(16, 3.3, 3.15, 8.35);
    expect(actualR16.dollyRadius_m).toBeCloseTo(expectedRd, 6);
    expect(actualR16.rearRadius_m).toBeCloseTo(expectedRt, 6);
    expect(actualR16.offTracking_m).toBeCloseTo(expectedR16, 6);
    expect(actualR16.offTracking_m).toBeCloseTo(2.31625, 4);

    // 25,25 m BK4 skär in ca 0,51 m mer än 24 m full32 i samma R 16 m-kurva
    const an32 = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, TRAILER_PRESETS.full32);
    const an38 = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, bk4);
    expect(an38.combinationMass_kg).toBe(63_600);
    expect(an38.offTrackingR16_m).toBeCloseTo(expectedR16, 5);
    expect(an38.offTrackingR16_m - an32.offTrackingR16_m).toBeCloseTo(0.5101, 3);
    expect(an38.offTrackingR25_m).toBeGreaterThan(an32.offTrackingR25_m);
  });
});

describe('Släpets lastfördelning – exakt statisk balkjämvikt, axelgrupper och dynamik', () => {
  it('BK4 full38: balanserad last håller dolly ≤ 18 t och trippelboggi ≤ 24 t; framlaster/baklaster ger handräknad överlast', () => {
    const base = TRAILER_PRESETS.full38;

    // 1. Balanserad: dolly 0,42 · 38 000 = 15 960 kg, trippel 0,58 · 38 000 = 22 040 kg
    const bal = computeTrailerAxleLoads(base, 'balanced');
    expect(bal.frontAxles).toBe(2);
    expect(bal.rearAxles).toBe(3);
    expect(bal.frontGroup_kg).toBeCloseTo(15_960, 4);
    expect(bal.rearGroup_kg).toBeCloseTo(22_040, 4);
    expect(bal.frontGroupLimit_kg).toBe(18_000);
    expect(bal.rearGroupLimit_kg).toBe(24_000);
    expect(bal.couplingLoad_kg).toBe(0);
    expect(bal.overloaded).toBe(false);
    expect(bal.warning).toBeNull();

    // 2. Framtungt släp: Δx = 0,70 · (−0,18) · 13,6 = −1,7136 m → c_ny = 4,843 − 1,7136 = 3,1294 m
    const dx = 0.7 * 0.18 * 13.6;
    const cFront = 8.35 * (1 - 0.42) - dx;
    const expectedFrontDolly = 38_000 * (1 - cFront / 8.35);
    const front = computeTrailerAxleLoads(base, 'front');
    expect(front.frontGroup_kg).toBeCloseTo(expectedFrontDolly, 2);
    expect(front.rearGroup_kg).toBeCloseTo(38_000 - expectedFrontDolly, 2);
    expect(front.frontGroup_kg).toBeGreaterThan(18_000);
    expect(front.overloaded).toBe(true);
    expect(front.warning).toContain('Dollyboggi');

    // Steiners sats ökar girtrögheten I_zz med m_last · Δx²
    const specFront = applyTrailerLoadPreset(base, 'front');
    expect(specFront.izz_kgm2).toBeCloseTo(560_000 + 0.7 * 38_000 * dx * dx, 1);

    // 3. Baktungt släp: trippelboggin passerar 24 t-gränsen
    const cRear = 8.35 * (1 - 0.42) + dx;
    const expectedRearTriple = 38_000 * (cRear / 8.35);
    const rear = computeTrailerAxleLoads(base, 'rear');
    expect(rear.rearGroup_kg).toBeCloseTo(expectedRearTriple, 2);
    expect(rear.rearGroup_kg).toBeGreaterThan(24_000);
    expect(rear.overloaded).toBe(true);
    expect(rear.warning).toContain('Trippelboggi');

    // På 2-leds fullsläp ökar en överlastad kort 3,15 m dolly (23,8 t) led-1-RWA kraftigt vid 0,5 Hz
    const anFront = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, applyTrailerLoadPreset(base, 'front'));
    const anBal = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, applyTrailerLoadPreset(base, 'balanced'));
    expect(anFront.rwa80).toBeGreaterThan(anBal.rwa80);

    // 4. Topptungt släp: +0,48 m tyngdpunktshöjd sänker krängningsfrekvensen f_φ
    const specHigh = applyTrailerLoadPreset(base, 'high');
    expect(specHigh.cogHeight_m).toBeCloseTo(2.56, 6);
    expect(specHigh.ixx_kgm2).toBeGreaterThan(base.ixx_kgm2);
    const anHigh = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, specHigh);
    expect(anHigh.rollFreq_Hz).toBeLessThan(anBal.rollFreq_Hz);
  });

  it('centralaxelkärra box12: framtung ger > 1 500 kg kroktryck S och baktung ger negativ lyftande stödlast (< 0 kg) samt högre RWA', () => {
    const base = TRAILER_PRESETS.box12;

    const bal = computeTrailerAxleLoads(base, 'balanced');
    expect(bal.couplingLoad_kg).toBe(1000);
    expect(bal.rearGroup_kg).toBe(11_000);
    expect(bal.overloaded).toBe(false);

    // Framtung: Δx = 0,66 · (−0,18) · 7,4 = −0,87912 m → c = 4,07088 m → S = round(12 000 · (1 − 4,07088/5,4)) = 2 954 kg
    const dx = 0.66 * 0.18 * 7.4;
    const expectedFrontS = Math.round(12_000 * (1 - (4.95 - dx) / 5.4));
    const front = computeTrailerAxleLoads(base, 'front');
    expect(front.couplingLoad_kg).toBe(expectedFrontS);
    expect(front.couplingLoad_kg).toBeGreaterThan(1500);
    expect(front.overloaded).toBe(true);
    expect(front.warning).toContain('stödlast');

    // Baktung: c = 4,95 + 0,87912 = 5,82912 m > 5,4 m → S = −954 kg (lyfter kroken!) och högre RWA!
    const expectedRearS = Math.round(12_000 * (1 - (4.95 + dx) / 5.4));
    const rear = computeTrailerAxleLoads(base, 'rear');
    expect(rear.couplingLoad_kg).toBe(expectedRearS);
    expect(rear.couplingLoad_kg).toBeLessThan(0);
    expect(rear.overloaded).toBe(true);
    expect(rear.warning).toContain('Negativ stödlast');

    const anBoxFront = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, applyTrailerLoadPreset(base, 'front'));
    const anBoxBal = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, applyTrailerLoadPreset(base, 'balanced'));
    const anBoxRear = analyzeTrailerCombination(TRUCK_MASS_KG, TRUCK_WB_M, HITCH_BEHIND_A1_M, applyTrailerLoadPreset(base, 'rear'));
    expect(anBoxRear.rwa80).toBeGreaterThan(anBoxBal.rwa80);
    expect(anBoxBal.rwa80).toBeGreaterThan(anBoxFront.rwa80);
  });
});

describe('Realtidsfysik (stepTrailer) för 5-axligt BK4-fullsläp och topptung last', () => {
  it('stadig kurva med 38 t BK4-fullsläp: båda lederna ψ₁ och ψ₂ öppnas korrekt, dollyavstånd 3,15 m bevaras och Hög TP kränger mer än Mitt', () => {
    const runCorner = (preset: 'balanced' | 'high') => {
      const spec = applyTrailerLoadPreset(TRAILER_PRESETS.full38, preset);
      const hitchBehind = 3.3;
      let tr = initTrailerState(0, 0, 0, hitchBehind, spec);
      let x = 0;
      let z = 0;
      let heading = 0;
      const v = 10.5;
      const yawRate = v / 26; // R = 26 m vänsterkurva (ay ≈ 4,24 m/s²)
      const ay = v * yawRate;
      const dt = 0.01;
      let maxAbsRoll = 0;
      let maxRollRatio = 0;
      let lastOut = null;
      for (let i = 0; i < 400; i++) {
        heading += yawRate * dt;
        x -= Math.cos(heading) * v * dt;
        z += Math.sin(heading) * v * dt;
        const step = stepTrailer(
          tr,
          {
            x,
            z,
            heading,
            v,
            vy: 0,
            yawRate,
            ax: 0,
            ay,
            yawAcc: 0,
            hitchBehindCog_m: hitchBehind,
            brakeInput: 0,
            mu: 0.85,
            gradePct: 0,
            escEnabled: true,
          },
          spec,
          dt,
        );
        tr = step.state;
        lastOut = step.out;
        maxAbsRoll = Math.max(maxAbsRoll, Math.abs(step.out.rollDeg));
        maxRollRatio = Math.max(maxRollRatio, step.out.rollRatio);
      }
      const dollyDist = Math.hypot(tr.hitchX - lastOut!.turntableX, tr.hitchZ - lastOut!.turntableZ);
      return { tr, out: lastOut!, maxAbsRoll, maxRollRatio, dollyDist };
    };

    const bal = runCorner('balanced');
    const high = runCorner('high');

    // Exakt geometrisk koppling dragkrok → vändkrans (L_d = 3,15 m)
    expect(bal.dollyDist).toBeCloseTo(3.15, 4);
    // Båda lederna (ψ₁ och ψ₂) har tydligt utslag åt samma håll i kurvan
    expect(Math.abs(bal.out.dollyArticulationDeg)).toBeGreaterThan(3);
    expect(Math.abs(bal.out.turntableArticulationDeg)).toBeGreaterThan(10);
    expect(Math.sign(bal.out.dollyArticulationDeg)).toBe(Math.sign(bal.out.turntableArticulationDeg));

    // Topptungt släp (+0,48 m TP) ger markant större krängning och närmare tippgränsen!
    expect(high.maxAbsRoll).toBeGreaterThan(bal.maxAbsRoll * 1.25);
    expect(high.maxRollRatio).toBeGreaterThan(bal.maxRollRatio * 1.2);
  });

  it('DUOMATIC fördröjd släpbroms på 38 t BK4-fullsläp ger tydlig påskjutande kraft i dragstången i början av inbromsningen', () => {
    const spec = TRAILER_PRESETS.full38;
    const runBrake = (brakeMode: 'ebs' | 'delayed') => {
      let tr = initTrailerState(0, 0, 0, 3.3, spec);
      let x = 0;
      let v = 18;
      const dt = 0.02;
      let peakPush = -Infinity;
      for (let k = 0; k < 45; k++) {
        const ax = -4.2;
        v = Math.max(0, v + ax * dt);
        x -= v * dt;
        const step = stepTrailer(
          tr,
          {
            x,
            z: 0,
            heading: 0,
            v,
            vy: 0,
            yawRate: 0,
            ax,
            ay: 0,
            yawAcc: 0,
            hitchBehindCog_m: 3.3,
            brakeInput: 1,
            mu: 0.85,
            gradePct: 0,
            escEnabled: true,
            usePneumatics: true,
            supplyPressure_bar: 9.8,
            brakeMode,
          },
          spec,
          dt,
        );
        tr = step.state;
        if (k >= 10) peakPush = Math.max(peakPush, step.out.couplingCompressive_kN);
      }
      return peakPush;
    };

    const ebsPush = runBrake('ebs');
    const delayedPush = runBrake('delayed');
    expect(delayedPush).toBeGreaterThan(20);
    expect(delayedPush).toBeGreaterThan(ebsPush + 15);
  });
});
