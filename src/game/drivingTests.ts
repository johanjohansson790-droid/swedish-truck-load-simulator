/**
 * Körprovsmotor för provbanan i 3D-provkörningen (ren logik utan grafik):
 *  1. ISO 3888-2 Älgtestet (dubbel undanmanöver): z = +22 → +26,2 → +22, x = −26 → −100
 *  2. 0–80 m Nödbromsprov: startlinje vid x = −22, z = 0
 *  3. Kurvcirkel (R 16 m Skidpad): centrum (−56, −20), 270° varv
 *  4. 5-portars Slalom (girtröghet I_zz): x = −26 → −98 längs z = −46
 *  5. Backficka B2 (precisionsbackning med spegel / släp): z = −16, x = +2 → +13,5
 *  6. Isbroms Split-μ (asymmetrisk friktion: vänster asfalt μ=0,8 / höger blankis μ=0,1): z = +36, x = −22 → −102
 *
 * Mäter ingångsfart, stoppsträcka, högsta krängning, max sidoacceleration, sladdvinkel β, hjullyft,
 * fällda koner och om godset förskjuts – och sparar personbästa lokalt.
 */
import { G } from '../physics/units';

export type TrackId =
  | 'dock'
  | 'moose'
  | 'brake'
  | 'circle'
  | 'slalom'
  | 'reverse_dock'
  | 'split_mu'
  | 'hydroplane'
  | 'swept_turn'
  | 'hill_climb'
  | 'blowout_test'
  | 'downhill_fade'
  | 'trailer_dock';

/** Geometri för den spegelblanka Split-μ-isfläcken längs höger hjulspår på z ≈ +36 m. */
export const SPLIT_MU_ZONE = {
  x0: -112,
  x1: -18,
  iceZ0: 33.6,
  iceZ1: 35.95,
  centerZ: 36,
  iceMu: 0.1,
} as const;

/** Geometri för 6 mm stående vattenbassäng (vattenplaningsprov) på z = +15,5 m mellan vägbulor och älgtest. */
export const WATER_POOL_ZONE = {
  x0: -98,
  x1: -22,
  z0: 13.2,
  z1: 17.8,
  centerZ: 15.5,
  depth_mm: 6.0,
} as const;

/** Geometri för 24 m rondell / svepprov (inskäring & bakutsväng) norr om Split-μ vid (−64, +68). */
export const SWEPT_TURN_ZONE = {
  cx: -64,
  cz: 68,
  rInner: 11.5,
  rMid: 15.5,
  rOuter: 19.5,
} as const;

/** Geometri för 80 m backprovssträcka i +8 % motlut längs sydkanten (z = −60 m, helt fri från slalom). */
export const HILL_CLIMB_ZONE = {
  startX: -18,
  finishX: -98,
  centerZ: -60,
  defaultGradePct: 8,
} as const;

/** Geometri för 80 m punkteringskorridor norr om rondellen (z = +96 m): höger framdäck (FR) smäller vid 0 m-porten. */
export const BLOWOUT_ZONE = {
  startX: -22,
  finishX: -102,
  centerZ: 96,
  corridorHalfWidth_m: 2.35,
  triggerWheel: 'FR' as const,
} as const;

/** Geometri för 200 m utförsbacke −8 % (Hallandsåsen, bromsvärme, VEB+ & lufttryck) längs z = −78 m. */
export const DOWNHILL_FADE_ZONE = {
  startX: 65,
  finishX: -135,
  stopMaxX: -172,
  centerZ: -78,
  corridorHalfWidth_m: 3.0,
  defaultGradePct: -8,
  maxBrakeTemp_C: 450,
  minAirPressure_bar: 5.0,
  maxSpeed_kmh: 85,
} as const;

/** Geometri för Körprov #12: Släpbackning till Kajport B / Släpficka B3 längs z = −31 m (fri från alla 11 banor och byggnader). */
export const TRAILER_DOCK_ZONE = {
  entryX: 2.0,
  stopX: 18.0,
  targetMinX: 14.2,
  stopBeamX: 18.35,
  centerZ: -31.0,
  halfWidth_m: 1.9,
  maxLatErr_m: 0.55,
  maxAngleErr_deg: 7.5,
  maxArticulation_deg: 65.0,
} as const;

export interface TrackStartPreset {
  id: TrackId;
  label: string;
  short: string;
  /** Framaxeln A1:s startläge i världskoordinater [m] */
  frontX: number;
  frontZ: number;
  heading: number;
  /** Rullande startfart [m/s] (0 = stillastående) */
  startV: number;
  /** Eventuell förvald körbar backlutning [%] när man hoppar till detta provmoment */
  defaultGradePct?: number;
  hint: string;
}

