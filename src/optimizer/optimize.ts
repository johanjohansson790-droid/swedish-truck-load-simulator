/**
 * Automatisk lastplanering. Genererar kandidatplaner (radpackning × orientering ×
 * sortering × förskjutning), utvärderar varje plan med fysikmotor + regelverk och
 * väljer de bästa planerna enligt olika mål. Optimeraren ändrar aldrig fysiken –
 * den anropar samma analys som gränssnittet.
 */
import { analyze, type Analysis } from '../analysis';
import { boxesOverlap, checkPlacement } from '../cargo/collision';
import { activeDeckSpans, DOUBLE_DECK_MODEL, type DoubleDeckConfig } from '../cargo/doubleDeck';
import { cargoSpaceOf } from '../cargo/scenario';
import type { RoadClass } from '../cargo/scenario';
import { clampThermoWallU, thermoWallSpan, type ThermoWallConfig } from '../cargo/thermoWall';
import type { CargoItem } from '../cargo/types';
import { BLOCKING_MAX_FREE } from '../physics/securing';
import type { PointLoad } from '../physics/types';
import { unloadingPlan } from '../unloading';
import type { VehicleProfile } from '../vehicles/types';
import { dims, layoutRows, packRows, round, type Orientation } from '../cargo/packing';

export { packRows, layoutRows, type Orientation } from '../cargo/packing';

export type SortStrategy = 'asis' | 'heavyFront' | 'heavyRear' | 'heavyMiddle';

export interface CouplingBounds {
  /** Minsta rekommenderade/säkra vertikala kopplingslast (S resp. U) [kg] för att undvika lyftande koppling */
  minKg?: number;
  /** Högsta tillåtna vertikala kopplingslast (S_max resp. vändskivans U_max) [kg]; null = okänd */
  maxKg?: number | null;
}

export interface PlanMetrics {
  /** Minsta marginal (kg) till axel-/gruppgräns (juridisk eller känd teknisk) */
  minAxleMarginKg: number;
  /** Minsta relativa marginal (andel av gränsen) */
  minRelMargin: number;
  overloadKg: number;
  /** Eventuell bruttoviktsöverlast [kg] (juridisk eller känd teknisk) */
  grossOverloadKg: number;
  /** true om någon juridisk gräns inte kan fastställas */
  hasIndeterminateLegal: boolean;
  steerShare: number;
  driveShare: number;
  /** true för släp/påhängsvagn/dolly utan egna styr-/drivaxlar */
  isTrailer: boolean;
  /** Beräknad vertikal last på främre kopplingspunkt (stödlast S på kärra, kingpinlast U på semi/link); null på fullsläp/solobil */
  couplingLoadKg: number | null;
  couplingKind: 'drawbar' | 'kingpin' | null;
  /** För 4-/5-axligt fullsläp: absolut skillnad i utnyttjandegrad mellan dolly och bakre boggi/trippel */
  groupBalanceDiff: number | null;
  lateralOffsetMm: number;
  frontGapMm: number;
  rearGapMm: number;
  unloadOrderOk: boolean;
  /** true om inga överlaster eller obestämda gränser uppstår efter något lossningsstopp */
  allUnloadStepsLegal: boolean;
  /** Största överlast [kg] över hela lossningsrundan (inkl. efter del-lossning) */
  worstUnloadOverloadKg: number;
  /** Andel av lasten som står i rader med ≤ 15 cm fritt i sidled (sidoförstängda enligt TSFS 16 §) */
  sideBlockedShare: number;
}

export interface Plan {
  id: string;
  title: string;
  description: string;
  items: CargoItem[];
  analysis: Analysis;
  metrics: PlanMetrics;
  pros: string[];
  cons: string[];
  params: { orientation: Orientation; sort: SortStrategy; offset: number; partialRowFirst: boolean };
}

export interface OptimizeInput {
  vehicle: VehicleProfile;
  items: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  /** Ytterligare punktlaster (t.ex. vertikal stödlast S på dragkopplingen eller bakre kingpinlast på link-trailer) */
  extraLoads?: PointLoad[];
  /** Steg för förskjutningssökning [m] */
  offsetStep?: number;
  minSteerShare?: number;
  minDriveShare?: number;
  /** Valfria kopplingsgränser för centralaxelkärra (stödlast S) eller påhängsvagn (kingpinlast U) */
  couplingBounds?: CouplingBounds;
  /** Valfria påbyggnadstillbehör (bomplan Plan 2 & 2-zons mellanvägg) */
  doubleDeck?: DoubleDeckConfig | null;
  thermoWall?: ThermoWallConfig | null;
}

