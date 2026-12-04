/**
 * 3D-modeller för lastkaj (Kajport A + Kajport B + truckramp) och 300 × 300 m terminalgård
 * med axelvåg, samtliga 12 provbanor, 144 fällbara koner (InstancedMesh), stängsel, skogsbryn
 * och patrullerande terminaltruck.
 *
 * Draw-call-optimerad:
 *  - 144 koner × 3 delar = 3 InstancedMesh (432 DC → 3 DC)
 *  - 52 granar = 3–4 InstancedMesh (~200 DC → 4 DC)
 *  - 58 stängselstolpar = 1 InstancedMesh (58 DC → 1 DC)
 *  - Övriga statiska byggnader, fönster, linjer, container & kajdetaljer sammanslagna per material.
 */
import * as THREE from 'three';
import {
  BLOWOUT_ZONE,
  DOWNHILL_FADE_ZONE,
  HILL_CLIMB_ZONE,
  SPLIT_MU_ZONE,
  SWEPT_TURN_ZONE,
  TRAILER_DOCK_ZONE,
  WATER_POOL_ZONE,
} from '../../game/drivingTests';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import {
  Cache,
  mergeStaticMeshes,
  mesh,
  noPick,
  type CutPanel,
  type TruckGeometry,
} from './modelUtils';
import {
  cartonTexture,
  checkerPlateTexture,
  concreteTexture,
  distanceMarkTexture,
  hazardTexture,
  plateTexture,
  woodTexture,
} from './textures';

export interface DockModel {
  group: THREE.Group;
  /** Kajkantens x */
  x0: number;
  /** Lastbryggans fällbara läpp (vilar på flakgolvet) */
  lip: THREE.Object3D;
  /** Paneler som genomskärs (skärmtaket) */
  panels: CutPanel[];
  /** Uppställningsplats för kolli nr i (pallens mitt) */
  slot: (i: number) => THREE.Vector3;
  /** Gränser för kajytan (för dragning) */
  area: { x0: number; x1: number; z0: number; z1: number };
}

export function buildDock(geo: TruckGeometry, cache: Cache): DockModel {
  const { floorY, rearEnd } = geo;
  const g = new THREE.Group();
  const x0 = rearEnd + 0.08;
  const depth = 16;
  const z0 = -7.1;
  const z1 = 5.5;
  const conc = cache.m('dockConcrete', () => new THREE.MeshStandardMaterial({ map: concreteTexture(), roughness: 0.95 }));
  const platform = mesh(
    cache.box(depth, floorY, z1 - z0),
    [cache.std(0x6b7078), cache.std(0x6b7078), conc, conc, cache.std(0x6b7078), cache.std(0x6b7078)],
    x0 + depth / 2,
    floorY / 2,
    (z0 + z1) / 2,
  );
  g.add(platform);
  const hz = cache.m('hazard', () => new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.6 }));
  const edge = mesh(cache.box(0.02, 0.16, z1 - z0), hz, x0 - 0.011, floorY - 0.08, (z0 + z1) / 2, false);
  g.add(edge);
  const dockRubber = cache.std(0x181b20, { roughness: 0.94 });
  const bollardMat = cache.std(0xe6b422, { roughness: 0.45, metalness: 0.25 });
  for (const s of [-1, 1]) {
    g.add(mesh(cache.box(0.12, 0.45, 0.3), dockRubber, x0 - 0.06, floorY - 0.38, s * 1.3));
    g.add(mesh(cache.box(0.24, 3.05, 0.26), dockRubber, x0 + 0.1, floorY + 1.52, s * 1.48));
    g.add(mesh(cache.box(0.03, 0.72, 0.12), bollardMat, x0 - 0.025, floorY + 0.85, s * 1.48, false));
  }
  g.add(mesh(cache.box(0.26, 0.36, 3.22), dockRubber, x0 + 0.1, floorY + 3.12, 0));
  for (const bz of [z0 + 0.32, z1 - 0.32]) {
    g.add(mesh(cache.cyl(0.085, 1.05, 12), bollardMat, x0 - 0.28, 0.525, bz));
    g.add(mesh(cache.cyl(0.088, 0.14, 12), dockRubber, x0 - 0.28, 0.88, bz, false));
  }
  const plate = cache.m('checker', () => new THREE.MeshStandardMaterial({ map: checkerPlateTexture(), metalness: 0.6, roughness: 0.45 }));
  g.add(mesh(cache.box(2.6, 0.04, 2.1), plate, x0 + 1.3, floorY + 0.005, 0));
  for (const s of [-1, 1]) g.add(mesh(cache.box(2.6, 0.06, 0.06), hz, x0 + 1.3, floorY + 0.01, s * 1.08, false));
  const lip = new THREE.Group();
  lip.position.set(x0, floorY + 0.02, 0);
  lip.add(mesh(cache.box(0.42, 0.03, 2.0), plate, -0.21, 0, 0));
  g.add(lip);

  // Kajport B (z = −4,8 m) för tillkopplat typsläp vid ekipagelastning
  const portBZ = -4.8;
  for (const s of [-1, 1]) {
    g.add(mesh(cache.box(0.12, 0.45, 0.28), dockRubber, x0 - 0.06, floorY - 0.38, portBZ + s * 1.3));
    g.add(mesh(cache.box(0.24, 3.05, 0.24), dockRubber, x0 + 0.1, floorY + 1.52, portBZ + s * 1.48));
    g.add(mesh(cache.box(0.03, 0.72, 0.11), bollardMat, x0 - 0.025, floorY + 0.85, portBZ + s * 1.48, false));
  }
  g.add(mesh(cache.box(0.26, 0.34, 3.2), dockRubber, x0 + 0.1, floorY + 3.12, portBZ));
  g.add(mesh(cache.box(2.4, 0.04, 2.0), plate, x0 + 1.2, floorY + 0.005, portBZ));
  for (const s of [-1, 1]) g.add(mesh(cache.box(2.4, 0.06, 0.06), hz, x0 + 1.2, floorY + 0.01, portBZ + s * 1.05, false));

  // Betongramp längs södra kajkanten för körbar motviktstruck
  const rampStartX = x0 + 3.2;
  const rampLen = 8.5;
  const rampW = 2.1;
  const rampAng = Math.atan2(floorY, rampLen);
  const rampHyp = Math.hypot(rampLen, floorY);
  const rampSlab = mesh(cache.box(rampHyp, 0.18, rampW), conc, rampStartX + rampLen / 2, floorY / 2 - 0.08, z0 - rampW / 2);
  rampSlab.rotation.z = rampAng;
  g.add(rampSlab);
  g.add(mesh(cache.box(rampLen * 0.65, floorY * 0.45, rampW - 0.06), cache.std(0x5c626a), rampStartX + rampLen * 0.68, floorY * 0.22, z0 - rampW / 2, false));
  const rampRail = mesh(cache.box(rampHyp, 0.12, 0.08), bollardMat, rampStartX + rampLen / 2, floorY / 2 + 0.06, z0 - rampW + 0.05, false);
  rampRail.rotation.z = rampAng;
  g.add(rampRail);

  // Skärmtak på pelare (genomskärs uppifrån)
  const roofY = floorY + 4.6;
  const roofMat = cache.std(0x3a424c, { metalness: 0.5, roughness: 0.6 });
  const roofGhost = cache.std(0x3a424c, { transparent: true, opacity: 0.12, depthWrite: false });
  const roof = mesh(cache.box(10.5, 0.18, z1 - z0 + 1), roofMat, x0 + 4.0, roofY, (z0 + z1) / 2);
  g.add(roof);
  const panels: CutPanel[] = [{ mesh: roof, normal: null, center: roof.position.clone(), solid: roofMat, ghost: roofGhost }];
  for (const x of [x0 + 0.4, x0 + 4.6, x0 + 9.0]) {
    g.add(mesh(cache.box(0.2, roofY - floorY, 0.2), cache.std(0x59626c, { metalness: 0.5 }), x, (floorY + roofY) / 2, z0 + 0.3));
  }
  for (let x = x0 + 1.5; x < x0 + 9; x += 2.4) {
    g.add(noPick(mesh(cache.box(1.4, 0.05, 0.12), cache.std(0xffffff, { emissive: 0xeef4ff, emissiveIntensity: 1.4 }), x, roofY - 0.12, 1.0, false)));
  }

  // Pallställ + dekorgods längst in
  const rack = cache.std(0xd06a1a, { metalness: 0.4, roughness: 0.5 });
  const beam = cache.std(0x2c64a8, { metalness: 0.4, roughness: 0.5 });
  const rx = x0 + depth - 0.8;
  for (let z = z0 + 0.6; z <= z1 - 0.6; z += 2.8) g.add(mesh(cache.box(1.1, 4.2, 0.08), rack, rx, floorY + 2.1, z));
  for (const y of [floorY + 0.15, floorY + 1.6, floorY + 3.05]) {
    for (const dx of [-0.5, 0.5]) g.add(mesh(cache.box(0.08, 0.12, z1 - z0 - 1.2), beam, rx + dx, y, (z0 + z1) / 2));
  }
  const decorMat = cache.std(0xb08a5a, { roughness: 0.85 });
  for (const y of [floorY + 0.21, floorY + 1.66]) {
    for (let z = z0 + 1.1; z < z1 - 0.8; z += 1.4) {
      g.add(noPick(mesh(cache.box(1.0, 1.1, 1.1), decorMat, rx, y + 0.55, z)));
    }
  }
  noPick(g);
  mergeStaticMeshes(g, cache, new Set<THREE.Object3D>([lip, roof]));

  const slot = (i: number) => {
    const col = i % 6;
    const row = Math.floor(i / 6);
    return new THREE.Vector3(x0 + 3.4 + row * 1.6, floorY, (col - 2.5) * 1.15 + 1.2);
  };
  return { group: g, x0, lip, panels, slot, area: { x0, x1: x0 + depth, z0, z1 } };
}

