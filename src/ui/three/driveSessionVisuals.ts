/**
 * Visuella effekter och lastfysik-initiering för 3D-provkörningen och ruttläget:
 * - Överfallssurrning / direktförankring → initCargoDyn()
 * - Prediktiva 3D-spårband (trajektorier), däckspår-pool, vägspray och däck-/broms-/avgasrök
 *   (samtliga utan allokeringar per bildruta i körloopen).
 */
import * as THREE from 'three';
import type { CargoItem } from '../../cargo/types';
import type { cargoSpaceOf } from '../../cargo/scenario';
import { initCargoDyn } from '../../physics/cargoDynamics';
import type { LashingPlan } from '../../physics/lashing';
import type { Quality, TestDriveSpec } from './sceneTypes';

export function buildDriveCargoDynamics(
  items: CargoItem[],
  space: ReturnType<typeof cargoSpaceOf>,
  td: TestDriveSpec,
  lashedSet: Set<string>,
  lashPlan: LashingPlan | null | undefined,
  rollAxisHeight_m: number,
) {
  let clampForces_N: Record<string, number> | undefined;
  let directSecuredIds: Set<string> | undefined;
  if (lashPlan && lashedSet.size > 0) {
    clampForces_N = {};
    directSecuredIds = new Set<string>();
    const byId = new Map(items.map((it) => [it.id, it]));
    for (const r of lashPlan.rows) {
      const rowLashed = r.ids.some((id) => lashedSet.has(id));
      if (!rowLashed) continue;
      if ((r.directSets ?? 0) > 0) {
        for (const id of r.ids) if (lashedSet.has(id)) directSecuredIds.add(id);
        continue;
      }
      const topStraps = Math.max(0, r.total - r.loops - (r.directSets ?? 0) * 4);
      if (Number.isFinite(topStraps) && topStraps > 0) {
        const rowClamp = 2 * topStraps * Math.sin(r.alpha) * lashPlan.ft_N;
        const totM = Math.max(1, r.mass);
        for (const id of r.ids) {
          const item = byId.get(id);
          if (item && lashedSet.has(id)) {
            clampForces_N[id] = rowClamp * (item.mass / totM);
          }
        }
      }
    }
  }
  return initCargoDyn({
    items,
    space,
    mu: td.cargoMu,
    lashed: lashedSet,
    clampForces_N,
    directSecuredIds,
    barU: td.barU,
    floorHeight_m: td.floorHeight_m,
    rollAxisHeight_m,
    totalVehicleMass_kg: td.params.mass_kg,
  });
}

export interface TrajRibbon {
  arr: Float32Array;
  geoL: THREE.BufferGeometry;
  matL: THREE.LineBasicMaterial;
  ln: THREE.Line;
}

export interface DriveEffectsRig {
  TRAJ_STEPS: number;
  trajGroup: THREE.Group;
  trajRearL: TrajRibbon;
  trajRearR: TrajRibbon;
  trajRearMid: TrajRibbon;
  trajFrontL: TrajRibbon;
  trajFrontR: TrajRibbon;
  skidGroup: THREE.Group;
  skidGeo: THREE.PlaneGeometry;
  skidMat: THREE.MeshBasicMaterial;
  skidMarks: THREE.Mesh[];
  SPRAY_N: number;
  sprayPos: Float32Array | null;
  sprayVel: Float32Array | null;
  sprayLife: Float32Array | null;
  sprayAlpha: Float32Array | null;
  sprayPoints: THREE.Points | null;
  SMOKE_N: number;
  smokePos: Float32Array;
  smokeVel: Float32Array;
  smokeLife: Float32Array;
  smokeMaxLife: Float32Array;
  smokeAlpha: Float32Array;
  smokeSize: Float32Array;
  smokeCol: Float32Array;
  smokeGeo: THREE.BufferGeometry;
  smokeMat: THREE.ShaderMaterial;
  smokePoints: THREE.Points;
  spawnSmoke: (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    rC: number,
    gC: number,
    bC: number,
  ) => void;
  dispose: () => void;
}

