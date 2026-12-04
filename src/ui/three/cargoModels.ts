/**
 * 3D-modeller för kollin (EUR-pallar, IBC-tankar, rullande cylindrar med klossar/stålvagga),
 * elektrisk pallyft samt körbar 3D-motviktstruck / el-pallyft vid lastkajen.
 *
 * Optimerade med cachade sammanslagna geometrier (träpall, IBC-bur, 3-sidiga pall-etiketter)
 * för kraftigt reducerat antal WebGL draw calls utan att ändra utseende eller klickbarhet.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { isCylinderKind, type CargoItem } from '../../cargo/types';
import type { ForkliftKind } from '../../physics/forklift';
import { Cache, mergeStaticMeshes, mesh, noPick, stopColor } from './modelUtils';
import { cartonTexture, palletLabel, woodTexture } from './textures';

/** Pall (lastbärare) med brädor och klossar, längden längs x. Höjd 0,144 m för EUR/FIN/IND. */
function palletBaseGeometry(cache: Cache, len: number, wid: number): THREE.BufferGeometry {
  return cache.get(`pallet${len.toFixed(3)}|${wid.toFixed(3)}`, () => {
    const parts: THREE.BufferGeometry[] = [];
    const add = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(g);
    };
    const bh = 0.022; // brädtjocklek
    const kh = 0.078; // klosshöjd
    // Bottenbrädor (3, längs x)
    for (const z of [-wid / 2 + 0.05, 0, wid / 2 - 0.05]) add(len, bh, 0.1, 0, bh / 2, z);
    // Klossar 3 × 3
    for (const x of [-len / 2 + 0.07, 0, len / 2 - 0.07]) {
      for (const z of [-wid / 2 + 0.05, 0, wid / 2 - 0.05]) add(0.14, kh, 0.1, x, bh + kh / 2, z);
    }
    // Mellanbrädor (3, tvärs)
    for (const x of [-len / 2 + 0.07, 0, len / 2 - 0.07]) add(0.145, bh, wid, x, bh + kh + bh / 2, 0);
    // Däcksbrädor (5, längs x)
    const n = wid > 0.9 ? 7 : 5;
    for (let k = 0; k < n; k++) add(len, bh, wid / n - 0.035, 0, bh * 2 + kh + bh / 2, -wid / 2 + (wid / n) * (k + 0.5));
    const merged = mergeGeometries(parts)!;
    for (const p of parts) p.dispose();
    return merged;
  });
}

/** Cachad galvaniserad stålbur för 1 000 l IBC-tank (1 draw call i stället för 20). */
function ibcCageGeometry(cache: Cache, gl: number, gw: number, tankH: number, baseH: number): THREE.BufferGeometry {
  return cache.get(`ibcCage|${gl.toFixed(3)}|${gw.toFixed(3)}|${tankH.toFixed(3)}|${baseH.toFixed(3)}`, () => {
    const parts: THREE.BufferGeometry[] = [];
    const add = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, y, z);
      parts.push(g);
    };
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        add(0.022, tankH, 0.022, sx * (gl / 2 - 0.011), baseH + tankH / 2, sz * (gw / 2 - 0.011));
      }
    }
    for (const fy of [0.16, 0.5, 0.84, 0.99]) {
      const y = baseH + tankH * fy;
      for (const sz of [-1, 1]) add(gl, 0.018, 0.018, 0, y, sz * (gw / 2 - 0.009));
      for (const sx of [-1, 1]) add(0.018, 0.018, gw, sx * (gl / 2 - 0.009), y, 0);
    }
    const merged = mergeGeometries(parts)!;
    for (const p of parts) p.dispose();
    return merged;
  });
}

/** Cachad dubbel sidetikett för IBC-tank (1 draw call i stället för 2). */
function ibcLabelsGeometry(cache: Cache, gw: number, y: number): THREE.BufferGeometry {
  return cache.get(`ibcLbl|${gw.toFixed(3)}|${y.toFixed(3)}`, () => {
    const a = new THREE.PlaneGeometry(0.42, 0.28);
    a.translate(0, y, gw / 2 + 0.005);
    const b = new THREE.PlaneGeometry(0.42, 0.28);
    b.rotateY(Math.PI);
    b.translate(0, y, -(gw / 2 + 0.005));
    const merged = mergeGeometries([a, b])!;
    a.dispose();
    b.dispose();
    return merged;
  });
}

