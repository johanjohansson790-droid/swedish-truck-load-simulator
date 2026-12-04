import { describe, expect, it } from 'vitest';
import {
  CAREER_LOGBOOK_LIMIT,
  CAREER_STARTING_BALANCE_KR,
  computeRouteEconomics,
  createInitialCareerState,
  ECONOMY_RATES,
  recordCompletedRoute,
  sanitizeCareerState,
} from '../src/game/career';
import {
  buildRouteReport,
  E4_HCT_ROUTE,
  initRouteRunState,
  NORRLAND_SKOG_ROUTE,
  routeWorldPoint,
  SWEDISH_ROUTE,
  VINTERFJALL_ROUTE,
} from '../src/game/route';
import {
  computeSpeedCameraFine_kr,
  initRouteEventsState,
  stepRouteEvents,
} from '../src/game/routeEvents';

describe('v2.2.0 Dynamiska väghändelser (ATK, TMA-vägarbete, korsande älg)', () => {
  it('ATK-fartkamera: +3 km/h marginal ger 0 kr, överträdelse ger blixt + exakt schablonbot och triggar bara en gång', () => {
    expect(computeSpeedCameraFine_kr(3)).toBe(0);
    expect(computeSpeedCameraFine_kr(8)).toBe(2_000);
    expect(computeSpeedCameraFine_kr(15)).toBe(2_800);
    expect(computeSpeedCameraFine_kr(25)).toBe(4_000);

    const cam = SWEDISH_ROUTE.speedCameras[0]!; // 70 km/h vid s = 2350
    const pt = routeWorldPoint(SWEDISH_ROUTE, cam.s - 10, SWEDISH_ROUTE.laneOffset_m);

    // 1. Laglig fart (72 km/h på 70-sträcka) → ingen blixt, 0 kr
    const stOk = initRouteEventsState(SWEDISH_ROUTE, true);
    const resOk = stepRouteEvents(
      stOk,
      SWEDISH_ROUTE,
      {
        sFront: cam.s - 10,
        sRear: cam.s - 20,
        lateralOffset_m: SWEDISH_ROUTE.laneOffset_m,
        speed_ms: 72 / 3.6,
        halfWidth_m: 1.28,
        frontX: pt.x,
        frontZ: pt.z,
        baseMu: 0.8,
      },
      1 / 60,
    );
    expect(resOk.flashedCameraIndices).toEqual([]);
    expect(resOk.cameraFineAdded_kr).toBe(0);

    // 2. Fortkörning (86 km/h på 70-sträcka = +16 km/h → 2 800 kr) → blixt + överträdelse
    const stFast = initRouteEventsState(SWEDISH_ROUTE, true);
    const resFast = stepRouteEvents(
      stFast,
      SWEDISH_ROUTE,
      {
        sFront: cam.s - 10,
        sRear: cam.s - 20,
        lateralOffset_m: SWEDISH_ROUTE.laneOffset_m,
        speed_ms: 86 / 3.6,
        halfWidth_m: 1.28,
        frontX: pt.x,
        frontZ: pt.z,
        baseMu: 0.8,
      },
      1 / 60,
    );
    expect(resFast.flashedCameraIndices).toEqual([0]);
    expect(resFast.cameraFineAdded_kr).toBe(2_800);
    expect(resFast.alertKind).toBe('camera_flash');
    expect(resFast.newViolations[0]?.kind).toBe('speed_camera');

    // 3. Nästa tidssteg i samma zon får INTE dubbelfota samma kamera
    const resAgain = stepRouteEvents(
      resFast.state,
      SWEDISH_ROUTE,
      {
        sFront: cam.s - 6,
        sRear: cam.s - 16,
        lateralOffset_m: SWEDISH_ROUTE.laneOffset_m,
        speed_ms: 86 / 3.6,
        halfWidth_m: 1.28,
        frontX: pt.x,
        frontZ: pt.z,
        baseMu: 0.8,
      },
      1 / 60,
    );
    expect(resAgain.flashedCameraIndices).toEqual([]);
    expect(resAgain.cameraFineAdded_kr).toBe(0);
  });

  it('TMA-vägarbete på E4 sänker hastighetsgränsen till 50 km/h och detekterar sidoträff mot avspärrning', () => {
    const rw = E4_HCT_ROUTE.roadworks[0]!;
    const st0 = initRouteEventsState(E4_HCT_ROUTE, true);
    const ptSafe = routeWorldPoint(E4_HCT_ROUTE, rw.sStart + 25, 1.5);
    const resSafe = stepRouteEvents(
      st0,
      E4_HCT_ROUTE,
      {
        sFront: rw.sStart + 25,
        sRear: rw.sStart + 10,
        lateralOffset_m: 1.5, // högerkant 1,5 + 1,28 = 2,78 ≤ maxSafeLat_m (3,6)
        speed_ms: 48 / 3.6,
        halfWidth_m: 1.28,
        frontX: ptSafe.x,
        frontZ: ptSafe.z,
        baseMu: 0.8,
      },
      1 / 60,
    );
    expect(resSafe.effectiveSpeedLimit_kmh).toBe(50);
    expect(resSafe.activeRoadworkLabel).toMatch(/Vägarbete/i);
    expect(resSafe.newViolations).toEqual([]);

    // Kör för långt åt höger (lat = 2,8 + 1,28 = 4,08 > 3,6) → träffar kon/avspärrning
    const ptHit = routeWorldPoint(E4_HCT_ROUTE, rw.sStart + 35, 2.8);
    const resHit = stepRouteEvents(
      resSafe.state,
      E4_HCT_ROUTE,
      {
        sFront: rw.sStart + 35,
        sRear: rw.sStart + 20,
        lateralOffset_m: 2.8,
        speed_ms: 45 / 3.6,
        halfWidth_m: 1.28,
        frontX: ptHit.x,
        frontZ: ptHit.z,
        baseMu: 0.8,
      },
      1 / 60,
    );
    expect(resHit.newViolations.some((v) => v.kind === 'roadwork_hit')).toBe(true);
    expect(resHit.alertKind).toBe('collision');
  });

  it('Korsande älg på Vinterfjället: säker inbromsning ger viltbonus, direkt träff ger wildlife_collision', () => {
    const wz = VINTERFJALL_ROUTE.wildlifeZones[0]!;
    // Scenario 1: föraren bromsar i god tid och stannar 35 m före älgen tills den klivit över helt
    let st = initRouteEventsState(VINTERFJALL_ROUTE, true);
    const stopS = wz.s - 35;
    const ptStop = routeWorldPoint(VINTERFJALL_ROUTE, stopS, VINTERFJALL_ROUTE.laneOffset_m);
    let saved = 0;
    let warned = false;
    for (let k = 0; k < 600; k++) {
      const r = stepRouteEvents(
        st,
        VINTERFJALL_ROUTE,
        {
          sFront: stopS,
          sRear: stopS - 10,
          lateralOffset_m: VINTERFJALL_ROUTE.laneOffset_m,
          speed_ms: 0,
          halfWidth_m: 1.28,
          frontX: ptStop.x,
          frontZ: ptStop.z,
          baseMu: 0.25,
        },
        0.05,
      );
      st = r.state;
      saved += r.wildlifeSavedAdded;
      if (r.alertKind === 'wildlife_warn') warned = true;
      expect(r.wildlifeCollision).toBe(false);
    }
    expect(warned).toBe(true);
    expect(saved).toBe(1);
    expect(st.wildlife[0]?.status).toBe('cleared');

    // Scenario 2: föraren kör rakt in i älgen när den står mitt i körfältet
    let stHit = initRouteEventsState(VINTERFJALL_ROUTE, true);
    // Starta älgen
    const ptTrig = routeWorldPoint(VINTERFJALL_ROUTE, wz.s - 80, VINTERFJALL_ROUTE.laneOffset_m);
    stHit = stepRouteEvents(
      stHit,
      VINTERFJALL_ROUTE,
      {
        sFront: wz.s - 80,
        sRear: wz.s - 90,
        lateralOffset_m: VINTERFJALL_ROUTE.laneOffset_m,
        speed_ms: 15,
        halfWidth_m: 1.28,
        frontX: ptTrig.x,
        frontZ: ptTrig.z,
        baseMu: 0.25,
      },
      0.05,
    ).state;
    // Låt älgen gå in till höger körfält (ca 3 s)
    for (let k = 0; k < 58; k++) {
      stHit = stepRouteEvents(
        stHit,
        VINTERFJALL_ROUTE,
        {
          sFront: wz.s - 70,
          sRear: wz.s - 80,
          lateralOffset_m: VINTERFJALL_ROUTE.laneOffset_m,
          speed_ms: 10,
          halfWidth_m: 1.28,
          frontX: ptTrig.x,
          frontZ: ptTrig.z,
          baseMu: 0.25,
        },
        0.05,
      ).state;
    }
    const moose = stHit.wildlife[0]!;
    const hitRes = stepRouteEvents(
      stHit,
      VINTERFJALL_ROUTE,
      {
        sFront: wz.s,
        sRear: wz.s - 10,
        lateralOffset_m: moose.lateral_m,
        speed_ms: 18,
        halfWidth_m: 1.28,
        frontX: moose.x,
        frontZ: moose.z,
        baseMu: 0.25,
      },
      0.05,
    );
    expect(hitRes.wildlifeCollision).toBe(true);
    expect(hitRes.newViolations.some((v) => v.kind === 'wildlife_collision')).toBe(true);
  });
});

