/**
 * Lastsäkring enligt TSFS 2017:25: krav 0,8/0,5/0,5 (7 §), 0,6 i sidled vid tipprisk (8 § allmänt råd),
 * förstängning med högst 15 cm sammanlagt fritt utrymme (16 §), friktion enligt bilaga 1 och väggarnas
 * hållfasthet enligt EN 12642 (riktlinjerna avsnitt 2.1–2.3).
 */
import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import {
  blockableMass,
  BLOCKING_MAX_FREE,
  formFitCapacity,
  FRICTION_TABLE,
  frictionOption,
  SECURING_DEFAULTS,
  SECURING_REQ,
  securingAnalysis,
  slideForward,
  slideSideways,
  stackedFormFitCapacity,
  wallCapacity,
} from '../src/physics/securing';
import { G } from '../src/physics/units';

const space = { length: 7.35, width: 2.45, height: null };
const P = (id: string, u: number, v: number, extra: Partial<CargoItem> = {}): CargoItem => ({ ...makePallet('EUR', 700, u, v, id), id, ...extra });
const by = (r: ReturnType<typeof securingAnalysis>, id: string) => r.items.find((x) => x.id === id)!;

describe('Krav ur TSFS 2017:25', () => {
  it('7 §: 0,8 framåt, 0,5 bakåt och i sidled; 8 § allmänt råd: 0,6 i sidled vid tipprisk; 16 §: 15 cm', () => {
    expect(SECURING_REQ).toMatchObject({ forward: 0.8, backward: 0.5, sideways: 0.5, sidewaysTipping: 0.6 });
    expect(BLOCKING_MAX_FREE).toBe(0.15);
  });
  it('bilaga 1: standardvärdet utan intyg är μ = 0,2 och alla värden över 0,2 kräver intyg', () => {
    expect(SECURING_DEFAULTS.mu).toBe(0.2);
    for (const f of FRICTION_TABLE) expect(f.needsCertificate).toBe(f.mu > 0.2);
    expect(frictionOption('sawn-ply').mu).toBe(0.45);
    expect(frictionOption('rubber').mu).toBe(0.6);
    expect(frictionOption('plastic-alu').mu).toBe(0.15);
    expect(frictionOption('finns-inte').mu).toBe(0.2);
  });
});

describe('Förstängning (16 §): sammanlagt fritt utrymme högst 15 cm', () => {
  it('rad mot framstammen och kedja bakåt: 0 + 10 cm = 10 cm → blockerad; nästa glipa 6 cm ger 16 cm → inte blockerad', () => {
    const items = [P('A', 0, 0), P('B', 1.3, 0), P('C', 2.56, 0)];
    const r = securingAnalysis(items, space);
    expect(by(r, 'A').status.forward).toBe('blocked');
    expect(by(r, 'B').status.forward).toBe('blocked');
    expect(by(r, 'B').free.forward).toBeCloseTo(0.1, 9);
    expect(by(r, 'C').status.forward).toBe('needs');
    expect(by(r, 'C').free.forward).toBeNull();
  });

  it('en ensam glipa på 14 cm mot framstammen räcker, 16 cm gör det inte', () => {
    expect(by(securingAnalysis([P('A', 0.14, 0)], space), 'A').status.forward).toBe('blocked');
    expect(by(securingAnalysis([P('A', 0.16, 0)], space), 'A').status.forward).toBe('needs');
  });

  it('stöd kräver sidoöverlapp: pall i filen bredvid stöttar inte', () => {
    const r = securingAnalysis([P('A', 0, 0), P('B', 1.2, 0.8)], space);
    expect(by(r, 'B').status.forward).toBe('needs');
  });

  it('tre pallar i bredd (2,40 m av 2,45): 5 cm sammanlagt → alla blockerade åt båda sidor', () => {
    const items = [P('L', 0, 0.025), P('M', 0, 0.825), P('R', 0, 1.625)];
    const r = securingAnalysis(items, space);
    for (const id of ['L', 'M', 'R']) {
      expect(by(r, id).status.left).toBe('blocked');
      expect(by(r, id).status.right).toBe('blocked');
    }
    expect(by(r, 'R').free.left).toBeCloseTo(0.025, 9);
  });

  it('två pallar i bredd (1,60 av 2,45 m) mitt i: 85 cm fritt → inte blockerade i sidled', () => {
    const r = securingAnalysis([P('L', 0, 0.425), P('R', 0, 1.225)], space);
    expect(by(r, 'L').status.left).toBe('needs');
    expect(by(r, 'R').status.right).toBe('needs');
  });

  it('kortaste kedjan väljs: via den längre grannpallen (5 cm) i stället för den tvärställda (5 + 40 cm)', () => {
    // A tvärställd (0,8 m längs flaket) 5 cm från framstammen, B längsgående mot framstammen, C bakom båda
    const items = [P('A', 0.05, 0, { rotated: true }), P('B', 0, 1.2), P('C', 1.25, 0.8)];
    const r = securingAnalysis(items, space);
    expect(by(r, 'A').free.forward).toBeCloseTo(0.05, 9);
    expect(by(r, 'C').status.forward).toBe('blocked');
    expect(by(r, 'C').free.forward).toBeCloseTo(0.05, 9);
  });

  it('staplat gods räknas inte som blockerat av väggen', () => {
    const r = securingAnalysis([P('A', 0, 0), P('B', 0, 0, { w: 1.2 })], space);
    expect(by(r, 'B').status.forward).toBe('needs');
  });
});

