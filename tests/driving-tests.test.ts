/**
 * Körprovsmotorn för de fyra provbanemomenten (src/game/drivingTests.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  formatTrackRecord,
  initDrivingTests,
  stepDrivingTests,
  TRACK_PRESETS,
  updateTrackRecord,
  type DrivingTestResult,
  type TrackTelemetrySample,
} from '../src/game/drivingTests';

const S = (p: Partial<TrackTelemetrySample> = {}): TrackTelemetrySample => ({
  frontX: 0,
  frontZ: 0,
  v: 12,
  ay: 0,
  rollDeg: 0,
  betaDeg: 0,
  brakeInput: 0,
  brakeTemp_C: 40,
  wheelLift: false,
  tipped: false,
  conesKnocked: 0,
  shiftedCount: 0,
  tippedCargoCount: 0,
  ...p,
});

describe('Körprovsmotor – snabbstarts-presets och portdetektering', () => {
  it('alla 5 snabbstarts-presets finns med rimliga startlägen framför portarna', () => {
    expect(TRACK_PRESETS.map((p) => p.id)).toEqual(['dock', 'moose', 'brake', 'circle', 'slalom']);
    expect(TRACK_PRESETS.find((p) => p.id === 'moose')!.frontZ).toBe(22);
    expect(TRACK_PRESETS.find((p) => p.id === 'brake')!.startV).toBeGreaterThan(10);
  });

  it('ISO Älgtest: korrekt dubbel undanmanöver utan koner eller lastförskjutning ger GODKÄND', () => {
    let st = initDrivingTests();
    // Passera ingångsporten vid x = −27, z = 22 i 14 m/s (50 km/h)
    ({ state: st } = stepDrivingTests(st, S({ frontX: -27, frontZ: 22, v: 14 }), 0.1));
    expect(st.active?.kind).toBe('moose');
    // Sväng in i undanmanöverfilen vid x = −60, z = 26,0
    ({ state: st } = stepDrivingTests(st, S({ frontX: -60, frontZ: 26.0, v: 13.5, ay: 3.4, rollDeg: 5.5 }), 0.5));
    expect(st.active?.mooseSwitched).toBe(true);
    // Passera utgångsporten vid x = −101, z = 22,1
    const res = stepDrivingTests(st, S({ frontX: -101, frontZ: 22.1, v: 13.0, ay: -3.1, rollDeg: -6.2 }), 0.5);
    expect(res.completed).not.toBeNull();
    expect(res.completed!.passed).toBe(true);
    expect(res.completed!.headline).toContain('GODKÄND');
    expect(res.completed!.metricValue).toBe(Math.round(14 * 3.6));
    expect(res.completed!.maxRoll_deg).toBeCloseTo(6.2, 5);
  });

  it('ISO Älgtest: rak körning utan filbyte eller fälld kon ger underkänt', () => {
    let st = initDrivingTests();
    ({ state: st } = stepDrivingTests(st, S({ frontX: -27, frontZ: 22, v: 14 }), 0.1));
    ({ state: st } = stepDrivingTests(st, S({ frontX: -60, frontZ: 22.0, v: 14, conesKnocked: 2 }), 0.5));
    const res = stepDrivingTests(st, S({ frontX: -101, frontZ: 22.0, v: 14, conesKnocked: 2 }), 0.5);
    expect(res.completed!.passed).toBe(false);
    expect(res.completed!.detail).toContain('missade undanmanöverfilen');
    expect(res.completed!.detail).toContain('2 koner');
  });

  it('0–80 m Bromsprov: mäter exakt stoppsträcka, bromsvärme ΔT och flaggar om gods gled framåt', () => {
    let st = initDrivingTests();
    // Passera 0 m-linjen vid x = −23, z = 0 i 15 m/s (54 km/h)
    ({ state: st } = stepDrivingTests(st, S({ frontX: -23, frontZ: 0, v: 15, brakeTemp_C: 45 }), 0.05));
    expect(st.active?.kind).toBe('brake');
    // Tryck ned bromsen vid x = −25
    ({ state: st } = stepDrivingTests(st, S({ frontX: -25, frontZ: 0, v: 15, brakeInput: 1, brakeTemp_C: 50 }), 0.05));
    // Stanna helt vid x = −48,5 → stoppsträcka 23,5 m, temp 115 °C (+70 °C)
    const okRes = stepDrivingTests(st, S({ frontX: -48.5, frontZ: 0, v: 0, brakeInput: 1, brakeTemp_C: 115 }), 2.5);
    expect(okRes.completed!.passed).toBe(true);
    expect(okRes.completed!.metricValue).toBeCloseTo(23.5, 5);
    expect(okRes.completed!.detail).toContain('+70 °C');

    // Upprepa men med gods som förskjuts under inbromsningen → underkänt
    let st2 = initDrivingTests();
    ({ state: st2 } = stepDrivingTests(st2, S({ frontX: -23, frontZ: 0, v: 15 }), 0.05));
    ({ state: st2 } = stepDrivingTests(st2, S({ frontX: -25, frontZ: 0, v: 15, brakeInput: 1 }), 0.05));
    const badRes = stepDrivingTests(st2, S({ frontX: -48, frontZ: 0, v: 0, brakeInput: 1, shiftedCount: 2 }), 2.5);
    expect(badRes.completed!.passed).toBe(false);
    expect(badRes.completed!.cargoMoved).toBe(true);
  });

  it('Kurvcirkel R 16 m: klaras efter 270° varv och redovisar max g och snittfart', () => {
    let st = initDrivingTests();
    const cx = -56;
    const cz = -20;
    const R = 16;
    let completed = null;
    for (let deg = 0; deg <= 285; deg += 15) {
      const ang = (deg * Math.PI) / 180;
      const fx = cx + R * Math.cos(ang);
      const fz = cz + R * Math.sin(ang);
      const r = stepDrivingTests(st, S({ frontX: fx, frontZ: fz, v: 8.5, ay: 4.1, rollDeg: 5.0, betaDeg: 2.2 }), 0.4);
      st = r.state;
      if (r.completed) {
        completed = r.completed;
        break;
      }
    }
    expect(completed).not.toBeNull();
    expect(completed!.kind).toBe('circle');
    expect(completed!.passed).toBe(true);
    expect(completed!.maxAy_g).toBeCloseTo(4.1 / 9.80665, 3);
  });

  it('5-portars Slalom: kräver minst 2 sidbyten utan fällda koner och avbryts med underkänt vid vältning', () => {
    let st = initDrivingTests();
    ({ state: st } = stepDrivingTests(st, S({ frontX: -27, frontZ: -45, v: 11 }), 0.1));
    expect(st.active?.kind).toBe('slalom');
    ({ state: st } = stepDrivingTests(st, S({ frontX: -45, frontZ: -48, v: 11 }), 1.5));
    ({ state: st } = stepDrivingTests(st, S({ frontX: -65, frontZ: -44, v: 11 }), 1.5));
    ({ state: st } = stepDrivingTests(st, S({ frontX: -85, frontZ: -48, v: 11 }), 1.5));
    const ok = stepDrivingTests(st, S({ frontX: -99, frontZ: -45, v: 11 }), 1.2);
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.kind).toBe('slalom');

    // Vältning mitt under ett pågående slalomprov ger omedelbart underkänt
    let stTip = initDrivingTests();
    ({ state: stTip } = stepDrivingTests(stTip, S({ frontX: -27, frontZ: -45, v: 14 }), 0.1));
    const tipRes = stepDrivingTests(stTip, S({ frontX: -50, frontZ: -48, v: 14, tipped: true, rollDeg: 18 }), 0.5);
    expect(tipRes.completed!.passed).toBe(false);
    expect(tipRes.completed!.headline).toContain('Vältning');
  });

  it('personbästa (updateTrackRecord): högre km/h vinner i älgtest, kortare m vinner i broms, underkänt sparas aldrig', () => {
    const mk = (kind: DrivingTestResult['kind'], passed: boolean, metricValue: number): DrivingTestResult => ({
      kind,
      title: kind,
      passed,
      headline: `${metricValue}`,
      detail: '',
      metricValue,
      maxRoll_deg: 4,
      maxAy_g: 0.3,
      maxBeta_deg: 1,
      conesHit: 0,
      cargoMoved: false,
      wheelLift: false,
    });
    // Första godkända älgtestet → nytt rekord
    const r1 = updateTrackRecord({}, mk('moose', true, 48));
    expect(r1.isNewRecord).toBe(true);
    expect(formatTrackRecord('moose', r1.records.moose!.value)).toBe('48 km/h');
    // Långsammare älgtest → inget rekord; snabbare → nytt rekord
    expect(updateTrackRecord(r1.records, mk('moose', true, 45)).isNewRecord).toBe(false);
    const r2 = updateTrackRecord(r1.records, mk('moose', true, 54));
    expect(r2.isNewRecord).toBe(true);
    expect(r2.records.moose!.value).toBe(54);
    // Bromsprov: lägre stoppsträcka är bättre
    const b1 = updateTrackRecord(r2.records, mk('brake', true, 24.5));
    expect(b1.isNewRecord).toBe(true);
    expect(updateTrackRecord(b1.records, mk('brake', true, 26.0)).isNewRecord).toBe(false);
    const b2 = updateTrackRecord(b1.records, mk('brake', true, 19.2));
    expect(b2.isNewRecord).toBe(true);
    expect(formatTrackRecord('brake', b2.records.brake!.value)).toContain('19,2 m');
    // Underkänt prov får aldrig slå rekordet
    expect(updateTrackRecord(b2.records, mk('brake', false, 12.0)).isNewRecord).toBe(false);
  });
});
