/**
 * Samlar alla modaldialoger och utskriftsvyer i applikationen:
 * start/uppdragsmeny, uppdragsresultat, kontrollvägning, lastplansoptimerare,
 * fordonsinfo/drivlinelabb/kalibrering, inställningar/kamera/hjälp, åkeri/karriär
 * samt grafiskt A4-lastblad (PrintLoadSheet).
 */
import { useRef, useState } from 'react';
import type { Analysis } from '../../analysis';
import type { Measurement } from '../../calibration/calibration';
import type { CustomCargoPreset } from '../../cargo/cargoPresets';
import type { DoubleDeckConfig } from '../../cargo/doubleDeck';
import type { Scenario } from '../../cargo/scenario';
import type { ThermoWallConfig } from '../../cargo/thermoWall';
import type { CargoItem } from '../../cargo/types';
import type { CareerState } from '../../game/career';
import type { FreightContract } from '../../game/contracts';
import type { FleetUpgradeId, FuelBlendId, WorkshopServiceId } from '../../game/fleet';
import { MISSIONS, type Mission, type MissionRecord, type Score } from '../../game/missions';
import { getRouteById, type RouteId } from '../../game/route';
import type { TestDriveSpec } from '../../game/testDriveBuilder';
import type { Weighing } from '../../game/weighing';
import type { CouplingBounds } from '../../optimizer/optimize';
import type { TrainOptimizeInput, TrainSplitPlan } from '../../optimizer/trainOptimizer';
import type { LashingPlan } from '../../physics/lashing';
import type { PowertrainOverride, resolvePowertrain } from '../../physics/powertrain';
import { frictionOption, type SecuringResult } from '../../physics/securing';
import type { PointLoad } from '../../physics/types';
import { kgToN } from '../../physics/units';
import type { UnitSecuringSummary } from '../../report';
import type { FleetBackupImportSummary } from '../../state/fleetBackup';
import type { EkipageAnalysis, HctCombinationAnalysis } from '../../trailerUnit';
import type { unloadingPlan } from '../../unloading';
import type { TrailerChassisOverride } from '../../vehicles/chassisLab';
import { isBuiltinVehicleId } from '../../vehicles/registry';
import type { CustomSemiProfile } from '../../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../../vehicles/trailerBuilder';
import type { VehicleProfile } from '../../vehicles/types';
import type { CameraSettings } from '../three/cameraConfig';
import type { PerfSnapshot } from '../three/perfMonitor';
import type { DepartPlan, Quality, TimeOfDay } from '../three/Scene3D';
import { AdvancedVehicleModal, type VehicleModalTab } from './AdvancedVehicleModal';
import { CareerModal, type CareerTab } from './CareerModal';
import { ControlsHelp, MissionSelect, Overlay, ResultDialog, WeighingReport } from './GameMenus';
import { GpuNotice } from './GpuNotice';
import { InfoPanel } from './InfoPanel';
import { OptimizerPanel } from './OptimizerPanel';
import { OrderImportModal } from './OrderImportModal';
import type { SecuringSettings } from './PhysicsPanels';
import { PrintLoadSheet } from './PrintLoadSheet';

export type AppMenu = null | 'start' | 'opt' | 'order' | 'veh' | 'info' | 'result' | 'weigh' | 'career';

