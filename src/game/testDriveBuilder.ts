/**
 * Bygger komplett 4-DOF-specifikation (TestDriveSpec) för provkörning på gården och ruttläge.
 *
 * Ren, UI-oberoende beräkningsmodul som samlar:
 * - axellaster och längsgående lastöverföring (ax = 1 m/s²),
 * - rullstyvhet, tröghetsmoment och styrskrubb (computeHandlingMetrics / turningScrub),
 * - alternativ parameteruppsättning när stödaxel kan lyftas/sänkas live under körning (altLifted),
 * - kopplingslast från ekipage/HCT, lastsäkringskonfiguration och kontrakts-/flottadata.
 */
import { analyze } from '../analysis';
import type { DoubleDeckConfig } from '../cargo/doubleDeck';
import { DEFAULT_FLOOR_HEIGHT_M, type Scenario } from '../cargo/scenario';
import type { ThermoWallConfig } from '../cargo/thermoWall';
import type { CargoItem } from '../cargo/types';
import type { FreightContract } from './contracts';
import type { TrackId } from './drivingTests';
import type { Mission } from './missions';
import type { RouteId, RouteSecuringConfig } from './route';
import type { DriveCarParams } from '../physics/drive';
import { computeHandlingMetrics, type HandlingMetrics } from '../physics/inertia';
import type { ArticulatedUnitSpec, HctPresetId } from '../physics/multiArticulation';
import type { resolvePowertrain } from '../physics/powertrain';
import { cargoDirectionLimit, cargoForwardLimit, cargoLateralLimit } from '../physics/road';
import type { SecuringResult } from '../physics/securing';
import { rolloverThreshold } from '../physics/stability';
import type { TrafficDensity } from '../physics/traffic';
import type { TrailerPresetId, TrailerSpec } from '../physics/trailer';
import { turningScrub } from '../physics/turning';
import type { PointLoad } from '../physics/types';
import { G } from '../physics/units';
import type { WindPresetId } from '../physics/wind';
import type { HctEvaluationResult } from '../regulations/hct';
import type { EkipageAnalysis, HctCombinationAnalysis, HctEquipmentPremises, LoadableTrailerId } from '../trailerUnit';
import type { TrailerChassisOverride } from '../vehicles/chassisLab';
import type { CustomSemiProfile } from '../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';

/** Inställningar och 4-DOF chassidata för provkörningen på gården och ruttläge. */
export interface TestDriveSpec {
  id: number;
  params: DriveCarParams;
  /** Alternativ parameteruppsättning för att kunna lyfta/sänka stödaxeln live under provkörningen */
  altLifted?: {
    axleId: string;
    initiallyLifted: boolean;
    paramsWhenLifted: DriveCarParams;
    paramsWhenDown: DriveCarParams;
  } | null;
  cargoMu: number;
  barU: number | null;
  floorHeight_m: number;
  rollDegPerG: number;
  rollSource: string;
  kF: number;
  kR: number;
  limF: number;
  limR: number;
  /** Förvalt typsläp vid start av provkörning (t.ex. 'box12' i Uppdrag 14) */
  defaultTrailer?: TrailerPresetId;
  /** Förvald sidvind vid start av provkörning (t.ex. 'storm' i Uppdrag 15) */
  defaultWind?: WindPresetId;
  /** Förvald bana vid start av provkörning (t.ex. 'split_mu' i Uppdrag 16) */
  defaultTrack?: TrackId;
  /** Vertikal stödlast S [kg] som redan ingår i params.mass_kg (undviker dubbelräkning när typsläp kopplas) */
  couplingIncludedInTruckMass_kg?: number;
  /** Verklig lastad släpspecifikation från ekipagelastning vid Kajport B (ersätter förvalspreset i provkörningen) */
  loadedTrailerSpec?: TrailerSpec | null;
  /** Ruttläge ("Från kaj till kund", "Vinterfjället", "E4 Fjärrexpressen" m.fl.) */
  routeMode?: boolean;
  /** Vald svensk rutt (standard 'kaj_till_kund') */
  routeId?: RouteId;
  /** Aktivera dynamiska väghändelser (ATK-kameror, TMA-vägarbeten, korsande älg) */
  routeEventsEnabled?: boolean;
  /** Förvald AI-trafiktäthet i ruttläget */
  trafficDensity?: TrafficDensity;
  /** Aktivt 1–3-ledat vändskive-/HCT-ekipage (semi136, nordic27, bdouble32, adouble34) */
  hctPresetId?: HctPresetId | null;
  /** Upplösta enhetsspecifikationer för 3D-fysik & modeller (inkl. ev. egna påhängsvagnar) */
  hctUnitSpecs?: readonly ArticulatedUnitSpec[];
  /** Enhetsmassor [kg] i ordning framifrån → bakåt för HCT-ekipaget */
  hctUnitMasses_kg?: number[];
  /** Sammanvägd tyngdpunktshöjd över mark per HCT-enhet [m] (tara + last, för F15) */
  hctUnitCogHeights_m?: number[];
  /** Sammanvägt tyngdpunktsavstånd bakom främre koppling per HCT-enhet [m] (tara + last, för P1) */
  hctUnitCogFromHitch_m?: number[];
  /** Lastade kollin per HCT-enhet (för live-vägning vid Polisens kontrollplats & nyttolast i rapport) */
  hctUnitItems?: Record<string, CargoItem[]>;
  /** Valfria egna registrerade påhängsvagnar per slot (för Polisens flygande vägning och brokontroll i ruttläget) */
  routeCustomSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  /** Vändskive-/kopplingsläge [m] för live-analys */
  hctCouplingPos_m?: number | null;
  /** Totallängd för fordon/ekipage [m] (för BK2-bro och 24 m / 34,5 m längdkontroll) */
  hctTotalLength_m?: number;
  /** HCT-regelutvärdering (TSFS 2025:17) för Polisens flygande kontroll */
  hctEvalResult?: HctEvaluationResult | null;
  /** Aktivt lastbart typsläp & dess kollin (för live-vägning i ruttläget) */
  routeTrailerId?: LoadableTrailerId | null;
  routeTrailerItems?: CargoItem[];
  routeTrailerOverride?: TrailerChassisOverride | null;
  /** Valfri aktiv egen släpprofil (för Polisens flygande vägning och brokontroll i ruttläget) */
  routeCustomTrailer?: CustomTrailerProfile | null;
  /** Kopia av lastade kollin (inkl. stoppnummer) för live-delavlastning vid Stopp 1 i ruttläget */
  routeCargoItems?: CargoItem[];
  /** Spelarens (eller uppdragets) lastsäkringsinställningar för Polisens flygande kontroll */
  routeSecuring?: RouteSecuringConfig | null;
  /** Uttalade HCT-utrustningspremisser (endast uppdrag/kontrakt med följesedel; null i fritt läge) */
  hctPremises?: HctEquipmentPremises | null;
  /** Aktivt åkerikontrakt från Frakttavlan (ETA-mål & ev. max G-kraft) */
  activeContract?: FreightContract | null;
  /** Aktivt däckmönsterdjup från åkeriflottan [mm] (matas direkt in i vattenplaning/grepp) */
  fleetTreadDepth_mm?: number | null;
}

