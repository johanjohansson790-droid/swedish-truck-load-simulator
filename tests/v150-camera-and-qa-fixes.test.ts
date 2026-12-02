import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clampDockTarget,
  computeDockCameraPose,
  computeDriveHudBounds,
  computePipLayout,
  DEFAULT_CAMERA_SETTINGS,
  sanitizeCameraSettings,
  type DockFrameGeo,
  type PipRect,
} from '../src/ui/three/cameraConfig';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { cloneProfile } from '../src/vehicles/registry';
import { cargoSpaceOf, makePallet } from '../src/cargo/scenario';
import { defaultThermoWall, thermoWallSpan } from '../src/cargo/thermoWall';
import { defaultDoubleDeck } from '../src/cargo/doubleDeck';
import { securingAnalysis } from '../src/physics/securing';
import { resolvePowertrain } from '../src/physics/powertrain';
import { mergeWeighings, weigh } from '../src/game/weighing';
import { trailerProfile } from '../src/trailerUnit';
import { findFree, nudge, rotate } from '../src/ui/components/cargoActions';
import { bestPlacement } from '../src/placement';
import { unloadingPlan } from '../src/unloading';

function rectsOverlap(a: PipRect, b: PipRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

describe('Kamerainställningar, inramning och överlappsfri PIP-layout (cameraConfig.ts)', () => {
  it('validerar och begränsar kamerainställningar till säkra intervall', () => {
    const clamped = sanitizeCameraSettings({
      fovDeg: 140,
      rotateSpeed: 0.05,
      zoomSpeed: 9,
      panSpeed: Number.NaN,
      chaseDistanceScale: 0.2,
      damping: false,
      invertY: true,
      driveFreeLook: false,
      driveAutoCenter: false,
      topCamFollowHeading: true,
    });
    expect(clamped.fovDeg).toBe(65);
    expect(clamped.rotateSpeed).toBe(0.4);
    expect(clamped.zoomSpeed).toBe(2.0);
    expect(clamped.panSpeed).toBe(DEFAULT_CAMERA_SETTINGS.panSpeed);
    expect(clamped.chaseDistanceScale).toBe(0.7);
    expect(clamped.damping).toBe(false);
    expect(clamped.invertY).toBe(true);
    expect(clamped.driveFreeLook).toBe(false);
    expect(clamped.topCamFollowHeading).toBe(true);
  });

  it('ramar in både 7,35 m skåpbil (CMO123) och 13,6 m BK4-släp utan vänsterklippning även vid 1144×1274', () => {
    const cmoGeo: DockFrameGeo = { front: 1.4, rearEnd: 8.75, frontOverhang: 1.4, floorY: 1.24, boxTop: 3.9, L: 7.35, W: 2.5 };
    const bk4Geo: DockFrameGeo = { front: -0.5, rearEnd: 13.1, frontOverhang: 2.2, floorY: 1.22, boxTop: 4.15, L: 13.6, W: 2.55 };
    const narrowAspect = 1144 / 1274;
    const fov = 42;
    const tanH = Math.tan(((fov * Math.PI) / 180) / 2) * narrowAspect;

    for (const [geo, dockX0] of [
      [cmoGeo, 8.83],
      [bk4Geo, 13.18],
    ] as const) {
      const sida = computeDockCameraPose('sida', geo, dockX0, narrowAspect, fov);
      const halfVisX = sida.pos.z * tanH;
      // Hela fordonet från främre stötfångare/dolly (−frontOverhang) till bakstam (rearEnd) ska rymmas i sidovyn
      expect(sida.target.x - halfVisX).toBeLessThan(-geo.frontOverhang);
      expect(sida.target.x + halfVisX).toBeGreaterThan(geo.rearEnd);

      const ovan = computeDockCameraPose('ovan', geo, dockX0, narrowAspect, fov);
      const halfOvanX = (ovan.pos.y - geo.floorY) * tanH;
      expect(ovan.target.x - halfOvanX).toBeLessThan(-geo.frontOverhang);
      expect(ovan.target.x + halfOvanX).toBeGreaterThan(geo.rearEnd);

      const snett = computeDockCameraPose('snett', geo, dockX0, narrowAspect, fov);
      expect(snett.pos.z).toBeGreaterThan(10);
      expect(snett.maxDistance).toBeGreaterThanOrEqual(60);
    }

    // Långt 13,6 m BK4-släp kräver större kameraavstånd och maxDistance än 7,35 m CMO123
    const cmoSida = computeDockCameraPose('sida', cmoGeo, 8.83, narrowAspect, fov);
    const bk4Sida = computeDockCameraPose('sida', bk4Geo, 13.18, narrowAspect, fov);
    expect(bk4Sida.pos.z).toBeGreaterThan(cmoSida.pos.z + 5);
    expect(bk4Sida.maxDistance).toBeGreaterThan(cmoSida.maxDistance);
  });

  it('begränsar OrbitControls blickpunkt så panorering aldrig tappar bort lastbilen', () => {
    const geo: DockFrameGeo = { front: 1.4, rearEnd: 8.75, frontOverhang: 1.4, floorY: 1.24, boxTop: 3.9, L: 7.35, W: 2.5 };
    const clamped = clampDockTarget({ x: -200, y: -15, z: 99 }, geo, 8.83);
    expect(clamped.x).toBeGreaterThanOrEqual(-12);
    expect(clamped.y).toBeGreaterThanOrEqual(0.2);
    expect(clamped.z).toBeLessThanOrEqual(14);
  });

  it('garanterar noll överlapp mellan backspeglar, backkamera, .test-hud och Motor-HUD vid alla skärmstorlekar', () => {
    // Exakt QA-fönsterstorlek (1144 × 1274) med båda speglar + backkamera aktiva
    const qa = computePipLayout(1144, 1274, false, true, true, true);
    expect(qa.leftMirror).not.toBeNull();
    expect(qa.rightMirror).not.toBeNull();
    expect(qa.backupCam).not.toBeNull();
    expect(rectsOverlap(qa.leftMirror!, qa.backupCam!)).toBe(false);
    expect(rectsOverlap(qa.backupCam!, qa.rightMirror!)).toBe(false);
    expect(rectsOverlap(qa.leftMirror!, qa.rightMirror!)).toBe(false);
    // Höger backspegel får inte inkräkta på .test-hud (338 px från högerkant)
    expect(qa.rightMirror!.x + qa.rightMirror!.w).toBeLessThanOrEqual(1144 - 338);
    // Motor-HUD lyfts ovanför vänster backspegel
    expect(qa.ptHudBottomPx).toBeGreaterThanOrEqual(qa.leftMirror!.y + qa.leftMirror!.h + 12);

    // Svep över skrivbordsbredder från 600 px till 1920 px
    for (const w of [600, 640, 760, 860, 960, 1024, 1144, 1280, 1366, 1440, 1920]) {
      for (const h of [400, 480, 720, 1080]) {
        const lay = computePipLayout(w, h, false, true, true, true);
        if (h < 420 || w < 640) {
          expect(lay.leftMirror).toBeNull();
          expect(lay.rightMirror).toBeNull();
          expect(lay.backupCam).toBeNull();
          continue;
        }
        const active = [lay.leftMirror, lay.rightMirror, lay.backupCam].filter((r): r is PipRect => r !== null);
        for (let i = 0; i < active.length; i++) {
          expect(active[i]!.x).toBeGreaterThanOrEqual(14);
          expect(active[i]!.x + active[i]!.w).toBeLessThanOrEqual(w - 338 + 1);
          for (let j = i + 1; j < active.length; j++) {
            expect(rectsOverlap(active[i]!, active[j]!)).toBe(false);
          }
        }
      }
    }

    // Pekskärms-svep (iPad / platta)
    for (const [w, h] of [
      [768, 1024],
      [1024, 768],
      [1180, 820],
      [1366, 1024],
    ] as const) {
      const tLay = computePipLayout(w, h, true, true, true, true);
      const active = [tLay.leftMirror, tLay.rightMirror, tLay.backupCam].filter((r): r is PipRect => r !== null);
      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          expect(rectsOverlap(active[i]!, active[j]!)).toBe(false);
        }
      }
    }
  });
});

