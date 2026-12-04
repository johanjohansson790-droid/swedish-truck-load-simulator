/**
 * Uppdrag och poäng. Ren logik utan grafik: samma fysikmotor och regelverk som resten av appen avgör
 * om ett uppdrag är klarat. Spelreglerna gör aldrig fysiken mildare, och en laglighet som inte kan
 * fastställas ger aldrig godkänt eller poäng.
 */
import type { Analysis } from '../analysis';
import { cargoSpaceOf, makePallet, type RoadClass, type Scenario } from '../cargo/scenario';
import type { CargoItem, CargoKind } from '../cargo/types';
import type { CheckStatus } from '../regulations/evaluate';
import type { EkipageAnalysis, HctCombinationAnalysis, HctEquipmentPremises, LoadableTrailerId } from '../trailerUnit';
import type { UnloadPlan } from '../unloading';
import { overallStatus, tightest } from '../ui/components/limits';
import type { VehicleProfile } from '../vehicles/types';
import { lashedIds, lashingPlan, type LashingPlan } from '../physics/lashing';
import type { HctPresetId } from '../physics/multiArticulation';
import { ROAD, startability, type RoadSurface } from '../physics/road';
import { barrierLabel, DIRS, frictionOption, securingAnalysis, type BodyStrength, type Dir, type SecuringResult } from '../physics/securing';
import type { TrafficDensity } from '../physics/traffic';
import type { TrailerPresetId } from '../physics/trailer';
import type { PointLoad } from '../physics/types';
import { kgToN } from '../physics/units';
import type { WindPresetId } from '../physics/wind';
import { openSides, SIDE_NAME, unloadSequence, type AccessSide } from './access';
import type { TrackId } from './drivingTests';
import type { RouteId } from './route';

export type Difficulty = 'Lätt' | 'Medel' | 'Svår';

export interface CargoSpec {
  kind: CargoKind;
  mass: number;
  count: number;
  /** Lossningsstopp (1 = lossas först), null = följer med hela rundan */
  stop?: number | null;
  name?: string;
  /** Valfri kollihöjd [m] och tyngdpunktshöjd [m] (t.ex. för höga, tippkänsliga kollin) */
  height?: number;
  cogHeight?: number;
  /** Fyllnadsgrad (0–1) för vätsketankar/IBC (null = fast last) */
  liquidFill?: number | null;
  /** Klosshöjd [mm] för rullande gods (0 = oklossad, null = okänd) */
  wedgeHeight_mm?: number | null;
  /** Vaggvinkel [°] för stålvagga under rullande gods (t.ex. 39°) */
  cradleAngle_deg?: number | null;
}

/**
 * Uppdragets förutsättningar för lastsäkring. Det är SPELPREMISSER som anges i följesedeln (t.ex. att skåpet är
 * certifierat), inte uppgifter om det verkliga fordonet.
 */
export interface SecuringPremise {
  /** Friktion enligt TSFS 2017:25 bilaga 1 (id i FRICTION_TABLE) */
  frictionId: string;
  /** Karossens hållfasthet enligt EN 12642 */
  body: BodyStrength;
  /** Bandens förspänning STF [daN] */
  stf_daN: number;
  /** Valfri direktsurrning (diagonalsurrning EN 12195-1) med märkt LC [daN] */
  directLc_daN?: number;
  /** Högsta antal surrningsband totalt */
  maxStraps: number;
}

export interface Mission {
  id: string;
  title: string;
  difficulty: Difficulty;
  /** Kort uppdragsbeskrivning (följesedel) */
  briefing: string;
  /** En mening till uppdragskortet i menyn (annars visas följesedeln) */
  summary?: string;
  /** Väglag i uppdraget (spelpremiss; styr grepp, väder och körningen till vågen) */
  road?: RoadSurface;
  /** Vertikal stödlast på dragkopplingen från påkopplat typsläp [kg] (spelpremiss, anges i följesedeln) */
  couplingLoad_kg?: number;
  /** Kopplingspunktens längsläge bakom framaxeln A1 [m] (spelpremiss när profilen saknar uppmätt position_mm) */
  couplingPos_m?: number;
  /** Förvalt typsläp i 3D-provkörningen för detta uppdrag */
  defaultTrailer?: TrailerPresetId;
  /** Lastbart typsläp vid Kajport B (ekipagelastning bil + släp) */
  trailerId?: LoadableTrailerId;
  /** Gods som ska lastas på det tillkopplade släpet (Kajport B) */
  trailerCargo?: CargoSpec[];
  /** Vändskive- eller HCT-fordonståg (semi136, nordic27, bdouble32, adouble34) */
  hctPresetId?: HctPresetId;
  /** Gods per lastbar HCT-enhet (t.ex. { S1: [...], S2: [...] }) */
  hctUnitCargo?: Record<string, CargoSpec[]>;
  /**
   * Uttalade spelpremisser för utrustningskrav i TSFS 2025:17 (ESC, EBS, koppling m.m.).
   * Ska alltid framgå av följesedeln (`briefing`), aldrig hitta på fordonsdata.
   */
  hctPremises?: HctEquipmentPremises;
  /** Starta direkt i ruttläget när provkörning öppnas */
  defaultRoute?: boolean;
  /** Vald svensk rutt för detta uppdrag (standard 'kaj_till_kund') */
  routeId?: RouteId;
  /** Förvald AI-trafiktäthet i ruttläget */
  trafficDensity?: TrafficDensity;
  /** Förvald sidvind i 3D-provkörningen för detta uppdrag */
  defaultWind?: WindPresetId;
  /** Förvald provbana vid start av 3D-provkörning för detta uppdrag */
  defaultTrack?: TrackId;
  /** Tips som visas i uppdragsrutan */
  tip: string;
  vehicleId: string;
  roadClass: RoadClass;
  lifted: string[];
  /** Får spelaren lyfta/sänka stödaxeln? */
  liftLocked: boolean;
  cargo: CargoSpec[];
  goals: {
    /** Allt gods måste lastas */
    allLoaded?: boolean;
    /** Minsta lastvikt [kg] (spelaren väljer vilka kollin) */
    minPayload_kg?: number;
    /** Minsta relativa marginal till närmaste axel-/boggi-/bruttogräns (t.ex. 0,03 = 3 %) */
    minMargin?: number;
    /** Varje stopps gods ska kunna lossas utan att annat gods flyttas, och lasten vara laglig efter varje stopp */
    unloadOrder?: boolean;
    /** Bilen ska kunna starta i en uppförsbacke med lutningen pct [%] på väglaget */
    startGrade?: { pct: number; surface: RoadSurface };
    /** Största tillåtna sidoförskjutning av ekipagets tyngdpunkt |y_G| [mm] (symmetrisk lastning för kurvstabilitet) */
    maxLateralCog_mm?: number;
    /** Alla kollin på tillkopplat släp ska lastas och klara släpets + fordonstågets gränser */
    requireTrailerLoaded?: boolean;
    /** Alla kollin i HCT-/semitrailer-enheterna ska lastas och klara 4 kap. 12–13, 17–17 f §§ & TSFS 2025:17 */
    requireHctLoaded?: boolean;
  };
  /** Lasten ska säkras enligt TSFS 2017:25 med dessa förutsättningar */
  securing?: SecuringPremise;
  /** Var godset lossas vid varje stopp (öppning). Saknas = bakifrån. Lastning sker alltid bakifrån vid kajen. */
  unloadAt?: Record<number, AccessSide[]>;
  /** Godset står blandat på kajen (följesedelns rader varvas) */
  mixed?: boolean;
  /** Referenstid [s] och referensantal drag för full tids- och dragpoäng */
  parSeconds: number;
  parMoves: number;
}

/** Extra punktlaster ur uppdragets spelpremisser (t.ex. vertikal stödlast på dragkopplingen). */
export function missionExtraLoads(m: Mission, v: VehicleProfile): PointLoad[] {
  if (!m.couplingLoad_kg || m.couplingLoad_kg <= 0) return [];
  const posM = m.couplingPos_m ?? (v.coupling?.position_mm != null ? v.coupling.position_mm / 1000 : null);
  if (posM == null || !Number.isFinite(posM) || posM <= 0) return [];
  return [{ id: '__coupling_S', forceN: kgToN(m.couplingLoad_kg), x: posM, y: 0, z: 0.8 }];
}

function specsToItems(specs: CargoSpec[], idPrefix: string, mixed?: boolean): CargoItem[] {
  const rows: CargoItem[][] = specs.map((c, ci) =>
    Array.from({ length: c.count }, (_, k) => {
      const p = makePallet(c.kind, c.mass, 0, 0, c.name ? `${c.name} ${k + 1}` : '');
      return {
        ...p,
        height: c.height ?? p.height,
        cogHeight: c.cogHeight ?? (c.height !== undefined ? c.height / 2 : p.cogHeight),
        liquidFill: c.liquidFill !== undefined ? c.liquidFill : p.liquidFill,
        ...(c.wedgeHeight_mm !== undefined ? { wedgeHeight_mm: c.wedgeHeight_mm } : {}),
        ...(c.cradleAngle_deg !== undefined ? { cradleAngle_deg: c.cradleAngle_deg } : {}),
        id: `${ci}:${k}`,
        loaded: false,
        stop: c.stop ?? null,
      };
    }),
  );
  // Blandat på kajen: varva följesedelns rader (1:a från varje rad, sedan 2:a ...)
  const order: CargoItem[] = [];
  if (mixed) {
    const max = Math.max(0, ...rows.map((r) => r.length));
    for (let k = 0; k < max; k++) for (const r of rows) if (r[k]) order.push(r[k]!);
  } else order.push(...rows.flat());
  return order.map((it, i) => ({ ...it, id: `${idPrefix}-${i + 1}`, name: it.name || `Pall ${i + 1}` }));
}

