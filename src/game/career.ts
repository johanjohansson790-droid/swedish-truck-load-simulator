/**
 * Åkeriläge, fraktekonomi i SEK, körjournal, ruttbästa & förarcertifikat (ren TypeScript, noll UI/3D).
 *
 * Viktig åtskillnad mellan verifierad lag och spelpremiss:
 *  - Överlastavgift (`overloadFee_kr`) hämtas ALLTID direkt ur verifierad lag (1972:435) 2–5 §§
 *    via Polisens flygande kontroll (`report.inspection.overloadFee_kr`).
 *  - Bränsleförbrukning och CO₂ kommer direkt ur drivlinans verkliga BSFC-beräkning.
 *  - Frakttaxor (kr/tonkm), drivmedelspriser och skade-/bötesschabloner nedan är uttalade
 *    spelpremisser/schablonvärden för att synliggöra ekonomin i god lastplanering och Eco-körning.
 */
import { readJson, writeJson } from '../state/store';
import {
  evaluateContractCompletion,
  type ContractCompletionResult,
  type FreightContract,
} from './contracts';
import {
  applyRunWear,
  createDefaultFleet,
  defaultFuelBlendForVehicle,
  FLEET_UPGRADES,
  FUEL_BLENDS,
  getVehicleMaintenance,
  isGreenFuelBlend,
  type FleetUpgradeId,
  type FuelBlendId,
  type VehicleMaintenanceState,
} from './fleet';
import { ROUTE_LIST, type RouteId, type RouteReport } from './route';

export const CAREER_STORAGE_KEY = 'stls.career.v1';
export const CAREER_STARTING_BALANCE_KR = 150_000;
export const CAREER_LOGBOOK_LIMIT = 40;

/** Schablonpriser för spelets fraktekonomi (spelpremisser – ej myndighetstaxor). */
export const ECONOMY_RATES = {
  /** Fast grundersättning per genomförd leverans [kr] */
  baseDeliveryFee_kr: 1_800,
  /** Rörlig fraktersättning per levererad ton·km [kr/(ton·km)] */
  revenuePerTonKm_kr: 42,
  /** Extra ersättning för genomförd delavlastning vid Stopp 1 [kr] */
  stop1Bonus_kr: 650,
  /** Drivmedelspris diesel EN 590 [kr/liter] (schablon) */
  dieselPrice_krPerL: 19.5,
  /** Drivmedelspris LNG [kr/kg] (schablon) */
  lngPrice_krPerKg: 22.0,
  /** Eko- och säkerhetsbonus vid 3 stjärnor och noll anmärkningar [kr] */
  ecoBonus_kr: 900,
  /** Extra vilt-uppmärksamhetsbonus vid säker viltpassage [kr] */
  wildlifeBonus_kr: 350,
  /** Schablonböter & skadekostnader [kr] */
  speedingFine_kr: 1_500,
  bk2BridgeFine_kr: 6_000,
  cargoShiftDamage_kr: 3_500,
  roadworkHitDamage_kr: 8_500,
  aiCollisionDamage_kr: 8_500,
  wildlifeCollisionDamage_kr: 12_000,
  trailerRolloverDamage_kr: 25_000,
  overheatedBrakesService_kr: 1_800,
} as const;

export interface RouteEconomics {
  /** Total fraktintäkt (grundersättning + tonkm + Stopp 1) [kr] */
  freightRevenue_kr: number;
  /** Eko-, säkerhets- och viltbonus [kr] */
  ecoBonus_kr: number;
  /** Kontraktsjustering (+ avtals-/miljöbonus − försenings-/skadevite) [kr] */
  contractAdjustment_kr: number;
  /** Bränslekostnad (diesel/HVO100 och/eller LNG/Bio-LNG + pilotdiesel) [kr] */
  fuelCost_kr: number;
  /** Verklig lagstadgad överlastavgift enligt lag (1972:435) 2–5 §§ [kr] */
  overloadFee_kr: number;
  /** Ordningsböter (ATK-kameror, fortkörning, BK2-bro) [kr] */
  fines_kr: number;
  /** Skade- & servicekostnad (godsskada, kollision, vältning, tjälskott, bromsservice > 420 °C) [kr] */
  damageCost_kr: number;
  /** Nettoresultat för körningen [kr] */
  netProfit_kr: number;
  /** Levererat transportarbete [ton·km] */
  tonKm: number;
  /** Effektivt CO₂ med valt drivmedel (Diesel/HVO100/LNG/Bio-LNG) [kg] */
  effectiveCo2_kg: number;
  /** Tydlig källnot om att taxor/priser är spelpremisser men överlastavgiften följer lag (1972:435) */
  disclaimer: string;
}

