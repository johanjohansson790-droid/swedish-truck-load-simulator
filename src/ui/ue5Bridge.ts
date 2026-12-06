/**
 * Brygga mellan React-gränssnittet och Unreal Engine 5.8 WebBrowserWidget (CEF).
 *
 * När sidan öppnas inifrån UE 5.8 (`?ue5=1` eller när `window.ue.stlsbridge` exponerats via
 * `SWebBrowser::BindUObject("stlsbridge", ...)`):
 *  - Laddas ingen Three.js/WebGL-canvas (`Scene3D`), så UE5-scenen syns rakt igenom i mitten.
 *  - Hålls en delad `StlsHeadlessEngine`-instans synkad med valt fordon, last, axellyft, släp/HCT och väglag.
 *  - Synkas varje ändring som `StlsDockSceneSnapshot` JSON till C++ (`pushdocksnapshotjson`).
 *  - Exponeras `window.__stlsUe5StartDrive` och `window.__stlsUe5StepFrame` (fast 120 Hz-ackumulator inuti
 *    UE5:s inbyggda Chromium V8 — kräver inga tredjepartsplugins som Puerts för live 4-DOF-körning!).
 */
import type { Scenario } from '../cargo/scenario';
import { StlsHeadlessEngine } from '../engine/headlessSession';
import type { StlsDriveTickInput, StlsStartDriveOptions } from '../engine/protocol';
import type { RouteId } from '../game/route';
import type { RoadSurface } from '../physics/road';
import type { BodyStrength } from '../physics/securing';
import type { VehicleProfile } from '../vehicles/types';

export interface Ue5StlsBridgeObject {
  // UE5 WebBrowserWidget exponerar UFUNCTION-namn i gemener i JS, men vi stöder även PascalCase för tester
  pushdocksnapshotjson?: (snapshotJson: string) => void;
  PushDockSnapshotJson?: (snapshotJson: string) => void;
  pushdriveframejson?: (frameJson: string) => void;
  PushDriveFrameJson?: (frameJson: string) => void;
  requeststartdrive?: (routeMode: boolean, routeId: string) => void;
  RequestStartDrive?: (routeMode: boolean, routeId: string) => void;
  readfixturejson?: (fileName: string) => Promise<string> | string;
  ReadFixtureJson?: (fileName: string) => Promise<string> | string;
}

declare global {
  interface Window {
    ue?: {
      stlsbridge?: Ue5StlsBridgeObject;
    };
    __stlsUe5RefreshDock?: () => string;
    __stlsUe5StartDrive?: (optsJson?: string) => string;
    __stlsUe5StepFrame?: (inputJson: string) => string;
    __stlsUe5StepForklift?: (inputJson: string) => string;
    __stlsUe5SetVisible?: (visible: boolean) => void;
  }
}

const FIXED_STEP_S = 1 / 120;
const MAX_SUBSTEPS = 8;

let activeEngine: StlsHeadlessEngine | null = null;
let driveAccumulator_s = 0;

function ensureEngine(): StlsHeadlessEngine {
  if (!activeEngine) {
    activeEngine = new StlsHeadlessEngine();
  }
  return activeEngine;
}

export function getUe5Bridge(): Ue5StlsBridgeObject | null {
  if (typeof window === 'undefined') return null;
  return window.ue?.stlsbridge ?? null;
}

export function isUe5WebUi(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.ue?.stlsbridge) return true;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('ue5') === '1';
  } catch {
    return false;
  }
}

function emitDockToUe5(snapshotJson: string): void {
  const bridge = getUe5Bridge();
  if (!bridge) return;
  const fn = bridge.pushdocksnapshotjson ?? bridge.PushDockSnapshotJson;
  if (typeof fn === 'function') fn.call(bridge, snapshotJson);
}

function emitDriveFrameToUe5(frameJson: string): void {
  const bridge = getUe5Bridge();
  if (!bridge) return;
  const fn = bridge.pushdriveframejson ?? bridge.PushDriveFrameJson;
  if (typeof fn === 'function') fn.call(bridge, frameJson);
}