/** Gods i följesedelsform → kollin på kajen (deterministiska id:n). */
export function missionItems(m: Mission): CargoItem[] {
  return specsToItems(m.cargo, m.id, m.mixed);
}

/** Släpgods i följesedelsform → kollin för tillkopplat typsläp vid Kajport B. */
export function missionTrailerItems(m: Mission): CargoItem[] {
  if (!m.trailerCargo?.length) return [];
  return specsToItems(m.trailerCargo, `${m.id}-tr`, m.mixed);
}

export function missionHctUnitItems(m: Mission): Record<string, CargoItem[]> {
  if (!m.hctUnitCargo) return {};
  const out: Record<string, CargoItem[]> = {};
  for (const [unitId, specs] of Object.entries(m.hctUnitCargo)) {
    out[unitId] = specsToItems(specs, `${m.id}-${unitId}`, m.mixed);
  }
  return out;
}

export function missionScenario(m: Mission): Scenario {
  return {
    schemaVersion: 1,
    id: `mission-${m.id}`,
    name: m.title,
    vehicleId: m.vehicleId,
    roadClass: m.roadClass,
    liftedAxles: [...m.lifted],
    items: missionItems(m),
    ...(m.trailerId ? { trailerId: m.trailerId, trailerItems: missionTrailerItems(m) } : {}),
    ...(m.hctPresetId ? { hctPresetId: m.hctPresetId, hctUnitItems: missionHctUnitItems(m) } : {}),
    notes: m.briefing,
    updatedAt: new Date(0).toISOString(),
  };
}

