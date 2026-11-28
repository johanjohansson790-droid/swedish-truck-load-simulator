/**
 * 3D-scenen (three.js) – spelets enda vy. Samma data och samma fysik som resten av appen: kollin dras på en
 * plan i flakhöjd, förhandsvisas via onPreview (HUD räknar om live) och bekräftas via onCommit/onUnload.
 * Scenen räknar aldrig själv fram axeltryck; allt den visar kommer från analysen.
 *
 * Koordinater: three X = fordonets x (bakåt från framaxeln, m), three Y = höjd (m), three Z = v − B/2
 * (positiv mot höger sida, där lastkajen står). Fordonets y (positiv åt vänster) blir −Z.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Analysis } from '../../analysis';
import { capacityProfile, type CapacityResult } from '../../capacity';
import { canPlace, clampToSpace, snapCm } from '../../cargo/collision';
import { cargoSpaceOf, DEFAULT_FLOOR_HEIGHT_M, type RoadClass } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor } from '../components/format';
import { hudItems, t1, t2 } from '../components/limits';

export interface Scene3DProps {
  vehicle: VehicleProfile;
  items: CargoItem[];
  selectedId: string | null;
  analysis: Analysis;
  roadClass: RoadClass;
  lifted: string[];
  /** Lastbilen kör iväg (uppdrag klart) */
  departing: boolean;
  /** Kamerakortkommandon aktiva (av när en meny är öppen) */
  keysEnabled: boolean;
  onSelect: (id: string | null) => void;
  onPreview: (id: string, u: number, v: number) => void;
  onCommit: (id: string, u: number, v: number) => void;
  onUnload: (id: string) => void;
  onCancel: () => void;
  onRotate: (id: string) => void;
  onBlocked?: (message: string) => void;
  onDepartDone?: () => void;
  /** Element i HUD:en där kameraknapparna ritas (annars i scenens hörn) */
  camSlot?: HTMLElement | null;
}

export type View = 'snett' | 'sida' | 'bak' | 'ovan';
export const VIEWS: [View, string, string][] = [
  ['snett', 'Snett', '1'],
  ['sida', 'Sida', '2'],
  ['bak', 'Bakifrån', '3'],
  ['ovan', 'Ovanifrån', '4'],
];

const COL = {
  palletWood: 0x9c7a4c,
  goodsLight: new THREE.Color(0xd9c49a),
  goodsHeavy: new THREE.Color(0x8a4b2f),
  colli: 0x8a78b0,
  sel: 0xf0b45a,
  bad: 0xf85149,
  good: 0x3fb950,
  cab: 0x31475f,
  cabDark: 0x1c2733,
  frame: 0x20272f,
  tyre: 0x101418,
  rim: 0x8793a1,
  asphalt: 0x1b2027,
  concrete: 0x4a525c,
  wall: 0x27303b,
};
const STOP_COLORS = ['#58a6ff', '#3fb950', '#d29922', '#a371f7', '#f778ba', '#79c0ff'];
const SAG_AT_LIMIT = 0.07; // m, illustrativt – ingen beräknad fjädringsväg
const SNAP_TOUCH = 0.12;
const SNAP_MOUSE = 0.04;
const DOUBLE_TAP_MS = 320;
const PALLET_BASE = 0.144;
const R_WHEEL = 0.52;

interface DragState {
  id: string;
  fromDock: boolean;
  ox: number;
  oz: number;
  moved: boolean;
  overFloor: boolean;
  overDock: boolean;
  valid: boolean;
  u: number | null;
  v: number | null;
  touch: boolean;
}

const goodsColor = (it: CargoItem) =>
  it.kind === 'colli' || it.kind === 'custom'
    ? new THREE.Color(COL.colli)
    : COL.goodsLight.clone().lerp(COL.goodsHeavy, Math.max(0, Math.min(1, (it.mass - 300) / 900)));

