/**
 * Dimensionering av surrning enligt EN 12195-1, så som formlerna återges i Europeiska kommissionens riktlinjer
 * för bästa praxis – lastsäkring för vägtransport (2014), kapitel 6 (docs/sources/eu_bpg_lastsakring_2014_utdrag_2026-11-28.txt).
 *
 *  Ekv. 10  Överfallssurrning mot glidning:  m = n·2·μ·sinα·F_T / (g·(c_x,y − μ·c_z)·f_s)
 *  Ekv. 16  Överfallssurrning mot tippning i sidled (en rad, tyngdpunkt i mitten):
 *                                            m = 2·n·F_T·sinα / (g·(c_y·h/w − c_z)·f_s)
 *  Ekv. 35  Surrning med grimma framåt:      m = 2·n·F_R·(μ·f_μ·sinα + cosα·cosβ) / (g·(c_x − μ·f_μ·c_z))
 *  f_s = 1,25 framåt och 1,1 åt sidorna och bakåt, f_μ = 0,75, c_z = 1,0.
 *
 * F_T är den faktiska förspänningen, normalt bandets STF enligt etiketten. Riktlinjerna anger typiska STF 250–500
 * daN och LC 1 600–2 000 daN för 50 mm polyesterband.
 *
 * Tippning: riktlinjerna räknar med c_y = 0,5 och F_T = STF, eller c_y = 0,6 och F_T = 0,5·LC, och tar det
 * lägsta. Här används c_y = 0,6 (TSFS 2017:25 8 § allmänt råd) med F_T = STF, vilket aldrig ger färre band.
 *
 * Surrningsvinkeln α räknas ur geometrin med ANTAGANDET att surrningspunkterna sitter vid golvkanten mot
 * sidoväggarna. Verkliga surrningspunkter, kantskydd och deformerbart gods påverkar resultatet.
 */
import type { Space } from '../cargo/collision';
import { footprint, type CargoItem } from '../cargo/types';
import { DIRS, req, SECURING_REQ, tipArm, type Dir, type SecuringResult } from './securing';
import { G } from './units';

export const LASHING = {
  fs: { forward: 1.25, backward: 1.1, left: 1.1, right: 1.1 } as Record<Dir, number>,
  fMu: 0.75,
  cz: 1,
  /** Typiska värden för 50 mm polyesterband enligt riktlinjerna avsnitt 4.1.1 */
  typicalStf_daN: [250, 500] as const,
  typicalLc_daN: [1600, 2000] as const,
  source: 'EN 12195-1 ekv. 10, 16 och 35 enligt EU:s riktlinjer för bästa praxis – lastsäkring (2014)',
} as const;

const daN = (x: number) => x * 10;

/** Ekv. 10: lastvikt [kg] som n överfallssurrningar hindrar från att glida. Infinity om friktionen räcker. */
export function topOverSliding(p: { n: number; mu: number; alphaRad: number; ft_N: number; c: number; fs: number }): number {
  const den = G * (p.c - p.mu * LASHING.cz) * p.fs;
  if (den <= 1e-12) return Infinity;
  return (p.n * 2 * p.mu * Math.sin(p.alphaRad) * p.ft_N) / den;
}

/** Ekv. 16: lastvikt [kg] som n överfallssurrningar hindrar från att tippa i sidled. Infinity om stabil. */
export function topOverTipping(p: { n: number; ft_N: number; alphaRad: number; cy: number; hOverW: number; fs: number }): number {
  const den = G * (p.cy * p.hOverW - LASHING.cz) * p.fs;
  if (den <= 1e-12) return Infinity;
  return (2 * p.n * p.ft_N * Math.sin(p.alphaRad)) / den;
}

/**
 * Ekv. 16 enligt EU-riktlinjerna avsnitt 6.2.6 (när både STF och LC är kända): prövar dels c_y = 0,5 med F_T = STF,
 * dels c_y = 0,6 med F_T = 0,5·LC, och väljer det lägsta värdet.
 */
