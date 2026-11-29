/**
 * Handräknade enhetstester för realtids-lastfysik med tvåvägskoppling (src/physics/cargoDynamics.ts).
 */
import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import { initCargoDyn, stepCargoDyn } from '../src/physics/cargoDynamics';
import { G } from '../src/physics/units';

const space = { length: 7.35, width: 2.45, height: null };

describe('Realtids-lastfysik i skåpet (cargoDynamics)', () => {
  it('osurrad pall ligger stilla under μ·g och accelererar med a_y − μ·g över gränsen (handräknat)', () => {
    const p = makePallet('EUR', 1000, 2.0, 0.825, 'Lös');
    const st0 = initCargoDyn({
      items: [p],
      space,
      mu: 0.2,
      lashed: new Set(),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 20000,
    });

    // Under friktionsgränsen (0,15 g < 0,20 g): ingen rörelse
    let st = st0;
    for (let k = 0; k < 50; k++) st = stepCargoDyn(st, { ax: 0, ay: 0.15 * G, rollRad: 0, pitchRad: 0 }, 0.01).state;
    expect(st.items[0]!.v).toBeCloseTo(0.825, 9);
    expect(st.shiftedCount).toBe(0);

    // Över friktionsgränsen (0,50 g på plant golv): a_rel = (0,50 − 0,20)·g = 0,30·g under t = 0,40 s
    // Handräknat: Δv_pos ≈ ½·0,30·g·0,4² = 0,2354 m (med semi-implicit Euler inom 1 cm)
    st = st0;
    for (let k = 0; k < 80; k++) st = stepCargoDyn(st, { ax: 0, ay: 0.5 * G, rollRad: 0, pitchRad: 0 }, 0.005).state;
    const expectedDisp = 0.5 * 0.3 * G * 0.4 * 0.4;
    expect(st.items[0]!.v - 0.825).toBeCloseTo(expectedDisp, 2);
    expect(st.shiftedCount).toBe(1);
    // Förskjutning åt höger (+v) ger negativ y-förflyttning på fordonets TP: Δy_G = −1 000 · Δv / 20 000
    expect(st.cogShiftY_m).toBeCloseTo((-1000 * (st.items[0]!.v - 0.825)) / 20000, 6);
  });

  it('kollision mot höger vägg stannar pallen, ger positiv krängningsimpuls J_φ och flyttar fordonets TP', () => {
    const p = makePallet('EUR', 2000, 2.0, 1.25, 'Tung'); // v1 = 2,05 m → 0,40 m till höger vägg (2,45 m)
    let st = initCargoDyn({
      items: [p],
      space,
      mu: 0.15,
      lashed: new Set(),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 20000,
    });
    let totalRollImp = 0;
    let maxForce = 0;
    for (let k = 0; k < 200; k++) {
      const r = stepCargoDyn(st, { ax: 0, ay: 0.5 * G, rollRad: 0, pitchRad: 0 }, 0.005);
      st = r.state;
      totalRollImp += r.rollImpulse_Nms;
      maxForce = Math.max(maxForce, r.impactForce_N);
    }
    // Pallen ska ligga kloss mot höger vägg (v = 2,45 − 0,80 = 1,65 m, Δv = +0,40 m)
    expect(st.items[0]!.v).toBeCloseTo(1.65, 3);
    // Krängningsimpulsen åt höger (+) ska vara > 0 och i storleksordningen m·v_slag·h_c
    // Fart vid 0,40 m glidning med a = 0,35·g: v = √(2·0,35·9,80665·0,40) ≈ 1,657 m/s
    // h_c = 1,2 + 0,6 − 0,72 = 1,08 m → J_φ = 2 000 · 1,08 · 1,657 · 1,08 ≈ 3 865 N·m·s
    expect(totalRollImp).toBeGreaterThan(3000);
    expect(maxForce).toBeGreaterThan(10000);
    // Ekipagets TP ska ha flyttats exakt −2 000 · 0,40 / 20 000 = −0,040 m (4 cm åt höger)
    expect(st.cogShiftY_m).toBeCloseTo(-0.04, 3);
  });

  it('surrad pall ligger helt stilla och flyttar inte tyngdpunkten ens vid kraftig inbromsning och sväng', () => {
    const p = makePallet('EUR', 1200, 3.0, 0.825, 'Surrad');
    let st = initCargoDyn({
      items: [p],
      space,
      mu: 0.2,
      lashed: new Set([p.id]),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 20000,
    });
    for (let k = 0; k < 100; k++) st = stepCargoDyn(st, { ax: -0.8 * G, ay: 0.5 * G, rollRad: 0.1, pitchRad: 0.04 }, 0.005).state;
    expect(st.items[0]!.u).toBe(3.0);
    expect(st.items[0]!.v).toBe(0.825);
    expect(st.shiftedCount).toBe(0);
    expect(st.cogShiftX_m).toBe(0);
    expect(st.cogShiftY_m).toBe(0);
  });

  it('hög osurrad maskinpall på friktionsmatta (μ = 0,6) glider inte vid 0,55 g men tippar omkull i sidled', () => {
    const tall = { ...makePallet('EUR', 600, 2.0, 0.825, 'Maskin'), height: 2.0, cogHeight: 1.0 }; // b/d = 0,40/1,0 = 0,40
    let st = initCargoDyn({
      items: [tall],
      space,
      mu: 0.6,
      lashed: new Set(),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 18000,
    });
    for (let k = 0; k < 250; k++) st = stepCargoDyn(st, { ax: 0, ay: 0.55 * G, rollRad: 0, pitchRad: 0 }, 0.005).state;
    // Glider inte (0,55 < μ = 0,60), men tippar över (> 0,40 g)!
    expect(st.items[0]!.v).toBeCloseTo(0.825, 6);
    expect(st.items[0]!.tiltRad).toBeGreaterThan(0.25);
    expect(st.tippedCount).toBe(1);
    expect(st.cogShiftY_m).toBeLessThan(-0.005);
  });

  it('framåttippning under hård inbromsning: smalt 2,0 m skåp tippar framåt när det står fritt men hålls uppe mot framstammen', () => {
    // Tvärställd EUR (lu = 0,80 m, lv = 1,20 m, h = 2,0 m, d = 1,0 m → b_u / d = 0,40 / 1,0 = 0,40 g) på gummimatta μ = 0,65
    const freeCab = { ...makePallet('EUR', 500, 2.5, 0.625, 'Elskåp'), rotated: true, height: 2.0, cogHeight: 1.0 };
    let stFree = initCargoDyn({
      items: [freeCab],
      space,
      mu: 0.65,
      lashed: new Set(),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 18000,
    });
    for (let k = 0; k < 240; k++) stFree = stepCargoDyn(stFree, { ax: -0.56 * G, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
    expect(stFree.items[0]!.u).toBeCloseTo(2.5, 5); // glider inte (0,56 < 0,65)
    expect(stFree.items[0]!.pitchTiltRad).toBeGreaterThan(0.25); // tippar framåt!
    expect(stFree.tippedCount).toBe(1);
    expect(stFree.cogShiftX_m).toBeLessThan(-0.005); // flyttar fordonets TP framåt

    // Samma skåp ställt kloss mot framstammen (u = 0) → förstängt framåt, kan inte tippa framåt!
    const blockedCab = { ...freeCab, u: 0 };
    let stBlocked = initCargoDyn({
      items: [blockedCab],
      space,
      mu: 0.65,
      lashed: new Set(),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 18000,
    });
    for (let k = 0; k < 240; k++) stBlocked = stepCargoDyn(stBlocked, { ax: -0.56 * G, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
    expect(stBlocked.items[0]!.pitchTiltRad).toBe(0);
    expect(stBlocked.tippedCount).toBe(0);
  });

  it('ändlig klämkraft från överfallssurrning (clampForces_N): 1 band glider vid 0,65 g men 4 band håller fast (handräknat)', () => {
    const p = makePallet('EUR', 1000, 3.0, 0.825, ' Halvsäkrad');
    // 1 band (2·sinα·5000 ≈ 9 000 N): a_fric = 0,2 · (g + 9,0) ≈ 3,76 m/s² (0,38 g)
    let st1 = initCargoDyn({
      items: [p],
      space,
      mu: 0.2,
      lashed: new Set([p.id]),
      clampForces_N: { [p.id]: 9000 },
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 20000,
    });
    // Håller vid 0,30 g (< 0,38 g)
    for (let k = 0; k < 60; k++) st1 = stepCargoDyn(st1, { ax: -0.3 * G, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
    expect(st1.items[0]!.u).toBeCloseTo(3.0, 6);
    // Men glider framåt vid 0,65 g (> 0,38 g)!
    for (let k = 0; k < 120; k++) st1 = stepCargoDyn(st1, { ax: -0.65 * G, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
    expect(st1.items[0]!.u).toBeLessThan(2.6);
    expect(st1.shiftedCount).toBe(1);

    // 4 band (36 000 N klämkraft → a_fric = 0,2 · (g + 36) ≈ 9,16 m/s² = 0,93 g): ligger bergfast vid 0,65 g!
    let st4 = initCargoDyn({
      items: [p],
      space,
      mu: 0.2,
      lashed: new Set([p.id]),
      clampForces_N: { [p.id]: 36000 },
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 20000,
    });
    for (let k = 0; k < 120; k++) st4 = stepCargoDyn(st4, { ax: -0.65 * G, ay: 0, rollRad: 0, pitchRad: 0 }, 0.005).state;
    expect(st4.items[0]!.u).toBeCloseTo(3.0, 6);
    expect(st4.shiftedCount).toBe(0);
  });

  it('travad övre pall (w = 1,2 m) som glider av underlaget faller till golvet (w = 0) och ger slagimpuls', () => {
    const bottom = { ...makePallet('EUR', 900, 2.0, 0.05, 'Underpall'), fixed: true, height: 1.2 };
    const top = { ...makePallet('EUR', 500, 2.0, 0.05, 'Överpall'), w: 1.2, height: 1.0, cogHeight: 0.5 };
    let st = initCargoDyn({
      items: [bottom, top],
      space,
      mu: 0.2,
      lashed: new Set([bottom.id]),
      floorHeight_m: 1.2,
      rollAxisHeight_m: 0.72,
      totalVehicleMass_kg: 19000,
    });
    let maxImpact = 0;
    for (let k = 0; k < 320; k++) {
      const r = stepCargoDyn(st, { ax: 0, ay: 0.45 * G, rollRad: 0, pitchRad: 0 }, 0.005);
      st = r.state;
      maxImpact = Math.max(maxImpact, r.impactForce_N);
    }
    const topAfter = st.items.find((i) => i.id === top.id)!;
    expect(topAfter.w).toBeCloseTo(0, 4);
    expect(topAfter.tipped).toBe(true);
    expect(maxImpact).toBeGreaterThan(5000);
  });
});
