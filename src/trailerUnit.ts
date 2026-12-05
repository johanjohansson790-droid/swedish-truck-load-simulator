/**
 * Lastbara typsläp (ekipagelastning: dragbil + släp).
 *
 * Varje typsläp i provkörningen (src/physics/trailer.ts, TRAILER_PRESETS) får här en egen beräkningsprofil i samma
 * schema som dragbilarna (VehicleProfile), så att släpets lastutrymme kan lastas kolli för kolli och räknas med samma
 * fysikmotor, osäkerhetsanalys, lastsäkring och regelutvärdering (4 kap. 12 § axel/boggi/trippel, bilaga 1 inkl.
 * släpvagnstabellen) som dragbilen.
 *
 * VIKTIGT – proveniens: typsläpen är ANTAGNA spel-/beräkningsekipage, INTE registrerade fordon. Tjänstevikt,
 * tomviktens tyngdpunkt och däck nedan är typvärden (status "estimated"). Släpets tekniska axel- och grupptryck är
 * okända (null) och redovisas som "kan inte fastställas"; typsläpets antagna totalvikt används som teknisk totalvikt.
 *
 * Centralaxelsläp (släpkärra): dragöglan är en stödpunkt "K" (VehicleAxleProfile.coupling = true) i jämvikten. Dess
 * reaktion är den vertikala stödlasten S som dragbilen bär på kroken. Fullsläp: dollyn bär framdelen, S = 0.
 */
import { analyze, type Analysis } from './analysis';
import { combineUtilization, deckUtilization, type DeckUtilization } from './cargo/ldm';
import type { DoubleDeckConfig } from './cargo/doubleDeck';
import { cargoSpaceOf, type RoadClass } from './cargo/scenario';
import type { ThermoWallConfig } from './cargo/thermoWall';
import { itemCog, type CargoItem } from './cargo/types';
import {
  fullTrainOverloadFee,
  mergeWeighings,
  overloadFee,
  SCALE_RESOLUTION_KG,
  trainOverloadFee,
  weigh,
  type AxleReading,
  type FullTrainOverloadFee,
  type OverloadFee,
  type OverloadUnit,
  type TrainOverloadFee,
  type Weighing,
} from './game/weighing';
import {
  HCT_PRESETS,
  multiJointSweptPath,
  solveKingpinCascade,
  type ArticulatedUnitSpec,
  type HctPresetId,
  type KingpinCascadeResult,
  type MultiSweptPathResult,
  type UnitPayloadInput,
} from './physics/multiArticulation';
import { TRAILER_PRESETS, type TrailerPresetId, type TrailerSpec } from './physics/trailer';
import type { PointLoad } from './physics/types';
import { mulberry32 } from './physics/uncertainty';
import { kgToN } from './physics/units';
import {
  evaluateCombination,
  evaluateMultiUnitCombination,
  type ChainedUnitSpec,
  type CombinationCheck,
  type CombinationInput,
  type CombinationResult,
  type MultiUnitCombinationResult,
  type TrailerSpec as CombTrailerSpec,
} from './regulations/combination';
import type { Check } from './regulations/evaluate';
import { evaluateHct, type HctEvaluationResult, type HctRouteAllowance } from './regulations/hct';
import {
  applyTrailerSpecOverride,
  LEGAL_BOGIE_MAX_SPACING_M,
  pruneTrailerOverride,
  type TrailerChassisOverride,
} from './vehicles/chassisLab';
import {
  customSemiToArticulatedSpec,
  customSemiToProfile,
  type CustomSemiProfile,
} from './vehicles/semiBuilder';
import {
  customTrailerToProfile,
  customTrailerToSpec,
  type CustomTrailerProfile,
} from './vehicles/trailerBuilder';
import type { VehicleAxleProfile, VehicleProfile } from './vehicles/types';

export type LoadableTrailerId = Exclude<TrailerPresetId, 'none'>;

export interface TrailerUnitData {
  /** Antagen tjänstevikt för typsläpet [kg] */
  tare_kg: number;
  /** Centralaxelsläp: antagen stödlast tomt [kg] */
  tareCoupling_kg?: number;
  /** Fullsläp: antagen andel av tomvikten på dollyn */
  tareFrontShare?: number;
  /** Antagen tyngdpunktshöjd tomt [m] */
  tareCogHeight_m: number;
  /** Typiskt däck (endast 3D-modellen) */
  tyre: string;
}

/** Typvärden (spelantaganden) för de lastbara typsläpen. */
export const TRAILER_UNIT_DATA: Record<LoadableTrailerId, TrailerUnitData> = {
  box12: { tare_kg: 4200, tareCoupling_kg: 300, tareCogHeight_m: 1.0, tyre: '385/65 R22.5' },
  box18: { tare_kg: 5200, tareCoupling_kg: 350, tareCogHeight_m: 1.0, tyre: '315/70 R22.5' },
  full32: { tare_kg: 8600, tareFrontShare: 0.45, tareCogHeight_m: 1.05, tyre: '385/55 R22.5' },
  full38: { tare_kg: 9800, tareFrontShare: 0.4, tareCogHeight_m: 1.05, tyre: '385/55 R22.5' },
};

export const LOADABLE_TRAILERS: LoadableTrailerId[] = ['box12', 'box18', 'full32', 'full38'];

/**
 * Dragkrokens läge bakom framaxeln A1 [m] när fordonsprofilen saknar uppmätt kopplingsläge (CMO123: position_mm
 * null). SPELPREMISS (samma som uppdrag 14 och 21) – visas uttryckligen i gränssnittet och kan ändras av användaren.
 */
export const TRAILER_COUPLING_PREMISE_M = 8.6;
export const TRAILER_REGISTRATION = 'TYPSLÄP';
const PROFILE_PREFIX = '__trailer_';

export interface TrailerAxleLayoutEntry {
  id: string;
  label: string;
  /** Avstånd bakom dragöglan [m] */
  xFromHitch: number;
  group: 'front' | 'rear';
  coupling?: boolean;
}

export interface TrailerAxleLayout {
  /** Första axelns (profilens nollpunkt) avstånd bakom dragöglan [m] */
  origin_m: number;
  axles: TrailerAxleLayoutEntry[];
  /** Första verkliga axelns avstånd bakom dragöglan [m] */
  firstRealAxle_m: number;
}

/** Axellayout ur typsläpets eller den egna släpprofilens geometri (samma mått som 3D-modellen och provkörningen). */
export function trailerAxleLayout(
  id: LoadableTrailerId,
  override?: TrailerChassisOverride | null,
  customTrailer?: CustomTrailerProfile | null,
): TrailerAxleLayout {
  const sp = customTrailer ? customTrailerToSpec(customTrailer, override) : applyTrailerSpecOverride(TRAILER_PRESETS[id], override);
  const s = sp.bogieSpread_m;
  const axles: TrailerAxleLayoutEntry[] = [];
  if (sp.kind === 'full_trailer') {
    const ld = sp.dollyHitchToAxle_m ?? 3.15;
    const lw = sp.turntableToRearAxle_m ?? 7.45;
    axles.push({ id: 'D1', label: 'Dolly fram', xFromHitch: ld - s / 2, group: 'front' });
    axles.push({ id: 'D2', label: 'Dolly bak', xFromHitch: ld + s / 2, group: 'front' });
    const rc = ld + lw;
    if ((sp.rearBogieAxles ?? 2) >= 3) {
      axles.push({ id: 'B1', label: 'Trippel 1', xFromHitch: rc - s, group: 'rear' });
      axles.push({ id: 'B2', label: 'Trippel 2', xFromHitch: rc, group: 'rear' });
      axles.push({ id: 'B3', label: 'Trippel 3', xFromHitch: rc + s, group: 'rear' });
    } else {
      axles.push({ id: 'B1', label: 'Boggi fram', xFromHitch: rc - s / 2, group: 'rear' });
      axles.push({ id: 'B2', label: 'Boggi bak', xFromHitch: rc + s / 2, group: 'rear' });
    }
  } else {
    axles.push({ id: 'K', label: 'Dragögla (stödlast S)', xFromHitch: 0, group: 'front', coupling: true });
    axles.push({ id: 'T1', label: 'Släpaxel 1', xFromHitch: sp.hitchToAxle_m - s / 2, group: 'rear' });
    axles.push({ id: 'T2', label: 'Släpaxel 2', xFromHitch: sp.hitchToAxle_m + s / 2, group: 'rear' });
  }
  const real = axles.filter((a) => !a.coupling);
  return { origin_m: axles[0]!.xFromHitch, axles, firstRealAxle_m: real[0]!.xFromHitch };
}

const profileCache = new Map<LoadableTrailerId, VehicleProfile>();

export const trailerProfileId = (id: LoadableTrailerId) => `${PROFILE_PREFIX}${id}`;

export function isTrailerProfile(v: Pick<VehicleProfile, 'category'>): boolean {
  return v.category === 'center_axle_trailer' || v.category === 'full_trailer';
}

export function trailerIdOfProfile(v: Pick<VehicleProfile, 'id'>): LoadableTrailerId | null {
  if (!v.id.startsWith(PROFILE_PREFIX)) return null;
  const id = v.id.slice(PROFILE_PREFIX.length) as LoadableTrailerId;
  return LOADABLE_TRAILERS.includes(id) ? id : null;
}