function sortItems(items: CargoItem[], s: SortStrategy): CargoItem[] {
  // Lossningsordning först: högst stoppnummer (lossas sist) längst fram.
  const stopKey = (i: CargoItem) => -(i.stop ?? 0);
  const arr = [...items];
  const byMass = (a: CargoItem, b: CargoItem) => b.mass - a.mass;
  if (s === 'heavyFront') arr.sort(byMass);
  else if (s === 'heavyRear') arr.sort((a, b) => -byMass(a, b));
  else if (s === 'heavyMiddle') {
    arr.sort(byMass);
    const out: CargoItem[] = [];
    arr.forEach((it, k) => (k % 2 === 0 ? out.push(it) : out.unshift(it)));
    arr.splice(0, arr.length, ...out);
  }
  // Stabil sortering på stopp (behåller viktordningen inom samma stopp)
  return arr.map((it, k) => ({ it, k })).sort((a, b) => stopKey(a.it) - stopKey(b.it) || a.k - b.k).map((o) => o.it);
}

export function planMetrics(
  v: VehicleProfile,
  a: Analysis,
  items: CargoItem[],
  spaceLength: number,
  opts?: { roadClass: RoadClass; lifted: string[]; spaceWidth?: number; extraLoads?: PointLoad[] },
): PlanMetrics {
  let minAbs = Infinity;
  let minRel = Infinity;
  let over = 0;
  let grossOver = 0;
  let hasIndeterminateLegal = a.evaluation?.legal === 'indeterminate';
  for (const c of a.evaluation?.checks ?? []) {
    if (c.category === 'advisory' || c.isMinimum) continue;
    if (c.category === 'legal' && c.status === 'indeterminate') hasIndeterminateLegal = true;
    if (c.limit === null || c.status === 'indeterminate') continue;
    const m = c.limit - c.value.nominal;
    if (c.id.includes('gross')) {
      if (m < 0) grossOver = Math.max(grossOver, -m);
      continue; // bruttovikt oberoende av placering
    }
    minAbs = Math.min(minAbs, m);
    minRel = Math.min(minRel, m / c.limit);
    if (m < 0) over += -m;
  }
  const loaded = items.filter((i) => i.loaded);
  const u0 = loaded.length ? Math.min(...loaded.map((i) => i.u)) : 0;
  const u1 = loaded.length ? Math.max(...loaded.map((i) => i.u + dims(i, i.rotated).du)) : 0;
  const sd = steerAndDrive(v, a);

  let allUnloadStepsLegal = true;
  let worstUnloadOverloadKg = over + grossOver;
  if (opts && loaded.some((i) => i.stop !== null)) {
    const up = unloadingPlan(v, loaded, { roadClass: opts.roadClass, lifted: opts.lifted, extraLoads: opts.extraLoads });
    if (up) {
      allUnloadStepsLegal = up.problems.length === 0;
      for (const st of up.steps) {
        let stepOver = 0;
        for (const c of st.analysis.evaluation?.checks ?? []) {
          if (c.category === 'advisory' || c.isMinimum || c.limit === null || c.status === 'indeterminate') continue;
          if (c.value.nominal > c.limit) stepOver += c.value.nominal - c.limit;
        }
        worstUnloadOverloadKg = Math.max(worstUnloadOverloadKg, stepOver);
      }
    }
  }

  const spaceW = opts?.spaceWidth ?? v.cargoSpace.width_mm / 1000;
  let sideBlockedMass = 0;
  const totalMass = loaded.reduce((s, i) => s + i.mass, 0);
  if (loaded.length && spaceW > 0) {
    // Gruppera golvkollin (w ≈ 0) med samma u-start i rader och kontrollera om totala sidogapet ≤ 15 cm
    const byRow = new Map<number, CargoItem[]>();
    for (const it of loaded) {
      if (it.w > 0.01) continue;
      const key = Math.round(it.u * 100);
      const arr = byRow.get(key) ?? [];
      arr.push(it);
      byRow.set(key, arr);
    }
    for (const row of byRow.values()) {
      const usedW = row.reduce((s, it) => s + dims(it, it.rotated).dv, 0);
      if (spaceW - usedW <= BLOCKING_MAX_FREE + 1e-6) {
        sideBlockedMass += row.reduce((s, it) => s + it.mass, 0);
      }
    }
  }

  const isTrailer = isTrailerCategory(v.category);
  const { couplingLoadKg, couplingKind, groupBalanceDiff } = trailerMetrics(v, a);

  return {
    minAxleMarginKg: minAbs,
    minRelMargin: minRel,
    overloadKg: over,
    grossOverloadKg: grossOver,
    hasIndeterminateLegal,
    steerShare: sd.steer,
    driveShare: sd.drive,
    isTrailer,
    couplingLoadKg,
    couplingKind,
    groupBalanceDiff,
    lateralOffsetMm: Math.abs(a.cog?.y ?? 0),
    frontGapMm: u0 * 1000,
    rearGapMm: (spaceLength - u1) * 1000,
    unloadOrderOk: unloadOrderOk(loaded),
    allUnloadStepsLegal,
    worstUnloadOverloadKg,
    sideBlockedShare: totalMass > 0 ? sideBlockedMass / totalMass : 0,
  };
}