/** Frigör icke-cachade geometrier för lastkajen utan att röra delade resurser i cache. */
export function disposeDockModel(dock: DockModel, cache: Cache): void {
  dock.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !cache.hasGeo(m.geometry)) m.geometry.dispose();
  });
}

export interface YardCone {
  x: number;
  z: number;
  knocked: boolean;
  /** Fäll trafikkonen i angiven körriktning (uppdaterar endast konens rad i InstancedMesh). */
  knock: (headingRad: number) => void;
  /** Återställ trafikkonen stående på sin ursprungsposition. */
  reset: () => void;
}

export interface YardBump {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  height_m: number;
  side: 'full' | 'left' | 'right';
}

export interface YardForklift {
  rig: THREE.Group;
  beaconMat: THREE.MeshStandardMaterial;
  wheels: THREE.Object3D[];
  /** Uppdatera terminaltruckens patrullering längs gårdsslingan [s] */
  update: (time_s: number) => void;
}

export interface YardModel {
  group: THREE.Group;
  /** Vågens mitt (x) */
  scaleX: number;
  /** Displayens material (texturen byts vid avläsning) */
  display: THREE.MeshBasicMaterial;
  /** Gårdens markmaterial (väglaget ändrar textur, färg och glans) */
  groundMat: THREE.MeshStandardMaterial;
  /** Fönstermaterial på bakgrundsbyggnaderna (tänds på kväll/natt) */
  windowMat: THREE.MeshStandardMaterial;
  /** Hinder på gården (byggnader, stolpar) som rektanglar i marknivå [m] – för provkörningen */
  obstacles: { x0: number; x1: number; z0: number; z1: number }[];
  /** Provbanans kurvcirkel: mitt och radie [m] */
  course: { x: number; z: number; r: number };
  /** Fällbara koner på provbanan (älgtest, slalom, rondell, backe och punkteringsprov) */
  cones: YardCone[];
  /** Fysiska vägbulor / farthinder som ger nignings- och krängningsimpulser */
  bumps: YardBump[];
  /** Animerad 3D-motviktstruck som skapar liv på terminalgården (utanför alla provbanor) */
  forklift: YardForklift;
  /** Flytta backningslinjer och bakre belysningsstolpe vid fordons-/enhetsbyte utan att bygga om hela gården */
  updateDockGuide: (geo: TruckGeometry) => void;
}

/** Bakgrundsbyggnader i gårdens ytterkant [x, z, bredd, höjd, djup] – garanterat fria från alla 12 provbanor och 25,25 m ekipage. */
export const YARD_BUILDINGS: readonly [number, number, number, number, number][] = [
  [-64, -110, 44, 9, 18],
  [68, -50, 32, 12, 14],
  [68, 38, 36, 10, 20],
  [-136, 72, 38, 9, 16],
];