export function topOverTippingDual(p: {
  n: number;
  stf_N: number;
  lc_N: number;
  alphaRad: number;
  hOverW: number;
  fs?: number;
}): { byStf_kg: number; byLc_kg: number; maxMass_kg: number; governing: 'stf' | 'lc' } {
  const fs = p.fs ?? LASHING.fs.left;
  const byStf_kg = topOverTipping({ n: p.n, ft_N: p.stf_N, alphaRad: p.alphaRad, cy: SECURING_REQ.sideways, hOverW: p.hOverW, fs });
  const byLc_kg = topOverTipping({ n: p.n, ft_N: 0.5 * p.lc_N, alphaRad: p.alphaRad, cy: SECURING_REQ.sidewaysTipping, hOverW: p.hOverW, fs });
  return {
    byStf_kg,
    byLc_kg,
    maxMass_kg: Math.min(byStf_kg, byLc_kg),
    governing: byStf_kg <= byLc_kg ? 'stf' : 'lc',
  };
}

/** Ekv. 35: lastvikt [kg] som n surrningar med grimma hindrar från att glida framåt. */
export function loopLashingForward(p: { n: number; fr_N: number; mu: number; alphaRad: number; betaRad: number; cx?: number }): number {
  const cx = p.cx ?? SECURING_REQ.forward;
  const den = G * (cx - p.mu * LASHING.fMu * LASHING.cz);
  if (den <= 1e-12) return Infinity;
  return (2 * p.n * p.fr_N * (p.mu * LASHING.fMu * Math.sin(p.alphaRad) + Math.cos(p.alphaRad) * Math.cos(p.betaRad))) / den;
}

/**
 * Symmetrisk diagonalsurrning (direktsurrning enligt EN 12195-1): lastvikt [kg] som `pairs` symmetriska par
 * (= 2·pairs diagonala band) med tillåten kraft `fr_N = min(LC_band, LC_fästpunkt)` per part hindrar från att glida i
 * en riktning med horisontalkoefficient `c`. Fungerar även på friktionslösa/oljiga ytor (μ = 0).
 */
export function directDiagonalSliding(p: {
  pairs: number;
  fr_N: number;
  mu: number;
  alphaRad: number;
  betaRad: number;
  c: number;
}): number {
  if (p.pairs <= 0 || p.fr_N <= 0) return 0;
  const den = G * (p.c - p.mu * LASHING.fMu * LASHING.cz);
  if (den <= 1e-12) return Infinity;
  const hold = p.mu * LASHING.fMu * Math.sin(p.alphaRad) + Math.cos(p.alphaRad) * Math.cos(p.betaRad);
  if (hold <= 1e-12) return 0;
  return (2 * p.pairs * p.fr_N * hold) / den;
}

/**
 * EU-riktlinjerna avsnitt 6.2.4: samlad lastvikt [kg] som hindras från att glida framåt av både överfallssurrningar
 * (ekv. 10) och surrningar med grimma (ekv. 35) tillsammans.
 */
export function combinedForwardSliding(p: {
  topCount: number;
  ft_N: number;
  topAlphaRad: number;
  loopCount: number;
  fr_N: number;
  loopAlphaRad: number;
  loopBetaRad: number;
  mu: number;
  cx?: number;
}): number {
  const cx = p.cx ?? SECURING_REQ.forward;
  const mTop =
    p.topCount > 0
      ? topOverSliding({ n: p.topCount, mu: p.mu, alphaRad: p.topAlphaRad, ft_N: p.ft_N, c: cx, fs: LASHING.fs.forward })
      : 0;
  const mLoop =
    p.loopCount > 0
      ? loopLashingForward({ n: p.loopCount, fr_N: p.fr_N, mu: p.mu, alphaRad: p.loopAlphaRad, betaRad: p.loopBetaRad, cx })
      : 0;
  return mTop + mLoop;
}

/** Antal band som krävs för massan m när ett band klarar `perLashing` kg. */
export const lashingsFor = (m: number, perLashing: number): number => (m <= 1e-9 || perLashing === Infinity ? 0 : perLashing <= 1e-9 ? Infinity : Math.ceil(m / perLashing - 1e-9));

