/**
 * 3D-modeller: lastbil, skåp, pallar, pallyft, lastkaj och axelvåg. Egen, generisk design (ingen förlaga).
 *
 * Koordinater (samma som scenen): X = fordonets x [m] bakåt från framaxeln, Y = höjd, Z = vänster (+) / höger (−).
 * Lastutrymmets v (från vänster innervägg) blir Z = B/2 − v.
 *
 * Måtten tas ur fordonsprofilen där de finns: längd, bredd och höjd (registret), axellägen, bakre överhäng,
 * däckdimensioner (diameter beräknad ur t.ex. 385/55 R22,5), spårvidd, lastutrymmets mått. Det som saknas
 * (golvhöjd, hyttens form, färger) är generiskt och påverkar inga beräkningar.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { DEFAULT_FLOOR_HEIGHT_M } from '../../cargo/scenario';
import { DOUBLE_DECK_MODEL, sectionCountForLength, sectionSpan, type DoubleDeckConfig } from '../../cargo/doubleDeck';
import { TEMP_ZONES, thermoWallSpan, type ThermoWallConfig } from '../../cargo/thermoWall';
import { isCylinderKind, type CargoItem } from '../../cargo/types';
import { BLOWOUT_ZONE, DOWNHILL_FADE_ZONE, HILL_CLIMB_ZONE, SPLIT_MU_ZONE, SWEPT_TURN_ZONE, TRAILER_DOCK_ZONE, WATER_POOL_ZONE } from '../../game/drivingTests';
import type { ForkliftKind } from '../../physics/forklift';
import {
  HCT_PRESETS,
  type ArticulatedUnitSpec,
  type HctPresetId,
  type MultiArticulationState,
} from '../../physics/multiArticulation';
import type { TrailerLoadPreset, TrailerSpec } from '../../physics/trailer';
import { parseTyreSize } from '../../physics/tyres';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import type { VehicleProfile } from '../../vehicles/types';
import {
  cargoFloorTexture,
  cartonTexture,
  checkerPlateTexture,
  concreteTexture,
  createDashboardDisplay,
  createSideDisplay,
  distanceMarkTexture,
  hazardTexture,
  lngBadgeTexture,
  palletLabel,
  plateTexture,
  tyreTreadTexture,
  woodTexture,
  type DashboardDisplay,
  type SideDisplay,
} from './textures';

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

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0, shadow = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = shadow;
  m.receiveShadow = shadow;
  return m;
}
const noPick = (o: THREE.Object3D) => {
  o.traverse((c) => (c.raycast = () => undefined));
  return o;
};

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
// Lastbil

export interface CutPanel {
  mesh: THREE.Mesh;
  /** Utåtriktad normal; null = tak (genomskärs när kameran är ovanför) */
  normal: THREE.Vector3 | null;
  center: THREE.Vector3;
  solid: THREE.Material;
  ghost: THREE.Material;
}

export interface TruckWheelRig {
  side: 'left' | 'right';
  twin: boolean;
  /** Styr- och hjullyftspivot (roterar kring Y vid styrutslag, bär det icke-roterande bromsoket) */
  pivot: THREE.Group;
  /** Icke-roterande buktningscarrier (skalas vertikalt/lateralt med däckets verkliga nedfjädring δ_z) */
  squish: THREE.Group;
  /** Roterande hjulnav + däck + bromsskiva (roterar kring Z vid färd) */
  spinner: THREE.Group;
}

export interface TailLiftRig {
  /** Skjutsläde under bakstammen (skjuts ut i +X vid användning av underhängd bakgavellyft) */
  slider: THREE.Group;
  /** Parallellogram-lyftarm (svänger nedåt mot marknivå kring Z) */
  armPivot: THREE.Group;
  /** Aluminiumplattform (fälls ut vågrätt och kompenserar armvinkeln) */
  platformPivot: THREE.Group;
  /** Viloposition för slädens X [m] och utskjuten längd [m] */
  stowedX: number;
  armLen: number;
  floorY: number;
}

export interface TruckModel {
  rig: THREE.Group;
  /** Fjädrande del (hytt, ram, skåp) */
  body: THREE.Group;
  /** Utvändig 4-punkts luftfjädrad hyttgrupp (roteras med cabRoll/cabPitch i provkörning; null på släp) */
  cabMount: THREE.Group | null;
  /** Hjulpar per axel: grupp för lyft, wheel-riggar för styrning/buktning och spinners för rotation */
  axles: {
    id: string;
    group: THREE.Group;
    spinners: THREE.Object3D[];
    wheels: TruckWheelRig[];
    fenders: THREE.Object3D[];
    R: number;
    x: number;
  }[];
  /** Roterande kardanaxel mellan växellåda och drivaxelns diffklump */
  propShaft: THREE.Object3D;
  /** Kardanaxelns bärargrupp (justeras live när drivaxeln flyttas i Axellabbet) */
  propShaftCarrier: THREE.Group | null;
  /** Stänklappar bakom sista axeln (följer sista axeln i Axellabbet) */
  rearFlaps: THREE.Object3D[];
  rearLamp: THREE.MeshStandardMaterial;
  /** Strålkastare, strålkastarkäglor, sidomarkeringsljus och backljus (styrs av tid på dygnet, väglag och backväxel) */
  headLamp: THREE.MeshStandardMaterial;
  headBeam: THREE.MeshBasicMaterial;
  headBeamMeshes: THREE.Mesh[];
  markerLamp: THREE.MeshStandardMaterial;
  reverseLamp: THREE.MeshStandardMaterial;
  turnLampL: THREE.MeshStandardMaterial;
  turnLampR: THREE.MeshStandardMaterial;
  workLamp: THREE.MeshStandardMaterial;
  workBeam: THREE.MeshBasicMaterial;
  doors: { left: THREE.Object3D; right: THREE.Object3D };
  /** 4-bladig öppningsbar viksida (vänster sida) när v.bodyAccess?.left är true */
  sideWallFold: {
    leftPanel: THREE.Mesh;
    seamMeshes: THREE.Object3D[];
    group: THREE.Group;
    leaves: THREE.Group[];
  } | null;
  /** Live-uppdaterade 3D-bommar för dubbla lastplan (Plan 2) */
  doubleDeckGroup: THREE.Group;
  /** Live-uppdaterad 3D-skiljevägg för 2-zons termolast */
  thermoWallGroup: THREE.Group;
  /** Hjulklossar vid parkerat släp */
  dockChocks: THREE.Group;
  panels: CutPanel[];
  /** Förarplats (ratt, instrumentbräda och A-stolpar) som visas i 1:a-persons hyttvy */
  cabInterior: THREE.Group;
  steeringWheel: THREE.Object3D;
  /** Animerade 3D-vindrutetorkare (sveper i regn och snöfall) */
  wipers: THREE.Object3D[];
  /** Live-uppdaterad digital 3D-instrumentpanel i hyttvyn */
  dashboard: DashboardDisplay | null;
  dashboardMat?: THREE.MeshStandardMaterial | null;
  /** Sekundär live-skärm (motortelemetri) till höger om ratten i hyttvyn */
  sideDisplay: SideDisplay | null;
  sideDisplayMat?: THREE.MeshStandardMaterial | null;
  /** Underhängd skjut-/parallellogram-bakgavellyft (stowed / level / ground) */
  tailLift: TailLiftRig;
}

function tyreGeometry(cache: Cache, R: number, w: number) {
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

/** Hjul (däck + fälg + nav + muttrar + ventilerad bromsskiva) med axeln längs z, yttersidan åt +z och insidan åt −z. */
function wheel(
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
    cache.m('tyreTreadMat', () => new THREE.MeshStandardMaterial({ color: 0x1a1a1d, metalness: 0.0, roughness: 0.88, envMapIntensity: 0.4, bumpMap: tread, bumpScale: 0.015 }));
  g.add(mesh(tyreGeometry(cache, R, w), tyreMat));
  const rimR = R * 0.56;
  const aluMat = matLib?.brushedAluminum ?? cache.std(0xc9cdd2, { metalness: 0.85, roughness: 0.28, envMapIntensity: 1.2 });
  const rim = mesh(cache.cyl(rimR, w * 0.92, 32).clone().rotateX(Math.PI / 2), aluMat);
  g.add(rim);
  if (hasBrakeDisc) {
    const discMat =
      brakeDiscMat ??
      matLib?.brakeDisc ??
      cache.std(0x6e737b, { metalness: 0.84, roughness: 0.34, envMapIntensity: 1.05 });
    const discR = R * 0.41;
    const disc = mesh(cache.cyl(discR, 0.036, 28).clone().rotateX(Math.PI / 2), discMat, 0, 0, -w * 0.28, false);
    g.add(disc);
  }
  if (outerRim) {
    const face = new THREE.Group();
    face.position.z = w * 0.46 + 0.002;
    const hubMat = matLib?.chassisSteel ?? cache.std(0x26292e, { metalness: 0.65, roughness: 0.55 });
    face.add(mesh(cache.cyl(rimR * 0.42, 0.04, 24).clone().rotateX(Math.PI / 2), hubMat));
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      const nut = mesh(cache.cyl(0.018, 0.05, 6).clone().rotateX(Math.PI / 2), aluMat);
      nut.position.set(Math.cos(a) * rimR * 0.62, Math.sin(a) * rimR * 0.62, 0.02);
      face.add(nut);
    }
    // Ventilhatt (syns när hjulet roterar)
    face.add(mesh(cache.box(0.02, 0.06, 0.02), cache.std(0xe0b030, { metalness: 0.4 }), rimR * 0.85, 0, 0.01));
    g.add(face);
  }
  return g;
}

