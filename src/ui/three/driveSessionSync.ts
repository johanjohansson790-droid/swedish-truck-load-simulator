/**
 * Per-bildruta 3D-visuell synkronisering för Provkörning & Ruttläge:
 * - Lastpallar (glidning, fallande travat gods, tippvinkel, rullrotation, IBC-skvalp)
 * - Lastbilens rigg, 2-DOF hjulaxlar, Ackermann + bakaxelstyrning, fysisk däckbuktning & punktering
 * - 3D-släp + DUOMATIC-luftslangar + släphjul, HCT-enheter, rutt-vilt/LGF/väderfront & AI-trafik
 * - 1,5 Hz UNECE R48 blinkers med rattåtergång, helljus, arbetsljus, termisk bromsskiveglöd & torkare
 * - Vägspray, patrullerande terminaltruck och fysikdrivna 3D-rökpartiklar (avgas/däck/punktering/broms)
 */
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import * as THREE from 'three';
import type { RouteEventsState, RouteEventsStepResult } from '../../game/routeEvents';
import type { CargoDynState } from '../../physics/cargoDynamics';
import {
  forwardVector,
  type DriveCarParams,
  type DriveOutput,
  type DriveState,
  type LiveAxleWheels,
} from '../../physics/drive';
import {
  HCT_PRESETS,
  type ArticulatedUnitSpec,
  type HctPresetId,
  type MultiArticulationState,
} from '../../physics/multiArticulation';
import type { RoadSurface } from '../../physics/road';
import type { SloshSystemState } from '../../physics/slosh';
import type { SuspensionStepOutput } from '../../physics/suspension';
import { effectiveTagSteered } from '../../physics/tractionAssist';
import type { TrafficState } from '../../physics/traffic';
import type {
  TrailerOutput,
  TrailerPresetId,
  TrailerSpec,
  TrailerState,
} from '../../physics/trailer';
import { ackermannAngles, rearSteerAngle } from '../../physics/turning';
import { computeTyreDeflection, type BlowoutWheel } from '../../physics/tyres';
import { G } from '../../physics/units';
import { ACTIVE_LAMP_EMISSIVE_INTENSITY } from '../../rendering/materials/MaterialLibrary';
import type { VehicleAxleProfile } from '../../vehicles/types';
import { sfx } from '../sound';
import type { DriveEffectsRig } from './driveSessionVisuals';
import {
  setTrailerAxleLiftVisual,
  type HctUnitsModel,
  type TrailerModel,
  type TruckModel,
} from './models';
import type { RouteWorld } from './roadMesh';
import { SAG_DYN, TOD, type TestDriveSpec, type Three, type TimeOfDay } from './sceneTypes';
import type { TrafficMeshRig } from './trafficMesh';

export interface DriveSyncState {
  slipVis: number;
  lastBlinkSoundOn: boolean;
  sprayCursor: number;
  exhaustTimer: number;
  smokeTimer: number;
}

export function createDriveSyncState(): DriveSyncState {
  return {
    slipVis: 0,
    lastBlinkSoundOn: false,
    sprayCursor: 0,
    exhaustTimer: 0,
    smokeTimer: 0,
  };
}

export interface DriveSyncFrameArgs {
  t: Three;
  td: TestDriveSpec;
  effects: DriveEffectsRig;
  front: number;
  floorY: number;
  W: number;
  dt: number;
  driveElapsed_s: number;
  travelled: number;
  st: DriveState;
  out: DriveOutput;
  suspOut: SuspensionStepOutput;
  curParams: DriveCarParams;
  baseAnim: { tSagF: number; tSagR: number; tRoll: number };
  cargoDyn: CargoDynState;
  slosh: SloshSystemState;
  itemRotatedById: Map<string, boolean>;
  axleById: Map<string, VehicleAxleProfile>;
  a1: TruckModel['axles'][number] | undefined;
  a1Off: number;
  offNow: number;
  isAxleLiftedNow: (id: string) => boolean;
  wheelLoadForAxle: (ax: TruckModel['axles'][number], wl: DriveOutput['wheelLoads']) => LiveAxleWheels | null;
  reverse: boolean;
  tipped: boolean;
  throttle: number;
  brake: number;
  rdNow: RoadSurface;
  todCur: TimeOfDay;
  onSnow: boolean;
  inWaterPoolNow: boolean;
  blowout: BlowoutWheel;
  tagReverseLock: boolean;
  highBeam: boolean;
  workLights: boolean;
  blinkerModeRef: MutableRefObject<'off' | 'left' | 'right' | 'hazard'>;
  blinkerArmedSteerRef: MutableRefObject<boolean>;
  setBlinkerMode: Dispatch<SetStateAction<'off' | 'left' | 'right' | 'hazard'>>;
  isRouteMode: boolean;
  routeElevY: number;
  routeSlopePct: number;
  routeElevAt: (wx: number, wz: number) => number;
  routeWorld: RouteWorld | null;
  routeEvents: RouteEventsState;
  lastRouteEvt: RouteEventsStepResult | null;
  trafficRig: TrafficMeshRig | null;
  trafficState: TrafficState;
  activeHctPresetId: HctPresetId | null;
  hctUnitSpecs?: readonly ArticulatedUnitSpec[];
  hctModel: HctUnitsModel | null;
  hctState: MultiArticulationState | null;
  activeTrailerId: TrailerPresetId;
  trailerModel: TrailerModel | null;
  trailerState: TrailerState | null;
  trailerOut: TrailerOutput | null;
  lastTrailerAxleLifted: boolean;
  resolveTrailerSpec: (id: Exclude<TrailerPresetId, 'none'>) => TrailerSpec;
}