export const TRACK_PRESETS: TrackStartPreset[] = [
  { id: 'dock', label: 'Kaj (fri körning)', short: 'Kaj', frontX: 0, frontZ: 0, heading: 0, startV: 0, hint: 'Fri körning på hela gården.' },
  {
    id: 'moose',
    label: 'ISO Älgtest',
    short: 'Älgtest',
    frontX: 12,
    frontZ: 22,
    heading: 0,
    startV: 11.1, // 40 km/h rullande ansats 38 m före porten
    hint: 'Håll 40–60 km/h genom dubbel undanmanöver utan att fälla koner eller välta!',
  },
  {
    id: 'brake',
    label: '0–80 m Bromsprov',
    short: 'Broms',
    frontX: -2,
    frontZ: 0,
    heading: 0,
    startV: 15.3, // 55 km/h rullande start 20 m före 0 m-linjen
    hint: 'Passera den gula 0 m-linjen och bromsa fullt till stillastående!',
  },
  {
    id: 'circle',
    label: 'Kurvcirkel R 16 m',
    short: 'Cirkel',
    frontX: -56,
    frontZ: -4,
    heading: 0,
    startV: 7.0,
    hint: 'Kör 270° runt den vita cirkeln (högerkurva) så fort bilen och lasten tål.',
  },
  {
    id: 'slalom',
    label: '5-portars Slalom',
    short: 'Slalom',
    frontX: 4,
    frontZ: -46,
    heading: 0,
    startV: 9.7, // 35 km/h rullande ansats
    hint: 'Växla höger/vänster om de 5 gula konerna – mäter girtröghet I_zz!',
  },
  {
    id: 'reverse_dock',
    label: 'Backficka B2',
    short: 'Backprov',
    frontX: -14,
    frontZ: -13.2,
    heading: 0,
    startV: 0,
    hint: 'Backa in rakt i den gula lastfickan B2 (z = −16) med hjälp av backspegeln och stanna helt!',
  },
  {
    id: 'split_mu',
    label: 'Isbroms Split-μ',
    short: 'Split-μ',
    frontX: -2,
    frontZ: 36,
    heading: 0,
    startV: 15.3, // 55 km/h rullande start mot isfläcken (höger hjul på blankis μ 0,1, vänster på asfalt μ 0,8)
    hint: 'Höger hjulpar går på blankis (μ 0,1) och vänster på asfalt (μ 0,8) – bromsa vid 0 m och håll kursen med ratten (testa även G diffspärr vid start)!',
  },
  {
    id: 'hydroplane',
    label: 'Vattenplaning 6 mm',
    short: 'Vatten',
    frontX: 14,
    frontZ: WATER_POOL_ZONE.centerZ,
    heading: 0,
    startV: 20.8, // 75 km/h rullande ansats mot 6 mm vattenbassängen
    hint: 'Passera 6 mm vattenbassängen i hög fart utan att sladda ur spåret – testa 10 mm mot slitna 2 mm däck!',
  },
  {
    id: 'swept_turn',
    label: '24 m Rondell & Svepprov',
    short: 'Rondell',
    frontX: -40,
    frontZ: SWEPT_TURN_ZONE.cz - SWEPT_TURN_ZONE.rMid,
    heading: 0,
    startV: 6.5, // ~23 km/h infart i vänstervarvsrondellen
    hint: 'Kör 270° vänstervarv genom 24 m-rondellen utan att fälla inner- eller ytterkoner – med 32/38 t fullsläp krävs ytterspår mot 1,8–2,3 m inskärning!',
  },
  {
    id: 'hill_climb',
    label: 'Backprov +8 % (80 m)',
    short: 'Backe +8 %',
    frontX: -14,
    frontZ: HILL_CLIMB_ZONE.centerZ,
    heading: 0,
    startV: 0,
    defaultGradePct: HILL_CLIMB_ZONE.defaultGradePct,
    hint: 'Starta från stillastående i +8 % motlut (passera 0 m-linjen vid x = −18) och klättra 80 m med fullt vridmoment utan att rulla bakåt eller tappa last!',
  },
  {
    id: 'blowout_test',
    label: 'Punkteringsprov 70 km/h',
    short: 'Punka 70',
    frontX: 4,
    frontZ: BLOWOUT_ZONE.centerZ,
    heading: 0,
    startV: 19.44, // 70 km/h rullande ansats mot 0 m-porten där höger framdäck (FR) smäller!
    hint: 'Vid 0 m-porten smäller höger framdäck (FR) i 70 km/h! Styr bestämt emot åt vänster (A), undvik panikbroms och håll konkorridoren till mål eller kontrollerat stopp!',
  },
  {
    id: 'downhill_fade',
    label: 'Hallandsåsen −8 % (200 m)',
    short: 'Utför −8 %',
    frontX: 82,
    frontZ: DOWNHILL_FADE_ZONE.centerZ,
    heading: 0,
    startV: 16.67, // 60 km/h rullande ingång i −8 % nedförslutning
    defaultGradePct: DOWNHILL_FADE_ZONE.defaultGradePct,
    hint: '200 m nedför −8 %! Växla ned (Z) och håll VEB+ motorbroms (B) + ev. släpsträckbroms (H) i stället för att nöta fotbromsen – stanna kontrollerat i stoppzonen efter mål utan bromsfading (< 450 °C) eller tryckfall (< 5 bar)!',
  },
  {
    id: 'trailer_dock',
    label: 'Släpbackning Kajport B',
    short: 'Släpback',
    frontX: -24,
    frontZ: TRAILER_DOCK_ZONE.centerZ + 3.0,
    heading: 0,
    startV: 0,
    hint: 'Backa in tillkopplat släp rakt i Släpficka B3 (z = −31 m) utan fällkniv (< 65°) eller fällda koner – använd backspegeln och små styrutslag!',
  },
];

export interface DrivingTestResult {
  kind: Exclude<TrackId, 'dock'>;
  title: string;
  passed: boolean;
  /** Huvudresultat (t.ex. "52 km/h" i älgtest eller "24,3 m från 60 km/h" i bromsprov) */
  headline: string;
  /** Detaljerad sammanfattning (krängning, g-kraft, laststatus, koner, anledning vid underkänt) */
  detail: string;
  /** Nyckeltal för jämförelse / personbästa */
  metricValue: number;
  maxRoll_deg: number;
  maxAy_g: number;
  maxBeta_deg: number;
  conesHit: number;
  cargoMoved: boolean;
  wheelLift: boolean;
}

export interface TrackTelemetrySample {
  frontX: number;
  frontZ: number;
  v: number;
  ay: number;
  rollDeg: number;
  betaDeg: number;
  brakeInput: number;
  brakeTemp_C: number;
  wheelLift: boolean;
  tipped: boolean;
  conesKnocked: number;
  shiftedCount: number;
  tippedCargoCount: number;
  /** Bakändans läge (bilens eller tillkopplat släps bakkant) och kurs [rad] för Backficka B2 */
  rearX?: number;
  rearZ?: number;
  /** Dragbilens kurs [rad] för rakbanesprov (Split-μ, vattenplaning, punktering, utförsbacke) */
  headingRad?: number;
  /** Bakändans (eller släpets) kurs [rad] för Backficka B2 (faller tillbaka på headingRad vid solobil) */
  rearHeadingRad?: number;
  /** Om bilen just nu vattenplanar i 6 mm vattenbassängen */
  hydroplaning?: boolean;
  /** Aktiv backlutning [%] (för Backprov +8 % och Hallandsåsen −8 %) */
  gradePct?: number;
  /** Aktuellt tryckluftstryck i matarkretsen [bar] (för Hallandsåsen −8 %) */
  airPressure_bar?: number;
  /** Om fjäderbroms har löst ut p.g.a. lågt lufttryck (< 4,5 bar) */
  springBrakeActive?: boolean;
  /** Släpets bromstemperatur [°C] (räknas in i högsta bromstemperatur i Hallandsåsen −8 %) */
  trailerBrakeTemp_C?: number;
  /** Om släp är tillkopplat (krävs för Körprov #12 Släpbackning Kajport B) */
  hasTrailer?: boolean;
  /** Absolut ledvinkel mellan dragbil och släp [°] (för fällknivskontroll i Körprov #12) */
  articulationDeg?: number;
  /** Absolut ledvinkel i vändkransen ψ₂ på 2-leds fullsläp [°] (för fällknivskontroll i Körprov #12) */
  turntableArticulationDeg?: number;
}

interface ActiveRun {
  kind: Exclude<TrackId, 'dock'>;
  t: number;
  entryV: number;
  startCones: number;
  startShifted: number;
  startTippedCargo: number;
  startTemp_C: number;
  maxRoll_deg: number;
  maxAy_g: number;
  maxBeta_deg: number;
  wheelLift: boolean;
  /** Älgtest: om bilen gick in i undanmanöverfilen (z ≥ 24,3) */
  mooseSwitched: boolean;
  /** Bromsprov: läge där bromsen trycktes ned (eller 0 m-linjen) */
  brakeStartX: number | null;
  brakeStartZ: number | null;
  brakeStartV: number;
  /** Kurvcirkel: ackumulerad vinkel [rad] och tidigare polärvinkel */
  circleArc: number;
  circleLastAng: number;
  circleSpeedSum: number;
  circleSteps: number;
  /** Slalom: antal sidbyten runt z = −46 */
  slalomLastSide: number;
  slalomSwitches: number;
  /** Split-μ / Vattenplaning / Punktering / Utförsbacke: största sidoförskjutning från spårmitten [m] och största kursavvikelse [°] */
  splitMaxLatErr_m: number;
  splitMaxYawErr_deg: number;
  /** Vattenplaning: om någon axel vattenplanade under passagen */
  didHydroplane: boolean;
  /** Backprov: toppfart under klättringen [km/h] och minsta aktiva backlutning [%] */
  hillMaxSpeed_kmh: number;
  hillMinGradePct: number;
  /** Hallandsåsen −8 %: högsta bromstemperatur [°C], lägsta lufttryck [bar], toppfart [km/h], högsta (minst negativa) lutning [%] och ev. utlöst fjäderbroms */
  peakBrakeTemp_C: number;
  minAirPressure_bar: number;
  downhillMaxSpeed_kmh: number;
  downhillMaxGradePct: number;
  springBrakeTripped: boolean;
  /** Släpbackning Kajport B: högsta uppmätta ledvinkel [°] och om släp var kopplat */
  maxArticulation_deg: number;
  hadTrailer: boolean;
}

