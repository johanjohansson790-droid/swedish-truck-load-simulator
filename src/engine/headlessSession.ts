/**
 * Motoroberoende headless-session för Lastsimulator (Unreal Engine 5 / Puerts V8 / C++20-testbänk).
 *
 * Orkestrerar projektets verifierade fysik- och regelmoduler utan något beroende mot React, Three.js
 * eller webbläsar-API:er. Hålls 100 % synkad med webb-/PWA-versionen eftersom samma domänmoduler anropas.
 */
import { analyze } from '../analysis';
import { canPlace, clampToSpace, snapCm } from '../cargo/collision';
import {
  DEFAULT_FLOOR_HEIGHT_M,
  cargoSpaceOf,
  defaultScenarioCMO123,
  defaultScenarioEAO533,
  defaultScenarioFor,
  makePallet,
  type Scenario,
} from '../cargo/scenario';
import { footprint, type CargoItem } from '../cargo/types';
import { canReachPlace, canTakeOut, openSides, type AccessSide } from '../game/access';
import type { FreightContract } from '../game/contracts';
import { TRACK_PRESETS, type TrackId } from '../game/drivingTests';
import {
  buildRouteReport,
  computeFuelStep_l,
  computeRoutePayloadTon,
  computeSurfaceAudioLevels,
  evaluateBridgeCrossing,
  evaluateRouteInspection,
  evaluateStop1Live,
  getRouteById,
  initRouteRunState,
  projectOntoRoute,
  routeGravelAt,
  routeIsoClassAt,
  routeLocalMuAt,
  routeRoadSurfaceImpulse_m,
  routeWeatherAt,
  routeWindAt,
  routeWorldPoint,
  sampleRouteAt,
  type RouteDefinition,
  type RouteReport,
  type RouteRunState,
  type RouteSecuringConfig,
} from '../game/route';
import { initRouteEventsState, stepRouteEvents, type RouteEventsState, type RouteEventsStepResult } from '../game/routeEvents';
import {
  analyzeRouteTelemetry,
  createTelemetryRecorder,
  recordTelemetrySample,
  type EcoCoachReport,
  type RouteTelemetryRecorder,
} from '../game/telemetry';
import { buildTestDriveSpec, type TestDriveSpec } from '../game/testDriveBuilder';
import { initCargoDyn, stepCargoDyn, type CargoDynState } from '../physics/cargoDynamics';
import {
  DRIVE_TEST,
  forwardVector,
  stepDrive,
  type DriveCarParams,
  type DriveInput,
  type DriveOutput,
  type DriveState,
} from '../physics/drive';
import {
  FORKLIFT_SPECS,
  forkLoadWorldPos,
  initForkliftState,
  stepForklift,
  type ForkliftInput,
  type ForkliftOutput,
  type ForkliftState,
} from '../physics/forklift';
import { lashingPlan, lashedIds } from '../physics/lashing';
import {
  initMultiArticulationState,
  stepMultiArticulation,
  type ArticulatedUnitSpec,
  type HctPresetId,
  type MultiArticulationState,
} from '../physics/multiArticulation';
import { resolvePowertrain } from '../physics/powertrain';
import { ROAD, type RoadSurface } from '../physics/road';
import { DIRS, SECURING_DEFAULTS, securingAnalysis } from '../physics/securing';
import { initSloshSystem, stepSloshSystem, type SloshSystemState } from '../physics/slosh';
import {
  initSuspensionState,
  isoRoadElevation,
  stepSuspension,
  type IsoRoadClass,
  type SuspensionState,
} from '../physics/suspension';
import { effectiveTagSteered } from '../physics/tractionAssist';
import { initTrafficState, stepTraffic, type TrafficDensity, type TrafficState } from '../physics/traffic';
import {
  TRAILER_PRESETS,
  initTrailerState,
  stepTrailer,
  type TrailerPresetId,
  type TrailerSpec,
  type TrailerState,
} from '../physics/trailer';
import { ackermannAngles, rearSteerAngle } from '../physics/turning';
import { computeTyreDeflection, type BlowoutWheel } from '../physics/tyres';
import { G } from '../physics/units';
import { computeWindForces, gustAtTime, type BodyAeroGeom } from '../physics/wind';
import { worst, type CheckStatus, type Evaluation } from '../regulations/evaluate';
import { analyzeEkipage, analyzeHctCombination, resolveHctUnits, type LoadableTrailerId } from '../trailerUnit';
import { CMO123 } from '../vehicles/profiles/CMO123';
import { EAO533 } from '../vehicles/profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from '../vehicles/profiles/TYP_DRAGBIL_6X4';
import type { CustomSemiProfile } from '../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';
import {
  STLS_ENGINE_PROTOCOL_VERSION,
  type StlsArticulatedUnitVisualState,
  type StlsAudioCue,
  type StlsAxleVisualState,
  type StlsCargoVisualState,
  type StlsDockSceneSnapshot,
  type StlsDriveAudioFrame,
  type StlsDriveFrameSnapshot,
  type StlsDriveTickInput,
  type StlsGoldenVectorSuite,
  type StlsRouteCompleteOutcome,
  type StlsSessionAnalyses,
  type StlsSessionConfig,
  type StlsStartDriveOptions,
  type StlsTimeOfDay,
} from './protocol';

const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);

function worstOf(statuses: readonly CheckStatus[]): CheckStatus {
  return statuses.reduce<CheckStatus>((acc, cur) => worst(acc, cur), 'ok');
}

function overallStatusOf(ev: Evaluation | null): CheckStatus {
  if (!ev) return 'indeterminate';
  return worst(ev.legal, ev.technical);
}

function axleStatusFromEval(ev: Evaluation | null, axleId: string): CheckStatus {
  if (!ev) return 'indeterminate';
  const relevant = ev.checks.filter(
    (c) =>
      c.category !== 'advisory' &&
      (c.id.includes(`.${axleId}`) || c.id.endsWith(`_${axleId}`) || c.id === `axle_${axleId}` || c.label.includes(axleId)),
  );
  if (relevant.length === 0) return 'ok';
  return worstOf(relevant.map((c) => c.status));
}

function defaultTrailerPresetFromLoadable(id: LoadableTrailerId | null): TrailerPresetId {
  if (!id) return 'none';
  if (id === 'box12' || id === 'box18' || id === 'full32' || id === 'full38') return id;
  return 'none';
}

interface ActiveDriveRuntime {
  spec: TestDriveSpec;
  params: DriveCarParams;
  state: DriveState;
  lastOut: DriveOutput | null;
  suspension: SuspensionState;
  cargoDyn: CargoDynState;
  slosh: SloshSystemState;
  trailerSpec: TrailerSpec | null;
  trailerState: TrailerState | null;
  hctPresetId: HctPresetId | null;
  hctUnits: readonly ArticulatedUnitSpec[];
  hctState: MultiArticulationState | null;
  route: RouteDefinition | null;
  routeItems: CargoItem[];
  routeStartPayloadTon: number;
  routeRun: RouteRunState | null;
  routeTel: RouteTelemetryRecorder | null;
  routeReport: RouteReport | null;
  ecoCoach: EcoCoachReport | null;
  routeOutcome: StlsRouteCompleteOutcome | null;
  routeEvents: RouteEventsState | null;
  lastRouteEvent: RouteEventsStepResult | null;
  traffic: TrafficState | null;
  trafficDensity: TrafficDensity;
  toastText: string | null;
  toastUntil_s: number;
  pendingAudioCue: StlsAudioCue;
  provingTrackId: TrackId;
  provingDefaultGradePct: number;
  elapsed_s: number;
  travelled_m: number;
  cabRoll_rad: number;
  cabRollVel: number;
  cabPitch_rad: number;
  cabPitchVel: number;
  cabSeatHeave_m: number;
  cabSeatVel: number;
  lastCargoRollImpulse_Nms: number;
  lastCargoPitchImpulse_Nms: number;
  activeBlowout: BlowoutWheel;
  ambientTemp_C: number;
  lastWindDir_rad: number;
  lastBridgeJointBump: boolean;
  fleetTreadDepth_mm: number;
}

export class StlsHeadlessEngine {
  private vehicle: VehicleProfile;
  private scenario: Scenario;
  private lifted: string[];
  private roadSurface: RoadSurface;
  private cargoMu: number;
  private bodyStrength: NonNullable<StlsSessionConfig['bodyStrength']>;
  private doubleDeck: StlsSessionConfig['doubleDeck'];
  private thermoWall: StlsSessionConfig['thermoWall'];
  private trailerId: TrailerPresetId;
  private loadableTrailerId: LoadableTrailerId | null;
  private trailerItems: CargoItem[];
  private customTrailer: CustomTrailerProfile | null;
  private hctPresetId: HctPresetId | null;
  private hctUnitItems: Record<string, CargoItem[]>;
  private customSemis: Partial<Record<string, CustomSemiProfile>> | null;
  private hctPremises: NonNullable<StlsSessionConfig['hctPremises']> | null;
  private routeSecuring: RouteSecuringConfig | null;
  private activeContract: FreightContract | null;
  private fleetTreadDepth_mm: number;
  private timeOfDay: StlsTimeOfDay;
  private onRouteCompleted: StlsSessionConfig['onRouteCompleted'];
  private forklift: ForkliftState;
  private forkliftToast: string | null = null;
  private drive: ActiveDriveRuntime | null = null;

  constructor(cfg: StlsSessionConfig = {}) {
    this.vehicle = cfg.vehicle ?? CMO123;
    this.scenario = cfg.scenario ?? defaultScenarioFor(this.vehicle.id);
    this.lifted = [...(cfg.lifted ?? [])];
    this.roadSurface = cfg.roadSurface ?? 'dry';
    this.cargoMu = cfg.cargoMu ?? SECURING_DEFAULTS.mu;
    this.bodyStrength = cfg.bodyStrength ?? 'unknown';
    this.doubleDeck = cfg.doubleDeck ?? null;
    this.thermoWall = cfg.thermoWall ?? null;
    this.loadableTrailerId = cfg.loadableTrailerId ?? null;
    this.trailerId = cfg.trailerId ?? defaultTrailerPresetFromLoadable(this.loadableTrailerId);
    this.trailerItems = cfg.trailerItems ? cfg.trailerItems.map((x) => ({ ...x })) : [];
    this.customTrailer = cfg.customTrailer ?? null;
    this.hctPresetId = cfg.hctPresetId ?? null;
    this.hctUnitItems = cfg.hctUnitItems ? { ...cfg.hctUnitItems } : {};
    this.customSemis = cfg.customSemis ?? null;
    this.hctPremises = cfg.hctPremises ?? null;
    this.routeSecuring = cfg.routeSecuring ?? null;
    this.activeContract = cfg.activeContract ?? null;
    this.fleetTreadDepth_mm = cfg.fleetTreadDepth_mm ?? 10;
    this.timeOfDay = cfg.timeOfDay ?? 'day';
    this.onRouteCompleted = cfg.onRouteCompleted;
    this.forklift = initForkliftState(cfg.forkliftKind ?? 'counterbalance', 4.5, 0, 4.2, -Math.PI / 2);
  }

  public getVehicle(): VehicleProfile {
    return this.vehicle;
  }

  public getScenario(): Scenario {
    return this.scenario;
  }

  public setVehicle(profile: VehicleProfile, scenario?: Scenario): void {
    this.vehicle = profile;
    this.scenario = scenario ?? defaultScenarioFor(profile.id);
    this.lifted = [];
    this.drive = null;
  }

  public setScenario(scenario: Scenario): void {
    this.scenario = scenario;
    this.drive = null;
  }

  public setLifted(axleIds: string[]): void {
    this.lifted = [...axleIds];
  }

  public setTimeOfDay(tod: StlsTimeOfDay): void {
    this.timeOfDay = tod;
  }

  public setRoadSurface(surface: RoadSurface): void {
    this.roadSurface = surface;
  }

  public setCargoSecuring(mu: number, bodyStrength: NonNullable<StlsSessionConfig['bodyStrength']>): void {
    this.cargoMu = mu;
    this.bodyStrength = bodyStrength;
  }

  public setTrailer(trailerId: TrailerPresetId, loadableTrailerId: LoadableTrailerId | null = null, items: CargoItem[] = []): void {
    this.trailerId = trailerId;
    this.loadableTrailerId = loadableTrailerId;
    this.trailerItems = items.map((x) => ({ ...x }));
    if (trailerId !== 'none') this.hctPresetId = null;
    this.drive = null;
  }