/** Beräkningsprofil för ett lastbart typsläp (antagna typvärden, märkta som uppskattade). */
export function trailerProfile(id: LoadableTrailerId, override?: TrailerChassisOverride | null): VehicleProfile {
  const cleanOv = pruneTrailerOverride(id, override);
  if (!cleanOv) {
    const cached = profileCache.get(id);
    if (cached) return cached;
  }
  const baseSp = TRAILER_PRESETS[id];
  const sp = applyTrailerSpecOverride(baseSp, cleanOv);
  const d = TRAILER_UNIT_DATA[id];
  const isFull = sp.kind === 'full_trailer';
  const baseLay = trailerAxleLayout(id);
  const lay = cleanOv ? trailerAxleLayout(id, cleanOv) : baseLay;
  // Håll ramens koordinatnollpunkt fast vid originalets första axel så skåpet står stilla i 3D när släpaxlar flyttas!
  const origin = baseLay.origin_m;
  const mm = (m: number) => Math.round(m * 1000);
  const front = lay.axles.filter((a) => a.group === 'front');
  const rear = lay.axles.filter((a) => a.group === 'rear');

  // Tomvikt per axel: exakt statisk momentjämvikt när släpets axelgrupper flyttas (fast skåp + flyttbar axelmassa)
  const tare: Record<string, number> = {};
  if (isFull) {
    const baseLd = baseSp.dollyHitchToAxle_m ?? 3.15;
    const baseLw = baseSp.turntableToRearAxle_m ?? 7.45;
    const share0 = d.tareFrontShare ?? 0.45;
    let share = share0;
    if (cleanOv) {
      const ld = sp.dollyHitchToAxle_m ?? baseLd;
      const lw = sp.turntableToRearAxle_m ?? baseLw;
      const rearC = ld + lw;
      const baseRearC = baseLd + baseLw;
      const xTare0 = baseLd * share0 + baseRearC * (1 - share0);
      const axleUnsprung = Math.min(600, (d.tare_kg * 0.35) / (front.length + rear.length));
      const xTareNew =
        xTare0 + (axleUnsprung * front.length * (ld - baseLd) + axleUnsprung * rear.length * (rearC - baseRearC)) / d.tare_kg;
      share = Math.min(0.88, Math.max(0.12, (rearC - xTareNew) / Math.max(2.0, lw)));
    }
    for (const a of front) tare[a.id] = (d.tare_kg * share) / front.length;
    for (const a of rear) tare[a.id] = (d.tare_kg * (1 - share)) / rear.length;
  } else {
    const s0Base = d.tareCoupling_kg ?? 300;
    let s0 = s0Base;
    if (cleanOv) {
      const baseHta = baseSp.hitchToAxle_m;
      const xTare0 = ((d.tare_kg - s0Base) * baseHta) / d.tare_kg;
      const axleUnsprung = Math.min(600, (d.tare_kg * 0.35) / rear.length);
      const xTareNew = xTare0 + (axleUnsprung * rear.length * (sp.hitchToAxle_m - baseHta)) / d.tare_kg;
      s0 = d.tare_kg * (1 - xTareNew / sp.hitchToAxle_m);
    }
    tare.K = s0;
    for (const a of rear) tare[a.id] = (d.tare_kg - s0) / rear.length;
  }

  const axles: VehicleAxleProfile[] = lay.axles.map((a) => ({
    id: a.id,
    label: a.label,
    position_mm: mm(a.xFromHitch - origin),
    role: 'trailer',
    driven: false,
    steered: isFull && a.group === 'front' ? true : false,
    liftable: false,
    twinTyres: a.coupling ? null : sp.twinTyres,
    airSuspension: null,
    trackWidth_mm: a.coupling ? null : mm(sp.trackWidth_m),
    tare_kg: Math.round(tare[a.id]!),
    technicalMax_kg: null,
    tyre: a.coupling ? { size: null, loadIndex: null } : { size: d.tyre, loadIndex: null },
    ...(a.coupling ? { coupling: true } : {}),
  }));
  const equal = (ids: string[]) => Object.fromEntries(ids.map((x) => [x, 1 / ids.length]));
  const boxLen = sp.boxLength_m;
  const vehicleRear = sp.drawbarLength_m + boxLen;
  const totalRearFromOriginMm = mm(vehicleRear - origin);
  const lastAxlePosMm = axles[axles.length - 1]!.position_mm;

  const p: VehicleProfile = {
    schemaVersion: 1,
    revision: 1,
    id: trailerProfileId(id),
    registration: TRAILER_REGISTRATION,
    category: isFull ? 'full_trailer' : 'center_axle_trailer',
    make: 'Typsläp',
    model: sp.short,
    modelYear: null,
    axleConfiguration: `${lay.axles.filter((a) => !a.coupling).length}-axligt ${isFull ? 'fullsläp' : 'centralaxelsläp'}`,
    bodyType: 'Skåp (typsläp)',
    bodyAccess: { rear: true, left: false, right: false, tailLift: false },
    dimensions: { length_mm: mm(vehicleRear), width_mm: mm(sp.boxWidth_m), height_mm: mm(sp.boxHeight_m) },
    powertrain: null,
    dynamics: null,
    axles,
    groups: [
      isFull
        ? { id: 'dolly', label: 'Dollyboggi', kind: 'bogie', axleIds: front.map((a) => a.id), share: { kind: 'fixed', shares: equal(front.map((a) => a.id)) }, shareBasis: 'total', shareUncertainty: 0.03, technicalMax_kg: null }
        : { id: 'K', label: 'Dragögla', kind: 'coupling', axleIds: ['K'], share: { kind: 'fixed', shares: { K: 1 } }, shareBasis: 'total', shareUncertainty: 0, technicalMax_kg: null },
      {
        id: isFull ? 'bak' : 'boggi',
        label: rear.length >= 3 ? 'Trippelboggi' : 'Släpboggi',
        kind: rear.length >= 3 ? 'triple' : 'bogie',
        axleIds: rear.map((a) => a.id),
        share: { kind: 'fixed', shares: equal(rear.map((a) => a.id)) },
        shareBasis: 'total',
        shareUncertainty: rear.length === 2 ? 0.03 : 0,
        technicalMax_kg: null,
      },
    ],
    weights: {
      kerb_kg: d.tare_kg,
      grossTechnical_kg: sp.mass_kg,
      payloadMax_kg: sp.mass_kg - d.tare_kg,
      tareMeasuredWithLifted: [],
      tareCogHeight_mm: mm(d.tareCogHeight_m),
      tareCogLateral_mm: 0,
    },
    rearOverhang_mm: Math.max(0, totalRearFromOriginMm - lastAxlePosMm),
    cargoSpace: {
      front_mm: mm(sp.drawbarLength_m + 0.05 - origin),
      length_mm: mm(boxLen - 0.1),
      width_mm: mm(sp.boxWidth_m - 0.1),
      height_mm: mm(sp.boxHeight_m - sp.floorHeight_m - 0.12),
      floorHeight_mm: mm(sp.floorHeight_m),
    },
    coupling: {
      kind: 'drawbar_eye',
      position_mm: mm(-origin),
      dValue_kN: null,
      dcValue_kN: null,
      vValue_kN: null,
      maxVertical_kg: null,
      maxTrailer_kg: null,
    },
    uncertainty: { tarePerAxle_kg: 150, axlePosition_mm: 20, cargoMassFraction: 0.02, cargoPosition_mm: 30 },
    provenance: {
      'weights.kerb_kg': { status: 'estimated', note: 'Antagen tjänstevikt för typsläpet (spelantagande).' },
      'weights.grossTechnical_kg': { status: 'estimated', note: 'Typsläpets antagna totalvikt (samma som provkörningens typsläp).' },
      'weights.payloadMax_kg': { status: 'estimated', note: 'Antagen totalvikt minus antagen tjänstevikt.' },
      'groups.boggi.share': { status: 'estimated', note: 'Mekaniskt balanserad boggi antas (lika fördelning).' },
      'groups.bak.share': { status: 'estimated', note: 'Lika fördelning inom axelgruppen antas.' },
      'groups.dolly.share': { status: 'estimated', note: 'Lika fördelning inom dollyboggin antas.' },
      cargoSpace: { status: 'estimated', note: 'Innermått ur typsläpets skåp (väggtjocklek 5 cm antagen).' },
      ...(cleanOv
        ? Object.fromEntries(
            axles.map((a) => [
              `axles.${a.id}.position_mm`,
              { status: 'preliminary' as const, source: 'Axellabb (experimentläge)', note: 'Släpets axelläge justerat i Axellabbet.' },
            ]),
          )
        : {}),
    },
    notes: [
      'ANTAGET TYPSLÄP – ej registrerad fordonsprofil. Alla mått och vikter är typvärden för spel och planering.',
      'Släpets tekniska axel- och grupptryck är okända och redovisas som "kan inte fastställas".',
      isFull ? 'Fullsläp: dollyn bär släpets framdel – ingen stödlast på dragbilens krok.' : 'Centralaxelsläp: stödlasten S på dragkroken räknas fram ur lastens placering.',
      ...(cleanOv ? ['Axellabb aktivt: släpets axelgrupper är flyttade från standardgeometrin.'] : []),
    ],
  };
  if (!cleanOv) profileCache.set(id, p);
  return p;
}

/** Stödlasten S [kg] på dragbilens krok ur släpets analys (0 för fullsläp). */
export function couplingLoadOf(a: Analysis): number {
  return a.axles.find((x) => x.id === 'K')?.load ?? 0;
}

/** Punktlast S på dragbilen vid kopplingsläget. Negativ S (lyftande krok) kan inte bäras av en punktlast → 0 (flaggas). */
export function trailerCouplingExtraLoad(S_kg: number, couplingPos_m: number): PointLoad[] {
  if (!(S_kg > 0) || !(couplingPos_m > 0)) return [];
  return [{ id: '__trailer_S', forceN: kgToN(S_kg), x: couplingPos_m, y: 0, z: 0.8 }];
}

/**
 * Fysikens TrailerSpec för 3D-provkörningen ur det verkligt lastade släpet: massa, stödlast, tyngdpunkt (längs och
 * höjd) och tröghetsmoment (Steiners sats på varje kolli) ersätter typsläpets lastfördelningslägen.
 */
export function loadedTrailerSpec(
  id: LoadableTrailerId,
  items: CargoItem[],
  a: Analysis,
  override?: TrailerChassisOverride | null,
  customTrailer?: CustomTrailerProfile | null,
): TrailerSpec {
  const base = customTrailer
    ? customTrailerToSpec(customTrailer, override)
    : applyTrailerSpecOverride(TRAILER_PRESETS[id], override);
  const lay = trailerAxleLayout(id, override, customTrailer);
  const tare_kg = customTrailer ? customTrailer.kerb_kg : TRAILER_UNIT_DATA[id].tare_kg;
  const tareCogHeight_m = customTrailer
    ? (customTrailer.template === 'center_axle_2' ? 1.0 : 1.05)
    : TRAILER_UNIT_DATA[id].tareCogHeight_m;
  const loaded = items.filter((i) => i.loaded);
  const mass = Math.max(tare_kg, a.gross.nominal);
  const isFull = base.kind === 'full_trailer';
  const axleLoad = (aid: string) => a.axles.find((x) => x.id === aid)?.load ?? 0;
  let couplingLoad_kg = 0;
  let hitchToCog_m: number;
  let frontAxleShare = base.frontAxleShare;
  if (isFull) {
    const ld = base.dollyHitchToAxle_m ?? 3.15;
    const lw = base.turntableToRearAxle_m ?? 7.45;
    const front = lay.axles.filter((x) => x.group === 'front').reduce((s, x) => s + axleLoad(x.id), 0);
    frontAxleShare = Math.min(0.85, Math.max(0.15, front / mass));
    hitchToCog_m = ld + lw * (1 - frontAxleShare);
  } else {
    couplingLoad_kg = Math.round(couplingLoadOf(a));
    hitchToCog_m = base.hitchToAxle_m * (1 - couplingLoad_kg / mass);
  }
  // Tyngdpunktshöjd och tröghet: tomt släp (skalat ur mallen) + varje kolli
  const x0 = base.drawbarLength_m + 0.05;
  const floor = base.floorHeight_m;
  const halfW = (base.boxWidth_m - 0.1) / 2;
  let mz = tare_kg * tareCogHeight_m;
  let izz = base.izz_kgm2 * (tare_kg / base.mass_kg);
  let ixx = base.ixx_kgm2 * (tare_kg / base.mass_kg);
  const xg = hitchToCog_m;
  for (const it of loaded) {
    const c = itemCog(it);
    const xi = x0 + c.u;
    const yi = halfW - c.v;
    const zi = floor + c.w;
    mz += it.mass * zi;
    izz += it.mass * ((xi - xg) ** 2 + yi * yi + (it.length * it.length + it.width * it.width) / 12);
    ixx += it.mass * ((zi - base.rollAxisHeight_m) ** 2 + yi * yi);
  }
  const cogHeight_m = mz / Math.max(1, tare_kg + loaded.reduce((s, i) => s + i.mass, 0));
  return {
    ...base,
    mass_kg: Math.round(mass),
    couplingLoad_kg,
    hitchToCog_m,
    ...(frontAxleShare !== undefined ? { frontAxleShare } : {}),
    cogHeight_m: Math.max(base.rollAxisHeight_m + 0.25, cogHeight_m),
    izz_kgm2: Math.max(20_000, izz),
    ixx_kgm2: Math.max(8_000, ixx),
    note: customTrailer
      ? `Lastat ${customTrailer.registration} (${customTrailer.make} ${customTrailer.model}, ${loaded.length} kollin) – egen släpprofil.`
      : `Lastat ${base.short} (verklig kolliplacering, ${loaded.length} kollin) – antaget typsläp, ej registrerad profil.`,
  };
}

