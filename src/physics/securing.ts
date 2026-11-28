/**
 * Förenklad lastsäkringskontroll.
 *
 * Krav (Transportstyrelsen, Lasta lagligt 2026, med hänvisning till TSFS 2017:25): lastsäkringen ska klara en
 * kraft framåt på minst 80 % av lastens vikt och bakåt och åt sidorna minst 50 % (docs/sources/lasta_lagligt_2026_utdrag.txt).
 *
 * För varje kolli och riktning:
 *  - BLOCKERAD om kollit står mot väggen i den riktningen, eller mot ett annat blockerat kolli, med högst `gap`
 *    meters glipa och minst 5 cm överlapp (formlåsning). Väggarnas och bakdörrarnas hållfasthet beror på
 *    karossens certifiering, som inte är känd – det redovisas separat.
 *  - FRIKTION RÄCKER om μ ≥ kravet (μ är ett ANTAGANDE som användaren anger; friktionstal är inte verifierade).
 *  - KRÄVER LASTSÄKRING annars (spännband, spärrbalk, fyllnad m.m. – dimensioneras inte här).
 * Tippning: ett fritt stående kolli tippar om kravet × tyngdpunktshöjden > halva fotavtrycket i riktningen
 * (moment kring kanten, stel kropp).
 */
import type { Space } from '../cargo/collision';
import { footprint, type CargoItem, type Footprint } from '../cargo/types';

export const SECURING_REQ = {
  forward: 0.8,
  backward: 0.5,
  sideways: 0.5,
  source: 'Transportstyrelsen, Lasta lagligt (2026) – TSFS 2017:25',
} as const;

export const SECURING_DEFAULTS = {
  /** Friktionstal lastbärare–golv (ANTAGANDE, kan ändras) */
  mu: 0.3,
  /** Största glipa som räknas som kontakt [m] */
  gap: 0.03,
  /** Minsta överlapp för att två kollin ska stötta varandra [m] */
  overlap: 0.05,
} as const;

export type Dir = 'forward' | 'backward' | 'left' | 'right';
export type DirStatus = 'blocked' | 'friction' | 'needs';

export interface ItemSecuring {
  id: string;
  name: string;
  status: Record<Dir, DirStatus>;
  /** Risk att tippa i riktningen om kollit inte stöttas (stel kropp) */
  tips: Record<Dir, boolean>;
}

export interface SecuringResult {
  items: ItemSecuring[];
  /** Antal kollin som kräver lastsäkring per riktning */
  needs: Record<Dir, number>;
  /** Antal kollin med tipprisk utan stöd i minst en riktning */
  tipping: number;
  mu: number;
}

const DIRS: Dir[] = ['forward', 'backward', 'left', 'right'];
const req = (d: Dir) => (d === 'forward' ? SECURING_REQ.forward : d === 'backward' ? SECURING_REQ.backward : SECURING_REQ.sideways);

const vOverlap = (a: Footprint, b: Footprint) => Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0);
const uOverlap = (a: Footprint, b: Footprint) => Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0);
const hOverlap = (a: CargoItem, b: CargoItem) => Math.min(a.w + a.height, b.w + b.height) - Math.max(a.w, b.w);

/** Står `a` direkt bakom/bredvid `b` i riktningen d (b ligger åt d-hållet från a), inom glipan? */
function touches(a: CargoItem, b: CargoItem, d: Dir, gap: number, minOverlap: number): boolean {
  const fa = footprint(a);
  const fb = footprint(b);
  if (hOverlap(a, b) < minOverlap) return false;
  switch (d) {
    case 'forward':
      return vOverlap(fa, fb) >= minOverlap && fa.u0 - fb.u1 >= -1e-6 && fa.u0 - fb.u1 <= gap;
    case 'backward':
      return vOverlap(fa, fb) >= minOverlap && fb.u0 - fa.u1 >= -1e-6 && fb.u0 - fa.u1 <= gap;
    case 'left':
      return uOverlap(fa, fb) >= minOverlap && fa.v0 - fb.v1 >= -1e-6 && fa.v0 - fb.v1 <= gap;
    case 'right':
      return uOverlap(fa, fb) >= minOverlap && fb.v0 - fa.v1 >= -1e-6 && fb.v0 - fa.v1 <= gap;
  }
}