  public setHctPreset(
    presetId: HctPresetId | null,
    unitItems: Record<string, CargoItem[]> = {},
    premises: StlsSessionConfig['hctPremises'] = null,
  ): void {
    this.hctPresetId = presetId;
    this.hctUnitItems = { ...unitItems };
    this.hctPremises = premises ?? null;
    if (presetId) {
      this.trailerId = 'none';
      this.loadableTrailerId = null;
    }
    this.drive = null;
  }

  /** Växlar lyftbar stödaxel (t.ex. A3) i både kaj- och körläge. */
  public toggleTagAxleLift(): string[] {
    const liftable = this.vehicle.axles.find((a) => a.liftable);
    if (!liftable) return [...this.lifted];
    if (this.lifted.includes(liftable.id)) {
      this.lifted = this.lifted.filter((id) => id !== liftable.id);
    } else {
      this.lifted = [...this.lifted, liftable.id];
    }
    if (this.drive) {
      this.setDriveToast(
        this.lifted.includes(liftable.id)
          ? `Stödaxel ${liftable.id} lyft (ökat drivaxeltryck).`
          : `Stödaxel ${liftable.id} sänkt (normalt boggiläge).`,
        3.5,
      );
    }
    return [...this.lifted];
  }

  /** Växlar AI-trafiktäthet under aktiv rutt (normal → dense → none). */
  public cycleTrafficDensity(): TrafficDensity {
    if (!this.drive?.route) return 'none';
    const order: TrafficDensity[] = ['normal', 'dense', 'none'];
    const next = order[(order.indexOf(this.drive.trafficDensity) + 1) % order.length]!;
    this.drive.trafficDensity = next;
    this.drive.traffic = initTrafficState(this.drive.route, next);
    const lbl = next === 'dense' ? 'Tät' : next === 'none' ? 'Avstängd' : 'Normal';
    this.setDriveToast(`AI-trafik: ${lbl}`, 3.0);
    return next;
  }

  /** Snabbhopp på fristående provbana (dock / moose / brake / circle / slalom / hill_climb / downhill_fade m.fl.). */
  public jumpToTrack(trackId: TrackId): StlsDriveFrameSnapshot {
    if (!this.drive || this.drive.route) {
      this.startDrive({ routeMode: false });
    }
    const d = this.drive!;
    const preset = TRACK_PRESETS.find((t) => t.id === trackId) ?? TRACK_PRESETS[0]!;
    const [fx, fz] = forwardVector(preset.heading);
    const a1Off = d.params.wheelbase;
    d.state = {
      ...d.state,
      x: preset.frontX - a1Off * fx,
      z: preset.frontZ - a1Off * fz,
      heading: preset.heading,
      v: preset.startV,
      steer: 0,
      vy: 0,
      yawRate: 0,
      ay: 0,
      roll: 0,
      rollRate: 0,
      pitch: 0,
      pitchRate: 0,
      brakeTemp_C: DRIVE_TEST.ambientTemp_C,
      airPressure_bar: 10.5,
      brakeChamber: 0,
    };
    d.lastOut = null;
    d.provingTrackId = preset.id;
    d.provingDefaultGradePct = preset.defaultGradePct ?? 0;
    this.reinitArticulatedForCurrentState(d);
    this.setDriveToast(`Provbana: ${preset.label} — ${preset.hint}`, 5.0);
    return this.buildDriveFrameSnapshot(0, 0, false, 0, 0, Math.PI / 2, 0, 0, 0, 0);
  }

  public getLastRouteReport(): RouteReport | null {
    return this.drive?.routeReport ?? null;
  }

  private setDriveToast(msg: string, duration_s = 6.0): void {
    if (!this.drive) return;
    this.drive.toastText = msg;
    this.drive.toastUntil_s = this.drive.elapsed_s + duration_s;
  }