/** Indata till kombinationskontrollen (4 kap. 13 §, R55, 4 § avgift) ur båda enheternas analyser. */
export function ekipageCombinationInput(p: {
  truck: VehicleProfile;
  truckAnalysis: Analysis;
  lifted: string[];
  roadClass: RoadClass;
  trailerId: LoadableTrailerId;
  trailerAnalysis: Analysis;
  couplingPos_m: number;
  trailerOverride?: TrailerChassisOverride | null;
  customTrailer?: CustomTrailerProfile | null;
}): CombinationInput {
  const base = p.customTrailer
    ? customTrailerToSpec(p.customTrailer, p.trailerOverride)
    : applyTrailerSpecOverride(TRAILER_PRESETS[p.trailerId], p.trailerOverride);
  const lay = trailerAxleLayout(p.trailerId, p.trailerOverride, p.customTrailer);
  const real = lay.axles.filter((a) => !a.coupling);
  const activeTruck = p.truck.axles.filter((a) => !p.lifted.includes(a.id)).sort((a, b) => a.position_mm - b.position_mm);
  const lastTruckX = (activeTruck[activeTruck.length - 1]?.position_mm ?? 0) / 1000;
  const S = base.kind === 'full_trailer' ? 0 : couplingLoadOf(p.trailerAnalysis);
  const frontGroupKind = base.bogieSpread_m >= LEGAL_BOGIE_MAX_SPACING_M - 1e-9 ? 'single' : 'bogie';
  const trailer: CombTrailerSpec = {
    kind: base.kind === 'full_trailer' ? 'full_trailer' : 'center_axle_trailer',
    gross_kg: p.trailerAnalysis.gross.nominal,
    couplingAxleSpacing_m: Math.max(0, p.couplingPos_m - lastTruckX) + lay.firstRealAxle_m,
    axlePositions_m: real.map((a) => a.xFromHitch - lay.firstRealAxle_m),
    axleLoads_kg: real.map((a) => p.trailerAnalysis.axles.find((x) => x.id === a.id)?.load ?? 0),
    frontGroupKind,
    verticalLoad_kg: base.kind === 'full_trailer' ? null : Math.max(0, S),
    bodyLength_m: base.boxLength_m,
    drawbarLength_m: base.kind === 'full_trailer' ? null : base.hitchToAxle_m,
    ...(p.customTrailer
      ? {
          couplingD_kN: p.customTrailer.couplingD_kN,
          couplingDc_kN: p.customTrailer.couplingDc_kN,
          couplingV_kN: p.customTrailer.couplingV_kN,
          maxVertical_kg: p.customTrailer.maxVertical_kg,
        }
      : {}),
  };
  return {
    vehicle: p.truck,
    roadClass: p.roadClass,
    lifted: p.lifted,
    truckAxleLoads_kg: Object.fromEntries(p.truckAnalysis.axles.map((a) => [a.id, a.load])),
    // Dragbilens analys bär stödlasten S som punktlast; kombinationskontrollen vill ha dragbilens egen bruttovikt.
    truckGross_kg: p.truckAnalysis.gross.nominal - Math.max(0, S),
    trailer,
  };
}

export interface EkipageAnalysis {
  trailerId: LoadableTrailerId;
  /** Sant när släpet är en användarskapad egen släpprofil; falskt för de 4 antagna typsläpen */
  isCustomTrailer: boolean;
  /** Id för ev. egen släpprofil (null för inbyggt typsläp) */
  customTrailerId?: string | null;
  trailerProfile: VehicleProfile;
  trailerAnalysis: Analysis;
  /** Vertikal stödlast S på dragkroken [kg] (negativ = lyftande stödlast på baktung centralaxelkärra!) */
  couplingLoad_kg: number;
  couplingPos_m: number;
  /** Om dragkrokens läge är en spelpremiss (profilen saknar uppmätt position_mm) */
  couplingPosIsPremise: boolean;
  /** Punktlast på dragbilen (tom vid fullsläp eller S ≤ 0) */
  couplingExtraLoads: PointLoad[];
  /** Kombinationskontroll enligt TrF 4 kap. 13 § och UNECE R55 */
  combination: CombinationResult;
  /** Överlastavgift för fordonståget enligt lag (1972:435) 4 § */
  trainFee: TrainOverloadFee;
  /** Överlastavgift för dragbilen (2–3 och 5 §§) */
  truckFee: OverloadFee | null;
  /** Överlastavgift för släpet (2–3 och 5 §§) */
  trailerFee: OverloadFee | null;
  /** Flakmeter (LDM), EUR-platser och volym för bil, släp samt totalt ekipage */
  truckLdm: DeckUtilization;
  trailerLdm: DeckUtilization;
  totalLdm: DeckUtilization;
  /** Uppdaterad 3D-/4-DOF-spec för släpet utifrån verkligt placerat gods */
  loadedSpec: TrailerSpec;
}

/**
 * Samlad ekipaganalys: beräknar släpets axeltryck och stödlast S ur verkligt placerade kollin, matar S tillbaka
 * i dragbilens analys (om den inte redan skickats in), utvärderar 4 kap. 13 § / UNECE R55 / 4 § avgift samt
 * flakmeter (LDM) för hela ekipaget.
 */
export function analyzeEkipage(p: {
  truck: VehicleProfile;
  truckItems: CargoItem[];
  trailerId: LoadableTrailerId;
  trailerItems: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  couplingPos_m?: number | null;
  samples?: number;
  /** Eventuella övriga extraLoads på dragbilen (utöver släpets S) */
  otherExtraLoads?: PointLoad[];
  /** Valfri axel-/chassiändring på släpet (Axellabb) */
  trailerOverride?: TrailerChassisOverride | null;
  /** Valfri användarskapad egen släpprofil (ersätter antaget typsläp) */
  customTrailer?: CustomTrailerProfile | null;
  /** Valfria påbyggnadstillbehör (dubbla lastplan & 2-zons mellanvägg) */
  truckDoubleDeck?: DoubleDeckConfig | null;
  truckThermoWall?: ThermoWallConfig | null;
  trailerDoubleDeck?: DoubleDeckConfig | null;
  trailerThermoWall?: ThermoWallConfig | null;
}): { truckAnalysis: Analysis; ekipage: EkipageAnalysis } {
  const trProf = p.customTrailer
    ? customTrailerToProfile(p.customTrailer, p.trailerOverride)
    : trailerProfile(p.trailerId, p.trailerOverride);
  const trAn = analyze(trProf, p.trailerItems, {
    roadClass: p.roadClass,
    lifted: [],
    samples: p.samples ?? 0,
    doubleDeck: p.trailerDoubleDeck,
    thermoWall: p.trailerThermoWall,
  });
  const isFull = trProf.category === 'full_trailer';
  const rawS = isFull ? 0 : couplingLoadOf(trAn);
  const profilePosM = p.truck.coupling?.position_mm != null ? p.truck.coupling.position_mm / 1000 : null;
  const couplingPosIsPremise = p.couplingPos_m == null && profilePosM == null;
  const couplingPos_m = p.couplingPos_m ?? profilePosM ?? TRAILER_COUPLING_PREMISE_M;
  const couplingExtraLoads = isFull ? [] : trailerCouplingExtraLoad(rawS, couplingPos_m);
  const extraLoads = [...(p.otherExtraLoads ?? []), ...couplingExtraLoads];
  const truckAn = analyze(p.truck, p.truckItems, {
    roadClass: p.roadClass,
    lifted: p.lifted,
    samples: p.samples ?? 0,
    ...(extraLoads.length ? { extraLoads } : {}),
    doubleDeck: p.truckDoubleDeck,
    thermoWall: p.truckThermoWall,
  });
  const combIn = ekipageCombinationInput({
    truck: p.truck,
    truckAnalysis: truckAn,
    lifted: p.lifted,
    roadClass: p.roadClass,
    trailerId: p.trailerId,
    trailerAnalysis: trAn,
    couplingPos_m,
    trailerOverride: p.trailerOverride,
    customTrailer: p.customTrailer,
  });
  const combination = evaluateCombination(combIn);
  const truckFee = truckAn.evaluation ? overloadFee(p.truck, truckAn.evaluation, p.lifted) : null;
  const trailerFee = trAn.evaluation ? overloadFee(trProf, trAn.evaluation, []) : null;
  const grossChecks = combination.checks.filter((c) => c.id === 'comb.legal.gross' || c.id === 'comb.tech.train');
  const trainOverKg = grossChecks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);
  const truckGrossChecks = truckAn.evaluation?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
  const truckGrossOverKg = truckGrossChecks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m), 0);
  const trChecks = combination.checks.filter((c) => c.id === 'comb.legal.trailerGross' || c.id === 'comb.tech.trailer');
  const trailerGrossOverKg = trChecks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);
  const realTrailerAxles = trProf.axles.filter((a) => !a.coupling).length;
  const activeTruckAxles = p.truck.axles.filter((a) => !p.lifted.includes(a.id)).length;
  const trainFee = trainOverloadFee({
    trainOverKg,
    totalTrainAxles: activeTruckAxles + realTrailerAxles,
    truckOverKg: truckGrossOverKg,
    truckAxles: activeTruckAxles,
    trailerOverKg: trailerGrossOverKg,
    trailerAxles: realTrailerAxles,
  });

  const truckLdm = deckUtilization(p.truckItems, cargoSpaceOf(p.truck), p.truck.weights.payloadMax_kg);
  const trailerLdm = deckUtilization(p.trailerItems, cargoSpaceOf(trProf), trProf.weights.payloadMax_kg);
  const totalLdm = combineUtilization([truckLdm, trailerLdm]);
  const loadedSpec = loadedTrailerSpec(p.trailerId, p.trailerItems, trAn, p.trailerOverride, p.customTrailer);

  return {
    truckAnalysis: truckAn,
    ekipage: {
      trailerId: p.trailerId,
      isCustomTrailer: Boolean(p.customTrailer),
      customTrailerId: p.customTrailer?.id ?? null,
      trailerProfile: trProf,
      trailerAnalysis: trAn,
      couplingLoad_kg: rawS,
      couplingPos_m,
      couplingPosIsPremise,
      couplingExtraLoads,
      combination,
      trainFee,
      truckFee,
      trailerFee,
      truckLdm,
      trailerLdm,
      totalLdm,
      loadedSpec,
    },
  };
}