export function buildYard(
  geo: TruckGeometry,
  cache: Cache,
  asphalt: THREE.Texture,
  groundMaterial?: THREE.MeshStandardMaterial,
  matLib?: MaterialLibrary,
): YardModel {
  const g = new THREE.Group();
  const groundMat = groundMaterial ?? new THREE.MeshStandardMaterial({ map: asphalt, roughness: 0.92 });
  const ground = mesh(new THREE.PlaneGeometry(300, 300), groundMat, -30, 0, 0);
  ground.rotation.x = -Math.PI / 2;
  ground.castShadow = false;
  g.add(ground);
  const white = cache.std(0xd9dde1, { roughness: 0.9 });
  const yellow = cache.std(0xe8b422, { roughness: 0.7 });
  const darkBump = cache.std(0x23272c, { roughness: 0.85 });

  // Inriktningslinjer för backning mot kajen (flyttas vid enhets-/fordonsbyte via updateDockGuide)
  const guideLines: THREE.Mesh[] = [];
  for (const sign of [-1, 1] as const) {
    const z = sign * (geo.extWidth / 2 + 0.55);
    const ln = mesh(cache.plane(30, 0.12), white, geo.rearEnd - 15, 0.004, z, false);
    ln.rotation.x = -Math.PI / 2;
    ln.receiveShadow = true;
    g.add(ln);
    guideLines.push(ln);
  }

  // Axelvåg framför bilen
  const scaleX = -16;
  const pad = mesh(cache.box(0.9, 0.03, 3.4), cache.std(0x7a8189, { metalness: 0.7, roughness: 0.35 }), scaleX, 0.012, 0);
  g.add(pad);
  const frame = cache.std(0xe0a800, { roughness: 0.6 });
  for (const s of [-1, 1]) g.add(mesh(cache.box(0.9, 0.035, 0.08), frame, scaleX, 0.013, s * 1.74, false));
  for (const s of [-1, 1]) g.add(mesh(cache.box(0.08, 0.035, 3.4), frame, scaleX + s * 0.49, 0.013, 0, false));
  const txt = mesh(cache.plane(2.0, 0.5), cache.basic(0xffffff, { transparent: true, opacity: 0.0 }), scaleX + 1.6, 0.006, 0, false);
  txt.rotation.x = -Math.PI / 2;
  g.add(txt);

  // Display på stolpe (vänster sida, mot kameran)
  const bx = scaleX - 3.2;
  for (const dx of [-1.1, 1.1]) g.add(mesh(cache.cyl(0.06, 3.2, 12), cache.std(0x59626c, { metalness: 0.5 }), bx + dx, 1.6, 3.4));
  const display = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const board = mesh(
    cache.box(2.6, 1.3, 0.12),
    [cache.std(0x222222), cache.std(0x222222), cache.std(0x222222), cache.std(0x222222), display, cache.std(0x222222)],
    bx,
    3.45,
    3.4,
  );
  g.add(board);

  // Belysningsstolpar längs kajinfarten
  const poleMat = cache.std(0x59626c, { metalness: 0.5 });
  const lampHeadMat = cache.std(0xfff2d0, { emissive: 0xffe2a0, emissiveIntensity: 1.2 });
  for (const x of [-30, -6]) {
    g.add(mesh(cache.cyl(0.08, 7, 10), poleMat, x, 3.5, -10.2));
    g.add(mesh(cache.box(0.8, 0.12, 0.35), lampHeadMat, x, 7.0, -9.9, false));
  }
  const rearPoleGroup = new THREE.Group();
  rearPoleGroup.position.set(geo.rearEnd + 15.5, 0, -10.2);
  rearPoleGroup.add(
    mesh(cache.cyl(0.08, 7, 10), poleMat, 0, 3.5, 0),
    mesh(cache.box(0.8, 0.12, 0.35), lampHeadMat, 0, 7.0, 0.3, false),
  );
  g.add(rearPoleGroup);

  const obstacles: YardModel['obstacles'] = [];
  for (const x of [-30, -6]) obstacles.push({ x0: x - 0.15, x1: x + 0.15, z0: -10.35, z1: -10.05 });
  const rearPoleObstacleIdx = obstacles.length;
  obstacles.push({ x0: geo.rearEnd + 15.5 - 0.15, x1: geo.rearEnd + 15.5 + 0.15, z0: -10.35, z1: -10.05 });
  const updateDockGuide = (nextGeo: TruckGeometry) => {
    const zOff = nextGeo.extWidth / 2 + 0.55;
    guideLines[0]!.position.set(nextGeo.rearEnd - 15, 0.004, -zOff);
    guideLines[1]!.position.set(nextGeo.rearEnd - 15, 0.004, zOff);
    const px = nextGeo.rearEnd + 15.5;
    rearPoleGroup.position.x = px;
    obstacles[rearPoleObstacleIdx] = { x0: px - 0.15, x1: px + 0.15, z0: -10.35, z1: -10.05 };
  };
  for (const dx of [-1.1, 1.1]) obstacles.push({ x0: bx + dx - 0.1, x1: bx + dx + 0.1, z0: 3.3, z1: 3.5 });

  // Bakgrundsbyggnader med delat fönstermaterial (tänds på kväll/natt; slås ihop till 1 byggnads- & 1 fönstermesh!)
  const windowMat = new THREE.MeshStandardMaterial({ color: 0x263442, emissive: 0xffd28a, emissiveIntensity: 0, roughness: 0.25, metalness: 0.5 });
  const bldgMat = cache.std(0x58606a, { roughness: 0.9 });
  for (const [x, z, w, h, d] of YARD_BUILDINGS) {
    g.add(mesh(cache.box(w, h, d), bldgMat, x, h / 2, z, false));
    const sideZ = z < 0 ? z + d / 2 + 0.04 : z - d / 2 - 0.04;
    for (let wx = x - w / 2 + 3.5; wx <= x + w / 2 - 3.5; wx += 5.2) {
      g.add(mesh(cache.box(2.6, 1.4, 0.06), windowMat, wx, Math.min(h - 2.2, 5.2), sideZ, false));
    }
    obstacles.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  }

  // Bromsprovbana längs raksträckan (0 m – 80 m)
  const startLn = mesh(cache.plane(0.35, 6.2), yellow, -22, 0.006, 0, false);
  startLn.rotation.x = -Math.PI / 2;
  g.add(startLn);
  for (const [dist, x] of [
    ['0 m', -22],
    ['20 m', -42],
    ['40 m', -62],
    ['60 m', -82],
    ['80 m', -102],
  ] as [string, number][]) {
    const m = mesh(
      cache.plane(2.4, 1.2),
      cache.m(`dmark|${dist}`, () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture(dist), transparent: true, depthWrite: false })),
      x,
      0.007,
      4.2,
      false,
    );
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = -Math.PI / 2;
    g.add(m);
  }

  // Samla alla konpositioner under banuppbyggnaden och instansiera samtliga 144 koner i 3 InstancedMesh (432 DC → 3 DC)
  const conePositions: [number, number][] = [];
  const addCone = (cx: number, cz: number) => {
    conePositions.push([cx, cz]);
  };

  // 1. Provbana: målad kurvcirkel (R 16 m) med fällbara koner
  const course = { x: -56, z: -20, r: 16 };
  const paint = cache.std(0xf2f2f2, { roughness: 0.85 });
  const ring = mesh(new THREE.RingGeometry(course.r - 0.08, course.r + 0.08, 128), paint, course.x, 0.006, course.z, false);
  ring.rotation.x = -Math.PI / 2;
  ring.receiveShadow = true;
  g.add(ring);
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    for (const rr of [course.r - 2.3, course.r + 2.3]) {
      addCone(course.x + Math.cos(a) * rr, course.z + Math.sin(a) * rr);
    }
  }

  // 2. ISO 3888-2 Dubbel undanmanöver ("Älgtest")
  const addLane = (x0: number, x1: number, zCenter: number, halfW: number) => {
    const len = Math.abs(x1 - x0);
    const xm = (x0 + x1) / 2;
    for (const s of [-1, 1]) {
      const ln = mesh(cache.plane(len, 0.14), white, xm, 0.006, zCenter + s * halfW, false);
      ln.rotation.x = -Math.PI / 2;
      g.add(ln);
    }
    const steps = Math.max(2, Math.round(len / 5));
    for (let i = 0; i <= steps; i++) {
      const cx = x0 + ((x1 - x0) * i) / steps;
      addCone(cx, zCenter - halfW);
      addCone(cx, zCenter + halfW);
    }
  };
  addLane(-26, -42, 22, 1.85);
  addLane(-56, -70, 26.2, 2.0);
  addLane(-84, -100, 22, 2.05);

  // 3. Slalomkorridor (5 portar)
  for (const sx of [-26, -44, -62, -80, -98]) {
    addCone(sx, -46);
    const slMark = mesh(cache.plane(0.5, 5.2), yellow, sx, 0.006, -46, false);
    slMark.rotation.x = -Math.PI / 2;
    g.add(slMark);
  }

  // 4. Fysiska vägbulor / farthinder
  const bumps: YardBump[] = [
    { x0: -59.0, x1: -57.4, z0: 6.2, z1: 11.2, height_m: 0.11, side: 'full' },
    { x0: -76.8, x1: -75.2, z0: 8.6, z1: 11.2, height_m: 0.12, side: 'left' },
    { x0: -91.8, x1: -90.2, z0: 6.2, z1: 8.8, height_m: 0.12, side: 'right' },
  ];
  for (const b of bumps) {
    const bw = b.x1 - b.x0;
    const bl = b.z1 - b.z0;
    const bx0 = (b.x0 + b.x1) / 2;
    const bz0 = (b.z0 + b.z1) / 2;
    g.add(mesh(cache.box(bw, b.height_m, bl), darkBump, bx0, b.height_m / 2, bz0, false));
    const stripes = Math.max(2, Math.floor(bl / 0.65));
    for (let i = 0; i < stripes; i++) {
      const sz = b.z0 + ((i + 0.5) * bl) / stripes;
      g.add(mesh(cache.box(bw * 0.92, b.height_m + 0.006, 0.24), yellow, bx0, b.height_m / 2, sz, false));
    }
  }

  // 5. Backficka B2
  const bayZ = -16;
  const bayHalfW = 1.7;
  for (const s of [-1, 1]) {
    const sideLn = mesh(cache.plane(11.5, 0.14), yellow, 7.75, 0.006, bayZ + s * bayHalfW, false);
    sideLn.rotation.x = -Math.PI / 2;
    g.add(sideLn);
  }
  const backLn = mesh(cache.plane(0.18, bayHalfW * 2 + 0.14), yellow, 13.5, 0.006, bayZ, false);
  backLn.rotation.x = -Math.PI / 2;
  g.add(backLn);
  const centerDash = mesh(cache.plane(7.5, 0.08), white, 6.2, 0.005, bayZ, false);
  centerDash.rotation.x = -Math.PI / 2;
  g.add(centerDash);
  g.add(mesh(cache.box(0.28, 0.22, 3.1), darkBump, 13.75, 0.11, bayZ));
  for (const sz of [-1.1, 0, 1.1]) {
    g.add(mesh(cache.box(0.3, 0.23, 0.34), yellow, 13.75, 0.115, bayZ + sz, false));
  }
  const b2Mark = mesh(
    cache.plane(2.4, 1.2),
    cache.m('dmark|B2', () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture('B2'), transparent: true, depthWrite: false })),
    3.2,
    0.007,
    bayZ,
    false,
  );
  b2Mark.rotation.x = -Math.PI / 2;
  b2Mark.rotation.z = -Math.PI / 2;
  g.add(b2Mark);
  for (const [cx, cz] of [
    [2.0, bayZ - bayHalfW - 0.08],
    [2.0, bayZ + bayHalfW + 0.08],
    [8.0, bayZ - bayHalfW - 0.08],
    [8.0, bayZ + bayHalfW + 0.08],
  ] as [number, number][]) {
    addCone(cx, cz);
  }

  // 12b. Släpficka B3 / Kajport B (Körprov #12)
  const tbz = TRAILER_DOCK_ZONE;
  const tbLen = tbz.stopX - tbz.entryX;
  const tbMidX = (tbz.entryX + tbz.stopX) / 2;
  for (const s of [-1, 1]) {
    const sideLn = mesh(cache.plane(tbLen, 0.15), yellow, tbMidX, 0.006, tbz.centerZ + s * tbz.halfWidth_m, false);
    sideLn.rotation.x = -Math.PI / 2;
    g.add(sideLn);
  }
  const tbBackLn = mesh(cache.plane(0.2, tbz.halfWidth_m * 2 + 0.16), yellow, tbz.stopX, 0.006, tbz.centerZ, false);
  tbBackLn.rotation.x = -Math.PI / 2;
  g.add(tbBackLn);
  const tbCenter = mesh(cache.plane(tbLen - 2.0, 0.09), white, tbMidX - 0.5, 0.005, tbz.centerZ, false);
  tbCenter.rotation.x = -Math.PI / 2;
  g.add(tbCenter);
  g.add(mesh(cache.box(0.3, 0.24, 3.5), darkBump, tbz.stopX + 0.25, 0.12, tbz.centerZ));
  for (const sz of [-1.25, 0, 1.25]) {
    g.add(mesh(cache.box(0.32, 0.25, 0.36), yellow, tbz.stopX + 0.25, 0.125, tbz.centerZ + sz, false));
  }
  const b3Mark = mesh(
    cache.plane(3.2, 1.2),
    cache.m('dmark|B3 SLÄP', () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture('B3 SLÄP'), transparent: true, depthWrite: false })),
    tbz.entryX + 2.2,
    0.008,
    tbz.centerZ,
    false,
  );
  b3Mark.rotation.x = -Math.PI / 2;
  b3Mark.rotation.z = -Math.PI / 2;
  g.add(b3Mark);
  for (const [cx, cz] of [
    [tbz.entryX, tbz.centerZ - tbz.halfWidth_m - 0.1],
    [tbz.entryX, tbz.centerZ + tbz.halfWidth_m + 0.1],
    [tbMidX, tbz.centerZ - tbz.halfWidth_m - 0.1],
    [tbMidX, tbz.centerZ + tbz.halfWidth_m + 0.1],
    [tbz.stopX - 0.5, tbz.centerZ - tbz.halfWidth_m - 0.1],
    [tbz.stopX - 0.5, tbz.centerZ + tbz.halfWidth_m + 0.1],
  ] as [number, number][]) {
    addCone(cx, cz);
  }

  // 6. Isbromsbana Split-μ
  const iceLen = SPLIT_MU_ZONE.x1 - SPLIT_MU_ZONE.x0;
  const iceW = SPLIT_MU_ZONE.iceZ1 - SPLIT_MU_ZONE.iceZ0;
  const iceXm = (SPLIT_MU_ZONE.x0 + SPLIT_MU_ZONE.x1) / 2;
  const iceZm = (SPLIT_MU_ZONE.iceZ0 + SPLIT_MU_ZONE.iceZ1) / 2;
  const iceMat =
    matLib?.iceSheet ??
    cache.m(
      'yardIceSheet',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: 0xcbe3f6,
          metalness: 0.08,
          roughness: 0.06,
          clearcoat: 1.0,
          clearcoatRoughness: 0.04,
          reflectivity: 0.92,
          envMapIntensity: 1.75,
          transmission: 0,
        }),
    );
  const icePlane = mesh(cache.plane(iceLen, iceW), iceMat, iceXm, 0.005, iceZm, false);
  icePlane.rotation.x = -Math.PI / 2;
  icePlane.receiveShadow = true;
  g.add(icePlane);
  for (const lz of [SPLIT_MU_ZONE.iceZ0 - 0.08, SPLIT_MU_ZONE.centerZ + 2.45]) {
    const ln = mesh(cache.plane(iceLen, 0.13), white, iceXm, 0.006, lz, false);
    ln.rotation.x = -Math.PI / 2;
    g.add(ln);
  }
  const splitCenterLn = mesh(cache.plane(iceLen, 0.08), yellow, iceXm, 0.006, SPLIT_MU_ZONE.centerZ, false);
  splitCenterLn.rotation.x = -Math.PI / 2;
  g.add(splitCenterLn);
  const splitGate = mesh(cache.plane(0.35, 5.1), yellow, -22, 0.007, SPLIT_MU_ZONE.centerZ, false);
  splitGate.rotation.x = -Math.PI / 2;
  g.add(splitGate);
  for (const [label, mx, mz] of [
    ['SPLIT-μ', -19.5, SPLIT_MU_ZONE.centerZ + 1.2],
    ['IS 0,1', -26.0, iceZm],
  ] as [string, number, number][]) {
    const dm = mesh(
      cache.plane(2.4, 1.1),
      cache.m(`dmark|${label}`, () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture(label), transparent: true, depthWrite: false })),
      mx,
      0.008,
      mz,
      false,
    );
    dm.rotation.x = -Math.PI / 2;
    dm.rotation.z = -Math.PI / 2;
    g.add(dm);
  }
  for (const gx of [-22, -62, -102]) {
    addCone(gx, SPLIT_MU_ZONE.iceZ0 - 0.35);
    addCone(gx, SPLIT_MU_ZONE.centerZ + 2.7);
  }

  // 7. Vattenplaningsbassäng 6 mm
  const poolLen = WATER_POOL_ZONE.x1 - WATER_POOL_ZONE.x0;
  const poolW = WATER_POOL_ZONE.z1 - WATER_POOL_ZONE.z0;
  const poolXm = (WATER_POOL_ZONE.x0 + WATER_POOL_ZONE.x1) / 2;
  const poolZm = WATER_POOL_ZONE.centerZ;
  const waterMat =
    matLib?.waterPool ??
    cache.m(
      'yardWaterPool',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: 0x1e3a52,
          metalness: 0.14,
          roughness: 0.04,
          clearcoat: 1.0,
          clearcoatRoughness: 0.03,
          reflectivity: 0.95,
          envMapIntensity: 1.9,
          transparent: true,
          opacity: 0.78,
          transmission: 0,
        }),
    );
  const poolMesh = mesh(cache.plane(poolLen, poolW), waterMat, poolXm, 0.006, poolZm, false);
  poolMesh.rotation.x = -Math.PI / 2;
  poolMesh.receiveShadow = true;
  g.add(poolMesh);
  for (const lz of [WATER_POOL_ZONE.z0 - 0.07, WATER_POOL_ZONE.z1 + 0.07]) {
    g.add(mesh(cache.box(poolLen, 0.024, 0.14), darkBump, poolXm, 0.012, lz, false));
  }
  const poolGate = mesh(cache.plane(0.35, poolW + 0.3), yellow, WATER_POOL_ZONE.x1, 0.008, poolZm, false);
  poolGate.rotation.x = -Math.PI / 2;
  g.add(poolGate);
  for (const [label, mx, mz] of [
    ['VATTEN', WATER_POOL_ZONE.x1 + 2.5, poolZm],
    ['6 mm', WATER_POOL_ZONE.x1 - 3.5, poolZm],
  ] as [string, number, number][]) {
    const dm = mesh(
      cache.plane(2.4, 1.1),
      cache.m(`dmark|${label}`, () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture(label), transparent: true, depthWrite: false })),
      mx,
      0.009,
      mz,
      false,
    );
    dm.rotation.x = -Math.PI / 2;
    dm.rotation.z = -Math.PI / 2;
    g.add(dm);
  }
  for (const gx of [-22, -60, -98]) {
    addCone(gx, WATER_POOL_ZONE.z0 - 0.32);
    addCone(gx, WATER_POOL_ZONE.z1 + 0.32);
  }

  // 8. 24 m Rondell & Svepprov
  const stz = SWEPT_TURN_ZONE;
  const islandMat = cache.std(0x5a6b54, { roughness: 0.94 });
  const curbMat = cache.std(0x9ca3af, { roughness: 0.85 });
  const blueSignMat = cache.std(0x0b5ed7, { roughness: 0.4, metalness: 0.15 });
  g.add(mesh(cache.cyl(stz.rInner - 0.35, 0.22, 48), curbMat, stz.cx, 0.11, stz.cz));
  g.add(mesh(cache.cyl(stz.rInner - 0.65, 0.24, 48), islandMat, stz.cx, 0.13, stz.cz));
  g.add(mesh(cache.cyl(0.06, 2.8, 10), curbMat, stz.cx, 1.4, stz.cz));
  const signA = mesh(cache.cyl(0.55, 0.08, 20), blueSignMat, stz.cx, 2.55, stz.cz, false);
  signA.rotation.x = Math.PI / 2;
  const signB = mesh(cache.cyl(0.55, 0.08, 20), blueSignMat, stz.cx, 2.55, stz.cz, false);
  signB.rotation.z = Math.PI / 2;
  g.add(signA, signB);
  for (const [rr, mat, w] of [
    [stz.rInner, white, 0.14],
    [stz.rMid, yellow, 0.09],
    [stz.rOuter, white, 0.14],
  ] as [number, THREE.Material, number][]) {
    const rMesh = mesh(new THREE.RingGeometry(rr - w / 2, rr + w / 2, 96), mat, stz.cx, 0.006, stz.cz, false);
    rMesh.rotation.x = -Math.PI / 2;
    rMesh.receiveShadow = true;
    g.add(rMesh);
  }
  const rdMark = mesh(
    cache.plane(3.0, 1.3),
    cache.m('dmark|24M', () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture('24m'), transparent: true, depthWrite: false })),
    stz.cx + 12,
    0.009,
    stz.cz - stz.rMid,
    false,
  );
  rdMark.rotation.x = -Math.PI / 2;
  rdMark.rotation.z = -Math.PI / 2;
  g.add(rdMark);
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    addCone(stz.cx + Math.cos(a) * (stz.rInner + 0.3), stz.cz + Math.sin(a) * (stz.rInner + 0.3));
    if (!(a > Math.PI * 1.45 && a < Math.PI * 1.80)) {
      addCone(stz.cx + Math.cos(a) * (stz.rOuter + 0.3), stz.cz + Math.sin(a) * (stz.rOuter + 0.3));
    }
  }

  // 9. Backprov +8 %
  const hcz = HILL_CLIMB_ZONE;
  const hcLen = hcz.startX - hcz.finishX;
  const hcMidX = (hcz.startX + hcz.finishX) / 2;
  for (const lz of [hcz.centerZ - 2.6, hcz.centerZ + 2.6]) {
    const ln = mesh(cache.plane(hcLen + 10, 0.14), white, hcMidX + 2, 0.006, lz, false);
    ln.rotation.x = -Math.PI / 2;
    g.add(ln);
  }
  for (const gx of [hcz.startX, hcz.finishX]) {
    const gate = mesh(cache.plane(0.36, 5.4), yellow, gx, 0.008, hcz.centerZ, false);
    gate.rotation.x = -Math.PI / 2;
    g.add(gate);
  }
  for (const [label, mx] of [
    ['+8% START', hcz.startX + 3.2],
    ['MÅL 80m', hcz.finishX + 3.2],
  ] as [string, number][]) {
    const dm = mesh(
      cache.plane(3.2, 1.15),
      cache.m(`dmark|${label}`, () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture(label), transparent: true, depthWrite: false })),
      mx,
      0.009,
      hcz.centerZ,
      false,
    );
    dm.rotation.x = -Math.PI / 2;
    dm.rotation.z = -Math.PI / 2;
    g.add(dm);
  }
  for (const gx of [hcz.startX, hcMidX, hcz.finishX]) {
    addCone(gx, hcz.centerZ - 3.3);
    addCone(gx, hcz.centerZ + 3.3);
  }

  // 10. Punkteringsprov 70 km/h
  const blz = BLOWOUT_ZONE;
  const blLen = blz.startX - blz.finishX;
  const blMidX = (blz.startX + blz.finishX) / 2;
  const redGate = cache.std(0xd63638, { roughness: 0.55 });
  for (const lz of [blz.centerZ - 2.5, blz.centerZ + 2.5]) {
    const ln = mesh(cache.plane(blLen + 14, 0.14), white, blMidX + 4, 0.006, lz, false);
    ln.rotation.x = -Math.PI / 2;
    g.add(ln);
  }
  const blStartGate = mesh(cache.plane(0.45, 5.2), redGate, blz.startX, 0.009, blz.centerZ, false);
  blStartGate.rotation.x = -Math.PI / 2;
  const blFinishGate = mesh(cache.plane(0.4, 5.2), yellow, blz.finishX, 0.009, blz.centerZ, false);
  blFinishGate.rotation.x = -Math.PI / 2;
  g.add(blStartGate, blFinishGate);
  for (const [label, mx] of [
    ['PUNKA FR!', blz.startX + 3.4],
    ['MÅL 80m', blz.finishX + 3.4],
  ] as [string, number][]) {
    const dm = mesh(
      cache.plane(3.2, 1.15),
      cache.m(`dmark|${label}`, () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture(label), transparent: true, depthWrite: false })),
      mx,
      0.01,
      blz.centerZ,
      false,
    );
    dm.rotation.x = -Math.PI / 2;
    dm.rotation.z = -Math.PI / 2;
    g.add(dm);
  }
  for (let kx = blz.startX; kx >= blz.finishX; kx -= 16) {
    addCone(kx, blz.centerZ - 2.85);
    addCone(kx, blz.centerZ + 2.85);
  }

  // 11. Hallandsåsen −8 %
  const dhz = DOWNHILL_FADE_ZONE;
  const dhMidX = (dhz.startX + dhz.finishX) / 2;
  const dhTotalLen = dhz.startX - dhz.stopMaxX;
  const dhTotalMidX = (dhz.startX + dhz.stopMaxX) / 2;
  for (const lz of [dhz.centerZ - dhz.corridorHalfWidth_m, dhz.centerZ + dhz.corridorHalfWidth_m]) {
    const ln = mesh(cache.plane(dhTotalLen + 14, 0.14), white, dhTotalMidX + 4, 0.006, lz, false);
    ln.rotation.x = -Math.PI / 2;
    g.add(ln);
  }
  const dhStartGate = mesh(cache.plane(0.45, dhz.corridorHalfWidth_m * 2 + 0.4), redGate, dhz.startX, 0.009, dhz.centerZ, false);
  dhStartGate.rotation.x = -Math.PI / 2;
  const dhFinishGate = mesh(cache.plane(0.42, dhz.corridorHalfWidth_m * 2 + 0.4), yellow, dhz.finishX, 0.009, dhz.centerZ, false);
  dhFinishGate.rotation.x = -Math.PI / 2;
  const dhStopGate = mesh(cache.plane(0.45, dhz.corridorHalfWidth_m * 2 + 0.4), redGate, dhz.stopMaxX, 0.009, dhz.centerZ, false);
  dhStopGate.rotation.x = -Math.PI / 2;
  g.add(dhStartGate, dhFinishGate, dhStopGate);
  for (const [label, mx] of [
    ['−8% START', dhz.startX + 3.6],
    ['100m VEB+', dhMidX],
    ['STOPP 200m', dhz.finishX - 4.0],
  ] as [string, number][]) {
    const dm = mesh(
      cache.plane(3.4, 1.15),
      cache.m(`dmark|${label}`, () => new THREE.MeshBasicMaterial({ map: distanceMarkTexture(label), transparent: true, depthWrite: false })),
      mx,
      0.01,
      dhz.centerZ,
      false,
    );
    dm.rotation.x = -Math.PI / 2;
    dm.rotation.z = -Math.PI / 2;
    g.add(dm);
  }
  for (let kx = dhz.startX; kx >= dhz.finishX; kx -= 25) {
    addCone(kx, dhz.centerZ - (dhz.corridorHalfWidth_m + 0.45));
    addCone(kx, dhz.centerZ + (dhz.corridorHalfWidth_m + 0.45));
  }
  for (const sx of [dhz.finishX - 18, dhz.stopMaxX]) {
    addCone(sx, dhz.centerZ - (dhz.corridorHalfWidth_m + 0.45));
    addCone(sx, dhz.centerZ + (dhz.corridorHalfWidth_m + 0.45));
  }

  // Bygg de 3 InstancedMesh-objekten för samtliga 144 fällbara trafikkoner (432 DC → 3 DC, 144 shadow DC → 1 shadow DC!)
  const coneMat = cache.std(0xff6a00, { roughness: 0.55 });
  const coneBaseMat = cache.std(0x1f2328, { roughness: 0.85 });
  const bandMat = cache.std(0xf5f5f5, { roughness: 0.35, emissive: 0xd8dce0, emissiveIntensity: 0.25 });
  const coneFootGeo = cache.get('yardConeFootI', () => new THREE.BoxGeometry(0.36, 0.04, 0.36).translate(0, 0.02, 0));
  const coneBodyGeo = cache.get('yardConeBodyI', () => new THREE.ConeGeometry(0.16, 0.52, 12).translate(0, 0.28, 0));
  const coneBandGeo = cache.get('yardConeBandI', () => new THREE.CylinderGeometry(0.112, 0.112, 0.06, 12).translate(0, 0.34, 0));
  const nCones = conePositions.length;
  const coneFeetInst = new THREE.InstancedMesh(coneFootGeo, coneBaseMat, nCones);
  const coneBodiesInst = new THREE.InstancedMesh(coneBodyGeo, coneMat, nCones);
  const coneBandsInst = new THREE.InstancedMesh(coneBandGeo, bandMat, nCones);
  coneBodiesInst.castShadow = true;
  coneBodiesInst.receiveShadow = true;
  for (const im of [coneFeetInst, coneBodiesInst, coneBandsInst]) {
    im.frustumCulled = false;
    g.add(im);
  }
  const _coneM = new THREE.Matrix4();
  const _coneQ = new THREE.Quaternion();
  const _coneE = new THREE.Euler();
  const _coneP = new THREE.Vector3();
  const _coneS = new THREE.Vector3(1, 1, 1);
  const writeConeMatrix = (idx: number, cx: number, cy: number, cz: number, ry: number, rz: number) => {
    _coneE.set(0, ry, rz);
    _coneQ.setFromEuler(_coneE);
    _coneP.set(cx, cy, cz);
    _coneM.compose(_coneP, _coneQ, _coneS);
    coneFeetInst.setMatrixAt(idx, _coneM);
    coneBodiesInst.setMatrixAt(idx, _coneM);
    coneBandsInst.setMatrixAt(idx, _coneM);
  };
  const cones: YardCone[] = conePositions.map(([cx, cz], idx) => {
    writeConeMatrix(idx, cx, 0, cz, 0, 0);
    const cone: YardCone = {
      x: cx,
      z: cz,
      knocked: false,
      knock: (headingRad: number) => {
        cone.knocked = true;
        writeConeMatrix(idx, cx, 0.16, cz, headingRad, -Math.PI / 2);
        coneFeetInst.instanceMatrix.needsUpdate = true;
        coneBodiesInst.instanceMatrix.needsUpdate = true;
        coneBandsInst.instanceMatrix.needsUpdate = true;
      },
      reset: () => {
        cone.knocked = false;
        writeConeMatrix(idx, cx, 0, cz, 0, 0);
        coneFeetInst.instanceMatrix.needsUpdate = true;
        coneBodiesInst.instanceMatrix.needsUpdate = true;
        coneBandsInst.instanceMatrix.needsUpdate = true;
      },
    };
    return cone;
  });
  coneFeetInst.instanceMatrix.needsUpdate = true;
  coneBodiesInst.instanceMatrix.needsUpdate = true;
  coneBandsInst.instanceMatrix.needsUpdate = true;

  // 12. Svensk lastgårdsmiljö (skylt, blå container, pallstaplar, patrullerande truck, stängsel och granar)
  const poleSteel = cache.std(0x88929c, { metalness: 0.72, roughness: 0.35 });
  const signYellow = cache.std(0xf2c94c, { roughness: 0.35, metalness: 0.1 });
  const signRed = cache.std(0xc92a2a, { roughness: 0.35, metalness: 0.1 });
  g.add(mesh(cache.cyl(0.05, 3.6, 10), poleSteel, -24, 1.8, -6.8));
  const spdRing = mesh(cache.cyl(0.42, 0.04, 24), signRed, -24.04, 3.05, -6.8, false);
  spdRing.rotation.z = Math.PI / 2;
  const spdInner = mesh(cache.cyl(0.32, 0.045, 24), signYellow, -24.04, 3.05, -6.8, false);
  spdInner.rotation.z = Math.PI / 2;
  g.add(spdRing, spdInner);
  const bk4SignMat = cache.m('yardBk4Sign', () =>
    new THREE.MeshStandardMaterial({ map: plateTexture('BK4 · MAX 64T'), roughness: 0.4 }),
  );
  const bk4Board = mesh(cache.plane(1.35, 0.38), bk4SignMat, -24.05, 2.35, -6.8, false);
  bk4Board.rotation.y = Math.PI / 2;
  g.add(bk4Board);

  // Blå 40-fots lastcontainer + staplade tomma EUR-pallar
  const contMat = cache.std(0x1f4e79, { metalness: 0.45, roughness: 0.52 });
  const contRib = cache.std(0x183f63, { metalness: 0.5, roughness: 0.55 });
  g.add(mesh(cache.box(12.2, 2.59, 2.44), contMat, 50, 1.295, 18.5));
  for (let cx = 44.4; cx <= 55.6; cx += 0.9) {
    for (const s of [-1, 1]) {
      g.add(mesh(cache.box(0.12, 2.38, 0.05), contRib, cx, 1.3, 18.5 + s * 1.23, false));
    }
  }
  const stackWood = cache.m('yardStackWood', () => new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.88 }));
  for (const [sx, sz, hCount] of [
    [46.5, 14.2, 6],
    [48.0, 14.2, 4],
    [46.5, 15.6, 5],
  ] as [number, number, number][]) {
    for (let k = 0; k < hCount; k++) {
      g.add(mesh(cache.box(1.2, 0.13, 0.8), stackWood, sx, 0.065 + k * 0.145, sz, false));
    }
  }

  // Animerad 3D-motviktstruck som patrullerar på sydöstra gårdsplanen
  const flRig = new THREE.Group();
  const flYellow = cache.std(0xe8a81a, { metalness: 0.25, roughness: 0.4 });
  const flDark = cache.std(0x1e2228, { metalness: 0.35, roughness: 0.72 });
  const flSteel = cache.std(0x5c6670, { metalness: 0.7, roughness: 0.4 });
  const flBeaconMat = cache.m(
    'flBeacon',
    () =>
      new THREE.MeshStandardMaterial({
        color: 0xffaa00,
        emissive: 0xff9800,
        emissiveIntensity: 2.2,
        roughness: 0.2,
        toneMapped: false,
      }),
  );
  flRig.add(mesh(cache.box(2.15, 0.68, 1.14), flYellow, 0.15, 0.56, 0));
  flRig.add(mesh(cache.box(0.55, 0.86, 1.12), flDark, 1.05, 0.65, 0));
  flRig.add(mesh(cache.box(0.52, 0.55, 0.48), flDark, 0.3, 1.12, 0, false));
  for (const px of [-0.55, 0.82]) {
    for (const pz of [-0.48, 0.48]) {
      flRig.add(mesh(cache.box(0.06, 1.25, 0.06), flDark, px, 1.52, pz, false));
    }
  }
  flRig.add(mesh(cache.box(1.48, 0.07, 1.08), flDark, 0.14, 2.16, 0, false));
  flRig.add(mesh(cache.cyl(0.08, 0.16, 12), flBeaconMat, 0.45, 2.28, 0, false));
  for (const pz of [-0.34, 0.34]) {
    flRig.add(mesh(cache.box(0.1, 2.45, 0.09), flSteel, -0.98, 1.38, pz));
    flRig.add(mesh(cache.box(1.15, 0.045, 0.11), flSteel, -1.58, 0.32, pz, false));
  }
  flRig.add(mesh(cache.box(0.08, 0.55, 0.96), flDark, -1.04, 0.56, 0, false));
  flRig.add(mesh(cache.box(1.15, 0.14, 0.8), stackWood, -1.62, 0.42, 0, false));
  const flCarton = cache.m('flCarton', () => new THREE.MeshStandardMaterial({ map: cartonTexture(1.1, 0.9, '#b88c5a'), roughness: 0.72 }));
  flRig.add(mesh(cache.box(1.08, 0.88, 0.76), flCarton, -1.62, 0.93, 0, false));
  const flWheels: THREE.Object3D[] = [];
  const flWheelGeo = cache.get('yardFlWheel', () => new THREE.CylinderGeometry(0.28, 0.28, 0.2, 16).rotateX(Math.PI / 2));
  for (const [wx, wy, wr] of [
    [-0.65, 0.28, 1.0],
    [0.82, 0.24, 0.86],
  ] as [number, number, number][]) {
    for (const wz of [-0.56, 0.56]) {
      const wMesh = mesh(flWheelGeo, flDark, wx, wy, wz, false);
      wMesh.scale.set(wr, wr, 1);
      flRig.add(wMesh);
      flWheels.push(wMesh);
    }
  }
  mergeStaticMeshes(flRig, cache, new Set<THREE.Object3D>(flWheels));
  flRig.position.set(28, 0, -18);
  g.add(flRig);
  const forklift: YardForklift = {
    rig: flRig,
    beaconMat: flBeaconMat,
    wheels: flWheels,
    update: (time_s: number) => {
      const omega = 0.45;
      const th = time_s * omega;
      const rx = 6.0;
      const rz = 5.0;
      const px = 28 + Math.cos(th) * rx;
      const pz = -18 + Math.sin(th) * rz;
      const vx = -Math.sin(th) * rx * omega;
      const vz = Math.cos(th) * rz * omega;
      const heading = Math.atan2(vz, -vx);
      flRig.position.set(px, 0, pz);
      flRig.rotation.y = heading;
      const spin = time_s * 7.5;
      for (const w of flWheels) w.rotation.z = spin;
      const pulse = 0.5 + 0.5 * Math.sin(time_s * Math.PI * 4.2);
      flBeaconMat.emissiveIntensity = 0.6 + pulse * 2.4;
    },
  };
  forklift.update(0);

  // Industristaket längs södra och norra gårdsgränsen (58 stolpar i 1 InstancedMesh)
  const fencePostMat = cache.std(0x525b65, { metalness: 0.6, roughness: 0.45 });
  const fenceMeshMat = cache.std(0x6d7782, { metalness: 0.4, roughness: 0.6, transparent: true, opacity: 0.45 });
  const postCoords: [number, number][] = [];
  for (const fz of [-92, 106]) {
    g.add(mesh(cache.box(286, 2.0, 0.04), fenceMeshMat, -32, 1.0, fz, false));
    g.add(mesh(cache.box(286, 0.06, 0.06), fencePostMat, -32, 2.02, fz, false));
    for (let fx = -172; fx <= 108; fx += 10) postCoords.push([fx, fz]);
  }
  const fencePostsInst = new THREE.InstancedMesh(cache.cyl(0.04, 2.1, 6), fencePostMat, postCoords.length);
  fencePostsInst.frustumCulled = false;
  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  postCoords.forEach(([fx, fz], i) => {
    _p.set(fx, 1.05, fz);
    _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    fencePostsInst.setMatrixAt(i, _m);
  });
  fencePostsInst.instanceMatrix.needsUpdate = true;
  g.add(fencePostsInst);

  // Samtliga 52 barrträd/granar (7 inner + 45 horisont) i 4 InstancedMesh (~200 DC → 4 DC!)
  const trunkMat = cache.std(0x4a3525, { roughness: 0.95 });
  const foliageA = cache.std(0x23422b, { roughness: 0.92 });
  const foliageB = cache.std(0x2c4f33, { roughness: 0.9 });
  const trees: [number, number, number][] = [
    [42, -52, 1.15],
    [56, -42, 1.05],
    [-122, 42, 1.0],
    [-98, 48, 1.15],
    [-28, 48, 0.95],
    [14, 46, 1.05],
    [70, 32, 1.1],
  ];
  for (let i = 0; i < 16; i++) {
    const tx = -164 + i * 17.5;
    trees.push([tx, -97 - (i % 3) * 2.5, 0.95 + (i % 4) * 0.14]);
    trees.push([tx + 3, 111 + (i % 3) * 2.5, 0.92 + ((i + 1) % 4) * 0.15]);
  }
  for (let i = 0; i < 13; i++) {
    const tz = -88 + i * 16;
    trees.push([-184 - (i % 3) * 3, tz, 1.0 + (i % 3) * 0.16]);
  }
  const nTrees = trees.length;
  const trunkInst = new THREE.InstancedMesh(cache.cyl(0.18, 2.4, 6), trunkMat, nTrees);
  const crownLowInst = new THREE.InstancedMesh(cache.cone(1.9, 3.8, 7), foliageA, nTrees);
  const crownMidInst = new THREE.InstancedMesh(cache.cone(1.45, 3.3, 7), foliageB, nTrees);
  const crownTopInst = new THREE.InstancedMesh(cache.cone(0.92, 2.6, 7), foliageA, nTrees);
  for (const im of [trunkInst, crownLowInst, crownMidInst, crownTopInst]) im.frustumCulled = false;
  trees.forEach(([tx, tz, sc], i) => {
    _s.set(sc, sc, sc);
    _p.set(tx, 1.2 * sc, tz);
    _m.compose(_p, _q, _s);
    trunkInst.setMatrixAt(i, _m);
    _p.set(tx, 3.3 * sc, tz);
    _m.compose(_p, _q, _s);
    crownLowInst.setMatrixAt(i, _m);
    _p.set(tx, 5.4 * sc, tz);
    _m.compose(_p, _q, _s);
    crownMidInst.setMatrixAt(i, _m);
    _p.set(tx, 7.2 * sc, tz);
    _m.compose(_p, _q, _s);
    crownTopInst.setMatrixAt(i, _m);
  });
  for (const im of [trunkInst, crownLowInst, crownMidInst, crownTopInst]) {
    im.instanceMatrix.needsUpdate = true;
    g.add(im);
  }

  noPick(g);
  mergeStaticMeshes(g, cache, new Set<THREE.Object3D>([ground, ...guideLines, rearPoleGroup, board, flRig]));
  return { group: g, scaleX, display, groundMat, windowMat, obstacles, course, cones, bumps, forklift, updateDockGuide };
}

/** Frigör icke-cachade geometrier, InstancedMesh-buffertar och egenägda material/texturer för terminalgården. */
export function disposeYardModel(yard: YardModel, cache: Cache, sharedGroundMat?: THREE.Material): void {
  yard.display.map?.dispose();
  yard.display.dispose();
  yard.windowMat.dispose();
  if (yard.groundMat !== sharedGroundMat) yard.groundMat.dispose();
  yard.group.traverse((o) => {
    if ((o as THREE.InstancedMesh).isInstancedMesh) {
      const im = o as THREE.InstancedMesh;
      if (im.geometry && !cache.hasGeo(im.geometry)) im.geometry.dispose();
      im.dispose();
      return;
    }
    const m = o as THREE.Mesh;
    if (m.geometry && !cache.hasGeo(m.geometry)) m.geometry.dispose();
  });
}
