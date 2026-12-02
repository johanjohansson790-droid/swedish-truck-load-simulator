/**
 * Navigations- och händelse-HUD för ruttläget "Från kaj till kund" (~3,4 km landsväg + AI-trafik).
 *
 * Placerad högst upp i mitten (fritt från .track-stack till vänster och .powertrain-hud till höger)
 * så att noll pixel överlappning sker även vid 1280 × 800.
 */
import type { FlyingInspectionResult, RouteReport } from '../../game/route';
import type { TrafficDensity } from '../../physics/traffic';

export interface RouteHudSnapshot {
  s: number;
  totalLength_m: number;
  segmentLabel: string;
  speedLimit_kmh: number;
  effectiveRoadClass: 'BK1' | 'BK2' | 'BK3' | 'BK4';
  onBk4Bypass: boolean;
  gradePct: number;
  nextLandmarkLabel: string | null;
  nextLandmarkDist_m: number | null;
  inStop1Zone: boolean;
  stopped: boolean;
  hasStop1Cargo: boolean;
  stop1Done: boolean;
  inspectionDone: boolean;
  inspectionResult: FlyingInspectionResult | null;
  lastToast: string | null;
  violationCount: number;
  trafficDensity: TrafficDensity;
  hctLabel: string | null;
  report: RouteReport | null;
}

const DENSITY_LABELS: Record<TrafficDensity, string> = {
  none: 'Ingen',
  normal: 'Normal',
  dense: 'Tät',
};

const fmt1 = (x: number) => x.toFixed(1).replace('.', ',');
const fmt0 = (x: number) => Math.round(x).toLocaleString('sv-SE');

