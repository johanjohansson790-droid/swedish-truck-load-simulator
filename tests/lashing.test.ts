/**
 * Surrning enligt EN 12195-1, kontrollerad mot räkneexemplen i EU:s riktlinjer för bästa praxis – lastsäkring
 * för vägtransport (2014), avsnitt 6.2 (docs/sources/eu_bpg_lastsakring_2014_utdrag_2026-11-28.txt).
 */
import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import {
  combinedForwardSliding,
  crossRows,
  directDiagonalSliding,
  lashedIds,
  LASHING,
  lashingPlan,
  lashingsFor,
  loopGeometry,
  loopLashingForward,
  topOverSliding,
  topOverTipping,
  topOverTippingDual,
} from '../src/physics/lashing';
import { securingAnalysis } from '../src/physics/securing';

const deg = (d: number) => (d * Math.PI) / 180;
const t = (kg: number) => Math.round(kg / 100) / 10; // ton med en decimal

describe('Riktlinjernas exempel 2 (låda på plywoodgolv, två överfallssurrningar)', () => {
  const base = { n: 2, mu: 0.45, alphaRad: deg(74), ft_N: 5000 };
  it('ekv. 10: 16,0 t åt sidorna, 2,0 t framåt, 16,0 t bakåt', () => {
    expect(t(topOverSliding({ ...base, c: 0.5, fs: LASHING.fs.left }))).toBe(16.0);
    expect(t(topOverSliding({ ...base, c: 0.8, fs: LASHING.fs.forward }))).toBe(2.0);
    expect(t(topOverSliding({ ...base, c: 0.5, fs: LASHING.fs.backward }))).toBe(16.0);
  });
  it('ekv. 35: en surrning med grimma (LC 2 000 daN, α 43°, β 16°) håller 8,2 t framåt', () => {
    expect(t(loopLashingForward({ n: 1, fr_N: 20000, mu: 0.45, alphaRad: deg(43), betaRad: deg(16) }))).toBe(8.2);
  });
  it('ekv. 16: tippning i sidled (h 2,4, w 1,0, α 74°): 8,9 t med STF och c_y 0,5; 8,1 t med 0,5·LC och c_y 0,6', () => {
    expect(t(topOverTipping({ n: 2, ft_N: 5000, alphaRad: deg(74), cy: 0.5, hOverW: 2.4, fs: 1.1 }))).toBe(8.9);
    expect(t(topOverTipping({ n: 2, ft_N: 10000, alphaRad: deg(74), cy: 0.6, hOverW: 2.4, fs: 1.1 }))).toBe(8.1);
  });
  it('friktionen räcker ensam när μ ≥ c → oändlig kapacitet; stabil last tippar inte', () => {
    expect(topOverSliding({ ...base, mu: 0.6, c: 0.5, fs: 1.1 })).toBe(Infinity);
    expect(topOverTipping({ n: 1, ft_N: 5000, alphaRad: deg(80), cy: 0.6, hOverW: 1.5, fs: 1.1 })).toBe(Infinity);
  });
});

describe('Antal band', () => {
  it('avrundas uppåt; ingen massa → 0; noll kapacitet → oändligt', () => {
    expect(lashingsFor(1000, 400)).toBe(3);
    expect(lashingsFor(800, 400)).toBe(2);
    expect(lashingsFor(0, 400)).toBe(0);
    expect(lashingsFor(500, Infinity)).toBe(0);
    expect(lashingsFor(500, 0)).toBe(Infinity);
  });
});

const space = { length: 7.35, width: 2.45, height: null };
const P = (id: string, u: number, v: number, extra: Partial<CargoItem> = {}): CargoItem => ({ ...makePallet('EUR', 700, u, v, id), id, ...extra });

