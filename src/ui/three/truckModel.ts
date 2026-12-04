/**
 * 3D-modell för dragbil / lastbil med utvändig 4-punkts hyttfjädring, öppningsbar viksida,
 * dubbla lastplan, 2-zons mellanvägg, bakgavellyft, live 3D-instrumentpanel, axellabb-synk
 * samt statisk geometrisammanslagning för minimalt antal WebGL draw calls.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { DOUBLE_DECK_MODEL, sectionCountForLength, sectionSpan, type DoubleDeckConfig } from '../../cargo/doubleDeck';
import { TEMP_ZONES, thermoWallSpan, type ThermoWallConfig } from '../../cargo/thermoWall';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import type { VehicleProfile } from '../../vehicles/types';
import {
  Cache,
  mergeStaticMeshes,
  mesh,
  noPick,
  truckGeometry,
  wheel,
  type CutPanel,
  type TruckGeometry,
} from './modelUtils';
import {
  cargoFloorTexture,
  checkerPlateTexture,
  createDashboardDisplay,
  createSideDisplay,
  hazardTexture,
  lngBadgeTexture,
  plateTexture,
  type DashboardDisplay,
  type SideDisplay,
} from './textures';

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

  // --- Statisk geometrisammanslagning (batchning) för att minimera WebGL draw calls ---
  // Slå ihop statiska delar i hytten (bevarar animerade vindrutetorkare och strålkastarkäglor)
  if (cabMount) {
    mergeStaticMeshes(cabMount, cache, new Set<THREE.Object3D>([...wipers, ...headBeamMeshes]));
  }
  // Slå ihop förarplatsens instrumentbräda/stolpar (bevarar roterande ratt) + rattens ekrar
  mergeStaticMeshes(cabInterior, cache, new Set<THREE.Object3D>([steeringWheel]));
  mergeStaticMeshes(steeringWheel, cache);
  // Slå ihop roterande kardanaxel + knutkors, bakdörrar och bakgavellyftens ledade delgrupper
  mergeStaticMeshes(propShaft, cache);
  mergeStaticMeshes(doors.left, cache);
  mergeStaticMeshes(doors.right, cache);
  mergeStaticMeshes(liftLeaf, cache);
  mergeStaticMeshes(liftPlatformPivot, cache, new Set<THREE.Object3D>([liftLeaf]));
  mergeStaticMeshes(liftArmPivot, cache, new Set<THREE.Object3D>([liftPlatformPivot]));
  mergeStaticMeshes(liftSlider, cache, new Set<THREE.Object3D>([liftArmPivot]));
  // Slå ihop viksidans vänstra skarvar till 1 draw call i en gemensam grupp
  if (sideWallFold && sideWallFold.seamMeshes.length > 1) {
    const seamGroup = new THREE.Group();
    for (const sm of sideWallFold.seamMeshes) {
      body.remove(sm);
      seamGroup.add(sm);
    }
    mergeStaticMeshes(seamGroup, cache);
    body.add(seamGroup);
    sideWallFold.seamMeshes = [seamGroup];
  }
  // Slå ihop axelhus, diffklump, luftbälgar och bromsklockor per axel (bevarar styr-/hjul-pivots)
  for (const ax of axles) {
    mergeStaticMeshes(ax.group, cache, new Set<THREE.Object3D>(ax.wheels.map((wh) => wh.pivot)));
  }
  // Slå ihop chassi, rambalkar, tankar, bakportal, reflexer och surrningsöglor på body
  // (bevarar hytt, förarplats, dörrar, viksida, bakgavellyft, dubbla lastplan, skiljevägg, skåppaneler och axellabb-delar)
  const bodySkip = new Set<THREE.Object3D>([
    cabInterior,
    doubleDeckGroup,
    thermoWallGroup,
    liftSlider,
    doors.left,
    doors.right,
    ...rearFlaps,
    ...axles.flatMap((a) => a.fenders),
    ...panels.map((p) => p.mesh),
    ...headBeamMeshes,
  ]);
  if (cabMount) bodySkip.add(cabMount);
  if (sideWallFold) {
    bodySkip.add(sideWallFold.group);
    bodySkip.add(sideWallFold.leftPanel);
    for (const sm of sideWallFold.seamMeshes) bodySkip.add(sm);
  }
  mergeStaticMeshes(body, cache, bodySkip);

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