describe('Friktion', () => {
  it('μ = 0,6 (friktionsmatta) räcker åt sidorna och bakåt (0,5) men inte framåt (0,8)', () => {
    const r = securingAnalysis([P('X', 3, 0.8)], space, { mu: 0.6 });
    expect(by(r, 'X').status).toEqual({ forward: 'needs', backward: 'friction', left: 'friction', right: 'friction' });
  });
  it('standardvärdet μ = 0,2 räcker inte i någon riktning', () => {
    const r = securingAnalysis([P('X', 3, 0.8)], space);
    expect(Object.values(by(r, 'X').status).every((s) => s === 'needs')).toBe(true);
  });
});

describe('Tippning (EN 12195-1 ekv. 3: stabil om b > c·d)', () => {
  it('EUR-pall med tyngdpunkt 0,6 m: framåt 0,8·0,6 = 0,48 < 0,60; i sidled 0,6·0,6 = 0,36 < 0,40 → stabil', () => {
    const r = securingAnalysis([P('X', 3, 0.8)], space);
    expect(Object.values(by(r, 'X').tips).some(Boolean)).toBe(false);
  });
  it('tyngdpunkt 0,7 m: i sidled 0,6·0,7 = 0,42 > 0,40 → tipprisk (med 0,5 hade den klarat sig), framåt 0,56 < 0,60', () => {
    const r = securingAnalysis([P('X', 3, 0.8, { height: 1.6, cogHeight: 0.7 })], space);
    expect(by(r, 'X').tips.left).toBe(true);
    expect(by(r, 'X').tips.right).toBe(true);
    expect(by(r, 'X').tips.forward).toBe(false);
    expect(by(r, 'X').tips.backward).toBe(false);
  });
  it('förskjuten tyngdpunkt: 0,15 m åt vänster ger hävarm 0,25 åt vänster → tippar åt vänster men inte åt höger', () => {
    const r = securingAnalysis([P('X', 3, 0.8, { cogHeight: 0.5, cogOffsetV: -0.15 })], space);
    expect(by(r, 'X').tips.left).toBe(true); // 0,6·0,5 = 0,30 > 0,25
    expect(by(r, 'X').tips.right).toBe(false); // 0,30 < 0,55
  });
  it('blockerad pall tippar inte (stöttas av väggen eller grannen)', () => {
    const r = securingAnalysis([P('X', 0, 0, { height: 2.0, cogHeight: 1.0 })], space);
    expect(by(r, 'X').tips.forward).toBe(false);
    expect(by(r, 'X').tips.left).toBe(false);
    expect(by(r, 'X').tips.right).toBe(true);
  });
});