export type CareerBadgeId =
  | 'first_delivery'
  | 'winter_pro'
  | 'hct_master'
  | 'norrland_pro'
  | 'green_haulier'
  | 'eco_driver'
  | 'clean_streak_3'
  | 'sweden_tour';

export interface CareerBadgeDef {
  id: CareerBadgeId;
  title: string;
  description: string;
}

export const CAREER_BADGES: readonly CareerBadgeDef[] = [
  {
    id: 'first_delivery',
    title: 'Första leveransen',
    description: 'Slutför en godkänd rutt från kaj till mål utan kritiska fel.',
  },
  {
    id: 'winter_pro',
    title: 'Vinterproffs',
    description: 'Godkänd leverans längs Vinterfjället & Skogsleden (±9 % snöbacke).',
  },
  {
    id: 'hct_master',
    title: 'HCT-Mästare',
    description: 'Godkänd körning med HCT-/vändskiveekipage längs E4 Fjärrexpressen & Högbron.',
  },
  {
    id: 'norrland_pro',
    title: 'Norrlandsproffs',
    description: 'Godkänd leverans längs Norrlands Timmer- & Gruvled (1,4 km grusväg & ±8,5 %).',
  },
  {
    id: 'green_haulier',
    title: 'Grön Transportör',
    description: 'Slutför en godkänd körning med förnybart drivmedel (HVO100 eller Bio-LNG).',
  },
  {
    id: 'eco_driver',
    title: 'Eko-Chaufför',
    description: '3 stjärnor med lastat ekipage och låg bränsleförbrukning (< 0,040 l/ton·km eller < 0,035 kg LNG/ton·km).',
  },
  {
    id: 'clean_streak_3',
    title: 'Skadefri svit (3×)',
    description: 'Tre godkända körningar i rad med noll anmärkningar.',
  },
  {
    id: 'sweden_tour',
    title: 'Sverige Runt',
    description: 'Godkänd leverans på samtliga fyra svenska rutter.',
  },
];

export interface RouteBestRecord {
  routeId: RouteId;
  completions: number;
  bestStars: 0 | 1 | 2 | 3;
  bestNetProfit_kr: number;
  bestFuelPerTonKm_l: number | null;
  bestElapsed_s: number | null;
  lastPlayedIso: string;
}

export interface CareerLogEntry {
  id: string;
  timestampIso: string;
  routeId: RouteId;
  routeName: string;
  vehicleLabel: string;
  isHct: boolean;
  passed: boolean;
  stars: 0 | 1 | 2 | 3;
  distance_km: number;
  elapsed_s: number;
  avgPayloadTon: number;
  fuelKind: 'diesel' | 'lng';
  fuelBlend?: FuelBlendId;
  fuelPer100km: number;
  co2_kg: number;
  ecoScore?: number | null;
  contractTitle?: string | null;
  netProfit_kr: number;
  overloadFee_kr: number;
  violationCount: number;
}