/** Cachad 3-sidig etikettgeometri (topp + båda långsidor) för pallgods (1 draw call i stället för 3). */
function palletLabelsGeometry(
  cache: Cache,
  lw: number,
  lh: number,
  topY: number,
  sideY: number,
  sideZ: number,
): THREE.BufferGeometry {
  return cache.get(
    `palLbl|${lw.toFixed(3)}|${lh.toFixed(3)}|${topY.toFixed(3)}|${sideY.toFixed(3)}|${sideZ.toFixed(3)}`,
    () => {
      const top = new THREE.PlaneGeometry(lw, lh);
      top.rotateX(-Math.PI / 2);
      top.translate(0, topY, 0);

      const s1 = new THREE.PlaneGeometry(lw * 0.8, lh * 0.8);
      s1.translate(0, sideY, sideZ);

      const s2 = new THREE.PlaneGeometry(lw * 0.8, lh * 0.8);
      s2.rotateY(Math.PI);
      s2.translate(0, sideY, -sideZ);

      const merged = mergeGeometries([top, s1, s2])!;
      top.dispose();
      s1.dispose();
      s2.dispose();
      return merged;
    },
  );
}

export const PALLET_BASE_H = 0.144;

const goodsTint = (it: CargoItem) => {
  if (it.kind === 'colli' || it.kind === 'custom') return '#9c86c0';
  const t = Math.max(0, Math.min(1, (it.mass - 300) / 900));
  const c = new THREE.Color('#d8bc8a').lerp(new THREE.Color('#9a5a35'), t);
  return `#${c.getHexString()}`;
};

/** Nyckel för kollits utseende (byggs om när den ändras). */
export const palletKey = (it: CargoItem) =>
  `${it.kind}|${it.length}|${it.width}|${it.height}|${Math.round(it.mass)}|${it.stop}|${it.name}|${it.liquidFill ?? ''}|${it.rollAxis ?? ''}|${it.wedgeHeight_mm === null ? 'unk' : (it.wedgeHeight_mm ?? '')}|${it.cradleAngle_deg ?? ''}`;

/**
 * Pall med inplastade kartonger (eller 1 000 l IBC-tank med synlig vätska, eller cylindriskt gods med klossar/vagga) och etiketter.
 * Gruppens origo = fotavtryckets mitt på golvet, längden längs x (gruppen roteras 90° om kollit är roterat).
 * userData.itemId sätts av anroparen; userData.liquidPivot (IBC) och userData.rollPivot (rullande cylinder) animeras i provkörningen.
 */