export function buildTruck(
  v: VehicleProfile,
  geo: TruckGeometry,
  cache: Cache,
  matLib?: MaterialLibrary,
  opts?: { companion?: boolean },
): TruckModel {
  const { W, L, front, floorY, rearEnd, frontOverhang: fo, extWidth: EW, boxTop, cabBack } = geo;
  const rig = new THREE.Group();
  const body = new THREE.Group();
  rig.add(body);

  // --- PBR-material (från MaterialLibrary om angiven, annars cache med samma PBR-parametrar) ---
  const paint =
    matLib?.cabPaint ??
    cache.m(
      'cabPaint',
      () => new THREE.MeshPhysicalMaterial({ color: 0xeaeef2, metalness: 0.15, roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.1, envMapIntensity: 1.15 }),
    );
  const dark = matLib?.darkTrim ?? cache.std(0x1b1f24, { roughness: 0.62, metalness: 0.25 });
  const black = matLib?.tyreRubber ?? cache.std(0x1a1a1d, { metalness: 0.0, roughness: 0.88, envMapIntensity: 0.4 });
  const glass =
    matLib?.cabGlass ??
    cache.m(
      'cabGlass',
      () =>
        new THREE.MeshPhysicalMaterial({
          color: 0x101820,
          roughness: 0.05,
          metalness: 0.1,
          transparent: true,
          opacity: 0.52,
          reflectivity: 0.95,
          envMapIntensity: 1.6,
          transmission: 0,
        }),
    );
  const alu = matLib?.brushedAluminum ?? cache.std(0xc9cdd2, { metalness: 0.85, roughness: 0.28, envMapIntensity: 1.2 });
  const chrome = cache.std(0xd4dce3, { roughness: 0.16, metalness: 0.92, envMapIntensity: 1.3 });
  const frameMat = matLib?.chassisSteel ?? cache.std(0x26292e, { metalness: 0.65, roughness: 0.55, envMapIntensity: 0.9 });
  const headLamp =
    matLib?.headlight ??
    cache.std(0xfff6dc, { emissive: 0xfff2cc, emissiveIntensity: 0.0, roughness: 0.28, toneMapped: false });
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff3d4,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  beamMat.visible = false;
  const beamGeo = cache.get('headBeamGeo', () => new THREE.ConeGeometry(1.6, 14, 20, 1, true));
  const markerLamp =
    matLib?.positionLight ??
    cache.std(0xffa020, { emissive: 0xff8c12, emissiveIntensity: 0.25, roughness: 0.28, toneMapped: false });
  const reverseLamp =
    matLib?.reverseLight ??
    cache.std(0xf5f7fa, { emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.28, toneMapped: false });
  const turnLampL =
    matLib?.turnSignalLeft ??
    cache.std(0xff9810, { emissive: 0xff8400, emissiveIntensity: 0, roughness: 0.28, toneMapped: false });
  const turnLampR =
    matLib?.turnSignalRight ??
    cache.std(0xff9810, { emissive: 0xff8400, emissiveIntensity: 0, roughness: 0.28, toneMapped: false });
  const workLamp = new THREE.MeshStandardMaterial({
    color: 0xeaf2ff,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.24,
    toneMapped: false,
  });
  const workBeam = new THREE.MeshBasicMaterial({
    color: 0xe6f2ff,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  workBeam.visible = false;
  const headBeamMeshes: THREE.Mesh[] = [];

  const isTrailer = v.category === 'full_trailer' || v.category === 'center_axle_trailer' || v.category === 'semi_trailer';
  const wipers: THREE.Object3D[] = [];
  const propShaft = new THREE.Group();
  let propShaftCarrier: THREE.Group | null = null;
  const frontArches: THREE.Object3D[] = [];
  const rearFlaps: THREE.Object3D[] = [];
  const railSpan = 0.86;
  const cabX0 = -fo;
  const cabLen = Math.max(1.8, cabBack - cabX0);
  const cabW = Math.min(2.5, EW - 0.05);
  const cabBottom = 1.0;
  const cabTop = Math.min(3.3, boxTop - 0.5);
  const plateTex = cache.texture(`plate|${v.registration}`, () => plateTexture(v.registration));
  const plateMat = cache.m(`plate|${v.registration}`, () => new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.45, metalness: 0.1 }));

  let cabMount: THREE.Group | null = null;
  if (isTrailer) {
    // --- Släpvagnsram, dragstång / A-dragstång, kopplingsögla, stödben och tryckluftsslangar ---
    const frameStart = front - 0.12;
    const frameLen = Math.max(1.0, rearEnd - frameStart);
    for (const s of [-1, 1]) {
      body.add(mesh(cache.box(frameLen, 0.26, 0.085), frameMat, frameStart + frameLen / 2, 0.96, s * (railSpan / 2)));
    }
    for (let cx = frameStart + 0.5; cx < rearEnd - 0.5; cx += 1.8) {
      body.add(mesh(cache.box(0.11, 0.2, railSpan - 0.08), frameMat, cx, 0.96, 0, false));
    }
    // A-formad dragstång framför skåpet fram till kopplingsöglan
    const hitchX = v.category === 'center_axle_trailer' ? 0 : Math.min(-1.8, front - 2.1);
    const hitchY = 0.52;
    const barAnchorX = Math.max(hitchX + 0.8, front + 0.1);
    const barLen = Math.hypot(barAnchorX - hitchX, 0.36);
    const barAng = Math.atan2(0.36, barAnchorX - hitchX);
    for (const s of [-1, 1]) {
      const bar = mesh(cache.box(barLen, 0.09, 0.09), frameMat, (hitchX + barAnchorX) / 2, hitchY + 0.06, s * 0.18);
      bar.rotation.y = s * barAng;
      body.add(bar);
    }
    // Kopplingsögla (50 mm VBG-ögla) + stödben när släpet står vid kajen
    body.add(mesh(cache.cyl(0.08, 0.055, 16), chrome, hitchX, hitchY, 0, false));
    if (v.category === 'center_axle_trailer') {
      body.add(mesh(cache.box(0.12, hitchY, 0.12), dark, hitchX + 1.15, hitchY / 2, 0));
      body.add(mesh(cache.box(0.36, 0.04, 0.36), dark, hitchX + 1.15, 0.02, 0, false));
    }
    // Sidoskydd mellan axlar eller längs släpets rambalk
    const firstW = geo.wheels[0];
    const lastW = geo.wheels.at(-1);
    if (firstW && lastW && lastW.x - firstW.x > 3.0) {
      const sx0 = firstW.x + firstW.R + 0.5;
      const sx1 = lastW.x - lastW.R - 1.8;
      if (sx1 - sx0 > 0.8) {
        for (const s of [-1, 1]) {
          for (const y of [0.48, 0.78]) body.add(mesh(cache.box(sx1 - sx0, 0.08, 0.04), alu, (sx0 + sx1) / 2, y, s * (EW / 2 - 0.08)));
        }
      }
    }
  } else {
    // --- Hytt (generisk modern förarhytt med utvändig 4-punkts luftfjädring) ---
    cabMount = new THREE.Group();
    cabMount.position.set(cabX0 + cabLen / 2, cabBottom, 0);
    const cabInner = new THREE.Group();
    cabInner.position.set(-(cabX0 + cabLen / 2), -cabBottom, 0);
    cabMount.add(cabInner);
    body.add(cabMount);

    const cab = mesh(new RoundedBoxGeometry(cabLen, cabTop - cabBottom, cabW, 4, 0.12), paint, cabX0 + cabLen / 2, (cabBottom + cabTop) / 2, 0);
    cabInner.add(cab);
    // Vindruta (lätt lutande), sidorutor, solskydd och animerade vindrutetorkare
    const ws = mesh(cache.box(0.05, 0.95, cabW - 0.22), glass, cabX0 - 0.015, cabTop - 0.62, 0, false);
    ws.rotation.z = 0.08;
    cabInner.add(ws);
    cabInner.add(mesh(cache.box(0.25, 0.08, cabW - 0.1), dark, cabX0 + 0.04, cabTop - 0.05, 0));
    for (const wz of [0.58, -0.34]) {
      const wp = new THREE.Group();
      wp.position.set(cabX0 - 0.05, cabTop - 1.04, wz);
      wp.rotation.z = 0.08;
      // Torkararm + gummiblad som sveper över rutan kring X-axeln
      wp.add(mesh(cache.box(0.018, 0.52, 0.016), dark, 0, 0.26, 0, false));
      wp.add(mesh(cache.box(0.022, 0.56, 0.024), black, -0.008, 0.34, 0, false));
      cabInner.add(noPick(wp));
      wipers.push(wp);
    }
    // Takljusbåge i polerat rostfritt med 4 runda LED-extraljus (glöder med selektiv HDR-bloom i mörker)
    const barY = cabTop + 0.14;
    cabInner.add(mesh(cache.cyl(0.028, cabW - 0.44, 14).clone().rotateX(Math.PI / 2), chrome, cabX0 + 0.24, barY, 0, false));
    for (const s of [-1, 1]) {
      cabInner.add(mesh(cache.cyl(0.025, 0.16, 10), chrome, cabX0 + 0.28, cabTop + 0.06, s * (cabW / 2 - 0.28), false));
    }
    for (const lz of [-0.62, -0.22, 0.22, 0.62]) {
      cabInner.add(mesh(cache.cyl(0.095, 0.08, 16).clone().rotateZ(Math.PI / 2), dark, cabX0 + 0.22, barY + 0.04, lz, false));
      cabInner.add(mesh(cache.cyl(0.082, 0.018, 16).clone().rotateZ(Math.PI / 2), headLamp, cabX0 + 0.175, barY + 0.04, lz, false));
    }
    // Utvändig luftintagssnorkel bakom högra hyttväggen
    cabInner.add(mesh(cache.box(0.16, cabTop - cabBottom - 0.15, 0.22), dark, cabBack - 0.06, (cabBottom + cabTop) / 2 + 0.05, -(cabW / 2 - 0.18)));
    for (const s of [-1, 1]) {
      cabInner.add(mesh(cache.box(0.95, 0.62, 0.03), glass, cabX0 + 0.62, cabTop - 0.65, s * (cabW / 2 + 0.005), false));
      // Dörrens skarvar + infällt dörrhandtag
      cabInner.add(mesh(cache.box(0.02, cabTop - cabBottom - 0.3, 0.02), dark, cabX0 + 1.25, (cabBottom + cabTop) / 2 - 0.1, s * (cabW / 2 + 0.008), false));
      cabInner.add(mesh(cache.box(0.14, 0.045, 0.03), dark, cabX0 + 1.06, 1.48, s * (cabW / 2 + 0.016), false));
      // Backspeglar på dubbelarm (huvudspegel + vidvinkel)
      const armTop = mesh(cache.box(0.05, 0.04, 0.32), dark, cabX0 + 0.12, cabTop - 0.32, s * (cabW / 2 + 0.16));
      const armBot = mesh(cache.box(0.045, 0.035, 0.3), dark, cabX0 + 0.14, cabTop - 0.82, s * (cabW / 2 + 0.15));
      const mirror = mesh(cache.box(0.1, 0.48, 0.22), dark, cabX0 + 0.1, cabTop - 0.58, s * (cabW / 2 + 0.32));
      const mirrorGlass = mesh(cache.box(0.015, 0.42, 0.18), chrome, cabX0 + 0.152, cabTop - 0.58, s * (cabW / 2 + 0.32), false);
      cabInner.add(armTop, armBot, mirror, mirrorGlass);
      // Insteg
      cabInner.add(mesh(cache.box(0.42, 0.05, 0.22), chrome, cabX0 + 0.75, 0.62, s * (cabW / 2 - 0.08)));
      cabInner.add(mesh(cache.box(0.42, 0.05, 0.22), chrome, cabX0 + 0.75, 0.92, s * (cabW / 2 - 0.05)));
      // Strålkastare, dimljus i stötfångaren, främre hörnblinkers + sidorepeater och ljuskägla för kväll/natt
      const turnMat = s > 0 ? turnLampL : turnLampR;
      cabInner.add(mesh(cache.box(0.05, 0.16, 0.42), headLamp, cabX0 - 0.03, 1.05, s * (cabW / 2 - 0.33), false));
      cabInner.add(mesh(cache.box(0.045, 0.08, 0.18), headLamp, cabX0 - 0.052, 0.72, s * (cabW / 2 - 0.32), false));
      cabInner.add(mesh(cache.box(0.055, 0.075, 0.14), turnMat, cabX0 - 0.028, 0.93, s * (cabW / 2 - 0.14), false));
      cabInner.add(mesh(cache.box(0.09, 0.045, 0.025), turnMat, cabX0 + 0.42, 1.18, s * (cabW / 2 + 0.012), false));
      const beamLen = 14;
      const beamTilt = 0.055;
      const beam = mesh(
        beamGeo,
        beamMat,
        cabX0 - 0.05 - (beamLen / 2) * Math.cos(beamTilt),
        1.05 - (beamLen / 2) * Math.sin(beamTilt),
        s * (cabW / 2 - 0.33),
        false,
      );
      beam.rotation.z = -Math.PI / 2 + beamTilt;
      headBeamMeshes.push(beam);
      cabInner.add(noPick(beam));
      // Hjulhus fram (sitter i chassiramen och uppdateras av Axellabbet)
      const arch = mesh(cache.box(1.25, 0.12, 0.42), black, geo.wheels[0]?.x ?? 0, (geo.wheels[0]?.R ?? 0.5) * 2 + 0.08, s * (cabW / 2 - 0.2));
      frontArches.push(arch);
      body.add(arch);
    }
    // Trottoarspegel (närspegel) ovanför höger sidoruta (lagkrav klass V/VI på tung lastbil)
    cabInner.add(mesh(cache.box(0.18, 0.12, 0.12), dark, cabX0 + 0.62, cabTop - 0.16, -(cabW / 2 + 0.14), false));
    // Grill, stötfångare, takmarkeringsljus och svensk registreringsskylt fram
    cabInner.add(mesh(cache.box(0.05, 0.75, cabW - 0.5), dark, cabX0 - 0.02, 1.62, 0));
    for (let k = 0; k < 5; k++) cabInner.add(mesh(cache.box(0.06, 0.035, cabW - 0.56), chrome, cabX0 - 0.035, 1.34 + k * 0.13, 0, false));
    cabInner.add(mesh(cache.box(0.3, 0.38, EW - 0.05), dark, cabX0 + 0.1, 0.78, 0));
    for (const s of [-1, 1]) cabInner.add(mesh(cache.box(0.04, 0.05, 0.12), headLamp, cabX0 - 0.015, cabTop - 0.05, s * (cabW / 2 - 0.25), false));
    const frontPlate = mesh(cache.plane(0.52, 0.13), plateMat, cabX0 - 0.055, 0.72, 0, false);
    frontPlate.rotation.y = -Math.PI / 2;
    cabInner.add(noPick(frontPlate));
    // Takspoiler upp mot skåpets höjd
    if (boxTop - cabTop > 0.25) {
      const shape = new THREE.Shape();
      const sl = Math.min(1.7, cabLen - 0.2);
      shape.moveTo(0, 0);
      shape.lineTo(sl, 0);
      shape.lineTo(sl, boxTop - cabTop - 0.08);
      shape.lineTo(sl * 0.35, boxTop - cabTop - 0.12);
      shape.closePath();
      const sg = new THREE.ExtrudeGeometry(shape, { depth: cabW - 0.25, bevelEnabled: false });
      sg.translate(0, 0, -(cabW - 0.25) / 2);
      cabInner.add(mesh(sg, paint, cabBack - sl - 0.02, cabTop - 0.02, 0));
    }

    // --- Ram, tvärbalkar, växellåda, kardanaxel, ljuddämpare, LNG-/dieseltank och underkörningsskydd ---
    for (const s of [-1, 1]) body.add(mesh(cache.box(rearEnd - cabX0 - 0.4, 0.27, 0.08), frameMat, (rearEnd + cabX0 + 0.4) / 2, 0.98, s * (railSpan / 2)));
    for (let cx = 0.4; cx < rearEnd - 0.6; cx += 1.65) {
      body.add(mesh(cache.box(0.11, 0.21, railSpan - 0.08), frameMat, cx, 0.98, 0, false));
    }
    // Växellådshus + roterande kardanaxel (propShaft) med knutkors fram till drivaxelns diffklump
    const drivenAxleSpec = v.axles.find((a) => a.driven);
    const driveAxX = (drivenAxleSpec?.position_mm ?? 4700) / 1000;
    const driveR = geo.wheels.find((w) => w.id === drivenAxleSpec?.id)?.R ?? 0.5;
    body.add(mesh(cache.box(0.72, 0.34, 0.42), frameMat, 0.78, 0.78, 0));
    const xShaft0 = 1.16;
    const xShaft1 = Math.max(xShaft0 + 0.5, driveAxX - 0.28);
    const yShaft0 = 0.76;
    const yShaft1 = driveR + 0.02;
    const shaftDx = xShaft1 - xShaft0;
    const shaftDy = yShaft1 - yShaft0;
    const shaftLen = Math.hypot(shaftDx, shaftDy);
    const shaftCarrier = new THREE.Group();
    shaftCarrier.position.set((xShaft0 + xShaft1) / 2, (yShaft0 + yShaft1) / 2, 0);
    shaftCarrier.rotation.z = Math.atan2(shaftDy, shaftDx);
    shaftCarrier.userData = { x0: xShaft0, y0: yShaft0, y1: yShaft1, baseLen: shaftLen };
    propShaftCarrier = shaftCarrier;
    propShaft.add(mesh(cache.cyl(0.048, shaftLen, 14).clone().rotateZ(Math.PI / 2), frameMat, 0, 0, 0));
    // Knutkors-gafflar i båda ändar så rotationen kring X syns tydligt under chassit
    for (const ex of [-shaftLen / 2 + 0.09, shaftLen / 2 - 0.09]) {
      propShaft.add(mesh(cache.box(0.11, 0.14, 0.045), dark, ex, 0, 0, false));
      propShaft.add(mesh(cache.box(0.11, 0.045, 0.14), frameMat, ex, 0, 0, false));
    }
    shaftCarrier.add(propShaft);
    rig.add(shaftCarrier);

    // Bränsletank: rostfri vakuumisolerad LNG-kryotank om motorn är verifierad LNG (CMO123), annars aluminiumtank
    const tankLen = Math.min(1.8, Math.max(0.8, geo.wheels[1] ? geo.wheels[1].x - geo.wheels[1].R - 1.3 : 1.5));
    const isLng = /lng/i.test(v.powertrain?.engine ?? '');
    const tankZ = -(railSpan / 2 + 0.38);
    body.add(mesh(cache.cyl(isLng ? 0.34 : 0.32, tankLen, 28).clone().rotateZ(Math.PI / 2), isLng ? chrome : alu, 1.0 + tankLen / 2, 0.72, tankZ));
    if (isLng) {
      // Skyddsbur + armaturskåp + blå LNG-dekal på kryotanken
      body.add(mesh(cache.box(0.32, 0.36, 0.24), dark, 1.05, 0.72, tankZ - 0.26));
      const lngMat = cache.m('lngBadge', () => new THREE.MeshStandardMaterial({ map: lngBadgeTexture(), roughness: 0.35, metalness: 0.1 }));
      const lngSign = mesh(cache.plane(0.46, 0.17), lngMat, 1.0 + tankLen * 0.58, 0.72, tankZ - 0.345, false);
      lngSign.rotation.y = Math.PI;
      body.add(noPick(lngSign));
    }
    body.add(mesh(cache.box(0.62, 0.44, 0.46), alu, 0.62, 0.68, -(railSpan / 2 + 0.34)));
    body.add(mesh(cache.box(0.8, 0.5, 0.45), dark, 1.5, 0.75, railSpan / 2 + 0.3));
    // Två tryckluftstankar under vänster rambalk
    for (const ay of [0.62, 0.86]) {
      body.add(mesh(cache.cyl(0.11, 0.68, 16).clone().rotateZ(Math.PI / 2), dark, 2.38, ay, railSpan / 2 + 0.22));
    }
    // Sidoskydd mellan axlarna
    const a2 = geo.wheels[1];
    if (a2) {
      const x0 = geo.wheels[0]!.x + geo.wheels[0]!.R + 0.25;
      const x1 = a2.x - a2.R - 0.2;
      for (const s of [-1, 1])
        for (const y of [0.5, 0.82]) body.add(mesh(cache.box(Math.max(0.2, x1 - x0), 0.08, 0.04), alu, (x0 + x1) / 2, y, s * (EW / 2 - 0.08)));
    }
  }
  const rearLamp =
    matLib?.brakeLight ??
    cache.std(0xb81414, { emissive: 0xff1e18, emissiveIntensity: 0.28, roughness: 0.28, toneMapped: false });
  // Bakre underkörningsskydd, baklyktor, vita backljus, skylt bak och eventuell dragkoppling
  body.add(mesh(cache.box(0.12, 0.12, EW - 0.25), frameMat, rearEnd - 0.25, 0.5, 0));
  const rearPlate = mesh(cache.plane(0.52, 0.13), plateMat, rearEnd - 0.185, 0.5, 0, false);
  rearPlate.rotation.y = Math.PI / 2;
  body.add(noPick(rearPlate));
  if (v.coupling && v.coupling.kind !== 'none') {
    body.add(mesh(cache.box(0.16, 0.18, 0.9), frameMat, rearEnd - 0.28, 0.68, 0));
    body.add(mesh(cache.cyl(0.075, 0.22, 14).clone().rotateZ(Math.PI / 2), cache.std(0x282d33, { metalness: 0.7, roughness: 0.35 }), rearEnd - 0.12, 0.68, 0));
  }
  for (const s of [-1, 1]) {
    const turnMat = s > 0 ? turnLampL : turnLampR;
    body.add(mesh(cache.box(0.1, 0.5, 0.08), frameMat, rearEnd - 0.3, 0.75, s * 0.5));
    body.add(mesh(cache.box(0.06, 0.18, 0.42), rearLamp, rearEnd - 0.18, 0.72, s * (EW / 2 - 0.35), false));
    body.add(mesh(cache.box(0.05, 0.08, 0.12), reverseLamp, rearEnd - 0.18, 0.58, s * (EW / 2 - 0.35), false));
    body.add(mesh(cache.box(0.06, 0.1, 0.12), turnMat, rearEnd - 0.18, 0.72, s * (EW / 2 - 0.62), false));
    // Bakre LED-arbets-/backstrålkastare (tänds med Arbetsljus-knappen för kvälls-/nattbackning och VBG-koppling)
    body.add(mesh(cache.box(0.06, 0.06, 0.14), workLamp, rearEnd - 0.16, floorY - 0.12, s * (EW / 2 - 0.22), false));
    const wb = mesh(cache.cone(1.5, 6.2, 16), workBeam, rearEnd + 2.8, Math.max(0.45, floorY - 0.55), s * (EW / 2 - 0.05), false);
    wb.rotation.z = Math.PI / 2 - 0.22;
    wb.rotation.y = -s * 0.18;
    body.add(noPick(wb));
  }

  // --- Skåp ELLER Dragbilschassi med skjutbar vändskiva (v.category === 'tractor') ---
  const xb0 = front - 0.08;
  const xb1 = rearEnd;
  const bl = xb1 - xb0;
  const tWall = Math.max(0.03, (EW - W) / 2);
  const wallH = boxTop - floorY;
  const boxPaint =
    matLib?.boxPaint ??
    cache.m(
      'boxPaint',
      () => new THREE.MeshPhysicalMaterial({ color: 0xf3f4f1, metalness: 0.15, roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.1, envMapIntensity: 1.15 }),
    );
  const ghost = cache.std(0xcfe0f0, { transparent: true, opacity: 0.1, depthWrite: false, roughness: 0.3 });
  const panels: CutPanel[] = [];
  const doubleDeckGroup = new THREE.Group();
  const thermoWallGroup = new THREE.Group();
  body.add(doubleDeckGroup, thermoWallGroup);
  const doors = { left: new THREE.Group(), right: new THREE.Group() };
  let sideWallFold: TruckModel['sideWallFold'] = null;

  if (v.category === 'tractor') {
    // 6×4 Tandemdragbil: gångbord i durkaluminium bakom hytten, skjutbar vändskiva vid coupling.position_mm,
    // luft-/EBS-spiralslangar (röd/gul/svart) och dubbla bakskärmar.
    const fwX = (v.coupling?.position_mm ?? 3585) / 1000;
    const catStart = Math.max(1.05, geo.cabBack + 0.1);
    const catEnd = Math.max(catStart + 0.6, fwX - 0.62);
    const checkerTex = cache.texture('tractorCatwalk', checkerPlateTexture);
    const catMat = cache.m('tractorCatwalkMat', () => new THREE.MeshStandardMaterial({ map: checkerTex, metalness: 0.62, roughness: 0.42 }));
    body.add(mesh(cache.box(catEnd - catStart, 0.04, railSpan + 0.34), catMat, (catStart + catEnd) / 2, 1.07, 0));

    // Skjutskenor för flyttbar vändskiva längs rambalkarna (synlig slaglängd i Axellabbet)
    const railSlideLen = 1.35;
    for (const s of [-1, 1]) {
      body.add(mesh(cache.box(railSlideLen, 0.07, 0.12), frameMat, Math.max(2.9, fwX + 0.1), 1.09, s * (railSpan / 2)));
    }

    // Gjutjärns-vändskiva (JOST-typ) exakt vid coupling.position_mm
    const fwMat = cache.std(0x23272d, { metalness: 0.68, roughness: 0.46 });
    const fwGroup = new THREE.Group();
    fwGroup.position.set(fwX, 1.19, 0);
    // Vändskiveplatta (cirkelskiva med avfasad bakre V-öppning + fästbockar)
    fwGroup.add(mesh(cache.cyl(0.49, 0.075, 28), fwMat, 0, 0.03, 0));
    // V-käft bakåt (+X)
    fwGroup.add(mesh(cache.box(0.42, 0.072, 0.24), fwMat, 0.3, 0.03, -0.26));
    fwGroup.add(mesh(cache.box(0.42, 0.072, 0.24), fwMat, 0.3, 0.03, 0.26));
    // Låshandtag åt höger (−Z)
    fwGroup.add(mesh(cache.cyl(0.018, 0.48, 8).clone().rotateX(Math.PI / 2), chrome, 0.02, 0.0, -0.52, false));
    // Vaggningsfästen ned mot skenorna
    for (const s of [-1, 1]) {
      fwGroup.add(mesh(cache.box(0.28, 0.14, 0.12), dark, 0, -0.06, s * (railSpan / 2)));
    }
    body.add(fwGroup);

    // Slangbåge bakom hytten med suzie-spiralslangar (röd nödbroms, gul manöver, svart EBS)
    const gantryX = catStart + 0.16;
    for (const s of [-1, 1]) {
      body.add(mesh(cache.cyl(0.03, 1.45, 10), frameMat, gantryX, 1.78, s * 0.48, false));
    }
    body.add(mesh(cache.cyl(0.03, 1.0, 10).clone().rotateX(Math.PI / 2), frameMat, gantryX, 2.48, 0, false));
    const hoseSpecs: [number, number][] = [
      [0xc92a2a, -0.24],
      [0xeab308, 0],
      [0x1e2228, 0.24],
    ];
    for (const [col, hz] of hoseSpecs) {
      const hMat = cache.std(col, { roughness: 0.45, metalness: 0.15 });
      for (let k = 0; k < 7; k++) {
        body.add(noPick(mesh(cache.cyl(0.045, 0.022, 10), hMat, gantryX + 0.14 + k * 0.03, 2.28 - k * 0.14, hz, false)));
      }
    }

    // Skärmar över drivboggin på dragbilen
    const rearW = geo.wheels.slice(1);
    if (rearW.length >= 2) {
      const x0 = rearW[0]!.x - rearW[0]!.R - 0.12;
      const x1 = rearW[rearW.length - 1]!.x + rearW[rearW.length - 1]!.R + 0.12;
      const topY = Math.max(...rearW.map((w) => w.R * 2)) + 0.09;
      for (const s of [-1, 1]) {
        body.add(mesh(cache.box(x1 - x0, 0.04, 0.68), dark, (x0 + x1) / 2, topY, s * (EW / 2 - 0.36)));
      }
    }
  } else {
  const panel = (g: THREE.BufferGeometry, x: number, y: number, z: number, normal: THREE.Vector3 | null) => {
    const m = mesh(g, boxPaint, x, y, z);
    body.add(m);
    panels.push({ mesh: m, normal, center: new THREE.Vector3(x, y, z), solid: boxPaint, ghost });
    return m;
  };
  // Golv och underrede. Flakgolvet är mörk räfflad plywood med infällda EN 12640 surrningsöglor & sparklister.
  const floorTex = cache.texture('cargoFloor', cargoFloorTexture);
  const floorMat = cache.m('cargoFloor', () => new THREE.MeshStandardMaterial({ color: 0xffffff, map: floorTex, roughness: 0.92 }));
  body.add(mesh(cache.box(L, 0.06, W), floorMat, front + L / 2, floorY - 0.03, 0));
  body.add(mesh(cache.box(bl, 0.14, EW), frameMat, xb0 + bl / 2, floorY - 0.13, 0));
  // Infällda EN 12640 golvsurrningsöglor längs båda ytterkanterna (1,0 m delning) + invändiga aluminiumsparklister
  for (const s of [-1, 1]) {
    body.add(noPick(mesh(cache.box(L - 0.04, 0.16, 0.015), alu, front + L / 2, floorY + 0.08, s * (W / 2 - 0.008), false)));
    for (let ux = 0.45; ux <= L - 0.35; ux += 1.0) {
      body.add(noPick(mesh(cache.box(0.085, 0.008, 0.075), frameMat, front + ux, floorY + 0.004, s * (W / 2 - 0.045), false)));
      body.add(noPick(mesh(cache.box(0.04, 0.014, 0.038), chrome, front + ux, floorY + 0.009, s * (W / 2 - 0.045), false)));
    }
  }
  // Invändiga LED-takarmaturer i skåpet
  const interiorLightMat = cache.std(0xf4f8ff, { emissive: 0xe6f0ff, emissiveIntensity: 0.45, roughness: 0.3 });
  for (let ux = 1.1; ux < L - 0.6; ux += 2.2) {
    body.add(noPick(mesh(cache.box(0.55, 0.025, 0.12), interiorLightMat, front + ux, boxTop - tWall - 0.015, 0, false)));
  }
  for (let x = xb0 + 0.3; x < xb1 - 0.1; x += 0.55) body.add(mesh(cache.box(0.06, 0.16, EW - 0.1), frameMat, x, floorY - 0.26, 0, false));
  // Väggar och tak (genomskärs mot kameran)
  const leftWallPanel = panel(cache.box(bl, wallH, tWall), xb0 + bl / 2, floorY + wallH / 2, EW / 2 - tWall / 2, new THREE.Vector3(0, 0, 1));
  panel(cache.box(bl, wallH, tWall), xb0 + bl / 2, floorY + wallH / 2, -EW / 2 + tWall / 2, new THREE.Vector3(0, 0, -1));
  panel(cache.box(tWall, wallH, EW), xb0 + tWall / 2, floorY + wallH / 2, 0, new THREE.Vector3(-1, 0, 0));
  panel(cache.box(bl, tWall, EW), xb0 + bl / 2, boxTop - tWall / 2, 0, null);
  // Sidomarkeringsljus (orange) och reflexband/konturmarkering (ECE 104) längs skåpets nederkant
  const reflSide = cache.std(0xf3f5f8, { emissive: 0xd0d8e0, emissiveIntensity: 0.18, roughness: 0.25, metalness: 0.3 });
  const reflRear = cache.std(0xe02828, { emissive: 0xb81818, emissiveIntensity: 0.25, roughness: 0.25, metalness: 0.3 });
  for (const s of [-1, 1]) {
    body.add(noPick(mesh(cache.box(bl - 0.3, 0.05, 0.012), reflSide, xb0 + bl / 2, floorY - 0.05, s * (EW / 2 + 0.006), false)));
    body.add(noPick(mesh(cache.box(0.012, wallH - 0.2, 0.05), reflRear, xb1 + 0.008, floorY + wallH / 2, s * (EW / 2 - 0.045), false)));
  }
  body.add(noPick(mesh(cache.box(0.012, 0.05, EW - 0.12), reflRear, xb1 + 0.008, boxTop - 0.05, 0, false)));
  for (let x = xb0 + 0.6; x < xb1 - 0.3; x += 1.8)
    for (const s of [-1, 1]) body.add(mesh(cache.box(0.1, 0.05, 0.03), markerLamp, x, floorY - 0.15, s * (EW / 2 + 0.01), false));
  // Öppningsbar sida: skarvar på väggens utsida + 4-bladig animerad viksida (vänster)
  const seam = cache.std(0x9aa3ab, { roughness: 0.6 });
  const leftSeamMeshes: THREE.Object3D[] = [];
  for (const [side, open] of [
    [1, v.bodyAccess?.left === true],
    [-1, v.bodyAccess?.right === true],
  ] as [number, boolean][])
    if (open) {
      const z = side * (EW / 2 + 0.004);
      for (const x of [front + 0.1, front + L * 0.25, front + L * 0.5, front + L * 0.75, front + L - 0.1]) {
        const sm = noPick(mesh(cache.box(0.03, wallH - 0.2, 0.01), seam, x, floorY + wallH / 2, z, false));
        body.add(sm);
        if (side === 1) leftSeamMeshes.push(sm);
      }
      const smTop = noPick(mesh(cache.box(L - 0.2, 0.03, 0.01), seam, front + L / 2, boxTop - 0.12, z, false));
      const smBot = noPick(mesh(cache.box(L - 0.2, 0.03, 0.01), seam, front + L / 2, floorY + 0.1, z, false));
      body.add(smTop, smBot);
      if (side === 1) leftSeamMeshes.push(smTop, smBot);
    }
  if (v.bodyAccess?.left === true) {
    const foldGroup = new THREE.Group();
    foldGroup.position.set(xb0, floorY + wallH / 2, EW / 2 - tWall / 2);
    foldGroup.visible = false;
    const leaves: THREE.Group[] = [];
    const leafW = bl / 4;
    let parent: THREE.Object3D = foldGroup;
    for (let i = 0; i < 4; i++) {
      const leaf = new THREE.Group();
      leaf.position.set(i === 0 ? 0 : leafW, 0, 0);
      leaf.add(mesh(cache.box(leafW - 0.015, wallH - 0.06, tWall), boxPaint, leafW / 2, 0, 0));
      leaf.add(mesh(cache.box(0.035, wallH - 0.04, tWall + 0.012), alu, leafW - 0.015, 0, 0, false));
      if (i % 2 === 1) {
        leaf.add(mesh(cache.cyl(0.014, wallH * 0.55, 8), chrome, leafW * 0.5, -0.1, tWall / 2 + 0.02, false));
      }
      parent.add(leaf);
      leaves.push(leaf);
      parent = leaf;
    }
    body.add(noPick(foldGroup));
    sideWallFold = { leftPanel: leftWallPanel, seamMeshes: leftSeamMeshes, group: foldGroup, leaves };
  }
  // Bakportal
  const portal = cache.std(0x7d868f, { metalness: 0.6, roughness: 0.35 });
  for (const s of [-1, 1]) body.add(mesh(cache.box(0.1, wallH, 0.1), portal, xb1 - 0.05, floorY + wallH / 2, s * (EW / 2 - 0.05)));
  body.add(mesh(cache.box(0.1, 0.18, EW), portal, xb1 - 0.05, boxTop - 0.09, 0));
  body.add(mesh(cache.box(0.12, 0.1, EW), portal, xb1 - 0.06, floorY - 0.05, 0));
  // Bakdörrar (gångjärn ytterst, öppnas 270° mot sidorna)
  const doorH = wallH - 0.25;
  for (const [g, s] of [
    [doors.left, 1],
    [doors.right, -1],
  ] as [THREE.Group, number][]) {
    g.position.set(xb1 + 0.02, floorY + 0.06 + doorH / 2, s * (EW / 2 + 0.03));
    const d = mesh(cache.box(0.05, doorH, EW / 2 - 0.04), boxPaint, 0, 0, -s * (EW / 4 - 0.02));
    g.add(d);
    // Låsstänger
    for (const k of [0.25, 0.7]) g.add(mesh(cache.cyl(0.018, doorH - 0.1, 10), chrome, 0.04, 0, -s * (EW / 2 - 0.04) * k));
    body.add(g);
  }
  }

  // --- Hjul, axelbalkar, diffklump, luftbälgar / bladfjädrar, bromsklockor & bromsok ---
  const caliperMat = cache.std(0x3a4048, { metalness: 0.68, roughness: 0.42 });
  const axles: TruckModel['axles'] = [];
  for (const w of geo.wheels) {
    const axleProfile = v.axles.find((a) => a.id === w.id);
    const isDriven = axleProfile?.driven === true;
    const isAir = axleProfile?.airSuspension === true || w.x > 1.2;
    const group = new THREE.Group();
    group.position.set(w.x, w.R, 0);

    // Axelbalk mellan hjulnaven + diffklump på drivaxeln (ger djup kontakt-AO i n8ao under chassit!)
    const beamSpan = Math.max(0.8, w.track - w.width * 0.65);
    group.add(mesh(cache.cyl(isDriven ? 0.072 : 0.056, beamSpan, 14).clone().rotateX(Math.PI / 2), frameMat, 0, isDriven ? 0 : -0.04, 0));
    if (isDriven) {
      group.add(mesh(cache.sphere(0.21), frameMat, 0, 0, 0));
      group.add(mesh(cache.cyl(0.11, 0.28, 14).clone().rotateZ(Math.PI / 2), frameMat, -0.16, 0.01, 0));
    }

    const spinners: THREE.Object3D[] = [];
    const wheels: TruckWheelRig[] = [];
    for (const s of [-1, 1]) {
      // Luftbälgar (bakaxlar) eller parabelbladfjädrar (framaxel) + pneumatiska bromsklockor
      const suspZ = s * (railSpan / 2 + 0.02);
      if (isAir) {
        for (const dx of [-0.22, 0.22]) {
          group.add(mesh(cache.cyl(0.135, 0.24, 16), black, dx, 0.28, suspZ));
          group.add(mesh(cache.cyl(0.142, 0.03, 16), frameMat, dx, 0.41, suspZ, false));
        }
        group.add(mesh(cache.box(0.68, 0.065, 0.11), frameMat, 0, 0.13, suspZ));
      } else {
        group.add(mesh(cache.box(1.32, 0.055, 0.09), frameMat, 0, 0.22, suspZ));
      }
      // Pneumatisk bromsklocka (membrancylinder) på insidan av spindeln
      group.add(mesh(cache.cyl(0.085, 0.16, 14).clone().rotateZ(Math.PI / 2), dark, 0.16, 0.09, s * (w.track / 2 - w.width * 0.45 - 0.12)));

      // 3-nivåers hjulupphängning: pivot (styrning + lyft) → squish (fysisk däcknedfjädring δ_z) → sp (rullrotation)
      const pivot = new THREE.Group();
      pivot.position.z = (s * w.track) / 2;
      // Fast bromsok som omsluter bromsskivans över-/bakkant (följer styrningen men snurrar aldrig med hjulet!)
      const innerOffsetZ = -s * (w.twin ? w.width * 0.36 : w.width * 0.28);
      pivot.add(mesh(cache.box(0.21, 0.16, 0.13), caliperMat, 0.13, w.R * 0.29, innerOffsetZ, false));

      const squish = new THREE.Group();
      const sp = new THREE.Group();
      // Liten teckenbevarande z-förskjutning så befintliga kontroller `sp.position.z >= 0` alltid ser vänster (+Z) vs höger (−Z)
      sp.position.z = s * 1e-4;
      sp.userData.side = s > 0 ? 'left' : 'right';

      if (w.twin) {
        const tw = (w.width - 0.03) / 2;
        const outer = wheel(cache, w.R, tw, true, matLib, false);
        outer.position.z = s * (tw / 2 + 0.015);
        const inner = wheel(cache, w.R, tw, false, matLib, true);
        inner.position.z = -s * (tw / 2 + 0.015);
        if (s < 0) {
          outer.rotation.y = Math.PI;
          inner.rotation.y = Math.PI;
        }
        sp.add(outer, inner);
      } else {
        const wh = wheel(cache, w.R, w.width, true, matLib, true);
        if (s < 0) wh.rotation.y = Math.PI;
        sp.add(wh);
      }
      squish.add(sp);
      pivot.add(squish);
      group.add(pivot);

      spinners.push(sp);
      wheels.push({ side: s > 0 ? 'left' : 'right', twin: w.twin, pivot, squish, spinner: sp });
    }
    // Stänkskärm över bakhjul (sparas i fenders för live-uppdatering i Axellabbet)
    const fenders: THREE.Object3D[] = [];
    if (w.id === geo.wheels[0]?.id && frontArches.length) {
      fenders.push(...frontArches);
    } else if (w.x > 1) {
      for (const s of [-1, 1]) {
        const f = mesh(cache.box(w.R * 2.3, 0.04, w.width + 0.12), black, w.x, w.R * 2 + 0.12, (s * w.track) / 2);
        fenders.push(f);
        body.add(f);
      }
    }
    rig.add(group);
    axles.push({ id: w.id, group, spinners, wheels, fenders, R: w.R, x: w.x });
  }
  // Stänklappar bakom sista axeln
  const last = geo.wheels.at(-1)!;
  for (const s of [-1, 1]) {
    const fl = mesh(cache.box(0.02, 0.55, last.width + 0.05), black, last.x + last.R + 0.12, 0.42, (s * last.track) / 2, false);
    rearFlaps.push(fl);
    body.add(fl);
  }

  // --- 1:a-persons förarplats (visas i Hyttvy under provkörning – ej för släp eller Kajport B-motpart) ---
  const cabInterior = new THREE.Group();
  cabInterior.visible = false;
  const steeringWheel = new THREE.Group();
  const dashboard = !isTrailer && !opts?.companion && typeof document !== 'undefined' ? createDashboardDisplay() : null;
  const liveDashMat = dashboard
    ? new THREE.MeshStandardMaterial({
        map: dashboard.texture,
        emissive: 0xffffff,
        emissiveMap: dashboard.texture,
        emissiveIntensity: 0.95,
        roughness: 0.22,
      })
    : null;
  const sideDisplay = !isTrailer && !opts?.companion && typeof document !== 'undefined' ? createSideDisplay() : null;
  const liveSideMat = sideDisplay
    ? new THREE.MeshStandardMaterial({
        map: sideDisplay.texture,
        emissive: 0xffffff,
        emissiveMap: sideDisplay.texture,
        emissiveIntensity: 0.92,
        roughness: 0.2,
      })
    : null;
  if (!isTrailer) {
    const dashMat = cache.std(0x161a20, { roughness: 0.78, metalness: 0.12 });
    const rimLeather = cache.std(0x111418, { roughness: 0.55, metalness: 0.18 });
    const dashScreen = cache.std(0x0b1624, { emissive: 0x1f6feb, emissiveIntensity: 0.55, roughness: 0.25 });
    const eyeX = -fo - 0.1;
    // Instrumentbräda + kombiinstrumentkåpa + live-display + sekundär skärm + A-stolpar + övre solskyddsram
    // Placerade så att både 3D-mätartavlan och sekundärdisplayen hamnar helt i siktfältet ovanför rattkransen i Hyttvy
    cabInterior.add(mesh(cache.box(0.38, 0.18, cabW - 0.16), dashMat, eyeX - 0.74, 2.08, 0, false));
    cabInterior.add(mesh(cache.box(0.18, 0.165, 0.46), dashMat, eyeX - 0.735, 2.24, 0.52, false));
    const clusterPlane = mesh(cache.plane(0.42, 0.14), liveDashMat ?? dashScreen, eyeX - 0.64, 2.24, 0.52, false);
    clusterPlane.rotation.y = Math.PI / 2;
    clusterPlane.rotation.x = -0.08;
    cabInterior.add(clusterPlane);
    // Sekundär 3D-skärm (motortelemetri & förbrukning) vinklad mot föraren direkt till höger om mätartavlan
    const sideDisp = mesh(cache.box(0.03, 0.155, 0.225), dashMat, eyeX - 0.69, 2.24, 0.175, false);
    sideDisp.rotation.y = -0.36;
    const sideScreenPlane = mesh(cache.plane(0.21, 0.14), liveSideMat ?? dashScreen, 0.017, 0, 0, false);
    sideScreenPlane.rotation.y = Math.PI / 2;
    sideDisp.add(sideScreenPlane);
    cabInterior.add(sideDisp);
    // A-stolpar och vindruteram
    for (const s of [-1, 1]) {
      const pillar = mesh(cache.box(0.09, 0.92, 0.085), dashMat, eyeX - 0.68, 2.46, s * 1.12, false);
      pillar.rotation.z = -0.14;
      cabInterior.add(pillar);
    }
    cabInterior.add(mesh(cache.box(0.18, 0.07, 2.32), dashMat, eyeX - 0.64, 2.88, 0, false));
    // Rattstång och ratt (roterar kring lokal X med rattutslaget; vinklad som riktig tung lastbil för fri sikt mot mätare!)
    const wheelMount = new THREE.Group();
    wheelMount.position.set(eyeX - 0.45, 2.06, 0.52);
    wheelMount.rotation.z = 0.68;
    cabInterior.add(wheelMount);
    wheelMount.add(mesh(cache.cyl(0.036, 0.24, 12).clone().rotateZ(Math.PI / 2), dashMat, -0.11, 0, 0, false));
    const torusGeo = cache.get('steerTorus', () => {
      const tg = new THREE.TorusGeometry(0.19, 0.019, 12, 36);
      tg.rotateY(Math.PI / 2);
      return tg;
    });
    steeringWheel.add(mesh(torusGeo, rimLeather, 0, 0, 0, false));
    // Gul 12-slagsmarkering överst på rattkransen
    steeringWheel.add(mesh(cache.box(0.04, 0.024, 0.028), cache.std(0xf0b429, { roughness: 0.45 }), 0, 0.19, 0, false));
    // Rattnav + 3 ekrar + diagonal kromlist
    steeringWheel.add(mesh(cache.cyl(0.06, 0.04, 18).clone().rotateZ(Math.PI / 2), dashMat, 0, 0, 0, false));
    steeringWheel.add(mesh(cache.box(0.044, 0.012, 0.1), chrome, 0.004, 0, 0, false));
    steeringWheel.add(mesh(cache.box(0.02, 0.032, 0.35), dashMat, 0, -0.015, 0, false));
    steeringWheel.add(mesh(cache.box(0.02, 0.165, 0.034), dashMat, 0, -0.095, 0, false));
    wheelMount.add(steeringWheel);
    noPick(cabInterior);
    body.add(cabInterior);
  }

  // --- Underhängd skjut-/parallellogram-bakgavellyft (Zepro-stil) under bakre överhänget ---
  // Skjuts in under chassit vid transport och kajlastning (krockar aldrig med 270°-bakdörrar),
  // dras ut och viker upp sig i flakhöjd ('level') samt sänks horisontellt till marken ('ground')!
  const liftAlu = matLib?.brushedAluminum ?? cache.std(0xc9cdd2, { metalness: 0.85, roughness: 0.28 });
  const liftPlateMat = cache.m('tailLiftChecker', () => new THREE.MeshStandardMaterial({ map: checkerPlateTexture(), metalness: 0.65, roughness: 0.38 }));
  const liftWarnMat = cache.m('tailLiftWarn', () => new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.5 }));
  const liftArmLen = 0.96;
  const liftMountY = Math.max(0.55, floorY - 0.36);
  // Infällt läge helt innanför bakstammen (xb1 − 1,76 + 0,96 + 0,76 = xb1 − 0,04) så bakgavellyften inte skär in i kajväggen
  const liftStowedX = xb1 - 1.76;
  const liftSlider = new THREE.Group();
  liftSlider.position.set(liftStowedX, liftMountY, 0);
  // Lyftslädens tvärbalk + dubbla hydraulcylindrar
  liftSlider.add(mesh(cache.box(0.14, 0.14, 1.56), frameMat, 0, 0, 0));
  for (const s of [-1, 1]) {
    liftSlider.add(mesh(cache.box(0.75, 0.08, 0.06), dark, -0.35, 0.06, s * 0.56, false));
  }
  const liftArmPivot = new THREE.Group();
  liftSlider.add(liftArmPivot);
  for (const s of [-1, 1]) {
    // Parallellogram-lyftarmar + hydraulcylinder
    liftArmPivot.add(mesh(cache.box(liftArmLen, 0.075, 0.055), frameMat, liftArmLen / 2, 0, s * 0.56));
    liftArmPivot.add(mesh(cache.cyl(0.032, liftArmLen * 0.82, 10).clone().rotateZ(Math.PI / 2), dark, liftArmLen * 0.45, -0.09, s * 0.48, false));
  }
  const liftPlatformPivot = new THREE.Group();
  liftPlatformPivot.position.set(liftArmLen, 0, 0);
  liftArmPivot.add(liftPlatformPivot);
  const platW = Math.min(2.38, EW - 0.14);
  // Inre halva (0,75 m) + vikbar yttre halva (0,75 m) med halkmönstrad durk och gulsvarta varningsflaggor
  liftPlatformPivot.add(mesh(cache.box(0.76, 0.055, platW), liftPlateMat, 0.38, 0, 0));
  const liftLeaf = new THREE.Group();
  liftLeaf.position.set(0.76, 0, 0);
  liftLeaf.add(mesh(cache.box(0.74, 0.048, platW), liftPlateMat, 0.37, 0, 0));
  // Avfasad aluminiumramp ytterst + gulsvarta varningsflaggor på båda hörnen
  liftLeaf.add(mesh(cache.box(0.14, 0.025, platW), liftAlu, 0.78, -0.012, 0, false));
  for (const s of [-1, 1]) {
    liftLeaf.add(mesh(cache.box(0.28, 0.065, 0.03), liftWarnMat, 0.56, 0.01, s * (platW / 2 + 0.015), false));
  }
  liftPlatformPivot.add(liftLeaf);
  liftPlatformPivot.userData.leaf = liftLeaf;
  if (isTrailer) liftSlider.visible = false;
  noPick(liftSlider);
  body.add(liftSlider);
  const tailLift: TailLiftRig = {
    slider: liftSlider,
    armPivot: liftArmPivot,
    platformPivot: liftPlatformPivot,
    stowedX: liftStowedX,
    armLen: liftArmLen,
    floorY,
  };
  // Hjulklossar (gula gummikilar för parkerat/kajställt släp)
  const dockChocks = new THREE.Group();
  dockChocks.visible = isTrailer;
  if (isTrailer && geo.wheels.length > 0) {
    const chockMat = cache.std(0xf2b705, { roughness: 0.55 });
    const cw = geo.wheels.at(-1)!;
    for (const s of [-1, 1]) {
      for (const sideDir of [-1, 1]) {
        const ch = mesh(cache.box(0.24, 0.16, 0.22), chockMat, cw.x + sideDir * (cw.R + 0.08), 0.08, (s * cw.track) / 2, false);
        ch.rotation.z = sideDir * 0.28;
        dockChocks.add(ch);
      }
    }
  }
  noPick(dockChocks);
  rig.add(dockChocks);

  const model: TruckModel = {
    rig,
    body,
    cabMount,
    axles,
    propShaft,
    propShaftCarrier,
    rearFlaps,
    doors,
    sideWallFold,
    doubleDeckGroup,
    thermoWallGroup,
    dockChocks,
    panels,
    rearLamp,
    headLamp,
    headBeam: beamMat,
    headBeamMeshes,
    markerLamp,
    reverseLamp,
    turnLampL,
    turnLampR,
    workLamp,
    workBeam,
    cabInterior,
    steeringWheel,
    wipers,
    dashboard,
    dashboardMat: liveDashMat,
    sideDisplay,
    sideDisplayMat: liveSideMat,
    tailLift,
  };
  setTailLift(model, 0, 0);
  return model;
}