export interface LashingRow {
  index: number;
  ids: string[];
  /** Längs lastutrymmet [m] */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** Lastens höjd i raden (överkant) [m] */
  height: number;
  /** Total massa i raden [kg] */
  mass: number;
  /** Surrningsvinkel [rad] */
  alpha: number;
  /** Massa som behöver surras per riktning (kollin som varken är blockerade eller hålls av friktionen) [kg] */
  massNeeding: Record<Dir, number>;
  /** Band som krävs mot glidning per riktning (ekv. 10) */
  sliding: Record<Dir, number>;
  /** Band som krävs mot tippning i sidled (ekv. 16) */
  tipping: number;
  /** Surrningar med grimma framåt (ekv. 35), om valt; ersätter då överfallssurrning framåt */
  loops: number;
  /** Grimmans vinklar [rad] (antagen geometri, se loopGeometry) */
  loopAlpha: number | null;
  loopBeta: number | null;
  /** Antal kompletta 4-bands diagonalsurrningskryss (direktsurrning EN 12195-1; 1 kryss = 4 band) */
  directSets: number;
  /** Diagonalsurrningens vinklar [rad] (α mot golv, β mot fordonets längsaxel) */
  directAlpha: number | null;
  directBeta: number | null;
  /** Band för raden: överfallssurrningar + grimmor + 4·directSets */
  total: number;
  /** Riktning som kräver flest band */
  governing: Dir | 'tipping' | null;
}

export interface AnchorPointCheck {
  /** Största kraft på en enskild surrningspunkt i golvet [N] (0 om inga band används) */
  demand_N: number;
  /** Märkt kapacitet LC på skåpets surrningspunkter [N], null = okänd (15 §) */
  capacity_N: number | null;
  /** true = klarar (eller inga band behövs), false = fästpunkten överbelastas, null = fästpunktens hållfasthet okänd */
  ok: boolean | null;
  /** true om grimmans effektiva kraft FR takades av en svagare surrningspunkt (min(LC_band, LC_fästpunkt)) */
  loopCappedByAnchor: boolean;
  /** true om diagonalsurrningens effektiva kraft FR takades av en svagare surrningspunkt */
  directCappedByAnchor?: boolean;
}

export interface LashingPlan {
  rows: LashingRow[];
  total: number;
  /** Raderna där överfallssurrning framåt kräver orimligt många band jämfört med blockering */
  forwardHeavy: number;
  ft_N: number;
  mu: number;
  /** false om μ = 0 och varken grimma eller diagonalsurrning används (överfallssurrning ger ingen friktion) */
  feasible: boolean;
  /** Kontroll av fordonets surrningspunkter i golvet enligt TSFS 2017:25 15 § och EN 12640 */
  anchorCheck: AnchorPointCheck;
}

/**
 * Grimmans geometri (ANTAGANDE): grimman ligger an mot radens framsida på halva lasthöjden och fästs i golvkanten vid
 * sidoväggarna, en radlängd bakom framsidan. α är vinkeln mot flaket och β vinkeln mot fordonets längsaxel.
 */
export function loopGeometry(rowLength: number, height: number, sideGap: number): { alpha: number; beta: number } {
  const dx = Math.max(rowLength, 0.1);
  const dy = Math.max(sideGap, 0);
  return { alpha: Math.atan2(height / 2, Math.hypot(dx, dy)), beta: Math.atan2(dy, dx) };
}

/**
 * Diagonalsurrningens geometri (ANTAGANDE för direktsurrning enligt EN 12195-1): 4 symmetriska diagonalband från
 * lastens övre hörn (0,85·h) ut till golvets surrningsöglor vid sidoväggarna, med längdutdrag `dx` och sidavstånd `dy`.
 * Returnerar vertikal vinkel α mot golvet samt horisontell vinkel β mot längsaxeln (sidled har β_sida = π/2 − β).
 */
export function directGeometry(rowLength: number, height: number, sideGap: number): { alpha: number; beta: number } {
  const dx = Math.max(0.45, Math.min(1.4, rowLength * 0.65));
  const dy = Math.max(0.25, sideGap);
  const attachH = Math.max(0.25, height * 0.85);
  return {
    alpha: Math.atan2(attachH, Math.hypot(dx, dy)),
    beta: Math.atan2(dy, dx),
  };
}

