/**
 * 3D-vägkorridor för samtliga svenska rutter (datadriven utifrån RouteDefinition):
 *  - Från kaj till kund (3,4 km sommarlandsväg, Älvbron 2.0 BK2 + BK4-omfart)
 *  - Vinterfjället & Skogsleden (3,8 km snölandskap, ±9 %, blankis & fjällälvsbro)
 *  - E4 Fjärrexpressen & Högbron (4,5 km bred 10,4 m BK4/HCT-korridor, snedkabel-Högbro & hamnterminal)
 *
 * Innehåller även 3D-objekt för dynamiska väghändelser (ATK-fartkameror med HDR-blixt,
 * TMA-vägarbeten med blinkande LED-pil och koner, korsande 3D-älgar samt blinkande blåljus på polisbilen).
 */
import * as THREE from 'three';
import { routeWorldPoint, SWEDISH_ROUTE, type RouteDefinition, type RouteSample } from '../../game/route';
import { mergeStaticMeshes, noPick, type Cache } from './modelUtils';
import { plateTexture } from './textures';

export interface RouteWorldOptions {
  /** Delat PBR-asfaltmaterial (AsphaltMaterial.material med repeat [36, 36] kalibrerat för 300 m) */
  asphaltMat?: THREE.Material;
  /** Delat PBR-vattenmaterial för älv / havsvik */
  waterMat?: THREE.Material;
  /** Visa väghändelser (ATK-kameror, TMA-vägarbete, 3D-älg) */
  eventsEnabled?: boolean;
}

export interface RouteWorld {
  group: THREE.Group;
  setNightMode: (isDark: boolean) => void;
  updateDynamic: (elapsed_s: number, isDark: boolean) => void;
  triggerCameraFlash: (cameraIndex: number) => void;
  syncWildlife: (
    index: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    walkPhase: number,
    visible: boolean,
  ) => void;
  syncSlowVehicle: (
    index: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitchRad: number,
    visible: boolean,
  ) => void;
  triggerStop1Forklift: () => void;
  dispose: () => void;
}

/**
 * Exakt 3D-ytnormal vinkelrätt mot vägbanan vid ruttsample `sp` (tar hänsyn till backlutningen θ = atan(gradePct/100)).
 */
export function computeRoadSurfaceNormal(sp: RouteSample): [number, number, number] {
  const theta = Math.atan(sp.gradePct / 100);
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);
  return [-sinT * sp.tx, cosT, -sinT * sp.tz];
}

