/**
 * Lastsäkringskontroll enligt Transportstyrelsens föreskrifter TSFS 2017:25 (docs/sources/tsfs_2017_25_lastsakring_utdrag_2026-11-28.txt)
 * och Europeiska kommissionens riktlinjer för bästa praxis – lastsäkring för vägtransport (2014)
 * (docs/sources/eu_bpg_lastsakring_2014_utdrag_2026-11-28.txt).
 *
 *  7 §   Lastsäkringen ska motstå 0,8 × lastens vikt framåt, 0,5 i sidled och 0,5 bakåt.
 *  8 §   Allmänt råd: vid risk för tippning bör lasten i sidled säkras med 0,6 × lastvikten.
 *  16 §  Förstängning (blockering): det SAMMANLAGDA fria utrymmet mellan lastenheter eller mellan lastenheter
 *        och fordonsdel får vara högst 15 cm. Allmänt råd: dörrar som är konstruerade för ett bestämt
 *        förstängningsmotstånd räknas som hållfast avgränsning.
 *  Bilaga 1  Friktionsfaktorer ur EN 12195-1 bilaga B. μ = 0,2 ska användas om ytorna inte är rena eller om
 *        materialkombinationen inte finns i tabellen. Högre värde än 0,2 kräver intyg.
 *
 * För varje kolli och riktning:
 *  - BLOCKERAD om en kontaktkedja (minst 5 cm överlapp) når väggen i riktningen och det sammanlagda fria
 *    utrymmet längs kedjan är högst 15 cm.
 *  - FRIKTION RÄCKER om μ ≥ kravet i riktningen.
 *  - KRÄVER LASTSÄKRING annars (surrning, spärrbalk, fyllnad). Antalet överfallssurrningar räknas i lashing.ts.
 * Tippning (EN 12195-1 ekv. 3, stel kropp): kollit är stabilt om b > (c/c_z)·d, där b är halva fotavtrycket i
 * riktningen och d tyngdpunktens höjd. I sidled används 0,6 (8 § allmänt råd), framåt 0,8 och bakåt 0,5.
 *
 * Väggarnas hållfasthet (EN 12642, enligt riktlinjerna avsnitt 2.1–2.3): kraften från blockerat gods,
 * Σ m·(c − μ)·g, jämförs med väggens provkrav s·P·g (P = nyttolast). Okänd klass ger "kan inte fastställas".
 * Gods som förstängs mot en fastlåst mellanvägg prövas mot mellanväggens egen (uppskattade) kapacitet, och gods på
 * bomplanet (Plan 2) dessutom mot väggens övre del (avsnitt 6.3). Se `BarrierLoad`.
 */
import type { Space } from '../cargo/collision';
import { THERMO_WALL_MODEL } from '../cargo/thermoWall';
import { footprint, type CargoItem, type Footprint } from '../cargo/types';
import { isRolling, itemRollThreshold, rollsIn } from './rolling';
import { G } from './units';

export const SECURING_REQ = {
  forward: 0.8,
  backward: 0.5,
  sideways: 0.5,
  /** 8 § allmänt råd: i sidled vid tipprisk */
  sidewaysTipping: 0.6,
  source: 'TSFS 2017:25 7 § och 8 §',
} as const;

/** 16 §: högsta sammanlagda fria utrymme vid förstängning [m] */
export const BLOCKING_MAX_FREE = 0.15;

export const SECURING_DEFAULTS = {
  /** Friktionsfaktor utan intyg (TSFS 2017:25 bilaga 1) */
  mu: 0.2,
  maxFree: BLOCKING_MAX_FREE,
  /** Minsta överlapp för att två kollin ska stötta varandra [m] (modellval) */
  overlap: 0.05,
} as const;

export interface FrictionOption {
  id: string;
  group: string;
  label: string;
  mu: number;
  /** Värde över 0,2 kräver intyg enligt bilaga 1 */
  needsCertificate: boolean;
}

