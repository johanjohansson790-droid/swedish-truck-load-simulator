/**
 * Navigations- och händelse-HUD för ruttläget (4 svenska rutter + väghändelser + AI-trafik + aktivt kontrakt).
 *
 * Innehåller integrerad hopfällbar SVG-minikarta & höjdprofil inne i .route-hud (0 px överlapp
 * mot <header>, .test-hud, .pt-hud eller backspeglar vid 1280 × 800), live ETA/G-vakt,
 * kompakt Stopp 1 axeltrycks-diff & Polisens vågsedel-banner samt Transportrapport 3.0
 * med 3-kanals SVG-färdskrivare, Eco-Coach (0–100) och komplett SEK-fraktekonomi.
 */
import { useMemo, useState } from 'react';
import {
  CAREER_BADGES,
  computeRouteEconomics,
  type CareerBadgeId,
  type RouteEconomics,
} from '../../game/career';
import type { ContractCompletionResult } from '../../game/contracts';
import {
  getRouteById,
  routeWorldPoint,
  type FlyingInspectionResult,
  type RouteId,
  type RouteReport,
  type Stop1AxleSnapshot,
} from '../../game/route';
import type { EcoCoachReport } from '../../game/telemetry';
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
  /** Aktivt kontrakt: ETA-nedräkning & ev. G-gräns (v2.3.0) */
  contractTitle?: string | null;
  contractEtaRemaining_s?: number | null;
  contractMaxPeakG?: number | null;
  livePeakG?: number;
  /** Tillfällig Stopp 1 axeltrycks-diff (visas i ~8 s efter [U]) */
  stop1Diff?: { before: Stop1AxleSnapshot[]; after: Stop1AxleSnapshot[]; unloadedKg: number } | null;
  /** Tillfällig Polisens vågsedel-banner (visas i ~9 s efter kontrollplats) */
  policeSlipVisible?: boolean;
  report: RouteReport | null;
  economics: RouteEconomics | null;
  contractEval?: ContractCompletionResult | null;
  ecoCoach?: EcoCoachReport | null;
  wearSummary?: { tyreWear_mm: number; brakeWear_pct: number } | null;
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
const fmtClock = (sec: number) => {
  const neg = sec < 0;
  const a = Math.abs(Math.round(sec));
  return `${neg ? '−' : ''}${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`;
};

type TachoChannel = 'speed' | 'brake' | 'gforce';

