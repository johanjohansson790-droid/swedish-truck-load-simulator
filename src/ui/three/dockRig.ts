import * as THREE from 'three';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import type { VehicleProfile } from '../../vehicles/types';
import {
  buildDock,
  buildTruck,
  disposeDockModel,
  disposeTruckModel,
  setDoors,
  type Cache,
  type DockModel,
  type TruckGeometry,
  type TruckModel,
  type YardModel,
} from './models';

/**
 * Utbytbar fordons- och kajrigg som monteras ovanpå en persistent WebGL-scen.
 * Gör att enhets- och fordonsbyten (Dragbil ↔ S1 ↔ S2 ↔ Släp, CMO123 ↔ EAO533)
 * återanvänder WebGLRenderer, LightingRig, PostProcessingPipeline, Cache och YardModel.
 */
export interface VehicleRig {
  truck: TruckModel;
  dock: DockModel;
  dockLights: THREE.PointLight[];
  headLights: THREE.SpotLight[];
  brakeLight: THREE.PointLight | null;
  workPointLight: THREE.PointLight;
  labels: THREE.Group;
  marker: THREE.Group;
  zones: THREE.Group;
  path: THREE.Group;
  ghost: THREE.Group;
  straps: THREE.Group;
  bars: THREE.Group;
  axleHandles: THREE.Group;
}

export interface MountVehicleRigOptions {
  scene: THREE.Scene;
  vehicle: VehicleProfile;
  geo: TruckGeometry;
  cache: Cache;
  matLib: MaterialLibrary;
  hq: boolean;
  yard: YardModel;
  lampLights: THREE.PointLight[];
}

/** Bygger och monterar fordon, lastkaj, lokala ljuskällor och overlay-grupper på en befintlig scen. */
export function mountVehicleRig({
  scene,
  vehicle,
  geo,
  cache,
  matLib,
  hq,
  yard,
  lampLights,
}: MountVehicleRigOptions): VehicleRig {
  const { front, L, floorY, rearEnd } = geo;

  const truck = buildTruck(vehicle, geo, cache, matLib);
  scene.add(truck.rig);
  setDoors(truck, 1);

  for (const x of [front + L * 0.3, front + L * 0.75]) {
    const lamp = new THREE.PointLight(0xfff4e0, 6, 6, 1.5);
    lamp.position.set(x, geo.boxTop - 0.35, 0);
    truck.body.add(lamp);
  }

  const headLights = [-1, 1].map((sd) => {
    const l = new THREE.SpotLight(0xfff3dc, 0, 70, 0.42, 0.55, 1.2);
    l.position.set(-geo.frontOverhang + 0.05, 1.05, sd * 0.95);
    l.target.position.set(-30, -0.5, sd * 1.5);
    truck.body.add(l, l.target);
    return l;
  });

  // Bromsljus på hög och ultra: röd punktljuskälla precis bakom baklyktorna
  const brakeLight = hq ? new THREE.PointLight(0xff2020, 0, 12, 1.8) : null;
  if (brakeLight) {
    brakeLight.position.set(rearEnd + 0.1, 0.72, 0);
    truck.body.add(brakeLight);
  }

  // Bakre arbets-/backstrålkastare (tänds med Arbetsljus-knappen)
  const workPointLight = new THREE.PointLight(0xeef6ff, 0, 22, 1.4);
  workPointLight.position.set(rearEnd + 0.5, floorY + 0.35, 0);
  truck.body.add(workPointLight);

  const dock = buildDock(geo, cache);
  scene.add(dock.group);
  const dockLights = [dock.x0 + 2.5, dock.x0 + 7].map((x) => {
    const l = new THREE.PointLight(0xf0f6ff, 14, 16, 1.4);
    l.position.set(x, floorY + 4.2, 1);
    scene.add(l);
    return l;
  });

  // Anpassa befintlig terminalgård och bakre gatlykta utan att bygga om 300×300 m-gården
  yard.updateDockGuide(geo);
  const rearLamp = lampLights[2];
  if (rearLamp) rearLamp.position.x = rearEnd + 2;

  const labels = new THREE.Group();
  truck.rig.add(labels);
  const marker = new THREE.Group();
  truck.body.add(marker);
  const zones = new THREE.Group();
  truck.body.add(zones);
  const path = new THREE.Group();
  truck.body.add(path);
  const ghost = new THREE.Group();
  truck.body.add(ghost);
  const straps = new THREE.Group();
  truck.body.add(straps);
  const bars = new THREE.Group();
  truck.body.add(bars);
  const axleHandles = new THREE.Group();
  truck.rig.add(axleHandles);

  return {
    truck,
    dock,
    dockLights,
    headLights,
    brakeLight,
    workPointLight,
    labels,
    marker,
    zones,
    path,
    ghost,
    straps,
    bars,
    axleHandles,
  };
}

/**
 * Avmonterar och frigör fordonsspecifik 3D-rigg utan att röra WebGLRenderer,
 * LightingRig, PostProcessingPipeline, Cache, MaterialLibrary eller YardModel.
 */
export function unmountVehicleRig(scene: THREE.Scene, rig: VehicleRig, cache: Cache): void {
  rig.labels.clear();
  rig.marker.clear();
  rig.zones.clear();
  rig.path.clear();
  rig.ghost.clear();
  rig.straps.clear();
  rig.bars.clear();
  rig.axleHandles.clear();

  scene.remove(rig.truck.rig);
  scene.remove(rig.dock.group);
  for (const l of rig.dockLights) scene.remove(l);

  disposeTruckModel(rig.truck, cache);
  disposeDockModel(rig.dock, cache);
}
