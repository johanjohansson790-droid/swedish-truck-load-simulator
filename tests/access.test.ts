/**
 * Åtkomstregler: kollin förs in och tas ut genom en öppning och kan inte passera andra kollin.
 * Lastutrymme 7,35 × 2,45 m (CMO123). EUR-pallar längsgående (1,2 m längs u, 0,8 m tvärs v).
 */
import { describe, expect, it } from 'vitest';
import { canReachPlace, canTakeOut, corridor, openSides, unloadSequence } from '../src/game/access';
import { makePallet } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

const space = { length: 7.35, width: 2.45, height: null };
const P = (name: string, u: number, v: number, stop: number | null = null, loaded = true): CargoItem => ({
  ...makePallet('EUR', 700, u, v, name),
  id: name,
  stop,
  loaded,
});

describe('Öppningar enligt fordonsprofilen', () => {
  it('CMO123: bakdörrar och öppningsbar vänstersida; EAO533: bara bak (sidan okänd)', () => {
    expect(openSides(CMO123)).toEqual(['rear', 'left']);
    expect(openSides(EAO533)).toEqual(['rear']);
  });
});

describe('Korridor', () => {
  it('bakifrån: från kollits framkant till lastutrymmets bakkant i kollits bredd; från vänster: från vänster vägg', () => {
    const f = { u0: 2, u1: 3.2, v0: 0.8, v1: 1.6 };
    expect(corridor(f, 'rear', space)).toEqual({ u0: 2, u1: 7.35, v0: 0.8, v1: 1.6 });
    expect(corridor(f, 'left', space)).toEqual({ u0: 2, u1: 3.2, v0: 0, v1: 1.6 });
    expect(corridor(f, 'right', space)).toEqual({ u0: 2, u1: 3.2, v0: 0.8, v1: 2.45 });
  });
});

describe('Lasta bakifrån', () => {
  const back = P('Bak', 3.6, 0); // står i vänstra filen, längre bak

  it('en pall framför en annan i samma fil kan inte föras in', () => {
    const it = P('Ny', 0, 0, null, false);
    const r = canReachPlace(it, 0, 0, [back, it], space, ['rear']);
    expect(r.ok).toBe(false);
    expect(r.blockedBy.map((b) => b.id)).toEqual(['Bak']);
  });

  it('i filen bredvid är vägen fri (kant mot kant räknas inte som hinder)', () => {
    const it = P('Ny', 0, 0, null, false);
    expect(canReachPlace(it, 0, 0.8, [back, it], space, ['rear']).ok).toBe(true);
  });

  it('delvis överlapp i sidled räcker för att blockera', () => {
    const it = P('Ny', 0, 0, null, false);
    expect(canReachPlace(it, 0, 0.79, [back, it], space, ['rear']).ok).toBe(false);
  });

  it('med öppen vänstersida går det ändå, om sidokorridoren är fri', () => {
    const it = P('Ny', 0, 0, null, false);
    const r = canReachPlace(it, 0, 0, [back, it], space, ['rear', 'left']);
    expect(r).toMatchObject({ ok: true, side: 'left' });
  });

  it('en pall som står ovanpå en annan (w = 1,2 m) blockerar inte en pall på golvet', () => {
    const top = { ...P('Topp', 3.6, 0), w: 1.2 };
    const it = P('Ny', 0, 0, null, false);
    expect(canReachPlace(it, 0, 0, [top, it], space, ['rear']).ok).toBe(true);
  });
});

describe('Ta ut', () => {
  it('pallen längst fram kan inte tas ut bakifrån när filen bakom är full, men från vänster om den står vid vänster vägg', () => {
    const front = P('Fram', 0, 0);
    const back = P('Bak', 1.2, 0);
    expect(canTakeOut(front, [front, back], space, ['rear']).ok).toBe(false);
    expect(canTakeOut(front, [front, back], space, ['rear', 'left']).ok).toBe(true);
    // Mittenfilen nås inte från vänster när vänstra filen är upptagen bredvid
    const mid = P('Mitt', 0, 0.8);
    const midBack = P('MittBak', 1.2, 0.8);
    expect(canTakeOut(mid, [front, back, mid, midBack], space, ['rear', 'left']).ok).toBe(false);
  });
});

describe('Lossning stopp för stopp', () => {
  // Tre filer × två rader. Stopp 1 längst bak i vänster och mitten, stopp 2 längst fram, höger fil utan stopp.
  const rows = (stopFront: number | null, stopBack: number | null) => [
    P('F0', 0, 0, stopFront),
    P('F1', 0, 0.8, stopFront),
    P('B0', 1.2, 0, stopBack),
    P('B1', 1.2, 0.8, stopBack),
  ];

  it('stopp 1 bakom stopp 2: kan lossas bakifrån', () => {
    const r = unloadSequence(rows(2, 1), space, ['rear']);
    expect(r.ok).toBe(true);
    expect(r.stops.map((s) => s.order.length)).toEqual([2, 2]);
  });

  it('stopp 1 framför stopp 2: blockerat bakifrån – och vilka pallar som står i vägen', () => {
    const r = unloadSequence(rows(1, 2), space, ['rear']);
    expect(r.ok).toBe(false);
    expect(r.stops[0]!.blocked.map((b) => [b.id, b.blockedBy])).toEqual([
      ['F0', ['B0']],
      ['F1', ['B1']],
    ]);
  });

  it('samma lastning med öppen vänstersida: F0 tas ut från sidan, därefter är sidokorridoren fri för F1', () => {
    const r = unloadSequence(rows(1, 2), space, ['rear', 'left']);
    // F0 tas ut från vänster, därefter är vänsterkorridoren för F1 fri.
    expect(r.ok).toBe(true);
    expect(r.stops[0]!.order).toEqual(['F0', 'F1']);
  });

  it('gods utan stopp i vägen blockerar hela rundan', () => {
    const items = [P('X', 1.2, 0, null), P('S1', 0, 0, 1)];
    const r = unloadSequence(items, space, ['rear']);
    expect(r.ok).toBe(false);
    expect(r.stops[0]!.blocked[0]!.blockedBy).toEqual(['X']);
  });
});
