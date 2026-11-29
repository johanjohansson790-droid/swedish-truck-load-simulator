/**
 * Housners vätskeskvalpmodell och fri-yta-effekt (src/physics/slosh.ts) mot handräkning.
 */
import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import { analyzeSlosh, initSloshSystem, stepSloshSystem, tankSloshParams } from '../src/physics/slosh';
import { G } from '../src/physics/units';

describe('Housners vätskeskvalpmodell – statiska parametrar och fri-yta-effekt', () => {
  it('60 % fylld 1 000 l IBC (660 kg): egenfrekvens, konvektiv massa och virtuell TP-höjning stämmer mot handräkning', () => {
    const ibc = makePallet('IBC', 660, 0, 0, 'IBC 1');
    expect(ibc.liquidFill).toBeCloseTo(0.6, 6);
    const p = tankSloshParams(ibc, 1.2, 0.72)!;
    expect(p).not.toBeNull();

    // Handräkning: innerB = 1,00 − 0,04 = 0,96 m, tankH = 1,16 − 0,16 = 1,00 m, depth = 0,60 m, m_liq = 600 kg
    const innerB = 0.96;
    const depth = 0.6;
    const thY = Math.tanh((Math.PI * depth) / innerB);
    const omegaY = Math.sqrt(((Math.PI * G) / innerB) * thY);
    const m1y = 600 * (8 / Math.PI ** 3) * (innerB / depth) * thY;
    const fsRise = (innerB * innerB) / (12 * depth); // 0,9216 / 7,2 = 0,128 m

    expect(p.liquidMass_kg).toBeCloseTo(600, 6);
    expect(p.innerB_m).toBeCloseTo(innerB, 6);
    expect(p.depth_m).toBeCloseTo(depth, 6);
    expect(p.omegaY_rad).toBeCloseTo(omegaY, 6);
    expect(p.freqY_Hz).toBeCloseTo(omegaY / (2 * Math.PI), 5);
    expect(p.freqY_Hz).toBeCloseTo(0.884, 2);
    expect(p.m1y_kg).toBeCloseTo(m1y, 3);
    expect(p.freeSurfaceRiseY_m).toBeCloseTo(fsRise, 6);
  });

  it('helt full tank (≥ 98 %), nästan tom tank (≤ 5 %), olastad eller fast pall ger inget skvalp', () => {
    const full = { ...makePallet('IBC', 1060, 0, 0), liquidFill: 1 };
    const almostFull = { ...makePallet('IBC', 1040, 0, 0), liquidFill: 0.98 };
    const empty = { ...makePallet('IBC', 100, 0, 0), liquidFill: 0.04 };
    const unloaded = { ...makePallet('IBC', 660, 0, 0), loaded: false };
    const solid = makePallet('EUR', 900, 0, 0);

    expect(tankSloshParams(full)).toBeNull();
    expect(tankSloshParams(almostFull)).toBeNull();
    expect(tankSloshParams(empty)).toBeNull();
    expect(tankSloshParams(unloaded)).toBeNull();
    expect(tankSloshParams(solid)).toBeNull();
  });

  it('analyzeSlosh summerar 4 halvfulla IBC-tankar på ett 20 t ekipage enligt Δz = Σ(m_liq·Δz_fs)/M_tot', () => {
    const items = [0, 1, 2, 3].map((k) => makePallet('IBC', 660, Math.floor(k / 2) * 1.2, (k % 2) * 1.0, `IBC ${k + 1}`));
    const sum = analyzeSlosh(items, 20_000, 1.2, 0.72);
    expect(sum.tankCount).toBe(4);
    expect(sum.totalLiquid_kg).toBeCloseTo(2400, 5);
    expect(sum.totalSloshMassY_kg).toBeGreaterThan(900);
    // 4 × 600 kg × 0,128 m / 20 000 kg = 0,01536 m
    expect(sum.virtualCogRise_m).toBeCloseTo(0.01536, 5);
    expect(sum.lowestFreqY_Hz!).toBeCloseTo(0.884, 2);
  });
});

describe('Housners vätskeskvalp – realtidsoscillator och efterskvalp', () => {
  it('vänsterkurva flyttar vätskan åt höger (cogShiftY_m < 0) och vätskan fortsätter svänga när ratten rätas upp', () => {
    const items = [0, 1, 2, 3].map((k) => makePallet('IBC', 660, Math.floor(k / 2) * 1.2, (k % 2) * 1.0, `IBC ${k + 1}`));
    let st = initSloshSystem(items, 22_000, 1.2, 0.72);
    expect(st.cogShiftX_m).toBe(0);
    expect(st.cogShiftY_m).toBe(0);

    // 0,5 s vänsterkurva (a_y = +3,0 m/s², krängning åt höger +0,05 rad)
    for (let k = 0; k < 100; k++) {
      st = stepSloshSystem(st, { ax: 0, ay: 3.0, rollRad: 0.05, pitchRad: 0 }, 0.005);
    }
    expect(st.tanks[0]!.qy).toBeGreaterThan(0.05);
    expect(st.tanks[0]!.surfaceTiltY_rad).toBeGreaterThan(0.1);
    expect(st.cogShiftY_m).toBeLessThan(-0.002); // högerförskjuten tyngdpunkt (−y)
    expect(st.peakIntensity).toBeGreaterThan(0.2);

    // Räta upp rakt fram (a_y = 0, roll = 0): den lågdämpade vätskan (ζ = 0,06) slår förbi 0 åt motsatt håll och alstrar motriktat krängningsmoment!
    let minQy = st.tanks[0]!.qy;
    let maxAbsTorque = 0;
    for (let k = 0; k < 240; k++) {
      st = stepSloshSystem(st, { ax: 0, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005);
      minQy = Math.min(minQy, st.tanks[0]!.qy);
      maxAbsTorque = Math.max(maxAbsTorque, Math.abs(st.rollTorque_Nm));
    }
    expect(minQy).toBeLessThan(-0.03);
    expect(maxAbsTorque).toBeGreaterThan(1500);
  });

  it('hård inbromsning (a_x < 0) slår vätskan framåt (qx < 0) och skapar framåtriktat nigningsmoment', () => {
    const items = [makePallet('IBC', 660, 0, 0.5, 'IBC 1')];
    let st = initSloshSystem(items, 18_000, 1.2, 0.72);
    for (let k = 0; k < 80; k++) {
      st = stepSloshSystem(st, { ax: -5.5, ay: 0, rollRad: 0, pitchRad: 0.02 }, 0.005);
    }
    expect(st.tanks[0]!.qx).toBeLessThan(-0.05);
    expect(st.cogShiftX_m).toBeLessThan(0); // tyngdpunkten rör sig framåt (−x)
  });
});
