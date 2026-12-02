/**
 * Navigations- och händelse-HUD för ruttläget (3 svenska rutter + väghändelser + AI-trafik).
 *
 * Innehåller integrerad hopfällbar SVG-minikarta & höjdprofil inne i .route-hud (0 px överlapp
 * mot <header>, .test-hud, .pt-hud eller backspeglar vid 1280 × 800) samt Transportrapport 2.0
 * med komplett SEK-fraktekonomi och åkerisaldo.
 */
import { useMemo, useState } from 'react';
import {
  CAREER_BADGES,
  computeRouteEconomics,
  type CareerBadgeId,
  type RouteEconomics,
} from '../../game/career';
import {
  getRouteById,
  routeWorldPoint,
  type FlyingInspectionResult,
  type RouteId,
  type RouteReport,
} from '../../game/route';
import type { TrafficDensity } from '../../physics/traffic';

export interface RouteHudSnapshot {
  routeId: RouteId;
  s: number;
  totalLength_m: number;
  lateralOffset_m: number;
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
  activeEventBadge: string | null;
  aiMarkers: { s: number; direction: 1 | -1 }[];
  report: RouteReport | null;
  economics: RouteEconomics | null;
  careerBalance_kr: number | null;
  isNewBest: boolean;
  newlyUnlockedBadges: CareerBadgeId[];
}

const DENSITY_LABELS: Record<TrafficDensity, string> = {
  none: 'Ingen',
  normal: 'Normal',
  dense: 'Tät',
};