export function buildPallet(it: CargoItem, cache: Cache): THREE.Group {
  const g = new THREE.Group();
  const isIbc = it.kind === 'IBC' || it.liquidFill != null;
  const isCyl = isCylinderKind(it.kind);
  const len = it.length;
  const wid = it.width;

  // ---- Cylindriskt gods: stående pappersrulle (ROLL_ST) samt liggande pappersrulle (ROLL_LY), stålcoil (COIL), kabeltrumma (DRUM) ----
  if (isCyl) {
    const sc = stopColor(it.stop);
    const lab = cache.m(`label${it.name}|${Math.round(it.mass)}|${it.stop}`, () =>
      new THREE.MeshStandardMaterial({ map: palletLabel(it.name, it.mass, it.stop, sc), roughness: 0.6 }),
    );
    if (it.kind === 'ROLL_ST') {
      const r = Math.min(len, wid) / 2 - 0.015;
      const h = Math.max(0.2, it.height);
      const paperMat = cache.std(0xc89f6d, { roughness: 0.85, metalness: 0.04 });
      const endMat = cache.std(0xdcc197, { roughness: 0.88, metalness: 0.02 });
      const coreMat = cache.std(0x28211b, { roughness: 0.92 });
      const roll = mesh(cache.cyl(r, h, 28), [paperMat, endMat, endMat], 0, h / 2, 0);
      g.add(roll);
      g.add(mesh(cache.cyl(r * 0.16, h + 0.012, 16), coreMat, 0, h / 2, 0, false));
      const bandColor = sc ? new THREE.Color(sc).getHex() : 0x2b6cb0;
      g.add(noPick(mesh(cache.cyl(r + 0.006, 0.07, 28), cache.std(bandColor, { roughness: 0.55 }), 0, h * 0.82, 0, false)));
      const topLab = mesh(cache.plane(0.42, 0.28), lab, 0, h + 0.005, r * 0.45, false);
      topLab.rotation.x = -Math.PI / 2;
      g.add(topLab);
      return g;
    }

    // Liggande cylindriskt gods (ROLL_LY, COIL, DRUM):
    // rollAxis anger CYLINDERAXELNS riktning i grundorienteringen:
    //  - 'v' (standard) = cylinderaxeln tvärs flaket (Z) → rullar framåt/bakåt längs u (X)
    //  - 'u' = cylinderaxeln längs flaket (X) → rullar i sidled längs v (Z)
    const axis = it.rollAxis && it.rollAxis !== 'none' ? it.rollAxis : 'v';
    const rollsAlongX = axis === 'v';
    const R = Math.min(it.cylinderRadius_m ?? it.height / 2, (rollsAlongX ? len : wid) / 2) - 0.01;
    const cylLen = (rollsAlongX ? wid : len) - 0.03;
    const rollPivot = new THREE.Group();
    rollPivot.position.set(0, R, 0);
    g.add(rollPivot);
    g.userData.rollPivot = rollPivot;
    g.userData.rollAxis = axis;

    const cylGroup = new THREE.Group();
    if (rollsAlongX) cylGroup.rotation.x = Math.PI / 2;
    else cylGroup.rotation.z = Math.PI / 2;
    rollPivot.add(cylGroup);

    if (it.kind === 'COIL') {
      const steel = cache.std(0x7c8996, { metalness: 0.82, roughness: 0.28 });
      const steelEdge = cache.std(0x525d68, { metalness: 0.78, roughness: 0.36 });
      const bore = cache.std(0x16191d, { roughness: 0.9 });
      const strap = cache.std(0x21262c, { metalness: 0.7, roughness: 0.4 });
      const mark = cache.std(sc ? new THREE.Color(sc).getHex() : 0xd97706, { roughness: 0.45, metalness: 0.2 });
      cylGroup.add(mesh(cache.cyl(R, cylLen, 32), [steel, steelEdge, steelEdge], 0, 0, 0));
      cylGroup.add(mesh(cache.cyl(R * 0.36, cylLen + 0.014, 20), bore, 0, 0, 0, false));
      for (const dy of [-cylLen * 0.32, 0, cylLen * 0.32]) {
        cylGroup.add(noPick(mesh(cache.cyl(R + 0.008, 0.045, 32), strap, 0, dy, 0, false)));
      }
      for (const s of [-1, 1]) {
        cylGroup.add(noPick(mesh(cache.box(R * 1.85, 0.014, 0.055), mark, 0, s * (cylLen / 2 + 0.008), 0, false)));
      }
    } else if (it.kind === 'DRUM') {
      const woodMat = cache.m('wood', () => new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.88 }));
      const cableMat = cache.std(0x1f252c, { roughness: 0.55, metalness: 0.35 });
      const hubMat = cache.std(0x8a95a2, { metalness: 0.72, roughness: 0.35 });
      const flangeT = Math.min(0.08, cylLen * 0.12);
      const innerLen = Math.max(0.1, cylLen - flangeT * 2);
      cylGroup.add(mesh(cache.cyl(R * 0.74, innerLen, 26), cableMat, 0, 0, 0));
      for (const s of [-1, 1]) {
        cylGroup.add(mesh(cache.cyl(R, flangeT, 28), woodMat, 0, s * (cylLen / 2 - flangeT / 2), 0));
        cylGroup.add(noPick(mesh(cache.cyl(R * 0.18, flangeT + 0.02, 14), hubMat, 0, s * (cylLen / 2 - flangeT / 2), 0, false)));
        cylGroup.add(noPick(mesh(cache.box(R * 1.7, 0.012, 0.06), hubMat, 0, s * (cylLen / 2 + 0.008), 0, false)));
      }
    } else {
      // ROLL_LY: liggande pappersrulle
      const paperMat = cache.std(0xc89f6d, { roughness: 0.84, metalness: 0.04 });
      const endMat = cache.std(0xdcc197, { roughness: 0.88 });
      const coreMat = cache.std(0x28211b, { roughness: 0.92 });
      const mark = cache.std(sc ? new THREE.Color(sc).getHex() : 0x2563eb, { roughness: 0.55 });
      cylGroup.add(mesh(cache.cyl(R, cylLen, 28), [paperMat, endMat, endMat], 0, 0, 0));
      cylGroup.add(mesh(cache.cyl(R * 0.16, cylLen + 0.012, 16), coreMat, 0, 0, 0, false));
      for (const s of [-1, 1]) {
        cylGroup.add(noPick(mesh(cache.box(R * 1.7, 0.012, 0.05), mark, 0, s * (cylLen / 2 + 0.008), 0, false)));
      }
    }

    // Synliga 3D-klossar eller stålvagga under liggande rullande gods (TSFS 2017:25 8 §)
    const cradleDeg = it.cradleAngle_deg ?? 0;
    const wedgeMm = it.wedgeHeight_mm ?? 0;
    if (cradleDeg > 0) {
      const cradleMat = cache.std(0xd49b1a, { metalness: 0.55, roughness: 0.38 });
      const hC = Math.min(R * 0.55, Math.max(0.14, R * (1 - Math.cos((cradleDeg * Math.PI) / 180)) + 0.08));
      const span = Math.min(R * 0.78, R * Math.sin((cradleDeg * Math.PI) / 180) + 0.06);
      const beamLen = cylLen * 0.92;
      for (const s of [-1, 1]) {
        const bx = rollsAlongX ? s * span : 0;
        const bz = rollsAlongX ? 0 : s * span;
        const b = mesh(
          cache.box(rollsAlongX ? 0.12 : beamLen, hC, rollsAlongX ? beamLen : 0.12),
          cradleMat,
          bx,
          hC / 2,
          bz,
          false,
        );
        noPick(b);
        g.add(b);
      }
      for (const s of [-1, 1]) {
        const tie = mesh(
          cache.box(rollsAlongX ? span * 2.15 : 0.09, 0.055, rollsAlongX ? 0.09 : span * 2.15),
          cradleMat,
          rollsAlongX ? 0 : s * (beamLen * 0.42),
          0.028,
          rollsAlongX ? s * (beamLen * 0.42) : 0,
          false,
        );
        noPick(tie);
        g.add(tie);
      }
    } else if (wedgeMm > 0) {
      const hW = Math.max(0.06, Math.min(R * 0.65, wedgeMm / 1000));
      const dxTouch = Math.sqrt(Math.max(0.02, 2 * R * hW - hW * hW));
      const wMat = cache.std(0xe6a825, { roughness: 0.65, metalness: 0.1 });
      const wDepth = Math.min(0.28, hW * 1.45);
      for (const s of [-1, 1]) {
        for (const k of [-0.32, 0.32]) {
          const cx = rollsAlongX ? s * (dxTouch + wDepth * 0.35) : k * cylLen;
          const cz = rollsAlongX ? k * cylLen : s * (dxTouch + wDepth * 0.35);
          const wMesh = mesh(
            cache.box(rollsAlongX ? wDepth : 0.22, hW, rollsAlongX ? 0.22 : wDepth),
            wMat,
            cx,
            hW / 2,
            cz,
            false,
          );
          noPick(wMesh);
          g.add(wMesh);
        }
      }
    }

    const topLab = mesh(cache.plane(0.42, 0.26), lab, 0, R * 2 + 0.012, 0, false);
    topLab.rotation.x = -Math.PI / 2;
    g.add(topLab);
    return g;
  }

  const isPallet = it.kind !== 'colli' && it.kind !== 'custom';
  const baseH = isPallet ? Math.min(PALLET_BASE_H, it.height * 0.4) : 0;
  if (isPallet) {
    const baseMat = isIbc
      ? cache.std(0x5d6773, { metalness: 0.55, roughness: 0.45 })
      : cache.m('wood', () => new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.9 }));
    const base = mesh(palletBaseGeometry(cache, len, wid), baseMat);
    g.add(base);
  }
  const gh = Math.max(0.05, it.height - baseH);
  const gl = len - (isPallet ? 0.03 : 0.01);
  const gw = wid - (isPallet ? 0.03 : 0.01);

  if (isIbc) {
    const fill = Math.max(0.08, Math.min(1, it.liquidFill ?? 0.6));
    const tankL = gl - 0.04;
    const tankW = gw - 0.04;
    const tankH = gh - 0.02;
    // Blå vätskemassa inuti IBC-tanken – roteras i realtid av slosh.ts under provkörningen
    const liqH = Math.max(0.05, tankH * fill);
    const liquidPivot = new THREE.Group();
    liquidPivot.position.set(0, baseH + liqH * 0.5, 0);
    const liqMat = cache.std(0x2d8cf0, { transparent: true, opacity: 0.82, roughness: 0.12, metalness: 0.05 });
    const liqMesh = mesh(cache.box(tankL - 0.05, liqH, tankW - 0.05), liqMat, 0, 0, 0, false);
    noPick(liqMesh);
    liquidPivot.add(liqMesh);
    g.add(liquidPivot);
    g.userData.liquidPivot = liquidPivot;

    // Halvtransparent mjölkvit HDPE-behållare (klickbar)
    const hdpe = cache.std(0xe8eef5, { transparent: true, opacity: 0.36, roughness: 0.28, metalness: 0.05, depthWrite: false });
    g.add(mesh(cache.box(tankL, tankH, tankW), hdpe, 0, baseH + tankH / 2, 0));

    // Galvaniserad stålbur runt IBC-tanken (1 sammanslagen cachad geometri i stället för 20 meshar)
    const cage = cache.std(0x9aa4b0, { metalness: 0.72, roughness: 0.34 });
    g.add(mesh(ibcCageGeometry(cache, gl, gw, tankH, baseH), cage, 0, 0, 0, false));

    // Skruvlock ovanpå + dubbelsidig etikett i 1 draw call
    g.add(mesh(cache.cyl(0.085, 0.045, 14), cache.std(0xc8372d, { roughness: 0.45 }), 0, baseH + tankH + 0.02, 0, false));
    const lab = cache.m(`label${it.name}|${Math.round(it.mass)}|${it.stop}|${Math.round(fill * 100)}`, () =>
      new THREE.MeshStandardMaterial({ map: palletLabel(`${it.name} (${Math.round(fill * 100)}%)`, it.mass, it.stop, stopColor(it.stop)), roughness: 0.55 }),
    );
    g.add(mesh(ibcLabelsGeometry(cache, gw, baseH + tankH * 0.68), lab, 0, 0, 0, false));
    return g;
  }

  // Standard kartonggods: 1 material per kartongkub (1 draw call i stället för 6) med inbyggd kartong- & plastfilmsglans
  const tint = goodsTint(it);
  const wRef = Math.max(gl, gw);
  const hRef = Math.max(gh, 0.6);
  const cartonMat = cache.m(`cartonUni${tint}|${wRef.toFixed(2)}|${hRef.toFixed(2)}`, () =>
    new THREE.MeshStandardMaterial({ map: cartonTexture(wRef, hRef, tint), roughness: 0.68, metalness: 0.03 }),
  );
  const goods = mesh(cache.box(gl, gh, gw), cartonMat, 0, baseH + gh / 2, 0);
  g.add(goods);
  // Plastfilm (glans)
  const wrap = mesh(
    cache.box(gl + 0.012, gh * 0.96, gw + 0.012),
    cache.std(0xffffff, { transparent: true, opacity: 0.1, roughness: 0.08, metalness: 0.1, depthWrite: false }),
    0,
    baseH + gh * 0.49,
    0,
    false,
  );
  noPick(wrap);
  g.add(wrap);
  // Etiketter: ovanpå + båda långsidorna sammanslagna till 1 cachad geometri (1 DC i stället för 3)
  const lab = cache.m(`label${it.name}|${Math.round(it.mass)}|${it.stop}`, () =>
    new THREE.MeshStandardMaterial({ map: palletLabel(it.name, it.mass, it.stop, stopColor(it.stop)), roughness: 0.6 }),
  );
  const lw = Math.min(0.42, gl * 0.6);
  const lh = lw * (180 / 256);
  const lblGeo = palletLabelsGeometry(cache, lw, lh, baseH + gh + 0.003, baseH + gh * 0.62, gw / 2 + 0.008);
  g.add(mesh(lblGeo, lab, 0, 0, 0, false));
  // Stoppfärg som tejp runt pallens överkant
  const sc = stopColor(it.stop);
  if (sc) {
    const band = mesh(cache.box(gl + 0.016, 0.05, gw + 0.016), cache.std(new THREE.Color(sc).getHex(), { roughness: 0.5 }), 0, baseH + gh - 0.05, 0, false);
    noPick(band);
    g.add(band);
  }
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Pallyft (elektrisk låglyftare) – gafflarna pekar åt −x

