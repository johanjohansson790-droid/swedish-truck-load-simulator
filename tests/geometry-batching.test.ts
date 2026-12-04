import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultScenarioCMO123 } from '../src/cargo/scenario';
import type { CargoItem } from '../src/cargo/types';
import { TRAILER_PRESETS } from '../src/physics/trailer';
import {
  Cache,
  buildDock,
  buildDrivableForklift,
  buildHctUnits,
  buildPallet,
  buildPalletJack,
  buildTrailer,
  buildTruck,
  buildYard,
  disposeDockModel,
  disposeTrailerModel,
  disposeTruckModel,
  disposeYardModel,
  mergeStaticMeshes,
  mesh,
  noPick,
  truckGeometry,
} from '../src/ui/three/models';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from '../src/vehicles/profiles/TYP_DRAGBIL_6X4';

function makeStubCanvas() {
  const noop = () => {};
  const grad = { addColorStop: noop };
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    fillRect: noop,
    strokeRect: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    ellipse: noop,
    rect: noop,
    roundRect: noop,
    fill: noop,
    stroke: noop,
    fillText: noop,
    strokeText: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    setLineDash: noop,
    measureText: (t: string) => ({ width: t.length * 8 }),
    createLinearGradient: () => grad,
    createRadialGradient: () => grad,
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData: noop,
  };
  return { width: 64, height: 64, getContext: () => ctx };
}

function countDrawCalls(root: THREE.Object3D): { meshes: number; drawCalls: number; shadowDrawCalls: number; instanced: number } {
  let meshes = 0;
  let drawCalls = 0;
  let shadowDrawCalls = 0;
  let instanced = 0;

  root.traverse((o) => {
    if (!o.visible) return;
    let p: THREE.Object3D | null = o.parent;
    while (p) {
      if (!p.visible) return;
      p = p.parent;
    }
    if ((o as THREE.InstancedMesh).isInstancedMesh) {
      instanced++;
      meshes++;
      const m = o as THREE.InstancedMesh;
      const n = Array.isArray(m.material) ? m.material.length : 1;
      drawCalls += n;
      if (m.castShadow) shadowDrawCalls += n;
    } else if ((o as THREE.Mesh).isMesh) {
      meshes++;
      const m = o as THREE.Mesh;
      const n = Array.isArray(m.material) ? m.material.length : 1;
      drawCalls += n;
      if (m.castShadow) shadowDrawCalls += n;
    }
  });
  return { meshes, drawCalls, shadowDrawCalls, instanced };
}

