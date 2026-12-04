import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  computeSurfaceAudioLevels,
  detectRouteSurfaceHits,
  E4_HCT_ROUTE,
  NORRLAND_SKOG_ROUTE,
  ROUTE_LIST,
  SWEDISH_ROUTE,
  VINTERFJALL_ROUTE,
} from '../src/game/route';
import { Cache } from '../src/ui/three/models';
import { buildRouteWorld } from '../src/ui/three/roadMesh';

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

function countRouteDrawCalls(root: THREE.Object3D): { drawCalls: number; shadowDrawCalls: number; instanced: number } {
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
      const m = o as THREE.InstancedMesh;
      const n = Array.isArray(m.material) ? m.material.length : 1;
      drawCalls += n;
      if (m.castShadow) shadowDrawCalls += n;
    } else if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      const n = Array.isArray(m.material) ? m.material.length : 1;
      drawCalls += n;
      if (m.castShadow) shadowDrawCalls += n;
    }
  });
  return { drawCalls, shadowDrawCalls, instanced };
}

function geoSize(geo: THREE.BufferGeometry): THREE.Vector3 {
  geo.computeBoundingBox();
  const v = new THREE.Vector3();
  geo.boundingBox!.getSize(v);
  return v;
}

describe('v2.6.0 Rutt-3D-batchning, Cache-härdning & nordiskt ruttljud', () => {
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

  it('kapar draw calls med ~62–68 % på samtliga 4 svenska 3D-rutter och bevarar noPick & routeSurfaces', () => {
    const budgets: Record<string, { maxDc: number; maxShadowDc: number }> = {
      kaj_till_kund: { maxDc: 80, maxShadowDc: 14 }, // före v2.6.0: 228 DC / 26 shadow DC
      vinterfjall: { maxDc: 70, maxShadowDc: 12 }, // före v2.6.0: 198 DC / 22 shadow DC
      e4_hct: { maxDc: 76, maxShadowDc: 15 }, // före v2.6.0: 181 DC / 16 shadow DC
      norrland_skog: { maxDc: 84, maxShadowDc: 15 }, // före v2.6.0: 206 DC / 32 shadow DC
    };

    for (const rt of ROUTE_LIST) {
      const cache = new Cache();
      const world = buildRouteWorld(cache, rt, { eventsEnabled: true });
      const stats = countRouteDrawCalls(world.group);
      const b = budgets[rt.id]!;

      expect(stats.drawCalls).toBeLessThanOrEqual(b.maxDc);
      expect(stats.shadowDrawCalls).toBeLessThanOrEqual(b.maxShadowDc);
      expect(stats.instanced).toBeGreaterThanOrEqual(9);

      // Alla meshar (inkl. nybildade batchade) ska vara noPick så lastningsklick aldrig störs
      world.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          expect(o.raycast).not.toBe(THREE.Mesh.prototype.raycast);
        }
      });

      // Vägytorna ligger samlade och batchade i routeSurfaces (5–7 DC i stället för ~25 DC)
      const surf = world.group.getObjectByName('routeSurfaces');
      expect(surf).toBeDefined();
      const surfStats = countRouteDrawCalls(surf!);
      expect(surfStats.drawCalls).toBeLessThanOrEqual(8);
      expect(surfStats.drawCalls).toBeGreaterThanOrEqual(5);

      // Dynamiska aktörer och Stopp 1-kundtruckens dolda pall fungerar oförändrat efter batchning
      world.triggerStop1Forklift();
      world.updateDynamic(1.6, true);
      expect(world.group.getObjectByName('unloadPallet')).toBeDefined();

      world.dispose();
      cache.dispose();
    }
  });

  it('åtgärdar de 4 Cache-mutationsbuggarna: delade hjul- och timmergeometrier roteras aldrig vid upprepade ruttstarter på samma Cache', () => {
    const cache = new Cache();

    // Körning 1 över alla 4 rutter på samma Cache
    const run1Bounds = new Map<string, THREE.Vector3>();
    for (const rt of ROUTE_LIST) {
      const w1 = buildRouteWorld(cache, rt, { eventsEnabled: true });
      w1.group.updateMatrixWorld(true);
      const b1 = new THREE.Box3().setFromObject(w1.group);
      const sz = new THREE.Vector3();
      b1.getSize(sz);
      run1Bounds.set(rt.id, sz);
      w1.dispose();
    }

    // Kontrollera orienteringen på de fyra nycklade geometrierna direkt i Cache:
    // - Timmerstockarna på Norrlands Skogsled ska ligga horisontellt längs X (~7,2 m långa, ~0,56 m höga)
    const logSize1 = geoSize(cache.get('routeTimberLog', () => new THREE.BufferGeometry()));
    expect(logSize1.x).toBeCloseTo(7.2, 3);
    expect(logSize1.y).toBeCloseTo(0.56, 2);

    // - LGF-traktorns hjul ska ha rullaxeln längs Z (bredd Z ≈ 0,42/0,30 m, diameter X/Y ≈ 1,44/0,92 m)
    const rearW1 = geoSize(cache.get('routeLgfRearWheel', () => new THREE.BufferGeometry()));
    expect(rearW1.z).toBeCloseTo(0.42, 3);
    expect(rearW1.y).toBeCloseTo(1.44, 2);
    const frontW1 = geoSize(cache.get('routeLgfFrontWheel', () => new THREE.BufferGeometry()));
    expect(frontW1.z).toBeCloseTo(0.3, 3);
    expect(frontW1.y).toBeCloseTo(0.92, 2);

    // - Stopp 1-kundtruckens hjul ska ha axeln längs X (bredd X ≈ 0,22 m, diameter Y ≈ 0,56 m)
    const flW1 = geoSize(cache.get('routeStop1FlWheel', () => new THREE.BufferGeometry()));
    expect(flW1.x).toBeCloseTo(0.22, 3);
    expect(flW1.y).toBeCloseTo(0.56, 2);

    // Körning 2 & 3 på EXAKT samma återanvända Cache (simulering av v2.4.0+ WebGL-återanvändning)
    for (let repeat = 0; repeat < 2; repeat++) {
      for (const rt of ROUTE_LIST) {
        const w2 = buildRouteWorld(cache, rt, { eventsEnabled: true });
        w2.group.updateMatrixWorld(true);
        const b2 = new THREE.Box3().setFromObject(w2.group);
        const sz2 = new THREE.Vector3();
        b2.getSize(sz2);
        const sz1 = run1Bounds.get(rt.id)!;
        expect(sz2.x).toBeCloseTo(sz1.x, 4);
        expect(sz2.y).toBeCloseTo(sz1.y, 4);
        expect(sz2.z).toBeCloseTo(sz1.z, 4);
        w2.dispose();
      }
    }

    // Alla 4 cachade geometrier är helt oförändrade efter 3 körningar
    expect(geoSize(cache.get('routeTimberLog', () => new THREE.BufferGeometry())).distanceTo(logSize1)).toBeLessThan(1e-6);
    expect(geoSize(cache.get('routeLgfRearWheel', () => new THREE.BufferGeometry())).distanceTo(rearW1)).toBeLessThan(1e-6);
    expect(geoSize(cache.get('routeLgfFrontWheel', () => new THREE.BufferGeometry())).distanceTo(frontW1)).toBeLessThan(1e-6);
    expect(geoSize(cache.get('routeStop1FlWheel', () => new THREE.BufferGeometry())).distanceTo(flW1)).toBeLessThan(1e-6);

    cache.dispose();
  });

  it('RouteWorld.dispose() frigör 100 % av alla sammanslagna och egenägda geometrier utan att röra delad Cache', () => {
    for (const rt of ROUTE_LIST) {
      const cache = new Cache();
      const world = buildRouteWorld(cache, rt, { eventsEnabled: true });

      const nonCachedGeos = new Set<THREE.BufferGeometry>();
      const cachedGeos = new Set<THREE.BufferGeometry>();
      world.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.geometry) {
          if (cache.hasGeo(m.geometry)) cachedGeos.add(m.geometry);
          else nonCachedGeos.add(m.geometry);
        }
      });
      expect(nonCachedGeos.size).toBeGreaterThan(8);

      const disposed = new Set<THREE.BufferGeometry>();
      const spy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose').mockImplementation(function (this: THREE.BufferGeometry) {
        disposed.add(this);
      });
      try {
        world.dispose();
      } finally {
        spy.mockRestore();
      }

      for (const g of nonCachedGeos) {
        expect(disposed.has(g)).toBe(true);
      }
      for (const g of cachedGeos) {
        expect(disposed.has(g)).toBe(false);
      }

      cache.dispose();
    }
  });

  it('detectRouteSurfaceHits orakel: broskarvsdunk axel för axel, lyft stödaxel, backning, teleportskydd & tjälskottsvågor', () => {
    // 1. Framaxel korsar Älvbrons första expansionsfog vid s = 1 470 m i 15 m/s (54 km/h) → intensity = 15/20 = 0,75
    const hFront = detectRouteSurfaceHits(
      { front_s: 1469.7, drive_s: 1465.0, tag_s: 1463.65 },
      { front_s: 1470.1, drive_s: 1465.4, tag_s: 1464.05 },
      15,
      SWEDISH_ROUTE,
    );
    expect(hFront).toEqual([{ kind: 'bridge_joint', axle: 'front', intensity: 0.75, s: 1470 }]);

    // 2. Drivaxel och stödaxel korsar samma skarv 4,7 m resp. 6,05 m senare i 22 m/s (intensity klampad till 1,0)
    const hDrive = detectRouteSurfaceHits(
      { front_s: 1474.6, drive_s: 1469.9, tag_s: 1468.55 },
      { front_s: 1475.0, drive_s: 1470.3, tag_s: 1468.95 },
      22,
      SWEDISH_ROUTE,
    );
    expect(hDrive).toEqual([{ kind: 'bridge_joint', axle: 'drive', intensity: 1, s: 1470 }]);

    const hTag = detectRouteSurfaceHits(
      { front_s: 1475.9, drive_s: 1471.2, tag_s: 1469.85 },
      { front_s: 1476.3, drive_s: 1471.6, tag_s: 1470.25 },
      2, // låg fart: golv 0,25
      SWEDISH_ROUTE,
    );
    expect(hTag).toEqual([{ kind: 'bridge_joint', axle: 'tag', intensity: 0.25, s: 1470 }]);

    // 3. Lyft stödaxel (tag_s: null) ger ingen stödaxelträff
    const hTagLifted = detectRouteSurfaceHits(
      { front_s: 1475.9, drive_s: 1471.2, tag_s: null },
      { front_s: 1476.3, drive_s: 1471.6, tag_s: null },
      16,
      SWEDISH_ROUTE,
    );
    expect(hTagLifted).toEqual([]);

    // 4. Backning över samma skarv detekteras också
    const hRev = detectRouteSurfaceHits(
      { front_s: 1470.2, drive_s: 1465.5, tag_s: null },
      { front_s: 1469.8, drive_s: 1465.1, tag_s: null },
      -4,
      SWEDISH_ROUTE,
    );
    expect(hRev).toEqual([{ kind: 'bridge_joint', axle: 'front', intensity: 0.25, s: 1470 }]);

    // 5. Teleport-/respawnskydd (|Δs| > 12 m) ger 0 fantomträffar
    const hTeleport = detectRouteSurfaceHits(
      { front_s: 1400, drive_s: 1395.3, tag_s: 1393.95 },
      { front_s: 1500, drive_s: 1495.3, tag_s: 1493.95 },
      20,
      SWEDISH_ROUTE,
    );
    expect(hTeleport).toEqual([]);

    // 6. Tjälskott på Norrlands Skogsled (1 620..1 710 m, depth_m = 0,044 m, 9 m våglängd):
    //    Mitten-vågtopp vid k = 4 → sCrest = 1 620 + 4,5·9 = 1 660,5 m, u = 40,5/90 = 0,45, env = sin(0,45π) ≈ 0,987688
    const hFrost = detectRouteSurfaceHits(
      { front_s: 1660.2, drive_s: 1655.5, tag_s: 1654.15 },
      { front_s: 1660.7, drive_s: 1656.0, tag_s: 1654.65 },
      14,
      NORRLAND_SKOG_ROUTE,
    );
    expect(hFrost).toHaveLength(1);
    expect(hFrost[0]!.kind).toBe('frost_heave');
    expect(hFrost[0]!.axle).toBe('front');
    expect(hFrost[0]!.s).toBeCloseTo(1660.5, 5);
    expect(hFrost[0]!.intensity).toBeCloseTo(Math.sin(Math.PI * 0.45), 5);
  });

  it('computeSurfaceAudioLevels orakel: handräknade nivåer för torrt, grusväg, våt asfalt, E4 kustregnskur, vattenbassäng & snödrev', () => {
    // 1. Torr asfalt → 0 på båda kanaler
    expect(
      computeSurfaceAudioLevels({ speed_ms: 20, onGravel: false, road: 'dry', weatherWetness: 0, waterDepth_mm: 0 }),
    ).toEqual({ gravelLevel: 0, wetSprayLevel: 0 });

    // 2. Norrlands Skogsled grusväg i 9,5 m/s → gravelLevel = (9,5 − 1,0) / 17,0 = 0,5
    const gravelMid = computeSurfaceAudioLevels({ speed_ms: 9.5, onGravel: true, road: 'dry', weatherWetness: 0, waterDepth_mm: 0 });
    expect(gravelMid.gravelLevel).toBeCloseTo(0.5, 6);
    expect(gravelMid.wetSprayLevel).toBe(0);

    // 3. Våt asfalt i 12 m/s → speedFactor = (12 − 2) / 20 = 0,5, wetness = 0,48 → 0,24
    const wetRoad = computeSurfaceAudioLevels({ speed_ms: 12, onGravel: false, road: 'wet', weatherWetness: 0, waterDepth_mm: 0 });
    expect(wetRoad.gravelLevel).toBe(0);
    expect(wetRoad.wetSprayLevel).toBeCloseTo(0.24, 6);

    // 4. E4 Högbron kustregnskur (wetness 0,95, waterDepth 2,2 mm) i 22 m/s → speedFactor = 1,0, max(0,95·0,72=0,684, 2,2/3,5=0,6286) = 0,684
    const e4Wz = E4_HCT_ROUTE.weatherZones[0]!;
    const e4Squall = computeSurfaceAudioLevels({
      speed_ms: 22,
      onGravel: false,
      road: 'dry',
      weatherWetness: e4Wz.wetness,
      waterDepth_mm: e4Wz.waterDepth_mm,
    });
    expect(e4Squall.wetSprayLevel).toBeCloseTo(0.684, 5);

    // 5. Provbanans 6 mm vattenbassäng i 22 m/s → mättad 1,0
    const pool = computeSurfaceAudioLevels({ speed_ms: 22, onGravel: false, road: 'dry', weatherWetness: 0, waterDepth_mm: 6 });
    expect(pool.wetSprayLevel).toBe(1);

    // 6. Vinterfjället snödrev (snöunderlag, 0,4 mm) ger inte våt-asfalt-stänk
    const winterWz = VINTERFJALL_ROUTE.weatherZones[0]!;
    const snowSquall = computeSurfaceAudioLevels({
      speed_ms: 18,
      onGravel: false,
      road: 'snow',
      weatherWetness: winterWz.wetness,
      waterDepth_mm: winterWz.waterDepth_mm,
    });
    expect(snowSquall.wetSprayLevel).toBe(0);
  });
});