/** Frigör icke-cachade geometrier, strålkastarkäglor och digital 3D-instrumentpanel för en lastbilsmodell. */
export function disposeTruckModel(model: TruckModel, cache: Cache): void {
  model.rig.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !cache.hasGeo(m.geometry)) m.geometry.dispose();
  });
  model.headBeam.dispose();
  model.workLamp.dispose();
  model.workBeam.dispose();
  if (model.dashboardMat) model.dashboardMat.dispose();
  if (model.dashboard) model.dashboard.texture.dispose();
  if (model.sideDisplayMat) model.sideDisplayMat.dispose();
  if (model.sideDisplay) model.sideDisplay.dispose();
}

/**
 * Animerar den 4-bladiga öppningsbara viksidan på vänster skåpsida (0 = stängd, 1 = helt hopvikt mot framstammen).
 */
export function setSideWallFold(t: TruckModel, open01: number): void {
  const sw = t.sideWallFold;
  if (!sw) return;
  const f = Math.max(0, Math.min(1, open01));
  const open = f > 0.01;
  sw.group.visible = open;
  sw.leftPanel.visible = !open;
  for (const sm of sw.seamMeshes) sm.visible = !open;
  if (!open) return;
  const theta = f * 1.44;
  // Dragspelsvikning: blad 0 viker ut åt +Z, blad 1 viker tillbaka, blad 2 ut, blad 3 tillbaka
  sw.leaves[0]!.rotation.y = -theta;
  sw.leaves[1]!.rotation.y = 2 * theta;
  sw.leaves[2]!.rotation.y = -2 * theta;
  sw.leaves[3]!.rotation.y = 2 * theta;
}