export function buildPalletJack(cache: Cache): THREE.Group {
  const g = new THREE.Group();
  const body = cache.std(0x2f6fb0, { roughness: 0.45, metalness: 0.2 });
  const steel = cache.std(0x30363d, { metalness: 0.6, roughness: 0.4 });
  const forkLen = 1.15;
  for (const z of [-0.2, 0.2]) g.add(mesh(cache.box(forkLen, 0.07, 0.16), steel, -forkLen / 2, 0.06, z));
  g.add(mesh(cache.box(0.55, 0.75, 0.72), body, 0.3, 0.45, 0));
  g.add(mesh(cache.box(0.6, 0.06, 0.76), steel, 0.3, 0.84, 0));
  const tiller = mesh(cache.cyl(0.03, 1.0, 10), steel, 0.75, 1.05, 0);
  tiller.rotation.z = -0.45;
  g.add(tiller);
  g.add(mesh(cache.box(0.12, 0.08, 0.42), cache.std(0x111111), 0.98, 1.5, 0));
  g.add(mesh(cache.box(0.08, 0.06, 0.08), cache.std(0xffa020, { emissive: 0xff8800, emissiveIntensity: 1.2 }), 0.25, 0.9, 0.25, false));
  noPick(g);
  mergeStaticMeshes(g, cache);
  return g;
}