// ============================================================================
// Vändskiveekipage (semitrailer) & 34,5 m / 74 t HCT-fordonståg (TSFS 2025:17)
// ============================================================================

const HCT_PROFILE_PREFIX = '__hct_';
const hctProfileCache = new Map<string, VehicleProfile>();

/**
 * Slå upp aktiva HCT-/semitrailer-enheter genom att byta ut lastbara enhetsplatser (`S1`, `L1`, `S2`)
 * som har en användarvald egen påhängsvagn (`CustomSemiProfile`). Dolly (`D1`) behålls alltid oförändrad.
 */
export function resolveHctUnits(
  presetId: HctPresetId,
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null,
): ArticulatedUnitSpec[] {
  const baseUnits = HCT_PRESETS[presetId].units;
  if (!customSemis) return [...baseUnits];
  return baseUnits.map((u) => {
    if (u.boxLength_m <= 0) return u;
    const cs = customSemis[u.id];
    if (!cs) return u;
    return customSemiToArticulatedSpec(cs, u.id);
  });
}

export function hctLoadableUnitSpecs(
  presetId: HctPresetId,
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null,
): ArticulatedUnitSpec[] {
  return resolveHctUnits(presetId, customSemis).filter((u) => u.boxLength_m > 0);
}

/**
 * Bygg en lastbar beräkningsprofil (`VehicleProfile`) för en semitrailer eller link-trailer
 * i ett vändskive-/HCT-ekipage. Samtliga värden är antagna typvärden (status: 'estimated')
 * och tekniska maxgränser lämnas null ("kan inte fastställas").
 */
export function hctUnitProfile(spec: ArticulatedUnitSpec): VehicleProfile {
  const key = `${spec.id}_${spec.boxLength_m}_${spec.hitchToAxle_m}_${spec.axleCount}`;
  const cached = hctProfileCache.get(key);
  if (cached) return cached;

  const mm = (m: number) => Math.round(m * 1000);
  const xB = Math.max(1.0, spec.hitchToAxle_m);
  const tareK = Math.round(spec.tare_kg * (1 - spec.tareCogFromHitch_m / xB));
  const tareRearTotal = Math.max(0, spec.tare_kg - tareK);
  const basePerAxle = Math.floor(tareRearTotal / spec.axleCount);
  const rem = tareRearTotal - basePerAxle * spec.axleCount;

  const rearAxles: VehicleAxleProfile[] = [];
  const halfSpan = ((spec.axleCount - 1) * spec.axleSpread_m) / 2;
  for (let i = 0; i < spec.axleCount; i++) {
    const x_m = xB - halfSpan + i * spec.axleSpread_m;
    rearAxles.push({
      id: `B${i + 1}`,
      label: spec.axleCount === 3 ? `Trippel ${i + 1}` : `Boggi ${i + 1}`,
      position_mm: mm(x_m),
      role: 'trailer',
      driven: false,
      steered: false,
      liftable: false,
      twinTyres: false,
      airSuspension: true,
      trackWidth_mm: mm(spec.trackWidth_m),
      tare_kg: basePerAxle + (i === 0 ? rem : 0),
      technicalMax_kg: null,
      tyre: { size: '385/65 R22.5', loadIndex: null },
    });
  }

  const axles: VehicleAxleProfile[] = [
    {
      id: 'K',
      label: 'Kingpin (vändskivelast U)',
      position_mm: 0,
      role: 'trailer',
      driven: false,
      steered: false,
      liftable: false,
      twinTyres: null,
      airSuspension: null,
      trackWidth_mm: null,
      tare_kg: tareK,
      technicalMax_kg: null,
      tyre: { size: null, loadIndex: null },
      coupling: true,
    },
    ...rearAxles,
  ];

  const rearIds = rearAxles.map((a) => a.id);
  const rearShares = Object.fromEntries(rearIds.map((id) => [id, 1 / rearIds.length]));
  const boxRearFromKingpin_m = spec.boxLength_m - spec.frontOverhangFromHitch_m;
  const lastAxle_m = rearAxles[rearAxles.length - 1]!.position_mm / 1000;

  const profile: VehicleProfile = {
    schemaVersion: 1,
    revision: 1,
    id: `${HCT_PROFILE_PREFIX}${spec.id}`,
    registration: TRAILER_REGISTRATION,
    category: 'semi_trailer',
    make: 'Typsläp',
    model: spec.label,
    modelYear: null,
    axleConfiguration: `${spec.axleCount}-axlig ${spec.kind === 'link_trailer' ? 'link-trailer' : 'påhängsvagn'}`,
    bodyType: spec.kind === 'link_trailer' ? 'Link-påhängsvagn (typsläp)' : 'Påhängsvagn 13,6 m (typsläp)',
    bodyAccess: { rear: true, left: false, right: false, tailLift: false },
    dimensions: {
      length_mm: mm(spec.boxLength_m),
      width_mm: mm(spec.boxWidth_m),
      height_mm: mm(spec.height_m),
    },
    powertrain: null,
    dynamics: null,
    axles,
    groups: [
      {
        id: 'K',
        label: 'Kingpin',
        kind: 'coupling',
        axleIds: ['K'],
        share: { kind: 'fixed', shares: { K: 1 } },
        shareBasis: 'total',
        shareUncertainty: 0,
        technicalMax_kg: null,
      },
      {
        id: 'bak',
        label: spec.axleCount === 3 ? 'Trippelaxel' : 'Boggi',
        kind: spec.axleCount === 3 ? 'triple' : 'bogie',
        axleIds: rearIds,
        share: { kind: 'fixed', shares: rearShares },
        shareBasis: 'total',
        shareUncertainty: 0.03,
        technicalMax_kg: null,
      },
    ],
    weights: {
      kerb_kg: spec.tare_kg,
      grossTechnical_kg: null,
      payloadMax_kg: null,
      tareMeasuredWithLifted: [],
      tareCogHeight_mm: 1080,
      tareCogLateral_mm: 0,
    },
    rearOverhang_mm: Math.max(0, mm(boxRearFromKingpin_m - lastAxle_m)),
    cargoSpace: {
      front_mm: mm(-spec.frontOverhangFromHitch_m + 0.05),
      length_mm: mm(spec.boxLength_m - 0.1),
      width_mm: mm(spec.boxWidth_m - 0.1),
      height_mm: mm(spec.height_m - spec.floorHeight_m - 0.12),
      floorHeight_mm: mm(spec.floorHeight_m),
    },
    coupling: {
      kind: 'kingpin',
      position_mm: 0,
      dValue_kN: null,
      dcValue_kN: null,
      vValue_kN: null,
      maxVertical_kg: null,
      maxTrailer_kg: null,
    },
    uncertainty: { tarePerAxle_kg: 150, axlePosition_mm: 20, cargoMassFraction: 0.02, cargoPosition_mm: 30 },
    provenance: {
      'weights.kerb_kg': { status: 'estimated', note: 'Antagen tjänstevikt för typpåhängsvagn (ej registrerat fordon).' },
      'weights.grossTechnical_kg': { status: 'unknown', note: 'Typfordon – teknisk totalvikt ej fastställd.' },
      cargoSpace: { status: 'estimated', note: 'Innermått ur typpåhängsvagnens skåp (5 cm väggtjocklek antagen).' },
    },
    notes: [
      'ANTAGET TYPSLÄP – ej registrerat fordon. Tekniska axel- och totalvikter redovisas som "kan inte fastställas".',
      'Kingpin-lasten U beräknas exakt via momentjämvikt och förs vidare till framförvarande vändskiva (dragbil, link-trailer eller dolly).',
    ],
  };

  hctProfileCache.set(key, profile);
  return profile;
}

export interface HctUnitAnalysisEntry {
  spec: ArticulatedUnitSpec;
  profile: VehicleProfile | null;
  analysis: Analysis | null;
  ldm: DeckUtilization | null;
  /** True om enhetsplatsen använder en egen sparad påhängsvagnsprofil */
  isCustom: boolean;
  /** Verkligt registreringsnummer om egen profil, annars null */
  registration: string | null;
}

export interface HctCombinationAnalysis {
  presetId: HctPresetId;
  tractorAnalysis: Analysis;
  cascade: KingpinCascadeResult;
  units: HctUnitAnalysisEntry[];
  multiCombination: MultiUnitCombinationResult;
  hct: HctEvaluationResult;
  sweptPath: MultiSweptPathResult;
  trainFee: FullTrainOverloadFee;
  totalLdm: DeckUtilization;
  /** Totallängd från dragfordonets front till bakersta släpets bakstam [m] */
  totalLength_m: number;
  /** Sammanlagd lastlängd [m] */
  cargoLength_m: number;
  /** Vikt per kopplad enhet [kg] (i samma ordning som resolvedUnits, för 3D-fysiken) */
  unitMasses_kg: number[];
  /** Sammanvägd verklig tyngdpunktshöjd över mark per kopplad enhet [m] (tara + lastade kollin, för F15 krängningsfysik) */
  unitCogHeights_m: number[];
  /** Sammanvägt tyngdpunktsavstånd bakom respektive enhets främre koppling [m] (tara + lastade kollin, för P1 kördynamik) */
  unitCogFromHitch_m: number[];
  /** Vertikal kingpin-/kopplingslast U som verkar på dragfordonet (för körfysiken i buildTestDriveData) */
  tractorCouplingLoads: PointLoad[];
  /** Upplösta enhetsspecifikationer (inkl. ev. egna påhängsvagnar) för 3D, fysik och rutt */
  resolvedUnits: readonly ArticulatedUnitSpec[];
  /** True om minst en kopplad påhängsvagn är en egen registrerad profil */
  hasCustomSemis: boolean;
  /** True om SAMTLIGA kopplade enheter i fordonståget är egna registrerade profiler (t.ex. semi136 med egen semi; false om antagen dolly ingår) */
  allUnitsCustom: boolean;
  /** Karta slotId → registreringsnummer för kopplade egna påhängsvagnar */
  customSemiRegs: Partial<Record<string, string>>;
}

/**
 * Uppdrags-/kontraktspremisser för utrustningskrav i TSFS 2025:17 och bredd 2,56–2,60 m.
 * SPELPREMISSER som måste anges i uppdragets följesedel – används aldrig för att fylla i
 * okänd fordonsdata i fritt läge.
 */
export interface HctEquipmentPremises {
  /** TSFS 2025:17 7 §: fordon med ≤ 3 axlar förutsätts ha stabilitetssystem (ESC) */
  hasEsc?: boolean;
  /** TSFS 2025:17 9 §: samtliga fordon förutsätts ha EBS med ABS och bromsanpassning */
  hasEbs?: boolean;
  /** TSFS 2025:17 6 §: styrande axel bakom drivaxel förutsätts vara hastighetslåst > 40 km/h (false = OK) */
  hasNonFrontSteerOver40?: boolean;
  /** TrF 4 kap. 17/17 f §: fordon > 2,55 m förutsätts vara temperaturkontrollerat */
  isTemperatureControlled?: boolean;
  /** TSFS 2025:17 18/36/43 §§: sammankopplingen förutsätts uppfylla TSFS 2019:127 */
  couplingMeetsTsfs2019_127?: boolean;
}