export interface DriveSyncFrameResult {
  fx: number;
  fz: number;
  blinkOn: boolean;
  wantLeftBlink: boolean;
  wantRightBlink: boolean;
}

/** Synkar 3D-pallar, lastbil, släp, HCT, rutt-objekt, belysning, spray och rökpartiklar för aktuell bildruta. */
export function syncDriveVisualFrame(syncState: DriveSyncState, args: DriveSyncFrameArgs): DriveSyncFrameResult {
  const {
    t,
    td,
    effects,
    front,
    floorY,
    W,
    dt,
    driveElapsed_s,
    travelled,
    st,
    out,
    suspOut,
    curParams,
    baseAnim,
    cargoDyn,
    slosh,
    itemRotatedById,
    axleById,
    a1,
    a1Off,
    offNow,
    isAxleLiftedNow,
    wheelLoadForAxle,
    reverse,
    tipped,
    throttle,
    brake,
    rdNow,
    todCur,
    onSnow,
    inWaterPoolNow,
    blowout,
    tagReverseLock,
    highBeam,
    workLights,
    blinkerModeRef,
    blinkerArmedSteerRef,
    setBlinkerMode,
    isRouteMode,
    routeElevY,
    routeSlopePct,
    routeElevAt,
    routeWorld,
    routeEvents,
    lastRouteEvt,
    trafficRig,
    trafficState,
    activeHctPresetId,
    hctUnitSpecs,
    hctModel,
    hctState,
    activeTrailerId,
    trailerModel,
    trailerState,
    trailerOut,
    lastTrailerAxleLifted,
    resolveTrailerSpec,
  } = args;

  const {
    SPRAY_N,
    sprayPos,
    sprayVel,
    sprayLife,
    sprayAlpha,
    sprayPoints,
    SMOKE_N,
    smokePos,
    smokeVel,
    smokeLife,
    smokeMaxLife,
    smokeAlpha,
    smokeSize,
    smokePoints,
    spawnSmoke,
  } = effects;

  // 1. Synka 3D-pallarnas verkliga läge (inkl. fallande travat gods), sid-/längstippvinkel, rullrotation och vätskeskvalp
  for (const ci of cargoDyn.items) {
    const pal = t.pallets.get(ci.id);
    if (!pal || pal.parent !== t.truck.body) continue;
    const liftY =
      Math.abs(Math.sin(ci.tiltRad)) * ci.lv * 0.44 + Math.abs(Math.sin(ci.pitchTiltRad)) * ci.lu * 0.44;
    pal.position.set(front + ci.u + ci.lu / 2, floorY + ci.w + liftY, W / 2 - (ci.v + ci.lv / 2));
    pal.rotation.order = 'ZXY';
    pal.rotation.set(-ci.tiltRad, itemRotatedById.get(ci.id) ? Math.PI / 2 : 0, ci.pitchTiltRad);
    const rollPiv = pal.userData.rollPivot as THREE.Object3D | undefined;
    if (rollPiv) {
      const axis = pal.userData.rollAxis as 'u' | 'v' | undefined;
      if (axis === 'u') {
        rollPiv.rotation.set(itemRotatedById.get(ci.id) ? ci.rollAngleRad : -ci.rollAngleRad, 0, 0);
      } else {
        rollPiv.rotation.set(0, 0, -ci.rollAngleRad);
      }
    }
  }
  for (const ts of slosh.tanks) {
    const pal = t.pallets.get(ts.params.id);
    const liq = pal?.userData.liquidPivot as THREE.Object3D | undefined;
    if (!liq) continue;
    if (itemRotatedById.get(ts.params.id)) {
      liq.rotation.set(-ts.surfaceTiltX_rad, 0, ts.surfaceTiltY_rad);
    } else {
      liq.rotation.set(ts.surfaceTiltY_rad, 0, ts.surfaceTiltX_rad);
    }
  }

  // 2. Bilen (och ev. 3D-släp / HCT-tåg / AI-trafik) i scenen: bilens rigg har origo i A1
  const [fx, fz] = forwardVector(st.heading);
  syncState.slipVis += (out.slipRad - syncState.slipVis) * Math.min(1, dt * 8);
  t.truck.rig.position.set(st.x + offNow * fx, isRouteMode ? routeElevY : 0, st.z + offNow * fz);
  t.truck.rig.rotation.order = 'YXZ';
  t.truck.rig.rotation.y = curParams.chassis ? st.heading : st.heading + syncState.slipVis;
  t.truck.rig.rotation.z = isRouteMode ? -Math.atan(routeSlopePct / 100) : 0;
  // Skuggfrustumet följer både höjd (y på +12,48 m-backen) och förskjuts ~10 m bakåt för HCT-tåg
  const shadowBack = activeHctPresetId ? 10 : activeTrailerId !== 'none' ? 5 : 0;
  t.follow(
    t.truck.rig.position.x - fx * shadowBack,
    t.truck.rig.position.z - fz * shadowBack,
    t.truck.rig.position.y,
  );

  // 3. HCT-enheter, rutt-värld, dynamiskt vilt/LGF, väderfront och IDM AI-trafik
  if (hctModel && hctState) {
    hctModel.sync(hctState, isRouteMode ? routeElevAt : undefined, travelled / 0.5, brake > 0);
  }
  if (isRouteMode) {
    const isDarkNow = todCur !== 'day';
    routeWorld?.setNightMode(isDarkNow);
    routeWorld?.updateDynamic(driveElapsed_s, isDarkNow);
    for (let wi = 0; wi < routeEvents.wildlife.length; wi++) {
      const wa = routeEvents.wildlife[wi]!;
      routeWorld?.syncWildlife(wi, wa.x, wa.y, wa.z, wa.heading, wa.walkPhase, wa.visible);
    }
    for (let si = 0; si < routeEvents.slowVehicles.length; si++) {
      const sv = routeEvents.slowVehicles[si]!;
      routeWorld?.syncSlowVehicle(si, sv.x, sv.y, sv.z, sv.heading, sv.pitchRad, sv.visible);
    }
    // Dynamisk väderfront (regnskur/snödrev/dimma) justerar asfaltsväta & siktdimma lokalt
    const baseWet = rdNow === 'wet' ? 1.0 : 0.0;
    t.asphaltPbr.wetnessUniform.value = Math.max(baseWet, lastRouteEvt?.weatherWetness ?? 0);
    if (t.scene.fog instanceof THREE.Fog) {
      const fogBoost = lastRouteEvt?.weatherFogBoost ?? 0;
      t.scene.fog.near = 180 * (1 - 0.65 * fogBoost);
      t.scene.fog.far = 720 * (1 - 0.62 * fogBoost);
    }
    if (trafficRig) trafficRig.update(trafficState, isDarkNow);
  }

  // 4. Påkopplat 3D-släp + DUOMATIC-luftslangar + släphjul/buktning
  if (trailerModel && trailerState) {
    setTrailerAxleLiftVisual(trailerModel, lastTrailerAxleLifted ? 0 : null);
    const trHdg = trailerState.dollyHeading ?? trailerState.heading;
    const [trFxP, trFzP] = forwardVector(trHdg);
    const trPitchArm = Math.max(2.0, trailerModel.rearEnd * 0.72);
    const yFrontTr = isRouteMode ? routeElevAt(trailerState.hitchX, trailerState.hitchZ) : 0;
    const yRearTr = isRouteMode
      ? routeElevAt(trailerState.hitchX - trFxP * trPitchArm, trailerState.hitchZ - trFzP * trPitchArm)
      : 0;
    trailerModel.rig.position.set(trailerState.hitchX, yFrontTr, trailerState.hitchZ);
    trailerModel.rig.rotation.order = 'YXZ';
    trailerModel.rig.rotation.set(0, trHdg, isRouteMode ? -Math.atan2(yFrontTr - yRearTr, trPitchArm) : 0);
    if (trailerModel.boxRig) {
      trailerModel.boxRig.rotation.y = trailerOut?.turntableArticulationRad ?? 0;
    }
    const tRollVis = trailerOut
      ? trailerOut.tipped
        ? trailerOut.rollRad >= 0
          ? -0.46
          : 0.46
        : -trailerOut.rollRad
      : 0;
    trailerModel.body.rotation.x = tRollVis;
    trailerModel.rearLamp.emissiveIntensity = brake > 0 ? ACTIVE_LAMP_EMISSIVE_INTENSITY : 0.28;
    trailerModel.reverseLamp.emissiveIntensity = reverse ? ACTIVE_LAMP_EMISSIVE_INTENSITY : 0;
    t.matLib.setTrailerBrakeDiscTemperature(trailerOut?.brakeTemp_C ?? 20);
    // Animera röda (matning) & gula (styrning) DUOMATIC-luftslangar mellan dragbilens bakstam och släpets dragstång/framvägg!
    const psiRad = trailerOut?.articulationRad ?? 0;
    const cosPsi = Math.cos(-psiRad);
    const sinPsi = Math.sin(-psiRad);
    const hSpec = trailerModel.hoses;
    for (const [hose, zOff] of [
      [hSpec.red, 0.14],
      [hSpec.yellow, -0.14],
    ] as [THREE.Mesh, number][]) {
      const tx = -0.22 * cosPsi + zOff * sinPsi;
      const tz = 0.22 * sinPsi + zOff * cosPsi;
      const axH = hSpec.anchorX - 0.05;
      const azH = zOff;
      const dxH = axH - tx;
      const dzH = azH - tz;
      const lenH = Math.max(0.3, Math.hypot(dxH, dzH));
      hose.position.set((tx + axH) * 0.5, hSpec.hitchY + 0.24, (tz + azH) * 0.5);
      hose.scale.set(1, 1, lenH);
      hose.rotation.set(0, Math.atan2(dxH, dzH), 0);
    }
    // 3D-däckbuktning + hjullyft på släpets boggiaxlar (2 axlar för kärra, 4–5 axlar för fullsläp)
    const trAxleCount = Math.max(1, trailerModel.axles.length);
    for (const ax of trailerModel.axles) {
      for (const w of ax.wheels) {
        w.spinner.rotation.z = trailerState.travelled / ax.R;
        const sideKg = trailerOut
          ? (w.side === 'left' ? trailerOut.wheelLoads.left_kg : trailerOut.wheelLoads.right_kg) / trAxleCount
          : 1000;
        const defl = computeTyreDeflection(sideKg, ax.R, w.twin);
        const eps = defl.squishRatio;
        const liftY = sideKg <= 10 ? 0.11 : 0;
        const targetPivotY = liftY - defl.deflection_m;
        w.pivot.position.y += (targetPivotY - w.pivot.position.y) * Math.min(1, dt * 16);
        const curEps = w.squish.scale.y > 0 ? 1 - w.squish.scale.y : 0;
        const smEps = curEps + (eps - curEps) * Math.min(1, dt * 16);
        w.squish.scale.set(1 + 0.14 * smEps, 1 - smEps, 1 + 0.36 * smEps);
      }
    }
  } else {
    t.matLib.setTrailerBrakeDiscTemperature(20);
  }

  // 5. Lastbilens 2-DOF hjulaxlar, Ackermann + bakaxelstyrning, fysisk däckbuktning, punktering & kardanaxel
  const a1Track = ((a1 ? axleById.get(a1.id)?.trackWidth_mm : null) ?? 2050) / 1000;
  const ack = ackermannAngles(st.steer, curParams.wheelbase, a1Track);
  for (const ax of t.truck.axles) {
    if (isAxleLiftedNow(ax.id)) continue;
    const axComp =
      ax === a1
        ? suspOut.axleCompression_m.front
        : axleById.get(ax.id)?.driven === true
          ? suspOut.axleCompression_m.drive
          : suspOut.axleCompression_m.tag;
    ax.group.position.y = ax.R + Math.max(-0.07, Math.min(0.12, suspOut.heave_m + axComp));
    const wl = wheelLoadForAxle(ax, out.wheelLoads);
    for (const w of ax.wheels) {
      w.spinner.rotation.z = travelled / ax.R;
      if (ax === a1) w.pivot.rotation.y = w.side === 'left' ? ack.leftRad : ack.rightRad;
      else if (ax.x > a1Off && effectiveTagSteered(axleById.get(ax.id)?.steered === true, reverse, tagReverseLock)) {
        const fadeSteer = Math.max(0, Math.min(1, 1 - (Math.abs(st.v) - 5) / 7));
        w.pivot.rotation.y = rearSteerAngle(ack.turnRadius_m, curParams.wheelbase, ax.x - a1Off, st.steer) * fadeSteer;
      } else {
        w.pivot.rotation.y = 0;
      }
      const wKg = wl ? (w.side === 'left' ? wl.left_kg : wl.right_kg) : 1000;
      const defl = computeTyreDeflection(wKg, ax.R, w.twin);
      const isBlown =
        (blowout === 'FL' && ax === a1 && w.side === 'left') ||
        (blowout === 'FR' && ax === a1 && w.side === 'right') ||
        (blowout === 'RL' && axleById.get(ax.id)?.driven === true && w.side === 'left') ||
        (blowout === 'RR' && axleById.get(ax.id)?.driven === true && w.side === 'right');
      const eps = isBlown ? (w.twin ? 0.14 : 0.28) : defl.squishRatio;
      const wobbleY = isBlown ? Math.sin(travelled * 4.8) * (w.twin ? 0.012 : 0.032) : 0;
      const liftY = wKg <= 10 ? 0.11 : 0;
      const targetPivotY = liftY - (isBlown ? ax.R * eps : defl.deflection_m) + wobbleY;
      w.pivot.position.y += (targetPivotY - w.pivot.position.y) * Math.min(1, dt * 16);
      const curEps = w.squish.scale.y > 0 ? 1 - w.squish.scale.y : 0;
      const smEps = curEps + (eps - curEps) * Math.min(1, dt * 16);
      w.squish.scale.set(1 + 0.14 * smEps, 1 - smEps, 1 + (isBlown ? 0.52 : 0.36) * smEps);
    }
  }
  t.truck.propShaft.rotation.x =
    (travelled / (curParams.powertrain?.rollingRadius_m ?? 0.506)) * (curParams.powertrain?.rearAxleRatio ?? 2.64);

  // 4-DOF krängning, nigning och 2-DOF vertikal heave drivs direkt av fysikmotorn (ingen dubbel fjäderfördröjning!)
  if (curParams.chassis) {
    const targetRoll = tipped ? (out.rollRad >= 0 ? -0.48 : 0.48) : -out.rollRad;
    t.anim.roll = targetRoll;
    t.anim.tRoll = targetRoll;
    const halfL = curParams.wheelbase * 0.5;
    const pitchSag = Math.sin(out.pitchRad) * halfL;
    const heaveOffset = suspOut.heave_m;
    t.anim.sagF = baseAnim.tSagF + pitchSag - heaveOffset;
    t.anim.tSagF = t.anim.sagF;
    t.anim.sagR = baseAnim.tSagR - pitchSag - heaveOffset;
    t.anim.tSagR = t.anim.sagR;
  } else {
    const rollRad = ((td.rollDegPerG * Math.PI) / 180) * (out.ay / G);
    t.anim.tRoll = tipped ? (out.ay >= 0 ? -0.45 : 0.45) : baseAnim.tRoll - rollRad;
    t.anim.tSagF = baseAnim.tSagF + (td.limF > 1e-6 ? ((td.kF * out.ax) / td.limF) * SAG_DYN : 0);
    t.anim.tSagR = baseAnim.tSagR + (td.limR > 1e-6 ? ((td.kR * out.ax) / td.limR) * SAG_DYN : 0);
  }

  // 6. Blinkers (1,5 Hz enligt UNECE R48), helljus, arbetsljus, termisk bromsskiveglöd & torkare
  const bMode = blinkerModeRef.current;
  if (bMode === 'left') {
    if (st.steer > 0.16) blinkerArmedSteerRef.current = true;
    else if (blinkerArmedSteerRef.current && st.steer < 0.04) {
      blinkerModeRef.current = 'off';
      blinkerArmedSteerRef.current = false;
      setBlinkerMode('off');
    }
  } else if (bMode === 'right') {
    if (st.steer < -0.16) blinkerArmedSteerRef.current = true;
    else if (blinkerArmedSteerRef.current && st.steer > -0.04) {
      blinkerModeRef.current = 'off';
      blinkerArmedSteerRef.current = false;
      setBlinkerMode('off');
    }
  }
  const blinkOn = Math.floor(driveElapsed_s * 3) % 2 === 0;
  const bModeNow = blinkerModeRef.current;
  const wantLeftBlink = bModeNow === 'left' || bModeNow === 'hazard' || (bModeNow === 'off' && reverse);
  const wantRightBlink = bModeNow === 'right' || bModeNow === 'hazard' || (bModeNow === 'off' && reverse);
  if (bModeNow !== 'off' && blinkOn !== syncState.lastBlinkSoundOn) {
    syncState.lastBlinkSoundOn = blinkOn;
    sfx.turnTick(blinkOn);
  } else if (bModeNow === 'off') {
    syncState.lastBlinkSoundOn = false;
  }
  const baseHeadI = TOD[todCur].head;
  t.headLights.forEach((hl, idx) => {
    const sd = idx === 0 ? -1 : 1;
    hl.intensity = highBeam ? Math.max(460, baseHeadI * 3.4) : todCur !== 'day' ? Math.max(120, baseHeadI * 1.4) : baseHeadI;
    hl.distance = highBeam ? 165 : 70;
    hl.angle = highBeam ? 0.58 : 0.44;
    hl.penumbra = highBeam ? 0.65 : 0.55;
    hl.decay = highBeam ? 0.85 : 1.15;
    hl.target.position.set(highBeam ? -70 : -30, highBeam ? 0.35 : -0.5, sd * (highBeam ? 1.6 : 1.5));
  });
  for (const bm of t.truck.headBeamMeshes) bm.scale.set(highBeam ? 1.35 : 1, highBeam ? 1.75 : 1, highBeam ? 1.35 : 1);
  if (highBeam) {
    t.truck.headBeam.visible = true;
    t.truck.headBeam.opacity = todCur === 'day' ? 0.04 : 0.15;
  } else {
    t.updateHeadBeam(todCur, rdNow);
  }
  t.workPointLight.intensity = workLights ? (todCur === 'day' ? 18 : 65) : 0;
  t.truck.workLamp.emissiveIntensity = workLights ? ACTIVE_LAMP_EMISSIVE_INTENSITY : 0;
  t.truck.workBeam.visible = workLights;
  t.truck.workBeam.opacity = workLights ? (todCur === 'day' ? 0.05 : 0.16) : 0;
  t.matLib.setLightSignals({
    headlights: highBeam ? 1.45 : todCur === 'night' ? true : todCur === 'evening' ? 0.72 : false,
    brakeLights: brake > 0 ? true : 0.11,
    reverseLights: reverse,
    turnLeft: wantLeftBlink && blinkOn,
    turnRight: wantRightBlink && blinkOn,
  });
  t.matLib.setBrakeDiscTemperature(out.brakeTemp_C);
  if (t.truck.wipers.length) {
    if (rdNow === 'wet' || rdNow === 'snow') {
      const speedW = rdNow === 'wet' ? 4.4 : 2.6;
      const ang = Math.sin(driveElapsed_s * speedW) * 0.62 - 0.55;
      for (const wp of t.truck.wipers) wp.rotation.x = ang;
    } else {
      for (const wp of t.truck.wipers) wp.rotation.x = -1.18;
    }
  }

  // 7. Vägspray-partiklar + patrullerande terminaltruck + fysikdrivna 3D-rökpartiklar
  if (sprayPos && sprayVel && sprayLife && sprayAlpha && sprayPoints) {
    const wetOrSnow = rdNow === 'wet' || rdNow === 'snow';
    const spraying =
      (inWaterPoolNow && Math.abs(st.v) > 2.2) ||
      (wetOrSnow && (Math.abs(st.v) > 3 || out.wheelspin || out.skidding));
    if (spraying) {
      const sprayAxles = inWaterPoolNow
        ? t.truck.axles.filter((ax) => !isAxleLiftedNow(ax.id))
        : t.truck.axles.filter((ax) => axleById.get(ax.id)?.driven === true && !isAxleLiftedNow(ax.id));
      const travel = st.v < 0 ? -1 : 1;
      const bx = fx * travel;
      const bz = fz * travel;
      const c = Math.cos(st.heading);
      const sn = Math.sin(st.heading);
      const rx = st.x + offNow * fx;
      const rz = st.z + offNow * fz;
      const spd = Math.abs(st.v);
      const poolBoost = inWaterPoolNow ? 1.7 : 1.0;
      for (const sAx of sprayAxles) {
        for (const w of sAx.wheels) {
          const i = syncState.sprayCursor;
          syncState.sprayCursor = (syncState.sprayCursor + 1) % SPRAY_N;
          const lx = sAx.x;
          const lz = w.pivot.position.z;
          const kick = (1.4 + Math.random() * 1.1) * poolBoost;
          const along = spd - kick;
          sprayPos[i * 3] = rx + lx * c + lz * sn - bx * 0.3;
          sprayPos[i * 3 + 1] = 0.2;
          sprayPos[i * 3 + 2] = rz - lx * sn + lz * c - bz * 0.3;
          sprayVel[i * 3] = bx * along + (Math.random() - 0.5) * 0.7 * poolBoost;
          sprayVel[i * 3 + 1] = (1.1 + Math.random() * 1.1) * poolBoost;
          sprayVel[i * 3 + 2] = bz * along + (Math.random() - 0.5) * 0.7 * poolBoost;
          sprayLife[i] = inWaterPoolNow ? 0.95 : 0.85;
        }
      }
    }
    const drag = Math.exp(-2.4 * dt);
    for (let i = 0; i < SPRAY_N; i++) {
      if (sprayLife[i]! <= 0) continue;
      sprayLife[i] = sprayLife[i]! - dt;
      sprayVel[i * 3] = sprayVel[i * 3]! * drag;
      sprayVel[i * 3 + 1] = sprayVel[i * 3 + 1]! * drag;
      sprayVel[i * 3 + 2] = sprayVel[i * 3 + 2]! * drag;
      sprayPos[i * 3] = sprayPos[i * 3]! + sprayVel[i * 3]! * dt;
      sprayPos[i * 3 + 1] = sprayPos[i * 3 + 1]! + sprayVel[i * 3 + 1]! * dt;
      sprayPos[i * 3 + 2] = sprayPos[i * 3 + 2]! + sprayVel[i * 3 + 2]! * dt;
      sprayAlpha[i] = sprayLife[i]! > 0 ? (sprayLife[i]! / 0.95) * (inWaterPoolNow ? 0.68 : 0.5) : 0;
      if (sprayLife[i]! <= 0) sprayPos[i * 3 + 1] = -4;
    }
    const attrs = sprayPoints.geometry.attributes;
    attrs.position!.needsUpdate = true;
    attrs.aAlpha!.needsUpdate = true;
  }

  // Levande terminal: patrullerande 3D-motviktstruck med blinkande rotorljus
  t.yard.forklift.update(driveElapsed_s);

  // Fysikdrivna 3D-rökpartiklar: avgasplym, däcksladdrök, punkteringsrök & varm bromsrök (> 240 °C på bil och släp)
  {
    const cS = Math.cos(st.heading);
    const snS = Math.sin(st.heading);
    const rxS = st.x + offNow * fx;
    const rzS = st.z + offNow * fz;
    const spdAbsS = Math.abs(st.v);
    const coldAir = rdNow === 'snow' || rdNow === 'ice';

    syncState.exhaustTimer += dt;
    const exInterval = throttle > 0.2 ? 0.045 : coldAir ? 0.095 : 0.16;
    if (syncState.exhaustTimer >= exInterval) {
      syncState.exhaustTimer = 0;
      const exLx = 1.65;
      const exLz = -1.02;
      const exWx = rxS + exLx * cS + exLz * snS;
      const exWz = rzS - exLx * snS + exLz * cS;
      const loadFac = Math.min(1, out.engineTorque_Nm / 2200);
      const shade = coldAir ? 0.86 : 0.42 - loadFac * 0.16;
      spawnSmoke(
        exWx,
        0.52,
        exWz,
        fx * st.v * 0.35 - snS * (0.9 + loadFac * 0.9) + (Math.random() - 0.5) * 0.3,
        0.65 + Math.random() * 0.45 + loadFac * 0.4,
        fz * st.v * 0.35 - cS * (0.9 + loadFac * 0.9) + (Math.random() - 0.5) * 0.3,
        coldAir ? 1.15 : 0.72 + loadFac * 0.35,
        coldAir ? 78 + loadFac * 42 : 48 + loadFac * 48,
        shade,
        shade + (coldAir ? 0.03 : 0.01),
        shade + (coldAir ? 0.06 : 0.03),
      );
    }

    syncState.smokeTimer += dt;
    if (syncState.smokeTimer >= 0.032) {
      syncState.smokeTimer = 0;
      const brakeSmoking = out.brakeTemp_C >= 240;
      const tyreSmoking = !onSnow && spdAbsS > 2.2 && (out.wheelspin || out.skidding || out.absActive);
      if (tyreSmoking || brakeSmoking || (blowout !== 'none' && spdAbsS > 2.0)) {
        for (const ax of t.truck.axles) {
          if (isAxleLiftedNow(ax.id)) continue;
          const isDrv = axleById.get(ax.id)?.driven === true;
          for (const w of ax.wheels) {
            const isBlownW =
              (blowout === 'FL' && ax === a1 && w.side === 'left') ||
              (blowout === 'FR' && ax === a1 && w.side === 'right') ||
              (blowout === 'RL' && isDrv && w.side === 'left') ||
              (blowout === 'RR' && isDrv && w.side === 'right');
            const emitBlown = isBlownW && spdAbsS > 0.3;
            const emitSkid =
              tyreSmoking &&
              (out.absActive || (out.wheelspin && isDrv) || (out.skidding && (out.skidMode === 'understeer' ? ax === a1 : isDrv)));
            const emitBrake = brakeSmoking && (ax === a1 || isDrv) && Math.random() < Math.min(1, (out.brakeTemp_C - 230) / 140);
            if (!emitBlown && !emitSkid && !emitBrake) continue;
            const lx = ax.x;
            const lz = w.pivot.position.z;
            const wx = rxS + lx * cS + lz * snS;
            const wz = rzS - lx * snS + lz * cS;
            if (emitBlown) {
              spawnSmoke(
                wx,
                0.22,
                wz,
                fx * st.v * 0.25 + (Math.random() - 0.5) * 0.9,
                0.8 + Math.random() * 0.7,
                fz * st.v * 0.25 + (Math.random() - 0.5) * 0.9,
                1.05,
                118,
                0.26,
                0.27,
                0.3,
              );
            } else if (emitSkid) {
              spawnSmoke(
                wx,
                0.18,
                wz,
                fx * st.v * 0.2 + (Math.random() - 0.5) * 0.8,
                0.65 + Math.random() * 0.65,
                fz * st.v * 0.2 + (Math.random() - 0.5) * 0.8,
                1.15,
                128,
                0.82,
                0.84,
                0.87,
              );
            }
            if (emitBrake) {
              spawnSmoke(
                wx,
                0.44,
                wz,
                fx * st.v * 0.15 + (Math.random() - 0.5) * 0.5,
                0.95 + Math.random() * 0.55,
                fz * st.v * 0.15 + (Math.random() - 0.5) * 0.5,
                1.25,
                112,
                0.64,
                0.71,
                0.82,
              );
            }
          }
        }
      }
      // Varm bromsrök från överhettade släpbromsar (> 240 °C)
      if (trailerOut && trailerState && trailerModel && activeTrailerId !== 'none' && trailerOut.brakeTemp_C >= 240 && Math.random() < 0.75) {
        const [trFx, trFz] = forwardVector(trailerState.heading);
        const trSpecSmoke = resolveTrailerSpec(activeTrailerId);
        const isFullSmoke = trSpecSmoke.kind === 'full_trailer' && trailerState.turntableX !== undefined && trSpecSmoke.turntableToRearAxle_m !== undefined;
        const trAxX = isFullSmoke
          ? trailerState.turntableX! - trSpecSmoke.turntableToRearAxle_m! * trFx
          : trailerState.hitchX - trSpecSmoke.hitchToAxle_m * trFx;
        const trAxZ = isFullSmoke
          ? trailerState.turntableZ! - trSpecSmoke.turntableToRearAxle_m! * trFz
          : trailerState.hitchZ - trSpecSmoke.hitchToAxle_m * trFz;
        for (const sSide of [-1, 1]) {
          spawnSmoke(
            trAxX + Math.sin(trailerState.heading) * sSide * 0.98,
            0.45,
            trAxZ + Math.cos(trailerState.heading) * sSide * 0.98,
            trFx * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
            1.0 + Math.random() * 0.5,
            trFz * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
            1.2,
            115,
            0.66,
            0.73,
            0.84,
          );
        }
      }
      // Varm bromsrök från överhettade HCT-axelgrupper (> 340 °C)
      if (hctState && activeHctPresetId) {
        const hctSpecsSmoke = hctUnitSpecs && hctUnitSpecs.length > 0 ? hctUnitSpecs : HCT_PRESETS[activeHctPresetId].units;
        for (let ui = 0; ui < hctState.units.length; ui++) {
          const up = hctState.units[ui]!;
          const us = hctSpecsSmoke[ui];
          if (!us || (up.brakeTemp_C ?? 40) <= 340 || Math.random() >= 0.7) continue;
          const [uFx, uFz] = forwardVector(up.heading);
          const ux = up.hitchX - uFx * us.hitchToAxle_m;
          const uz = up.hitchZ - uFz * us.hitchToAxle_m;
          const uy = isRouteMode ? routeElevAt(ux, uz) : 0;
          for (const sSide of [-1, 1]) {
            spawnSmoke(
              ux + Math.sin(up.heading) * sSide * 0.98,
              uy + 0.45,
              uz + Math.cos(up.heading) * sSide * 0.98,
              uFx * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
              1.0 + Math.random() * 0.5,
              uFz * st.v * 0.15 + (Math.random() - 0.5) * 0.6,
              1.25,
              118,
              0.66,
              0.73,
              0.84,
            );
          }
        }
      }
    }

    const smDrag = Math.exp(-1.9 * dt);
    for (let i = 0; i < SMOKE_N; i++) {
      if (smokeLife[i]! <= 0) continue;
      smokeLife[i] = smokeLife[i]! - dt;
      smokeVel[i * 3] = smokeVel[i * 3]! * smDrag;
      smokeVel[i * 3 + 1] = smokeVel[i * 3 + 1]! * Math.exp(-0.7 * dt) + 0.35 * dt;
      smokeVel[i * 3 + 2] = smokeVel[i * 3 + 2]! * smDrag;
      smokePos[i * 3] = smokePos[i * 3]! + smokeVel[i * 3]! * dt;
      smokePos[i * 3 + 1] = smokePos[i * 3 + 1]! + smokeVel[i * 3 + 1]! * dt;
      smokePos[i * 3 + 2] = smokePos[i * 3 + 2]! + smokeVel[i * 3 + 2]! * dt;
      smokeSize[i] = smokeSize[i]! + 34 * dt;
      const frac = Math.max(0, smokeLife[i]! / Math.max(0.1, smokeMaxLife[i]!));
      smokeAlpha[i] = frac * 0.44;
      if (smokeLife[i]! <= 0) {
        smokePos[i * 3 + 1] = -6;
        smokeAlpha[i] = 0;
      }
    }
    const sAttrs = smokePoints.geometry.attributes;
    sAttrs.position!.needsUpdate = true;
    sAttrs.aAlpha!.needsUpdate = true;
    sAttrs.aSize!.needsUpdate = true;
    sAttrs.aColor!.needsUpdate = true;
  }

  return { fx, fz, blinkOn, wantLeftBlink, wantRightBlink };
}