describe('Mellanväggens märkta kapacitet, svensk decimalpunkt och släpvägning', () => {
  it('godkänner last mot 2-zons mellanvägg när märkt kapacitet (daN) anges, och håller "kan inte fastställas" utan märkning', () => {
    const sp = cargoSpaceOf(CMO123);
    const wall = { ...defaultThermoWall(sp.length, true), u_m: 3.0, lockedInRails: true };
    const span = thermoWallSpan(wall);
    // 1 200 kg pall direkt bakom mellanväggen (μ = 0,2 → kraft framåt = 1200 * (0,8 − 0,2) * 9,80665 = 7 060,8 N ≈ 706 daN)
    const item = { ...makePallet('EUR', 1200, span.u1, 0, 'Pall bakom vägg'), id: 'p1', loaded: true };

    // Utan märkt kapacitet → uppskattat 800 daN → under gräns men ok === null ("kan inte fastställas")
    const unrated = securingAnalysis([item], sp, { mu: 0.2, dividerSpan: span, dividerCapacity_daN: null });
    const divUnrated = unrated.barriers.find((b) => b.kind === 'divider' && b.dir === 'forward');
    expect(divUnrated).toBeDefined();
    expect(divUnrated!.capacityEstimated).toBe(true);
    expect(divUnrated!.ok).toBeNull();

    // Med märkt kapacitet 1 000 daN → godkänd (ok === true, capacityEstimated === false)
    const ratedOk = securingAnalysis([item], sp, { mu: 0.2, dividerSpan: span, dividerCapacity_daN: 1000 });
    const divOk = ratedOk.barriers.find((b) => b.kind === 'divider' && b.dir === 'forward');
    expect(divOk!.capacityEstimated).toBe(false);
    expect(divOk!.capacity_N).toBe(10_000);
    expect(divOk!.ok).toBe(true);

    // Med märkt kapacitet 600 daN (< 706 daN) → underkänd (ok === false)
    const ratedFail = securingAnalysis([item], sp, { mu: 0.2, dividerSpan: span, dividerCapacity_daN: 600 });
    const divFail = ratedFail.barriers.find((b) => b.kind === 'divider' && b.dir === 'forward');
    expect(divFail!.capacityEstimated).toBe(false);
    expect(divFail!.ok).toBe(false);
  });

  it('formaterar typisk slutväxel med svenskt decimalkomma (3,08:1 för ≥ 60 t tågvikt, 2,64:1 för lättare solo)', () => {
    const cmoPt = resolvePowertrain(CMO123);
    expect(cmoPt.gearboxFamily).toBe('overdrive_12');
    expect(cmoPt.provenance.rearAxleRatio.note).toContain('3,08:1');
    expect(cmoPt.provenance.rearAxleRatio.note).not.toContain('3.08:1');

    const solo = cloneProfile(CMO123);
    solo.coupling = null;
    const soloPt = resolvePowertrain(solo);
    expect(soloPt.gearboxFamily).toBe('direct_12');
    expect(soloPt.provenance.rearAxleRatio.note).toContain('2,64:1');
    expect(soloPt.provenance.rearAxleRatio.note).not.toContain('2.64:1');
  });

  it('mergeWeighings bevarar släpets axlar, axelgrupper och lagliga/tekniska gränser i WeighingReport', () => {
    const tr = trailerProfile('full38');
    const truckItems = [{ ...makePallet('EUR', 900, 0.5, 0.2, 'T1'), id: 't1', loaded: true }];
    const trailerItems = [{ ...makePallet('EUR', 1000, 1.0, 0.2, 'S1'), id: 's1', loaded: true }];
    const wTruck = weigh(CMO123, truckItems, { roadClass: 'BK4', lifted: [] }, 42);
    const wTrailer = weigh(tr, trailerItems, { roadClass: 'BK4', lifted: [] }, 99);
    expect(wTruck).not.toBeNull();
    expect(wTrailer).not.toBeNull();

    const merged = mergeWeighings(wTruck!, wTrailer!);
    const trAxles = merged.axles.filter((a) => a.id.startsWith('Släp '));
    expect(trAxles.length).toBeGreaterThanOrEqual(5);
    // Varje släpaxel har nu matchande kontroll med känd gräns (inte "okänd"!)
    for (const ax of trAxles) {
      const checks = merged.evaluation.checks.filter(
        (c) => (c.id === `legal.axle.${ax.id}` || c.id === `tech.axle.${ax.id}`) && c.limit !== null,
      );
      expect(checks.length).toBeGreaterThan(0);
    }
    // Släpets axelgrupper (dolly + trippelboggi) följer med och har kända gränser
    const trGroups = merged.groups.filter((g) => g.id.startsWith('Släp '));
    expect(trGroups.length).toBeGreaterThanOrEqual(2);
    for (const grp of trGroups) {
      const gChecks = merged.evaluation.checks.filter(
        (c) => (c.id === `legal.group.${grp.id}` || c.id === `tech.group.${grp.id}`) && c.limit !== null,
      );
      expect(gChecks.length).toBeGreaterThan(0);
    }
    // Dragbilens bruttogräns påverkas inte av släpets bruttoviktskontroller
    const grossLimits = merged.evaluation.checks
      .filter((c) => c.category !== 'advisory' && c.id.includes('gross') && c.limit !== null)
      .map((c) => c.limit!);
    const truckGrossLimits = wTruck!.evaluation.checks
      .filter((c) => c.category !== 'advisory' && c.id.includes('gross') && c.limit !== null)
      .map((c) => c.limit!);
    expect(Math.min(...grossLimits)).toBe(Math.min(...truckGrossLimits));
  });

  it('cargoActions (nudge, findFree, rotate), bestPlacement och unloadingPlan respekterar 2-zons mellanvägg & bomplan', () => {
    const sp = cargoSpaceOf(CMO123);
    const wall = { ...defaultThermoWall(sp.length, true), u_m: 3.0, lockedInRails: true };
    const span = thermoWallSpan(wall);
    const placeOpts = { thermoWall: wall };

    // Pall direkt framför mellanväggen får inte kunna knuffas rakt genom väggen
    const pFront = { ...makePallet('EUR', 700, span.u0 - 1.2, 0.2, 'P1'), id: 'p1', loaded: true, stop: 1 };
    const nudged = nudge(pFront, 0.5, 0, [pFront], CMO123, placeOpts);
    expect(nudged).toBeNull();

    // Rotation på plats som skulle korsa väggen hittar en giltig plats som inte krockar med väggen
    const rot = rotate(pFront, [pFront], CMO123, placeOpts);
    if (rot) {
      const u = rot.u ?? pFront.u;
      const len = rot.rotated ? pFront.width : pFront.length;
      expect(u + len <= span.u0 + 1e-6 || u >= span.u1 - 1e-6).toBe(true);
    }

    // findFree & bestPlacement undviker mellanväggens span
    const pNew = { ...makePallet('EUR', 700, 0, 0, 'P2'), id: 'p2', loaded: false };
    const free = findFree(pNew, [pFront], CMO123, undefined, placeOpts);
    expect(free).not.toBeNull();
    expect(free!.u + pNew.length <= span.u0 + 1e-6 || free!.u >= span.u1 - 1e-6).toBe(true);

    const best = bestPlacement(CMO123, [pFront, pNew], 'p2', { roadClass: 'BK1', lifted: [], thermoWall: wall });
    expect(best).not.toBeNull();
    const bLen = best!.rotated ? pNew.width : pNew.length;
    expect(best!.u + bLen <= span.u0 + 1e-6 || best!.u >= span.u1 - 1e-6).toBe(true);

    // unloadingPlan räknar in mellanväggens och bomplanets egenvikt i varje lossningssteg
    const dd = defaultDoubleDeck(sp.length, true);
    const planPlain = unloadingPlan(CMO123, [pFront], { roadClass: 'BK1', lifted: [] });
    const planEquip = unloadingPlan(CMO123, [pFront], { roadClass: 'BK1', lifted: [], thermoWall: wall, doubleDeck: dd });
    expect(planPlain).not.toBeNull();
    expect(planEquip).not.toBeNull();
    expect(planEquip!.steps[0]!.analysis.gross.nominal).toBeGreaterThan(planPlain!.steps[0]!.analysis.gross.nominal + 100);
  });

  it('Scene3D skyddar tick() mot exponentiell RAF-förgrening vid OrbitControls-dämpning och cachar viewportmått i render()', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/ui/three/Scene3D.tsx'), 'utf8');
    // tick() får aldrig schemalägga ny requestAnimationFrame(tick) utan raf === 0- och !disposed-vakt
    expect(src).toContain('if (active && !disposed && raf === 0) raf = requestAnimationFrame(tick);');
    expect(src).not.toMatch(/^\s*if\s*\(active\)\s*raf\s*=\s*requestAnimationFrame\(tick\);/m);
    // controls.update() inuti tick() ska gå via updateControlsSilent så att 'change' aldrig triggar re-entrant kick()
    expect(src).toContain('if (controlsInternalUpdate || inTick || clampingTarget) return;');
    expect(src).toContain('updateControlsSilent(true);');
    expect(src).toContain('updateControlsSilent(false);');
    // render() använder cachade viewW/viewH från ResizeObserver (ingen synkron mount.clientWidth-reflow i varje frame)
    expect(src).toMatch(/const render = \(\) => \{[\s\S]{0,260}const cwNow = viewW;\s*const chNow = viewH;/);
  });

  it('computeDriveHudBounds hindrar .test-hud och .pt-hud från att överlappa .track-stack vid 1280×800 och 4 rader BK4', () => {
    // 1280×800 med BK4 38 t + banner (.track-stack slutar vid y = 232 px)
    const b800 = computeDriveHudBounds(800, 232, false, 150);
    expect(b800.safeTopPx).toBeGreaterThanOrEqual(240);
    // Överkanten på .test-hud (800 - 16 - maxHeight) hamnar strikt nedanför .track-stack (232 px)
    expect(800 - 16 - b800.testHudMaxHeightPx).toBeGreaterThanOrEqual(232 + 8);
    expect(b800.compact).toBe(true);
    // Överkanten på .pt-hud (800 - 150 - ptHudMaxHeightPx) hamnar också strikt nedanför .track-stack
    expect(800 - 150 - b800.ptHudMaxHeightPx).toBeGreaterThanOrEqual(232 + 8);

    // 1920×1080 har gott om utrymme och behöver inte kompaktläge
    const b1080 = computeDriveHudBounds(1080, 120, false, 150);
    expect(b1080.compact).toBe(false);
    expect(1080 - 16 - b1080.testHudMaxHeightPx).toBeGreaterThanOrEqual(128);

    // Pekskärm (iPad 1366×1024): .test-hud.touch-top lämnar fritt utrymme för nedre skärmpedaler
    const bTouch = computeDriveHudBounds(1024, 160, true, 196);
    expect(bTouch.testHudTopPx).toBe(62);
    expect(bTouch.testHudTopPx! + bTouch.testHudMaxHeightPx).toBeLessThanOrEqual(1024 - 200);
  });
});