export function RouteHud({
  snap,
  onUnloadStop1,
  onCycleTraffic,
  onRestartRoute,
  onExitRoute,
}: {
  snap: RouteHudSnapshot;
  onUnloadStop1: () => void;
  onCycleTraffic: () => void;
  onRestartRoute: () => void;
  onExitRoute: () => void;
}) {
  const pct = Math.max(0, Math.min(100, (snap.s / Math.max(1, snap.totalLength_m)) * 100));
  const showUnloadBtn = snap.inStop1Zone && snap.hasStop1Cargo && !snap.stop1Done;

  return (
    <>
      <div className="route-hud" role="region" aria-label="Ruttläge Från kaj till kund">
        <div className="route-hud-main">
          <span className="route-sign" title="Gällande hastighetsgräns">
            {snap.speedLimit_kmh}
          </span>
          <span
            className={`route-bk ${snap.effectiveRoadClass === 'BK2' ? 'warn' : 'ok'}`}
            title={snap.onBk4Bypass ? 'BK4/HCT-omfart aktiv' : 'Gällande bärighetsklass'}
          >
            {snap.onBk4Bypass ? 'BK4 OMFART' : snap.effectiveRoadClass}
          </span>
          <div className="route-seg">
            <strong>{snap.segmentLabel}</strong>
            <span className="route-sub">
              {fmt1(snap.s / 1000)} / {fmt1(snap.totalLength_m / 1000)} km
              {Math.abs(snap.gradePct) >= 1.2 ? ` · ${snap.gradePct > 0 ? '+' : ''}${fmt1(snap.gradePct)} %` : ''}
              {snap.nextLandmarkLabel && snap.nextLandmarkDist_m != null
                ? ` · ${snap.nextLandmarkLabel} om ${fmt0(snap.nextLandmarkDist_m)} m`
                : ''}
            </span>
          </div>
          <div className="route-pills">
            {snap.hctLabel && <span className="route-pill hct">{snap.hctLabel}</span>}
            {snap.hasStop1Cargo && (
              <span className={`route-pill ${snap.stop1Done ? 'ok' : ''}`}>
                Stopp 1 {snap.stop1Done ? '✓' : '○'}
              </span>
            )}
            <span
              className={`route-pill ${
                !snap.inspectionDone ? '' : snap.inspectionResult?.passed ? 'ok' : 'err'
              }`}
            >
              Kontroll {!snap.inspectionDone ? '○' : snap.inspectionResult?.passed ? '✓' : '✕'}
            </span>
            <button
              type="button"
              className="route-traffic-btn"
              onClick={onCycleTraffic}
              title="Byt AI-trafiktäthet längs rutten"
            >
              Trafik: {DENSITY_LABELS[snap.trafficDensity]}
            </button>
          </div>
        </div>
        <div className="route-progress" aria-hidden="true">
          <div className="route-progress-fill" style={{ width: `${pct.toFixed(1)}%` }} />
        </div>

        {showUnloadBtn && (
          <div className="route-action-bar">
            {snap.stopped ? (
              <button type="button" className="btn primary" onClick={onUnloadStop1}>
                📦 Lossa Stopp 1 nu (kundgård) <kbd>U</kbd>
              </button>
            ) : (
              <span className="small">Stanna helt inne i Stopp 1-fickan för att lossa kundgodset!</span>
            )}
          </div>
        )}

        {snap.lastToast && <div className="route-toast">{snap.lastToast}</div>}
      </div>

      {snap.report && (
        <div className="route-report-backdrop" role="dialog" aria-modal="true" aria-label="Transportrapport">
          <div className="route-report-card">
            <div className="route-report-head">
              <div>
                <h3>Transportrapport · {snap.report.routeName}</h3>
                <p className="small muted">{snap.report.summary}</p>
              </div>
              <div className={`route-stars ${snap.report.passed ? 'ok' : 'err'}`}>
                {snap.report.passed ? '★'.repeat(snap.report.stars) + '☆'.repeat(3 - snap.report.stars) : 'UNDERKÄND'}
              </div>
            </div>

            <div className="route-report-grid">
              <div className="rr-stat">
                <span>Körd sträcka</span>
                <strong>{fmt1(snap.report.distance_km)} km</strong>
              </div>
              <div className="rr-stat">
                <span>Körtid / snittfart</span>
                <strong>
                  {Math.floor(snap.report.elapsed_s / 60)}:{String(snap.report.elapsed_s % 60).padStart(2, '0')} · {fmt1(snap.report.avgSpeed_kmh)} km/h
                </strong>
              </div>
              <div className="rr-stat">
                <span>Förbrukning</span>
                <strong>
                  {snap.report.fuelKind === 'lng' ? (
                    <>
                      {fmt1(snap.report.lngPer100km_kg ?? 0)} kg LNG/100 km
                      {snap.report.lngPerTonKm_kg != null
                        ? ` (${snap.report.lngPerTonKm_kg.toFixed(3).replace('.', ',')} kg/tonkm)`
                        : ' (tomkörning)'}
                      {snap.report.fuelUsed_l > 0.01 ? ` + ${fmt1(snap.report.fuelPer100km_l)} l/100 km pilotdiesel` : ''}
                    </>
                  ) : (
                    <>
                      {fmt1(snap.report.fuelPer100km_l)} l/100 km
                      {snap.report.fuelPerTonKm_l != null
                        ? ` (${snap.report.fuelPerTonKm_l.toFixed(3).replace('.', ',')} l/tonkm)`
                        : ' (tomkörning)'}
                    </>
                  )}
                </strong>
              </div>
              <div className="rr-stat">
                <span>Utsläpp CO₂</span>
                <strong title={snap.report.co2Note}>{fmt1(snap.report.co2_kg)} kg</strong>
              </div>
              <div className="rr-stat">
                <span>Max bromstemp</span>
                <strong>{snap.report.peakBrakeTemp_C} °C</strong>
              </div>
              <div className="rr-stat">
                <span>Max krängningskvot</span>
                <strong>{Math.round(snap.report.peakRollRatio * 100)} %</strong>
              </div>
            </div>

            {snap.report.inspection && (
              <div className={`route-insp-box ${snap.report.inspection.passed ? 'ok' : 'err'}`}>
                <strong>
                  Polisens flygande kontroll: {snap.report.inspection.passed ? 'GODKÄND ✓' : 'UNDERKÄND ✕'}
                </strong>
                <div className="small">{snap.report.inspection.securingNote}</div>
                {snap.report.inspection.overloadFee_kr > 0 && (
                  <div className="small">
                    Överlastavgift (lag 1972:435): <strong>{fmt0(snap.report.inspection.overloadFee_kr)} kr</strong>
                  </div>
                )}
                {snap.report.inspection.findings.length > 0 && (
                  <ul className="small">
                    {snap.report.inspection.findings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {snap.report.violations.length > 0 && (
              <div className="route-viol-box">
                <strong>Anmärkningar längs rutten ({snap.report.violations.length})</strong>
                <ul className="small">
                  {snap.report.violations.map((v, i) => (
                    <li key={i}>
                      {fmt1(v.s / 1000)} km: {v.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="route-report-actions">
              <button type="button" className="btn" onClick={onRestartRoute}>
                Kör rutten igen
              </button>
              <button type="button" className="btn primary" onClick={onExitRoute}>
                Tillbaka till lastkajen
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