export const MISSIONS: Mission[] = [
  {
    id: 'm1',
    title: 'Första lasset',
    difficulty: 'Lätt',
    briefing: '8 EUR-pallar à 600 kg till grossisten. Lasta allt utan överlast.',
    tip: 'Dra pallarna från kajen upp på flaket. Siffrorna vid hjulen visar axeltrycket.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 600, count: 8 }],
    goals: { allLoaded: true },
    parSeconds: 90,
    parMoves: 8,
  },
  {
    id: 'm2',
    title: 'Stödaxeln uppe',
    difficulty: 'Lätt',
    briefing: '6 EUR-pallar à 500 kg. Kunden vill att stödaxeln är upplyft hela vägen.',
    tip: 'Med stödaxeln uppe bär drivaxeln allt bakåt. Lägg lasten långt fram.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: ['A3'],
    liftLocked: true,
    cargo: [{ kind: 'EUR', mass: 500, count: 6 }],
    goals: { allLoaded: true },
    parSeconds: 90,
    parMoves: 6,
  },
  {
    id: 'm3',
    title: 'Tungt och lätt',
    difficulty: 'Medel',
    briefing: '6 tunga pallar à 1 100 kg och 8 lätta à 300 kg. Minst 8 % marginal till varje gräns.',
    tip: 'Hur tunga pallar placeras avgör fördelningen mellan framaxel och boggi.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1100, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 300, count: 8, name: 'Lätt' },
    ],
    goals: { allLoaded: true, minMargin: 0.08 },
    parSeconds: 180,
    parMoves: 14,
  },
  {
    id: 'm4',
    title: 'Två stopp',
    difficulty: 'Medel',
    briefing: '6 pallar till stopp 1 och 6 till stopp 2, à 800 kg. Båda kunderna har lastkaj – allt lossas bakifrån.',
    tip: 'Gods till stopp 1 måste kunna tas ut bakifrån utan att något annat flyttas. När det är lossat flyttas tyngdpunkten framåt – håll koll på framaxeln.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 800, count: 6, stop: 1, name: 'Stopp 1' },
      { kind: 'EUR', mass: 800, count: 6, stop: 2, name: 'Stopp 2' },
    ],
    goals: { allLoaded: true, unloadOrder: true },
    unloadAt: { 1: ['rear'], 2: ['rear'] },
    parSeconds: 240,
    parMoves: 12,
  },
  {
    id: 'm7',
    title: 'Kund utan kaj',
    difficulty: 'Medel',
    briefing:
      '6 pallar à 700 kg till en byggfirma utan lastkaj (stopp 1) – de lossas med truck genom den öppningsbara vänstersidan. ' +
      '6 pallar à 700 kg till terminalen (stopp 2), lossas bakifrån. Godset står blandat på kajen.',
    summary: 'Stopp 1 lossas med truck från vänstersidan, stopp 2 bakifrån. Godset står blandat på kajen.',
    tip: 'CMO123 har öppningsbar vänstersida (registeruppgift). Trucken når bara pallar som har fri väg från vänster sida.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 700, count: 6, stop: 1, name: 'Bygg' },
      { kind: 'EUR', mass: 700, count: 6, stop: 2, name: 'Terminal' },
    ],
    goals: { allLoaded: true, unloadOrder: true },
    unloadAt: { 1: ['left'], 2: ['rear'] },
    mixed: true,
    parSeconds: 240,
    parMoves: 12,
  },
  {
    id: 'm8',
    title: 'Säkrad last',
    difficulty: 'Medel',
    briefing:
      '6 EUR-pallar à 600 kg till en butik. Lasten ska säkras enligt Transportstyrelsens föreskrifter med högst 6 spännband. ' +
      'Förutsättningar: skåpet är certifierat enligt EN 12642 kod L, banden har STF 500 daN och friktionen är 0,2 (inget intyg).',
    summary: '6 pallar ska säkras enligt Transportstyrelsens föreskrifter med högst 6 spännband.',
    tip: 'Förstängning mot framstam och väggar kostar inga band. Säkringsfliken (D) och tangent L visar vad som saknas.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 600, count: 6 }],
    goals: { allLoaded: true },
    securing: { frictionId: 'none', body: 'L', stf_daN: 500, maxStraps: 6 },
    parSeconds: 150,
    parMoves: 6,
  },
  {
    id: 'm9',
    title: 'Vinterbacken',
    difficulty: 'Svår',
    briefing:
      '6 EUR-pallar à 700 kg. Gården är täckt av packad snö och utfarten är en 14 % uppförsbacke. ' +
      'Lasta så att bilen kan starta i backen – utan överlast.',
    summary: 'Packad snö och en 14 % uppförsbacke vid utfarten. Bilen måste kunna starta – utan överlast.',
    tip: 'Greppet beror på hur mycket last drivaxeln bär. Dynamikfliken visar startförmågan.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    road: 'snow',
    cargo: [{ kind: 'EUR', mass: 700, count: 6 }],
    goals: { allLoaded: true, startGrade: { pct: 14, surface: 'snow' } },
    parSeconds: 180,
    parMoves: 7,
  },
  {
    id: 'm5',
    title: 'Fullt flak',
    difficulty: 'Svår',
    briefing: '18 EUR-pallar – 6 tunga à 1 200 kg och 12 lätta à 400 kg. Skåpet blir fullt och godset står blandat på kajen. Lasta allt utan överlast.',
    tip: 'När flaket är fullt kan lasten inte flyttas – bara ordningen avgör. Var hamnar de tunga pallarna?',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1200, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 400, count: 12, name: 'Lätt' },
    ],
    goals: { allLoaded: true },
    mixed: true,
    parSeconds: 240,
    parMoves: 18,
  },
  {
    id: 'm6',
    title: 'Bärighetsklass 2',
    difficulty: 'Svår',
    briefing: 'Vägen är BK2. Lasta minst 8 000 kg av godset på kajen utan överlast – resten får stå kvar.',
    tip: 'BK2 har lägre gränser för axlar, boggi och bruttovikt. Välj pallar och placering med omsorg.',
    vehicleId: 'CMO123',
    roadClass: 'BK2',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 900, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 450, count: 8, name: 'Lätt' },
    ],
    goals: { minPayload_kg: 8000 },
    parSeconds: 240,
    parMoves: 12,
  },
  {
    id: 'm10',
    title: 'Höga maskinpallar',
    difficulty: 'Svår',
    briefing:
      '6 höga maskinpallar à 600 kg (höjd 1,9 m, tyngdpunkt 0,95 m) på friktionsmatta (μ 0,6). ' +
      'Friktionen räcker mot glidning bakåt och i sidled, men hindrar inte att högt gods tippar. ' +
      'Lasta och säkra allt utan spännband genom förstängning mot framstam och sidoväggar (EN 12642 kod L).',
    summary: '6 höga, tippkänsliga maskinpallar (1,9 m) på friktionsmatta som måste förstängas utan spännband.',
    tip: 'Friktionsmatta (μ 0,6) hindrar inte tippning i sidled (0,6 g enligt TSFS 8 §). Fyll bredden (≤ 15 cm fritt) och ställ godset direkt mot framstammen.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 600, count: 6, height: 1.9, cogHeight: 0.95, name: 'Maskin' }],
    goals: { allLoaded: true },
    securing: { frictionId: 'rubber', body: 'L', stf_daN: 500, maxStraps: 0 },
    parSeconds: 160,
    parMoves: 6,
  },
  {
    id: 'm11',
    title: 'Framaxelfällan',
    difficulty: 'Svår',
    briefing:
      'Två kunder med kaj: 6 tunga pallar à 1 300 kg till slutkunden (stopp 2) och 6 pallar à 800 kg till första kunden (stopp 1). ' +
      'Se upp för framaxelfällan: gods bakom boggin avlastar framaxeln vid avgång – när stopp 1 lossas kan A1 slå i sin tekniska gräns 9 000 kg!',
    summary: 'Två stopp (6 × 1 300 kg + 6 × 800 kg) där framaxeln riskerar överlast när bakre stoppet lossats.',
    tip: 'Ställer du de tunga pallarna ända fram mot framstammen ser A1 laglig ut vid avgång tack vare motvikten bakom boggin, men går över 9 t efter stopp 1. Lämna ett avstånd framåt och kolla Lossningsfliken (D).',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1300, count: 6, stop: 2, name: 'Stopp 2' },
      { kind: 'EUR', mass: 800, count: 6, stop: 1, name: 'Stopp 1' },
    ],
    goals: { allLoaded: true, unloadOrder: true },
    parSeconds: 220,
    parMoves: 12,
  },
  {
    id: 'm12',
    title: 'Snedlast & kurvstabilitet',
    difficulty: 'Medel',
    briefing:
      '12 pallar blandat på kajen: 6 tunga, höga maskinpallar à 1 100 kg (1,6 m) och 6 lätta kartongpallar à 350 kg. ' +
      'Lasta allt utan överlast och håll fordonets tyngdpunkt centrerad i sidled (högst 30 mm från mittlinjen) så att bilen inte får farlig snedlutning i kurvor.',
    summary: '6 tunga höga pallar + 6 lätta blandat på kajen – lasta symmetriskt i bredd för jämn kurvstabilitet.',
    tip: 'Ställ de tunga pallarna i jämna rader om tre (eller spegelvänt vänster/höger). Sidoförskjuten last sänker kurvans tippgräns rejält – provkör gärna älgtestet (P) efteråt!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1100, count: 6, height: 1.6, cogHeight: 0.8, name: 'Tung' },
      { kind: 'EUR', mass: 350, count: 6, height: 1.2, cogHeight: 0.6, name: 'Lätt' },
    ],
    goals: { allLoaded: true, maxLateralCog_mm: 30 },
    mixed: true,
    parSeconds: 210,
    parMoves: 12,
  },
  {
    id: 'm13',
    title: 'Halvfulla vätsketankar',
    difficulty: 'Svår',
    briefing:
      '4 delvis fyllda IBC-tankar (60 % vätska, 660 kg/st, 1 200×1 000 mm) och 6 tunga maskinpallar à 900 kg står blandat på kajen. ' +
      'Lasta allt utan överlast och håll tyngdpunkten centrerad i sidled (högst 30 mm) – skvalpande vätska förstärker krängningen kraftigt vid undanmanöver!',
    summary: '4 halvfulla 1 000 l IBC-tankar + 6 tunga pallar – centrera lasten och känn vätskeskvalpet i älgtestet.',
    tip: 'IBC-tankar är 1 000 mm breda (2 i bredd, inte 3!). Placera tankarna parvis symmetriskt och de 6 EUR-pallarna i jämna rader om 3. Provkör (P) + X-genomsikt på älgtestet för att se den blå vätskan skvalpa!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'IBC', mass: 660, count: 4, liquidFill: 0.6, name: 'IBC-tank' },
      { kind: 'EUR', mass: 900, count: 6, name: 'Maskinpall' },
    ],
    goals: { allLoaded: true, maxLateralCog_mm: 30 },
    mixed: true,
    parSeconds: 200,
    parMoves: 10,
  },
  {
    id: 'm14',
    title: 'Skåp med kärra – stödlastfällan',
    difficulty: 'Svår',
    briefing:
      'En 2-axlig 12 t skåpkärra (typsläp) kopplas bakom. Förutsättning: kopplingspunkten ligger 8,6 m bakom framaxeln med 1 000 kg vertikal stödlast på kroken. ' +
      'På kajen står 12 EUR-pallar blandat: 6 tunga à 1 100 kg och 6 lätta à 700 kg. ' +
      'Lasta allt med minst 4 % marginal till varje gräns – se upp för stödlastens hävstång som trycker ned boggin och avlastar framaxeln!',
    summary: '12 pallar + 1 000 kg stödlast från 12 t skåpkärra på kroken – balansera hävstången och provkör ledat ekipage.',
    tip: '1 000 kg längst bak på dragkroken ökar boggitrycket med över 1 550 kg och lyfter framaxeln! Ställ de 6 tunga pallarna längst fram för att motverka stödlasten, och provkör sedan (P) med kärran bakom!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    couplingLoad_kg: 1000,
    couplingPos_m: 8.6,
    defaultTrailer: 'box12',
    cargo: [
      { kind: 'EUR', mass: 1100, count: 6, name: 'Tung' },
      { kind: 'EUR', mass: 700, count: 6, name: 'Lätt' },
    ],
    goals: { allLoaded: true, minMargin: 0.04 },
    mixed: true,
    parSeconds: 210,
    parMoves: 12,
  },
  {
    id: 'm15',
    title: 'Stormbron & höga skåp',
    difficulty: 'Svår',
    road: 'wet',
    defaultWind: 'storm',
    briefing:
      'Stormvarning på högbron (21 m/s sidvind i byarna och våt vägbana)! På kajen står 6 höga elskåp à 500 kg (höjd 2,0 m, tyngdpunkt 1,0 m) ' +
      'och 6 tunga baspallar à 1 250 kg blandat. Förutsättning: gummimatta på hela golvet (μ = 0,6 med intyg), EN 12642 kod XL-skåp och 0 spännband tillgängliga. ' +
      'Lasta allt utan överlast, säkra lasten helt med förstängning + friktion (≤ 15 cm glipa så elskåpen inte tippar!) och centrera tyngdpunkten inom 25 mm i sidled.',
    summary: '6 höga 2,0 m elskåp + 6 tunga 1 250 kg-pallar utan spännband i storm och regn – förstäng mot tippning och akta framaxeln.',
    tip: 'Tunga 1 250 kg-pallar längst fram överlastar framaxeln A1 (9 000 kg)! Ställ de 6 lätta höga elskåpen i två täta rader om 3 kloss mot framstammen och de 6 tunga pallarna tätt bakom dem, centrerat i bredd – och provkör (P) i 21 m/s stormvind!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 500, count: 6, height: 2.0, cogHeight: 1.0, name: 'Elskåp 2m' },
      { kind: 'EUR', mass: 1250, count: 6, height: 1.2, cogHeight: 0.6, name: 'Baspall' },
    ],
    securing: { frictionId: 'rubber', body: 'XL', stf_daN: 500, maxStraps: 0 },
    goals: { allLoaded: true, maxLateralCog_mm: 25 },
    mixed: true,
    parSeconds: 230,
    parMoves: 12,
  },
  {
    id: 'm16',
    title: 'Isfläcken vid utfarten',
    difficulty: 'Svår',
    road: 'snow',
    defaultTrack: 'split_mu',
    briefing:
      'Vinterterminal med snömodd och isfläckar längs vägrenen (Split-μ)! På kajen står 6 tunga vägsaltpallar à 1 050 kg och 6 lätta gruspallar à 350 kg blandat. ' +
      'Lasta allt med stödaxeln nere utan överlast, centrera tyngdpunkten i sidled (högst 25 mm) för rak inbromsning på iskant och se till att drivaxeln får kraft nog att starta i 8,5 % vinterbacke!',
    summary: '6 × 1 050 kg + 6 × 350 kg i snö och iskant – ge drivaxeln vintergrepp utan att överlasta framaxeln eller snedlasta.',
    tip: 'Ställer du 1 050 kg-pallarna längst fram slår A1 i 9 000 kg och drivaxeln tappar fästet i backen! Lasta de 6 lätta 350 kg-pallarna främst och de 6 tunga bakom dem, symmetriskt i bredd. Provkör sedan (P) direkt på Isbroms Split-μ (och testa G diffspärr)!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: true,
    cargo: [
      { kind: 'EUR', mass: 1050, count: 6, name: 'Vägsalt' },
      { kind: 'EUR', mass: 350, count: 6, name: 'Sandpall' },
    ],
    goals: { allLoaded: true, startGrade: { pct: 8.5, surface: 'snow' }, maxLateralCog_mm: 25 },
    mixed: true,
    parSeconds: 210,
    parMoves: 12,
  },
  {
    id: 'm17',
    title: 'Skyfall på motorvägen',
    difficulty: 'Svår',
    road: 'wet',
    defaultTrack: 'hydroplane',
    briefing:
      'Kraftigt skyfall och 6 mm stående vatten i spåren längs motorvägen! På kajen står 6 tunga industrikomponenter à 1 050 kg ' +
      'och 3 lätta kretspallar à 400 kg blandat, på plastpallar över räfflat aluminiumgolv (μ = 0,15) i ett skåp med EN 12642 kod L. ' +
      'Du har diagonalsurrning (direktsurrning EN 12195-1, LC 2 000 daN, 4 band per kryss) tillgänglig. ' +
      'Lasta allt med minst 8 % axelmarginal och centrerad tyngdpunkt (≤ 25 mm) mot vattenplaning, och klara säkringen med högst 12 band!',
    summary: '6 × 1 050 kg + 3 × 400 kg på hala plastpallar i skyfall – balansera axeltrycken (≥ 8 %) och säkra med 3 diagonalsurrade kryss (≤ 12 band).',
    tip: 'Ställer du alla 6 tunga pallarna längst fram tappar A1 sin 8 %-marginal, och ställer du pallarna i 4–5 glesa rader krävs fler än 12 band! Ställ 3 täta, symmetriska rader om tre kloss mot framstammen (t.ex. de 3 lätta i första raden eller i mitten av varje rad) – då räcker 3 diagonalsurrade kryss (12 band mot över 20 med överfallssurrning). Provkör (P) på Vattenplaning 6 mm!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1050, count: 6, name: 'Komponent' },
      { kind: 'EUR', mass: 400, count: 3, name: 'Kretspall' },
    ],
    securing: { frictionId: 'plastic-alu', body: 'L', stf_daN: 500, directLc_daN: 2000, maxStraps: 12 },
    goals: { allLoaded: true, minMargin: 0.08, maxLateralCog_mm: 25 },
    mixed: true,
    parSeconds: 200,
    parMoves: 9,
  },
  {
    id: 'm18',
    title: '24 m-ekipaget med fullsläp',
    difficulty: 'Svår',
    road: 'dry',
    defaultTrailer: 'full32',
    defaultTrack: 'swept_turn',
    briefing:
      'Dags för svenskt 24 m fjärrtåg! Bakom dragbilen ska du koppla ett 4-axligt 32 tons vändskivesläp (fullsläp med styrbar dolly → 0 kg vertikal stödlast på dragkroken, totalt ~56 ton tågvikt). ' +
      'På kajen står 6 tunga pappersrullpallar à 1 150 kg och 6 lättare förpackningspallar à 600 kg blandat. ' +
      'Lasta allt med minst 8 % marginal på varje axel och knivskarp sidbalans (≤ 20 mm), och provkör sedan 24 m-ekipaget genom 24 m Rondell & Svepprov!',
    summary: '6 × 1 150 kg + 6 × 600 kg med 32 t 4-axligt fullsläp (~56 t tågvikt) – balansera utan stödlast (≥ 8 %, ≤ 20 mm) och klara rondellen.',
    tip: 'Till skillnad från 12 t-kärran ger vändskivesläpet 0 kg stödlast på kroken – men ställer du alla 6 tunga 1 150 kg-pallar längst fram slår framaxeln A1 i 9 000 kg (< 1 % marginal)! Lasta de 6 lätta 600 kg-pallarna främst och de 6 tunga bakom, helt symmetriskt i bredd. Provkör sedan (P) direkt i 24 m Rondell & Svepprov!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1150, count: 6, name: 'Pappersrulle' },
      { kind: 'EUR', mass: 600, count: 6, name: 'Förpackning' },
    ],
    goals: { allLoaded: true, minMargin: 0.08, maxLateralCog_mm: 20 },
    mixed: true,
    parSeconds: 220,
    parMoves: 12,
  },
  {
    id: 'm19',
    title: 'BK4 64 t fjärrtåg',
    difficulty: 'Svår',
    road: 'dry',
    defaultTrailer: 'full38',
    defaultTrack: 'hill_climb',
    briefing:
      'Svenskt 25,25 m BK4-fjärrtåg på närmare 64 ton! Dragbilen går på bärighetsklass BK4 (upp till 28 t brutto och 19 t boggi) och kopplas mot ett 5-axligt 38 t BK4-fullsläp (2-axlig dolly + 3-axlig trippelboggi, 0 kg stödlast). ' +
      'På kajen står 15 EUR-pallar blandat: 6 tunga stålrullar à 1 100 kg och 9 emballagepallar à 600 kg (12 000 kg nyttolast → 63,6 t tågvikt). ' +
      'Lasta allt inom BK4-gränserna med minst 5 % marginal och knivskarp sidbalans (≤ 20 mm), och provkör sedan 64 t-ekipaget i Backprov +8 % och 24 m-rondellen!',
    summary: '15 pallar (12 000 kg) på BK4 + 38 t 5-axligt 25,25 m fullsläp (~63,6 t tågvikt) – ≥ 5 % marginal, ≤ 20 mm sidobalans och backtagning +8 %.',
    tip: 'Med 12 000 kg nyttolast räcker varken alla 6 tunga stålrullar längst fram (A1 går upp till ~8 610 kg, 4,3 % marginal) eller längst bak (drivaxeln A2 går upp till ~11 370 kg, 1,1 % marginal)! Ställ 1 rad lätta 600 kg-emballage mot framstammen, de 6 tunga 1 100 kg-stålrullarna i mitten (rad 2–3) och de sista 6 emballagepallarna bakom, helt symmetriskt i bredd. Provkör sedan (P) direkt i Backprov +8 % med 38 t BK4-fullsläpet!',
    vehicleId: 'CMO123',
    roadClass: 'BK4',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1100, count: 6, name: 'Stålrulle' },
      { kind: 'EUR', mass: 600, count: 9, name: 'Emballage' },
    ],
    goals: { allLoaded: true, minMargin: 0.05, maxLateralCog_mm: 20 },
    mixed: true,
    parSeconds: 260,
    parMoves: 15,
  },
  {
    id: 'm20',
    title: 'Punktering på E4',
    difficulty: 'Svår',
    road: 'dry',
    defaultTrack: 'blowout_test',
    briefing:
      'Högfartskörning på E4 med tungt maskin- och reservdelsgods: 6 maskinblock à 1 050 kg och 6 reservdelspallar à 450 kg blandat (9 000 kg nyttolast). ' +
      'Förutsättning: träpall på räfflat aluminium med intyg (μ = 0,4), EN 12642 kod L-skåp, STF 500 daN och högst 4 spännband. ' +
      'Lasta med minst 12 % marginal på varje axel (låg framaxellast ger lindrigare sidodrag vid framdäckspunktering!), rak sidobalans (≤ 15 mm) och förstäng godset så 4 band räcker – testa sedan 70 km/h-punkteringsprovet (P)!',
    summary: '6 × 1 050 kg + 6 × 450 kg med kod L, μ 0,4 och ≤ 4 band – håll ≥ 12 % axelmarginal och ≤ 15 mm sidobalans inför 70 km/h framdäckspunktering.',
    tip: 'Ställer du de 6 tunga 1 050 kg-maskinblocken fram (eller ens i mitten) hamnar för mycket vikt på framaxeln A1 (3–11,7 % marginal) och vid en framdäckspunktering blir sidodraget desto våldsammare! Lasta 2 täta rader lätta 450 kg-reservdelar mot framstammen och 2 täta rader tunga 1 050 kg-maskinblock bakom, helt symmetriskt i bredd (4 band totalt, 13,4 % marginal), och provkör (P) direkt på Punkteringsprov 70 km/h!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1050, count: 6, name: 'Maskinblock' },
      { kind: 'EUR', mass: 450, count: 6, name: 'Reservdel' },
    ],
    securing: { frictionId: 'sawn-alu', body: 'L', stf_daN: 500, maxStraps: 4 },
    goals: { allLoaded: true, minMargin: 0.12, maxLateralCog_mm: 15 },
    mixed: true,
    parSeconds: 220,
    parMoves: 12,
  },
  {
    id: 'm21',
    title: 'Hallandsåsen med 41 t ekipage',
    difficulty: 'Svår',
    road: 'dry',
    couplingLoad_kg: 1000,
    couplingPos_m: 8.6,
    defaultTrailer: 'box18',
    defaultTrack: 'downhill_fade',
    briefing:
      'Långutförslöpa nedför Hallandsåsen (−8 %) med ett tungt 18 t centralaxelsläp på kroken (1 000 kg stödlast vid 8,6 m bakom A1 → ~41 t total tågvikt). ' +
      'På kajen står 6 maskindelar à 1 000 kg och 6 emballagepallar à 600 kg blandat (9 600 kg nyttolast + 1 000 kg stödlast). ' +
      'Förutsättning: träpall på räfflat aluminium med intyg (μ = 0,4), kod L-skåp, STF 500 daN och högst 4 spännband. ' +
      'Balansera bort stödlasten på dragkroken (≥ 5 % marginal på alla axlar och ≤ 20 mm sidbalans), säkra lasten och kör sedan Hallandsåsen −8 % (P) med VEB+ motorbroms (B) och släpsträckbroms (H) utan att överhetta bromsarna!',
    summary: '6 × 1 000 kg + 6 × 600 kg + 1 000 kg stödlast från 18 t centralaxelsläp (~41 t tågvikt) – balansera, säkra (≤ 4 band) och bemästra Hallandsåsen −8 %.',
    tip: 'Stödlasten på 1 000 kg bakom boggin avlastar framaxeln A1 och tynger boggin – till skillnad från solobil bör du ställa de 6 tunga 1 000 kg-pallen mot framstammen (rad 1–2) och de 6 lättare 600 kg-pallarna bakom (rad 3–4), helt symmetriskt i bredd (4 band totalt). I provkörningen (P): växla ned (Z) och håll VEB+ motorbroms (B) + ev. släpsträckbroms (H) så bromstemperaturen håller sig under 450 °C!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 1000, count: 6, name: 'Maskindel' },
      { kind: 'EUR', mass: 600, count: 6, name: 'Emballage' },
    ],
    securing: { frictionId: 'sawn-alu', body: 'L', stf_daN: 500, maxStraps: 4 },
    goals: { allLoaded: true, minMargin: 0.05, maxLateralCog_mm: 20 },
    mixed: true,
    parSeconds: 230,
    parMoves: 12,
  },
  {
    id: 'm22',
    title: 'Stålcoilen från SSAB',
    difficulty: 'Svår',
    road: 'dry',
    defaultTrack: 'brake',
    briefing:
      'Två tunga liggande stålcoils à 2 400 kg (Ø 1,2 m, rullar i färdriktningen) och 6 stöd-/emballagepallar à 700 kg (totalt 9 000 kg) ska från stålverket. ' +
      'Förutsättning: gummimatta (μ = 0,6 med intyg), EN 12642 kod XL-skåp och 0 spännband tillgängliga. ' +
      'OBS enligt TSFS 2017:25 8 §: friktionsmatta hindrar INTE cylindriskt gods från att rulla – du måste klossa (≥ 140 mm) eller lägga stålcoilsen i stålvagga (39°), balansera axlarna (≥ 5 % marginal) och hålla sidbalansen (≤ 20 mm)!',
    summary: '2 × 2 400 kg stålcoils + 6 × 700 kg pallar utan band – klossa/vagga enligt 8 § och undvik framaxelöverlast.',
    tip: 'Ställer du båda 2 400 kg stålcoilsen kloss mot framstammen slår framaxeln A1 i 9 000 kg! Placera de 2 stålcoilsen symmetriskt i bredd längre bak (t.ex. u = 2,4 m) omgivna av stödpallarna – och markera varje coil för att sätta minst 140 mm kloss eller 39° stålvagga!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'COIL', mass: 2400, count: 2, name: 'Stålcoil', wedgeHeight_mm: 0 },
      { kind: 'EUR', mass: 700, count: 6, name: 'Stödpall' },
    ],
    securing: { frictionId: 'rubber', body: 'XL', stf_daN: 500, maxStraps: 0 },
    goals: { allLoaded: true, minMargin: 0.05, maxLateralCog_mm: 20 },
    parSeconds: 210,
    parMoves: 10,
  },
  {
    id: 'm23',
    title: 'Fjärrtåget Göteborg–Luleå',
    difficulty: 'Svår',
    road: 'dry',
    trailerId: 'full38',
    defaultTrailer: 'full38',
    defaultTrack: 'trailer_dock',
    briefing:
      'Helt tvådelat 25,25 m BK4-ekipage vid Kajport A och Kajport B! Dragbilen (CMO123, BK4) ska bära 12 EUR-pallar à 900 kg (10 800 kg) ' +
      'och det 5-axliga 38 t fullsläpet vid Kajport B (antaget typsläp med 2-axlig dolly + 3-axlig trippelboggi) ska bära 20 EUR-pallar à 1 100 kg (22 000 kg → ~55,4 t tågvikt). ' +
      'Byt mellan Dragbil och Släp i toppraden, lasta båda enheterna med ≥ 5 % marginal på alla axlar/grupper (akta dollyns 18 t-gräns!) och prova sedan Släpbackning Kajport B i provkörningen!',
    summary: 'Lasta både dragbil (12 × 900 kg) och 38 t 5-axligt BK4-fullsläp (20 × 1 100 kg) vid Kajport A & B med ≥ 5 % marginal.',
    tip: 'På 38 t-fullsläpet får du 18 t boggiöverlast på dollyn om alla 20 tunga pallarna ställs kloss mot släpets framstam! Fördela släplastens tyngdpunkt mot mitten av det 15,65 m långa släpet så både dollyn (≤ 18 t) och trippelboggin (≤ 24 t) får god marginal.',
    vehicleId: 'CMO123',
    roadClass: 'BK4',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 900, count: 12, name: 'Dragbilspall' }],
    trailerCargo: [{ kind: 'EUR', mass: 1100, count: 20, name: 'Släppall' }],
    goals: { allLoaded: true, requireTrailerLoaded: true, minMargin: 0.05, maxLateralCog_mm: 25 },
    parSeconds: 360,
    parMoves: 32,
  },
  {
    id: 'm24',
    title: 'Kundlossning med motviktstruck',
    difficulty: 'Medel',
    road: 'dry',
    briefing:
      '4 stående kraftpappersrullar à 1 150 kg (Ø 1,10 m, stopp 1) till tryckeriet – lossas med motviktstruck genom CMO123:s öppningsbara vänstersida – ' +
      'och 6 terminalpallar à 800 kg (stopp 2) som lossas bakifrån vid huvudterminalen (totalt 9 400 kg). ' +
      'Lasta allt utan överlast vid avgång och efter stopp 1, så att alla 4 pappersrullar kan tas ut från vänster sida utan att flytta stopp 2. Tips: testa gärna körbara Truckläget (Y)!',
    summary: '4 × 1 150 kg stående pappersrullar (lossas från vänster sida) + 6 × 800 kg terminalpallar – testa även Truckläge (Y)!',
    tip: 'Pappersrullarna är 1,1×1,1 m: ställ dem längst fram i två par (rad 1–2) eller längs vänster sida så att motviktstrucken når alla 4 genom vänster sidovägg utan att stopp 2 blockerar. Håll koll på Lossningsfliken (D) så framaxeln inte slår över efter stopp 1!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'ROLL_ST', mass: 1150, count: 4, stop: 1, name: 'Pappersrulle' },
      { kind: 'EUR', mass: 800, count: 6, stop: 2, name: 'Terminalpall' },
    ],
    goals: { allLoaded: true, unloadOrder: true },
    unloadAt: { 1: ['left'], 2: ['rear'] },
    mixed: true,
    parSeconds: 220,
    parMoves: 10,
  },
  {
    id: 'm25',
    title: 'Distributionsrundan: Kaj till kund',
    difficulty: 'Medel',
    road: 'dry',
    defaultRoute: true,
    trafficDensity: 'normal',
    briefing:
      'Komplett körning från kaj till kund med AI-trafik! Lasta 6 pallar à 700 kg till Stopp 1 (kundgård utan lastkaj, bakifrån) och 6 pallar à 950 kg till Stopp 2 (logistiknav, bakifrån) på CMO123 (BK1). ' +
      'Kör sedan ruttläget ut genom terminalporten, lossa Stopp 1 live på kundgården och passera Polisens flygande kontrollplats utan framaxelöverlast!',
    summary: 'Lasta Stopp 1 (6 × 700 kg) + Stopp 2 (6 × 950 kg) och kör hela rutten via kundgård och polisens flygande kontroll.',
    tip: 'Ställ Stopp 2-pallarna (950 kg) så att framaxeln klarar sig EFTER att Stopp 1 har lossats vid kundgården! Stopp 1 måste stå längst bak så att pallyften når dem utan omlastning.',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 700, count: 6, stop: 1, name: 'Stopp 1 (Kund)' },
      { kind: 'EUR', mass: 950, count: 6, stop: 2, name: 'Stopp 2 (Nav)' },
    ],
    goals: { allLoaded: true, unloadOrder: true },
    mixed: true,
    parSeconds: 210,
    parMoves: 12,
  },
  {
    id: 'm26',
    title: 'BK2-bron i regnet',
    difficulty: 'Medel',
    road: 'wet',
    defaultRoute: true,
    trafficDensity: 'normal',
    briefing:
      'Regnig landsvägskörning över Älvbron (bärighetsklass BK2, max 20 t bruttovikt på 6,07 m hjulbas, 16 t boggi). ' +
      'Lasta 9 EUR-pallar à 800 kg (7 200 kg → 19 140 kg totalt) med ≥ 3 % marginal i BK2 och kör sedan rutten i regn och AI-trafik över BK2-bron till logistiknavet.',
    summary: 'Lasta 9 × 800 kg för BK2 (≥ 3 % marginal) och kör i regn över BK2-bron med AI-trafik.',
    tip: 'I BK2 är både boggigränsen (16 t) och tabellbruttot (20 t) betydligt tajtare än i BK1. Balansera tyngdpunkten mitt mellan framaxel och boggi så båda klarar ≥ 3 % marginal.',
    vehicleId: 'CMO123',
    roadClass: 'BK2',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 800, count: 9, name: 'BK2-pall' }],
    goals: { allLoaded: true, minMargin: 0.03, maxLateralCog_mm: 25 },
    parSeconds: 180,
    parMoves: 9,
  },
  {
    id: 'm27',
    title: 'Nordisk kombination 26,4 m (64 t)',
    difficulty: 'Svår',
    road: 'dry',
    hctPresetId: 'nordic27',
    defaultRoute: true,
    trafficDensity: 'normal',
    briefing:
      'Svensk 26,4 m Nordisk kombination (> 25,25 m enligt TSFS 2025:17): skåpbilen CMO123 (6×2, 1 drivaxel) + 2-axlig långdolly + 13,6 m påhängsvagn i BK4. ' +
      'Eftersom CMO123 bara har EN drivande axel sätter TSFS 2025:17 12 § en skarp juridisk gräns på högst 64 ton tågvikt! ' +
      'Lasta 12 × 900 kg på CMO123 och 22 × 1 100 kg på påhängsvagnen S1 (~58,7 t totalt) utan axel- eller tågöverlast och kör ruttens BK4-omfart förbi BK2-bron. ' +
      'Spelpremiss: fordonståget förutsätts uppfylla utrustningskraven i TSFS 2025:17 (ESC 7 §, EBS 9 §, hastighetslåst stödaxel > 40 km/h 6 §, temperaturkontrollerat skåp för 2,60 m och sammankoppling enligt 43 § / TSFS 2019:127).',
    summary: '26,4 m Nordisk kombination (CMO123 + långdolly + semitrailer S1): laglig under 64 t-spärren i TSFS 2025:17 12 §.',
    tip: 'Fördela de 22 pallarna på S1 jämnt från framstammen mot mitten så varken dollyboggin (≤ 18 t) eller trippelaxeln (≤ 24 t) slår över. På rutten måste du välja BK4-omfarten till höger vid Älvbron!',
    vehicleId: 'CMO123',
    roadClass: 'BK4',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 900, count: 12, name: 'Bilpall' }],
    hctUnitCargo: {
      S1: [{ kind: 'EUR', mass: 1100, count: 22, name: 'Semipall S1' }],
    },
    hctPremises: {
      hasEsc: true,
      hasEbs: true,
      hasNonFrontSteerOver40: false,
      isTemperatureControlled: true,
      couplingMeetsTsfs2019_127: true,
    },
    goals: { allLoaded: true, requireHctLoaded: true },
    parSeconds: 360,
    parMoves: 34,
  },
  {
    id: 'm28',
    title: 'E4 Fjärrexpressen 34,5 m / 74 t',
    difficulty: 'Svår',
    road: 'dry',
    hctPresetId: 'adouble34',
    defaultRoute: true,
    trafficDensity: 'normal',
    briefing:
      'Svenskt 34,5 m / 74 t HCT-flaggskepp (A-dubbel enligt TrF 4 kap. 17 f § & TSFS 2025:17)! ' +
      'Typdragbilen TYP6X4 (6×4 tandem, 2 drivaxlar, 441 kW – antaget typfordon) drar två 13,6 m påhängsvagnar (S1 + S2) kopplade med 2-axlig dolly (11 axlar, 69,6 t totalt). ' +
      'Lasta 21 × 1 000 kg i S1 och 21 × 1 000 kg i S2, finjustera gärna skjutbar vändskiva i Axellabbet och kör 3-ledståget längs landsvägen och BK4-omfarten! ' +
      'Spelpremiss: fordonståget förutsätts uppfylla utrustningskraven i TSFS 2025:17 (ESC 7 §, EBS 9 § och sammankoppling enligt 18–19 §§ / TSFS 2019:127).',
    summary: '34,5 m A-dubbel HCT (TYP6X4 + S1 + Dolly + S2, 69,6 t i BK4): lasta båda 13,6 m semitrailers och kör 3-ledståget.',
    tip: 'Dragbilen har inget eget flak – byt aktiv enhet till S1 resp. S2 i toppraden och lasta 21 pallar i vardera semitrailer. Håll koll på kingpin-trycket U mot framaxeln A1 och ta BK4-omfarten vid älvbron!',
    vehicleId: 'TYP6X4',
    roadClass: 'BK4',
    lifted: [],
    liftLocked: true,
    cargo: [],
    hctUnitCargo: {
      S1: [{ kind: 'EUR', mass: 1000, count: 21, name: 'Fjärrpall S1' }],
      S2: [{ kind: 'EUR', mass: 1000, count: 21, name: 'Fjärrpall S2' }],
    },
    hctPremises: {
      hasEsc: true,
      hasEbs: true,
      couplingMeetsTsfs2019_127: true,
    },
    goals: { requireHctLoaded: true },
    parSeconds: 420,
    parMoves: 42,
  },
  {
    id: 'm29',
    title: 'Vinterfjället: Snöbacke ±9 %',
    difficulty: 'Svår',
    road: 'snow',
    defaultRoute: true,
    routeId: 'vinterfjall',
    trafficDensity: 'normal',
    briefing:
      'Vinterkörning längs Vinterfjället & Skogsleden (3,8 km): packad snö, +9 % stigning med kuling i fjällpasset, −9 % utförsbacke med blankis i dalgången och korsande älg! ' +
      'Lasta 6 EUR-pallar à 800 kg symmetriskt så CMO123 klarar att starta i 9 % snöbacke utan överlast, och kör sedan vinterrutten med boggipress, diffspärr och VEB+.',
    summary: 'Lasta 6 × 800 kg för 9 % snöstigning och kör 3,8 km längs Vinterfjället med fjällvind, blankis och viltpassage.',
    tip: 'Placera tyngdpunkten nära drivaxeln för maximalt grepp i +9 % snöbacke, och håll symmetrin inom 25 mm i sidled!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 800, count: 6, name: 'Fjällpall' }],
    goals: { allLoaded: true, startGrade: { pct: 9, surface: 'snow' }, maxLateralCog_mm: 25 },
    parSeconds: 210,
    parMoves: 8,
  },
  {
    id: 'm30',
    title: 'E4 Högbron: 34,5 m / 74 t i sidvind',
    difficulty: 'Svår',
    road: 'dry',
    hctPresetId: 'adouble34',
    defaultRoute: true,
    routeId: 'e4_hct',
    trafficDensity: 'normal',
    briefing:
      'Fjärrexpress längs den 4,5 km breda BK4/HCT-korridoren E4 och 420 m snedkabel-Högbron i 18 m/s sidvind! ' +
      'Lasta 20 × 950 kg i S1 och 20 × 950 kg i S2 på TYP6X4 + 34,5 m A-dubbel (alla 11 axlar inom BK4-gräns) och kör förbi TMA-vägarbetet, två ATK-kameror, Högbron och HCT-vågstationen till Hamnterminalen. ' +
      'Spelpremiss: fordonståget förutsätts uppfylla utrustningskraven i TSFS 2025:17 (ESC 7 §, EBS 9 § och sammankoppling enligt 18–19 §§ / TSFS 2019:127).',
    summary: '34,5 m A-dubbel längs 4,5 km E4-korridoren: lasta 20 + 20 pallar och kör över Högbron i 18 m/s sidvind.',
    tip: 'Högbron på E4 är klassad BK4/HCT hela vägen (ingen BK2-omfart behövs), men håll koll på TMA-vägarbetet (50 km/h) och de två ATK-kamerorna (80 km/h)!',
    vehicleId: 'TYP6X4',
    roadClass: 'BK4',
    lifted: [],
    liftLocked: true,
    cargo: [],
    hctUnitCargo: {
      S1: [{ kind: 'EUR', mass: 950, count: 20, name: 'Högbro S1' }],
      S2: [{ kind: 'EUR', mass: 950, count: 20, name: 'Högbro S2' }],
    },
    hctPremises: {
      hasEsc: true,
      hasEbs: true,
      couplingMeetsTsfs2019_127: true,
    },
    goals: { requireHctLoaded: true },
    parSeconds: 420,
    parMoves: 40,
  },
  {
    id: 'm31',
    title: 'Norrlands skogsled: 64 t grusbacke',
    difficulty: 'Svår',
    road: 'dry',
    trailerId: 'full38',
    defaultTrailer: 'full38',
    defaultRoute: true,
    routeId: 'norrland_skog',
    trafficDensity: 'normal',
    briefing:
      'Inlandskörning längs Norrlands Timmer- & Gruvled (4,2 km): 1,4 km smal packad grusväg (μ ≈ 0,55), ±8,5 % backar, tjälskott, LGF-traktor i högerfilen och älvdalsdimma! ' +
      'Lasta 8 × 850 kg på CMO123 (Kajport A) och 16 × 950 kg på 25,25 m BK4-fullsläpet (Kajport B) med minst 5 % marginal, och ta ekipaget helt fram till Massabruket.',
    summary: '25,25 m BK4-ekipage längs 4,2 km Norrlands skogsled: lasta 8 + 16 pallar och bemästra 1,4 km grusväg, ±8,5 % & tjälskott.',
    tip: 'Sänk farten under 40 km/h över tjälskotten på grusvägen och håll koll på LGF-traktorn före omkörning!',
    vehicleId: 'CMO123',
    roadClass: 'BK4',
    lifted: [],
    liftLocked: false,
    cargo: [{ kind: 'EUR', mass: 850, count: 8, name: 'Skogspall Bil' }],
    trailerCargo: [{ kind: 'EUR', mass: 950, count: 16, name: 'Skogspall Släp' }],
    goals: { allLoaded: true, requireTrailerLoaded: true, minMargin: 0.05 },
    parSeconds: 360,
    parMoves: 24,
  },
  {
    id: 'm32',
    title: 'Bräcklig kyla på Vinterfjället',
    difficulty: 'Svår',
    road: 'snow',
    defaultRoute: true,
    routeId: 'vinterfjall',
    trafficDensity: 'normal',
    briefing:
      'Tvåstopps vinterleverans i snödrev över Vinterfjället: 5 kylpallar (Stopp 1) och 5 fryspallar (Stopp 2) à 750 kg på CMO123. ' +
      'Lasta i lossningsordning (vänstersida eller bakdörrar för Stopp 1), håll sidobalansen inom 30 mm och se till att bilen kan starta i 8 % snöbacke!',
    summary: 'Tvåstopps kyl-/frysleverans (10 × 750 kg) i snö och snödrev över Vinterfjället med lossningsordning och 8 % startförmåga.',
    tip: 'Efter delavlastning vid Stopp 1 kliver framaxeln upp — kontrollera lossningsförloppet i 3D innan du ger dig ut i fjällpasset!',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    lifted: [],
    liftLocked: false,
    cargo: [
      { kind: 'EUR', mass: 750, count: 5, stop: 1, name: 'Kyl Stopp 1' },
      { kind: 'EUR', mass: 750, count: 5, stop: 2, name: 'Frys Stopp 2' },
    ],
    unloadAt: { 1: ['left', 'rear'], 2: ['rear'] },
    goals: { allLoaded: true, unloadOrder: true, maxLateralCog_mm: 30, startGrade: { pct: 8, surface: 'snow' } },
    parSeconds: 260,
    parMoves: 12,
  },
];