export interface BuildTestDriveInput {
  driveId: number;
  vehicle: VehicleProfile;
  scenario: Scenario;
  resolvedPowertrain: ReturnType<typeof resolvePowertrain>;
  lifted: string[];
  roadMu: number;
  cargoMu: number;
  securing: SecuringResult;
  lashed: Set<string>;
  mission: Mission | null;
  missionExtras: PointLoad[];
  ekipage: EkipageAnalysis | null;
  customTrailer?: CustomTrailerProfile | null;
  customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
  hctAnalysis: HctCombinationAnalysis | null;
  hctPremises: HctEquipmentPremises | null;
  truckDoubleDeck?: DoubleDeckConfig | null;
  truckThermoWall?: ThermoWallConfig | null;
  routeMode?: boolean;
  routeIdOverride?: RouteId;
  selectedRouteId: RouteId;
  routeEventsEnabled: boolean;
  routeSecuring: RouteSecuringConfig;
  activeContract: FreightContract | null;
  fleetTreadDepth_mm: number | null;
}

export function buildTestDriveSpec(input: BuildTestDriveInput): { spec: TestDriveSpec; handling: HandlingMetrics } {
  const {
    driveId,
    vehicle,
    scenario,
    resolvedPowertrain,
    lifted,
    roadMu,
    cargoMu,
    securing,
    lashed,
    mission,
    missionExtras,
    ekipage,
    customTrailer,
    customSemis,
    hctAnalysis,
    hctPremises,
    truckDoubleDeck,
    truckThermoWall,
    routeMode = false,
    routeIdOverride,
    selectedRouteId,
    routeEventsEnabled,
    routeSecuring,
    activeContract,
    fleetTreadDepth_mm,
  } = input;

  const dims = vehicle.dimensions;
  const frontArea = ((dims?.width_mm ?? 2550) / 1000) * ((dims?.height_mm ?? 4000) / 1000);
  const a1 = vehicle.axles[0]!;
  const driveAx = vehicle.axles.find((x) => x.driven) ?? vehicle.axles[1] ?? a1;
  const tagAx = vehicle.axles.find((x) => !x.driven && x.id !== a1.id) ?? null;
  const cLeft = cargoDirectionLimit(scenario.items, securing, 'left', lashed);
  const cRight = cargoDirectionLimit(scenario.items, securing, 'right', lashed);
  const cFwd = cargoForwardLimit(scenario.items, securing, lashed);
  const cargoAyLim = cargoLateralLimit(scenario.items, securing, lashed)?.ay ?? null;

  const buildParamsFor = (liftedList: string[]) => {
    const opts = {
      roadClass: scenario.roadClass,
      lifted: liftedList,
      extraLoads: [...missionExtras, ...(ekipage?.couplingExtraLoads ?? []), ...(hctAnalysis?.tractorCouplingLoads ?? [])],
      doubleDeck: truckDoubleDeck,
      thermoWall: truckThermoWall,
    };
    const a = analyze(vehicle, scenario.items, { ...opts, samples: 0 });
    const acc = analyze(vehicle, scenario.items, { ...opts, samples: 0, quasiStatic: { gradeRad: 0, ax: 1, ay: 0 } });
    const driven = new Set(vehicle.axles.filter((x) => x.driven).map((x) => x.id));
    const loadOf = (an: typeof a, id: string) => an.axles.find((x) => x.id === id)?.load ?? 0;
    const rearOf = (an: typeof a) => vehicle.axles.slice(1).reduce((sum, x) => sum + loadOf(an, x.id), 0);
    const nonDrivenRearIds = vehicle.axles.slice(1).filter((x) => !x.driven).map((x) => x.id);
    const nonDrivenRearOf = (an: typeof a) =>
      an.axles.filter((x) => nonDrivenRearIds.includes(x.id) && !x.lifted).reduce((sum, x) => sum + x.load, 0);

    const driveLoad = a.axles.filter((x) => driven.has(x.id) && !x.lifted).reduce((sum, x) => sum + x.load, 0);
    const driveLoadPerAx = acc.ok
      ? acc.axles.filter((x) => driven.has(x.id) && !x.lifted).reduce((sum, x) => sum + x.load, 0) - driveLoad
      : 0;
    const rearNonDrivenLoad = nonDrivenRearOf(a);
    const rearNonDrivenLoadPerAx = acc.ok ? nonDrivenRearOf(acc) - rearNonDrivenLoad : 0;
    const kF = loadOf(acc, a1.id) - loadOf(a, a1.id);
    const kR = rearOf(acc) - rearOf(a);
    const wheelbase = (a.theoreticalWheelbase ?? vehicle.axles.at(-1)!.position_mm - a1.position_mm) / 1000;

    // I 4-DOF-provkörningen är lastfall och 3D-tyngdpunkt kända: frikoppla okänt externt 0,46/0,41 g-tak
    // (rolloverEstimate behålls i profilen och i statiska curveLimit/Dynamikfliken).
    const rollFor = rolloverThreshold(vehicle, scenario.items, opts);
    const rollLeft = rollFor.leftTurn;
    const rollRight = rollFor.rightTurn;
    const rolloverAy = rollLeft === null || rollRight === null ? null : Math.min(rollLeft, rollRight);

    const handling = computeHandlingMetrics(vehicle, scenario.items, a, liftedList);
    const axleMap = Object.fromEntries(a.axles.map((x) => [x.id, x.load]));
    const scrub = turningScrub(vehicle, axleMap, liftedList, roadMu);
    const scrubArm_kgm = scrub && roadMu > 1e-6 ? scrub.scrubMoment_Nm / (roadMu * G) : 0;

    const params: DriveCarParams = {
      mass_kg: a.gross.nominal,
      power_kW: resolvedPowertrain.power_kW,
      driveLoad_kg: driveLoad,
      driveLoadPerAx,
      frontLoad_kg: loadOf(a, a1.id),
      frontLoadPerAx: kF,
      rearNonDrivenLoad_kg: rearNonDrivenLoad,
      rearNonDrivenLoadPerAx,
      wheelbase,
      mu: roadMu,
      frontArea,
      rolloverAy,
      rolloverLeftAy: rollLeft,
      rolloverRightAy: rollRight,
      wheelLiftAy: null,
      cargoAy: cargoAyLim,
      cargoLeftAy: cLeft?.accel ?? null,
      cargoRightAy: cRight?.accel ?? null,
      cargoAx: cFwd?.ax ?? null,
      engineBrake_kW: resolvedPowertrain.engineBrake_kW,
      powertrain: resolvedPowertrain,
      chassis: {
        a_m: handling.mass.a_m,
        b_m: handling.mass.b_m,
        izz_kgm2: handling.mass.izz_kgm2,
        ixx_kgm2: handling.mass.ixx_kgm2,
        iyy_kgm2: handling.mass.iyy_kgm2,
        rollArm_m: handling.mass.rollArm_m,
        cogHeight_m: handling.mass.cog.z,
        cogY_m: handling.mass.cog.y,
        rollStiffness_NmPerRad: handling.rollStiffness_NmPerRad,
        frontRollStiffnessShare: handling.frontRollStiffnessShare,
        rollDamping_NmsPerRad: handling.rollDamping_NmsPerRad,
        frontTrack_m: (a1.trackWidth_mm ?? 2050) / 1000,
        rearTrack_m: (driveAx.trackWidth_mm ?? 1830) / 1000,
        frontTwin: a1.twinTyres === true,
        driveTwin: driveAx.twinTyres === true,
        tagTwin: tagAx?.twinTyres === true,
        tagSteered: tagAx?.steered === true,
        scrubArm_kgm,
        engineBrakeCurve: resolvedPowertrain.engineBrakeCurve,
      },
    };
    return { params, handling, kF, kR };
  };

  const cur = buildParamsFor(lifted);
  const liftableTag = !mission?.liftLocked ? vehicle.axles.find((x) => x.liftable && !x.driven) ?? null : null;
  let altLifted: TestDriveSpec['altLifted'] = null;
  if (liftableTag) {
    const initiallyLifted = lifted.includes(liftableTag.id);
    const otherList = initiallyLifted ? lifted.filter((x) => x !== liftableTag.id) : [...lifted, liftableTag.id];
    const other = buildParamsFor(otherList);
    altLifted = {
      axleId: liftableTag.id,
      initiallyLifted,
      paramsWhenLifted: initiallyLifted ? cur.params : other.params,
      paramsWhenDown: initiallyLifted ? other.params : cur.params,
    };
  }

  const limF = a1.technicalMax_kg ?? 10000;
  const limR =
    vehicle.groups[1]?.technicalMax_kg ??
    (vehicle.axles.length === 2 ? (vehicle.axles[1]?.technicalMax_kg ?? 11500) : 19000);
  const floorHeight_m =
    vehicle.cargoSpace.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : vehicle.cargoSpace.floorHeight_mm / 1000;

  const spec: TestDriveSpec = {
    id: driveId,
    params: cur.params,
    altLifted,
    cargoMu,
    barU: securing.bar?.u ?? null,
    floorHeight_m,
    rollDegPerG: cur.handling.rollGradient_degPerG,
    rollSource: cur.handling.rollSource,
    kF: cur.kF,
    kR: cur.kR,
    limF,
    limR,
    defaultTrailer: scenario.hctPresetId ? 'none' : (scenario.trailerId ?? mission?.defaultTrailer),
    defaultWind: mission?.defaultWind,
    defaultTrack: routeMode ? 'dock' : mission?.defaultTrack,
    couplingIncludedInTruckMass_kg: hctAnalysis
      ? Math.max(0, hctAnalysis.cascade.tractorCouplingLoad_kg)
      : ekipage
        ? Math.max(0, ekipage.couplingLoad_kg)
        : (mission?.couplingLoad_kg ?? 0),
    loadedTrailerSpec: scenario.hctPresetId ? null : (ekipage?.loadedSpec ?? null),
    routeMode,
    routeId: routeMode ? (routeIdOverride ?? mission?.routeId ?? selectedRouteId) : undefined,
    routeEventsEnabled,
    trafficDensity: mission?.trafficDensity ?? 'normal',
    hctPresetId: scenario.hctPresetId ?? null,
    hctUnitSpecs: hctAnalysis?.resolvedUnits,
    hctUnitMasses_kg: hctAnalysis?.unitMasses_kg,
    hctUnitCogHeights_m: hctAnalysis?.unitCogHeights_m,
    hctUnitCogFromHitch_m: hctAnalysis?.unitCogFromHitch_m,
    hctUnitItems: scenario.hctPresetId ? scenario.hctUnitItems : undefined,
    routeCustomSemis: scenario.hctPresetId ? (customSemis ?? null) : null,
    hctCouplingPos_m: scenario.couplingPos_m ?? null,
    hctTotalLength_m: hctAnalysis?.totalLength_m,
    hctEvalResult: hctAnalysis?.hct ?? null,
    routeTrailerId: !scenario.hctPresetId && scenario.trailerId ? scenario.trailerId : null,
    routeTrailerItems: !scenario.hctPresetId && scenario.trailerId ? scenario.trailerItems : undefined,
    routeTrailerOverride:
      !scenario.hctPresetId && scenario.trailerId ? (scenario.chassisLab?.trailer?.[scenario.trailerId] ?? null) : null,
    routeCustomTrailer: !scenario.hctPresetId && scenario.trailerId ? (customTrailer ?? null) : null,
    routeCargoItems: scenario.items,
    routeSecuring,
    hctPremises,
    activeContract:
      routeMode && !mission && activeContract && activeContract.routeId === (routeIdOverride ?? selectedRouteId)
        ? activeContract
        : null,
    fleetTreadDepth_mm: routeMode && !mission ? fleetTreadDepth_mm : null,
  };
  return { spec, handling: cur.handling };
}
