/**
 * Chassi- & axellabb: interaktiv panel för att fritt flytta enskilda axlar och hela axelgrupper
 * på både dragbil och tillkopplat släp – i sidopanelen vid kajen samt i kompakt live-läge under Provkörning.
 */
import { useMemo, useRef, useState } from 'react';
import { analyze, type Analysis } from '../../analysis';
import type { RoadClass } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import { computeHandlingMetrics } from '../../physics/inertia';
import { computeTrailerAxleLoads, TRAILER_PRESETS } from '../../physics/trailer';
import { euTurningCircle, turningScrub } from '../../physics/turning';
import {
  applyTrailerSpecOverride,
  bodyRearEndMm,
  CHASSIS_PRESETS,
  fifthWheelBoundsMm,
  hasTrailerChassisOverride,
  hasTruckChassisOverride,
  LEGAL_BOGIE_MAX_SPACING_M,
  moveTruckAxle,
  moveTruckGroupToDelta,
  pruneTrailerOverride,
  setTruckAxleSteered,
  setTruckFifthWheelPos,
  setTruckGroupSpread,
  trailerChassisBounds,
  truckAxleBounds,
  truckAxlePositions,
  truckGroupShiftInfo,
  truckGroupSpreadInfo,
  truckPresetOverride,
  type LoadableTrailerKey,
  type TrailerChassisOverride,
  type TruckChassisOverride,
} from '../../vehicles/chassisLab';
import { customTrailerToSpec, type CustomTrailerProfile } from '../../vehicles/trailerBuilder';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor } from './format';

export interface AxleLabPanelProps {
  baseTruck: VehicleProfile;
  truck: VehicleProfile;
  truckItems: CargoItem[];
  truckAnalysis: Analysis;
  roadClass: RoadClass;
  lifted: string[];
  roadMu: number;
  truckOverride?: TruckChassisOverride;
  onChangeTruck: (override: TruckChassisOverride | undefined, replace?: boolean) => void;
  trailerId?: LoadableTrailerKey | null;
  customTrailer?: CustomTrailerProfile | null;
  trailerOverride?: TrailerChassisOverride;
  onChangeTrailer?: (trailerId: LoadableTrailerKey, override: TrailerChassisOverride | undefined, replace?: boolean) => void;
  couplingLoad_kg?: number | null;
  onResetAll: () => void;
  onStartTestDrive?: () => void;
  lockedMessage?: string | null;
  compact?: boolean;
  initialUnit?: 'truck' | 'trailer';
}

const fmtMm = (mm: number) => `${Math.round(mm).toLocaleString('sv-SE')} mm`;
const fmtDeltaMm = (d: number) => (Math.abs(d) < 1 ? '0 mm' : `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d)).toLocaleString('sv-SE')} mm`);
const fmtM = (m: number) => `${m.toFixed(2).replace('.', ',')} m`;
const fmtKg = (kg: number) => `${Math.round(kg).toLocaleString('sv-SE')} kg`;

function bogieBandSummary(spacingM: number, bk: RoadClass): string {
  if (spacingM >= LEGAL_BOGIE_MAX_SPACING_M - 1e-9) return '≥ 2,00 m → 2 enkelaxlar (ej boggi)';
  if (spacingM < 1.0) return '< 1,00 m → 11,5 t boggi';
  if (spacingM < 1.3) return bk === 'BK3' ? '1,00–1,30 m → 12 t boggi' : '1,00–1,30 m → 16 t boggi';
  if (spacingM < 1.8) {
    if (bk === 'BK2') return '1,30–1,80 m → 16 t boggi';
    if (bk === 'BK3') return '1,30–1,80 m → 12 t boggi';
    return '1,30–1,80 m → 18 / 19 t boggi';
  }
  if (bk === 'BK2') return '1,80–2,00 m → 16 t boggi';
  if (bk === 'BK3') return '1,80–2,00 m → 12 t boggi';
  return '1,80–2,00 m → 20 t boggi';
}