function isTrailerCategory(cat: VehicleProfile['category']): boolean {
  return cat === 'center_axle_trailer' || cat === 'full_trailer' || cat === 'semi_trailer' || cat === 'dolly';
}

function defaultMinCouplingKg(kind: PlanMetrics['couplingKind']): number {
  if (kind === 'kingpin') return 500;
  if (kind === 'drawbar') return 50;
  return 0;
}

function trailerMetrics(
  v: VehicleProfile,
  a: Analysis,
): {
  couplingLoadKg: number | null;
  couplingKind: PlanMetrics['couplingKind'];
  groupBalanceDiff: number | null;
} {
  const coupAx = v.axles.find((ax) => ax.coupling);
  const couplingKind: PlanMetrics['couplingKind'] =
    v.category === 'semi_trailer' ? 'kingpin' : v.category === 'center_axle_trailer' ? 'drawbar' : null;
  const couplingLoadKg =
    coupAx && couplingKind ? (a.axles.find((x) => x.id === coupAx.id)?.load ?? null) : null;

  let groupBalanceDiff: number | null = null;
  if (v.category === 'full_trailer') {
    const wheelGroups = v.groups.filter((g) => g.kind !== 'coupling');
    if (wheelGroups.length >= 2) {
      const ratios = wheelGroups.map((g) => {
        const load = g.axleIds.reduce((s, aid) => s + (a.axles.find((x) => x.id === aid)?.load ?? 0), 0);
        const limCheck = a.evaluation?.checks.find(
          (c) => c.category === 'legal' && c.id === `legal.group.${g.id}` && c.limit !== null && c.limit > 0,
        );
        if (limCheck?.limit) return load / limCheck.limit;
        return load / Math.max(1, g.axleIds.length * 9000);
      });
      groupBalanceDiff = Math.abs(ratios[0]! - ratios[1]!);
    }
  }
  return { couplingLoadKg, couplingKind, groupBalanceDiff };
}

/**
 * Lossning bakifrån: kolli som lossas först (lågt stoppnummer) ska stå längre bak (större u)
 * än kolli som lossas senare, så att inget kolli blockeras av gods som ska lossas senare.
 */
export function unloadOrderOk(items: CargoItem[]): boolean {
  const withStop = items.filter((i) => i.stop !== null);
  for (const a of withStop)
    for (const b of withStop)
      if (a.stop! < b.stop! && a.u + dims(a, a.rotated).du <= b.u + 1e-6) return false;
  return true;
}

function steerAndDrive(v: VehicleProfile, a: Analysis) {
  const gross = a.gross.nominal || 1;
  const steer = a.axles.filter((x) => v.axles.find((y) => y.id === x.id)?.role === 'steer').reduce((s, x) => s + x.load, 0);
  const drive = a.axles.filter((x) => v.axles.find((y) => y.id === x.id)?.driven).reduce((s, x) => s + x.load, 0);
  return { steer: steer / gross, drive: drive / gross };
}

/** Sammanvägd poäng (högre = bättre) för målet "balanserad". */
export function balancedScore(
  m: PlanMetrics,
  minSteer: number,
  minDrive: number,
  couplingBounds?: CouplingBounds,
): number {
  const safeRel = Number.isFinite(m.minRelMargin) ? m.minRelMargin : 0;
  if (m.isTrailer) {
    const minC = couplingBounds?.minKg ?? defaultMinCouplingKg(m.couplingKind);
    const maxC = couplingBounds?.maxKg ?? null;
    const lowPen =
      m.couplingLoadKg !== null && m.couplingLoadKg < minC ? 800 + (minC - m.couplingLoadKg) * 2 : 0;
    const highPen =
      m.couplingLoadKg !== null && maxC !== null && m.couplingLoadKg > maxC
        ? 800 + (m.couplingLoadKg - maxC) * 2
        : 0;
    const balPen = m.groupBalanceDiff !== null ? m.groupBalanceDiff * 25 : 0;
    return (
      safeRel * 100 -
      m.overloadKg * 1 -
      m.worstUnloadOverloadKg * 1.5 -
      lowPen -
      highPen -
      balPen -
      m.lateralOffsetMm / 20 -
      m.frontGapMm / 200 +
      m.sideBlockedShare * 2 -
      (m.unloadOrderOk ? 0 : 1000) -
      (m.allUnloadStepsLegal ? 0 : 600)
    );
  }
  return (
    m.minRelMargin * 100 -
    m.overloadKg * 1 -
    m.worstUnloadOverloadKg * 1.5 -
    Math.max(0, minSteer - m.steerShare) * 500 -
    Math.max(0, minDrive - m.driveShare) * 500 -
    m.lateralOffsetMm / 20 -
    m.frontGapMm / 200 +
    m.sideBlockedShare * 2 -
    (m.unloadOrderOk ? 0 : 1000) -
    (m.allUnloadStepsLegal ? 0 : 600)
  );
}