/** TSFS 2017:25 bilaga 1 (utdrag ur EN 12195-1:2010 bilaga B). */
export const FRICTION_TABLE: FrictionOption[] = [
  { id: 'none', group: 'Utan intyg', label: 'Ej styrkt kombination eller ej rena ytor', mu: 0.2, needsCertificate: false },
  { id: 'sawn-ply', group: 'Sågat trä', label: 'Sågat trä – plyfa/plywood/trä', mu: 0.45, needsCertificate: true },
  { id: 'sawn-alu', group: 'Sågat trä', label: 'Sågat trä – räfflat aluminium', mu: 0.4, needsCertificate: true },
  { id: 'sawn-film', group: 'Sågat trä', label: 'Sågat trä – krympfilm', mu: 0.3, needsCertificate: true },
  { id: 'sawn-steel', group: 'Sågat trä', label: 'Sågat trä – rostfri stålplåt', mu: 0.3, needsCertificate: true },
  { id: 'planed-ply', group: 'Hyvlat trä', label: 'Hyvlat virke – plyfa/plywood/trä', mu: 0.3, needsCertificate: true },
  { id: 'planed-alu', group: 'Hyvlat trä', label: 'Hyvlat virke – räfflat aluminium', mu: 0.25, needsCertificate: true },
  { id: 'planed-steel', group: 'Hyvlat trä', label: 'Hyvlat virke – rostfri stålplåt', mu: 0.2, needsCertificate: false },
  { id: 'plastic-ply', group: 'Plastpall', label: 'Plastpall – plyfa/plywood/trä', mu: 0.2, needsCertificate: false },
  { id: 'plastic-alu', group: 'Plastpall', label: 'Plastpall – räfflat aluminium', mu: 0.15, needsCertificate: false },
  { id: 'plastic-steel', group: 'Plastpall', label: 'Plastpall – rostfri stålplåt', mu: 0.15, needsCertificate: false },
  { id: 'steel-ply', group: 'Stål och annan metall', label: 'Stålhäck – plyfa/plywood/trä', mu: 0.45, needsCertificate: true },
  { id: 'steel-alu', group: 'Stål och annan metall', label: 'Stålhäck – räfflat aluminium', mu: 0.3, needsCertificate: true },
  { id: 'steel-steel', group: 'Stål och annan metall', label: 'Stålhäck – rostfri stålplåt', mu: 0.2, needsCertificate: false },
  { id: 'concrete-rough', group: 'Betong', label: 'Grov betongyta – sågade träreglar', mu: 0.7, needsCertificate: true },
  { id: 'concrete-smooth', group: 'Betong', label: 'Slät betongyta – sågade träreglar', mu: 0.55, needsCertificate: true },
  { id: 'rubber', group: 'Friktionsmatta', label: 'Friktionsmatta av gummi', mu: 0.6, needsCertificate: true },
];

export const frictionOption = (id: string): FrictionOption => FRICTION_TABLE.find((f) => f.id === id) ?? FRICTION_TABLE[0]!;

/** Karossens hållfasthetsklass enligt EN 12642 (okänd om den inte är styrkt med märkning eller certifikat). */
export type BodyStrength = 'unknown' | 'L' | 'XL';

/**
 * Väggarnas provkrav som andel s av nyttolasten P, med eventuellt tak [N]. Riktlinjerna avsnitt 2.1–2.3:
 *  sidoväggar L 0,3 P (skåp; gardinsidor L räknas bara som väderskydd), XL 0,4 P;
 *  framstam L 0,4 P högst 5 000 daN, XL 0,5 P; bakre vägg L 0,25 P högst 3 100 daN, XL 0,3 P.
 */
export const WALL_STRENGTH: Record<Exclude<BodyStrength, 'unknown'>, Record<'front' | 'rear' | 'side', { s: number; cap_N: number | null }>> = {
  L: { front: { s: 0.4, cap_N: 50000 }, rear: { s: 0.25, cap_N: 31000 }, side: { s: 0.3, cap_N: null } },
  XL: { front: { s: 0.5, cap_N: null }, rear: { s: 0.3, cap_N: null }, side: { s: 0.4, cap_N: null } },
};
export const WALL_SOURCE = 'EU:s riktlinjer för bästa praxis – lastsäkring (2014) avsnitt 2.1–2.3, EN 12642';

export type Dir = 'forward' | 'backward' | 'left' | 'right';
/** blocked = förstängd (16 §), friction = friktionen räcker, wedged = klossad/vagga håller rullande gods (8 §), needs = kräver säkring */
export type DirStatus = 'blocked' | 'friction' | 'wedged' | 'needs';
export const DIRS: Dir[] = ['forward', 'backward', 'left', 'right'];

export interface ItemSecuring {
  id: string;
  name: string;
  mass: number;
  status: Record<Dir, DirStatus>;
  /** Sammanlagt fritt utrymme längs blockeringskedjan [m], null om inte blockerad */
  free: Record<Dir, number | null>;
  /** Risk att tippa i riktningen om kollit inte stöttas (stel kropp, EN 12195-1 ekv. 3) */
  tips: Record<Dir, boolean>;
  /** Rullande cylindriskt gods: rullar kollit i riktningen? (TSFS 2017:25 8 § allmänt råd) */
  rolls: Record<Dir, boolean>;
  /** Klossningens/vaggans rullgräns [g] (null = ej rullande eller okänd klosshöjd) */
  rollThreshold_g: number | null;
  /** true om kollit rullar men klosshöjden är okänd (kan inte fastställas) */
  rollUnknown: boolean;
}