describe('v2.2.0 Åkeriekonomi (SEK), Körjournal, Ruttbästa & Certifikat', () => {
  it('Handräknad SEK-kalkyl för godkänd 3-stjärnig leverans vs underkänd överlastad körning med lag (1972:435) avgift', () => {
    // 1. Ren 3-stjärnig dieselkörning: 4,5 km, 20 t nyttolast (90 tonkm), 1,80 l diesel, Stopp 1 klar, 1 säker älgpassage
    const runOk = initRouteRunState(true, 'diesel', E4_HCT_ROUTE);
    runOk.distanceDriven_m = 4500;
    runOk.elapsed_s = 240;
    runOk.fuelUsed_l = 1.8;
    runOk.stop1Done = true;
    runOk.wildlifeSavedCount = 1;
    runOk.inspectionDone = true;
    runOk.inspectionResult = {
      passed: true,
      verdict: 'passed',
      axleLegalStatus: 'ok',
      overloadFee_kr: 0,
      securingOk: true,
      securingStatus: 'ok',
      securingNote: 'OK',
      hctOk: true,
      hctStatus: 'ok',
      findings: [],
    };
    const repOk = buildRouteReport(runOk, 20.0, E4_HCT_ROUTE);
    const econOk = computeRouteEconomics(repOk);
    // Handräkning:
    //   freightRevenue = 1800 + 90 * 42 + 650 = 6230 kr
    //   ecoBonus       = 900 (3★) + 350 (1 säker viltpassage) = 1250 kr
    //   fuelCost       = round(1.8 * 19.5) = 35 kr
    //   netProfit      = 6230 + 1250 - 35 = 7445 kr
    expect(econOk.tonKm).toBeCloseTo(90, 1);
    expect(econOk.freightRevenue_kr).toBe(6_230);
    expect(econOk.ecoBonus_kr).toBe(1_250);
    expect(econOk.fuelCost_kr).toBe(35);
    expect(econOk.overloadFee_kr).toBe(0);
    expect(econOk.fines_kr).toBe(0);
    expect(econOk.damageCost_kr).toBe(0);
    expect(econOk.netProfit_kr).toBe(7_445);

    // 2. Underkänd LNG-körning: 3,4 km, 10 t nyttolast, 1,0 kg LNG + 0,1 l pilotdiesel, 10 000 kr lag (1972:435) avgift,
    //    2 800 kr ATK-bot, 1 glidande kolli (3 500 kr) och 460 °C bromstemp (1 800 kr bromsservice)
    const runBad = initRouteRunState(false, 'lng', SWEDISH_ROUTE);
    runBad.distanceDriven_m = 3400;
    runBad.elapsed_s = 220;
    runBad.lngUsed_kg = 1.0;
    runBad.fuelUsed_l = 0.1;
    runBad.peakBrakeTemp_C = 460;
    runBad.cameraFines_kr = 2_800;
    runBad.violations.push({ s: 1200, kind: 'cargo_shift', message: 'Last gled' });
    runBad.inspectionDone = true;
    runBad.inspectionResult = {
      passed: false,
      verdict: 'failed',
      axleLegalStatus: 'over',
      overloadFee_kr: 10_000,
      securingOk: false,
      securingStatus: 'over',
      securingNote: 'Underkänd',
      hctOk: true,
      hctStatus: 'ok',
      findings: ['Överlast A1'],
    };
    const repBad = buildRouteReport(runBad, 10.0, SWEDISH_ROUTE);
    const econBad = computeRouteEconomics(repBad);
    // Handräkning:
    //   revenue (50 % p.g.a. underkänd) = round((1800 + 34 * 42) * 0.5) = round(3228 * 0.5) = 1614 kr
    //   fuelCost = round(0.1 * 19.5 + 1.0 * 22.0) = round(23.95) = 24 kr
    //   overloadFee = 10 000 kr (exakt från lag 1972:435!)
    //   fines = 2 800 kr (ATK)
    //   damage = 3 500 (gods) + 1 800 (bromsservice) = 5 300 kr
    //   net = 1614 - 24 - 10000 - 2800 - 5300 = -16 510 kr
    expect(econBad.freightRevenue_kr).toBe(1_614);
    expect(econBad.fuelCost_kr).toBe(24);
    expect(econBad.overloadFee_kr).toBe(10_000);
    expect(econBad.fines_kr).toBe(2_800);
    expect(econBad.damageCost_kr).toBe(ECONOMY_RATES.cargoShiftDamage_kr + ECONOMY_RATES.overheatedBrakesService_kr);
    expect(econBad.netProfit_kr).toBe(-16_510);
  });

  it('recordCompletedRoute låser upp samtliga 6 certifikat över alla 3 rutter, begränsar körjournalen och sanerar korrupt data', () => {
    let st = createInitialCareerState();
    expect(st.balance_kr).toBe(CAREER_STARTING_BALANCE_KR);

    const makeCleanReport = (route: typeof SWEDISH_ROUTE, payloadTon: number, fuelL: number) => {
      const r = initRouteRunState(false, 'diesel', route);
      r.distanceDriven_m = route.totalLength_m;
      r.elapsed_s = 220;
      r.fuelUsed_l = fuelL;
      r.inspectionDone = true;
      r.inspectionResult = {
        passed: true,
        verdict: 'passed',
        axleLegalStatus: 'ok',
        overloadFee_kr: 0,
        securingOk: true,
        securingStatus: 'ok',
        securingNote: 'OK',
        hctOk: true,
        hctStatus: 'ok',
        findings: [],
      };
      return buildRouteReport(r, payloadTon, route);
    };

    // Körning 1: Kaj → Kund (låser upp first_delivery & eco_driver: 1,2 l / (20 t * 3,4 km) = 0,018 l/tonkm < 0,04)
    const r1 = recordCompletedRoute(st, makeCleanReport(SWEDISH_ROUTE, 20, 1.2), {
      vehicleLabel: 'CMO123',
      isHct: false,
      timestampIso: '2026-12-02T10:00:00Z',
    });
    st = r1.next;
    expect(r1.isNewBest).toBe(true);
    expect(st.badges).toContain('first_delivery');
    expect(st.badges).toContain('eco_driver');

    // Körning 2: Vinterfjället (låser upp winter_pro)
    const r2 = recordCompletedRoute(st, makeCleanReport(VINTERFJALL_ROUTE, 12, 1.8), {
      vehicleLabel: 'CMO123',
      isHct: false,
      timestampIso: '2026-12-02T10:30:00Z',
    });
    st = r2.next;
    expect(st.badges).toContain('winter_pro');

    // Körning 3: E4 Högbron med HCT (låser upp hct_master & clean_streak_3)
    const r3 = recordCompletedRoute(st, makeCleanReport(E4_HCT_ROUTE, 40, 2.5), {
      vehicleLabel: 'TYP6X4 + A-dubbel 32,3 m',
      isHct: true,
      timestampIso: '2026-12-02T11:00:00Z',
    });
    st = r3.next;
    expect(st.cleanStreak).toBe(3);
    expect(st.badges).toContain('hct_master');
    expect(st.badges).toContain('clean_streak_3');

    // Körning 4: Norrlands Skogsled med HVO100 (låser upp norrland_pro, green_haulier & sweden_tour – alla 8 certifikat!)
    const r4 = recordCompletedRoute(st, makeCleanReport(NORRLAND_SKOG_ROUTE, 14, 1.9), {
      vehicleId: 'EAO533',
      vehicleLabel: 'EAO533',
      isHct: false,
      fuelBlend: 'hvo100',
      timestampIso: '2026-12-02T11:30:00Z',
    });
    st = r4.next;
    expect(st.badges).toContain('norrland_pro');
    expect(st.badges).toContain('green_haulier');
    expect(st.badges).toContain('sweden_tour');
    expect(st.badges.length).toBe(8);
    expect(st.logbook.length).toBe(4);

    // Körjournalen takas till CAREER_LOGBOOK_LIMIT (40)
    for (let k = 0; k < 45; k++) {
      st = recordCompletedRoute(st, makeCleanReport(SWEDISH_ROUTE, 10, 1.2), {
        vehicleLabel: 'CMO123',
        isHct: false,
      }).next;
    }
    expect(st.logbook.length).toBe(CAREER_LOGBOOK_LIMIT);

    // Korrupt JSON saneras säkert utan krasch
    const clean = sanitizeCareerState({ balance_kr: Number.NaN, badges: ['invalid', 'winter_pro'], logbook: 'trasig' });
    expect(clean.balance_kr).toBe(CAREER_STARTING_BALANCE_KR);
    expect(clean.badges).toEqual(['winter_pro']);
    expect(clean.logbook).toEqual([]);
  });
});
