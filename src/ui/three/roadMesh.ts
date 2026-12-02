/**
 * 3D-vägkorridor för "Från kaj till kund" (~3,4 km svensk landsväg, älvbro, BK4-omfart,
 * Stopp 1 kundgård, Polisens flygande kontrollplats och Stopp 2 logistiknav).
 *
 * Prestanda: hela vägbanan, vägmarkeringar, vägräcken och 160+ nordiska granar byggs som
 * sammanslagna BufferGeometries / InstancedMesh (< 30 draw calls totalt).
 */
import * as THREE from 'three';
import { routeWorldPoint, SWEDISH_ROUTE, type RouteDefinition, type RouteSample } from '../../game/route';
import type { Cache } from './models';
import { plateTexture } from './textures';

export interface RouteWorld {
  group: THREE.Group;
  dispose: () => void;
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
    positions.push(lx, y, lz, rx, y, rz);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(0, sp.s * 0.1, 1, sp.s * 0.1);
    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      // Moturs sedd uppifrån (+Y)
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/** Bygg ett vertikalt vägräcke längs en sidoförskjutning för ett s-intervall (enkel lindning – materialet har DoubleSide). */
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
    const y = sp.y + 0.04;
    positions.push(sp.x + sp.rx * l0, y, sp.z + sp.rz * l0, sp.x + sp.rx * l1, y, sp.z + sp.rz * l1);
    normals.push(0, 1, 0, 0, 1, 0);
    if (i > 0) {
      const a = (i - 1) * 2;
      const b = a + 1;
      const c = i * 2;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(indices);
  return geo;
}

/** Bygg komplett 3D-ruttmiljö för "Från kaj till kund". */
export function buildRouteWorld(cache: Cache, route: RouteDefinition = SWEDISH_ROUTE): RouteWorld {
  const g = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(geo: T): T => {
    ownedGeos.push(geo);
    return geo;
  };

  const asphaltMat = cache.std(0x2a2e35, { roughness: 0.9, metalness: 0.04 });
  const shoulderMat = cache.std(0x4a5248, { roughness: 0.96, metalness: 0.0 });
  const lineWhite = cache.std(0xe8edf2, { roughness: 0.6 });
  const railMat = cache.std(0x9aa4ae, { metalness: 0.65, roughness: 0.4, side: THREE.DoubleSide });
  const steelBlue = cache.std(0x284e73, { metalness: 0.55, roughness: 0.42 });
  const concreteMat = cache.std(0x9ca2a8, { roughness: 0.88 });
  const waterMat = cache.std(0x1f5673, { roughness: 0.2, metalness: 0.25 });
  const bayYellow = cache.std(0xeab308, { roughness: 0.65 });
  const bayGreen = cache.std(0x2e7d32, { roughness: 0.65 });
  const barnRed = cache.std(0x8e2c26, { roughness: 0.82 });
  const roofDark = cache.std(0x2d333b, { roughness: 0.72 });
  const poleMat = cache.std(0x7e8790, { metalness: 0.7, roughness: 0.35 });

  // 1. Gräs-/grusbankar under hela 3,4 km-korridoren + asfalterad 8,6 m vägbana
  const halfW = route.roadWidth_m / 2;
  const verge = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, -halfW - 9.0, halfW + 9.0, -0.08)), shoulderMat);
  verge.receiveShadow = true;
  g.add(verge);

  const road = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, -halfW, halfW, 0.02)), asphaltMat);
  road.receiveShadow = true;
  g.add(road);

  // 2. Vita heldragna kantlinjer + streckad svensk mittlinje
  for (const edgeLat of [-halfW + 0.32, halfW - 0.32]) {
    const edgeLine = new THREE.Mesh(trackGeo(buildStripGeometry(route.samples, edgeLat - 0.08, edgeLat + 0.08, 0.045)), lineWhite);
    g.add(edgeLine);
  }
  // Streckad mittlinje (10 m segment, 10 m lucka) som sammanslagen geometri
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
      pos.push(
        a.x - a.rx * hw, a.y + 0.045, a.z - a.rz * hw,
        a.x + a.rx * hw, a.y + 0.045, a.z + a.rz * hw,
        b.x - b.rx * hw, b.y + 0.045, b.z - b.rz * hw,
        b.x + b.rx * hw, b.y + 0.045, b.z + b.rz * hw,
      );
      norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
      idx.push(vBase, vBase + 2, vBase + 1, vBase + 1, vBase + 2, vBase + 3);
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

  // 4. Parallell BK4/HCT-omfart förbi Älvbron (s ∈ [1360, 1760])
  const bypassMesh = new THREE.Mesh(trackGeo(buildBk4BypassGeometry(route)), asphaltMat);
  bypassMesh.receiveShadow = true;
  g.add(bypassMesh);

  // 5. Älvbron (BK2 stålfackverksbro över svensk älv vid s = 1470..1630 m)
  const bridgeMid = routeWorldPoint(route, 1550, 0);
  const river = new THREE.Mesh(cache.plane(46, 140), waterMat);
  river.rotation.x = -Math.PI / 2;
  river.position.set(bridgeMid.x, -2.0, bridgeMid.z);
  g.add(river);

  // Stålbalkar & bropelare längs BK2-bron
  for (let s = 1480; s <= 1620; s += 20) {
    const pt = routeWorldPoint(route, s, 0);
    const sp = route.samples[Math.min(route.samples.length - 1, Math.round(s / route.step_m))]!;
    for (const side of [-halfW - 0.45, halfW + 0.45]) {
      const post = new THREE.Mesh(cache.box(0.32, 3.6, 0.32), steelBlue);
      post.position.set(pt.x + sp.rx * side, pt.y + 1.8, pt.z + sp.rz * side);
      g.add(post);
      // Bropelare ned i vattnet
      const pier = new THREE.Mesh(cache.box(0.9, 4.5, 0.9), concreteMat);
      pier.position.set(pt.x + sp.rx * side, pt.y - 2.3, pt.z + sp.rz * side);
      g.add(pier);
    }
    // Överliggare (portalbåge) över körbanan (fri höjd 4,9 m)
    const beam = new THREE.Mesh(cache.box(0.35, 0.4, route.roadWidth_m + 1.2), steelBlue);
    beam.position.set(pt.x, pt.y + 4.9, pt.z);
    beam.rotation.y = pt.heading + Math.PI / 2;
    g.add(beam);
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

    // Gul markerad lossningsficka för upp till 34,5 m ekipage
    const strip = new THREE.Mesh(cache.box(44, 0.03, 4.2), bayYellow);
    strip.position.set(0, 0.07, 1.8);
    yard.add(strip);

    // Faluröd kundlada / lagerhall utan lastkaj (marklossning med pallyft)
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

    // Vågplatta i kontrollfickan
    const scalePad = new THREE.Mesh(cache.box(20, 0.04, 3.6), bayYellow);
    scalePad.position.set(0, 0.07, 1.4);
    bay.add(scalePad);

    // Polisbuss (blå/vit/gul) med blå saftblandare vid sidan av vågen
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

  // 9. Svenska vägskyltar längs rutten (tydlig text på skylttavlor)
  const addSign = (s: number, lat: number, text: string) => {
    const pt = routeWorldPoint(route, s, lat);
    const sg = new THREE.Group();
    sg.position.set(pt.x, pt.y, pt.z);
    sg.rotation.y = pt.heading;
    const pole = new THREE.Mesh(cache.cyl(0.055, 3.8, 8), poleMat);
    pole.position.set(0, 1.9, 0);
    const mat = cache.m(`routeSign|${text}`, () => new THREE.MeshStandardMaterial({ map: plateTexture(text), roughness: 0.4 }));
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
  addSign(1465, halfW + 1.5, 'BK2 · MAX 24 M');
  addSign(1930, halfW + 1.6, 'STOPP 1 · KUND ->');
  addSign(2560, halfW + 1.6, 'KONTROLLPLATS');
  addSign(route.totalLength_m - 140, halfW + 1.6, 'STOPP 2 · LOGISTIK');

  // 10. Instansierade nordiska granar längs båda sidor av landsvägen (2 draw calls för 160 träd!)
  const treeCoords: { x: number; y: number; z: number; scale: number }[] = [];
  for (let s = 220; s < route.totalLength_m - 120; s += 38) {
    // Håll fritt runt bro, BK4-omfart, Stopp 1 och Kontrollplats
    const skipRight = (s > 1340 && s < 1790) || (s > 1930 && s < 2080) || (s > 2580 && s < 2730);
    const skipBoth = s > 1455 && s < 1645;
    if (skipBoth) continue;
    for (const side of [-1, 1]) {
      if (side === 1 && skipRight) continue;
      const lat = side * (halfW + 11.5 + ((s * 13) % 9));
      const pt = routeWorldPoint(route, s, lat);
      treeCoords.push({ x: pt.x, y: pt.y, z: pt.z, scale: 0.9 + ((s * 7) % 5) * 0.14 });
    }
  }
  const trunkMat = cache.std(0x4b3525, { roughness: 0.94 });
  const crownMat = cache.std(0x23442a, { roughness: 0.9 });
  const trunkInst = new THREE.InstancedMesh(cache.cyl(0.2, 2.8, 6), trunkMat, treeCoords.length);
  const crownInst = new THREE.InstancedMesh(cache.cone(2.1, 6.8, 7), crownMat, treeCoords.length);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < treeCoords.length; i++) {
    const t = treeCoords[i]!;
    dummy.position.set(t.x, t.y + 1.4 * t.scale, t.z);
    dummy.scale.set(t.scale, t.scale, t.scale);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(t.x, t.y + 5.2 * t.scale, t.z);
    dummy.updateMatrix();
    crownInst.setMatrixAt(i, dummy.matrix);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  crownInst.instanceMatrix.needsUpdate = true;
  g.add(trunkInst, crownInst);

  // Avaktivera raycast på all ruttgeometri så lastningsklick aldrig störs
  g.traverse((o) => (o.raycast = () => undefined));

  return {
    group: g,
    dispose: () => {
      for (const geo of ownedGeos) geo.dispose();
    },
  };
}
