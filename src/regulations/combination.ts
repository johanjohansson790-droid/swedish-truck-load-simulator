/**
 * Kombinationskontroll för fordonståg enligt Trafikförordningen (1998:1276) 4 kap. 13 § samt
 * kopplingskrafter D/Dc enligt UNECE R55 (g·T·R/(T + R)).
 *
 * All släpvagnsdata anges av användaren – inga påhittade släpdata lagras för något fordon.
 * Saknas en teknisk uppgift på dragbilen (t.ex. D-värde eller tågvikt) blir resultatet
 * 'indeterminate' ("kan inte fastställas"), aldrig ett falskt godkännande.
 */
import type { RoadClass } from '../cargo/scenario';
import { G } from '../physics/units';
import type { VehicleProfile } from '../vehicles/types';
import { worst, type CheckStatus } from './evaluate';
import { AXLE_GROUP_DEFINITION, bk1TrailerTableLimit, COUPLED_AXLE_MIN_SPACING, grossTableLimit, type CoupledAxlePairKind } from './se-data';

export type TrailerKind = 'full_trailer' | 'center_axle_trailer';
export type AxleGroupKind = 'single' | 'bogie' | 'triple';

export interface TrailerSpec {
  kind: TrailerKind;
  /** Släpets bruttovikt [kg] */
  gross_kg: number;
  /** Avstånd mellan dragbilens sista aktiva axel och släpets första axel [m] */
  couplingAxleSpacing_m: number;
  /** Släpets axelpositioner [m] räknat bakåt från släpets första axel (t.ex. [0, 5.2, 6.5]) */
  axlePositions_m: number[];
  /** Släpets axellaster [kg] per axel. Utelämnas → bruttovikten fördelas jämnt (tydligt märkt antagande) */
  axleLoads_kg?: number[];
  /** Släpets främre axelgrupp (för 4 kap. 13 § första stycket) */
  frontGroupKind: AxleGroupKind;
  /** Vertikal stödlast S på dragkroken [kg] (främst släpkärra), valfri */
  verticalLoad_kg?: number | null;
  /** Släpkärrans lastutrymmeslängd X [m] (för UNECE R55 V-värde på centralaxelsläp), valfri */
  bodyLength_m?: number | null;
  /** Teoretisk dragstångslängd L [m] från dragögla till kärrans axelgruppsmitt (för UNECE R55 V-värde), valfri */
  drawbarLength_m?: number | null;
}

export interface CombinationCheck {
  id: string;
  category: 'legal' | 'technical';
  label: string;
  value: number;
  limit: number | null;
  unit: 'kg' | 'kN' | 'm';
  status: CheckStatus;
  message: string;
  source: string;
}

export interface AxleSubCombination {
  fromLabel: string;
  toLabel: string;
  distance_m: number;
  weight_kg: number;
  limit_kg: number | null;
  over_kg: number;
}

export interface CombinationResult {
  trainGross_kg: number;
  totalWheelbase_m: number;
  /** Beräknat kopplingskrav D eller Dc [kN] (för aktuella bruttovikter) */
  requiredCoupling_kN: number;
  couplingMetric: 'D' | 'Dc';
  /** Beräknat V-värdeskrav [kN] enligt UNECE R55 för släpkärra (null om ej tillämpligt eller uppgift saknas) */
  requiredV_kN: number | null;
  /** Minsta avstånd enligt 4 kap. 13 § 1 st [m], null = "–" (kräver alltid 2 st) */
  minSpacing_m: number | null;
  /** Om 4 kap. 13 § andra stycket prövades (när första stycket inte räckte), värsta delkombinationen */
  worstSub: AxleSubCombination | null;
  checks: CombinationCheck[];
  legal: CheckStatus;
  technical: CheckStatus;
}

/**
 * Erforderligt D-värde [kN] enligt UNECE R55 (dragbil + släpvagn):
 *     D = g · T · R / (T + R)   (T och R i ton)
 */
