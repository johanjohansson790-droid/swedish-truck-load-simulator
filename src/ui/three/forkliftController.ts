import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { canPlace, clampToSpace, snapCm } from '../../cargo/collision';
import { cargoSpaceOf } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import { canReachPlace, canTakeOut, openSides, type AccessSide } from '../../game/access';
import {
  FORKLIFT_SPECS,
  forkLoadWorldPos,
  initForkliftState,
  stepForklift,
  type ForkliftKind,
  type ForkliftState,
} from '../../physics/forklift';
import type { VehicleProfile } from '../../vehicles/types';
import { sfx } from '../sound';
import type { CameraSettings } from './cameraConfig';
import {
  buildDrivableForklift,
  buildPallet,
  setSideWallFold,
  truckGeometry,
  updateCutaway,
  type DrivableForkliftModel,
} from './models';
import { fmtKg } from './sceneHelpers';
import type {
  ForkliftHudState,
  ForkliftTouchState,
  Scene3DProps,
  Three,
  View,
} from './sceneTypes';

export interface ForkliftSessionContext {
  three: Three;
  mode: ForkliftKind;
  vehicle: VehicleProfile;
  propsRef: MutableRefObject<Scene3DProps>;
  camSettingsRef: MutableRefObject<CameraSettings>;
  flTouchRef: MutableRefObject<ForkliftTouchState>;
  viewRef: MutableRefObject<View>;
  setForkliftHud: (hud: ForkliftHudState | null) => void;
  snapCamera: (view: View) => void;
}

/**
 * Startar en körbar 3D-motviktstruck / el-pallyft vid lastkajen (Truckläge [Y]).
 * Hanterar fysiksteg, betongramp, pallplockning, tipprisk, kamera och full resursstädning.
 */