describe('Rader och plan', () => {
  it('tre pallar i bredd bildar en rad, nästa rad bakom blir en egen', () => {
    const rows = crossRows([P('a', 0, 0), P('b', 0, 0.8), P('c', 0, 1.6), P('d', 1.2, 0)]);
    expect(rows.map((r) => r.map((i) => i.id).sort())).toEqual([['a', 'b', 'c'], ['d']]);
  });

  it('rad med 2 × 700 kg mitt i skåpet utan stöd, μ 0,2, STF 400 daN: band per riktning ur ekv. 10', () => {
    const items = [P('L', 3, 0.425), P('R', 3, 1.225)];
    const sec = securingAnalysis(items, space, { mu: 0.2 });
    const plan = lashingPlan(items, space, sec, { stf_daN: 400 });
    const row = plan.rows[0]!;
    // α = atan(1,2 / 0,425)
    expect(row.alpha).toBeCloseTo(Math.atan2(1.2, 0.425), 9);
    const per = (c: number, fs: number) => topOverSliding({ n: 1, mu: 0.2, alphaRad: row.alpha, ft_N: 4000, c, fs });
    expect(row.sliding.left).toBe(Math.ceil(1400 / per(0.5, 1.1)));
    expect(row.sliding.forward).toBe(Math.ceil(1400 / per(0.8, 1.25)));
    expect(row.total).toBe(row.sliding.forward);
    expect(row.governing).toBe('forward');
    // Handräknat: ett band klarar 2·0,2·sinα·4 000 / (9,81·0,6·1,25) ≈ 205 kg framåt → 7 band
    expect(row.sliding.forward).toBe(7);
    expect(plan.forwardHeavy).toBe(1);
  });

  it('blockerad rad mot framstammen behöver inga band framåt; friktionsmatta tar sidled och bakåt', () => {
    const items = [P('L', 0, 0.425), P('R', 0, 1.225)];
    const sec = securingAnalysis(items, space, { mu: 0.6 });
    const plan = lashingPlan(items, space, sec, { stf_daN: 400 });
    expect(plan.rows[0]!.sliding).toEqual({ forward: 0, backward: 0, left: 0, right: 0 });
    expect(plan.total).toBe(0);
  });

  it('deformerbart gods halverar förspänningen och ger fler band', () => {
    const items = [P('L', 3, 0.425), P('R', 3, 1.225)];
    const sec = securingAnalysis(items, space, { mu: 0.3 });
    const a = lashingPlan(items, space, sec, { stf_daN: 400 });
    const b = lashingPlan(items, space, sec, { stf_daN: 400, deformable: true });
    expect(b.ft_N).toBe(2000);
    expect(b.total).toBeGreaterThan(a.total);
  });

  it('hög last med tipprisk i sidled räknas med ekv. 16 och c_y 0,6', () => {
    const items = [P('X', 3, 0.825, { height: 2.0, cogHeight: 1.0, mass: 500 })];
    const sec = securingAnalysis(items, space, { mu: 0.6 });
    const plan = lashingPlan(items, space, sec, { stf_daN: 250 });
    const row = plan.rows[0]!;
    const per = topOverTipping({ n: 1, ft_N: 2500, alphaRad: row.alpha, cy: 0.6, hOverW: 1.0 / 0.4, fs: 1.1 });
    expect(row.tipping).toBe(Math.ceil(500 / per));
    expect(row.tipping).toBeGreaterThan(0);
    expect(lashedIds(plan).has('X')).toBe(true);
  });

  it('μ = 0: överfallssurrning ger ingen friktion och planen är inte genomförbar', () => {
    const items = [P('X', 3, 0.8)];
    const sec = securingAnalysis(items, space, { mu: 0 });
    const plan = lashingPlan(items, space, sec, { stf_daN: 500 });
    expect(plan.feasible).toBe(false);
    expect(plan.rows[0]!.total).toBe(Infinity);
  });
});

describe('Riktlinjernas exempel 1 (låda på påhängsvagn, α 55°, grimma α 39° β 35°)', () => {
  it('ekv. 10: 13,7 t sida och bak, 1,7 t fram; ekv. 35: 7,5 t', () => {
    const base = { n: 2, mu: 0.45, alphaRad: deg(55), ft_N: 5000 };
    expect(t(topOverSliding({ ...base, c: 0.5, fs: 1.1 }))).toBe(13.7);
    expect(t(topOverSliding({ ...base, c: 0.8, fs: 1.25 }))).toBe(1.7);
    expect(t(loopLashingForward({ n: 1, fr_N: 20000, mu: 0.45, alphaRad: deg(39), betaRad: deg(35) }))).toBe(7.5);
  });
});