export interface CareerState {
  balance_kr: number;
  /** Åkeriets kundrykte [0..100 %] (start 50 %) */
  reputation: number;
  completedContracts: number;
  contractBoardSeed: number;
  totalRevenue_kr: number;
  totalNetProfit_kr: number;
  totalRuns: number;
  passedRuns: number;
  totalDistance_km: number;
  totalTonKm: number;
  totalFuel_l: number;
  totalLng_kg: number;
  totalCo2_kg: number;
  cleanStreak: number;
  bestCleanStreak: number;
  badges: CareerBadgeId[];
  routeBests: Partial<Record<RouteId, RouteBestRecord>>;
  /** Per-fordon slitage & drivmedelsval (spelpremiss i åkeriläget) */
  fleet: Record<string, VehicleMaintenanceState>;
  /** Inköpt utrustning & ekipage för åkeriets frakttavla */
  ownedUpgrades: FleetUpgradeId[];
  logbook: CareerLogEntry[];
}

export function createInitialCareerState(): CareerState {
  return {
    balance_kr: CAREER_STARTING_BALANCE_KR,
    reputation: 50,
    completedContracts: 0,
    contractBoardSeed: 0,
    totalRevenue_kr: 0,
    totalNetProfit_kr: 0,
    totalRuns: 0,
    passedRuns: 0,
    totalDistance_km: 0,
    totalTonKm: 0,
    totalFuel_l: 0,
    totalLng_kg: 0,
    totalCo2_kg: 0,
    cleanStreak: 0,
    bestCleanStreak: 0,
    badges: [],
    routeBests: {},
    fleet: createDefaultFleet(),
    ownedUpgrades: [],
    logbook: [],
  };
}

export interface ComputeEconomicsOptions {
  fuelBlend?: FuelBlendId;
  contractEval?: ContractCompletionResult | null;
}

/**
 * Handräkningsbar ekonomimodell (SEK) för en slutförd transportrapport.
 * Separerar strikt verklig lag (1972:435) överlastavgift från spelets schablontaxor.
 */