/** Grupperar golvkollin i tvärgående rader (överlapp längs u minst halva det kortare kollit). Staplat gods följer kollit under. */
export function crossRows(items: CargoItem[]): CargoItem[][] {
  const loaded = items.filter((i) => i.loaded);
  const floor = loaded.filter((i) => i.w <= 1e-6).sort((a, b) => a.u - b.u);
  const rows: { u0: number; u1: number; items: CargoItem[] }[] = [];
  for (const it of floor) {
    const f = footprint(it);
    const len = f.u1 - f.u0;
    const row = rows.find((r) => Math.min(r.u1, f.u1) - Math.max(r.u0, f.u0) >= Math.min(len, r.u1 - r.u0) / 2 - 1e-9);
    if (row) {
      row.items.push(it);
      row.u0 = Math.min(row.u0, f.u0);
      row.u1 = Math.max(row.u1, f.u1);
    } else rows.push({ u0: f.u0, u1: f.u1, items: [it] });
  }
  for (const it of loaded.filter((i) => i.w > 1e-6)) {
    const f = footprint(it);
    const c = (f.u0 + f.u1) / 2;
    const row = rows.find((r) => c >= r.u0 - 1e-9 && c <= r.u1 + 1e-9) ?? rows[rows.length - 1];
    if (row) row.items.push(it);
    else rows.push({ u0: f.u0, u1: f.u1, items: [it] });
  }
  return rows.sort((a, b) => a.u0 - b.u0).map((r) => r.items);
}

/**
 * Antal överfallssurrningar per tvärgående rad. Massan som räknas per riktning är bara de kollin som varken
 * är blockerade (16 §) eller hålls av friktionen. Tippning räknas för kollin med tipprisk i sidled.
 */