describe('Grimma framåt i planen', () => {
  it('geometri (antagande): rad 1,2 m, höjd 1,2 m, ingen sidoglipa → α = atan(0,6/1,2), β = 0', () => {
    const g = loopGeometry(1.2, 1.2, 0);
    expect(g.alpha).toBeCloseTo(Math.atan(0.5), 12);
    expect(g.beta).toBe(0);
    const h = loopGeometry(1.2, 1.2, 0.4);
    expect(h.beta).toBeCloseTo(Math.atan(0.4 / 1.2), 12);
    expect(h.alpha).toBeCloseTo(Math.atan2(0.6, Math.hypot(1.2, 0.4)), 12);
  });
  it('rad utan stöd framåt: grimmor ersätter de många överfallssurrningarna framåt', () => {
    const items = [P('L', 3, 0.025), P('M', 3, 0.825), P('R', 3, 1.625)];
    const sec = securingAnalysis(items, space, { mu: 0.2 });
    const plain = lashingPlan(items, space, sec, { stf_daN: 500 });
    const loop = lashingPlan(items, space, sec, { stf_daN: 500, loop: { lc_daN: 2000 } });
    const r0 = plain.rows[0]!;
    const r1 = loop.rows[0]!;
    expect(r0.governing).toBe('forward');
    // Handräknat: per grimma 2·20 000·(0,2·0,75·sin α + cos α)/(g·(0,8 − 0,15)), α = atan(0,6/1,2)
    const a = Math.atan(0.5);
    const per = (2 * 20000 * (0.2 * 0.75 * Math.sin(a) + Math.cos(a))) / (9.80665 * 0.65);
    expect(r1.loops).toBe(Math.ceil(2100 / per));
    expect(r1.loops).toBe(1);
    expect(r1.total).toBe(r1.loops + Math.max(r1.sliding.backward, r1.sliding.left, r1.sliding.right, r1.tipping));
    expect(r1.total).toBeLessThan(r0.total);
    expect(loop.forwardHeavy).toBe(0);
  });

  it('avsnitt 6.2.4 och 6.2.6: samverkan 2,0 + 8,2 = 10,2 t framåt, 0 grimmor när överfall räcker samt dubbel tippkontroll 8,9 / 8,1 t', () => {
    const comb = combinedForwardSliding({
      topCount: 2,
      ft_N: 5000,
      topAlphaRad: deg(74),
      loopCount: 1,
      fr_N: 20000,
      loopAlphaRad: deg(43),
      loopBetaRad: deg(16),
      mu: 0.45,
    });
    expect(t(comb)).toBe(10.2);

    const dual = topOverTippingDual({ n: 2, stf_N: 5000, lc_N: 20000, alphaRad: deg(74), hOverW: 2.4 });
    expect(t(dual.byStf_kg)).toBe(8.9);
    expect(t(dual.byLc_kg)).toBe(8.1);
    expect(t(dual.maxMass_kg)).toBe(8.1);
    expect(dual.governing).toBe('lc');

    // Hög men lätt pall (400 kg, μ 0,45) där tippbandet som redan sitter på raden ensamt täcker framåtglidningen → 0 grimmor!
    const tallLight = [P('T', 3, 0.825, { height: 2.2, cogHeight: 1.1, mass: 400 })];
    const sec = securingAnalysis(tallLight, space, { mu: 0.45 });
    const plan = lashingPlan(tallLight, space, sec, { stf_daN: 500, lc_daN: 2000, loop: { lc_daN: 2000 } });
    expect(plan.rows[0]!.tipping).toBe(1);
    expect(plan.rows[0]!.loops).toBe(0);
    expect(plan.rows[0]!.total).toBe(1);
  });
});