export interface WallLoad {
  /** Massa som blockeras mot väggen (genom kedjan) [kg] */
  mass: number;
  /** Kraft på väggen Σ m·max(0, c − μ)·g [N] */
  load_N: number;
  /** Väggens provkrav [N], null = okänt */
  capacity_N: number | null;
  /** true = klarar, false = överskrids, null = kan inte fastställas */
  ok: boolean | null;
}

/**
 * Kontroll utöver fordonets väggar:
 *  - `divider`: fastlåst 2-zons mellanvägg. Kapaciteten 800 daN är ett uppskattat typvärde (THERMO_WALL_MODEL),
 *    så en last inom taket ger `ok: null` (kan inte fastställas) och en last över taket `ok: false`.
 *  - `deck`: gods på bomplanet (Plan 2) mot väggens övre del, enligt riktlinjerna avsnitt 6.3 (det övre lagret
 *    räknas med s för den övre delen av väggen). Andelen är (H − h)/H vid jämnt fördelad vägghållfasthet;
 *    okänd invändig höjd H ger `capacity_N: null` (kan inte fastställas).
 */
export interface BarrierLoad extends WallLoad {
  kind: 'divider' | 'deck';
  dir: Dir;
  /** Kapaciteten bygger på ett uppskattat typvärde (status: estimated), inte på märkning eller certifikat */
  capacityEstimated: boolean;
  /** Andel av väggens provkrav som räknas för Plan 2 (`deck`), annars null */
  share: number | null;
}

const BARRIER_DECK_LABEL: Record<Dir, string> = {
  forward: 'framstammens övre del',
  backward: 'bakdörrarnas övre del',
  left: 'vänster sidoväggs övre del',
  right: 'höger sidoväggs övre del',
};

/** Svensk benämning på en extra kontroll, t.ex. "mellanväggen (gods bakom, framåt)" eller "framstammens övre del (Plan 2)". */
export function barrierLabel(b: Pick<BarrierLoad, 'kind' | 'dir'>): string {
  if (b.kind === 'divider') {
    return b.dir === 'forward' ? 'mellanväggen (gods bakom, framåt)' : 'mellanväggen (gods framför, bakåt)';
  }
  return `${BARRIER_DECK_LABEL[b.dir]} (Plan 2)`;
}

/**
 * Andel av väggens provkrav som gods på Plan 2 får räkna med: väggdelen ovanför bomplanet, (H − h)/H, vid jämnt
 * fördelad vägghållfasthet (EN 12642 enligt riktlinjerna avsnitt 6.3). null om invändig höjd eller bomhöjd saknas.
 */
export function deckUpperWallShare(interiorHeight_m: number | null, deckHeight_m: number | null): number | null {
  if (interiorHeight_m === null || deckHeight_m === null) return null;
  if (!(interiorHeight_m > 0) || !(deckHeight_m >= 0) || deckHeight_m >= interiorHeight_m) return null;
  return (interiorHeight_m - deckHeight_m) / interiorHeight_m;
}

export interface SecuringResult {
  items: ItemSecuring[];
  /** Antal kollin som kräver lastsäkring per riktning */
  needs: Record<Dir, number>;
  /** Antal kollin med tipprisk utan stöd i minst en riktning */
  tipping: number;
  /** Antal rullande kollin som kräver mer säkring i rullriktningen (otillräcklig eller okänd klossning) */
  rolling: number;
  /** Antal rullande kollin med okänd klosshöjd (kan inte fastställas) */
  rollUnknown: number;
  mu: number;
  /**
   * Vägglast per riktning mot fordonets egen vägg (golv + Plan 2). Med spärrbalk avser `backward` balken i stället
   * för bakdörrarna. Gods som förstängs mot mellanväggen ingår inte här utan i `barriers`.
   */
  walls: Record<Dir, WallLoad>;
  /** Extra kontroller: mellanväggens egen kapacitet och väggarnas övre del för gods på Plan 2 */
  barriers: BarrierLoad[];
  body: BodyStrength;
  /** Spärrbalk direkt bakom sista raden: läge u [m] och kapacitet [N] (null = okänd) */
  bar: { u: number; capacity_N: number | null } | null;
}

/**
 * Spärrbalk (lastsäkringsbalk) tvärs skåpet direkt bakom den bakersta raden. Den spänns mellan sidoväggarna och
 * förstänger lasten bakåt. Kapaciteten ska komma från balkens märkning: appen har inga typvärden, så utan angiven
 * kapacitet kan kraften mot balken inte bedömas.
 */
export interface BarOption {
  /** Antal balkar på samma ställe (t.ex. två höjder) */
  count: number;
  /** Märkt kapacitet per balk [daN], null = okänd */
  capacity_daN: number | null;
}

export const req = (d: Dir) => (d === 'forward' ? SECURING_REQ.forward : d === 'backward' ? SECURING_REQ.backward : SECURING_REQ.sideways);
/** Kravet vid tippkontroll: 0,6 i sidled enligt 8 § allmänt råd */
export const tipReq = (d: Dir) => (d === 'left' || d === 'right' ? SECURING_REQ.sidewaysTipping : req(d));

