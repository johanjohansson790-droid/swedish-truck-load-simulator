/**
 * 3D-modeller för kopplingsbara typsläp (centralaxelkärra 12/18 t, 4-axligt 24 m fullsläp,
 * 5-axligt 25,25 m BK4-fullsläp) samt 1–3-ledade HCT-fordonståg (Semi, Nordisk, B-dubbel, 34,5 m A-dubbel).
 */
import * as THREE from 'three';
import {
  HCT_PRESETS,
  type ArticulatedUnitSpec,
  type HctPresetId,
  type MultiArticulationState,
} from '../../physics/multiArticulation';
import type { TrailerLoadPreset, TrailerSpec } from '../../physics/trailer';
import type { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import {
  Cache,
  mergeStaticMeshes,
  mesh,
  noPick,
  wheel,
} from './modelUtils';
import {
  cartonTexture,
  plateTexture,
  woodTexture,
} from './textures';
import type { TruckWheelRig } from './truckModel';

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

  // --- Statisk geometrisammanslagning för släp (minskar ~110 draw calls → ~25) ---
  mergeStaticMeshes(cargoGroup, cache);
  for (const ax of axles) {
    mergeStaticMeshes(ax.group, cache, new Set<THREE.Object3D>(ax.wheels.map((wh) => wh.pivot)));
  }
  const trBodySkip = new Set<THREE.Object3D>([
    boxMesh,
    cargoGroup,
    rearDoors.left,
    rearDoors.right,
    landingGear,
  ]);
  mergeStaticMeshes(body, cache, trBodySkip);
  const trRigSkip = new Set<THREE.Object3D>([
    body,
    redHose,
    yellowHose,
    wheelChocks,
    ...axles.map((a) => a.group),
  ]);
  if (boxRig) trRigSkip.add(boxRig);
  mergeStaticMeshes(rig, cache, trRigSkip);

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

/** Frigör icke-cachade geometrier (t.ex. sammanslagna meshar) för en släpmodell. */
export function disposeTrailerModel(tr: TrailerModel, cache: Cache): void {
  tr.rig.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry && !cache.hasGeo(m.geometry)) m.geometry.dispose();
  });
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
export function buildHctUnits(
  cache: Cache,
  presetId: HctPresetId,
  matLib?: MaterialLibrary,
  customUnits?: readonly ArticulatedUnitSpec[],
): HctUnitsModel {
  const unitSpecs = customUnits && customUnits.length > 0 ? customUnits : HCT_PRESETS[presetId].units;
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

  for (const spec of unitSpecs) {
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

    // Slå ihop statiska skåp-, ram-, reflex- och sidoskyddsdelar (bevarar animerade luftslangar)
    const unitBodySkip = new Set<THREE.Object3D>(hoses ? [hoses.red, hoses.yellow] : []);
    mergeStaticMeshes(body, cache, unitBodySkip);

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
    const disposed = new Set<THREE.BufferGeometry>();
    group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !cache.hasGeo(m.geometry) && !disposed.has(m.geometry)) {
        disposed.add(m.geometry);
        m.geometry.dispose();
      }
    });
    for (const m of ownedMats) m.dispose();
    for (const g of ownedGeos) {
      if (!disposed.has(g)) g.dispose();
    }
  };

  return { presetId, group, units, brakeMat, sync, dispose };
}