export function computeRouteEconomics(
  report: RouteReport,
  opts?: ComputeEconomicsOptions,
): RouteEconomics {
  const tonKm = Math.max(0, report.avgPayloadTon * report.distance_km);
  const stop1Extra =
    report.hasStop1Cargo && report.stop1Done && report.avgPayloadTon > 0
      ? ECONOMY_RATES.stop1Bonus_kr
      : 0;
  // Om körningen underkänns helt vid kontroll eller kollision betalar kunden ingen fraktbonus och endast 50 % grundersättning
  const revenueFactor = report.passed ? 1.0 : 0.5;
  const freightRevenue_kr = Math.round(
    (ECONOMY_RATES.baseDeliveryFee_kr + tonKm * ECONOMY_RATES.revenuePerTonKm_kr + stop1Extra) * revenueFactor,
  );

  const blend = opts?.fuelBlend;
  const dieselPrice =
    blend === 'hvo100' ? FUEL_BLENDS.hvo100.price_krPerUnit : ECONOMY_RATES.dieselPrice_krPerL;
  const lngPrice =
    blend === 'biolng' ? FUEL_BLENDS.biolng.price_krPerUnit : ECONOMY_RATES.lngPrice_krPerKg;

  const fuelCost_kr = Math.round(
    report.fuelUsed_l * dieselPrice + (report.lngUsed_kg ?? 0) * lngPrice,
  );

  let effectiveCo2_kg = report.co2_kg;
  if (blend === 'hvo100') {
    effectiveCo2_kg = Math.round(report.fuelUsed_l * FUEL_BLENDS.hvo100.co2_kgPerUnit * 10) / 10;
  } else if (blend === 'biolng') {
    effectiveCo2_kg =
      Math.round(
        ((report.lngUsed_kg ?? 0) * FUEL_BLENDS.biolng.co2_kgPerUnit +
          report.fuelUsed_l * FUEL_BLENDS.diesel.co2_kgPerUnit) *
          10,
      ) / 10;
  }

  const overloadFee_kr = Math.round(report.inspection?.overloadFee_kr ?? 0);

  let fines_kr = Math.round(report.cameraFines_kr ?? 0);
  let damageCost_kr = 0;
  for (const v of report.violations) {
    if (v.kind === 'speeding') fines_kr += ECONOMY_RATES.speedingFine_kr;
    else if (v.kind === 'bk2_bridge') fines_kr += ECONOMY_RATES.bk2BridgeFine_kr;
    else if (v.kind === 'cargo_shift') damageCost_kr += ECONOMY_RATES.cargoShiftDamage_kr;
    else if (v.kind === 'frost_heave_speed') damageCost_kr += 1_200;
    else if (v.kind === 'roadwork_hit') damageCost_kr += ECONOMY_RATES.roadworkHitDamage_kr;
    else if (v.kind === 'ai_collision') damageCost_kr += ECONOMY_RATES.aiCollisionDamage_kr;
    else if (v.kind === 'wildlife_collision') damageCost_kr += ECONOMY_RATES.wildlifeCollisionDamage_kr;
    else if (v.kind === 'trailer_rollover') damageCost_kr += ECONOMY_RATES.trailerRolloverDamage_kr;
  }
  if (report.peakBrakeTemp_C > 420) {
    damageCost_kr += ECONOMY_RATES.overheatedBrakesService_kr;
  }

  let ecoBonus_kr = 0;
  if (report.passed && report.stars === 3 && report.violations.length === 0) {
    ecoBonus_kr += ECONOMY_RATES.ecoBonus_kr;
  }
  if (report.passed && (report.wildlifeSavedCount ?? 0) > 0) {
    ecoBonus_kr += report.wildlifeSavedCount * ECONOMY_RATES.wildlifeBonus_kr;
  }

  const contractAdjustment_kr = Math.round(opts?.contractEval?.netAdjustment_kr ?? 0);

  const netProfit_kr =
    freightRevenue_kr + ecoBonus_kr + contractAdjustment_kr - fuelCost_kr - overloadFee_kr - fines_kr - damageCost_kr;

  return {
    freightRevenue_kr,
    ecoBonus_kr,
    contractAdjustment_kr,
    fuelCost_kr,
    overloadFee_kr,
    fines_kr,
    damageCost_kr,
    netProfit_kr,
    tonKm: Math.round(tonKm * 10) / 10,
    effectiveCo2_kg,
    disclaimer:
      'Frakttaxor, drivmedelspris och skadeschabloner är spelpremisser; överlastavgift följer lag (1972:435) 2–5 §§ och förbrukning drivlinans BSFC.',
  };
}

export interface RecordRouteMeta {
  vehicleId?: string;
  vehicleLabel: string;
  isHct: boolean;
  grossTon?: number;
  gravelKm?: number;
  fuelBlend?: FuelBlendId;
  contract?: FreightContract | null;
  ecoScore?: number | null;
  timestampIso?: string;
}