/** Bygg en kontinuerlig 3D-remsa längs en samplad ruttkurva mellan [latLeft, latRight] med höjdförskjutning yOff. */
function buildStripGeometry(
  samples: readonly RouteSample[],
  latLeft: number,
  latRight: number,
  yOff: number,
  sStart = 0,
  sEnd = Infinity,
): THREE.BufferGeometry {
  const filtered = samples.filter((sp) => sp.s >= sStart - 0.1 && sp.s <= sEnd + 0.1);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < filtered.length; i++) {
    const sp = filtered[i]!;
    const lx = sp.x + sp.rx * latLeft;
    const lz = sp.z + sp.rz * latLeft;
    const rx = sp.x + sp.rx * latRight;
    const rz = sp.z + sp.rz * latRight;
    const y = sp.y + yOff;
    const [nx, ny, nz] = computeRoadSurfaceNormal(sp);
    positions.push(lx, y, lz, rx, y, rz);
    normals.push(nx, ny, nz, nx, ny, nz);
    // Normalisera UV till 300 m-skalan så delat PBR-asfaltmaterial (repeat [36, 36] = 8,33 m/tile) aldrig sträcks/moirérar
    uvs.push(latLeft / 300, sp.s / 300, latRight / 300, sp.s / 300);
    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      // Framåt = T, höger = R = T × Up → (a→b) × (a→c) = R × T = +Up (+Y, synlig uppifrån!)
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Bygg en 3D-profilerad slänt-/dikesremsa längs rutten från (latA, yOffA) till (latB, yOffB)
 * med korrekt beräknad tvärfalls- och längdlutningsnormal och garanterad uppåtriktad winding.
 */
function buildSlopedVergeGeometry(
  samples: readonly RouteSample[],
  latA: number,
  yOffA: number,
  latB: number,
  yOffB: number,
  sStart: number,
  sEnd: number,
): THREE.BufferGeometry {
  const filtered = samples.filter((sp) => sp.s >= sStart - 0.1 && sp.s <= sEnd + 0.1);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const dLat = latB - latA;
  const dY = yOffB - yOffA;
  const crossLen = Math.max(1e-4, Math.hypot(dLat, dY));
  const crossSign = dLat >= 0 ? 1 : -1;
  const nR = (-dY / crossLen) * crossSign;
  const nYBase = Math.abs(dLat) / crossLen;

  for (let i = 0; i < filtered.length; i++) {
    const sp = filtered[i]!;
    const ax = sp.x + sp.rx * latA;
    const az = sp.z + sp.rz * latA;
    const bx = sp.x + sp.rx * latB;
    const bz = sp.z + sp.rz * latB;
    positions.push(ax, sp.y + yOffA, az, bx, sp.y + yOffB, bz);

    const [snx, sny, snz] = computeRoadSurfaceNormal(sp);
    const rx = snx * nYBase + sp.rx * nR;
    const ry = sny * nYBase;
    const rz = snz * nYBase + sp.rz * nR;
    const inv = 1 / Math.max(1e-5, Math.hypot(rx, ry, rz));
    normals.push(rx * inv, ry * inv, rz * inv, rx * inv, ry * inv, rz * inv);
    uvs.push(latA / 24, sp.s / 24, latB / 24, sp.s / 24);

    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      // R × T = +Up (+Y): dLat >= 0 ger (a→b) längs +R → (a, b, c) pekande uppåt; dLat < 0 tvärtom
      if (dLat >= 0) {
        indices.push(a, b, c, b, d, c);
      } else {
        indices.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Bygg ett vertikalt vägräcke eller brorambalk längs en sidoförskjutning för ett s-intervall (DoubleSide). */
function buildRailGeometry(
  samples: readonly RouteSample[],
  lat: number,
  yBottom: number,
  yTop: number,
  sStart: number,
  sEnd: number,
): THREE.BufferGeometry {
  const filtered = samples.filter((sp) => sp.s >= sStart && sp.s <= sEnd);
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const nxSign = lat >= 0 ? -1 : 1;
  for (let i = 0; i < filtered.length; i++) {
    const sp = filtered[i]!;
    const x = sp.x + sp.rx * lat;
    const z = sp.z + sp.rz * lat;
    positions.push(x, sp.y + yBottom, z, x, sp.y + yTop, z);
    normals.push(sp.rx * nxSign, 0, sp.rz * nxSign, sp.rx * nxSign, 0, sp.rz * nxSign);
    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** Bygg den parallella BK4/HCT-omfarten med mjuk S-in/utfart kring en BK2-bro. */
function buildBk4BypassGeometry(route: RouteDefinition): THREE.BufferGeometry | null {
  const bp = route.bk4Bypass;
  if (!bp) return null;
  const sub = route.samples.filter((sp) => sp.s >= bp.sStart && sp.s <= bp.sEnd);
  const halfW = bp.width_m / 2;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < sub.length; i++) {
    const sp = sub[i]!;
    let blend = 1;
    if (sp.s < bp.sStart + 70) {
      const t = (sp.s - bp.sStart) / 70;
      blend = 0.5 * (1 - Math.cos(Math.PI * t));
    } else if (sp.s > bp.sEnd - 70) {
      const t = (bp.sEnd - sp.s) / 70;
      blend = 0.5 * (1 - Math.cos(Math.PI * t));
    }
    const centerLat = route.laneOffset_m + (bp.lateralOffset_m - route.laneOffset_m) * blend;
    const l0 = centerLat - halfW;
    const l1 = centerLat + halfW;
    const y = sp.y + 0.045;
    const [nx, ny, nz] = computeRoadSurfaceNormal(sp);
    positions.push(sp.x + sp.rx * l0, y, sp.z + sp.rz * l0, sp.x + sp.rx * l1, y, sp.z + sp.rz * l1);
    normals.push(nx, ny, nz, nx, ny, nz);
    uvs.push(l0 / 300, sp.s / 300, l1 / 300, sp.s / 300);
    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

interface MooseRig {
  root: THREE.Group;
  legs: THREE.Mesh[];
}

function buildMooseRig(cache: Cache, coatMat: THREE.Material, antlerMat: THREE.Material): MooseRig {
  const root = new THREE.Group();
  const body = new THREE.Mesh(cache.box(1.95, 0.78, 0.68), coatMat);
  body.position.set(0, 1.38, 0);
  body.castShadow = true;
  const neck = new THREE.Mesh(cache.box(0.55, 0.68, 0.36), coatMat);
  neck.position.set(-0.98, 1.72, 0);
  neck.rotation.z = 0.42;
  neck.castShadow = true;
  const head = new THREE.Mesh(cache.box(0.62, 0.34, 0.32), coatMat);
  head.position.set(-1.38, 1.92, 0);
  head.rotation.z = -0.18;
  head.castShadow = true;
  const hump = new THREE.Mesh(cache.box(0.62, 0.25, 0.56), coatMat);
  hump.position.set(-0.45, 1.82, 0);
  hump.castShadow = true;

  // Skovelhorn
  const antL = new THREE.Mesh(cache.box(0.24, 0.42, 0.48), antlerMat);
  antL.position.set(-1.18, 2.22, 0.34);
  antL.rotation.x = 0.45;
  const antR = new THREE.Mesh(cache.box(0.24, 0.42, 0.48), antlerMat);
  antR.position.set(-1.18, 2.22, -0.34);
  antR.rotation.x = -0.45;

  const legGeo = cache.box(0.14, 1.05, 0.14);
  const legCoords: [number, number][] = [
    [-0.68, 0.22],
    [-0.68, -0.22],
    [0.68, 0.22],
    [0.68, -0.22],
  ];
  const legs: THREE.Mesh[] = [];
  for (const [lx, lz] of legCoords) {
    const leg = new THREE.Mesh(legGeo, coatMat);
    leg.position.set(lx, 0.55, lz);
    leg.castShadow = true;
    root.add(leg);
    legs.push(leg);
  }
  root.add(body, neck, head, hump, antL, antR);
  // Slå ihop statisk överkropp + horn men lämna de fyra pendlande benen orörda
  mergeStaticMeshes(root, cache, new Set<THREE.Object3D>(legs));
  return { root, legs };
}

interface SlowTractorRig {
  root: THREE.Group;
  beaconMesh: THREE.Mesh;
}

/** 3D-LGF-traktor (30 km/h) med släpvagn, röd-orange LGF-triangel och roterande gult varningsljus. */
function buildSlowTractorRig(cache: Cache, beaconMat: THREE.Material): SlowTractorRig {
  const root = new THREE.Group();
  const tractorGreen = cache.std(0x2a6a38, { roughness: 0.45, metalness: 0.25 });
  const darkMetal = cache.std(0x232830, { roughness: 0.65, metalness: 0.45 });
  const tyreMat = cache.std(0x1b1e22, { roughness: 0.9 });
  const glassMat = cache.std(0x1f2d3d, { roughness: 0.18, metalness: 0.35 });
  const trailerWood = cache.std(0x7c5d3f, { roughness: 0.85 });
  const lgfRed = cache.std(0xe11d48, { roughness: 0.35, emissive: 0x991b1b, emissiveIntensity: 0.4 });
  const lgfOrange = cache.std(0xf97316, { roughness: 0.35, emissive: 0xea580c, emissiveIntensity: 0.5 });

  // Traktor: framåt = −X enligt DriveState-konventionen
  const hood = new THREE.Mesh(cache.box(1.9, 1.05, 1.15), tractorGreen);
  hood.position.set(-2.35, 1.25, 0);
  hood.castShadow = true;
  const cab = new THREE.Mesh(cache.box(1.35, 1.45, 1.4), glassMat);
  cab.position.set(-0.95, 2.05, 0);
  const cabRoof = new THREE.Mesh(cache.box(1.5, 0.16, 1.5), tractorGreen);
  cabRoof.position.set(-0.95, 2.82, 0);
  cabRoof.castShadow = true;
  const beaconMesh = new THREE.Mesh(cache.cyl(0.11, 0.22, 8), beaconMat);
  beaconMesh.position.set(-0.95, 3.01, 0);

  // Stora bakhjul + mindre framhjul på traktorn (engångsroterade i Cache – ingen in-place-mutation)
  const rearWheelGeo = cache.get('routeLgfRearWheel', () =>
    new THREE.CylinderGeometry(0.72, 0.72, 0.42, 10).rotateX(Math.PI / 2),
  );
  const frontWheelGeo = cache.get('routeLgfFrontWheel', () =>
    new THREE.CylinderGeometry(0.46, 0.46, 0.3, 10).rotateX(Math.PI / 2),
  );
  for (const s of [-1, 1]) {
    const rw = new THREE.Mesh(rearWheelGeo, tyreMat);
    rw.position.set(-1.0, 0.72, s * 0.92);
    const fw = new THREE.Mesh(frontWheelGeo, tyreMat);
    fw.position.set(-2.85, 0.46, s * 0.82);
    root.add(rw, fw);
  }

  // Dragstång + lantbruks-/timmersläp bakom traktorn (+X)
  const drawbar = new THREE.Mesh(cache.box(1.25, 0.14, 0.14), darkMetal);
  drawbar.position.set(0.25, 0.65, 0);
  const bed = new THREE.Mesh(cache.box(4.2, 0.25, 2.15), darkMetal);
  bed.position.set(2.55, 0.92, 0);
  const load = new THREE.Mesh(cache.box(3.8, 1.1, 1.95), trailerWood);
  load.position.set(2.55, 1.58, 0);
  load.castShadow = true;
  for (const s of [-1, 1]) {
    const tw = new THREE.Mesh(frontWheelGeo, tyreMat);
    tw.position.set(2.65, 0.46, s * 0.98);
    root.add(tw);
  }

  // Svensk LGF-triangel baktill på släpet (+X-gaveln, synlig för upphinnande förare)
  const lgfOuter = new THREE.Mesh(cache.cone(0.36, 0.08, 3), lgfRed);
  lgfOuter.rotation.z = -Math.PI / 2;
  lgfOuter.position.set(4.66, 1.32, 0);
  const lgfInner = new THREE.Mesh(cache.cone(0.24, 0.09, 3), lgfOrange);
  lgfInner.rotation.z = -Math.PI / 2;
  lgfInner.position.set(4.67, 1.32, 0);

  root.add(hood, cab, cabRoof, beaconMesh, drawbar, bed, load, lgfOuter, lgfInner);
  mergeStaticMeshes(root, cache, new Set<THREE.Object3D>([beaconMesh]));
  return { root, beaconMesh };
}

interface Stop1ForkliftRig {
  root: THREE.Group;
  forks: THREE.Group;
  baseZ: number;
  timer_s: number;
}

/** Enkel 3D-kundtruck parkerad vid Stopp 1 som rullar ut och lossar när spelaren trycker [U]. */
function buildStop1ForkliftRig(cache: Cache): Stop1ForkliftRig {
  const root = new THREE.Group();
  const bodyOrange = cache.std(0xea580c, { roughness: 0.45, metalness: 0.25 });
  const darkSteel = cache.std(0x1e293b, { roughness: 0.55, metalness: 0.6 });
  const tyreMat = cache.std(0x16181c, { roughness: 0.92 });
  const woodMat = cache.std(0xc8a46e, { roughness: 0.88 });

  const body = new THREE.Mesh(cache.box(1.25, 0.92, 2.05), bodyOrange);
  body.position.set(0, 0.62, 0);
  body.castShadow = true;
  const roof = new THREE.Mesh(cache.box(1.18, 0.08, 1.25), darkSteel);
  roof.position.set(0, 2.05, -0.15);
  for (const [px, pz] of [[-0.52, -0.7], [0.52, -0.7], [-0.52, 0.42], [0.52, 0.42]] as const) {
    const p = new THREE.Mesh(cache.box(0.07, 1.1, 0.07), darkSteel);
    p.position.set(px, 1.5, pz);
    root.add(p);
  }
  const mastL = new THREE.Mesh(cache.box(0.1, 2.35, 0.12), darkSteel);
  mastL.position.set(-0.42, 1.32, 1.12);
  const mastR = new THREE.Mesh(cache.box(0.1, 2.35, 0.12), darkSteel);
  mastR.position.set(0.42, 1.32, 1.12);

  const forks = new THREE.Group();
  const forkL = new THREE.Mesh(cache.box(0.11, 0.05, 1.15), darkSteel);
  forkL.position.set(-0.28, 0.25, 1.65);
  const forkR = new THREE.Mesh(cache.box(0.11, 0.05, 1.15), darkSteel);
  forkR.position.set(0.28, 0.25, 1.65);
  const pallet = new THREE.Mesh(cache.box(0.85, 0.72, 1.1), woodMat);
  pallet.position.set(0, 0.64, 1.68);
  pallet.visible = false;
  pallet.name = 'unloadPallet';
  forks.add(forkL, forkR, pallet);
  mergeStaticMeshes(forks, cache, new Set<THREE.Object3D>([pallet]));

  const wh = cache.get('routeStop1FlWheel', () =>
    new THREE.CylinderGeometry(0.28, 0.28, 0.22, 8).rotateZ(Math.PI / 2),
  );
  for (const [wx, wz] of [[-0.65, 0.65], [0.65, 0.65], [-0.62, -0.7], [0.62, -0.7]] as const) {
    const w = new THREE.Mesh(wh, tyreMat);
    w.position.set(wx, 0.28, wz);
    root.add(w);
  }

  root.add(body, roof, mastL, mastR, forks);
  mergeStaticMeshes(root, cache, new Set<THREE.Object3D>([forks]));
  return { root, forks, baseZ: -3.8, timer_s: 0 };
}

/** Bygg komplett datadriven 3D-ruttmiljö för vald svensk rutt (sommar, vinterfjäll, E4 Högbro eller Norrlands skogsled). */
export function buildRouteWorld(
  cache: Cache,
  route: RouteDefinition = SWEDISH_ROUTE,
  opts?: RouteWorldOptions,
): RouteWorld {
  const g = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedInsts: THREE.InstancedMesh[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    ownedGeos.push(geo);
    return geo;
  };
  const trackMat = <T extends THREE.Material>(mat: T): T => {
    ownedMats.push(mat);
    return mat;
  };
  const trackInst = <T extends THREE.InstancedMesh>(inst: T): T => {
    ownedInsts.push(inst);
    return inst;
  };

  const isWinter = route.scenery === 'alpine_winter';
  const isCoast = route.scenery === 'highway_coast';
  const isGravelForest = route.scenery === 'gravel_forest';
  const eventsEnabled = opts?.eventsEnabled ?? true;

  const asphaltMat = opts?.asphaltMat ?? cache.std(0x2a2e35, { roughness: 0.9, metalness: 0.04 });
  const gravelMat = cache.std(isWinter ? 0xb4c0cc : isGravelForest ? 0x7c6f5e : 0x6e6a62, { roughness: 0.94, metalness: 0.0 });
  const gravelRoadMat = cache.std(0x8e7c66, { roughness: 0.96, metalness: 0.0 });
  const frostPatchMat = cache.std(0x23262c, { roughness: 0.97, metalness: 0.0 });
  const shoulderMat = cache.std(isWinter ? 0xdbe5ef : isCoast ? 0x485b42 : isGravelForest ? 0x394b34 : 0x43523d, { roughness: 0.95, metalness: 0.0 });
  const ditchMat = cache.std(isWinter ? 0xc5d3e0 : isGravelForest ? 0x2e3b2a : 0x364431, { roughness: 0.96, metalness: 0.0 });
  const lineWhite = cache.std(0xe8edf2, { roughness: 0.58 });
  const railMat = cache.std(0x9aa4ae, { metalness: 0.65, roughness: 0.4, side: THREE.DoubleSide });
  const steelBlue = cache.std(0x284e73, { metalness: 0.58, roughness: 0.4 });
  const pylonMat = cache.std(0xd8dfe6, { metalness: 0.25, roughness: 0.58 });
  const cableMat = cache.std(0xc2cbd4, { metalness: 0.72, roughness: 0.35 });
  const steelGirderMat = cache.std(0x22384e, { metalness: 0.62, roughness: 0.42, side: THREE.DoubleSide });
  const jointSteelMat = cache.std(0x4b535c, { metalness: 0.72, roughness: 0.36 });
  const concreteMat = cache.std(isWinter ? 0xb2bac2 : 0x9ca2a8, { roughness: 0.88 });
  const riverBedMat = cache.std(0x223033, { roughness: 0.98 });
  const waterMat = opts?.waterMat ?? cache.std(isWinter ? 0x264b63 : 0x1f5673, { roughness: 0.16, metalness: 0.28 });
  const bayYellow = cache.std(0xeab308, { roughness: 0.65 });
  const bayGreen = cache.std(0x2e7d32, { roughness: 0.65 });
  const barnRed = cache.std(0x8e2c26, { roughness: 0.82 });
  const roofDark = cache.std(isWinter ? 0xdce4ec : 0x2d333b, { roughness: 0.76 });
  const poleMat = cache.std(0x7e8790, { metalness: 0.7, roughness: 0.35 });

  // Egna dynamiska material för nattläge, blinkande polisblåljus, TMA-pilar & ATK-kamerablixtar
  const lampGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffefd0,
      emissive: 0xffc870,
      emissiveIntensity: 0.0,
      roughness: 0.25,
      toneMapped: false,
    }),
  );
  const reflectorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4f7fa,
      emissive: 0xffe4b5,
      emissiveIntensity: 0.22,
      roughness: 0.22,
      toneMapped: false,
    }),
  );
  const policeBlueLeftMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d8cf8,
      emissive: 0x3b82f6,
      emissiveIntensity: 2.8,
      roughness: 0.2,
      toneMapped: false,
    }),
  );
  const policeBlueRightMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d8cf8,
      emissive: 0x3b82f6,
      emissiveIntensity: 0.3,
      roughness: 0.2,
      toneMapped: false,
    }),
  );
  const tmaArrowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffb300,
      emissive: 0xff9800,
      emissiveIntensity: 2.4,
      roughness: 0.25,
      toneMapped: false,
    }),
  );
  const lgfBeaconMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffc107,
      emissive: 0xff9800,
      emissiveIntensity: 3.0,
      roughness: 0.2,
      toneMapped: false,
    }),
  );
  const camFlashMats: THREE.MeshStandardMaterial[] = [];
  const camFlashTimers: number[] = [];

  // 1. 3D-profilerade grusvägrenar, sluttande diken och brett nordiskt landskap (öppna över brospann)
  // Samtliga uppåtriktade FrontSide-väg-, slänt- och linjeremsor samlas i `routeSurfaces` för separat batchning och winding-kontroll.
  const surfaceGroup = new THREE.Group();
  surfaceGroup.name = 'routeSurfaces';
  g.add(surfaceGroup);
  const skipMerge = new Set<THREE.Object3D>([surfaceGroup]);

  const halfW = route.roadWidth_m / 2;
  const br = route.bridgeSpan;
  const landSpans: [number, number][] = br
    ? [
        [0, Math.max(0, br.sStart - 4)],
        [Math.min(route.totalLength_m, br.sEnd + 4), route.totalLength_m],
      ]
    : [[0, route.totalLength_m]];

  for (const [s0, s1] of landSpans) {
    if (s1 - s0 < 10) continue;
    for (const side of [-1, 1]) {
      const gravel = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * halfW, -0.02, side * (halfW + 1.2), -0.09, s0, s1)),
        gravelMat,
      );
      gravel.receiveShadow = true;
      surfaceGroup.add(gravel);

      const innerDitch = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * (halfW + 1.2), -0.09, side * (halfW + 3.4), -0.85, s0, s1)),
        ditchMat,
      );
      innerDitch.receiveShadow = true;
      surfaceGroup.add(innerDitch);

      const outerBank = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * (halfW + 3.4), -0.85, side * (halfW + 13.0), -0.18, s0, s1)),
        shoulderMat,
      );
      outerBank.receiveShadow = true;
      surfaceGroup.add(outerBank);

      const meadowOut = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * (halfW + 13.0), -0.18, side * (halfW + 88.0), -0.35, s0, s1)),
        shoulderMat,
      );
      meadowOut.receiveShadow = true;
      surfaceGroup.add(meadowOut);
    }
  }

  // Markbakgrund & sömlös startasfalt bakom s = 0 samt markbakgrund bakom slutmål
  const spStart = route.samples[0];
  if (spStart) {
    const startMeadow = new THREE.Mesh(cache.plane(240, 220), shoulderMat);
    startMeadow.rotation.x = -Math.PI / 2;
    startMeadow.position.set(spStart.x - spStart.tx * 120, spStart.y - 0.36, spStart.z - spStart.tz * 120);
    startMeadow.receiveShadow = true;
    surfaceGroup.add(startMeadow);
    const spBack: RouteSample = {
      ...spStart,
      s: -40,
      x: spStart.x - spStart.tx * 40,
      z: spStart.z - spStart.tz * 40,
      gradePct: 0,
    };
    const startApron = new THREE.Mesh(trackGeo(buildStripGeometry([spBack, spStart], -halfW, halfW, 0.035, -50, 1)), asphaltMat);
    startApron.receiveShadow = true;
    surfaceGroup.add(startApron);
  }
  const spEnd = route.samples[route.samples.length - 1];
  if (spEnd) {
    const endMeadow = new THREE.Mesh(cache.plane(240, 220), shoulderMat);
    endMeadow.rotation.x = -Math.PI / 2;
    endMeadow.position.set(spEnd.x + spEnd.tx * 120, spEnd.y - 0.36, spEnd.z + spEnd.tz * 120);
    endMeadow.receiveShadow = true;
    surfaceGroup.add(endMeadow);
  }

  // Asfalterad huvudkörbana med delat PBR-material och sanna 3D-lutningsnormaler
  const road = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, -halfW, halfW, 0.035)), asphaltMat);
  road.receiveShadow = true;
  surfaceGroup.add(road);

  // Grus-/skogsbilvägssektioner (t.ex. Norrlands Skogsled, täcker linjer med korrekt uppåtriktad winding)
  for (const gs of route.gravelSpans) {
    const gravelRoad = new THREE.Mesh(
      trackGeo(buildStripGeometry(route.samples, -halfW, halfW, 0.058, gs.sStart, gs.sEnd)),
      gravelRoadMat,
    );
    gravelRoad.receiveShadow = true;
    surfaceGroup.add(gravelRoad);
  }

  // Tjälskott / grova vägskador (synliga mörka lappningar/sprickor över vägbanan)
  for (const fh of route.frostHeaves) {
    const patch = new THREE.Mesh(
      trackGeo(buildStripGeometry(route.samples, -halfW + 0.35, halfW - 0.35, 0.064, fh.sStart, fh.sEnd)),
      frostPatchMat,
    );
    patch.receiveShadow = true;
    surfaceGroup.add(patch);
  }

  // 2. Vita heldragna kantlinjer + streckad svensk mittlinje (samma UV-attribut så alla 3 linjer slås ihop till 1 DC)
  for (const edgeLat of [-halfW + 0.32, halfW - 0.32]) {
    const edgeLine = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, edgeLat - 0.08, edgeLat + 0.08, 0.055)), lineWhite);
    surfaceGroup.add(edgeLine);
  }
  {
    const pos: number[] = [];
    const norm: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let vBase = 0;
    for (let i = 0; i < route.samples.length - 1; i++) {
      const a = route.samples[i]!;
      const b = route.samples[i + 1]!;
      if (Math.floor(a.s / 10) % 2 !== 0) continue;
      const hw = 0.07;
      const [nax, nay, naz] = computeRoadSurfaceNormal(a);
      const [nbx, nby, nbz] = computeRoadSurfaceNormal(b);
      pos.push(
        a.x - a.rx * hw, a.y + 0.055, a.z - a.rz * hw,
        a.x + a.rx * hw, a.y + 0.055, a.z + a.rz * hw,
        b.x - b.rx * hw, b.y + 0.055, b.z - b.rz * hw,
        b.x + b.rx * hw, b.y + 0.055, b.z + b.rz * hw,
      );
      norm.push(nax, nay, naz, nax, nay, naz, nbx, nby, nbz, nbx, nby, nbz);
      uv.push(
        -hw / 300, a.s / 300,
        hw / 300, a.s / 300,
        -hw / 300, b.s / 300,
        hw / 300, b.s / 300,
      );
      idx.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
      vBase += 4;
    }
    const dashGeo = trackGeo(new THREE.BufferGeometry());
    dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    dashGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    dashGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    dashGeo.setIndex(idx);
    surfaceGroup.add(new THREE.Mesh(dashGeo, lineWhite));
  }

  // 3. W-profil vägräcken i backar och broanslutningar (datadrivet)
  for (const [s0, s1] of route.guardrailSpans) {
    for (const sideLat of [-halfW - 0.35, halfW + 0.35]) {
      g.add(new THREE.Mesh(trackGeo(buildRailGeometry(route.samples, sideLat, 0.42, 0.78, s0, s1)), railMat));
    }
  }

  // 4. Eventuell parallell BK4/HCT-omfart förbi BK2-bro
  const bypassGeo = buildBk4BypassGeometry(route);
  if (bypassGeo) {
    const bypassMesh = new THREE.Mesh(trackGeo(bypassGeo), asphaltMat);
    bypassMesh.receiveShadow = true;
    surfaceGroup.add(bypassMesh);
  }

  // 5. Brokonstruktion (Älvbron 2.0 BK2-fackverk ELLER E4 snedkabel-Högbro BK4)
  if (br) {
    const spanLen = br.sEnd - br.sStart;
    const midS = (br.sStart + br.sEnd) * 0.5;
    const bridgeMid = routeWorldPoint(route, midS, 0);
    const waterW = br.style === 'cable_stay_bk4' ? 140 : 56;
    const waterL = Math.max(170, spanLen + 40);

    const riverBed = new THREE.Mesh(cache.plane(waterL + 10, waterW + 10), riverBedMat);
    riverBed.rotation.x = -Math.PI / 2;
    riverBed.position.set(bridgeMid.x, br.riverBedY, bridgeMid.z);
    g.add(riverBed);

    const river = new THREE.Mesh(cache.plane(waterL, waterW), waterMat);
    river.rotation.x = -Math.PI / 2;
    river.position.set(bridgeMid.x, br.waterY, bridgeMid.z);
    g.add(river);

    // Längsgående bärande stål-lådbalkar under brobanan
    for (const girderLat of [-halfW + 0.35, halfW - 0.35]) {
      g.add(
        new THREE.Mesh(
          trackGeo(buildRailGeometry(route.samples, girderLat, -0.88, -0.02, br.sStart - 2, br.sEnd + 2)),
          steelGirderMat,
        ),
      );
    }

    // Tvärgående stål-dilatationsfogar vid ruttens broskarvar
    for (const sJoint of route.bridgeJoints_s) {
      const pt = routeWorldPoint(route, sJoint, 0);
      const joint = new THREE.Mesh(cache.box(0.28, 0.04, route.roadWidth_m + 0.3), jointSteelMat);
      joint.position.set(pt.x, pt.y + 0.052, pt.z);
      joint.rotation.y = pt.heading;
      g.add(joint);
    }

    const trussUp = new THREE.Vector3(0, 1, 0);
    const addStrut = (
      ax: number,
      ay: number,
      az: number,
      bx: number,
      by: number,
      bz: number,
      thickness: number,
      mat: THREE.Material,
    ) => {
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const len = Math.hypot(dx, dy, dz);
      if (len < 0.2) return;
      const strut = new THREE.Mesh(cache.box(thickness, len, thickness), mat);
      strut.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
      const dir = new THREE.Vector3(dx / len, dy / len, dz / len);
      strut.quaternion.setFromUnitVectors(trussUp, dir);
      g.add(strut);
    };

    if (br.style === 'truss_bk2') {
      const portalPts: { x: number; y: number; z: number; rx: number; rz: number; heading: number }[] = [];
      for (let s = br.sStart + 10; s <= br.sEnd - 10; s += 20) {
        const pt = routeWorldPoint(route, s, 0);
        const sp = route.samples[Math.min(route.samples.length - 1, Math.round(s / route.step_m))]!;
        portalPts.push({ x: pt.x, y: pt.y, z: pt.z, rx: sp.rx, rz: sp.rz, heading: pt.heading });

        for (const side of [-halfW - 0.45, halfW + 0.45]) {
          const px = pt.x + sp.rx * side;
          const pz = pt.z + sp.rz * side;
          const post = new THREE.Mesh(cache.box(0.32, 4.95, 0.32), steelBlue);
          post.position.set(px, pt.y + 2.47, pz);
          post.castShadow = true;
          g.add(post);
          const pierTop = pt.y - 0.4;
          const pierH = Math.max(1.5, pierTop - br.riverBedY);
          const pier = new THREE.Mesh(cache.box(0.95, pierH, 0.95), concreteMat);
          pier.position.set(px, pierTop - pierH / 2, pz);
          g.add(pier);
          const footing = new THREE.Mesh(cache.box(1.65, 1.1, 1.65), concreteMat);
          footing.position.set(px, br.waterY - 0.4, pz);
          g.add(footing);
        }
        const beam = new THREE.Mesh(cache.box(0.35, 0.4, route.roadWidth_m + 1.25), steelBlue);
        beam.position.set(pt.x, pt.y + 4.9, pt.z);
        beam.rotation.y = pt.heading + Math.PI / 2;
        g.add(beam);
      }
      for (let i = 0; i < portalPts.length - 1; i++) {
        const a = portalPts[i]!;
        const b = portalPts[i + 1]!;
        for (const side of [-halfW - 0.45, halfW + 0.45]) {
          const ax = a.x + a.rx * side;
          const az = a.z + a.rz * side;
          const bx = b.x + b.rx * side;
          const bz = b.z + b.rz * side;
          addStrut(ax, a.y + 4.85, az, bx, b.y + 4.85, bz, 0.24, steelBlue);
          addStrut(ax, a.y + 0.35, az, bx, b.y + 4.8, bz, 0.16, steelBlue);
          addStrut(ax, a.y + 4.8, az, bx, b.y + 0.35, bz, 0.16, steelBlue);
        }
      }
    } else {
      // E4 Högbron: två 26 m höga H-pyloner med snedkablar och betongpelare ned i havsviken
      const towerPositions = [br.sStart + spanLen * 0.32, br.sStart + spanLen * 0.68];
      for (const sTower of towerPositions) {
        const pt = routeWorldPoint(route, sTower, 0);
        const sp = route.samples[Math.min(route.samples.length - 1, Math.round(sTower / route.step_m))]!;
        const towerTopY = pt.y + 26.0;
        const towerH = towerTopY - br.riverBedY;
        for (const side of [-halfW - 0.9, halfW + 0.9]) {
          const px = pt.x + sp.rx * side;
          const pz = pt.z + sp.rz * side;
          const leg = new THREE.Mesh(cache.box(1.3, towerH, 1.3), pylonMat);
          leg.position.set(px, br.riverBedY + towerH / 2, pz);
          leg.castShadow = true;
          g.add(leg);
          const footing = new THREE.Mesh(cache.box(2.8, 2.2, 2.8), concreteMat);
          footing.position.set(px, br.waterY - 0.4, pz);
          g.add(footing);

          // 5 par snedkablar framåt och bakåt från pylonens topp
          for (const dir of [-1, 1]) {
            for (let k = 1; k <= 5; k++) {
              const anchorS = Math.max(br.sStart + 5, Math.min(br.sEnd - 5, sTower + dir * k * 24));
              const apt = routeWorldPoint(route, anchorS, side * 0.92);
              addStrut(px, towerTopY - k * 1.4, pz, apt.x, apt.y + 0.2, apt.z, 0.09, cableMat);
            }
          }
        }
        // Två tvärbalkar på H-pylonen (högt över 4,5 m fri höjd)
        for (const crossY of [pt.y + 11.5, towerTopY - 2.0]) {
          const cross = new THREE.Mesh(cache.box(1.1, 1.2, route.roadWidth_m + 2.4), pylonMat);
          cross.position.set(pt.x, crossY, pt.z);
          cross.rotation.y = pt.heading + Math.PI / 2;
          g.add(cross);
        }
      }
      // Mellanpelare var 75 m längs brospannet
      for (let s = br.sStart + 35; s <= br.sEnd - 35; s += 75) {
        const pt = routeWorldPoint(route, s, 0);
        const sp = route.samples[Math.min(route.samples.length - 1, Math.round(s / route.step_m))]!;
        for (const side of [-halfW + 0.6, halfW - 0.6]) {
          const px = pt.x + sp.rx * side;
          const pz = pt.z + sp.rz * side;
          const pierTop = pt.y - 0.7;
          const pierH = Math.max(2.0, pierTop - br.riverBedY);
          const pier = new THREE.Mesh(cache.box(1.1, pierH, 1.1), concreteMat);
          pier.position.set(px, pierTop - pierH / 2, pz);
          g.add(pier);
        }
      }
    }
  }

  // 6. Stopp 1: Kundgård / Skogsterminal / Timmerupplag / Omlastningsplats (datadrivet s)
  const stop1Forklift = buildStop1ForkliftRig(cache);
  {
    const pt = routeWorldPoint(route, route.stop1S, halfW + 4.3);
    const yard = new THREE.Group();
    yard.position.set(pt.x, pt.y, pt.z);
    yard.rotation.y = pt.heading;

    const pad = new THREE.Mesh(cache.box(74, 0.08, 16), isGravelForest ? gravelRoadMat : concreteMat);
    pad.position.set(0, 0.02, 0);
    pad.receiveShadow = true;
    yard.add(pad);

    const strip = new THREE.Mesh(cache.box(44, 0.03, 4.2), bayYellow);
    strip.position.set(0, 0.07, 1.8);
    yard.add(strip);

    const hall = new THREE.Mesh(cache.box(24, 5.4, 10), barnRed);
    hall.position.set(0, 2.7, -8.5);
    hall.castShadow = true;
    yard.add(hall);
    const roof = new THREE.Mesh(cache.box(25, 0.45, 10.8), roofDark);
    roof.position.set(0, 5.55, -8.5);
    yard.add(roof);

    // Extra timmertravar på Norrlands Timmerupplag (engångsroterad i Cache – ingen in-place-mutation)
    if (isGravelForest) {
      const logMat = cache.std(0x6b4728, { roughness: 0.92 });
      const logGeo = cache.get('routeTimberLog', () =>
        new THREE.CylinderGeometry(0.28, 0.28, 7.2, 8).rotateZ(Math.PI / 2),
      );
      for (const stackX of [-19, 19]) {
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 4 - row; col++) {
            const log = new THREE.Mesh(logGeo, logMat);
            log.position.set(stackX, 0.35 + row * 0.48, -6.2 + (col + row * 0.5) * 0.62);
            log.castShadow = true;
            yard.add(log);
          }
        }
      }
    }

    // Kundens 3D-motviktstruck väntar vid hallen och kör ut mot lastbilen vid [U]
    stop1Forklift.root.position.set(0, 0.06, stop1Forklift.baseZ);
    skipMerge.add(stop1Forklift.root);
    yard.add(stop1Forklift.root);
    g.add(yard);
  }

  // 7. Polisens flygande kontrollplats / HCT-vågstation med blinkande blåljusramp
  {
    const pt = routeWorldPoint(route, route.inspectionS, halfW + 2.0);
    const bay = new THREE.Group();
    bay.position.set(pt.x, pt.y, pt.z);
    bay.rotation.y = pt.heading;

    const pad = new THREE.Mesh(cache.box(74, 0.08, 12.5), concreteMat);
    pad.position.set(0, 0.02, 0);
    pad.receiveShadow = true;
    bay.add(pad);

    const scalePad = new THREE.Mesh(cache.box(24, 0.04, 3.8), bayYellow);
    scalePad.position.set(0, 0.07, 1.5);
    bay.add(scalePad);

    const vanBody = new THREE.Mesh(cache.box(5.6, 2.1, 2.0), cache.std(0xf2f5f9, { roughness: 0.4 }));
    vanBody.position.set(-4, 1.15, -4.0);
    const vanStripe = new THREE.Mesh(cache.box(5.65, 0.45, 2.04), cache.std(0x164a9a, { roughness: 0.35 }));
    vanStripe.position.set(-4, 1.15, -4.0);
    const vanNeon = new THREE.Mesh(cache.box(5.68, 0.16, 2.06), cache.std(0xeef444, { roughness: 0.35 }));
    vanNeon.position.set(-4, 0.84, -4.0);
    const blueLightL = new THREE.Mesh(cache.box(0.32, 0.17, 0.56), policeBlueLeftMat);
    blueLightL.position.set(-4.5, 2.29, -4.32);
    const blueLightR = new THREE.Mesh(cache.box(0.32, 0.17, 0.56), policeBlueRightMat);
    blueLightR.position.set(-4.5, 2.29, -3.68);
    skipMerge.add(blueLightL);
    skipMerge.add(blueLightR);
    bay.add(vanBody, vanStripe, vanNeon, blueLightL, blueLightR);
    g.add(bay);
  }

  // 8. Stopp 2: Logistiknav / Norrlandsterminalen / Hamnterminalen
  {
    const pt = routeWorldPoint(route, route.totalLength_m - route.stop2OffsetFromEnd_m, halfW + 1.5);
    const hub = new THREE.Group();
    hub.position.set(pt.x, pt.y, pt.z);
    hub.rotation.y = pt.heading;

    const apron = new THREE.Mesh(cache.box(96, 0.08, 24), concreteMat);
    apron.position.set(0, 0.02, 0);
    apron.receiveShadow = true;
    hub.add(apron);

    const goalZone = new THREE.Mesh(cache.box(48, 0.03, 5.2), bayGreen);
    goalZone.position.set(0, 0.07, 2.5);
    hub.add(goalZone);

    const terminal = new THREE.Mesh(cache.box(42, 7.2, 14), cache.std(0xdbe1e8, { roughness: 0.72 }));
    terminal.position.set(0, 3.6, -12.5);
    terminal.castShadow = true;
    hub.add(terminal);
    const termTrim = new THREE.Mesh(cache.box(42.4, 0.9, 14.4), steelBlue);
    termTrim.position.set(0, 6.9, -12.5);
    hub.add(termTrim);

    // Extra staplade ISO-containrar på Hamnterminalen (E4 HCT)
    if (isCoast) {
      const cCols = [0x1d4ed8, 0xb91c1c, 0xd97706, 0x0f766e];
      for (let i = 0; i < 4; i++) {
        const cm = cache.std(cCols[i % cCols.length]!, { roughness: 0.65 });
        const box = new THREE.Mesh(cache.box(12.2, 2.6, 2.5), cm);
        box.position.set(-28 + i * 14, 1.35, -20.5);
        box.castShadow = true;
        hub.add(box);
        if (i % 2 === 0) {
          const topBox = new THREE.Mesh(cache.box(12.2, 2.6, 2.5), cache.std(cCols[(i + 1) % cCols.length]!, { roughness: 0.65 }));
          topBox.position.set(-28 + i * 14, 4.0, -20.5);
          hub.add(topBox);
        }
      }
    }
    g.add(hub);
  }

  // 9. Svenska vägskyltar längs rutten (datadrivet)
  const addSign = (s: number, lat: number, text: string) => {
    const pt = routeWorldPoint(route, s, lat);
    const sg = new THREE.Group();
    sg.position.set(pt.x, pt.y, pt.z);
    sg.rotation.y = pt.heading;
    const pole = new THREE.Mesh(cache.cyl(0.055, 3.8, 8), poleMat);
    pole.position.set(0, 1.9, 0);
    const mat = cache.m(
      `routeSign|${text}`,
      () => new THREE.MeshStandardMaterial({ map: typeof document !== 'undefined' ? plateTexture(text) : null, roughness: 0.4 }),
    );
    const board = new THREE.Mesh(cache.plane(2.4, 0.72), mat);
    board.position.set(0.06, 3.35, 0);
    board.rotation.y = Math.PI / 2;
    sg.add(pole, board);
    g.add(sg);
  };
  for (const sg of route.signs) {
    addSign(sg.s, sg.lat, sg.text);
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // 10. Svenska vägkantsreflexstolpar (InstancedMesh, var 45 m längs båda vägrenar)
  const postCoords: { x: number; y: number; z: number; heading: number }[] = [];
  for (let s = 90; s < route.totalLength_m - 80; s += 45) {
    if (br && s > br.sStart - 10 && s < br.sEnd + 10) continue;
    const bp = route.bk4Bypass;
    const skipRight =
      (bp != null && s > bp.sStart - 5 && s < bp.sEnd + 5) ||
      (s > route.stop1S - 55 && s < route.stop1S + 55) ||
      (s > route.inspectionS - 55 && s < route.inspectionS + 55);
    for (const side of [-1, 1]) {
      if (side === 1 && skipRight) continue;
      const pt = routeWorldPoint(route, s, side * (halfW + 0.92));
      postCoords.push({ x: pt.x, y: pt.y, z: pt.z, heading: pt.heading });
    }
  }
  if (postCoords.length > 0) {
    const postBodyMat = cache.std(0xe8ecef, { roughness: 0.55 });
    const postBodyInst = trackInst(new THREE.InstancedMesh(cache.box(0.06, 0.95, 0.11), postBodyMat, postCoords.length));
    const postReflInst = trackInst(new THREE.InstancedMesh(cache.box(0.075, 0.16, 0.12), reflectorMat, postCoords.length));
    for (let i = 0; i < postCoords.length; i++) {
      const p = postCoords[i]!;
      dummy.rotation.set(0, p.heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.position.set(p.x, p.y + 0.42, p.z);
      dummy.updateMatrix();
      postBodyInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(p.x, p.y + 0.78, p.z);
      dummy.updateMatrix();
      postReflInst.setMatrixAt(i, dummy.matrix);
    }
    postBodyInst.instanceMatrix.needsUpdate = true;
    postReflInst.instanceMatrix.needsUpdate = true;
    g.add(postBodyInst, postReflInst);
  }

  // 11. Vägbelysning vid landmärken (datadrivet)
  if (route.lampSites.length > 0) {
    const lampPoleInst = trackInst(new THREE.InstancedMesh(cache.cyl(0.075, 8.6, 8), poleMat, route.lampSites.length));
    const lampArmInst = trackInst(new THREE.InstancedMesh(cache.box(0.08, 0.08, 2.2), poleMat, route.lampSites.length));
    const lampHeadInst = trackInst(new THREE.InstancedMesh(cache.box(0.32, 0.12, 0.55), lampGlowMat, route.lampSites.length));
    for (let i = 0; i < route.lampSites.length; i++) {
      const ls = route.lampSites[i]!;
      const pt = routeWorldPoint(route, ls.s, ls.side * (halfW + 1.55));
      const sp = route.samples[Math.min(route.samples.length - 1, Math.round(ls.s / route.step_m))]!;
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, pt.heading, 0);
      dummy.position.set(pt.x, pt.y + 4.3, pt.z);
      dummy.updateMatrix();
      lampPoleInst.setMatrixAt(i, dummy.matrix);

      const inDir = -ls.side;
      dummy.position.set(pt.x + sp.rx * inDir * 1.0, pt.y + 8.55, pt.z + sp.rz * inDir * 1.0);
      dummy.updateMatrix();
      lampArmInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(pt.x + sp.rx * inDir * 1.95, pt.y + 8.46, pt.z + sp.rz * inDir * 1.95);
      dummy.updateMatrix();
      lampHeadInst.setMatrixAt(i, dummy.matrix);
    }
    lampPoleInst.instanceMatrix.needsUpdate = true;
    lampArmInst.instanceMatrix.needsUpdate = true;
    lampHeadInst.instanceMatrix.needsUpdate = true;
    g.add(lampPoleInst, lampArmInst, lampHeadInst);
  }

  // 12. Flerskiktad nordisk gran- och björkskog (sommar / snöklädda vintergranar)
  const spruceCoords: { x: number; y: number; z: number; scale: number; hue: number }[] = [];
  const birchCoords: { x: number; y: number; z: number; scale: number; hue: number }[] = [];
  for (let s = 180; s < route.totalLength_m - 110; s += 26) {
    const bp = route.bk4Bypass;
    const skipRight =
      (bp != null && s > bp.sStart - 20 && s < bp.sEnd + 30) ||
      (s > route.stop1S - 80 && s < route.stop1S + 80) ||
      (s > route.inspectionS - 80 && s < route.inspectionS + 80);
    const skipBoth = br != null && s > br.sStart - 15 && s < br.sEnd + 15;
    if (skipBoth) continue;
    for (const side of [-1, 1]) {
      if (side === 1 && skipRight) continue;
      const hash = (s * 31 + (side > 0 ? 17 : 5)) % 97;
      const lat = side * (halfW + 10.5 + (hash % 14));
      const pt = routeWorldPoint(route, s, lat);
      const scale = 0.85 + (hash % 7) * 0.13;
      if (!isWinter && hash % 4 === 0) {
        birchCoords.push({ x: pt.x, y: pt.y - 0.18, z: pt.z, scale, hue: (hash % 5) / 5 });
      } else {
        spruceCoords.push({ x: pt.x, y: pt.y - 0.18, z: pt.z, scale, hue: (hash % 7) / 7 });
      }
    }
  }

  if (spruceCoords.length > 0) {
    const trunkMat = cache.std(0x4b3525, { roughness: 0.94 });
    const crownBaseMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }));
    const trunkInst = trackInst(new THREE.InstancedMesh(cache.cyl(0.2, 2.8, 6), trunkMat, spruceCoords.length));
    const lowerCrown = trackInst(new THREE.InstancedMesh(cache.cone(2.25, 5.0, 7), crownBaseMat, spruceCoords.length));
    const upperCrown = trackInst(new THREE.InstancedMesh(cache.cone(1.55, 4.4, 7), crownBaseMat, spruceCoords.length));
    for (let i = 0; i < spruceCoords.length; i++) {
      const t = spruceCoords[i]!;
      dummy.rotation.set(0, t.hue * Math.PI * 2, 0);
      dummy.scale.set(t.scale, t.scale, t.scale);
      dummy.position.set(t.x, t.y + 1.4 * t.scale, t.z);
      dummy.updateMatrix();
      trunkInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.y + 4.3 * t.scale, t.z);
      dummy.updateMatrix();
      lowerCrown.setMatrixAt(i, dummy.matrix);

      dummy.position.set(t.x, t.y + 7.2 * t.scale, t.z);
      dummy.updateMatrix();
      upperCrown.setMatrixAt(i, dummy.matrix);

      if (isWinter) {
        tint.setRGB(0.14 + t.hue * 0.06, 0.24 + t.hue * 0.06, 0.22 + t.hue * 0.05);
        lowerCrown.setColorAt(i, tint);
        // Snötäckt övre grankrona i fjällmiljö
        tint.setRGB(0.76 + t.hue * 0.12, 0.82 + t.hue * 0.1, 0.87 + t.hue * 0.08);
        upperCrown.setColorAt(i, tint);
      } else {
        tint.setRGB(0.11 + t.hue * 0.07, 0.24 + t.hue * 0.1, 0.13 + t.hue * 0.05);
        lowerCrown.setColorAt(i, tint);
        tint.multiplyScalar(1.12);
        upperCrown.setColorAt(i, tint);
      }
    }
    trunkInst.instanceMatrix.needsUpdate = true;
    lowerCrown.instanceMatrix.needsUpdate = true;
    upperCrown.instanceMatrix.needsUpdate = true;
    if (lowerCrown.instanceColor) lowerCrown.instanceColor.needsUpdate = true;
    if (upperCrown.instanceColor) upperCrown.instanceColor.needsUpdate = true;
    g.add(trunkInst, lowerCrown, upperCrown);
  }

  if (birchCoords.length > 0) {
    const birchTrunkMat = cache.std(0xdcdad2, { roughness: 0.88 });
    const birchLeafMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86 }));
    const birchGeo = trackGeo(new THREE.DodecahedronGeometry(1.9, 1));
    const bTrunk = trackInst(new THREE.InstancedMesh(cache.cyl(0.13, 4.4, 6), birchTrunkMat, birchCoords.length));
    const bCrown = trackInst(new THREE.InstancedMesh(birchGeo, birchLeafMat, birchCoords.length));
    for (let i = 0; i < birchCoords.length; i++) {
      const b = birchCoords[i]!;
      dummy.rotation.set(0, b.hue * Math.PI * 2, 0);
      dummy.scale.set(b.scale, b.scale, b.scale);
      dummy.position.set(b.x, b.y + 2.2 * b.scale, b.z);
      dummy.updateMatrix();
      bTrunk.setMatrixAt(i, dummy.matrix);

      dummy.scale.set(b.scale * 1.05, b.scale * 1.25, b.scale * 1.05);
      dummy.position.set(b.x, b.y + 5.2 * b.scale, b.z);
      dummy.updateMatrix();
      bCrown.setMatrixAt(i, dummy.matrix);

      tint.setRGB(0.28 + b.hue * 0.14, 0.44 + b.hue * 0.12, 0.18 + b.hue * 0.06);
      bCrown.setColorAt(i, tint);
    }
    bTrunk.instanceMatrix.needsUpdate = true;
    bCrown.instanceMatrix.needsUpdate = true;
    if (bCrown.instanceColor) bCrown.instanceColor.needsUpdate = true;
    g.add(bTrunk, bCrown);
  }

  // 13. Dynamiska väghändelse-objekt: ATK-fartkameror, TMA-vägarbeten & 3D-älgar
  const mooseRigs: MooseRig[] = [];
  if (eventsEnabled) {
    // 13a. ATK-fartkameror (svenska blågrå skåp + HDR-blixtlampa)
    const atkBoxMat = cache.std(0x507396, { metalness: 0.35, roughness: 0.45 });
    const atkLensMat = cache.std(0x11161d, { roughness: 0.15, metalness: 0.4 });
    for (const cam of route.speedCameras) {
      const pt = routeWorldPoint(route, cam.s, halfW + 1.15);
      const cg = new THREE.Group();
      cg.position.set(pt.x, pt.y, pt.z);
      cg.rotation.y = pt.heading;
      const pole = new THREE.Mesh(cache.cyl(0.06, 2.7, 8), poleMat);
      pole.position.set(0, 1.35, 0);
      const head = new THREE.Mesh(cache.box(0.36, 0.72, 0.32), atkBoxMat);
      head.position.set(0, 2.85, 0);
      const lens = new THREE.Mesh(cache.box(0.04, 0.16, 0.16), atkLensMat);
      lens.position.set(0.19, 2.72, 0);
      const flashMat = trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: 0xfff7e0,
          emissiveIntensity: 0,
          roughness: 0.15,
          toneMapped: false,
        }),
      );
      camFlashMats.push(flashMat);
      camFlashTimers.push(0);
      const flashLamp = new THREE.Mesh(cache.box(0.06, 0.2, 0.2), flashMat);
      flashLamp.position.set(0.19, 3.0, 0);
      skipMerge.add(flashLamp);
      cg.add(pole, head, lens, flashLamp);
      g.add(cg);
    }

    // 13b. Vägarbeten med TMA-skyddsvagn & trafikkoner
    const tmaYellow = cache.std(0xf59e0b, { roughness: 0.48 });
    const tmaStripeRed = cache.std(0xdc2626, { roughness: 0.45 });
    const coneOrange = cache.std(0xf97316, { roughness: 0.55 });
    for (const rw of route.roadworks) {
      const tmaLat = rw.maxSafeLat_m + 1.15;
      const pt = routeWorldPoint(route, rw.sStart + 5, tmaLat);
      const tg = new THREE.Group();
      tg.position.set(pt.x, pt.y, pt.z);
      tg.rotation.y = pt.heading;
      const truckBody = new THREE.Mesh(cache.box(4.8, 1.65, 2.1), tmaYellow);
      truckBody.position.set(0, 1.05, 0);
      const cushion = new THREE.Mesh(cache.box(2.1, 0.55, 2.05), tmaStripeRed);
      cushion.position.set(3.4, 0.55, 0);
      const board = new THREE.Mesh(cache.box(0.16, 1.85, 2.15), cache.std(0x1f2937, { roughness: 0.6 }));
      board.position.set(2.38, 2.35, 0);
      const arrowGlow = new THREE.Mesh(cache.box(0.06, 0.9, 1.5), tmaArrowMat);
      arrowGlow.position.set(2.47, 2.45, 0);
      skipMerge.add(arrowGlow);
      tg.add(truckBody, cushion, board, arrowGlow);
      g.add(tg);

      // Trafikkoner längs arbetszonens kant
      const coneSteps = Math.max(2, Math.floor((rw.sEnd - rw.sStart) / 9));
      const coneInst = trackInst(new THREE.InstancedMesh(cache.cone(0.24, 0.72, 8), coneOrange, coneSteps + 1));
      for (let ci = 0; ci <= coneSteps; ci++) {
        const cs = rw.sStart + (ci / coneSteps) * (rw.sEnd - rw.sStart);
        const cpt = routeWorldPoint(route, cs, rw.maxSafeLat_m + 0.35);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.position.set(cpt.x, cpt.y + 0.36, cpt.z);
        dummy.updateMatrix();
        coneInst.setMatrixAt(ci, dummy.matrix);
      }
      coneInst.instanceMatrix.needsUpdate = true;
      g.add(coneInst);
    }

    // 13c. 3D-älgar vid ruttens viltpassager
    const mooseCoat = cache.std(0x4b382a, { roughness: 0.92 });
    const mooseAntler = cache.std(0xcfc2aa, { roughness: 0.85 });
    for (const wz of route.wildlifeZones) {
      const rig = buildMooseRig(cache, mooseCoat, mooseAntler);
      const pt = routeWorldPoint(route, wz.s, wz.startSide * (halfW + 7.5));
      rig.root.position.set(pt.x, pt.y, pt.z);
      rig.root.visible = true;
      skipMerge.add(rig.root);
      g.add(rig.root);
      mooseRigs.push(rig);
    }
  }

  // 13d. 3D LGF-traktorer (30 km/h) längs ruttens långsamt-fordon-sträckor
  const slowRigs: SlowTractorRig[] = [];
  if (eventsEnabled) {
    for (const sv of route.slowVehicles) {
      const rig = buildSlowTractorRig(cache, lgfBeaconMat);
      const pt = routeWorldPoint(route, sv.sStart, sv.lateralOffset_m);
      rig.root.position.set(pt.x, pt.y + 0.04, pt.z);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.y = pt.heading;
      rig.root.visible = true;
      skipMerge.add(rig.root);
      g.add(rig.root);
      slowRigs.push(rig);
    }
  }

  // 14. Statisk mesh-batchning: vägytor (separat för winding-garanti) + hela ruttens broar, räcken, skyltstolpar & byggnader
  mergeStaticMeshes(surfaceGroup, cache);
  mergeStaticMeshes(g, cache, skipMerge);

  // Avaktivera raycast på all ruttgeometri (inkl. nybildade batchade meshar) så lastningsklick aldrig störs
  noPick(g);

  const setNightMode = (isDark: boolean) => {
    lampGlowMat.emissiveIntensity = isDark ? 3.2 : 0.0;
    reflectorMat.emissiveIntensity = isDark ? 1.8 : 0.22;
  };

  let lastDynT = 0;
  const updateDynamic = (elapsed_s: number, isDark: boolean) => {
    const dt = Math.max(0, Math.min(0.1, elapsed_s - lastDynT));
    lastDynT = elapsed_s;
    // Alternerande blåljus på polisbilen (3,5 Hz)
    const policePhase = Math.floor(elapsed_s * 7) % 2 === 0;
    const boost = isDark ? 3.8 : 2.6;
    policeBlueLeftMat.emissiveIntensity = policePhase ? boost : 0.2;
    policeBlueRightMat.emissiveIntensity = policePhase ? 0.2 : boost;

    // Blinkande gul LED-pil på TMA-skyddsvagnar (2 Hz)
    const tmaOn = Math.floor(elapsed_s * 4) % 2 === 0;
    tmaArrowMat.emissiveIntensity = tmaOn ? (isDark ? 3.4 : 2.4) : 0.25;

    // Roterande gult varningsljus på LGF-traktorer
    const lgfPulse = 0.5 + 0.5 * Math.sin(elapsed_s * 12);
    lgfBeaconMat.emissiveIntensity = (isDark ? 4.2 : 2.8) * (0.25 + 0.75 * lgfPulse);

    // Kvardröjande ATK-kamerablixt (0,4 s avklingning)
    for (let i = 0; i < camFlashTimers.length; i++) {
      if (camFlashTimers[i]! > 0) {
        camFlashTimers[i] = Math.max(0, camFlashTimers[i]! - dt);
        camFlashMats[i]!.emissiveIntensity = (camFlashTimers[i]! / 0.4) * 14.0;
      }
    }

    // Animerad 3D-kundtruck vid Stopp 1 (kör fram 1,1 s → hämtar pall → backar 1,7 s)
    if (stop1Forklift.timer_s > 0) {
      stop1Forklift.timer_s = Math.max(0, stop1Forklift.timer_s - dt);
      const totalAnim = 2.8;
      const p = 1 - stop1Forklift.timer_s / totalAnim; // 0..1
      const palletMesh = stop1Forklift.forks.getObjectByName('unloadPallet');
      if (p < 0.4) {
        const u = p / 0.4;
        stop1Forklift.root.position.z = stop1Forklift.baseZ + u * 3.1;
        stop1Forklift.forks.position.y = u * 0.7;
        if (palletMesh) palletMesh.visible = false;
      } else {
        const u = (p - 0.4) / 0.6;
        stop1Forklift.root.position.z = stop1Forklift.baseZ + (1 - u) * 3.1;
        stop1Forklift.forks.position.y = (1 - u) * 0.7 + 0.08;
        if (palletMesh) palletMesh.visible = u < 0.92;
      }
    }
  };

  const triggerCameraFlash = (cameraIndex: number) => {
    if (cameraIndex >= 0 && cameraIndex < camFlashTimers.length) {
      camFlashTimers[cameraIndex] = 0.4;
      camFlashMats[cameraIndex]!.emissiveIntensity = 14.0;
    }
  };

  const syncWildlife = (
    index: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    walkPhase: number,
    visible: boolean,
  ) => {
    const rig = mooseRigs[index];
    if (!rig) return;
    rig.root.visible = visible;
    if (!visible) return;
    rig.root.position.set(x, y, z);
    rig.root.rotation.y = heading;
    const swing = Math.sin(walkPhase) * 0.38;
    if (rig.legs.length === 4) {
      rig.legs[0]!.rotation.z = swing;
      rig.legs[1]!.rotation.z = -swing;
      rig.legs[2]!.rotation.z = -swing;
      rig.legs[3]!.rotation.z = swing;
    }
  };

  const syncSlowVehicle = (
    index: number,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitchRad: number,
    visible: boolean,
  ) => {
    const rig = slowRigs[index];
    if (!rig) return;
    rig.root.visible = visible;
    if (!visible) return;
    rig.root.position.set(x, y + 0.04, z);
    rig.root.rotation.order = 'YXZ';
    rig.root.rotation.y = heading;
    rig.root.rotation.z = -pitchRad;
  };

  const triggerStop1Forklift = () => {
    stop1Forklift.timer_s = 2.8;
  };

  return {
    group: g,
    setNightMode,
    updateDynamic,
    triggerCameraFlash,
    syncWildlife,
    syncSlowVehicle,
    triggerStop1Forklift,
    dispose: () => {
      const disposedGeos = new Set<THREE.BufferGeometry>();
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry && !cache.hasGeo(m.geometry) && !disposedGeos.has(m.geometry)) {
          disposedGeos.add(m.geometry);
          m.geometry.dispose();
        }
      });
      for (const inst of ownedInsts) inst.dispose();
      for (const geo of ownedGeos) {
        if (!disposedGeos.has(geo)) {
          disposedGeos.add(geo);
          geo.dispose();
        }
      }
      for (const mat of ownedMats) mat.dispose();
    },
  };
}
