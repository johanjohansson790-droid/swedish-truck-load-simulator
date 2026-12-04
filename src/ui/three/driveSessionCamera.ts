/**
 * Kamerastyrning för Provkörning & Ruttläge:
 * - Prediktiva 3D-spårband (J: Auto / På / Av)
 * - 4-punkts luftfjädrad hyttfjädring (pitch/roll + ISO 8608)
 * - Dubbla konvexa live-backspeglar (PIP) med automatisk vidvinkel
 * - 3D-back-/VBG-kopplingskamera (PIP)
 * - 5 körkameror (Följekamera, Hyttvy med blick-i-kurva, Sidorutebackvy, Hjulvy, Ovanifrån)
 * - Fri kamerarotation, zoom & mjuk återcentrering (noll Vector3-allokeringar per bildruta)
 */
import * as THREE from 'three';
import type { TrackId } from '../../game/drivingTests';
import { forwardVector, type DriveCarParams, type DriveOutput, type DriveState } from '../../physics/drive';
import { predictVehicleTrajectory } from '../../physics/driverControls';
import type { HctPresetId } from '../../physics/multiArticulation';
import type { SuspensionStepOutput } from '../../physics/suspension';
import type { TrailerOutput, TrailerPresetId, TrailerSpec, TrailerState } from '../../physics/trailer';
import { roadMicroElevation } from '../../physics/tyres';
import type { CouplingAlignment, ParkedTrailer } from '../../physics/couplingDock';
import { DEFAULT_CAMERA_SETTINGS, type CameraSettings } from './cameraConfig';
import type { DriveFreeCamState } from './driveSessionInput';
import type { DriveEffectsRig } from './driveSessionVisuals';
import type { TrailerModel, TruckGeometry } from './models';
import type { DriveCam, MirrorMode, Three, TrajectoryMode } from './sceneTypes';

export interface DriveCameraFrameArgs {
  t: Three;
  g: TruckGeometry;
  effects: DriveEffectsRig;
  freeCam: DriveFreeCamState;
  dt: number;
  st: DriveState;
  out: DriveOutput;
  suspOut: SuspensionStepOutput;
  curParams: DriveCarParams;
  fx: number;
  fz: number;
  a1Off: number;
  reverse: boolean;
  camMode: DriveCam;
  csNow: CameraSettings;
  trajMode: TrajectoryMode;
  mirrorMode: MirrorMode;
  currentTrackId: TrackId;
  activeTrailerId: TrailerPresetId;
  activeHctPresetId: HctPresetId | null;
  trailerModel: TrailerModel | null;
  trailerState: TrailerState | null;
  trailerOut: TrailerOutput | null;
  dollyLockRequested: boolean;
  parkedTrailer: ParkedTrailer | null;
  lastCouplingAlign: CouplingAlignment | null;
  resolveTrailerSpec: (id: Exclude<TrailerPresetId, 'none'>) => TrailerSpec;
  pointHitsObstacle: (x: number, z: number) => boolean;
}

export interface DriveCameraFrameResult {
  showTrajectory: boolean;
  wantMirror: boolean;
  wantMirrorRight: boolean;
  mirrorWideAngle: boolean;
  wantBackupCam: boolean;
}