export function AxleLabPanel({
  baseTruck,
  truck,
  truckItems,
  truckAnalysis,
  roadClass,
  lifted,
  roadMu,
  truckOverride,
  onChangeTruck,
  trailerId,
  customTrailer,
  trailerOverride,
  onChangeTrailer,
  couplingLoad_kg,
  onResetAll,
  onStartTestDrive,
  lockedMessage,
  compact = false,
  initialUnit = 'truck',
}: AxleLabPanelProps) {
  const [unitTab, setUnitTab] = useState<'truck' | 'trailer'>(trailerId ? initialUnit : 'truck');
  const activeTab: 'truck' | 'trailer' = trailerId ? unitTab : 'truck';

  const baseTrailerSpec = useMemo(
    () => (trailerId ? (customTrailer ? customTrailerToSpec(customTrailer) : TRAILER_PRESETS[trailerId]) : null),
    [trailerId, customTrailer],
  );
  const truckModified = hasTruckChassisOverride(baseTruck, truckOverride);
  const trailerModified = Boolean(trailerId && hasTrailerChassisOverride(trailerId, trailerOverride, baseTrailerSpec));
  const anyModified = truckModified || trailerModified;

  const posMap = useMemo(() => truckAxlePositions(baseTruck, truckOverride), [baseTruck, truckOverride]);
  const boundsMap = useMemo(() => truckAxleBounds(baseTruck, truckOverride), [baseTruck, truckOverride]);
  const multiGroups = useMemo(() => baseTruck.groups.filter((g) => g.axleIds.length >= 2), [baseTruck]);
  const rearGroup = multiGroups[multiGroups.length - 1] ?? baseTruck.groups[baseTruck.groups.length - 1];
  const rearShift = useMemo(
    () => (rearGroup ? truckGroupShiftInfo(baseTruck, truckOverride, rearGroup.id) : null),
    [baseTruck, truckOverride, rearGroup],
  );
  const rearSpread = useMemo(
    () => (rearGroup ? truckGroupSpreadInfo(baseTruck, truckOverride, rearGroup.id) : null),
    [baseTruck, truckOverride, rearGroup],
  );
  const fifthWheel = useMemo(
    () => fifthWheelBoundsMm(baseTruck, truckOverride),
    [baseTruck, truckOverride],
  );

  // Jämförelse: originalchassi vs aktuellt chassi (endast i full-läge eller när något är ändrat)
  const comparison = useMemo(() => {
    if (compact && !truckModified) return null;
    const baseAn = truckModified
      ? analyze(baseTruck, truckItems, { roadClass, lifted, samples: 0 })
      : truckAnalysis;
    const mapLoads = (a: Analysis) => Object.fromEntries(a.axles.map((x) => [x.id, x.load]));
    const baseLoads = mapLoads(baseAn);
    const curLoads = mapLoads(truckAnalysis);

    const baseTurn = euTurningCircle(baseTruck, baseLoads, lifted);
    const curTurn = euTurningCircle(truck, curLoads, lifted);
    const baseScrub = turningScrub(baseTruck, baseLoads, lifted, roadMu);
    const curScrub = turningScrub(truck, curLoads, lifted, roadMu);
    const baseHand = computeHandlingMetrics(baseTruck, truckItems, baseAn, lifted);
    const curHand = computeHandlingMetrics(truck, truckItems, truckAnalysis, lifted);

    const a1Id = baseTruck.axles[0]!.id;
    const baseA1 = baseLoads[a1Id] ?? 0;
    const curA1 = curLoads[a1Id] ?? 0;
    const gross = Math.max(1, truckAnalysis.gross.nominal);
    const baseTableLim = baseAn.evaluation?.checks.find((c) => c.id === 'legal.gross.table')?.limit ?? null;
    const curTableLim = truckAnalysis.evaluation?.checks.find((c) => c.id === 'legal.gross.table')?.limit ?? null;
    const baseBogieLim = baseAn.evaluation?.checks.find((c) => c.id.startsWith('legal.group.'))?.limit ?? null;
    const curBogieLim = truckAnalysis.evaluation?.checks.find((c) => c.id.startsWith('legal.group.'))?.limit ?? null;

    return {
      baseA1,
      curA1,
      baseA1Pct: (baseA1 / Math.max(1, baseAn.gross.nominal)) * 100,
      curA1Pct: (curA1 / gross) * 100,
      baseTableLim,
      curTableLim,
      baseBogieLim,
      curBogieLim,
      baseTurnInner: baseTurn?.innerRadius_m ?? null,
      curTurnInner: curTurn?.innerRadius_m ?? null,
      baseScrubKnm: (baseScrub?.scrubMoment_Nm ?? 0) / 1000,
      curScrubKnm: (curScrub?.scrubMoment_Nm ?? 0) / 1000,
      baseKus: baseHand.understeerGradient_degPerG,
      curKus: curHand.understeerGradient_degPerG,
      baseWbM: (baseAn.theoreticalWheelbase ?? 0) / 1000,
      curWbM: (truckAnalysis.theoreticalWheelbase ?? 0) / 1000,
    };
  }, [compact, truckModified, baseTruck, truck, truckItems, truckAnalysis, roadClass, lifted, roadMu]);

  // Släpdata för släpfliken
  const trailerInfo = useMemo(() => {
    if (!trailerId || !baseTrailerSpec) return null;
    const baseSp = baseTrailerSpec;
    const effSp = applyTrailerSpecOverride(baseSp, trailerOverride);
    const bounds = trailerChassisBounds(trailerId, effSp.bogieSpread_m, baseSp);
    const loads = computeTrailerAxleLoads(effSp, 'balanced');
    const isFull = effSp.kind === 'full_trailer';
    const ld = effSp.dollyHitchToAxle_m ?? 3.15;
    const lw = effSp.turntableToRearAxle_m ?? 7.45;
    const rearC = isFull ? ld + lw : effSp.hitchToAxle_m;
    const spread = effSp.bogieSpread_m;
    const rearAxles = effSp.rearBogieAxles ?? 2;
    const outerSpanM = isFull
      ? rearC + (rearAxles >= 3 ? spread : spread / 2) - (ld - spread / 2)
      : spread;
    return { baseSp, effSp, bounds, loads, isFull, ld, lw, rearC, spread, rearAxles, outerSpanM };
  }, [trailerId, baseTrailerSpec, trailerOverride]);

  // Reglagesession: under en pågående musdragning slås alla steg ihop till ETT ångra-steg.
  // Tangentbordssteg (piltangenter) blir egna ångra-steg. Efter släppt mus tappar reglaget fokus,
  // så att Ctrl+Z/Ctrl+Y vid kajen och W/A/S/D/Esc i Provkörning fungerar direkt igen.
  const sliderSession = useRef({ active: false, committed: false });
  const beginSlider = () => {
    sliderSession.current = { active: true, committed: false };
    const end = () => {
      sliderSession.current.active = false;
      const el = document.activeElement;
      if (el instanceof HTMLInputElement && el.type === 'range') el.blur();
    };
    window.addEventListener('pointerup', end, { once: true });
    window.addEventListener('pointercancel', end, { once: true });
  };
  const nextReplace = () => {
    const s = sliderSession.current;
    if (!s.active) return false;
    const r = s.committed;
    s.committed = true;
    return r;
  };

  if (lockedMessage) {
    return (
      <div className="axle-lab-locked">
        <div className="small muted">{lockedMessage}</div>
      </div>
    );
  }

  return (
    <div className={`axle-lab ${compact ? 'compact' : ''}`}>
      {!compact && (
        <div className="axle-lab-header">
          <div>
            <h3>Chassi- & axellabb</h3>
            <div className="small muted">
              Flytta axlar och axelgrupper fritt i realtid – dra med reglagen, i ritningen eller direkt på hjulen i 3D!
            </div>
          </div>
          {anyModified && (
            <button type="button" className="btn small warn-btn" onClick={onResetAll} title="Återställ alla flyttade axlar till original">
              Återställ original
            </button>
          )}
        </div>
      )}

      {anyModified && (
        <div className="axle-lab-banner" role="status">
          <span>
            <strong>Experimentläge aktivt</strong> – flyttade axlar (ej verifierat registervärde).
          </span>
          {compact && (
            <button type="button" className="btn ghost small" onClick={onResetAll}>
              Återställ
            </button>
          )}
        </div>
      )}

      {trailerId && onChangeTrailer && (
        <div className="axle-lab-unit-tabs" role="tablist" aria-label="Välj fordon i Axellabbet">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'truck'}
            className={`btn ghost small ${activeTab === 'truck' ? 'sel' : ''}`}
            onClick={() => setUnitTab('truck')}
          >
            Dragbil ({baseTruck.registration}){truckModified ? ' ●' : ''}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'trailer'}
            className={`btn ghost small ${activeTab === 'trailer' ? 'sel' : ''}`}
            onClick={() => setUnitTab('trailer')}
          >
            Släp ({customTrailer ? customTrailer.registration : TRAILER_PRESETS[trailerId].short}){trailerModified ? ' ●' : ''}
          </button>
        </div>
      )}

      {/* ==================== DRAGBIL ==================== */}
      {activeTab === 'truck' && (
        <div className="axle-lab-body">
          {!compact && (
            <TruckChassisSvg
              baseTruck={baseTruck}
              truck={truck}
              analysis={truckAnalysis}
              lifted={lifted}
              onDragAxle={(axleId, targetMm, replace) =>
                onChangeTruck(moveTruckAxle(baseTruck, truckOverride, axleId, targetMm), replace)
              }
              onDragGroup={(groupId, deltaMm, replace) =>
                onChangeTruck(moveTruckGroupToDelta(baseTruck, truckOverride, groupId, deltaMm), replace)
              }
            />
          )}

          {/* Snabbval */}
          <div className="axle-lab-presets" role="group" aria-label="Snabbval för chassi">
            {CHASSIS_PRESETS.map((p) => {
              const disabled = p.id === 'original' && !truckModified;
              return (
                <button
                  key={p.id}
                  type="button"
                  className="btn ghost small"
                  disabled={disabled}
                  title={p.description}
                  onClick={() => onChangeTruck(truckPresetOverride(baseTruck, p.id), false)}
                >
                  {p.short}
                </button>
              );
            })}
          </div>

          {/* Skjutbar vändskiva (dragbil med coupling.kind === 'fifth_wheel') */}
          {fifthWheel && (
            <div className="axle-lab-card">
              <div className="axle-lab-card-head">
                <strong>Skjutbar vändskiva (kingpin)</strong>
                <span className="axle-lab-delta">{fmtDeltaMm(fifthWheel.current_mm - fifthWheel.base_mm)}</span>
              </div>
              <label className="axle-lab-slider">
                <div className="axle-lab-slider-top">
                  <span>Vändskiveläge bakom framaxel A1</span>
                  <span className="mono">{fmtMm(fifthWheel.current_mm)}</span>
                </div>
                <input
                  type="range"
                  min={fifthWheel.min_mm}
                  max={fifthWheel.max_mm}
                  step={10}
                  value={fifthWheel.current_mm}
                  onPointerDown={beginSlider}
                  onChange={(e) =>
                    onChangeTruck(
                      setTruckFifthWheelPos(baseTruck, truckOverride, Number(e.target.value)),
                      nextReplace(),
                    )
                  }
                />
                <div className="axle-lab-ticks">
                  <span>Mer på A1 ({fmtMm(fifthWheel.min_mm)})</span>
                  <span>
                    {fifthWheel.leadAheadOfBogie_mm >= 0
                      ? `${fmtMm(fifthWheel.leadAheadOfBogie_mm)} framför boggimitt`
                      : `${fmtMm(-fifthWheel.leadAheadOfBogie_mm)} bakom boggimitt`}
                  </span>
                  <span>Mer på boggi ({fmtMm(fifthWheel.max_mm)})</span>
                </div>
              </label>
            </div>
          )}

          {/* Gruppreglage */}
          {rearGroup && rearShift && (
            <div className="axle-lab-card">
              <div className="axle-lab-card-head">
                <strong>Axelgrupp: {rearGroup.label}</strong>
                <span className="axle-lab-delta">{fmtDeltaMm(rearShift.delta_mm)}</span>
              </div>

              <label className="axle-lab-slider">
                <div className="axle-lab-slider-top">
                  <span>Skjut hela gruppen längs ramen</span>
                  <span className="mono">{fmtMm(rearShift.center_mm)}</span>
                </div>
                <input
                  type="range"
                  min={rearShift.minDelta_mm}
                  max={rearShift.maxDelta_mm}
                  step={10}
                  value={rearShift.delta_mm}
                  onPointerDown={beginSlider}
                  onChange={(e) =>
                    onChangeTruck(
                      moveTruckGroupToDelta(baseTruck, truckOverride, rearGroup.id, Number(e.target.value)),
                      nextReplace(),
                    )
                  }
                />
                <div className="axle-lab-ticks">
                  <span>Framåt ({fmtDeltaMm(rearShift.minDelta_mm)})</span>
                  <span>Orig.</span>
                  <span>Bakåt ({fmtDeltaMm(rearShift.maxDelta_mm)})</span>
                </div>
              </label>

              {rearSpread && (
                <label className="axle-lab-slider">
                  <div className="axle-lab-slider-top">
                    <span>Inbördes axelavstånd (boggispridning)</span>
                    <span className="mono">{fmtM(rearSpread.current_mm / 1000)}</span>
                  </div>
                  <input
                    type="range"
                    min={rearSpread.min_mm}
                    max={rearSpread.max_mm}
                    step={10}
                    value={rearSpread.current_mm}
                    onPointerDown={beginSlider}
                    onChange={(e) =>
                      onChangeTruck(
                        setTruckGroupSpread(baseTruck, truckOverride, rearGroup.id, Number(e.target.value), 'center'),
                        nextReplace(),
                      )
                    }
                  />
                  <div className="axle-lab-band-pill">
                    {bogieBandSummary(rearSpread.current_mm / 1000, roadClass)}
                  </div>
                </label>
              )}
            </div>
          )}

          {/* Enskilda axlar */}
          <div className="axle-lab-card">
            <div className="axle-lab-card-head">
              <strong>Enskilda axlar</strong>
              <span className="small muted">Överhäng: {fmtMm(truck.rearOverhang_mm ?? 0)}</span>
            </div>
            {truck.axles.map((ax, idx) => {
              const baseAx = baseTruck.axles[idx]!;
              const b = boundsMap[ax.id] ?? { min_mm: ax.position_mm, max_mm: ax.position_mm };
              const pos = posMap[ax.id] ?? ax.position_mm;
              const delta = pos - baseAx.position_mm;
              const res = truckAnalysis.axles.find((x) => x.id === ax.id);
              const canToggleSteer = idx > 0 && !ax.driven;
              return (
                <div key={ax.id} className="axle-lab-row">
                  <div className="axle-lab-slider-top">
                    <span>
                      <strong>{ax.id}</strong>{' '}
                      <span className="small muted">
                        {ax.driven ? 'Driv' : idx === 0 ? 'Styr' : ax.steered ? 'Stöd (medstyr)' : 'Stöd (stel)'}
                      </span>
                    </span>
                    <span className="mono">
                      {fmtMm(pos)}
                      {delta !== 0 && <em className="axle-lab-delta-inline"> ({fmtDeltaMm(delta)})</em>}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={b.min_mm}
                    max={b.max_mm}
                    step={10}
                    value={pos}
                    onPointerDown={beginSlider}
                    onChange={(e) =>
                      onChangeTruck(moveTruckAxle(baseTruck, truckOverride, ax.id, Number(e.target.value)), nextReplace())
                    }
                  />
                  <div className="axle-lab-meta-row">
                    <span className="small muted">
                      Tom: {fmtKg(ax.tare_kg)} · Total: <strong>{res ? (res.lifted ? 'LYFT' : fmtKg(res.load)) : '–'}</strong>
                    </span>
                    {canToggleSteer && (
                      <button
                        type="button"
                        className={`btn ghost small ${ax.steered ? 'sel' : ''}`}
                        onClick={() =>
                          onChangeTruck(setTruckAxleSteered(baseTruck, truckOverride, ax.id, !ax.steered), false)
                        }
                        title="Växla mellan medstyrande och stel stödaxel – påverkar boggiskrubb och vändradie direkt!"
                      >
                        {ax.steered ? 'Medstyrande' : 'Stel axel'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Jämförelsekort mot original */}
          {comparison && (
            <div className="axle-lab-card">
              <div className="axle-lab-card-head">
                <strong>Effekt på vikter & körning</strong>
                <span className="small muted">Original → Nu</span>
              </div>
              <div className="axle-lab-diff-grid">
                <div>
                  <span className="small muted">Teoretisk hjulbas</span>
                  <div className="mono">
                    {fmtM(comparison.baseWbM)} → <strong>{fmtM(comparison.curWbM)}</strong>
                  </div>
                </div>
                <div>
                  <span className="small muted">Framaxel {baseTruck.axles[0]!.id}</span>
                  <div className="mono">
                    {Math.round(comparison.baseA1Pct)} % →{' '}
                    <strong className={comparison.curA1Pct < 20 ? 'txt-bad' : ''}>
                      {Math.round(comparison.curA1Pct)} %
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="small muted">Bruttotabell ({roadClass})</span>
                  <div className="mono">
                    {comparison.baseTableLim ? `${(comparison.baseTableLim / 1000).toFixed(1).replace('.', ',')} t` : '–'} →{' '}
                    <strong>
                      {comparison.curTableLim ? `${(comparison.curTableLim / 1000).toFixed(1).replace('.', ',')} t` : '–'}
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="small muted">Boggigräns ({roadClass})</span>
                  <div className="mono">
                    {comparison.baseBogieLim ? `${(comparison.baseBogieLim / 1000).toFixed(1).replace('.', ',')} t` : 'Enkel'} →{' '}
                    <strong>
                      {comparison.curBogieLim ? `${(comparison.curBogieLim / 1000).toFixed(1).replace('.', ',')} t` : 'Enkelaxlar'}
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="small muted">Vändcirkel inre R (≥ 5,3 m)</span>
                  <div className="mono">
                    {comparison.baseTurnInner != null ? fmtM(comparison.baseTurnInner) : '–'} →{' '}
                    <strong className={comparison.curTurnInner != null && comparison.curTurnInner < 5.3 ? 'txt-bad' : ''}>
                      {comparison.curTurnInner != null ? fmtM(comparison.curTurnInner) : '–'}
                    </strong>
                  </div>
                </div>
                <div>
                  <span className="small muted">Boggiskrubb / K_us</span>
                  <div className="mono">
                    {comparison.curScrubKnm.toFixed(1).replace('.', ',')} kNm · {comparison.curKus.toFixed(1).replace('.', ',')} °/g
                  </div>
                </div>
              </div>
            </div>
          )}

          {!compact && onStartTestDrive && (
            <button type="button" className="btn primary axle-lab-drive-cta" onClick={onStartTestDrive}>
              Provkör denna axelkonfiguration →
            </button>
          )}
        </div>
      )}

      {/* ==================== SLÄP ==================== */}
      {activeTab === 'trailer' && trailerId && trailerInfo && onChangeTrailer && (
        <div className="axle-lab-body">
          {!compact && <TrailerChassisSvg info={trailerInfo} />}

          <div className="axle-lab-card">
            <div className="axle-lab-card-head">
              <strong>{trailerInfo.baseSp.label}</strong>
              {trailerModified && (
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => onChangeTrailer(trailerId, undefined, false)}
                >
                  Återställ släp
                </button>
              )}
            </div>

            {trailerInfo.isFull ? (
              <>
                <label className="axle-lab-slider">
                  <div className="axle-lab-slider-top">
                    <span>Dolly D1+D2 / dragstång L_d</span>
                    <span className="mono">{fmtM(trailerInfo.ld)}</span>
                  </div>
                  <input
                    type="range"
                    min={trailerInfo.bounds.dollyHitchToAxle!.min}
                    max={trailerInfo.bounds.dollyHitchToAxle!.max}
                    step={0.05}
                    value={trailerInfo.ld}
                    onPointerDown={beginSlider}
                    onChange={(e) =>
                      onChangeTrailer(
                        trailerId,
                        pruneTrailerOverride(trailerId, { ...trailerOverride, dollyHitchToAxle_m: Number(e.target.value) }, baseTrailerSpec),
                        nextReplace(),
                      )
                    }
                  />
                  <div className="small muted">
                    Kortare L_d ger snabbare fällkniv vid backning; längre L_d ökar kopplingsavståndet d.
                  </div>
                </label>

                <label className="axle-lab-slider">
                  <div className="axle-lab-slider-top">
                    <span>{trailerInfo.rearAxles >= 3 ? 'Trippelboggi B1–B3' : 'Bakboggi B1+B2'} (från ögla)</span>
                    <span className="mono">{fmtM(trailerInfo.rearC)}</span>
                  </div>
                  <input
                    type="range"
                    min={trailerInfo.bounds.rearAxleCenter!.min}
                    max={trailerInfo.bounds.rearAxleCenter!.max}
                    step={0.05}
                    value={trailerInfo.rearC}
                    onPointerDown={beginSlider}
                    onChange={(e) =>
                      onChangeTrailer(
                        trailerId,
                        pruneTrailerOverride(trailerId, { ...trailerOverride, rearAxleCenter_m: Number(e.target.value) }, baseTrailerSpec),
                        nextReplace(),
                      )
                    }
                  />
                  <div className="axle-lab-band-pill">
                    Axelavstånd D1–sista: <strong>{fmtM(trailerInfo.outerSpanM)}</strong>
                    {trailerInfo.outerSpanM >= 6.6 ? ' (BK1 släptabell ≥ 6,6 m aktiv!)' : ' (< 6,6 m – tappar BK1 släptabell!)'}
                  </div>
                </label>
              </>
            ) : (
              <label className="axle-lab-slider">
                <div className="axle-lab-slider-top">
                  <span>Centralboggi T1+T2 (från dragögla)</span>
                  <span className="mono">{fmtM(trailerInfo.rearC)}</span>
                </div>
                <input
                  type="range"
                  min={trailerInfo.bounds.hitchToAxle!.min}
                  max={trailerInfo.bounds.hitchToAxle!.max}
                  step={0.05}
                  value={trailerInfo.rearC}
                  onPointerDown={beginSlider}
                  onChange={(e) =>
                    onChangeTrailer(
                      trailerId,
                      pruneTrailerOverride(trailerId, { ...trailerOverride, hitchToAxle_m: Number(e.target.value) }, baseTrailerSpec),
                      nextReplace(),
                    )
                  }
                />
                <div className="axle-lab-band-pill">
                  Stödlast S på kroken:{' '}
                  <strong className={(couplingLoad_kg ?? trailerInfo.loads.couplingLoad_kg) < 0 ? 'txt-bad' : ''}>
                    {fmtKg(couplingLoad_kg ?? trailerInfo.loads.couplingLoad_kg)}
                  </strong>
                  {(couplingLoad_kg ?? trailerInfo.loads.couplingLoad_kg) < 0 ? ' (LYFTER KROKEN!)' : ''}
                </div>
              </label>
            )}

            <label className="axle-lab-slider">
              <div className="axle-lab-slider-top">
                <span>
                  {trailerInfo.rearAxles >= 3
                    ? `Inbördes steg i trippel (ytter ${fmtM(trailerInfo.spread * 2)})`
                    : 'Inbördes boggispridning'}
                </span>
                <span className="mono">{fmtM(trailerInfo.spread)}</span>
              </div>
              <input
                type="range"
                min={trailerInfo.bounds.bogieSpread.min}
                max={trailerInfo.bounds.bogieSpread.max}
                step={0.02}
                value={trailerInfo.spread}
                onPointerDown={beginSlider}
                onChange={(e) =>
                  onChangeTrailer(
                    trailerId,
                    pruneTrailerOverride(trailerId, { ...trailerOverride, bogieSpread_m: Number(e.target.value) }, baseTrailerSpec),
                    nextReplace(),
                  )
                }
              />
              <div className="axle-lab-band-pill">
                {trailerInfo.rearAxles >= 3
                  ? `Trippelgräns BK1/BK4: ${(trailerInfo.loads.rearGroupLimit_kg / 1000).toFixed(0)} t (ytteravstånd ${fmtM(trailerInfo.spread * 2)})`
                  : bogieBandSummary(trailerInfo.spread, roadClass)}
              </div>
            </label>
          </div>

          {!compact && onStartTestDrive && (
            <button type="button" className="btn primary axle-lab-drive-cta" onClick={onStartTestDrive}>
              Provkör ekipaget med nya släpaxlar →
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Interaktiv 2D-chassiritning (SVG) med direkt musdragning av enskilda axlar & hela axelgrupper

function TruckChassisSvg({
  baseTruck,
  truck,
  analysis,
  lifted,
  onDragAxle,
  onDragGroup,
}: {
  baseTruck: VehicleProfile;
  truck: VehicleProfile;
  analysis: Analysis;
  lifted: string[];
  onDragAxle: (axleId: string, targetMm: number, replace: boolean) => void;
  onDragGroup: (groupId: string, deltaMm: number, replace: boolean) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const dragState = useRef<{
    kind: 'axle' | 'group';
    id: string;
    startClientX: number;
    startValMm: number;
    first: boolean;
  } | null>(null);

  const rearEndMm = bodyRearEndMm(baseTruck);
  const frontEndMm = -(baseTruck.dimensions?.length_mm ? Math.max(900, baseTruck.dimensions.length_mm - rearEndMm) : 1350);
  const viewMinX = frontEndMm - 450;
  const viewMaxX = rearEndMm + 450;
  const spanMm = viewMaxX - viewMinX;
  const W = 340;
  const H = 128;
  const toX = (mm: number) => 12 + ((mm - viewMinX) / spanMm) * (W - 24);
  const pxPerMm = (W - 24) / spanMm;

  const boxX0 = toX(truck.cargoSpace.front_mm);
  const boxX1 = toX(truck.cargoSpace.front_mm + truck.cargoSpace.length_mm);
  const cabX0 = toX(frontEndMm);
  const cabX1 = Math.max(cabX0 + 28, boxX0 - 4);
  const groundY = 98;
  const wheelR = Math.max(10, Math.min(14, 500 * pxPerMm));
  const frameY = groundY - wheelR * 2 - 4;

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragState.current;
    if (!d) return;
    const rect = svgRef.current?.getBoundingClientRect();
    const scale = rect && rect.width > 0 ? W / rect.width : 1;
    const dxMm = Math.round((((e.clientX - d.startClientX) * scale) / pxPerMm) / 10) * 10;
    const replace = !d.first;
    d.first = false;
    if (d.kind === 'axle') onDragAxle(d.id, d.startValMm + dxMm, replace);
    else onDragGroup(d.id, d.startValMm + dxMm, replace);
  };
  const endDrag = () => {
    dragState.current = null;
  };

  return (
    <div className="axle-svg-wrap">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="axle-svg"
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        aria-label="Interaktiv chassiritning – dra hjul eller boggiskena i sidled"
      >
        {/* Marklinje */}
        <line x1={6} y1={groundY} x2={W - 6} y2={groundY} stroke="rgba(255,255,255,0.22)" strokeWidth={1.5} />
        {/* Hytt */}
        <path
          d={`M ${cabX0} ${frameY} L ${cabX0 + 3} ${frameY - 38} L ${cabX1} ${frameY - 38} L ${cabX1} ${frameY} Z`}
          fill="rgba(220,232,245,0.22)"
          stroke="rgba(220,232,245,0.55)"
          strokeWidth={1.2}
        />
        {/* Skåp */}
        <rect
          x={boxX0}
          y={frameY - 48}
          width={Math.max(20, boxX1 - boxX0)}
          height={46}
          rx={2}
          fill="rgba(240,244,248,0.14)"
          stroke="rgba(240,244,248,0.45)"
          strokeWidth={1.2}
        />
        {/* Ram */}
        <rect x={cabX0 + 4} y={frameY - 2} width={Math.max(30, boxX1 - cabX0 - 4)} height={5} fill="rgba(160,175,195,0.45)" />

        {/* Tyngdpunkt */}
        {analysis.cog && (
          <g>
            <line
              x1={toX(analysis.cog.x)}
              y1={frameY - 46}
              x2={toX(analysis.cog.x)}
              y2={groundY}
              stroke="#ff8a3d"
              strokeWidth={1}
              strokeDasharray="3 2"
            />
            <circle cx={toX(analysis.cog.x)} cy={frameY - 22} r={4} fill="#ff8a3d" />
            <text x={toX(analysis.cog.x)} y={frameY - 30} textAnchor="middle" fill="#ff8a3d" fontSize={8} fontWeight={700}>
              TP
            </text>
          </g>
        )}

        {/* Originalaxel-spöken (streckade cirklar) */}
        {baseTruck.axles.map((a) => (
          <circle
            key={`ghost-${a.id}`}
            cx={toX(a.position_mm)}
            cy={groundY - wheelR}
            r={wheelR}
            fill="none"
            stroke="rgba(255,255,255,0.22)"
            strokeWidth={1}
            strokeDasharray="2 2"
          />
        ))}

        {/* Dragbara grupp-skenor (amber) */}
        {truck.groups
          .filter((g) => g.axleIds.length >= 2)
          .map((g) => {
            const members = g.axleIds.map((id) => truck.axles.find((a) => a.id === id)!).filter(Boolean);
            const baseMembers = g.axleIds.map((id) => baseTruck.axles.find((a) => a.id === id)!).filter(Boolean);
            const x0 = Math.min(...members.map((m) => m.position_mm));
            const x1 = Math.max(...members.map((m) => m.position_mm));
            const bx0 = Math.min(...baseMembers.map((m) => m.position_mm));
            const bx1 = Math.max(...baseMembers.map((m) => m.position_mm));
            const deltaNow = Math.round((x0 + x1) / 2 - (bx0 + bx1) / 2);
            const sx0 = toX(x0);
            const sx1 = toX(x1);
            return (
              <g
                key={`grp-${g.id}`}
                style={{ cursor: 'ew-resize' }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  dragState.current = { kind: 'group', id: g.id, startClientX: e.clientX, startValMm: deltaNow, first: true };
                }}
              >
                <rect x={sx0 - 6} y={groundY + 5} width={Math.max(16, sx1 - sx0 + 12)} height={12} rx={4} fill="rgba(245,158,11,0.26)" stroke="#f59e0b" strokeWidth={1.2} />
                <text x={(sx0 + sx1) / 2} y={groundY + 14} textAnchor="middle" fill="#fde047" fontSize={8} fontWeight={700}>
                  ◄ {((x1 - x0) / 1000).toFixed(2).replace('.', ',')} m ►
                </text>
              </g>
            );
          })}

        {/* Aktiva dragbara hjul (cyan/statusfärg) */}
        {truck.axles.map((a) => {
          const isLift = lifted.includes(a.id);
          const cx = toX(a.position_mm);
          const cy = groundY - wheelR - (isLift ? 4 : 0);
          const check = analysis.evaluation?.checks.find((c) => c.id === `legal.axle.${a.id}`);
          const col = isLift ? '#6f7d8e' : check ? statusColor(check.status) : '#38bdf8';
          return (
            <g
              key={a.id}
              style={{ cursor: 'ew-resize' }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dragState.current = { kind: 'axle', id: a.id, startClientX: e.clientX, startValMm: a.position_mm, first: true };
              }}
            >
              <circle cx={cx} cy={cy} r={wheelR} fill="#14181e" stroke={col} strokeWidth={2.2} />
              <circle cx={cx} cy={cy} r={wheelR * 0.44} fill={col} opacity={0.85} />
              <text x={cx} y={cy + 3} textAnchor="middle" fill="#0b0f14" fontSize={7.5} fontWeight={800}>
                {a.id}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="axle-svg-hint">
        <span className="dot-cyan" /> Dra hjul = enskild axel · <span className="dot-amber" /> Dra gul skena = hela boggin
      </div>
    </div>
  );
}

function TrailerChassisSvg({
  info,
}: {
  info: {
    baseSp: { drawbarLength_m: number; boxLength_m: number; hitchToAxle_m: number; dollyHitchToAxle_m?: number; turntableToRearAxle_m?: number; bogieSpread_m: number };
    isFull: boolean;
    ld: number;
    rearC: number;
    spread: number;
    rearAxles: number;
  };
}) {
  const boxEnd = info.baseSp.drawbarLength_m + info.baseSp.boxLength_m;
  const W = 340;
  const H = 96;
  const toX = (m: number) => 16 + (m / (boxEnd + 0.8)) * (W - 28);
  const groundY = 74;
  const wheelR = 9;
  const frameY = groundY - wheelR * 2 - 3;

  const rearXs =
    info.rearAxles >= 3
      ? [info.rearC - info.spread, info.rearC, info.rearC + info.spread]
      : [info.rearC - info.spread / 2, info.rearC + info.spread / 2];
  const dollyXs = info.isFull ? [info.ld - info.spread / 2, info.ld + info.spread / 2] : [];

  return (
    <div className="axle-svg-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="axle-svg" aria-label="Släpets axelgeometri">
        <line x1={6} y1={groundY} x2={W - 6} y2={groundY} stroke="rgba(255,255,255,0.22)" strokeWidth={1.5} />
        {/* Dragögla + dragstång */}
        <circle cx={toX(0)} cy={frameY + 6} r={3.5} fill="#f59e0b" />
        <line x1={toX(0)} y1={frameY + 6} x2={toX(info.baseSp.drawbarLength_m)} y2={frameY + 1} stroke="#94a3b8" strokeWidth={2} />
        {/* Skåp */}
        <rect
          x={toX(info.baseSp.drawbarLength_m)}
          y={frameY - 34}
          width={Math.max(30, toX(boxEnd) - toX(info.baseSp.drawbarLength_m))}
          height={34}
          rx={2}
          fill="rgba(240,244,248,0.14)"
          stroke="rgba(240,244,248,0.45)"
          strokeWidth={1.2}
        />
        {dollyXs.map((x, i) => (
          <g key={`d-${i}`}>
            <circle cx={toX(x)} cy={groundY - wheelR} r={wheelR} fill="#14181e" stroke="#f59e0b" strokeWidth={2} />
            <text x={toX(x)} y={groundY - wheelR + 3} textAnchor="middle" fill="#fde047" fontSize={7} fontWeight={700}>
              D{i + 1}
            </text>
          </g>
        ))}
        {rearXs.map((x, i) => (
          <g key={`r-${i}`}>
            <circle cx={toX(x)} cy={groundY - wheelR} r={wheelR} fill="#14181e" stroke="#38bdf8" strokeWidth={2} />
            <text x={toX(x)} y={groundY - wheelR + 3} textAnchor="middle" fill="#7dd3fc" fontSize={7} fontWeight={700}>
              {info.isFull ? `B${i + 1}` : `T${i + 1}`}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}