const physicalRearCoupling_m = (u: ArticulatedUnitSpec, hasChild: boolean): number | null => {
  if (u.hitchToRearCoupling_m !== null) return u.hitchToRearCoupling_m;
  if (!hasChild) return null;
  return Math.max(u.hitchToAxle_m, u.boxLength_m - u.frontOverhangFromHitch_m - 0.8);
};

/**
 * Fullständig statisk, juridisk och ekonomisk analys av ett vändskive- eller HCT-fordonståg
 * (semi136, nordic27, bdouble32, adouble34) inklusive kingpin-kaskad, 4 kap. 12–13 & 17–17 f §§,
 * TSFS 2025:17, UNECE R55 § 2.6.1 D-värde, flerledad svepbredd och överlastavgift.
 */
export function analyzeHctCombination(p: {
  tractor: VehicleProfile;
  tractorItems: CargoItem[];
  presetId: HctPresetId;
  unitItems: Record<string, CargoItem[]>;
  roadClass: RoadClass;
  routeAllowance?: HctRouteAllowance;
  lifted: string[];
  couplingPos_m?: number | null;
  samples?: number;
  /** Valfria uttalade spelpremisser (endast uppdrag/kontrakt med följesedel; null/undefined i fritt läge) */
  equipmentPremises?: HctEquipmentPremises | null;
  /** Valfria egna registrerade påhängsvagnar per lastbar enhetsplats (`S1`, `L1`, `S2`) */
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
}): HctCombinationAnalysis {
  const preset = HCT_PRESETS[p.presetId];
  const resolvedUnits = resolveHctUnits(p.presetId, p.customSemis);
  const activeTractorAxles = p.tractor.axles
    .filter((a) => !p.lifted.includes(a.id))
    .sort((a, b) => a.position_mm - b.position_mm);
  const firstTractorAxle_m = (activeTractorAxles[0]?.position_mm ?? 0) / 1000;
  const lastTractorAxle_m = (activeTractorAxles[activeTractorAxles.length - 1]?.position_mm ?? 0) / 1000;
  const profileCoupling_m = p.tractor.coupling?.position_mm != null ? p.tractor.coupling.position_mm / 1000 : null;
  const couplingPos_m = p.couplingPos_m ?? profileCoupling_m ?? TRAILER_COUPLING_PREMISE_M;

  // 1. Samla nyttolast & tyngdpunkt per kopplad enhet ur dess verkligt placerade kollin
  const payloads: UnitPayloadInput[] = resolvedUnits.map((u) => {
    if (u.boxLength_m <= 0) return { payload_kg: 0, payloadCogFromHitch_m: u.tareCogFromHitch_m };
    const items = (p.unitItems[u.id] ?? []).filter((it) => it.loaded);
    const x0 = -u.frontOverhangFromHitch_m + 0.05;
    let mass = 0;
    let mom = 0;
    for (const it of items) {
      const c = itemCog(it);
      mass += it.mass;
      mom += it.mass * (x0 + c.u);
    }
    return {
      payload_kg: mass,
      payloadCogFromHitch_m: mass > 1e-6 ? mom / mass : u.tareCogFromHitch_m,
    };
  });

  // 2. Exakt statisk kingpin-kaskad (bakifrån → framåt)
  const cascade = solveKingpinCascade(resolvedUnits, payloads);

  // 3. Analysera dragfordonet med vertikal kingpin-/stödlast på vändskivan/kroken
  const tractorCouplingLoads: PointLoad[] =
    cascade.tractorCouplingLoad_kg > 0
      ? [
          {
            id: '__hct_kingpin_U',
            forceN: kgToN(cascade.tractorCouplingLoad_kg),
            x: couplingPos_m,
            y: 0,
            z: p.tractor.coupling?.kind === 'fifth_wheel' ? 1.22 : 0.85,
          },
        ]
      : [];
  const tractorAnalysis = analyze(p.tractor, p.tractor.category === 'tractor' ? [] : p.tractorItems, {
    roadClass: p.roadClass,
    lifted: p.lifted,
    samples: p.samples ?? 0,
    ...(tractorCouplingLoads.length ? { extraLoads: tractorCouplingLoads } : {}),
  });

  // 4. Analysera varje lastbar enhet individuellt (inkl. ev. bakre kingpin-last på link-trailer)
  const customSemiRegs: Partial<Record<string, string>> = {};
  const unitEntries: HctUnitAnalysisEntry[] = resolvedUnits.map((u, idx) => {
    if (u.boxLength_m <= 0) {
      return { spec: u, profile: null, analysis: null, ldm: null, isCustom: false, registration: null };
    }
    const cs = p.customSemis?.[u.id] ?? null;
    if (cs) customSemiRegs[u.id] = cs.registration;
    const prof = cs ? customSemiToProfile(cs, u.id) : hctUnitProfile(u);
    const items = p.unitItems[u.id] ?? [];
    const rearIn = cascade.units[idx]?.receivedFromRear_kg ?? 0;
    const rearCouplingX = physicalRearCoupling_m(u, idx < resolvedUnits.length - 1);
    const extra: PointLoad[] =
      rearIn > 0 && rearCouplingX !== null
        ? [{ id: '__rear_kingpin', forceN: kgToN(rearIn), x: rearCouplingX, y: 0, z: 1.22 }]
        : [];
    const an = analyze(prof, items, {
      roadClass: p.roadClass,
      lifted: [],
      samples: p.samples ?? 0,
      ...(extra.length ? { extraLoads: extra } : {}),
    });
    const ldm = deckUtilization(items, cargoSpaceOf(prof), prof.weights.payloadMax_kg);
    return {
      spec: u,
      profile: prof,
      analysis: an,
      ldm,
      isCustom: cs !== null,
      registration: cs ? cs.registration : null,
    };
  });

  const hasCustomSemis = unitEntries.some((e) => e.isCustom);
  const allUnitsCustom = unitEntries.length > 0 && unitEntries.every((e) => e.isCustom);

  // 5. Samla axelkedja & kopplingsavstånd för evaluateMultiUnitCombination (TrF 4 kap. 12–13 §§ & R55)
  const multiUnits: ChainedUnitSpec[] = [];
  let prevLastAxleX = lastTractorAxle_m;
  let prevCouplingX = couplingPos_m;
  let maxRearEndX = lastTractorAxle_m + (p.tractor.rearOverhang_mm ?? 850) / 1000;

  for (let i = 0; i < resolvedUnits.length; i++) {
    const u = resolvedUnits[i]!;
    const cRes = cascade.units[i]!;
    const halfSpan = ((u.axleCount - 1) * u.axleSpread_m) / 2;
    const firstAxleFromHitch = u.hitchToAxle_m - halfSpan;
    const firstAxleX = prevCouplingX + firstAxleFromHitch;
    const couplingAxleSpacing_m = Math.max(0, firstAxleX - prevLastAxleX);
    const axlePositions_m = Array.from({ length: u.axleCount }, (_, k) => k * u.axleSpread_m);
    const grpKind = u.axleCount === 3 ? 'triple' : 'bogie';
    multiUnits.push({
      id: u.id,
      label: u.label,
      kind: u.kind === 'dolly' ? 'dolly' : 'semi_trailer',
      gross_kg: cRes.ownGross_kg,
      transferredLoadForward_kg: cRes.transferredForward_kg,
      couplingAxleSpacing_m,
      axlePositions_m,
      axleLoads_kg: cRes.perAxleLoads_kg,
      frontGroupKind: grpKind,
      rearGroupKind: grpKind,
    });
    prevLastAxleX = firstAxleX + (u.axleCount - 1) * u.axleSpread_m;
    const unitRearX =
      u.boxLength_m > 0
        ? prevCouplingX + (u.boxLength_m - u.frontOverhangFromHitch_m)
        : prevLastAxleX + 0.6;
    if (unitRearX > maxRearEndX) maxRearEndX = unitRearX;
    const rearC = physicalRearCoupling_m(u, i < resolvedUnits.length - 1);
    if (rearC !== null) prevCouplingX += rearC;
  }

  const tractorFrontOverhang_m = Math.max(
    1.1,
    (p.tractor.dimensions?.length_mm ?? 6950) / 1000 - lastTractorAxle_m - (p.tractor.rearOverhang_mm ?? 850) / 1000,
  );
  const totalLength_m = Math.round((tractorFrontOverhang_m + (maxRearEndX - firstTractorAxle_m)) * 100) / 100;
  const tractorCargoLen_m = p.tractor.category === 'tractor' ? 0 : p.tractor.cargoSpace.length_mm / 1000;
  const cargoLength_m =
    Math.round(
      (tractorCargoLen_m + resolvedUnits.reduce((s, u) => s + u.boxLength_m, 0)) * 100,
    ) / 100;

  const tractorOwnGross_kg = Math.max(0, tractorAnalysis.gross.nominal - Math.max(0, cascade.tractorCouplingLoad_kg));
  const multiCombination = evaluateMultiUnitCombination({
    vehicle: p.tractor,
    roadClass: p.roadClass,
    lifted: p.lifted,
    tractorAxleLoads_kg: Object.fromEntries(tractorAnalysis.axles.map((a) => [a.id, a.load])),
    tractorOwnGross_kg,
    units: multiUnits,
  });

  // 6. HCT-längd, bredd, TSFS 2018:40 (> 64 t och ≤ 25,25 m) samt TSFS 2025:17 (> 25,25 m)
  const routeAllowance: HctRouteAllowance =
    p.routeAllowance ?? (totalLength_m > 25.25 || preset.nominalTotalLength_m > 25.25 ? 'hct_345m' : 'public_road');
  const tractorWidth_m = p.tractor.dimensions?.width_mm != null ? p.tractor.dimensions.width_mm / 1000 : null;
  const maxWidth_m = Math.max(tractorWidth_m ?? 0, ...resolvedUnits.map((u) => u.boxWidth_m));

  // F11: Temperaturkontroll får ALDRIG härledas ur bredden (> 2,55 m). Pröva varje enhet som överskrider 2,55 m.
  let isTempControlled: boolean | null = false;
  const wideUnitsTemp: (boolean | null)[] = [];
  if (tractorWidth_m != null && tractorWidth_m > 2.55 + 1e-6) {
    wideUnitsTemp.push(p.tractor.isTemperatureControlled ?? null);
  }
  for (const u of resolvedUnits) {
    if (u.boxWidth_m > 2.55 + 1e-6) {
      wideUnitsTemp.push(u.isTemperatureControlled ?? null);
    }
  }
  if (wideUnitsTemp.length > 0) {
    if (wideUnitsTemp.some((x) => x === false)) isTempControlled = false;
    else if (wideUnitsTemp.every((x) => x === true)) isTempControlled = true;
    else isTempControlled = null;
  }

  const drivenAxleCount = activeTractorAxles.filter((a) => a.driven).length;
  const drivenAxleLoad_kg = tractorAnalysis.axles
    .filter((a) => !a.lifted && p.tractor.axles.find((ax) => ax.id === a.id)?.driven)
    .reduce((s, a) => s + a.load, 0);

  // Samla delmått (F13) och enhetsgeometri (F4 / F14) för TrF 17/17 f §§ och TSFS 2025:17
  const motorVehicleLength_m = p.tractor.dimensions?.length_mm != null ? p.tractor.dimensions.length_mm / 1000 : null;
  const semiUnits = resolvedUnits.filter((u) => u.kind === 'semi_trailer' || u.kind === 'link_trailer');
  const maxKingpinToRear_m =
    semiUnits.length > 0
      ? Math.max(...semiUnits.map((u) => Math.max(u.boxLength_m - u.frontOverhangFromHitch_m, u.hitchToRearCoupling_m ?? 0)))
      : undefined;
  const maxKingpinToFrontRadius_m =
    semiUnits.length > 0
      ? Math.max(...semiUnits.map((u) => Math.hypot(u.frontOverhangFromHitch_m, u.boxWidth_m / 2)))
      : undefined;

  // 6 §: styrande axel bakom drivaxel (t.ex. medstyrande stödaxel A3 på 6×2) → okänt om hastighetslåst > 40 km/h → null
  const firstDrivePos = activeTractorAxles.find((a) => a.driven)?.position_mm ?? Infinity;
  const hasRearSteerAxle = activeTractorAxles.some((a) => a.steered === true && a.position_mm > firstDrivePos);
  const eqPrem = p.equipmentPremises ?? null;
  const hasNonFrontSteerOver40: boolean | null = hasRearSteerAxle
    ? (eqPrem?.hasNonFrontSteerOver40 ?? null)
    : false;
  const effIsTempControlled: boolean | null =
    isTempControlled === null && eqPrem?.isTemperatureControlled !== undefined
      ? eqPrem.isTemperatureControlled
      : isTempControlled;

  const firstAxleFromHitchOf = (u: ArticulatedUnitSpec) => u.hitchToAxle_m - ((u.axleCount - 1) * u.axleSpread_m) / 2;
  const lastAxleFromHitchOf = (u: ArticulatedUnitSpec) => u.hitchToAxle_m + ((u.axleCount - 1) * u.axleSpread_m) / 2;
  const frontSemi = preset.combinationKind === 'a_double' ? resolvedUnits[0] : undefined;
  const linkUnit = resolvedUnits.find((u) => u.kind === 'link_trailer');
  const rearSemi = resolvedUnits[resolvedUnits.length - 1];

  const hct = evaluateHct({
    combinationKind: preset.combinationKind,
    routeAllowance,
    roadClass: p.roadClass,
    totalLength_m,
    cargoLength_m,
    motorVehicleLength_m,
    maxKingpinToRear_m,
    maxKingpinToFrontRadius_m,
    width_m: tractorWidth_m === null && maxWidth_m <= 0 ? null : maxWidth_m,
    isTemperatureControlled: effIsTempControlled,
    trainGross_kg: multiCombination.trainGross_kg,
    drivenAxleCount,
    drivenAxleLoad_kg,
    enginePower_kW: p.tractor.powertrain?.power_kW ?? null,
    tractorAxleCount: activeTractorAxles.length,
    minTrailerAxleCount: Math.min(...resolvedUnits.map((u) => u.axleCount)),
    hasNonFrontSteerOver40,
    hasEsc: eqPrem?.hasEsc ?? null,
    hasEbs: eqPrem?.hasEbs ?? null,
    tractorCouplingD_kN: p.tractor.coupling?.dValue_kN ?? null,
    tractorCouplingDc_kN: p.tractor.coupling?.dcValue_kN ?? null,
    tractorCouplingV_kN: p.tractor.coupling?.vValue_kN ?? null,
    ...(eqPrem?.couplingMeetsTsfs2019_127 !== undefined ? { couplingMeetsTsfs2019_127: eqPrem.couplingMeetsTsfs2019_127 } : {}),
    unitGeometry: {
      ...(frontSemi
        ? {
            frontSemiAxleCount: frontSemi.axleCount,
            frontSemiKingpinToFirstAxle_m: firstAxleFromHitchOf(frontSemi),
            frontSemiLastAxleToCoupling_m:
              frontSemi.hitchToRearCoupling_m != null
                ? frontSemi.hitchToRearCoupling_m - lastAxleFromHitchOf(frontSemi)
                : null,
            frontSemiLiftableFirstAxle: frontSemi.liftableFirstAxle ?? null,
            frontSemiSteeredLastAxle: frontSemi.steeredLastAxleUpTo30kmh ?? null,
          }
        : {}),
      ...(linkUnit
        ? {
            linkAxleCount: linkUnit.axleCount,
            linkKingpinToFirstAxle_m: firstAxleFromHitchOf(linkUnit),
            linkKingpinToRear_m: Math.max(
              linkUnit.boxLength_m - linkUnit.frontOverhangFromHitch_m,
              linkUnit.hitchToRearCoupling_m ?? 0,
            ),
            linkLiftableFirstAxle: linkUnit.liftableFirstAxle ?? null,
            linkSteeredLastAxle: linkUnit.steeredLastAxleUpTo30kmh ?? null,
          }
        : {}),
      ...(rearSemi && rearSemi.kind === 'semi_trailer'
        ? {
            rearSemiKingpinToFirstAxle_m: firstAxleFromHitchOf(rearSemi),
          }
        : {}),
    },
  });

  // 7. Flerledad svepbredd (12,5 m yttre radie → kontrollera 5,3 m inre radie)
  const tractorRearCenter_m =
    activeTractorAxles.length >= 2
      ? (activeTractorAxles[1]!.position_mm + activeTractorAxles[activeTractorAxles.length - 1]!.position_mm) / 2000
      : lastTractorAxle_m;
  const sweptPath = multiJointSweptPath(
    Math.max(2.5, tractorRearCenter_m - firstTractorAxle_m),
    tractorFrontOverhang_m,
    (p.tractor.dimensions?.width_mm ?? 2550) / 1000,
    couplingPos_m - tractorRearCenter_m,
    resolvedUnits,
    12.5,
  );

  // 8. Fullständig överlastavgift enligt lag (1972:435) 2–5 §§ & sammanlagd LDM
  const totalTrailerAxles = resolvedUnits.reduce((s, u) => s + u.axleCount, 0);
  const trainGrossChecks = multiCombination.checks.filter(
    (c) => c.id === 'multi.legal.gross' || c.id === 'multi.tech.train',
  );
  const trainOverKg = trainGrossChecks.reduce(
    (m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m),
    0,
  );

  // Samla samtliga 2 §-enheter (axel, boggi, trippelaxel) från dragbil, dolly och alla släp
  const axleAndGroupUnits: OverloadUnit[] = [];
  if (tractorAnalysis.evaluation) {
    const trkFee = overloadFee(p.tractor, tractorAnalysis.evaluation, p.lifted);
    for (const line of trkFee.axleLines) {
      const nAx = Math.max(1, Math.round(line.deductionKg / 1000));
      axleAndGroupUnits.push({ label: `Dragbil ${line.label}`, overKg: line.overKg, axles: nAx });
    }
  }
  for (let i = 0; i < resolvedUnits.length; i++) {
    const u = resolvedUnits[i]!;
    const entry = unitEntries[i];
    for (let k = 0; k < u.axleCount; k++) {
      const legalCk = multiCombination.checks.find((c) => c.id === `multi.legal.axle.${u.id}.A${k + 1}`);
      const techCk = entry?.analysis?.evaluation?.checks.find((c) => c.id === `tech.axle.B${k + 1}`);
      const lims = [legalCk?.limit, techCk?.limit].filter((x): x is number => x != null);
      if (lims.length > 0 && legalCk) {
        const over = legalCk.value - Math.min(...lims);
        if (over > 0) axleAndGroupUnits.push({ label: `${u.label} A${k + 1}`, overKg: over, axles: 1 });
      }
    }
    const grpCk = multiCombination.checks.find((c) => c.id === `multi.legal.group.${u.id}`);
    const techGrpCk = entry?.analysis?.evaluation?.checks.find((c) => c.id.startsWith('tech.group.'));
    const grpLims = [grpCk?.limit, techGrpCk?.limit].filter((x): x is number => x != null);
    if (grpLims.length > 0 && grpCk) {
      const over = grpCk.value - Math.min(...grpLims);
      if (over > 0) axleAndGroupUnits.push({ label: `${u.label} ${u.axleCount === 3 ? 'trippel' : 'boggi'}`, overKg: over, axles: u.axleCount });
    }
  }

  // Samla 4 § 2 st. bruttoviktsöverlaster per ingående fordon (dragbil + varje lastbar enhet)
  const vehicleGrossOverloads: { label: string; overKg: number; axles: number }[] = [];
  const trkGrossCks =
    tractorAnalysis.evaluation?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
  const trkGrossOver = trkGrossCks.reduce(
    (m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m),
    0,
  );
  vehicleGrossOverloads.push({ label: 'Dragbil', overKg: trkGrossOver, axles: activeTractorAxles.length });
  for (const e of unitEntries) {
    const gCks =
      e.analysis?.evaluation?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
    const gOver = gCks.reduce(
      (m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m),
      0,
    );
    vehicleGrossOverloads.push({ label: e.spec.label, overKg: gOver, axles: e.spec.axleCount });
  }

  const trainFee = fullTrainOverloadFee({
    trainOverKg,
    totalTrainAxles: activeTractorAxles.length + totalTrailerAxles,
    vehicleGrossOverloads,
    axleAndGroupUnits,
  });

  const ldmParts: DeckUtilization[] = [];
  if (p.tractor.category !== 'tractor') {
    ldmParts.push(deckUtilization(p.tractorItems, cargoSpaceOf(p.tractor), p.tractor.weights.payloadMax_kg));
  }
  for (const e of unitEntries) {
    if (e.ldm) ldmParts.push(e.ldm);
  }
  const totalLdm = combineUtilization(ldmParts);
  const unitMasses_kg = cascade.units.map((u) => Math.round(u.ownGross_kg));
  // F15: Sammanvägd verklig tyngdpunktshöjd över mark per kopplad enhet (tara + varje lastat kolli)
  const unitCogHeights_m = resolvedUnits.map((u) => {
    const tareH = u.kind === 'dolly' ? 0.62 : Math.max(0.75, u.floorHeight_m * 0.78);
    if (u.boxLength_m <= 0) return Math.round(tareH * 1000) / 1000;
    const items = (p.unitItems[u.id] ?? []).filter((it) => it.loaded);
    let mSum = u.tare_kg;
    let mzSum = u.tare_kg * tareH;
    for (const it of items) {
      const c = itemCog(it);
      mSum += it.mass;
      mzSum += it.mass * (u.floorHeight_m + c.w);
    }
    return Math.round((mSum > 1e-6 ? mzSum / mSum : tareH) * 1000) / 1000;
  });
  // P1: Sammanvägt längsläge för tyngdpunkt bakom främre koppling per kopplad enhet (tara + last)
  const unitCogFromHitch_m = resolvedUnits.map((u, idx) => {
    const pl = payloads[idx] ?? { payload_kg: 0, payloadCogFromHitch_m: u.tareCogFromHitch_m };
    const mSum = u.tare_kg + Math.max(0, pl.payload_kg);
    const mxSum = u.tare_kg * u.tareCogFromHitch_m + Math.max(0, pl.payload_kg) * pl.payloadCogFromHitch_m;
    return Math.round((mSum > 1e-6 ? mxSum / mSum : u.tareCogFromHitch_m) * 1000) / 1000;
  });

  return {
    presetId: p.presetId,
    tractorAnalysis,
    tractorCouplingLoads,
    cascade,
    units: unitEntries,
    multiCombination,
    hct,
    sweptPath,
    trainFee,
    totalLdm,
    totalLength_m,
    cargoLength_m,
    unitMasses_kg,
    unitCogHeights_m,
    unitCogFromHitch_m,
    resolvedUnits,
    hasCustomSemis,
    allUnitsCustom,
    customSemiRegs,
  };
}