export interface Objective {
  id: string;
  text: string;
  done: boolean;
  /** Visas när målet inte är uppfyllt */
  detail?: string;
}

export interface MissionState {
  objectives: Objective[];
  passed: boolean;
  /** Minsta relativa marginal till någon känd gräns (null om okänd) */
  margin: number | null;
  status: CheckStatus;
}

const pct = (x: number) => `${(x * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`;
const kg = (x: number) => `${Math.round(x).toLocaleString('sv-SE')} kg`;

/** Öppningar som används vid ett stopp: uppdragets val, begränsat till fordonets öppningar. */
export function unloadSides(m: Mission, v: VehicleProfile, stop: number): AccessSide[] {
  const open = openSides(v);
  const want = m.unloadAt?.[stop] ?? ['rear'];
  return want.filter((s) => open.includes(s));
}

export interface MissionSecuring {
  result: SecuringResult;
  plan: LashingPlan;
  lashed: Set<string>;
}

/** Lastsäkringen med uppdragets förutsättningar (banden räknas som monterade enligt planen). */
export function missionSecuring(m: Mission, v: VehicleProfile, items: CargoItem[]): MissionSecuring | null {
  const p = m.securing;
  if (!p) return null;
  const space = cargoSpaceOf(v);
  const result = securingAnalysis(items, space, { mu: frictionOption(p.frictionId).mu, body: p.body, payload_kg: v.weights.payloadMax_kg });
  const plan = lashingPlan(items, space, result, {
    stf_daN: p.stf_daN,
    direct: p.directLc_daN ? { lc_daN: p.directLc_daN } : null,
  });
  return { result, plan, lashed: lashedIds(plan) };
}