  private reinitArticulatedForCurrentState(d: ActiveDriveRuntime): void {
    const hitchPos_m =
      this.vehicle.coupling?.position_mm != null
        ? this.vehicle.coupling.position_mm / 1000
        : (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 1000 + 1.8;
    const cogX_m = d.params.chassis ? d.params.chassis.a_m : (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 2000;
    const hitchBehindCog_m = hitchPos_m - cogX_m;

    if (d.hctPresetId && d.hctUnits.length > 0) {
      const [fx, fz] = forwardVector(d.state.heading);
      const hitchBehindRef = hitchPos_m - d.params.wheelbase;
      d.hctState = initMultiArticulationState(
        d.hctPresetId,
        d.state.x - hitchBehindRef * fx,
        d.state.z - hitchBehindRef * fz,
        d.state.heading,
        d.hctUnits,
      );
    } else if (d.trailerSpec) {
      d.trailerState = initTrailerState(d.state.x, d.state.z, d.state.heading, hitchBehindCog_m, d.trailerSpec);
    }
  }

  private buildDockArticulatedUnits(
    ekipage: StlsSessionAnalyses['ekipage'],
  ): StlsArticulatedUnitVisualState[] {
    const units: StlsArticulatedUnitVisualState[] = [];
    const hitchPos_m =
      this.vehicle.coupling?.position_mm != null
        ? this.vehicle.coupling.position_mm / 1000
        : (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 1000 + 1.8;
    const a1Off = (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 1000;
    const rearRefX = a1Off;

    if (this.hctPresetId) {
      const hctSpecs = resolveHctUnits(this.hctPresetId, this.customSemis);
      const hctSt = initMultiArticulationState(this.hctPresetId, hitchPos_m, 0, 0, hctSpecs);
      for (let i = 0; i < hctSt.units.length; i++) {
        const up = hctSt.units[i]!;
        const us = hctSpecs[i];
        const axleDist = us?.hitchToAxle_m ?? 6.5;
        units.push({
          unitId: up.id,
          label: us?.label ?? up.id,
          kind: us?.kind === 'dolly' ? 'dolly' : us?.kind === 'link_trailer' ? 'link' : 'semitrailer',
          hitchPos_m: { x: up.hitchX, y: 0, z: up.hitchZ },
          pos_m: { x: up.hitchX + axleDist, y: 0, z: up.hitchZ },
          heading_rad: 0,
          pitch_rad: 0,
          roll_rad: 0,
          dollyHeading_rad: null,
          brakeTemp_C: DRIVE_TEST.ambientTemp_C,
          rollRatio: 0,
          axleLoads_kg: [],
        });
      }
    } else if (this.trailerId !== 'none') {
      const trSpec = ekipage?.loadedSpec ?? TRAILER_PRESETS[this.trailerId];
      const trSt = initTrailerState(rearRefX, 0, 0, hitchPos_m - rearRefX, trSpec);
      const kind = trSpec.kind ?? 'center_axle';
      const refX = kind === 'full_trailer' ? (trSt.turntableX ?? trSt.hitchX) : trSt.hitchX;
      units.push({
        unitId: trSpec.id,
        label: trSpec.label,
        kind,
        hitchPos_m: { x: trSt.hitchX, y: 0, z: trSt.hitchZ },
        pos_m: { x: refX + trSpec.hitchToAxle_m, y: 0, z: trSt.hitchZ },
        heading_rad: 0,
        pitch_rad: 0,
        roll_rad: 0,
        dollyHeading_rad: kind === 'full_trailer' ? 0 : null,
        brakeTemp_C: DRIVE_TEST.ambientTemp_C,
        rollRatio: 0,
        axleLoads_kg: [],
      });
    }
    return units;
  }

  public getAnalyses(samples = 0): StlsSessionAnalyses {
    let ekipage = null;
    let hct = null;
    let truckAnalysis;

    if (this.hctPresetId) {
      hct = analyzeHctCombination({
        tractor: this.vehicle,
        tractorItems: this.scenario.items,
        presetId: this.hctPresetId,
        unitItems: this.hctUnitItems,
        roadClass: this.scenario.roadClass,
        lifted: this.lifted,
        samples,
        equipmentPremises: this.hctPremises,
        customSemis: this.customSemis,
      });
      truckAnalysis = hct.tractorAnalysis;
    } else if (this.loadableTrailerId) {
      const res = analyzeEkipage({
        truck: this.vehicle,
        truckItems: this.scenario.items,
        trailerId: this.loadableTrailerId,
        trailerItems: this.trailerItems,
        roadClass: this.scenario.roadClass,
        lifted: this.lifted,
        samples,
        truckDoubleDeck: this.doubleDeck,
        truckThermoWall: this.thermoWall,
        customTrailer: this.customTrailer,
      });
      ekipage = res.ekipage;
      truckAnalysis = res.truckAnalysis;
    } else {
      truckAnalysis = analyze(this.vehicle, this.scenario.items, {
        roadClass: this.scenario.roadClass,
        lifted: this.lifted,
        samples,
        doubleDeck: this.doubleDeck,
        thermoWall: this.thermoWall,
      });
    }

    const space = cargoSpaceOf(this.vehicle);
    const securing = securingAnalysis(this.scenario.items, space, {
      mu: this.cargoMu,
      body: this.bodyStrength,
      payload_kg: this.vehicle.weights.payloadMax_kg,
      deckHeight_m: this.doubleDeck?.enabled ? this.doubleDeck.deckHeight_m : null,
    });

    return { truck: truckAnalysis, securing, ekipage, hct };
  }

  public getDockSnapshot(): StlsDockSceneSnapshot {
    const { truck, securing, ekipage } = this.getAnalyses(0);
    const space = cargoSpaceOf(this.vehicle);
    const plan = lashingPlan(this.scenario.items, space, securing, { stf_daN: 500 });

    const axles: StlsAxleVisualState[] = this.vehicle.axles.map((ax) => {
      const a = truck.axles.find((x) => x.id === ax.id);
      const load = a?.load ?? 0;
      const lifted = a?.lifted ?? this.lifted.includes(ax.id);
      const halfLoad = lifted ? 0 : load / 2;
      const isTwin = ax.twinTyres === true;
      const deflL = computeTyreDeflection(a?.left ?? halfLoad, DRIVE_TEST.wheelRadius_m, isTwin).deflection_m;
      const deflR = computeTyreDeflection(a?.right ?? halfLoad, DRIVE_TEST.wheelRadius_m, isTwin).deflection_m;
      return {
        id: ax.id,
        label: ax.label,
        x_m: ax.position_mm / 1000,
        driven: ax.driven,
        steered: ax.steered,
        liftable: ax.liftable,
        lifted,
        steerLeft_rad: 0,
        steerRight_rad: 0,
        wheelSpin_rad: 0,
        suspensionCompression_m: 0,
        tyreDeflectionLeft_m: deflL,
        tyreDeflectionRight_m: deflR,
        axleRoll_rad: 0,
        brakeTemp_C: DRIVE_TEST.ambientTemp_C,
        tyreTemp_C: DRIVE_TEST.ambientTemp_C,
        load_kg: load,
        leftLoad_kg: a?.left ?? null,
        rightLoad_kg: a?.right ?? null,
        status: axleStatusFromEval(truck.evaluation, ax.id),
      };
    });

    const cargoItems: StlsCargoVisualState[] = this.scenario.items.map((it) => {
      const f = footprint(it);
      return {
        id: it.id,
        name: it.name,
        kind: it.kind,
        loaded: it.loaded && it.id !== this.forklift.carriedId,
        mass_kg: it.mass,
        u_m: it.u,
        v_m: it.v,
        w_m: it.w,
        length_m: f.u1 - f.u0,
        width_m: f.v1 - f.v0,
        height_m: it.height,
        rotated: it.rotated,
        tiltRoll_rad: 0,
        tiltPitch_rad: 0,
        rollAngle_rad: 0,
        shifted: false,
        tipped: false,
        sloshTiltX_rad: it.kind === 'IBC' ? 0 : null,
        sloshTiltY_rad: it.kind === 'IBC' ? 0 : null,
      };
    });

    const anyNeedsSecuring =
      DIRS.some((d) => securing.needs[d] > 0) || securing.tipping > 0 || securing.rolling > 0;
    const anyUnknownWall =
      DIRS.some((d) => securing.walls[d].ok === null && securing.walls[d].load_N > 0) ||
      securing.rollUnknown > 0;
    const securingOk: boolean | null = anyNeedsSecuring ? false : anyUnknownWall ? null : true;

    const dims = this.vehicle.dimensions;
    return {
      protocolVersion: STLS_ENGINE_PROTOCOL_VERSION,
      vehicleId: this.vehicle.id,
      registration: this.vehicle.registration,
      vehicleName: `${this.vehicle.make} ${this.vehicle.model}`.trim(),
      roadClass: this.scenario.roadClass,
      roadSurface: this.roadSurface,
      dimensions_m: {
        length: dims?.length_mm != null ? dims.length_mm / 1000 : null,
        width: dims?.width_mm != null ? dims.width_mm / 1000 : null,
        height: dims?.height_mm != null ? dims.height_mm / 1000 : null,
        cargoFrontFromA1: this.vehicle.cargoSpace.front_mm / 1000,
        cargoLength: space.length,
        cargoWidth: space.width,
        cargoInteriorHeight: this.vehicle.cargoSpace.height_mm !== null ? this.vehicle.cargoSpace.height_mm / 1000 : null,
        floorHeight:
          this.vehicle.cargoSpace.floorHeight_mm !== null
            ? this.vehicle.cargoSpace.floorHeight_mm / 1000
            : DEFAULT_FLOOR_HEIGHT_M,
      },
      axles,
      cargoItems,
      articulatedUnits: this.buildDockArticulatedUnits(ekipage),
      overallStatus: overallStatusOf(truck.evaluation),
      gross_kg: truck.gross.nominal,
      payload_kg: truck.payload,
      remainingCapacity_kg: truck.remainingCapacity.kg,
      remainingLimitedBy: truck.remainingCapacity.limitedBy,
      cog_m: truck.cog ? { x: truck.cog.x / 1000, y: truck.cog.y / 1000, z: truck.cog.z / 1000 } : null,
      securingOk,
      securingStrapsTotal: Number.isFinite(plan.total) ? plan.total : 0,
      trailerId: this.trailerId,
      hctPresetId: this.hctPresetId,
      timeOfDay: this.timeOfDay,
      forklift: { ...this.forklift },
      forkliftToast: this.forkliftToast,
    };
  }

  public stepForklift(inp: ForkliftInput, dt_s: number): ForkliftOutput {
    const carried = this.forklift.carriedId
      ? this.scenario.items.find((it) => it.id === this.forklift.carriedId) ?? null
      : null;
    const out = stepForklift(
      this.forklift,
      { ...inp, carriedMass_kg: carried ? carried.mass : inp.carriedMass_kg },
      clamp(dt_s, 0, 0.05),
    );
    this.forklift = out.state;
    return out;
  }

  /**
   * Lyfter närmaste nåbara kolli på kajen/flaket eller ställer ner buret kolli på flaket/kajen
   * med exakt samma åtkomst- och kollisionsregler som grundspelets `forkliftController.ts`.
   */
  public toggleForkliftCarry(): { changed: boolean; items: CargoItem[]; toast: string } {
    const spec = FORKLIFT_SPECS[this.forklift.kind];
    if (this.forklift.tippedForward) {
      this.forklift = {
        ...this.forklift,
        v: 0,
        pitchRad: 0,
        tippedForward: false,
        forkHeight_m: spec.minForkY_m + 0.04,
        carriedId: null,
        carriedUnit: null,
      };
      this.forkliftToast = 'Trucken rätades upp och sänkte gafflarna.';
      return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
    }

    const space = cargoSpaceOf(this.vehicle);
    const frontX = this.vehicle.cargoSpace.front_mm / 1000;
    const floorY =
      this.vehicle.cargoSpace.floorHeight_mm !== null
        ? this.vehicle.cargoSpace.floorHeight_mm / 1000
        : DEFAULT_FLOOR_HEIGHT_M;
    const fw = forkLoadWorldPos(this.forklift);
    const rawAllowed = openSides(this.vehicle);
    const allowedSides: AccessSide[] = rawAllowed.length ? rawAllowed : ['rear'];

    if (!this.forklift.carriedId) {
      let best: { it: CargoItem; dist: number } | null = null;
      for (let idx = 0; idx < this.scenario.items.length; idx++) {
        const it = this.scenario.items[idx]!;
        let ix: number;
        let iy: number;
        let iz: number;
        if (it.loaded) {
          const f = footprint(it);
          ix = frontX + (f.u0 + f.u1) / 2;
          iy = floorY + it.w;
          iz = space.width / 2 - (f.v0 + f.v1) / 2;
        } else {
          ix = frontX + space.length + 2.6 + (idx % 4) * 1.45;
          iy = 0;
          iz = -2.4 + Math.floor(idx / 4) * 1.1;
        }
        const dXZ = Math.hypot(ix - fw.x, iz - fw.z);
        const dY = Math.abs(iy - fw.y);
        if (dXZ <= 2.6 && dY <= 1.25 && (!best || dXZ < best.dist)) {
          best = { it, dist: dXZ };
        }
      }
      if (!best) {
        this.forkliftToast = 'Inget kolli inom räckhåll — kör närmare med gafflarna i rätt höjd (Q/E).';
        return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
      }
      if (best.it.fixed) {
        this.forkliftToast = `${best.it.name} är fastlåst och får inte flyttas.`;
        return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
      }
      if (best.it.loaded) {
        const check = canTakeOut(best.it, this.scenario.items, space, allowedSides);
        if (!check.ok) {
          this.forkliftToast = `${best.it.name} blockeras av ${check.blockedBy[0]?.name ?? 'annat kolli'}.`;
          return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
        }
      }
      this.forklift = { ...this.forklift, carriedId: best.it.id, carriedUnit: 'truck' };
      this.forkliftToast = `Lyfte ${best.it.name} (${Math.round(best.it.mass)} kg) — kör till flaket eller kajen och tryck Mellanslag.`;
      return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
    }

    // Släpp buret kolli
    const carried = this.scenario.items.find((it) => it.id === this.forklift.carriedId);
    if (!carried) {
      this.forklift = { ...this.forklift, carriedId: null, carriedUnit: null };
      this.forkliftToast = 'Gafflarna är tomma.';
      return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
    }

    const lu = carried.rotated ? carried.width : carried.length;
    const lv = carried.rotated ? carried.length : carried.width;
    const overDeck =
      fw.x >= frontX - 0.35 &&
      fw.x <= frontX + space.length + 0.35 &&
      Math.abs(fw.z) <= space.width / 2 + 0.35 &&
      fw.y >= floorY - 0.65;

    if (overDeck) {
      const rawU = fw.x - frontX - lu / 2;
      const rawV = space.width / 2 - fw.z - lv / 2;
      const cl = clampToSpace(carried, snapCm(rawU), snapCm(rawV), space);
      const others = this.scenario.items.filter((x) => x.id !== carried.id);
      const okFit = canPlace({ ...carried, loaded: true, w: 0 }, cl.u, cl.v, others, space, carried.rotated);
      const reachRes = canReachPlace({ ...carried, loaded: true }, cl.u, cl.v, others, space, allowedSides);
      if (!okFit || !reachRes.ok) {
        this.forkliftToast = 'Platsen på flaket är upptagen eller blockerad — justera positionen.';
        return { changed: false, items: this.scenario.items, toast: this.forkliftToast };
      }
      const nextItems = this.scenario.items.map((x) =>
        x.id === carried.id ? { ...x, loaded: true, u: cl.u, v: cl.v, w: 0 } : x,
      );
      this.scenario = { ...this.scenario, items: nextItems };
      this.forklift = { ...this.forklift, carriedId: null, carriedUnit: null };
      this.forkliftToast = `Ställde ${carried.name} på flaket (u=${cl.u.toFixed(2)} m, v=${cl.v.toFixed(2)} m).`;
      return { changed: true, items: nextItems, toast: this.forkliftToast };
    }

    // Ställ av på lastkajen
    const nextItems = this.scenario.items.map((x) => (x.id === carried.id ? { ...x, loaded: false } : x));
    this.scenario = { ...this.scenario, items: nextItems };
    this.forklift = { ...this.forklift, carriedId: null, carriedUnit: null };
    this.forkliftToast = `Ställde av ${carried.name} på lastkajen.`;
    return { changed: true, items: nextItems, toast: this.forkliftToast };
  }

  public startDrive(opts: StlsStartDriveOptions = {}): StlsDriveFrameSnapshot {
    const { truck, securing, ekipage, hct } = this.getAnalyses(0);
    const space = cargoSpaceOf(this.vehicle);
    const plan = lashingPlan(this.scenario.items, space, securing, { stf_daN: 500 });
    const lashed = lashedIds(plan);
    const resolvedPowertrain = resolvePowertrain(this.vehicle);
    const roadMu = ROAD[this.roadSurface].mu;
    const routeMode = Boolean(opts.routeMode);
    const routeId = opts.routeId ?? 'kaj_till_kund';
    const route = routeMode ? getRouteById(routeId) : null;
    const effectiveTread = opts.fleetTreadDepth_mm ?? this.fleetTreadDepth_mm ?? 10;

    const { spec } = buildTestDriveSpec({
      driveId: 1,
      vehicle: this.vehicle,
      scenario: this.scenario,
      resolvedPowertrain,
      lifted: this.lifted,
      roadMu,
      cargoMu: this.cargoMu,
      securing,
      lashed,
      mission: null,
      missionExtras: [],
      ekipage,
      customTrailer: this.customTrailer,
      customSemis: this.customSemis,
      hctAnalysis: hct,
      hctPremises: this.hctPremises,
      truckDoubleDeck: this.doubleDeck,
      truckThermoWall: this.thermoWall,
      routeMode,
      routeIdOverride: routeId,
      selectedRouteId: routeId,
      routeEventsEnabled: opts.routeEventsEnabled ?? true,
      routeSecuring: this.routeSecuring ?? {
        body: this.bodyStrength,
        lashOn: false,
        stf_daN: 500,
        lc_daN: 2000,
        doubleDeck: this.doubleDeck ?? null,
        thermoWall: this.thermoWall ?? null,
      },
      activeContract: this.activeContract,
      fleetTreadDepth_mm: effectiveTread,
    });

    const trainLenStart =
      spec.hctTotalLength_m ??
      (this.trailerId !== 'none' ? 24.5 : (this.vehicle.dimensions?.length_mm ?? 9900) / 1000);
    const startS = route ? Math.max(16, Math.ceil(trainLenStart + 8)) : 0;
    const startPt = route
      ? routeWorldPoint(route, startS, route.laneOffset_m)
      : { x: 0, y: 0, z: 0, heading: 0, gradePct: 0 };
    const initSpeed = opts.initialSpeed_ms ?? 0;

    const [sFx, sFz] = forwardVector(startPt.heading);
    const a1Off = spec.params.wheelbase;

    const state: DriveState = {
      x: route ? startPt.x - a1Off * sFx : startPt.x,
      z: route ? startPt.z - a1Off * sFz : startPt.z,
      heading: startPt.heading,
      v: initSpeed,
      steer: 0,
      vy: 0,
      yawRate: 0,
      ay: 0,
      roll: 0,
      rollRate: 0,
      pitch: 0,
      pitchRate: 0,
      gear: 1,
      rpm: 650,
      brakeTemp_C: DRIVE_TEST.ambientTemp_C,
      tyreTemp_C: 45,
      airPressure_bar: 10.5,
      brakeChamber: 0,
      compressorOn: false,
    };

    const rollAxisHeight_m = spec.params.chassis ? spec.params.chassis.cogHeight_m - spec.params.chassis.rollArm_m : 0.72;
    const totalGross_kg = Math.max(1000, truck.gross.nominal);
    const routeItems: CargoItem[] = this.scenario.items.map((it) => ({ ...it }));
    const cargoDyn = initCargoDyn({
      items: routeItems,
      space,
      mu: this.cargoMu,
      lashed,
      barU: spec.barU,
      floorHeight_m: spec.floorHeight_m,
      rollAxisHeight_m,
      totalVehicleMass_kg: totalGross_kg,
    });

    const slosh = initSloshSystem(routeItems, totalGross_kg, spec.floorHeight_m, rollAxisHeight_m);
    const ambientTemp_C =
      route?.id === 'vinterfjall'
        ? -12
        : route?.id === 'norrland_skog'
          ? 2
          : route?.id === 'e4_hct'
            ? 11
            : this.roadSurface === 'snow' || this.roadSurface === 'ice'
              ? -6
              : 14;
    state.tyreTemp_C = Math.max(ambientTemp_C + 10, 12);

    const hitchPos_m =
      this.vehicle.coupling?.position_mm != null
        ? this.vehicle.coupling.position_mm / 1000
        : (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 1000 + 1.8;
    const cogX_m = spec.params.chassis ? spec.params.chassis.a_m : (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 2000;
    const hitchBehindCog_m = hitchPos_m - cogX_m;

    let trailerSpec: TrailerSpec | null = null;
    let trailerState: TrailerState | null = null;
    let hctUnits: readonly ArticulatedUnitSpec[] = [];
    let hctState: MultiArticulationState | null = null;

    if (this.hctPresetId) {
      hctUnits = resolveHctUnits(this.hctPresetId, this.customSemis);
      const [fx, fz] = forwardVector(state.heading);
      const rearRefX = spec.params.wheelbase;
      const hitchBehindRef = hitchPos_m - rearRefX;
      hctState = initMultiArticulationState(
        this.hctPresetId,
        state.x - hitchBehindRef * fx,
        state.z - hitchBehindRef * fz,
        state.heading,
        hctUnits,
      );
    } else if (this.trailerId !== 'none') {
      trailerSpec = ekipage?.loadedSpec ?? TRAILER_PRESETS[this.trailerId];
      trailerState = initTrailerState(state.x, state.z, state.heading, hitchBehindCog_m, trailerSpec);
    }

    const fuelKind = resolvedPowertrain.fuelKind === 'lng' ? 'lng' : 'diesel';
    const routeRun = route
      ? initRouteRunState(routeItems.some((it) => it.loaded && it.stop === 1), fuelKind, route)
      : null;
    if (routeRun) routeRun.s = startS;
    const routeStartPayloadTon = computeRoutePayloadTon({
      truckItems: routeItems,
      hctUnitItems: this.hctPresetId ? this.hctUnitItems : null,
      trailerItems: !this.hctPresetId && this.loadableTrailerId ? this.trailerItems : null,
    });
    const trafficDensity: TrafficDensity = opts.trafficDensity ?? 'normal';

    this.drive = {
      spec,
      params: spec.params,
      state,
      lastOut: null,
      suspension: initSuspensionState(),
      cargoDyn,
      slosh,
      trailerSpec,
      trailerState,
      hctPresetId: this.hctPresetId,
      hctUnits,
      hctState,
      route,
      routeItems,
      routeStartPayloadTon,
      routeRun,
      routeTel: route ? createTelemetryRecorder(30) : null,
      routeReport: null,
      ecoCoach: null,
      routeOutcome: null,
      routeEvents: route ? initRouteEventsState(route, opts.routeEventsEnabled ?? true) : null,
      lastRouteEvent: null,
      traffic: route ? initTrafficState(route, trafficDensity) : null,
      trafficDensity,
      toastText: route
        ? `${route.name}: kör ut på rutten — följ skyltar, Stopp 1, kontrollplats och mål!`
        : 'Provbana redo: tryck 7–0 för snabbhopp (Kaj / Älgtest / Bromstest / Slalom).',
      toastUntil_s: 6.5,
      pendingAudioCue: 'none',
      provingTrackId: 'dock',
      provingDefaultGradePct: 0,
      elapsed_s: 0,
      travelled_m: 0,
      cabRoll_rad: 0,
      cabRollVel: 0,
      cabPitch_rad: 0,
      cabPitchVel: 0,
      cabSeatHeave_m: 0,
      cabSeatVel: 0,
      lastCargoRollImpulse_Nms: 0,
      lastCargoPitchImpulse_Nms: 0,
      activeBlowout: 'none',
      ambientTemp_C,
      lastWindDir_rad: Math.PI / 2,
      lastBridgeJointBump: false,
      fleetTreadDepth_mm: effectiveTread,
    };

    return this.buildDriveFrameSnapshot(0, 0, false, startPt.y, 0, Math.PI / 2, 0, 0, 0, 0);
  }

  /** Växla eller sätt valfri live-däckpunktering (övningsläge för spindelbultsdrag & nödhantering). */
  public triggerBlowout(wheel: BlowoutWheel): BlowoutWheel {
    if (!this.drive) return 'none';
    this.drive.activeBlowout = wheel;
    if (wheel === 'none') {
      this.setDriveToast('Däck återställt (normalt lufttryck)', 3.5);
    } else {
      const label =
        wheel === 'FL' ? 'VÄNSTER FRAM (VF)' : wheel === 'FR' ? 'HÖGER FRAM (HF)' : wheel === 'RL' ? 'VÄNSTER BAK (VB)' : 'HÖGER BAK (HB)';
      this.setDriveToast(`DÄCKPUNKTERING ${label} — håll stadigt i ratten och bromsa mjukt!`, 6.0);
      this.drive.pendingAudioCue = 'collision';
    }
    return this.drive.activeBlowout;
  }

  public stepDrive(inp: StlsDriveTickInput): StlsDriveFrameSnapshot {
    if (!this.drive) this.startDrive();
    const d = this.drive!;
    const dt = clamp(inp.dt_s, 0, 0.05);
    if (dt <= 1e-7) {
      return this.buildDriveFrameSnapshot(
        inp.throttle,
        inp.brake,
        Boolean(inp.reverse),
        0,
        inp.windSpeed_ms ?? 0,
        inp.windDir_rad ?? d.lastWindDir_rad,
        0,
        0,
        0,
        inp.waterDepth_mm ?? 0,
      );
    }

    const p = d.params;
    const prev = d.state;
    const [fx, fz] = forwardVector(prev.heading);
    const lx = Math.sin(prev.heading);
    const lz = Math.cos(prev.heading);
    const a1Off = p.wheelbase;

    // 1. Rutt- och underlagsvärden (eller direkt från UE5-raycast)
    let elevY = inp.groundElevation_m ?? 0;
    let slopePct = inp.groundSlope_pct ?? d.provingDefaultGradePct;
    let localMu = inp.surfaceMuOverride ?? ROAD[this.roadSurface].mu;
    let muLeft = inp.muLeft ?? localMu;
    let muRight = inp.muRight ?? localMu;
    let isoClass: IsoRoadClass = 'A';
    let waterDepth = inp.waterDepth_mm ?? (this.roadSurface === 'wet' ? 2.0 : 0);
    let gravelLevel = 0;
    let weatherWetness = this.roadSurface === 'wet' ? 1 : 0;
    let weatherFogBoost = 0;
    let windSpeed = inp.windSpeed_ms ?? 0;
    const windDir_rad = inp.windDir_rad ?? Math.PI / 2;
    let routeBump = 0;
    let routeS = 0;
    let bridgeJointBump = false;

    if (d.route) {
      const proj = projectOntoRoute(d.route, prev.x + a1Off * fx, prev.z + a1Off * fz);
      routeS = proj.s;
      const sample = sampleRouteAt(d.route, routeS);
      elevY = inp.groundElevation_m ?? sample.y;
      slopePct = inp.groundSlope_pct ?? sample.gradePct;
      isoClass = routeIsoClassAt(routeS, d.route);
      routeBump = routeRoadSurfaceImpulse_m(routeS, d.route);
      if (d.route.bridgeJoints_s && Math.abs(prev.v) > 2.0) {
        for (const jS of d.route.bridgeJoints_s) {
          if (Math.abs(routeS - jS) <= 1.2) {
            routeBump += 0.028;
            bridgeJointBump = true;
            break;
          }
        }
      }
      const localMuInfo = routeLocalMuAt(routeS, ROAD[this.roadSurface].mu, d.route);
      localMu = inp.surfaceMuOverride ?? localMuInfo.mu;
      muLeft = inp.muLeft ?? localMu;
      muRight = inp.muRight ?? localMu;

      // Split-μ när höger/vänster hjulpar driver ut mot vägren / snövall
      if (inp.muLeft == null && inp.muRight == null && !proj.onBk4Bypass) {
        const halfRoad = d.route.roadWidth_m * 0.5;
        const shoulderMu = d.route.id === 'vinterfjall' ? Math.min(localMu, 0.16) : Math.min(localMu, 0.34);
        if (proj.lateralOffset_m > halfRoad - 1.15) {
          muRight = shoulderMu;
        } else if (proj.lateralOffset_m < -(halfRoad - 1.15)) {
          muLeft = shoulderMu;
        }
      }

      const weather = routeWeatherAt(routeS, d.route);
      if (weather) {
        weatherWetness = Math.max(weatherWetness, weather.wetness);
        waterDepth = Math.max(waterDepth, weather.waterDepth_mm);
        weatherFogBoost = weather.fogDensityBoost;
      }
      const windZone = routeWindAt(routeS, d.route);
      const evtWind = d.lastRouteEvent?.extraWindSpeed_ms ?? 0;
      const zoneWindBase = Math.max(windZone?.windSpeed_ms ?? 0, evtWind);
      if (zoneWindBase > 0.1 && inp.windSpeed_ms == null) {
        windSpeed = gustAtTime(zoneWindBase, zoneWindBase * 0.28, d.elapsed_s);
      }
      const gravel = routeGravelAt(routeS, d.route);
      if (gravel.isGravel) gravelLevel = clamp(Math.abs(prev.v) / 14, 0, 1);
    }
    d.lastWindDir_rad = windDir_rad;
    d.lastBridgeJointBump = bridgeJointBump;

    // 2. 2-DOF vertikal fjädring med sann vänster/höger hjulspårssampling (ISO 8608 + broskarvar)
    const a1Profile = this.vehicle.axles[0];
    const driveProfile = this.vehicle.axles.find((ax) => ax.driven) ?? this.vehicle.axles[1] ?? a1Profile;
    const tagProfile = this.vehicle.axles.find((ax) => !ax.driven && ax.id !== a1Profile?.id) ?? null;
    const frontTrack_m = (a1Profile?.trackWidth_mm ?? 2040) / 1000;
    const rearTrack_m = (driveProfile?.trackWidth_mm ?? 1850) / 1000;
    const htF = frontTrack_m * 0.5;
    const htR = rearTrack_m * 0.5;

    const a1X = prev.x + a1Off * fx;
    const a1Z = prev.z + a1Off * fz;
    const rearX = prev.x;
    const rearZ = prev.z;
    const tagOffBehindDrive =
      tagProfile && driveProfile ? Math.max(0.8, (tagProfile.position_mm - driveProfile.position_mm) / 1000) : 1.35;
    const tagX = prev.x - tagOffBehindDrive * fx;
    const tagZ = prev.z - tagOffBehindDrive * fz;

    const suspOut = stepSuspension(
      d.suspension,
      {
        frontLeftRoad_m: isoRoadElevation(a1X + lx * htF, a1Z + lz * htF, isoClass) + routeBump,
        frontRightRoad_m: isoRoadElevation(a1X - lx * htF, a1Z - lz * htF, isoClass) + routeBump,
        driveLeftRoad_m: isoRoadElevation(rearX + lx * htR, rearZ + lz * htR, isoClass) + routeBump * 0.65,
        driveRightRoad_m: isoRoadElevation(rearX - lx * htR, rearZ - lz * htR, isoClass) + routeBump * 0.65,
        tagLeftRoad_m: isoRoadElevation(tagX + lx * htR, tagZ + lz * htR, isoClass) + routeBump * 0.5,
        tagRightRoad_m: isoRoadElevation(tagX - lx * htR, tagZ - lz * htR, isoClass) + routeBump * 0.5,
        frontLoad_kg: p.frontLoad_kg ?? 6500,
        driveLoad_kg: p.driveLoad_kg,
        tagLoad_kg: p.rearNonDrivenLoad_kg ?? 0,
        a_m: p.chassis?.a_m ?? p.wheelbase * 0.55,
        b_m: p.chassis?.b_m ?? p.wheelbase * 0.45,
        frontTrack_m,
        rearTrack_m,
        frontTwin: a1Profile?.twinTyres === true,
        driveTwin: driveProfile?.twinTyres !== false,
        tagTwin: tagProfile?.twinTyres === true,
      },
      dt,
    );
    d.suspension = suspOut.state;

    // 3. Eventuellt kopplat släp eller 1–3-ledat HCT-ekipage
    let externalMass_kg = 0;
    let externalLongForce_N = 0;
    let externalHoldForce_N = 0;
    let externalLatForce_N = 0;
    let externalYawTorque_Nm = 0;
    let externalLatMass_kg = 0;
    let externalHitchArm_m = 0;
    let externalHitchVertForce_N = 0;
    let externalRollThreat = 0;

    const hitchPos_m =
      this.vehicle.coupling?.position_mm != null
        ? this.vehicle.coupling.position_mm / 1000
        : (this.vehicle.axles.at(-1)?.position_mm ?? 5000) / 1000 + 1.8;
    const cogX_m = p.chassis?.a_m ?? p.wheelbase * 0.55;
    const hitchBehindCog_m = hitchPos_m - cogX_m;

    if (d.hctState && d.hctUnits.length > 0) {
      const hitchBehindRef = hitchPos_m - p.wheelbase;
      const hx = prev.x - hitchBehindRef * fx;
      const hz = prev.z - hitchBehindRef * fz;
      const hctOut = stepMultiArticulation(
        d.hctState,
        {
          hitchX: hx,
          hitchZ: hz,
          tractorHeading: prev.heading,
          tractorSpeed_ms: prev.v,
          tractorAy_ms2: d.lastOut?.ay ?? 0,
          tractorYawRate_rads: prev.yawRate ?? 0,
          tractorVy_ms: prev.vy ?? 0,
          tractorAx_ms2: d.lastOut?.ax ?? 0,
          tractorYawAcc_rads2: d.lastOut?.yawAcc ?? 0,
          hitchBehindRef_m: hitchBehindRef,
          hitchBehindCog_m,
          unitCogFromHitch_m: d.spec.hctUnitCogFromHitch_m,
          unitCogHeight_m: d.spec.hctUnitCogHeights_m,
          couplingIncludedInTruckMass_kg: d.spec.couplingIncludedInTruckMass_kg ?? 0,
          brake: inp.brake,
          mu: localMu,
          dollyLocked: Boolean(inp.dollyLocked),
          stretchBrake: inp.trailerStretchBrake ?? 0,
          supplyPressure_bar: prev.airPressure_bar ?? 10.5,
          windSpeed_ms: windSpeed,
          windDir_rad,
          waterDepth_mm: waterDepth,
          treadDepth_mm: d.fleetTreadDepth_mm,
        },
        d.spec.hctUnitMasses_kg ?? d.hctUnits.map((u) => u.tare_kg),
        dt,
        d.hctUnits,
      );
      d.hctState = hctOut.state;
      externalMass_kg = hctOut.trailedMass_kg;
      externalLongForce_N = hctOut.hitchLongForce_N;
      externalHoldForce_N = hctOut.hitchHoldForce_N;
      externalLatForce_N = hctOut.hitchLatForceNonInertial_N;
      externalYawTorque_Nm = hctOut.hitchYawTorqueNonInertial_Nm;
      externalLatMass_kg = hctOut.hitchLatMass_kg;
      externalHitchArm_m = hitchBehindCog_m;
      externalRollThreat = hctOut.maxRollThreat;
    } else if (d.trailerState && d.trailerSpec) {
      const trOut = stepTrailer(
        d.trailerState,
        {
          x: prev.x,
          z: prev.z,
          heading: prev.heading,
          v: prev.v,
          vy: prev.vy ?? 0,
          yawRate: prev.yawRate ?? 0,
          ax: d.lastOut?.ax ?? 0,
          ay: d.lastOut?.ay ?? 0,
          yawAcc: d.lastOut?.yawAcc ?? 0,
          hitchBehindCog_m,
          brakeInput: inp.brake,
          stretchBrakeInput: inp.trailerStretchBrake ?? 0,
          mu: localMu,
          gradePct: slopePct,
          escEnabled: inp.escEnabled ?? true,
          usePneumatics: true,
          supplyPressure_bar: prev.airPressure_bar ?? 10.5,
          waterDepth_mm: waterDepth,
          treadDepth_mm: d.fleetTreadDepth_mm,
          dollyLocked: Boolean(inp.dollyLocked),
        },
        d.trailerSpec,
        dt,
      );
      d.trailerState = trOut.state;
      externalMass_kg = Math.max(0, d.trailerSpec.mass_kg - (d.spec.couplingIncludedInTruckMass_kg ?? 0));
      externalLongForce_N = trOut.out.hitchLongForce_N;
      externalHoldForce_N = trOut.out.hitchHoldForce_N;
      externalLatForce_N = trOut.out.hitchLatForceNonInertial_N;
      externalYawTorque_Nm = trOut.out.hitchYawTorqueNonInertial_Nm;
      externalLatMass_kg = trOut.out.hitchLatMass_kg;
      externalHitchArm_m = hitchBehindCog_m;
      externalHitchVertForce_N = trOut.out.hitchVertForce_N;
      externalRollThreat = trOut.out.rollRatio;
    }

    // 3b. Aerodynamisk sidvind & stormbyar på dragbilens skåp + hytt (broar & kalfjäll)
    let windRollTorque_Nm = 0;
    if (windSpeed > 0.25) {
      const cargoSpace = cargoSpaceOf(this.vehicle);
      const bodyLen_m = cargoSpace.length + 2.3;
      const bodyHgt_m = Math.max(2.6, (this.vehicle.dimensions?.height_mm ?? 3800) / 1000 - 0.55);
      const aeroGeom: BodyAeroGeom = {
        sideArea_m2: bodyLen_m * bodyHgt_m,
        cpX_m: this.vehicle.cargoSpace.front_mm / 1000 + cargoSpace.length * 0.45,
        cpZ_m: d.spec.floorHeight_m + bodyHgt_m * 0.48,
      };
      const rollAxisZ_m = p.chassis ? p.chassis.cogHeight_m - p.chassis.rollArm_m : 0.72;
      const windRes = computeWindForces(windSpeed, windDir_rad, prev.heading, prev.v, aeroGeom, cogX_m, rollAxisZ_m);
      externalLatForce_N += windRes.latForce_N;
      externalYawTorque_Nm += windRes.yawTorque_Nm;
      externalLongForce_N += windRes.longForce_N;
      windRollTorque_Nm = windRes.rollTorque_Nm;
    }

    // 4. 4-DOF dragbil (med tvåvägs IBC-skvalp, godskollisions-impulser, sidvind, Split-μ, klimat & punktering)
    const retarderVal =
      inp.retarderStep === 3 ? 1.0 : inp.retarderStep === 2 ? 0.7 : inp.retarderStep === 1 ? 0.35 : 0;
    const activeBlowout: BlowoutWheel = inp.blowout && inp.blowout !== 'none' ? inp.blowout : d.activeBlowout;

    const driveInput: DriveInput = {
      throttle: clamp(inp.throttle, 0, 1),
      brake: clamp(inp.brake, 0, 1),
      steer: clamp(inp.steer, -1, 1),
      reverse: Boolean(inp.reverse),
      reverseGear: inp.reverseGear ?? 1,
      retarder: retarderVal,
      cogShiftX_m: d.cargoDyn.cogShiftX_m + d.slosh.cogShiftX_m,
      cogShiftY_m: d.cargoDyn.cogShiftY_m + d.slosh.cogShiftY_m,
      rollImpulse_Nms: d.lastCargoRollImpulse_Nms,
      pitchImpulse_Nms: d.lastCargoPitchImpulse_Nms,
      rollTorque_Nm: suspOut.rollTorque_Nm + d.slosh.rollTorque_Nm + windRollTorque_Nm,
      pitchTorque_Nm: suspOut.pitchTorque_Nm + d.slosh.pitchTorque_Nm,
      escEnabled: inp.escEnabled ?? true,
      gradePct: slopePct,
      manualGear: inp.manualGear ?? null,
      externalMass_kg,
      externalLongForce_N,
      externalHoldForce_N,
      externalLatForce_N,
      externalYawTorque_Nm,
      externalLatMass_kg,
      externalHitchArm_m,
      externalHitchVertForce_N,
      usePneumatics: true,
      hasTrailer: Boolean(d.trailerState || d.hctState),
      muLeft,
      muRight,
      diffLock: Boolean(inp.diffLock),
      waterDepth_mm: waterDepth,
      treadDepth_mm: d.fleetTreadDepth_mm,
      ambientTemp_C: d.ambientTemp_C,
      frontGripScale: suspOut.frontGripScale,
      rearGripScale: suspOut.rearGripScale,
      blowout: activeBlowout,
      driveMode: inp.driveMode ?? 'standard',
      crawlerGear: Boolean(inp.crawlerGear),
      tractionAssist: Boolean(inp.bogiePress),
      externalRollThreat,
    };

    const stepRes = stepDrive(prev, driveInput, { ...p, mu: localMu }, dt);
    d.state = stepRes.state;
    d.lastOut = stepRes.out;
    d.elapsed_s += dt;
    d.travelled_m += stepRes.state.v * dt;

    // 5. Tvåvägs lastfysik + IBC-vätskeskvalp (matar impulser & moment tillbaka till nästa 120 Hz-steg)
    const cargoStep = stepCargoDyn(
      d.cargoDyn,
      {
        ax: stepRes.out.ax,
        ay: stepRes.out.ay,
        rollRad: stepRes.out.rollRad,
        pitchRad: stepRes.out.pitchRad,
      },
      dt,
    );
    d.cargoDyn = cargoStep.state;
    d.lastCargoRollImpulse_Nms = cargoStep.rollImpulse_Nms;
    d.lastCargoPitchImpulse_Nms = cargoStep.pitchImpulse_Nms;

    d.slosh = stepSloshSystem(
      d.slosh,
      {
        ax: stepRes.out.ax,
        ay: stepRes.out.ay,
        rollRad: stepRes.out.rollRad,
        pitchRad: stepRes.out.pitchRad,
      },
      dt,
    );

    // 6. 4-punkts hyttfjädring + luftfjädrad förarstol (~1,6 Hz, ζ ≈ 0,32)
    const cabRollTarget = stepRes.out.rollRad * 1.28 + clamp(stepRes.out.ay * 0.012, -0.06, 0.06);
    const cabPitchTarget = stepRes.out.pitchRad * 1.25 - clamp(stepRes.out.ax * 0.01, -0.05, 0.05) + suspOut.cabAccelZ_mps2 * 0.002;
    const kCab = 24;
    const cCab = 6.2;
    d.cabRollVel += (kCab * (cabRollTarget - d.cabRoll_rad) - cCab * d.cabRollVel) * dt;
    d.cabRoll_rad += d.cabRollVel * dt;
    d.cabPitchVel += (kCab * (cabPitchTarget - d.cabPitch_rad) - cCab * d.cabPitchVel) * dt;
    d.cabPitch_rad += d.cabPitchVel * dt;

    const omegaSeat = 10.0; // ~1,6 Hz luftfjädrad Volvo/Scania-förarstol
    const seatDriveAccel = -clamp(suspOut.cabAccelZ_mps2, -12, 12) + (bridgeJointBump ? -4.5 : 0);
    const seatAcc = seatDriveAccel - 2 * 0.34 * omegaSeat * d.cabSeatVel - omegaSeat * omegaSeat * d.cabSeatHeave_m;
    d.cabSeatVel += seatAcc * dt;
    d.cabSeatHeave_m = clamp(d.cabSeatHeave_m + d.cabSeatVel * dt, -0.055, 0.055);

    // 7. Fullständig svensk ruttloop: väghändelser, ATK, BK2-bro, Poliskontroll, Stopp 1, Stopp 2 & IDM AI-trafik
    if (d.route) {
      const [nfx, nfz] = forwardVector(d.state.heading);
      const frontX = d.state.x + a1Off * nfx;
      const frontZ = d.state.z + a1Off * nfz;
      const projNow = projectOntoRoute(d.route, frontX, frontZ, routeS);
      const halfWidth = (this.vehicle.dimensions?.width_mm ?? 2550) / 2000;
      const vehicleLen = d.spec.hctTotalLength_m ?? (this.vehicle.dimensions?.length_mm ?? 9600) / 1000;
      const rr = d.routeRun;
      const stepDs = Math.abs(d.state.v) * dt;
      const combGNow = Math.hypot(stepRes.out.ax, stepRes.out.ay) / G;

      if (rr && !rr.completed) {
        rr.s = projNow.s;
        if (projNow.s > rr.maxS) rr.maxS = projNow.s;
        rr.lateralOffset_m = projNow.lateralOffset_m;
        rr.elapsed_s += dt;
        rr.distanceDriven_m += stepDs;
        const dFuel = Math.max(0, (stepRes.state.fuelUsed_l ?? 0) - (prev.fuelUsed_l ?? 0));
        const dLng = Math.max(0, (stepRes.state.lngUsed_kg ?? 0) - (prev.lngUsed_kg ?? 0));
        if (dFuel > 0 || dLng > 0) {
          rr.fuelUsed_l += dFuel;
          rr.lngUsed_kg += dLng;
        } else {
          rr.fuelUsed_l += computeFuelStep_l(Math.max(12, stepRes.out.enginePower_kW ?? 45), dt);
        }
        if (stepRes.out.brakeTemp_C > rr.peakBrakeTemp_C) rr.peakBrakeTemp_C = stepRes.out.brakeTemp_C;
        const rRatio = stepRes.out.rollRatio ?? 0;
        if (rRatio > rr.peakRollRatio) rr.peakRollRatio = rRatio;
        if (combGNow > (rr.peakCombinedG ?? 0)) rr.peakCombinedG = combGNow;
        if (rr.speedViolationCooldown_s > 0) rr.speedViolationCooldown_s -= dt;
      }

      if (d.routeEvents) {
        const evtRes = stepRouteEvents(
          d.routeEvents,
          d.route,
          {
            sFront: projNow.s,
            sRear: Math.max(0, projNow.s - vehicleLen),
            lateralOffset_m: projNow.lateralOffset_m,
            speed_ms: d.state.v,
            halfWidth_m: halfWidth,
            frontX,
            frontZ,
            baseMu: localMu,
          },
          dt,
        );
        d.routeEvents = evtRes.state;
        d.lastRouteEvent = evtRes;
        weatherWetness = Math.max(weatherWetness, evtRes.weatherWetness);
        weatherFogBoost = Math.max(weatherFogBoost, evtRes.weatherFogBoost);

        if (rr && !rr.completed) {
          if (evtRes.newViolations.length > 0) rr.violations.push(...evtRes.newViolations);
          if (evtRes.cameraFineAdded_kr > 0) rr.cameraFines_kr += evtRes.cameraFineAdded_kr;
          if (evtRes.wildlifeSavedAdded > 0) rr.wildlifeSavedCount += evtRes.wildlifeSavedAdded;

          if (evtRes.wildlifeCollision) {
            d.state = { ...d.state, v: d.state.v * 0.25 };
            d.pendingAudioCue = 'collision';
          } else if (evtRes.slowVehicleCollision) {
            d.state = { ...d.state, v: d.state.v * 0.35 };
            d.pendingAudioCue = 'collision';
          } else if (evtRes.alertKind === 'camera_flash') {
            d.pendingAudioCue = 'camera_flash';
          } else if (evtRes.alertKind === 'wildlife_warn') {
            d.pendingAudioCue = 'wildlife_warn';
          } else if (evtRes.alertKind === 'collision') {
            d.pendingAudioCue = 'collision';
          }
          if (evtRes.toast) this.setDriveToast(evtRes.toast, 6.5);

          if (d.routeTel) {
            recordTelemetrySample(d.routeTel, {
              s: projNow.s,
              t_s: rr.elapsed_s,
              speed_kmh: Math.abs(d.state.v) * 3.6,
              speedLimit_kmh: evtRes.effectiveSpeedLimit_kmh,
              brakeTemp_C: stepRes.out.brakeTemp_C,
              latG: Math.abs(stepRes.out.ay) / G,
              longG: Math.abs(stepRes.out.ax) / G,
              combinedG: combGNow,
              rpm: stepRes.out.rpm,
              gear: stepRes.out.gear,
              vebActive: stepRes.out.retarderActive,
              gradePct: slopePct,
              throttle: driveInput.throttle,
            });
          }

          // Fortkörningskontroll (+8 km/h tolerans)
          const kmhNow = Math.abs(d.state.v) * 3.6;
          const limNow = evtRes.effectiveSpeedLimit_kmh;
          if (kmhNow > limNow + 8 && rr.speedViolationCooldown_s <= 0) {
            rr.violations.push({
              s: projNow.s,
              kind: 'speeding',
              message: `Fortkörning ${Math.round(kmhNow)} km/h på ${limNow}-sträcka.`,
            });
            rr.speedViolationCooldown_s = 12;
            this.setDriveToast(`Hastighetsöverträdelse (${Math.round(kmhNow)} / ${limNow} km/h)`, 4.0);
          }
        }
      }

      if (rr && !rr.completed) {
        // BK2-brokontroll (ej på BK4-omfarten)
        const brSpan = d.route.bridgeSpan;
        if (
          brSpan &&
          brSpan.style === 'truss_bk2' &&
          projNow.s >= brSpan.sStart + 15 &&
          projNow.s <= brSpan.sEnd - 15 &&
          !projNow.onBk4Bypass &&
          !rr.bk2ViolationLogged
        ) {
          const bridge = evaluateBridgeCrossing({
            vehicle: this.vehicle,
            truckItems: d.routeItems,
            lifted: this.lifted,
            localMaxLength_m: brSpan.localMaxLength_m,
            hct: this.hctPresetId
              ? {
                  presetId: this.hctPresetId,
                  unitItems: this.hctUnitItems,
                  couplingPos_m: this.scenario.couplingPos_m ?? null,
                  customSemis: this.customSemis,
                }
              : null,
            ekipage:
              !this.hctPresetId && this.loadableTrailerId
                ? {
                    trailerId: this.loadableTrailerId,
                    trailerItems: this.trailerItems,
                    couplingPos_m: this.scenario.couplingPos_m ?? null,
                    ...(this.customTrailer ? { customTrailer: this.customTrailer } : {}),
                  }
                : null,
          });
          if (!bridge.allowed) {
            rr.bk2ViolationLogged = true;
            rr.violations.push({ s: projNow.s, kind: 'bk2_bridge', message: bridge.reason });
            d.pendingAudioCue = 'fail';
            this.setDriveToast(`BROÖVERTRÄDELSE: ${bridge.reason}`, 8.0);
          }
        }

        // Polisens flygande kontrollplats (väger hela fordonståget live + lastsäkring + däckskick)
        if (projNow.s >= d.route.inspectionS - 20 && !rr.inspectionDone) {
          rr.inspectionDone = true;
          const insp = evaluateRouteInspection({
            vehicle: this.vehicle,
            remainingTruckItems: d.routeItems,
            roadClass: this.scenario.roadClass,
            lifted: this.lifted,
            securing: d.spec.routeSecuring ?? null,
            treadDepth_mm: d.fleetTreadDepth_mm,
            hct: this.hctPresetId
              ? {
                  presetId: this.hctPresetId,
                  unitItems: this.hctUnitItems,
                  couplingPos_m: this.scenario.couplingPos_m ?? null,
                  routeAllowance: projNow.effectiveAllowance,
                  equipmentPremises: this.hctPremises,
                  customSemis: this.customSemis,
                }
              : null,
            ekipage:
              !this.hctPresetId && this.loadableTrailerId
                ? {
                    trailerId: this.loadableTrailerId,
                    trailerItems: this.trailerItems,
                    couplingPos_m: this.scenario.couplingPos_m ?? null,
                    customTrailer: this.customTrailer,
                  }
                : null,
          });
          rr.inspectionResult = insp;
          if (insp.verdict === 'passed') {
            d.pendingAudioCue = 'success';
            this.setDriveToast('Polisens flygande kontroll: GODKÄND ✓ — lagliga axeltryck och säkrad last!', 7.5);
          } else if (insp.verdict === 'indeterminate') {
            d.pendingAudioCue = 'fail';
            this.setDriveToast(
              `Polisens kontroll: KAN INTE FASTSTÄLLAS — ${insp.findings[0] ?? insp.securingNote}`,
              9.0,
            );
          } else {
            d.pendingAudioCue = 'fail';
            this.setDriveToast(
              `Polisens kontroll UNDERKÄND ✕${insp.overloadFee_kr > 0 ? ` · Överlastavgift ${insp.overloadFee_kr.toLocaleString('sv-SE')} kr` : ''} — ${insp.findings[0] ?? insp.securingNote}`,
              9.0,
            );
          }
        }

        // Stopp 1 live-delavlastning
        if (inp.unloadStop1) {
          const inStop1 = Math.abs(projNow.s - d.route.stop1S) <= 55;
          if (inStop1 && Math.abs(d.state.v) < 0.9 && rr.hasStop1Cargo && !rr.stop1Done) {
            const stop1Res = evaluateStop1Live({
              vehicle: this.vehicle,
              items: d.routeItems,
              roadClass: this.scenario.roadClass,
              lifted: this.lifted,
            });
            const { outcome } = stop1Res;
            d.routeItems = outcome.remainingItems;
            rr.stop1Done = true;
            rr.stop1Outcome = outcome;
            d.params = { ...d.params, mass_kg: Math.max(1000, stop1Res.newMass_kg) };
            const spaceNow = cargoSpaceOf(this.vehicle);
            const secNow = securingAnalysis(d.routeItems, spaceNow, {
              mu: this.cargoMu,
              body: this.bodyStrength,
              payload_kg: this.vehicle.weights.payloadMax_kg,
              deckHeight_m: this.doubleDeck?.enabled ? this.doubleDeck.deckHeight_m : null,
            });
            const lashedNow = lashedIds(lashingPlan(d.routeItems, spaceNow, secNow, { stf_daN: 500 }));
            d.cargoDyn = initCargoDyn({
              items: d.routeItems,
              space: spaceNow,
              mu: this.cargoMu,
              lashed: lashedNow,
              barU: d.spec.barU,
              floorHeight_m: d.spec.floorHeight_m,
              rollAxisHeight_m: d.params.chassis ? d.params.chassis.cogHeight_m - d.params.chassis.rollArm_m : 0.7,
              totalVehicleMass_kg: Math.max(1000, stop1Res.newMass_kg),
            });
            if (outcome.blockedNames.length > 0) {
              rr.violations.push({
                s: projNow.s,
                kind: 'blocked_stop1',
                message: `${outcome.blockedNames.length} kolli till Stopp 1 var blockerade vid kundgården.`,
              });
            }
            d.pendingAudioCue = 'unload';
            this.setDriveToast(
              `Stopp 1 lossat (−${Math.round(outcome.unloadedMass_kg).toLocaleString('sv-SE')} kg) · Nytt A1-tryck: ${Math.round(stop1Res.newA1Load_kg).toLocaleString('sv-SE')} kg${stop1Res.frontAxleOver ? ' ⚠ FRAMAXELÖVERLAST!' : ' ✓'}`,
              8.5,
            );
          }
        }

        // Stopp 2 målgång → Transportrapport 3.0 + Eco-Coach + Karriär-/Åkeri-återkoppling
        if (projNow.s >= d.route.totalLength_m - (d.route.stop2OffsetFromEnd_m + 65) && Math.abs(d.state.v) < 0.8) {
          rr.completed = true;
          if (d.routeTel) {
            recordTelemetrySample(
              d.routeTel,
              {
                s: projNow.s,
                t_s: rr.elapsed_s,
                speed_kmh: Math.abs(d.state.v) * 3.6,
                speedLimit_kmh: d.lastRouteEvent?.effectiveSpeedLimit_kmh ?? 50,
                brakeTemp_C: stepRes.out.brakeTemp_C,
                latG: Math.abs(stepRes.out.ay) / G,
                longG: Math.abs(stepRes.out.ax) / G,
                combinedG: combGNow,
                rpm: stepRes.out.rpm,
                gear: stepRes.out.gear,
                vebActive: stepRes.out.retarderActive,
                gradePct: slopePct,
                throttle: driveInput.throttle,
              },
              true,
            );
          }
          const endPayloadTon = computeRoutePayloadTon({
            truckItems: d.routeItems,
            hctUnitItems: this.hctPresetId ? this.hctUnitItems : null,
            trailerItems: !this.hctPresetId && this.loadableTrailerId ? this.trailerItems : null,
          });
          const avgPayloadTon = rr.hasStop1Cargo
            ? 0.6 * d.routeStartPayloadTon + 0.4 * endPayloadTon
            : endPayloadTon;
          const report = buildRouteReport(rr, avgPayloadTon, d.route);
          const ecoCoach = analyzeRouteTelemetry(d.routeTel?.samples ?? [], report);
          d.routeReport = report;
          d.ecoCoach = ecoCoach;
          const outcome = this.onRouteCompleted?.(report, {
            ecoCoach,
            grossTon: d.params.mass_kg / 1000,
          });
          d.routeOutcome = outcome ?? null;
          d.pendingAudioCue = report.passed ? 'success' : 'fail';
          this.setDriveToast(
            `${report.passed ? 'MÅLGÅNG GODKÄND ✓' : 'MÅLGÅNG UNDERKÄND ✕'} · Eco ${ecoCoach.ecoScore}/100 · ${report.summary}`,
            15.0,
          );
        }
      }

      if (d.traffic) {
        const trfRes = stepTraffic(
          d.traffic,
          d.route,
          {
            sFront: projNow.s,
            sRear: Math.max(0, projNow.s - vehicleLen),
            lateralOffset_m: projNow.lateralOffset_m,
            speed_ms: d.state.v,
            worldBoxes: [
              {
                x: d.state.x,
                z: d.state.z,
                halfLen: vehicleLen / 2,
                halfWid: halfWidth,
                heading: d.state.heading,
              },
            ],
          },
          dt,
        );
        d.traffic = trfRes.state;
        if (trfRes.collision && rr && !rr.completed) {
          rr.violations.push({
            s: projNow.s,
            kind: 'ai_collision',
            message: `Kollision med ${trfRes.collision.label} (${trfRes.collision.relativeSpeed_kmh} km/h).`,
          });
          d.state = { ...d.state, v: d.state.v * 0.35 };
          d.pendingAudioCue = 'collision';
          this.setDriveToast(`Kollision med ${trfRes.collision.label}! Håll avstånd i körfältet.`, 6.0);
        }
      }
    }

    return this.buildDriveFrameSnapshot(
      driveInput.throttle,
      driveInput.brake,
      driveInput.reverse,
      elevY,
      windSpeed,
      windDir_rad,
      gravelLevel,
      weatherWetness,
      weatherFogBoost,
      waterDepth,
    );
  }

  public getDockSnapshotJson(): string {
    return JSON.stringify(this.getDockSnapshot());
  }

  public startDriveJson(optsJson = '{}'): string {
    const opts = optsJson ? (JSON.parse(optsJson) as StlsStartDriveOptions) : {};
    return JSON.stringify(this.startDrive(opts));
  }

  public stepDriveJson(inputJson: string): string {
    const inp = JSON.parse(inputJson) as StlsDriveTickInput;
    return JSON.stringify(this.stepDrive(inp));
  }

  private buildDriveFrameSnapshot(
    throttle: number,
    brake: number,
    reverse: boolean,
    elevY: number,
    windSpeed_ms: number,
    windDir_rad: number,
    gravelLevel: number,
    weatherWetness: number,
    weatherFogBoost: number,
    waterDepth_mm: number,
  ): StlsDriveFrameSnapshot {
    const d = this.drive!;
    const st = d.state;
    const out = d.lastOut;
    const p = d.params;
    const [fx, fz] = forwardVector(st.heading);
    const a1Off = p.wheelbase;

    // Ackermann + medstyrande stödaxel
    const a1Prof = this.vehicle.axles[0];
    const ack = ackermannAngles(st.steer, p.wheelbase, (a1Prof?.trackWidth_mm ?? 2040) / 1000);
    const wheelSpin = d.travelled_m / DRIVE_TEST.wheelRadius_m;
    const { truck } = this.getAnalyses(0);

    const axles: StlsAxleVisualState[] = this.vehicle.axles.map((ax, idx) => {
      const isFront = idx === 0;
      const isDriven = ax.driven;
      const lifted = this.lifted.includes(ax.id);
      let steerL = 0;
      let steerR = 0;
      if (isFront) {
        steerL = ack.leftRad;
        steerR = ack.rightRad;
      } else if (effectiveTagSteered(ax.steered === true, reverse, false) && !lifted) {
        const rearAng = rearSteerAngle(ack.turnRadius_m, p.wheelbase, ax.position_mm / 1000, Math.sign(st.steer));
        steerL = rearAng;
        steerR = rearAng;
      }

      const wl = isFront
        ? out?.wheelLoads.front
        : isDriven
          ? out?.wheelLoads.drive
          : out?.wheelLoads.tag;
      const load_kg = lifted
        ? 0
        : wl
          ? wl.left_kg + wl.right_kg
          : (truck.axles.find((x) => x.id === ax.id)?.load ?? 0);
      const left_kg = lifted ? 0 : (wl?.left_kg ?? load_kg / 2);
      const right_kg = lifted ? 0 : (wl?.right_kg ?? load_kg / 2);
      const comp = isFront
        ? d.suspension.front.z - d.suspension.heave_m
        : isDriven
          ? d.suspension.drive.z - d.suspension.heave_m
          : lifted
            ? 0
            : d.suspension.tag.z - d.suspension.heave_m;
      const isTwin = ax.twinTyres === true;
      const deflL = computeTyreDeflection(left_kg, DRIVE_TEST.wheelRadius_m, isTwin).deflection_m;
      const deflR = computeTyreDeflection(right_kg, DRIVE_TEST.wheelRadius_m, isTwin).deflection_m;
      const track_m = (ax.trackWidth_mm ?? (isFront ? 2040 : 1850)) / 1000;
      const liftBoost = !lifted && left_kg <= 10 ? 0.045 : !lifted && right_kg <= 10 ? -0.045 : 0;
      const axleRoll_rad = lifted
        ? 0
        : clamp((deflR - deflL) / track_m + (out?.rollRad ?? 0) * 0.22 + liftBoost, -0.14, 0.14);

      return {
        id: ax.id,
        label: ax.label,
        x_m: ax.position_mm / 1000,
        driven: ax.driven,
        steered: ax.steered,
        liftable: ax.liftable,
        lifted,
        steerLeft_rad: steerL,
        steerRight_rad: steerR,
        wheelSpin_rad: lifted ? 0 : wheelSpin,
        suspensionCompression_m: clamp(comp, -0.11, 0.11),
        tyreDeflectionLeft_m: deflL,
        tyreDeflectionRight_m: deflR,
        axleRoll_rad,
        brakeTemp_C: out?.brakeTemp_C ?? d.ambientTemp_C,
        tyreTemp_C: out?.tyreTemp_C ?? d.ambientTemp_C,
        load_kg,
        leftLoad_kg: left_kg,
        rightLoad_kg: right_kg,
        status: axleStatusFromEval(truck.evaluation, ax.id),
      };
    });

    const sloshById = new Map(d.slosh.tanks.map((t) => [t.params.id, t] as const));
    const itemMetaById = new Map(this.scenario.items.map((it) => [it.id, it] as const));
    const cargoItems: StlsCargoVisualState[] = d.cargoDyn.items.map((ci) => {
      const meta = itemMetaById.get(ci.id);
      const tank = sloshById.get(ci.id);
      return {
        id: ci.id,
        name: meta?.name ?? ci.id,
        kind: meta?.kind ?? 'EUR',
        loaded: true,
        mass_kg: ci.mass,
        u_m: ci.u,
        v_m: ci.v,
        w_m: ci.w,
        length_m: ci.lu,
        width_m: ci.lv,
        height_m: ci.height,
        rotated: meta?.rotated ?? false,
        tiltRoll_rad: ci.tiltRad,
        tiltPitch_rad: ci.pitchTiltRad,
        rollAngle_rad: ci.rollAngleRad,
        shifted: ci.shifted,
        tipped: ci.tipped,
        sloshTiltX_rad: tank ? tank.surfaceTiltX_rad : null,
        sloshTiltY_rad: tank ? tank.surfaceTiltY_rad : null,
      };
    });

    const articulatedUnits: StlsArticulatedUnitVisualState[] = [];
    if (d.hctState && d.hctUnits.length > 0) {
      for (let i = 0; i < d.hctState.units.length; i++) {
        const up = d.hctState.units[i]!;
        const us = d.hctUnits[i];
        const [ufx, ufz] = forwardVector(up.heading);
        const axleDist = us?.hitchToAxle_m ?? 6.5;
        articulatedUnits.push({
          unitId: up.id,
          label: us?.label ?? up.id,
          kind: us?.kind === 'dolly' ? 'dolly' : us?.kind === 'link_trailer' ? 'link' : 'semitrailer',
          hitchPos_m: { x: up.hitchX, y: elevY, z: up.hitchZ },
          pos_m: { x: up.hitchX - axleDist * ufx, y: elevY, z: up.hitchZ - axleDist * ufz },
          heading_rad: up.heading,
          pitch_rad: 0,
          roll_rad: up.roll,
          dollyHeading_rad: null,
          brakeTemp_C: up.brakeTemp_C,
          rollRatio: up.rollRatio,
          axleLoads_kg: [],
        });
      }
    } else if (d.trailerState && d.trailerSpec) {
      const ts = d.trailerState;
      const [tfx, tfz] = forwardVector(ts.heading);
      const axleDist = d.trailerSpec.hitchToAxle_m;
      const kind = d.trailerSpec.kind ?? 'center_axle';
      const refX = kind === 'full_trailer' ? (ts.turntableX ?? ts.hitchX) : ts.hitchX;
      const refZ = kind === 'full_trailer' ? (ts.turntableZ ?? ts.hitchZ) : ts.hitchZ;
      articulatedUnits.push({
        unitId: d.trailerSpec.id,
        label: d.trailerSpec.label,
        kind,
        hitchPos_m: { x: ts.hitchX, y: elevY, z: ts.hitchZ },
        pos_m: {
          x: refX - axleDist * tfx,
          y: elevY,
          z: refZ - axleDist * tfz,
        },
        heading_rad: ts.heading,
        pitch_rad: 0,
        roll_rad: ts.roll,
        dollyHeading_rad: kind === 'full_trailer' ? (ts.dollyHeading ?? ts.heading) : null,
        brakeTemp_C: ts.brakeTemp_C ?? 40,
        rollRatio: Math.abs(ts.roll) / 0.18,
        axleLoads_kg: [],
      });
    }

    const proj = d.route ? projectOntoRoute(d.route, st.x + a1Off * fx, st.z + a1Off * fz) : null;
    const sample = d.route && proj ? sampleRouteAt(d.route, proj.s) : null;
    const surfAudio = computeSurfaceAudioLevels({
      speed_ms: st.v,
      onGravel: gravelLevel > 0.01,
      road: this.roadSurface,
      weatherWetness,
      waterDepth_mm,
    });

    const cylinders: 6 | 8 = p.powertrain?.architecture === 'v8_diesel' ? 8 : 6;
    const audio: StlsDriveAudioFrame = {
      speed_ms: st.v,
      throttle,
      brake,
      reverse,
      retarderActive: out?.retarderActive ?? false,
      skidding: out?.skidding ?? false,
      wheelspin: out?.wheelspin ?? false,
      snowOrIce: this.roadSurface === 'snow' || this.roadSurface === 'ice',
      rpm: out?.rpm ?? st.rpm ?? 650,
      absEscPulse: Boolean(out && (out.absActive || out.escActive || out.rspActive)),
      lowAirWarn: out?.lowAirWarn ?? false,
      windSpeed_ms,
      turboBoost: out?.turboBoost ?? 0,
      retarderLevel: out?.retarderLevel ?? 0,
      gear: out?.gear ?? st.gear ?? 1,
      engineCylinders: cylinders,
      fanActive: out?.fanActive ?? false,
      isRangeShift: out?.isRangeShift ?? false,
      gravelLevel: Math.max(gravelLevel, surfAudio.gravelLevel),
      wetSprayLevel: surfAudio.wetSprayLevel,
    };

    const wildlifeKind: 'moose' | 'reindeer' =
      d.route?.scenery === 'alpine_winter' || d.route?.scenery === 'gravel_forest' ? 'reindeer' : 'moose';

    const evt = d.lastRouteEvent;
    const activeEventBadge =
      evt?.activeWildlifeLabel
        ? 'Vilt på väg'
        : evt?.activeSlowVehicleLabel
          ? 'LGF 30 km/h'
          : evt?.activeFrostHeaveLabel
            ? 'Tjälskott'
            : evt?.activeRoadworkLabel
              ? 'Vägarbete'
              : evt?.activeIceLabel
                ? 'Blankis'
                : evt?.activeWeatherKind === 'rain_squall'
                  ? 'Regnskur'
                  : evt?.activeWeatherKind === 'snow_squall'
                    ? 'Snödrev'
                    : evt?.activeWeatherKind === 'dense_fog'
                      ? 'Dimma'
                      : evt?.activeGravelLabel
                        ? 'Grusväg'
                        : evt?.activeWindLabel
                          ? `Vind ${Math.round(evt.extraWindSpeed_ms)} m/s`
                          : null;

    const rr = d.routeRun;
    const curToast = d.toastText && d.elapsed_s <= d.toastUntil_s ? d.toastText : null;
    const audioCue: StlsAudioCue = d.pendingAudioCue;
    d.pendingAudioCue = 'none';
    const curContract = d.spec.activeContract ?? this.activeContract ?? null;

    const muL = out?.muLeft ?? ROAD[this.roadSurface].mu;
    const muR = out?.muRight ?? ROAD[this.roadSurface].mu;

    return {
      protocolVersion: STLS_ENGINE_PROTOCOL_VERSION,
      elapsed_s: d.elapsed_s,
      truckPos_m: { x: st.x + a1Off * fx, y: elevY, z: st.z + a1Off * fz },
      truckHeading_rad: st.heading,
      slopePct: out?.gradePct ?? sample?.gradePct ?? d.provingDefaultGradePct,
      chassisRoll_rad: out?.rollRad ?? 0,
      chassisPitch_rad: out?.pitchRad ?? 0,
      cabRoll_rad: d.cabRoll_rad,
      cabPitch_rad: d.cabPitch_rad,
      cabSeatHeave_m: d.cabSeatHeave_m,
      heave_m: d.suspension.heave_m,
      speed_ms: st.v,
      speed_kmh: st.v * 3.6,
      ax_mps2: out?.ax ?? 0,
      ay_mps2: out?.ay ?? 0,
      beta_rad: out?.betaRad ?? 0,
      rpm: out?.rpm ?? st.rpm ?? 650,
      gear: out?.gear ?? st.gear ?? 1,
      brakeTemp_C: out?.brakeTemp_C ?? d.ambientTemp_C,
      brakeFade: out?.brakeFade ?? 1,
      tyreTemp_C: out?.tyreTemp_C ?? d.ambientTemp_C,
      airPressure_bar: out?.airPressure_bar ?? 10.5,
      steeringFeelTorque_Nm: out?.steeringFeel_Nm ?? 0,
      rollRatio: out?.rollRatio ?? null,
      windSpeed_ms,
      windDir_rad,
      muLeft: muL,
      muRight: muR,
      splitMuActive: Math.abs(muL - muR) >= 0.12,
      skidMode: out?.skidMode ?? 'none',
      sloshIntensity: d.slosh.peakIntensity,
      waterDepth_mm,
      blowoutWheel: out?.blowout ?? d.activeBlowout,
      bridgeJointBump: d.lastBridgeJointBump,
      fuelRate_lPer100km: out?.fuelPer100km ?? null,
      absActive: out?.absActive ?? false,
      asrActive: out?.asrActive ?? false,
      escActive: out?.escActive ?? false,
      rspActive: out?.rspActive ?? false,
      wheelLift: out?.wheelLift ?? false,
      tipped: out?.tipped ?? false,
      skidding: out?.skidding ?? false,
      wheelspin: out?.wheelspin ?? false,
      hydroplaning: out?.hydroplaning ?? false,
      provingTrackId: d.provingTrackId,
      axles,
      cargoItems,
      articulatedUnits,
      traffic: (d.traffic?.vehicles ?? []).map((tv) => ({
        id: tv.id,
        kind: tv.kind,
        pos_m: { x: tv.x, y: tv.y, z: tv.z },
        heading_rad: tv.heading,
        speed_ms: tv.speed_ms,
        braking: tv.brakeLights,
      })),
      wildlife: (d.routeEvents?.wildlife ?? []).map((w) => ({
        id: w.id,
        kind: wildlifeKind,
        pos_m: { x: w.x, y: w.y, z: w.z },
        heading_rad: w.heading,
        walkPhase: w.walkPhase,
        visible: w.visible,
      })),
      slowVehicles: (d.routeEvents?.slowVehicles ?? []).map((sv) => ({
        id: sv.id,
        pos_m: { x: sv.x, y: sv.y, z: sv.z },
        heading_rad: sv.heading,
        pitch_rad: sv.pitchRad,
        visible: sv.visible,
      })),
      route: {
        active: Boolean(d.route),
        routeId: d.route?.id ?? null,
        s_m: proj?.s ?? 0,
        totalLength_m: d.route?.totalLength_m ?? 0,
        segmentId: sample?.segmentId ?? null,
        segmentLabel: sample?.segmentLabel ?? '',
        speedLimit_kmh: d.lastRouteEvent?.effectiveSpeedLimit_kmh ?? sample?.speedLimit_kmh ?? 80,
        gradePct: sample?.gradePct ?? d.provingDefaultGradePct,
        roadClass: proj?.effectiveRoadClass ?? sample?.roadClass ?? this.scenario.roadClass,
        onBk4Bypass: Boolean(proj?.onBk4Bypass),
        lateralOffset_m: proj?.lateralOffset_m ?? 0,
        weatherWetness,
        weatherFogBoost,
        nextLandmarkLabel: proj?.nextLandmark?.landmark.short ?? null,
        nextLandmarkDist_m: proj?.nextLandmark?.distance_m ?? null,
        activeEventBadge,
        toast: curToast,
        inStop1Zone: Boolean(d.route && proj && Math.abs(proj.s - d.route.stop1S) <= 55),
        hasStop1Cargo: Boolean(rr?.hasStop1Cargo),
        stop1Done: Boolean(rr?.stop1Done),
        inspectionDone: Boolean(rr?.inspectionDone),
        inspectionVerdict: rr?.inspectionResult?.verdict ?? 'none',
        inspectionOverloadFee_kr: rr?.inspectionResult?.overloadFee_kr ?? 0,
        violationCount: rr?.violations.length ?? 0,
        cameraFines_kr: rr?.cameraFines_kr ?? 0,
        wildlifeSavedCount: rr?.wildlifeSavedCount ?? 0,
        fuelUsed_l: rr?.fuelUsed_l ?? 0,
        peakBrakeTemp_C: rr?.peakBrakeTemp_C ?? (out?.brakeTemp_C ?? DRIVE_TEST.ambientTemp_C),
        peakCombinedG: rr?.peakCombinedG ?? 0,
        trafficDensity: d.trafficDensity,
        completed: Boolean(rr?.completed),
        reportPassed: d.routeReport ? d.routeReport.passed : null,
        reportStars: d.routeReport ? d.routeReport.stars : 0,
        reportEcoScore: d.ecoCoach ? d.ecoCoach.ecoScore : null,
        reportNetKr: d.routeOutcome?.net_kr ?? null,
        reportBalanceKr: d.routeOutcome?.balance_kr ?? null,
        reportSummary: d.routeReport
          ? d.routeOutcome?.summaryExtra
            ? `${d.routeReport.summary} · ${d.routeOutcome.summaryExtra}`
            : d.routeReport.summary
          : null,
        contractTitle: curContract?.title ?? null,
        contractEtaRemaining_s: curContract && rr ? curContract.targetTime_s - rr.elapsed_s : null,
        audioCue,
      },
      audio,
    };
  }
}

/**
 * Genererar en deterministisk Golden-Vector-orakelsvit direkt från projektets verifierade kärna.
 * Exporteras till `golden-vectors.json` och verifieras i UE5 Automation Tests (`|Δ| ≤ 1e-6`).
 */
export function generateGoldenVectorSuite(sourceVersion: string): StlsGoldenVectorSuite {
  const cmoDefault = defaultScenarioCMO123();
  const eaoDefault = defaultScenarioEAO533();

  const staticSpecs: Array<{
    id: string;
    description: string;
    vehicle: VehicleProfile;
    items: CargoItem[];
    roadClass: Scenario['roadClass'];
    lifted: string[];
  }> = [
    {
      id: 'cmo123_empty_bk1',
      description: 'CMO123 tom (0 kg last) på BK1 — verifierar uppmätta tomvikter per axel',
      vehicle: CMO123,
      items: [],
      roadClass: 'BK1',
      lifted: [],
    },
    {
      id: 'cmo123_default_bk1',
      description: 'CMO123 standardscenario på BK1 — verifierar tabellstyrd luftfjädringsboggi',
      vehicle: CMO123,
      items: cmoDefault.items,
      roadClass: 'BK1',
      lifted: [],
    },
    {
      id: 'cmo123_lifted_a3_bk1',
      description: 'CMO123 standardscenario med lyft stödaxel A3 — verifierar lastöverföring',
      vehicle: CMO123,
      items: cmoDefault.items,
      roadClass: 'BK1',
      lifted: ['A3'],
    },
    {
      id: 'eao533_default_bk1',
      description: 'EAO533 (Scania R520 6x2*4) standardscenario på BK1',
      vehicle: EAO533,
      items: eaoDefault.items,
      roadClass: 'BK1',
      lifted: [],
    },
  ];

  const staticCases = staticSpecs.map((sc) => {
    const an = analyze(sc.vehicle, sc.items, { roadClass: sc.roadClass, lifted: sc.lifted, samples: 0 });
    return {
      id: sc.id,
      description: sc.description,
      vehicleId: sc.vehicle.id,
      roadClass: sc.roadClass,
      lifted: sc.lifted,
      gross_kg: an.gross.nominal,
      payload_kg: an.payload,
      overallStatus: overallStatusOf(an.evaluation),
      axles_kg: Object.fromEntries(an.axles.map((a) => [a.id, a.load])),
      cogX_mm: an.cog?.x ?? null,
      bogieEffectiveX_mm: an.bogieEffectiveX,
    };
  });

  const cmoSpace = cargoSpaceOf(CMO123);
  const secRes = securingAnalysis(cmoDefault.items, cmoSpace, {
    mu: 0.2,
    body: 'L',
    payload_kg: CMO123.weights.payloadMax_kg,
  });
  const secPlan = lashingPlan(cmoDefault.items, cmoSpace, secRes, { stf_daN: 500 });
  const anyNeeds = DIRS.some((d) => secRes.needs[d] > 0) || secRes.tipping > 0 || secRes.rolling > 0;
  const anyUnknown = DIRS.some((d) => secRes.walls[d].ok === null && secRes.walls[d].load_N > 0) || secRes.rollUnknown > 0;

  const securingCases = [
    {
      id: 'securing_cmo123_mu02_codeL',
      description: 'TSFS 2017:25 / EN 12195-1 surrningsplan på CMO123 standardscenario (μ=0,2, kod L, STF 500 daN)',
      mu: 0.2,
      bodyStrength: 'L' as const,
      totalStraps: Number.isFinite(secPlan.total) ? secPlan.total : 0,
      allSecured: anyNeeds ? false : anyUnknown ? null : true,
    },
  ];

  // HCT A-dubbel 34,5 m / 74 t med TYP6X4 + två lastade semitrailrar
  const hctS1Items: CargoItem[] = [
    makePallet('EUR', 1800, 1.0, 0.2, 'HCT S1-1'),
    makePallet('EUR', 1800, 1.0, 1.3, 'HCT S1-2'),
    makePallet('EUR', 2000, 5.0, 0.2, 'HCT S1-3'),
    makePallet('EUR', 2000, 5.0, 1.3, 'HCT S1-4'),
  ];
  const hctS2Items: CargoItem[] = [
    makePallet('EUR', 1800, 1.2, 0.2, 'HCT S2-1'),
    makePallet('EUR', 1800, 1.2, 1.3, 'HCT S2-2'),
    makePallet('EUR', 2000, 6.0, 0.2, 'HCT S2-3'),
    makePallet('EUR', 2000, 6.0, 1.3, 'HCT S2-4'),
  ];
  const hctAn = analyzeHctCombination({
    tractor: TYP_DRAGBIL_6X4,
    tractorItems: [],
    presetId: 'adouble34',
    unitItems: { S1: hctS1Items, S2: hctS2Items },
    roadClass: 'BK4',
    routeAllowance: 'hct_345m',
    lifted: [],
    samples: 0,
    equipmentPremises: {
      hasEsc: true,
      hasEbs: true,
      couplingMeetsTsfs2019_127: true,
      isTemperatureControlled: false,
    },
  });

  const hctCases = [
    {
      id: 'hct_adouble34_bk4',
      description: 'TYP6X4 + 34,5 m A-dubbel på BK4 HCT-vägnät — verifierar 3-leds kingpin-kaskad & TSFS 2025:17',
      presetId: 'adouble34' as const,
      gross_kg: hctAn.multiCombination.trainGross_kg,
      totalLength_m: hctAn.totalLength_m,
      overallStatus: hctAn.hct.status,
      tractorAxles_kg: Object.fromEntries(hctAn.tractorAnalysis.axles.map((a) => [a.id, a.load])),
    },
  ];

  // Deterministisk 5,0 s 4-DOF-körsekvens i 120 Hz (600 steg)
  const sim = new StlsHeadlessEngine({ vehicle: CMO123, scenario: cmoDefault, roadSurface: 'dry' });
  sim.startDrive({ routeMode: false, initialSpeed_ms: 12 });
  const dt_s = 1 / 120;
  const steps = 600;
  let maxAbsAy = 0;
  let lastFrame = sim.stepDrive({ dt_s: 0, throttle: 0, brake: 0, steer: 0 });
  for (let i = 0; i < steps; i++) {
    const t = i * dt_s;
    const throttle = t < 2.0 ? 0.65 : t < 3.5 ? 0.25 : 0;
    const brake = t >= 3.8 ? 0.55 : 0;
    const steer = t < 1.0 ? 0 : t < 2.4 ? 0.35 : t < 3.6 ? -0.25 : 0;
    lastFrame = sim.stepDrive({
      dt_s,
      throttle,
      brake,
      steer,
      escEnabled: true,
    });
    if (Math.abs(lastFrame.ay_mps2) > maxAbsAy) maxAbsAy = Math.abs(lastFrame.ay_mps2);
  }

  return {
    protocolVersion: STLS_ENGINE_PROTOCOL_VERSION,
    sourceVersion,
    generatedBy: 'swedish-truck-load-simulator/src/engine/headlessSession.ts',
    staticCases,
    securingCases,
    hctCases,
    driveSequence: {
      id: 'drive_cmo123_slalom_5s',
      description: '600 steg @ 120 Hz 4-DOF-provkörning med CMO123 (acceleration, vänster-/högersväng, inbromsning)',
      dt_s,
      steps,
      finalPos_m: lastFrame.truckPos_m,
      finalHeading_rad: lastFrame.truckHeading_rad,
      finalSpeed_ms: lastFrame.speed_ms,
      finalRoll_rad: lastFrame.chassisRoll_rad,
      finalPitch_rad: lastFrame.chassisPitch_rad,
      finalRpm: lastFrame.rpm,
      finalGear: lastFrame.gear,
      finalSteeringFeel_Nm: lastFrame.steeringFeelTorque_Nm,
      maxAbsAy_mps2: maxAbsAy,
    },
  };
}