/**
 * Synkroniserar 3D-bomplan (dubbeldäck / Plan 2) i skåpet: längsgående sidoskenor + aluminiumbommar per aktiv sektion.
 */
export function syncDoubleDeckVisual(
  t: TruckModel,
  v: VehicleProfile,
  cfg: DoubleDeckConfig | undefined,
  cache: Cache,
): void {
  t.doubleDeckGroup.clear();
  if (!cfg?.enabled) return;
  const geo = truckGeometry(v);
  const yDeck = geo.floorY + cfg.deckHeight_m;
  const beamH = DOUBLE_DECK_MODEL.beamThickness_m;
  const yBeamCenter = yDeck - beamH / 2;
  const aluRail = cache.std(0x9aa4af, { metalness: 0.72, roughness: 0.34 });
  const aluBeam = cache.std(0xd2d8e0, { metalness: 0.8, roughness: 0.28 });
  const lockYellow = cache.std(0xe8b422, { roughness: 0.45, metalness: 0.15 });
  const shelfTint = cache.m('ddDeckHint', () =>
    new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide }),
  );

  // Längsgående sidoskenor längs vänster och höger innervägg på vald bomhöjd
  for (const s of [-1, 1]) {
    t.doubleDeckGroup.add(mesh(cache.box(geo.L - 0.08, 0.06, 0.03), aluRail, geo.front + geo.L / 2, yBeamCenter, s * (geo.W / 2 - 0.015), false));
  }

  const count = sectionCountForLength(geo.L);
  for (let i = 0; i < count; i++) {
    if (!cfg.sections.includes(i)) continue;
    const { u0, u1 } = sectionSpan(i, geo.L);
    const len = u1 - u0;
    // Två tvärgående aluminiumbommar per sektion (vid 25 % och 75 % av sektionen) + gula ändlås
    for (const frac of [0.22, 0.78]) {
      const bx = geo.front + u0 + len * frac;
      t.doubleDeckGroup.add(mesh(cache.box(0.085, beamH, geo.W - 0.04), aluBeam, bx, yBeamCenter, 0, false));
      for (const s of [-1, 1]) {
        t.doubleDeckGroup.add(mesh(cache.box(0.11, beamH + 0.01, 0.07), lockYellow, bx, yBeamCenter, s * (geo.W / 2 - 0.05), false));
      }
    }
    // Diskret halvtransparent planindikator på bommarnas ovansida så föraren ser exakt var Plan 2 bär
    const plane = mesh(cache.plane(len - 0.04, geo.W - 0.06), shelfTint, geo.front + (u0 + u1) / 2, yDeck + 0.002, 0, false);
    plane.rotation.x = -Math.PI / 2;
    t.doubleDeckGroup.add(plane);
  }
  noPick(t.doubleDeckGroup);
}

/**
 * Synkroniserar 3D-skiljevägg för 2-zons termolast (isolerad 80 mm skiva, takskenor, lås och zonfärger).
 */
export function syncThermoWallVisual(
  t: TruckModel,
  v: VehicleProfile,
  cfg: ThermoWallConfig | undefined,
  cache: Cache,
): void {
  t.thermoWallGroup.clear();
  if (!cfg?.enabled) return;
  const geo = truckGeometry(v);
  const wallH = Math.max(1.8, geo.boxTop - geo.floorY - 0.08);
  const { u0, u1 } = thermoWallSpan(cfg);
  const thick = Math.max(0.05, u1 - u0);
  const wx = geo.front + cfg.u_m;
  const wy = geo.floorY + wallH / 2 + 0.02;

  const panelMat = cache.m('thermoPanel', () =>
    new THREE.MeshStandardMaterial({ color: 0xe8f1f8, roughness: 0.38, metalness: 0.08, transparent: true, opacity: 0.78 }),
  );
  const sealMat = cache.std(0x1f252c, { roughness: 0.85 });
  const railMat = cache.std(0xa6b0ba, { metalness: 0.75, roughness: 0.3 });
  const frontHex = Number.parseInt(TEMP_ZONES[cfg.frontZone].color.replace('#', ''), 16);
  const rearHex = Number.parseInt(TEMP_ZONES[cfg.rearZone].color.replace('#', ''), 16);
  const frontMat = cache.std(frontHex, { emissive: frontHex, emissiveIntensity: 0.35, roughness: 0.4 });
  const rearMat = cache.std(rearHex, { emissive: rearHex, emissiveIntensity: 0.35, roughness: 0.4 });

  // Själva isolerväggen + mörk gummitätning runt kanterna
  t.thermoWallGroup.add(mesh(cache.box(thick, wallH - 0.04, geo.W - 0.05), panelMat, wx, wy, 0, false));
  for (const s of [-1, 1]) {
    t.thermoWallGroup.add(mesh(cache.box(thick + 0.015, wallH, 0.035), sealMat, wx, wy, s * (geo.W / 2 - 0.02), false));
  }
  t.thermoWallGroup.add(mesh(cache.box(thick + 0.015, 0.04, geo.W), sealMat, wx, geo.floorY + 0.02, 0, false));
  t.thermoWallGroup.add(mesh(cache.box(thick + 0.015, 0.04, geo.W), sealMat, wx, geo.floorY + wallH, 0, false));
  // Färgkodade zonlister på fram- och baksidan av mellanväggen
  t.thermoWallGroup.add(mesh(cache.box(0.014, 0.16, geo.W - 0.16), frontMat, wx - thick / 2 - 0.008, geo.floorY + wallH * 0.72, 0, false));
  t.thermoWallGroup.add(mesh(cache.box(0.014, 0.16, geo.W - 0.16), rearMat, wx + thick / 2 + 0.008, geo.floorY + wallH * 0.72, 0, false));
  // Takskenor längs hela skåpet som mellanväggen rullar i
  for (const s of [-1, 1]) {
    t.thermoWallGroup.add(mesh(cache.box(geo.L - 0.1, 0.035, 0.045), railMat, geo.front + geo.L / 2, geo.floorY + wallH + 0.02, s * (geo.W * 0.34), false));
  }
  // Spännlås om väggen är låst i sidoskenorna
  if (cfg.lockedInRails) {
    const lockMat = cache.std(0x22c55e, { emissive: 0x16a34a, emissiveIntensity: 0.35, roughness: 0.4 });
    for (const s of [-1, 1]) {
      t.thermoWallGroup.add(mesh(cache.box(0.09, 0.14, 0.05), lockMat, wx, geo.floorY + 1.05, s * (geo.W / 2 - 0.045), false));
    }
  }
  noPick(t.thermoWallGroup);
}

/**
 * Synkroniserar 3D-lastbilens hjul, stänkskärmar, stänklappar, kardanaxel och styrordning
 * i realtid (0 ms, noll WebGL-ombyggnad) när axlar flyttas i Chassi- & axellabbet.
 */
export function syncTruckAxleGeometry(t: TruckModel, v: VehicleProfile): void {
  const byId = new Map(v.axles.map((a) => [a.id, a]));
  let lastAx: TruckModel['axles'][number] | null = null;
  for (const ax of t.axles) {
    const prof = byId.get(ax.id);
    if (!prof) continue;
    const x = prof.position_mm / 1000;
    ax.x = x;
    ax.group.position.x = x;
    for (const f of ax.fenders) f.position.x = x;
    const order = prof.steered === true ? 'YZX' : 'XYZ';
    for (const sp of ax.spinners) sp.rotation.order = order;
    if (!lastAx || x > lastAx.x) lastAx = ax;
  }
  if (lastAx) {
    const flapX = lastAx.x + lastAx.R + 0.12;
    for (const fl of t.rearFlaps) fl.position.x = flapX;
  }
  if (t.propShaftCarrier) {
    const driven = v.axles.find((a) => a.driven);
    const driveX = (driven?.position_mm ?? 4700) / 1000;
    const ud = t.propShaftCarrier.userData as { x0: number; y0: number; y1: number; baseLen: number };
    const x1 = Math.max(ud.x0 + 0.5, driveX - 0.28);
    const dx = x1 - ud.x0;
    const dy = ud.y1 - ud.y0;
    const len = Math.max(0.4, Math.hypot(dx, dy));
    t.propShaftCarrier.position.set((ud.x0 + x1) / 2, (ud.y0 + ud.y1) / 2, 0);
    t.propShaftCarrier.rotation.z = Math.atan2(dy, dx);
    t.propShaft.scale.x = len / Math.max(0.2, ud.baseLen);
  }
}

export interface AxleHandleTag {
  kind: 'axle' | 'group';
  id: string;
  label: string;
  y: number;
}

/**
 * Bygger klick- och dragbara 3D-handtag på utsidan av hjulen (cyan = enskild axel) samt
 * en sammanbindande boggiskena (gul/amber = hela axelgruppen) för interaktiv axelflytt vid kajen.
 */
export function buildAxleLabHandles(
  v: VehicleProfile,
  geo: TruckGeometry,
  cache: Cache,
  hoveredKey?: string | null,
): THREE.Group {
  const root = new THREE.Group();
  const axleMatBase = cache.m('axleGizmoCyan', () =>
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x0ea5e9, emissiveIntensity: 0.65, roughness: 0.25, metalness: 0.2 }),
  );
  const axleMatHot = cache.m('axleGizmoCyanHot', () =>
    new THREE.MeshStandardMaterial({ color: 0x7dd3fc, emissive: 0x38bdf8, emissiveIntensity: 1.25, roughness: 0.18, metalness: 0.15 }),
  );
  const grpMatBase = cache.m('axleGizmoAmber', () =>
    new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xd97706, emissiveIntensity: 0.65, roughness: 0.25, metalness: 0.25 }),
  );
  const grpMatHot = cache.m('axleGizmoAmberHot', () =>
    new THREE.MeshStandardMaterial({ color: 0xfde047, emissive: 0xf59e0b, emissiveIntensity: 1.3, roughness: 0.18, metalness: 0.2 }),
  );
  const coneGeo = cache.get('axleArrowCone', () => new THREE.ConeGeometry(0.085, 0.22, 14));
  const grpConeGeo = cache.get('grpArrowCone', () => new THREE.ConeGeometry(0.11, 0.28, 16));
  const hubRingGeo = cache.get('axleHubRing', () => new THREE.TorusGeometry(0.32, 0.028, 10, 28));

  const tagObj = (obj: THREE.Object3D, tag: AxleHandleTag) => {
    obj.traverse((o) => {
      o.userData.axleHandle = tag;
    });
  };

  // 1. Enskilda axlar (cyan dubbelpil + navring på båda sidor av fordonet)
  for (const w of geo.wheels) {
    const prof = v.axles.find((a) => a.id === w.id);
    if (!prof || prof.coupling) continue;
    const key = `axle:${w.id}`;
    const mat = hoveredKey === key ? axleMatHot : axleMatBase;
    const zOut = w.track / 2 + w.width / 2 + 0.16;
    const tag: AxleHandleTag = { kind: 'axle', id: w.id, label: `${w.id} (${prof.label})`, y: w.R };

    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(w.x, w.R, s * zOut);
      // Navring + dubbelriktad pilstång längs X
      const ring = new THREE.Mesh(hubRingGeo, mat);
      ring.position.z = -s * 0.08;
      g.add(ring);
      const bar = new THREE.Mesh(cache.box(0.56, 0.055, 0.055), mat);
      g.add(bar);
      const cF = new THREE.Mesh(coneGeo, mat);
      cF.rotation.z = Math.PI / 2;
      cF.position.x = -0.36;
      g.add(cF);
      const cB = new THREE.Mesh(coneGeo, mat);
      cB.rotation.z = -Math.PI / 2;
      cB.position.x = 0.36;
      g.add(cB);
      // Osynlig större träffbox för smidigt grepp med mus/pekskärm
      const hit = new THREE.Mesh(
        cache.box(0.95, 0.56, 0.28),
        cache.m('axleHitInvis', () => new THREE.MeshBasicMaterial({ visible: false })),
      );
      g.add(hit);
      tagObj(g, tag);
      root.add(g);
    }
  }

  // 2. Fleraxliga grupper (gyllene boggiskena under hjulnaven som skjuter hela axelgruppen samtidigt)
  for (const grp of v.groups) {
    const members = grp.axleIds
      .map((id) => geo.wheels.find((w) => w.id === id))
      .filter((w): w is NonNullable<typeof w> => Boolean(w))
      .sort((a, b) => a.x - b.x);
    if (members.length < 2) continue;
    const x0 = members[0]!.x;
    const x1 = members[members.length - 1]!.x;
    const span = Math.max(0.6, x1 - x0);
    const xc = (x0 + x1) / 2;
    const zGrp = geo.extWidth / 2 + 0.32;
    const yGrp = 0.16;
    const key = `group:${grp.id}`;
    const mat = hoveredKey === key ? grpMatHot : grpMatBase;
    const tag: AxleHandleTag = { kind: 'group', id: grp.id, label: `Hela gruppen: ${grp.label}`, y: yGrp };

    for (const s of [-1, 1]) {
      const g = new THREE.Group();
      g.position.set(xc, yGrp, s * zGrp);
      // Längsgående boggiskena med dubbla ändpilar + fäststag mot varje axel
      const bar = new THREE.Mesh(cache.box(span + 0.36, 0.085, 0.085), mat);
      g.add(bar);
      const cF = new THREE.Mesh(grpConeGeo, mat);
      cF.rotation.z = Math.PI / 2;
      cF.position.x = -(span / 2 + 0.28);
      g.add(cF);
      const cB = new THREE.Mesh(grpConeGeo, mat);
      cB.rotation.z = -Math.PI / 2;
      cB.position.x = span / 2 + 0.28;
      g.add(cB);
      for (const m of members) {
        const stub = new THREE.Mesh(cache.box(0.06, 0.22, 0.06), mat);
        stub.position.set(m.x - xc, 0.11, -s * 0.08);
        g.add(stub);
      }
      const hit = new THREE.Mesh(
        cache.box(span + 0.85, 0.34, 0.34),
        cache.m('axleHitInvis', () => new THREE.MeshBasicMaterial({ visible: false })),
      );
      g.add(hit);
      tagObj(g, tag);
      root.add(g);
    }
  }

  return root;
}

/**
 * Styr underhängd bakgavellyft (Zepro-stil):
 *  - `deploy` 0→1: skjuter ut släden bakom bakstammen, lyfter armen till flakhöjd och viker ut yttre halvan.
 *  - `drop` 0→1: sänker parallellogramarmen mjukt från flakhöjd ned till marknivå (plattformen hålls vågrät!).
 */