const fmtKg = (kg: number) => `${Math.round(kg).toLocaleString('sv-SE')} kg`;

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function canvasTex(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Skylt (axeltryck, info) – rader centreras vertikalt utan överlappning. */
function labelCanvas(lines: { text: string; color: string; size: number; weight?: number }[], border: string, w = 512, h = 256): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(11,15,20,0.92)';
  g.strokeStyle = border;
  g.lineWidth = 12;
  roundRect(g, 6, 6, w - 12, h - 12, 40);
  g.fill();
  g.stroke();
  g.textAlign = 'center';
  const total = lines.reduce((a, l) => a + l.size, 0) + 12 * (lines.length - 1);
  let y = (h - total) / 2;
  for (const l of lines) {
    y += l.size * 0.86;
    g.font = `${l.weight ?? 600} ${l.size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    g.fillStyle = l.color;
    g.fillText(l.text, w / 2, y, w - 40);
    y += l.size * 0.14 + 12;
  }
  return c;
}

/** Ovansida på ett kolli: vikt (och stopp). Canvasens bredd följer kollits längd längs flaket. */
function topCanvas(lu: number, lv: number, mass: number, stop: number | null, base: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const s = 220;
  c.width = Math.round(lu * s);
  c.height = Math.round(lv * s);
  const g = c.getContext('2d')!;
  g.fillStyle = base;
  g.fillRect(0, 0, c.width, c.height);
  if (stop !== null) {
    g.fillStyle = STOP_COLORS[(stop - 1) % STOP_COLORS.length]!;
    g.fillRect(0, 0, c.width, Math.round(c.height * 0.24));
    g.fillStyle = '#0b0f14';
    g.font = `800 ${Math.round(c.height * 0.17)}px system-ui, 'Segoe UI', sans-serif`;
    g.textAlign = 'center';
    g.fillText(`STOPP ${stop}`, c.width / 2, c.height * 0.185);
  }
  g.fillStyle = 'rgba(11,15,20,0.85)';
  g.font = `800 ${Math.round(Math.min(c.height * 0.3, c.width * 0.2))}px system-ui, 'Segoe UI', sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(Math.round(mass).toLocaleString('sv-SE'), c.width / 2, stop !== null ? c.height * 0.6 : c.height * 0.5);
  g.font = `600 ${Math.round(c.height * 0.13)}px system-ui, 'Segoe UI', sans-serif`;
  g.fillText('kg', c.width / 2, stop !== null ? c.height * 0.84 : c.height * 0.78);
  return c;
}

/** Enkel resurscache så att omritning vid varje drag inte skapar nya geometrier/material/texturer. */
class Cache {
  geo = new Map<string, THREE.BufferGeometry>();
  mat = new Map<string, THREE.Material>();
  tex = new Map<string, THREE.Texture>();
  box(w: number, h: number, d: number) {
    const k = `b${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = this.geo.get(k);
    if (!g) this.geo.set(k, (g = new THREE.BoxGeometry(w, h, d)));
    return g;
  }
  edges(w: number, h: number, d: number) {
    const k = `e${w.toFixed(3)}|${h.toFixed(3)}|${d.toFixed(3)}`;
    let g = this.geo.get(k);
    if (!g) this.geo.set(k, (g = new THREE.EdgesGeometry(this.box(w, h, d))));
    return g;
  }
  plane(w: number, h: number) {
    const k = `p${w.toFixed(3)}|${h.toFixed(3)}`;
    let g = this.geo.get(k);
    if (!g) this.geo.set(k, (g = new THREE.PlaneGeometry(w, h)));
    return g;
  }
  std(color: number | THREE.Color, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) {
    const c = color instanceof THREE.Color ? color.getHex() : color;
    const k = `s${c}|${JSON.stringify(opts)}`;
    let m = this.mat.get(k);
    if (!m) this.mat.set(k, (m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, ...opts })));
    return m;
  }
  cyl(r: number, h: number, seg = 24) {
    const k = `c${r.toFixed(3)}|${h.toFixed(3)}|${seg}`;
    let g = this.geo.get(k);
    if (!g) this.geo.set(k, (g = new THREE.CylinderGeometry(r, r, h, seg)));
    return g;
  }
  sphere(r: number) {
    const k = `sph${r}`;
    let g = this.geo.get(k);
    if (!g) this.geo.set(k, (g = new THREE.SphereGeometry(r, 20, 14)));
    return g;
  }
  ring(r0: number, r1: number) {
    const k = `ring${r0}|${r1}`;
    let g = this.geo.get(k);
    if (!g) this.geo.set(k, (g = new THREE.RingGeometry(r0, r1, 32)));
    return g;
  }
  basic(color: number | string, opts: Partial<THREE.MeshBasicMaterialParameters> = {}) {
    const k = `bm${color}|${JSON.stringify(opts)}`;
    let m = this.mat.get(k);
    if (!m) this.mat.set(k, (m = new THREE.MeshBasicMaterial({ color, ...opts })));
    return m;
  }
  line(color: number) {
    const k = `l${color}`;
    let m = this.mat.get(k);
    if (!m) this.mat.set(k, (m = new THREE.LineBasicMaterial({ color })));
    return m;
  }
  texture(key: string, make: () => HTMLCanvasElement) {
    let t = this.tex.get(key);
    if (!t) this.tex.set(key, (t = canvasTex(make())));
    return t;
  }
  spriteMat(key: string, make: () => HTMLCanvasElement): THREE.SpriteMaterial {
    const k = `sp${key}`;
    let m = this.mat.get(k) as THREE.SpriteMaterial | undefined;
    if (!m) this.mat.set(k, (m = new THREE.SpriteMaterial({ map: this.texture(key, make), depthTest: false, transparent: true })));
    return m;
  }
  topMat(key: string, make: () => HTMLCanvasElement) {
    const k = `tm${key}`;
    let m = this.mat.get(k);
    if (!m) this.mat.set(k, (m = new THREE.MeshStandardMaterial({ map: this.texture(key, make), roughness: 0.9 })));
    return m;
  }
  dispose() {
    this.geo.forEach((g) => g.dispose());
    this.mat.forEach((m) => m.dispose());
    this.tex.forEach((t) => t.dispose());
    this.geo.clear();
    this.mat.clear();
    this.tex.clear();
  }
}

interface Three {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  rig: THREE.Group;
  body: THREE.Group;
  cargo: THREE.Group;
  dock: THREE.Group;
  wheels: THREE.Group;
  labels: THREE.Group;
  marker: THREE.Group;
  zones: THREE.Group;
  info: THREE.Group;
  ghost: THREE.Mesh;
  cache: Cache;
  render: () => void;
  kick: () => void;
  anim: {
    sagF: number;
    sagR: number;
    pitch: number;
    tSagF: number;
    tSagR: number;
    tPitch: number;
    cam: { p0: THREE.Vector3; p1: THREE.Vector3; t0v: THREE.Vector3; t1v: THREE.Vector3; start: number; dur: number } | null;
    drive: { start: number } | null;
  };
}

export default function Scene3D(props: Scene3DProps) {
  const { vehicle, items, selectedId, analysis } = props;
  const mountRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>('snett');
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [zoneText, setZoneText] = useState<string | null>(null);

  const three = useRef<Three | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dragRef = useRef<DragState | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);

  const cs = vehicle.cargoSpace;
  const W = cs.width_mm / 1000;
  const L = cs.length_mm / 1000;
  const front = cs.front_mm / 1000;
  const floorY = cs.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : cs.floorHeight_mm / 1000;
  const rearEnd = Math.max(front + L, ((vehicle.axles.at(-1)?.position_mm ?? 0) + (vehicle.rearOverhang_mm ?? 0)) / 1000);
  /** Kajkanten (kajen är lika hög som flakgolvet, så pallar flyttas vågrätt) */
  const dockZ0 = W / 2 + 0.4;
  const cx = (rearEnd - 1.45) / 2;

  const dockLayout = (list: CargoItem[]) => {
    const out: { item: CargoItem; cx: number; cz: number; lu: number; lv: number }[] = [];
    let x = front;
    let z = dockZ0 + 0.45;
    let rowD = 0;
    for (const it of list) {
      const f = footprint({ ...it, u: 0, v: 0 });
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      if (x + lu > front + L + 0.01 && x > front) {
        x = front;
        z += rowD + 0.3;
        rowD = 0;
      }
      out.push({ item: it, cx: x + lu / 2, cz: z + lv / 2, lu, lv });
      x += lu + 0.25;
      rowD = Math.max(rowD, lv);
    }
    return out;
  };

  const camPose = (v: View): { pos: THREE.Vector3; target: THREE.Vector3 } => {
    const p: Record<View, [number, number, number]> = {
      snett: [cx + 10, 11, 15.5],
      sida: [cx, 4.5, 18],
      bak: [rearEnd + 14, 6.5, 6],
      ovan: [cx, 19, 3.6],
    };
    return { pos: new THREE.Vector3(...p[v]), target: new THREE.Vector3(v === 'ovan' ? cx : cx + 0.6, floorY, v === 'ovan' ? 2.6 : 1.6) };
  };

  // ---------- Init (en gång per fordon) ----------
  useEffect(() => {
    const mount = mountRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    } catch {
      setWebglError('Spelet kräver WebGL (3D-grafik), som inte är tillgängligt i den här webbläsaren. Uppdatera grafikdrivrutinen eller prova Edge/Chrome.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x0b0f14);
    mount.appendChild(renderer.domElement);
    Object.assign(renderer.domElement.style, { touchAction: 'none', display: 'block', width: '100%', height: '100%' });

    const cache = new Cache();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1119);
    scene.fog = new THREE.Fog(0x0b1119, 30, 75);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 220);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minDistance = 4;
    controls.maxDistance = 45;
    controls.screenSpacePanning = false;

    // Ljus: himmel + sol + kajbelysning
    scene.add(new THREE.HemisphereLight(0xc6d8ff, 0x20262e, 0.85));
    const sun = new THREE.DirectionalLight(0xfff4e0, 1.6);
    sun.position.set(cx - 8, 16, -10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 });
    sun.target.position.set(cx, 0, 2);
    scene.add(sun, sun.target);
    for (const lx of [front + L * 0.25, front + L * 0.75]) {
      const lamp = new THREE.PointLight(0xffe2b0, 18, 14, 1.6);
      lamp.position.set(lx, floorY + 4.2, dockZ0 + 2.5);
      scene.add(lamp);
    }

    // Mark, kaj och lagerbyggnad
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), cache.std(COL.asphalt, { roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const lineMat = cache.std(0xb8c2cc, { roughness: 1 });
    for (const z of [-W / 2 - 1.3, -W / 2 - 4.8]) {
      const ln = new THREE.Mesh(new THREE.PlaneGeometry(26, 0.12), lineMat);
      ln.rotation.x = -Math.PI / 2;
      ln.position.set(cx + 4, 0.004, z);
      scene.add(ln);
    }
    const dockLen = L + 4;
    const dockDepth = 7.5;
    const dockPad = new THREE.Mesh(cache.box(dockLen, floorY, dockDepth), cache.std(COL.concrete, { roughness: 0.95 }));
    dockPad.position.set(front + L / 2, floorY / 2, dockZ0 + dockDepth / 2);
    dockPad.receiveShadow = true;
    dockPad.castShadow = true;
    scene.add(dockPad);
    const edge = new THREE.Mesh(cache.box(dockLen, 0.12, 0.14), cache.std(0xd29922, { roughness: 0.6 }));
    edge.position.set(front + L / 2, floorY - 0.06, dockZ0 + 0.07);
    scene.add(edge);
    for (let k = 0; k < 6; k++) {
      const bumper = new THREE.Mesh(cache.box(0.25, 0.35, 0.12), cache.std(0x111111, { roughness: 1 }));
      bumper.position.set(front + 0.4 + (k * (L - 0.8)) / 5, floorY - 0.4, dockZ0 - 0.06);
      scene.add(bumper);
    }
    // Ramp till kajen (bryggplåtar) i flakets höjd
    for (const lx of [front + L * 0.3, front + L * 0.7]) {
      const plate = new THREE.Mesh(cache.box(2.0, 0.03, dockZ0 - W / 2 + 0.05), cache.std(0x5c6670, { metalness: 0.5, roughness: 0.5 }));
      plate.position.set(lx, floorY - 0.01, (W / 2 + dockZ0) / 2);
      plate.receiveShadow = true;
      scene.add(plate);
    }
    // Lagerbyggnad som fond på andra sidan lastbilen (kameran står på kajsidan)
    const backZ = -W / 2 - 9;
    const wall = new THREE.Mesh(cache.box(dockLen + 16, 8, 0.5), cache.std(COL.wall, { roughness: 0.9 }));
    wall.position.set(front + L / 2, 4, backZ);
    wall.receiveShadow = true;
    scene.add(wall);
    const roofEdge = new THREE.Mesh(cache.box(dockLen + 16, 0.4, 0.8), cache.std(0x1a2129));
    roofEdge.position.set(front + L / 2, 8.1, backZ + 0.2);
    scene.add(roofEdge);
    for (const lx of [front - 3, front + L / 2, front + L + 3]) {
      const door = new THREE.Mesh(cache.box(3.6, 4.2, 0.08), cache.std(0x3b4756, { metalness: 0.3, roughness: 0.6 }));
      door.position.set(lx, 2.1, backZ + 0.3);
      scene.add(door);
      const lampBox = new THREE.Mesh(cache.box(0.7, 0.14, 0.3), cache.std(0xffe2b0, { emissive: 0xffd28a, emissiveIntensity: 1.5 }));
      lampBox.position.set(lx, 4.8, backZ + 0.4);
      scene.add(lampBox);
    }
    // ---------- Lastbil (originalmodell, ingen förlaga) ----------
    const rig = new THREE.Group();
    scene.add(rig);
    const body = new THREE.Group();
    rig.add(body);
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = shadow;
      m.receiveShadow = shadow;
      parent.add(m);
      return m;
    };
    const cabX0 = -1.45;
    const cabLen = Math.max(1.9, front - 0.25 - cabX0);
    const cabMat = cache.std(COL.cab, { roughness: 0.45, metalness: 0.25 });
    const darkMat = cache.std(COL.cabDark, { roughness: 0.7 });
    const glassMat = cache.std(0x2c5d8a, { roughness: 0.08, metalness: 0.6 });
    add(body, cache.box(cabLen, 2.35, 2.45), cabMat, cabX0 + cabLen / 2, 1.0 + 1.175, 0);
    add(body, cache.box(cabLen - 0.25, 0.55, 2.3), cabMat, cabX0 + 0.25 + (cabLen - 0.25) / 2, 3.35 + 0.275 - 0.03, 0);
    add(body, cache.box(0.05, 1.0, 2.15), glassMat, cabX0 - 0.01, 2.75, 0, false);
    for (const s of [-1, 1]) add(body, cache.box(0.85, 0.75, 0.04), glassMat, cabX0 + 0.55, 2.8, s * 1.235, false);
    add(body, cache.box(0.06, 0.8, 2.0), darkMat, cabX0 - 0.02, 1.65, 0);
    add(body, cache.box(0.25, 0.32, 2.5), darkMat, cabX0 - 0.05, 0.85, 0);
    for (const s of [-1, 1]) {
      add(body, cache.box(0.05, 0.16, 0.42), cache.std(0xfff7e0, { emissive: 0xfff2c8, emissiveIntensity: 1.2 }), cabX0 - 0.09, 0.98, s * 0.95, false);
      add(body, cache.box(0.3, 0.55, 0.05), darkMat, cabX0 + 0.2, 2.55, s * 1.42, false);
      add(body, cache.box(0.55, 0.12, 0.35), darkMat, cabX0 + 0.55, 0.55, s * 1.1);
    }
    const frame = add(body, cache.box(rearEnd + 1.2, 0.28, 0.95), cache.std(COL.frame), (rearEnd - 1.2) / 2, floorY - 0.24, 0);
    frame.receiveShadow = false;
    add(body, new THREE.CylinderGeometry(0.28, 0.28, 1.1, 20).rotateZ(Math.PI / 2), cache.std(0x9aa5b1, { metalness: 0.7, roughness: 0.35 }), front + 0.9, 0.75, -0.75);
    add(body, cache.box(L, 0.08, W), cache.std(0x4a3b2c, { roughness: 0.9 }), front + L / 2, floorY - 0.04, 0);
    add(body, cache.box(0.06, 2.4, W), cache.std(0x3c4d60, { roughness: 0.6, metalness: 0.2 }), front - 0.03, floorY + 1.2, 0);
    for (const s of [-1, 1])
      for (const ex of [front, front + L]) add(body, cache.box(0.08, 2.5, 0.08), cache.std(0x6b7a8a, { metalness: 0.4 }), ex, floorY + 1.25, s * (W / 2 + 0.02));
    const shell = new THREE.Mesh(
      cache.box(L, 2.5, W + 0.04),
      new THREE.MeshStandardMaterial({ color: 0x8fb3d9, transparent: true, opacity: 0.06, depthWrite: false, side: THREE.DoubleSide }),
    );
    shell.position.set(front + L / 2, floorY + 1.25, 0);
    shell.raycast = () => undefined;
    body.add(shell);
    const shellEdges = new THREE.LineSegments(new THREE.EdgesGeometry(shell.geometry), cache.line(0x3d7fd6));
    shellEdges.position.copy(shell.position);
    body.add(shellEdges);
    // Stänkskärmar över bakaxlarna
    for (const a of vehicle.axles.slice(1))
      for (const s of [-1, 1]) add(body, cache.box(1.2, 0.05, 0.62), darkMat, a.position_mm / 1000, R_WHEEL * 2 + 0.2, s * ((a.trackWidth_mm ?? 2000) / 2000));

    const cargo = new THREE.Group();
    body.add(cargo);
    const marker = new THREE.Group();
    body.add(marker);
    const zones = new THREE.Group();
    body.add(zones);
    const wheels = new THREE.Group();
    rig.add(wheels);
    const labels = new THREE.Group();
    rig.add(labels);
    const dock = new THREE.Group();
    scene.add(dock);
    const info = new THREE.Group();
    scene.add(info);

    const ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: COL.sel, transparent: true, opacity: 0.55 }));
    ghost.visible = false;
    scene.add(ghost);

    const render = () => renderer.render(scene, camera);
    const anim: Three['anim'] = { sagF: 0, sagR: 0, pitch: 0, tSagF: 0, tSagR: 0, tPitch: 0, cam: null, drive: null };
    let raf = 0;
    const tick = (now: number) => {
      raf = 0;
      let active = false;
      // Fjädring
      const k = 0.2;
      for (const key of ['sagF', 'sagR'] as const) {
        const tk = key === 'sagF' ? 'tSagF' : 'tSagR';
        const d = anim[tk] - anim[key];
        if (Math.abs(d) > 1e-4) {
          anim[key] += d * k;
          active = true;
        } else anim[key] = anim[tk];
      }
      const xRear = (propsRef.current.vehicle.axles.at(-1)!.position_mm || 1) / 1000;
      body.position.y = -anim.sagF;
      body.rotation.z = -Math.atan((anim.sagR - anim.sagF) / xRear);
      // Kamera
      if (anim.cam) {
        const t = Math.min(1, (now - anim.cam.start) / anim.cam.dur);
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        camera.position.lerpVectors(anim.cam.p0, anim.cam.p1, e);
        controls.target.lerpVectors(anim.cam.t0v, anim.cam.t1v, e);
        controls.update();
        if (t >= 1) anim.cam = null;
        else active = true;
      }
      // Avfärd
      if (anim.drive) {
        const t = (now - anim.drive.start) / 1000;
        rig.position.x = -0.5 * 2.6 * t * t;
        if (t < 3.2) active = true;
        else {
          anim.drive = null;
          propsRef.current.onDepartDone?.();
        }
      }
      render();
      if (active) raf = requestAnimationFrame(tick);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(tick);
    };

    const resize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    controls.addEventListener('change', render);

    three.current = { renderer, scene, camera, controls, rig, body, cargo, dock, wheels, labels, marker, zones, info, ghost, cache, render, kick, anim };
    const start = camPose('snett');
    camera.position.copy(start.pos);
    controls.target.copy(start.target);
    controls.update();
    resize();

    // ---------- Pekare: välj, lyft och placera ----------
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(floorY + 0.4));
    const pointer = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
    };
    const hitPlane = () => {
      const p = new THREE.Vector3();
      return raycaster.ray.intersectPlane(plane, p) ? p : null;
    };
    const pick = () => {
      const hits = raycaster.intersectObjects([...cargo.children, ...dock.children], true);
      for (const h of hits) {
        let o: THREE.Object3D | null = h.object;
        while (o && !o.userData.itemId) o = o.parent;
        if (o) return o;
      }
      return null;
    };

    const showZones = (item: CargoItem, cap: CapacityResult) => {
      zones.clear();
      const step = cap.points.length > 1 ? cap.points[1]!.u - cap.points[0]!.u : 0.1;
      const okMat = cache.basic(COL.good, { transparent: true, opacity: 0.32, depthWrite: false });
      const badMat = cache.basic(COL.bad, { transparent: true, opacity: 0.26, depthWrite: false });
      const unkMat = cache.basic(0xa371f7, { transparent: true, opacity: 0.26, depthWrite: false });
      const unknown = !cap.baseAllowed && cap.baseProblems.some((p) => p.includes('kan inte fastställas'));
      for (const pnt of cap.points) {
        const ok = cap.baseAllowed && pnt.kg >= item.mass;
        const seg = new THREE.Mesh(cache.plane(step, W), ok ? okMat : unknown ? unkMat : badMat);
        seg.rotation.x = -Math.PI / 2;
        seg.position.set(front + Math.min(L - step / 2, Math.max(step / 2, pnt.u)), floorY + 0.006, 0);
        seg.raycast = () => undefined;
        zones.add(seg);
      }
      const okCount = cap.points.filter((p) => cap.baseAllowed && p.kg >= item.mass).length;
      setZoneText(
        !cap.baseAllowed
          ? unknown
            ? 'Lagligheten kan inte fastställas redan utan pallen.'
            : 'Lasten är redan över en gräns – ingen plats klarar ytterligare vikt.'
          : okCount === 0
            ? `Ingen position klarar ${fmtKg(item.mass)} till.`
            : `Grönt golv: här kan pallens mitt stå utan att någon gräns överskrids (${fmtKg(item.mass)}).`,
      );
    };
    const hideZones = () => {
      zones.clear();
      setZoneText(null);
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      pointer(e);
      const obj = pick();
      const P = propsRef.current;
      if (P.departing) return;
      if (!obj) {
        lastTap.current = null;
        return;
      }
      const id = obj.userData.itemId as string;
      const fromDock = !!obj.userData.dock;
      const it = P.items.find((i) => i.id === id);
      if (!it) return;
      P.onSelect(id);
      const now = performance.now();
      if (!fromDock && lastTap.current?.id === id && now - lastTap.current.t < DOUBLE_TAP_MS) {
        lastTap.current = null;
        if (!it.fixed) P.onRotate(id);
        return;
      }
      lastTap.current = { id, t: now };
      if (it.fixed) return;
      const p = hitPlane();
      if (!p) return;
      controls.enabled = false;
      renderer.domElement.setPointerCapture(e.pointerId);
      renderer.domElement.style.cursor = 'grabbing';
      const wp = new THREE.Vector3();
      obj.getWorldPosition(wp);
      dragRef.current = { id, fromDock, ox: p.x - wp.x, oz: p.z - wp.z, moved: false, overFloor: !fromDock, overDock: fromDock, valid: true, u: null, v: null, touch: e.pointerType !== 'mouse' };
      // Kapacitetszoner för just det här kollit (övriga lastade kollin oförändrade)
      try {
        const others = P.items.map((i) => (i.id === id ? { ...i, loaded: false } : i));
        showZones(it, capacityProfile(P.vehicle, others, { roadClass: P.roadClass, lifted: P.lifted }));
      } catch {
        hideZones();
      }
    };

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      pointer(e);
      if (!d) {
        if (e.pointerType === 'mouse') {
          const o = pick();
          const id = (o?.userData.itemId as string | undefined) ?? null;
          renderer.domElement.style.cursor = id ? 'grab' : '';
          setHoverId((h) => (h === id ? h : id));
        }
        return;
      }
      const p = hitPlane();
      if (!p) return;
      const P = propsRef.current;
      const it = P.items.find((i) => i.id === d.id);
      if (!it) return;
      lastTap.current = null;
      const f = footprint({ ...it, u: 0, v: 0 });
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      const gx = p.x - d.ox;
      const gz = p.z - d.oz;
      const overDock = gz > W / 2 + 0.5;
      const overFloor = !overDock && gx > front - 0.6 && gx < front + L + 0.6 && gz > -W / 2 - 0.6;
      let u: number | null = null;
      let v: number | null = null;
      let valid = false;
      const space = cargoSpaceOf(P.vehicle);
      if (overFloor) {
        ({ u, v } = clampToSpace(it, snapCm(gx - front - lu / 2), snapCm(gz + W / 2 - lv / 2), space));
        const us = [0, space.length - lu];
        const vs = [0, space.width - lv];
        for (const o of P.items) {
          if (o.id === it.id || !o.loaded) continue;
          const g = footprint(o);
          us.push(g.u1, g.u0 - lu);
          vs.push(g.v1, g.v0 - lv);
        }
        const snap = d.touch ? SNAP_TOUCH : SNAP_MOUSE;
        const near = (val: number, c: number[]) => c.reduce((b, x) => (Math.abs(x - val) < Math.abs(b - val) && Math.abs(x - val) < snap ? x : b), val);
        u = snapCm(near(u, us));
        v = snapCm(near(v, vs));
        valid = canPlace({ ...it, loaded: true }, u, v, P.items, space);
        P.onPreview(it.id, u, v);
      } else P.onCancel();
      dragRef.current = { ...d, moved: true, overDock, overFloor, valid, u, v };
      const t = three.current!;
      t.ghost.visible = !overFloor;
      if (!overFloor) {
        t.ghost.scale.set(lu, it.height, lv);
        t.ghost.position.set(gx, floorY + 0.25 + it.height / 2, gz);
        (t.ghost.material as THREE.MeshStandardMaterial).color.setHex(overDock && !d.fromDock ? COL.good : COL.sel);
      }
      t.render();
    };

    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      controls.enabled = true;
      renderer.domElement.style.cursor = '';
      const t = three.current!;
      t.ghost.visible = false;
      hideZones();
      const P = propsRef.current;
      if (!d) return;
      if (d.moved) {
        if (d.overDock) {
          if (!d.fromDock) P.onUnload(d.id);
          P.onCancel();
        } else if (d.overFloor && d.valid && d.u !== null && d.v !== null) P.onCommit(d.id, d.u, d.v);
        else {
          if (d.overFloor) P.onBlocked?.('Pallen får inte plats där – den krockar med en annan pall eller väggen.');
          P.onCancel();
        }
      } else P.onCancel();
      t.render();
    };
    const onLeave = () => setHoverId(null);

    // Testkrok för automatiska gränssnittstester (endast med ?e2e i adressen): skärmposition för ett kolli.
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('e2e')) {
      (window as unknown as { __stls3d?: unknown }).__stls3d = {
        screenOf: (id: string) => {
          const o = [...cargo.children, ...dock.children].find((c) => c.userData.itemId === id);
          if (!o) return null;
          const wp = new THREE.Vector3();
          o.getWorldPosition(wp);
          wp.y += 0.6;
          wp.project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return { x: r.left + ((wp.x + 1) / 2) * r.width, y: r.top + ((1 - wp.y) / 2) * r.height };
        },
        floorPoint: (u: number, v: number) => {
          const wp = new THREE.Vector3(front + u, floorY + 0.4, v - W / 2);
          wp.project(camera);
          const r = renderer.domElement.getBoundingClientRect();
          return { x: r.left + ((wp.x + 1) / 2) * r.width, y: r.top + ((1 - wp.y) / 2) * r.height };
        },
      };
    }

    const el = renderer.domElement;
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    el.addEventListener('pointerleave', onLeave);

    return () => {
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      el.removeEventListener('pointerleave', onLeave);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      cache.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      three.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id, W, L, front, floorY, rearEnd]);

  const setCamera = (v: View) => {
    setView(v);
    const t = three.current;
    if (!t) return;
    const pose = camPose(v);
    t.anim.cam = { p0: t.camera.position.clone(), p1: pose.pos, t0v: t.controls.target.clone(), t1v: pose.target, start: performance.now(), dur: 550 };
    t.kick();
  };
  const orbit = (deg: number) => {
    const t = three.current;
    if (!t) return;
    const off = t.camera.position.clone().sub(t.controls.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180);
    t.anim.cam = { p0: t.camera.position.clone(), p1: t.controls.target.clone().add(off), t0v: t.controls.target.clone(), t1v: t.controls.target.clone(), start: performance.now(), dur: 220 };
    t.kick();
  };
  const zoom = (f: number) => {
    const t = three.current;
    if (!t) return;
    const off = t.camera.position.clone().sub(t.controls.target).multiplyScalar(f);
    const len = Math.min(t.controls.maxDistance, Math.max(t.controls.minDistance, off.length()));
    off.setLength(len);
    t.anim.cam = { p0: t.camera.position.clone(), p1: t.controls.target.clone().add(off), t0v: t.controls.target.clone(), t1v: t.controls.target.clone(), start: performance.now(), dur: 200 };
    t.kick();
  };

  // ---------- Kamera med tangentbord: 1–4 vyer, Q/E rotera, +/− zooma ----------
  useEffect(() => {
    if (!props.keysEnabled) return;
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target;
      if (tg instanceof HTMLInputElement || tg instanceof HTMLSelectElement || tg instanceof HTMLTextAreaElement) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const v = VIEWS.find((x) => x[2] === e.key);
      if (v) setCamera(v[0]);
      else if (e.key === 'q' || e.key === 'Q') orbit(15);
      else if (e.key === 'e' || e.key === 'E') orbit(-15);
      else if (e.key === '+' || e.key === '=') zoom(0.85);
      else if (e.key === '-') zoom(1 / 0.85);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.keysEnabled, vehicle.id]);

  // ---------- Avfärd ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (props.departing) {
      t.anim.drive = { start: performance.now() };
      t.kick();
    } else {
      t.anim.drive = null;
      t.rig.position.x = 0;
      t.render();
    }
  }, [props.departing]);

  // ---------- Synka kollin, hjul, sviktning och skyltar med data ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const c = t.cache;
    for (const g of [t.cargo, t.dock, t.wheels, t.labels, t.marker]) g.clear();

    const bad = new Set(analysis.placement.flatMap((p) => [p.itemId, p.otherId ?? '']));
    const drag = dragRef.current;

    const palletMesh = (it: CargoItem, lu: number, lv: number, tint: number | null, sel: boolean) => {
      const g = new THREE.Group();
      g.userData.itemId = it.id;
      const isPallet = it.kind !== 'colli' && it.kind !== 'custom';
      const baseH = isPallet ? Math.min(PALLET_BASE, it.height * 0.4) : 0;
      if (baseH > 0) {
        const base = new THREE.Mesh(c.box(lu - 0.02, baseH, lv - 0.02), c.std(COL.palletWood));
        base.position.y = baseH / 2;
        base.castShadow = true;
        base.receiveShadow = true;
        g.add(base);
      }
      const gh = Math.max(0.05, it.height - baseH);
      const gw = lu - (isPallet ? 0.06 : 0.02);
      const gd = lv - (isPallet ? 0.06 : 0.02);
      const color = tint ?? goodsColor(it).getHex();
      const goods = new THREE.Mesh(c.box(gw, gh, gd), c.std(color, sel ? { emissive: 0x6a4a10, emissiveIntensity: 0.6 } : {}));
      goods.position.y = baseH + gh / 2;
      goods.castShadow = true;
      goods.receiveShadow = true;
      g.add(goods);
      const edges = new THREE.LineSegments(c.edges(gw, gh, gd), c.line(sel ? 0xffffff : 0x4a3520));
      edges.position.copy(goods.position);
      edges.raycast = () => undefined;
      g.add(edges);
      const baseHex = `#${new THREE.Color(color).getHexString()}`;
      const top = new THREE.Mesh(
        c.plane(gw, gd),
        c.topMat(`top|${Math.round(it.mass)}|${it.stop}|${gw.toFixed(2)}|${gd.toFixed(2)}|${baseHex}`, () => topCanvas(gw, gd, it.mass, it.stop, baseHex)),
      );
      top.rotation.x = -Math.PI / 2;
      top.position.y = baseH + gh + 0.002;
      g.add(top);
      return g;
    };

    // Kollin på flaket (i karossens koordinater → sviktar med)
    for (const it of items.filter((i) => i.loaded)) {
      const f = footprint(it);
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      const isDrag = drag?.id === it.id && drag.moved;
      const tint = bad.has(it.id) || (isDrag && !drag!.valid) ? COL.bad : isDrag && drag!.valid ? COL.good : null;
      const m = palletMesh(it, lu, lv, tint, it.id === selectedId);
      m.position.set(front + (f.u0 + f.u1) / 2, floorY + it.w + (isDrag ? 0.05 : 0), (f.v0 + f.v1) / 2 - W / 2);
      t.cargo.add(m);
    }
    // Kollin på kajen (kajen är i flakhöjd)
    for (const d of dockLayout(items.filter((i) => !i.loaded))) {
      const m = palletMesh(d.item, d.lu, d.lv, null, d.item.id === selectedId);
      m.userData.dock = true;
      m.position.set(d.cx, floorY, d.cz);
      t.dock.add(m);
    }

    // Lastens tyngdpunkt: kula + lodlinje + ring på golvet
    if (analysis.cargoCog && items.some((i) => i.loaded)) {
      const x = analysis.cargoCog.x / 1000;
      const z = -analysis.cargoCog.y / 1000;
      const y = analysis.cargoCog.z / 1000;
      // Syns genom pallarna (ritas sist, utan djuptest)
      const mat = c.basic(0xff8a3d, { depthTest: false, transparent: true, opacity: 0.95 });
      const ball = new THREE.Mesh(c.sphere(0.11), mat);
      ball.renderOrder = 15;
      ball.position.set(x, y, z);
      ball.raycast = () => undefined;
      const stalk = new THREE.Mesh(c.cyl(0.015, 1, 8), mat);
      stalk.scale.y = Math.max(0.01, y - floorY);
      stalk.position.set(x, (y + floorY) / 2, z);
      stalk.renderOrder = 15;
      stalk.raycast = () => undefined;
      const ring = new THREE.Mesh(c.ring(0.16, 0.22), c.basic(0xff8a3d, { transparent: true, opacity: 0.9, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, floorY + 0.01, z);
      ring.raycast = () => undefined;
      t.marker.add(ball, stalk, ring);
    }

    // Hjul och axeltrycksskyltar
    const hud = hudItems(analysis);
    vehicle.axles.forEach((a, idx) => {
      const res = analysis.axles.find((x) => x.id === a.id);
      const lifted = !!res?.lifted;
      const x = a.position_mm / 1000;
      const tw = (a.trackWidth_mm ?? 2000) / 1000;
      const twin = a.twinTyres === true;
      const width = twin ? 0.62 : 0.36;
      for (const s of [-1, 1]) {
        const y = R_WHEEL + (lifted ? 0.24 : 0);
        const tyre = new THREE.Mesh(c.cyl(R_WHEEL, width, 32), c.std(COL.tyre, { roughness: 0.95 }));
        tyre.rotation.x = Math.PI / 2;
        tyre.position.set(x, y, (s * tw) / 2);
        tyre.castShadow = true;
        const rimW = width + 0.012;
        const rim = new THREE.Mesh(c.cyl(R_WHEEL * 0.52, rimW), c.std(COL.rim, { metalness: 0.7, roughness: 0.35 }));
        rim.rotation.x = Math.PI / 2;
        rim.position.copy(tyre.position);
        t.wheels.add(tyre, rim);
      }
      const item = hud.find((h) => h.key === a.id);
      const color = item && !lifted ? statusColor(item.gov.status) : '#6f7d8e';
      const text = lifted ? 'LYFT' : item?.value != null ? `${t2(item.value)} t` : '–';
      const sub = !lifted && item?.gov.limit ? `av ${t1(item.gov.limit)} t${item.gov.technical ? ' tekn.' : ''}` : '';
      const key = `axle|${a.id}|${text}|${sub}|${color}`;
      const sprite = new THREE.Sprite(
        c.spriteMat(key, () =>
          labelCanvas(
            [
              { text: a.id, color: '#8b98a8', size: 46 },
              { text, color, size: 84, weight: 800 },
              ...(sub ? [{ text: sub, color: '#8b98a8', size: 40, weight: 500 }] : []),
            ],
            color,
          ),
        ),
      );
      const lift = idx % 2 === 0 ? 0 : 0.85;
      sprite.scale.set(1.3, 0.65, 1);
      sprite.position.set(x, floorY + 3.4 + lift, 0);
      sprite.renderOrder = 10;
      t.labels.add(sprite);
      const stalkH = 0.55 + lift;
      const stalk = new THREE.Mesh(c.box(0.04, stalkH, 0.04), c.basic(color));
      stalk.position.set(x, floorY + 2.6 + stalkH / 2, 0);
      t.labels.add(stalk);
    });

    // Illustrativ sviktning: fram efter A1, bak efter boggin (animeras)
    const frontItem = hud.find((h) => h.key === vehicle.axles[0]!.id);
    const rearItem = hud.find((h) => h.key.startsWith('legal.group.')) ?? hud.find((h) => h.key === vehicle.axles[1]?.id);
    const util = (h: typeof frontItem) => (h && h.value !== null && h.gov.limit ? Math.min(1.25, h.value / h.gov.limit) : 0);
    t.anim.tSagF = util(frontItem) * SAG_AT_LIMIT;
    t.anim.tSagR = util(rearItem) * SAG_AT_LIMIT;
    t.kick();
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, selectedId, analysis, vehicle]);

  // ---------- Infoskylt över pall under muspekaren (eller vald pall) ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.info.clear();
    const id = props.departing ? null : (hoverId ?? selectedId);
    const it = id ? items.find((i) => i.id === id) : null;
    if (!it) return void t.render();
    const obj = [...t.cargo.children, ...t.dock.children].find((o) => o.userData.itemId === it.id);
    if (!obj) return void t.render();
    const wp = new THREE.Vector3();
    obj.getWorldPosition(wp);
    const lines = [
      { text: it.name, color: '#e6edf3', size: 52, weight: 700 },
      { text: fmtKg(it.mass), color: '#f0b45a', size: 70, weight: 800 },
      { text: it.stop !== null ? `Stopp ${it.stop}${it.loaded ? '' : ' · på kajen'}` : it.loaded ? 'på flaket' : 'på kajen', color: '#8b98a8', size: 40, weight: 500 },
    ];
    const key = `info|${lines.map((l) => l.text).join('|')}`;
    const s = new THREE.Sprite(t.cache.spriteMat(key, () => labelCanvas(lines, '#f0b45a')));
    s.scale.set(1.5, 0.75, 1);
    s.position.set(wp.x, wp.y + it.height + 0.75, wp.z);
    s.renderOrder = 20;
    t.info.add(s);
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hoverId, selectedId, items, props.departing]);

  const cams = (
    <div className="scene3d-cams" role="group" aria-label="Kameravinkel">
      {VIEWS.map(([v, label, key]) => (
        <button key={v} className={`btn ${view === v ? 'sel' : ''}`} onClick={() => setCamera(v)} title={`${label} (${key})`}>
          {label}
          <kbd>{key}</kbd>
        </button>
      ))}
      <button className="btn" onClick={() => orbit(15)} title="Rotera vänster (Q)" aria-label="Rotera kameran vänster">
        ⟲<kbd>Q</kbd>
      </button>
      <button className="btn" onClick={() => orbit(-15)} title="Rotera höger (E)" aria-label="Rotera kameran höger">
        ⟳<kbd>E</kbd>
      </button>
    </div>
  );
  if (webglError) return <div className="notice err" style={{ margin: 24 }}>{webglError}</div>;
  return (
    <div className="scene3d">
      <div ref={mountRef} className="scene3d-canvas" />
      {props.camSlot ? createPortal(cams, props.camSlot) : cams}
      {zoneText && <div className="zone-tip">{zoneText}</div>}
    </div>
  );
}