export function requiredDValue_kN(truck_kg: number, trailer_kg: number): number {
  if (!(truck_kg > 0) || !(trailer_kg > 0)) return 0;
  return (G * truck_kg * trailer_kg) / (1000 * (truck_kg + trailer_kg));
}

/**
 * Erforderligt Dc-värde [kN] enligt UNECE R55 (dragbil + centralaxelsläp / släpkärra):
 *     Dc = g · T · C / (T + C)   (T = dragbilens vikt inkl. S, C = summan av kärrans axellaster i ton)
 */
export const requiredDcValue_kN = (truck_kg: number, trailerAxleSum_kg: number): number => requiredDValue_kN(truck_kg, trailerAxleSum_kg);

/**
 * Erforderligt V-värde [kN] (dynamisk vertikal kopplingskraft för centralaxelsläp / släpkärra) enligt UNECE R55
 * bilaga 7 § 2.11.4:
 *     V = a · max(1, X² / L²) · C
 * där C är summan av kärrans statiska axellaster i ton, X är kärrans lastutrymmeslängd [m], L är teoretisk
 * dragstångslängd [m] och a = 1,8 m/s² om dragbilen har luftfjädring (eller likvärdig) på bakaxeln, annars 2,4 m/s².
 */
export function requiredVValue_kN(
  trailerAxleSum_kg: number,
  bodyLength_m: number,
  drawbarLength_m: number,
  airSuspension: boolean,
): number {
  if (!(trailerAxleSum_kg > 0) || !(bodyLength_m > 0) || !(drawbarLength_m > 0)) return 0;
  const a = airSuspension ? 1.8 : 2.4;
  const ratio = Math.max(1, (bodyLength_m * bodyLength_m) / (drawbarLength_m * drawbarLength_m));
  return (a * ratio * trailerAxleSum_kg) / 1000;
}

/** Klassificera axelparet över kopplingen enligt TrF 4 kap. 13 § första stycket 1–4. */
export function coupledPairKind(truckRear: AxleGroupKind, trailerFront: AxleGroupKind): CoupledAxlePairKind {
  if (truckRear === 'single' && trailerFront === 'single') return 'single-single';
  if (truckRear === 'single' || trailerFront === 'single') return 'single-group';
  if (truckRear === 'bogie' && trailerFront === 'bogie') return 'bogie-bogie';
  return 'triple-group';
}

/** Minsta avstånd [m] enligt TrF 4 kap. 13 § första stycket (null = "–", kräver andra stycket). */
export function minCouplingSpacing(bk: RoadClass, truckRear: AxleGroupKind, trailerFront: AxleGroupKind): number | null {
  return COUPLED_AXLE_MIN_SPACING[coupledPairKind(truckRear, trailerFront)].min_m[bk];
}

/** Högsta tillåtna vikt [kg] för en delkombination av axlar enligt 4 kap. 13 § andra stycket (bilaga 1–4 inkl. släpvagnstabellen i BK1). */
export function combinationSubLimit(bk: RoadClass, distance_m: number): number | null {
  const base = grossTableLimit(bk, distance_m).limit;
  if (bk !== 'BK1') return base;
  const tr = bk1TrailerTableLimit(distance_m);
  if (base === null) return tr;
  return tr === null ? base : Math.max(base, tr);
}

const maxStatus = (value: number, limit: number | null, tol = 1e-6): CheckStatus => {
  if (limit === null) return 'indeterminate';
  if (value > limit + tol) return 'over';
  if (limit - value < 0.03 * limit) return 'near';
  return 'ok';
};

export interface CombinationInput {
  vehicle: VehicleProfile;
  roadClass: RoadClass;
  lifted: string[];
  truckAxleLoads_kg: Record<string, number>;
  truckGross_kg: number;
  trailer: TrailerSpec;
}

