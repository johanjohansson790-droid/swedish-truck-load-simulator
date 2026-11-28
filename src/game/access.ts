/**
 * Åtkomst till lastutrymmet: ett kolli förs in genom en öppning (bakdörrar eller öppningsbar sida) och kan inte
 * passera andra kollin. Samma regel gäller vid lossning. Det är så verklig lastning med pallyft eller truck går till:
 * vid lastning bakifrån måste lasten byggas framifrån och bakåt.
 *
 * Förenkling: kollit förs rakt in från öppningen till sin slutplats (bakifrån längs u, från sidan längs v), i sin
 * egen höjd. Korridoren är rektangeln från öppningen till och med kollits fotavtryck. Öppningarnas exakta mått är
 * inte kända och antas omfatta hela lastutrymmets bredd (bak) respektive längd (sida).
 */
import type { Space } from '../cargo/collision';
import { footprint, type CargoItem, type Footprint } from '../cargo/types';
import type { VehicleProfile } from '../vehicles/types';

export type AccessSide = 'rear' | 'left' | 'right';

const EPS = 1e-6;

export const SIDE_NAME: Record<AccessSide, string> = { rear: 'bakifrån', left: 'från vänster sida', right: 'från höger sida' };

/** Öppningar som kan användas enligt fordonsprofilen. Bakdörrar antas finnas om inget annat anges. */
export function openSides(v: VehicleProfile): AccessSide[] {
  const a = v.bodyAccess;
  const out: AccessSide[] = [];
  if (a?.rear !== false) out.push('rear');
  if (a?.left === true) out.push('left');
  if (a?.right === true) out.push('right');
  return out;
}

/** Korridoren från öppningen till och med fotavtrycket. */
export function corridor(f: Footprint, side: AccessSide, space: Space): Footprint {
  if (side === 'rear') return { u0: f.u0, u1: space.length, v0: f.v0, v1: f.v1 };
  if (side === 'left') return { u0: f.u0, u1: f.u1, v0: 0, v1: f.v1 };
  return { u0: f.u0, u1: f.u1, v0: f.v0, v1: space.width };
}

const overlaps = (a: Footprint, b: Footprint) => a.u0 < b.u1 - EPS && b.u0 < a.u1 - EPS && a.v0 < b.v1 - EPS && b.v0 < a.v1 - EPS;

/** Lastade kollin som står i korridoren (i samma höjdintervall). */
export function blockers(item: CargoItem, f: Footprint, side: AccessSide, items: CargoItem[], space: Space): CargoItem[] {
  const c = corridor(f, side, space);
  return items.filter(
    (o) => o.loaded && o.id !== item.id && overlaps(c, footprint(o)) && item.w < o.w + o.height - EPS && o.w < item.w + item.height - EPS,
  );
}

export interface Reach {
  ok: boolean;
  /** Öppningen som används (första fria), null om ingen */
  side: AccessSide | null;
  /** Kollin i vägen via den öppning som har minst hinder (tom om ok) */
  blockedBy: CargoItem[];
}

export function reach(item: CargoItem, f: Footprint, items: CargoItem[], space: Space, sides: AccessSide[]): Reach {
  let best: CargoItem[] | null = null;
  for (const s of sides) {
    const b = blockers(item, f, s, items, space);
    if (b.length === 0) return { ok: true, side: s, blockedBy: [] };
    if (!best || b.length < best.length) best = b;
  }
  return { ok: false, side: null, blockedBy: best ?? [] };
}

/** Kan kollit föras in till (u, v)? Kollisionskontrollen görs separat (canPlace). */
export function canReachPlace(item: CargoItem, u: number, v: number, items: CargoItem[], space: Space, sides: AccessSide[], rotated = item.rotated): Reach {
  return reach(item, footprint({ ...item, u, v, rotated }), items, space, sides);
}

/** Kan kollit tas ut där det står? */
export function canTakeOut(item: CargoItem, items: CargoItem[], space: Space, sides: AccessSide[]): Reach {
  return reach(item, footprint(item), items, space, sides);
}

export interface StopUnloading {
  stop: number;
  /** Lossningsordning (id) för de kollin som gick att ta ut */
  order: string[];
  /** Kollin som inte går att ta ut utan att flytta annat gods, och vad som står i vägen */
  blocked: { id: string; name: string; blockedBy: string[] }[];
}

/**
 * Fysisk lossning stopp för stopp: vid varje stopp tas stoppets kollin ut ett i taget, så länge något av dem har fri
 * väg till en öppning. Att ta ut ett kolli kan bara frigöra plats, så om en ordning finns hittar den giriga metoden
 * den. Kollin som blockeras av gods till senare stopp (eller utan stopp) redovisas. Kollin utan stoppnummer följer
 * med hela rundan.
 */
export function unloadSequence(
  items: CargoItem[],
  space: Space,
  sides: AccessSide[] | ((stop: number) => AccessSide[]),
): { ok: boolean; stops: StopUnloading[] } {
  const sidesFor = typeof sides === 'function' ? sides : () => sides;
  let remaining = items.filter((i) => i.loaded);
  const stopNos = [...new Set(remaining.map((i) => i.stop).filter((s): s is number => s !== null))].sort((a, b) => a - b);
  const out: StopUnloading[] = [];
  for (const s of stopNos) {
    let pending = remaining.filter((i) => i.stop === s);
    const order: string[] = [];
    let progress = true;
    while (pending.length && progress) {
      progress = false;
      for (const it of pending) {
        if (canTakeOut(it, remaining, space, sidesFor(s)).ok) {
          order.push(it.id);
          remaining = remaining.filter((r) => r.id !== it.id);
          pending = pending.filter((p) => p.id !== it.id);
          progress = true;
          break;
        }
      }
    }
    const blocked = pending.map((it) => ({
      id: it.id,
      name: it.name,
      blockedBy: canTakeOut(it, remaining, space, sidesFor(s))
        .blockedBy.filter((b) => b.stop !== s)
        .map((b) => b.name),
    }));
    out.push({ stop: s, order, blocked });
    // Chauffören flyttar om och lossar ändå – fortsätt med nästa stopp utan stoppets gods.
    remaining = remaining.filter((r) => r.stop !== s);
  }
  return { ok: out.every((x) => x.blocked.length === 0), stops: out };
}