export interface DrivingTestState {
  active: ActiveRun | null;
  lastResult: DrivingTestResult | null;
  /** Cooldown efter avklarat prov så samma port inte direkt triggar om [s] */
  cooldown: number;
}

export const initDrivingTests = (): DrivingTestState => ({ active: null, lastResult: null, cooldown: 0 });

export type TrackTestKind = Exclude<TrackId, 'dock'>;
export type TrackRecords = Partial<Record<TrackTestKind, { value: number; headline: string }>>;

const fmt1 = (x: number) => x.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Formatera ett sparat banrekord kort för provkörningens topprad. */
export function formatTrackRecord(kind: TrackTestKind, value: number): string {
  if (kind === 'moose' || kind === 'hydroplane' || kind === 'blowout_test') return `${Math.round(value)} km/h`;
  if (kind === 'brake' || kind === 'split_mu') return `${fmt1(value)} m`;
  if (kind === 'circle') return `${value.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} g`;
  if (kind === 'downhill_fade') return `${Math.round(value)} °C`;
  return `${fmt1(value)} s`;
}

/**
 * Uppdatera personbästa för ett avklarat körprov (ren funktion utan sidoproblem):
 * - Älgtest (km/h), Vattenplaning (km/h), Punkteringsprov (km/h) och Kurvcirkel (g): högre värde är bättre.
 * - Bromsprov (m), Split-μ (m), Backprov (s), Slalom (s), Rondell (s), Backe +8 % (s) och Hallandsåsen −8 % (°C): lägre värde (> 0) är bättre.
 */
export function updateTrackRecord(
  records: TrackRecords,
  res: DrivingTestResult,
): { records: TrackRecords; isNewRecord: boolean } {
  if (!res.passed || !(res.metricValue > 0)) return { records, isNewRecord: false };
  const prev = records[res.kind];
  const lowerBetter =
    res.kind === 'brake' ||
    res.kind === 'split_mu' ||
    res.kind === 'slalom' ||
    res.kind === 'reverse_dock' ||
    res.kind === 'trailer_dock' ||
    res.kind === 'swept_turn' ||
    res.kind === 'hill_climb' ||
    res.kind === 'downhill_fade';
  const better = !prev || (lowerBetter ? res.metricValue < prev.value - 1e-6 : res.metricValue > prev.value + 1e-6);
  if (!better) return { records, isNewRecord: false };
  return {
    records: { ...records, [res.kind]: { value: res.metricValue, headline: res.headline } },
    isNewRecord: true,
  };
}

