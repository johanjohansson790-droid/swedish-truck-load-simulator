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
import { overloadFee, trainOverloadFee, type OverloadFee, type TrainOverloadFee } from './game/weighing';
import { TRAILER_PRESETS, type TrailerPresetId, type TrailerSpec } from './physics/trailer';
import type { PointLoad } from './physics/types';
import { kgToN } from './physics/units';
import { evaluateCombination, type CombinationInput, type CombinationResult, type TrailerSpec as CombTrailerSpec } from './regulations/combination';
import {
  applyTrailerSpecOverride,
  LEGAL_BOGIE_MAX_SPACING_M,
  pruneTrailerOverride,
  type TrailerChassisOverride,
} from './vehicles/chassisLab';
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

/** Axellayout ur typsläpets geometri (samma mått som 3D-modellen och provkörningen). */
export function trailerAxleLayout(id: LoadableTrailerId, override?: TrailerChassisOverride | null): TrailerAxleLayout {
  const sp = applyTrailerSpecOverride(TRAILER_PRESETS[id], override);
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
): TrailerSpec {
  const base = applyTrailerSpecOverride(TRAILER_PRESETS[id], override);
  const lay = trailerAxleLayout(id, override);
  const d = TRAILER_UNIT_DATA[id];
  const loaded = items.filter((i) => i.loaded);
  const mass = Math.max(d.tare_kg, a.gross.nominal);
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
  // Tyngdpunktshöjd och tröghet: tomt släp (skalat ur typsläpet) + varje kolli
  const x0 = base.drawbarLength_m + 0.05;
  const floor = base.floorHeight_m;
  const halfW = (base.boxWidth_m - 0.1) / 2;
  let mz = d.tare_kg * d.tareCogHeight_m;
  let izz = base.izz_kgm2 * (d.tare_kg / base.mass_kg);
  let ixx = base.ixx_kgm2 * (d.tare_kg / base.mass_kg);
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
  const cogHeight_m = mz / Math.max(1, d.tare_kg + loaded.reduce((s, i) => s + i.mass, 0));
  return {
    ...base,
    mass_kg: Math.round(mass),
    couplingLoad_kg,
    hitchToCog_m,
    ...(frontAxleShare !== undefined ? { frontAxleShare } : {}),
    cogHeight_m: Math.max(base.rollAxisHeight_m + 0.25, cogHeight_m),
    izz_kgm2: Math.max(20_000, izz),
    ixx_kgm2: Math.max(8_000, ixx),
    note: `Lastat ${base.short} (verklig kolliplacering, ${loaded.length} kollin) – antaget typsläp, ej registrerad profil.`,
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
}): CombinationInput {
  const base = applyTrailerSpecOverride(TRAILER_PRESETS[p.trailerId], p.trailerOverride);
  const lay = trailerAxleLayout(p.trailerId, p.trailerOverride);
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
  /** Valfria påbyggnadstillbehör (dubbla lastplan & 2-zons mellanvägg) */
  truckDoubleDeck?: DoubleDeckConfig | null;
  truckThermoWall?: ThermoWallConfig | null;
  trailerDoubleDeck?: DoubleDeckConfig | null;
  trailerThermoWall?: ThermoWallConfig | null;
}): { truckAnalysis: Analysis; ekipage: EkipageAnalysis } {
  const trProf = trailerProfile(p.trailerId, p.trailerOverride);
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
  const loadedSpec = loadedTrailerSpec(p.trailerId, p.trailerItems, trAn, p.trailerOverride);

  return {
    truckAnalysis: truckAn,
    ekipage: {
      trailerId: p.trailerId,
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
