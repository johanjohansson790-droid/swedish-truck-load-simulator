/**
 * Modal för Frakttavla (6 kontrakt), Ruttväljare (4 svenska rutter med SVG-höjdprofil),
 * Flotta & Verkstad (däck-/bromsslitage, HVO100/Bio-LNG, utrustningsköp),
 * Åkeriekonomi & Certifikat (8 st + rykte) samt Körjournal.
 */
import { useMemo, useState } from 'react';
import {
  CAREER_BADGES,
  type CareerState,
} from '../../game/career';
import {
  canAcceptContract,
  generateContractBoard,
  type FreightContract,
} from '../../game/contracts';
import {
  allowedFuelBlendsForVehicle,
  FLEET_UPGRADES,
  FUEL_BLENDS,
  getVehicleMaintenance,
  WORKSHOP_SERVICES,
  type FleetUpgradeId,
  type FuelBlendId,
  type WorkshopServiceId,
} from '../../game/fleet';
import { getRouteById, ROUTE_LIST, type RouteDefinition, type RouteId } from '../../game/route';
import { ROAD } from '../../physics/road';
import { Overlay } from './GameMenus';

export type CareerTab = 'contracts' | 'routes' | 'fleet' | 'company' | 'logbook';

const fmt0 = (x: number) => Math.round(x).toLocaleString('sv-SE');
const fmt1 = (x: number) => x.toFixed(1).replace('.', ',');
const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

const FLEET_VEHICLES: readonly { id: string; label: string; desc: string }[] = [
  { id: 'CMO123', label: 'CMO123 · Volvo FM 6×2 (LNG)', desc: 'Skåpbil + öppningsbar vänstersida, stöder LNG / Bio-LNG' },
  { id: 'EAO533', label: 'EAO533 · Scania R520 6×2*4 (V8)', desc: 'Skåpbil med medstyrande stödaxel, stöder Diesel / HVO100' },
  { id: 'TYP6X4', label: 'TYP6X4 · Typdragbil 6×4 Tandem', desc: 'Antaget typfordon för semitrailer & 34,5 m HCT, Diesel / HVO100' },
];

const CAT_BADGE: Record<FreightContract['category'], string> = {
  distribution: '📦 Distribution',
  thermo: '❄ 2-zons Kyl/Frys',
  coil: '⚙ Stålcoil (8 §)',
  liquid: '💧 Vätska IBC',
  winter: '🏔 Vinterfrakt',
  forestry: '🌲 Skog & Grus',
  hct: '🚛 34,5 m HCT',
};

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
  const stroke =
    route.scenery === 'alpine_winter'
      ? '#93c5fd'
      : route.scenery === 'highway_coast'
        ? '#34d399'
        : route.scenery === 'gravel_forest'
          ? '#fbbf24'
          : '#38bdf8';
  return (
    <svg className="cm-elev-svg" viewBox="0 0 200 38" preserveAspectRatio="none" aria-hidden="true">
      <polygon points={area} fill={`${stroke}24`} />
      <polyline points={pts.join(' ')} fill="none" stroke={stroke} strokeWidth="1.8" />
    </svg>
  );
}