/** Registrerar globala V8-ingångar som C++ (`SWebBrowser::ExecuteJavascript`) anropar 1×/frame vid provkörning. */
export function registerUe5WindowHooks(): void {
  if (typeof window === 'undefined') return;

  window.__stlsUe5RefreshDock = () => {
    const json = ensureEngine().getDockSnapshotJson();
    emitDockToUe5(json);
    return json;
  };

  window.__stlsUe5StartDrive = (optsJson = '{}') => {
    driveAccumulator_s = 0;
    const opts = optsJson ? (JSON.parse(optsJson) as StlsStartDriveOptions) : {};
    const json = JSON.stringify(ensureEngine().startDrive(opts));
    emitDriveFrameToUe5(json);
    return json;
  };

  window.__stlsUe5StepFrame = (inputJson: string) => {
    const inp = JSON.parse(inputJson) as StlsDriveTickInput;
    const eng = ensureEngine();
    const frameDt = Math.max(0, Math.min(inp.dt_s || 0, FIXED_STEP_S * MAX_SUBSTEPS));
    driveAccumulator_s = Math.min(driveAccumulator_s + frameDt, FIXED_STEP_S * MAX_SUBSTEPS);
    let lastJson = '';
    let steps = 0;
    while (driveAccumulator_s >= FIXED_STEP_S && steps < MAX_SUBSTEPS) {
      lastJson = JSON.stringify(eng.stepDrive({ ...inp, dt_s: FIXED_STEP_S }));
      driveAccumulator_s -= FIXED_STEP_S;
      steps++;
    }
    if (!lastJson) {
      lastJson = JSON.stringify(eng.stepDrive({ ...inp, dt_s: Math.min(frameDt, FIXED_STEP_S) }));
    }
    emitDriveFrameToUe5(lastJson);
    return lastJson;
  };

  window.__stlsUe5StepForklift = (inputJson: string) => {
    const inp = JSON.parse(inputJson) as {
      dt_s?: number;
      drive?: number;
      steer?: number;
      lift?: number;
      brake?: boolean;
      carriedMass_kg?: number;
      groundY_m?: number;
    };
    const eng = ensureEngine();
    const dt = Math.max(0, Math.min(inp.dt_s ?? 1 / 60, 0.05));
    eng.stepForklift(
      {
        drive: inp.drive ?? 0,
        steer: inp.steer ?? 0,
        lift: inp.lift ?? 0,
        brake: Boolean(inp.brake),
        carriedMass_kg: inp.carriedMass_kg ?? 0,
        groundY_m: inp.groundY_m ?? 0,
      },
      dt,
    );
    const json = eng.getDockSnapshotJson();
    emitDockToUe5(json);
    return json;
  };

  window.__stlsUe5SetVisible = (visible: boolean) => {
    if (typeof document === 'undefined') return;
    document.documentElement.style.background = 'transparent';
    if (document.body) document.body.style.background = 'transparent';
    const root = document.getElementById('root');
    if (root) {
      root.style.background = 'transparent';
      root.style.display = visible ? '' : 'none';
    }
  };

  if (typeof document !== 'undefined' && isUe5WebUi()) {
    document.documentElement.style.background = 'transparent';
    if (document.body) document.body.style.background = 'transparent';
    const root = document.getElementById('root');
    if (root) {
      root.style.background = 'transparent';
      try {
        const params = new URLSearchParams(window.location.search);
        if (params.get('hidden') === '1') {
          root.style.display = 'none';
        }
      } catch {
        // Ignorera URL-tolkningsfel i testmiljö
      }
    }
  }
}

export function pushDockStateToUe5(p: {
  vehicle: VehicleProfile;
  scenario: Scenario;
  lifted: string[];
  roadSurface: RoadSurface;
  cargoMu: number;
  bodyStrength: BodyStrength;
}): boolean {
  registerUe5WindowHooks();
  activeEngine = new StlsHeadlessEngine({
    vehicle: p.vehicle,
    scenario: p.scenario,
    lifted: p.lifted,
    roadSurface: p.roadSurface,
    cargoMu: p.cargoMu,
    bodyStrength: p.bodyStrength,
    doubleDeck: p.scenario.doubleDeck ?? null,
    thermoWall: p.scenario.thermoWall ?? null,
    loadableTrailerId: p.scenario.trailerId ?? null,
    trailerItems: p.scenario.trailerItems ?? [],
    hctPresetId: p.scenario.hctPresetId ?? null,
    hctUnitItems: p.scenario.hctUnitItems ?? {},
  });
  const bridge = getUe5Bridge();
  if (!bridge) return false;
  const fn = bridge.pushdocksnapshotjson ?? bridge.PushDockSnapshotJson;
  if (typeof fn !== 'function') return false;
  fn.call(bridge, activeEngine.getDockSnapshotJson());
  return true;
}

export function requestUe5StartDrive(routeMode: boolean, routeId: RouteId): boolean {
  registerUe5WindowHooks();
  const bridge = getUe5Bridge();
  if (!bridge) return false;
  const fn = bridge.requeststartdrive ?? bridge.RequestStartDrive;
  if (typeof fn !== 'function') return false;
  fn.call(bridge, routeMode, routeId);
  return true;
}
