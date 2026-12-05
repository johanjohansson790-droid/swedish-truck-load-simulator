/**
 * Smart Hel-ekipagefördelare (Auto-split Bil + Släp / HCT S1 + S2 / L1 + S2 / Bil + S1).
 *
 * Ren TypeScript-modul (noll Three.js / React):
 *  - Fördelar olåsta kollin över fordonstågets lastbara enheter enligt flera deterministiska
 *    strategier (kapacitetsbalans, tungt bak, tungt fram, stopp-gruppering samt befintlig split).
 *  - Löser kopplingskaskaden strikt BAKIFRÅN → FRAMÅT så att stödlast S (centralaxelsläp) eller
 *    bakre kingpinlast U (B-dubbel S2 → L1) alltid matas exakt in i framförvarande enhets optimering.
 *  - Verifierar varje slutkandidat med den exakta hel-ekipagemotorn (`analyzeEkipage` respektive
 *    `analyzeHctCombination`) utan att någonsin försvaga lagkrav eller dölja obestämda gränser.
 */
import type { Analysis } from '../analysis';
import type { DoubleDeckConfig } from '../cargo/doubleDeck';
import { deckUtilization } from '../cargo/ldm';
import { cargoSpaceOf, type RoadClass } from '../cargo/scenario';
import type { ThermoWallConfig } from '../cargo/thermoWall';
import type { CargoItem } from '../cargo/types';
import { HCT_PRESETS, type HctPresetId } from '../physics/multiArticulation';
import type { PointLoad } from '../physics/types';
import { kgToN } from '../physics/units';
import type { CheckStatus as Status } from '../regulations/evaluate';
import type { HctRouteAllowance } from '../regulations/hct';
import {
  analyzeEkipage,
  analyzeHctCombination,
  couplingLoadOf,
  hctUnitProfile,
  resolveHctUnits,
  trailerCouplingExtraLoad,
  trailerProfile,
  TRAILER_COUPLING_PREMISE_M,
  type EkipageAnalysis,
  type HctCombinationAnalysis,
  type HctEquipmentPremises,
  type LoadableTrailerId,
} from '../trailerUnit';
import type { TrailerChassisOverride } from '../vehicles/chassisLab';
import { customSemiToProfile, type CustomSemiProfile } from '../vehicles/semiBuilder';
import { customTrailerToProfile, type CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';
import { optimize, type CouplingBounds, type Plan } from './optimize';

export interface EkipageTrainOptimizeInput {
  mode: 'ekipage';
  truck: VehicleProfile;
  trailerId: LoadableTrailerId;
  customTrailer?: CustomTrailerProfile | null;
  trailerOverride?: TrailerChassisOverride | null;
  truckItems: CargoItem[];
  trailerItems: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  couplingPos_m?: number | null;
  otherExtraLoads?: PointLoad[];
  truckDoubleDeck?: DoubleDeckConfig | null;
  truckThermoWall?: ThermoWallConfig | null;
  trailerDoubleDeck?: DoubleDeckConfig | null;
  trailerThermoWall?: ThermoWallConfig | null;
  /** Ta med olastade kollin på kajen i fördelningen (default true) */
  includeDockItems?: boolean;
  /** Valfria nyimporterade kollin som ska fördelas (ersätter eller läggs till ovanpå olåst gods) */
  incomingItems?: CargoItem[];
  /** Om incomingItems anges: true = ersätt befintliga olåsta kollin; false = lägg till */
  replaceExisting?: boolean;
}

export interface HctTrainOptimizeInput {
  mode: 'hct';
  tractor: VehicleProfile;
  presetId: HctPresetId;
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  tractorItems: CargoItem[];
  hctUnitItems: Record<string, CargoItem[]>;
  roadClass: RoadClass;
  lifted: string[];
  couplingPos_m?: number | null;
  routeAllowance?: HctRouteAllowance;
  equipmentPremises?: HctEquipmentPremises | null;
  includeDockItems?: boolean;
  incomingItems?: CargoItem[];
  replaceExisting?: boolean;
}

export type TrainOptimizeInput = EkipageTrainOptimizeInput | HctTrainOptimizeInput;

export interface TrainUnitSummary {
  unitId: string;
  label: string;
  vehicle: VehicleProfile;
  items: CargoItem[];
  loadedCount: number;
  dockCount: number;
  payload_kg: number;
  ldm: number;
  cargoCog: { x: number; y: number } | null;
  axleText: string;
  status: Status;
}

export interface TrainSplitSummary {
  /** Sammanslagen juridisk status över dragfordon, släp/HCT-enheter, kombinations- och HCT-regler */
  legalStatus: Status;
  /** Sant om vikter, axlar, tågbruttovikt och kopplingslast är helt utan överlast (oavsett ev. okända utrustningskrav) */
  weightsLegal: boolean;
  totalOverloadKg: number;
  minAxleMarginKg: number;
  trainGross_kg: number;
  trainGrossLimit_kg: number | null;
  couplingLabel: string | null;
  couplingLoad_kg: number | null;
  couplingOk: boolean;
  driveShare: number;
  totalLdm: number;
  unplacedCount: number;
  unitSummaries: TrainUnitSummary[];
}

export interface TrainSplitPlan {
  id: string;
  title: string;
  description: string;
  strategy: string;
  /** Färdigplacerade kollin per enhets-id (`truck`/`trailer` eller `truck`/`S1`/`L1`/`S2`) */
  unitItems: Record<string, CargoItem[]>;
  ekipageResult?: { truckAnalysis: Analysis; ekipage: EkipageAnalysis };
  hctResult?: HctCombinationAnalysis;
  summary: TrainSplitSummary;
  pros: string[];
  cons: string[];
}

export interface TrainOptimizeResult {
  plans: TrainSplitPlan[];
  evaluated: number;
  message: string;
}

interface LoadableSlot {
  id: string;
  label: string;
  vehicle: VehicleProfile;
  lifted: string[];
  fixedItems: CargoItem[];
  keptDockItems: CargoItem[];
  /** Ungefärlig nyttolastkapacitet [kg] för viktbalans-heuristik */
  capacityKg: number;
  /** Effektiv flakyta [m²] */
  floorAreaM2: number;
  /** Kopplingsgräns när enheten optimeras ensam */
  couplingBounds?: CouplingBounds;
}

const WORST_ORDER: Record<Status, number> = { ok: 0, near: 1, indeterminate: 2, over: 3 };
const worstStatus = (...list: (Status | undefined)[]): Status => {
  let w: Status = 'ok';
  for (const s of list) {
    if (s && WORST_ORDER[s] > WORST_ORDER[w]) w = s;
  }
  return w;
};

function fitsPhysically(item: CargoItem, vehicle: VehicleProfile): boolean {
  const sp = cargoSpaceOf(vehicle);
  const ok0 = item.length <= sp.length + 1e-6 && item.width <= sp.width + 1e-6;
  const ok90 = item.width <= sp.length + 1e-6 && item.length <= sp.width + 1e-6;
  const okH = sp.height === null || item.height <= sp.height + 1e-6;
  return (ok0 || ok90) && okH;
}

function estimateCapacityKg(v: VehicleProfile): number {
  if (v.weights.payloadMax_kg != null && v.weights.payloadMax_kg > 0) return v.weights.payloadMax_kg;
  if (v.weights.grossTechnical_kg != null && v.weights.grossTechnical_kg > v.weights.kerb_kg) {
    return v.weights.grossTechnical_kg - v.weights.kerb_kg;
  }
  // Grov kapacitetsschablon utifrån verkliga axlar (enbart för initial kandidat-split, verifieras alltid mot fysikmotorn!)
  const realAxles = v.axles.filter((a) => !a.coupling).length;
  return Math.max(8_000, realAxles * 7_500 - v.weights.kerb_kg * 0.25);
}

function itemArea(it: CargoItem): number {
  return it.length * it.width;
}

interface PartitionCandidate {
  id: string;
  strategy: string;
  itemsA: CargoItem[];
  itemsB: CargoItem[];
  unplaced: CargoItem[];
}

/**
 * Skapa en mångfald deterministiska fördelningar av den olåsta kollispoolen mellan två lastbara enheter A (fram) och B (bak).
 */
function buildPartitions(
  pool: readonly CargoItem[],
  slotA: LoadableSlot,
  slotB: LoadableSlot,
  existingOrigin: Map<string, string>,
): PartitionCandidate[] {
  const fixedMassA = slotA.fixedItems.reduce((s, i) => s + i.mass, 0);
  const fixedMassB = slotB.fixedItems.reduce((s, i) => s + i.mass, 0);
  const fixedAreaA = slotA.fixedItems.reduce((s, i) => s + itemArea(i), 0);
  const fixedAreaB = slotB.fixedItems.reduce((s, i) => s + itemArea(i), 0);
  const maxAreaA = Math.max(0.5, slotA.floorAreaM2 * 0.995 - fixedAreaA);
  const maxAreaB = Math.max(0.5, slotB.floorAreaM2 * 0.995 - fixedAreaB);

  const availCapA = Math.max(1000, slotA.capacityKg - fixedMassA);
  const availCapB = Math.max(1000, slotB.capacityKg - fixedMassB);
  const capRatioA = availCapA / (availCapA + availCapB);

  // Separera kollin som fysiskt bara får plats på den ena enheten
  const onlyA: CargoItem[] = [];
  const onlyB: CargoItem[] = [];
  const free: CargoItem[] = [];
  const impossible: CargoItem[] = [];
  for (const it of pool) {
    const fA = fitsPhysically(it, slotA.vehicle);
    const fB = fitsPhysically(it, slotB.vehicle);
    if (fA && fB) free.push(it);
    else if (fA) onlyA.push(it);
    else if (fB) onlyB.push(it);
    else impossible.push(it);
  }

  const runGreedy = (
    id: string,
    strategy: string,
    ordered: readonly CargoItem[],
    chooseFirst: (it: CargoItem, state: { massA: number; massB: number; areaA: number; areaB: number }) => 'A' | 'B',
  ): PartitionCandidate => {
    const itemsA: CargoItem[] = [...onlyA];
    const itemsB: CargoItem[] = [...onlyB];
    const unplaced: CargoItem[] = [...impossible];
    let massA = fixedMassA + onlyA.reduce((s, i) => s + i.mass, 0);
    let massB = fixedMassB + onlyB.reduce((s, i) => s + i.mass, 0);
    let areaA = onlyA.reduce((s, i) => s + itemArea(i), 0);
    let areaB = onlyB.reduce((s, i) => s + itemArea(i), 0);

    for (const it of ordered) {
      const a = itemArea(it);
      const pref = chooseFirst(it, { massA, massB, areaA, areaB });
      const canA = areaA + a <= maxAreaA + 1e-6;
      const canB = areaB + a <= maxAreaB + 1e-6;
      if (pref === 'A') {
        if (canA) {
          itemsA.push(it);
          massA += it.mass;
          areaA += a;
        } else if (canB) {
          itemsB.push(it);
          massB += it.mass;
          areaB += a;
        } else {
          unplaced.push(it);
        }
      } else {
        if (canB) {
          itemsB.push(it);
          massB += it.mass;
          areaB += a;
        } else if (canA) {
          itemsA.push(it);
          massA += it.mass;
          areaA += a;
        } else {
          unplaced.push(it);
        }
      }
    }
    return { id, strategy, itemsA, itemsB, unplaced };
  };

  const heavyFirst = [...free].sort((a, b) => b.mass - a.mass || itemArea(b) - itemArea(a));
  const totalPoolMass = free.reduce((s, i) => s + i.mass, 0) + fixedMassA + fixedMassB + onlyA.reduce((s, i) => s + i.mass, 0) + onlyB.reduce((s, i) => s + i.mass, 0);

  const cands: PartitionCandidate[] = [];

  // 1. Kapacitets- och viktkvotsstrategier runt enheternas nyttolastkvot
  const ratios = [
    { id: 'ratio-cap', lbl: 'Kapacitetsbalanserad', r: capRatioA },
    { id: 'ratio-low', lbl: 'Avlastad fram / tyngre bak', r: Math.max(0.18, capRatioA - 0.14) },
    { id: 'ratio-high', lbl: 'Tyngre fram / lättare bak', r: Math.min(0.82, capRatioA + 0.14) },
    { id: 'ratio-50', lbl: '50/50 viktbalans', r: 0.5 },
  ];
  for (const rt of ratios) {
    const targetA = totalPoolMass * rt.r;
    const targetB = totalPoolMass * (1 - rt.r);
    cands.push(
      runGreedy(rt.id, rt.lbl, heavyFirst, (_it, st) => {
        const remA = targetA - st.massA;
        const remB = targetB - st.massB;
        return remA >= remB ? 'A' : 'B';
      }),
    );
  }

  // 2. Tungt bak (lägger tyngsta kollin på B tills B nått målvikt/yta, lättare på A)
  cands.push(
    runGreedy('heavy-rear', 'Tyngsta kollin bak', heavyFirst, (_it, st) => {
      const targetB = Math.min(slotB.capacityKg * 0.92, totalPoolMass * Math.max(0.58, 1 - capRatioA + 0.1));
      return st.massB < targetB && st.areaB < maxAreaB * 0.9 ? 'B' : 'A';
    }),
  );

  // 3. Tungt fram (lägger tyngsta kollin på A för maximalt drivgrepp / när släpet är lätt)
  cands.push(
    runGreedy('heavy-front', 'Tyngsta kollin fram', heavyFirst, (_it, st) => {
      const targetA = Math.min(slotA.capacityKg * 0.92, totalPoolMass * Math.max(0.55, capRatioA + 0.12));
      return st.massA < targetA && st.areaA < maxAreaA * 0.9 ? 'A' : 'B';
    }),
  );

  // 4. Stopp-grupperade fördelningar när lossningsstopp finns
  const stops = [...new Set(free.map((i) => i.stop).filter((s): s is number => s !== null))].sort((a, b) => a - b);
  if (stops.length >= 2) {
    // Tidiga stopp bak (B), sena stopp fram (A) — så man öppnar bakre enheten först på rundan!
    const stopAsc = [...free].sort((a, b) => (a.stop ?? 99) - (b.stop ?? 99) || b.mass - a.mass);
    const stopDesc = [...free].sort((a, b) => (b.stop ?? 0) - (a.stop ?? 0) || b.mass - a.mass);
    const midIdx = Math.ceil(stops.length / 2);
    const earlySet = new Set(stops.slice(0, midIdx));

    cands.push(
      runGreedy('stop-early-rear', 'Tidiga stopp bak / sena fram', stopAsc, (it) =>
        it.stop !== null && earlySet.has(it.stop) ? 'B' : 'A',
      ),
    );
    cands.push(
      runGreedy('stop-early-front', 'Tidiga stopp fram / sena bak', stopDesc, (it) =>
        it.stop !== null && earlySet.has(it.stop) ? 'A' : 'B',
      ),
    );
  }

  // 5. Behåll nuvarande enhetstillhörighet (referenskandidat om bägge enheterna redan har kollin)
  const hasOriginA = free.some((i) => existingOrigin.get(i.id) === slotA.id);
  const hasOriginB = free.some((i) => existingOrigin.get(i.id) === slotB.id);
  if (hasOriginA && hasOriginB) {
    cands.push(
      runGreedy('keep-units', 'Behåll nuvarande enheter (optimera placering)', free, (it) =>
        existingOrigin.get(it.id) === slotB.id ? 'B' : 'A',
      ),
    );
  }

  // Deduplicera identiska partitioner (samma mängd kolli-id på A och B)
  const uniq: PartitionCandidate[] = [];
  const seen = new Set<string>();
  for (const c of cands) {
    const sig = `${c.itemsA.map((i) => i.id).sort().join(',')}|${c.itemsB.map((i) => i.id).sort().join(',')}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    uniq.push(c);
  }
  return uniq;
}

/**
 * Optimera placeringen på en enskild enhet; om radpackningen trots areakontroll inte ryms p.g.a.
 * ojämn radbredd eller låsta kollin, lyft försiktigt ut minsta olåsta kolli till kajen tills en giltig
 * placering hittas (aldrig tyst borttappat!).
 */
function optimizeUnitWithFallback(opts: {
  vehicle: VehicleProfile;
  fixed: CargoItem[];
  assigned: CargoItem[];
  keptDock: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  extraLoads?: PointLoad[];
  couplingBounds?: CouplingBounds;
  doubleDeck?: DoubleDeckConfig | null;
  thermoWall?: ThermoWallConfig | null;
}): { plan: Plan | null; items: CargoItem[]; overflow: CargoItem[] } {
  const spaceLen = cargoSpaceOf(opts.vehicle).length;
  const toPlace = opts.assigned.map((it) => ({ ...it, loaded: true, u: 0, v: 0, w: 0 }));
  const hasStops = toPlace.some((i) => i.stop !== null);
  const offsetStep = hasStops ? (spaceLen > 10 ? 0.8 : 0.5) : (spaceLen > 10 ? 0.5 : 0.3);
  const overflow: CargoItem[] = [];

  if (toPlace.length === 0) {
    const items = [...opts.fixed, ...opts.keptDock];
    return { plan: null, items, overflow };
  }

  // Prova full uppsättning först; vid behov trimma lättaste kolli stegvis (max 6 försök)
  let current = [...toPlace];
  for (let attempt = 0; attempt < 7; attempt++) {
    const res = optimize({
      vehicle: opts.vehicle,
      items: [...opts.fixed, ...current, ...opts.keptDock],
      roadClass: opts.roadClass,
      lifted: opts.lifted,
      extraLoads: opts.extraLoads,
      couplingBounds: opts.couplingBounds,
      doubleDeck: opts.doubleDeck,
      thermoWall: opts.thermoWall,
      offsetStep,
    });
    if (res.plans.length > 0) {
      return { plan: res.plans[0]!, items: res.plans[0]!.items, overflow };
    }
    if (current.length <= 1) break;
    // Ta bort det kolli med lägst vikt (el. störst yta vid lika vikt) till overflow
    let dropIdx = 0;
    for (let i = 1; i < current.length; i++) {
      if (current[i]!.mass < current[dropIdx]!.mass) dropIdx = i;
    }
    const [dropped] = current.splice(dropIdx, 1);
    if (dropped) overflow.push({ ...dropped, loaded: false, u: 0, v: 0, w: 0 });
  }

  return {
    plan: null,
    items: [...opts.fixed, ...opts.keptDock, ...toPlace.map((i) => ({ ...i, loaded: false })), ...overflow],
    overflow: [...toPlace.map((i) => ({ ...i, loaded: false })), ...overflow],
  };
}

function summarizeAxles(a: Analysis): string {
  return a.axles
    .filter((x) => !x.lifted)
    .map((x) => `${x.id} ${Math.round(x.load).toLocaleString('sv-SE')} kg`)
    .join(' · ');
}

function collectAnalysisMargins(a: Analysis): { overloadKg: number; minMarginKg: number; minRelMargin: number } {
  let overloadKg = 0;
  let minMarginKg = Infinity;
  let minRelMargin = Infinity;
  for (const c of a.evaluation?.checks ?? []) {
    if (c.category === 'advisory' || c.isMinimum || c.limit === null || c.status === 'indeterminate') continue;
    const m = c.limit - c.value.nominal;
    if (m < minMarginKg) minMarginKg = m;
    if (c.limit > 0 && m / c.limit < minRelMargin) minRelMargin = m / c.limit;
    if (m < 0) overloadKg += -m;
  }
  return { overloadKg, minMarginKg, minRelMargin };
}

function drivenShareOf(v: VehicleProfile, a: Analysis): number {
  const gross = a.gross.nominal;
  if (!(gross > 0)) return 0;
  const drive = v.axles
    .filter((ax) => ax.driven)
    .reduce((s, ax) => {
      const r = a.axles.find((x) => x.id === ax.id);
      return s + (r && !r.lifted ? r.load : 0);
    }, 0);
  return drive / gross;
}

interface ScoredCandidate {
  plan: TrainSplitPlan;
  minRelMargin: number;
  rearMassShare: number;
}

function evaluateEkipageCandidate(
  inp: EkipageTrainOptimizeInput,
  cand: PartitionCandidate,
  slotA: LoadableSlot,
  slotB: LoadableSlot,
): ScoredCandidate | null {
  // 1. Optimera SLÄPET (B) först → exakt stödlast S på kroken!
  const optB = optimizeUnitWithFallback({
    vehicle: slotB.vehicle,
    fixed: slotB.fixedItems,
    assigned: cand.itemsB,
    keptDock: slotB.keptDockItems,
    roadClass: inp.roadClass,
    lifted: [],
    couplingBounds: slotB.couplingBounds,
    doubleDeck: inp.trailerDoubleDeck,
    thermoWall: inp.trailerThermoWall,
  });

  const isFull = slotB.vehicle.category === 'full_trailer';
  const rawS = isFull ? 0 : optB.plan ? couplingLoadOf(optB.plan.analysis) : 0;
  const profilePosM = inp.truck.coupling?.position_mm != null ? inp.truck.coupling.position_mm / 1000 : null;
  const couplingPos_m = inp.couplingPos_m ?? profilePosM ?? TRAILER_COUPLING_PREMISE_M;
  const couplingExtra = isFull ? [] : trailerCouplingExtraLoad(rawS, couplingPos_m);
  const truckExtras = [...(inp.otherExtraLoads ?? []), ...couplingExtra];

  // 2. Optimera DRAGBILEN (A) med stödlast S inmatad som exakt punktlast
  const optA = optimizeUnitWithFallback({
    vehicle: slotA.vehicle,
    fixed: slotA.fixedItems,
    assigned: cand.itemsA,
    keptDock: slotA.keptDockItems,
    roadClass: inp.roadClass,
    lifted: inp.lifted,
    extraLoads: truckExtras,
    doubleDeck: inp.truckDoubleDeck,
    thermoWall: inp.truckThermoWall,
  });

  // Samla ev. oplacerade kollin som olastade på kajen (aldrig borttappade)
  const overflowAll = [...cand.unplaced, ...optA.overflow, ...optB.overflow].map((i) => ({ ...i, loaded: false, u: 0, v: 0, w: 0 }));
  const finalTruckItems = [...optA.items, ...overflowAll];
  const finalTrailerItems = optB.items;

  // 3. Fullständig exakt hel-ekipageverifiering via analyzeEkipage!
  const res = analyzeEkipage({
    truck: inp.truck,
    truckItems: finalTruckItems,
    trailerId: inp.trailerId,
    trailerItems: finalTrailerItems,
    roadClass: inp.roadClass,
    lifted: inp.lifted,
    couplingPos_m,
    samples: 0,
    otherExtraLoads: inp.otherExtraLoads,
    trailerOverride: inp.trailerOverride,
    customTrailer: inp.customTrailer,
    truckDoubleDeck: inp.truckDoubleDeck,
    truckThermoWall: inp.truckThermoWall,
    trailerDoubleDeck: inp.trailerDoubleDeck,
    trailerThermoWall: inp.trailerThermoWall,
  });

  const { truckAnalysis, ekipage } = res;
  if (!truckAnalysis.ok || !ekipage.trailerAnalysis.ok) return null;

  const mA = collectAnalysisMargins(truckAnalysis);
  const mB = collectAnalysisMargins(ekipage.trailerAnalysis);

  // Kombinationskontroller (tågbruttovikt, axelavstånd, R55)
  let combOverKg = 0;
  let trainLimit: number | null = null;
  for (const c of ekipage.combination.checks) {
    if (c.id === 'comb.legal.gross' || c.id === 'comb.tech.train') {
      if (c.limit != null) trainLimit = trainLimit === null ? c.limit : Math.min(trainLimit, c.limit);
    }
    if (c.limit != null && c.status === 'over' && c.unit === 'kg') {
      combOverKg += Math.max(0, c.value - c.limit);
    }
  }

  const maxS = slotB.couplingBounds?.maxKg ?? null;
  const minS = slotB.couplingBounds?.minKg ?? 50;
  const actualS = ekipage.couplingLoad_kg;
  const couplingOk = isFull ? true : actualS >= minS && (maxS === null || actualS <= maxS);

  const totalOverloadKg = mA.overloadKg + mB.overloadKg + combOverKg;
  const minAxleMarginKg = Math.min(mA.minMarginKg, mB.minMarginKg);
  const minRelMargin = Math.min(mA.minRelMargin, mB.minRelMargin);
  const driveShare = drivenShareOf(inp.truck, truckAnalysis);

  const truckStatus = truckAnalysis.evaluation?.legal ?? 'indeterminate';
  const trailerStatus = ekipage.trailerAnalysis.evaluation?.legal ?? 'indeterminate';
  const legalStatus = worstStatus(truckStatus, trailerStatus, ekipage.combination.legal, !couplingOk ? 'over' : 'ok');
  const weightsLegal = totalOverloadKg <= 0.5 && couplingOk && ekipage.combination.legal !== 'over';

  const truckPayload = finalTruckItems.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0);
  const trailerPayload = finalTrailerItems.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0);
  const totalPayload = Math.max(1, truckPayload + trailerPayload);

  const pros: string[] = [];
  const cons: string[] = [];
  if (weightsLegal) {
    pros.push(`Hela ekipaget klarar axel-, boggi- och tågbruttoviktsgränserna (${Math.round(ekipage.combination.trainGross_kg).toLocaleString('sv-SE')} kg).`);
  } else if (totalOverloadKg > 0.5) {
    cons.push(`Sammanlagd överlast i ekipaget: ${Math.round(totalOverloadKg).toLocaleString('sv-SE')} kg.`);
  }
  if (Number.isFinite(minAxleMarginKg)) {
    if (minAxleMarginKg >= 0) {
      pros.push(`Minsta axel-/gruppmarginal: ${Math.round(minAxleMarginKg).toLocaleString('sv-SE')} kg.`);
    } else {
      cons.push(`Axel-/gruppöverlast: ${Math.round(-minAxleMarginKg).toLocaleString('sv-SE')} kg.`);
    }
  }
  if (!isFull) {
    const sTxt = `${Math.round(actualS).toLocaleString('sv-SE')} kg`;
    if (actualS < 0) cons.push(`Negativ (lyftande) stödlast S: ${sTxt} – risk för pendling.`);
    else if (actualS < minS) cons.push(`Låg stödlast S (${sTxt}) – bör vara minst ${minS} kg.`);
    else if (maxS !== null && actualS > maxS) cons.push(`Stödlast S (${sTxt}) överstiger maxgräns ${Math.round(maxS).toLocaleString('sv-SE')} kg.`);
    else pros.push(`Säker positiv stödlast S: ${sTxt} återkopplad på dragbilens krok.`);
  } else {
    pros.push('Fullsläp med dolly (stödlast S = 0 kg på dragbilens krok).');
  }
  if (driveShare < 0.25) cons.push(`Låg drivaxelandel på dragbilen (${(driveShare * 100).toFixed(1).replace('.', ',')} %).`);
  else pros.push(`Drivaxelandel dragbil: ${(driveShare * 100).toFixed(1).replace('.', ',')} %.`);
  if (overflowAll.length > 0) {
    cons.push(`${overflowAll.length} kolli${overflowAll.length > 1 ? 'n' : ''} fick inte plats på flaken och lämnades på kajen.`);
  }
  if (ekipage.combination.checks.some((c) => c.status === 'over' && c.unit !== 'kg')) {
    cons.push('Minst en kopplings-/R55-kontroll överskrids – se fliken Regler.');
  }

  const summary: TrainSplitSummary = {
    legalStatus,
    weightsLegal,
    totalOverloadKg,
    minAxleMarginKg,
    trainGross_kg: ekipage.combination.trainGross_kg,
    trainGrossLimit_kg: trainLimit,
    couplingLabel: isFull ? 'Fullsläp (S = 0 kg)' : `Stödlast S ${Math.round(actualS).toLocaleString('sv-SE')} kg`,
    couplingLoad_kg: isFull ? 0 : actualS,
    couplingOk,
    driveShare,
    totalLdm: ekipage.totalLdm.floorLdm,
    unplacedCount: overflowAll.length,
    unitSummaries: [
      {
        unitId: 'truck',
        label: slotA.label,
        vehicle: inp.truck,
        items: finalTruckItems,
        loadedCount: finalTruckItems.filter((i) => i.loaded).length,
        dockCount: finalTruckItems.filter((i) => !i.loaded).length,
        payload_kg: Math.round(truckPayload),
        ldm: ekipage.truckLdm.floorLdm,
        cargoCog: truckAnalysis.cargoCog,
        axleText: summarizeAxles(truckAnalysis),
        status: truckStatus,
      },
      {
        unitId: 'trailer',
        label: slotB.label,
        vehicle: ekipage.trailerProfile,
        items: finalTrailerItems,
        loadedCount: finalTrailerItems.filter((i) => i.loaded).length,
        dockCount: finalTrailerItems.filter((i) => !i.loaded).length,
        payload_kg: Math.round(trailerPayload),
        ldm: ekipage.trailerLdm.floorLdm,
        cargoCog: ekipage.trailerAnalysis.cargoCog,
        axleText: summarizeAxles(ekipage.trailerAnalysis),
        status: trailerStatus,
      },
    ],
  };

  return {
    plan: {
      id: `ekipage-${cand.id}`,
      title: cand.strategy,
      description: `${slotA.label}: ${summary.unitSummaries[0]!.loadedCount} kollin (${summary.unitSummaries[0]!.payload_kg.toLocaleString('sv-SE')} kg) · ${slotB.label}: ${summary.unitSummaries[1]!.loadedCount} kollin (${summary.unitSummaries[1]!.payload_kg.toLocaleString('sv-SE')} kg)`,
      strategy: cand.strategy,
      unitItems: { truck: finalTruckItems, trailer: finalTrailerItems },
      ekipageResult: res,
      summary,
      pros,
      cons,
    },
    minRelMargin: Number.isFinite(minRelMargin) ? minRelMargin : 0,
    rearMassShare: trailerPayload / totalPayload,
  };
}

function evaluateHctCandidate(
  inp: HctTrainOptimizeInput,
  cand: PartitionCandidate,
  slotA: LoadableSlot,
  slotB: LoadableSlot,
): ScoredCandidate | null {
  const resolvedUnits = resolveHctUnits(inp.presetId, inp.customSemis);
  const specA = resolvedUnits.find((u) => u.id === slotA.id) ?? null;

  // 1. Optimera BAKERSTA lastbara enheten (slotB: S2 eller S1 i nordic27) först!
  const optB = optimizeUnitWithFallback({
    vehicle: slotB.vehicle,
    fixed: slotB.fixedItems,
    assigned: cand.itemsB,
    keptDock: slotB.keptDockItems,
    roadClass: inp.roadClass,
    lifted: [],
    couplingBounds: slotB.couplingBounds,
  });

  // Om B vilar direkt på A:s bakre vändskiva (B-dubbel: S2 → L1), räkna ut bakre kingpinlast U_B och mata in i A!
  let extraForA: PointLoad[] | undefined;
  if (inp.presetId === 'bdouble32' && specA && specA.hitchToRearCoupling_m !== null && optB.plan) {
    const uRear = couplingLoadOf(optB.plan.analysis);
    if (uRear > 0) {
      extraForA = [{ id: '__rear_kingpin', forceN: kgToN(uRear), x: specA.hitchToRearCoupling_m, y: 0, z: 1.22 }];
    }
  }

  // 2. Optimera FRÄMRE lastbara enheten (slotA: truck i nordic27, L1 i bdouble32, S1 i adouble34)
  const optA = optimizeUnitWithFallback({
    vehicle: slotA.vehicle,
    fixed: slotA.fixedItems,
    assigned: cand.itemsA,
    keptDock: slotA.keptDockItems,
    roadClass: inp.roadClass,
    lifted: slotA.lifted,
    extraLoads: extraForA,
    couplingBounds: slotA.couplingBounds,
  });

  const overflowAll = [...cand.unplaced, ...optA.overflow, ...optB.overflow].map((i) => ({ ...i, loaded: false, u: 0, v: 0, w: 0 }));
  const finalA = [...optA.items, ...overflowAll];
  const finalB = optB.items;

  const nextTractorItems = slotA.id === 'truck' ? finalA : inp.tractorItems;
  const nextHctUnitItems: Record<string, CargoItem[]> = {
    ...inp.hctUnitItems,
    ...(slotA.id !== 'truck' ? { [slotA.id]: finalA } : {}),
    [slotB.id]: finalB,
  };

  // 3. Fullständig exakt HCT-analys inkl. kingpin-kaskad, 4 kap. 12–13 §§ & TSFS 2025:17!
  const preset = HCT_PRESETS[inp.presetId];
  const hct = analyzeHctCombination({
    tractor: inp.tractor,
    tractorItems: nextTractorItems,
    presetId: inp.presetId,
    unitItems: nextHctUnitItems,
    roadClass: inp.roadClass,
    routeAllowance: inp.routeAllowance ?? (preset.nominalTotalLength_m > 25.25 ? 'hct_345m' : 'public_road'),
    lifted: inp.lifted,
    couplingPos_m: inp.couplingPos_m ?? null,
    equipmentPremises: inp.equipmentPremises ?? null,
    customSemis: inp.customSemis ?? null,
    samples: 0,
  });

  const entryA = slotA.id === 'truck' ? null : hct.units.find((u) => u.spec.id === slotA.id) ?? null;
  const entryB = hct.units.find((u) => u.spec.id === slotB.id) ?? null;
  const anA = slotA.id === 'truck' ? hct.tractorAnalysis : entryA?.analysis ?? null;
  const anB = entryB?.analysis ?? null;
  if (!hct.tractorAnalysis.ok || !anA?.ok || !anB?.ok) return null;

  const mTr = collectAnalysisMargins(hct.tractorAnalysis);
  const mA = slotA.id === 'truck' ? mTr : collectAnalysisMargins(anA);
  const mB = collectAnalysisMargins(anB);

  let combOverKg = 0;
  let trainLimit: number | null = null;
  for (const c of hct.multiCombination.checks) {
    if (c.id === 'comb.legal.gross' || c.id === 'comb.tech.train') {
      if (c.limit != null) trainLimit = trainLimit === null ? c.limit : Math.min(trainLimit, c.limit);
    }
    if (c.limit != null && c.status === 'over' && c.unit === 'kg') {
      combOverKg += Math.max(0, c.value - c.limit);
    }
  }

  const tractorU = hct.cascade.tractorCouplingLoad_kg;
  const maxU = inp.tractor.category === 'tractor' ? (inp.tractor.coupling?.maxVertical_kg ?? null) : null;
  const allKingpinsPositive = hct.cascade.units.every((u) => u.transferredForward_kg >= -1);
  const couplingOk =
    allKingpinsPositive &&
    (inp.tractor.category !== 'tractor' || (tractorU >= 500 && (maxU === null || tractorU <= maxU)));

  const totalOverloadKg =
    (slotA.id === 'truck' ? mTr.overloadKg : mTr.overloadKg + mA.overloadKg) + mB.overloadKg + combOverKg;
  const minAxleMarginKg = Math.min(mTr.minMarginKg, mA.minMarginKg, mB.minMarginKg);
  const minRelMargin = Math.min(mTr.minRelMargin, mA.minRelMargin, mB.minRelMargin);
  const driveShare = drivenShareOf(inp.tractor, hct.tractorAnalysis);

  const statusA = anA.evaluation?.legal ?? 'indeterminate';
  const statusB = anB.evaluation?.legal ?? 'indeterminate';
  const legalStatus = worstStatus(
    hct.tractorAnalysis.evaluation?.legal,
    statusA,
    statusB,
    hct.multiCombination.legal,
    hct.hct.status,
    !couplingOk ? 'over' : 'ok',
  );
  const weightsLegal = totalOverloadKg <= 0.5 && couplingOk && hct.multiCombination.legal !== 'over';

  const payA = finalA.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0);
  const payB = finalB.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0);
  const totalPayload = Math.max(1, payA + payB);

  const pros: string[] = [];
  const cons: string[] = [];
  if (weightsLegal) {
    pros.push(
      `Alla axel-, boggi-, kingpin- och tågbruttoviktsgränser klaras (${Math.round(hct.multiCombination.trainGross_kg).toLocaleString('sv-SE')} kg).`,
    );
  } else if (totalOverloadKg > 0.5) {
    cons.push(`Sammanlagd viktöverlast i fordonståget: ${Math.round(totalOverloadKg).toLocaleString('sv-SE')} kg.`);
  }
  if (Number.isFinite(minAxleMarginKg)) {
    if (minAxleMarginKg >= 0) pros.push(`Minsta axel-/gruppmarginal: ${Math.round(minAxleMarginKg).toLocaleString('sv-SE')} kg.`);
    else cons.push(`Axel-/gruppöverlast: ${Math.round(-minAxleMarginKg).toLocaleString('sv-SE')} kg.`);
  }
  if (inp.tractor.category === 'tractor') {
    const uTxt = `${Math.round(tractorU).toLocaleString('sv-SE')} kg`;
    if (tractorU < 500) cons.push(`Låg/negativ kingpinlast U på dragbilens vändskiva (${uTxt}).`);
    else if (maxU !== null && tractorU > maxU) cons.push(`Kingpinlast U (${uTxt}) överstiger vändskivans maxgräns ${Math.round(maxU).toLocaleString('sv-SE')} kg.`);
    else pros.push(`Kingpinlast U på dragbilens vändskiva: ${uTxt}.`);
  }
  if (!allKingpinsPositive) cons.push('Negativ (lyftande) kingpinlast i fordonstågets kaskad.');
  if (driveShare < 0.2) cons.push(`Drivaxelandel under TSFS-kravet 20 % (${(driveShare * 100).toFixed(1).replace('.', ',')} %).`);
  else pros.push(`Drivaxelandel: ${(driveShare * 100).toFixed(1).replace('.', ',')} % (TSFS-krav ≥ 20 %).`);
  if (hct.hct.status === 'indeterminate') {
    cons.push('Vissa TSFS 2025:17-utrustningskrav kan inte fastställas på antagna typenheter (se fliken Regler).');
  } else if (hct.hct.status === 'over') {
    cons.push('Minst ett HCT-krav (längd/bredd/axelavstånd) är över gräns – se fliken Regler.');
  }
  if (overflowAll.length > 0) {
    cons.push(`${overflowAll.length} kolli${overflowAll.length > 1 ? 'n' : ''} fick inte plats och lämnades på kajen.`);
  }

  const ldmA =
    slotA.id === 'truck'
      ? deckUtilization(finalA, cargoSpaceOf(inp.tractor), inp.tractor.weights.payloadMax_kg).floorLdm
      : (entryA?.ldm?.floorLdm ?? 0);
  const ldmB = entryB?.ldm?.floorLdm ?? 0;

  const summary: TrainSplitSummary = {
    legalStatus,
    weightsLegal,
    totalOverloadKg,
    minAxleMarginKg,
    trainGross_kg: hct.multiCombination.trainGross_kg,
    trainGrossLimit_kg: trainLimit,
    couplingLabel:
      inp.tractor.category === 'tractor'
        ? `Kingpinlast U ${Math.round(tractorU).toLocaleString('sv-SE')} kg`
        : 'Dolly (S = 0 kg)',
    couplingLoad_kg: tractorU,
    couplingOk,
    driveShare,
    totalLdm: hct.totalLdm.floorLdm,
    unplacedCount: overflowAll.length,
    unitSummaries: [
      {
        unitId: slotA.id,
        label: slotA.label,
        vehicle: slotA.vehicle,
        items: finalA,
        loadedCount: finalA.filter((i) => i.loaded).length,
        dockCount: finalA.filter((i) => !i.loaded).length,
        payload_kg: Math.round(payA),
        ldm: ldmA,
        cargoCog: anA.cargoCog,
        axleText: summarizeAxles(anA),
        status: statusA,
      },
      {
        unitId: slotB.id,
        label: slotB.label,
        vehicle: slotB.vehicle,
        items: finalB,
        loadedCount: finalB.filter((i) => i.loaded).length,
        dockCount: finalB.filter((i) => !i.loaded).length,
        payload_kg: Math.round(payB),
        ldm: ldmB,
        cargoCog: anB.cargoCog,
        axleText: summarizeAxles(anB),
        status: statusB,
      },
    ],
  };

  const unitItems: Record<string, CargoItem[]> = {
    ...(slotA.id === 'truck' ? { truck: finalA } : { [slotA.id]: finalA }),
    [slotB.id]: finalB,
  };

  return {
    plan: {
      id: `hct-${inp.presetId}-${cand.id}`,
      title: cand.strategy,
      description: `${slotA.label}: ${summary.unitSummaries[0]!.loadedCount} kollin (${summary.unitSummaries[0]!.payload_kg.toLocaleString('sv-SE')} kg) · ${slotB.label}: ${summary.unitSummaries[1]!.loadedCount} kollin (${summary.unitSummaries[1]!.payload_kg.toLocaleString('sv-SE')} kg)`,
      strategy: cand.strategy,
      unitItems,
      hctResult: hct,
      summary,
      pros,
      cons,
    },
    minRelMargin: Number.isFinite(minRelMargin) ? minRelMargin : 0,
    rearMassShare: payB / totalPayload,
  };
}

function balancedTrainScore(sc: ScoredCandidate): number {
  const s = sc.plan.summary;
  const unplacedPen = s.unplacedCount * 5_000;
  const couplingPen = s.couplingOk ? 0 : 2_000;
  const overPen = s.totalOverloadKg * 2;
  const drivePen = Math.max(0, 0.25 - s.driveShare) * 600;
  return (s.weightsLegal ? 10_000 : 0) + sc.minRelMargin * 200 - unplacedPen - couplingPen - overPen - drivePen;
}

/**
 * Kör hel-ekipagefördelning för ett ekipage (Bil + Släp) eller flerledat HCT-fordonståg
 * (Nordic 26 m, B-dubbel 32 m, A-dubbel 34,5 m). Returnerar upp till 4 unika planer.
 */
export function optimizeTrainSplit(inp: TrainOptimizeInput): TrainOptimizeResult {
  const includeDock = inp.includeDockItems ?? true;

  // 1. Bygg de två lastbara enhetsplatserna [slotA (fram), slotB (bak)]
  let slotA: LoadableSlot;
  let slotB: LoadableSlot;
  let existingOrigin = new Map<string, string>();
  let pool: CargoItem[] = [];

  if (inp.mode === 'ekipage') {
    const trProf = inp.customTrailer
      ? customTrailerToProfile(inp.customTrailer, inp.trailerOverride)
      : trailerProfile(inp.trailerId, inp.trailerOverride);
    const maxCands = [inp.truck.coupling?.maxVertical_kg, inp.customTrailer?.maxVertical_kg].filter(
      (x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0,
    );
    const trBounds: CouplingBounds | undefined =
      trProf.category === 'center_axle_trailer'
        ? { minKg: 50, maxKg: maxCands.length ? Math.min(...maxCands) : null }
        : undefined;

    const spA = cargoSpaceOf(inp.truck);
    const spB = cargoSpaceOf(trProf);

    const fixedA = inp.truckItems.filter((i) => i.loaded && i.fixed);
    const fixedB = inp.trailerItems.filter((i) => i.loaded && i.fixed);
    const movableA = inp.replaceExisting && inp.incomingItems
      ? []
      : inp.truckItems.filter((i) => !i.fixed && (includeDock || i.loaded));
    const movableB = inp.replaceExisting && inp.incomingItems
      ? []
      : inp.trailerItems.filter((i) => !i.fixed && (includeDock || i.loaded));
    const keptDockA = inp.replaceExisting && inp.incomingItems
      ? []
      : includeDock
        ? []
        : inp.truckItems.filter((i) => !i.loaded);
    const keptDockB = inp.replaceExisting && inp.incomingItems
      ? []
      : includeDock
        ? []
        : inp.trailerItems.filter((i) => !i.loaded);

    for (const i of movableA) existingOrigin.set(i.id, 'truck');
    for (const i of movableB) existingOrigin.set(i.id, 'trailer');
    pool = [...movableA, ...movableB, ...(inp.incomingItems ?? [])];

    slotA = {
      id: 'truck',
      label: `${inp.truck.registration} (Dragbil)`,
      vehicle: inp.truck,
      lifted: inp.lifted,
      fixedItems: fixedA,
      keptDockItems: keptDockA,
      capacityKg: estimateCapacityKg(inp.truck),
      floorAreaM2: spA.length * spA.width,
    };
    slotB = {
      id: 'trailer',
      label: inp.customTrailer ? `${inp.customTrailer.registration} (Släp)` : `${trProf.model} (Släp)`,
      vehicle: trProf,
      lifted: [],
      fixedItems: fixedB,
      keptDockItems: keptDockB,
      capacityKg: estimateCapacityKg(trProf),
      floorAreaM2: spB.length * spB.width,
      couplingBounds: trBounds,
    };
  } else {
    const resolved = resolveHctUnits(inp.presetId, inp.customSemis);
    const loadableHct = resolved.filter((u) => u.boxLength_m > 0);
    const units: Array<{ id: string; label: string; vehicle: VehicleProfile; items: CargoItem[]; lifted: string[]; bounds?: CouplingBounds }> = [];

    if (inp.tractor.category !== 'tractor') {
      units.push({
        id: 'truck',
        label: `${inp.tractor.registration} (Lastbil)`,
        vehicle: inp.tractor,
        items: inp.tractorItems,
        lifted: inp.lifted,
      });
    }
    loadableHct.forEach((u, idx) => {
      const cs = inp.customSemis?.[u.id] ?? null;
      const prof = cs ? customSemiToProfile(cs, u.id) : hctUnitProfile(u);
      const isDirectOnTractor = idx === 0 && inp.tractor.category === 'tractor';
      const maxU = isDirectOnTractor ? (inp.tractor.coupling?.maxVertical_kg ?? null) : null;
      units.push({
        id: u.id,
        label: cs ? `${u.id} · ${cs.registration}` : `${u.id} (${u.label})`,
        vehicle: prof,
        items: inp.hctUnitItems[u.id] ?? [],
        lifted: [],
        bounds: { minKg: 500, maxKg: maxU },
      });
    });

    if (units.length < 2) {
      return {
        plans: [],
        evaluated: 0,
        message: 'Fordonståget har bara en lastbar enhet – använd fliken "Aktiv enhet" för enhetsoptimering.',
      };
    }

    const uA = units[0]!;
    const uB = units[1]!;
    const spA = cargoSpaceOf(uA.vehicle);
    const spB = cargoSpaceOf(uB.vehicle);

    const fixedA = uA.items.filter((i) => i.loaded && i.fixed);
    const fixedB = uB.items.filter((i) => i.loaded && i.fixed);
    const movableA = inp.replaceExisting && inp.incomingItems
      ? []
      : uA.items.filter((i) => !i.fixed && (includeDock || i.loaded));
    const movableB = inp.replaceExisting && inp.incomingItems
      ? []
      : uB.items.filter((i) => !i.fixed && (includeDock || i.loaded));
    const keptDockA = inp.replaceExisting && inp.incomingItems
      ? []
      : includeDock
        ? []
        : uA.items.filter((i) => !i.loaded);
    const keptDockB = inp.replaceExisting && inp.incomingItems
      ? []
      : includeDock
        ? []
        : uB.items.filter((i) => !i.loaded);

    for (const i of movableA) existingOrigin.set(i.id, uA.id);
    for (const i of movableB) existingOrigin.set(i.id, uB.id);
    pool = [...movableA, ...movableB, ...(inp.incomingItems ?? [])];

    slotA = {
      id: uA.id,
      label: uA.label,
      vehicle: uA.vehicle,
      lifted: uA.lifted,
      fixedItems: fixedA,
      keptDockItems: keptDockA,
      capacityKg: estimateCapacityKg(uA.vehicle),
      floorAreaM2: spA.length * spA.width,
      couplingBounds: uA.bounds,
    };
    slotB = {
      id: uB.id,
      label: uB.label,
      vehicle: uB.vehicle,
      lifted: uB.lifted,
      fixedItems: fixedB,
      keptDockItems: keptDockB,
      capacityKg: estimateCapacityKg(uB.vehicle),
      floorAreaM2: spB.length * spB.width,
      couplingBounds: uB.bounds,
    };
  }

  if (pool.length === 0) {
    return {
      plans: [],
      evaluated: 0,
      message: 'Det finns inga olåsta kollin att fördela över ekipaget. Lägg till gods eller importera en fraktsedel (CSV).',
    };
  }

  // 2. Generera partitioner och utvärdera varje kandidat genom hela fysik- och regelkedjan
  const partitions = buildPartitions(pool, slotA, slotB, existingOrigin);
  const scored: ScoredCandidate[] = [];
  for (const part of partitions) {
    const res =
      inp.mode === 'ekipage'
        ? evaluateEkipageCandidate(inp, part, slotA, slotB)
        : evaluateHctCandidate(inp, part, slotA, slotB);
    if (res) scored.push(res);
  }

  if (scored.length === 0) {
    return {
      plans: [],
      evaluated: 0,
      message: 'Ingen giltig hel-ekipagefördelning hittades (kontrollera att kollimåtten får plats i lastutrymmena).',
    };
  }

  // 3. Filtrera till helt lagliga vikt-/kopplingsplaner om sådana finns, välj sedan upp till 4 distinkta mål
  const fullPool = scored.filter((s) => s.plan.summary.weightsLegal && s.plan.summary.unplacedCount === 0);
  const activePool = fullPool.length > 0 ? fullPool : scored;

  const pickBest = (title: string, scoreFn: (s: ScoredCandidate) => number, filter?: (s: ScoredCandidate) => boolean): TrainSplitPlan | null => {
    const sub = filter ? activePool.filter(filter) : activePool;
    if (!sub.length) return null;
    const best = sub.reduce((a, b) => (scoreFn(b) > scoreFn(a) ? b : a));
    return { ...best.plan, title };
  };

  const isCenterAxle = inp.mode === 'ekipage' && slotB.vehicle.category === 'center_axle_trailer';
  const picked: (TrainSplitPlan | null)[] = [
    pickBest('Balanserad hel-ekipage (största marginal)', balancedTrainScore),
    pickBest(
      'Tyngre bak (skonar dragfordonet)',
      (s) => balancedTrainScore(s) + s.rearMassShare * 180,
    ),
    isCenterAxle
      ? pickBest(
          'Lägst säker stödlast S (skonar bakboggin)',
          (s) => balancedTrainScore(s) - (s.plan.summary.couplingLoad_kg ?? 0) * 0.25,
        )
      : pickBest(
          'Max drivgrepp fram (högst drivaxelandel)',
          (s) => balancedTrainScore(s) + s.plan.summary.driveShare * 450,
        ),
    pickBest(
      'Stopp-grupperad (enklare lossningsrunda)',
      balancedTrainScore,
      (s) => s.plan.id.includes('stop-'),
    ),
    pickBest(
      'Behåll befintlig enhetsfördelning (optimerad placering)',
      balancedTrainScore,
      (s) => s.plan.id.includes('keep-units'),
    ),
  ];

  const uniq: TrainSplitPlan[] = [];
  for (const p of picked) {
    if (!p) continue;
    if (!uniq.some((q) => q.id === p.id)) uniq.push(p);
    if (uniq.length >= 4) break;
  }

  const legalCount = fullPool.length;
  const message =
    legalCount > 0
      ? `${scored.length} hel-ekipagefördelningar utvärderade, ${legalCount} klarar alla axel-, kopplings- och tågbruttoviktsgränser.`
      : `${scored.length} hel-ekipagefördelningar utvärderade. Ingen klarar alla gränser helt utan överlast – de bästa förslagen visas nedan.`;

  return { plans: uniq, evaluated: scored.length, message };
}