// ============================================================================
// Kontrollvägning för hela fordonståg (bil + släp och 1–3-ledat HCT-ekipage)
// ============================================================================

const roundScale = (kg: number) => Math.round(kg / SCALE_RESOLUTION_KG) * SCALE_RESOLUTION_KG;

function combinationCheckToCheck(c: CombinationCheck, idOverride?: string): Check {
  return {
    id: idOverride ?? c.id,
    category: c.category,
    label: c.label,
    value: { nominal: c.value, low: c.value, high: c.value },
    limit: c.limit,
    status: c.status,
    margin: c.limit != null ? c.limit - c.value : null,
    message: c.message,
    source: c.source,
  };
}

export interface TrainWeighingResult {
  weighing: Weighing;
  /** Dragbilens vägda axelavläsningar för 3D-axelvågen */
  tractorReadings: { id: string; kg: number; lifted: boolean }[];
  /** Hela fordonstågets vägda bruttovikt [kg] */
  trainGrossKg: number;
}

/**
 * Fullständig kontrollvägning för bil + lastbart typsläp (centralaxelkärra eller fullsläp):
 * väger släpet, för över den vägda stödlasten S till dragbilens krok, prövar hela fordonståget
 * (inkl. tågvikt 4 kap. 12–13 §§) och beräknar en gemensam lag (1972:435) 2–5 §§ överlastavgift.
 */