describe('Väggarnas hållfasthet (EN 12642 enligt riktlinjerna)', () => {
  it('framstam L: 0,4 P men högst 5 000 daN; hela riktlinjernas tabell 1 (avrundad nedåt till 0,1 t)', () => {
    const cap = wallCapacity('L', 'forward', 14797)!;
    expect(cap).toBe(50000);
    const table: [number, number][] = [
      [0.15, 7.8], [0.2, 8.4], [0.25, 9.2], [0.3, 10.1], [0.35, 11.3],
      [0.4, 12.7], [0.45, 14.5], [0.5, 16.9], [0.55, 20.3], [0.6, 25.4],
    ];
    for (const [mu, ton] of table) expect(Math.floor(blockableMass(cap, 0.8, mu) / 100) / 10).toBe(ton);
  });
  it('liten nyttolast: 0,4 P styr (10 t → 39 240 N)', () => {
    expect(wallCapacity('L', 'forward', 10000)).toBeCloseTo(0.4 * 10000 * G, 6);
  });
  it('sidoväggar L 0,3 P och μ 0,2 räcker precis för full nyttolast i sidled (riktlinjerna 2.1)', () => {
    const P = 14797;
    const cap = wallCapacity('L', 'left', P)!;
    expect(blockableMass(cap, 0.5, 0.2)).toBeCloseTo(P, 6);
  });
  it('bakre vägg L: 0,25 P högst 3 100 daN; XL: 0,3 P; okänd klass → null', () => {
    expect(wallCapacity('L', 'backward', 14797)).toBe(31000);
    expect(wallCapacity('XL', 'backward', 14797)).toBeCloseTo(0.3 * 14797 * G, 6);
    expect(wallCapacity('unknown', 'forward', 14797)).toBeNull();
    expect(wallCapacity('XL', 'forward', null)).toBeNull();
  });
  it('vägglasten summeras över kedjan: 2 × 700 kg mot framstammen vid μ 0,2 → 1 400·0,6·g', () => {
    const items = [P('A', 0, 0), P('B', 1.2, 0)];
    const unk = securingAnalysis(items, space, { payload_kg: 14797 });
    expect(unk.walls.forward.mass).toBe(1400);
    expect(unk.walls.forward.load_N).toBeCloseTo(1400 * 0.6 * G, 6);
    expect(unk.walls.forward.ok).toBeNull(); // kan inte fastställas
    const L = securingAnalysis(items, space, { payload_kg: 14797, body: 'L' });
    expect(L.walls.forward.ok).toBe(true);
    // Ingen last mot bakdörrarna → ingen kraft, alltid ok
    expect(L.walls.backward.ok).toBe(true);
  });
  it('för tung last mot en L-framstam överskrider 5 000 daN', () => {
    const items = Array.from({ length: 6 }, (_, k) => P(`A${k}`, 1.2 * k, 0, { mass: 1500 }));
    const r = securingAnalysis(items, space, { payload_kg: 14797, body: 'L' });
    expect(r.walls.forward.mass).toBe(9000);
    expect(r.walls.forward.ok).toBe(false); // 9 000 kg > 8,4 t
  });
});

describe('Provbromsning och provsväng', () => {
  it('pallen med glipa glider fram till pallen framför; blockerade och surrade står kvar', () => {
    const items = [P('A', 0, 0), P('C', 2.5, 0), P('D', 2.5, 0.8)];
    const r = securingAnalysis(items, space);
    const u = slideForward(items, space, r);
    expect(u.get('A')).toBe(0);
    expect(u.get('C')).toBeCloseTo(1.2, 9);
    expect(u.get('D')).toBeCloseTo(0, 9);
    expect(slideForward(items, space, r, new Set(['C'])).get('C')).toBe(2.5);
  });
  it('i en högerkurva glider osäkrade pallar åt vänster till väggen eller grannen', () => {
    const items = [P('L', 3, 0.4), P('R', 3, 1.4)];
    const r = securingAnalysis(items, space);
    const v = slideSideways(items, space, r, 'left');
    expect(v.get('L')).toBeCloseTo(0, 9);
    expect(v.get('R')).toBeCloseTo(0.8, 9); // tar emot L
    const w = slideSideways(items, space, r, 'right');
    expect(w.get('R')).toBeCloseTo(space.width - 0.8, 9);
    expect(w.get('L')).toBeCloseTo(space.width - 1.6, 9);
  });
  it('högt smalt kolli med tipprisk flyttas vid provbromsning/provsväng även när friktionen mot glidning räcker', () => {
    const tall = [P('T', 3, 0.8, { length: 0.6, width: 0.6, height: 2.0, cogHeight: 1.0 })];
    const rSide = securingAnalysis(tall, space, { mu: 0.6 });
    expect(by(rSide, 'T').status.left).toBe('friction');
    expect(by(rSide, 'T').tips.left).toBe(true);
    expect(slideSideways(tall, space, rSide, 'left').get('T')).toBeCloseTo(0, 9);
    const rFwd = securingAnalysis(tall, space, { mu: 0.85 });
    expect(by(rFwd, 'T').status.forward).toBe('friction');
    expect(by(rFwd, 'T').tips.forward).toBe(true);
    expect(slideForward(tall, space, rFwd).get('T')).toBeCloseTo(0, 9);
  });
});

