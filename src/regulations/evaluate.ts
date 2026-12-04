/**
 * Utvärdering av svenska viktregler (juridiskt) och fordonets tekniska gränser.
 * Juridiskt tillåtet och tekniskt tillåtet hålls isär. Saknade uppgifter ger
 * status 'indeterminate' – aldrig ett felaktigt godkännande.
 */
import type { RoadClass } from '../cargo/scenario';
import type { VehicleProfile } from '../vehicles/types';
import {
  ADVISORY_DEFAULTS,
  ALTERNATIVE_FUEL_GROSS_BONUS,
  AXLE_GROUP_DEFINITION,
  AXLE_LIMITS,
  bk1TrailerTableLimit,
  BOGIE_BANDS,
  grossTableLimit,
  MOTOR_VEHICLE_AXLE_COUNT_CAP,
  RAISED_CONDITION_TEXT,
  SFS_VERSION,
  TRIPLE_BANDS,
  type Band,
  type RuleSource,
} from './se-data';

const src1 = (ref: string): RuleSource => ({ verification: 'primary', ref: `TrF ${ref}; ${SFS_VERSION}` });

export type CheckStatus = 'ok' | 'near' | 'over' | 'indeterminate';
export type CheckCategory = 'legal' | 'technical' | 'advisory';

export interface Range {
  nominal: number;
  low: number;
  high: number;
}

export interface Check {
  id: string;
  category: CheckCategory;
  label: string;
  value: Range;
  /** Gräns [kg], null = okänd. För minimikrav: lägsta värde */
  limit: number | null;
  /** true om gränsen är ett minimum (t.ex. styraxelandel) */
  isMinimum?: boolean;
  status: CheckStatus;
  /** Marginal till gränsen [kg] (positiv = inom gräns) */
  margin: number | null;
  message: string;
  source?: RuleSource | string;
}

export interface Evaluation {
  checks: Check[];
  legal: CheckStatus;
  technical: CheckStatus;
  /** true om alla juridiska gränser som användes är verifierade mot primärkälla */
  legalRulesVerified: boolean;
  summary: string;
}

export interface EvalInput {
  vehicle: VehicleProfile;
  roadClass: RoadClass;
  lifted: string[];
  /** Axellaster [kg] */
  axleLoads: Record<string, Range>;
  gross: Range;
  payload: Range;
  physicallyValid: boolean;
  warnFraction?: number;
  minSteerShare?: number;
  minDriveShare?: number;
}

const ORDER: Record<CheckStatus, number> = { ok: 0, near: 1, indeterminate: 2, over: 3 };
export const worst = (a: CheckStatus, b: CheckStatus): CheckStatus => (ORDER[a] >= ORDER[b] ? a : b);

function statusFor(v: Range, limit: number | null, warnFraction: number, isMin = false): { status: CheckStatus; margin: number | null } {
  if (limit === null) return { status: 'indeterminate', margin: null };
  if (!isMin) {
    const margin = limit - v.nominal;
    if (v.nominal > limit + 1e-6) return { status: 'over', margin };
    if (v.high > limit + 1e-6 || margin < warnFraction * limit) return { status: 'near', margin };
    return { status: 'ok', margin };
  }
  const margin = v.nominal - limit;
  if (v.nominal < limit - 1e-9) return { status: 'over', margin };
  if (v.low < limit - 1e-9) return { status: 'near', margin };
  return { status: 'ok', margin };
}

const findBand = (bands: Band[], d: number) => bands.find((b) => d >= b.from - 1e-9 && d < b.to - 1e-9);
const add = (r: Range[], f = 1): Range => ({
  nominal: r.reduce((s, x) => s + x.nominal, 0) * f,
  low: r.reduce((s, x) => s + x.low, 0) * f,
  high: r.reduce((s, x) => s + x.high, 0) * f,
});

/**
 * Villkor för förhöjd gräns (TrF 4 kap. 12 § 2 d, bilaga 1 d och g), tre-värd logik:
 *   (A) drivaxeln har dubbelmonterade hjul OCH luftfjädring (eller likvärdig), ELLER
 *   (B) varje drivaxel har dubbelmonterade hjul OCH ingen axel i `scope` överstiger 9,5 t.
 * scope = boggins axlar för boggitryck, fordonets alla axlar för bruttovikt.
 */