export function weighEkipage(p: {
  truck: VehicleProfile;
  truckItems: CargoItem[];
  trailerId: LoadableTrailerId;
  trailerItems: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  couplingPos_m?: number | null;
  otherExtraLoads?: PointLoad[];
  trailerOverride?: TrailerChassisOverride | null;
  customTrailer?: CustomTrailerProfile | null;
  truckDoubleDeck?: DoubleDeckConfig | null;
  truckThermoWall?: ThermoWallConfig | null;
  trailerDoubleDeck?: DoubleDeckConfig | null;
  trailerThermoWall?: ThermoWallConfig | null;
  seed: number;
}): TrainWeighingResult | null {
  const nominal = analyzeEkipage({ ...p, samples: 0 });
  const trProf = nominal.ekipage.trailerProfile;
  const isFull = trProf.category === 'full_trailer';

  const wTrailer = weigh(trProf, p.trailerItems, { roadClass: p.roadClass, lifted: [] }, (p.seed ^ 0x9e3779b9) >>> 0);
  if (!wTrailer) return null;

  const weighedS = isFull ? 0 : (wTrailer.axles.find((a) => a.id === 'K')?.kg ?? 0);
  const couplingPos_m = nominal.ekipage.couplingPos_m;
  const extraLoads = [...(p.otherExtraLoads ?? []), ...(isFull ? [] : trailerCouplingExtraLoad(weighedS, couplingPos_m))];

  const wTruck = weigh(
    p.truck,
    p.truckItems,
    { roadClass: p.roadClass, lifted: p.lifted, ...(extraLoads.length ? { extraLoads } : {}) },
    p.seed,
  );
  if (!wTruck) return null;

  // Bygg kombinationskontroll på de faktiskt vägda axellasterna (inkl. 4 § tågvikt!)
  const baseSp = p.customTrailer
    ? customTrailerToSpec(p.customTrailer, p.trailerOverride)
    : applyTrailerSpecOverride(TRAILER_PRESETS[p.trailerId], p.trailerOverride);
  const lay = trailerAxleLayout(p.trailerId, p.trailerOverride, p.customTrailer);
  const real = lay.axles.filter((a) => !a.coupling);
  const activeTruck = p.truck.axles.filter((a) => !p.lifted.includes(a.id)).sort((a, b) => a.position_mm - b.position_mm);
  const lastTruckX = (activeTruck[activeTruck.length - 1]?.position_mm ?? 0) / 1000;
  const frontGroupKind = baseSp.bogieSpread_m >= LEGAL_BOGIE_MAX_SPACING_M - 1e-9 ? 'single' : 'bogie';
  const comb = evaluateCombination({
    vehicle: p.truck,
    roadClass: p.roadClass,
    lifted: p.lifted,
    truckAxleLoads_kg: Object.fromEntries(wTruck.axles.map((a) => [a.id, a.kg])),
    truckGross_kg: wTruck.gross.kg - Math.max(0, weighedS),
    trailer: {
      kind: isFull ? 'full_trailer' : 'center_axle_trailer',
      gross_kg: wTrailer.gross.kg,
      couplingAxleSpacing_m: Math.max(0, couplingPos_m - lastTruckX) + lay.firstRealAxle_m,
      axlePositions_m: real.map((a) => a.xFromHitch - lay.firstRealAxle_m),
      axleLoads_kg: real.map((a) => wTrailer.axles.find((x) => x.id === a.id)?.kg ?? 0),
      frontGroupKind,
      verticalLoad_kg: isFull ? null : Math.max(0, weighedS),
      bodyLength_m: baseSp.boxLength_m,
      drawbarLength_m: isFull ? null : baseSp.hitchToAxle_m,
      ...(p.customTrailer
        ? {
            couplingD_kN: p.customTrailer.couplingD_kN,
            couplingDc_kN: p.customTrailer.couplingDc_kN,
            couplingV_kN: p.customTrailer.couplingV_kN,
            maxVertical_kg: p.customTrailer.maxVertical_kg,
          }
        : {}),
    },
  });

  const grossCks = comb.checks.filter((c) => c.id === 'comb.legal.gross' || c.id === 'comb.tech.train');
  const trainOverKg = grossCks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);
  const truckGrossOverKg = wTruck.evaluation.checks
    .filter((c) => c.category !== 'advisory' && c.id.includes('gross'))
    .reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m), 0);
  const trGrossOverKg = comb.checks
    .filter((c) => c.id === 'comb.legal.trailerGross' || c.id === 'comb.tech.trailer')
    .reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);

  const trainChecks: Check[] = comb.checks
    .filter((c) => c.id === 'comb.legal.gross' || c.id === 'comb.tech.train' || c.id === 'comb.legal.spacing')
    .map((c) => combinationCheckToCheck(c, c.id === 'comb.tech.train' ? 'comb.tech.gross.train' : c.id));

  const weighedTrainGross = Math.round(comb.trainGross_kg);
  const weighing = mergeWeighings(wTruck, wTrailer, {
    trainGrossKg: weighedTrainGross,
    trainGrossCalculated: nominal.ekipage.combination.trainGross_kg,
    trainOverKg,
    totalTrainAxles: activeTruck.length + real.length,
    truckAxles: activeTruck.length,
    trailerAxles: real.length,
    truckGrossOverKg,
    trailerGrossOverKg: trGrossOverKg,
    trainChecks,
  });

  return {
    weighing,
    tractorReadings: wTruck.axles.map((a) => ({ id: a.id, kg: a.kg, lifted: a.lifted })),
    trainGrossKg: weighedTrainGross,
  };
}

/**
 * Fullständig kontrollvägning för vändskive- eller 1–3-ledat HCT-fordonståg (semi136, nordic27, bdouble32, adouble34):
 * väger samtliga påhängsvagnar och dolly bakifrån → framåt med osäkerhetsstickprov, för den vägda
 * kingpin-lasten U in på dragbilens vändskiva, prövar hela fordonståget enligt 4 kap. 12–13 §§ och
 * beräknar en gemensam lag (1972:435) 2–5 §§ överlastavgift.
 */
