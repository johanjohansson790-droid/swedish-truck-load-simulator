/**
 * Gemensamma 3D-hjälpare för fordons-, släp-, gods- och terminalmodeller:
 *  - Cache för delade geometrier, material och Canvas-texturer
 *  - Statisk geometrisammanslagning (mergeStaticMeshes) som kapar draw calls utan visuell skillnad
 *  - Hjulgeometri (däck, cachad fälg + 10 bultar i 1 geometri, ventilerad bromsskiva och nav)
 *  - Fordonsgeometriberäkning (truckGeometry) direkt ur VehicleProfile
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEFAULT_FLOOR_HEIGHT_M } from '../../cargo/scenario';
import { parseTyreSize } from '../../physics/tyres';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import type { VehicleProfile } from '../../vehicles/types';
import { tyreTreadTexture } from './textures';

export const STOP_COLORS = ['#58a6ff', '#3fb950', '#d29922', '#a371f7', '#f778ba', '#79c0ff'];
export const stopColor = (stop: number | null) => (stop === null ? null : STOP_COLORS[(stop - 1) % STOP_COLORS.length]!);

/** Resurscache: geometrier, material och texturer återanvänds mellan omritningar. */
export class Cache {
  geo = new Map<string, THREE.BufferGeometry>();
  mat = new Map<string, THREE.Material>();
  tex = new Map<string, THREE.Texture>();
  get<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
    let g = this.geo.get(key) as T | undefined;
    if (!g) this.geo.set(key, (g = make()));
    return g;
  }
  box(w: number, h: number, d: number) {
    return this.get(`b${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`, () => new THREE.BoxGeometry(w, h, d));
  }
  edges(w: number, h: number, d: number) {
    return this.get(`e${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`, () => new THREE.EdgesGeometry(this.box(w, h, d)));
  }
  plane(w: number, h: number) {
    return this.get(`p${w.toFixed(3)}|${h.toFixed(3)}`, () => new THREE.PlaneGeometry(w, h));
  }
  cyl(r: number, h: number, seg = 24) {
    return this.get(`c${r.toFixed(3)}|${h.toFixed(3)}|${seg}`, () => new THREE.CylinderGeometry(r, r, h, seg));
  }
  cone(r: number, h: number, seg = 12) {
    return this.get(`co${r.toFixed(3)}|${h.toFixed(3)}|${seg}`, () => new THREE.ConeGeometry(r, h, seg));
  }
  sphere(r: number) {
    return this.get(`s${r}`, () => new THREE.SphereGeometry(r, 20, 14));
  }
  ring(r0: number, r1: number) {
    return this.get(`r${r0}|${r1}`, () => new THREE.RingGeometry(r0, r1, 32));
  }
  m<T extends THREE.Material>(key: string, make: () => T): T {
    let m = this.mat.get(key) as T | undefined;
    if (!m) this.mat.set(key, (m = make()));
    return m;
  }
  std(color: number, o: Partial<THREE.MeshStandardMaterialParameters> = {}) {
    return this.m(`s${color}|${JSON.stringify(o)}`, () => new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...o }));
  }
  basic(color: number | string, o: Partial<THREE.MeshBasicMaterialParameters> = {}) {
    return this.m(`b${color}|${JSON.stringify(o)}`, () => new THREE.MeshBasicMaterial({ color, ...o }));
  }
  line(color: number, o: Partial<THREE.LineBasicMaterialParameters> = {}) {
    return this.m(`l${color}|${JSON.stringify(o)}`, () => new THREE.LineBasicMaterial({ color, ...o }));
  }
  texture(key: string, make: () => THREE.Texture) {
    let t = this.tex.get(key);
    if (!t) this.tex.set(key, (t = make()));
    return t;
  }
  hasGeo(g: THREE.BufferGeometry): boolean {
    for (const v of this.geo.values()) if (v === g) return true;
    return false;
  }
  dispose() {
    this.geo.forEach((g) => g.dispose());
    const ownedTex = new Set<THREE.Texture>(this.tex.values());
    const matTex = new Set<THREE.Texture>();
    this.mat.forEach((m) => {
      const mm = m as unknown as Record<string, unknown>;
      for (const k of ['map', 'emissiveMap', 'roughnessMap', 'bumpMap', 'normalMap', 'alphaMap']) {
        const tx = mm[k];
        if (tx instanceof THREE.Texture && !ownedTex.has(tx)) matTex.add(tx);
      }
      m.dispose();
    });
    ownedTex.forEach((t) => t.dispose());
    matTex.forEach((t) => t.dispose());
    this.geo.clear();
    this.mat.clear();
    this.tex.clear();
  }
}