export function raisedCondition(
  v: VehicleProfile,
  lifted: string[],
  loads: Record<string, Range>,
  scope?: string[],
): boolean | null {
  const drive = v.axles.filter((a) => a.driven && !lifted.includes(a.id));
  if (drive.length === 0) return false;
  const and = (x: boolean | null, y: boolean | null): boolean | null => (x === false || y === false ? false : x === true && y === true ? true : null);
  const or = (x: boolean | null, y: boolean | null): boolean | null => (x === true || y === true ? true : x === false && y === false ? false : null);
  const allTrue = (vals: (boolean | null)[]): boolean | null => (vals.some((x) => x === false) ? false : vals.every((x) => x === true) ? true : null);
  const twin = allTrue(drive.map((a) => a.twinTyres));
  const air = allTrue(drive.map((a) => a.airSuspension));
  const ids = (scope ?? v.axles.map((a) => a.id)).filter((id) => !lifted.includes(id));
  const maxHigh = Math.max(...ids.map((id) => loads[id]!.high));
  const maxNom = Math.max(...ids.map((id) => loads[id]!.nominal));
  const light: boolean | null = maxHigh <= 9500 ? true : maxNom > 9500 ? false : null;
  return or(and(twin, air), and(twin, light));
}

function limitWithCondition(
  base: number | null,
  raised: number | undefined,
  cond: boolean | null,
  value: Range,
  warnFraction: number,
): { limit: number | null; status: CheckStatus; margin: number | null; note: string } {
  if (raised === undefined || base === null) {
    const s = statusFor(value, base, warnFraction);
    return { limit: base, ...s, note: '' };
  }
  if (cond === true) return { limit: raised, ...statusFor(value, raised, warnFraction), note: 'Förhöjd gräns (villkor uppfyllt).' };
  if (cond === false) return { limit: base, ...statusFor(value, base, warnFraction), note: 'Grundgräns (villkor för förhöjd gräns ej uppfyllt).' };
  // Okänt villkor
  const sBase = statusFor(value, base, warnFraction);
  if (sBase.status === 'ok' || sBase.status === 'near') return { limit: base, ...sBase, note: 'Inom grundgränsen oavsett villkor.' };
  if (value.nominal > raised) return { limit: raised, ...statusFor(value, raised, warnFraction), note: 'Över även den förhöjda gränsen.' };
  return {
    limit: base,
    status: 'indeterminate',
    margin: base - value.nominal,
    note: `Över grundgränsen ${base / 1000} t men under ${raised / 1000} t. Avgörs av villkoret: ${RAISED_CONDITION_TEXT} Uppgift saknas i fordonsprofilen.`,
  };
}

