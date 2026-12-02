import { describe, expect, it } from 'vitest';
import {
  CAREER_STARTING_BALANCE_KR,
  computeRouteEconomics,
  createInitialCareerState,
  recordCompletedRoute,
  sanitizeCareerState,
} from '../src/game/career';
import {
  canAcceptContract,
  contractSpecsToItems,
  evaluateContractCompletion,
  generateContractBoard,
} from '../src/game/contracts';
import {
  applyRunWear,
  applyWorkshopService,
  createDefaultFleet,
  FUEL_BLENDS,
  getVehicleMaintenance,
  purchaseFleetUpgrade,
  setVehicleFuelBlend,
} from '../src/game/fleet';
import {
  buildRouteReport,
  initRouteRunState,
  NORRLAND_SKOG_ROUTE,
  SWEDISH_ROUTE,
} from '../src/game/route';
import {
  analyzeRouteTelemetry,
  createTelemetryRecorder,
  recordTelemetrySample,
} from '../src/game/telemetry';
import { computeHydroplaningSpeed, hydroplaningGripFactor } from '../src/physics/tyres';

describe('v2.3.0 Frakttavla & Åkerikontrakt (D1)', () => {
  it('generateContractBoard ger 6 kontrakt med minst 3 direkt startbara grundkontrakt och korrekt låsning på utrustning', () => {
    const board = generateContractBoard(0, 50, []);
    expect(board.length).toBe(6);

    const unlocked = board.filter((c) => canAcceptContract(c, 50, []).ok);
    expect(unlocked.length).toBeGreaterThanOrEqual(3);

    const hctContract = board.find((c) => c.requiredUpgrade === 'hct_adouble');
    if (hctContract) {
      expect(canAcceptContract(hctContract, 50, []).ok).toBe(false);
      expect(canAcceptContract(hctContract, 50, ['hct_adouble']).ok).toBe(true);
    }

    // Kollin som skapas ur kontraktet är deterministiska och olastade vid kajen
    const items = contractSpecsToItems(board[0]!.cargo, 'test-c');
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((it) => !it.loaded)).toBe(true);
  });

  it('Handräknad kontraktsutvärdering: punktlig + grönt bränsle vs försenad + överskriden G-gräns', () => {
    const board = generateContractBoard(0, 80, ['thermo_wall']);
    const thermo = board.find((c) => c.category === 'thermo')!;
    expect(thermo).toBeDefined();
    expect(thermo.maxPeakG).toBeCloseTo(0.38, 2);

    // 1. Godkänd 3-stjärnig leverans i tid (200 s ≤ 235 s), mjuk körning (0,24 g ≤ 0,38 g), Bio-LNG
    const rOk = initRouteRunState(true, 'lng', SWEDISH_ROUTE);
    rOk.distanceDriven_m = 3400;
    rOk.elapsed_s = 200;
    rOk.lngUsed_kg = 1.0;
    rOk.fuelUsed_l = 0.08;
    rOk.stop1Done = true;
    rOk.peakCombinedG = 0.24;
    const repOk = buildRouteReport(rOk, 5.6, SWEDISH_ROUTE);
    const evOk = evaluateContractCompletion(thermo, repOk, { isGreenFuel: true });
    // Handräkning: bonus 2 900 + greenBonus 1 200 = +4 100 kr; rykte: +6 (3★ i tid) + 2 (bräckligt ok) + 2 (grönt) → clampat till +8
    expect(evOk.onTime).toBe(true);
    expect(evOk.fragileOk).toBe(true);
    expect(evOk.greenBonusAwarded).toBe(true);
    expect(evOk.netAdjustment_kr).toBe(thermo.contractBonus_kr + thermo.greenBonus_kr);
    expect(evOk.reputationDelta).toBe(8);

    // 2. Försenad (280 s > 235 s) OCH överskriden G-gräns (0,52 g > 0,38 g), vanlig LNG
    const rLate = initRouteRunState(true, 'lng', SWEDISH_ROUTE);
    rLate.distanceDriven_m = 3400;
    rLate.elapsed_s = 280;
    rLate.lngUsed_kg = 1.1;
    rLate.stop1Done = true;
    rLate.peakCombinedG = 0.52;
    const repLate = buildRouteReport(rLate, 5.6, SWEDISH_ROUTE);
    const evLate = evaluateContractCompletion(thermo, repLate, { isGreenFuel: false });
    // Handräkning: −1 100 (sen) − 1 800 (bräckligt) = −2 900 kr; rykte −3 − 5 = −8
    expect(evLate.onTime).toBe(false);
    expect(evLate.fragileOk).toBe(false);
    expect(evLate.netAdjustment_kr).toBe(-(thermo.latePenalty_kr + thermo.fragilePenalty_kr));
    expect(evLate.reputationDelta).toBe(-8);
  });
});