const vOverlap = (a: Footprint, b: Footprint) => Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0);
const uOverlap = (a: Footprint, b: Footprint) => Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0);
const hOverlap = (a: CargoItem, b: CargoItem) => Math.min(a.w + a.height, b.w + b.height) - Math.max(a.w, b.w);

/** Fritt avstånd från `a` till `b` i riktningen d om b ligger åt d-hållet med tillräckligt överlapp, annars null. */
function gapTo(a: CargoItem, fa: Footprint, b: CargoItem, fb: Footprint, d: Dir, minOverlap: number): number | null {
  if (hOverlap(a, b) < minOverlap) return null;
  let g: number;
  switch (d) {
    case 'forward':
      if (vOverlap(fa, fb) < minOverlap) return null;
      g = fa.u0 - fb.u1;
      break;
    case 'backward':
      if (vOverlap(fa, fb) < minOverlap) return null;
      g = fb.u0 - fa.u1;
      break;
    case 'left':
      if (uOverlap(fa, fb) < minOverlap) return null;
      g = fa.v0 - fb.v1;
      break;
    case 'right':
      if (uOverlap(fa, fb) < minOverlap) return null;
      g = fb.v0 - fa.v1;
      break;
  }
  return g >= -1e-6 ? Math.max(0, g) : null;
}

/**
 * Vad en förstängningskedja slutar mot:
 *  - `wall`    fordonets vägg (framstam, bakdörrar eller spärrbalk, sidovägg) från golvnivå
 *  - `deck`    samma vägg men från bomplanet (Plan 2) – belastar väggens övre del
 *  - `divider` den fastlåsta 2-zons mellanväggen (egen, uppskattad kapacitet)
 */
type Anchor = 'wall' | 'deck' | 'divider';

/** Fritt avstånd till väggen i riktningen d (inkl. fastlåst 2-zons mellanvägg och bomplan på Plan 2) och vad kedjan når. */
function wallGap(
  it: CargoItem,
  f: Footprint,
  d: Dir,
  space: Space,
  barU: number | null = null,
  dividerSpan: { u0: number; u1: number } | null = null,
  deckHeight_m: number | null = null,
): { gap: number; anchor: Anchor } | null {
  const onFloor = it.w <= 1e-6;
  const onDeck = !onFloor && deckHeight_m !== null && Math.abs(it.w - deckHeight_m) <= 0.02;
  if (!onFloor && !onDeck) return null;
  const level: Anchor = onFloor ? 'wall' : 'deck';
  switch (d) {
    case 'forward':
      if (dividerSpan && f.u0 >= dividerSpan.u1 - 1e-6) return { gap: Math.max(0, f.u0 - dividerSpan.u1), anchor: 'divider' };
      return { gap: Math.max(0, f.u0), anchor: level };
    case 'backward': {
      let limit = space.length;
      let anchor: Anchor = level;
      if (dividerSpan && f.u1 <= dividerSpan.u0 + 1e-6 && dividerSpan.u0 < limit) {
        limit = dividerSpan.u0;
        anchor = 'divider';
      }
      if (onFloor && barU !== null && f.u1 <= barU + 1e-9 && barU <= limit + 1e-9) {
        limit = barU;
        anchor = 'wall';
      }
      return { gap: Math.max(0, limit - f.u1), anchor };
    }
    case 'left':
      return { gap: Math.max(0, f.v0), anchor: level };
    case 'right':
      return { gap: Math.max(0, space.width - f.v1), anchor: level };
  }
}

/** Horisontellt avstånd b från tyngdpunkten till tippkanten i riktningen d [m] (EN 12195-1 ekv. 3). */
export function tipArm(it: CargoItem, f: Footprint, d: Dir): number {
  const cu = (f.u0 + f.u1) / 2 + it.cogOffsetU;
  const cv = (f.v0 + f.v1) / 2 + it.cogOffsetV;
  switch (d) {
    case 'forward':
      return cu - f.u0;
    case 'backward':
      return f.u1 - cu;
    case 'left':
      return cv - f.v0;
    case 'right':
      return f.v1 - cv;
  }
}

/** Väggens provkrav [N] för riktningen, null om klassen eller nyttolasten är okänd. */
export function wallCapacity(body: BodyStrength, d: Dir, payload_kg: number | null): number | null {
  if (body === 'unknown' || payload_kg === null || !(payload_kg > 0)) return null;
  const w = WALL_STRENGTH[body][d === 'forward' ? 'front' : d === 'backward' ? 'rear' : 'side'];
  const f = w.s * payload_kg * G;
  return w.cap_N === null ? f : Math.min(f, w.cap_N);
}