export function evaluate(inp: EvalInput): Evaluation {
  const wf = inp.warnFraction ?? ADVISORY_DEFAULTS.warnFraction;
  const { vehicle: v, roadClass: bk, lifted } = inp;
  const checks: Check[] = [];
  // Dragöglans stödpunkt (släpkärra) är ingen axel: den ingår i jämvikten men prövas inte mot axel-/bruttotabeller.
  const active = v.axles.filter((a) => !lifted.includes(a.id) && !a.coupling);
  const condGross = raisedCondition(v, lifted, inp.axleLoads);
  // Enkel formatering (ingen Intl) – evaluate() körs hundratals gånger per beräkning av kapacitet/åtgärder.
  const t = (kg: number) => `${(Math.round(kg / 10) / 100).toString().replace('.', ',')} t`;

  if (!inp.physicallyValid) {
    checks.push({
      id: 'physics',
      category: 'legal',
      label: 'Fysikalisk giltighet',
      value: { nominal: 0, low: 0, high: 0 },
      limit: null,
      status: 'indeterminate',
      margin: null,
      message: 'Lastfallet är fysikaliskt orimligt (negativ axel-/hjullast). Ingen laglighetsbedömning görs.',
    });
  }

  // --- Juridiskt: axeltryck ---
  for (const a of active) {
    const limit = a.driven ? AXLE_LIMITS.driven[bk] : AXLE_LIMITS.nonDriven[bk];
    const val = inp.axleLoads[a.id]!;
    const s = statusFor(val, limit, wf);
    checks.push({
      id: `legal.axle.${a.id}`,
      category: 'legal',
      label: `Axeltryck ${a.id} (${a.driven ? 'drivande' : 'ej drivande'}, ${bk})`,
      value: val,
      limit,
      ...s,
      message: '',
      source: AXLE_LIMITS.source,
    });
  }

  // --- Juridiskt: boggi- och trippelaxeltryck ---
  for (const g of v.groups) {
    const ax = g.axleIds
      .map((id) => v.axles.find((a) => a.id === id)!)
      .filter((a) => !lifted.includes(a.id))
      .sort((a, b) => a.position_mm - b.position_mm);
    if (ax.length < 2) continue;
    const spacing = (ax[ax.length - 1]!.position_mm - ax[0]!.position_mm) / 1000;
    const val = add(ax.map((a) => inp.axleLoads[a.id]!));
    // Lag (2001:559) om vägtrafikdefinitioner 2 §: boggi < 2 m, trippelaxel < 5 m (AXLE_GROUP_DEFINITION).
    // Vid ≥ 2,0 m (2 axlar) eller ≥ 5,0 m (3 axlar) gäller inget boggi-/trippeltryck utan enskilda axeltryck + bruttoviktstabell.
    if (ax.length === 2 && spacing >= AXLE_GROUP_DEFINITION.bogieSpacingBelow_m - 1e-9) {
      checks.push({
        id: `legal.group.${g.id}`,
        category: 'advisory',
        label: `Axelgrupp ${ax.map((a) => a.id).join('+')} (avstånd ${spacing.toFixed(3).replace('.', ',')} m ≥ 2,0 m)`,
        value: val,
        limit: null,
        status: 'ok',
        margin: null,
        message: 'Axelavståndet är ≥ 2,0 m – räknas juridiskt som två skilda enkelaxlar (ej boggi) enligt lag (2001:559) 2 §.',
        source: AXLE_GROUP_DEFINITION.source,
      });
      continue;
    }
    if (ax.length === 3 && spacing >= AXLE_GROUP_DEFINITION.tripleSpanBelow_m - 1e-9) {
      checks.push({
        id: `legal.group.${g.id}`,
        category: 'advisory',
        label: `Axelgrupp ${ax.map((a) => a.id).join('+')} (avstånd ${spacing.toFixed(3).replace('.', ',')} m ≥ 5,0 m)`,
        value: val,
        limit: null,
        status: 'ok',
        margin: null,
        message: 'Ytteravståndet är ≥ 5,0 m – utgör juridiskt inte en trippelaxel enligt lag (2001:559) 2 §.',
        source: AXLE_GROUP_DEFINITION.source,
      });
      continue;
    }
    const bands = ax.length === 2 ? BOGIE_BANDS : ax.length === 3 ? TRIPLE_BANDS : [];
    const band = findBand(bands, spacing);
    const kind = ax.length === 2 ? 'Boggitryck' : ax.length === 3 ? 'Trippelaxeltryck' : 'Axelgruppstryck';
    const base = band ? band.limit[bk] : null;
    const cond = raisedCondition(v, lifted, inp.axleLoads, ax.map((a) => a.id));
    const r = limitWithCondition(base, band?.raised?.[bk], cond, val, wf);
    checks.push({
      id: `legal.group.${g.id}`,
      category: 'legal',
      label: `${kind} ${ax.map((a) => a.id).join('+')} (avstånd ${spacing.toFixed(3).replace('.', ',')} m, ${bk})`,
      value: val,
      limit: r.limit,
      status: r.status,
      margin: r.margin,
      message: base === null ? 'Gränsvärde för detta axelavstånd/bärighetsklass saknas i regeldatat – kan inte fastställas.' : r.note,
      source: band?.source,
    });
  }

  // --- Juridiskt: bruttovikt ---
  const distance = (active[active.length - 1]!.position_mm - active[0]!.position_mm) / 1000;
  {
    const isTrailer = v.category === 'full_trailer' || v.category === 'center_axle_trailer' || v.category === 'semi_trailer';
    // Lag (2001:559) 2 §: bruttovikt på fordon är den sammanlagda statiska vikt som fordonets egna hjul
    // för över till vägbanan. För både påhängsvagn (kingpin U) och centralaxelsläp/släpkärra (stödlast S)
    // bärs kopplingslasten av dragfordonets/dollyns hjul och ingår i tågvikten – inte i släpets egna hjulaxlar.
    const roadGross =
      v.category === 'semi_trailer' || v.category === 'center_axle_trailer'
        ? add(active.map((a) => inp.axleLoads[a.id]!))
        : inp.gross;
    // Bilaga 1: för en släpvagn med minst 6,6 m mellan första och sista axel gäller i stället den särskilda släpvagnstabellen.
    const trailerTable = isTrailer && bk === 'BK1' ? bk1TrailerTableLimit(distance) : null;
    const base = grossTableLimit(bk, distance);
    const tableLimit = trailerTable ?? base.limit;
    const tableSource = trailerTable !== null ? src1('bilaga 1, släpvagnstabellen (≥ 6,6 m)') : base.source;
    const s = statusFor(roadGross, tableLimit, wf);
    checks.push({
      id: 'legal.gross.table',
      category: 'legal',
      label:
        trailerTable !== null
          ? `Bruttovikt enligt släpvagnstabellen BK1 (första–sista axel ${distance.toFixed(3).replace('.', ',')} m)`
          : v.category === 'semi_trailer'
            ? `Påhängsvagnens axelgrupp på väg ${bk} (första–sista axel ${distance.toFixed(3).replace('.', ',')} m)`
            : v.category === 'center_axle_trailer'
              ? `Släpkärrans bruttovikt på väg ${bk} (första–sista axel ${distance.toFixed(3).replace('.', ',')} m)`
              : `Bruttovikt enligt bruttoviktstabell ${bk} (första–sista axel ${distance.toFixed(3).replace('.', ',')} m)`,
      value: roadGross,
      limit: tableLimit,
      ...s,
      message: tableLimit === null ? 'Tabellvärde saknas – kan inte fastställas.' : '',
      source: tableSource,
    });
  }
  if (v.category === 'rigid_truck' || v.category === 'tractor') {
    // Konservativt: med upplyft axel räknas bara axlar i marken (ger lägre eller samma gräns).
    const n = active.length;
    const cap = MOTOR_VEHICLE_AXLE_COUNT_CAP.find(
      (c) => c.roadClasses.includes(bk) && (c.orMore ? n >= c.axles : n === c.axles) && c.bus !== true,
    );
    if (cap) {
      // Bilaga 1 (a, c, e) & bilaga 2 (a): extra teknikvikt för alternativt bränsle (max +1 t, utsläppsfri max +2 t)
      const rawExtra = cap.altFuelEligible ? (v.powertrain?.alternativeFuelExtra_kg ?? 0) : 0;
      const maxBonus = v.powertrain?.zeroEmission
        ? ALTERNATIVE_FUEL_GROSS_BONUS.maxZeroEmission_kg
        : ALTERNATIVE_FUEL_GROSS_BONUS.maxAlternativeFuel_kg;
      const altBonus = rawExtra > 0 ? Math.min(rawExtra, maxBonus) : 0;
      const effBase = cap.limit + altBonus;
      const effRaised = cap.raised !== undefined ? Math.max(cap.raised, effBase) : undefined;
      const r = limitWithCondition(effBase, effRaised, condGross, inp.gross, wf);
      const bonusNote =
        altBonus > 0 && (r.limit === effBase || effRaised === undefined)
          ? ` Inklusive +${Math.round(altBonus).toLocaleString('sv-SE')} kg för ${v.powertrain?.zeroEmission ? 'utsläppsfri drift' : 'alternativt bränsle'} (bilaga ${bk === 'BK2' ? '2 a' : '1 a/c'}).`
          : '';
      checks.push({
        id: 'legal.gross.axlecount',
        category: 'legal',
        label: `Bruttovikt för motorfordon med ${n} axlar${n < v.axles.length ? ' i marken' : ''} (${bk})`,
        value: inp.gross,
        limit: r.limit,
        status: r.status,
        margin: r.margin,
        message: `${r.note}${bonusNote}`.trim(),
        source: cap.source,
      });
    }
  }

  // --- Tekniskt ---
  // Ursprung för en teknisk gräns: verifierad/uppmätt anges som registeruppgift, annat flaggas som preliminärt.
  const limitSource = (key: string, fallback: string): string => {
    const p = v.provenance[key];
    if (!p) return fallback;
    const where = p.source ?? p.note ?? fallback;
    return p.status === 'verified' || p.status === 'measured' ? where : `PRELIMINÄR gräns – ${where}`;
  };
  const limitNote = (key: string): string => {
    const p = v.provenance[key];
    return p && p.status !== 'verified' && p.status !== 'measured' && p.status !== 'unknown'
      ? 'Gränsen är inte kontrollerad mot registret för just detta fordon.'
      : '';
  };
  for (const a of active) {
    const val = inp.axleLoads[a.id]!;
    const s = statusFor(val, a.technicalMax_kg, wf);
    checks.push({
      id: `tech.axle.${a.id}`,
      category: 'technical',
      label: `Tekniskt axeltryck ${a.id}`,
      value: val,
      limit: a.technicalMax_kg,
      ...s,
      message:
        a.technicalMax_kg === null
          ? 'Tekniskt tillåtet axeltryck saknas i profilen (se registreringsbevis) – kan inte fastställas.'
          : limitNote(`axles.${a.id}.technicalMax_kg`),
      source: limitSource(`axles.${a.id}.technicalMax_kg`, 'Fordonsprofil'),
    });
  }
  for (const g of v.groups) {
    const activeIds = g.axleIds.filter((id) => !lifted.includes(id));
    if (g.technicalMax_kg === null || activeIds.length < 2) continue;
    const val = add(activeIds.map((id) => inp.axleLoads[id]!));
    checks.push({
      id: `tech.group.${g.id}`,
      category: 'technical',
      label: `Tekniskt grupptryck ${g.label}`,
      value: val,
      limit: g.technicalMax_kg,
      ...statusFor(val, g.technicalMax_kg, wf),
      message: limitNote(`groups.${g.id}.technicalMax_kg`),
      source: limitSource(`groups.${g.id}.technicalMax_kg`, 'Fordonsprofil'),
    });
  }
  checks.push({
    id: 'tech.gross',
    category: 'technical',
    label: 'Totalvikt (tekniskt tillåten bruttovikt)',
    value: inp.gross,
    limit: v.weights.grossTechnical_kg,
    ...statusFor(inp.gross, v.weights.grossTechnical_kg, wf),
    message: v.weights.grossTechnical_kg === null ? 'Totalvikt saknas – kan inte fastställas.' : limitNote('weights.grossTechnical_kg'),
    source: limitSource('weights.grossTechnical_kg', 'Fordonsprofil'),
  });

  // --- Vägledande ---
  const minSteer = inp.minSteerShare ?? ADVISORY_DEFAULTS.minSteerShare;
  const minDrive = inp.minDriveShare ?? ADVISORY_DEFAULTS.minDriveShare;
  const steer = active.filter((a) => a.role === 'steer');
  if (steer.length) {
    const val = add(steer.map((a) => inp.axleLoads[a.id]!));
    const limit = minSteer * inp.gross.nominal;
    checks.push({
      id: 'adv.steer',
      category: 'advisory',
      label: `Styraxellast ≥ ${(minSteer * 100).toFixed(0)} % av bruttovikten`,
      value: val,
      limit,
      isMinimum: true,
      ...statusFor(val, limit, wf, true),
      message: `Andel: ${(inp.gross.nominal > 0 ? (val.nominal / inp.gross.nominal) * 100 : 0).toFixed(1).replace('.', ',')} %. Vägledande – kontrollera tillverkarens påbyggnadsanvisning.`,
      source: 'Vägledande (ADVISORY_DEFAULTS.minSteerShare)',
    });
  }
  const drive = active.filter((a) => a.driven);
  if (drive.length) {
    const val = add(drive.map((a) => inp.axleLoads[a.id]!));
    const limit = minDrive * inp.gross.nominal;
    checks.push({
      id: 'adv.drive',
      category: 'advisory',
      label: `Drivaxellast ≥ ${(minDrive * 100).toFixed(0)} % av bruttovikten`,
      value: val,
      limit,
      isMinimum: true,
      ...statusFor(val, limit, wf, true),
      message: `Andel: ${(inp.gross.nominal > 0 ? (val.nominal / inp.gross.nominal) * 100 : 0).toFixed(1).replace('.', ',')} %. Vägledande för dragförmåga (jfr EU-direktiv 96/53/EG).`,
      source: 'Vägledande',
    });
  }

  let legal: CheckStatus = 'ok';
  let technical: CheckStatus = 'ok';
  for (const c of checks) {
    if (c.category === 'legal') legal = worst(legal, c.status);
    if (c.category === 'technical') technical = worst(technical, c.status);
  }
  const legalRulesVerified = areLegalRulesVerified(checks);

  const word: Record<CheckStatus, string> = {
    ok: 'inom gränserna',
    near: 'nära gräns / kan överskridas inom osäkerheten',
    over: 'ÖVERSKRIDEN',
    indeterminate: 'kan inte fastställas',
  };
  const summary =
    `Juridiskt (${bk}): ${word[legal]}. Tekniskt: ${word[technical]}.` +
    (legalRulesVerified ? '' : ' Regeldata är inte verifierade mot författningstext i denna version.') +
    ` Bruttovikt ${t(inp.gross.nominal)}.`;
  return { checks, legal, technical, legalRulesVerified, summary };
}

/** Sant endast när samtliga juridiska kontroller har en verifierad primärkälla (inga källösa undantag). */
export function areLegalRulesVerified(checks: readonly Check[]): boolean {
  const legalChecks = checks.filter((c) => c.category === 'legal');
  return (
    legalChecks.length > 0 &&
    legalChecks.every((c) => typeof c.source === 'object' && c.source !== null && c.source.verification === 'primary')
  );
}