function atWall(it: CargoItem, d: Dir, space: Space, gap: number): boolean {
  const f = footprint(it);
  if (it.w > 1e-6) return false; // staplat gods når inte väggens fot – kräver egen säkring
  switch (d) {
    case 'forward':
      return f.u0 <= gap;
    case 'backward':
      return space.length - f.u1 <= gap;
    case 'left':
      return f.v0 <= gap;
    case 'right':
      return space.width - f.v1 <= gap;
  }
}

export function securingAnalysis(
  items: CargoItem[],
  space: Space,
  o: { mu?: number; gap?: number; overlap?: number } = {},
): SecuringResult {
  const mu = o.mu ?? SECURING_DEFAULTS.mu;
  const gap = o.gap ?? SECURING_DEFAULTS.gap;
  const minOverlap = o.overlap ?? SECURING_DEFAULTS.overlap;
  const loaded = items.filter((i) => i.loaded);
  // Blockering per riktning: fixpunkt från väggen och utåt genom kontaktkedjan
  const blocked: Record<Dir, Set<string>> = { forward: new Set(), backward: new Set(), left: new Set(), right: new Set() };
  for (const d of DIRS) {
    const set = blocked[d];
    for (const it of loaded) if (atWall(it, d, space, gap)) set.add(it.id);
    let changed = true;
    while (changed) {
      changed = false;
      for (const it of loaded) {
        if (set.has(it.id)) continue;
        if (loaded.some((b) => b.id !== it.id && set.has(b.id) && touches(it, b, d, gap, minOverlap))) {
          set.add(it.id);
          changed = true;
        }
      }
    }
  }
  const out: ItemSecuring[] = loaded.map((it) => {
    const f = footprint(it);
    const status = {} as Record<Dir, DirStatus>;
    const tips = {} as Record<Dir, boolean>;
    for (const d of DIRS) {
      status[d] = blocked[d].has(it.id) ? 'blocked' : mu >= req(d) - 1e-9 ? 'friction' : 'needs';
      const half = d === 'forward' || d === 'backward' ? (f.u1 - f.u0) / 2 : (f.v1 - f.v0) / 2;
      tips[d] = !blocked[d].has(it.id) && req(d) * it.cogHeight > half + 1e-9;
    }
    return { id: it.id, name: it.name, status, tips };
  });
  const needs = { forward: 0, backward: 0, left: 0, right: 0 } as Record<Dir, number>;
  for (const r of out) for (const d of DIRS) if (r.status[d] === 'needs') needs[d]++;
  return { items: out, needs, tipping: out.filter((r) => DIRS.some((d) => r.tips[d])).length, mu };
}

/**
 * Provbromsning (illustration): kollin som inte är blockerade framåt och där friktionen inte räcker glider fram
 * tills de tar emot ett kolli eller framstammen. Returnerar nytt u per kolli (oförändrat för de som står kvar).
 */
export function slideForward(items: CargoItem[], space: Space, sec: SecuringResult): Map<string, number> {
  const moving = new Set(sec.items.filter((r) => r.status.forward === 'needs').map((r) => r.id));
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
    // Glid fram till närmaste hinder (redan placerade kollin framför med sidoöverlapp, i samma höjd)
    let stop = 0;
    for (const p of placed) if (vOverlap(f, p.f) > 1e-6 && hOverlap(it, p.it) > 1e-6 && p.f.u1 <= f.u0 + 1e-6) stop = Math.max(stop, p.f.u1);
    const u = Math.min(it.u, stop);
    newU.set(it.id, u);
    placed.push({ it, f: { ...f, u0: u, u1: u + (f.u1 - f.u0) } });
  }
  void space;
  return newU;
}
