/**
 * Övre verktygsraden (TopBar) för lastkajen och provkörningsläget.
 * Innehåller fordons- och ekipage-/HCT-väljare, enhetsflikar, boggilyft, ångra/gör om,
 * Verktyg/Arkiv-menyer, väglag/dygnsläge, ljud och helskärm.
 */
import type { RefObject } from 'react';
import { defaultScenarioFor, makePallet, type RoadClass, type Scenario } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import { openSides } from '../../game/access';
import type { CareerState } from '../../game/career';
import type { Mission } from '../../game/missions';
import { getRouteById, ROUTE_LIST, type RouteId } from '../../game/route';
import type { TestDriveSpec } from '../../game/testDriveBuilder';
import type { ForkliftKind } from '../../physics/forklift';
import { HCT_PRESETS, type HctPresetId } from '../../physics/multiArticulation';
import type { RoadSurface } from '../../physics/road';
import { TRAILER_PRESETS } from '../../physics/trailer';
import { downloadJson } from '../../state/store';
import { LOADABLE_TRAILERS, type EkipageAnalysis, type HctCombinationAnalysis, type LoadableTrailerId } from '../../trailerUnit';
import type { CustomSemiProfile } from '../../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../../vehicles/trailerBuilder';
import type { VehicleProfile } from '../../vehicles/types';
import type { CareerTab } from './CareerModal';
import { Icon } from './Icon';
import { MenuButton, type MenuItem } from './MenuButton';
import type { DepartPlan, TimeOfDay } from '../three/Scene3D';

export type AccessMode = 'rear' | 'rearSide' | 'free';