const DIR_SV: Record<Dir, string> = { forward: 'framåt', backward: 'bakåt', left: 'åt vänster', right: 'åt höger' };
const WALL_SV: Record<Dir, string> = { forward: 'framstammen', backward: 'bakdörrarna', left: 'vänster sida', right: 'höger sida' };

/** Mål för lastsäkring: alla kollin säkrade (förstängda, klossade, friktion eller surrade), väggarna klarar kraften, högst N band. */
function securingObjectives(m: Mission, ms: MissionSecuring, loadedCount: number): Objective[] {
  const p = m.securing!;
  const { result, plan, lashed } = ms;
  const open = new Map<Dir, number>();
  let tipping = 0;
  let rollingNeeds = 0;
  for (const r of result.items) {
    const covered = lashed.has(r.id) && Number.isFinite(plan.total);
    for (const d of DIRS) {
      if (r.status[d] === 'needs' && !covered) {
        open.set(d, (open.get(d) ?? 0) + 1);
        if (r.rolls[d]) rollingNeeds++;
      }
    }
    if (DIRS.some((d) => r.tips[d]) && !covered) tipping++;
  }
  const wallBad = [
    ...DIRS.filter((d) => result.walls[d].ok === false).map((d) => WALL_SV[d]),
    ...result.barriers.filter((b) => b.ok === false).map((b) => barrierLabel(b)),
  ];
  const wallUnknown = [
    ...DIRS.filter((d) => result.walls[d].ok === null).map((d) => WALL_SV[d]),
    ...result.barriers.filter((b) => b.ok === null).map((b) => barrierLabel(b)),
  ];
  const rollUnknown = result.rollUnknown > 0;
  const secured =
    loadedCount > 0 && !rollUnknown && open.size === 0 && tipping === 0 && wallBad.length === 0 && wallUnknown.length === 0;
  const detail = !loadedCount
    ? 'inget lastat'
    : rollUnknown
      ? 'klosshöjd på rullande gods är okänd – kan inte fastställas'
      : rollingNeeds > 0
        ? `rullande gods saknar klossning/vagga (${[...open.keys()].map((d) => DIR_SV[d]).join(', ')})`
        : open.size
          ? `osäkrat ${[...open.keys()].map((d) => DIR_SV[d]).join(', ')}`
          : tipping
            ? `${tipping} kollin kan tippa`
            : wallBad.length
              ? `${wallBad[0]!} klarar inte kraften`
              : wallUnknown.length
                ? `kraften mot ${wallUnknown[0]!} kan inte fastställas`
                : undefined;
  const n = plan.total;
  return [
    { id: 'secured', text: 'Lasten säkrad enligt TSFS 2017:25', done: secured, detail },
    {
      id: 'straps',
      text: p.maxStraps === 0 ? 'Utan spännband (förstängning + klossning/friktion)' : `Högst ${p.maxStraps} spännband`,
      done: loadedCount > 0 && !rollUnknown && Number.isFinite(n) && n <= p.maxStraps,
      detail: rollUnknown
        ? 'klosshöjd okänd'
        : Number.isFinite(n)
          ? `${n} band behövs`
          : 'överfallssurrning räcker inte (klossa rullande gods eller välj direktsurrning)',
    },
  ];
}