export function setTailLift(t: TruckModel, deploy: number, drop: number) {
  const tl = t.tailLift;
  const dep = Math.max(0, Math.min(1, deploy));
  const drp = Math.max(0, Math.min(1, drop));
  const mountY = Math.max(0.55, tl.floorY - 0.36);
  const sinUp = Math.max(-0.9, Math.min(0.9, (tl.floorY - 0.03 - mountY) / tl.armLen));
  const armUp = Math.asin(sinUp);
  const sinDown = Math.max(-0.95, Math.min(0.95, (mountY - 0.07) / tl.armLen));
  const armDown = -Math.asin(sinDown);

  // Skjut ut från infällt läge under chassit (+0,92 m bakåt) så plattformen hamnar kloss an bakstammen
  tl.slider.position.x = tl.stowedX + dep * 0.92;
  // Armvinkel: 0 när infälld, armUp i flakhöjd, armDown vid marknivå
  const deployedAngle = armUp + (armDown - armUp) * drp;
  const armAngle = deployedAngle * dep;
  tl.armPivot.rotation.z = armAngle;
  // Parallellogramlänk håller alltid plattformen vågrät
  tl.platformPivot.rotation.z = -armAngle;
  // Yttre ramp-halvan ligger dubbelvikt (π rad) vid infälld och viks ut rakt (0 rad) vid utfälld
  const leaf = tl.platformPivot.userData.leaf as THREE.Group | undefined;
  if (leaf) leaf.rotation.z = (1 - dep) * (Math.PI - 0.08);
}

/** Dörrarna: 0 = stängda, 1 = helt öppna (270°, mot skåpets sidor). */
export function setDoors(t: TruckModel, f: number) {
  t.doors.left.rotation.y = (-3 * Math.PI * f) / 2;
  t.doors.right.rotation.y = (3 * Math.PI * f) / 2;
}

export interface TrailerModel {
  rig: THREE.Group;
  /** För 2-leds full_trailer: skåpvagnens grupp monterad i vändkransen (vrids med +ψ_2); null för centralaxel */
  boxRig: THREE.Group | null;
  isFullTrailer: boolean;
  /** Avstånd dragkrok → vändkrans L_d [m] (0 för centralaxel) */
  dollyOffsetX: number;
  body: THREE.Group;
  axles: { x: number; R: number; group: THREE.Group; spinners: THREE.Object3D[]; wheels: TruckWheelRig[]; isDolly: boolean }[];
  /** Antal axlar i släpets bakre axelgrupp (2 = boggi, 3 = trippelboggi för 5-axligt BK4-fullsläp) */
  rearAxles: number;
  /** Synliga 3D-pallar inne i släpets skåp (förskjuts/höjs med lastfördelningsvalet) */
  cargoGroup: THREE.Group;
  cargoBaseX: number;
  cargoFloorY: number;
  boxLength: number;
  /** Skåpväggens mesh + solitt/genomskinligt material för X-ray (tangent X) */
  boxMesh: THREE.Mesh;
  boxSolidMat: THREE.Material;
  boxGhostMat: THREE.Material;
  /** Röda (matning) & gula (styrning) DUOMATIC-luftslangar mellan dragbil och släp (animeras med ledvinkel ψ_1) */
  hoses: { red: THREE.Mesh; yellow: THREE.Mesh; anchorX: number; hitchY: number };
  rearLamp: THREE.MeshStandardMaterial;
  reverseLamp: THREE.MeshStandardMaterial;
  turnLampL: THREE.MeshStandardMaterial;
  turnLampR: THREE.MeshStandardMaterial;
  rearDoors: { left: THREE.Group; right: THREE.Group };
  landingGear: THREE.Group;
  wheelChocks: THREE.Group;
  rearAxleBaseY: number;
  rearEnd: number;
  extWidth: number;
}

/**
 * 3D-modell av släp (typsläp för provkörningen, ej registrerad profil):
 *  - `center_axle` (12 t / 18 t): 1-leds centralaxel-skåpkärra.
 *  - `full_trailer` (32 t 4-axligt 24 m / 38 t 5-axligt 25,25 m BK4): 2-leds vändskivesläp
 *    (styrbar 2-axlig dolly + vändkrans + 12,2–13,6 m skåpvagn med 2- eller 3-axlig bakboggi).
 * Riggens origo = kopplingsöglan (x = 0, y = 0, z = 0), +X bakåt, +Z vänster.
 */
export function buildTrailer(spec: TrailerSpec, cache: Cache, matLib?: MaterialLibrary): TrailerModel {
  const isFull = spec.kind === 'full_trailer';
  const rearAxles = spec.rearBogieAxles ?? 2;
  const ld = isFull ? (spec.dollyHitchToAxle_m ?? 3.15) : 0;
  const lw = isFull ? (spec.turntableToRearAxle_m ?? 7.45) : 0;

  const rig = new THREE.Group();
  const boxRig = isFull ? new THREE.Group() : null;
  if (boxRig) {
    boxRig.position.set(ld, 0, 0);
    rig.add(boxRig);
  }
  const bodyParent = boxRig ?? rig;
  const body = new THREE.Group();
  bodyParent.add(body);

  const EW = spec.boxWidth_m;
  const L = spec.boxLength_m;
  // Lokal X-offset för skåp/ram: för full_trailer är origo i vändkransen (x_rig − ld)
  const x0Abs = spec.drawbarLength_m;
  const x1Abs = x0Abs + L;
  const x0 = x0Abs - ld;
  const x1 = x1Abs - ld;
  const floorY = spec.floorHeight_m;
  const wallH = Math.max(2.0, spec.boxHeight_m - floorY);
  const boxTop = floorY + wallH;

  const frameMat = matLib?.chassisSteel ?? cache.std(0x26292e, { metalness: 0.65, roughness: 0.55, envMapIntensity: 0.9 });
  const dark = matLib?.darkTrim ?? cache.std(0x1b2026, { roughness: 0.65, metalness: 0.25 });
  const black = matLib?.tyreRubber ?? cache.std(0x1a1a1d, { metalness: 0.0, roughness: 0.88, envMapIntensity: 0.4 });
  const alu = matLib?.brushedAluminum ?? cache.std(0xc9cdd2, { metalness: 0.85, roughness: 0.28, envMapIntensity: 1.2 });
  const chrome = cache.std(0xc9d1d8, { roughness: 0.2, metalness: 0.9 });
  const boxPaint =
    matLib?.boxPaint ??
    cache.m(
      'trailerBoxPaint',
      () => new THREE.MeshPhysicalMaterial({ color: 0xf3f4f1, metalness: 0.15, roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.1, envMapIntensity: 1.15 }),
    );
  const boxGhostMat = cache.m(
    'trailerBoxGhost',
    () => new THREE.MeshStandardMaterial({ color: 0xe6edf3, transparent: true, opacity: 0.16, depthWrite: false, roughness: 0.4, side: THREE.DoubleSide }),
  );
  const rearLamp = matLib
    ? matLib.createLampMaterial('brake')
    : new THREE.MeshStandardMaterial({ color: 0xb81414, emissive: 0xff1e18, emissiveIntensity: 0.28, roughness: 0.28, toneMapped: false });
  rearLamp.emissiveIntensity = 0.28;
  const reverseLamp = matLib
    ? matLib.createLampMaterial('reverse')
    : new THREE.MeshStandardMaterial({ color: 0xf5f7fa, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.28, toneMapped: false });
  const turnLampL =
    matLib?.turnSignalLeft ??
    new THREE.MeshStandardMaterial({ color: 0xff9810, emissive: 0xff8400, emissiveIntensity: 0, roughness: 0.28, toneMapped: false });
  const turnLampR =
    matLib?.turnSignalRight ??
    new THREE.MeshStandardMaterial({ color: 0xff9810, emissive: 0xff8400, emissiveIntensity: 0, roughness: 0.28, toneMapped: false });
  const reflYellow = cache.std(0xf2c94c, { emissive: 0xc99c22, emissiveIntensity: 0.2, roughness: 0.3 });
  const reflRed = cache.std(0xd63638, { emissive: 0x9e1c1e, emissiveIntensity: 0.22, roughness: 0.3 });
  const markerLamp = matLib?.positionLight ?? cache.std(0xff9b20, { emissive: 0xff8000, emissiveIntensity: 0.35, roughness: 0.3, toneMapped: false });
  const caliperMat = cache.std(0x3a4048, { metalness: 0.68, roughness: 0.42 });

  // Kopplingsögla (origo x = 0) + V-formad dragstång på främre riggen (dollyn)
  const hitchY = 0.56;
  const eye = mesh(cache.cyl(0.065, 0.045, 14), chrome, 0, hitchY, 0);
  rig.add(eye);
  const drawbarEndX = isFull ? ld - spec.bogieSpread_m * 0.45 : x0Abs + 0.35;
  for (const s of [-1, 1]) {
    const zBack = s * 0.44;
    const dx = Math.max(1.2, drawbarEndX);
    const len = Math.hypot(dx, zBack);
    const beam = mesh(cache.box(len, 0.085, 0.065), frameMat, dx / 2, hitchY + 0.08, zBack / 2);
    beam.rotation.y = -Math.atan2(zBack, dx);
    beam.rotation.z = Math.atan2(0.16, dx);
    rig.add(beam);
  }
  if (isFull) {
    // Dollyram + vändkrans/vändskiva under främre delen av släpskåpet
    for (const s of [-1, 1]) {
      rig.add(mesh(cache.box(spec.bogieSpread_m + 1.1, 0.18, 0.09), frameMat, ld, floorY - 0.34, s * 0.44));
    }
    rig.add(mesh(cache.cyl(0.58, 0.09, 28), dark, ld, floorY - 0.22, 0));
    rig.add(mesh(cache.cyl(0.62, 0.035, 28), chrome, ld, floorY - 0.17, 0, false));
  }

  // Animerbara DUOMATIC-luftslangar (röd matningsledning + gul styrledning) som sträcks/vinklas med ledvinkel ψ_1!
  const hoseGeo = cache.cyl(0.017, 1, 10).clone().rotateX(Math.PI / 2);
  const redHose = mesh(hoseGeo, cache.std(0xd03228, { roughness: 0.45 }), x0Abs * 0.45, hitchY + 0.24, 0.14, false);
  const yellowHose = mesh(hoseGeo, cache.std(0xe8b62c, { roughness: 0.45 }), x0Abs * 0.45, hitchY + 0.24, -0.14, false);
  redHose.scale.set(1, 1, x0Abs * 0.95);
  yellowHose.scale.set(1, 1, x0Abs * 0.95);
  redHose.rotation.y = Math.PI / 2;
  yellowHose.rotation.y = Math.PI / 2;
  rig.add(redHose, yellowHose);

  // Chassiram + sidokjolar + bakre underkörningsskydd på skåpvagnen
  const rearSpreadHalf = rearAxles >= 3 ? spec.bogieSpread_m : spec.bogieSpread_m / 2;
  for (const s of [-1, 1]) {
    body.add(mesh(cache.box(L - 0.1, 0.22, 0.09), frameMat, x0 + L / 2, floorY - 0.18, s * 0.44));
    const guardStart = isFull ? spec.bogieSpread_m / 2 + 0.72 : x0 + 0.1;
    const guardEnd = isFull ? lw - rearSpreadHalf - 0.72 : spec.hitchToAxle_m - rearSpreadHalf - 0.7;
    const guardLen = Math.max(0, guardEnd - guardStart);
    if (guardLen > 0.5) {
      for (const y of [0.46, 0.68]) {
        body.add(mesh(cache.box(guardLen, 0.07, 0.03), alu, guardStart + guardLen / 2, y, s * (EW / 2 - 0.04), false));
      }
    }
  }
  body.add(mesh(cache.box(0.09, 0.12, EW - 0.24), dark, x1 - 0.12, 0.44, 0));

  // Skåp (huvudvolym – kan växlas till X-ray med tangent X så släppallarna syns inuti!)
  const boxMesh = mesh(cache.box(L, wallH, EW), boxPaint, x0 + L / 2, floorY + wallH / 2, 0);
  body.add(boxMesh);
  // Släpets inre golvskiva + synliga 3D-pallar inuti skåpet (flyttas när lastfördelningen ändras!)
  body.add(mesh(cache.box(L - 0.14, 0.06, EW - 0.14), cache.std(0x4b433b, { roughness: 0.9 }), x0 + L / 2, floorY + 0.03, 0, false));
  const cargoGroup = new THREE.Group();
  const cargoBaseX = x0 + L / 2;
  cargoGroup.position.set(cargoBaseX, floorY + 0.06, 0);
  const trWood = cache.m('trPalletWood', () => new THREE.MeshStandardMaterial({ map: woodTexture(), roughness: 0.85 }));
  const trCargoMat = cache.m('trCargoBox', () => new THREE.MeshStandardMaterial({ map: cartonTexture(1.12, 1.05, '#2f6fa3'), roughness: 0.62 }));
  const rowCount = isFull ? (rearAxles >= 3 ? 6 : 5) : 3;
  const rowStep = 1.28;
  for (let r = 0; r < rowCount; r++) {
    const px = (r - (rowCount - 1) / 2) * rowStep;
    for (const pz of [-0.78, 0, 0.78]) {
      cargoGroup.add(mesh(cache.box(1.16, 0.14, 0.74), trWood, px, 0.07, pz, false));
      cargoGroup.add(mesh(cache.box(1.12, 1.05, 0.72), trCargoMat, px, 0.14 + 0.525, pz, false));
    }
  }
  body.add(cargoGroup);

  for (const s of [-1, 1]) {
    body.add(mesh(cache.box(L + 0.02, 0.08, 0.03), alu, x0 + L / 2, boxTop - 0.04, s * (EW / 2 + 0.004), false));
    body.add(mesh(cache.box(L + 0.02, 0.1, 0.03), alu, x0 + L / 2, floorY + 0.05, s * (EW / 2 + 0.004), false));
    body.add(mesh(cache.box(L - 0.2, 0.05, 0.01), reflYellow, x0 + L / 2, floorY + 0.16, s * (EW / 2 + 0.008), false));
    const markerFracs = isFull ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.15, 0.5, 0.85];
    for (const f of markerFracs) {
      body.add(mesh(cache.box(0.1, 0.045, 0.025), markerLamp, x0 + L * f, floorY - 0.1, s * (EW / 2 + 0.008), false));
    }
  }
  // Bakre röd ECE 104-kontur, dörrskarv, låsstänger, baklyktor & typskylt
  body.add(mesh(cache.box(0.015, 0.05, EW - 0.14), reflRed, x1 + 0.008, boxTop - 0.1, 0, false));
  body.add(mesh(cache.box(0.015, 0.05, EW - 0.14), reflRed, x1 + 0.008, floorY + 0.1, 0, false));
  for (const s of [-1, 1]) {
    body.add(mesh(cache.box(0.015, wallH - 0.2, 0.05), reflRed, x1 + 0.008, floorY + wallH / 2, s * (EW / 2 - 0.08), false));
    for (const k of [0.22, 0.62]) {
      body.add(mesh(cache.cyl(0.016, wallH - 0.28, 8), chrome, x1 + 0.028, floorY + wallH / 2, s * (EW / 2 - 0.14) * k, false));
    }
    const trTurn = s > 0 ? turnLampL : turnLampR;
    body.add(mesh(cache.box(0.06, 0.15, 0.42), rearLamp, x1 - 0.02, 0.72, s * (EW / 2 - 0.34), false));
    body.add(mesh(cache.box(0.062, 0.085, 0.12), trTurn, x1 - 0.018, 0.72, s * (EW / 2 - 0.16), false));
    body.add(mesh(cache.box(0.06, 0.08, 0.12), reverseLamp, x1 - 0.02, 0.72, s * (EW / 2 - 0.62), false));
  }
  // Öppningsbara 270°-bakdörrar på släpet (svänger ut vid kaj/avställning)
  const trDoorH = wallH - 0.16;
  const rearDoors = { left: new THREE.Group(), right: new THREE.Group() };
  for (const [dg, s] of [
    [rearDoors.left, 1],
    [rearDoors.right, -1],
  ] as [THREE.Group, number][]) {
    dg.position.set(x1 + 0.02, floorY + 0.08 + trDoorH / 2, s * (EW / 2 + 0.015));
    dg.add(mesh(cache.box(0.04, trDoorH, EW / 2 - 0.03), boxPaint, 0, 0, -s * (EW / 4 - 0.015), false));
    dg.visible = false;
    body.add(dg);
  }
  // Teleskopiska stödben fram under dragstång/ram (fälls ned när släpet är frånkopplat)
  const landingGear = new THREE.Group();
  const legX = isFull ? x0 + 0.55 : x0 + 0.75;
  const legH = Math.max(0.5, floorY - 0.22);
  for (const s of [-1, 1]) {
    landingGear.add(mesh(cache.box(0.1, legH, 0.1), dark, legX, legH / 2, s * 0.56));
    landingGear.add(mesh(cache.box(0.28, 0.04, 0.28), frameMat, legX, 0.02, s * 0.56, false));
  }
  landingGear.add(mesh(cache.box(0.06, 0.06, 1.12), dark, legX, legH * 0.45, 0, false));
  landingGear.visible = false;
  body.add(landingGear);
  const signLabel =
    isFull && rearAxles >= 3
      ? `TYPSLÄP ${Math.round(spec.mass_kg / 1000)}T · BK4 25M`
      : isFull
        ? `TYPSLÄP ${Math.round(spec.mass_kg / 1000)}T · 24M`
        : `TYPSLÄP ${Math.round(spec.mass_kg / 1000)}T`;
  const signMat = cache.m(`trSign${spec.id}`, () =>
    new THREE.MeshStandardMaterial({
      map: plateTexture(signLabel),
      roughness: 0.4,
    }),
  );
  const sign = mesh(cache.plane(isFull ? 1.02 : 0.76, 0.18), signMat, x1 + 0.012, 0.74, 0, false);
  sign.rotation.y = Math.PI / 2;
  body.add(sign);

  // Hjulaxlar (2 för centralaxelkärra; 2 dolly + 2 bakboggi för full32; 2 dolly + 3 trippelboggi för BK4 full38)
  const R = 0.49;
  const wTyre = spec.twinTyres ? 0.56 : 0.385;
  const rearOffsets =
    rearAxles >= 3 ? [-spec.bogieSpread_m, 0, spec.bogieSpread_m] : [-spec.bogieSpread_m / 2, spec.bogieSpread_m / 2];
  const axleDefs: { x: number; parent: THREE.Group; fenderParent: THREE.Group; isDolly: boolean }[] = isFull
    ? [
        { x: ld - spec.bogieSpread_m / 2, parent: rig, fenderParent: rig, isDolly: true },
        { x: ld + spec.bogieSpread_m / 2, parent: rig, fenderParent: rig, isDolly: true },
        ...rearOffsets.map((off) => ({ x: lw + off, parent: bodyParent, fenderParent: body, isDolly: false })),
      ]
    : rearOffsets.map((off) => ({ x: spec.hitchToAxle_m + off, parent: rig, fenderParent: body, isDolly: false }));

  const axles: TrailerModel['axles'] = [];
  const trDiscMat = matLib?.trailerBrakeDisc;
  for (const ad of axleDefs) {
    const group = new THREE.Group();
    group.position.set(ad.x, R, 0);
    group.add(mesh(cache.cyl(0.052, Math.max(0.8, spec.trackWidth_m - wTyre * 0.6), 12).clone().rotateX(Math.PI / 2), frameMat, 0, -0.03, 0));
    for (const s of [-1, 1]) {
      group.add(mesh(cache.cyl(0.125, 0.22, 14), black, 0, 0.24, s * 0.46));
      group.add(mesh(cache.cyl(0.075, 0.14, 12).clone().rotateZ(Math.PI / 2), dark, 0.14, 0.08, s * (spec.trackWidth_m / 2 - wTyre * 0.45 - 0.1)));
    }
    const spinners: THREE.Object3D[] = [];
    const wheels: TruckWheelRig[] = [];
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group();
      pivot.position.z = (s * spec.trackWidth_m) / 2;
      const innerOffsetZ = -s * (spec.twinTyres ? wTyre * 0.36 : wTyre * 0.28);
      pivot.add(mesh(cache.box(0.2, 0.15, 0.12), caliperMat, 0.12, R * 0.28, innerOffsetZ, false));

      const squish = new THREE.Group();
      const sp = new THREE.Group();
      sp.position.z = s * 1e-4;
      if (spec.twinTyres) {
        const tw = (wTyre - 0.03) / 2;
        const outer = wheel(cache, R, tw, true, matLib, false);
        outer.position.z = s * (tw / 2 + 0.015);
        const inner = wheel(cache, R, tw, false, matLib, true, trDiscMat);
        inner.position.z = -s * (tw / 2 + 0.015);
        if (s < 0) {
          outer.rotation.y = Math.PI;
          inner.rotation.y = Math.PI;
        }
        sp.add(outer, inner);
      } else {
        const wh = wheel(cache, R, wTyre, true, matLib, true, trDiscMat);
        if (s < 0) wh.rotation.y = Math.PI;
        sp.add(wh);
      }
      squish.add(sp);
      pivot.add(squish);
      group.add(pivot);

      spinners.push(sp);
      wheels.push({ side: s > 0 ? 'left' : 'right', twin: spec.twinTyres, pivot, squish, spinner: sp });
      ad.fenderParent.add(mesh(cache.box(R * 2.2, 0.04, wTyre + 0.1), black, ad.x, R * 2 + 0.1, (s * spec.trackWidth_m) / 2));
    }
    ad.parent.add(group);
    axles.push({ x: ad.x, R, group, spinners, wheels, isDolly: ad.isDolly });
  }
  // Stänklappar bakom bakre släpaxeln
  const lastAx = axleDefs.at(-1)!.x;
  for (const s of [-1, 1]) {
    body.add(mesh(cache.box(0.02, 0.5, wTyre + 0.04), black, lastAx + R + 0.12, 0.38, (s * spec.trackWidth_m) / 2, false));
  }

  // Hjulklossar under bakboggin (syns när släpet är frånkopplat / parkerat på gården)
  const wheelChocks = new THREE.Group();
  const chockMatTr = cache.std(0xf2b705, { roughness: 0.55 });
  for (const s of [-1, 1]) {
    for (const dir of [-1, 1]) {
      const ch = mesh(cache.box(0.24, 0.16, 0.22), chockMatTr, lastAx + dir * (R + 0.08), 0.08, (s * spec.trackWidth_m) / 2, false);
      ch.rotation.z = dir * 0.28;
      wheelChocks.add(ch);
    }
  }
  wheelChocks.visible = false;
  bodyParent.add(wheelChocks);

  return {
    rig,
    boxRig,
    isFullTrailer: isFull,
    dollyOffsetX: ld,
    body,
    axles,
    rearAxles,
    cargoGroup,
    cargoBaseX,
    cargoFloorY: floorY + 0.06,
    boxLength: L,
    boxMesh,
    boxSolidMat: boxPaint,
    boxGhostMat,
    hoses: { red: redHose, yellow: yellowHose, anchorX: x0Abs, hitchY },
    rearLamp,
    reverseLamp,
    turnLampL,
    turnLampR,
    rearDoors,
    landingGear,
    wheelChocks,
    rearAxleBaseY: R,
    rearEnd: x1Abs,
    extWidth: EW,
  };
}