export function CareerModal({
  initialTab = 'contracts',
  selectedRouteId,
  routeEventsEnabled,
  career,
  activeContract,
  onSelectRoute,
  onToggleEvents,
  onStartRoute,
  onAcceptContract,
  onRefreshContracts,
  onWorkshopService,
  onBuyUpgrade,
  onChangeFuelBlend,
  onResetCareer,
  onClose,
}: {
  initialTab?: CareerTab;
  selectedRouteId: RouteId;
  routeEventsEnabled: boolean;
  career: CareerState;
  activeContract: FreightContract | null;
  onSelectRoute: (id: RouteId) => void;
  onToggleEvents: (enabled: boolean) => void;
  onStartRoute: (id: RouteId) => void;
  onAcceptContract: (contract: FreightContract) => void;
  onRefreshContracts: () => void;
  onWorkshopService: (vehicleId: string, serviceId: WorkshopServiceId) => void;
  onBuyUpgrade: (upgradeId: FleetUpgradeId) => void;
  onChangeFuelBlend: (vehicleId: string, blend: FuelBlendId) => void;
  onResetCareer: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<CareerTab>(initialTab);
  const [confirmReset, setConfirmReset] = useState(false);

  const contracts = useMemo(
    () => generateContractBoard(career.contractBoardSeed, career.reputation, career.ownedUpgrades),
    [career.contractBoardSeed, career.reputation, career.ownedUpgrades],
  );

  const avgFuel100 =
    career.totalDistance_km > 0.1
      ? ((career.totalFuel_l + career.totalLng_kg) / career.totalDistance_km) * 100
      : null;

  return (
    <Overlay title="Frakttavla, Rutter, Flotta & Åkeri" wide onClose={onClose}>
      <div className="cm-tabs" role="tablist" aria-label="Rutter och åkeri">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'contracts'}
          className={`btn ghost ${tab === 'contracts' ? 'sel' : ''}`}
          onClick={() => setTab('contracts')}
        >
          Frakttavla ({contracts.length})
        </button>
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
          aria-selected={tab === 'fleet'}
          className={`btn ghost ${tab === 'fleet' ? 'sel' : ''}`}
          onClick={() => setTab('fleet')}
        >
          Flotta & Verkstad
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'company'}
          className={`btn ghost ${tab === 'company' ? 'sel' : ''}`}
          onClick={() => setTab('company')}
        >
          Åkeri ({fmt0(career.balance_kr)} kr)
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

      {tab === 'contracts' && (
        <div className="cm-contracts">
          <div className="cm-dispatch-bar">
            <div className="small">
              <strong>Åkerisaldo:</strong> <span className="num ok">{fmt0(career.balance_kr)} kr</span> ·{' '}
              <strong>Rykte:</strong> <span className="num">{career.reputation} %</span> ·{' '}
              <strong>Slutförda kontrakt:</strong> <span className="num">{career.completedContracts}</span>
            </div>
            <button type="button" className="btn ghost small" onClick={onRefreshContracts}>
              ↻ Nya uppdrag
            </button>
          </div>
          {activeContract && (
            <div className="cm-active-contract small">
              <strong>Pågående kontrakt:</strong> {activeContract.title} ({activeContract.customer}) — lasta godset vid kajen och klicka <b>Kör rutt</b>!
            </div>
          )}
          <div className="cm-contract-grid">
            {contracts.map((c) => {
              const gate = canAcceptContract(c, career.reputation, career.ownedUpgrades);
              const rt = getRouteById(c.routeId);
              const isCurrent = activeContract?.id === c.id;
              const upgDef = c.requiredUpgrade ? FLEET_UPGRADES.find((u) => u.id === c.requiredUpgrade) : null;
              return (
                <div key={c.id} className={`cm-contract-card ${!gate.ok ? 'locked' : ''} ${isCurrent ? 'sel' : ''}`}>
                  <div className="cm-rc-head">
                    <div>
                      <div className="small muted">{c.customer}</div>
                      <strong>{c.title}</strong>
                    </div>
                    <span className="cm-scenery">{CAT_BADGE[c.category]}</span>
                  </div>
                  <p className="small muted">{c.description}</p>
                  <div className="cm-rc-meta small num">
                    <span>Rutt: <b>{rt.shortName}</b></span>
                    <span>Fordon: <b>{c.vehicleId}{c.hctPresetId ? ` + ${c.hctPresetId}` : c.trailerId ? ` + ${c.trailerId}` : ''}</b></span>
                    <span>Väglag: {ROAD[c.road].label}</span>
                    <span>ETA-mål: <b>{fmtTime(c.targetTime_s)}</b></span>
                    {c.maxPeakG != null && <span className="warn">Max kraft: ≤ {c.maxPeakG.toFixed(2).replace('.', ',')} g</span>}
                    {c.ecoPreferred && <span className="ok">Grön bonus: +{fmt0(c.greenBonus_kr)} kr</span>}
                  </div>
                  <div className="cm-rc-foot">
                    <div className="small num">
                      <span className="ok"><b>+{fmt0(c.contractBonus_kr)} kr</b> avtalsbonus</span>
                      <span className="muted"> · vite −{fmt0(c.latePenalty_kr)} kr</span>
                    </div>
                    {gate.ok ? (
                      <button
                        type="button"
                        className="btn primary small"
                        onClick={() => onAcceptContract(c)}
                      >
                        {isCurrent ? 'Lasta igen' : 'Acceptera & lasta'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn ghost small"
                        onClick={() => setTab('fleet')}
                        title={gate.reason ?? ''}
                      >
                        🔒 {upgDef ? upgDef.title.split(' ')[0] : `Rykte ${c.minReputation}%`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="small muted cm-disclaimer">
            Spelpremiss: frakttavlans arvoden, ETA-krav och viten styr åkeriets ekonomi. Fritt läge har alltid samtliga fordon och släp upplåsta.
          </p>
        </div>
      )}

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
                <strong>Dynamiska väghändelser</strong> (ATK-fartkameror, TMA-vägarbeten, LGF-traktor, tjälskott &amp; korsande älg)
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
                          : rt.scenery === 'gravel_forest'
                            ? '🪨 Grusled'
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
                      {rt.slowVehicles.length > 0 ? ` · ${rt.slowVehicles.length} LGF` : ''}
                      {rt.frostHeaves.length > 0 ? ` · ${rt.frostHeaves.length} tjälskott` : ''}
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

      {tab === 'fleet' && (
        <div className="cm-fleet">
          <div className="cm-dispatch-bar">
            <div className="small">
              <strong>Åkerikassa:</strong> <span className="num ok">{fmt0(career.balance_kr)} kr</span> — däckmönsterdjupet påverkar verklig vattenplaning (NASA TN D-2056) i ruttläget!
            </div>
          </div>

          <h4 className="cm-subhead">Fordonsskick, Drivmedel &amp; Verkstad</h4>
          <div className="cm-fleet-grid">
            {FLEET_VEHICLES.map((fv) => {
              const m = getVehicleMaintenance(career.fleet, fv.id);
              const blends = allowedFuelBlendsForVehicle(fv.id);
              const treadPct = Math.max(0, Math.min(100, ((m.treadDepth_mm - 1.2) / (11.0 - 1.2)) * 100));
              const treadWarn = m.treadDepth_mm < 3.0;
              const brakeWarn = m.brakePadHealth_pct < 35;
              return (
                <div key={fv.id} className="cm-fleet-card">
                  <div className="cm-rc-head">
                    <div>
                      <strong>{fv.label}</strong>
                      <div className="small muted">{fv.desc}</div>
                    </div>
                    <span className="cm-scenery num">{fmt1(m.odometer_km)} km</span>
                  </div>

                  <div className="cm-wear-bars num small">
                    <div className="cm-wear-row">
                      <span>
                        Däckmönster ({m.tyreSeason === 'winter_friction' ? '❄ Vinter' : '☀ Sommar'}):{' '}
                        <b className={treadWarn ? 'err' : 'ok'}>{fmt1(m.treadDepth_mm)} mm</b>
                      </span>
                      <div className="cm-bar"><i style={{ width: `${treadPct}%`, background: treadWarn ? '#f87171' : '#38bdf8' }} /></div>
                    </div>
                    <div className="cm-wear-row">
                      <span>
                        Bromsbelägg: <b className={brakeWarn ? 'err' : 'ok'}>{Math.round(m.brakePadHealth_pct)} %</b>
                      </span>
                      <div className="cm-bar"><i style={{ width: `${m.brakePadHealth_pct}%`, background: brakeWarn ? '#f87171' : '#4ade80' }} /></div>
                    </div>
                  </div>

                  <div className="cm-fuel-row">
                    <span className="small muted">Drivmedel:</span>
                    <div className="cm-fuel-pills">
                      {blends.map((bId) => {
                        const b = FUEL_BLENDS[bId];
                        return (
                          <button
                            key={bId}
                            type="button"
                            className={`btn ghost small ${m.fuelBlend === bId ? 'sel' : ''}`}
                            onClick={() => onChangeFuelBlend(fv.id, bId)}
                            title={b.note}
                          >
                            {b.isGreen ? '🌿 ' : ''}{b.shortLabel} ({fmt1(b.price_krPerUnit)} kr/{b.unitLabel})
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="cm-ws-btns">
                    {WORKSHOP_SERVICES.map((ws) => (
                      <button
                        key={ws.id}
                        type="button"
                        className="btn ghost small"
                        disabled={career.balance_kr < ws.cost_kr}
                        onClick={() => onWorkshopService(fv.id, ws.id)}
                        title={ws.description}
                      >
                        🔧 {ws.title.split(' (')[0]} ({fmt0(ws.cost_kr)} kr)
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          <h4 className="cm-subhead" style={{ marginTop: 14 }}>Utrustning &amp; Ekipage för Frakttavlan ({career.ownedUpgrades.length} / {FLEET_UPGRADES.length})</h4>
          <div className="cm-badge-grid">
            {FLEET_UPGRADES.map((u) => {
              const owned = career.ownedUpgrades.includes(u.id);
              return (
                <div key={u.id} className={`cm-badge-card ${owned ? 'unlocked' : ''}`}>
                  <div className="cm-rc-head">
                    <strong>{owned ? '✓ ' : ''}{u.title}</strong>
                    <span className="small num">{owned ? 'Ägd' : `${fmt0(u.cost_kr)} kr`}</span>
                  </div>
                  <div className="small muted" style={{ margin: '4px 0 8px' }}>{u.description}</div>
                  {!owned && (
                    <button
                      type="button"
                      className="btn primary small"
                      disabled={career.balance_kr < u.cost_kr}
                      onClick={() => onBuyUpgrade(u.id)}
                    >
                      Köp ({fmt0(u.cost_kr)} kr)
                    </button>
                  )}
                </div>
              );
            })}
          </div>
          <p className="small muted cm-disclaimer">
            Spelpremiss: verkstadspriser, däckslitage och förnybara bränsletaxor gäller i åkeriläget och ändrar aldrig verifierade fordonsregisterdata (CMO123/EAO533).
          </p>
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
              <span>Åkerirykte &amp; Kontrakt</span>
              <strong>{career.reputation} % · {career.completedContracts} kontrakt</strong>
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
              <span>Körd sträcka &amp; tonkm</span>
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
              Ingen slutförd körning ännu. Välj ett kontrakt på Frakttavlan eller en rutt och stanna i målfickan (Stopp 2) för att spara din första post!
            </p>
          ) : (
            <div className="cm-table-wrap">
              <table className="cm-table num">
                <thead>
                  <tr>
                    <th>Rutt / Kontrakt</th>
                    <th>Fordon</th>
                    <th>Last</th>
                    <th>Tid</th>
                    <th>Eco</th>
                    <th>Förbr.</th>
                    <th>Betyg</th>
                    <th>Netto</th>
                  </tr>
                </thead>
                <tbody>
                  {career.logbook.map((e) => (
                    <tr key={e.id}>
                      <td>
                        {e.routeName}
                        {e.contractTitle ? <div className="small muted">{e.contractTitle}</div> : null}
                      </td>
                      <td>
                        {e.vehicleLabel}
                        {e.fuelBlend ? ` (${FUEL_BLENDS[e.fuelBlend].shortLabel})` : ''}
                      </td>
                      <td>{fmt1(e.avgPayloadTon)} t</td>
                      <td>{fmtTime(e.elapsed_s)}</td>
                      <td>{e.ecoScore != null ? `${e.ecoScore}/100` : '–'}</td>
                      <td>
                        {fmt1(e.fuelPer100km)} {e.fuelKind === 'lng' ? 'kg' : 'l'}/100
                      </td>
                      <td>
                        {e.passed ? (
                          <span className="cm-stars">{'★'.repeat(e.stars)}{'☆'.repeat(3 - e.stars)}</span>
                        ) : (
                          <span className="err">Ej godk.</span>
                        )}
                      </td>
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
              <button type="button" className="btn ghost small" onClick={() => setConfirmReset(true)}>
                Nollställ åkeri &amp; körjournal
              </button>
            ) : (
              <>
                <span className="small err">Säker? Återställer saldo (150 000 kr), flotta, rykte och körjournal.</span>
                <button
                  type="button"
                  className="btn small"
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
              </>
            )}
          </div>
        </div>
      )}
    </Overlay>
  );
}