export function securingAnalysis(
  items: CargoItem[],
  space: Space,
  o: {
    mu?: number;
    maxFree?: number;
    overlap?: number;
    body?: BodyStrength;
    payload_kg?: number | null;
    bar?: BarOption | null;
    /** Fastlåst 2-zons mellanvägg (span längs u) som ger förstängning framåt/bakåt upp till sin egen kapacitet */
    dividerSpan?: { u0: number; u1: number } | null;
    /** Märkt låskapacitet för mellanväggen [daN], null/utelämnad = okänd (prövas mot uppskattat typvärde 800 daN) */
    dividerCapacity_daN?: number | null;
    /** Höjd på aktivt bomplan (Plan 2) [m] – gods på Plan 2 förstängs mot väggarnas övre del */
    deckHeight_m?: number | null;
  } = {},
): SecuringResult {
  const mu = o.mu ?? SECURING_DEFAULTS.mu;
  const maxFree = o.maxFree ?? SECURING_DEFAULTS.maxFree;
  const minOverlap = o.overlap ?? SECURING_DEFAULTS.overlap;
  const body = o.body ?? 'unknown';
  const loaded = items.filter((i) => i.loaded);
  const fps = new Map(loaded.map((i) => [i.id, footprint(i)] as const));
  // Spärrbalken sitter direkt bakom den bakersta golvraden
  const floorU1 = loaded.filter((i) => i.w <= 1e-6).map((i) => fps.get(i.id)!.u1);
  const bar =
    o.bar && o.bar.count > 0 && floorU1.length
      ? { u: Math.max(...floorU1), capacity_N: o.bar.capacity_daN !== null && o.bar.capacity_daN > 0 ? o.bar.count * o.bar.capacity_daN * 10 : null }
      : null;
  // Minsta sammanlagda fria utrymme till väggen per riktning (kortaste väg, Bellman–Ford över kontaktgrafen)
  const free: Record<Dir, Map<string, number>> = { forward: new Map(), backward: new Map(), left: new Map(), right: new Map() };
  // Vad varje kollis kedja slutar mot (vägg från golvet, vägg från Plan 2 eller mellanväggen)
  const anchorOf: Record<Dir, Map<string, Anchor>> = { forward: new Map(), backward: new Map(), left: new Map(), right: new Map() };
  for (const d of DIRS) {
    const best = free[d];
    const anchors = anchorOf[d];
    for (const it of loaded) {
      const g = wallGap(it, fps.get(it.id)!, d, space, bar?.u ?? null, o.dividerSpan ?? null, o.deckHeight_m ?? null);
      if (g !== null && g.gap <= maxFree + 1e-9) {
        best.set(it.id, g.gap);
        anchors.set(it.id, g.anchor);
      }
    }
    for (let pass = 0, changed = true; changed && pass < loaded.length + 1; pass++) {
      changed = false;
      for (const a of loaded) {
        const fa = fps.get(a.id)!;
        for (const b of loaded) {
          if (b.id === a.id) continue;
          const fb = best.get(b.id);
          if (fb === undefined) continue;
          const g = gapTo(a, fa, b, fps.get(b.id)!, d, minOverlap);
          if (g === null) continue;
          const cand = fb + g;
          if (cand <= maxFree + 1e-9 && cand < (best.get(a.id) ?? Infinity) - 1e-12) {
            best.set(a.id, cand);
            anchors.set(a.id, anchors.get(b.id)!);
            changed = true;
          }
        }
      }
    }
  }
  const out: ItemSecuring[] = loaded.map((it) => {
    const f = fps.get(it.id)!;
    const status = {} as Record<Dir, DirStatus>;
    const tips = {} as Record<Dir, boolean>;
    const fr = {} as Record<Dir, number | null>;
    const rolls = {} as Record<Dir, boolean>;
    const rolling = isRolling(it);
    const thr = rolling ? itemRollThreshold(it) : null;
    for (const d of DIRS) {
      const b = free[d].get(it.id);
      fr[d] = b ?? null;
      rolls[d] = rolling && rollsIn(it, d);
      if (b !== undefined) status[d] = 'blocked';
      else if (rolls[d]) status[d] = thr !== null && thr >= req(d) - 1e-9 ? 'wedged' : 'needs';
      else status[d] = mu >= req(d) - 1e-9 ? 'friction' : 'needs';
      // En cylinder i rullriktningen rullar i stället för att tippa
      tips[d] = !rolls[d] && b === undefined && tipReq(d) * it.cogHeight > tipArm(it, f, d) + 1e-9;
    }
    return {
      id: it.id,
      name: it.name,
      mass: it.mass,
      status,
      free: fr,
      tips,
      rolls,
      rollThreshold_g: thr,
      rollUnknown: rolling && thr === null && DIRS.some((d) => rolls[d] && status[d] !== 'blocked'),
    };
  });
  const needs = { forward: 0, backward: 0, left: 0, right: 0 } as Record<Dir, number>;
  for (const r of out) for (const d of DIRS) if (r.status[d] === 'needs') needs[d]++;
  const massOf = (rs: ItemSecuring[]) => rs.reduce((s, r) => s + r.mass, 0);
  // Rullande gods mot väggen hålls inte av golvfriktionen utan bara av klossningen (okänd → 0, konservativt)
  const forceOf = (rs: ItemSecuring[], d: Dir) =>
    rs.reduce((s, r) => {
      const muI = r.rolls[d] ? Math.min(mu, r.rollThreshold_g ?? 0) : mu;
      return s + r.mass * Math.max(0, req(d) - muI) * G;
    }, 0);
  const judge = (load_N: number, capacity_N: number | null): boolean | null =>
    load_N <= 1e-9 ? true : capacity_N === null ? null : load_N <= capacity_N + 1e-6;
  const deckShare = deckUpperWallShare(space.height, o.deckHeight_m ?? null);
  const walls = {} as Record<Dir, WallLoad>;
  const barriers: BarrierLoad[] = [];
  for (const d of DIRS) {
    const blockedItems = out.filter((r) => r.status[d] === 'blocked');
    const anchors = anchorOf[d];
    const onDivider = blockedItems.filter((r) => anchors.get(r.id) === 'divider');
    const onDeck = blockedItems.filter((r) => anchors.get(r.id) === 'deck');
    // Med spärrbalk avser `backward` balken. Gods på Plan 2 når inte balken utan bakdörrarnas övre del.
    const deckBypassesWall = d === 'backward' && bar !== null;
    const onWall = blockedItems.filter((r) => {
      const a = anchors.get(r.id);
      return a === 'wall' || (a === 'deck' && !deckBypassesWall);
    });
    const load_N = forceOf(onWall, d);
    const capacity_N = d === 'backward' && bar ? bar.capacity_N : wallCapacity(body, d, o.payload_kg ?? null);
    walls[d] = { mass: massOf(onWall), load_N, capacity_N, ok: judge(load_N, capacity_N) };

    if (onDeck.length) {
      // Riktlinjerna avsnitt 6.3: det övre lagret räknas mot väggens övre del, hela lasten mot hela väggen (ovan)
      const full = wallCapacity(body, d, o.payload_kg ?? null);
      const cap = full === null || deckShare === null ? null : full * deckShare;
      const l = forceOf(onDeck, d);
      barriers.push({ kind: 'deck', dir: d, mass: massOf(onDeck), load_N: l, capacity_N: cap, ok: judge(l, cap), capacityEstimated: false, share: deckShare });
    }
    if (onDivider.length) {
      // Om användaren angett märkt kapacitet [daN] kan lasten godkännas/underkännas skarpt; annars uppskattat typvärde
      const hasRated = o.dividerCapacity_daN != null && Number.isFinite(o.dividerCapacity_daN) && o.dividerCapacity_daN > 0;
      const cap = (hasRated ? o.dividerCapacity_daN! : THERMO_WALL_MODEL.blockingCapacity_daN) * 10;
      const l = forceOf(onDivider, d);
      const ok = hasRated ? judge(l, cap) : l <= 1e-9 ? true : l > cap + 1e-6 ? false : null;
      barriers.push({ kind: 'divider', dir: d, mass: massOf(onDivider), load_N: l, capacity_N: cap, ok, capacityEstimated: !hasRated, share: null });
    }
  }
  return {
    items: out,
    needs,
    tipping: out.filter((r) => DIRS.some((d) => r.tips[d])).length,
    rolling: out.filter((r) => DIRS.some((d) => r.rolls[d] && r.status[d] === 'needs')).length,
    rollUnknown: out.filter((r) => r.rollUnknown).length,
    mu,
    walls,
    barriers,
    body,
    bar,
  };
}