/**
 * Styr parkerat/frånkopplat släps stödben, hjulklossar, slangsynlighet och 270°-bakdörrar.
 */
export function setTrailerDockGear(tr: TrailerModel, parked: boolean, doorsOpen01 = 0): void {
  tr.landingGear.visible = parked;
  tr.wheelChocks.visible = parked;
  tr.hoses.red.visible = !parked;
  tr.hoses.yellow.visible = !parked;
  const f = Math.max(0, Math.min(1, doorsOpen01));
  const open = f > 0.02;
  tr.rearDoors.left.visible = open;
  tr.rearDoors.right.visible = open;
  if (open) {
    tr.rearDoors.left.rotation.y = (-3 * Math.PI * f) / 2;
    tr.rearDoors.right.rotation.y = (3 * Math.PI * f) / 2;
  }
}

/**
 * Lyfter eller sänker släpets lyftbara 1:a bakaxel (`liftedRearLocalIdx = 0`) visuellt med +0,14 m.
 */
export function setTrailerAxleLiftVisual(tr: TrailerModel, liftedRearLocalIdx: number | null): void {
  let rearIdx = 0;
  for (const ax of tr.axles) {
    if (ax.isDolly) continue;
    const isLifted = liftedRearLocalIdx !== null && rearIdx === liftedRearLocalIdx;
    ax.group.position.y = tr.rearAxleBaseY + (isLifted ? 0.14 : 0);
    rearIdx++;
  }
}

/** Uppdatera 3D-pallarnas position och höjd inne i släpet efter valt lastfördelningsläge. */
export function setTrailerCargoVisual(tr: TrailerModel, preset: TrailerLoadPreset) {
  const maxShift = Math.max(0.8, tr.boxLength * 0.21);
  const dx = preset === 'front' ? -maxShift : preset === 'rear' ? maxShift : 0;
  tr.cargoGroup.position.x = tr.cargoBaseX + dx;
  tr.cargoGroup.scale.set(1, preset === 'high' ? 1.85 : 1.0, 1);
}

/** Växla genomskinlighet (X-ray) på släpets skåpväggar så lastfördelningen inne i släpet syns live. */
export function setTrailerXray(tr: TrailerModel, xray: boolean) {
  tr.boxMesh.material = xray ? tr.boxGhostMat : tr.boxSolidMat;
  tr.boxMesh.castShadow = !xray;
}

/** Genomskärning: väggar mot kameran och taket (sett ovanifrån) blir genomskinliga. */
export function updateCutaway(panels: CutPanel[], camera: THREE.Camera, rigX = 0) {
  const cp = camera.position;
  for (const p of panels) {
    let see: boolean;
    if (p.normal === null) see = cp.y > p.center.y + 0.3;
    else see = p.normal.x * (cp.x - (p.center.x + rigX)) + p.normal.z * (cp.z - p.center.z) > 0;
    const m = see ? p.ghost : p.solid;
    if (p.mesh.material !== m) {
      p.mesh.material = m;
      p.mesh.castShadow = !see;
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Pallar och gods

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
    for (const x of [-len / 2 + 0.07, 0, len / 2 - 0.07]) for (const z of [-wid / 2 + 0.05, 0, wid / 2 - 0.05]) add(0.14, kh, 0.1, x, bh + kh / 2, z);
    // Mellanbrädor (3, tvärs)
    for (const x of [-len / 2 + 0.07, 0, len / 2 - 0.07]) add(0.145, bh, wid, x, bh + kh + bh / 2, 0);
    // Däcksbrädor (5, längs x)
    const n = wid > 0.9 ? 7 : 5;
    for (let k = 0; k < n; k++) add(len, bh, wid / n - 0.035, 0, bh * 2 + kh + bh / 2, -wid / 2 + (wid / n) * (k + 0.5));
    return mergeGeometries(parts)!;
  });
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
    // Standard CylinderGeometry står längs Y: för cylinderaxel längs Z (rollsAlongX) roteras π/2 kring X;
    // för cylinderaxel längs X (!rollsAlongX) roteras π/2 kring Z.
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
      // Stålband runt coilen (gör rullrotationen tydligt synlig i 3D!)
      for (const dy of [-cylLen * 0.32, 0, cylLen * 0.32]) {
        cylGroup.add(noPick(mesh(cache.cyl(R + 0.008, 0.045, 32), strap, 0, dy, 0, false)));
      }
      // Radiella referensränder på gavlarna så att rotation syns direkt vid rullning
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
      // Tvärbalkar som låser stålvaggan i golvet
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

    // Etikett ovanpå cylindern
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

    // Galvaniserad stålbur runt IBC-tanken
    const cage = cache.std(0x9aa4b0, { metalness: 0.72, roughness: 0.34 });
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        g.add(mesh(cache.box(0.022, tankH, 0.022), cage, sx * (gl / 2 - 0.011), baseH + tankH / 2, sz * (gw / 2 - 0.011), false));
      }
    }
    for (const fy of [0.16, 0.5, 0.84, 0.99]) {
      const y = baseH + tankH * fy;
      for (const sz of [-1, 1]) g.add(mesh(cache.box(gl, 0.018, 0.018), cage, 0, y, sz * (gw / 2 - 0.009), false));
      for (const sx of [-1, 1]) g.add(mesh(cache.box(0.018, 0.018, gw), cage, sx * (gl / 2 - 0.009), y, 0, false));
    }
    // Skruvlock ovanpå + utloppsventil
    g.add(mesh(cache.cyl(0.085, 0.045, 14), cache.std(0xc8372d, { roughness: 0.45 }), 0, baseH + tankH + 0.02, 0, false));
    const lab = cache.m(`label${it.name}|${Math.round(it.mass)}|${it.stop}|${Math.round(fill * 100)}`, () =>
      new THREE.MeshStandardMaterial({ map: palletLabel(`${it.name} (${Math.round(fill * 100)}%)`, it.mass, it.stop, stopColor(it.stop)), roughness: 0.55 }),
    );
    const sl = mesh(cache.plane(0.42, 0.28), lab, 0, baseH + tankH * 0.68, gw / 2 + 0.005, false);
    g.add(sl);
    const sl2 = mesh(cache.plane(0.42, 0.28), lab, 0, baseH + tankH * 0.68, -(gw / 2 + 0.005), false);
    sl2.rotation.y = Math.PI;
    g.add(sl2);
    return g;
  }

  const tint = goodsTint(it);
  const side = (a: number, b: number) =>
    cache.m(`carton${tint}|${a.toFixed(2)}|${b.toFixed(2)}`, () => new THREE.MeshStandardMaterial({ map: cartonTexture(a, b, tint), roughness: 0.75 }));
  const top = cache.m(`cartonTop${tint}|${gl.toFixed(2)}|${gw.toFixed(2)}`, () => new THREE.MeshStandardMaterial({ map: cartonTexture(gl, gw, tint), roughness: 0.75 }));
  // BoxGeometry-ytor: +x, −x, +y, −y, +z, −z
  const goods = mesh(cache.box(gl, gh, gw), [side(gw, gh), side(gw, gh), top, top, side(gl, gh), side(gl, gh)], 0, baseH + gh / 2, 0);
  g.add(goods);
  // Plastfilm (glans)
  const wrap = mesh(cache.box(gl + 0.012, gh * 0.96, gw + 0.012), cache.std(0xffffff, { transparent: true, opacity: 0.1, roughness: 0.08, metalness: 0.1, depthWrite: false }), 0, baseH + gh * 0.49, 0, false);
  noPick(wrap);
  g.add(wrap);
  // Etiketter: ovanpå och på båda långsidorna
  const lab = cache.m(`label${it.name}|${Math.round(it.mass)}|${it.stop}`, () => new THREE.MeshStandardMaterial({ map: palletLabel(it.name, it.mass, it.stop, stopColor(it.stop)), roughness: 0.6 }));
  const lw = Math.min(0.42, gl * 0.6);
  const lh = lw * (180 / 256);
  const topLabel = mesh(cache.plane(lw, lh), lab, 0, baseH + gh + 0.003, 0, false);
  topLabel.rotation.x = -Math.PI / 2;
  g.add(topLabel);
  for (const s of [-1, 1]) {
    const sl = mesh(cache.plane(lw * 0.8, lh * 0.8), lab, 0, baseH + gh * 0.62, s * (gw / 2 + 0.008), false);
    if (s < 0) sl.rotation.y = Math.PI;
    g.add(sl);
  }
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
  // Styrhandtag
  const tiller = mesh(cache.cyl(0.03, 1.0, 10), steel, 0.75, 1.05, 0);
  tiller.rotation.z = -0.45;
  g.add(tiller);
  g.add(mesh(cache.box(0.12, 0.08, 0.42), cache.std(0x111111), 0.98, 1.5, 0));
  // Varningsljus
  g.add(mesh(cache.box(0.08, 0.06, 0.08), cache.std(0xffa020, { emissive: 0xff8800, emissiveIntensity: 1.2 }), 0.25, 0.9, 0.25, false));
  return noPick(g) as THREE.Group;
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
    // Chassi (+x bakåt med styrarm, −x framåt med gafflar)
    pitchGroup.add(mesh(cache.box(0.62, 0.76, 0.76), body, 0.32, 0.46, 0));
    pitchGroup.add(mesh(cache.box(0.66, 0.06, 0.8), dark, 0.32, 0.86, 0));
    pitchGroup.add(mesh(cache.cyl(0.06, 0.12, 12), beaconMat, 0.28, 0.94, 0.28, false));
    // Styrbart drivhjul bak (+0,48 m) + styrhandtag
    const steerPivot = new THREE.Group();
    steerPivot.position.set(0.46, 0.14, 0);
    const dw = mesh(cache.cyl(0.14, 0.1, 14).clone().rotateX(Math.PI / 2), dark, 0, 0, 0, false);
    steerPivot.add(dw);
    const tiller = mesh(cache.cyl(0.028, 1.05, 10), steel, 0.26, 0.88, 0, false);
    tiller.rotation.z = -0.35;
    steerPivot.add(tiller);
    steerPivot.add(mesh(cache.box(0.1, 0.08, 0.44), dark, 0.45, 1.36, 0, false));
    pitchGroup.add(steerPivot);
    rearSteerPivots.push(steerPivot);
    rearWheels.push(dw);
    // Gaffelrullar fram (−0,85 m)
    for (const wz of [-0.22, 0.22]) {
      const fw = mesh(cache.cyl(0.055, 0.08, 12).clone().rotateX(Math.PI / 2), dark, -0.85, 0.055, wz, false);
      pitchGroup.add(fw);
      frontWheels.push(fw);
    }
    // Lyftande gafflar
    for (const fz of [-0.22, 0.22]) {
      forkCarriage.add(mesh(cache.box(1.15, 0.065, 0.16), steel, -0.62, 0.085, fz));
    }
    carriedAnchor.position.set(-0.62, 0.12, 0);
    forkCarriage.add(carriedAnchor);
    pitchGroup.add(forkCarriage);
    noPick(rig);
    return { rig, pitchGroup, forkCarriage, carriedAnchor, frontWheels, rearSteerPivots, rearWheels, beaconMat, headlights };
  }

  // Motviktstruck 3,0 t (gul/svart med duplexmast, skyddsbur, bakhjulsstyrning och LED-arbetsljus)
  const yellow = cache.std(0xeda718, { metalness: 0.26, roughness: 0.38 });
  const dark = cache.std(0x1d2228, { metalness: 0.35, roughness: 0.72 });
  const steel = cache.std(0x5e6873, { metalness: 0.74, roughness: 0.36 });
  const red = cache.std(0xc8372d, { roughness: 0.45 });
  // Chassi + tung gjutjärnsmotvikt bak (+x)
  pitchGroup.add(mesh(cache.box(2.15, 0.68, 1.18), yellow, 0.15, 0.56, 0));
  pitchGroup.add(mesh(cache.box(0.58, 0.92, 1.16), dark, 1.06, 0.68, 0));
  pitchGroup.add(mesh(cache.box(0.14, 0.16, 0.22), red, 1.37, 0.52, 0, false)); // dragtapp bak
  pitchGroup.add(mesh(cache.box(0.54, 0.56, 0.48), dark, 0.28, 1.14, 0, false)); // förarsäte
  // Ratt + spakar
  const col = mesh(cache.cyl(0.035, 0.65, 10), dark, -0.35, 1.24, 0.05, false);
  col.rotation.z = -0.32;
  pitchGroup.add(col);
  pitchGroup.add(mesh(cache.cyl(0.17, 0.035, 16).clone().rotateZ(0.42), dark, -0.22, 1.52, 0.05, false));
  // Skyddsbur + rotorljus + arbetslampor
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

  // Fast mastprofil fram (−0,98 m)
  for (const pz of [-0.36, 0.36]) {
    pitchGroup.add(mesh(cache.box(0.11, 2.48, 0.095), steel, -0.98, 1.4, pz));
  }
  pitchGroup.add(mesh(cache.box(0.07, 0.12, 0.82), steel, -0.98, 2.58, 0, false));
  pitchGroup.add(mesh(cache.cyl(0.05, 2.25, 12), cache.std(0x9aa4b0, { metalness: 0.88, roughness: 0.2 }), -0.95, 1.28, 0, false)); // hydraulcylinder

  // Lyftande gaffelvagn + skyddsgaller + gafflar + ankarpunkt för kolli
  forkCarriage.add(mesh(cache.box(0.08, 0.62, 1.04), dark, -1.06, 0.42, 0));
  for (const pz of [-0.28, 0.28]) {
    forkCarriage.add(mesh(cache.box(1.18, 0.05, 0.12), steel, -1.66, 0.08, pz));
    forkCarriage.add(mesh(cache.box(0.05, 0.48, 0.12), steel, -1.1, 0.32, pz, false));
  }
  carriedAnchor.position.set(-1.66, 0.11, 0);
  forkCarriage.add(carriedAnchor);
  pitchGroup.add(forkCarriage);

  // 2 fasta framhjul (drivhjul, x = −0,72 m, R = 0,32 m) + 2 styrbara bakhjul (x = +0,98 m, R = 0,25 m)
  const frontGeo = cache.cyl(0.32, 0.22, 18).clone().rotateX(Math.PI / 2);
  const rearGeo = cache.cyl(0.25, 0.18, 16).clone().rotateX(Math.PI / 2);
  const rimMat = cache.std(0xdbe2ea, { metalness: 0.6, roughness: 0.35 });
  const rimF = cache.cyl(0.15, 0.23, 12).clone().rotateX(Math.PI / 2);
  const rimR = cache.cyl(0.12, 0.19, 12).clone().rotateX(Math.PI / 2);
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
  return { rig, pitchGroup, forkCarriage, carriedAnchor, frontWheels, rearSteerPivots, rearWheels, beaconMat, headlights };
}

