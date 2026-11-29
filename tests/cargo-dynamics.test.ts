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
});