/** Målen och om de är uppfyllda just nu. */
export function missionState(
  m: Mission,
  v: VehicleProfile,
  items: CargoItem[],
  a: Analysis,
  unload: UnloadPlan | null,
  lifted: string[] = m.lifted,
  ekipage?: EkipageAnalysis | null,
  trailerItems?: CargoItem[],
  hctAnalysis?: HctCombinationAnalysis | null,
  hctUnitItems?: Record<string, CargoItem[]>,
): MissionState {
  const loaded = items.filter((i) => i.loaded);
  const { status, techOver } = overallStatus(a.evaluation);
  const tight = tightest(a.evaluation);
  let margin = tight ? tight.margin : null;
  if (m.goals.requireTrailerLoaded && ekipage?.trailerAnalysis.evaluation) {
    const trTight = tightest(ekipage.trailerAnalysis.evaluation);
    if (trTight && (margin === null || trTight.margin < margin)) margin = trTight.margin;
  }
  if (m.goals.requireHctLoaded && hctAnalysis) {
    for (const u of hctAnalysis.units) {
      const uTight = tightest(u.analysis?.evaluation ?? null);
      if (uTight && (margin === null || uTight.margin < margin)) margin = uTight.margin;
    }
  }
  const obj: Objective[] = [];

  if (m.goals.allLoaded && items.length > 0) {
    const left = items.length - loaded.length;
    obj.push({ id: 'all', text: `Lasta alla ${items.length} kollin${m.trailerId || m.hctPresetId ? ' på dragbilen' : ''}`, done: left === 0, detail: left ? `${left} kvar på kajen` : undefined });
  }
  if (m.goals.requireTrailerLoaded && m.trailerId) {
    const trAll = trailerItems ?? [];
    const trLoaded = trAll.filter((i) => i.loaded);
    const trLeft = trAll.length - trLoaded.length;
    obj.push({
      id: 'trailerAll',
      text: `Lasta alla ${trAll.length} kollin på släpet (Kajport B)`,
      done: trAll.length > 0 && trLeft === 0,
      detail: trAll.length === 0 ? 'släpgods saknas' : trLeft ? `${trLeft} kvar på kajen` : undefined,
    });
  }
  if (m.goals.requireHctLoaded && m.hctPresetId && m.hctUnitCargo) {
    for (const unitId of Object.keys(m.hctUnitCargo)) {
      const uAll = hctUnitItems?.[unitId] ?? [];
      const uLoaded = uAll.filter((i) => i.loaded);
      const uLeft = uAll.length - uLoaded.length;
      obj.push({
        id: `hctAll_${unitId}`,
        text: `Lasta alla ${uAll.length} kollin på ${unitId}`,
        done: uAll.length > 0 && uLeft === 0,
        detail: uAll.length === 0 ? `gods till ${unitId} saknas` : uLeft ? `${uLeft} kvar på kajen` : undefined,
      });
    }
  }
  if (m.goals.minPayload_kg !== undefined) {
    const p = loaded.reduce((s, i) => s + i.mass, 0);
    obj.push({ id: 'payload', text: `Lasta minst ${kg(m.goals.minPayload_kg)}`, done: p >= m.goals.minPayload_kg, detail: `${kg(p)} lastat` });
  }
  const placementOk = a.placement.length === 0;
  // Okända tekniska maxgränser (t.ex. typdragbilen TYP6X4, typsläp och CMO123 A2/A3) blockerar inte
  // uppdraget (bekräftat ägarbeslut 2026-12-04); juridisk status måste däremot alltid vara fastställd (ok/near).
  const isLegalPass = (st: CheckStatus | undefined) => st === 'ok' || st === 'near';
  const legalOk = a.ok && placementOk && !techOver && isLegalPass(status);
  const hasTractorCargo = v.category === 'tractor' ? Boolean(hctAnalysis) : loaded.length > 0;
  obj.push({
    id: 'legal',
    text: m.trailerId || m.hctPresetId ? 'Ingen överlast på dragbilen' : 'Ingen överlast',
    done: legalOk && hasTractorCargo,
    detail: !placementOk
      ? 'kollision eller utanför flaket'
      : status === 'indeterminate'
        ? 'kan inte fastställas – uppgift saknas'
        : status === 'over' || techOver
          ? 'en gräns överskrids'
          : undefined,
  });
  if (m.goals.requireHctLoaded && m.hctPresetId) {
    const unitsOk =
      Boolean(hctAnalysis) &&
      hctAnalysis!.units
        .filter((u) => u.analysis !== null)
        .every(
          (u) =>
            u.analysis!.placement.length === 0 &&
            isLegalPass(u.analysis!.evaluation?.legal) &&
            u.analysis!.evaluation?.technical !== 'over',
        );
    const combLegal = hctAnalysis?.multiCombination.legal;
    const combTechOver = hctAnalysis?.multiCombination.technical === 'over';
    const combOk = Boolean(hctAnalysis) && isLegalPass(combLegal) && !combTechOver;
    const hctStatus = hctAnalysis?.hct.status;
    const hctRuleOk = Boolean(hctAnalysis) && isLegalPass(hctStatus);
    obj.push({
      id: 'hctLegal',
      text: 'HCT-fordonståg lagligt (4 kap. 12–13, 17 f §§ & TSFS 2025:17)',
      done: unitsOk && combOk && hctRuleOk,
      detail: !hctAnalysis
        ? 'HCT-ekipage inte aktivt'
        : !unitsOk
          ? hctAnalysis.units.some((u) => u.analysis?.evaluation?.legal === 'indeterminate')
            ? 'påhängsvagnens laglighet kan inte fastställas – uppgift saknas'
            : 'axel- eller placeringsfel på påhängsvagn'
          : !combOk
            ? combLegal === 'indeterminate'
              ? 'fordonstågets laglighet kan inte fastställas – uppgift saknas'
              : 'fordonstågets vikt- eller kopplingsgräns överskrids'
            : !hctRuleOk
              ? hctStatus === 'indeterminate'
                ? 'HCT-/TSFS 2025:17-krav kan inte fastställas – uppgift saknas'
                : 'längd- eller TSFS 2025:17-krav (> 64 t) överskrids'
              : undefined,
    });
  }
  if (m.goals.requireTrailerLoaded && m.trailerId) {
    const trAn = ekipage?.trailerAnalysis ?? null;
    const trEv = trAn?.evaluation ?? null;
    const trPlaceOk = !!trAn && trAn.placement.length === 0;
    const trLegalOk = !!trEv && isLegalPass(trEv.legal) && trEv.technical !== 'over';
    const comb = ekipage?.combination ?? null;
    const combOk = !!comb && isLegalPass(comb.legal) && comb.technical !== 'over';
    const trLoadedCount = (trailerItems ?? []).filter((i) => i.loaded).length;
    obj.push({
      id: 'trailerLegal',
      text: 'Ingen överlast på släp eller fordonståg',
      done: trLoadedCount > 0 && trPlaceOk && trLegalOk && combOk,
      detail: !trAn
        ? 'släp inte kopplat'
        : !trPlaceOk
          ? 'kollision eller utanför släpets flak'
          : !trLegalOk
            ? trEv?.legal === 'indeterminate'
              ? 'släpets laglighet kan inte fastställas – uppgift saknas'
              : 'axel-/boggi- eller totalviktsgräns på släpet överskrids'
            : !combOk
              ? comb?.legal === 'indeterminate'
                ? 'fordonstågets laglighet kan inte fastställas – uppgift saknas'
                : 'fordonstågets vikt- eller kopplingsgräns överskrids'
              : undefined,
    });
  }
  if (m.goals.minMargin !== undefined) {
    const allUnitsOk = legalOk && (!m.goals.requireTrailerLoaded || (obj.find((x) => x.id === 'trailerLegal')?.done ?? false));
    obj.push({
      id: 'margin',
      text: `Minst ${pct(m.goals.minMargin)} marginal till varje gräns`,
      done: margin !== null && margin >= m.goals.minMargin - 1e-9 && allUnitsOk,
      detail: margin === null ? 'kan inte fastställas' : `minsta marginal ${pct(margin)}`,
    });
  }
  if (m.goals.unloadOrder) {
    const seq = unloadSequence(items, cargoSpaceOf(v), (stop) => unloadSides(m, v, stop));
    const stops = [...new Set(items.map((i) => i.stop).filter((x): x is number => x !== null))].sort((x, y) => x - y);
    const hasThruCargo = items.some((i) => i.stop === null);
    for (const s of hasThruCargo ? stops : stops.slice(0, -1)) {
      const st = seq.stops.find((x) => x.stop === s);
      const sides = unloadSides(m, v, s);
      const blocked = st?.blocked ?? [];
      const allIn = items.filter((i) => i.stop === s).every((i) => i.loaded);
      obj.push({
        id: `order${s}`,
        text: `Stopp ${s} kan lossas ${sides.map((x) => SIDE_NAME[x]).join(' eller ') || '(ingen öppning)'} utan att flytta annat gods`,
        done: allIn && !!st && blocked.length === 0,
        detail: !allIn
          ? 'allt gods till stoppet är inte lastat'
          : blocked.length
            ? `${blocked.length} pall${blocked.length > 1 ? 'ar' : ''} blockeras${blocked[0]!.blockedBy.length ? ` (bl.a. ${blocked[0]!.name} av ${blocked[0]!.blockedBy.slice(0, 2).join(', ')})` : ''}`
            : undefined,
      });
    }
    const stepsOk = !!unload && unload.problems.length === 0;
    obj.push({
      id: 'steps',
      text: 'Laglig efter varje lossningsstopp',
      done: stepsOk,
      detail: !unload ? 'inga stopp lastade' : unload.problems.map((p) => p.label).join(', ') || undefined,
    });
  }
  if (m.goals.startGrade) {
    const sg = m.goals.startGrade;
    const st = loaded.length
      ? startability(v, items, { roadClass: m.roadClass, lifted, extraLoads: missionExtraLoads(m, v) }, ROAD[sg.surface].mu)
      : null;
    const g = st?.maxGradePct ?? null;
    obj.push({
      id: 'start',
      text: `Kan starta i ${sg.pct} % uppförsbacke (${ROAD[sg.surface].label.toLowerCase()})`,
      done: g !== null && g >= sg.pct - 1e-9,
      detail: g === null ? (loaded.length ? 'kan inte fastställas' : 'inget lastat') : `klarar ${g.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`,
    });
  }
  if (m.goals.maxLateralCog_mm !== undefined) {
    const lat = a.cog ? Math.abs(a.cog.y) : null;
    const side = a.cog && a.cog.y > 0.5 ? 'åt vänster' : a.cog && a.cog.y < -0.5 ? 'åt höger' : '';
    obj.push({
      id: 'lateral',
      text: `Symmetrisk last i bredd (tyngdpunkt ≤ ${m.goals.maxLateralCog_mm} mm från mitten)`,
      done: loaded.length > 0 && lat !== null && lat <= m.goals.maxLateralCog_mm + 1e-6,
      detail: lat === null ? 'kan inte fastställas' : `${Math.round(lat)} mm ${side}`.trim(),
    });
  }
  const ms = missionSecuring(m, v, items);
  if (ms) obj.push(...securingObjectives(m, ms, loaded.length));
  return { objectives: obj, passed: obj.every((o) => o.done), margin, status };
}