// ---------------------------------------------------------------------------------------------------------------
// Lastkaj (bakom bilen) och gård med axelvåg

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
  const platform = mesh(cache.box(depth, floorY, z1 - z0), [cache.std(0x6b7078), cache.std(0x6b7078), conc, conc, cache.std(0x6b7078), cache.std(0x6b7078)], x0 + depth / 2, floorY / 2, (z0 + z1) / 2);
  g.add(platform);
  // Varningsränder längs kajkanten
  const hz = cache.m('hazard', () => new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.6 }));
  const edge = mesh(cache.box(0.02, 0.16, z1 - z0), hz, x0 - 0.011, floorY - 0.08, (z0 + z1) / 2, false);
  g.add(edge);
  // Kajbuffertar + gula säkerhetspollare vid kajhörnen + vädertätning (gummikuddar med gula inriktningsränder)
  const dockRubber = cache.std(0x181b20, { roughness: 0.94 });
  const bollardMat = cache.std(0xe6b422, { roughness: 0.45, metalness: 0.25 });
  for (const s of [-1, 1]) {
    g.add(mesh(cache.box(0.12, 0.45, 0.3), dockRubber, x0 - 0.06, floorY - 0.38, s * 1.3));
    // Vädertätning längs portkanten (mörk gummikudde + gul styrremsa för backning)
    g.add(mesh(cache.box(0.24, 3.05, 0.26), dockRubber, x0 + 0.1, floorY + 1.52, s * 1.48));
    g.add(mesh(cache.box(0.03, 0.72, 0.12), bollardMat, x0 - 0.025, floorY + 0.85, s * 1.48, false));
  }
  g.add(mesh(cache.box(0.26, 0.36, 3.22), dockRubber, x0 + 0.1, floorY + 3.12, 0));
  for (const bz of [z0 + 0.32, z1 - 0.32]) {
    g.add(mesh(cache.cyl(0.085, 1.05, 12), bollardMat, x0 - 0.28, 0.525, bz));
    g.add(mesh(cache.cyl(0.088, 0.14, 12), dockRubber, x0 - 0.28, 0.88, bz, false));
  }
  // Lastbrygga (durkplåt) med fällbar läpp in i skåpet
  const plate = cache.m('checker', () => new THREE.MeshStandardMaterial({ map: checkerPlateTexture(), metalness: 0.6, roughness: 0.45 }));
  g.add(mesh(cache.box(2.6, 0.04, 2.1), plate, x0 + 1.3, floorY + 0.005, 0));
  for (const s of [-1, 1]) g.add(mesh(cache.box(2.6, 0.06, 0.06), hz, x0 + 1.3, floorY + 0.01, s * 1.08, false));
  const lip = new THREE.Group();
  lip.position.set(x0, floorY + 0.02, 0);
  lip.add(mesh(cache.box(0.42, 0.03, 2.0), plate, -0.21, 0, 0));
  g.add(lip);

  // Kajport B (z = −4,8 m, bakom aktivt fordon i kamerans siktriktning) för tillkopplat typsläp vid ekipagelastning
  const portBZ = -4.8;
  for (const s of [-1, 1]) {
    g.add(mesh(cache.box(0.12, 0.45, 0.28), dockRubber, x0 - 0.06, floorY - 0.38, portBZ + s * 1.3));
    g.add(mesh(cache.box(0.24, 3.05, 0.24), dockRubber, x0 + 0.1, floorY + 1.52, portBZ + s * 1.48));
    g.add(mesh(cache.box(0.03, 0.72, 0.11), bollardMat, x0 - 0.025, floorY + 0.85, portBZ + s * 1.48, false));
  }
  g.add(mesh(cache.box(0.26, 0.34, 3.2), dockRubber, x0 + 0.1, floorY + 3.12, portBZ));
  g.add(mesh(cache.box(2.4, 0.04, 2.0), plate, x0 + 1.2, floorY + 0.005, portBZ));
  for (const s of [-1, 1]) g.add(mesh(cache.box(2.4, 0.06, 0.06), hz, x0 + 1.2, floorY + 0.01, portBZ + s * 1.05, false));

  // Betongramp längs södra kajkanten (z = −6,5..−8,6 m, x = x0 + 3,2..x0 + 11,7 m) så körbar motviktstruck når marknivå och gården!
  const rampStartX = x0 + 3.2;
  const rampLen = 8.5;
  const rampW = 2.1;
  const rampAng = Math.atan2(floorY, rampLen);
  const rampHyp = Math.hypot(rampLen, floorY);
  const rampSlab = mesh(cache.box(rampHyp, 0.18, rampW), conc, rampStartX + rampLen / 2, floorY / 2 - 0.08, z0 - rampW / 2);
  rampSlab.rotation.z = rampAng;
  g.add(rampSlab);
  g.add(mesh(cache.box(rampLen * 0.65, floorY * 0.45, rampW - 0.06), cache.std(0x5c626a), rampStartX + rampLen * 0.68, floorY * 0.22, z0 - rampW / 2, false));
  // Gul kantlist längs truckrampens ytterkant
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
  // Konsoltak: pelare bara längs bortre sidan, så att kameran har fri sikt
  for (const x of [x0 + 0.4, x0 + 4.6, x0 + 9.0]) g.add(mesh(cache.box(0.2, roofY - floorY, 0.2), cache.std(0x59626c, { metalness: 0.5 }), x, (floorY + roofY) / 2, z0 + 0.3));
  // Lysrör under taket
  for (let x = x0 + 1.5; x < x0 + 9; x += 2.4) g.add(noPick(mesh(cache.box(1.4, 0.05, 0.12), cache.std(0xffffff, { emissive: 0xeef4ff, emissiveIntensity: 1.4 }), x, roofY - 0.12, 1.0, false)));
  // Pallställ längst in
  const rack = cache.std(0xd06a1a, { metalness: 0.4, roughness: 0.5 });
  const beam = cache.std(0x2c64a8, { metalness: 0.4, roughness: 0.5 });
  const rx = x0 + depth - 0.8;
  for (let z = z0 + 0.6; z <= z1 - 0.6; z += 2.8) g.add(mesh(cache.box(1.1, 4.2, 0.08), rack, rx, floorY + 2.1, z));
  for (const y of [floorY + 0.15, floorY + 1.6, floorY + 3.05])
    for (const dx of [-0.5, 0.5]) g.add(mesh(cache.box(0.08, 0.12, z1 - z0 - 1.2), beam, rx + dx, y, (z0 + z1) / 2));
  // Gods i stället (dekor)
  for (const y of [floorY + 0.21, floorY + 1.66]) for (let z = z0 + 1.1; z < z1 - 0.8; z += 1.4) g.add(noPick(mesh(cache.box(1.0, 1.1, 1.1), cache.std(0xb08a5a, { roughness: 0.85 }), rx, y + 0.55, z)));
  noPick(g);
  // Uppställningsplatser: rader om 6 i z, med gång mot bryggan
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
  mesh: THREE.Group;
  knocked: boolean;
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

/** Bakgrundsbyggnader i gårdens ytterkant [x, z, bredd, höjd, djup] – garanterat fria från alla 11 provbanor och 25,25 m ekipage. */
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
  const board = mesh(cache.box(2.6, 1.3, 0.12), [cache.std(0x222222), cache.std(0x222222), cache.std(0x222222), cache.std(0x222222), display, cache.std(0x222222)], bx, 3.45, 3.4);
  g.add(board);
  // Belysningsstolpar längs kajinfarten (fri passage vid Kajport B och södra truckrampen)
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
  // Bakgrund: byggnader i gårdens ytterkant med fönster som tänds på kväll och natt (fria från alla 11 provbanor)
  const windowMat = new THREE.MeshStandardMaterial({ color: 0x263442, emissive: 0xffd28a, emissiveIntensity: 0, roughness: 0.25, metalness: 0.5 });
  for (const [x, z, w, h, d] of YARD_BUILDINGS) {
    g.add(mesh(cache.box(w, h, d), cache.std(0x58606a, { roughness: 0.9 }), x, h / 2, z, false));
    const sideZ = z < 0 ? z + d / 2 + 0.04 : z - d / 2 - 0.04;
    for (let wx = x - w / 2 + 3.5; wx <= x + w / 2 - 3.5; wx += 5.2) {
      g.add(mesh(cache.box(2.6, 1.4, 0.06), windowMat, wx, Math.min(h - 2.2, 5.2), sideZ, false));
    }
    obstacles.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2 });
  }
  // Bromsprovbana längs raksträckan (0 m – 80 m) med startlinje vid −22 m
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
  // Barrträd längs ytterkanterna för djup- och fartkänsla
  const trunkMat = cache.std(0x4a3525, { roughness: 0.95 });
  const pineMat = cache.std(0x23422b, { roughness: 0.9 });
  const trunkGeo = cache.cyl(0.22, 1.8, 7);
  const crown1 = cache.get('pineC1', () => new THREE.ConeGeometry(1.7, 3.8, 7));
  const crown2 = cache.get('pineC2', () => new THREE.ConeGeometry(1.25, 3.0, 7));
  for (const [tx, tz, sc] of [
    [42, -52, 1.15], [56, -42, 1.05],
    [-122, 42, 1.0], [-98, 48, 1.15], [-28, 48, 0.95], [14, 46, 1.05], [70, 32, 1.1],
  ] as [number, number, number][]) {
    const tr = new THREE.Group();
    tr.position.set(tx, 0, tz);
    tr.scale.setScalar(sc);
    tr.add(mesh(trunkGeo, trunkMat, 0, 0.9, 0, false), mesh(crown1, pineMat, 0, 3.4, 0, false), mesh(crown2, pineMat, 0, 5.2, 0, false));
    g.add(tr);
  }

  // Hjälpare för fällbara trafikkoner
  const coneMat = cache.std(0xff6a00, { roughness: 0.55 });
  const coneBaseMat = cache.std(0x1f2328, { roughness: 0.85 });
  const bandMat = cache.std(0xf5f5f5, { roughness: 0.35, emissive: 0xd8dce0, emissiveIntensity: 0.25 });
  const coneGeo = cache.get('yardCone', () => new THREE.ConeGeometry(0.16, 0.52, 12));
  const coneFootGeo = cache.box(0.36, 0.04, 0.36);
  const coneBandGeo = cache.cyl(0.112, 0.06, 12);
  const cones: YardCone[] = [];
  const addCone = (cx: number, cz: number) => {
    const cg = new THREE.Group();
    cg.position.set(cx, 0, cz);
    cg.add(mesh(coneFootGeo, coneBaseMat, 0, 0.02, 0, false), mesh(coneGeo, coneMat, 0, 0.28, 0), mesh(coneBandGeo, bandMat, 0, 0.34, 0, false));
    g.add(cg);
    cones.push({ x: cx, z: cz, mesh: cg, knocked: false });
  };

  // 1. Provbana: målad kurvcirkel (R 16 m) med fällbara koner söder om raksträckan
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

  // 2. ISO 3888-2 Dubbel undanmanöver ("Älgtest") norr om raksträckan (z = +22 m → +26,2 m → +22 m)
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
  addLane(-26, -42, 22, 1.85);   // Ingångskorridor (bredd 3,7 m)
  addLane(-56, -70, 26.2, 2.0);  // Undanmanöverfil (+4,2 m sidoförskjutning)
  addLane(-84, -100, 22, 2.05);  // Återgångskorridor

  // 3. Slalomkorridor (5 portar var 18:e m) längs z = −46 m för att testa girtröghet I_zz och motstyrning
  for (const sx of [-26, -44, -62, -80, -98]) {
    addCone(sx, -46);
    const slMark = mesh(cache.plane(0.5, 5.2), yellow, sx, 0.006, -46, false);
    slMark.rotation.x = -Math.PI / 2;
    g.add(slMark);
  }

  // 4. Fysiska vägbulor / farthinder längs z = +8,5 m (1 hel + 2 växelvisa ensidiga för att testa fjädring & krängningspendel)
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
    const bg = mesh(cache.box(bw, b.height_m, bl), darkBump, bx0, b.height_m / 2, bz0, false);
    g.add(bg);
    const stripes = Math.max(2, Math.floor(bl / 0.65));
    for (let i = 0; i < stripes; i++) {
      const sz = b.z0 + ((i + 0.5) * bl) / stripes;
      g.add(mesh(cache.box(bw * 0.92, b.height_m + 0.006, 0.24), yellow, bx0, b.height_m / 2, sz, false));
    }
  }

  // 5. Backficka B2 (z = −16 m, x = +2..+13,5 m, bredd 3,40 m) för precisionsbackning med spegel / släp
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
  // Gummistoppbalk i fickans bakkant + asfaltmärkning "B2"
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

  // 12b. Släpficka B3 / Kajport B (Körprov #12: z = −31 m, x = +2..+18 m, bredd 3,8 m – fritt från alla byggnader och övriga 11 banor)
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

  // 6. Isbromsbana Split-μ (z ≈ +36 m, x = −18 .. −112 m): höger hjulspår på spegelblank is (μ 0,1), vänster på asfalt (μ 0,8)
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
  // Kantlinjer, mittlinje mellan asfalt/is och gul 0 m-startport vid x = −22 m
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

  // 7. Vattenplaningsbassäng 6 mm (z = +15,5 m, x = −22 .. −98 m): spegelblank PBR-vattenyta utan dyr transmission-pass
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
  // Låga gummikantlister som ramar in vattenbassängen + gul 0 m-infartslinje + textmärkning + koner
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

  // 8. 24 m Rondell & Svepprov (SWEPT_TURN_ZONE vid (−64, +68)): mittö r = 11,5 m, ytterkant r = 19,5 m
  const stz = SWEPT_TURN_ZONE;
  const islandMat = cache.std(0x5a6b54, { roughness: 0.94 });
  const curbMat = cache.std(0x9ca3af, { roughness: 0.85 });
  const blueSignMat = cache.std(0x0b5ed7, { roughness: 0.4, metalness: 0.15 });
  // Upphöjd mittö med låg betongkantsten + grus-/grästopp + svensk blå-vit cirkulationsstolpe i mitten
  g.add(mesh(cache.cyl(stz.rInner - 0.35, 0.22, 48), curbMat, stz.cx, 0.11, stz.cz));
  g.add(mesh(cache.cyl(stz.rInner - 0.65, 0.24, 48), islandMat, stz.cx, 0.13, stz.cz));
  g.add(mesh(cache.cyl(0.06, 2.8, 10), curbMat, stz.cx, 1.4, stz.cz));
  g.add(mesh(cache.cyl(0.55, 0.08, 20).clone().rotateX(Math.PI / 2), blueSignMat, stz.cx, 2.55, stz.cz, false));
  g.add(mesh(cache.cyl(0.55, 0.08, 20).clone().rotateZ(Math.PI / 2), blueSignMat, stz.cx, 2.55, stz.cz, false));
  // Inre, mitt- och yttre vägmarkeringar på rondellen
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
  // 16 innerkoner (r = 11,8 m) + 16 ytterkoner (r = 19,8 m) – avslöjar direkt om 32/38 t-fullsläpet skär in!
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * Math.PI * 2;
    // Lämna en fri infartslucka på södra yttre kanten runt (−48..−64, +52,5) (inkl. k=14 vid 1,75π)
    addCone(stz.cx + Math.cos(a) * (stz.rInner + 0.3), stz.cz + Math.sin(a) * (stz.rInner + 0.3));
    if (!(a > Math.PI * 1.45 && a < Math.PI * 1.80)) {
      addCone(stz.cx + Math.cos(a) * (stz.rOuter + 0.3), stz.cz + Math.sin(a) * (stz.rOuter + 0.3));
    }
  }

  // 9. Backprov +8 % (HILL_CLIMB_ZONE: 80 m raksträcka längs z = −60 m, helt fri från slalom)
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

  // 10. Punkteringsprov 70 km/h (BLOWOUT_ZONE: 80 m konkorridor längs z = +96 m, norr om rondellen)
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

  // 11. Hallandsåsen −8 % (DOWNHILL_FADE_ZONE: 200 m utförsbacke längs z = −78 m + 37 m stoppzon)
  const dhz = DOWNHILL_FADE_ZONE;
  const dhLen = dhz.startX - dhz.finishX;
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
  // Stoppzonens hörnmärkningar efter 200 m-linjen
  for (const sx of [dhz.finishX - 18, dhz.stopMaxX]) {
    addCone(sx, dhz.centerZ - (dhz.corridorHalfWidth_m + 0.45));
    addCone(sx, dhz.centerZ + (dhz.corridorHalfWidth_m + 0.45));
  }
  void dhLen;

  // 12. Svensk lastgårdsmiljö (helt utanför alla 11 provbanor och 25,25 m ekipage för djup och fartsensation!)
  const poleSteel = cache.std(0x88929c, { metalness: 0.72, roughness: 0.35 });
  const signYellow = cache.std(0xf2c94c, { roughness: 0.35, metalness: 0.1 });
  const signRed = cache.std(0xc92a2a, { roughness: 0.35, metalness: 0.1 });
  // Svensk skyltstolpe vid infarten till axelvågen (x = −24, z = −6,8): 30 km/h + BK4 64T
  g.add(mesh(cache.cyl(0.05, 3.6, 10), poleSteel, -24, 1.8, -6.8));
  const spdRing = mesh(cache.cyl(0.42, 0.04, 24).clone().rotateZ(Math.PI / 2), signRed, -24.04, 3.05, -6.8, false);
  const spdInner = mesh(cache.cyl(0.32, 0.045, 24).clone().rotateZ(Math.PI / 2), signYellow, -24.04, 3.05, -6.8, false);
  g.add(spdRing, spdInner);
  const bk4SignMat = cache.m('yardBk4Sign', () =>
    new THREE.MeshStandardMaterial({ map: plateTexture('BK4 · MAX 64T'), roughness: 0.4 }),
  );
  const bk4Board = mesh(cache.plane(1.35, 0.38), bk4SignMat, -24.05, 2.35, -6.8, false);
  bk4Board.rotation.y = Math.PI / 2;
  g.add(bk4Board);

  // Blå 40-fots lastcontainer + staplade tomma EUR-pallar öster om terminalen (x = +50, z = +18,5 – fritt från vattenplaning & älgtest med 25,25 m släp!)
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

  // Animerad 3D-motviktstruck som patrullerar på sydöstra gårdsplanen (x ∈ [22, 34], z ∈ [−24, −12], fri från alla provbanor)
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
  // Chassi + motvikt bak (+x bakåt, −x framåt för trucken precis som lastbilen)
  flRig.add(mesh(cache.box(2.15, 0.68, 1.14), flYellow, 0.15, 0.56, 0));
  flRig.add(mesh(cache.box(0.55, 0.86, 1.12), flDark, 1.05, 0.65, 0));
  flRig.add(mesh(cache.box(0.52, 0.55, 0.48), flDark, 0.3, 1.12, 0, false)); // förarsäte
  // Skyddsbur (4 stolpar + tak + gult rotorljus)
  for (const px of [-0.55, 0.82]) {
    for (const pz of [-0.48, 0.48]) {
      flRig.add(mesh(cache.box(0.06, 1.25, 0.06), flDark, px, 1.52, pz, false));
    }
  }
  flRig.add(mesh(cache.box(1.48, 0.07, 1.08), flDark, 0.14, 2.16, 0, false));
  flRig.add(mesh(cache.cyl(0.08, 0.16, 12), flBeaconMat, 0.45, 2.28, 0, false));
  // Lyftmast + gafflar + lastad EUR-pall framtill (−x)
  for (const pz of [-0.34, 0.34]) {
    flRig.add(mesh(cache.box(0.1, 2.45, 0.09), flSteel, -0.98, 1.38, pz));
    flRig.add(mesh(cache.box(1.15, 0.045, 0.11), flSteel, -1.58, 0.32, pz, false));
  }
  flRig.add(mesh(cache.box(0.08, 0.55, 0.96), flDark, -1.04, 0.56, 0, false));
  // Lastad EUR-pall med kartong på gafflarna
  flRig.add(mesh(cache.box(1.15, 0.14, 0.8), stackWood, -1.62, 0.42, 0, false));
  const flCarton = cache.m('flCarton', () => new THREE.MeshStandardMaterial({ map: cartonTexture(1.1, 0.9, '#b88c5a'), roughness: 0.72 }));
  flRig.add(mesh(cache.box(1.08, 0.88, 0.76), flCarton, -1.62, 0.93, 0, false));
  // 4 roterande truckhjul
  const flWheels: THREE.Object3D[] = [];
  const flWheelGeo = cache.cyl(0.28, 0.2, 16).clone().rotateX(Math.PI / 2);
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
  flRig.position.set(28, 0, -18);
  g.add(flRig);
  const forklift: YardForklift = {
    rig: flRig,
    beaconMat: flBeaconMat,
    wheels: flWheels,
    update: (time_s: number) => {
      // Mjuk elliptisk patrullslinga kring (28, −18) med radie 6,0 × 5,0 m (~2,6 m/s)
      const omega = 0.45;
      const th = time_s * omega;
      const rx = 6.0;
      const rz = 5.0;
      const px = 28 + Math.cos(th) * rx;
      const pz = -18 + Math.sin(th) * rz;
      const vx = -Math.sin(th) * rx * omega;
      const vz = Math.cos(th) * rz * omega;
      // Framåtriktning på riggen är (−cos h, sin h) precis som lastbilen
      const heading = Math.atan2(vz, -vx);
      flRig.position.set(px, 0, pz);
      flRig.rotation.y = heading;
      const spin = time_s * 7.5;
      for (const w of flWheels) w.rotation.z = spin;
      // Blinkande gult varningsrotorljus (2 Hz)
      const pulse = 0.5 + 0.5 * Math.sin(time_s * Math.PI * 4.2);
      flBeaconMat.emissiveIntensity = 0.6 + pulse * 2.4;
    },
  };
  forklift.update(0);

  // Industristaket längs södra (z = −92 m, söder om Hallandsåsen −8 % på z = −78 m) och norra (z = +106 m, norr om Punkteringsprov på z = +96 m) gårdsgränsen
  const fencePostMat = cache.std(0x525b65, { metalness: 0.6, roughness: 0.45 });
  const fenceMeshMat = cache.std(0x6d7782, { metalness: 0.4, roughness: 0.6, transparent: true, opacity: 0.45 });
  for (const fz of [-92, 106]) {
    g.add(mesh(cache.box(286, 2.0, 0.04), fenceMeshMat, -32, 1.0, fz, false));
    g.add(mesh(cache.box(286, 0.06, 0.06), fencePostMat, -32, 2.02, fz, false));
    for (let fx = -172; fx <= 108; fx += 10) {
      g.add(mesh(cache.cyl(0.04, 2.1, 6), fencePostMat, fx, 1.05, fz, false));
    }
  }

  // Nordiska granar längs horisontlinjen (låga polygoner, placerade väl utanför staket och alla 11 provbanor)
  const foliageA = cache.std(0x23422b, { roughness: 0.92 });
  const foliageB = cache.std(0x2c4f33, { roughness: 0.9 });
  const addSpruce = (tx: number, tz: number, scale: number) => {
    g.add(mesh(cache.cyl(0.18 * scale, 2.4 * scale, 6), trunkMat, tx, 1.2 * scale, tz, false));
    g.add(mesh(cache.cone(1.9 * scale, 3.8 * scale, 7), foliageA, tx, 3.3 * scale, tz, false));
    g.add(mesh(cache.cone(1.45 * scale, 3.3 * scale, 7), foliageB, tx, 5.4 * scale, tz, false));
    g.add(mesh(cache.cone(0.92 * scale, 2.6 * scale, 7), foliageA, tx, 7.2 * scale, tz, false));
  };
  for (let i = 0; i < 16; i++) {
    const tx = -164 + i * 17.5;
    addSpruce(tx, -97 - (i % 3) * 2.5, 0.95 + (i % 4) * 0.14);
    addSpruce(tx + 3, 111 + (i % 3) * 2.5, 0.92 + ((i + 1) % 4) * 0.15);
  }
  for (let i = 0; i < 13; i++) {
    const tz = -88 + i * 16;
    addSpruce(-184 - (i % 3) * 3, tz, 1.0 + (i % 3) * 0.16);
  }

  noPick(g);
  return { group: g, scaleX, display, groundMat, windowMat, obstacles, course, cones, bumps, forklift, updateDockGuide };
}

