/**
 * Statisk lösare för axellaster på en stel fordonsenhet.
 *
 * Grundekvationer (se docs/FYSIK.md):
 *   Kraftjämvikt:   Σ R_i = Σ F_j                       (1)
 *   Momentjämvikt:  Σ R_i · x_i = Σ F_j · x_j           (2)
 *
 * Med fler än två axlar är (1)–(2) statiskt obestämt. Därför krävs en separat,
 * kalibrerbar modell för hur en axelgrupp (boggi) delar sin last:
 *   – 'groups': två stödgrupper, var och en med fördelningsmodell → bestämt system
 *   – 'elastic': stel ram på linjära fjädrar (kompatibilitetsvillkor) → bestämt system
 */
import type {
  AxleResult,
  Cog,
  GroupResult,
  PhysAxle,
  PhysicsIssue,
  PointLoad,
  QuasiStaticCase,
  RigidUnit,
  ShareModel,
  SolveOptions,
  SolveResult,
  SupportGroup,
} from './types';
import { G } from './units';

const ZERO_QS: QuasiStaticCase = { gradeRad: 0, ax: 0, ay: 0 };

export class PhysicsInputError extends Error {
  constructor(public readonly issues: PhysicsIssue[]) {
    super(issues.map((i) => i.message).join('; '));
    this.name = 'PhysicsInputError';
  }
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validera indata. Returnerar lista med fel (tom = OK). */
export function validateInputs(unit: RigidUnit, loads: PointLoad[], opts: SolveOptions = {}): PhysicsIssue[] {
  const issues: PhysicsIssue[] = [];
  const bad = (message: string, axleId?: string) =>
    issues.push({ code: 'INVALID_INPUT', severity: 'error', message, axleId });

  if (unit.axles.length < 2) bad('Fordonsenheten måste ha minst två axlar.');
  const ids = new Set<string>();
  for (const a of unit.axles) {
    if (ids.has(a.id)) bad(`Dubblerat axel-id ${a.id}.`, a.id);
    ids.add(a.id);
    if (!isFiniteNum(a.x)) bad(`Axel ${a.id}: ogiltig längsposition.`, a.id);
    if (a.trackWidth !== null && (!isFiniteNum(a.trackWidth) || a.trackWidth <= 0))
      bad(`Axel ${a.id}: spårvidd måste vara > 0 eller okänd.`, a.id);
  }
  for (const [id, v] of Object.entries(unit.tare.axleLoadsN)) {
    const ax = unit.axles.find((a) => a.id === id);
    if (!ax) bad(`Tomvikt anges för okänd axel ${id}.`);
    if (!isFiniteNum(v) || (!ax?.coupling && v < 0)) bad(`Tomvikt för ${id} måste vara ≥ 0.`, id);
  }
  for (const a of unit.axles) {
    if (!(a.id in unit.tare.axleLoadsN)) bad(`Tomvikt saknas för axel ${a.id}.`, a.id);
  }
  if (!isFiniteNum(unit.tare.cogY) || !isFiniteNum(unit.tare.cogZ)) bad('Tomviktens tyngdpunkt är ogiltig.');

  const d = unit.distribution;
  if (d.kind === 'groups') {
    const seen = new Set<string>();
    for (const g of d.groups) {
      if (g.axleIds.length === 0) bad(`Axelgrupp ${g.id} saknar axlar.`);
      for (const id of g.axleIds) {
        if (!ids.has(id)) bad(`Axelgrupp ${g.id} refererar okänd axel ${id}.`);
        if (seen.has(id)) bad(`Axel ${id} ingår i mer än en grupp.`, id);
        seen.add(id);
      }
      issues.push(...validateShareModel(g));
    }
    for (const id of ids) if (!seen.has(id)) bad(`Axel ${id} ingår inte i någon grupp.`, id);
  } else {
    for (const a of unit.axles) {
      const k = d.springRates[a.id];
      if (!isFiniteNum(k) || k <= 0) bad(`Fjäderkonstant för ${a.id} måste vara > 0.`, a.id);
    }
  }

  for (const l of loads) {
    if (!isFiniteNum(l.forceN) || l.forceN < 0) bad(`Last ${l.id}: kraften måste vara ≥ 0.`);
    if (!isFiniteNum(l.x) || !isFiniteNum(l.y) || !isFiniteNum(l.z)) bad(`Last ${l.id}: ogiltig position.`);
  }
  const qs = opts.quasiStatic;
  if (qs) {
    if (!isFiniteNum(qs.gradeRad) || Math.abs(qs.gradeRad) >= Math.PI / 4)
      bad('Lutningen måste vara ett tal med |θ| < 45°.');
    if (!isFiniteNum(qs.ax) || !isFiniteNum(qs.ay)) bad('Ogiltig acceleration.');
  }
  for (const id of opts.lifted ?? []) {
    const a = unit.axles.find((x) => x.id === id);
    if (!a) bad(`Okänd lyft axel ${id}.`);
    else if (!a.liftable)
      issues.push({
        code: 'AXLE_NOT_LIFTABLE',
        severity: 'error',
        message: `Axel ${id} är inte lyftbar.`,
        axleId: id,
      });
  }
  return issues;
}

function validateShareModel(g: SupportGroup): PhysicsIssue[] {
  const out: PhysicsIssue[] = [];
  const check = (shares: Record<string, number>, ctx: string) => {
    let sum = 0;
    for (const id of g.axleIds) {
      const s = shares[id];
      if (!isFiniteNum(s) || s < 0 || s > 1) {
        out.push({
          code: 'INVALID_INPUT',
          severity: 'error',
          message: `Grupp ${g.id}${ctx}: andel för ${id} måste ligga i [0, 1].`,
        });
        return;
      }
      sum += s;
    }
    if (Math.abs(sum - 1) > 1e-6)
      out.push({
        code: 'INVALID_INPUT',
        severity: 'error',
        message: `Grupp ${g.id}${ctx}: andelarna summerar till ${sum.toFixed(4)}, inte 1.`,
      });
  };
  if (g.share.kind === 'fixed') check(g.share.shares, '');
  else {
    if (g.share.points.length === 0)
      out.push({ code: 'INVALID_INPUT', severity: 'error', message: `Grupp ${g.id}: tom fördelningstabell.` });
    let prev = -Infinity;
    for (const p of g.share.points) {
      if (!isFiniteNum(p.groupLoadN) || p.groupLoadN <= prev)
        out.push({
          code: 'INVALID_INPUT',
          severity: 'error',
          message: `Grupp ${g.id}: tabellens laster måste vara strikt stigande.`,
        });
      prev = p.groupLoadN;
      check(p.shares, ` (tabellpunkt ${p.groupLoadN.toFixed(0)} N)`);
    }
  }
  return out;
}

/** Slå upp andelar för en grupp vid en given grupplast, normaliserat över icke-lyfta axlar. */
export function sharesAt(model: ShareModel, axleIds: string[], groupLoadN: number, lifted: Set<string>): Record<string, number> {
  let raw: Record<string, number>;
  if (model.kind === 'fixed') raw = model.shares;
  else {
    const pts = model.points;
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    if (groupLoadN <= first.groupLoadN) raw = first.shares;
    else if (groupLoadN >= last.groupLoadN) raw = last.shares;
    else {
      let i = 0;
      while (pts[i + 1]!.groupLoadN < groupLoadN) i++;
      const a = pts[i]!;
      const b = pts[i + 1]!;
      const t = (groupLoadN - a.groupLoadN) / (b.groupLoadN - a.groupLoadN);
      raw = {};
      for (const id of axleIds) raw[id] = (a.shares[id] ?? 0) * (1 - t) + (b.shares[id] ?? 0) * t;
    }
  }
  const active = axleIds.filter((id) => !lifted.has(id));
  const sum = active.reduce((s, id) => s + (raw[id] ?? 0), 0);
  const out: Record<string, number> = {};
  for (const id of axleIds) out[id] = 0;
  if (active.length === 0) return out;
  if (sum <= 0) {
    // Alla kvarvarande axlar har andel 0 i modellen: dela lika (dokumenterat fallback).
    for (const id of active) out[id] = 1 / active.length;
  } else {
    for (const id of active) out[id] = (raw[id] ?? 0) / sum;
  }
  return out;
}

/** Kvasistatisk transformation av en last: normalkraft och effektiva hävarmar. */
function transformLoad(l: PointLoad, qs: QuasiStaticCase): { n: number; x: number; y: number } {
  const c = Math.cos(qs.gradeRad);
  const s = Math.sin(qs.gradeRad);
  // Massa m = F/g. Normalkraft m g cosθ. Längskraft (bakåt positiv) m (g sinθ + ax) angriper på höjd z
  // och ger momentet m (g sinθ + ax) z kring marklinjen → ekvivalent förskjutning Δx = z (g sinθ + ax)/(g cosθ).
  const n = l.forceN * c;
  const dx = (l.z * (G * s + qs.ax)) / (G * c);
  // Lateral: tröghetskraft åt höger vid vänstersväng (ay > 0): Δy = −z·ay/(g cosθ)
  const dy = (-l.z * qs.ay) / (G * c);
  return { n, x: l.x + dx, y: l.y + dy };
}

interface DistOut {
  /** Reaktion per axel [N] */
  R: Record<string, number>;
  /** Influenskoefficienter per last: c[loadIdx][axleId] = andel av lastens normalkraft */
  coeff: Record<string, number>[];
  groups: GroupResult[] | null;
  converged: boolean;
  iterations: number;
  issues: PhysicsIssue[];
}

/**
 * Fördela en mängd (transformerade) laster på axlarna.
 * baseGroupLoad: grupplast som ska adderas vid uppslag i 'total'-basis (tomvikt i gruppen).
 */
function distribute(
  unit: RigidUnit,
  loads: { n: number; x: number }[],
  lifted: Set<string>,
  baseGroupLoad: Record<string, number> | null,
  forceBasis: 'increment' | 'total' | null,
  maxIter: number,
  tol: number,
): DistOut {
  const axById = new Map(unit.axles.map((a) => [a.id, a] as const));
  const W = loads.reduce((s, l) => s + l.n, 0);
  const M = loads.reduce((s, l) => s + l.n * l.x, 0);
  const issues: PhysicsIssue[] = [];
  const R: Record<string, number> = {};
  for (const a of unit.axles) R[a.id] = 0;

  const d = unit.distribution;
  if (d.kind === 'groups') {
    const [gf, gr] = d.groups;
    const lookupLoad = (g: SupportGroup, load: number) => {
      const basis = forceBasis ?? g.shareBasis;
      return basis === 'total' ? load + (baseGroupLoad?.[g.id] ?? 0) : load;
    };
    // Startgissning med andelar vid grupplast 0 (eller bas).
    let sf = sharesAt(gf.share, gf.axleIds, lookupLoad(gf, 0), lifted);
    let sr = sharesAt(gr.share, gr.axleIds, lookupLoad(gr, 0), lifted);
    let Rf = 0;
    let Rr = 0;
    let converged = false;
    let it = 0;
    const effX = (g: SupportGroup, s: Record<string, number>) =>
      g.axleIds.reduce((acc, id) => acc + s[id]! * axById.get(id)!.x, 0);
    for (it = 1; it <= maxIter; it++) {
      const xf = effX(gf, sf);
      const xr = effX(gr, sr);
      if (Math.abs(xr - xf) < 1e-9) {
        issues.push({
          code: 'UNSTABLE',
          severity: 'error',
          message: 'Stödgruppernas effektiva centrum sammanfaller – systemet saknar momentstöd.',
        });
        break;
      }
      // Moment kring främre gruppens effektiva centrum: Rr (xr − xf) = M − W xf
      const nRr = (M - W * xf) / (xr - xf);
      const nRf = W - nRr;
      const change = Math.abs(nRr - Rr) + Math.abs(nRf - Rf);
      Rr = nRr;
      Rf = nRf;
      const nsf = sharesAt(gf.share, gf.axleIds, lookupLoad(gf, Rf), lifted);
      const nsr = sharesAt(gr.share, gr.axleIds, lookupLoad(gr, Rr), lifted);
      const shareChange =
        gf.axleIds.reduce((s, id) => s + Math.abs(nsf[id]! - sf[id]!), 0) +
        gr.axleIds.reduce((s, id) => s + Math.abs(nsr[id]! - sr[id]!), 0);
      if (it > 1 && change < tol && shareChange < 1e-12) {
        converged = true;
        break;
      }
      if (shareChange < 1e-12 && gf.share.kind === 'fixed' && gr.share.kind === 'fixed') {
        converged = true;
        break;
      }
      // Dämpad uppdatering för att undvika oscillation vid branta tabeller.
      const relax = it > 20 ? 0.5 : 1;
      const mix = (o: Record<string, number>, n: Record<string, number>) => {
        const r: Record<string, number> = {};
        for (const k of Object.keys(n)) r[k] = o[k]! * (1 - relax) + n[k]! * relax;
        return r;
      };
      sf = mix(sf, nsf);
      sr = mix(sr, nsr);
    }
    if (!converged && issues.length === 0)
      issues.push({
        code: 'NOT_CONVERGED',
        severity: 'error',
        message: `Lastberoende boggifördelning konvergerade inte efter ${maxIter} iterationer.`,
      });
    const xf = effX(gf, sf);
    const xr = effX(gr, sr);
    for (const id of gf.axleIds) R[id] = Rf * sf[id]!;
    for (const id of gr.axleIds) R[id] = Rr * sr[id]!;
    const L = xr - xf;
    const coeff = loads.map((l) => {
      const c: Record<string, number> = {};
      const fr = L === 0 ? 0 : (l.x - xf) / L;
      const ff = 1 - fr;
      for (const id of gf.axleIds) c[id] = ff * sf[id]!;
      for (const id of gr.axleIds) c[id] = fr * sr[id]!;
      return c;
    });
    return {
      R,
      coeff,
      groups: [
        { id: gf.id, axleIds: [...gf.axleIds], loadN: Rf, effectiveX: xf, shares: sf },
        { id: gr.id, axleIds: [...gr.axleIds], loadN: Rr, effectiveX: xr, shares: sr },
      ],
      converged,
      iterations: it,
      issues,
    };
  }

  // Elastisk modell: R_i = k_i (w + θ x_i). Aktiv-mängd-metod: axlar som skulle få dragkraft släpper.
  const active = unit.axles.filter((a) => !lifted.has(a.id));
  let set: PhysAxle[] = [...active];
  let iterations = 0;
  let sol: { w: number; th: number } | null = null;
  while (set.length >= 1 && iterations < unit.axles.length + 2) {
    iterations++;
    const k = (a: PhysAxle) => d.springRates[a.id]!;
    const K0 = set.reduce((s, a) => s + k(a), 0);
    const K1 = set.reduce((s, a) => s + k(a) * a.x, 0);
    const K2 = set.reduce((s, a) => s + k(a) * a.x * a.x, 0);
    const det = K0 * K2 - K1 * K1;
    if (Math.abs(det) < 1e-9 * Math.max(1, K0 * K2)) {
      sol = null;
      break;
    }
    const w = (W * K2 - M * K1) / det;
    const th = (K0 * M - K1 * W) / det;
    sol = { w, th };
    const neg = set
      .map((a) => ({ a, r: k(a) * (w + th * a.x) }))
      .filter((o) => o.r < -1e-9)
      .sort((p, q) => p.r - q.r);
    if (neg.length === 0) break;
    set = set.filter((a) => a !== neg[0]!.a);
  }
  if (!sol || set.length < 2) {
    issues.push({
      code: 'UNSTABLE',
      severity: 'error',
      message: 'Fordonet saknar stabilt stöd (tyngdpunkten ligger utanför axlarna).',
    });
    return { R, coeff: loads.map(() => ({})), groups: null, converged: false, iterations, issues };
  }
  const k = (a: PhysAxle) => d.springRates[a.id]!;
  for (const a of set) R[a.id] = k(a) * (sol.w + sol.th * a.x);
  // Influenskoefficienter för enhetslast i x (linjärt i aktiv mängd).
  const K0 = set.reduce((s, a) => s + k(a), 0);
  const K1 = set.reduce((s, a) => s + k(a) * a.x, 0);
  const K2 = set.reduce((s, a) => s + k(a) * a.x * a.x, 0);
  const det = K0 * K2 - K1 * K1;
  const coeff = loads.map((l) => {
    const w = (K2 - l.x * K1) / det;
    const th = (K0 * l.x - K1) / det;
    const c: Record<string, number> = {};
    for (const a of set) c[a.id] = k(a) * (w + th * a.x);
    return c;
  });
  return { R, coeff, groups: null, converged: true, iterations, issues };
}

/**
 * Lös axellaster för en stel enhet med tomvikt + punktlaster.
 * Kastar PhysicsInputError vid ogiltiga indata.
 */
export function solveAxleLoads(unit: RigidUnit, loads: PointLoad[], opts: SolveOptions = {}): SolveResult {
  const inputIssues = validateInputs(unit, loads, opts);
  if (inputIssues.some((i) => i.severity === 'error')) throw new PhysicsInputError(inputIssues);

  const lifted = new Set(opts.lifted ?? []);
  const qs = opts.quasiStatic ?? ZERO_QS;
  const isStatic = qs.gradeRad === 0 && qs.ax === 0 && qs.ay === 0;
  const maxIter = opts.maxIterations ?? 200;
  const tol = opts.toleranceN ?? 1e-6;
  const issues: PhysicsIssue[] = [];

  if (unit.distribution.kind === 'groups') {
    for (const g of unit.distribution.groups) {
      if (g.axleIds.every((id) => lifted.has(id)))
        throw new PhysicsInputError([
          { code: 'GROUP_ALL_LIFTED', severity: 'error', message: `Alla axlar i grupp ${g.id} är lyfta.` },
        ]);
    }
  }

  // --- Tomvikt som punktlast (tyngdpunkt härledd ur tomvikter per axel) ---
  const tareW = unit.axles.reduce((s, a) => s + unit.tare.axleLoadsN[a.id]!, 0);
  const tareX =
    tareW > 0 ? unit.axles.reduce((s, a) => s + unit.tare.axleLoadsN[a.id]! * a.x, 0) / tareW : 0;
  const tarePoint: PointLoad = { id: '__tare__', forceN: tareW, x: tareX, y: unit.tare.cogY, z: unit.tare.cogZ };

  const sameLiftConfig =
    lifted.size === unit.tare.measuredWithLifted.length && unit.tare.measuredWithLifted.every((id) => lifted.has(id));

  // R_tare: uppmätt om samma lyftkonfiguration, plus ev. kvasistatisk lastöverföring.
  let Rtare: Record<string, number>;
  let tareCoeff: Record<string, number>;
  const tTare = transformLoad(tarePoint, qs);
  if (sameLiftConfig) {
    Rtare = { ...unit.tare.axleLoadsN };
    if (!isStatic) {
      const dyn = distribute(unit, [tTare], lifted, null, 'total', maxIter, tol);
      const sta = distribute(unit, [{ n: tareW, x: tareX }], lifted, null, 'total', maxIter, tol);
      for (const a of unit.axles) Rtare[a.id] = Rtare[a.id]! + dyn.R[a.id]! - sta.R[a.id]!;
      issues.push(...dyn.issues);
    }
    tareCoeff = {};
    for (const a of unit.axles) tareCoeff[a.id] = tTare.n > 0 ? Rtare[a.id]! / tTare.n : 0;
  } else {
    const t = distribute(unit, [tTare], lifted, null, 'total', maxIter, tol);
    issues.push(...t.issues);
    Rtare = t.R;
    tareCoeff = t.coeff[0] ?? {};
  }

  // Grupplast från tomvikt (för 'total'-basis).
  const baseGroupLoad: Record<string, number> = {};
  if (unit.distribution.kind === 'groups')
    for (const g of unit.distribution.groups) baseGroupLoad[g.id] = g.axleIds.reduce((s, id) => s + Rtare[id]!, 0);

  const tLoads = loads.map((l) => transformLoad(l, qs));
  const anyTotal = unit.distribution.kind === 'groups' && unit.distribution.groups.some((g) => g.shareBasis === 'total');
  let cargo: DistOut;
  if (anyTotal) {
    // 'total': andelen gäller HELA grupplasten (t.ex. luftfjädring som reglerar boggins fördelning efter last).
    // Lös tomvikt + last tillsammans; lastens bidrag = (allt) − (bara tomvikt). Totalt blir då
    // R = R_tom(uppmätt) + R_allt − R_tommodell, dvs. modellen för allt plus en självbalanserande restterm
    // (uppmätt − modellerad tomvikt) som är noll när tabellen stämmer vid tomvikt.
    const all = distribute(unit, [tTare, ...tLoads], lifted, null, 'total', maxIter, tol);
    const tareOnly = distribute(unit, [tTare], lifted, null, 'total', maxIter, tol);
    const R: Record<string, number> = {};
    for (const a of unit.axles) R[a.id] = all.R[a.id]! - tareOnly.R[a.id]!;
    cargo = {
      R,
      coeff: all.coeff.slice(1),
      groups: all.groups,
      converged: all.converged && tareOnly.converged,
      iterations: all.iterations,
      issues: [...all.issues, ...tareOnly.issues],
    };
  } else cargo = distribute(unit, tLoads, lifted, baseGroupLoad, null, maxIter, tol);
  issues.push(...cargo.issues);

  // --- Sammanställ ---
  const axles: AxleResult[] = unit.axles.map((a) => {
    const tareN = Rtare[a.id]!;
    const cargoN = cargo.R[a.id]!;
    const loadN = tareN + cargoN;
    let leftN: number | null = null;
    let rightN: number | null = null;
    if (a.trackWidth !== null && !lifted.has(a.id)) {
      // Lateralt moment som axeln tar: varje lasts andel av axeln × lastens sidoläge.
      let m = tareCoeff[a.id]! * tTare.n * tTare.y;
      tLoads.forEach((l, j) => {
        m += (cargo.coeff[j]![a.id] ?? 0) * l.n * l.y;
      });
      leftN = loadN / 2 + m / a.trackWidth;
      rightN = loadN / 2 - m / a.trackWidth;
    }
    return { id: a.id, lifted: lifted.has(a.id), loadN, tareN, cargoN, leftN, rightN };
  });

  for (const r of axles) {
    if (r.lifted) continue;
    if (r.loadN < -1e-6)
      issues.push({
        code: 'NEGATIVE_REACTION',
        severity: 'error',
        axleId: r.id,
        message: `Axel ${r.id} får negativ last (${(r.loadN / G).toFixed(0)} kg): fordonet skulle lyfta axeln/tippa. Lastfallet är fysikaliskt orimligt.`,
      });
    if ((r.leftN !== null && r.leftN < -1e-6) || (r.rightN !== null && r.rightN < -1e-6))
      issues.push({
        code: 'WHEEL_LIFT',
        severity: 'error',
        axleId: r.id,
        message: `Axel ${r.id}: ena hjulsidan får negativ last – statisk vältning/hjullyft. Orimligt lastfall.`,
      });
  }
  if (axles.some((a) => !a.lifted && a.leftN === null))
    issues.push({
      code: 'LATERAL_UNKNOWN',
      severity: 'info',
      message: 'Spårvidd saknas för minst en axel – vänster/höger-fördelning kan inte beräknas för den axeln.',
    });

  const cargoW = loads.reduce((s, l) => s + l.forceN, 0);
  const cargoCog: Cog | null =
    cargoW > 0
      ? {
          x: loads.reduce((s, l) => s + l.forceN * l.x, 0) / cargoW,
          y: loads.reduce((s, l) => s + l.forceN * l.y, 0) / cargoW,
          z: loads.reduce((s, l) => s + l.forceN * l.z, 0) / cargoW,
        }
      : null;
  const totW = tareW + cargoW;
  const cog: Cog = {
    x: (tareW * tareX + (cargoCog ? cargoW * cargoCog.x : 0)) / (totW || 1),
    y: (tareW * tarePoint.y + (cargoCog ? cargoW * cargoCog.y : 0)) / (totW || 1),
    z: (tareW * tarePoint.z + (cargoCog ? cargoW * cargoCog.z : 0)) / (totW || 1),
  };

  // Grupplaster (tomvikt + last) och effektivt centrum.
  let groups: GroupResult[] = [];
  let theoreticalWheelbase: number | null = null;
  if (unit.distribution.kind === 'groups' && cargo.groups) {
    groups = cargo.groups.map((g) => ({
      ...g,
      loadN: g.axleIds.reduce((s, id) => s + Rtare[id]! + cargo.R[id]!, 0),
    }));
    // Effektivt centrum för den totala grupplasten (vägt med faktiska axellaster).
    groups = groups.map((g) => {
      const ax = g.axleIds.map((id) => unit.axles.find((a) => a.id === id)!);
      const sum = ax.reduce((s, a) => s + Rtare[a.id]! + cargo.R[a.id]!, 0);
      const effectiveX = sum !== 0 ? ax.reduce((s, a) => s + (Rtare[a.id]! + cargo.R[a.id]!) * a.x, 0) / sum : g.effectiveX;
      return { ...g, effectiveX };
    });
    theoreticalWheelbase = groups[1]!.effectiveX - groups[0]!.effectiveX;
  }

  const totalN = axles.reduce((s, a) => s + a.loadN, 0);
  return {
    axles,
    groups,
    totalN,
    tareN: tareW,
    cargoN: cargoW,
    cog,
    cargoCog,
    theoreticalWheelbase,
    converged: cargo.converged,
    iterations: cargo.iterations,
    issues,
    valid: !issues.some((i) => i.severity === 'error'),
  };
}

/** Lastöverföring vid axellyft: differens per axel [N] (lyft − nedsänkt). */
export function liftTransfer(unit: RigidUnit, loads: PointLoad[], axleId: string, opts: SolveOptions = {}) {
  const base = solveAxleLoads(unit, loads, { ...opts, lifted: (opts.lifted ?? []).filter((i) => i !== axleId) });
  const up = solveAxleLoads(unit, loads, {
    ...opts,
    lifted: Array.from(new Set([...(opts.lifted ?? []), axleId])),
  });
  const delta: Record<string, number> = {};
  for (const a of base.axles) delta[a.id] = up.axles.find((b) => b.id === a.id)!.loadN - a.loadN;
  return { base, lifted: up, deltaN: delta };
}
