/**
 * 3D-vägkorridor för "Från kaj till kund" (~3,4 km svensk landsväg, Älvbron 2.0, BK4-omfart,
 * Stopp 1 kundgård, Polisens flygande kontrollplats och Stopp 2 logistiknav).
 *
 * Prestanda: hela vägbanan, vägmarkeringar, vägräcken, 3D-slänter/diken, svenska reflexstolpar,
 * landmärkesbelysning samt flerskiktad nordisk gran- och björkskog byggs som sammanslagna
 * BufferGeometries / InstancedMesh.
 */
import * as THREE from 'three';
import { routeWorldPoint, SWEDISH_ROUTE, type RouteDefinition, type RouteSample } from '../../game/route';
import type { Cache } from './models';
import { plateTexture } from './textures';

export interface RouteWorldOptions {
  /** Delat PBR-asfaltmaterial (AsphaltMaterial.material med repeat [36, 36] kalibrerat för 300 m) */
  asphaltMat?: THREE.Material;
  /** Delat PBR-vattenmaterial för Älvbron */
  waterMat?: THREE.Material;
}

export interface RouteWorld {
  group: THREE.Group;
  setNightMode: (isDark: boolean) => void;
  dispose: () => void;
}

/**
 * Exakt 3D-ytnormal vinkelrätt mot vägbanan vid ruttsample `sp` (tar hänsyn till backlutningen θ = atan(gradePct/100)).
 * Längstangent längs marken är T = (tx·cosθ, sinθ, tz·cosθ) och sidovektor är R = (rx, 0, rz),
 * vilket ger exakt enhetsnormal N = (−sinθ·tx, cosθ, −sinθ·tz).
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
 * med korrekt beräknad tvärfalls- och längdlutningsnormal (garanterat enhetsvektor, noll NaN).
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
  // Vektor längs tvärsnittet i (R, Y)-planet är (dLat, dY); normal uppåt har komponent (−dY/L·R, +|dLat|/L·Y)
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
    // Exakt enhetsnormal inåt mot körbanan (aldrig nollvektor → garanterat NaN-fri i HDR Bloom/N8AO!)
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

/** Bygg den parallella BK4/HCT-omfarten med mjuk S-in/utfart kring BK2-bron. */
function buildBk4BypassGeometry(route: RouteDefinition): THREE.BufferGeometry {
  const bp = route.bk4Bypass;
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

/** Bygg komplett 3D-ruttmiljö för "Från kaj till kund" (Landsväg 2.0). */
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

  const asphaltMat = opts?.asphaltMat ?? cache.std(0x2a2e35, { roughness: 0.9, metalness: 0.04 });
  const gravelMat = cache.std(0x6e6a62, { roughness: 0.95, metalness: 0.0 });
  const shoulderMat = cache.std(0x43523d, { roughness: 0.96, metalness: 0.0 });
  const ditchMat = cache.std(0x364431, { roughness: 0.97, metalness: 0.0 });
  const lineWhite = cache.std(0xe8edf2, { roughness: 0.58 });
  const railMat = cache.std(0x9aa4ae, { metalness: 0.65, roughness: 0.4, side: THREE.DoubleSide });
  const steelBlue = cache.std(0x284e73, { metalness: 0.58, roughness: 0.4 });
  const steelGirderMat = cache.std(0x22384e, { metalness: 0.62, roughness: 0.42, side: THREE.DoubleSide });
  const jointSteelMat = cache.std(0x4b535c, { metalness: 0.72, roughness: 0.36 });
  const concreteMat = cache.std(0x9ca2a8, { roughness: 0.88 });
  const riverBedMat = cache.std(0x223033, { roughness: 0.98 });
  const waterMat = opts?.waterMat ?? cache.std(0x1f5673, { roughness: 0.16, metalness: 0.28 });
  const bayYellow = cache.std(0xeab308, { roughness: 0.65 });
  const bayGreen = cache.std(0x2e7d32, { roughness: 0.65 });
  const barnRed = cache.std(0x8e2c26, { roughness: 0.82 });
  const roofDark = cache.std(0x2d333b, { roughness: 0.72 });
  const poleMat = cache.std(0x7e8790, { metalness: 0.7, roughness: 0.35 });

  // Egna dynamiska material för nattläge (HDR-armaturer & svenska vägkantsreflexstolpar)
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

  // 1. 3D-profilerade grusvägrenar, sluttande diken och skogsslänter (öppna över älvspannet 1466..1634 m)
  const halfW = route.roadWidth_m / 2;
  const landSpans: [number, number][] = [
    [0, 1466],
    [1634, route.totalLength_m],
  ];
  for (const [s0, s1] of landSpans) {
    for (const side of [-1, 1]) {
      // Grusad vägren (1,2 m)
      const gravel = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * halfW, -0.02, side * (halfW + 1.2), -0.09, s0, s1)),
        gravelMat,
      );
      gravel.receiveShadow = true;
      g.add(gravel);
      // Innerslänt ned i 0,85 m djupt dike
      const innerDitch = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * (halfW + 1.2), -0.09, side * (halfW + 3.4), -0.85, s0, s1)),
        ditchMat,
      );
      innerDitch.receiveShadow = true;
      g.add(innerDitch);
      // Ytterslänt upp mot skogskant och åkermark
      const outerBank = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * (halfW + 3.4), -0.85, side * (halfW + 13.0), -0.18, s0, s1)),
        shoulderMat,
      );
      outerBank.receiveShadow = true;
      g.add(outerBank);
      // Breddning av nordiskt landskap ut mot horisonten (hålls < minsta kurvradie ~154 m)
      const meadowOut = new THREE.Mesh(
        trackGeo(buildSlopedVergeGeometry(route.samples, side * (halfW + 13.0), -0.18, side * (halfW + 88.0), -0.35, s0, s1)),
        shoulderMat,
      );
      meadowOut.receiveShadow = true;
      g.add(meadowOut);
    }
  }
  // Grön markbakgrund bakom ruttstart (s < 0) och bortom slutmålet så chase-kameran aldrig ser tom himmel
  const spStart = route.samples[0];
  if (spStart) {
    const startMeadow = new THREE.Mesh(cache.plane(240, 220), shoulderMat);
    startMeadow.rotation.x = -Math.PI / 2;
    startMeadow.position.set(spStart.x - spStart.tx * 120, spStart.y - 0.36, spStart.z - spStart.tz * 120);
    startMeadow.receiveShadow = true;
    g.add(startMeadow);
    const spBack: RouteSample = {
      ...spStart,
      s: -40,
      x: spStart.x - spStart.tx * 40,
      z: spStart.z - spStart.tz * 40,
      gradePct: 0,
    };
    const startApron = new THREE.Mesh(trackGeo(buildStripGeometry([spBack, spStart], -halfW, halfW, 0.035, -50, 1)), asphaltMat);
    startApron.receiveShadow = true;
    g.add(startApron);
  }
  const spEnd = route.samples[route.samples.length - 1];
  if (spEnd) {
    const endMeadow = new THREE.Mesh(cache.plane(240, 220), shoulderMat);
    endMeadow.rotation.x = -Math.PI / 2;
    endMeadow.position.set(spEnd.x + spEnd.tx * 120, spEnd.y - 0.36, spEnd.z + spEnd.tz * 120);
    endMeadow.receiveShadow = true;
    g.add(endMeadow);
  }

  // Asfalterad 8,6 m landsväg med delat PBR-material och sanna 3D-lutningsnormaler
  const road = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, -halfW, halfW, 0.035)), asphaltMat);
  road.receiveShadow = true;
  g.add(road);

  // 2. Vita heldragna kantlinjer + streckad svensk mittlinje
  for (const edgeLat of [-halfW + 0.32, halfW - 0.32]) {
    const edgeLine = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, edgeLat - 0.08, edgeLat + 0.08, 0.055)), lineWhite);
    g.add(edgeLine);
  }
  {
    const pos: number[] = [];
    const norm: number[] = [];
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
      idx.push(vBase, vBase + 1, vBase + 2, vBase + 1, vBase + 3, vBase + 2);
      vBase += 4;
    }
    const dashGeo = trackGeo(new THREE.BufferGeometry());
    dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    dashGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    dashGeo.setIndex(idx);
    g.add(new THREE.Mesh(dashGeo, lineWhite));
  }

  // 3. W-profil vägräcken i backar (+7 % / −8 %) och broanslutningar
  for (const [s0, s1] of [
    [720, 1360],
    [1450, 1650],
  ] as [number, number][]) {
    for (const sideLat of [-halfW - 0.35, halfW + 0.35]) {
      g.add(new THREE.Mesh(trackGeo(buildRailGeometry(route.samples, sideLat, 0.42, 0.78, s0, s1)), railMat));
    }
  }

  // 4. Parallell BK4/HCT-omfart förbi Älvbron (s ∈ [1360, 1760]) med delad PBR-asfalt
  const bypassMesh = new THREE.Mesh(trackGeo(buildBk4BypassGeometry(route)), asphaltMat);
  bypassMesh.receiveShadow = true;
  g.add(bypassMesh);

  // 5. Älvbron 2.0 (BK2 stålfackverksbro över svensk älv vid s = 1470..1630 m)
  const bridgeMid = routeWorldPoint(route, 1550, 0);
  const riverBed = new THREE.Mesh(cache.plane(56, 175), riverBedMat);
  riverBed.rotation.x = -Math.PI / 2;
  riverBed.position.set(bridgeMid.x, -5.5, bridgeMid.z);
  g.add(riverBed);

  const river = new THREE.Mesh(cache.plane(54, 170), waterMat);
  river.rotation.x = -Math.PI / 2;
  river.position.set(bridgeMid.x, -2.15, bridgeMid.z);
  g.add(river);

  // Längsgående bärande stål-lådbalkar under brobanan (s = 1468..1632)
  for (const girderLat of [-halfW + 0.35, halfW - 0.35]) {
    g.add(new THREE.Mesh(trackGeo(buildRailGeometry(route.samples, girderLat, -0.78, -0.02, 1468, 1632)), steelGirderMat));
  }

  // Två tvärgående stål-dilatationsfogar exakt vid P2:s broskarvar (s = 1470 & 1630 m)
  for (const sJoint of [1470, 1630]) {
    const pt = routeWorldPoint(route, sJoint, 0);
    const joint = new THREE.Mesh(cache.box(0.28, 0.04, route.roadWidth_m + 0.3), jointSteelMat);
    joint.position.set(pt.x, pt.y + 0.042, pt.z);
    joint.rotation.y = pt.heading;
    g.add(joint);
  }

  // Bropelare med fundament ned till y = −5,5 m, stålfackverksportaler, överram och diagonalstag
  const portalPts: { x: number; y: number; z: number; rx: number; rz: number; heading: number }[] = [];
  for (let s = 1480; s <= 1620; s += 20) {
    const pt = routeWorldPoint(route, s, 0);
    const sp = route.samples[Math.min(route.samples.length - 1, Math.round(s / route.step_m))]!;
    portalPts.push({ x: pt.x, y: pt.y, z: pt.z, rx: sp.rx, rz: sp.rz, heading: pt.heading });

    for (const side of [-halfW - 0.45, halfW + 0.45]) {
      const px = pt.x + sp.rx * side;
      const pz = pt.z + sp.rz * side;
      // Vertikal fackverkspelare upp till 4,9 m
      const post = new THREE.Mesh(cache.box(0.32, 4.95, 0.32), steelBlue);
      post.position.set(px, pt.y + 2.47, pz);
      post.castShadow = true;
      g.add(post);
      // Betongpelare hela vägen ned till älvbotten (y = −5,5 m) + brett vattenlinjefundament
      const pierTop = pt.y - 0.4;
      const pierH = Math.max(1.5, pierTop - -5.5);
      const pier = new THREE.Mesh(cache.box(0.95, pierH, 0.95), concreteMat);
      pier.position.set(px, pierTop - pierH / 2, pz);
      g.add(pier);
      const footing = new THREE.Mesh(cache.box(1.65, 1.1, 1.65), concreteMat);
      footing.position.set(px, -2.55, pz);
      g.add(footing);
    }
    // Överliggare (portalbåge) över körbanan (fri höjd 4,9 m)
    const beam = new THREE.Mesh(cache.box(0.35, 0.4, route.roadWidth_m + 1.25), steelBlue);
    beam.position.set(pt.x, pt.y + 4.9, pt.z);
    beam.rotation.y = pt.heading + Math.PI / 2;
    g.add(beam);
  }
  // Längsgående fackverksöverram och kryssdiagonaler mellan intilliggande portaler
  const trussUp = new THREE.Vector3(0, 1, 0);
  const addStrut = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, thickness: number) => {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.2) return;
    const strut = new THREE.Mesh(cache.box(thickness, len, thickness), steelBlue);
    strut.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
    const dir = new THREE.Vector3(dx / len, dy / len, dz / len);
    strut.quaternion.setFromUnitVectors(trussUp, dir);
    g.add(strut);
  };
  for (let i = 0; i < portalPts.length - 1; i++) {
    const a = portalPts[i]!;
    const b = portalPts[i + 1]!;
    for (const side of [-halfW - 0.45, halfW + 0.45]) {
      const ax = a.x + a.rx * side;
      const az = a.z + a.rz * side;
      const bx = b.x + b.rx * side;
      const bz = b.z + b.rz * side;
      // Övre längsgående ramstång
      addStrut(ax, a.y + 4.85, az, bx, b.y + 4.85, bz, 0.24);
      // Två kryssdiagonaler per fack
      addStrut(ax, a.y + 0.35, az, bx, b.y + 4.8, bz, 0.16);
      addStrut(ax, a.y + 4.8, az, bx, b.y + 0.35, bz, 0.16);
    }
  }

  // 6. Stopp 1: Kundgård utan lastkaj (s ≈ 2005 m, höger om vägen)
  {
    const pt = routeWorldPoint(route, 2005, 8.5);
    const yard = new THREE.Group();
    yard.position.set(pt.x, pt.y, pt.z);
    yard.rotation.y = pt.heading;

    const pad = new THREE.Mesh(cache.box(74, 0.08, 16), concreteMat);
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
    g.add(yard);
  }

  // 7. Polisens flygande kontrollplats (s ≈ 2655 m)
  {
    const pt = routeWorldPoint(route, 2655, 6.2);
    const bay = new THREE.Group();
    bay.position.set(pt.x, pt.y, pt.z);
    bay.rotation.y = pt.heading;

    const pad = new THREE.Mesh(cache.box(70, 0.08, 12), concreteMat);
    pad.position.set(0, 0.02, 0);
    pad.receiveShadow = true;
    bay.add(pad);

    const scalePad = new THREE.Mesh(cache.box(20, 0.04, 3.6), bayYellow);
    scalePad.position.set(0, 0.07, 1.4);
    bay.add(scalePad);

    const vanBody = new THREE.Mesh(cache.box(5.6, 2.1, 2.0), cache.std(0xf2f5f9, { roughness: 0.4 }));
    vanBody.position.set(-4, 1.15, -4.0);
    const vanStripe = new THREE.Mesh(cache.box(5.65, 0.45, 2.04), cache.std(0x164a9a, { roughness: 0.35 }));
    vanStripe.position.set(-4, 1.15, -4.0);
    const blueLight = new THREE.Mesh(
      cache.box(0.32, 0.16, 1.2),
      cache.std(0x1d8cf8, { emissive: 0x3b82f6, emissiveIntensity: 2.2, roughness: 0.2 }),
    );
    blueLight.position.set(-4.5, 2.28, -4.0);
    bay.add(vanBody, vanStripe, blueLight);
    g.add(bay);
  }

  // 8. Stopp 2: Logistiknav & Slutleverans (s ≈ route.totalLength_m − 60 m)
  {
    const pt = routeWorldPoint(route, route.totalLength_m - 60, 5.5);
    const hub = new THREE.Group();
    hub.position.set(pt.x, pt.y, pt.z);
    hub.rotation.y = pt.heading;

    const apron = new THREE.Mesh(cache.box(92, 0.08, 22), concreteMat);
    apron.position.set(0, 0.02, 0);
    apron.receiveShadow = true;
    hub.add(apron);

    const goalZone = new THREE.Mesh(cache.box(46, 0.03, 5.0), bayGreen);
    goalZone.position.set(0, 0.07, 2.5);
    hub.add(goalZone);

    const terminal = new THREE.Mesh(cache.box(42, 7.2, 14), cache.std(0xdbe1e8, { roughness: 0.72 }));
    terminal.position.set(0, 3.6, -12);
    terminal.castShadow = true;
    hub.add(terminal);
    const termTrim = new THREE.Mesh(cache.box(42.4, 0.9, 14.4), steelBlue);
    termTrim.position.set(0, 6.9, -12);
    hub.add(termTrim);
    g.add(hub);
  }

  // 9. Svenska vägskyltar längs rutten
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
  addSign(40, halfW + 1.5, '50 · UTFART');
  addSign(410, halfW + 1.5, '40 · TRAFIKPLATS');
  addSign(660, halfW + 1.5, '80 · BK4 74T');
  addSign(760, halfW + 1.5, 'STIGNING +7 %');
  addSign(1070, halfW + 1.5, 'BACKE -8 % · VEB+');
  addSign(1370, halfW + 1.6, 'BK2 BRO / BK4 ->');
  addSign(1465, halfW + 1.5, 'BK2 · LOKAL MAX 24 M');
  addSign(1930, halfW + 1.6, 'STOPP 1 · KUND ->');
  addSign(2560, halfW + 1.6, 'KONTROLLPLATS');
  addSign(route.totalLength_m - 140, halfW + 1.6, 'STOPP 2 · LOGISTIK');

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  // 10. Svenska vägkantsreflexstolpar (InstancedMesh, var 45 m längs båda vägrenar)
  const postCoords: { x: number; y: number; z: number; heading: number }[] = [];
  for (let s = 90; s < route.totalLength_m - 80; s += 45) {
    if (s > 1460 && s < 1640) continue;
    const skipRight = (s > 1355 && s < 1765) || (s > 1950 && s < 2060) || (s > 2600 && s < 2710);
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

  // 11. Vägbelysning vid landmärken (tänds med HDR-bloom vid kväll/natt via setNightMode)
  const lampSites = [
    { s: 55, side: 1 },
    { s: 440, side: 1 },
    { s: 1455, side: -1 },
    { s: 1645, side: -1 },
    { s: 1985, side: -1 },
    { s: 2025, side: -1 },
    { s: 2635, side: -1 },
    { s: 2675, side: -1 },
    { s: route.totalLength_m - 85, side: -1 },
    { s: route.totalLength_m - 40, side: -1 },
  ];
  const lampPoleInst = trackInst(new THREE.InstancedMesh(cache.cyl(0.075, 8.6, 8), poleMat, lampSites.length));
  const lampArmInst = trackInst(new THREE.InstancedMesh(cache.box(0.08, 0.08, 2.2), poleMat, lampSites.length));
  const lampHeadInst = trackInst(new THREE.InstancedMesh(cache.box(0.32, 0.12, 0.55), lampGlowMat, lampSites.length));
  for (let i = 0; i < lampSites.length; i++) {
    const ls = lampSites[i]!;
    const pt = routeWorldPoint(route, ls.s, ls.side * (halfW + 1.55));
    const sp = route.samples[Math.min(route.samples.length - 1, Math.round(ls.s / route.step_m))]!;
    dummy.scale.set(1, 1, 1);
    dummy.rotation.set(0, pt.heading, 0);
    dummy.position.set(pt.x, pt.y + 4.3, pt.z);
    dummy.updateMatrix();
    lampPoleInst.setMatrixAt(i, dummy.matrix);

    // Utliggararm riktad in mot körbanan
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

  // 12. Flerskiktad nordisk gran- och björkskog med färgvariation (InstancedMesh + setColorAt)
  const spruceCoords: { x: number; y: number; z: number; scale: number; hue: number }[] = [];
  const birchCoords: { x: number; y: number; z: number; scale: number; hue: number }[] = [];
  for (let s = 180; s < route.totalLength_m - 110; s += 26) {
    const skipRight = (s > 1340 && s < 1790) || (s > 1925 && s < 2085) || (s > 2575 && s < 2735);
    const skipBoth = s > 1455 && s < 1645;
    if (skipBoth) continue;
    for (const side of [-1, 1]) {
      if (side === 1 && skipRight) continue;
      const hash = (s * 31 + (side > 0 ? 17 : 5)) % 97;
      const lat = side * (halfW + 10.5 + (hash % 14));
      const pt = routeWorldPoint(route, s, lat);
      const scale = 0.85 + (hash % 7) * 0.13;
      if (hash % 4 === 0) {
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

      tint.setRGB(0.11 + t.hue * 0.07, 0.24 + t.hue * 0.1, 0.13 + t.hue * 0.05);
      lowerCrown.setColorAt(i, tint);
      tint.multiplyScalar(1.12);
      upperCrown.setColorAt(i, tint);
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

  // Avaktivera raycast på all ruttgeometri så lastningsklick aldrig störs
  g.traverse((o) => (o.raycast = () => undefined));

  const setNightMode = (isDark: boolean) => {
    lampGlowMat.emissiveIntensity = isDark ? 3.2 : 0.0;
    reflectorMat.emissiveIntensity = isDark ? 1.8 : 0.22;
  };

  return {
    group: g,
    setNightMode,
    dispose: () => {
      for (const inst of ownedInsts) inst.dispose();
      for (const geo of ownedGeos) geo.dispose();
      for (const mat of ownedMats) mat.dispose();
    },
  };
}