export function recordCompletedRoute(
  prev: CareerState,
  report: RouteReport,
  meta: RecordRouteMeta,
): {
  next: CareerState;
  economics: RouteEconomics;
  contractEval: ContractCompletionResult | null;
  tyreWear_mm: number;
  brakeWear_pct: number;
  isNewBest: boolean;
  newlyUnlockedBadges: CareerBadgeId[];
} {
  const vehId = meta.vehicleId ?? (meta.vehicleLabel.split(' ')[0] || 'CMO123');
  const curMaint = getVehicleMaintenance(prev.fleet, vehId);
  const effectiveBlend = meta.fuelBlend ?? curMaint.fuelBlend ?? defaultFuelBlendForVehicle(vehId);
  const contractEval = meta.contract
    ? evaluateContractCompletion(meta.contract, report, { isGreenFuel: isGreenFuelBlend(effectiveBlend) })
    : null;

  const economics = computeRouteEconomics(report, {
    fuelBlend: meta.fuelBlend,
    contractEval,
  });

  const wear = applyRunWear(curMaint, {
    distance_km: report.distance_km,
    grossTon: meta.grossTon ?? (14 + report.avgPayloadTon),
    peakBrakeTemp_C: report.peakBrakeTemp_C,
    peakCombinedG: report.peakCombinedG ?? 0,
    gravelKm: meta.gravelKm ?? (report.routeId === 'norrland_skog' ? 1.38 : 0),
  });
  const nextFleet: Record<string, VehicleMaintenanceState> = {
    ...prev.fleet,
    [vehId]: wear.next,
  };

  const nowIso = meta.timestampIso ?? new Date().toISOString();
  const cleanRun = report.passed && report.violations.length === 0;
  const cleanStreak = cleanRun ? prev.cleanStreak + 1 : 0;
  const bestCleanStreak = Math.max(prev.bestCleanStreak, cleanStreak);

  const prevBest = prev.routeBests[report.routeId];
  const isNewBest =
    report.passed &&
    (!prevBest ||
      report.stars > prevBest.bestStars ||
      (report.stars === prevBest.bestStars && economics.netProfit_kr > prevBest.bestNetProfit_kr));

  const nextBestFuel =
    report.passed && report.fuelPerTonKm_l != null
      ? prevBest?.bestFuelPerTonKm_l != null
        ? Math.min(prevBest.bestFuelPerTonKm_l, report.fuelPerTonKm_l)
        : report.fuelPerTonKm_l
      : (prevBest?.bestFuelPerTonKm_l ?? null);

  const nextBestTime =
    report.passed
      ? prevBest?.bestElapsed_s != null
        ? Math.min(prevBest.bestElapsed_s, report.elapsed_s)
        : report.elapsed_s
      : (prevBest?.bestElapsed_s ?? null);

  const updatedBest: RouteBestRecord = {
    routeId: report.routeId,
    completions: (prevBest?.completions ?? 0) + (report.passed ? 1 : 0),
    bestStars: Math.max(prevBest?.bestStars ?? 0, report.stars) as 0 | 1 | 2 | 3,
    bestNetProfit_kr:
      prevBest != null
        ? Math.max(prevBest.bestNetProfit_kr, economics.netProfit_kr)
        : economics.netProfit_kr,
    bestFuelPerTonKm_l: nextBestFuel,
    bestElapsed_s: nextBestTime,
    lastPlayedIso: nowIso,
  };

  const nextRouteBests: Partial<Record<RouteId, RouteBestRecord>> = {
    ...prev.routeBests,
    [report.routeId]: updatedBest,
  };

  const badges = new Set<CareerBadgeId>(prev.badges);
  const tryUnlock = (id: CareerBadgeId, cond: boolean) => {
    if (cond) badges.add(id);
  };
  tryUnlock('first_delivery', report.passed);
  tryUnlock('winter_pro', report.passed && report.routeId === 'vinterfjall');
  tryUnlock('hct_master', report.passed && report.routeId === 'e4_hct' && meta.isHct);
  tryUnlock('norrland_pro', report.passed && report.routeId === 'norrland_skog');
  tryUnlock('green_haulier', report.passed && isGreenFuelBlend(effectiveBlend));
  const ecoDieselOk = report.fuelKind === 'diesel' && report.fuelPerTonKm_l != null && report.fuelPerTonKm_l < 0.04;
  const ecoLngOk = report.fuelKind === 'lng' && report.lngPerTonKm_kg != null && report.lngPerTonKm_kg < 0.035;
  tryUnlock('eco_driver', report.passed && report.stars === 3 && (ecoDieselOk || ecoLngOk));
  tryUnlock('clean_streak_3', cleanStreak >= 3);
  tryUnlock(
    'sweden_tour',
    ROUTE_LIST.every((r) => (nextRouteBests[r.id]?.completions ?? 0) >= 1),
  );

  const newlyUnlockedBadges = [...badges].filter((b) => !prev.badges.includes(b));

  const baseRepDelta = contractEval
    ? contractEval.reputationDelta
    : report.passed
      ? report.stars === 3
        ? 3
        : 1
      : -4;
  const nextReputation = Math.max(0, Math.min(100, Math.round(prev.reputation + baseRepDelta)));

  const entry: CareerLogEntry = {
    id: `${report.routeId}-${nowIso}-${prev.totalRuns + 1}`,
    timestampIso: nowIso,
    routeId: report.routeId,
    routeName: report.routeName,
    vehicleLabel: meta.vehicleLabel,
    isHct: meta.isHct,
    passed: report.passed,
    stars: report.stars,
    distance_km: report.distance_km,
    elapsed_s: report.elapsed_s,
    avgPayloadTon: report.avgPayloadTon,
    fuelKind: report.fuelKind,
    fuelBlend: effectiveBlend,
    fuelPer100km: report.fuelKind === 'lng' ? (report.lngPer100km_kg ?? 0) : report.fuelPer100km_l,
    co2_kg: economics.effectiveCo2_kg,
    ecoScore: meta.ecoScore ?? null,
    contractTitle: meta.contract?.title ?? null,
    netProfit_kr: economics.netProfit_kr,
    overloadFee_kr: economics.overloadFee_kr,
    violationCount: report.violations.length,
  };

  const next: CareerState = {
    balance_kr: prev.balance_kr + economics.netProfit_kr,
    reputation: nextReputation,
    completedContracts: prev.completedContracts + (meta.contract && report.passed ? 1 : 0),
    contractBoardSeed: prev.contractBoardSeed + (meta.contract ? 1 : 0),
    totalRevenue_kr:
      prev.totalRevenue_kr +
      economics.freightRevenue_kr +
      economics.ecoBonus_kr +
      Math.max(0, economics.contractAdjustment_kr),
    totalNetProfit_kr: prev.totalNetProfit_kr + economics.netProfit_kr,
    totalRuns: prev.totalRuns + 1,
    passedRuns: prev.passedRuns + (report.passed ? 1 : 0),
    totalDistance_km: Math.round((prev.totalDistance_km + report.distance_km) * 100) / 100,
    totalTonKm: Math.round((prev.totalTonKm + economics.tonKm) * 10) / 10,
    totalFuel_l: Math.round((prev.totalFuel_l + report.fuelUsed_l) * 100) / 100,
    totalLng_kg: Math.round((prev.totalLng_kg + (report.lngUsed_kg ?? 0)) * 100) / 100,
    totalCo2_kg: Math.round((prev.totalCo2_kg + economics.effectiveCo2_kg) * 10) / 10,
    cleanStreak,
    bestCleanStreak,
    badges: [...badges],
    routeBests: nextRouteBests,
    fleet: nextFleet,
    ownedUpgrades: [...prev.ownedUpgrades],
    logbook: [entry, ...prev.logbook].slice(0, CAREER_LOGBOOK_LIMIT),
  };

  return {
    next,
    economics,
    contractEval,
    tyreWear_mm: wear.tyreWear_mm,
    brakeWear_pct: wear.brakeWear_pct,
    isNewBest,
    newlyUnlockedBadges,
  };
}