/**
 * Instruktören: ett konkret nästa steg utifrån det första målet som inte är uppfyllt. Ger aldrig lösningen,
 * bara vart spelaren ska titta.
 */
export function coachTip(m: Mission, st: MissionState, loadedCount: number): string {
  if (loadedCount === 0) return 'Dra en pall från kajen in i skåpet – pallyften kör in den bakifrån. Tab väljer nästa pall och F lägger den längst fram.';
  const next = st.objectives.find((o) => !o.done);
  if (!next) return 'Alla mål är uppfyllda. Tryck Enter för att köra till axelvågen.';
  switch (next.id) {
    case 'all':
      return 'Lasta resten framifrån och bakåt – pallyften kommer inte förbi pallar som står i vägen.';
    case 'trailerAll':
      return 'Byt aktiv enhet till Släp (Kajport B) i toppraden och lasta släpets återstående kollin.';
    case 'trailerLegal':
      return 'Släpet eller fordonståget har överlast. Fördela tyngdpunkten på släpet mellan dolly och bakboggi (eller mot centralaxeln).';
    case 'payload':
      return 'Lasta fler pallar tills lastvikten räcker. Håll ögonen på siffrorna vid hjulen.';
    case 'legal':
      return st.status === 'indeterminate'
        ? 'Något kan inte fastställas. Statusfliken (D) visar vilken uppgift som saknas.'
        : 'En gräns överskrids. Flytta last mellan framaxel och boggi – Statusfliken (D) visar ett åtgärdsförslag.';
    case 'margin':
      return 'Marginalen är för liten. Fördela vikten så att framaxeln och boggin får ungefär lika stor marginal.';
    case 'steps':
      return 'Efter ett lossningsstopp flyttas tyngdpunkten. Lossningsfliken (D) visar axeltrycken efter varje stopp.';
    case 'secured':
      return 'Ställ lasten tätt mot framstammen och väggarna – högst 15 cm fritt sammanlagt. Tangent L visar vad som saknar säkring.';
    case 'start':
      return 'Greppet räcker inte för backen. Vad bär drivaxeln? Axlar- och Dynamikflikarna (D) visar hur lasten fördelas och hur brant bilen klarar.';
    case 'straps':
      return 'För många band. Bara riktningar utan förstängning behöver surras – fyll bredden och börja vid framstammen.';
    case 'lateral':
      return 'Lasten är sned i sidled. Fördela tunga och lätta pallar symmetriskt mellan vänster och höger sida – Dynamikfliken (D) visar lutning och kurvgräns.';
    default:
      return next.id.startsWith('order')
        ? 'Gods till ett tidigare stopp måste kunna tas ut utan att något annat flyttas. Lasta det sist, närmast öppningen.'
        : m.tip;
  }
}

