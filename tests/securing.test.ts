/**
 * Förenklad lastsäkring: blockering genom kontaktkedjor, friktion mot krav (0,8 g framåt, 0,5 g bakåt/sidled),
 * tippning (stel kropp) och provbromsning.
 */
import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { SECURING_REQ, securingAnalysis, slideForward } from '../src/physics/securing';

const space = { length: 7.35, width: 2.45, height: null };
const P = (id: string, u: number, v: number, extra: Partial<CargoItem> = {}): CargoItem => ({ ...makePallet('EUR', 700, u, v, id), id, ...extra });
const by = (r: ReturnType<typeof securingAnalysis>, id: string) => r.items.find((x) => x.id === id)!;

describe('Krav ur källan', () => {
  it('0,8 framåt, 0,5 bakåt och åt sidorna', () => {
    expect(SECURING_REQ).toMatchObject({ forward: 0.8, backward: 0.5, sideways: 0.5 });
  });
});

describe('Blockering framåt', () => {
  it('rad mot framstammen och raden bakom (kant i kant) är blockerade; en pall med 10 cm glipa är inte det', () => {
    const items = [P('A', 0, 0), P('B', 1.2, 0), P('C', 2.5, 0)];
    const r = securingAnalysis(items, space);
    expect(by(r, 'A').status.forward).toBe('blocked');
    expect(by(r, 'B').status.forward).toBe('blocked');
    expect(by(r, 'C').status.forward).toBe('needs'); // 0,10 m glipa > 0,03
    expect(r.needs.forward).toBe(1);
  });

  it('glipa på 2 cm räknas som kontakt (inom toleransen 3 cm)', () => {
    const r = securingAnalysis([P('A', 0, 0), P('B', 1.22, 0)], space);
    expect(by(r, 'B').status.forward).toBe('blocked');
  });

  it('stöd kräver sidoöverlapp: pall i filen bredvid stöttar inte', () => {
    const r = securingAnalysis([P('A', 0, 0), P('B', 1.2, 0.8)], space);
    expect(by(r, 'B').status.forward).toBe('needs');
  });
});

describe('Sidled', () => {
  it('tre pallar i bredd (2,40 m av 2,45) – 5 cm glipa totalt: ytterpallarna mot väggarna, mittenpallen stöttas om glipan är liten', () => {
    // 0,025 m glipa vid varje vägg
    const items = [P('L', 0, 0.025), P('M', 0, 0.825), P('R', 0, 1.625)];
    const r = securingAnalysis(items, space);
    expect(by(r, 'L').status.left).toBe('blocked');
    expect(by(r, 'M').status.left).toBe('blocked');
    expect(by(r, 'R').status.right).toBe('blocked');
    expect(by(r, 'M').status.right).toBe('blocked');
  });
});

describe('Friktion', () => {
  it('μ = 0,6 räcker åt sidorna och bakåt (0,5) men inte framåt (0,8)', () => {
    const r = securingAnalysis([P('X', 3, 0.8)], space, { mu: 0.6 });
    expect(by(r, 'X').status).toEqual({ forward: 'needs', backward: 'friction', left: 'friction', right: 'friction' });
  });
});

describe('Tippning (stel kropp)', () => {
  it('EUR-pall 1,2 m hög med tyngdpunkt 0,6 m: framåt 0,8·0,6 = 0,48 < 0,60 → tippar inte; tvärs 0,5·0,6 = 0,30 < 0,40 → tippar inte', () => {
    const r = securingAnalysis([P('X', 3, 0.8)], space);
    expect(Object.values(by(r, 'X').tips).some(Boolean)).toBe(false);
  });
  it('hög smal last (tyngdpunkt 1,0 m): tvärs 0,5·1,0 = 0,50 > 0,40 → tipprisk', () => {
    const r = securingAnalysis([P('X', 3, 0.8, { height: 2.0, cogHeight: 1.0 })], space);
    expect(by(r, 'X').tips.left).toBe(true);
    expect(by(r, 'X').tips.forward).toBe(true); // 0,8·1,0 = 0,80 > 0,60 → tippar även framåt
  });
});

describe('Provbromsning', () => {
  it('pallen med glipa glider fram till pallen framför; blockerade står kvar', () => {
    const items = [P('A', 0, 0), P('C', 2.5, 0), P('D', 2.5, 0.8)];
    const r = securingAnalysis(items, space);
    const u = slideForward(items, space, r);
    expect(u.get('A')).toBe(0);
    expect(u.get('C')).toBeCloseTo(1.2, 9); // tar emot A
    expect(u.get('D')).toBeCloseTo(0, 9); // ingen framför i sin fil → ända fram
  });
});