/** Lastvikt som får blockeras mot en vägg med kapaciteten F [N] vid kravet c och friktionen μ (riktlinjerna, tabell 1). */
export function blockableMass(capacity_N: number, c: number, mu: number): number {
  return c - mu <= 1e-12 ? Infinity : capacity_N / ((c - mu) * G);
}

export interface FormFitCapacity {
  /** Högsta sammanlagda lastvikt m_t [kg] per riktning utan surrning (Infinity om friktionen ensam räcker) */
  byDir: { forward: number; backward: number; side: number };
  /** Lägsta värdet över riktningarna [kg] (styrande gräns ur väggarnas provkrav) */
  maxTotal_kg: number;
  /** Högsta tillåtna pallvikt m_p = m_t / (N · k) [kg] vid jämn fördelning över N pallplatser och k lager */
  maxPallet_kg: number;
  /** Riktning som begränsar (null om friktionen ≥ 0,8 ensam håller allt) */
  governing: 'forward' | 'backward' | 'side' | null;
  slots: number;
  layers: number;
}

/**
 * Högsta tillåtna totalvikt m_t och pallvikt m_p vid formsluten lastning (förstängning mot alla väggar,
 * sammanlagt tomrum ≤ 15 cm, jämn fördelning, enhetliga kollin utan tipprisk) utan ytterligare surrning,
 * enligt EU:s riktlinjer för bästa praxis (2014) avsnitt 6.3:
 *     m_t = F_B / ((c − μ)·g),    m_p = m_t / (N · k)
 * där F_B är väggens provkrav enligt EN 12642 (inkl. tak 5 000 resp. 3 100 daN för kod L).
 * Returnerar null ("kan inte fastställas") om karossklassen eller nyttolasten är okänd, eller om N·k ≤ 0.
 */