export function weighHctCombination(p: {
  tractor: VehicleProfile;
  tractorItems: CargoItem[];
  presetId: HctPresetId;
  unitItems: Record<string, CargoItem[]>;
  roadClass: RoadClass;
  routeAllowance?: HctRouteAllowance;
  lifted: string[];
  couplingPos_m?: number | null;
  equipmentPremises?: HctEquipmentPremises | null;
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  seed: number;
}): TrainWeighingResult | null {
  const nominal = analyzeHctCombination({ ...p, samples: 0 });
  const resolvedUnits = nominal.resolvedUnits;
  const activeTractorAxles = p.tractor.axles
    .filter((a) => !p.lifted.includes(a.id))
    .sort((a, b) => a.position_mm - b.position_mm);
  const lastTractorAxle_m = (activeTractorAxles[activeTractorAxles.length - 1]?.position_mm ?? 0) / 1000;
  const profileCoupling_m = p.tractor.coupling?.position_mm != null ? p.tractor.coupling.position_mm / 1000 : null;
  const couplingPos_m = p.couplingPos_m ?? profileCoupling_m ?? TRAILER_COUPLING_PREMISE_M;

  // 1. Väg varje kopplad enhet bakifrån → framåt så kingpin-lasten U kaskaderas verklighetstroget
  interface WeighedUnitInfo {
    spec: ArticulatedUnitSpec;
    weighing: Weighing | null;
    axleLoads_kg: number[];
    transferredForward_kg: number;
    ownGross_kg: number;
  }
  const unitResults: (WeighedUnitInfo | null)[] = resolvedUnits.map(() => null);
  let carriedForwardKg = 0;

  for (let i = resolvedUnits.length - 1; i >= 0; i--) {
    const u = resolvedUnits[i]!;
    const unitSeed = (p.seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
    if (u.boxLength_m > 0) {
      const cs = p.customSemis?.[u.id] ?? null;
      const prof = cs ? customSemiToProfile(cs, u.id) : hctUnitProfile(u);
      const items = p.unitItems[u.id] ?? [];
      const rearCouplingX = physicalRearCoupling_m(u, i < resolvedUnits.length - 1);
      const rearExtra: PointLoad[] =
        carriedForwardKg > 0 && rearCouplingX !== null
          ? [{ id: '__rear_kingpin', forceN: kgToN(carriedForwardKg), x: rearCouplingX, y: 0, z: 1.22 }]
          : [];
      const wu = weigh(
        prof,
        items,
        { roadClass: p.roadClass, lifted: [], ...(rearExtra.length ? { extraLoads: rearExtra } : {}) },
        unitSeed,
      );
      if (!wu) return null;
      const kKg = wu.axles.find((a) => a.id === 'K')?.kg ?? 0;
      const rearAx = wu.axles.filter((a) => a.id !== 'K').map((a) => a.kg);
      const ownGross = Math.max(0, wu.gross.kg - Math.max(0, carriedForwardKg));
      unitResults[i] = {
        spec: u,
        weighing: wu,
        axleLoads_kg: rearAx,
        transferredForward_kg: kKg,
        ownGross_kg: ownGross,
      };
      carriedForwardKg = kKg;
    } else {
      // Dolly: bär sin egen tara (±150 kg osäkerhet) + den vägda kingpin-lasten bakifrån, fördelat på dollyns axlar
      const rng = mulberry32(unitSeed);
      const tarePerturbed = Math.max(500, u.tare_kg + (rng() * 2 - 1) * 150);
      const totalDolly = tarePerturbed + Math.max(0, carriedForwardKg);
      const shareOffset = u.axleCount === 2 ? (rng() * 2 - 1) * 0.03 : 0;
      const axleLoads: number[] = [];
      for (let k = 0; k < u.axleCount; k++) {
        const share = u.axleCount === 2 ? (k === 0 ? 0.5 + shareOffset : 0.5 - shareOffset) : 1 / u.axleCount;
        axleLoads.push(roundScale(totalDolly * share));
      }
      const weighedOwn = Math.max(0, axleLoads.reduce((s, x) => s + x, 0) - Math.max(0, carriedForwardKg));
      unitResults[i] = {
        spec: u,
        weighing: null,
        axleLoads_kg: axleLoads,
        transferredForward_kg: 0,
        ownGross_kg: weighedOwn,
      };
      carriedForwardKg = 0;
    }
  }

  // 2. Väg dragfordonet MED den vägda kingpin-/kopplingslasten U på vändskivan
  const tractorCouplingLoads: PointLoad[] =
    carriedForwardKg > 0
      ? [
          {
            id: '__hct_kingpin_U',
            forceN: kgToN(carriedForwardKg),
            x: couplingPos_m,
            y: 0,
            z: p.tractor.coupling?.kind === 'fifth_wheel' ? 1.22 : 0.85,
          },
        ]
      : [];
  const wTractor = weigh(
    p.tractor,
    p.tractor.category === 'tractor' ? [] : p.tractorItems,
    {
      roadClass: p.roadClass,
      lifted: p.lifted,
      ...(tractorCouplingLoads.length ? { extraLoads: tractorCouplingLoads } : {}),
    },
    p.seed,
  );
  if (!wTractor) return null;

  // 3. Utvärdera hela det vägda fordonståget via evaluateMultiUnitCombination
  const multiUnits: ChainedUnitSpec[] = [];
  let prevLastAxleX = lastTractorAxle_m;
  let prevCouplingX = couplingPos_m;
  for (let i = 0; i < resolvedUnits.length; i++) {
    const u = resolvedUnits[i]!;
    const wr = unitResults[i]!;
    const halfSpan = ((u.axleCount - 1) * u.axleSpread_m) / 2;
    const firstAxleFromHitch = u.hitchToAxle_m - halfSpan;
    const firstAxleX = prevCouplingX + firstAxleFromHitch;
    const couplingAxleSpacing_m = Math.max(0, firstAxleX - prevLastAxleX);
    const axlePositions_m = Array.from({ length: u.axleCount }, (_, k) => k * u.axleSpread_m);
    const grpKind = u.axleCount === 3 ? 'triple' : 'bogie';
    multiUnits.push({
      id: u.id,
      label: u.label,
      kind: u.kind === 'dolly' ? 'dolly' : 'semi_trailer',
      gross_kg: wr.ownGross_kg,
      transferredLoadForward_kg: wr.transferredForward_kg,
      couplingAxleSpacing_m,
      axlePositions_m,
      axleLoads_kg: wr.axleLoads_kg,
      frontGroupKind: grpKind,
      rearGroupKind: grpKind,
    });
    prevLastAxleX = firstAxleX + (u.axleCount - 1) * u.axleSpread_m;
    const rearC = physicalRearCoupling_m(u, i < resolvedUnits.length - 1);
    if (rearC !== null) prevCouplingX += rearC;
  }

  const tractorOwnGross_kg = Math.max(0, wTractor.gross.kg - Math.max(0, carriedForwardKg));
  const multiComb = evaluateMultiUnitCombination({
    vehicle: p.tractor,
    roadClass: p.roadClass,
    lifted: p.lifted,
    tractorAxleLoads_kg: Object.fromEntries(wTractor.axles.map((a) => [a.id, a.kg])),
    tractorOwnGross_kg,
    units: multiUnits,
  });

  // 4. Samla axelrader, grupprader och kontroller för WeighingReport (dragbil + dolly + alla påhängsvagnar)
  const allAxles: AxleReading[] = [...wTractor.axles];
  const allGroups = [...wTractor.groups];
  const allChecks: Check[] = wTractor.evaluation.checks.map((c) =>
    c.category !== 'advisory' && c.id.includes('gross')
      ? { ...c, id: `truck.${c.id.replace(/gross/gi, 'total')}`, label: `Dragbil: ${c.label}` }
      : c,
  );
  const allOver: Check[] = [...wTractor.over];

  const axleAndGroupUnits: OverloadUnit[] = wTractor.fee.axleLines.map((l) => ({
    label: `Dragbil ${l.label}`,
    overKg: l.overKg,
    axles: Math.max(1, Math.round(l.deductionKg / 1000)),
  }));
  const vehicleGrossOverloads: { label: string; overKg: number; axles: number }[] = [
    {
      label: 'Dragbil',
      overKg: wTractor.evaluation.checks
        .filter((c) => c.category !== 'advisory' && c.id.includes('gross'))
        .reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m), 0),
      axles: activeTractorAxles.length,
    },
  ];
  const allUnknown: string[] = [...wTractor.fee.unknown];

  for (let i = 0; i < resolvedUnits.length; i++) {
    const u = resolvedUnits[i]!;
    const wr = unitResults[i]!;
    const nomCascade = nominal.cascade.units[i]!;
    const axPrefix = u.kind === 'dolly' ? 'D' : 'B';
    const unitTag = u.id;

    for (let k = 0; k < u.axleCount; k++) {
      const axKey = `${unitTag} ${axPrefix}${k + 1}`;
      const kgVal = wr.axleLoads_kg[k] ?? 0;
      const calcVal = nomCascade.perAxleLoads_kg[k] ?? kgVal;
      allAxles.push({
        id: axKey,
        label: `${u.label} axel ${k + 1}`,
        lifted: false,
        kg: kgVal,
        calculated: calcVal,
      });
      const mcAx = multiComb.checks.find((c) => c.id === `multi.legal.axle.${u.id}.A${k + 1}`);
      if (mcAx) {
        const ck = combinationCheckToCheck(mcAx, `legal.axle.${axKey}`);
        allChecks.push(ck);
        if (ck.limit !== null && ck.status === 'over') {
          allOver.push(ck);
          axleAndGroupUnits.push({ label: `${u.label} A${k + 1}`, overKg: ck.value.nominal - ck.limit, axles: 1 });
        }
      }
    }

    const grpIds = Array.from({ length: u.axleCount }, (_, k) => `${axPrefix}${k + 1}`).join('+');
    const grpKey = `${unitTag} ${grpIds}`;
    const grpKg = wr.axleLoads_kg.reduce((s, x) => s + x, 0);
    const grpCalc = nomCascade.perAxleLoads_kg.reduce((s, x) => s + x, 0);
    allGroups.push({
      id: grpKey,
      label: `${unitTag} ${u.axleCount === 3 ? 'Trippel' : 'Boggi'} ${grpIds}`,
      kg: grpKg,
      calculated: grpCalc,
    });
    const mcGrp = multiComb.checks.find((c) => c.id === `multi.legal.group.${u.id}`);
    if (mcGrp) {
      const ck = combinationCheckToCheck(mcGrp, `legal.group.${grpKey}`);
      allChecks.push(ck);
      if (ck.limit !== null && ck.status === 'over') {
        allOver.push(ck);
        axleAndGroupUnits.push({
          label: `${u.label} ${u.axleCount === 3 ? 'trippel' : 'boggi'}`,
          overKg: ck.value.nominal - ck.limit,
          axles: u.axleCount,
        });
      }
    }

    if (wr.weighing) {
      const uGrossOver = wr.weighing.evaluation.checks
        .filter((c) => c.category !== 'advisory' && c.id.includes('gross'))
        .reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value.nominal - c.limit)) : m), 0);
      vehicleGrossOverloads.push({ label: u.label, overKg: uGrossOver, axles: u.axleCount });
      for (const c of wr.weighing.over) {
        if (c.id.includes('gross') || c.id.startsWith('tech.')) {
          allOver.push({ ...c, id: `${u.id}.${c.id.replace(/gross/gi, 'total')}`, label: `${u.label}: ${c.label}` });
        }
      }
      allUnknown.push(...wr.weighing.fee.unknown.map((x) => `${u.id} ${x}`));
    }
  }

  // Fordonstågets bruttovikt och kopplingskontroller (4 kap. 12–13 §§)
  const trainChecks = multiComb.checks
    .filter(
      (c) =>
        c.id === 'multi.legal.gross' ||
        c.id === 'multi.tech.train' ||
        c.id.startsWith('multi.legal.spacing.') ||
        c.id.startsWith('multi.legal.negativeCoupling.'),
    )
    .map((c) => combinationCheckToCheck(c, c.id === 'multi.tech.train' ? 'multi.tech.gross.train' : c.id));
  allChecks.push(...trainChecks);
  for (const tc of trainChecks) {
    if (tc.limit !== null && tc.status === 'over') allOver.push(tc);
  }

  const totalTrailerAxles = resolvedUnits.reduce((s, u) => s + u.axleCount, 0);
  const trainGrossCks = multiComb.checks.filter((c) => c.id === 'multi.legal.gross' || c.id === 'multi.tech.train');
  const trainOverKg = trainGrossCks.reduce((m, c) => (c.limit != null ? Math.max(m, Math.max(0, c.value - c.limit)) : m), 0);

  const fullFee = fullTrainOverloadFee({
    trainOverKg,
    totalTrainAxles: activeTractorAxles.length + totalTrailerAxles,
    vehicleGrossOverloads,
    axleAndGroupUnits,
  });

  const weighedTrainGross = Math.round(multiComb.trainGross_kg);
  const weighing: Weighing = {
    seed: p.seed,
    axles: allAxles,
    groups: allGroups,
    gross: { kg: weighedTrainGross, calculated: nominal.multiCombination.trainGross_kg },
    evaluation: {
      ...wTractor.evaluation,
      checks: allChecks,
    },
    over: allOver,
    fee: {
      total: fullFee.total,
      axleBased: fullFee.axleBased,
      grossBased: Math.max(fullFee.trainBased, fullFee.perVehicleSum),
      basis: fullFee.total === 0 ? null : fullFee.governingBasis === 'axle' ? 'axle' : 'gross',
      axleLines: fullFee.axleLines,
      grossLines: fullFee.trainLines,
      unknown: allUnknown,
    },
  };

  return {
    weighing,
    tractorReadings: wTractor.axles.map((a) => ({ id: a.id, kg: a.kg, lifted: a.lifted })),
    trainGrossKg: weighedTrainGross,
  };
}