export interface TopBarProps {
  version: string;
  mission: Mission | null;
  missionIndex: number;
  inMission: boolean;
  ended: boolean;
  liftLocked: boolean;
  testDrive: TestDriveSpec | null;
  depart: DepartPlan | null;
  forkliftMode: 'off' | ForkliftKind;
  vehicle: VehicleProfile;
  vehicles: VehicleProfile[];
  customTrailers?: readonly CustomTrailerProfile[];
  customSemis?: readonly CustomSemiProfile[];
  scenario: Scenario;
  accessMode: AccessMode;
  setAccessMode: (mode: AccessMode) => void;
  effUnit: string;
  ekipage: EkipageAnalysis | null;
  hctAnalysis: HctCombinationAnalysis | null;
  liftable: VehicleProfile['axles'];
  powertrainLabModified: boolean;
  chassisLabModified: boolean;
  canUndo: boolean;
  canRedo: boolean;
  selectedRouteId: RouteId;
  career: CareerState;
  saved: Scenario[];
  road: RoadSurface;
  timeOfDay: TimeOfDay;
  muted: boolean;
  fileRef: RefObject<HTMLInputElement>;
  onOpenMenu: (menu: 'start' | 'opt' | 'order' | 'veh' | 'info' | 'career') => void;
  onOpenTrailerProfiles?: () => void;
  onOpenSemiProfiles?: () => void;
  onOpenCareer: (tab: CareerTab) => void;
  onLoadScenario: (scenario: Scenario) => void;
  onSetRoadClass: (roadClass: RoadClass) => void;
  onSetHctPreset: (
    presetId: HctPresetId,
    unitItems: Record<string, CargoItem[]>,
    customSemiIds?: Record<string, string> | null,
  ) => void;
  onSetTrailer: (trailerId: LoadableTrailerId | null, customTrailerId?: string | null) => void;
  onSelectUnit: (unit: string) => void;
  onToggleLift: (axleId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onSetForkliftMode: (mode: 'off' | ForkliftKind) => void;
  onOpenPrint: () => void;
  onStartTestDrive: () => void;
  onStartRouteDrive: (routeId?: RouteId) => void;
  onLaunchYardDrive: () => void;
  onSelectRouteId: (id: RouteId) => void;
  onWeighFree: () => void;
  onBrakeTestRun: () => void;
  onCurveTestRun: () => void;
  onOpenSaveDialog: () => void;
  onCopyReport: () => void;
  onExportReportTxt: () => void;
  onDeleteSaved: (s: Scenario) => void;
  onEndTestDrive: () => void;
  onCycleRoad: () => void;
  onCycleTimeOfDay: () => void;
  onToggleMuted: () => void;
  onToggleFullscreen: () => void;
  onImportScenarioFile: (file: File) => void;
  setNotice: (text: string | null, kind?: 'info' | 'ok' | 'warn' | 'error') => void;
}

export function TopBar(p: TopBarProps) {
  const {
    version,
    mission,
    missionIndex,
    inMission,
    ended,
    liftLocked,
    testDrive,
    depart,
    forkliftMode,
    vehicle,
    vehicles,
    scenario,
    accessMode,
    setAccessMode,
    effUnit,
    ekipage,
    hctAnalysis,
    liftable,
    powertrainLabModified,
    chassisLabModified,
    canUndo,
    canRedo,
    selectedRouteId,
    career,
    saved,
    road,
    timeOfDay,
    muted,
    fileRef,
  } = p;

  return (
    <header className={testDrive ? 'topbar topbar-drive' : 'topbar'}>
      <button className="brand" onClick={() => p.onOpenMenu('start')} title="Meny (Esc)">
        <Icon name="truck" size={20} />
        Lastsimulator<small>v{version}</small>
      </button>
      {mission ? (
        <span className="chip mode" title={`Uppdrag ${missionIndex + 1}: ${mission.title}`}>
          {testDrive ? `Provkör · #${missionIndex + 1} ${mission.title}` : `Uppdrag ${missionIndex + 1}: ${mission.title}`}
        </span>
      ) : (
        <span className="chip mode free">{testDrive ? 'Provkör · Fritt läge' : 'Fritt läge'}</span>
      )}
      {!testDrive && (
        <>
          <div className="tb-group">
            {inMission ? (
              <>
                <span className="small muted tb-info">
                  {vehicle.registration} · {vehicle.make} {vehicle.model} · {scenario.roadClass}
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => p.onOpenMenu('veh')}
                  title="Avancerad fordonsinfo: tekniskt datablad, motor-/växellådsdiagram och dragkraft"
                >
                  Fordonsinfo
                </button>
              </>
            ) : (
              <>
                <select
                  value={vehicle.id}
                  aria-label="Fordon"
                  title="Fordon"
                  onChange={(e) => {
                    const nextVeh = vehicles.find((x) => x.id === e.target.value);
                    const isTractor = nextVeh?.category === 'tractor';
                    const nextLab = scenario.chassisLab?.trailer ? { trailer: scenario.chassisLab.trailer } : undefined;
                    const makeStarterSemi = (prefix: string) =>
                      Array.from({ length: 18 }, (_, k) =>
                        makePallet('EUR', 1000, 1.8 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${prefix} Pall ${k + 1}`),
                      );
                    p.onLoadScenario({
                      ...scenario,
                      vehicleId: e.target.value,
                      liftedAxles: [],
                      powertrainLab: undefined,
                      ...(isTractor
                        ? {
                            roadClass: 'BK4',
                            items: [],
                            trailerId: null,
                            customTrailerId: null,
                            hctPresetId: 'adouble34',
                            hctUnitItems: { S1: makeStarterSemi('S1'), S2: makeStarterSemi('S2') },
                          }
                        : {
                            hctPresetId:
                              scenario.hctPresetId && HCT_PRESETS[scenario.hctPresetId].requiredTractorCategory === 'tractor'
                                ? null
                                : scenario.hctPresetId,
                          }),
                      ...(nextLab ? { chassisLab: nextLab } : { chassisLab: undefined }),
                    });
                    p.onSelectUnit('truck');
                    if (isTractor && nextVeh) {
                      p.setNotice(
                        `${nextVeh.registration} (${nextVeh.make} ${nextVeh.model}) vald med 34,5 m A-dubbel HCT (BK4). Justera skjutbar vändskiva i Axellabbet eller klicka Kör rutt!`,
                      );
                    }
                  }}
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registration} · {v.make} {v.model} {v.axleConfiguration}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`btn ${powertrainLabModified || chassisLabModified ? 'on' : ''}`}
                  onClick={() => p.onOpenMenu('veh')}
                  title="Avancerad fordonsinfo, motor-/sågtands-/dragkraftsdiagram, Drivlinelabb, redigering, vågkalibrering & egna släpprofiler"
                >
                  Fordonsinfo{powertrainLabModified || chassisLabModified ? ' ●' : ''}
                </button>
                <select
                  value={scenario.roadClass}
                  aria-label="Bärighetsklass"
                  title="Bärighetsklass"
                  onChange={(e) => p.onSetRoadClass(e.target.value as RoadClass)}
                >
                  {(['BK1', 'BK2', 'BK3', 'BK4'] as RoadClass[]).map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
                <select
                  value={accessMode}
                  aria-label="Lastning"
                  title="Hur pallarna kommer in i lastutrymmet"
                  onChange={(e) => setAccessMode(e.target.value as AccessMode)}
                >
                  <option value="rear">Pallyft bakifrån</option>
                  {openSides(vehicle).some((x) => x !== 'rear') && <option value="rearSide">Bak + öppningsbar sida</option>}
                  <option value="free">Fri placering</option>
                </select>
                <select
                  value={
                    scenario.hctPresetId
                      ? scenario.hctPresetId === 'semi136' && scenario.customSemiIds?.S1
                        ? `semi:${scenario.customSemiIds.S1}`
                        : scenario.hctPresetId === 'nordic27' && scenario.customSemiIds?.S1
                          ? `semi:${scenario.customSemiIds.S1}`
                          : `hct:${scenario.hctPresetId}`
                      : scenario.customTrailerId
                        ? `custom:${scenario.customTrailerId}`
                        : (scenario.trailerId ?? '')
                  }
                  aria-label="Tillkopplat släp eller HCT-ekipage"
                  title="Koppla eget släp, egen påhängsvagn, lastbart typsläp (Kajport B) eller 16,5–34,5 m vändskive-/HCT-ekipage"
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '__manage_trailers__') {
                      p.onOpenTrailerProfiles?.();
                      return;
                    }
                    if (raw === '__manage_semis__') {
                      (p.onOpenSemiProfiles ?? p.onOpenTrailerProfiles)?.();
                      return;
                    }
                    if (raw.startsWith('semi:')) {
                      const sid = raw.slice(5);
                      const cs = (p.customSemis ?? []).find((s) => s.id === sid);
                      if (!cs) return;
                      const pid: HctPresetId =
                        cs.template === 'link_3ax'
                          ? 'bdouble32'
                          : vehicle.category === 'tractor'
                            ? 'semi136'
                            : 'nordic27';
                      const slotId = cs.template === 'link_3ax' ? 'L1' : 'S1';
                      const preset = HCT_PRESETS[pid];
                      const defaultUnitItems: Record<string, CargoItem[]> = {};
                      for (const u of preset.units) {
                        if (u.boxLength_m <= 0) continue;
                        const existing = scenario.hctUnitItems?.[u.id];
                        if (existing && existing.length > 0) {
                          defaultUnitItems[u.id] = existing;
                        } else {
                          const lenM = u.id === slotId ? cs.boxLength_mm / 1000 : u.boxLength_m;
                          const count = lenM >= 12 ? 18 : 12;
                          defaultUnitItems[u.id] = Array.from({ length: count }, (_, k) =>
                            makePallet('EUR', 1000, 1.5 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${u.id} Pall ${k + 1}`),
                          );
                        }
                      }
                      p.onSetHctPreset(pid, defaultUnitItems, { [slotId]: cs.id });
                      p.onSelectUnit(slotId);
                      p.setNotice(`Egen påhängsvagn kopplad: ${cs.registration} (${cs.make} ${cs.model}) i ${preset.short}.`);
                    } else if (raw.startsWith('custom:')) {
                      const cid = raw.slice(7);
                      const ct = (p.customTrailers ?? []).find((t) => t.id === cid);
                      if (!ct) return;
                      p.onSetTrailer(ct.basePreset, ct.id);
                      p.onSelectUnit('truck');
                      p.setNotice(
                        `Egen släpprofil kopplad vid Kajport B (${ct.registration} · ${ct.make} ${ct.model}). Byt enhet med Dragbil / Släp.`,
                      );
                    } else if (raw.startsWith('hct:')) {
                      const pid = raw.slice(4) as HctPresetId;
                      const preset = HCT_PRESETS[pid];
                      const defaultUnitItems: Record<string, CargoItem[]> = {};
                      for (const u of preset.units) {
                        if (u.boxLength_m <= 0) continue;
                        const existing = scenario.hctUnitItems?.[u.id];
                        if (existing && existing.length > 0) {
                          defaultUnitItems[u.id] = existing;
                        } else {
                          const count = u.boxLength_m >= 12 ? 18 : 12;
                          defaultUnitItems[u.id] = Array.from({ length: count }, (_, k) =>
                            makePallet('EUR', 1000, 1.5 + Math.floor(k / 3) * 1.2, 0.05 + (k % 3) * 0.8, `${u.id} Pall ${k + 1}`),
                          );
                        }
                      }
                      p.onSetHctPreset(pid, defaultUnitItems, null);
                      p.onSelectUnit('truck');
                      p.setNotice(`HCT-/vändskiveekipage kopplat: ${preset.label}. Växla enhet i toppraden eller klicka Kör rutt!`);
                    } else {
                      const val = (raw || null) as LoadableTrailerId | null;
                      p.onSetTrailer(val, null);
                      p.onSelectUnit('truck');
                      if (val) p.setNotice(`Typsläp kopplat vid Kajport B (${TRAILER_PRESETS[val].label}). Byt enhet med Dragbil / Släp.`);
                    }
                  }}
                >
                  <option value="">Solo (inget släp)</option>
                  {vehicle.category !== 'tractor' && (
                    <optgroup label="Egna släpprofiler">
                      {(p.customTrailers ?? []).map((ct) => (
                        <option key={ct.id} value={`custom:${ct.id}`}>
                          + {ct.registration} · {ct.make} {ct.model}
                        </option>
                      ))}
                      <option value="__manage_trailers__">+ Skapa / hantera eget släp…</option>
                    </optgroup>
                  )}
                  <optgroup label="Egna påhängsvagnar (Semi / HCT)">
                    {(p.customSemis ?? [])
                      .filter((cs) => vehicle.category === 'tractor' || cs.template !== 'link_3ax')
                      .map((cs) => (
                        <option key={cs.id} value={`semi:${cs.id}`}>
                          + {cs.registration} · {cs.make} {cs.model}
                        </option>
                      ))}
                    <option value="__manage_semis__">+ Skapa / hantera påhängsvagn…</option>
                  </optgroup>
                  {vehicle.category !== 'tractor' && (
                    <optgroup label="Typsläp (Kajport B · ≤ 25,25 m)">
                      {LOADABLE_TRAILERS.map((tid) => (
                        <option key={tid} value={tid}>
                          + {TRAILER_PRESETS[tid].label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="Vändskiva & 34,5 m HCT (TSFS 2025:17)">
                    {(Object.keys(HCT_PRESETS) as HctPresetId[])
                      .filter((pid) =>
                        vehicle.category === 'tractor'
                          ? HCT_PRESETS[pid].requiredTractorCategory === 'tractor'
                          : HCT_PRESETS[pid].requiredTractorCategory === 'rigid_truck',
                      )
                      .map((pid) => (
                        <option key={pid} value={`hct:${pid}`}>
                          + {HCT_PRESETS[pid].label}
                        </option>
                      ))}
                  </optgroup>
                </select>
              </>
            )}
            {hctAnalysis && (
              <div className="unit-switch" role="group" aria-label="Aktiv enhet i HCT-fordonståg">
                <button
                  type="button"
                  className={`btn ${effUnit === 'truck' ? 'sel' : ''}`}
                  onClick={() => p.onSelectUnit('truck')}
                  title="Visa dragfordonet (vändskiva / hytt)"
                >
                  {vehicle.category === 'tractor' ? 'Dragbil' : 'Lastbil'}
                </button>
                {hctAnalysis.units
                  .filter((u) => u.profile !== null)
                  .map((u) => (
                    <button
                      key={u.spec.id}
                      type="button"
                      className={`btn ${effUnit === u.spec.id ? 'sel' : ''}`}
                      onClick={() => p.onSelectUnit(u.spec.id)}
                      title={`Lasta ${u.spec.label}`}
                    >
                      {u.isCustom && u.registration
                        ? `${u.spec.id} · ${u.registration}`
                        : `${u.spec.id} (${u.spec.boxLength_m.toFixed(1).replace('.', ',')} m)`}
                    </button>
                  ))}
              </div>
            )}
            {ekipage && (
              <div className="unit-switch" role="group" aria-label="Aktiv enhet (dragbil eller släp)">
                <button
                  type="button"
                  className={`btn ${effUnit === 'truck' ? 'sel' : ''}`}
                  onClick={() => p.onSelectUnit('truck')}
                  title="Lasta dragbilen vid Kajport A"
                >
                  Dragbil (Kaj A)
                </button>
                <button
                  type="button"
                  className={`btn ${effUnit === 'trailer' ? 'sel' : ''}`}
                  onClick={() => p.onSelectUnit('trailer')}
                  title={
                    ekipage.isCustomTrailer
                      ? `Lasta eget släp ${ekipage.trailerProfile.registration} vid Kajport B`
                      : 'Lasta tillkopplat släp vid Kajport B (antaget typsläp)'
                  }
                >
                  {ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} (Kaj B)` : 'Släp (Kaj B)'}
                </button>
              </div>
            )}
            {effUnit === 'truck' &&
              liftable.map((a) => (
                <button
                  key={a.id}
                  className={`btn ${scenario.liftedAxles.includes(a.id) ? 'on' : ''}`}
                  disabled={liftLocked}
                  title={mission?.liftLocked ? 'Låst i det här uppdraget' : `Lyft eller sänk ${a.id}`}
                  onClick={() => p.onToggleLift(a.id)}
                >
                  <Icon name="axle" />
                  {a.id} {scenario.liftedAxles.includes(a.id) ? 'upplyft' : 'nedsänkt'}
                </button>
              ))}
          </div>
          <div className="spacer" />
          <div className="tb-group">
            <button className="btn icon" onClick={p.onUndo} disabled={!canUndo || ended} title="Ångra (Ctrl+Z)" aria-label="Ångra">
              <Icon name="undo" />
            </button>
            <button className="btn icon" onClick={p.onRedo} disabled={!canRedo || ended} title="Gör om (Ctrl+Y)" aria-label="Gör om">
              <Icon name="redo" />
            </button>
          </div>
          <div className="tb-group">
            <button className="btn" onClick={() => p.onOpenMenu('start')} title="Uppdrag och fritt läge">
              <Icon name="flag" />
              Uppdrag
            </button>
            <button
              className={`btn ${forkliftMode !== 'off' ? 'on' : ''}`}
              disabled={!!depart || !!testDrive || ended}
              onClick={() => {
                const next = forkliftMode === 'off' ? 'counterbalance' : 'off';
                p.onSetForkliftMode(next);
                if (next !== 'off') {
                  p.setNotice('Truckläge: W/S kör · A/D bakhjulsstyrning · R/F gaffelhöjd · Mellanslag lyft/ställ ned · Y/Esc avsluta.');
                }
              }}
              title="Kör 3D-motviktstruck / el-pallyft vid lastkajen (Y)"
            >
              Truck <kbd>Y</kbd>
            </button>
            <button
              className="btn"
              disabled={!!depart || !!testDrive}
              onClick={p.onOpenPrint}
              title="Öppna utskrivbart grafiskt A4-lastblad / PDF (Ctrl+P)"
            >
              A4-blad
            </button>
            {inMission && !ended && (
              <button
                className="btn"
                onClick={p.onStartTestDrive}
                disabled={!!depart || !!testDrive}
                title={mission?.defaultRoute ? 'Kör 3,4 km rutten från kaj till kund (P)' : 'Provkör på gården (P)'}
              >
                <Icon name="truck" />
                {mission?.defaultRoute ? 'Kör rutt' : 'Provkör'}
              </button>
            )}
            {!inMission && (
              <>
                <button
                  className="btn primary"
                  onClick={() => p.onStartRouteDrive()}
                  disabled={!!depart || !!testDrive}
                  title={`Kör vald rutt: ${getRouteById(selectedRouteId).name}`}
                >
                  <Icon name="truck" />
                  Kör rutt
                </button>
                <button
                  className="btn"
                  onClick={() => p.onOpenCareer('contracts')}
                  disabled={!!depart || !!testDrive}
                  title={`Frakttavla, 4 svenska rutter, flotta/verkstad & åkerisaldo (${career.balance_kr.toLocaleString('sv-SE')} kr)`}
                >
                  Rutter &amp; Åkeri
                </button>
                <MenuButton
                  label="Verktyg"
                  icon="tools"
                  items={[
                    {
                      label:
                        ekipage || (hctAnalysis && hctAnalysis.units.filter((u) => u.profile !== null).length + (vehicle.category !== 'tractor' ? 1 : 0) >= 2)
                          ? 'Lastplaner & Hel-ekipagefördelare'
                          : 'Lastplaner (optimering)',
                      icon: 'plan',
                      onSelect: () => p.onOpenMenu('opt'),
                    },
                    {
                      label: 'Importera fraktsedel / CSV (Excel)',
                      icon: 'list',
                      onSelect: () => p.onOpenMenu('order'),
                    },
                    { label: 'Fordon, vägning och kalibrering', icon: 'truck', onSelect: () => p.onOpenMenu('veh') },
                    { label: 'Kör till vågen (simulerad)', icon: 'scale', disabled: !!depart, onSelect: p.onWeighFree },
                    { label: 'Provbromsa 0,8 g', icon: 'brake', disabled: !!depart, onSelect: p.onBrakeTestRun },
                    { label: 'Provsväng 0,5 g', icon: 'curve', disabled: !!depart, onSelect: p.onCurveTestRun },
                    {
                      label: 'Körbar 3D-motviktstruck',
                      icon: 'truck',
                      hint: 'Y',
                      disabled: !!depart,
                      onSelect: () => p.onSetForkliftMode('counterbalance'),
                    },
                    { label: 'Provkör på gården', icon: 'truck', hint: 'P', disabled: !!depart, onSelect: p.onLaunchYardDrive },
                    { label: 'Svenska rutter & Åkeri', heading: true },
                    ...ROUTE_LIST.map(
                      (rt): MenuItem => ({
                        label: `Kör rutt: ${rt.name}`,
                        icon: 'flag',
                        disabled: !!depart,
                        onSelect: () => {
                          p.onSelectRouteId(rt.id);
                          p.onStartRouteDrive(rt.id);
                        },
                      }),
                    ),
                    {
                      label: `Åkeri & Körjournal (${career.balance_kr.toLocaleString('sv-SE')} kr)`,
                      icon: 'plan',
                      onSelect: () => p.onOpenCareer('company'),
                    },
                  ]}
                />
                <MenuButton
                  label="Arkiv"
                  icon="folder"
                  items={[
                    { label: 'Spara som…', icon: 'save', onSelect: p.onOpenSaveDialog },
                    { label: 'Öppna', heading: true },
                    {
                      label: `Grundscenario för ${vehicle.registration}`,
                      icon: 'truck',
                      onSelect: () => p.onLoadScenario(defaultScenarioFor(vehicle.id)),
                    },
                    ...saved.map((x): MenuItem => ({ label: x.name, icon: 'folder', onSelect: () => p.onLoadScenario(x) })),
                    { label: 'Fil', heading: true },
                    {
                      label: 'Exportera scenario (JSON)',
                      icon: 'unload',
                      onSelect: () => downloadJson(`${scenario.name.replace(/[^\wåäöÅÄÖ-]+/g, '_')}.json`, scenario),
                    },
                    { label: 'Importera scenario (JSON)…', icon: 'folder', onSelect: () => fileRef.current?.click() },
                    { label: 'Beräkningsbesked & utskrift', heading: true },
                    { label: 'Skriv ut A4-lastblad / PDF…', icon: 'plan', hint: 'Ctrl+P', onSelect: p.onOpenPrint },
                    { label: 'Kopiera beräkningsbesked', icon: 'plan', onSelect: p.onCopyReport },
                    { label: 'Exportera beräkningsbesked (.txt)', icon: 'save', onSelect: p.onExportReportTxt },
                    ...(saved.length ? [{ label: 'Radera', heading: true } as MenuItem] : []),
                    ...saved.map(
                      (x): MenuItem => ({
                        label: x.name,
                        icon: 'close',
                        danger: true,
                        onSelect: () => p.onDeleteSaved(x),
                      }),
                    ),
                  ]}
                />
              </>
            )}
          </div>
        </>
      )}
      {testDrive && (
        <>
          <span className="small muted tb-info tb-drive-veh">
            {vehicle.registration} · {scenario.roadClass}
          </span>
          <div className="spacer" />
          <button
            className="btn danger"
            onClick={p.onEndTestDrive}
            title="Avsluta provkörning och återgå till lastkajen (Esc)"
          >
            ✕ Avsluta provkörning <kbd>Esc</kbd>
          </button>
        </>
      )}
      <div className="tb-group">
        <button className="btn" onClick={p.onCycleRoad} title="Byt väglag (V)" aria-label="Byt väglag">
          {({ dry: 'Torrt', wet: 'Vått', snow: 'Snö', ice: 'Is' } as const)[road]}
        </button>
        <button className="btn" onClick={p.onCycleTimeOfDay} title="Byt tid på dygnet (N)" aria-label="Byt tid på dygnet">
          {({ day: '☀ Dag', evening: '◐ Kväll', night: '☾ Natt' } as const)[timeOfDay]}
        </button>
        <button
          className="btn icon"
          onClick={() => p.onOpenMenu('info')}
          title="Hjälp och inställningar (F1)"
          aria-label="Hjälp och inställningar"
        >
          <Icon name="help" />
        </button>
        <button
          className="btn icon"
          onClick={p.onToggleMuted}
          title={muted ? 'Slå på ljud' : 'Stäng av ljud'}
          aria-label={muted ? 'Slå på ljud' : 'Stäng av ljud'}
        >
          <Icon name={muted ? 'mute' : 'sound'} />
        </button>
        <button className="btn icon" onClick={p.onToggleFullscreen} title="Helskärm (F11)" aria-label="Helskärm">
          <Icon name="full" />
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) p.onImportScenarioFile(f);
          e.target.value = '';
        }}
      />
    </header>
  );
}