export function lashingPlan(
  items: CargoItem[],
  space: Space,
  sec: SecuringResult,
  o: {
    stf_daN: number;
    /** Märkt LC [daN] på överfallssurrningen för dubbel tippkontroll enligt avsnitt 6.2.6 (null/utelämnad → konservativt c_y = 0,6 med STF) */
    lc_daN?: number | null;
    deformable?: boolean;
    /** Grimma framåt med bandets LC [daN] */
    loop?: { lc_daN: number } | null;
    /** Diagonalsurrning (direktsurrning EN 12195-1: 4 symmetriska diagonalband per kryss) med bandets LC [daN] */
    direct?: { lc_daN: number } | null;
    /** Märkt LC [daN] på skåpets surrningspunkter i golvet (TSFS 2017:25 15 § / EN 12640), null/utelämnad = okänd */
    anchorLc_daN?: number | null;
  },
): LashingPlan {
  const ft_N = daN(o.stf_daN) * (o.deformable ? 0.5 : 1);
  const topLc_N = o.lc_daN != null && o.lc_daN > 0 ? daN(o.lc_daN) * (o.deformable ? 0.5 : 1) : null;
  const anchorLc_N = o.anchorLc_daN != null && o.anchorLc_daN > 0 ? daN(o.anchorLc_daN) : null;
  const rawLoopFr_N = o.loop ? daN(o.loop.lc_daN) : 0;
  const effLoopFr_N = o.loop ? (anchorLc_N !== null ? Math.min(rawLoopFr_N, anchorLc_N) : rawLoopFr_N) : 0;
  const rawDirectFr_N = o.direct ? daN(o.direct.lc_daN) : 0;
  const effDirectFr_N = o.direct ? (anchorLc_N !== null ? Math.min(rawDirectFr_N, anchorLc_N) : rawDirectFr_N) : 0;
  const mu = sec.mu;
  const byId = new Map(sec.items.map((r) => [r.id, r] as const));
  const rows: LashingRow[] = crossRows(items).map((list, index) => {
    const fps = list.map((i) => footprint(i));
    const u0 = Math.min(...fps.map((f) => f.u0));
    const u1 = Math.max(...fps.map((f) => f.u1));
    const v0 = Math.min(...fps.map((f) => f.v0));
    const v1 = Math.max(...fps.map((f) => f.v1));
    const height = Math.max(...list.map((i) => i.w + i.height));
    const dx = Math.max(v0, space.width - v1, 0);
    const alpha = Math.atan2(height, dx);
    const massNeeding = { forward: 0, backward: 0, left: 0, right: 0 } as Record<Dir, number>;
    // Rullande gods i rullriktningen: ekv. 10 med klossningens rullgräns c_rull i stället för μ (klämkraften från
    // överfallssurrningen ökar normalkraften och därmed klossens återförande moment på samma sätt som friktionen).
    const massFric = { forward: 0, backward: 0, left: 0, right: 0 } as Record<Dir, number>;
    const rollingNeed = { forward: [], backward: [], left: [], right: [] } as Record<Dir, { mass: number; mu: number }[]>;
    for (const it of list) {
      const r = byId.get(it.id);
      if (!r) continue;
      for (const d of DIRS) {
        if (r.status[d] !== 'needs') continue;
        massNeeding[d] += it.mass;
        if (r.rolls?.[d]) rollingNeed[d].push({ mass: it.mass, mu: Math.max(0, Math.min(mu, r.rollThreshold_g ?? 0)) });
        else massFric[d] += it.mass;
      }
    }
    const fracDemand = (m: number, per: number) => (m <= 1e-9 || per === Infinity ? 0 : per <= 1e-9 ? Infinity : m / per);
    const ceilDemand = (x: number) => (x <= 1e-9 ? 0 : Number.isFinite(x) ? Math.ceil(x - 1e-9) : Infinity);
    const sliding = {} as Record<Dir, number>;
    for (const d of DIRS) {
      const per = topOverSliding({ n: 1, mu, alphaRad: alpha, ft_N, c: req(d), fs: LASHING.fs[d] });
      let demand = fracDemand(massFric[d], per);
      for (const rn of rollingNeed[d]) {
        demand += fracDemand(rn.mass, topOverSliding({ n: 1, mu: rn.mu, alphaRad: alpha, ft_N, c: req(d), fs: LASHING.fs[d] }));
      }
      sliding[d] = ceilDemand(demand);
    }
    const rowMuMin = (d: Dir) => Math.min(mu, ...rollingNeed[d].map((x) => x.mu));
    let tippingDemand = 0;
    for (const it of list) {
      const r = byId.get(it.id);
      if (!r || !(r.tips.left || r.tips.right)) continue;
      const f = footprint(it);
      // h/w ur tyngdpunktens höjd och kortaste hävarm till tippkanten (= h/w för tyngdpunkt i mitten)
      const b = Math.min(tipArm(it, f, 'left'), tipArm(it, f, 'right'));
      const hOverW = it.cogHeight / Math.max(b, 1e-6);
      const per =
        topLc_N !== null
          ? topOverTippingDual({ n: 1, stf_N: ft_N, lc_N: topLc_N, alphaRad: alpha, hOverW, fs: LASHING.fs.left }).maxMass_kg
          : topOverTipping({ n: 1, ft_N, alphaRad: alpha, cy: SECURING_REQ.sidewaysTipping, hOverW, fs: LASHING.fs.left });
      tippingDemand = per <= 0 ? Infinity : tippingDemand + it.mass / per;
    }
    const tipping = tippingDemand <= 0 ? 0 : Number.isFinite(tippingDemand) ? Math.ceil(tippingDemand - 1e-9) : Infinity;

    // Diagonalsurrning (direktsurrning EN 12195-1): ersätter överfallssurrning + grimma med 4-bands kryss (1 kryss = 4 band)
    let directSets = 0;
    let directAlpha: number | null = null;
    let directBeta: number | null = null;
    let top = 0;
    let loops = 0;
    let loopAlpha: number | null = null;
    let loopBeta: number | null = null;
    let governing: LashingRow['governing'] = null;

    const needsAny = DIRS.some((d) => massNeeding[d] > 0) || tipping > 0;
    if (o.direct && needsAny) {
      const dg = directGeometry(u1 - u0, height, dx);
      directAlpha = dg.alpha;
      directBeta = dg.beta;
      for (const d of DIRS) {
        if (massNeeding[d] <= 0) continue;
        const betaDir = d === 'forward' || d === 'backward' ? dg.beta : Math.PI / 2 - dg.beta;
        const perSet = directDiagonalSliding({
          pairs: 1,
          fr_N: effDirectFr_N,
          mu: rowMuMin(d),
          alphaRad: dg.alpha,
          betaRad: betaDir,
          c: req(d),
        });
        const need = lashingsFor(massNeeding[d], perSet);
        if (need > directSets) {
          directSets = need;
          governing = d;
        }
      }
      // Kontrollera även sidotippning med diagonala banden (summera bandkravet över alla tippkänsliga kollin i raden)
      let directTipDemand = 0;
      for (const it of list) {
        const r = byId.get(it.id);
        if (!r || !(r.tips.left || r.tips.right)) continue;
        const f = footprint(it);
        const b = Math.min(tipArm(it, f, 'left'), tipArm(it, f, 'right'));
        const hOverW = it.cogHeight / Math.max(b, 1e-6);
        // Konservativ tippkontroll: 2 diagonala band per sida ger minst motsvarande topOverTipping med F_T = 0,5·F_R
        const perTip = topOverTipping({
          n: 1,
          ft_N: 0.5 * effDirectFr_N,
          alphaRad: dg.alpha,
          cy: SECURING_REQ.sidewaysTipping,
          hOverW,
          fs: LASHING.fs.left,
        });
        directTipDemand = perTip <= 0 ? Infinity : directTipDemand + it.mass / perTip;
      }
      const needTip = directTipDemand <= 0 ? 0 : Number.isFinite(directTipDemand) ? Math.ceil(directTipDemand - 1e-9) : Infinity;
      if (needTip > directSets) {
        directSets = needTip;
        governing = 'tipping';
      }
    } else {
      top = tipping;
      governing = tipping > 0 ? 'tipping' : null;
      for (const d of DIRS) {
        if (o.loop && d === 'forward') continue;
        if (sliding[d] > top) {
          top = sliding[d];
          governing = d;
        }
      }
      // Grimma framåt (avsnitt 6.2.4): de `top` överfallssurrningar som sitter på raden bidrar med friktion framåt
      // enligt ekv. 10, och grimman dimensioneras för återstående massa framåt enligt ekv. 35.
      if (o.loop && massNeeding.forward > 0) {
        const g = loopGeometry(u1 - u0, height, dx);
        loopAlpha = g.alpha;
        loopBeta = g.beta;
        const heldByTop =
          top > 0 && Number.isFinite(top)
            ? topOverSliding({ n: top, mu, alphaRad: alpha, ft_N, c: req('forward'), fs: LASHING.fs.forward })
            : 0;
        const rollFwd = rollingNeed.forward.reduce((s, x) => s + x.mass, 0);
        const remForward = Math.max(0, massFric.forward - heldByTop) + rollFwd;
        loops = lashingsFor(remForward, loopLashingForward({ n: 1, fr_N: effLoopFr_N, mu: rowMuMin('forward'), alphaRad: g.alpha, betaRad: g.beta }));
        if (loops > 0 && governing === null) governing = 'forward';
      }
    }
    const total = top + loops + directSets * 4;
    return {
      index: index + 1,
      ids: list.map((i) => i.id),
      u0,
      u1,
      v0,
      v1,
      height,
      mass: list.reduce((s, i) => s + i.mass, 0),
      alpha,
      massNeeding,
      sliding,
      tipping,
      loops,
      loopAlpha,
      loopBeta,
      directSets,
      directAlpha,
      directBeta,
      total,
      governing,
    };
  });
  const total = rows.reduce((s, r) => s + r.total, 0);
  const usedTop = rows.some((r) => r.total - r.loops - r.directSets * 4 > 0);
  const usedTip = rows.some((r) => r.tipping > 0 && r.directSets === 0);
  const usedLoop = rows.some((r) => r.loops > 0);
  const usedDirect = rows.some((r) => r.directSets > 0);
  const topDemand_N = !usedTop ? 0 : usedTip && topLc_N !== null ? Math.max(ft_N, 0.5 * topLc_N) : ft_N;
  const demand_N = Math.max(topDemand_N, usedLoop ? effLoopFr_N : 0, usedDirect ? effDirectFr_N : 0);
  const loopCappedByAnchor = usedLoop && anchorLc_N !== null && anchorLc_N < rawLoopFr_N - 1e-6;
  const directCappedByAnchor = usedDirect && anchorLc_N !== null && anchorLc_N < rawDirectFr_N - 1e-6;
  const anchorOk: boolean | null = total === 0 ? true : anchorLc_N === null ? null : topDemand_N <= anchorLc_N + 1e-6;
  return {
    rows,
    total,
    forwardHeavy: o.loop || o.direct ? 0 : rows.filter((r) => r.sliding.forward > Math.max(r.sliding.left, r.sliding.right, r.sliding.backward, r.tipping, 0) && r.sliding.forward >= 3).length,
    ft_N,
    mu,
    feasible: mu > 1e-9 || ((!!o.loop || !!o.direct) && rows.every((r) => Number.isFinite(r.total))),
    anchorCheck: {
      demand_N,
      capacity_N: anchorLc_N,
      ok: anchorOk,
      loopCappedByAnchor,
      directCappedByAnchor,
    },
  };
}

/** Kollin som täcks av en surrningsplan (alla kollin i rader där banden räcker, dvs. ändliga antal). */
export function lashedIds(plan: LashingPlan): Set<string> {
  const s = new Set<string>();
  for (const r of plan.rows) if (Number.isFinite(r.total) && r.total > 0) for (const id of r.ids) s.add(id);
  return s;
}