export function formFitCapacity(
  body: BodyStrength,
  payload_kg: number | null,
  mu: number,
  slots: number,
  layers = 1,
): FormFitCapacity | null {
  if (body === 'unknown' || payload_kg === null || !(payload_kg > 0)) return null;
  const n = Math.floor(slots);
  const k = Math.floor(layers);
  if (n <= 0 || k <= 0) return null;
  const fCap = wallCapacity(body, 'forward', payload_kg)!;
  const bCap = wallCapacity(body, 'backward', payload_kg)!;
  const sCap = wallCapacity(body, 'left', payload_kg)!;
  const forward = blockableMass(fCap, SECURING_REQ.forward, mu);
  const backward = blockableMass(bCap, SECURING_REQ.backward, mu);
  const side = blockableMass(sCap, SECURING_REQ.sideways, mu);
  let maxTotal_kg = forward;
  let governing: FormFitCapacity['governing'] = Number.isFinite(forward) ? 'forward' : null;
  if (backward < maxTotal_kg) {
    maxTotal_kg = backward;
    governing = 'backward';
  }
  if (side < maxTotal_kg) {
    maxTotal_kg = side;
    governing = 'side';
  }
  return {
    byDir: { forward, backward, side },
    maxTotal_kg,
    maxPallet_kg: maxTotal_kg / (n * k),
    governing,
    slots: n,
    layers: k,
  };
}

export interface StackedFormFitCapacity {
  /** Gräns per enskild pall i det övre lagret [kg] */
  upperLayerPallet_kg: number;
  /** Gräns per enskild pall utifrån hela tvåpallsstapeln mot golvet [kg] */
  fullStackPallet_kg: number;
  /** Styrande högsta vikt per enskild pall (lika tunga pallar) [kg] */
  maxPallet_kg: number;
  /** Styrande högsta vikt per tvåpallsstapel (2 · maxPallet_kg) [kg] */
  maxStack_kg: number;
  /** Styrande högsta totalvikt för alla N tvåpallsstaplar [kg] */
  maxTotal_kg: number;
  /** Om det övre lagret eller hela stapeln mot golvet styr */
  limitedBy: 'upperLayer' | 'fullStack' | null;
  governingDir: 'forward' | 'backward' | 'side' | null;
}

/**
 * Tvålagers formsluten pallstapling utan surrning enligt EU:s riktlinjer (2014) avsnitt 6.3 sista stycket:
 * beräkningen utförs två gånger – dels för det övre lagret (med väggens andel för den övre halvan `upperWallShare`,
 * normalt 0,5 vid jämn vägghållfasthet, och friktionen `muInterlayer` mellan övre och undre pall), dels för hela
 * pallstapeln (2 lager mot golvfriktionen `muFloor` och hela vägghållfastheten). Det lägsta styr.
 * Returnerar null om karossklassen eller nyttolasten är okänd.
 */