export function mesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material | THREE.Material[],
  x = 0,
  y = 0,
  z = 0,
  shadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = shadow;
  return m;
}

const NOOP_RAYCAST = () => undefined;

export const noPick = <T extends THREE.Object3D>(o: T): T => {
  o.traverse((c) => (c.raycast = NOOP_RAYCAST));
  return o;
};

/**
 * Slår ihop statiska barn-meshar med identiskt material, skuggflaggor, lager, raycast-status
 * och geometriattribut under `root` för att kapa WebGL draw calls utan att ändra utseende eller interaktion.
 *
 * Alla objekt i `skip` (samt deras underträd) lämnas helt orörda.
 * Nya sammanslagna geometrier läggs inte i `cache` så `dispose*Model` frigör dem automatiskt.
 */
export function mergeStaticMeshes(
  root: THREE.Object3D,
  cache: Cache,
  skip?: ReadonlySet<THREE.Object3D>,
): void {
  root.updateMatrixWorld(true);
  const rootInv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const relMat = new THREE.Matrix4();

  interface Bucket {
    material: THREE.Material;
    castShadow: boolean;
    receiveShadow: boolean;
    renderOrder: number;
    layersMask: number;
    isNoPick: boolean;
    meshes: THREE.Mesh[];
  }

  const buckets = new Map<string, Bucket>();

  const collect = (node: THREE.Object3D) => {
    if (skip?.has(node)) return;
    if (!node.visible) return;
    if ((node as THREE.InstancedMesh).isInstancedMesh) return;

    const m = node as THREE.Mesh;
    if (m.isMesh && m.geometry && !Array.isArray(m.material) && m.children.length === 0) {
      const attrs = Object.keys(m.geometry.attributes).sort().join(',');
      if (attrs.includes('position')) {
        const isNoPick = m.raycast !== THREE.Mesh.prototype.raycast;
        const key = `${m.material.uuid}|${m.castShadow ? 1 : 0}|${m.receiveShadow ? 1 : 0}|${m.renderOrder}|${m.layers.mask}|${isNoPick ? 1 : 0}|${attrs}`;
        let b = buckets.get(key);
        if (!b) {
          b = {
            material: m.material,
            castShadow: m.castShadow,
            receiveShadow: m.receiveShadow,
            renderOrder: m.renderOrder,
            layersMask: m.layers.mask,
            isNoPick,
            meshes: [],
          };
          buckets.set(key, b);
        }
        b.meshes.push(m);
      }
      return;
    }

    for (const child of node.children) {
      collect(child);
    }
  };

  for (const child of root.children) {
    collect(child);
  }

  const touchedParents = new Set<THREE.Object3D>();

  for (const b of buckets.values()) {
    if (b.meshes.length < 2) continue;
    const geos: THREE.BufferGeometry[] = [];
    for (const m of b.meshes) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.clearGroups();
      relMat.multiplyMatrices(rootInv, m.matrixWorld);
      g.applyMatrix4(relMat);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) continue;

    for (const m of b.meshes) {
      if (m.parent && m.parent !== root) touchedParents.add(m.parent);
      m.parent?.remove(m);
      if (!cache.hasGeo(m.geometry)) m.geometry.dispose();
    }

    const out = new THREE.Mesh(merged, b.material);
    out.castShadow = b.castShadow;
    out.receiveShadow = b.receiveShadow;
    out.renderOrder = b.renderOrder;
    out.layers.mask = b.layersMask;
    if (b.isNoPick) out.raycast = NOOP_RAYCAST;
    root.add(out);
  }

  // Rensa ev. helt tomma mellangrupper som inte är skyddade i skip
  for (const p of touchedParents) {
    let cur: THREE.Object3D | null = p;
    while (cur && cur !== root && cur.children.length === 0 && !skip?.has(cur)) {
      const next: THREE.Object3D | null = cur.parent;
      next?.remove(cur);
      cur = next;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Mått

/** Däckdiameter och bredd [m] ur en dimension som "385/55 R22,5". null om den inte kan tolkas. */
export const parseTyre = parseTyreSize;

export interface TruckGeometry {
  /** Lastutrymmets inre mått och läge */
  W: number;
  L: number;
  front: number;
  floorY: number;
  /** Fordonets bakkant (sista axel + bakre överhäng) */
  rearEnd: number;
  /** Främre överhäng (fordonets längd − axelavstånd − bakre överhäng) */
  frontOverhang: number;
  extWidth: number;
  boxTop: number;
  /** Hyttens bakvägg */
  cabBack: number;
  wheels: { id: string; x: number; R: number; width: number; twin: boolean; track: number }[];
}

export interface CutPanel {
  mesh: THREE.Mesh;
  /** Utåtriktad normal; null = tak (genomskärs när kameran är ovanför) */
  normal: THREE.Vector3 | null;
  center: THREE.Vector3;
  solid: THREE.Material;
  ghost: THREE.Material;
}

export function truckGeometry(v: VehicleProfile): TruckGeometry {
  const cs = v.cargoSpace;
  const W = cs.width_mm / 1000;
  const L = cs.length_mm / 1000;
  const front = cs.front_mm / 1000;
  const floorY = cs.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : cs.floorHeight_mm / 1000;
  const realAxles = v.axles.filter((a) => !a.coupling);
  const lastAxle = (realAxles.at(-1)?.position_mm ?? 0) / 1000;
  const rearEnd = v.rearOverhang_mm != null ? lastAxle + v.rearOverhang_mm / 1000 : front + L;
  const len = v.dimensions?.length_mm;
  const isTrailer = v.category === 'full_trailer' || v.category === 'center_axle_trailer' || v.category === 'semi_trailer';
  const frontOverhang = isTrailer ? Math.max(0.6, 2.0 - front) : len ? Math.max(0.9, len / 1000 - rearEnd) : 1.4;
  const extWidth = v.dimensions?.width_mm ? v.dimensions.width_mm / 1000 : W + 0.14;
  const boxTop = v.dimensions?.height_mm ? v.dimensions.height_mm / 1000 : floorY + 2.7;
  const wheels = realAxles.map((a) => {
    const t = parseTyre(a.tyre?.size);
    const twin = a.twinTyres === true;
    return {
      id: a.id,
      x: a.position_mm / 1000,
      R: (t?.diameter ?? 1.0) / 2,
      width: twin ? 2 * (t?.width ?? 0.315) + 0.03 : (t?.width ?? 0.385),
      twin,
      track: (a.trackWidth_mm ?? 2000) / 1000,
    };
  });
  return { W, L, front, floorY, rearEnd, frontOverhang, extWidth, boxTop, cabBack: Math.min(front - 0.3, 1.2), wheels };
}

// ---------------------------------------------------------------------------------------------------------------
// Hjul (däck + cachad fälg med 10 bultar i 1 geometri + nav + bromsskiva)

export function tyreGeometry(cache: Cache, R: number, w: number) {
  return cache.get(`tyre${R.toFixed(3)}|${w.toFixed(3)}`, () => {
    const r0 = R * 0.56;
    const b = Math.min(0.05, w * 0.2);
    const pts = [
      new THREE.Vector2(r0, -w / 2),
      new THREE.Vector2(R - b, -w / 2),
      new THREE.Vector2(R - b * 0.2, -w / 2 + b * 0.5),
      new THREE.Vector2(R, -w / 2 + b),
      new THREE.Vector2(R, w / 2 - b),
      new THREE.Vector2(R - b * 0.2, w / 2 - b * 0.5),
      new THREE.Vector2(R - b, w / 2),
      new THREE.Vector2(r0, w / 2),
    ];
    const g = new THREE.LatheGeometry(pts, 40);
    g.rotateX(Math.PI / 2); // axel längs z
    return g;
  });
}

/** Cachad fälg + 10 hjulmuttrar sammanslagna till en enda färdigroterad geometri (1 draw call i stället för 11). */
function rimWithLugsGeometry(cache: Cache, R: number, w: number, outerRim: boolean): THREE.BufferGeometry {
  return cache.get(`rimLugs|${R.toFixed(3)}|${w.toFixed(3)}|${outerRim ? 1 : 0}`, () => {
    const rimR = R * 0.56;
    const rim = new THREE.CylinderGeometry(rimR, rimR, w * 0.92, 32);
    rim.rotateX(Math.PI / 2);
    if (!outerRim) return rim;

    const parts: THREE.BufferGeometry[] = [rim.toNonIndexed()];
    rim.dispose();
    const faceZ = w * 0.46 + 0.002;
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      const nut = new THREE.CylinderGeometry(0.018, 0.018, 0.05, 6);
      nut.rotateX(Math.PI / 2);
      nut.translate(Math.cos(a) * rimR * 0.62, Math.sin(a) * rimR * 0.62, faceZ + 0.02);
      parts.push(nut.toNonIndexed());
      nut.dispose();
    }
    const merged = mergeGeometries(parts, false)!;
    for (const p of parts) p.dispose();
    return merged;
  });
}

function rotatedCylGeometry(cache: Cache, key: string, r: number, h: number, seg: number): THREE.BufferGeometry {
  return cache.get(key, () => {
    const g = new THREE.CylinderGeometry(r, r, h, seg);
    g.rotateX(Math.PI / 2);
    return g;
  });
}

/** Hjul (däck + fälg med integrerade muttrar + nav + ventilerad bromsskiva) med axeln längs z. */
export function wheel(
  cache: Cache,
  R: number,
  w: number,
  outerRim: boolean,
  matLib?: MaterialLibrary,
  hasBrakeDisc = true,
  brakeDiscMat?: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const tread = cache.texture('tyreTread', tyreTreadTexture);
  const tyreMat =
    matLib?.tyreRubber ??
    cache.m('tyreTreadMat', () =>
      new THREE.MeshStandardMaterial({
        color: 0x1a1a1d,
        metalness: 0.0,
        roughness: 0.88,
        envMapIntensity: 0.4,
        bumpMap: tread,
        bumpScale: 0.015,
      }),
    );
  g.add(mesh(tyreGeometry(cache, R, w), tyreMat));
  const rimR = R * 0.56;
  const aluMat = matLib?.brushedAluminum ?? cache.std(0xc9cdd2, { metalness: 0.85, roughness: 0.28, envMapIntensity: 1.2 });
  g.add(mesh(rimWithLugsGeometry(cache, R, w, outerRim), aluMat));
  if (hasBrakeDisc) {
    const discMat =
      brakeDiscMat ??
      matLib?.brakeDisc ??
      cache.std(0x6e737b, { metalness: 0.84, roughness: 0.34, envMapIntensity: 1.05 });
    const discR = R * 0.41;
    const discGeo = rotatedCylGeometry(cache, `discX|${discR.toFixed(3)}`, discR, 0.036, 28);
    g.add(mesh(discGeo, discMat, 0, 0, -w * 0.28, false));
  }
  if (outerRim) {
    const faceZ = w * 0.46 + 0.002;
    const hubMat = matLib?.chassisSteel ?? cache.std(0x26292e, { metalness: 0.65, roughness: 0.55 });
    const hubGeo = rotatedCylGeometry(cache, `hubX|${(rimR * 0.42).toFixed(3)}`, rimR * 0.42, 0.04, 24);
    g.add(mesh(hubGeo, hubMat, 0, 0, faceZ, false));
    // Ventilhatt (syns när hjulet roterar)
    g.add(mesh(cache.box(0.02, 0.06, 0.02), cache.std(0xe0b030, { metalness: 0.4 }), rimR * 0.85, 0, faceZ + 0.01, false));
  }
  return g;
}