export function generateCandidates(inp: OptimizeInput): Plan[] {
  const v = inp.vehicle;
  const space = cargoSpaceOf(v);
  const fixed = inp.items.filter((i) => i.loaded && i.fixed);
  const movable = inp.items.filter((i) => i.loaded && !i.fixed);
  const unloaded = inp.items.filter((i) => !i.loaded);
  const step = inp.offsetStep ?? 0.1;
  const plans: Plan[] = [];
  const hasStops = movable.some((i) => i.stop !== null);
  const hasThermo = Boolean(inp.thermoWall?.enabled);
  const hasDeck = Boolean(inp.doubleDeck?.enabled);
  const placeOpts = hasThermo || hasDeck ? { doubleDeck: inp.doubleDeck, thermoWall: inp.thermoWall } : undefined;

  const tryPush = (
    id: string,
    placed: CargoItem[],
    params: { orientation: Orientation; sort: SortStrategy; offset: number; partialRowFirst: boolean },
  ) => {
    if (placed.some((p) => fixed.some((f) => boxesOverlap(p, f)))) return;
    const items = [...fixed, ...placed, ...unloaded];
    if (placeOpts) {
      const probs = checkPlacement(items, space, placeOpts).filter((p) => p.kind !== 'invalid_dimensions');
      if (probs.length > 0) return;
    }
    const a = analyze(v, items, {
      roadClass: inp.roadClass,
      lifted: inp.lifted,
      samples: 0,
      shareBands: false,
      ...(inp.extraLoads?.length ? { extraLoads: inp.extraLoads } : {}),
      doubleDeck: inp.doubleDeck,
      thermoWall: inp.thermoWall,
    });
    if (!a.ok) return;
    const m = planMetrics(v, a, items, space.length, {
      roadClass: inp.roadClass,
      lifted: inp.lifted,
      spaceWidth: space.width,
      extraLoads: inp.extraLoads,
    });
    plans.push({
      id,
      title: '',
      description: '',
      items,
      analysis: a,
      metrics: m,
      pros: [],
      cons: [],
      params,
    });
  };

  // 1. Standard 1-plans radpackning (filtreras automatiskt mot ev. termovägg & bomplan)
  for (const orientation of ['length', 'cross'] as Orientation[])
    for (const sort of ['asis', 'heavyFront', 'heavyRear', 'heavyMiddle'] as SortStrategy[])
      for (const partialRowFirst of hasStops ? [false] : [false, true]) {
        let rows = packRows(sortItems(movable, sort), orientation, space.width);
        if (!rows) continue;
        if (partialRowFirst) rows = [...rows].reverse();
        const blockLen = rows.reduce((s, r) => s + r.depth, 0);
        if (blockLen > space.length + 1e-9) continue;
        const free = space.length - blockLen;
        const nSteps = Math.max(0, Math.floor(free / step + 1e-9));
        const offsets = new Set<number>();
        for (let k = 0; k <= nSteps; k++) offsets.add(round(k * step));
        offsets.add(round(free));
        for (const offset of offsets) {
          const placed = layoutRows(rows, offset, space.width);
          tryPush(`${orientation}-${sort}-${partialRowFirst ? 'pf' : 'pl'}-${offset}`, placed, {
            orientation,
            sort,
            offset,
            partialRowFirst,
          });
        }
      }

  // 2. 2-zons termovägg: partitionera kollin i främre fack [0, span.u0] och bakre fack [span.u1, space.length]
  if (hasThermo && inp.thermoWall) {
    const clampedWall = { ...inp.thermoWall, u_m: clampThermoWallU(inp.thermoWall.u_m, space.length) };
    const span = thermoWallSpan(clampedWall);
    const frontLen = Math.max(0, span.u0);
    const rearStart = span.u1;
    const rearLen = Math.max(0, space.length - rearStart);
    const frontZone = clampedWall.frontZone;
    const rearZone = clampedWall.rearZone;

    const reqFront: CargoItem[] = [];
    const reqRear: CargoItem[] = [];
    const neutral: CargoItem[] = [];
    let impossibleZone = false;
    for (const it of movable) {
      if (!it.tempZone || it.tempZone === 'ambient') {
        neutral.push(it);
      } else if (it.tempZone === frontZone && it.tempZone !== rearZone) {
        reqFront.push(it);
      } else if (it.tempZone === rearZone && it.tempZone !== frontZone) {
        reqRear.push(it);
      } else if (it.tempZone === frontZone) {
        neutral.push(it);
      } else {
        impossibleZone = true;
      }
    }

    if (!impossibleZone) {
      // Prova ett par olika fördelningar av neutrala kollin (alla fram, balanserad, alla bak)
      const neutralSplits: Array<{ tag: string; f: CargoItem[]; r: CargoItem[] }> = [
        { tag: 'nf', f: [...neutral], r: [] },
        { tag: 'nr', f: [], r: [...neutral] },
      ];
      if (neutral.length >= 2) {
        const sortedN = [...neutral].sort((a, b) => b.mass - a.mass);
        const fHalf: CargoItem[] = [];
        const rHalf: CargoItem[] = [];
        const fRatio = frontLen / Math.max(0.1, frontLen + rearLen);
        let fCount = Math.round(sortedN.length * fRatio);
        sortedN.forEach((it, idx) => (idx < fCount ? fHalf.push(it) : rHalf.push(it)));
        neutralSplits.push({ tag: 'nb', f: fHalf, r: rHalf });
      }
      const seenThermo = new Set<string>();
      for (const ns of neutralSplits) {
        const fItems = [...reqFront, ...ns.f];
        const rItems = [...reqRear, ...ns.r];
        const sig = `${fItems.map((i) => i.id).sort().join(',')}|${rItems.map((i) => i.id).sort().join(',')}`;
        if (seenThermo.has(sig)) continue;
        seenThermo.add(sig);

        for (const orientation of ['length', 'cross'] as Orientation[]) {
          for (const sort of ['heavyFront', 'heavyRear', 'asis'] as SortStrategy[]) {
            const fRows = fItems.length ? packRows(sortItems(fItems, sort), orientation, space.width) : [];
            const rRows = rItems.length ? packRows(sortItems(rItems, sort), orientation, space.width) : [];
            if (fRows === null || rRows === null) continue;
            const fBlock = fRows.reduce((s, r) => s + r.depth, 0);
            const rBlock = rRows.reduce((s, r) => s + r.depth, 0);
            if (fBlock > frontLen + 1e-6 || rBlock > rearLen + 1e-6) continue;

            const fFree = Math.max(0, frontLen - fBlock);
            const rFree = Math.max(0, rearLen - rBlock);
            const fOffsets = [...new Set([0, round(fFree / 2), round(fFree)])];
            const rOffsets = [...new Set([round(rearStart), round(rearStart + rFree / 2), round(rearStart + rFree)])];

            for (const fo of fOffsets) {
              const placedF = layoutRows(fRows, fo, space.width);
              for (const ro of rOffsets) {
                const placedR = layoutRows(rRows, ro, space.width);
                tryPush(`thermo-${ns.tag}-${orientation}-${sort}-${fo}-${ro}`, [...placedF, ...placedR], {
                  orientation,
                  sort,
                  offset: fo,
                  partialRowFirst: false,
                });
              }
            }
          }
        }
      }
    }
  }

  // 3. Bomplan / Plan 2: packa lätta, låga kollin på aktiva bomsektioner (w = deckHeight_m) och resten på golvet
  if (hasDeck && inp.doubleDeck && !hasThermo) {
    const deck = inp.doubleDeck;
    const spans = activeDeckSpans(deck, space.length);
    if (spans.length > 0) {
      const roofH = space.height ?? DOUBLE_DECK_MODEL.fallbackInteriorHeight_m;
      const upperMaxH = roofH - deck.deckHeight_m + 1e-6;
      const lowerMaxH = deck.deckHeight_m - DOUBLE_DECK_MODEL.beamThickness_m + 1e-6;
      const maxSecKg = deck.maxSectionLoad_kg ?? DOUBLE_DECK_MODEL.defaultMaxSectionLoad_kg;

      const uMin = spans[0]!.u0;
      const uMax = spans[spans.length - 1]!.u1;
      const deckSpanLen = Math.max(0, uMax - uMin);

      // Kollin som klarar takhöjden på Plan 2, sorterade lättast först för låg tyngdpunkt
      const upperEligible = movable
        .filter((it) => it.height <= upperMaxH)
        .sort((a, b) => a.mass - b.mass);

      if (upperEligible.length > 0 && deckSpanLen > 0.4) {
        const upperLimitKg = spans.length * maxSecKg * 0.98;
        for (const orientation of ['length', 'cross'] as Orientation[]) {
          // Prova 2 nivåer av Plan 2-utnyttjande: halva kapaciteten & max möjlig Plan 2-fyllnad
          for (const targetFrac of [0.5, 1.0]) {
            const chosenUpper: CargoItem[] = [];
            let chosenMass = 0;
            for (const cand of upperEligible) {
              if (chosenMass + cand.mass > upperLimitKg * targetFrac) continue;
              const testRows = packRows([...chosenUpper, cand], orientation, space.width);
              if (!testRows) continue;
              const testLen = testRows.reduce((s, r) => s + r.depth, 0);
              if (testLen <= deckSpanLen + 1e-6) {
                chosenUpper.push(cand);
                chosenMass += cand.mass;
              }
            }
            if (chosenUpper.length === 0) continue;
            const upperIds = new Set(chosenUpper.map((i) => i.id));
            const lowerItems = movable.filter((i) => !upperIds.has(i.id));
            // Kontrollera att golvkollin under bomsektionerna inte överskrider bomfrigången om allt måste under
            const upperRows = packRows(sortItems(chosenUpper, 'heavyFront'), orientation, space.width);
            if (!upperRows) continue;
            const upperBlockLen = upperRows.reduce((s, r) => s + r.depth, 0);
            const upperOffsets = [round(uMin), round(uMin + Math.max(0, deckSpanLen - upperBlockLen))];

            for (const sort of ['heavyFront', 'heavyRear', 'asis'] as SortStrategy[]) {
              const lowerRows = lowerItems.length ? packRows(sortItems(lowerItems, sort), orientation, space.width) : [];
              if (lowerRows === null) continue;
              const lowerBlockLen = lowerRows.reduce((s, r) => s + r.depth, 0);
              if (lowerBlockLen > space.length + 1e-6) continue;
              // Snabb för-kontroll: om något golvkolli är högre än bomfrigången och alla sektioner täcker flaket
              if (spans.length >= Math.floor(space.length / DOUBLE_DECK_MODEL.sectionLength_m) && lowerItems.some((i) => i.height > lowerMaxH)) {
                continue;
              }
              const lFree = Math.max(0, space.length - lowerBlockLen);
              const lowerOffsets = [...new Set([0, round(lFree / 2), round(lFree)])];

              for (const lo of lowerOffsets) {
                const placedLower = layoutRows(lowerRows, lo, space.width);
                for (const uo of [...new Set(upperOffsets)]) {
                  const placedUpper = layoutRows(upperRows, uo, space.width).map((it) => ({
                    ...it,
                    w: deck.deckHeight_m,
                  }));
                  tryPush(
                    `deck2-${Math.round(targetFrac * 100)}-${orientation}-${sort}-${lo}-${uo}`,
                    [...placedLower, ...placedUpper],
                    { orientation, sort, offset: lo, partialRowFirst: false },
                  );
                }
              }
            }
          }
        }
      }
    }
  }

  return plans;
}