describe('Formsluten last utan surrning (EU-riktlinjerna avsnitt 6.3)', () => {
  it('CMO123 (P 14 797 kg, 18 EUR-platser): kod L med μ 0,2 begränsas av framstammens 5 000 daN → 8 498 kg (472 kg/pall)', () => {
    expect(formFitCapacity('unknown', 14797, 0.2, 18)).toBeNull();
    expect(formFitCapacity('L', null, 0.2, 18)).toBeNull();
    const L = formFitCapacity('L', 14797, 0.2, 18)!;
    // m_fram = 50 000 / (0,6 · g) = 8 497,64 kg; m_bak = 31 000 / (0,3 · g) = 10 537,07 kg; m_sida = 14 797 kg
    expect(L.governing).toBe('forward');
    expect(L.maxTotal_kg).toBeCloseTo(50000 / (0.6 * G), 6);
    expect(L.maxPallet_kg).toBeCloseTo(50000 / (0.6 * G * 18), 6);
    expect(Math.floor(L.maxPallet_kg)).toBe(472);
    expect(L.byDir.side).toBeCloseTo(14797, 6);
  });
  it('kod XL med μ 0,30: framstam 0,5 P klarar exakt full nyttolast P (riktlinjerna avsnitt 2.2)', () => {
    const xl = formFitCapacity('XL', 14797, 0.3, 18)!;
    expect(xl.governing).toBe('forward');
    expect(xl.maxTotal_kg).toBeCloseTo(14797, 6);
    expect(xl.maxPallet_kg).toBeCloseTo(14797 / 18, 6);
  });
  it('tvålagers pallstapel (avsnitt 6.3 sista stycket): låg mellanfriktion gör att övre lagret styr, annars hela stapeln', () => {
    expect(stackedFormFitCapacity('unknown', 14797, 0.6, 0.2, 18)).toBeNull();
    // Friktionsmatta på golvet (μ 0,60), men plast/kartong mellan lagren (μ 0,20) och L-kaross:
    // övre halvan av L-framstam = 2 500 daN → m_övre = 25 000 / (0,6·g·18) = 236,0 kg/pall < hel stapel 50 000 / (0,2·g·36) = 708,1 kg/pall
    const upperGov = stackedFormFitCapacity('L', 14797, 0.6, 0.2, 18)!;
    expect(upperGov.limitedBy).toBe('upperLayer');
    expect(upperGov.governingDir).toBe('forward');
    expect(upperGov.maxPallet_kg).toBeCloseTo(25000 / (0.6 * G * 18), 6);
    expect(upperGov.maxStack_kg).toBeCloseTo(2 * upperGov.maxPallet_kg, 6);

    // Mellanlägg med hög friktion (μ 0,60), men golv utan matta (μ 0,20): hela stapeln mot golvet styr
    const stackGov = stackedFormFitCapacity('L', 14797, 0.2, 0.6, 18)!;
    expect(stackGov.limitedBy).toBe('fullStack');
    expect(stackGov.maxPallet_kg).toBeCloseTo(50000 / (0.6 * G * 36), 6);
  });
});