/** Frigör icke-cachade geometrier och egenägda material/texturer för terminalgården vid motorns nedstängning. */
export function disposeYardModel(yard: YardModel, cache: Cache, sharedGroundMat?: THREE.Material): void {
  yard.display.map?.dispose();
  yard.display.dispose();
  yard.windowMat.dispose();
  if (yard.groundMat !== sharedGroundMat) yard.groundMat.dispose();
  yard.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !cache.hasGeo(m.geometry)) m.geometry.dispose();
  });
}

// ---------------------------------------------------------------------------------------------------------------
// 1–3-ledade 3D-enheter för vändskiveekipage & svenska 34,5 m HCT-fordonståg (Semi, Nordisk, B-dubbel, A-dubbel)

export interface HctUnitRig {
  spec: ArticulatedUnitSpec;
  root: THREE.Group;
  body: THREE.Group;
  wheelSpinners: THREE.Object3D[];
  steerPivots: THREE.Group[];
  squishGroups: THREE.Group[];
  brakeDiscMat: THREE.MeshStandardMaterial;
  hoses: { red: THREE.Mesh; yellow: THREE.Mesh } | null;
}

export interface HctUnitsModel {
  presetId: HctPresetId;
  group: THREE.Group;
  units: HctUnitRig[];
  brakeMat: THREE.MeshStandardMaterial;
  sync: (
    state: MultiArticulationState,
    terrainYAt?: (x: number, z: number) => number,
    wheelSpinRad?: number,
    braking?: boolean,
  ) => void;
  dispose: () => void;
}

/**
 * Bygger samtliga 1–3 kopplade 3D-enheter (påhängsvagn 13,6 m, 2-axlig dolly, link-trailer med bakre vändskiva)
 * för vändskive- och HCT-ekipage i provkörning och ruttläge.
 */
export function buildHctUnits(cache: Cache, presetId: HctPresetId, matLib?: MaterialLibrary): HctUnitsModel {
  const preset = HCT_PRESETS[presetId];
  const group = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const frameMat = cache.std(0x282d34, { metalness: 0.6, roughness: 0.45 });
  const dark = cache.std(0x1b1e23, { roughness: 0.78 });
  const bellowsMat = cache.std(0x141619, { roughness: 0.88, metalness: 0.05 });
  const alu = cache.std(0xbcc3cb, { metalness: 0.72, roughness: 0.34 });
  const boxMat =
    matLib?.boxPaint ??
    cache.m(
      'hctBoxPaint',
      () => new THREE.MeshPhysicalMaterial({ color: 0xf4f5f2, metalness: 0.12, roughness: 0.34, clearcoat: 0.85, clearcoatRoughness: 0.14 }),
    );
  const stripeBlue = cache.std(0x1f4e79, { roughness: 0.38, metalness: 0.25 });
  const reflSide = cache.std(0xf3f5f8, { emissive: 0xd0d8e0, emissiveIntensity: 0.2, roughness: 0.25 });
  const reflRear = cache.std(0xdc2626, { emissive: 0xb91c1c, emissiveIntensity: 0.28, roughness: 0.25 });
  const brakeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb81414,
      emissive: 0xff1e18,
      emissiveIntensity: 0.3,
      roughness: 0.25,
      toneMapped: false,
    }),
  );
  const markerMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff9a1f,
      emissive: 0xff7b00,
      emissiveIntensity: 1.5,
      roughness: 0.24,
      toneMapped: false,
    }),
  );
  const hoseRedMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xc92a2a, roughness: 0.65 }));
  const hoseYellowMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xe6b422, roughness: 0.65 }));

  const discGeo = trackGeo(cache.cyl(0.22, 0.05, 16).clone().rotateX(Math.PI / 2));
  const hoseGeo = trackGeo(cache.cyl(0.022, 0.75, 8).clone().rotateZ(Math.PI / 2));

  const units: HctUnitRig[] = [];

  for (const spec of preset.units) {
    const root = new THREE.Group();
    const body = new THREE.Group();
    root.add(body);
    const wheelSpinners: THREE.Object3D[] = [];
    const steerPivots: THREE.Group[] = [];
    const squishGroups: THREE.Group[] = [];
    const brakeDiscMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b3f46,
        metalness: 0.75,
        roughness: 0.38,
        emissive: 0xff3b00,
        emissiveIntensity: 0,
        toneMapped: false,
      }),
    );

    const wheelR = 0.5;
    const wheelW = 0.38;
    const halfSpan = ((spec.axleCount - 1) * spec.axleSpread_m) / 2;
    const axleTubeGeo = trackGeo(cache.cyl(0.06, spec.trackWidth_m - 0.2, 12).clone().rotateX(Math.PI / 2));

    // Axlar, luftfjädringsbälgar, bromsskivor & hjul (lokalt X = 0 vid främre kopplingspunkt, +X bakåt)
    for (let i = 0; i < spec.axleCount; i++) {
      const axX = spec.hitchToAxle_m - halfSpan + i * spec.axleSpread_m;
      const isSteeredLast = spec.steeredLastAxleUpTo30kmh === true && i === spec.axleCount - 1;
      root.add(mesh(axleTubeGeo, frameMat, axX, wheelR, 0, false));
      // Svarta luftfjädringsbälgar ovanför varje axelände
      for (const s of [-1, 1]) {
        root.add(mesh(cache.cyl(0.14, 0.32, 10), bellowsMat, axX, wheelR + 0.26, s * 0.52, false));
        const steerPivot = new THREE.Group();
        steerPivot.position.set(axX, wheelR, s * (spec.trackWidth_m / 2));
        if (isSteeredLast) steerPivots.push(steerPivot);

        const squish = new THREE.Group();
        squish.userData = { side: s };
        squishGroups.push(squish);
        steerPivot.add(squish);

        const sp = new THREE.Group();
        const wh = wheel(cache, wheelR, wheelW, true, matLib, false);
        if (s < 0) wh.rotation.y = Math.PI;
        sp.add(wh);
        // Bromsskiva med termisk glöd inuti fälgen (glöder > 330 °C)
        const disc = mesh(discGeo, brakeDiscMat, 0, 0, -s * 0.14, false);
        sp.add(disc);
        squish.add(sp);
        root.add(steerPivot);
        wheelSpinners.push(sp);
      }
    }

    // Stänkskärmar över axelgruppen
    for (const s of [-1, 1]) {
      body.add(
        mesh(
          cache.box(halfSpan * 2 + wheelR * 2.25, 0.045, wheelW + 0.14),
          dark,
          spec.hitchToAxle_m,
          wheelR * 2 + 0.11,
          s * (spec.trackWidth_m / 2),
          false,
        ),
      );
    }

    let hoses: { red: THREE.Mesh; yellow: THREE.Mesh } | null = null;
    if (spec.kind === 'dolly') {
      // 2-axlig dolly: A-formad dragstång från dragögla (x = 0) till boggiram + gjutjärnsvändskiva
      const ld = spec.hitchToAxle_m;
      body.add(mesh(cache.cyl(0.06, 0.16, 12), frameMat, 0, 0.72, 0, false)); // dragögla
      for (const s of [-1, 1]) {
        const barLen = Math.hypot(ld - 0.5, 0.45);
        const bar = mesh(cache.box(barLen, 0.1, 0.08), frameMat, (ld - 0.5) / 2, 0.76, s * 0.24);
        bar.rotation.y = s * Math.atan2(0.45, ld - 0.5);
        body.add(bar);
        body.add(mesh(cache.box(spec.axleSpread_m + 0.9, 0.2, 0.12), frameMat, ld, 0.96, s * 0.48));
      }
      // Vändskiva mitt över dollyboggin
      body.add(mesh(cache.cyl(0.48, 0.08, 24), dark, spec.hitchToRearCoupling_m ?? ld, 1.18, 0));
      const hRed = mesh(hoseGeo, hoseRedMat, 0.15, 0.86, 0.14, false);
      const hYel = mesh(hoseGeo, hoseYellowMat, 0.15, 0.86, -0.14, false);
      body.add(hRed, hYel);
      hoses = { red: hRed, yellow: hYel };
    } else {
      // Påhängsvagn (13,6 m) eller Link-trailer (7,8 m med utskjutbar bakre vändskiva)
      const boxFront = -spec.frontOverhangFromHitch_m;
      const boxRear = boxFront + spec.boxLength_m;
      const boxCenterX = (boxFront + boxRear) / 2;
      const boxH = spec.height_m - spec.floorHeight_m;
      const rearFrameEnd = Math.max(boxRear, (spec.hitchToRearCoupling_m ?? boxRear) + 0.55);

      // Chassibalkar & underrede
      for (const s of [-1, 1]) {
        body.add(mesh(cache.box(rearFrameEnd - boxFront - 0.2, 0.24, 0.12), frameMat, (boxFront + rearFrameEnd) / 2, spec.floorHeight_m - 0.16, s * 0.52));
        // Sidoskydd mellan stödben och axelgrupp
        const guard0 = 2.6;
        const guard1 = Math.max(guard0 + 0.8, spec.hitchToAxle_m - halfSpan - 0.7);
        body.add(mesh(cache.box(guard1 - guard0, 0.1, 0.05), alu, (guard0 + guard1) / 2, 0.55, s * (spec.boxWidth_m / 2 - 0.08), false));
        body.add(mesh(cache.box(guard1 - guard0, 0.1, 0.05), alu, (guard0 + guard1) / 2, 0.82, s * (spec.boxWidth_m / 2 - 0.08), false));
        // Uppvevade stödben (landing gear)
        body.add(mesh(cache.box(0.16, 0.72, 0.16), dark, 2.35, spec.floorHeight_m - 0.54, s * 0.82, false));
      }
      // Kingpin-tapp + DUOMATIC-luftslangar vid framstammen
      body.add(mesh(cache.cyl(0.055, 0.14, 12), dark, 0, spec.floorHeight_m - 0.22, 0, false));
      const hRed = mesh(hoseGeo, hoseRedMat, boxFront - 0.34, spec.floorHeight_m + 0.18, 0.16, false);
      const hYel = mesh(hoseGeo, hoseYellowMat, boxFront - 0.34, spec.floorHeight_m + 0.18, -0.16, false);
      body.add(hRed, hYel);
      hoses = { red: hRed, yellow: hYel };

      // Isolerat skåp + nordisk blå dekorlinje + ECE 104-reflexband + orange HDR-sidomarkeringslyktor
      body.add(mesh(cache.box(spec.boxLength_m, boxH, spec.boxWidth_m), boxMat, boxCenterX, spec.floorHeight_m + boxH / 2, 0));
      for (const s of [-1, 1]) {
        body.add(noPick(mesh(cache.box(spec.boxLength_m - 0.2, 0.28, 0.014), stripeBlue, boxCenterX, spec.floorHeight_m + boxH * 0.35, s * (spec.boxWidth_m / 2 + 0.008), false)));
        body.add(noPick(mesh(cache.box(spec.boxLength_m - 0.2, 0.05, 0.014), reflSide, boxCenterX, spec.floorHeight_m + 0.08, s * (spec.boxWidth_m / 2 + 0.008), false)));
        // 4 par orange HDR-sidomarkeringar längs nedre skåpkanten
        for (let mIdx = 0; mIdx < 4; mIdx++) {
          const mx = boxFront + 1.1 + ((spec.boxLength_m - 2.2) * mIdx) / 3;
          body.add(noPick(mesh(cache.box(0.11, 0.045, 0.025), markerMat, mx, spec.floorHeight_m - 0.04, s * (spec.boxWidth_m / 2 + 0.012), false)));
        }
        // Bakre röd reflexram + bromsljus
        body.add(noPick(mesh(cache.box(0.014, boxH - 0.2, 0.05), reflRear, boxRear + 0.01, spec.floorHeight_m + boxH / 2, s * (spec.boxWidth_m / 2 - 0.05), false)));
        body.add(mesh(cache.box(0.06, 0.16, 0.42), brakeMat, rearFrameEnd - 0.08, 0.72, s * (spec.boxWidth_m / 2 - 0.38), false));
      }
      // Bakre underkörningsskydd
      body.add(mesh(cache.box(0.12, 0.14, spec.boxWidth_m - 0.25), frameMat, rearFrameEnd - 0.12, 0.52, 0, false));

      // Link-trailer (B-dubbel): bakre vändskiva vid hitchToRearCoupling_m
      if (spec.kind === 'link_trailer' && spec.hitchToRearCoupling_m !== null) {
        body.add(mesh(cache.cyl(0.48, 0.08, 24), dark, spec.hitchToRearCoupling_m, 1.18, 0));
      }
      // Främre A-dubbel-semi: bakre VBG-kopplingsbalk vid hitchToRearCoupling_m
      if (spec.kind === 'semi_trailer' && spec.hitchToRearCoupling_m !== null) {
        body.add(mesh(cache.box(0.18, 0.2, 1.1), frameMat, spec.hitchToRearCoupling_m - 0.12, 0.72, 0, false));
      }
    }

    noPick(root);
    group.add(root);
    units.push({ spec, root, body, wheelSpinners, steerPivots, squishGroups, brakeDiscMat, hoses });
  }

  const sync = (
    state: MultiArticulationState,
    terrainYAt?: (x: number, z: number) => number,
    wheelSpinRad = 0,
    braking = false,
  ) => {
    brakeMat.emissiveIntensity = braking ? 2.4 : 0.3;
    for (let i = 0; i < units.length; i++) {
      const rig = units[i]!;
      const pose = state.units[i];
      if (!pose) continue;
      const L = Math.max(1.5, rig.spec.hitchToAxle_m);
      const fx = -Math.cos(pose.heading);
      const fz = Math.sin(pose.heading);
      const yFront = terrainYAt ? terrainYAt(pose.hitchX, pose.hitchZ) : 0;
      const yRear = terrainYAt ? terrainYAt(pose.hitchX - fx * L, pose.hitchZ - fz * L) : 0;
      rig.root.position.set(pose.hitchX, yFront, pose.hitchZ);
      rig.root.rotation.order = 'YXZ';
      rig.root.rotation.set(0, pose.heading, -Math.atan2(yFront - yRear, L));
      // Fixat krängningstecken: matchar dragbilen och trailerModel (-pose.roll)
      rig.body.rotation.x = -pose.roll;

      // Termisk bromsskiveglöd (0 vid ≤ 330 °C → 2,6 HDR-bloom vid 700 °C)
      const heatT = Math.max(0, Math.min(1, ((pose.brakeTemp_C ?? 40) - 330) / 370));
      rig.brakeDiscMat.emissiveIntensity = heatT * heatT * 2.6;

      // Medspårande/styrbar sista axel (TSFS 2025:17 13 § / 33 §)
      const steerRad = pose.steeredAxleAngle_rad ?? 0;
      for (const piv of rig.steerPivots) {
        piv.rotation.y = steerRad;
      }

      // Lätt lastberoende däckbuktning med krängningsöverföring
      const rollShift = Math.max(-0.025, Math.min(0.025, pose.roll * 0.14));
      for (const sq of rig.squishGroups) {
        const sSign = (sq.userData.side as number) ?? 1; // +1 vänster, −1 höger
        const eps = Math.max(0.01, Math.min(0.09, 0.036 - sSign * rollShift));
        sq.scale.set(1 + 0.14 * eps, 1 - eps, 1 + 0.34 * eps);
      }

      // Luftslangar följer ledvinkeln mjukt
      if (rig.hoses) {
        const hAng = pose.articulation_rad * 0.5;
        rig.hoses.red.rotation.y = hAng;
        rig.hoses.yellow.rotation.y = hAng;
      }

      for (const sp of rig.wheelSpinners) {
        sp.rotation.z = wheelSpinRad;
      }
    }
  };

  const dispose = () => {
    for (const m of ownedMats) m.dispose();
    for (const g of ownedGeos) g.dispose();
  };

  return { presetId, group, units, brakeMat, sync, dispose };
}
