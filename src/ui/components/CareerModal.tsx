/**
 * Modal för Ruttväljare (3 svenska rutter med SVG-höjdprofil), Åkeriekonomi, Certifikat & Körjournal.
 */
import { useState } from 'react';
import {
  CAREER_BADGES,
  type CareerState,
} from '../../game/career';
import { ROUTE_LIST, type RouteDefinition, type RouteId } from '../../game/route';
import { ROAD } from '../../physics/road';
import { Overlay } from './GameMenus';

type CareerTab = 'routes' | 'company' | 'logbook';

const fmt0 = (x: number) => Math.round(x).toLocaleString('sv-SE');
const fmt1 = (x: number) => x.toFixed(1).replace('.', ',');
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function RouteElevPreview({ route }: { route: RouteDefinition }) {
  const samples = route.samples;
  const step = Math.max(1, Math.floor(samples.length / 64));
  let maxY = 5;
  for (let i = 0; i < samples.length; i += step) {
    if (samples[i]!.y > maxY) maxY = samples[i]!.y;
  }
  const pts: string[] = [];
  for (let i = 0; i < samples.length; i += step) {
    const sp = samples[i]!;
    const x = 2 + (sp.s / Math.max(1, route.totalLength_m)) * 196;
    const y = 34 - (sp.y / maxY) * 26;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const area = `2,36 ${pts.join(' ')} 198,36`;
  const stroke = route.scenery === 'alpine_winter' ? '#93c5fd' : route.scenery === 'highway_coast' ? '#34d399' : '#38bdf8';
  return (
    <svg className="cm-elev-svg" viewBox="0 0 200 38" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={area} fill={`${stroke}24`} />
      <polyline points={pts.join(' ')} fill="none" stroke={stroke} strokeWidth="1.8" />
    </svg>
  );
}

export function CareerModal({
  initialTab = 'routes',
  selectedRouteId,
  routeEventsEnabled,
  career,
  onSelectRoute,
  onToggleEvents,
  onStartRoute,
  onResetCareer,
  onClose,
}: {
  initialTab?: CareerTab;
  selectedRouteId: RouteId;
  routeEventsEnabled: boolean;
  career: CareerState;
  onSelectRoute: (id: RouteId) => void;
  onToggleEvents: (enabled: boolean) => void;
  onStartRoute: (id: RouteId) => void;
  onResetCareer: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<CareerTab>(initialTab);
  const [confirmReset, setConfirmReset] = useState(false);

  const avgFuel100 =
    career.totalDistance_km > 0.1
      ? ((career.totalFuel_l + career.totalLng_kg) / career.totalDistance_km) * 100
      : null;

  return (
    <Overlay title="Rutter, Åkeri & Körjournal" wide onClose={onClose}>
      <div className="cm-tabs" role="tablist" aria-label="Rutter och åkeri">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'routes'}
          className={`btn ghost ${tab === 'routes' ? 'sel' : ''}`}
          onClick={() => setTab('routes')}
        >
          Svenska rutter ({ROUTE_LIST.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'company'}
          className={`btn ghost ${tab === 'company' ? 'sel' : ''}`}
          onClick={() => setTab('company')}
        >
          Åkeri & Certifikat ({fmt0(career.balance_kr)} kr)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'logbook'}
          className={`btn ghost ${tab === 'logbook' ? 'sel' : ''}`}
          onClick={() => setTab('logbook')}
        >
          Körjournal ({career.logbook.length})
        </button>
      </div>

      {tab === 'routes' && (
        <div className="cm-routes">
          <div className="cm-events-bar">
            <label className="cm-check">
              <input
                type="checkbox"
                checked={routeEventsEnabled}
                onChange={(e) => onToggleEvents(e.target.checked)}
              />
              <span>
                <strong>Dynamiska väghändelser</strong> (ATK-fartkameror, TMA-vägarbeten & korsande älg)
              </span>
            </label>
          </div>
          <div className="cm-route-grid">
            {ROUTE_LIST.map((rt) => {
              const best = career.routeBests[rt.id];
              const isSel = selectedRouteId === rt.id;
              return (
                <div
                  key={rt.id}
                  className={`cm-route-card ${isSel ? 'sel' : ''}`}
                  onClick={() => onSelectRoute(rt.id)}
                >
                  <div className="cm-rc-head">
                    <strong>{rt.name}</strong>
                    <span className={`cm-scenery ${rt.scenery}`}>
                      {rt.scenery === 'alpine_winter'
                        ? '❄ Vinter'
                        : rt.scenery === 'highway_coast'
                          ? '🌉 E4 HCT'
                          : '🌲 Landsväg'}
                    </span>
                  </div>
                  <p className="small muted">{rt.description}</p>
                  <RouteElevPreview route={rt} />
                  <div className="cm-rc-meta small">
                    <span>Max lutning: +{fmt1(rt.maxClimbPct)} / {fmt1(rt.maxDescentPct)} %</span>
                    <span>Väglag: {ROAD[rt.defaultRoad].label}</span>
                    <span>
                      Händelser: {rt.speedCameras.length} ATK · {rt.roadworks.length} TMA · {rt.wildlifeZones.length} vilt
                    </span>
                  </div>
                  <div className="small muted">{rt.recommendedVehicleHint}</div>
                  <div className="cm-rc-foot">
                    <div className="small num">
                      {best && best.completions > 0 ? (
                        <>
                          <span className="cm-stars">{'★'.repeat(best.bestStars)}{'☆'.repeat(3 - best.bestStars)}</span>{' '}
                          · Bästa netto {fmt0(best.bestNetProfit_kr)} kr
                        </>
                      ) : (
                        <span className="muted">Ej slutförd ännu</span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="btn primary small"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectRoute(rt.id);
                        onStartRoute(rt.id);
                      }}
                    >
                      Kör denna rutt
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'company' && (
        <div className="cm-company">
          <div className="cm-kpi-grid num">
            <div className="cm-kpi">
              <span>Åkerisaldo</span>
              <strong className={career.balance_kr >= 0 ? 'ok' : 'err'}>{fmt0(career.balance_kr)} kr</strong>
            </div>
            <div className="cm-kpi">
              <span>Ackumulerat netto</span>
              <strong className={career.totalNetProfit_kr >= 0 ? 'ok' : 'err'}>
                {career.totalNetProfit_kr >= 0 ? '+' : '−'}{fmt0(Math.abs(career.totalNetProfit_kr))} kr
              </strong>
            </div>
            <div className="cm-kpi">
              <span>Godkända körningar</span>
              <strong>{career.passedRuns} / {career.totalRuns}</strong>
            </div>
            <div className="cm-kpi">
              <span>Körd sträcka & tonkm</span>
              <strong>{fmt1(career.totalDistance_km)} km · {fmt1(career.totalTonKm)} tonkm</strong>
            </div>
            <div className="cm-kpi">
              <span>Snittförbrukning / CO₂</span>
              <strong>
                {avgFuel100 != null ? `${fmt1(avgFuel100)} /100 km` : '–'} · {fmt1(career.totalCo2_kg)} kg CO₂
              </strong>
            </div>
            <div className="cm-kpi">
              <span>Skadefri svit</span>
              <strong>{career.cleanStreak} (bäst {career.bestCleanStreak})</strong>
            </div>
          </div>

          <h4 className="cm-subhead">Förarcertifikat ({career.badges.length} / {CAREER_BADGES.length})</h4>
          <div className="cm-badge-grid">
            {CAREER_BADGES.map((b) => {
              const unlocked = career.badges.includes(b.id);
              return (
                <div key={b.id} className={`cm-badge-card ${unlocked ? 'unlocked' : ''}`}>
                  <div className="cm-bc-title">
                    <span>{unlocked ? '🏅' : '🔒'}</span>
                    <strong>{b.title}</strong>
                  </div>
                  <div className="small muted">{b.description}</div>
                </div>
              );
            })}
          </div>
          <p className="small muted cm-disclaimer">
            Spelpremiss: frakttaxor, drivmedelspriser och skadeschabloner i åkeriekonomin är schablonvärden.
            Överlastavgifter vid Polisens flygande kontroll beräknas alltid enligt lag (1972:435) 2–5 §§.
          </p>
        </div>
      )}

      {tab === 'logbook' && (
        <div className="cm-logbook">
          {career.logbook.length === 0 ? (
            <p className="small muted">
              Ingen slutförd körning ännu. Välj en rutt och stanna i målfickan (Stopp 2) för att spara din första post i körjournalen!
            </p>
          ) : (
            <div className="cm-table-wrap">
              <table className="cm-table num">
                <thead>
                  <tr>
                    <th>Rutt</th>
                    <th>Fordon</th>
                    <th>Last</th>
                    <th>Tid</th>
                    <th>Förbr.</th>
                    <th>Betyg</th>
                    <th>Netto</th>
                  </tr>
                </thead>
                <tbody>
                  {career.logbook.map((e) => (
                    <tr key={e.id}>
                      <td>{e.routeName}</td>
                      <td>{e.vehicleLabel}</td>
                      <td>{fmt1(e.avgPayloadTon)} t</td>
                      <td>{fmtTime(e.elapsed_s)}</td>
                      <td>
                        {fmt1(e.fuelPer100km)} {e.fuelKind === 'lng' ? 'kg' : 'l'}/100
                      </td>
                      <td>{e.passed ? '★'.repeat(e.stars) : '✕'}</td>
                      <td className={e.netProfit_kr >= 0 ? 'ok' : 'err'}>
                        {e.netProfit_kr >= 0 ? '+' : '−'}{fmt0(Math.abs(e.netProfit_kr))} kr
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="cm-log-actions">
            {!confirmReset ? (
              <button
                type="button"
                className="btn ghost small"
                disabled={career.totalRuns === 0 && career.balance_kr === 150_000}
                onClick={() => setConfirmReset(true)}
              >
                Nollställ åkeri & körjournal
              </button>
            ) : (
              <div className="row">
                <span className="small">Säker på att du vill nollställa saldo, certifikat och journal?</span>
                <button
                  type="button"
                  className="btn danger small"
                  onClick={() => {
                    onResetCareer();
                    setConfirmReset(false);
                  }}
                >
                  Ja, nollställ
                </button>
                <button type="button" className="btn ghost small" onClick={() => setConfirmReset(false)}>
                  Avbryt
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </Overlay>
  );
}
