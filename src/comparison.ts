/**
 * Snabbjämförelse (Före / Efter-referens) för axeltryck, kopplingslast, LDM och drivaxelandel.
 *
 * Ren TypeScript-modul (noll React/Three.js):
 *  - Fångar ett deterministiskt ögonblicksvärde (`LoadSnapshot`) från en aktiv analys.
 *  - Beräknar exakta skillnader (`LoadDiff`) mellan sparat referensläge och nuvarande läge.
 */
import type { Analysis } from './analysis';
import type { DeckUtilization } from './cargo/ldm';
import type { CheckStatus } from './regulations/evaluate';
import type { VehicleProfile } from './vehicles/types';

export interface SnapshotAxle {
  id: string;
  label: string;
  load_kg: number;
  lifted: boolean;
  limit_kg: number | null;
  margin_kg: number | null;
}

export interface LoadSnapshot {
  unitId: string;
  unitLabel: string;
  vehicleId: string;
  capturedAt: string;
  axles: SnapshotAxle[];
  gross_kg: number;
  trainGross_kg: number | null;
  couplingSymbol: 'S' | 'U' | null;
  couplingLoad_kg: number | null;
  ldm: number;
  driveShare: number | null;
  legalStatus: CheckStatus;
  minMargin_kg: number | null;
}

export interface AxleDiff {
  id: string;
  label: string;
  refKg: number;
  curKg: number;
  deltaKg: number;
  refLifted: boolean;
  curLifted: boolean;
  refMarginKg: number | null;
  curMarginKg: number | null;
  deltaMarginKg: number | null;
}

export interface LoadDiff {
  axles: AxleDiff[];
  deltaGross_kg: number;
  deltaTrainGross_kg: number | null;
  deltaCoupling_kg: number | null;
  deltaLdm: number;
  deltaDriveSharePct: number | null;
  deltaMinMargin_kg: number | null;
  verdict: 'improved' | 'worsened' | 'neutral';
}

const STATUS_RANK: Record<CheckStatus, number> = { ok: 0, near: 1, indeterminate: 2, over: 3 };

function axleEffectiveLimit(analysis: Analysis, id: string): number | null {
  const checks = analysis.evaluation?.checks ?? [];
  const limits: number[] = [];
  for (const c of checks) {
    if ((c.id === `legal.axle.${id}` || c.id === `tech.axle.${id}`) && c.limit !== null) {
      limits.push(c.limit);
    }
  }
  return limits.length > 0 ? Math.min(...limits) : null;
}

function minKnownMarginKg(analysis: Analysis): number | null {
  let minM = Infinity;
  for (const c of analysis.evaluation?.checks ?? []) {
    if (c.category === 'advisory' || c.isMinimum || c.limit === null || c.status === 'indeterminate') continue;
    const m = c.limit - c.value.nominal;
    if (m < minM) minM = m;
  }
  return Number.isFinite(minM) ? Math.round(minM) : null;
}

export function captureLoadSnapshot(input: {
  unitId: string;
  unitLabel: string;
  vehicle: VehicleProfile;
  analysis: Analysis;
  utilization: DeckUtilization;
  trainGross_kg?: number | null;
  couplingSymbol?: 'S' | 'U' | null;
  couplingLoad_kg?: number | null;
  driveShare?: number | null;
}): LoadSnapshot {
  const { vehicle, analysis } = input;
  const axles: SnapshotAxle[] = analysis.axles.map((a) => {
    const lim = axleEffectiveLimit(analysis, a.id);
    return {
      id: a.id,
      label: a.label,
      load_kg: Math.round(a.load),
      lifted: Boolean(a.lifted),
      limit_kg: lim,
      margin_kg: !a.lifted && lim !== null ? Math.round(lim - a.load) : null,
    };
  });
  let driveShare = input.driveShare ?? null;
  if (driveShare === null) {
    const hasDriven = vehicle.axles.some((a) => a.driven);
    const gross = input.trainGross_kg ?? analysis.gross.nominal;
    if (hasDriven && gross > 0) {
      const driveKg = vehicle.axles
        .filter((a) => a.driven)
        .reduce((s, a) => {
          const r = analysis.axles.find((x) => x.id === a.id);
          return s + (r && !r.lifted ? r.load : 0);
        }, 0);
      driveShare = driveKg / gross;
    }
  }
  return {
    unitId: input.unitId,
    unitLabel: input.unitLabel,
    vehicleId: vehicle.id,
    capturedAt: new Date().toISOString(),
    axles,
    gross_kg: Math.round(analysis.gross.nominal),
    trainGross_kg: input.trainGross_kg != null ? Math.round(input.trainGross_kg) : null,
    couplingSymbol: input.couplingSymbol ?? null,
    couplingLoad_kg: input.couplingLoad_kg != null ? Math.round(input.couplingLoad_kg) : null,
    ldm: Math.round(input.utilization.floorLdm * 100) / 100,
    driveShare,
    legalStatus: analysis.evaluation?.legal ?? 'indeterminate',
    minMargin_kg: minKnownMarginKg(analysis),
  };
}

export function diffLoadSnapshots(ref: LoadSnapshot, cur: LoadSnapshot): LoadDiff {
  const axles: AxleDiff[] = cur.axles.map((ca) => {
    const ra = ref.axles.find((x) => x.id === ca.id);
    const refKg = ra?.load_kg ?? 0;
    const refMarginKg = ra?.margin_kg ?? null;
    const curMarginKg = ca.margin_kg;
    return {
      id: ca.id,
      label: ca.label,
      refKg,
      curKg: ca.load_kg,
      deltaKg: ca.load_kg - refKg,
      refLifted: Boolean(ra?.lifted),
      curLifted: ca.lifted,
      refMarginKg,
      curMarginKg,
      deltaMarginKg: refMarginKg !== null && curMarginKg !== null ? curMarginKg - refMarginKg : null,
    };
  });

  const deltaGross_kg = cur.gross_kg - ref.gross_kg;
  const deltaTrainGross_kg =
    ref.trainGross_kg !== null && cur.trainGross_kg !== null ? cur.trainGross_kg - ref.trainGross_kg : null;
  const deltaCoupling_kg =
    ref.couplingLoad_kg !== null && cur.couplingLoad_kg !== null ? cur.couplingLoad_kg - ref.couplingLoad_kg : null;
  const deltaLdm = Math.round((cur.ldm - ref.ldm) * 100) / 100;
  const deltaDriveSharePct =
    ref.driveShare !== null && cur.driveShare !== null
      ? Math.round((cur.driveShare - ref.driveShare) * 1000) / 10
      : null;
  const deltaMinMargin_kg =
    ref.minMargin_kg !== null && cur.minMargin_kg !== null ? cur.minMargin_kg - ref.minMargin_kg : null;

  let verdict: LoadDiff['verdict'] = 'neutral';
  const rRank = STATUS_RANK[ref.legalStatus];
  const cRank = STATUS_RANK[cur.legalStatus];
  if (cRank < rRank) verdict = 'improved';
  else if (cRank > rRank) verdict = 'worsened';
  else if (deltaMinMargin_kg !== null && Math.abs(deltaMinMargin_kg) >= 15) {
    verdict = deltaMinMargin_kg > 0 ? 'improved' : 'worsened';
  }

  return {
    axles,
    deltaGross_kg,
    deltaTrainGross_kg,
    deltaCoupling_kg,
    deltaLdm,
    deltaDriveSharePct,
    deltaMinMargin_kg,
    verdict,
  };
}