function describe(p: Plan, minSteer: number, minDrive: number, couplingBounds?: CouplingBounds): Plan {
  const m = p.metrics;
  const pros: string[] = [];
  const cons: string[] = [];
  if (m.overloadKg > 0) cons.push(`Överlast på axel/grupp: ${Math.round(m.overloadKg)} kg.`);
  else if (Number.isFinite(m.minAxleMarginKg))
    pros.push(`Minsta marginal till axel-/boggigräns: ${Math.round(m.minAxleMarginKg)} kg (${(m.minRelMargin * 100).toFixed(1).replace('.', ',')} %).`);
  if (m.grossOverloadKg > 0) cons.push(`Bruttoviktsöverlast: ${Math.round(m.grossOverloadKg)} kg – måste lastas av.`);
  if (m.hasIndeterminateLegal) cons.push('Lagligheten kan inte fastställas för minst en juridisk gräns.');
  if (m.frontGapMm < 1) pros.push('Lasten står mot framstammen – blockering framåt ger enklare lastsäkring.');
  else cons.push(`Lucka mot framstammen ${Math.round(m.frontGapMm)} mm – kräver kompletterande lastsäkring framåt (t.ex. blockering/spärrbalk).`);

  const p2Count = p.items.filter((i) => i.loaded && i.w > 0.05).length;
  if (p2Count > 0) pros.push(`Utnyttjar bomplan (Plan 2) för ${p2Count} kolli${p2Count > 1 ? 'n' : ''} inom frihöjd och sektionsgräns.`);
  if (p.id.startsWith('thermo-')) pros.push('Respekterar 2-zons mellanvägg och samtliga temperaturzoner.');

  if (m.isTrailer) {
    const minC = couplingBounds?.minKg ?? defaultMinCouplingKg(m.couplingKind);
    const maxC = couplingBounds?.maxKg ?? null;
    if (m.couplingKind === 'drawbar' && m.couplingLoadKg !== null) {
      const s = Math.round(m.couplingLoadKg);
      if (s < 0) cons.push(`Negativ (lyftande) stödlast S: ${s.toLocaleString('sv-SE')} kg – risk för pendling och lyft av dragbilens bakände.`);
      else if (s < minC) cons.push(`Mycket låg stödlast S (${s.toLocaleString('sv-SE')} kg) – rekommenderas minst ${minC} kg för stabil gång.`);
      else if (maxC !== null && s > maxC)
        cons.push(`Stödlast S (${s.toLocaleString('sv-SE')} kg) överstiger kopplingens maxgräns ${Math.round(maxC).toLocaleString('sv-SE')} kg.`);
      else pros.push(`Säker positiv stödlast S: ${s.toLocaleString('sv-SE')} kg${maxC !== null ? ` (max ${Math.round(maxC).toLocaleString('sv-SE')} kg)` : ''}.`);
    } else if (m.couplingKind === 'kingpin' && m.couplingLoadKg !== null) {
      const u = Math.round(m.couplingLoadKg);
      if (u < minC) cons.push(`Låg/negativ kingpinlast U (${u.toLocaleString('sv-SE')} kg) – dragbilens drivaxel riskerar dåligt grepp.`);
      else if (maxC !== null && u > maxC)
        cons.push(`Kingpinlast U (${u.toLocaleString('sv-SE')} kg) överstiger vändskivans maxgräns ${Math.round(maxC).toLocaleString('sv-SE')} kg.`);
      else pros.push(`Kingpinlast U på vändskivan: ${u.toLocaleString('sv-SE')} kg${maxC !== null ? ` (max ${Math.round(maxC).toLocaleString('sv-SE')} kg)` : ''}.`);
    } else if (m.groupBalanceDiff !== null) {
      const diffPct = (m.groupBalanceDiff * 100).toFixed(1).replace('.', ',');
      if (m.groupBalanceDiff <= 0.08) pros.push(`Jämn fördelning mellan dolly och bakre axelgrupp (skillnad ${diffPct} %-enh).`);
      else cons.push(`Ojämn utnyttjandegrad mellan dolly och bakre axelgrupp (${diffPct} %-enh skillnad).`);
    }
  } else {
    if (m.steerShare < minSteer) cons.push(`Låg styraxellast (${(m.steerShare * 100).toFixed(1)} %).`);
    else pros.push(`Styraxelandel ${(m.steerShare * 100).toFixed(1).replace('.', ',')} %.`);
    if (m.driveShare < minDrive) cons.push(`Låg drivaxelandel (${(m.driveShare * 100).toFixed(1)} %) – sämre dragförmåga.`);
    else pros.push(`Drivaxelandel ${(m.driveShare * 100).toFixed(1).replace('.', ',')} %.`);
  }

  if (m.lateralOffsetMm > 20) cons.push(`Lateral obalans: tyngdpunkt ${Math.round(m.lateralOffsetMm)} mm från centrumlinjen.`);
  if (!m.unloadOrderOk) cons.push('Lossningsordningen respekteras inte.');
  if (!m.allUnloadStepsLegal) cons.push(`Överlast uppstår under lossningsrundan (upp till ${Math.round(m.worstUnloadOverloadKg)} kg).`);
  else if (p.items.some((i) => i.loaded && i.stop !== null)) pros.push('Laglig genom hela lossningsrundan (efter varje stopp).');
  if (m.sideBlockedShare >= 0.99) pros.push('Full bredd (≤ 15 cm fritt) – förstängd i sidled enligt TSFS 16 §.');
  const orient = p.params.orientation === 'length' ? 'längsgående pallar' : 'tvärgående pallar';
  const deckSuffix = p2Count > 0 ? `, Plan 1 + Plan 2 (${p2Count} st)` : '';
  const thermoSuffix = p.id.startsWith('thermo-') ? ', 2-zons termovägg' : '';
  return { ...p, pros, cons, description: `${orient}${deckSuffix}${thermoSuffix}, förskjutning ${Math.round(p.params.offset * 1000)} mm från framstammen` };
}