describe('v2.3.0 Flotta, Slitage, Drivmedel & Verkstad (D2)', () => {
  it('Handräknat däck- & bromsslitage: hård körning + överhettade bromsar sliter snabbare och försämrar NASA TN D-2056 vattenplaning', () => {
    const fleet = createDefaultFleet();
    const cmo = getVehicleMaintenance(fleet, 'CMO123');

    // Lugn 4,2 km körning på grusled med VEB+ (220 °C, 24 t, 0,22 g, 1,38 km grus):
    //   baseTyre = 4.2 * (0.045 + 6 * 0.0012) = 4.2 * 0.0522 = 0.21924 mm
    //   hardTyre = 0 (0.22 <= 0.30)
    //   gravel   = 1.38 * 0.05 = 0.069 mm
    //   totalTyre = round2(0.28824) = 0.29 mm
    //   brakeWear = round1(4.2 * 0.35 + 0) = 1.5 %
    const calm = applyRunWear(cmo, {
      distance_km: 4.2,
      grossTon: 24,
      peakBrakeTemp_C: 220,
      peakCombinedG: 0.22,
      gravelKm: 1.38,
    });
    expect(calm.tyreWear_mm).toBeCloseTo(0.29, 2);
    expect(calm.brakeWear_pct).toBeCloseTo(1.5, 1);
    expect(calm.next.treadDepth_mm).toBeCloseTo(9.71, 2);

    // Hård körning utan VEB+ (420 °C bromsar, 0,55 g):
    //   thermalBrake = (420 - 300) * 0.06 = 7.2 % → total 1.47 + 7.2 = 8.7 %
    const harsh = applyRunWear(cmo, {
      distance_km: 4.2,
      grossTon: 24,
      peakBrakeTemp_C: 420,
      peakCombinedG: 0.55,
      gravelKm: 1.38,
    });
    expect(harsh.tyreWear_mm).toBeGreaterThan(calm.tyreWear_mm);
    expect(harsh.brakeWear_pct).toBeCloseTo(8.7, 1);

    // Fysikkoppling: slitet däckmönster (2,0 mm) ger lägre kritisk fart & sämre grepp än nytt (10,0 mm) i 2,5 mm regnfilm (NASA TN D-2056)
    const vpFresh = computeHydroplaningSpeed(800, 10.0, 2.5);
    const vpWorn = computeHydroplaningSpeed(800, 2.0, 2.5);
    expect(vpFresh && vpWorn).toBeTruthy();
    expect(vpWorn!.criticalSpeed_kmh).toBeLessThan(vpFresh!.criticalSpeed_kmh);
    const hpFresh = hydroplaningGripFactor(24, vpFresh!.criticalSpeed_kmh, 2.5);
    const hpWorn = hydroplaningGripFactor(24, vpWorn!.criticalSpeed_kmh, 2.5);
    expect(hpWorn.gripScale).toBeLessThan(hpFresh.gripScale);
  });

  it('Verkstadstjänster, utrustningsköp, HVO100 CO₂-reduktion och bakåtkompatibel v2.2.0-migrering', () => {
    const fleet0 = createDefaultFleet();
    // Slit ned CMO123 först
    const worn = {
      ...fleet0,
      CMO123: { ...fleet0.CMO123!, treadDepth_mm: 2.1, brakePadHealth_pct: 40 },
    };
    // För lite saldo → nekas
    const denied = applyWorkshopService(5_000, worn, 'CMO123', 'winter_tyres');
    expect(denied.ok).toBe(false);
    expect(denied.balance_kr).toBe(5_000);

    // Tillräckligt saldo → återställer till 11,0 mm vinterdäck och drar 24 000 kr
    const okWs = applyWorkshopService(150_000, worn, 'CMO123', 'winter_tyres');
    expect(okWs.ok).toBe(true);
    expect(okWs.balance_kr).toBe(126_000);
    expect(okWs.fleet.CMO123!.treadDepth_mm).toBe(11.0);
    expect(okWs.fleet.CMO123!.tyreSeason).toBe('winter_friction');

    // Köp utrustning till frakttavlan
    const buy = purchaseFleetUpgrade(126_000, [], 'thermo_wall');
    expect(buy.ok).toBe(true);
    expect(buy.balance_kr).toBe(112_000);
    expect(buy.ownedUpgrades).toEqual(['thermo_wall']);

    // HVO100 på EAO533 kapar effektivt CO₂ (~88 % lägre) men kostar något mer per liter
    const hvoFleet = setVehicleFuelBlend(okWs.fleet, 'EAO533', 'hvo100');
    expect(hvoFleet.EAO533!.fuelBlend).toBe('hvo100');
    const r = initRouteRunState(false, 'diesel', NORRLAND_SKOG_ROUTE);
    r.distanceDriven_m = 4200;
    r.elapsed_s = 260;
    r.fuelUsed_l = 2.0;
    const rep = buildRouteReport(r, 10, NORRLAND_SKOG_ROUTE);
    const econDiesel = computeRouteEconomics(rep, { fuelBlend: 'diesel' });
    const econHvo = computeRouteEconomics(rep, { fuelBlend: 'hvo100' });
    expect(econHvo.effectiveCo2_kg).toBeCloseTo(2.0 * FUEL_BLENDS.hvo100.co2_kgPerUnit, 1);
    expect(econHvo.effectiveCo2_kg).toBeLessThan(econDiesel.effectiveCo2_kg * 0.2);
    expect(econHvo.fuelCost_kr).toBeGreaterThan(econDiesel.fuelCost_kr);

    // Bakåtkompatibel sanering av sparad v2.2.0-karriär (utan fleet/reputation/ownedUpgrades)
    const migrated = sanitizeCareerState({
      balance_kr: 175_000,
      totalRuns: 2,
      passedRuns: 2,
      badges: ['first_delivery', 'winter_pro'],
      routeBests: {},
      logbook: [],
    });
    expect(migrated.balance_kr).toBe(175_000);
    expect(migrated.reputation).toBe(50);
    expect(migrated.fleet.CMO123!.treadDepth_mm).toBe(10.0);
    expect(migrated.ownedUpgrades).toEqual([]);
    expect(migrated.badges).toEqual(['first_delivery', 'winter_pro']);
  });
});