export function stepDrivingTests(
  prev: DrivingTestState,
  s: TrackTelemetrySample,
  dt: number,
): { state: DrivingTestState; completed: DrivingTestResult | null; triggerBlowout?: 'FR' } {
  const cooldown = Math.max(0, prev.cooldown - dt);
  if (s.tipped) {
    if (!prev.active) return { state: { ...prev, cooldown }, completed: null };
    const r: DrivingTestResult = {
      kind: prev.active.kind,
      title: TRACK_PRESETS.find((p) => p.id === prev.active!.kind)!.label,
      passed: false,
      headline: 'Vältning under provet',
      detail: `Ingångsfart ${Math.round(prev.active.entryV * 3.6)} km/h · max ${fmt1(Math.max(prev.active.maxRoll_deg, Math.abs(s.rollDeg)))}° krängning.`,
      metricValue: 0,
      maxRoll_deg: Math.max(prev.active.maxRoll_deg, Math.abs(s.rollDeg)),
      maxAy_g: Math.max(prev.active.maxAy_g, Math.abs(s.ay) / G),
      maxBeta_deg: Math.max(prev.active.maxBeta_deg, Math.abs(s.betaDeg)),
      conesHit: Math.max(0, s.conesKnocked - prev.active.startCones),
      cargoMoved: s.shiftedCount > prev.active.startShifted || s.tippedCargoCount > prev.active.startTippedCargo,
      wheelLift: true,
    };
    return { state: { active: null, lastResult: r, cooldown: 2.5 }, completed: r };
  }

  let active = prev.active ? { ...prev.active } : null;
  let triggerBlowout: 'FR' | undefined;
  const rearX = s.rearX ?? s.frontX + 8.8;
  const rearZ = s.rearZ ?? s.frontZ;

  // Starta ett prov automatiskt när bilen passerar någon av banornas ingångsportar
  if (!active && cooldown <= 0) {
    const baseRun = (kind: Exclude<TrackId, 'dock'>): ActiveRun => ({
      kind,
      t: 0,
      entryV: Math.abs(s.v),
      startCones: s.conesKnocked,
      startShifted: s.shiftedCount,
      startTippedCargo: s.tippedCargoCount,
      startTemp_C: s.brakeTemp_C,
      maxRoll_deg: Math.abs(s.rollDeg),
      maxAy_g: Math.abs(s.ay) / G,
      maxBeta_deg: Math.abs(s.betaDeg),
      wheelLift: s.wheelLift,
      mooseSwitched: false,
      brakeStartX: null,
      brakeStartZ: null,
      brakeStartV: s.v,
      circleArc: 0,
      circleLastAng:
        kind === 'swept_turn'
          ? Math.atan2(s.frontZ - SWEPT_TURN_ZONE.cz, s.frontX - SWEPT_TURN_ZONE.cx)
          : Math.atan2(s.frontZ + 20, s.frontX + 56),
      circleSpeedSum: 0,
      circleSteps: 0,
      slalomLastSide: s.frontZ >= -46 ? 1 : -1,
      slalomSwitches: 0,
      splitMaxLatErr_m:
        kind === 'hydroplane'
          ? Math.abs(s.frontZ - WATER_POOL_ZONE.centerZ)
          : kind === 'blowout_test'
            ? Math.abs(s.frontZ - BLOWOUT_ZONE.centerZ)
            : kind === 'downhill_fade'
              ? Math.abs(s.frontZ - DOWNHILL_FADE_ZONE.centerZ)
              : Math.abs(s.frontZ - SPLIT_MU_ZONE.centerZ),
      splitMaxYawErr_deg: 0,
      didHydroplane: Boolean(s.hydroplaning),
      hillMaxSpeed_kmh: Math.abs(s.v) * 3.6,
      hillMinGradePct: s.gradePct ?? 0,
      peakBrakeTemp_C: Math.max(s.brakeTemp_C, s.trailerBrakeTemp_C ?? 0),
      minAirPressure_bar: s.airPressure_bar ?? 10.0,
      downhillMaxSpeed_kmh: Math.abs(s.v) * 3.6,
      downhillMaxGradePct: s.gradePct ?? 0,
      springBrakeTripped: Boolean(s.springBrakeActive),
      maxArticulation_deg: Math.abs(s.articulationDeg ?? 0),
      hadTrailer: Boolean(s.hasTrailer),
    });

    if (s.v >= 2.8) {
      // 1. Älgtestets ingångsport (x = −26, z ≈ +22)
      if (s.frontX <= -26 && s.frontX >= -34 && Math.abs(s.frontZ - 22) <= 3.2) {
        active = baseRun('moose');
      }
      // 2. Bromsprovets 0 m-linje (x = −22, z ≈ 0, fart ≥ 25 km/h)
      else if (s.frontX <= -22 && s.frontX >= -30 && Math.abs(s.frontZ) <= 4.0 && s.v >= 6.9) {
        active = baseRun('brake');
      }
      // 6. Split-μ isbromsbana (x = −22, z ≈ +36, fart ≥ 25 km/h)
      else if (s.frontX <= -22 && s.frontX >= -30 && Math.abs(s.frontZ - SPLIT_MU_ZONE.centerZ) <= 3.6 && s.v >= 6.9) {
        active = baseRun('split_mu');
      }
      // 7. Vattenplaningsbassäng 6 mm (x = −22, z ≈ +15,5, fart ≥ 35 km/h)
      else if (s.frontX <= -22 && s.frontX >= -30 && Math.abs(s.frontZ - WATER_POOL_ZONE.centerZ) <= 2.6 && s.v >= 9.5) {
        active = baseRun('hydroplane');
      }
      // 10. Punkteringsprov 70 km/h (x = −22, z ≈ +96, fart ≥ 35 km/h → löser ut höger framdäck FR!)
      else if (
        s.frontX <= BLOWOUT_ZONE.startX &&
        s.frontX >= BLOWOUT_ZONE.startX - 8 &&
        Math.abs(s.frontZ - BLOWOUT_ZONE.centerZ) <= 3.2 &&
        s.v >= 9.5
      ) {
        active = baseRun('blowout_test');
        triggerBlowout = BLOWOUT_ZONE.triggerWheel;
      }
      // 11. Hallandsåsen −8 % utförsbacke (x = +65 → −135 längs z = −78 m, fart ≥ 30 km/h)
      else if (
        s.frontX <= DOWNHILL_FADE_ZONE.startX &&
        s.frontX >= DOWNHILL_FADE_ZONE.startX - 10 &&
        Math.abs(s.frontZ - DOWNHILL_FADE_ZONE.centerZ) <= 4.0 &&
        s.v >= 8.3
      ) {
        active = baseRun('downhill_fade');
      }
      // 3. Slalom ingångsport (x = −26, z ≈ −46)
      else if (s.frontX <= -26 && s.frontX >= -34 && Math.abs(s.frontZ + 46) <= 5.5) {
        active = baseRun('slalom');
      }
      // 9. Backprov +8 % (80 m klättring längs z = −60)
      else if (
        s.frontX <= HILL_CLIMB_ZONE.startX &&
        s.frontX >= HILL_CLIMB_ZONE.startX - 8 &&
        Math.abs(s.frontZ - HILL_CLIMB_ZONE.centerZ) <= 4.2
      ) {
        active = baseRun('hill_climb');
      }
      // 4. Kurvcirkel R 16 m kring (−56, −20) eller 8. 24 m Rondell & Svepprov kring (−64, +68)
      else {
        const dist = Math.hypot(s.frontX + 56, s.frontZ + 20);
        const distSwept = Math.hypot(s.frontX - SWEPT_TURN_ZONE.cx, s.frontZ - SWEPT_TURN_ZONE.cz);
        if (Math.abs(dist - 16) <= 3.0 && s.v >= 4.0) {
          active = baseRun('circle');
        } else if (distSwept >= SWEPT_TURN_ZONE.rInner - 0.5 && distSwept <= SWEPT_TURN_ZONE.rOuter + 0.5 && s.v >= 2.8) {
          active = baseRun('swept_turn');
        }
      }
    } else if (
      s.v >= 0.35 &&
      s.frontX <= HILL_CLIMB_ZONE.startX &&
      s.frontX >= HILL_CLIMB_ZONE.startX - 8 &&
      Math.abs(s.frontZ - HILL_CLIMB_ZONE.centerZ) <= 4.2
    ) {
      // 9. Backprov +8 % från stillastående (tungt 64 t-ekipage hinner inte upp i 2,8 m/s före startlinjen)
      active = baseRun('hill_climb');
    } else if (s.v <= -0.35 && rearX >= -4.5 && rearX <= 6.5 && Math.abs(rearZ + 16) <= 5.5) {
      // 5. Backficka B2 (startar när bakändan backar in mot fickans förzon vid z ≈ −16)
      active = baseRun('reverse_dock');
    } else if (
      s.v <= -0.35 &&
      rearX >= TRAILER_DOCK_ZONE.entryX - 6.5 &&
      rearX <= TRAILER_DOCK_ZONE.entryX + 5.5 &&
      Math.abs(rearZ - TRAILER_DOCK_ZONE.centerZ) <= 6.5
    ) {
      // 12. Släpbackning Kajport B / Släpficka B3 (z ≈ −31 m)
      active = baseRun('trailer_dock');
    }
  }

  if (!active) return { state: { active: null, lastResult: prev.lastResult, cooldown }, completed: null };

  // Uppdatera gemensamma maxvärden
  active.t += dt;
  active.maxRoll_deg = Math.max(active.maxRoll_deg, Math.abs(s.rollDeg));
  active.maxAy_g = Math.max(active.maxAy_g, Math.abs(s.ay) / G);
  active.maxBeta_deg = Math.max(active.maxBeta_deg, Math.abs(s.betaDeg));
  if (s.wheelLift) active.wheelLift = true;

  const conesHit = Math.max(0, s.conesKnocked - active.startCones);
  const cargoMoved = s.shiftedCount > active.startShifted || s.tippedCargoCount > active.startTippedCargo;

  // Avbryt om bilen kör ut ur testet eller står stilla för länge (utom bromsprov, Split-μ, backprov, backtagning, punktering och utförsbacke)
  const maxRunT =
    active.kind === 'trailer_dock'
      ? 140
      : active.kind === 'reverse_dock'
        ? 95
        : active.kind === 'hill_climb'
          ? 65
          : active.kind === 'downhill_fade'
            ? 60
            : active.kind === 'swept_turn'
              ? 50
              : active.kind === 'blowout_test'
                ? 35
                : 25;
  if (
    active.t > maxRunT ||
    (active.kind !== 'brake' &&
      active.kind !== 'split_mu' &&
      active.kind !== 'reverse_dock' &&
      active.kind !== 'trailer_dock' &&
      active.kind !== 'hill_climb' &&
      active.kind !== 'blowout_test' &&
      active.kind !== 'downhill_fade' &&
      s.v < 0.8 &&
      active.t > 1.5)
  ) {
    return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
  }

  // ---- 1. ISO 3888-2 ÄLGTEST ----
  if (active.kind === 'moose') {
    if (s.frontX <= -52 && s.frontX >= -74 && s.frontZ >= 24.3) active.mooseSwitched = true;
    if (s.frontX <= -100) {
      const inExit = Math.abs(s.frontZ - 22) <= 3.6;
      const kmh = Math.round(active.entryV * 3.6);
      const passed = active.mooseSwitched && inExit && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!active.mooseSwitched) fails.push('missade undanmanöverfilen');
      if (!inExit) fails.push('utanför utgångskorridoren');
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'moose',
        title: 'ISO Älgtest',
        passed,
        headline: passed ? `GODKÄND i ${kmh} km/h` : `Underkänd (${kmh} km/h)`,
        detail: passed
          ? `Max ${fmt1(active.maxRoll_deg)}° krängning · ${fmt1(active.maxAy_g)} g${active.wheelLift ? ' · hjullyft!' : ''} · 0 koner.`
          : `${fails.join(', ')} · max ${fmt1(active.maxRoll_deg)}° krängning.`,
        metricValue: passed ? kmh : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
    if (s.frontZ < 14 || s.frontZ > 36) return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
  }

  // ---- 2. 0–80 m NÖDBROMSPROV ----
  if (active.kind === 'brake') {
    if (active.brakeStartX === null && s.brakeInput > 0.25) {
      active.brakeStartX = s.frontX;
      active.brakeStartZ = s.frontZ;
      active.brakeStartV = s.v;
    }
    if (active.brakeStartX !== null && s.v <= 0.08) {
      const dist = Math.hypot(s.frontX - active.brakeStartX, s.frontZ - (active.brakeStartZ ?? 0));
      const kmh = Math.round(active.brakeStartV * 3.6);
      const dT = Math.max(0, Math.round(s.brakeTemp_C - active.startTemp_C));
      const speedOk = active.brakeStartV >= 6.9;
      const startZoneOk = active.brakeStartX >= -57;
      const passed = dist > 1 && speedOk && startZoneOk && !cargoMoved;
      const fails: string[] = [];
      if (!speedOk) fails.push(`bromsade först vid ${kmh} km/h (krav ≥ 25 km/h)`);
      if (!startZoneOk) fails.push('bromsade mer än 35 m efter 0 m-linjen');
      if (cargoMoved) fails.push('GODS GLED FRAMÅT!');
      const r: DrivingTestResult = {
        kind: 'brake',
        title: '0–80 m Bromsprov',
        passed,
        headline: passed ? `${fmt1(dist)} m från ${kmh} km/h` : `Underkänd (${fmt1(dist)} m från ${kmh} km/h)`,
        detail: passed
          ? `Bromsvärme +${dT} °C (${Math.round(s.brakeTemp_C)} °C) · lasten låg stilla.`
          : `Bromsvärme +${dT} °C (${Math.round(s.brakeTemp_C)} °C) · ${fails.join(', ')}.`,
        metricValue: passed ? dist : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
    if (s.frontX < -125 || Math.abs(s.frontZ) > 9) return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
  }

  // ---- 3. KURVCIRKEL (R 16 m SKIDPAD) ----
  if (active.kind === 'circle') {
    const dist = Math.hypot(s.frontX + 56, s.frontZ + 20);
    if (Math.abs(dist - 16) > 4.2) return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    const ang = Math.atan2(s.frontZ + 20, s.frontX + 56);
    let dAng = ang - active.circleLastAng;
    while (dAng > Math.PI) dAng -= 2 * Math.PI;
    while (dAng < -Math.PI) dAng += 2 * Math.PI;
    active.circleLastAng = ang;
    active.circleArc += Math.abs(dAng);
    active.circleSpeedSum += s.v;
    active.circleSteps += 1;

    if (active.circleArc >= Math.PI * 1.5) {
      const avgKmh = Math.round((active.circleSpeedSum / Math.max(1, active.circleSteps)) * 3.6);
      const passed = conesHit === 0 && !cargoMoved;
      const r: DrivingTestResult = {
        kind: 'circle',
        title: 'Kurvcirkel R 16 m',
        passed,
        headline: `${fmt1(active.maxAy_g)} g (${avgKmh} km/h snitt)`,
        detail: `Max ${fmt1(active.maxRoll_deg)}° krängning · β ${fmt1(active.maxBeta_deg)}°${active.wheelLift ? ' · hjullyft!' : ''}${cargoMoved ? ' · gods gled!' : ''}${conesHit > 0 ? ` · ${conesHit} koner` : ''}.`,
        metricValue: active.maxAy_g,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.5 }, completed: r };
    }
  }

  // ---- 4. 5-PORTARS SLALOM ----
  if (active.kind === 'slalom') {
    const side = s.frontZ >= -45.4 ? 1 : s.frontZ <= -46.6 ? -1 : 0;
    if (side !== 0 && side !== active.slalomLastSide) {
      active.slalomLastSide = side;
      active.slalomSwitches += 1;
    }
    if (s.frontX <= -98) {
      const avgKmh = Math.round((72 / Math.max(0.5, active.t)) * 3.6);
      const passed = active.slalomSwitches >= 2 && conesHit === 0 && !cargoMoved;
      const r: DrivingTestResult = {
        kind: 'slalom',
        title: '5-portars Slalom',
        passed,
        headline: passed ? `${fmt1(active.t)} s (${avgKmh} km/h)` : `Underkänd (${fmt1(active.t)} s)`,
        detail: passed
          ? `${active.slalomSwitches} sidbyten · max ${fmt1(active.maxRoll_deg)}° krängning · β ${fmt1(active.maxBeta_deg)}°.`
          : `${active.slalomSwitches < 2 ? 'för få slalomsvängar' : ''}${conesHit > 0 ? ` ${conesHit} koner fällda` : ''}${cargoMoved ? ' gods förskjöts' : ''}.`.trim(),
        metricValue: passed ? active.t : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
    if (s.frontZ > -34 || s.frontZ < -58) return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
  }

  // ---- 5. BACKFICKA B2 (PRECISIONSBACKNING) ----
  if (active.kind === 'reverse_dock') {
    if (rearX < -12 || Math.abs(rearZ + 16) > 9.5) {
      return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    }
    const hitStopBeam = rearX > 13.85;
    if ((rearX >= 10.4 && Math.abs(s.v) <= 0.06 && active.t > 1.2) || hitStopBeam) {
      const latErr = Math.abs(rearZ + 16);
      let hRad = s.rearHeadingRad ?? s.headingRad ?? 0;
      while (hRad > Math.PI) hRad -= 2 * Math.PI;
      while (hRad < -Math.PI) hRad += 2 * Math.PI;
      const angErrDeg = Math.abs((hRad * 180) / Math.PI);
      const passed = !hitStopBeam && latErr <= 0.45 && angErrDeg <= 7.0 && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (hitStopBeam) fails.push('backade in i stoppbalken');
      if (latErr > 0.45) fails.push(`sidofel ${Math.round(latErr * 100)} cm (krav ≤ 45 cm)`);
      if (angErrDeg > 7.0) fails.push(`sned vinkel ${fmt1(angErrDeg)}° (krav ≤ 7°)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'reverse_dock',
        title: 'Backficka B2',
        passed,
        headline: passed ? `GODKÄND på ${fmt1(active.t)} s` : `Underkänd (${fmt1(active.t)} s)`,
        detail: passed
          ? `Sidofel ±${Math.round(latErr * 100)} cm · vinkel ${fmt1(angErrDeg)}° · ${fmt1(13.5 - rearX)} m till stoppbalk.`
          : `${fails.join(', ')}.`,
        metricValue: passed ? active.t : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
  }

  // ---- 6. ISBROMS SPLIT-μ (ASYMMETRISK FRIKTION VÄNSTER/HÖGER) ----
  if (active.kind === 'split_mu') {
    active.splitMaxLatErr_m = Math.max(active.splitMaxLatErr_m, Math.abs(s.frontZ - SPLIT_MU_ZONE.centerZ));
    let hRad = s.headingRad ?? 0;
    while (hRad > Math.PI) hRad -= 2 * Math.PI;
    while (hRad < -Math.PI) hRad += 2 * Math.PI;
    active.splitMaxYawErr_deg = Math.max(active.splitMaxYawErr_deg, Math.abs((hRad * 180) / Math.PI));

    if (active.brakeStartX === null && s.brakeInput > 0.25) {
      active.brakeStartX = s.frontX;
      active.brakeStartZ = s.frontZ;
      active.brakeStartV = s.v;
    }
    if (active.brakeStartX !== null && s.v <= 0.08) {
      const dist = Math.hypot(s.frontX - active.brakeStartX, s.frontZ - (active.brakeStartZ ?? SPLIT_MU_ZONE.centerZ));
      const kmh = Math.round(active.brakeStartV * 3.6);
      const latOk = active.splitMaxLatErr_m <= 1.25;
      const yawOk = active.splitMaxYawErr_deg <= 12.0;
      const speedOk = active.brakeStartV >= 6.9;
      const startZoneOk = active.brakeStartX >= -57;
      const passed = dist > 1 && speedOk && startZoneOk && latOk && yawOk && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!speedOk) fails.push(`bromsade först vid ${kmh} km/h (krav ≥ 25 km/h)`);
      if (!startZoneOk) fails.push('bromsade mer än 35 m efter 0 m-linjen');
      if (!latOk) fails.push(`spåravvikelse ${fmt1(active.splitMaxLatErr_m)} m (krav ≤ 1,25 m)`);
      if (!yawOk) fails.push(`giravvikelse ${fmt1(active.splitMaxYawErr_deg)}° (krav ≤ 12°)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'split_mu',
        title: 'Isbroms Split-μ',
        passed,
        headline: passed ? `${fmt1(dist)} m från ${kmh} km/h` : `Underkänd (${fmt1(dist)} m)`,
        detail: passed
          ? `Spår ±${Math.round(active.splitMaxLatErr_m * 100)} cm · max gir ${fmt1(active.splitMaxYawErr_deg)}° · 0 koner.`
          : `${fails.join(', ')}.`,
        metricValue: passed ? dist : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
    if (s.frontX < -130 || Math.abs(s.frontZ - SPLIT_MU_ZONE.centerZ) > 8.5) {
      return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    }
  }

  // ---- 7. VATTENPLANING 6 mm (STÅENDE VATTENBASSÄNG z = +15,5 m) ----
  if (active.kind === 'hydroplane') {
    active.splitMaxLatErr_m = Math.max(active.splitMaxLatErr_m, Math.abs(s.frontZ - WATER_POOL_ZONE.centerZ));
    let hRad = s.headingRad ?? 0;
    while (hRad > Math.PI) hRad -= 2 * Math.PI;
    while (hRad < -Math.PI) hRad += 2 * Math.PI;
    active.splitMaxYawErr_deg = Math.max(active.splitMaxYawErr_deg, Math.abs((hRad * 180) / Math.PI));
    if (s.hydroplaning) active.didHydroplane = true;

    if (s.frontX <= WATER_POOL_ZONE.x0) {
      const kmh = Math.round(active.entryV * 3.6);
      const latOk = active.splitMaxLatErr_m <= 1.35;
      const yawOk = active.splitMaxYawErr_deg <= 14.0;
      const passed = latOk && yawOk && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!latOk) fails.push(`spåravvikelse ${fmt1(active.splitMaxLatErr_m)} m (krav ≤ 1,35 m)`);
      if (!yawOk) fails.push(`giravvikelse ${fmt1(active.splitMaxYawErr_deg)}° (krav ≤ 14°)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'hydroplane',
        title: 'Vattenplaning 6 mm',
        passed,
        headline: passed ? `GODKÄND i ${kmh} km/h` : `Underkänd (${kmh} km/h)`,
        detail: passed
          ? `Spår ±${Math.round(active.splitMaxLatErr_m * 100)} cm · max gir ${fmt1(active.splitMaxYawErr_deg)}°${active.didHydroplane ? ' · vattenplanade men höll kursen!' : ' · bibehållet väggrepp'}.`
          : `${fails.join(', ')}${active.didHydroplane ? ' · tappade greppet i vattenplaning' : ''}.`,
        metricValue: passed ? kmh : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
    if (Math.abs(s.frontZ - WATER_POOL_ZONE.centerZ) > 7.5) {
      return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    }
  }

  // ---- 8. 24 m RONDELL & SVEPPROV (INSKÄRNING & BAKUTSVÄNG VID (−64, +68)) ----
  if (active.kind === 'swept_turn') {
    const dist = Math.hypot(s.frontX - SWEPT_TURN_ZONE.cx, s.frontZ - SWEPT_TURN_ZONE.cz);
    if (dist < SWEPT_TURN_ZONE.rInner - 2.2 || dist > SWEPT_TURN_ZONE.rOuter + 2.8) {
      return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    }
    const ang = Math.atan2(s.frontZ - SWEPT_TURN_ZONE.cz, s.frontX - SWEPT_TURN_ZONE.cx);
    let dAng = ang - active.circleLastAng;
    while (dAng > Math.PI) dAng -= 2 * Math.PI;
    while (dAng < -Math.PI) dAng += 2 * Math.PI;
    active.circleLastAng = ang;
    active.circleArc += Math.abs(dAng);
    active.circleSpeedSum += s.v;
    active.circleSteps += 1;

    if (active.circleArc >= Math.PI * 1.5) {
      const avgKmh = Math.round((active.circleSpeedSum / Math.max(1, active.circleSteps)) * 3.6);
      const passed = conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} klippt${conesHit > 1 ? 'a' : ''} i rondellen`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'swept_turn',
        title: '24 m Rondell & Svepprov',
        passed,
        headline: passed ? `GODKÄND på ${fmt1(active.t)} s (${avgKmh} km/h)` : `Underkänd (${fmt1(active.t)} s)`,
        detail: passed
          ? `0 fällda koner · max ${fmt1(active.maxRoll_deg)}° krängning · ${fmt1(active.maxAy_g)} g.`
          : `${fails.join(', ')} · ta ut svängen mot ytterkanten med släp!`,
        metricValue: passed ? active.t : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.5 }, completed: r };
    }
  }

  // ---- 9. BACKPROV +8 % (80 m KLÄTTRING FRÅN STILLASTÅENDE LÄNGS z = −60 m) ----
  if (active.kind === 'hill_climb') {
    active.hillMaxSpeed_kmh = Math.max(active.hillMaxSpeed_kmh, Math.max(0, s.v) * 3.6);
    if (s.gradePct !== undefined) active.hillMinGradePct = Math.min(active.hillMinGradePct, s.gradePct);

    if (s.v < -0.35) {
      const r: DrivingTestResult = {
        kind: 'hill_climb',
        title: 'Backprov +8 % (80 m)',
        passed: false,
        headline: 'Rullade bakåt i backen',
        detail: `Fästet eller växelvalet räckte inte i motlutet (${fmt1(active.t)} s) – använd låg växel i gröna fältet och ev. G diffspärr!`,
        metricValue: 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 2.5 }, completed: r };
    }

    if (s.frontX <= HILL_CLIMB_ZONE.finishX) {
      const gradeOk = active.hillMinGradePct >= 6;
      const passed = gradeOk && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!gradeOk) fails.push(`backlutning under +6 % (minst +${Math.round(active.hillMinGradePct)} %)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'hill_climb',
        title: 'Backprov +8 % (80 m)',
        passed,
        headline: passed ? `GODKÄND på ${fmt1(active.t)} s (toppfart ${Math.round(active.hillMaxSpeed_kmh)} km/h)` : `Underkänd (${fmt1(active.t)} s)`,
        detail: passed
          ? `80 m klättring i +${Math.round(active.hillMinGradePct)} % motlut · 0 koner · godset stilla.`
          : `${fails.join(', ')}.`,
        metricValue: passed ? active.t : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.5 }, completed: r };
    }

    if (Math.abs(s.frontZ - HILL_CLIMB_ZONE.centerZ) > 8.5) {
      return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    }
  }

  // ---- 10. PUNKTERINGSPROV 70 km/h (80 m KORRIDOR VID z = +96 m, FR SMÄLLER VID 0 m-LINJEN) ----
  if (active.kind === 'blowout_test') {
    const latErr = Math.abs(s.frontZ - BLOWOUT_ZONE.centerZ);
    active.splitMaxLatErr_m = Math.max(active.splitMaxLatErr_m, latErr);
    let yawRad = s.headingRad ?? 0;
    while (yawRad > Math.PI) yawRad -= 2 * Math.PI;
    while (yawRad < -Math.PI) yawRad += 2 * Math.PI;
    active.splitMaxYawErr_deg = Math.max(active.splitMaxYawErr_deg, (Math.abs(yawRad) * 180) / Math.PI);

    if (latErr > 9.5) {
      const kmh = Math.round(active.entryV * 3.6);
      const r: DrivingTestResult = {
        kind: 'blowout_test',
        title: 'Punkteringsprov 70 km/h',
        passed: false,
        headline: `Körde av banan (${kmh} km/h)`,
        detail: `Sladdade ut ${fmt1(active.splitMaxLatErr_m)} m från spårmitten efter FR-punktering – styr bestämt emot åt vänster och undvik panikbroms!`,
        metricValue: 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }

    const reachedGoal = s.frontX <= BLOWOUT_ZONE.finishX;
    const safeStop = s.v <= 0.25 && s.frontX <= BLOWOUT_ZONE.startX - 25;
    if (reachedGoal || safeStop) {
      const kmh = Math.round(active.entryV * 3.6);
      const laneOk = active.splitMaxLatErr_m <= BLOWOUT_ZONE.corridorHalfWidth_m;
      const passed = laneOk && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!laneOk) fails.push(`spåravvikelse ${fmt1(active.splitMaxLatErr_m)} m (> ${fmt1(BLOWOUT_ZONE.corridorHalfWidth_m)} m)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'blowout_test',
        title: 'Punkteringsprov 70 km/h',
        passed,
        headline: passed ? `GODKÄND i ${kmh} km/h` : `Underkänd (${kmh} km/h)`,
        detail: passed
          ? `Höll korridoren trots FR-punktering (max ${fmt1(active.splitMaxLatErr_m)} m sidfel · ${fmt1(active.splitMaxYawErr_deg)}° gir · 0 koner${safeStop ? ' · kontrollerat stopp' : ''}).`
          : `${fails.join(', ')} · max ${fmt1(active.splitMaxYawErr_deg)}° giravvikelse.`,
        metricValue: passed ? kmh : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.5 }, completed: r };
    }
  }

  // ---- 11. HALLANDSÅSEN −8 % (200 m UTFÖRSBACKE, BROMSVÄRME, VEB+ & LUFTTRYCK) ----
  if (active.kind === 'downhill_fade') {
    const latErr = Math.abs(s.frontZ - DOWNHILL_FADE_ZONE.centerZ);
    active.splitMaxLatErr_m = Math.max(active.splitMaxLatErr_m, latErr);
    let yawRad = s.headingRad ?? 0;
    while (yawRad > Math.PI) yawRad -= 2 * Math.PI;
    while (yawRad < -Math.PI) yawRad += 2 * Math.PI;
    active.splitMaxYawErr_deg = Math.max(active.splitMaxYawErr_deg, (Math.abs(yawRad) * 180) / Math.PI);
    active.peakBrakeTemp_C = Math.max(active.peakBrakeTemp_C, s.brakeTemp_C, s.trailerBrakeTemp_C ?? 0);
    if (s.airPressure_bar !== undefined) active.minAirPressure_bar = Math.min(active.minAirPressure_bar, s.airPressure_bar);
    if (s.springBrakeActive) active.springBrakeTripped = true;
    active.downhillMaxSpeed_kmh = Math.max(active.downhillMaxSpeed_kmh, Math.max(0, s.v) * 3.6);
    if (s.gradePct !== undefined) active.downhillMaxGradePct = Math.max(active.downhillMaxGradePct, s.gradePct);

    if (latErr > 9.5 || s.frontX < DOWNHILL_FADE_ZONE.stopMaxX) {
      const overshoot = s.frontX < DOWNHILL_FADE_ZONE.stopMaxX;
      const r: DrivingTestResult = {
        kind: 'downhill_fade',
        title: 'Hallandsåsen −8 % (200 m)',
        passed: false,
        headline: overshoot ? 'Missade stoppzonen i botten av backen' : 'Körde av banan i utförsbacken',
        detail: overshoot
          ? `Farten räckte förbi stoppzonen (toppfart ${Math.round(active.downhillMaxSpeed_kmh)} km/h · max ${Math.round(active.peakBrakeTemp_C)} °C) – växla ned i god tid och håll VEB+ motorbroms (B)!`
          : `Spåravvikelse ${fmt1(active.splitMaxLatErr_m)} m (max ${Math.round(active.peakBrakeTemp_C)} °C).`,
        metricValue: 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }

    if (s.frontX <= DOWNHILL_FADE_ZONE.finishX && Math.abs(s.v) <= 0.25) {
      const gradeOk = active.downhillMaxGradePct <= -6;
      const tempOk = active.peakBrakeTemp_C < DOWNHILL_FADE_ZONE.maxBrakeTemp_C;
      const airOk = !active.springBrakeTripped && active.minAirPressure_bar >= DOWNHILL_FADE_ZONE.minAirPressure_bar;
      const speedOk = active.downhillMaxSpeed_kmh <= DOWNHILL_FADE_ZONE.maxSpeed_kmh;
      const laneOk = active.splitMaxLatErr_m <= DOWNHILL_FADE_ZONE.corridorHalfWidth_m;
      const passed = gradeOk && tempOk && airOk && speedOk && laneOk && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!gradeOk) fails.push(`nedförslutning svagare än −6 % (högst ${Math.round(active.downhillMaxGradePct)} %)`);
      if (!tempOk) fails.push(`bromsfading ${Math.round(active.peakBrakeTemp_C)} °C (krav < ${DOWNHILL_FADE_ZONE.maxBrakeTemp_C} °C)`);
      if (!airOk) fails.push(active.springBrakeTripped ? 'fjäderbroms löste ut (lufttrycksfall)' : `lågt lufttryck ${fmt1(active.minAirPressure_bar)} bar (krav ≥ 5,0 bar)`);
      if (!speedOk) fails.push(`skenade till ${Math.round(active.downhillMaxSpeed_kmh)} km/h (krav ≤ ${DOWNHILL_FADE_ZONE.maxSpeed_kmh} km/h)`);
      if (!laneOk) fails.push(`spåravvikelse ${fmt1(active.splitMaxLatErr_m)} m (krav ≤ ${fmt1(DOWNHILL_FADE_ZONE.corridorHalfWidth_m)} m)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'downhill_fade',
        title: 'Hallandsåsen −8 % (200 m)',
        passed,
        headline: passed
          ? `GODKÄND · max ${Math.round(active.peakBrakeTemp_C)} °C (${fmt1(active.t)} s)`
          : `Underkänd (max ${Math.round(active.peakBrakeTemp_C)} °C)`,
        detail: passed
          ? `Kontrollerad utförskörning i ${Math.round(active.downhillMaxGradePct)} % · min lufttryck ${fmt1(active.minAirPressure_bar)} bar · toppfart ${Math.round(active.downhillMaxSpeed_kmh)} km/h · 0 koner.`
          : `${fails.join(', ')}.`,
        metricValue: passed ? active.peakBrakeTemp_C : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.5 }, completed: r };
    }
  }

  // ---- 12. SLÄPBACKNING KAJPORT B / SLÄPFICKA B3 (z = −31 m, x = +2..+18 m) ----
  if (active.kind === 'trailer_dock') {
    if (s.hasTrailer) active.hadTrailer = true;
    const art = Math.max(Math.abs(s.articulationDeg ?? 0), Math.abs(s.turntableArticulationDeg ?? 0));
    active.maxArticulation_deg = Math.max(active.maxArticulation_deg, art);
    if (rearX < -18 || Math.abs(rearZ - TRAILER_DOCK_ZONE.centerZ) > 12.5) {
      return { state: { active: null, lastResult: prev.lastResult, cooldown: 1.5 }, completed: null };
    }
    const jackknifed = art > TRAILER_DOCK_ZONE.maxArticulation_deg;
    const hitStopBeam = rearX > TRAILER_DOCK_ZONE.stopBeamX;
    if (jackknifed) {
      const r: DrivingTestResult = {
        kind: 'trailer_dock',
        title: 'Släpbackning Kajport B',
        passed: false,
        headline: 'Fällkniv under släpbackning',
        detail: `Ledvinkeln nådde ${fmt1(active.maxArticulation_deg)}° (krav ≤ ${Math.round(TRAILER_DOCK_ZONE.maxArticulation_deg)}°) – ta fram ett par meter och räta upp ekipaget i tid.`,
        metricValue: 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.0 }, completed: r };
    }
    if ((rearX >= TRAILER_DOCK_ZONE.targetMinX && Math.abs(s.v) <= 0.06 && active.t > 1.2) || hitStopBeam) {
      const latErr = Math.abs(rearZ - TRAILER_DOCK_ZONE.centerZ);
      let hRad = s.rearHeadingRad ?? s.headingRad ?? 0;
      while (hRad > Math.PI) hRad -= 2 * Math.PI;
      while (hRad < -Math.PI) hRad += 2 * Math.PI;
      const angErrDeg = Math.abs((hRad * 180) / Math.PI);
      const trailerOk = active.hadTrailer;
      const latOk = latErr <= TRAILER_DOCK_ZONE.maxLatErr_m;
      const angOk = angErrDeg <= TRAILER_DOCK_ZONE.maxAngleErr_deg;
      const artOk = active.maxArticulation_deg <= TRAILER_DOCK_ZONE.maxArticulation_deg;
      const passed = trailerOk && !hitStopBeam && latOk && angOk && artOk && conesHit === 0 && !cargoMoved;
      const fails: string[] = [];
      if (!trailerOk) fails.push('inget släp tillkopplat (koppla kärra eller fullsläp)');
      if (hitStopBeam) fails.push('backade in i stoppbalken');
      if (!latOk) fails.push(`sidofel ${Math.round(latErr * 100)} cm (krav ≤ ${Math.round(TRAILER_DOCK_ZONE.maxLatErr_m * 100)} cm)`);
      if (!angOk) fails.push(`sned släpvinkel ${fmt1(angErrDeg)}° (krav ≤ ${fmt1(TRAILER_DOCK_ZONE.maxAngleErr_deg)}°)`);
      if (conesHit > 0) fails.push(`${conesHit} kon${conesHit > 1 ? 'er' : ''} fälld${conesHit > 1 ? 'a' : ''}`);
      if (cargoMoved) fails.push('osäkrat gods förskjöts');
      const r: DrivingTestResult = {
        kind: 'trailer_dock',
        title: 'Släpbackning Kajport B',
        passed,
        headline: passed ? `GODKÄND på ${fmt1(active.t)} s` : `Underkänd (${fmt1(active.t)} s)`,
        detail: passed
          ? `Sidofel ±${Math.round(latErr * 100)} cm · släpvinkel ${fmt1(angErrDeg)}° · max ledvinkel ${fmt1(active.maxArticulation_deg)}° · ${fmt1(TRAILER_DOCK_ZONE.stopX - rearX)} m till stoppbalk.`
          : `${fails.join(', ')}.`,
        metricValue: passed ? active.t : 0,
        maxRoll_deg: active.maxRoll_deg,
        maxAy_g: active.maxAy_g,
        maxBeta_deg: active.maxBeta_deg,
        conesHit,
        cargoMoved,
        wheelLift: active.wheelLift,
      };
      return { state: { active: null, lastResult: r, cooldown: 3.5 }, completed: r };
    }
  }

  return {
    state: { active, lastResult: prev.lastResult, cooldown },
    completed: null,
    ...(triggerBlowout ? { triggerBlowout } : {}),
  };
}