export interface ScoreInput {
  passed: boolean;
  margin: number | null;
  seconds: number;
  moves: number;
  /** Antal gånger spelaren tog hjälp (★ Bästa plats, åtgärdsförslag) */
  hints: number;
}

export interface Score {
  total: number;
  stars: 0 | 1 | 2 | 3;
  parts: { label: string; points: number }[];
}

export const SCORE = {
  base: 500,
  /** Poäng per procentenhet marginal, högst marginMax */
  perMarginPct: 30,
  marginMax: 300,
  timeMax: 200,
  /** Avdrag per drag över referens, högst moveMax */
  perExtraMove: 10,
  moveMax: 150,
  perHint: 100,
  twoStars: 750,
  threeStars: 900,
} as const;

/**
 * Poäng (högst 1 000):
 *   grund 500 om uppdraget är klarat, annars 0 totalt
 * + marginal: 30 poäng per procentenhet till närmaste gräns, högst 300
 * + tid: 200 inom referenstiden, sedan linjärt ned till 0 vid tre gånger referenstiden
 * − drag över referens: 10 per drag, högst 150
 * − hjälp: 100 per gång
 * Stjärnor: 1 = klarat, 2 = minst 750, 3 = minst 900. Totalen blir aldrig negativ.
 */
export function scoreMission(m: Mission, s: ScoreInput): Score {
  if (!s.passed || s.margin === null) return { total: 0, stars: 0, parts: [{ label: 'Uppdraget inte klarat', points: 0 }] };
  const marginPts = Math.min(SCORE.marginMax, Math.round(Math.max(0, s.margin) * 100 * SCORE.perMarginPct));
  const t = Math.max(0, s.seconds);
  const timePts = t <= m.parSeconds ? SCORE.timeMax : Math.max(0, Math.round(SCORE.timeMax * (1 - (t - m.parSeconds) / (2 * m.parSeconds))));
  const movePen = Math.min(SCORE.moveMax, Math.max(0, s.moves - m.parMoves) * SCORE.perExtraMove);
  const hintPen = s.hints * SCORE.perHint;
  const parts = [
    { label: 'Klarat', points: SCORE.base },
    { label: 'Marginal', points: marginPts },
    { label: 'Tid', points: timePts },
  ];
  if (movePen) parts.push({ label: 'Extra drag', points: -movePen });
  if (hintPen) parts.push({ label: 'Hjälp', points: -hintPen });
  const total = Math.max(0, parts.reduce((a, p) => a + p.points, 0));
  const stars = total >= SCORE.threeStars ? 3 : total >= SCORE.twoStars ? 2 : 1;
  return { total, stars, parts };
}

export interface MissionRecord {
  best: number;
  stars: number;
}

/** Uppdatera bästa resultat (sparas per uppdrag). */
export function recordResult(prev: Record<string, MissionRecord>, id: string, s: Score): Record<string, MissionRecord> {
  const p = prev[id];
  if (p && p.best >= s.total) return prev;
  return { ...prev, [id]: { best: s.total, stars: Math.max(s.stars, p?.stars ?? 0) } };
}