export function createDriveEffects(scene: THREE.Scene, quality: Quality, onSnow: boolean): DriveEffectsRig {
  const skidGroup = new THREE.Group();
  scene.add(skidGroup);

  const TRAJ_STEPS = 24;
  const makeTrajRibbon = (hex: number, opacity: number): TrajRibbon => {
    const arr = new Float32Array((TRAJ_STEPS + 1) * 3);
    const geoL = new THREE.BufferGeometry();
    geoL.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    const matL = new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false });
    const ln = new THREE.Line(geoL, matL);
    ln.frustumCulled = false;
    ln.raycast = () => undefined;
    return { arr, geoL, matL, ln };
  };
  const trajRearL = makeTrajRibbon(0x3fb950, 0.9);
  const trajRearR = makeTrajRibbon(0x3fb950, 0.9);
  const trajRearMid = makeTrajRibbon(0xf0b45a, 0.55);
  const trajFrontL = makeTrajRibbon(0x58a6ff, 0.62);
  const trajFrontR = makeTrajRibbon(0x58a6ff, 0.62);
  const trajGroup = new THREE.Group();
  trajGroup.add(trajRearL.ln, trajRearR.ln, trajRearMid.ln, trajFrontL.ln, trajFrontR.ln);
  trajGroup.visible = false;
  scene.add(trajGroup);

  const skidGeo = new THREE.PlaneGeometry(0.45, 0.34);
  skidGeo.rotateX(-Math.PI / 2);
  const skidMat = new THREE.MeshBasicMaterial({
    color: onSnow ? 0x8c96a2 : 0x141619,
    opacity: onSnow ? 0.55 : 0.45,
    transparent: true,
    depthWrite: false,
  });
  const skidMarks: THREE.Mesh[] = [];

  const sprayOn = quality !== 'low';
  const SPRAY_N = 160;
  const sprayPos = sprayOn ? new Float32Array(SPRAY_N * 3) : null;
  const sprayVel = sprayOn ? new Float32Array(SPRAY_N * 3) : null;
  const sprayLife = sprayOn ? new Float32Array(SPRAY_N) : null;
  const sprayAlpha = sprayOn ? new Float32Array(SPRAY_N) : null;
  let sprayPoints: THREE.Points | null = null;
  if (sprayPos && sprayAlpha) {
    for (let i = 0; i < SPRAY_N; i++) sprayPos[i * 3 + 1] = -4;
    const sprayGeo = new THREE.BufferGeometry();
    sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
    sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sprayAlpha, 1));
    const sprayMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uColor: { value: new THREE.Color(onSnow ? 0xf4f7fb : 0xc5ced6) } },
      vertexShader: `
        attribute float aAlpha;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = 48.0 / max(1.0, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          vec2 p = gl_PointCoord - vec2(0.5);
          if (dot(p, p) > 0.25) discard;
          gl_FragColor = vec4(uColor, vAlpha);
        }`,
    });
    sprayPoints = new THREE.Points(sprayGeo, sprayMat);
    sprayPoints.frustumCulled = false;
    sprayPoints.raycast = () => undefined;
    scene.add(sprayPoints);
  }

  const SMOKE_N = 180;
  const smokePos = new Float32Array(SMOKE_N * 3);
  const smokeVel = new Float32Array(SMOKE_N * 3);
  const smokeLife = new Float32Array(SMOKE_N);
  const smokeMaxLife = new Float32Array(SMOKE_N);
  const smokeAlpha = new Float32Array(SMOKE_N);
  const smokeSize = new Float32Array(SMOKE_N);
  const smokeCol = new Float32Array(SMOKE_N * 3);
  let smokeCursor = 0;
  for (let i = 0; i < SMOKE_N; i++) smokePos[i * 3 + 1] = -6;
  const smokeGeo = new THREE.BufferGeometry();
  smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
  smokeGeo.setAttribute('aAlpha', new THREE.BufferAttribute(smokeAlpha, 1));
  smokeGeo.setAttribute('aSize', new THREE.BufferAttribute(smokeSize, 1));
  smokeGeo.setAttribute('aColor', new THREE.BufferAttribute(smokeCol, 3));
  const smokeMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float aAlpha;
      attribute float aSize;
      attribute vec3 aColor;
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        vAlpha = aAlpha;
        vColor = aColor;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = clamp(aSize / max(1.0, -mv.z), 2.0, 96.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying float vAlpha;
      varying vec3 vColor;
      void main() {
        vec2 p = gl_PointCoord - vec2(0.5);
        float r2 = dot(p, p);
        if (r2 > 0.25) discard;
        float soft = pow(1.0 - r2 * 4.0, 1.45);
        gl_FragColor = vec4(vColor, vAlpha * soft);
      }`,
  });
  const smokePoints = new THREE.Points(smokeGeo, smokeMat);
  smokePoints.frustumCulled = false;
  smokePoints.raycast = () => undefined;
  scene.add(smokePoints);

  const spawnSmoke = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    rC: number,
    gC: number,
    bC: number,
  ) => {
    const i = smokeCursor;
    smokeCursor = (smokeCursor + 1) % SMOKE_N;
    smokePos[i * 3] = x;
    smokePos[i * 3 + 1] = y;
    smokePos[i * 3 + 2] = z;
    smokeVel[i * 3] = vx;
    smokeVel[i * 3 + 1] = vy;
    smokeVel[i * 3 + 2] = vz;
    smokeLife[i] = life;
    smokeMaxLife[i] = life;
    smokeSize[i] = size;
    smokeCol[i * 3] = rC;
    smokeCol[i * 3 + 1] = gC;
    smokeCol[i * 3 + 2] = bC;
  };

  const dispose = () => {
    scene.remove(skidGroup);
    skidGeo.dispose();
    skidMat.dispose();
    scene.remove(trajGroup);
    for (const rb of [trajRearL, trajRearR, trajRearMid, trajFrontL, trajFrontR]) {
      rb.geoL.dispose();
      rb.matL.dispose();
    }
    scene.remove(smokePoints);
    smokeGeo.dispose();
    smokeMat.dispose();
    if (sprayPoints) {
      scene.remove(sprayPoints);
      sprayPoints.geometry.dispose();
      (sprayPoints.material as THREE.Material).dispose();
    }
  };

  return {
    TRAJ_STEPS,
    trajGroup,
    trajRearL,
    trajRearR,
    trajRearMid,
    trajFrontL,
    trajFrontR,
    skidGroup,
    skidGeo,
    skidMat,
    skidMarks,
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
    smokeCol,
    smokeGeo,
    smokeMat,
    smokePoints,
    spawnSmoke,
    dispose,
  };
}
