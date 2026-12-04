import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HCT_PRESETS, type HctPresetId } from '../src/physics/multiArticulation';
import { MaterialLibrary } from '../src/rendering/materials/MaterialLibrary';
import { hctLoadableUnitSpecs, hctUnitProfile, LOADABLE_TRAILERS, trailerProfile } from '../src/trailerUnit';
import { mountVehicleRig, unmountVehicleRig } from '../src/ui/three/dockRig';
import { buildYard, Cache, disposeYardModel, truckGeometry } from '../src/ui/three/models';
import { BUILTIN_PROFILES } from '../src/vehicles/registry';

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
  return {
    width: 64,
    height: 64,
    getContext: () => ctx,
  };
}

describe('WebGL-kontextåteranvändning via dockRig (mountVehicleRig / unmountVehicleRig)', () => {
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

  it('byter fordon, typsläp och HCT-enheter upprepade gånger på samma scen utan scenläcka eller rivna delade resurser', () => {
    const cmo123 = BUILTIN_PROFILES.find((v) => v.registration === 'CMO123')!;
    const eao533 = BUILTIN_PROFILES.find((v) => v.registration === 'EAO533')!;
    const scene = new THREE.Scene();
    const cache = new Cache();
    const matLib = new MaterialLibrary();
    const dummyTex = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255]), 1, 1);
    const sharedGroundMat = new THREE.MeshStandardMaterial({ map: dummyTex, roughness: 0.9 });

    const geoCmo = truckGeometry(cmo123);
    const yard = buildYard(geoCmo, cache, dummyTex, sharedGroundMat, matLib);
    scene.add(yard.group);
    const lampLights = [-30, -6, geoCmo.rearEnd + 2].map((x) => {
      const l = new THREE.PointLight(0xffd7a0, 0, 34, 1.3);
      l.position.set(x, 6.8, -7.2);
      scene.add(l);
      return l;
    });

    const baselineChildren = scene.children.length;
    const fullTrailer = trailerProfile(LOADABLE_TRAILERS.at(-1)!);
    const hctId = Object.keys(HCT_PRESETS).at(-1) as HctPresetId;
    const hctUnits = hctLoadableUnitSpecs(hctId).map(hctUnitProfile);
    expect(hctUnits.length).toBeGreaterThanOrEqual(2);
    const sequence = [cmo123, fullTrailer, ...hctUnits, eao533, cmo123];

    let activeRig = mountVehicleRig({
      scene,
      vehicle: sequence[0]!,
      geo: truckGeometry(sequence[0]!),
      cache,
      matLib,
      hq: true,
      yard,
      lampLights,
    });
    const childrenWithOneRig = scene.children.length;
    expect(childrenWithOneRig).toBeGreaterThan(baselineChildren);

    for (let i = 1; i < sequence.length; i++) {
      const nextVeh = sequence[i]!;
      const nextGeo = truckGeometry(nextVeh);
      unmountVehicleRig(scene, activeRig, cache);
      expect(scene.children.length).toBe(baselineChildren);

      activeRig = mountVehicleRig({
        scene,
        vehicle: nextVeh,
        geo: nextGeo,
        cache,
        matLib,
        hq: true,
        yard,
        lampLights,
      });

      // Exakt samma antal direkta barn i scenen efter varje byte (noll ackumulerad läcka)
      expect(scene.children.length).toBe(childrenWithOneRig);
      // Bakre gatlykta och gårdens stolp-hinder ska ha flyttats efter nya fordonets bakstam
      expect(lampLights[2]!.position.x).toBeCloseTo(nextGeo.rearEnd + 2, 5);
      expect(yard.obstacles[2]!.x0).toBeCloseTo(nextGeo.rearEnd + 15.5 - 0.15, 5);
    }

    // Slutstädning ska återställa scenen helt och behålla delat markmaterial intakt tills explicit disposal
    unmountVehicleRig(scene, activeRig, cache);
    expect(scene.children.length).toBe(baselineChildren);

    disposeYardModel(yard, cache, sharedGroundMat);
    sharedGroundMat.dispose();
    dummyTex.dispose();
    matLib.dispose();
    cache.dispose();
  });
});