describe('v2.3.0 Digital Färdskrivare & Eco-Coach (D3)', () => {
  it('Handräknat Eco-betyg (0–100): perfekt VEB+/grönzonskörning ger 100/100, fortkörning/överhettning/hård G ger lågt betyg och km-tips', () => {
    // 1. Perfekt körning: 100 % inom hastighetsgräns, 100 % VEB+ i nedförsbacke, 180 °C broms, 100 % grönt fält (1 300 rpm), 0,20 g
    const recGood = createTelemetryRecorder(30);
    for (let s = 0; s <= 300; s += 30) {
      recordTelemetrySample(recGood, {
        s,
        t_s: s / 15,
        speed_kmh: 68,
        speedLimit_kmh: 70,
        brakeTemp_C: 180,
        latG: 0.14,
        longG: 0.14,
        combinedG: 0.2,
        rpm: 1300,
        gear: 11,
        vebActive: s >= 150,
        gradePct: s >= 150 ? -6.5 : 2.0,
        throttle: s < 150 ? 0.55 : 0,
      });
    }
    const rGood = initRouteRunState(false, 'diesel', SWEDISH_ROUTE);
    rGood.distanceDriven_m = 3400;
    rGood.elapsed_s = 210;
    rGood.peakBrakeTemp_C = 180;
    rGood.peakCombinedG = 0.2;
    const repGood = buildRouteReport(rGood, 12, SWEDISH_ROUTE);
    const ecoGood = analyzeRouteTelemetry(recGood.samples, repGood);
    expect(ecoGood.speedDiscipline).toBe(25);
    expect(ecoGood.downhillTechnique).toBe(25);
    expect(ecoGood.greenZoneDrivetrain).toBe(25);
    expect(ecoGood.cargoSmoothness).toBe(25);
    expect(ecoGood.ecoScore).toBe(100);
    expect(ecoGood.gradeLabel).toBe('Utmärkt');
    expect(ecoGood.tips.length).toBeGreaterThanOrEqual(1);

    // 2. Dålig körning: 88 på 70-sträcka (+2 fortkörningsanm), 0 % VEB+ i −8 %-backe, 410 °C broms, 1 950 rpm, 0,60 g
    const recBad = createTelemetryRecorder(30);
    for (let s = 1000; s <= 1300; s += 30) {
      recordTelemetrySample(recBad, {
        s,
        t_s: (s - 1000) / 20,
        speed_kmh: 88,
        speedLimit_kmh: 70,
        brakeTemp_C: 410,
        latG: 0.45,
        longG: 0.4,
        combinedG: 0.6,
        rpm: 1950,
        gear: 9,
        vebActive: false,
        gradePct: -8.0,
        throttle: 0.7,
      });
    }
    const rBad = initRouteRunState(false, 'diesel', SWEDISH_ROUTE);
    rBad.distanceDriven_m = 3400;
    rBad.elapsed_s = 160;
    rBad.peakBrakeTemp_C = 410;
    rBad.peakCombinedG = 0.6;
    rBad.violations.push(
      { s: 1100, kind: 'speeding', message: 'Fort' },
      { s: 1200, kind: 'speed_camera', message: 'ATK' },
    );
    const repBad = buildRouteReport(rBad, 12, SWEDISH_ROUTE);
    const ecoBad = analyzeRouteTelemetry(recBad.samples, repBad);
    // Handräkning:
    //   speedDiscipline = max(0, 0 - 10) = 0
    //   downhillTechnique = 13 + 0 - round((410-260)*0.08)=12 → 1
    //   greenZoneDrivetrain = 0
    //   cargoSmoothness = 25 - round((0.60-0.30)*40)=12 → 13
    //   ecoScore = 14
    expect(ecoBad.speedDiscipline).toBe(0);
    expect(ecoBad.downhillTechnique).toBe(1);
    expect(ecoBad.greenZoneDrivetrain).toBe(0);
    expect(ecoBad.cargoSmoothness).toBe(13);
    expect(ecoBad.ecoScore).toBe(14);
    expect(ecoBad.gradeLabel).toBe('Behöver slipas');
    expect(ecoBad.tips.some((t) => t.includes('VEB+'))).toBe(true);
    expect(ecoBad.tips.some((t) => t.includes('km'))).toBe(true);
  });

  it('recordCompletedRoute kombinerar kontrakt, HVO100, däckslitage och Eco-betyg i körjournalen', () => {
    let st = createInitialCareerState();
    st = { ...st, fleet: setVehicleFuelBlend(st.fleet, 'EAO533', 'hvo100') };
    const board = generateContractBoard(0, st.reputation, []);
    const forestJob = board.find((c) => c.routeId === 'norrland_skog')!;
    const r = initRouteRunState(true, 'diesel', NORRLAND_SKOG_ROUTE);
    r.distanceDriven_m = 4200;
    r.elapsed_s = 265;
    r.fuelUsed_l = 1.9;
    r.stop1Done = true;
    r.peakCombinedG = 0.25;
    const rep = buildRouteReport(r, 7.6, NORRLAND_SKOG_ROUTE);
    const res = recordCompletedRoute(st, rep, {
      vehicleId: 'EAO533',
      vehicleLabel: 'EAO533',
      isHct: false,
      grossTon: 21.6,
      fuelBlend: 'hvo100',
      contract: forestJob,
      ecoScore: 92,
    });
    expect(res.contractEval?.onTime).toBe(true);
    expect(res.contractEval?.greenBonusAwarded).toBe(true);
    expect(res.next.balance_kr).toBeGreaterThan(CAREER_STARTING_BALANCE_KR);
    expect(res.next.completedContracts).toBe(1);
    expect(res.next.badges).toContain('norrland_pro');
    expect(res.next.badges).toContain('green_haulier');
    expect(res.next.fleet.EAO533!.treadDepth_mm).toBeLessThan(10.0);
    expect(res.next.logbook[0]!.ecoScore).toBe(92);
    expect(res.next.logbook[0]!.contractTitle).toBe(forestJob.title);
  });
});
