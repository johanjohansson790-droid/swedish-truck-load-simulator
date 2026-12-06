/**
 * Brygga mellan React-gränssnittet och Unreal Engine 5.5 WebBrowserWidget (CEF).
 *
 * När sidan öppnas inifrån UE 5.5 (`?ue5=1` eller när `window.ue.stlsbridge` exponerats via
 * `UWebBrowser::BindUObject("stlsbridge", ...)`):
 *  - Laddas ingen Three.js/WebGL-canvas (`Scene3D`), så UE5-scenen syns rakt igenom i mitten.
 *  - Synkas varje last-/fordons-/axeländring direkt som `StlsDockSceneSnapshot` JSON till C++.
 *  - Skickar "Provkörning" / "Kör svensk rutt" direkt till `UStlsEngineSubsystem::StartDriveSession`.
 */
import type { Scenario } from '../cargo/scenario';
import { StlsHeadlessEngine } from '../engine/headlessSession';
import type { RouteId } from '../game/route';
import type { RoadSurface } from '../physics/road';
import type { BodyStrength } from '../physics/securing';
import type { VehicleProfile } from '../vehicles/types';

export interface Ue5StlsBridgeObject {
  // UE5 WebBrowserWidget exponerar UFUNCTION-namn i gemener i JS, men vi stöder även PascalCase för tester
  pushdocksnapshotjson?: (snapshotJson: string) => void;
  PushDockSnapshotJson?: (snapshotJson: string) => void;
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
  }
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

export function pushDockStateToUe5(p: {
  vehicle: VehicleProfile;
  scenario: Scenario;
  lifted: string[];
  roadSurface: RoadSurface;
  cargoMu: number;
  bodyStrength: BodyStrength;
}): boolean {
  const bridge = getUe5Bridge();
  if (!bridge) return false;
  const fn = bridge.pushdocksnapshotjson ?? bridge.PushDockSnapshotJson;
  if (typeof fn !== 'function') return false;
  const engine = new StlsHeadlessEngine({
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
  fn.call(bridge, engine.getDockSnapshotJson());
  return true;
}

export function requestUe5StartDrive(routeMode: boolean, routeId: RouteId): boolean {
  const bridge = getUe5Bridge();
  if (!bridge) return false;
  const fn = bridge.requeststartdrive ?? bridge.RequestStartDrive;
  if (typeof fn !== 'function') return false;
  fn.call(bridge, routeMode, routeId);
  return true;
}