const fmt1 = (x: number) => x.toFixed(1).replace('.', ',');
const fmt0 = (x: number) => Math.round(x).toLocaleString('sv-SE');
const fmtKr = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(Math.round(x)).toLocaleString('sv-SE')} kr`;

export function RouteHud({
  snap,
  onUnloadStop1,
  onCycleTraffic,
  onRestartRoute,
  onExitRoute,
  onOpenCareer,
}: {
  snap: RouteHudSnapshot;
  onUnloadStop1: () => void;
  onCycleTraffic: () => void;
  onRestartRoute: () => void;
  onExitRoute: () => void;
  onOpenCareer?: () => void;
}) {
  const [showMap, setShowMap] = useState(true);
  const route = useMemo(() => getRouteById(snap.routeId), [snap.routeId]);

  // Förberäkna 2D-minikarta + höjdprofil en enda gång per rutt (noll CPU-kostnad i 10 Hz HUD-uppdatering)
  const mapGeo = useMemo(() => {
    const samples = route.samples;
    const step = Math.max(1, Math.floor(samples.length / 80));
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    let minY = 0;
    let maxY = 6;
    for (let i = 0; i < samples.length; i += step) {
      const sp = samples[i]!;
      if (sp.x < minX) minX = sp.x;
      if (sp.x > maxX) maxX = sp.x;
      if (sp.z < minZ) minZ = sp.z;
      if (sp.z > maxZ) maxZ = sp.z;
      if (sp.y < minY) minY = sp.y;
      if (sp.y > maxY) maxY = sp.y;
    }
    const spanX = Math.max(10, maxX - minX);
    const spanZ = Math.max(10, maxZ - minZ);
    // Mappa (x, z) till [6..174] × [13..37] med ruttstart till vänster (lämnar övre raden fri för ruttetikett)
    const toMap = (x: number, z: number): [number, number] => [
      6 + ((maxX - x) / spanX) * 168,
      13 + ((z - minZ) / spanZ) * 24,
    ];
    const mapPts: string[] = [];
    for (let i = 0; i < samples.length; i += step) {
      const sp = samples[i]!;
      const [mx, my] = toMap(sp.x, sp.z);
      mapPts.push(`${mx.toFixed(1)},${my.toFixed(1)}`);
    }

    // Höjdprofil i [4..296] × [5..36]
    const ySpan = Math.max(4, maxY - minY);
    const toElev = (sVal: number, yVal: number): [number, number] => [
      4 + (Math.max(0, Math.min(route.totalLength_m, sVal)) / Math.max(1, route.totalLength_m)) * 292,
      36 - ((yVal - minY) / ySpan) * 28,
    ];
    const elevPts: string[] = [];
    for (let i = 0; i < samples.length; i += step) {
      const sp = samples[i]!;
      const [ex, ey] = toElev(sp.s, sp.y);
      elevPts.push(`${ex.toFixed(1)},${ey.toFixed(1)}`);
    }
    const lastSp = samples[samples.length - 1]!;
    const [exEnd, eyEnd] = toElev(lastSp.s, lastSp.y);
    elevPts.push(`${exEnd.toFixed(1)},${eyEnd.toFixed(1)}`);
    const elevArea = `4,38 ${elevPts.join(' ')} ${exEnd.toFixed(1)},38`;

    const stop1X = toElev(route.stop1S, 0)[0];
    const inspX = toElev(route.inspectionS, 0)[0];
    const bridgeX = route.bridgeSpan ? toElev((route.bridgeSpan.sStart + route.bridgeSpan.sEnd) / 2, 0)[0] : null;
    const camXs = route.speedCameras.map((c) => toElev(c.s, 0)[0]);
    const rwXs = route.roadworks.map((r) => toElev((r.sStart + r.sEnd) / 2, 0)[0]);
    const mooseXs = route.wildlifeZones.map((w) => toElev(w.s, 0)[0]);

    return {
      mapPolyline: mapPts.join(' '),
      elevPolyline: elevPts.join(' '),
      elevArea,
      toMap,
      toElev,
      stop1X,
      inspX,
      bridgeX,
      camXs,
      rwXs,
      mooseXs,
      maxY: Math.round(maxY),
    };
  }, [route]);

  const pct = Math.max(0, Math.min(100, (snap.s / Math.max(1, snap.totalLength_m)) * 100));
  const showUnloadBtn = snap.inStop1Zone && snap.hasStop1Cargo && !snap.stop1Done;

  const playerPt = routeWorldPoint(route, snap.s, snap.lateralOffset_m);
  const [pMapX, pMapY] = mapGeo.toMap(playerPt.x, playerPt.z);
  const [pElevX, pElevY] = mapGeo.toElev(snap.s, playerPt.y);

  const reportEcon = snap.report ? (snap.economics ?? computeRouteEconomics(snap.report)) : null;

  return (
    <>
      <div className="route-hud" role="region" aria-label={`Ruttläge ${route.name}`}>
        <div className="route-hud-main">
          <span className="route-sign" title="Gällande hastighetsgräns (inkl. ev. vägarbete)">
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
            {snap.activeEventBadge && <span className="route-pill warn">{snap.activeEventBadge}</span>}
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
            <button
              type="button"
              className="route-traffic-btn"
              onClick={() => setShowMap((v) => !v)}
              title="Visa/dölj live minikarta och höjdprofil"
            >
              {showMap ? 'Karta ▾' : 'Karta ▸'}
            </button>
          </div>
        </div>

        <div className="route-progress" aria-hidden="true">
          <div className="route-progress-fill" style={{ width: `${pct.toFixed(1)}%` }} />
        </div>

        {showMap && (
          <div className="route-minimap-row" aria-label="Live ruttminikarta och höjdprofil">
            <svg className="route-minimap-svg" viewBox="0 0 180 42" preserveAspectRatio="none">
              <polyline points={mapGeo.mapPolyline} fill="none" stroke="rgba(148,163,184,0.45)" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
              <polyline points={mapGeo.mapPolyline} fill="none" stroke="rgba(226,232,240,0.85)" strokeWidth="1.1" strokeDasharray="3 3" />
              {snap.aiMarkers.map((ai, i) => {
                const pt = routeWorldPoint(route, ai.s, ai.direction > 0 ? route.laneOffset_m : -route.laneOffset_m);
                const [ax, ay] = mapGeo.toMap(pt.x, pt.z);
                return (
                  <circle
                    key={i}
                    cx={ax}
                    cy={ay}
                    r="1.9"
                    fill={ai.direction > 0 ? '#94a3b8' : '#fbbf24'}
                    opacity="0.88"
                  />
                );
              })}
              <circle cx={pMapX} cy={pMapY} r="3.6" fill="#38bdf8" stroke="#ffffff" strokeWidth="1.2" />
              <text x="5" y="9" fontSize="6.5" fill="#94a3b8">
                {route.shortName}
              </text>
            </svg>
            <svg className="route-elev-svg" viewBox="0 0 300 42" preserveAspectRatio="none">
              <polygon points={mapGeo.elevArea} fill="rgba(56,189,248,0.14)" />
              <polyline points={mapGeo.elevPolyline} fill="none" stroke="#38bdf8" strokeWidth="1.6" />
              {mapGeo.bridgeX != null && (
                <line x1={mapGeo.bridgeX} y1="4" x2={mapGeo.bridgeX} y2="38" stroke="#fbbf24" strokeWidth="1" strokeDasharray="2 2" />
              )}
              {mapGeo.rwXs.map((x, i) => (
                <circle key={`rw-${i}`} cx={x} cy="8" r="2.2" fill="#f97316" />
              ))}
              {mapGeo.camXs.map((x, i) => (
                <circle key={`cam-${i}`} cx={x} cy="8" r="2.2" fill="#60a5fa" />
              ))}
              {mapGeo.mooseXs.map((x, i) => (
                <circle key={`m-${i}`} cx={x} cy="8" r="2.2" fill="#d97706" />
              ))}
              <line x1={mapGeo.stop1X} y1="4" x2={mapGeo.stop1X} y2="38" stroke="#eab308" strokeWidth="1" strokeDasharray="2 2" />
              <line x1={mapGeo.inspX} y1="4" x2={mapGeo.inspX} y2="38" stroke="#3b82f6" strokeWidth="1" strokeDasharray="2 2" />
              <line x1={pElevX} y1="2" x2={pElevX} y2="40" stroke="#ffffff" strokeWidth="1.2" opacity="0.85" />
              <circle cx={pElevX} cy={pElevY} r="3.1" fill="#4ade80" stroke="#0f172a" strokeWidth="1" />
              <text x="296" y="10" textAnchor="end" fontSize="6.5" fill="#94a3b8">
                +{mapGeo.maxY} m
              </text>
            </svg>
          </div>
        )}

        {showUnloadBtn && (
          <div className="route-action-bar">
            {snap.stopped ? (
              <button type="button" className="btn primary" onClick={onUnloadStop1}>
                📦 Lossa Stopp 1 nu ({route.stop1Label}) <kbd>U</kbd>
              </button>
            ) : (
              <span className="small">Stanna helt inne i Stopp 1-fickan för att lossa kundgodset!</span>
            )}
          </div>
        )}

        {snap.lastToast && <div className="route-toast">{snap.lastToast}</div>}
      </div>

      {snap.report && reportEcon && (
        <div className="route-report-backdrop" role="dialog" aria-modal="true" aria-label="Transportrapport">
          <div className="route-report-card">
            <div className="route-report-head">
              <div>
                <h3>
                  Transportrapport · {snap.report.routeName}
                  {snap.isNewBest && <span className="rr-newbest"> ★ NYTT BÄSTA</span>}
                </h3>
                <p className="small muted">{snap.report.summary}</p>
              </div>
              <div className={`route-stars ${snap.report.passed ? 'ok' : 'err'}`}>
                {snap.report.passed ? '★'.repeat(snap.report.stars) + '☆'.repeat(3 - snap.report.stars) : 'UNDERKÄND'}
              </div>
            </div>

            <div className="route-report-grid">
              <div className="rr-stat">
                <span>Körd sträcka & nyttolast</span>
                <strong>
                  {fmt1(snap.report.distance_km)} km · {fmt1(snap.report.avgPayloadTon)} t ({fmt1(reportEcon.tonKm)} tonkm)
                </strong>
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

            <div className="rr-econ-box">
              <div className="rr-econ-head">
                <strong>Åkeriekonomi (SEK)</strong>
                <span className={`rr-net ${reportEcon.netProfit_kr >= 0 ? 'ok' : 'err'}`}>
                  Netto: {fmtKr(reportEcon.netProfit_kr)}
                </span>
              </div>
              <div className="rr-econ-grid small">
                <span>Fraktintäkt: <b>+{fmt0(reportEcon.freightRevenue_kr)} kr</b></span>
                {reportEcon.ecoBonus_kr > 0 && (
                  <span className="ok">Eko-/viltbonus: <b>+{fmt0(reportEcon.ecoBonus_kr)} kr</b></span>
                )}
                <span>Drivmedel: <b>−{fmt0(reportEcon.fuelCost_kr)} kr</b></span>
                {reportEcon.overloadFee_kr > 0 && (
                  <span className="err">Överlastavgift (1972:435): <b>−{fmt0(reportEcon.overloadFee_kr)} kr</b></span>
                )}
                {reportEcon.fines_kr > 0 && (
                  <span className="err">Ordnings-/ATK-böter: <b>−{fmt0(reportEcon.fines_kr)} kr</b></span>
                )}
                {reportEcon.damageCost_kr > 0 && (
                  <span className="err">Skada / bromsservice: <b>−{fmt0(reportEcon.damageCost_kr)} kr</b></span>
                )}
                {snap.careerBalance_kr != null && (
                  <span>Nytt åkerisaldo: <b>{fmt0(snap.careerBalance_kr)} kr</b></span>
                )}
              </div>
              <div className="rr-econ-note">{reportEcon.disclaimer}</div>
            </div>

            {snap.newlyUnlockedBadges.length > 0 && (
              <div className="rr-badge-banner">
                🏅 Nytt certifikat upplåst:{' '}
                {snap.newlyUnlockedBadges
                  .map((id) => CAREER_BADGES.find((b) => b.id === id)?.title ?? id)
                  .join(', ')}
              </div>
            )}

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
              {onOpenCareer && (
                <button type="button" className="btn ghost" onClick={onOpenCareer}>
                  Körjournal & Åkeri
                </button>
              )}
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