/**
 * Returnera upp till fyra alternativa planer med olika mål. Dubbletter tas bort.
 */
export function optimize(inp: OptimizeInput): { plans: Plan[]; evaluated: number; message: string } {
  const minSteer = inp.minSteerShare ?? 0.2;
  const minDrive = inp.minDriveShare ?? 0.25;
  const isTrailer = isTrailerCategory(inp.vehicle.category);
  const cands = generateCandidates(inp);
  if (cands.length === 0)
    return { plans: [], evaluated: 0, message: 'Ingen giltig placering hittades (godset får inte plats eller ger orimligt lastfall).' };
  const pick = (title: string, score: (p: Plan) => number, filter: (p: Plan) => boolean = () => true): Plan | null => {
    const pool = cands.filter(filter);
    if (!pool.length) return null;
    const best = pool.reduce((a, b) => (score(b) > score(a) ? b : a));
    return { ...describe(best, minSteer, minDrive, inp.couplingBounds), title };
  };

  const couplingOk = (p: Plan): boolean => {
    if (!p.metrics.isTrailer || p.metrics.couplingLoadKg === null) return true;
    const minC = inp.couplingBounds?.minKg ?? defaultMinCouplingKg(p.metrics.couplingKind);
    const maxC = inp.couplingBounds?.maxKg ?? null;
    if (p.metrics.couplingLoadKg < minC) return false;
    if (maxC !== null && p.metrics.couplingLoadKg > maxC) return false;
    return true;
  };

  // Finns planer som klarar både avgång (inkl. bruttovikt, fastställd laglighet & säker kopplingslast) och alla lossningsstopp visas bara sådana; annars avgångslagliga.
  const departLegal = (p: Plan) =>
    p.metrics.overloadKg === 0 &&
    p.metrics.grossOverloadKg === 0 &&
    !p.metrics.hasIndeterminateLegal &&
    couplingOk(p);
  const fullLegal = (p: Plan) => departLegal(p) && p.metrics.allUnloadStepsLegal;
  const nFull = cands.filter(fullLegal).length;
  const nLegal = cands.filter(departLegal).length;
  const base = nFull > 0 ? fullLegal : nLegal > 0 ? departLegal : () => true;
  const both = (f: (p: Plan) => boolean) => (p: Plan) => base(p) && f(p);
  const minGap = Math.min(...cands.filter(base).map((p) => p.metrics.frontGapMm));
  const balanced = (p: Plan) => balancedScore(p.metrics, minSteer, minDrive, inp.couplingBounds);

  const rawPlans: (Plan | null)[] = [
    pick('Balanserad (största minsta marginal)', balanced, base),
    pick(
      minGap < 1 ? 'Mot framstammen (enklast lastsäkring)' : 'Närmast framstammen (minst lucka att blockera)',
      balanced,
      both((p) => p.metrics.frontGapMm <= minGap + 1),
    ),
  ];

  if (isTrailer) {
    const kind = cands[0]!.metrics.couplingKind;
    const safeRel = (p: Plan) => (Number.isFinite(p.metrics.minRelMargin) ? p.metrics.minRelMargin : 0);
    if (kind === 'drawbar') {
      const minC = inp.couplingBounds?.minKg ?? defaultMinCouplingKg('drawbar');
      const maxC = inp.couplingBounds?.maxKg ?? null;
      rawPlans.push(
        pick(
          'Lägst säker stödlast S (skonar dragbilens bakboggi)',
          (p) => -(p.metrics.couplingLoadKg ?? 0) / 100 + safeRel(p) * 15,
          base,
        ),
        pick(
          'Stabilast stödlast S (minst pendling)',
          (p) => {
            const target = Math.min(maxC ?? 1200, Math.max(minC + 150, p.analysis.gross.nominal * 0.045));
            return -Math.abs((p.metrics.couplingLoadKg ?? 0) - target) / 100 + safeRel(p) * 15;
          },
          base,
        ),
      );
    } else if (kind === 'kingpin') {
      rawPlans.push(
        pick(
          'Lägst säker kingpinlast U (skonar vändskivan)',
          (p) => -(p.metrics.couplingLoadKg ?? 0) / 250 + safeRel(p) * 15,
          base,
        ),
        pick(
          'Högre kingpinlast U (bättre drivgrepp på dragbil)',
          (p) => (p.metrics.couplingLoadKg ?? 0) / 250 + safeRel(p) * 15,
          base,
        ),
      );
    } else if (inp.vehicle.category === 'full_trailer') {
      rawPlans.push(
        pick(
          'Jämnast fördelning (dolly vs bakboggi/trippel)',
          (p) => -(p.metrics.groupBalanceDiff ?? 0) * 100 + safeRel(p) * 15,
          base,
        ),
      );
    }
  } else {
    rawPlans.push(
      pick('Max drivaxellast (dragförmåga)', (p) => p.metrics.driveShare * 100 + p.metrics.minRelMargin * 10, base),
      pick('Max styraxellast (styrförmåga)', (p) => p.metrics.steerShare * 100 + p.metrics.minRelMargin * 10, base),
    );
  }

  const out = rawPlans.filter((p): p is Plan => p !== null);
  const uniq: Plan[] = [];
  for (const p of out) if (!uniq.some((q) => q.id === p.id)) uniq.push(p);
  const message =
    nLegal > 0
      ? `${cands.length} kandidatplaner utvärderade, ${nLegal} utan överlast.`
      : `${cands.length} kandidatplaner utvärderade. Ingen placering klarar alla kända gränser – planerna nedan har överlast.`;
  return { plans: uniq, evaluated: cands.length, message };
}