function TachographChart({
  eco,
  totalLength_m,
  report,
}: {
  eco: EcoCoachReport;
  totalLength_m: number;
  report: RouteReport;
}) {
  const [ch, setCh] = useState<TachoChannel>('speed');
  const samples = eco.samples;
  const maxS = Math.max(100, totalLength_m);
  const toX = (s: number) => 28 + (Math.max(0, Math.min(maxS, s)) / maxS) * 444;

  const { primaryPts, secondaryPts, yMaxLabel, yMidLabel, primaryColor, secondaryLabel } = useMemo(() => {
    const mapX = (s: number) => 28 + (Math.max(0, Math.min(maxS, s)) / maxS) * 444;
    if (ch === 'speed') {
      const p1 = samples.map((p) => `${mapX(p.s).toFixed(1)},${(74 - Math.min(1, p.speed_kmh / 100) * 64).toFixed(1)}`).join(' ');
      const p2 = samples.map((p) => `${mapX(p.s).toFixed(1)},${(74 - Math.min(1, p.speedLimit_kmh / 100) * 64).toFixed(1)}`).join(' ');
      return {
        primaryPts: p1,
        secondaryPts: p2,
        yMaxLabel: '100 km/h',
        yMidLabel: '50',
        primaryColor: '#38bdf8',
        secondaryLabel: 'Streckad: hastighetsgräns',
      };
    }
    if (ch === 'brake') {
      const maxT = Math.max(400, report.peakBrakeTemp_C + 40);
      const p1 = samples.map((p) => `${mapX(p.s).toFixed(1)},${(74 - Math.min(1, p.brakeTemp_C / maxT) * 64).toFixed(1)}`).join(' ');
      const p2 = samples.map((p) => `${mapX(p.s).toFixed(1)},${(p.vebActive ? 16 : 72).toFixed(1)}`).join(' ');
      return {
        primaryPts: p1,
        secondaryPts: p2,
        yMaxLabel: `${Math.round(maxT)} °C`,
        yMidLabel: `${Math.round(maxT / 2)}`,
        primaryColor: '#f97316',
        secondaryLabel: 'Grön linje: VEB+ aktiv',
      };
    }
    const maxG = Math.max(0.6, eco.peakCombinedG + 0.1);
    const p1 = samples.map((p) => `${mapX(p.s).toFixed(1)},${(74 - Math.min(1, p.combinedG / maxG) * 64).toFixed(1)}`).join(' ');
    const p2 = samples.map((p) => `${mapX(p.s).toFixed(1)},${(42 - Math.max(-1, Math.min(1, p.gradePct / 10)) * 26).toFixed(1)}`).join(' ');
    return {
      primaryPts: p1,
      secondaryPts: p2,
      yMaxLabel: `${maxG.toFixed(2).replace('.', ',')} g`,
      yMidLabel: '0,3 g',
      primaryColor: '#a855f7',
      secondaryLabel: 'Streckad: backlutning (±10 %)',
    };
  }, [ch, samples, maxS, report.peakBrakeTemp_C, eco.peakCombinedG]);

  return (
    <div className="rr-tacho-box">
      <div className="rr-tacho-head">
        <strong>Digital färdskrivare ({samples.length} mätpunkter)</strong>
        <div className="rr-tacho-tabs">
          <button type="button" className={`btn ghost small ${ch === 'speed' ? 'sel' : ''}`} onClick={() => setCh('speed')}>
            Fart vs gräns
          </button>
          <button type="button" className={`btn ghost small ${ch === 'brake' ? 'sel' : ''}`} onClick={() => setCh('brake')}>
            Bromstemp &amp; VEB+
          </button>
          <button type="button" className={`btn ghost small ${ch === 'gforce' ? 'sel' : ''}`} onClick={() => setCh('gforce')}>
            G-kraft &amp; Backe
          </button>
        </div>
      </div>
      <svg className="rr-tacho-svg" viewBox="0 0 480 86" preserveAspectRatio="none" aria-label="Färdskrivargraf">
        <line x1="28" y1="10" x2="472" y2="10" stroke="rgba(148,163,184,0.18)" strokeWidth="1" />
        <line x1="28" y1="42" x2="472" y2="42" stroke="rgba(148,163,184,0.18)" strokeWidth="1" strokeDasharray="3 3" />
        <line x1="28" y1="74" x2="472" y2="74" stroke="rgba(148,163,184,0.28)" strokeWidth="1" />
        {samples.length >= 2 && (
          <>
            <polyline
              points={secondaryPts}
              fill="none"
              stroke={ch === 'brake' ? 'rgba(74,222,128,0.55)' : 'rgba(226,232,240,0.45)'}
              strokeWidth="1.2"
              strokeDasharray={ch === 'brake' ? undefined : '4 3'}
            />
            <polyline points={primaryPts} fill="none" stroke={primaryColor} strokeWidth="2.0" />
          </>
        )}
        {report.violations.map((v, i) => (
          <line key={i} x1={toX(v.s)} y1="10" x2={toX(v.s)} y2="74" stroke="#f87171" strokeWidth="1.2" opacity="0.8" />
        ))}
        <text x="2" y="13" fontSize="7.5" fill="#94a3b8">{yMaxLabel}</text>
        <text x="2" y="45" fontSize="7.5" fill="#94a3b8">{yMidLabel}</text>
        <text x="28" y="84" fontSize="7.5" fill="#94a3b8">0 km</text>
        <text x="472" y="84" textAnchor="end" fontSize="7.5" fill="#94a3b8">{fmt1(maxS / 1000)} km · {secondaryLabel}</text>
      </svg>
    </div>
  );
}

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
    const gravelBoxes = route.gravelSpans.map((gs) => ({
      x0: toElev(gs.sStart, 0)[0],
      w: Math.max(2, toElev(gs.sEnd, 0)[0] - toElev(gs.sStart, 0)[0]),
    }));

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
      gravelBoxes,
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
            {snap.contractEtaRemaining_s != null && (
              <span
                className={`route-pill num ${snap.contractEtaRemaining_s < 0 ? 'err' : snap.contractEtaRemaining_s < 45 ? 'warn' : 'ok'}`}
                title={snap.contractTitle ?? 'Aktivt kontrakt · ETA'}
              >
                ⏱ ETA {fmtClock(snap.contractEtaRemaining_s)}
              </span>
            )}
            {snap.contractMaxPeakG != null && (
              <span
                className={`route-pill num ${(snap.livePeakG ?? 0) > snap.contractMaxPeakG ? 'err' : ''}`}
                title="Bräckligt gods · max tillåten toppkraft"
              >
                G {(snap.livePeakG ?? 0).toFixed(2).replace('.', ',')}/{snap.contractMaxPeakG.toFixed(2).replace('.', ',')}
              </span>
            )}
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
              {mapGeo.gravelBoxes.map((gb, i) => (
                <rect key={`gr-${i}`} x={gb.x0} y="34" width={gb.w} height="5" fill="rgba(217,119,6,0.45)" />
              ))}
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

        {snap.stop1Diff && (
          <div className="route-live-slip num">
            <strong>📦 Stopp 1 lossat (−{fmt0(snap.stop1Diff.unloadedKg)} kg):</strong>{' '}
            {snap.stop1Diff.after.map((ax) => {
              const b = snap.stop1Diff!.before.find((x) => x.id === ax.id);
              const d = b ? ax.load_kg - b.load_kg : 0;
              return (
                <span key={ax.id} className="rls-item">
                  {ax.id}: {b ? `${fmt0(b.load_kg)} → ` : ''}<b>{fmt0(ax.load_kg)} kg</b>{' '}
                  <em className={d > 150 ? 'warn' : 'ok'}>({d >= 0 ? '+' : '−'}{fmt0(Math.abs(d))})</em>
                </span>
              );
            })}
          </div>
        )}

        {snap.policeSlipVisible && snap.inspectionResult && (
          <div className={`route-live-slip num ${snap.inspectionResult.passed ? 'ok' : snap.inspectionResult.verdict === 'indeterminate' ? 'warn' : 'err'}`}>
            <strong>
              🚓 Polisens vågsedel (
              {snap.inspectionResult.passed
                ? 'GODKÄND ✓'
                : snap.inspectionResult.verdict === 'indeterminate'
                  ? 'KAN INTE FASTSTÄLLAS'
                  : 'UNDERKÄND ✕'}
              ):
            </strong>{' '}
            {snap.inspectionResult.axleReadings?.map((ax) => (
              <span key={ax.id} className={`rls-item ${ax.over ? 'err' : ''}`}>
                {ax.id} <b>{fmt1(ax.load_kg / 1000)} t</b>
                {ax.limit_kg ? `/${fmt1(ax.limit_kg / 1000)}` : ''}
              </span>
            ))}
            {snap.inspectionResult.gross_kg != null && (
              <span className="rls-item">Brutto <b>{fmt1(snap.inspectionResult.gross_kg / 1000)} t</b></span>
            )}
            {snap.inspectionResult.treadDepth_mm != null && (
              <span className={`rls-item ${snap.inspectionResult.treadOk === false ? 'err' : ''}`}>
                Däck <b>{fmt1(snap.inspectionResult.treadDepth_mm)} mm</b>
              </span>
            )}
            {snap.inspectionResult.overloadFee_kr > 0 && (
              <span className="rls-item err">Avgift <b>{fmt0(snap.inspectionResult.overloadFee_kr)} kr</b></span>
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
                {snap.report.passed
                  ? '★'.repeat(snap.report.stars) + '☆'.repeat(3 - snap.report.stars)
                  : snap.report.inspection?.verdict === 'indeterminate'
                    ? 'EJ FASTSTÄLLD'
                    : 'UNDERKÄND'}
              </div>
            </div>

            <div className="route-report-grid">
              <div className="rr-stat">
                <span>Körd sträcka &amp; nyttolast</span>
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
                <strong title={snap.report.co2Note}>{fmt1(reportEcon.effectiveCo2_kg)} kg</strong>
              </div>
              <div className="rr-stat">
                <span>Max bromstemp / G-kraft</span>
                <strong>
                  {snap.report.peakBrakeTemp_C} °C · {(snap.report.peakCombinedG ?? 0).toFixed(2).replace('.', ',')} g
                </strong>
              </div>
              <div className="rr-stat">
                <span>Max krängningskvot</span>
                <strong>{Math.round(snap.report.peakRollRatio * 100)} %</strong>
              </div>
            </div>

            {snap.ecoCoach && (
              <div className="rr-eco-box">
                <div className="rr-econ-head">
                  <strong>Eco- &amp; Säkerhetscoach</strong>
                  <span className={`rr-net ${snap.ecoCoach.ecoScore >= 72 ? 'ok' : 'err'}`}>
                    {snap.ecoCoach.ecoScore} / 100 · {snap.ecoCoach.gradeLabel}
                  </span>
                </div>
                <div className="rr-eco-bars small num">
                  <div>
                    <span>Hastighet ({snap.ecoCoach.speedDiscipline}/25)</span>
                    <div className="cm-bar"><i style={{ width: `${snap.ecoCoach.speedDiscipline * 4}%`, background: '#38bdf8' }} /></div>
                  </div>
                  <div>
                    <span>VEB+/Backe ({snap.ecoCoach.downhillTechnique}/25)</span>
                    <div className="cm-bar"><i style={{ width: `${snap.ecoCoach.downhillTechnique * 4}%`, background: '#4ade80' }} /></div>
                  </div>
                  <div>
                    <span>Grönt fält ({snap.ecoCoach.greenZoneDrivetrain}/25)</span>
                    <div className="cm-bar"><i style={{ width: `${snap.ecoCoach.greenZoneDrivetrain * 4}%`, background: '#34d399' }} /></div>
                  </div>
                  <div>
                    <span>Lastskonsam ({snap.ecoCoach.cargoSmoothness}/25)</span>
                    <div className="cm-bar"><i style={{ width: `${snap.ecoCoach.cargoSmoothness * 4}%`, background: '#a855f7' }} /></div>
                  </div>
                </div>
                {snap.ecoCoach.tips.length > 0 && (
                  <ul className="rr-eco-tips small">
                    {snap.ecoCoach.tips.map((tip, idx) => (
                      <li key={idx}>{tip}</li>
                    ))}
                  </ul>
                )}
                {snap.ecoCoach.samples.length >= 2 && (
                  <TachographChart eco={snap.ecoCoach} totalLength_m={snap.totalLength_m} report={snap.report} />
                )}
              </div>
            )}

            {snap.contractEval && (
              <div className={`rr-contract-box ${snap.contractEval.netAdjustment_kr >= 0 ? 'ok' : 'err'}`}>
                <div className="rr-econ-head">
                  <strong>Kontrakt: {snap.contractEval.contractTitle}</strong>
                  <span className={`rr-net ${snap.contractEval.netAdjustment_kr >= 0 ? 'ok' : 'err'}`}>
                    {fmtKr(snap.contractEval.netAdjustment_kr)} · Rykte {snap.contractEval.reputationDelta >= 0 ? '+' : ''}{snap.contractEval.reputationDelta} %
                  </span>
                </div>
                <ul className="small" style={{ margin: '4px 0 0', paddingLeft: 16 }}>
                  {snap.contractEval.notes.map((n, i) => (
                    <li key={i}>{n}</li>
                  ))}
                </ul>
              </div>
            )}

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
                {reportEcon.contractAdjustment_kr !== 0 && (
                  <span className={reportEcon.contractAdjustment_kr > 0 ? 'ok' : 'err'}>
                    Kontrakt: <b>{fmtKr(reportEcon.contractAdjustment_kr)}</b>
                  </span>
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
                {snap.wearSummary && (
                  <span className="muted">
                    Slitage: däck −{snap.wearSummary.tyreWear_mm.toFixed(2).replace('.', ',')} mm · bromsar −{fmt1(snap.wearSummary.brakeWear_pct)} %
                  </span>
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
                  Frakttavla &amp; Åkeri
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