describe('v2.5.0 3D draw-call-optimering (InstancedMesh & mergeStaticMeshes)', () => {
  const prevDoc = (globalThis as { document?: unknown }).document;
  beforeAll(() => {
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(),
    };
  });
  afterAll(() => {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  });
  it('håller totalt antal draw calls kraftigt under v2.4.0-nivån (1 535 DC → ≤ 305 DC)', () => {
    const cache = new Cache();
    const asphaltTex = new THREE.Texture();
    const geoCmo = truckGeometry(CMO123);
    const yard = buildYard(geoCmo, cache, asphaltTex);
    const dock = buildDock(geoCmo, cache);
    const cmo = buildTruck(CMO123, geoCmo, cache);
    const eao = buildTruck(EAO533, truckGeometry(EAO533), cache);
    const trc = buildTruck(TYP_DRAGBIL_6X4, truckGeometry(TYP_DRAGBIL_6X4), cache);
    const tr38 = buildTrailer(TRAILER_PRESETS.full38, cache);
    const hct = buildHctUnits(cache, 'adouble34');
    const fl = buildDrivableForklift('counterbalance', cache);
    const jack = buildPalletJack(cache);

    const scen = defaultScenarioCMO123();
    const palGroup = new THREE.Group();
    for (const it of scen.items) palGroup.add(buildPallet(it, cache));

    const ibcItem: CargoItem = {
      id: 'ibc-test',
      name: 'IBC-tank 1000 L',
      kind: 'IBC',
      length: 1.2,
      width: 1.0,
      height: 1.16,
      mass: 920,
      cogHeight: 0.56,
      cogOffsetU: 0,
      cogOffsetV: 0,
      rotated: false,
      u: 1.0,
      v: 0.2,
      w: 0,
      loaded: true,
      stop: 1,
      fixed: false,
      stackable: false,
      liquidFill: 0.72,
    };
    const ibc = buildPallet(ibcItem, cache);

    const sYard = countDrawCalls(yard.group);
    const sDock = countDrawCalls(dock.group);
    const sCmo = countDrawCalls(cmo.rig);
    const sEao = countDrawCalls(eao.rig);
    const sTrc = countDrawCalls(trc.rig);
    const sPals = countDrawCalls(palGroup);
    const sIbc = countDrawCalls(ibc);
    const sTr38 = countDrawCalls(tr38.rig);
    const sHct = countDrawCalls(hct.group);
    const sFl = countDrawCalls(fl.rig);
    const sJack = countDrawCalls(jack);
    const totalDock = sYard.drawCalls + sDock.drawCalls + sCmo.drawCalls + sPals.drawCalls;
    const totalShadowDock = sYard.shadowDrawCalls + sDock.shadowDrawCalls + sCmo.shadowDrawCalls + sPals.shadowDrawCalls;

    // Skarpa draw-call-budgetar (före v2.5.0: YARD 908, DOCK 70, CMO123 359, 18 PALLETS 198 = 1 535 DC, 525 shadow DC;
    // uppmätt efter v2.5.0: YARD 78, DOCK 21, CMO123 115, 18 PALLETS 72 = 286 DC, 123 shadow DC → −81,4 % / −76,6 %)
    expect(sYard.instanced).toBeGreaterThanOrEqual(8); // 3 kon-lager + 1 stängsel + 4 träd-lager
    expect(sYard.drawCalls).toBeLessThanOrEqual(85);
    expect(sDock.drawCalls).toBeLessThanOrEqual(24);
    expect(sCmo.drawCalls).toBeLessThanOrEqual(120);
    expect(sEao.drawCalls).toBeLessThanOrEqual(115);
    expect(sTrc.drawCalls).toBeLessThanOrEqual(115);
    expect(sPals.drawCalls).toBeLessThanOrEqual(76);
    expect(sIbc.drawCalls).toBeLessThanOrEqual(7);
    expect(sTr38.drawCalls).toBeLessThanOrEqual(110);
    expect(sHct.drawCalls).toBeLessThanOrEqual(145);
    expect(sFl.drawCalls).toBeLessThanOrEqual(24);
    expect(sJack.drawCalls).toBeLessThanOrEqual(6);
    expect(totalDock).toBeLessThanOrEqual(305);
    expect(totalShadowDock).toBeLessThanOrEqual(140);

    disposeTruckModel(cmo, cache);
    disposeTruckModel(eao, cache);
    disposeTruckModel(trc, cache);
    disposeDockModel(dock, cache);
    disposeYardModel(yard, cache);
    disposeTrailerModel(tr38, cache);
    hct.dispose();
    asphaltTex.dispose();
    cache.dispose();
  });

  it('hanterar YardCone.knock(heading) och YardCone.reset() via InstancedMesh utan NaN', () => {
    const cache = new Cache();
    const asphaltTex = new THREE.Texture();
    const yard = buildYard(truckGeometry(CMO123), cache, asphaltTex);
    expect(yard.cones.length).toBeGreaterThanOrEqual(140);

    // Hitta InstancedMesh för konerna
    const coneInsts: THREE.InstancedMesh[] = [];
    yard.group.traverse((o) => {
      const im = o as THREE.InstancedMesh;
      if (im.isInstancedMesh && im.count === yard.cones.length) coneInsts.push(im);
    });
    expect(coneInsts.length).toBe(3);

    const cone0 = yard.cones[0]!;
    const before = new THREE.Matrix4();
    const knocked = new THREE.Matrix4();
    const restored = new THREE.Matrix4();
    coneInsts[0]!.getMatrixAt(0, before);

    expect(cone0.knocked).toBe(false);
    cone0.knock(0.75);
    expect(cone0.knocked).toBe(true);
    coneInsts[0]!.getMatrixAt(0, knocked);
    expect(knocked.equals(before)).toBe(false);
    for (const v of knocked.elements) expect(Number.isFinite(v)).toBe(true);

    cone0.reset();
    expect(cone0.knocked).toBe(false);
    coneInsts[0]!.getMatrixAt(0, restored);
    for (let i = 0; i < 16; i++) {
      expect(restored.elements[i]).toBeCloseTo(before.elements[i]!, 5);
    }

    disposeYardModel(yard, cache);
    asphaltTex.dispose();
    cache.dispose();
  });

  it('mergeStaticMeshes bevarar skip-noder, blandar inte noPick med pickable och bevarar bounding box', () => {
    const cache = new Cache();
    const root = new THREE.Group();
    const matA = cache.std(0x446688, { roughness: 0.5 });

    // 3 pickable statiska boxar (1 i en undergrupp)
    const sub = new THREE.Group();
    sub.position.set(2, 1, -1);
    sub.add(mesh(cache.box(1, 1, 1), matA, 0, 0, 0, true));
    root.add(sub);
    root.add(mesh(cache.box(1, 1, 1), matA, -2, 0.5, 1, true));
    root.add(mesh(cache.box(1, 1, 1), matA, 0, 0.5, 0, true));

    // 2 noPick-meshar med samma material -> egen bucket!
    root.add(noPick(mesh(cache.box(0.5, 0.5, 0.5), matA, 3, 0.25, 0, true)));
    root.add(noPick(mesh(cache.box(0.5, 0.5, 0.5), matA, 4, 0.25, 0, true)));

    // 1 skyddad skip-mesh med samma material -> ska INTE slås ihop!
    const dynamicPart = mesh(cache.box(0.8, 0.8, 0.8), matA, -4, 0.4, 0, true);
    root.add(dynamicPart);

    const boxBefore = new THREE.Box3().setFromObject(root);
    mergeStaticMeshes(root, cache, new Set<THREE.Object3D>([dynamicPart]));
    const boxAfter = new THREE.Box3().setFromObject(root);

    // Resultat: 1 pickable-batch + 1 noPick-batch + 1 dynamicPart = 3 meshar (ner från 6)
    const remaining: THREE.Mesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) remaining.push(o as THREE.Mesh);
    });
    expect(remaining.length).toBe(3);
    expect(remaining).toContain(dynamicPart);

    // Kontrollera att noPick-flaggan bevarats och separerats från pickable
    const noPickMeshes = remaining.filter((m) => m.raycast !== THREE.Mesh.prototype.raycast);
    const pickableMeshes = remaining.filter((m) => m.raycast === THREE.Mesh.prototype.raycast);
    expect(noPickMeshes.length).toBe(1);
    expect(pickableMeshes.length).toBe(2); // dynamicPart + den sammanslagna pickable-batchen

    // Bounding box ska vara identisk
    expect(boxAfter.min.distanceTo(boxBefore.min)).toBeLessThan(1e-5);
    expect(boxAfter.max.distanceTo(boxBefore.max)).toBeLessThan(1e-5);

    // Sammanslagna geometrier får inte ligga i cache (så dispose kan frigöra dem fritt)
    for (const m of remaining) {
      if (m !== dynamicPart) {
        expect(cache.hasGeo(m.geometry)).toBe(false);
        m.geometry.dispose();
      }
    }
    cache.dispose();
  });

  it('frigör alla sammanslagna icke-cachade geometrier vid dispose utan att röra cachade geometrier', () => {
    const cache = new Cache();
    const geo = truckGeometry(CMO123);
    const truck = buildTruck(CMO123, geo, cache);

    const nonCachedGeos = new Set<THREE.BufferGeometry>();
    const cachedGeos = new Set<THREE.BufferGeometry>();
    truck.rig.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.geometry) return;
      if (cache.hasGeo(m.geometry)) cachedGeos.add(m.geometry);
      else nonCachedGeos.add(m.geometry);
    });
    expect(nonCachedGeos.size).toBeGreaterThan(0);
    expect(cachedGeos.size).toBeGreaterThan(0);

    const disposedSet = new Set<THREE.BufferGeometry>();
    for (const g of [...nonCachedGeos, ...cachedGeos]) {
      const orig = g.dispose.bind(g);
      g.dispose = () => {
        disposedSet.add(g);
        orig();
      };
    }

    disposeTruckModel(truck, cache);
    for (const g of nonCachedGeos) expect(disposedSet.has(g)).toBe(true);
    for (const g of cachedGeos) expect(disposedSet.has(g)).toBe(false);

    cache.dispose();
  });
});