describe('Direktsurrning (diagonalsurrning) och surrningspunkter (15 § / EN 12640)', () => {
  it('direktsurrning med ett symmetriskt par (LC 2 000 daN, α 30°, β 45°) håller 3 122,3 kg även på oljig yta (μ = 0)', () => {
    // Handräknat: m = 2·1·20 000·cos 30°·cos 45° / (9,80665·0,8) = 10 000·√6 / (9,80665·0,8) ≈ 3 122,27 kg
    const m0 = directDiagonalSliding({ pairs: 1, fr_N: 20000, mu: 0, alphaRad: deg(30), betaRad: deg(45), c: 0.8 });
    expect(m0).toBeCloseTo((10000 * Math.sqrt(6)) / (9.80665 * 0.8), 6);
    // Med μ = 0,3: hold = 0,3·0,75·0,5 + √6/4, nämnare = 9,80665·(0,8 − 0,225)
    const m3 = directDiagonalSliding({ pairs: 1, fr_N: 20000, mu: 0.3, alphaRad: deg(30), betaRad: deg(45), c: 0.8 });
    expect(m3).toBeCloseTo((40000 * (0.1125 + Math.sqrt(6) / 4)) / (9.80665 * 0.575), 6);
    expect(directDiagonalSliding({ pairs: 1, fr_N: 20000, mu: 0.8, alphaRad: deg(30), betaRad: deg(45), c: 0.5 })).toBe(Infinity);
    expect(directDiagonalSliding({ pairs: 0, fr_N: 20000, mu: 0.3, alphaRad: deg(30), betaRad: deg(45), c: 0.8 })).toBe(0);
  });

  it('surrningspunkt med lägre LC (500 daN) än grimman (2 000 daN) takar FR till min(LC_band, LC_fästpunkt) och ökar antalet grimmor', () => {
    // Rad 3 × 700 = 2 100 kg, förstängd åt sidorna mot väggarna och bakåt med spärrbalk
    const items = [P('L', 3, 0.025), P('M', 3, 0.825), P('R', 3, 1.625)];
    const sec = securingAnalysis(items, space, { mu: 0.2, bar: { count: 2, capacity_daN: 800 } });
    const unknownAnchor = lashingPlan(items, space, sec, { stf_daN: 500, loop: { lc_daN: 2000 } });
    expect(unknownAnchor.anchorCheck.ok).toBeNull();
    expect(unknownAnchor.anchorCheck.capacity_N).toBeNull();
    expect(unknownAnchor.rows[0]!.loops).toBe(1);

    const strongAnchor = lashingPlan(items, space, sec, { stf_daN: 500, loop: { lc_daN: 2000 }, anchorLc_daN: 2000 });
    expect(strongAnchor.anchorCheck).toMatchObject({ demand_N: 20000, capacity_N: 20000, ok: true, loopCappedByAnchor: false });
    expect(strongAnchor.rows[0]!.loops).toBe(1);

    // Med 500 daN i golvet klarar en grimma bara 1 508,4 kg framåt → 2 grimmor krävs för 2 100 kg
    const weakAnchor = lashingPlan(items, space, sec, { stf_daN: 500, loop: { lc_daN: 2000 }, anchorLc_daN: 500 });
    expect(weakAnchor.anchorCheck).toMatchObject({ demand_N: 5000, capacity_N: 5000, ok: true, loopCappedByAnchor: true });
    expect(weakAnchor.rows[0]!.loops).toBe(2);

    // Även vid μ = 0 blir planen genomförbar när sidorna och bakåt är förstängda och grimma tar framåtkraften
    const secZero = securingAnalysis(items, space, { mu: 0, bar: { count: 2, capacity_daN: 1000 } });
    const zeroLoop = lashingPlan(items, space, secZero, { stf_daN: 500, loop: { lc_daN: 2000 }, anchorLc_daN: 2000 });
    expect(zeroLoop.feasible).toBe(true);
    expect(zeroLoop.rows[0]!.loops).toBe(1);
  });

  it('överbelastad fästpunkt (0,5·LC = 1 000 daN vid tippsurrning mot 800 daN i golvet) ger anchorCheck.ok = false; 0 band ger ok = true', () => {
    const blocked = [P('L', 0, 0.425), P('R', 0, 1.225)];
    expect(lashingPlan(blocked, space, securingAnalysis(blocked, space, { mu: 0.6 }), { stf_daN: 400 }).anchorCheck.ok).toBe(true);

    const tall = [P('T', 3, 0.825, { height: 2.0, cogHeight: 1.0, mass: 500 })];
    const sec = securingAnalysis(tall, space, { mu: 0.6 });
    const over = lashingPlan(tall, space, sec, { stf_daN: 500, lc_daN: 2000, anchorLc_daN: 800 });
    expect(over.anchorCheck).toMatchObject({ demand_N: 10000, capacity_N: 8000, ok: false });
    const ok = lashingPlan(tall, space, sec, { stf_daN: 500, lc_daN: 2000, anchorLc_daN: 1000 });
    expect(ok.anchorCheck).toMatchObject({ demand_N: 10000, capacity_N: 10000, ok: true });
  });

  it('diagonalsurrning i lashingPlan: 1 kryss (4 band) säkrar fristående rad i alla riktningar även vid μ = 0 och takas av svag golvögla', () => {
    // Fristående rad 3 × 700 = 2 100 kg mitt i skåpet utan framstams- eller bakstöd och med μ = 0
    const items = [P('L', 3, 0.025), P('M', 3, 0.825), P('R', 3, 1.625)];
    const secZero = securingAnalysis(items, space, { mu: 0 });
    const plain = lashingPlan(items, space, secZero, { stf_daN: 500 });
    expect(plain.feasible).toBe(false);

    // Med diagonalsurrning LC 2 000 daN blir planen genomförbar trots μ = 0 (1 kryss = 4 band)
    const dir = lashingPlan(items, space, secZero, { stf_daN: 500, direct: { lc_daN: 2000 }, anchorLc_daN: 2000 });
    expect(dir.feasible).toBe(true);
    expect(dir.rows[0]!.directSets).toBe(1);
    expect(dir.rows[0]!.total).toBe(4);
    expect(dir.rows[0]!.directAlpha).not.toBeNull();
    expect(dir.rows[0]!.directBeta).not.toBeNull();
    expect(dir.anchorCheck).toMatchObject({ demand_N: 20000, capacity_N: 20000, ok: true, directCappedByAnchor: false });

    // Svag golvögla (500 daN) takar FR till 5 000 N → kräver fler kryss (8 eller 12 band) och flaggar directCappedByAnchor
    const weak = lashingPlan(items, space, secZero, { stf_daN: 500, direct: { lc_daN: 2000 }, anchorLc_daN: 500 });
    expect(weak.feasible).toBe(true);
    expect(weak.rows[0]!.directSets).toBeGreaterThan(1);
    expect(weak.rows[0]!.total).toBe(weak.rows[0]!.directSets * 4);
    expect(weak.anchorCheck).toMatchObject({ demand_N: 5000, capacity_N: 5000, ok: true, directCappedByAnchor: true });
  });
});