export function evaluateCombination(inp: CombinationInput): CombinationResult {
  const { vehicle: v, roadClass: bk, lifted, truckAxleLoads_kg, truckGross_kg, trailer } = inp;
  const activeTruck = v.axles.filter((a) => !lifted.includes(a.id)).sort((a, b) => a.position_mm - b.position_mm);
  const firstTruckX = (activeTruck[0]?.position_mm ?? 0) / 1000;
  const lastTruckX = (activeTruck[activeTruck.length - 1]?.position_mm ?? 0) / 1000;
  const rearGroup = v.groups[v.groups.length - 1];
  const rearActive = rearGroup
    ? rearGroup.axleIds
        .map((id) => v.axles.find((a) => a.id === id))
        .filter((a): a is NonNullable<typeof a> => a !== undefined && !lifted.includes(a.id))
        .sort((a, b) => a.position_mm - b.position_mm)
    : [];
  const rearSpanM =
    rearActive.length >= 2 ? (rearActive[rearActive.length - 1]!.position_mm - rearActive[0]!.position_mm) / 1000 : 0;
  const truckRearKind: AxleGroupKind =
    rearActive.length >= 3 && rearSpanM < AXLE_GROUP_DEFINITION.tripleSpanBelow_m - 1e-9
      ? 'triple'
      : rearActive.length >= 2 && rearSpanM < AXLE_GROUP_DEFINITION.bogieSpacingBelow_m - 1e-9
        ? 'bogie'
        : 'single';

  const sLoad_kg = trailer.kind === 'center_axle_trailer' && trailer.verticalLoad_kg != null ? Math.max(0, trailer.verticalLoad_kg) : 0;
  const effTruck_kg = truckGross_kg + sLoad_kg;
  const effTrailerAxleSum_kg = Math.max(0, trailer.gross_kg - sLoad_kg);

  // Sortera släpets axelpositioner och ev. medskickade axellaster som par; stödlasten S bärs av dragbilen, inte av kärrans axlar.
  const hasCustomLoads = Boolean(trailer.axleLoads_kg && trailer.axleLoads_kg.length === trailer.axlePositions_m.length);
  const nTrailer = Math.max(1, trailer.axlePositions_m.length);
  const paired = trailer.axlePositions_m
    .map((pos, i) => ({ pos, load: hasCustomLoads ? trailer.axleLoads_kg![i]! : effTrailerAxleSum_kg / nTrailer }))
    .sort((a, b) => a.pos - b.pos);
  const tPos = paired.map((p) => p.pos);
  const tLoads = paired.map((p) => p.load);

  const trailerOrigin = lastTruckX + trailer.couplingAxleSpacing_m;
  const allAxles = [
    ...activeTruck.map((a) => ({ label: a.id, x: a.position_mm / 1000, kg: truckAxleLoads_kg[a.id] ?? 0 })),
    ...tPos.map((p, i) => ({ label: `S${i + 1}`, x: trailerOrigin + p, kg: tLoads[i]! })),
  ];
  const totalWheelbase_m = allAxles[allAxles.length - 1]!.x - firstTruckX;
  const trailerSpan_m = tPos.length >= 2 ? tPos[tPos.length - 1]! - tPos[0]! : 0;
  const trainGross_kg = truckGross_kg + trailer.gross_kg;

  const checks: CombinationCheck[] = [];

  // 1. Juridisk tågvikt (bruttoviktstabell bilaga 1–4, första–sista axel)
  const trainTable = grossTableLimit(bk, totalWheelbase_m);
  checks.push({
    id: 'comb.legal.gross',
    category: 'legal',
    label: `Tågvikt enligt tabell ${bk} (${totalWheelbase_m.toFixed(2).replace('.', ',')} m)`,
    value: trainGross_kg,
    limit: trainTable.limit,
    unit: 'kg',
    status: maxStatus(trainGross_kg, trainTable.limit),
    message: trainTable.limit === null ? 'Tabellvärde saknas – kan inte fastställas.' : '',
    source: trainTable.source?.ref ?? `TrF bilaga (${bk})`,
  });

  // 2. Släpvagnens bruttovikt enligt bilaga 1–4 (inkl. särskild släpvagnstabell i BK1 ≥ 6,6 m)
  if (trailerSpan_m > 0) {
    const trLimit = combinationSubLimit(bk, trailerSpan_m);
    checks.push({
      id: 'comb.legal.trailerGross',
      category: 'legal',
      label: `Släpets bruttovikt enligt ${bk} (${trailerSpan_m.toFixed(2).replace('.', ',')} m)`,
      value: trailer.gross_kg,
      limit: trLimit,
      unit: 'kg',
      status: maxStatus(trailer.gross_kg, trLimit),
      message: bk === 'BK1' && trailerSpan_m >= 6.6 ? 'Inklusive bilaga 1 särskild släpvagnstabell (≥ 6,6 m).' : '',
      source: `TrF 4 kap. 12 §, bilaga (${bk})`,
    });
  }

  // 3. 4 kap. 13 §: avstånd mellan dragbilens sista axel och släpets första axel (+ andra stycket vid behov)
  const pairKind = coupledPairKind(truckRearKind, trailer.frontGroupKind);
  const row13 = COUPLED_AXLE_MIN_SPACING[pairKind];
  const minSpacing_m = row13.min_m[bk];
  let worstSub: AxleSubCombination | null = null;
  if (minSpacing_m !== null && trailer.couplingAxleSpacing_m >= minSpacing_m - 1e-9) {
    checks.push({
      id: 'comb.legal.spacing',
      category: 'legal',
      label: `Kopplingsavstånd (${row13.label.toLowerCase()}, ${bk})`,
      value: trailer.couplingAxleSpacing_m,
      limit: minSpacing_m,
      unit: 'm',
      status: 'ok',
      message: `Minst ${minSpacing_m} m enligt 4 kap. 13 § första stycket – uppfyllt.`,
      source: row13.source.ref,
    });
  } else {
    // Andra stycket: pröva varje möjlig sammanhängande delkombination av axlar (minst 2 axlar) mot bilaga 1–4
    let subOk = true;
    let subIndet = false;
    for (let i = 0; i < allAxles.length; i++) {
      let w = allAxles[i]!.kg;
      for (let j = i + 1; j < allAxles.length; j++) {
        w += allAxles[j]!.kg;
        const dist = allAxles[j]!.x - allAxles[i]!.x;
        const lim = combinationSubLimit(bk, dist);
        if (lim === null) {
          subIndet = true;
          continue;
        }
        const over = w - lim;
        const cand: AxleSubCombination = {
          fromLabel: allAxles[i]!.label,
          toLabel: allAxles[j]!.label,
          distance_m: dist,
          weight_kg: w,
          limit_kg: lim,
          over_kg: over,
        };
        if (!worstSub || over > worstSub.over_kg) worstSub = cand;
        if (over > 1e-6) subOk = false;
      }
    }
    const status: CheckStatus = !subOk ? 'over' : subIndet ? 'indeterminate' : 'ok';
    const msg =
      minSpacing_m === null
        ? status === 'ok'
          ? `Saknar generellt minimiavstånd i ${bk}, men alla axelkombinationer klarar 4 kap. 13 § andra stycket.`
          : `Saknar generellt minimiavstånd i ${bk} och delkombination ${worstSub?.fromLabel}–${worstSub?.toLabel} (${worstSub?.distance_m.toFixed(2).replace('.', ',')} m) överskrider tabellen.`
        : status === 'ok'
          ? `Under ${minSpacing_m} m i första stycket, men tillåtet enligt andra stycket (varje axelkombination klarar bilaga 1–4).`
          : `Under ${minSpacing_m} m och delkombination ${worstSub?.fromLabel}–${worstSub?.toLabel} (${worstSub?.distance_m.toFixed(2).replace('.', ',')} m) har ${Math.round(worstSub?.weight_kg ?? 0).toLocaleString('sv-SE')} kg mot ${Math.round(worstSub?.limit_kg ?? 0).toLocaleString('sv-SE')} kg.`;
    checks.push({
      id: 'comb.legal.spacing',
      category: 'legal',
      label: `Kopplingsavstånd 4 kap. 13 § (${bk})`,
      value: trailer.couplingAxleSpacing_m,
      limit: minSpacing_m,
      unit: 'm',
      status,
      message: msg,
      source: `${row13.source.ref} och andra stycket`,
    });
  }

  // 4. Teknisk tågvikt
  const maxTrain = v.coupling?.maxTrain_kg ?? null;
  checks.push({
    id: 'comb.tech.train',
    category: 'technical',
    label: 'Teknisk tågvikt',
    value: trainGross_kg,
    limit: maxTrain,
    unit: 'kg',
    status: maxStatus(trainGross_kg, maxTrain),
    message: maxTrain === null ? 'Max tågvikt saknas i fordonsprofilen – kan inte fastställas.' : '',
    source: 'Fordonsprofil (coupling.maxTrain_kg)',
  });

  // 5. Teknisk släpvagns- / släpkärrevikt
  if (trailer.kind === 'center_axle_trailer') {
    const maxCart = v.coupling?.maxCenterAxleTrailer_kg ?? null;
    checks.push({
      id: 'comb.tech.trailer',
      category: 'technical',
      label: 'Max släpkärrevikt',
      value: trailer.gross_kg,
      limit: maxCart,
      unit: 'kg',
      status: maxStatus(trailer.gross_kg, maxCart),
      message: maxCart === null ? 'Max släpkärrevikt saknas i fordonsprofilen – kan inte fastställas.' : '',
      source: 'Fordonsprofil (coupling.maxCenterAxleTrailer_kg)',
    });
  } else {
    const maxTrailer = v.coupling?.maxTrailer_kg ?? null;
    checks.push({
      id: 'comb.tech.trailer',
      category: 'technical',
      label: 'Max släpvagnsvikt',
      value: trailer.gross_kg,
      limit: maxTrailer,
      unit: 'kg',
      status: maxStatus(trailer.gross_kg, maxTrailer),
      message: maxTrailer === null ? 'Max släpvagnsvikt saknas i fordonsprofilen – kan inte fastställas.' : '',
      source: 'Fordonsprofil (coupling.maxTrailer_kg)',
    });
  }

  // 6. Kopplingskraft D eller Dc (UNECE R55)
  const couplingMetric: 'D' | 'Dc' = trailer.kind === 'center_axle_trailer' ? 'Dc' : 'D';
  const requiredCoupling_kN =
    couplingMetric === 'Dc' ? requiredDcValue_kN(effTruck_kg, effTrailerAxleSum_kg) : requiredDValue_kN(truckGross_kg, trailer.gross_kg);
  const couplingLimit = couplingMetric === 'Dc' ? (v.coupling?.dcValue_kN ?? null) : (v.coupling?.dValue_kN ?? null);
  checks.push({
    id: `comb.tech.${couplingMetric.toLowerCase()}`,
    category: 'technical',
    label: `Kopplingsvärde ${couplingMetric} (UNECE R55, aktuell tågvikt)`,
    value: requiredCoupling_kN,
    limit: couplingLimit,
    unit: 'kN',
    status: maxStatus(requiredCoupling_kN, couplingLimit),
    message:
      couplingLimit === null
        ? `Kopplingens ${couplingMetric}-värde saknas i fordonsprofilen – kan inte fastställas.`
        : 'Obs: typgodkännande enligt UNECE R55 beräknas normalt på fordonens totalvikter.',
    source: 'UNECE R55: g·T·R/(T + R)',
  });

  // 7. Dynamisk vertikal kopplingskraft V (UNECE R55, endast släpkärra / centralaxelsläp)
  let requiredV_kN: number | null = null;
  if (trailer.kind === 'center_axle_trailer') {
    const vLimit = v.coupling?.vValue_kN ?? null;
    const xLen = trailer.bodyLength_m ?? null;
    const lLen = trailer.drawbarLength_m ?? null;
    const driveAxles = v.axles.filter((a) => a.driven && !lifted.includes(a.id));
    const airStatus: boolean | null =
      driveAxles.length === 0
        ? false
        : driveAxles.some((a) => a.airSuspension === false)
          ? false
          : driveAxles.every((a) => a.airSuspension === true)
            ? true
            : null;
    if (xLen === null || lLen === null || !(xLen > 0) || !(lLen > 0)) {
      checks.push({
        id: 'comb.tech.v',
        category: 'technical',
        label: 'Kopplingsvärde V (UNECE R55, släpkärra)',
        value: 0,
        limit: vLimit,
        unit: 'kN',
        status: 'indeterminate',
        message: 'Kärrans skåplängd X eller dragstångslängd L saknas – V-kravet kan inte fastställas.',
        source: 'UNECE R55 bilaga 7 § 2.11.4: V = a·max(1, X²/L²)·C',
      });
    } else if (airStatus !== null) {
      requiredV_kN = requiredVValue_kN(effTrailerAxleSum_kg, xLen, lLen, airStatus);
      checks.push({
        id: 'comb.tech.v',
        category: 'technical',
        label: `Kopplingsvärde V (UNECE R55, a = ${airStatus ? '1,8' : '2,4'} m/s²)`,
        value: requiredV_kN,
        limit: vLimit,
        unit: 'kN',
        status: maxStatus(requiredV_kN, vLimit),
        message: vLimit === null ? 'Kopplingens V-värde saknas i fordonsprofilen – kan inte fastställas.' : '',
        source: 'UNECE R55 bilaga 7 § 2.11.4: V = a·max(1, X²/L²)·C',
      });
    } else {
      // Tre-värd logik när luftfjädring på bakaxeln är okänd (a = 1,8 resp. 2,4 m/s²)
      const vAir = requiredVValue_kN(effTrailerAxleSum_kg, xLen, lLen, true);
      const vMech = requiredVValue_kN(effTrailerAxleSum_kg, xLen, lLen, false);
      requiredV_kN = vMech;
      let vStatus: CheckStatus = 'indeterminate';
      let vMsg = 'Fjädringstyp på bakaxeln är okänd (a = 1,8 med luftfjädring, 2,4 utan) – kan inte fastställas.';
      if (vLimit === null) {
        vMsg = 'Kopplingens V-värde saknas i fordonsprofilen – kan inte fastställas.';
      } else if (vMech <= vLimit + 1e-6) {
        vStatus = maxStatus(vMech, vLimit);
        vMsg = 'Klarar även a = 2,4 m/s² (oberoende av fjädringstyp).';
      } else if (vAir > vLimit + 1e-6) {
        vStatus = 'over';
        requiredV_kN = vAir;
        vMsg = 'Överskrider även a = 1,8 m/s² (med luftfjädring).';
      }
      checks.push({
        id: 'comb.tech.v',
        category: 'technical',
        label: 'Kopplingsvärde V (UNECE R55, släpkärra)',
        value: requiredV_kN,
        limit: vLimit,
        unit: 'kN',
        status: vStatus,
        message: vMsg,
        source: 'UNECE R55 bilaga 7 § 2.11.4: V = a·max(1, X²/L²)·C',
      });
    }
  }

  // 8. Vertikal stödlast S (om angiven)
  if (trailer.verticalLoad_kg != null && trailer.verticalLoad_kg > 0) {
    const maxS = v.coupling?.maxVertical_kg ?? null;
    checks.push({
      id: 'comb.tech.s',
      category: 'technical',
      label: 'Vertikal stödlast S',
      value: trailer.verticalLoad_kg,
      limit: maxS,
      unit: 'kg',
      status: maxStatus(trailer.verticalLoad_kg, maxS),
      message: maxS === null ? 'Max vertikal stödlast S saknas i fordonsprofilen – kan inte fastställas.' : '',
      source: 'Fordonsprofil (coupling.maxVertical_kg)',
    });
  }

  let legal: CheckStatus = 'ok';
  let technical: CheckStatus = 'ok';
  for (const c of checks) {
    if (c.category === 'legal') legal = worst(legal, c.status);
    else technical = worst(technical, c.status);
  }
  return {
    trainGross_kg,
    totalWheelbase_m,
    requiredCoupling_kN,
    couplingMetric,
    requiredV_kN,
    minSpacing_m,
    worstSub,
    checks,
    legal,
    technical,
  };
}