export function stackedFormFitCapacity(
  body: BodyStrength,
  payload_kg: number | null,
  muFloor: number,
  muInterlayer: number,
  slots: number,
  upperWallShare = 0.5,
): StackedFormFitCapacity | null {
  if (!(upperWallShare > 0 && upperWallShare <= 1)) return null;
  const full = formFitCapacity(body, payload_kg, muFloor, slots, 2);
  if (!full) return null;
  const n = full.slots;
  const fCap = wallCapacity(body, 'forward', payload_kg!)! * upperWallShare;
  const bCap = wallCapacity(body, 'backward', payload_kg!)! * upperWallShare;
  const sCap = wallCapacity(body, 'left', payload_kg!)! * upperWallShare;
  const uForward = blockableMass(fCap, SECURING_REQ.forward, muInterlayer);
  const uBackward = blockableMass(bCap, SECURING_REQ.backward, muInterlayer);
  const uSide = blockableMass(sCap, SECURING_REQ.sideways, muInterlayer);
  let upperTotal = uForward;
  let upperGov: StackedFormFitCapacity['governingDir'] = Number.isFinite(uForward) ? 'forward' : null;
  if (uBackward < upperTotal) {
    upperTotal = uBackward;
    upperGov = 'backward';
  }
  if (uSide < upperTotal) {
    upperTotal = uSide;
    upperGov = 'side';
  }
  const upperLayerPallet_kg = upperTotal / n;
  const fullStackPallet_kg = full.maxPallet_kg;
  const maxPallet_kg = Math.min(upperLayerPallet_kg, fullStackPallet_kg);
  const limitedBy: StackedFormFitCapacity['limitedBy'] = !Number.isFinite(maxPallet_kg)
    ? null
    : upperLayerPallet_kg <= fullStackPallet_kg
      ? 'upperLayer'
      : 'fullStack';
  const governingDir = limitedBy === 'upperLayer' ? upperGov : full.governing;
  return {
    upperLayerPallet_kg,
    fullStackPallet_kg,
    maxPallet_kg,
    maxStack_kg: 2 * maxPallet_kg,
    maxTotal_kg: 2 * n * maxPallet_kg,
    limitedBy,
    governingDir,
  };
}

/**
 * Provbromsning (illustration): kollin som inte är blockerade framåt och där friktionen inte räcker (eller som
 * tippar framåt) glider fram tills de tar emot ett kolli eller framstammen. Returnerar nytt u per kolli
 * (oförändrat för de som står kvar). Kollin som säkras med spännband (`lashed`) står kvar.
 */
export function slideForward(items: CargoItem[], space: Space, sec: SecuringResult, lashed: Set<string> = new Set()): Map<string, number> {
  const moving = new Set(sec.items.filter((r) => (r.status.forward === 'needs' || r.tips.forward) && !lashed.has(r.id)).map((r) => r.id));
  const loaded = items.filter((i) => i.loaded).sort((a, b) => a.u - b.u);
  const newU = new Map<string, number>();
  const placed: { it: CargoItem; f: Footprint }[] = [];
  for (const it of loaded) {
    const f = footprint(it);
    if (!moving.has(it.id)) {
      newU.set(it.id, it.u);
      placed.push({ it, f });
      continue;
    }
    let stop = 0;
    for (const p of placed) if (vOverlap(f, p.f) > 1e-6 && hOverlap(it, p.it) > 1e-6 && p.f.u1 <= f.u0 + 1e-6) stop = Math.max(stop, p.f.u1);
    const u = Math.min(it.u, stop);
    newU.set(it.id, u);
    placed.push({ it, f: { ...f, u0: u, u1: u + (f.u1 - f.u0) } });
  }
  void space;
  return newU;
}

/**
 * Provsväng (illustration): i en högerkurva verkar tröghetskraften åt vänster. Kollin som kräver säkring åt
 * vänster (och inte surras) glider tills de tar emot ett kolli eller vänsterväggen. side = 'left' eller 'right'
 * anger åt vilket håll lasten glider. Returnerar nytt v per kolli.
 */
export function slideSideways(items: CargoItem[], space: Space, sec: SecuringResult, side: 'left' | 'right', lashed: Set<string> = new Set()): Map<string, number> {
  const moving = new Set(sec.items.filter((r) => (r.status[side] === 'needs' || r.tips[side]) && !lashed.has(r.id)).map((r) => r.id));
  const loaded = items.filter((i) => i.loaded);
  const sign = side === 'left' ? 1 : -1;
  // Bearbeta från väggen och inåt
  loaded.sort((a, b) => sign * (footprint(a).v0 - footprint(b).v0));
  const newV = new Map<string, number>();
  const placed: { it: CargoItem; f: Footprint }[] = [];
  for (const it of loaded) {
    const f = footprint(it);
    const wv = f.v1 - f.v0;
    if (!moving.has(it.id)) {
      newV.set(it.id, it.v);
      placed.push({ it, f });
      continue;
    }
    let nv0: number;
    if (side === 'left') {
      let stop = 0;
      for (const p of placed) if (uOverlap(f, p.f) > 1e-6 && hOverlap(it, p.it) > 1e-6 && p.f.v1 <= f.v0 + 1e-6) stop = Math.max(stop, p.f.v1);
      nv0 = Math.min(f.v0, stop);
    } else {
      let stop = space.width;
      for (const p of placed) if (uOverlap(f, p.f) > 1e-6 && hOverlap(it, p.it) > 1e-6 && p.f.v0 >= f.v1 - 1e-6) stop = Math.min(stop, p.f.v0);
      nv0 = Math.max(f.v0, stop - wv);
    }
    const nv = it.v + (nv0 - f.v0);
    newV.set(it.id, nv);
    placed.push({ it, f: { ...f, v0: nv0, v1: nv0 + wv } });
  }
  return newV;
}
