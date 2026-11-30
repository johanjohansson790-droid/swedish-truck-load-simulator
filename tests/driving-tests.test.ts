/**
 * Körprovsmotorn för de fyra provbanemomenten (src/game/drivingTests.ts).
 */
import { describe, expect, it } from 'vitest';
import {
  BLOWOUT_ZONE,
  DOWNHILL_FADE_ZONE,
  formatTrackRecord,
  HILL_CLIMB_ZONE,
  initDrivingTests,
  stepDrivingTests,
  SWEPT_TURN_ZONE,
  TRACK_PRESETS,
  updateTrackRecord,
  WATER_POOL_ZONE,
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
  it('alla 13 snabbstarts-presets (kaj + 12 körprov) finns med rimliga startlägen framför portarna', () => {
    expect(TRACK_PRESETS.map((p) => p.id)).toEqual([
      'dock',
      'moose',
      'brake',
      'circle',
      'slalom',
      'reverse_dock',
      'split_mu',
      'hydroplane',
      'swept_turn',
      'hill_climb',
      'blowout_test',
      'downhill_fade',
      'trailer_dock',
    ]);
    expect(TRACK_PRESETS.find((p) => p.id === 'moose')!.frontZ).toBe(22);
    expect(TRACK_PRESETS.find((p) => p.id === 'brake')!.startV).toBeGreaterThan(10);
    expect(TRACK_PRESETS.find((p) => p.id === 'reverse_dock')!.startV).toBe(0);
    expect(TRACK_PRESETS.find((p) => p.id === 'split_mu')!.frontZ).toBe(36);
    expect(TRACK_PRESETS.find((p) => p.id === 'hydroplane')!.frontZ).toBe(WATER_POOL_ZONE.centerZ);
    expect(TRACK_PRESETS.find((p) => p.id === 'swept_turn')!.frontZ).toBeCloseTo(SWEPT_TURN_ZONE.cz - SWEPT_TURN_ZONE.rMid, 2);
    const hill = TRACK_PRESETS.find((p) => p.id === 'hill_climb')!;
    expect(hill.frontZ).toBe(HILL_CLIMB_ZONE.centerZ);
    expect(hill.startV).toBe(0);
    expect(hill.defaultGradePct).toBe(8);
    const blow = TRACK_PRESETS.find((p) => p.id === 'blowout_test')!;
    expect(blow.frontZ).toBe(BLOWOUT_ZONE.centerZ);
    expect(blow.startV).toBeGreaterThan(18);
    const down = TRACK_PRESETS.find((p) => p.id === 'downhill_fade')!;
    expect(down.frontZ).toBe(DOWNHILL_FADE_ZONE.centerZ);
    expect(down.frontX).toBeGreaterThan(DOWNHILL_FADE_ZONE.startX);
    expect(down.defaultGradePct).toBe(-8);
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
    // Backprov B2: kortare tid i sekunder vinner rekordet
    const rev1 = updateTrackRecord(b2.records, mk('reverse_dock', true, 18.4));
    expect(rev1.isNewRecord).toBe(true);
    expect(updateTrackRecord(rev1.records, mk('reverse_dock', true, 21.0)).isNewRecord).toBe(false);
    expect(updateTrackRecord(rev1.records, mk('reverse_dock', true, 14.2)).isNewRecord).toBe(true);
  });

  it('Backficka B2 (reverse_dock): godkänner rak centrerad backning före stoppbalken och underkänner sned/påkörd ficka', () => {
    let st = initDrivingTests();
    // Börja backa in i förzonen (v = −1,4 m/s, bakända vid x = 1,5, z = −15,7)
    ({ state: st } = stepDrivingTests(st, S({ frontX: -7.3, frontZ: -15.5, rearX: 1.5, rearZ: -15.7, headingRad: 0.05, v: -1.4 }), 0.5));
    expect(st.active?.kind).toBe('reverse_dock');
    // Backa in till x = 12,1 m, z = −15,85 m (sidofel 15 cm ≤ 45 cm, kurs 2,3° ≤ 7°) och stanna
    ({ state: st } = stepDrivingTests(st, S({ frontX: 3.3, frontZ: -15.85, rearX: 12.1, rearZ: -15.85, headingRad: 0.04, v: -0.8 }), 6.0));
    const ok = stepDrivingTests(st, S({ frontX: 3.3, frontZ: -15.85, rearX: 12.1, rearZ: -15.85, headingRad: 0.04, v: 0 }), 1.0);
    expect(ok.completed).not.toBeNull();
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.headline).toContain('GODKÄND');
    expect(ok.completed!.metricValue).toBeCloseTo(7.5, 4);

    // Kör för långt in i stoppbalken (rearX > 13,85 m) och för långt åt sidan → underkänd
    let stBad = initDrivingTests();
    ({ state: stBad } = stepDrivingTests(stBad, S({ frontX: -7, frontZ: -15, rearX: 2.0, rearZ: -15.0, headingRad: 0.2, v: -1.5 }), 1.0));
    const bad = stepDrivingTests(stBad, S({ frontX: 5.2, frontZ: -15.0, rearX: 14.0, rearZ: -15.0, headingRad: 0.2, v: -0.5 }), 5.0);
    expect(bad.completed!.passed).toBe(false);
    expect(bad.completed!.detail).toContain('stoppbalken');
    expect(bad.completed!.detail).toContain('sidofel');
  });

  it('Isbroms Split-μ (split_mu): godkänner rakt stopp inom spåret och underkänner kraftig girning / spåravvikelse', () => {
    let st = initDrivingTests();
    ({ state: st } = stepDrivingTests(st, S({ frontX: -23, frontZ: 36.0, headingRad: 0.01, v: 15.0 }), 0.05));
    expect(st.active?.kind).toBe('split_mu');
    ({ state: st } = stepDrivingTests(st, S({ frontX: -25, frontZ: 36.2, headingRad: 0.05, v: 14.5, brakeInput: 1 }), 0.1));
    const ok = stepDrivingTests(st, S({ frontX: -62.0, frontZ: 36.4, headingRad: 0.06, v: 0, brakeInput: 1 }), 3.2);
    expect(ok.completed).not.toBeNull();
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.metricValue).toBeCloseTo(Math.hypot(-62 - -25, 36.4 - 36.2), 4);

    // Kortare Split-μ-bromssträcka ger nytt personbästa
    const rec1 = updateTrackRecord({}, ok.completed!);
    expect(rec1.isNewRecord).toBe(true);
    expect(formatTrackRecord('split_mu', rec1.records.split_mu!.value)).toContain('m');

    // För stor girvinkel (> 12°) och spåravvikelse (> 1,25 m) på blankisen → underkänd
    let stYaw = initDrivingTests();
    ({ state: stYaw } = stepDrivingTests(stYaw, S({ frontX: -23, frontZ: 36.0, headingRad: 0, v: 15.0 }), 0.05));
    ({ state: stYaw } = stepDrivingTests(stYaw, S({ frontX: -25, frontZ: 36.1, headingRad: 0.05, v: 14.5, brakeInput: 1 }), 0.1));
    const fail = stepDrivingTests(stYaw, S({ frontX: -60, frontZ: 38.0, headingRad: 0.35, v: 0, brakeInput: 1 }), 3.0);
    expect(fail.completed!.passed).toBe(false);
    expect(fail.completed!.detail).toContain('spåravvikelse');
    expect(fail.completed!.detail).toContain('giravvikelse');
  });

  it('Vattenplaning 6 mm (hydroplane): godkänner rak genomfart i hög fart, sparar högst km/h som rekord och underkänner urspårning/sladd', () => {
    let st = initDrivingTests();
    // Passera ingångsporten vid x = −23, z = 15,5 i 20 m/s (72 km/h)
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: -23, frontZ: WATER_POOL_ZONE.centerZ, headingRad: 0.02, v: 20.0, hydroplaning: false }),
      0.05,
    ));
    expect(st.active?.kind).toBe('hydroplane');
    // Mitt i 6 mm vattenbassängen med tillfällig vattenplaning men bibehållen kurs
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: -60, frontZ: WATER_POOL_ZONE.centerZ + 0.45, headingRad: 0.08, v: 19.2, hydroplaning: true }),
      1.8,
    ));
    // Utgång ur bassängen vid x = −99
    const ok = stepDrivingTests(
      st,
      S({ frontX: -99, frontZ: WATER_POOL_ZONE.centerZ + 0.3, headingRad: 0.04, v: 18.8, hydroplaning: false }),
      2.0,
    );
    expect(ok.completed).not.toBeNull();
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.metricValue).toBe(Math.round(20.0 * 3.6));
    expect(ok.completed!.detail).toContain('vattenplanade men höll kursen');

    // Personbästa: högre godkänd ingångsfart (km/h) vinner
    const rec1 = updateTrackRecord({}, ok.completed!);
    expect(rec1.isNewRecord).toBe(true);
    expect(formatTrackRecord('hydroplane', rec1.records.hydroplane!.value)).toBe('72 km/h');
    expect(updateTrackRecord(rec1.records, { ...ok.completed!, metricValue: 68 }).isNewRecord).toBe(false);
    expect(updateTrackRecord(rec1.records, { ...ok.completed!, metricValue: 80 }).isNewRecord).toBe(true);

    // Kraftig sidavvikelse (> 1,35 m) och girning (> 14°) i vattenplaning → underkänd
    let stBad = initDrivingTests();
    ({ state: stBad } = stepDrivingTests(
      stBad,
      S({ frontX: -23, frontZ: WATER_POOL_ZONE.centerZ, headingRad: 0, v: 22.0, hydroplaning: true }),
      0.05,
    ));
    ({ state: stBad } = stepDrivingTests(
      stBad,
      S({ frontX: -60, frontZ: WATER_POOL_ZONE.centerZ + 2.1, headingRad: 0.35, v: 20.5, hydroplaning: true }),
      1.8,
    ));
    const fail = stepDrivingTests(
      stBad,
      S({ frontX: -99, frontZ: WATER_POOL_ZONE.centerZ + 1.8, headingRad: 0.3, v: 19.0, hydroplaning: true }),
      1.8,
    );
    expect(fail.completed!.passed).toBe(false);
    expect(fail.completed!.detail).toContain('spåravvikelse');
    expect(fail.completed!.detail).toContain('giravvikelse');
    expect(fail.completed!.detail).toContain('tappade greppet i vattenplaning');
  });

  it('24 m Rondell & Svepprov (swept_turn): godkänner 270° varv utan fällda koner, lägst tid i s vinner och fälld kon ger underkänt', () => {
    let st = initDrivingTests();
    const { cx, cz, rMid } = SWEPT_TURN_ZONE;
    let completed: DrivingTestResult | null = null;
    for (let deg = 0; deg <= 285; deg += 15) {
      const ang = (deg * Math.PI) / 180;
      const fx = cx + rMid * Math.cos(ang);
      const fz = cz + rMid * Math.sin(ang);
      const r = stepDrivingTests(st, S({ frontX: fx, frontZ: fz, v: 6.5, ay: 2.6, rollDeg: 3.1 }), 0.65);
      st = r.state;
      if (r.completed) {
        completed = r.completed;
        break;
      }
    }
    expect(completed).not.toBeNull();
    expect(completed!.kind).toBe('swept_turn');
    expect(completed!.passed).toBe(true);
    expect(completed!.headline).toContain('GODKÄND');
    expect(completed!.metricValue).toBeGreaterThan(5);

    // Personbästa: kortare godkänd varvtid i sekunder vinner
    const rec1 = updateTrackRecord({}, completed!);
    expect(rec1.isNewRecord).toBe(true);
    expect(formatTrackRecord('swept_turn', rec1.records.swept_turn!.value)).toContain('s');
    expect(updateTrackRecord(rec1.records, { ...completed!, metricValue: completed!.metricValue + 2 }).isNewRecord).toBe(false);
    expect(updateTrackRecord(rec1.records, { ...completed!, metricValue: completed!.metricValue - 1.5 }).isNewRecord).toBe(true);

    // Om släpet skär in och fäller 1 rondellkon blir svepprovet underkänt
    let stBad = initDrivingTests();
    let badDone: DrivingTestResult | null = null;
    for (let deg = 0; deg <= 285; deg += 15) {
      const ang = (deg * Math.PI) / 180;
      const fx = cx + rMid * Math.cos(ang);
      const fz = cz + rMid * Math.sin(ang);
      const r = stepDrivingTests(
        stBad,
        S({ frontX: fx, frontZ: fz, v: 6.5, ay: 2.6, conesKnocked: deg >= 120 ? 1 : 0 }),
        0.65,
      );
      stBad = r.state;
      if (r.completed) {
        badDone = r.completed;
        break;
      }
    }
    expect(badDone).not.toBeNull();
    expect(badDone!.passed).toBe(false);
    expect(badDone!.conesHit).toBe(1);
    expect(badDone!.detail).toContain('kon');
  });

  it('Backprov +8 % (hill_climb): godkänner 80 m klättring i +8 % motlut, lägst tid i s vinner, och underkänner bakåtrullning eller sänkt lutning (< 6 %)', () => {
    let st = initDrivingTests();
    // Passera startlinjen vid x = −18, z = −60 från stillastående (v = 0,8 m/s) i +8 % motlut
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: HILL_CLIMB_ZONE.startX - 0.5, frontZ: HILL_CLIMB_ZONE.centerZ, v: 0.8, gradePct: 8 }),
      0.5,
    ));
    expect(st.active?.kind).toBe('hill_climb');
    // Klättra 40 m med 7,5 m/s (27 km/h)
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: -58, frontZ: HILL_CLIMB_ZONE.centerZ, v: 7.5, gradePct: 8 }),
      8.0,
    ));
    // Passera mållinjen vid x = −98
    const ok = stepDrivingTests(
      st,
      S({ frontX: HILL_CLIMB_ZONE.finishX - 0.5, frontZ: HILL_CLIMB_ZONE.centerZ, v: 8.2, gradePct: 8 }),
      5.5,
    );
    expect(ok.completed).not.toBeNull();
    expect(ok.completed!.kind).toBe('hill_climb');
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.headline).toContain('GODKÄND');
    expect(ok.completed!.metricValue).toBeCloseTo(14.0, 4);

    // Personbästa: snabbare klättring (lägre tid i s) vinner
    const rec1 = updateTrackRecord({}, ok.completed!);
    expect(rec1.isNewRecord).toBe(true);
    expect(formatTrackRecord('hill_climb', rec1.records.hill_climb!.value)).toContain('s');
    expect(updateTrackRecord(rec1.records, { ...ok.completed!, metricValue: 16.5 }).isNewRecord).toBe(false);
    expect(updateTrackRecord(rec1.records, { ...ok.completed!, metricValue: 11.8 }).isNewRecord).toBe(true);

    // Bakåtrullning (v < −0,35 m/s) avbryter omedelbart med underkänt
    let stRoll = initDrivingTests();
    ({ state: stRoll } = stepDrivingTests(
      stRoll,
      S({ frontX: HILL_CLIMB_ZONE.startX - 0.5, frontZ: HILL_CLIMB_ZONE.centerZ, v: 0.7, gradePct: 8 }),
      0.5,
    ));
    const rolled = stepDrivingTests(
      stRoll,
      S({ frontX: -19, frontZ: HILL_CLIMB_ZONE.centerZ, v: -0.6, gradePct: 8 }),
      1.2,
    );
    expect(rolled.completed).not.toBeNull();
    expect(rolled.completed!.passed).toBe(false);
    expect(rolled.completed!.headline).toContain('Rullade bakåt');

    // Sänkt väglutning under +6 % (t.ex. 0 %) ger underkänt vid målgång
    let stFlat = initDrivingTests();
    ({ state: stFlat } = stepDrivingTests(
      stFlat,
      S({ frontX: HILL_CLIMB_ZONE.startX - 0.5, frontZ: HILL_CLIMB_ZONE.centerZ, v: 3.0, gradePct: 8 }),
      0.5,
    ));
    ({ state: stFlat } = stepDrivingTests(
      stFlat,
      S({ frontX: -55, frontZ: HILL_CLIMB_ZONE.centerZ, v: 10.0, gradePct: 0 }),
      4.0,
    ));
    const flatDone = stepDrivingTests(
      stFlat,
      S({ frontX: HILL_CLIMB_ZONE.finishX - 0.5, frontZ: HILL_CLIMB_ZONE.centerZ, v: 12.0, gradePct: 0 }),
      3.5,
    );
    expect(flatDone.completed!.passed).toBe(false);
    expect(flatDone.completed!.detail).toContain('under +6 %');
  });

  it('Punkteringsprov 70 km/h (blowout_test): utlöser FR-punktering vid 0 m-porten, godkänner korridor + kontrollerat stopp, rekord i km/h och underkänner sidavvikelse/avåkning', () => {
    let st = initDrivingTests();
    // Passera startporten vid x = −22,5, z = 96 i 19,5 m/s (70 km/h) → utlöser höger framdäck (FR)
    const enter = stepDrivingTests(
      st,
      S({ frontX: BLOWOUT_ZONE.startX - 0.5, frontZ: BLOWOUT_ZONE.centerZ, v: 19.5 }),
      0.1,
    );
    st = enter.state;
    expect(st.active?.kind).toBe('blowout_test');
    expect(enter.triggerBlowout).toBe('FR');

    // Håll korridoren (|z − 96| = 1,4 m ≤ 2,35 m) fram till målporten x = −102
    ({ state: st } = stepDrivingTests(
      st,
      S({ frontX: -62, frontZ: BLOWOUT_ZONE.centerZ - 1.4, v: 15.0, headingRad: -0.08 }),
      2.5,
    ));
    const ok = stepDrivingTests(
      st,
      S({ frontX: BLOWOUT_ZONE.finishX - 0.5, frontZ: BLOWOUT_ZONE.centerZ - 0.8, v: 12.0, headingRad: -0.02 }),
      3.0,
    );
    expect(ok.completed).not.toBeNull();
    expect(ok.completed!.kind).toBe('blowout_test');
    expect(ok.completed!.passed).toBe(true);
    expect(ok.completed!.headline).toContain('GODKÄND');
    expect(ok.completed!.metricValue).toBe(Math.round(19.5 * 3.6));

    // Personbästa: högre ingångsfart i km/h vinner
    const rec1 = updateTrackRecord({}, ok.completed!);
    expect(rec1.isNewRecord).toBe(true);
    expect(formatTrackRecord('blowout_test', rec1.records.blowout_test!.value)).toContain('km/h');
    expect(updateTrackRecord(rec1.records, { ...ok.completed!, metricValue: 64 }).isNewRecord).toBe(false);
    expect(updateTrackRecord(rec1.records, { ...ok.completed!, metricValue: 76 }).isNewRecord).toBe(true);

    // Kontrollerat stopp i korridoren efter ≥ 25 m (x ≤ −47) ger också GODKÄND
    let stStop = initDrivingTests();
    ({ state: stStop } = stepDrivingTests(
      stStop,
      S({ frontX: BLOWOUT_ZONE.startX - 0.5, frontZ: BLOWOUT_ZONE.centerZ, v: 18.0 }),
      0.1,
    ));
    const stopOk = stepDrivingTests(
      stStop,
      S({ frontX: BLOWOUT_ZONE.startX - 30, frontZ: BLOWOUT_ZONE.centerZ - 1.0, v: 0.1 }),
      3.0,
    );
    expect(stopOk.completed!.passed).toBe(true);
    expect(stopOk.completed!.detail).toContain('kontrollerat stopp');

    // Utanför korridoren (|z − 96| = 3,2 m > 2,35 m) eller fälld kon → underkänt
    let stWide = initDrivingTests();
    ({ state: stWide } = stepDrivingTests(
      stWide,
      S({ frontX: BLOWOUT_ZONE.startX - 0.5, frontZ: BLOWOUT_ZONE.centerZ, v: 19.0 }),
      0.1,
    ));
    ({ state: stWide } = stepDrivingTests(
      stWide,
      S({ frontX: -65, frontZ: BLOWOUT_ZONE.centerZ - 3.2, v: 14.0, conesKnocked: 1 }),
      2.5,
    ));
    const wideRes = stepDrivingTests(
      stWide,
      S({ frontX: BLOWOUT_ZONE.finishX - 0.5, frontZ: BLOWOUT_ZONE.centerZ - 1.5, v: 11.0, conesKnocked: 1 }),
      3.0,
    );
    expect(wideRes.completed!.passed).toBe(false);
    expect(wideRes.completed!.detail).toContain('spåravvikelse');
    expect(wideRes.completed!.detail).toContain('1 kon');

    // Avåkning (|z − 96| > 9,5 m) avbryter omedelbart med underkänt
    let stOff = initDrivingTests();
    ({ state: stOff } = stepDrivingTests(
      stOff,
      S({ frontX: BLOWOUT_ZONE.startX - 0.5, frontZ: BLOWOUT_ZONE.centerZ, v: 19.5 }),
      0.1,
    ));
    const offRes = stepDrivingTests(
      stOff,
      S({ frontX: -50, frontZ: BLOWOUT_ZONE.centerZ - 10.2, v: 14.0 }),
      2.0,
    );
    expect(offRes.completed).not.toBeNull();
    expect(offRes.completed!.passed).toBe(false);
    expect(offRes.completed!.headline).toContain('Körde av banan');
  });
});