export interface AppModalsProps {
  version: string;
  menu: AppMenu;
  setMenu: (menu: AppMenu) => void;
  vehTab?: VehicleModalTab;
  records: Record<string, MissionRecord>;
  mission: Mission | null;
  missionIndex: number;
  missionResult: {
    score: Score;
    elapsed: number;
    moves: number;
    weighing: Weighing | null;
  } | null;
  missionMargin: number | null;
  onStartMission: (id: string) => void;
  onToFree: () => void;
  freeWeighing: Weighing | null;
  onCloseWeighing: () => void;
  effUnit: string;
  activeVehicle: VehicleProfile;
  activeItemsRaw: CargoItem[];
  activeLifted: string[];
  activeDoubleDeck?: DoubleDeckConfig;
  activeThermoWall?: ThermoWallConfig;
  truckExtraLoads: PointLoad[];
  onApplyOptimizedItems: (items: CargoItem[], message: string) => void;
  trainOptimizeInput?: TrainOptimizeInput | null;
  onApplyTrainSplit?: (plan: TrainSplitPlan) => void;
  orderExportEntries?: Array<{ item: CargoItem; unitTag?: string }>;
  availableOrderUnits?: Array<{ id: string; label: string }>;
  onOrderImportToDock?: (items: CargoItem[], replace: boolean) => void;
  onOrderImportAndLoad?: (items: CargoItem[], replace: boolean) => void;
  onOrderImportByUnitHints?: (byUnit: Record<string, CargoItem[]>, replace: boolean) => void;
  baseVehicle: VehicleProfile;
  vehicle: VehicleProfile;
  vehicles: VehicleProfile[];
  customTrailers?: readonly CustomTrailerProfile[];
  customSemis?: readonly CustomSemiProfile[];
  cargoPresets?: readonly CustomCargoPreset[];
  vehTrailerSection?: 'drawbar' | 'semi';
  scenario: Scenario;
  analysis: Analysis;
  resolvedPowertrain: ReturnType<typeof resolvePowertrain>;
  chassisLabModified: boolean;
  activeTrailerOverride: TrailerChassisOverride | undefined;
  ekipage: EkipageAnalysis | null;
  hctAnalysis?: HctCombinationAnalysis | null;
  hctUnitItems?: Record<string, CargoItem[]>;
  roadMu: number;
  measurements: Measurement[];
  depart: DepartPlan | null;
  testDrive: TestDriveSpec | null;
  onChangePowertrainLab: (override: PowertrainOverride | undefined, replace?: boolean) => void;
  onResetChassisLab: () => void;
  onUpdateVehicle: (p: VehicleProfile) => void;
  onImportVehicle: (p: VehicleProfile) => void;
  onCreateVehicle: (p: VehicleProfile) => void;
  onDeleteVehicle: (vehicleId: string) => void;
  onResetVehicle: () => void;
  onCreateCustomTrailer?: (ct: CustomTrailerProfile, attachNow: boolean) => void;
  onUpdateCustomTrailer?: (ct: CustomTrailerProfile) => void;
  onAttachCustomTrailer?: (ct: CustomTrailerProfile) => void;
  onDeleteCustomTrailer?: (id: string) => void;
  onCreateCustomSemi?: (cs: CustomSemiProfile, attachNow: boolean) => void;
  onUpdateCustomSemi?: (cs: CustomSemiProfile) => void;
  onAttachCustomSemi?: (cs: CustomSemiProfile) => void;
  onAttachCustomSemiToSlot?: (slotId: string, cs: CustomSemiProfile) => void;
  onDeleteCustomSemi?: (id: string) => void;
  onAddMeasurement: (m: Measurement) => void;
  onImportMeasurements?: (list: Measurement[]) => number;
  onRemoveMeasurement: (id: string) => void;
  onStartTestDrive: () => void;
  savedScenarioCount?: number;
  onExportFleetBackup?: () => void;
  onImportFleetBackup?: (jsonText: string) => { summary?: FleetBackupImportSummary; errors: string[] };
  quality: Quality;
  setQuality: (q: Quality) => void;
  timeOfDay: TimeOfDay;
  setTimeOfDay: (t: TimeOfDay) => void;
  showPerfHud: boolean;
  setShowPerfHud: (show: boolean) => void;
  wetReflections: boolean;
  setWetReflections: (enabled: boolean) => void;
  perfSnap: PerfSnapshot | null;
  cameraSettings: CameraSettings;
  updateCameraSettings: (patch: Partial<CameraSettings>) => void;
  resetCameraSettings: () => void;
  activeContract: FreightContract | null;
  onCancelContract: () => void;
  careerTab: CareerTab;
  selectedRouteId: RouteId;
  routeEventsEnabled: boolean;
  career: CareerState;
  onSelectRoute: (id: RouteId) => void;
  onToggleRouteEvents: (enabled: boolean) => void;
  onStartRoute: (id: RouteId) => void;
  onAcceptContract: (c: FreightContract) => void;
  onRefreshContracts: () => void;
  onWorkshopService: (vehicleId: string, serviceId: WorkshopServiceId) => void;
  onBuyUpgrade: (upgradeId: FleetUpgradeId) => void;
  onChangeFuelBlend: (vehicleId: string, blend: FuelBlendId) => void;
  onResetCareer: () => void;
  printOpen: boolean;
  onClosePrint: () => void;
  securing: SecuringResult;
  lashing: LashingPlan;
  effSec: SecuringSettings;
  unload: ReturnType<typeof unloadingPlan>;
  trainUnload?: import('../../trainUnloading').TrainUnloadPlan | null;
  trailerSecuring?: UnitSecuringSummary | null;
  hctUnitSecurings?: UnitSecuringSummary[] | null;
  trailerItemsRaw: CargoItem[];
  truckDoubleDeck?: DoubleDeckConfig;
  truckThermoWall?: ThermoWallConfig;
  trailerDoubleDeck?: DoubleDeckConfig;
  trailerThermoWall?: ThermoWallConfig;
}