export interface DriveCameraRig {
  readonly camPos: THREE.Vector3;
  readonly camTgt: THREE.Vector3;
  snapPose: (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => void;
  resetCabSuspension: () => void;
  updateFrame: (args: DriveCameraFrameArgs) => DriveCameraFrameResult;
}

function wrapMirrorAng(a: number): number {
  let r = a;
  while (r > Math.PI) r -= 2 * Math.PI;
  while (r < -Math.PI) r += 2 * Math.PI;
  return r;
}

export function createDriveCameraRig(
  initialPos: THREE.Vector3,
  initialTgt: THREE.Vector3,
  initialMode: DriveCam,
): DriveCameraRig {
  const camPos = initialPos.clone();
  const camTgt = initialTgt.clone();
  // Förallokerade arbetsvektorer (noll Vector3-allokering per bildruta)
  const _camV1 = new THREE.Vector3();
  const _camV2 = new THREE.Vector3();
  const _camV3 = new THREE.Vector3();
  const _camV4 = new THREE.Vector3();
  const _axisY = new THREE.Vector3(0, 1, 0);
  const _axisZ = new THREE.Vector3(0, 0, 1);

  let cabPitch = 0;
  let cabPitchRate = 0;
  let cabRoll = 0;
  let cabRollRate = 0;
  let cabLookYaw = 0;
  let prevDriveCamMode: DriveCam = initialMode;

  const snapPose = (px: number, py: number, pz: number, tx: number, ty: number, tz: number) => {
    camPos.set(px, py, pz);
    camTgt.set(tx, ty, tz);
  };

  const resetCabSuspension = () => {
    cabPitch = 0;
    cabPitchRate = 0;
    cabRoll = 0;
    cabRollRate = 0;
    cabLookYaw = 0;
  };

  const updateFrame = (args: DriveCameraFrameArgs): DriveCameraFrameResult => {
    const {
      t,
      g,
      effects,
      freeCam,
      dt,
      st,
      out,
      suspOut,
      curParams,
      fx,
      fz,
      a1Off,
      reverse,
      camMode,
      csNow,
      trajMode,
      mirrorMode,
      currentTrackId,
      activeTrailerId,
      activeHctPresetId,
      trailerModel,
      trailerState,
      trailerOut,
      dollyLockRequested,
      parkedTrailer,
      lastCouplingAlign,
      resolveTrailerSpec,
      pointHitsObstacle,
    } = args;

    const { TRAJ_STEPS, trajGroup, trajRearL, trajRearR, trajRearMid, trajFrontL, trajFrontR } = effects;
    const rp = t.truck.rig.position;
    const k = 1 - Math.exp(-dt * 3.5);

    // 1. Prediktiva 3D-spårband på asfalten (J växlar Auto / På / Av)
    const showTrajectory =
      trajMode === 'on' || (trajMode === 'auto' && (reverse || currentTrackId === 'swept_turn' || currentTrackId === 'circle'));
    trajGroup.visible = showTrajectory;
    if (showTrajectory) {
      const trSpecTraj = activeTrailerId !== 'none' ? resolveTrailerSpec(activeTrailerId) : null;
      const traj = predictVehicleTrajectory({
        frontAxleX: rp.x - a1Off * fx,
        frontAxleZ: rp.z - a1Off * fz,
        heading_rad: st.heading,
        wheelbase_m: curParams.wheelbase,
        frontOverhang_m: g.frontOverhang + a1Off,
        truckRearEnd_m: g.rearEnd - a1Off,
        truckWidth_m: g.extWidth,
        steer_rad: st.steer,
        reverse,
        steps: TRAJ_STEPS,
        stepLength_m: 0.6,
        trailer:
          trSpecTraj && trailerState && trailerModel
            ? {
                kind: trSpecTraj.kind ?? 'center_axle',
                hitchBehindRearAxle_m: Math.max(0.4, g.rearEnd - (a1Off + curParams.wheelbase)),
                hitchToAxle_m: trSpecTraj.hitchToAxle_m,
                dollyHitchToAxle_m: trSpecTraj.dollyHitchToAxle_m,
                turntableToRearAxle_m: trSpecTraj.turntableToRearAxle_m,
                rearEndFromPivot_m: trailerModel.isFullTrailer
                  ? trailerModel.rearEnd - trailerModel.dollyOffsetX
                  : trailerModel.rearEnd,
                extWidth_m: trailerModel.extWidth,
                dollyHeading_rad: trailerState.dollyHeading ?? trailerState.heading,
                trailerHeading_rad: trailerState.heading,
                dollyLocked: Boolean(trailerOut?.dollyLockedActive || (dollyLockRequested && Math.abs(st.v) < 4.2)),
              }
            : null,
      });
      let hitsAny = traj.willJackknife;
      for (let i = 0; i <= TRAJ_STEPS; i++) {
        const rl = traj.rearLeft[i]!;
        const rr = traj.rearRight[i]!;
        const rm = traj.rearCenter[i]!;
        const fl = traj.frontLeft[i]!;
        const fr = traj.frontRight[i]!;
        trajRearL.arr[i * 3] = rl.x;
        trajRearL.arr[i * 3 + 1] = 0.028;
        trajRearL.arr[i * 3 + 2] = rl.z;
        trajRearR.arr[i * 3] = rr.x;
        trajRearR.arr[i * 3 + 1] = 0.028;
        trajRearR.arr[i * 3 + 2] = rr.z;
        trajRearMid.arr[i * 3] = rm.x;
        trajRearMid.arr[i * 3 + 1] = 0.026;
        trajRearMid.arr[i * 3 + 2] = rm.z;
        trajFrontL.arr[i * 3] = fl.x;
        trajFrontL.arr[i * 3 + 1] = 0.024;
        trajFrontL.arr[i * 3 + 2] = fl.z;
        trajFrontR.arr[i * 3] = fr.x;
        trajFrontR.arr[i * 3 + 1] = 0.024;
        trajFrontR.arr[i * 3 + 2] = fr.z;
        if (!hitsAny && i >= 2 && (pointHitsObstacle(rl.x, rl.z) || pointHitsObstacle(rr.x, rr.z))) {
          hitsAny = true;
        }
      }
      const rearHex = hitsAny ? 0xf85149 : 0x3fb950;
      trajRearL.matL.color.setHex(rearHex);
      trajRearR.matL.color.setHex(rearHex);
      trajRearL.geoL.attributes.position!.needsUpdate = true;
      trajRearR.geoL.attributes.position!.needsUpdate = true;
      trajRearMid.geoL.attributes.position!.needsUpdate = true;
      const showFrontSweep = !reverse && Math.abs(st.steer) > 0.035;
      trajFrontL.ln.visible = showFrontSweep;
      trajFrontR.ln.visible = showFrontSweep;
      if (showFrontSweep) {
        trajFrontL.geoL.attributes.position!.needsUpdate = true;
        trajFrontR.geoL.attributes.position!.needsUpdate = true;
      }
    }

    // 2. 4-punkts hyttfjädring (luftfjädrad hytt över ramen, ~1,5 Hz + vertikal ramacceleration från suspension.ts & ISO 8608)
    const cabDt = Math.min(0.03, dt);
    const speedMicro = Math.min(1, Math.max(0, (Math.abs(st.v) - 0.8) / 10));
    const roadL = speedMicro > 0 ? roadMicroElevation(rp.x + Math.sin(st.heading), rp.z + Math.cos(st.heading)) : 0;
    const roadR = speedMicro > 0 ? roadMicroElevation(rp.x - Math.sin(st.heading), rp.z - Math.cos(st.heading)) : 0;
    const microPitch = (roadL + roadR) * 18 * speedMicro + suspOut.cabAccelZ_mps2 * 0.045;
    const microRoll = (roadL - roadR) * 26 * speedMicro;
    cabPitchRate += (-out.ax * 0.011 + microPitch - 92 * cabPitch - 11 * cabPitchRate) * cabDt;
    cabPitch = Math.max(-0.048, Math.min(0.048, cabPitch + cabPitchRate * cabDt));
    cabRollRate += (out.ay * 0.013 + microRoll - 108 * cabRoll - 12 * cabRollRate) * cabDt;
    cabRoll = Math.max(-0.055, Math.min(0.055, cabRoll + cabRollRate * cabDt));

    if (t.truck.cabMount) t.truck.cabMount.rotation.set(-cabRoll, 0, cabPitch);
    t.truck.cabInterior.visible = camMode === 'cab';
    t.truck.steeringWheel.rotation.x = st.steer * 13.5;

    // 3. Dubbla konvexa live-backspeglar (vänster & höger) med automatisk vidvinkel vid backning / skarp släpvinkel
    const autoMirrors = camMode === 'cab' || camMode === 'window' || reverse || activeTrailerId !== 'none';
    const wantMirror = mirrorMode === 'off' ? false : mirrorMode === 'both' || mirrorMode === 'left' ? true : autoMirrors;
    const wantMirrorRight = mirrorMode === 'off' || mirrorMode === 'left' ? false : mirrorMode === 'both' ? true : autoMirrors;
    t.mirrorActive = wantMirror;
    t.mirrorRightActive = wantMirrorRight;
    t.truck.rig.updateMatrixWorld(true);
    const boxBendRad = trailerState ? wrapMirrorAng(trailerState.heading - st.heading) : 0;
    const psi1Rad = trailerOut?.articulationRad ?? 0;
    const psiBend = Math.abs(boxBendRad) > Math.abs(psi1Rad) ? boxBendRad : psi1Rad;
    const absPsiMirror = Math.max(
      Math.abs(trailerOut?.articulationDeg ?? 0),
      Math.abs(trailerOut?.turntableArticulationDeg ?? 0),
      Math.abs((boxBendRad * 180) / Math.PI),
    );
    const mirrorWideAngle = reverse || absPsiMirror > 8;
    const desiredMirrorFov = 38 + Math.min(14, absPsiMirror * 0.28 + (reverse ? 4 : 0));
    if (wantMirror) {
      const panL = Math.max(0, Math.min(2.6, -Math.sin(psiBend) * 2.8));
      const mEyeL = t.truck.body.localToWorld(_camV1.set(-g.frontOverhang + 0.18, 2.52, g.extWidth / 2 + 0.33));
      const mAimL = t.truck.body.localToWorld(_camV2.set(g.rearEnd + 11, 1.25, g.extWidth / 2 - 0.22 + panL));
      t.mirrorCam.position.copy(mEyeL);
      t.mirrorCam.lookAt(mAimL);
      if (Math.abs(t.mirrorCam.fov - desiredMirrorFov) > 0.2) {
        t.mirrorCam.fov += (desiredMirrorFov - t.mirrorCam.fov) * Math.min(1, dt * 6);
        t.mirrorCam.updateProjectionMatrix();
      }
    }
    if (wantMirrorRight) {
      const panR = Math.max(0, Math.min(2.6, Math.sin(psiBend) * 2.8));
      const mEyeR = t.truck.body.localToWorld(_camV1.set(-g.frontOverhang + 0.18, 2.52, -(g.extWidth / 2 + 0.33)));
      const mAimR = t.truck.body.localToWorld(_camV2.set(g.rearEnd + 11, 1.25, -(g.extWidth / 2 - 0.22 + panR)));
      t.mirrorRightCam.position.copy(mEyeR);
      t.mirrorRightCam.lookAt(mAimR);
      if (Math.abs(t.mirrorRightCam.fov - desiredMirrorFov) > 0.2) {
        t.mirrorRightCam.fov += (desiredMirrorFov - t.mirrorRightCam.fov) * Math.min(1, dt * 6);
        t.mirrorRightCam.updateProjectionMatrix();
      }
    }

    // 4. 3D-back-/VBG-kopplingskamera (PIP): aktiveras automatiskt i backväxel eller inom 15 m från parkerat släp
    const nearParked = Boolean(parkedTrailer && lastCouplingAlign && lastCouplingAlign.dist_m <= 15);
    const wantBackupCam = reverse || nearParked;
    t.backupCamActive = wantBackupCam;
    if (wantBackupCam) {
      if (trailerModel && trailerState && !nearParked) {
        trailerModel.rig.updateMatrixWorld(true);
        const bxRear = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX : trailerModel.rearEnd;
        const bEye = trailerModel.body.localToWorld(_camV1.set(bxRear + 0.05, 3.15, 0));
        const bAim = trailerModel.body.localToWorld(_camV2.set(bxRear + 7.5, 0.35, 0));
        t.backupCam.position.copy(bEye);
        t.backupCam.lookAt(bAim);
      } else {
        // VBG-kamera direkt över dragkroken riktad snett ned mot kopplingskäft och dragstångsögla
        const bEye = t.truck.body.localToWorld(_camV1.set(g.rearEnd - 0.18, nearParked ? 1.55 : 2.95, 0));
        const bAim = t.truck.body.localToWorld(_camV2.set(g.rearEnd + (nearParked ? 3.2 : 6.8), nearParked ? 0.42 : 0.35, 0));
        t.backupCam.position.copy(bEye);
        t.backupCam.lookAt(bAim);
      }
    }

    // 5. Fri kamerarotation & återcentrering under Provkörning
    const fovDelta = csNow.fovDeg - DEFAULT_CAMERA_SETTINGS.fovDeg;
    if (camMode !== prevDriveCamMode) {
      prevDriveCamMode = camMode;
      freeCam.yaw = 0;
      freeCam.pitch = 0;
      freeCam.zoom = 1.0;
      t.camera.up.set(0, 1, 0);
    }
    if (!csNow.driveFreeLook) {
      freeCam.yaw = 0;
      freeCam.pitch = 0;
      freeCam.zoom = 1.0;
    } else if (csNow.driveAutoCenter && !freeCam.dragging && Math.abs(st.v) > 1.2) {
      const decay = Math.exp(-dt * 1.45);
      freeCam.yaw *= decay;
      freeCam.pitch *= decay;
      if (Math.abs(freeCam.yaw) < 0.002) freeCam.yaw = 0;
      if (Math.abs(freeCam.pitch) < 0.002) freeCam.pitch = 0;
    }

    let targetFov = csNow.fovDeg;
    if (camMode === 'cab') {
      t.camera.up.set(0, 1, 0);
      t.truck.cabInterior.rotation.set(-cabRoll * 0.45, 0, cabPitch * 0.45);
      // Mjuk blick-i-kurva (upp till ~±9° med rattutslaget) + fri huvudvridning med musen
      cabLookYaw += (st.steer * 5.8 - cabLookYaw) * Math.min(1, dt * 5.5);
      const eyeLocal = _camV1.set(-g.frontOverhang - 0.1, 2.42 - cabPitch * 0.1, 0.52 - cabRoll * 0.12);
      const baseLookDist = 26;
      const baseDy = -1.07 - cabPitch * 14;
      const baseDz = -cabRoll * 2.0 + cabLookYaw;
      const lookVec = _camV2.set(-baseLookDist, baseDy, baseDz);
      if (freeCam.yaw !== 0 || freeCam.pitch !== 0) {
        lookVec.applyAxisAngle(_axisZ, -freeCam.pitch);
        lookVec.applyAxisAngle(_axisY, freeCam.yaw);
      }
      const aimLocal = _camV3.copy(eyeLocal).add(lookVec);
      const eye = t.truck.body.localToWorld(eyeLocal);
      const aim = t.truck.body.localToWorld(aimLocal);
      camPos.copy(eye);
      camTgt.copy(aim);
      targetFov = Math.max(40, Math.min(78, 58 + fovDelta + (freeCam.zoom - 1) * 16));
    } else if (camMode === 'window') {
      t.camera.up.set(0, 1, 0);
      // Sidoruta-backvy: föraren lutar ut huvudet genom vänster sidoruta och ser rakt bakåt längs skåp och hela släpet!
      const panOut = trailerOut ? Math.max(-1.2, Math.min(3.6, -Math.sin(psiBend) * 4.0)) : 0;
      const eyeLocal = _camV1.set(-g.frontOverhang + 0.56, 2.38 - cabPitch * 0.1, g.extWidth / 2 + 0.28);
      const aimLocal = _camV2.set(g.rearEnd + (activeTrailerId !== 'none' ? 15 : 8), 1.28, g.extWidth / 2 - 0.08 + panOut);
      const dirLocal = aimLocal.sub(eyeLocal);
      if (freeCam.yaw !== 0 || freeCam.pitch !== 0) {
        dirLocal.applyAxisAngle(_axisZ, freeCam.pitch);
        dirLocal.applyAxisAngle(_axisY, freeCam.yaw);
      }
      const aimTargetLocal = _camV3.copy(eyeLocal).add(dirLocal);
      const eye = t.truck.body.localToWorld(eyeLocal);
      const aim = t.truck.body.localToWorld(aimTargetLocal);
      camPos.lerp(eye, Math.min(1, dt * 10));
      camTgt.lerp(aim, Math.min(1, dt * 10));
      targetFov = Math.max(36, Math.min(72, 50 + fovDelta + (freeCam.zoom - 1) * 14));
    } else if (camMode === 'wheel') {
      t.camera.up.set(0, 1, 0);
      // Generös hjul- och chassivy (fri från sidoskjol, roterbar och zoombar)
      const ch = Math.cos(st.heading);
      const sh = Math.sin(st.heading);
      const look = _camV1.set(rp.x + 3.0 * ch, 0.95, rp.z - 3.0 * sh);
      const distScale = freeCam.zoom * csNow.chaseDistanceScale;
      const baseOff = _camV2.set(
        (0.9 * ch + 7.4 * sh) * distScale,
        1.15 * distScale,
        (-0.9 * sh + 7.4 * ch) * distScale,
      );
      if (freeCam.yaw !== 0 || freeCam.pitch !== 0) {
        baseOff.applyAxisAngle(_axisY, freeCam.yaw);
        const horiz = Math.hypot(baseOff.x, baseOff.z);
        baseOff.y = Math.max(0.35, Math.min(10, baseOff.y + horiz * Math.sin(freeCam.pitch) * 0.85));
      }
      const desired = _camV3.copy(look).add(baseOff);
      camPos.lerp(desired, Math.min(1, dt * 8));
      camTgt.lerp(look, Math.min(1, dt * 8));
      targetFov = Math.max(35, Math.min(68, 44 + fovDelta));
    } else if (camMode === 'top') {
      const isFullTr = trailerModel?.isFullTrailer ?? false;
      const isBk4Tr = (trailerModel?.rearAxles ?? 2) >= 3;
      const hctTopExtra =
        activeHctPresetId === 'adouble34' || activeHctPresetId === 'bdouble32'
          ? 24
          : activeHctPresetId === 'nordic27'
            ? 18
            : activeHctPresetId === 'semi136'
              ? 8
              : 0;
      const topH = (isBk4Tr ? 44 : isFullTr ? 40 : activeTrailerId !== 'none' ? 32 : 26 + hctTopExtra) * freeCam.zoom;
      const topBack = isBk4Tr ? 12.5 : isFullTr ? 11 : activeTrailerId !== 'none' ? 7 : 3 + hctTopExtra * 0.48;
      const look = _camV1.set(rp.x - fx * topBack, rp.y + 1.2, rp.z - fz * topBack);
      const tiltOff = _camV2.set(0, topH, 0.01);
      if (freeCam.yaw !== 0) {
        tiltOff.x = Math.sin(freeCam.yaw) * topH * 0.28;
        tiltOff.z = Math.cos(freeCam.yaw) * topH * 0.28;
      }
      const desired = _camV3.copy(look).add(tiltOff);
      if (csNow.topCamFollowHeading && Math.abs(freeCam.yaw) < 0.01) {
        t.camera.up.set(fx, 0, fz);
      } else {
        t.camera.up.set(0, 1, 0);
      }
      camPos.lerp(desired, k);
      camTgt.lerp(look, k);
      targetFov = Math.max(35, Math.min(68, 42 + fovDelta));
    } else {
      t.camera.up.set(0, 1, 0);
      const isFullTr = trailerModel?.isFullTrailer ?? false;
      const isBk4Tr = (trailerModel?.rearAxles ?? 2) >= 3;
      const hctBehindExtra =
        activeHctPresetId === 'adouble34' || activeHctPresetId === 'bdouble32'
          ? 24
          : activeHctPresetId === 'nordic27'
            ? 18
            : activeHctPresetId === 'semi136'
              ? 11
              : 0;
      const distScale = csNow.chaseDistanceScale * freeCam.zoom;
      const behind = (g.rearEnd + (isBk4Tr ? 24.5 : isFullTr ? 22 : activeTrailerId !== 'none' ? 16.5 : 10 + hctBehindExtra)) * distScale;
      const chaseY = (isBk4Tr ? 7.6 : isFullTr ? 7.2 : activeTrailerId !== 'none' ? 6.4 : 5.4 + (hctBehindExtra > 0 ? 2.4 : 0)) * Math.sqrt(distScale);
      let lookX: number;
      let lookZ: number;
      const baseOff = _camV2;
      if (reverse) {
        // Stabil back-följekamera knuten till vald backväxel (aldrig 180°-kast vid stillastående!):
        // snett ovanför förarsidan med fri sikt över hytten mot bakstam/släp och lastficka.
        const lxSide = Math.sin(st.heading) * 3.4 * distScale;
        const lzSide = Math.cos(st.heading) * 3.4 * distScale;
        if (trailerState && trailerModel) {
          const [trFxC, trFzC] = forwardVector(trailerState.heading);
          const pivXC = trailerModel.isFullTrailer ? (trailerState.turntableX ?? trailerState.hitchX) : trailerState.hitchX;
          const pivZC = trailerModel.isFullTrailer ? (trailerState.turntableZ ?? trailerState.hitchZ) : trailerState.hitchZ;
          const armC = trailerModel.isFullTrailer ? trailerModel.rearEnd - trailerModel.dollyOffsetX : trailerModel.rearEnd;
          lookX = rp.x * 0.35 + (pivXC - armC * trFxC) * 0.65;
          lookZ = rp.z * 0.35 + (pivZC - armC * trFzC) * 0.65;
        } else {
          lookX = rp.x - fx * g.rearEnd;
          lookZ = rp.z - fz * g.rearEnd;
        }
        baseOff.set(
          rp.x + fx * (behind * 0.52) + lxSide - lookX,
          chaseY + 3.4 - 1.6,
          rp.z + fz * (behind * 0.52) + lzSide - lookZ,
        );
      } else {
        lookX = rp.x + fx * (isFullTr ? 2 : activeTrailerId !== 'none' ? 3 : 6);
        lookZ = rp.z + fz * (isFullTr ? 2 : activeTrailerId !== 'none' ? 3 : 6);
        baseOff.set(rp.x - fx * behind - lookX, chaseY - 1.6, rp.z - fz * behind - lookZ);
        // När bilen står backad intill lastkajen: vrid automatiskt ut kameran i fri 3/4-vinkel utanför kajväggen/taket,
        // och glid mjukt in rakt bakom bilen så snart man rullar 8–10 m fram från kajen!
        if (rp.x > t.dock.x0 - 12 && Math.abs(rp.z) < 8.5) {
          const dockClear = Math.max(0, Math.min(1, (rp.x - (t.dock.x0 - 12)) / 9));
          baseOff.applyAxisAngle(_axisY, -dockClear * 0.88);
          baseOff.y += dockClear * 2.4;
        }
      }
      if (freeCam.yaw !== 0 || freeCam.pitch !== 0) {
        baseOff.applyAxisAngle(_axisY, freeCam.yaw);
        const horiz = Math.hypot(baseOff.x, baseOff.z);
        const curPitch = Math.atan2(baseOff.y, Math.max(0.5, horiz));
        const nextPitch = Math.max(0.08, Math.min(1.22, curPitch + freeCam.pitch));
        const rad = baseOff.length();
        const newHoriz = Math.cos(nextPitch) * rad;
        const scaleH = horiz > 1e-4 ? newHoriz / horiz : 1;
        baseOff.x *= scaleH;
        baseOff.z *= scaleH;
        baseOff.y = Math.sin(nextPitch) * rad;
      }
      const look = _camV1.set(lookX, rp.y + 1.6, lookZ);
      const desired = _camV4.copy(look).add(baseOff);
      camPos.lerp(desired, k);
      camTgt.lerp(look, k);
      targetFov = Math.max(35, Math.min(72, csNow.fovDeg + Math.min(7, (Math.abs(st.v) / 25) * 7)));
    }

    t.camera.position.copy(camPos);
    t.controls.target.copy(camTgt);
    t.camera.lookAt(camTgt);
    if (Math.abs(t.camera.fov - targetFov) > 0.01) {
      t.camera.fov += (targetFov - t.camera.fov) * k;
      t.camera.updateProjectionMatrix();
    }

    return { showTrajectory, wantMirror, wantMirrorRight, mirrorWideAngle, wantBackupCam };
  };

  return { camPos, camTgt, snapPose, resetCabSuspension, updateFrame };
}