/** Defensiv sanering av sparad karriärdata från localStorage (bakåtkompatibel med v2.2.0). */
export function sanitizeCareerState(raw: unknown): CareerState {
  const base = createInitialCareerState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<CareerState>;
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const validBadgeIds = new Set<string>(CAREER_BADGES.map((b) => b.id));
  const badges = Array.isArray(r.badges)
    ? r.badges.filter((b): b is CareerBadgeId => typeof b === 'string' && validBadgeIds.has(b))
    : [];
  const validUpgrades = new Set<string>(FLEET_UPGRADES.map((u) => u.id));
  const ownedUpgrades = Array.isArray(r.ownedUpgrades)
    ? r.ownedUpgrades.filter((u): u is FleetUpgradeId => typeof u === 'string' && validUpgrades.has(u))
    : [];
  const logbook = Array.isArray(r.logbook)
    ? r.logbook
        .filter((e): e is CareerLogEntry => Boolean(e && typeof e === 'object' && typeof e.routeId === 'string'))
        .slice(0, CAREER_LOGBOOK_LIMIT)
    : [];
  const routeBests: Partial<Record<RouteId, RouteBestRecord>> = {};
  if (r.routeBests && typeof r.routeBests === 'object') {
    for (const rt of ROUTE_LIST) {
      const b = (r.routeBests as Record<string, RouteBestRecord | undefined>)[rt.id];
      if (b && typeof b === 'object' && typeof b.bestStars === 'number') {
        routeBests[rt.id] = {
          routeId: rt.id,
          completions: Math.max(0, Math.round(num(b.completions, 0))),
          bestStars: Math.max(0, Math.min(3, Math.round(b.bestStars))) as 0 | 1 | 2 | 3,
          bestNetProfit_kr: Math.round(num(b.bestNetProfit_kr, 0)),
          bestFuelPerTonKm_l: typeof b.bestFuelPerTonKm_l === 'number' && Number.isFinite(b.bestFuelPerTonKm_l) ? b.bestFuelPerTonKm_l : null,
          bestElapsed_s: typeof b.bestElapsed_s === 'number' && Number.isFinite(b.bestElapsed_s) ? b.bestElapsed_s : null,
          lastPlayedIso: typeof b.lastPlayedIso === 'string' ? b.lastPlayedIso : '',
        };
      }
    }
  }

  const fleet = createDefaultFleet();
  if (r.fleet && typeof r.fleet === 'object') {
    for (const [vid, rawM] of Object.entries(r.fleet)) {
      if (!rawM || typeof rawM !== 'object') continue;
      const m = rawM as Partial<VehicleMaintenanceState>;
      const validBlend =
        m.fuelBlend && m.fuelBlend in FUEL_BLENDS ? m.fuelBlend : defaultFuelBlendForVehicle(vid);
      fleet[vid] = {
        vehicleId: vid,
        treadDepth_mm: Math.max(1.2, Math.min(12, num(m.treadDepth_mm, 10.0))),
        tyreSeason: m.tyreSeason === 'winter_friction' ? 'winter_friction' : 'summer',
        brakePadHealth_pct: Math.max(0, Math.min(100, num(m.brakePadHealth_pct, 100))),
        odometer_km: Math.max(0, num(m.odometer_km, 0)),
        fuelBlend: validBlend,
      };
    }
  }

  return {
    balance_kr: Math.round(num(r.balance_kr, base.balance_kr)),
    reputation: Math.max(0, Math.min(100, Math.round(num(r.reputation, 50)))),
    completedContracts: Math.max(0, Math.round(num(r.completedContracts, 0))),
    contractBoardSeed: Math.max(0, Math.round(num(r.contractBoardSeed, 0))),
    totalRevenue_kr: Math.round(num(r.totalRevenue_kr, 0)),
    totalNetProfit_kr: Math.round(num(r.totalNetProfit_kr, 0)),
    totalRuns: Math.max(0, Math.round(num(r.totalRuns, 0))),
    passedRuns: Math.max(0, Math.round(num(r.passedRuns, 0))),
    totalDistance_km: Math.max(0, num(r.totalDistance_km, 0)),
    totalTonKm: Math.max(0, num(r.totalTonKm, 0)),
    totalFuel_l: Math.max(0, num(r.totalFuel_l, 0)),
    totalLng_kg: Math.max(0, num(r.totalLng_kg, 0)),
    totalCo2_kg: Math.max(0, num(r.totalCo2_kg, 0)),
    cleanStreak: Math.max(0, Math.round(num(r.cleanStreak, 0))),
    bestCleanStreak: Math.max(0, Math.round(num(r.bestCleanStreak, 0))),
    badges,
    routeBests,
    fleet,
    ownedUpgrades,
    logbook,
  };
}

export function loadCareerState(): CareerState {
  return sanitizeCareerState(readJson<unknown>(CAREER_STORAGE_KEY, null));
}

export function saveCareerState(st: CareerState): void {
  writeJson(CAREER_STORAGE_KEY, st);
}

export function resetCareerState(): CareerState {
  const fresh = createInitialCareerState();
  writeJson(CAREER_STORAGE_KEY, fresh);
  return fresh;
}