// ---------------------------------------------------------------------------------------------------------------
// Körbar 3D-motviktstruck & el-pallyft vid lastkajen (Truckläge [Y])

export interface DrivableForkliftModel {
  rig: THREE.Group;
  /** Lutar framåt vid överlast / hård inbromsning med högt lyft last */
  pitchGroup: THREE.Group;
  /** Gaffelvagn som lyfts vertikalt (forkHeight_m) */
  forkCarriage: THREE.Group;
  /** Ankarpunkt där buret 3D-kolli hängs medan trucken kör */
  carriedAnchor: THREE.Group;
  frontWheels: THREE.Object3D[];
  rearSteerPivots: THREE.Group[];
  rearWheels: THREE.Object3D[];
  beaconMat: THREE.MeshStandardMaterial;
  headlights: THREE.PointLight[];
}

export function buildDrivableForklift(kind: ForkliftKind, cache: Cache): DrivableForkliftModel {
  const rig = new THREE.Group();
  const pitchGroup = new THREE.Group();
  rig.add(pitchGroup);
  const forkCarriage = new THREE.Group();
  const carriedAnchor = new THREE.Group();
  const frontWheels: THREE.Object3D[] = [];
  const rearSteerPivots: THREE.Group[] = [];
  const rearWheels: THREE.Object3D[] = [];

  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xffaa00,
    emissive: 0xff9800,
    emissiveIntensity: 2.0,
    roughness: 0.2,
    toneMapped: false,
  });
  const headlights: THREE.PointLight[] = [];

  if (kind === 'pallet_jack') {
    const body = cache.std(0x2563eb, { roughness: 0.4, metalness: 0.25 });
    const dark = cache.std(0x1f242c, { roughness: 0.72, metalness: 0.35 });
    const steel = cache.std(0x5d6773, { metalness: 0.7, roughness: 0.35 });
    pitchGroup.add(mesh(cache.box(0.62, 0.76, 0.76), body, 0.32, 0.46, 0));
    pitchGroup.add(mesh(cache.box(0.66, 0.06, 0.8), dark, 0.32, 0.86, 0));
    pitchGroup.add(mesh(cache.cyl(0.06, 0.12, 12), beaconMat, 0.28, 0.94, 0.28, false));
    const steerPivot = new THREE.Group();
    steerPivot.position.set(0.46, 0.14, 0);
    const dwGeo = cache.get('flPjDw', () => new THREE.CylinderGeometry(0.14, 0.14, 0.1, 14).rotateX(Math.PI / 2));
    const dw = mesh(dwGeo, dark, 0, 0, 0, false);
    steerPivot.add(dw);
    const tiller = mesh(cache.cyl(0.028, 1.05, 10), steel, 0.26, 0.88, 0, false);
    tiller.rotation.z = -0.35;
    steerPivot.add(tiller);
    steerPivot.add(mesh(cache.box(0.1, 0.08, 0.44), dark, 0.45, 1.36, 0, false));
    pitchGroup.add(steerPivot);
    rearSteerPivots.push(steerPivot);
    rearWheels.push(dw);
    const fwGeo = cache.get('flPjFw', () => new THREE.CylinderGeometry(0.055, 0.055, 0.08, 12).rotateX(Math.PI / 2));
    for (const wz of [-0.22, 0.22]) {
      const fw = mesh(fwGeo, dark, -0.85, 0.055, wz, false);
      pitchGroup.add(fw);
      frontWheels.push(fw);
    }
    for (const fz of [-0.22, 0.22]) {
      forkCarriage.add(mesh(cache.box(1.15, 0.065, 0.16), steel, -0.62, 0.085, fz));
    }
    carriedAnchor.position.set(-0.62, 0.12, 0);
    forkCarriage.add(carriedAnchor);
    pitchGroup.add(forkCarriage);
    noPick(rig);
    mergeStaticMeshes(forkCarriage, cache, new Set([carriedAnchor]));
    return { rig, pitchGroup, forkCarriage, carriedAnchor, frontWheels, rearSteerPivots, rearWheels, beaconMat, headlights };
  }

  // Motviktstruck 3,0 t (gul/svart med duplexmast, skyddsbur, bakhjulsstyrning och LED-arbetsljus)
  const yellow = cache.std(0xeda718, { metalness: 0.26, roughness: 0.38 });
  const dark = cache.std(0x1d2228, { metalness: 0.35, roughness: 0.72 });
  const steel = cache.std(0x5e6873, { metalness: 0.74, roughness: 0.36 });
  const red = cache.std(0xc8372d, { roughness: 0.45 });
  pitchGroup.add(mesh(cache.box(2.15, 0.68, 1.18), yellow, 0.15, 0.56, 0));
  pitchGroup.add(mesh(cache.box(0.58, 0.92, 1.16), dark, 1.06, 0.68, 0));
  pitchGroup.add(mesh(cache.box(0.14, 0.16, 0.22), red, 1.37, 0.52, 0, false));
  pitchGroup.add(mesh(cache.box(0.54, 0.56, 0.48), dark, 0.28, 1.14, 0, false));
  const col = mesh(cache.cyl(0.035, 0.65, 10), dark, -0.35, 1.24, 0.05, false);
  col.rotation.z = -0.32;
  pitchGroup.add(col);
  const steerWheelMesh = mesh(cache.cyl(0.17, 0.035, 16), dark, -0.22, 1.52, 0.05, false);
  steerWheelMesh.rotation.z = 0.42;
  pitchGroup.add(steerWheelMesh);
  for (const px of [-0.56, 0.84]) {
    for (const pz of [-0.5, 0.5]) {
      pitchGroup.add(mesh(cache.box(0.065, 1.28, 0.065), dark, px, 1.54, pz, false));
    }
  }
  pitchGroup.add(mesh(cache.box(1.52, 0.075, 1.12), dark, 0.14, 2.18, 0, false));
  pitchGroup.add(mesh(cache.cyl(0.085, 0.17, 14), beaconMat, 0.46, 2.31, 0, false));
  const lampMat = cache.std(0xf8fafc, { emissive: 0xfff5d6, emissiveIntensity: 1.8 });
  for (const lz of [-0.42, 0.42]) {
    pitchGroup.add(mesh(cache.box(0.08, 0.09, 0.12), lampMat, -0.58, 2.08, lz, false));
  }
  const hl = new THREE.PointLight(0xfff4d6, 0, 14, 1.6);
  hl.position.set(-0.9, 2.0, 0);
  pitchGroup.add(hl);
  headlights.push(hl);

  for (const pz of [-0.36, 0.36]) {
    pitchGroup.add(mesh(cache.box(0.11, 2.48, 0.095), steel, -0.98, 1.4, pz));
  }
  pitchGroup.add(mesh(cache.box(0.07, 0.12, 0.82), steel, -0.98, 2.58, 0, false));
  pitchGroup.add(mesh(cache.cyl(0.05, 2.25, 12), cache.std(0x9aa4b0, { metalness: 0.88, roughness: 0.2 }), -0.95, 1.28, 0, false));

  forkCarriage.add(mesh(cache.box(0.08, 0.62, 1.04), dark, -1.06, 0.42, 0));
  for (const pz of [-0.28, 0.28]) {
    forkCarriage.add(mesh(cache.box(1.18, 0.05, 0.12), steel, -1.66, 0.08, pz));
    forkCarriage.add(mesh(cache.box(0.05, 0.48, 0.12), steel, -1.1, 0.32, pz, false));
  }
  carriedAnchor.position.set(-1.66, 0.11, 0);
  forkCarriage.add(carriedAnchor);
  pitchGroup.add(forkCarriage);

  const frontGeo = cache.get('flFrontWheel', () => new THREE.CylinderGeometry(0.32, 0.32, 0.22, 18).rotateX(Math.PI / 2));
  const rearGeo = cache.get('flRearWheel', () => new THREE.CylinderGeometry(0.25, 0.25, 0.18, 16).rotateX(Math.PI / 2));
  const rimMat = cache.std(0xdbe2ea, { metalness: 0.6, roughness: 0.35 });
  const rimF = cache.get('flRimF', () => new THREE.CylinderGeometry(0.15, 0.15, 0.23, 12).rotateX(Math.PI / 2));
  const rimR = cache.get('flRimR', () => new THREE.CylinderGeometry(0.12, 0.12, 0.19, 12).rotateX(Math.PI / 2));
  for (const wz of [-0.58, 0.58]) {
    const fw = new THREE.Group();
    fw.position.set(-0.72, 0.32, wz);
    fw.add(mesh(frontGeo, dark, 0, 0, 0, false), mesh(rimF, rimMat, 0, 0, 0, false));
    pitchGroup.add(fw);
    frontWheels.push(fw);

    const sp = new THREE.Group();
    sp.position.set(0.98, 0.25, wz * 0.92);
    const rw = new THREE.Group();
    rw.add(mesh(rearGeo, dark, 0, 0, 0, false), mesh(rimR, rimMat, 0, 0, 0, false));
    sp.add(rw);
    pitchGroup.add(sp);
    rearSteerPivots.push(sp);
    rearWheels.push(rw);
  }

  noPick(rig);
  mergeStaticMeshes(pitchGroup, cache, new Set<THREE.Object3D>([forkCarriage, ...frontWheels, ...rearSteerPivots]));
  mergeStaticMeshes(forkCarriage, cache, new Set<THREE.Object3D>([carriedAnchor]));
  return { rig, pitchGroup, forkCarriage, carriedAnchor, frontWheels, rearSteerPivots, rearWheels, beaconMat, headlights };
}