export function startForkliftSession(ctx: ForkliftSessionContext): () => void {
  const { three: t, mode, vehicle, propsRef, camSettingsRef, flTouchRef, viewRef, setForkliftHud, snapCamera } = ctx;
  const g = truckGeometry(vehicle);
  const space = cargoSpaceOf(vehicle);
  const spec = FORKLIFT_SPECS[mode];
  const flModel: DrivableForkliftModel = buildDrivableForklift(mode, t.cache);
  t.scene.add(flModel.rig);

  let flSt: ForkliftState = initForkliftState(mode, t.dock.x0 + 3.4, g.floorY, -2.8, 0);
  let camMode: 'chase' | 'cab' | 'overview' = 'chase';
  let carriedItem: CargoItem | null = null;
  let carriedPreview: THREE.Group | null = null;
  let feedbackMsg: string | null = null;
  let feedbackUntil = 0;

  const showMsg = (m: string) => {
    feedbackMsg = m;
    feedbackUntil = performance.now() + 3400;
  };

  const rampX0 = t.dock.x0 + 3.2;
  const rampLen = 8.5;
  const inRampZone = (x: number, z: number) =>
    z >= t.dock.area.z0 - 2.35 && z < t.dock.area.z0 + 0.35 && x >= rampX0 - 0.6 && x <= rampX0 + rampLen + 0.9;

  const groundAt = (x: number, z: number, curY: number): number => {
    // Södra betongrampen mellan gårdsplanen (x = rampX0, y = 0) och lastkajen (x = rampX0 + rampLen, y = floorY)
    if (inRampZone(x, z)) {
      const frac = Math.max(0, Math.min(1, (x - rampX0) / rampLen));
      // Tillåt bara övergång vid kajänden om man är nära kajhöjd, eller vid markänden om man är nära marknivå/mitt på rampen
      if (Math.abs(g.floorY * frac - curY) <= 0.55) {
        return g.floorY * frac;
      }
    }
    // På lastkajens betongplan eller inne i skåpet – ENDAST om trucken redan befinner sig på kajhöjd (ingen +1,25 m teleportering från gården!)
    if (curY >= g.floorY - 0.42) {
      if (x >= t.dock.x0 - 0.25 && x <= t.dock.area.x1 + 0.2 && z >= t.dock.area.z0 - 0.15 && z <= t.dock.area.z1 + 0.15) {
        return g.floorY;
      }
      if (x >= g.front - 0.2 && x <= g.rearEnd + 0.3 && Math.abs(z) <= g.W / 2 + 0.15) {
        return g.floorY;
      }
    }
    return 0;
  };

  const setCarriedVisibility = (id: string, visible: boolean) => {
    const m = t.pallets.get(id);
    if (m) m.visible = visible;
  };

  const clearCarriedPreview = () => {
    if (carriedPreview) {
      flModel.carriedAnchor.remove(carriedPreview);
      carriedPreview.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !t.cache.hasGeo(m.geometry)) m.geometry.dispose();
      });
      carriedPreview = null;
    }
    if (carriedItem) {
      setCarriedVisibility(carriedItem.id, true);
      carriedItem = null;
    }
    flSt = { ...flSt, carriedId: null, carriedUnit: null };
  };

  const resetTippedForklift = () => {
    clearCarriedPreview();
    flSt = { ...flSt, v: 0, pitchRad: 0, tippedForward: false, forkHeight_m: spec.minForkY_m + 0.04 };
    sfx.air();
    showMsg('Trucken rätades upp och sänkte gafflarna – buret kolli återställdes tryggt.');
  };

  const togglePickupDrop = () => {
    if (flSt.tippedForward) {
      sfx.error();
      showMsg('Trucken har tippat framåt – tryck U (eller "Räta upp truck") först!');
      return;
    }
    const curItems = propsRef.current.items;
    const fw = forkLoadWorldPos(flSt);
    const rawAllowed = propsRef.current.access ?? openSides(vehicle);
    const allowedSides: AccessSide[] = rawAllowed.length ? rawAllowed : ['rear'];
    if (!carriedItem) {
      // Leta närmaste nåbara kolli på kajen (exakt samma slot(idx) som 3D-scenen!) eller i skåpet
      let best: { it: CargoItem; dist: number; worldY: number } | null = null;
      for (let idx = 0; idx < curItems.length; idx++) {
        const it = curItems[idx]!;
        let ix: number;
        let iy: number;
        let iz: number;
        if (it.loaded) {
          const f = footprint(it);
          ix = g.front + (f.u0 + f.u1) / 2;
          iy = g.floorY + it.w;
          iz = g.W / 2 - (f.v0 + f.v1) / 2;
        } else {
          const sl = t.dock.slot(idx);
          ix = sl.x;
          iy = sl.y;
          iz = sl.z;
        }
        const dXZ = Math.hypot(ix - fw.x, iz - fw.z);
        const dY = Math.abs(iy - fw.y);
        if (dXZ <= 2.35 && dY <= 1.0 && (!best || dXZ < best.dist)) {
          best = { it, dist: dXZ, worldY: iy };
        }
      }
      if (!best) {
        sfx.error();
        showMsg('Inget kolli inom räckhåll – kör närmare med gafflarna i rätt höjd (R/F).');
        return;
      }
      if (best.it.fixed) {
        sfx.error();
        showMsg(`${best.it.name} är fastlåst i uppdraget och får inte flyttas.`);
        return;
      }
      if (best.it.loaded) {
        const check = canTakeOut(best.it, curItems, space, allowedSides);
        if (!check.ok) {
          sfx.error();
          showMsg(`${best.it.name} blockeras av ${check.blockedBy[0]?.name ?? 'annat kolli'} (åtkomst: ${allowedSides.join('/')}).`);
          return;
        }
      }
      carriedItem = best.it;
      flSt = { ...flSt, carriedId: best.it.id, carriedUnit: 'truck' };
      setCarriedVisibility(best.it.id, false);
      carriedPreview = buildPallet(best.it, t.cache);
      if (best.it.rotated) carriedPreview.rotation.y = Math.PI / 2;
      flModel.carriedAnchor.add(carriedPreview);
      sfx.lift();
      showMsg(`Lyfte ${best.it.name} (${fmtKg(best.it.mass)}) – kör till flaket eller kajen och tryck Mellanslag.`);
    } else {
      // Släpp buret kolli på flaket eller på kajen
      const it = carriedItem;
      const lu = it.rotated ? it.width : it.length;
      const lv = it.rotated ? it.length : it.width;
      const overDeck =
        fw.x >= g.front - 0.3 &&
        fw.x <= g.front + g.L + 0.3 &&
        Math.abs(fw.z) <= g.W / 2 + 0.25 &&
        fw.y >= g.floorY - 0.55;
      if (overDeck) {
        // Om trucken står nere på gårdsplanen (y < floorY − 0,4 m) kan den bara lasta in genom en öppen sida (t.ex. vänster sida)!
        if (flSt.y < g.floorY - 0.4) {
          const fromLeft = flSt.z > 0;
          const sideNeeded: AccessSide = fromLeft ? 'left' : 'right';
          if (!allowedSides.includes(sideNeeded)) {
            sfx.error();
            showMsg(`Sidan (${sideNeeded === 'left' ? 'vänster' : 'höger'}) är stängd i detta uppdrag – lasta bakifrån via kajen!`);
            return;
          }
        }
        const rawU = fw.x - g.front - lu / 2;
        const rawV = g.W / 2 - fw.z - lv / 2;
        const ddCfg = propsRef.current.doubleDeck;
        const twCfg = propsRef.current.thermoWall;
        const wTarget =
          ddCfg?.enabled && fw.y >= g.floorY + ddCfg.deckHeight_m - 0.38 ? ddCfg.deckHeight_m : 0;
        const clamped = clampToSpace(it, snapCm(rawU), snapCm(rawV), space);
        const others = curItems.filter((x) => x.id !== it.id);
        const candItem: CargoItem = { ...it, loaded: true, u: clamped.u, v: clamped.v, w: wTarget };
        const fits = canPlace(candItem, clamped.u, clamped.v, others, space, it.rotated, {
          doubleDeck: ddCfg,
          thermoWall: twCfg,
        });
        const sameLvl = others.filter((o) => Math.abs(o.w - wTarget) < 0.25);
        const reach = canReachPlace(candItem, clamped.u, clamped.v, sameLvl, space, allowedSides, it.rotated).ok;
        if (!fits || !reach) {
          sfx.error();
          showMsg(!fits ? 'Kollision, frihöjd, mellanvägg eller saknat bomplan – justera läge/gaffelhöjd.' : 'Vägen in är blockerad från tillåtna öppningar.');
          return;
        }
        clearCarriedPreview();
        propsRef.current.onForkliftCommit?.(it.id, { loaded: true, u: clamped.u, v: clamped.v, w: wTarget });
        sfx.place();
        showMsg(`Placerade ${it.name} på ${wTarget > 0.1 ? 'Plan 2' : 'Plan 1'} (u=${Math.round(clamped.u * 100)} cm, v=${Math.round(clamped.v * 100)} cm).`);
      } else if (
        fw.x >= t.dock.x0 - 0.35 &&
        fw.x <= t.dock.area.x1 + 0.4 &&
        fw.z >= t.dock.area.z0 - 0.4 &&
        fw.z <= t.dock.area.z1 + 0.4 &&
        fw.y >= g.floorY - 0.35
      ) {
        clearCarriedPreview();
        propsRef.current.onForkliftCommit?.(it.id, { loaded: false });
        sfx.lift();
        showMsg(`Ställde ned ${it.name} på lastkajen.`);
      } else {
        sfx.error();
        showMsg('Kör fram till flaket (bakdörr eller öppen sida med höjda gafflar) eller upp på kajen.');
      }
    }
  };

  const held = new Set<string>();
  let flYaw = 0;
  let flPitch = 0;
  let flZoom = 1.0;
  let flDragging = false;
  let flPtrId: number | null = null;
  let flLastX = 0;
  let flLastY = 0;
  const recenterFlCam = () => {
    flYaw = 0;
    flPitch = 0;
    flZoom = 1.0;
  };
  const flCanvas = t.renderer.domElement;
  const onFlPtrDown = (e: PointerEvent) => {
    if (!camSettingsRef.current.driveFreeLook) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    flDragging = true;
    flPtrId = e.pointerId;
    flLastX = e.clientX;
    flLastY = e.clientY;
    try {
      flCanvas.setPointerCapture(e.pointerId);
    } catch {
      /* äldre webbläsare */
    }
  };
  const onFlPtrMove = (e: PointerEvent) => {
    if (!flDragging || flPtrId !== e.pointerId) return;
    const dx = e.clientX - flLastX;
    const dy = e.clientY - flLastY;
    flLastX = e.clientX;
    flLastY = e.clientY;
    const cs = camSettingsRef.current;
    const sens = 0.0055 * cs.rotateSpeed;
    const ySign = cs.invertY ? -1 : 1;
    if (camMode === 'cab') {
      flYaw = Math.max(-1.2, Math.min(1.2, flYaw - dx * sens));
      flPitch = Math.max(-0.35, Math.min(0.45, flPitch - dy * sens * ySign));
    } else {
      flYaw -= dx * sens;
      if (flYaw > Math.PI) flYaw -= 2 * Math.PI;
      if (flYaw < -Math.PI) flYaw += 2 * Math.PI;
      flPitch = Math.max(-0.25, Math.min(0.8, flPitch + dy * sens * ySign));
    }
  };
  const onFlPtrUp = (e: PointerEvent) => {
    if (flPtrId !== e.pointerId) return;
    flDragging = false;
    flPtrId = null;
  };
  const onFlWheel = (e: WheelEvent) => {
    if (!camSettingsRef.current.driveFreeLook) return;
    e.preventDefault();
    const step = Math.sign(e.deltaY) * 0.08 * camSettingsRef.current.zoomSpeed;
    flZoom = Math.max(0.55, Math.min(1.9, flZoom * (1 + step)));
  };
  const onFlDblClick = () => {
    if (camSettingsRef.current.driveFreeLook) recenterFlCam();
  };
  const onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    const tg = e.target as HTMLElement | null;
    const inModalOrField =
      tg instanceof HTMLInputElement ||
      tg instanceof HTMLSelectElement ||
      tg instanceof HTMLTextAreaElement ||
      Boolean(tg?.isContentEditable) ||
      Boolean(document.querySelector('.overlay, .modal-backdrop, .print-modal-backdrop'));
    if (inModalOrField) {
      if (e.type === 'keyup') held.delete(k);
      return;
    }
    if (e.type === 'keydown') {
      if (k === 'escape' || k === 'y') {
        e.preventDefault();
        e.stopPropagation();
        propsRef.current.onForkliftMode?.('off');
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        return;
      }
      if ((k === '0' || k === 'home') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        recenterFlCam();
        return;
      }
      if (k === 'u' && !e.repeat && flSt.tippedForward) {
        e.preventDefault();
        e.stopPropagation();
        resetTippedForklift();
        return;
      }
      if (k === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) togglePickupDrop();
        return;
      }
      if (k === 'c' && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        camMode = camMode === 'chase' ? 'cab' : camMode === 'cab' ? 'overview' : 'chase';
        recenterFlCam();
        return;
      }
      if (k === 'tab' && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        propsRef.current.onForkliftMode?.(mode === 'counterbalance' ? 'pallet_jack' : 'counterbalance');
        return;
      }
      if (['w', 'a', 's', 'd', 'r', 'f', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(k)) {
        e.preventDefault();
        e.stopPropagation();
        held.add(k);
      }
    } else {
      held.delete(k);
    }
  };
  const clearHeld = () => {
    held.clear();
    flDragging = false;
    flPtrId = null;
  };
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('blur', clearHeld);
  flCanvas.addEventListener('pointerdown', onFlPtrDown);
  flCanvas.addEventListener('pointermove', onFlPtrMove);
  flCanvas.addEventListener('pointerup', onFlPtrUp);
  flCanvas.addEventListener('pointercancel', onFlPtrUp);
  flCanvas.addEventListener('wheel', onFlWheel, { passive: false });
  flCanvas.addEventListener('dblclick', onFlDblClick);

  t.anim.cam = null;
  t.forklifting = true;
  t.controls.enabled = false;
  let raf = 0;
  let lastT = performance.now();
  let hudAt = 0;
  const camPos = t.camera.position.clone();
  const camTgt = t.controls.target.clone();

  const loop = (now: number) => {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;

    if (flTouchRef.current.resetTipped) {
      flTouchRef.current.resetTipped = false;
      resetTippedForklift();
    }
    if (flTouchRef.current.togglePickup) {
      flTouchRef.current.togglePickup = false;
      togglePickupDrop();
    }
    if (flTouchRef.current.cycleCam) {
      flTouchRef.current.cycleCam = false;
      camMode = camMode === 'chase' ? 'cab' : camMode === 'cab' ? 'overview' : 'chase';
    }

    const drive =
      (held.has('w') || held.has('arrowup') ? 1 : 0) -
      (held.has('s') || held.has('arrowdown') ? 1 : 0) +
      flTouchRef.current.throttle;
    const steer =
      (held.has('a') || held.has('arrowleft') ? 1 : 0) -
      (held.has('d') || held.has('arrowright') ? 1 : 0) +
      flTouchRef.current.steer;
    const lift = (held.has('r') ? 1 : 0) - (held.has('f') ? 1 : 0) + flTouchRef.current.lift;
    const brake = held.has('shift') || flTouchRef.current.brake;

    const prevX = flSt.x;
    const prevZ = flSt.z;
    const prevY = flSt.y;
    const out = stepForklift(
      flSt,
      {
        drive: Math.max(-1, Math.min(1, drive)),
        steer: Math.max(-1, Math.min(1, steer)),
        lift: Math.max(-1, Math.min(1, lift)),
        brake,
        carriedMass_kg: carriedItem?.mass ?? 0,
        carriedCogH_m: carriedItem?.cogHeight ?? 0.6,
        groundY_m: groundAt(flSt.x, flSt.z, flSt.y),
      },
      dt,
    );
    flSt = out.state;
    // Förhindra att trucken kör rakt genom solida kajväggen/lastbilschassit på marknivå eller faller 1,25 m ut över kajkanten
    const nextGround = groundAt(flSt.x, flSt.z, prevY);
    if (prevY < 0.35 && !inRampZone(flSt.x, flSt.z)) {
      const hitDockWall =
        flSt.x > t.dock.x0 - 0.55 && flSt.x < t.dock.area.x1 + 0.4 && flSt.z > t.dock.area.z0 - 0.45 && flSt.z < t.dock.area.z1 + 0.45;
      const hitTruckChassis =
        flSt.x > -g.frontOverhang - 0.45 && flSt.x < g.rearEnd + 0.35 && Math.abs(flSt.z) < g.extWidth / 2 + 0.55;
      if (hitDockWall || hitTruckChassis) {
        flSt = { ...flSt, x: prevX, z: prevZ, y: prevY, v: 0 };
      } else {
        flSt = { ...flSt, y: nextGround };
      }
    } else if (prevY >= g.floorY - 0.35 && nextGround < g.floorY - 0.45 && !inRampZone(flSt.x, flSt.z)) {
      // Stoppa vid kajkanten / skåpets sidokant så trucken inte stupar ut i luften utanför rampen!
      flSt = { ...flSt, x: prevX, z: prevZ, y: prevY, v: 0 };
    } else {
      flSt = { ...flSt, y: nextGround };
    }
    // Begränsa inom gårdsområdet kring kaj och lastbil
    flSt.x = Math.max(-18, Math.min(t.dock.area.x1 - 0.8, flSt.x));
    flSt.z = Math.max(-14, Math.min(12, flSt.z));

    // Synka 3D-truckens rigg, lyftgafflar, bakhjulsstyrning, hjulrullning, tippvinkel & rotorljus
    flModel.rig.position.set(flSt.x, flSt.y, flSt.z);
    flModel.rig.rotation.y = flSt.heading;
    flModel.pitchGroup.rotation.z = flSt.pitchRad;
    flModel.forkCarriage.position.y = flSt.forkHeight_m - spec.minForkY_m;
    for (const sp of flModel.rearSteerPivots) sp.rotation.y = -flSt.steer;
    for (const fw of flModel.frontWheels) fw.rotation.z = flSt.travelled / 0.32;
    for (const rw of flModel.rearWheels) rw.rotation.z = flSt.travelled / 0.25;
    flModel.beaconMat.emissiveIntensity = 0.8 + 1.8 * (0.5 + 0.5 * Math.sin(now * 0.012));
    const darkTime = (propsRef.current.timeOfDay ?? 'day') !== 'day';
    for (const hl of flModel.headlights) hl.intensity = darkTime ? 24 : 0;
    // Öppna 4-bladig viksida automatiskt när trucken kör in längs vänster sida
    if (t.truck.sideWallFold) {
      const swCur = (t.truck.sideWallFold.group.userData.open01 as number | undefined) ?? 0;
      const nearLeft = flSt.z > g.W / 2 + 0.25 && flSt.x >= g.front - 2.5 && flSt.x <= g.rearEnd + 2.5;
      const swGoal = propsRef.current.sideWallOpen || nearLeft ? 1 : 0;
      const swNext = swCur + Math.max(-1.8 * dt, Math.min(1.8 * dt, swGoal - swCur));
      t.truck.sideWallFold.group.userData.open01 = swNext;
      setSideWallFold(t.truck, swNext);
    }

    // Kamera: Följekamera / Förarplats (fri sikt förbi mastcylindern) / Översikt – med fri musrotation & zoom
    const [fx, fz] = [-Math.cos(flSt.heading), Math.sin(flSt.heading)];
    const [rxSide, rzSide] = [Math.sin(flSt.heading), Math.cos(flSt.heading)];
    const csFl = camSettingsRef.current;
    const flScale = csFl.chaseDistanceScale * flZoom;
    let wantPos: THREE.Vector3;
    let wantTgt: THREE.Vector3;
    if (camMode === 'cab') {
      // Sidoförskjutning förbi den mittersta hydraulcylindern på motviktstrucken så gaffelspetsarna syns tydligt!
      const sideOff = mode === 'counterbalance' ? 0.24 : 0;
      const eyeY = mode === 'counterbalance' ? 1.82 : 1.56;
      wantPos = new THREE.Vector3(
        flSt.x - fx * 0.16 + rxSide * sideOff,
        flSt.y + eyeY,
        flSt.z - fz * 0.16 + rzSide * sideOff,
      );
      const lookVec = new THREE.Vector3(
        fx * 6.0,
        -0.78 + flSt.forkHeight_m * 0.38,
        fz * 6.0,
      );
      if (flYaw !== 0 || flPitch !== 0) {
        lookVec.applyAxisAngle(new THREE.Vector3(0, 1, 0), flYaw);
        lookVec.y += Math.sin(flPitch) * 4.5;
      }
      wantTgt = wantPos.clone().add(lookVec);
    } else if (camMode === 'overview') {
      wantTgt = new THREE.Vector3(flSt.x, flSt.y + 1.0, flSt.z);
      const ovOff = new THREE.Vector3(4.5 * flZoom, 13.5 * flZoom, 12.0 * flZoom);
      if (flYaw !== 0) ovOff.applyAxisAngle(new THREE.Vector3(0, 1, 0), flYaw);
      if (flPitch !== 0) ovOff.y = Math.max(4.5, ovOff.y * (1 + flPitch * 0.6));
      wantPos = wantTgt.clone().add(ovOff);
    } else {
      const behindFl = (mode === 'counterbalance' ? 7.2 : 5.6) * flScale;
      const hFl = (mode === 'counterbalance' ? 4.2 : 3.2) * Math.sqrt(flScale);
      wantTgt = new THREE.Vector3(flSt.x + fx * 1.8, flSt.y + 1.15 + flSt.forkHeight_m * 0.25, flSt.z + fz * 1.8);
      const chOff = new THREE.Vector3(
        flSt.x - fx * behindFl - wantTgt.x,
        hFl - 1.15,
        flSt.z - fz * behindFl - wantTgt.z,
      );
      if (flYaw !== 0 || flPitch !== 0) {
        chOff.applyAxisAngle(new THREE.Vector3(0, 1, 0), flYaw);
        const horiz = Math.hypot(chOff.x, chOff.z);
        chOff.y = Math.max(0.8, Math.min(12, chOff.y + horiz * Math.sin(flPitch) * 0.7));
      }
      wantPos = wantTgt.clone().add(chOff);
    }
    const kCam = Math.min(1, dt * 7);
    camPos.lerp(wantPos, kCam);
    camTgt.lerp(wantTgt, kCam);
    t.camera.position.copy(camPos);
    t.controls.target.copy(camTgt);
    t.camera.lookAt(camTgt);
    const flFov = camMode === 'cab' ? Math.max(44, Math.min(72, csFl.fovDeg + 14)) : csFl.fovDeg;
    if (Math.abs(t.camera.fov - flFov) > 0.05) {
      t.camera.fov += (flFov - t.camera.fov) * kCam;
      t.camera.updateProjectionMatrix();
    }
    updateCutaway(t.truck.panels, t.camera, 0);
    updateCutaway(t.dock.panels, t.camera, 0);
    t.render();

    if (now - hudAt > 85) {
      hudAt = now;
      setForkliftHud({
        kind: mode,
        speedKmh: Math.abs(flSt.v) * 3.6,
        forkHeight_m: flSt.forkHeight_m,
        maxLift_m: spec.maxForkY_m,
        carriedName: carriedItem?.name ?? null,
        carriedKg: carriedItem?.mass ?? 0,
        tipRatio: out.tipRatio,
        rearWheelLift: out.rearWheelLift,
        tippedForward: flSt.tippedForward,
        camMode,
        msg: now < feedbackUntil ? feedbackMsg : null,
      });
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    clearCarriedPreview();
    flTouchRef.current = {
      throttle: 0,
      steer: 0,
      lift: 0,
      brake: false,
      togglePickup: false,
      cycleCam: false,
      resetTipped: false,
    };
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('blur', clearHeld);
    flCanvas.removeEventListener('pointerdown', onFlPtrDown);
    flCanvas.removeEventListener('pointermove', onFlPtrMove);
    flCanvas.removeEventListener('pointerup', onFlPtrUp);
    flCanvas.removeEventListener('pointercancel', onFlPtrUp);
    flCanvas.removeEventListener('wheel', onFlWheel);
    flCanvas.removeEventListener('dblclick', onFlDblClick);
    t.forklifting = false;
    t.scene.remove(flModel.rig);
    flModel.rig.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !t.cache.hasGeo(m.geometry)) m.geometry.dispose();
    });
    flModel.beaconMat.dispose();
    t.controls.enabled = !propsRef.current.testDrive;
    setForkliftHud(null);
    if (!propsRef.current.testDrive) snapCamera(viewRef.current);
    t.kick();
  };
}