export function AppModals(p: AppModalsProps) {
  const {
    version,
    menu,
    setMenu,
    records,
    mission,
    missionIndex,
    missionResult,
    missionMargin,
    freeWeighing,
    effUnit,
    activeVehicle,
    activeItemsRaw,
    activeLifted,
    truckExtraLoads,
    baseVehicle,
    vehicle,
    vehicles,
    scenario,
    analysis,
    resolvedPowertrain,
    chassisLabModified,
    activeTrailerOverride,
    ekipage,
    hctAnalysis,
    hctUnitItems,
    roadMu,
    measurements,
    depart,
    testDrive,
    quality,
    setQuality,
    timeOfDay,
    setTimeOfDay,
    showPerfHud,
    setShowPerfHud,
    wetReflections,
    setWetReflections,
    perfSnap,
    cameraSettings,
    updateCameraSettings,
    resetCameraSettings,
    activeContract,
    careerTab,
    selectedRouteId,
    routeEventsEnabled,
    career,
    printOpen,
    securing,
    lashing,
    effSec,
    unload,
    trailerItemsRaw,
    truckDoubleDeck,
    truckThermoWall,
    trailerDoubleDeck,
    trailerThermoWall,
  } = p;

  const backupFileRef = useRef<HTMLInputElement>(null);
  const [backupFeedback, setBackupFeedback] = useState<{
    kind: 'ok' | 'err';
    text: string;
    warnings?: string[];
  } | null>(null);

  // Beräkna rubrik, extraLoads & kopplingsgränser för aktiv enhet i Lastplaner-modalen
  const optContext = (() => {
    if (effUnit === 'truck') {
      return {
        title: 'Lastplaner',
        unitLabel: `${vehicle.registration} (Dragbil)`,
        appliedMsg: 'Lastplan använd på dragbilen.',
        extraLoads: truckExtraLoads,
        couplingBounds: undefined as CouplingBounds | undefined,
      };
    }
    if (effUnit === 'trailer') {
      const reg = ekipage?.isCustomTrailer ? ekipage.trailerProfile.registration : null;
      const activeCt =
        ekipage?.isCustomTrailer && scenario.customTrailerId
          ? (p.customTrailers ?? []).find((t) => t.id === scenario.customTrailerId) ?? null
          : null;
      const maxCands = [vehicle.coupling?.maxVertical_kg, activeCt?.maxVertical_kg].filter(
        (x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0,
      );
      return {
        title: reg ? `Lastplaner (${reg} – Kaj B)` : 'Lastplaner (släp)',
        unitLabel: reg ? `${reg} (Kaj B)` : (ekipage?.trailerProfile.model ?? 'Släp'),
        appliedMsg: reg ? `Lastplan använd på ${reg}.` : 'Lastplan använd på släpet.',
        extraLoads: undefined as PointLoad[] | undefined,
        couplingBounds:
          activeVehicle.category === 'center_axle_trailer'
            ? ({ minKg: 50, maxKg: maxCands.length ? Math.min(...maxCands) : null } satisfies CouplingBounds)
            : undefined,
      };
    }
    // HCT-enhet (S1, L1, S2)
    const hctIdx = hctAnalysis?.units.findIndex((u) => u.spec.id === effUnit) ?? -1;
    const hctUnit = hctIdx >= 0 ? hctAnalysis!.units[hctIdx]! : null;
    const rearIn = hctIdx >= 0 ? (hctAnalysis!.cascade.units[hctIdx]?.receivedFromRear_kg ?? 0) : 0;
    const hctExtra: PointLoad[] | undefined =
      hctUnit && rearIn > 0 && hctUnit.spec.hitchToRearCoupling_m !== null
        ? [{ id: '__rear_kingpin', forceN: kgToN(rearIn), x: hctUnit.spec.hitchToRearCoupling_m, y: 0, z: 1.22 }]
        : undefined;
    const isDirectOnTractor = hctIdx === 0 && vehicle.category === 'tractor';
    const maxKingpin = isDirectOnTractor ? (vehicle.coupling?.maxVertical_kg ?? null) : null;
    const lbl = hctUnit ? `${effUnit} – ${hctUnit.spec.label}` : effUnit;
    return {
      title: `Lastplaner (${lbl})`,
      unitLabel: lbl,
      appliedMsg: `Lastplan använd på ${effUnit}${hctUnit ? ` (${hctUnit.spec.label})` : ''}.`,
      extraLoads: hctExtra,
      couplingBounds: { minKg: 500, maxKg: maxKingpin } satisfies CouplingBounds,
    };
  })();

  const customVehicleCount = vehicles.filter((v) => !isBuiltinVehicleId(v.id)).length;
  const customTrailerCount = (p.customTrailers ?? []).length;
  const customSemiCount = (p.customSemis ?? []).length;
  const cargoPresetCount = (p.cargoPresets ?? []).length;

  return (
    <>
      {menu === 'start' && (
        <Overlay title="Meny" wide onClose={() => setMenu(null)}>
          <MissionSelect records={records} onStart={p.onStartMission} onFree={p.onToFree} />
        </Overlay>
      )}
      {menu === 'result' && mission && missionResult && (
        <Overlay
          title={
            missionResult.weighing && missionResult.weighing.over.length > 0
              ? `Underkänd vid vägning: ${mission.title}`
              : `Uppdrag klart: ${mission.title}`
          }
        >
          <ResultDialog
            mission={mission}
            score={missionResult.score}
            record={records[mission.id]}
            seconds={missionResult.elapsed / 1000}
            moves={missionResult.moves}
            margin={missionMargin}
            weighing={missionResult.weighing}
            hasNext={missionIndex < MISSIONS.length - 1}
            onNext={() => p.onStartMission(MISSIONS[missionIndex + 1]!.id)}
            onRetry={() => p.onStartMission(mission.id)}
            onMenu={() => setMenu('start')}
          />
        </Overlay>
      )}
      {menu === 'weigh' && freeWeighing && (
        <Overlay title="Kontrollvägning (simulerad)" onClose={p.onCloseWeighing}>
          <WeighingReport weighing={freeWeighing} />
          <div className="row result-actions">
            <button className="btn primary" autoFocus onClick={p.onCloseWeighing}>
              Tillbaka till kajen
            </button>
          </div>
        </Overlay>
      )}
      {menu === 'opt' && (
        <Overlay title={optContext.title} wide onClose={() => setMenu(null)}>
          <OptimizerPanel
            key={`${activeVehicle.id}:${effUnit}:${Boolean(p.trainOptimizeInput)}`}
            vehicle={activeVehicle}
            items={activeItemsRaw}
            roadClass={scenario.roadClass}
            lifted={activeLifted}
            extraLoads={optContext.extraLoads}
            couplingBounds={optContext.couplingBounds}
            doubleDeck={p.activeDoubleDeck}
            thermoWall={p.activeThermoWall}
            unitLabel={optContext.unitLabel}
            trainInput={!mission ? p.trainOptimizeInput : null}
            onApplyTrainPlan={
              !mission && p.onApplyTrainSplit
                ? (plan) => {
                    p.onApplyTrainSplit?.(plan);
                    setMenu(null);
                  }
                : undefined
            }
            onApply={(it) => {
              p.onApplyOptimizedItems(it, optContext.appliedMsg);
              setMenu(null);
            }}
          />
        </Overlay>
      )}
      {menu === 'order' && !mission && p.onOrderImportToDock && p.onOrderImportAndLoad && (
        <Overlay title="Fraktsedel & orderimport (CSV / Excel)" wide onClose={() => setMenu(null)}>
          <OrderImportModal
            activeUnitLabel={optContext.unitLabel}
            exportEntries={p.orderExportEntries ?? []}
            availableUnits={p.availableOrderUnits}
            trainInput={p.trainOptimizeInput}
            onImportToDock={p.onOrderImportToDock}
            onImportAndLoadActive={p.onOrderImportAndLoad}
            onImportByUnitHints={p.onOrderImportByUnitHints}
            onApplyTrainSplit={p.onApplyTrainSplit}
            onClose={() => setMenu(null)}
          />
        </Overlay>
      )}
      {menu === 'veh' && (
        <Overlay title={`Fordonsinfo & Drivlina – ${vehicle.registration}`} wide onClose={() => setMenu(null)}>
          <AdvancedVehicleModal
            key={`${p.vehTab ?? 'card'}:${p.vehTrailerSection ?? 'drawbar'}`}
            initialTab={p.vehTab ?? 'card'}
            initialTrailerSection={p.vehTrailerSection ?? 'drawbar'}
            baseVehicle={baseVehicle}
            vehicle={vehicle}
            vehicles={vehicles}
            customTrailers={p.customTrailers}
            activeCustomTrailerId={scenario.customTrailerId ?? null}
            onCreateCustomTrailer={p.onCreateCustomTrailer}
            onUpdateCustomTrailer={p.onUpdateCustomTrailer}
            onAttachCustomTrailer={p.onAttachCustomTrailer}
            onDeleteCustomTrailer={p.onDeleteCustomTrailer}
            customSemis={p.customSemis}
            activeHctPresetId={scenario.hctPresetId ?? null}
            activeCustomSemiIds={scenario.customSemiIds ?? null}
            onCreateCustomSemi={p.onCreateCustomSemi}
            onUpdateCustomSemi={p.onUpdateCustomSemi}
            onAttachCustomSemi={p.onAttachCustomSemi}
            onAttachCustomSemiToSlot={p.onAttachCustomSemiToSlot}
            onDeleteCustomSemi={p.onDeleteCustomSemi}
            resolvedPowertrain={resolvedPowertrain}
            powertrainLab={scenario.powertrainLab}
            onChangePowertrainLab={p.onChangePowertrainLab}
            chassisLabModified={chassisLabModified}
            onResetChassisLab={p.onResetChassisLab}
            grossMass_kg={
              hctAnalysis
                ? hctAnalysis.multiCombination.trainGross_kg
                : ekipage
                  ? ekipage.combination.trainGross_kg
                  : analysis.gross.nominal
            }
            driveLoad_kg={vehicle.axles
              .filter((a) => a.driven)
              .reduce((s, a) => {
                const r = analysis.axles.find((x) => x.id === a.id);
                return s + (r && !r.lifted ? r.load : 0);
              }, 0)}
            roadMu={roadMu}
            hasTrailer={Boolean(ekipage || hctAnalysis)}
            lockedMission={Boolean(mission)}
            items={scenario.items}
            lifted={scenario.liftedAxles}
            measurements={measurements}
            onUpdateVehicle={p.onUpdateVehicle}
            onImportVehicle={p.onImportVehicle}
            onCreateVehicle={p.onCreateVehicle}
            onDeleteVehicle={p.onDeleteVehicle}
            onResetVehicle={p.onResetVehicle}
            onAddMeasurement={p.onAddMeasurement}
            onImportMeasurements={p.onImportMeasurements}
            onRemoveMeasurement={p.onRemoveMeasurement}
            onStartTestDrive={
              !depart && !testDrive
                ? () => {
                    setMenu(null);
                    p.onStartTestDrive();
                  }
                : undefined
            }
          />
        </Overlay>
      )}
      {menu === 'info' && (
        <Overlay title="Hjälp och information" wide onClose={() => setMenu(null)}>
          <div className="col">
            <div className="panel">
              <h2>Inställningar</h2>
              <label className="field" style={{ maxWidth: 360 }}>
                <span>Grafiknivå</span>
                <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
                  <option value="ultra">Ultra – speldator / iPad Pro: 4× MSAA, skuggkarta 2048, n8ao full upplösning, speglingar i vått/is</option>
                  <option value="high">Hög – skuggkarta 2048, n8ao full upplösning, HDR-bloom, 4× MSAA</option>
                  <option value="medium">Medel – skuggkarta 2048, n8ao halv upplösning, HDR-bloom</option>
                  <option value="low">Låg – skuggkarta 1024, utan efterbehandling (äldre datorer)</option>
                </select>
              </label>
              <label className="field" style={{ maxWidth: 360, marginTop: 8 }}>
                <span>Tid på dygnet</span>
                <select value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value as TimeOfDay)}>
                  <option value="day">Dag</option>
                  <option value="evening">Kväll – låg sol, gatlyktor och strålkastare tända</option>
                  <option value="night">Natt – månljus, gatlyktor, kajbelysning och strålkastare</option>
                </select>
              </label>
              <label className="check" style={{ marginTop: 10 }}>
                <input
                  type="checkbox"
                  checked={showPerfHud}
                  onChange={(e) => setShowPerfHud(e.target.checked)}
                />{' '}
                Visa FPS- &amp; GPU-prestandamätare i 3D-vyn (mäter endast aktiva bildrutor; 0 % GPU i viloläge)
              </label>
              {quality === 'ultra' && (
                <label className="check" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={wetReflections}
                    onChange={(e) => setWetReflections(e.target.checked)}
                  />{' '}
                  Planspegel i våt asfalt &amp; is (Ultra – extra renderpass; slå av för att spara eller mäta FPS)
                </label>
              )}
              <GpuNotice perf={perfSnap} onSelectQuality={setQuality} />
            </div>
            <div className="panel">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <h2 style={{ margin: 0 }}>Kamerainställningar</h2>
                <button type="button" className="btn small" onClick={resetCameraSettings}>
                  Återställ standard
                </button>
              </div>
              <div className="cam-settings-grid">
                <label className="field">
                  <span>
                    Synfält (FOV): <strong className="num">{cameraSettings.fovDeg}°</strong>
                  </span>
                  <input
                    type="range"
                    min={35}
                    max={65}
                    step={1}
                    value={cameraSettings.fovDeg}
                    onChange={(e) => updateCameraSettings({ fovDeg: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Avstånd följekamera: <strong className="num">{Math.round(cameraSettings.chaseDistanceScale * 100)} %</strong>
                  </span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.6}
                    step={0.05}
                    value={cameraSettings.chaseDistanceScale}
                    onChange={(e) => updateCameraSettings({ chaseDistanceScale: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Rotationskänslighet:{' '}
                    <strong className="num">
                      {cameraSettings.rotateSpeed.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={cameraSettings.rotateSpeed}
                    onChange={(e) => updateCameraSettings({ rotateSpeed: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Zoomkänslighet:{' '}
                    <strong className="num">
                      {cameraSettings.zoomSpeed.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={cameraSettings.zoomSpeed}
                    onChange={(e) => updateCameraSettings({ zoomSpeed: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>
                    Panoreringskänslighet:{' '}
                    <strong className="num">
                      {cameraSettings.panSpeed.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×
                    </strong>
                  </span>
                  <input
                    type="range"
                    min={0.4}
                    max={2.0}
                    step={0.1}
                    value={cameraSettings.panSpeed}
                    onChange={(e) => updateCameraSettings({ panSpeed: Number(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span>Ovanifrån-körkamera (orientering)</span>
                  <select
                    value={cameraSettings.topCamFollowHeading ? 'heading' : 'north'}
                    onChange={(e) => updateCameraSettings({ topCamFollowHeading: e.target.value === 'heading' })}
                  >
                    <option value="north">Fast kartorientering (Nord upp)</option>
                    <option value="heading">Fordonets färdriktning upp</option>
                  </select>
                </label>
              </div>
              <div className="cam-settings-checks">
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.damping}
                    onChange={(e) => updateCameraSettings({ damping: e.target.checked })}
                  />{' '}
                  Mjuk kameradämpning vid lastkajen (OrbitControls)
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.driveFreeLook}
                    onChange={(e) => updateCameraSettings({ driveFreeLook: e.target.checked })}
                  />{' '}
                  Fri kamerarotation (dra med mus/finger) &amp; mushjulszoom i Provkörning och Truckläge
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.driveAutoCenter}
                    disabled={!cameraSettings.driveFreeLook}
                    onChange={(e) => updateCameraSettings({ driveAutoCenter: e.target.checked })}
                  />{' '}
                  Återcentrera fri körkamera mjukt mot färdriktningen under färd
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={cameraSettings.invertY}
                    onChange={(e) => updateCameraSettings({ invertY: e.target.checked })}
                  />{' '}
                  Invertera vertikal styrning (upp/ned) vid fri kamerarotation
                </label>
              </div>
              <div className="small muted" style={{ marginTop: 6 }}>
                Tips: tryck <kbd>0</kbd> eller <kbd>Home</kbd> (eller dubbelklicka i körvyn) för att direkt centrera kameran. När Musratt (<kbd>N</kbd>) är aktiv pausas fri musrotation automatiskt.
              </div>
            </div>
            {(p.onExportFleetBackup || p.onImportFleetBackup) && (
              <div className="panel" aria-label="Säkerhetskopiering och flytt">
                <h2>Säkerhetskopiering &amp; Flytt (Windows ↔ iPad)</h2>
                <p className="small muted" style={{ marginTop: 0 }}>
                  Exportera alla dina egna fordon, egna släpprofiler, vågprotokoll och sparade scenarier i en enda
                  JSON-fil för säkerhetskopiering eller flytt mellan Windows-dator och iPad Pro. Vid import slås nya
                  poster ihop utan att radera befintliga eller ändra inbyggda fordonsprofiler.
                </p>
                <div className="small muted num" style={{ marginBottom: 8 }}>
                  Lagrat på denna enhet: <strong>{customVehicleCount}</strong> egna fordon ·{' '}
                  <strong>{customTrailerCount}</strong> egna släp · <strong>{customSemiCount}</strong> egna påhängsvagnar ·{' '}
                  <strong>{cargoPresetCount}</strong> egna godsmallar · <strong>{measurements.length}</strong> vågmätningar ·{' '}
                  <strong>{p.savedScenarioCount ?? 0}</strong> sparade scenarier
                </div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  {p.onExportFleetBackup && (
                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => {
                        p.onExportFleetBackup?.();
                        setBackupFeedback({ kind: 'ok', text: 'Exporterade Åkeribackup (JSON).' });
                      }}
                    >
                      Exportera Åkeribackup (JSON)
                    </button>
                  )}
                  {p.onImportFleetBackup && (
                    <>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => {
                          setBackupFeedback(null);
                          backupFileRef.current?.click();
                        }}
                      >
                        Importera Åkeribackup (JSON)…
                      </button>
                      <input
                        ref={backupFileRef}
                        type="file"
                        accept="application/json"
                        hidden
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (!f || !p.onImportFleetBackup) return;
                          try {
                            const res = p.onImportFleetBackup(await f.text());
                            if (res.errors.length > 0) {
                              setBackupFeedback({ kind: 'err', text: res.errors.join(' ') });
                            } else if (res.summary) {
                              const s = res.summary;
                              const parts = [
                                `+${s.addedVehicles} fordon`,
                                `+${s.addedTrailers} släp`,
                                `+${s.addedSemis} påhängsvagnar`,
                                `+${s.addedCargoPresets} godsmallar`,
                                `+${s.addedMeasurements} vågmätningar`,
                                `+${s.addedScenarios} scenarier`,
                              ];
                              const skipped =
                                s.skippedVehicles +
                                s.skippedTrailers +
                                s.skippedSemis +
                                s.skippedCargoPresets +
                                s.skippedMeasurements +
                                s.skippedScenarios;
                              setBackupFeedback({
                                kind: 'ok',
                                text: `Importerade: ${parts.join(', ')}${skipped > 0 ? ` (${skipped} redan befintliga hoppades över)` : ''}.`,
                                warnings: s.warnings.length ? s.warnings : undefined,
                              });
                            }
                          } catch (err) {
                            setBackupFeedback({
                              kind: 'err',
                              text: `Kunde inte läsa backupfilen: ${(err as Error).message}`,
                            });
                          }
                        }}
                      />
                    </>
                  )}
                </div>
                {backupFeedback && (
                  <div
                    className={`notice ${backupFeedback.kind === 'err' ? 'err' : 'ok'}`}
                    role={backupFeedback.kind === 'err' ? 'alert' : 'status'}
                    style={{ marginTop: 8 }}
                  >
                    <div>{backupFeedback.text}</div>
                    {backupFeedback.warnings && backupFeedback.warnings.length > 0 && (
                      <ul className="small" style={{ margin: '4px 0 0 18px', padding: 0 }}>
                        {backupFeedback.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
            <ControlsHelp />
            <InfoPanel />
          </div>
        </Overlay>
      )}
      {activeContract && !mission && !testDrive && !depart && menu === null && (
        <div className="dock-contract-banner" role="region" aria-label="Aktivt kontrakt">
          <span>
            <strong>📋 {activeContract.title}</strong> ({activeContract.customer}) ·{' '}
            {getRouteById(activeContract.routeId).shortName} · ETA{' '}
            {Math.floor(activeContract.targetTime_s / 60)}:{String(activeContract.targetTime_s % 60).padStart(2, '0')}
            {activeContract.maxPeakG != null ? ` · ≤ ${activeContract.maxPeakG.toFixed(2).replace('.', ',')} g` : ''}
          </span>
          <button
            type="button"
            className="btn primary small"
            onClick={() => p.onStartRoute(activeContract.routeId)}
          >
            Kör kontrakt
          </button>
          <button
            type="button"
            className="btn ghost small"
            onClick={p.onCancelContract}
            title="Avbryt aktivt kontrakt"
          >
            Avbryt
          </button>
        </div>
      )}
      {menu === 'career' && (
        <CareerModal
          initialTab={careerTab}
          selectedRouteId={selectedRouteId}
          routeEventsEnabled={routeEventsEnabled}
          career={career}
          activeContract={activeContract}
          onSelectRoute={p.onSelectRoute}
          onToggleEvents={p.onToggleRouteEvents}
          onStartRoute={(id) => {
            p.onSelectRoute(id);
            p.onStartRoute(id);
          }}
          onAcceptContract={p.onAcceptContract}
          onRefreshContracts={p.onRefreshContracts}
          onWorkshopService={p.onWorkshopService}
          onBuyUpgrade={p.onBuyUpgrade}
          onChangeFuelBlend={p.onChangeFuelBlend}
          onResetCareer={p.onResetCareer}
          onClose={() => setMenu(null)}
        />
      )}
      {printOpen && (
        <PrintLoadSheet
          version={version}
          scenarioName={scenario.name}
          vehicle={vehicle}
          roadClass={scenario.roadClass}
          lifted={scenario.liftedAxles}
          items={scenario.items}
          analysis={analysis}
          securing={securing}
          lashing={lashing}
          stf_daN={effSec.stf}
          directLc_daN={effSec.direct ? (effSec.directLc ?? 2000) : null}
          needsFrictionCertificate={frictionOption(effSec.frictionId).needsCertificate}
          unload={unload}
          trainUnload={p.trainUnload}
          trailerSecuring={p.trailerSecuring}
          hctUnitSecurings={p.hctUnitSecurings ?? undefined}
          ekipage={ekipage}
          trailerItems={trailerItemsRaw}
          hctAnalysis={hctAnalysis}
          hctUnitItems={hctUnitItems}
          doubleDeck={truckDoubleDeck}
          thermoWall={truckThermoWall}
          trailerDoubleDeck={trailerDoubleDeck}
          trailerThermoWall={trailerThermoWall}
          chassisNote={
            chassisLabModified
              ? `Beräkningen bygger på ändrade axellägen från Chassi- & axellabbet (${vehicle.axles
                  .map((a) => `${a.id} ${a.position_mm.toLocaleString('sv-SE')} mm`)
                  .join(', ')}${activeTrailerOverride ? ', samt flyttade släpaxlar' : ''}). Detta är inte fordonets registrerade chassi.`
              : null
          }
          onClose={p.onClosePrint}
        />
      )}
    </>
  );
}
