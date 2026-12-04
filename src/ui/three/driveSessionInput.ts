/**
 * Tangentbord, musratt, fri kamerarotation/zoom och fokusrensning för Provkörning & Ruttläge.
 * Returnerar en komplett detach()-funktion som avregistrerar samtliga 13 DOM-lyssnare.
 */
import type { MutableRefObject } from 'react';
import type { CameraSettings } from './cameraConfig';
import type { DriveCam } from './sceneTypes';

export interface DriveFreeCamState {
  yaw: number;
  pitch: number;
  zoom: number;
  dragging: boolean;
  ptrId: number | null;
  lastX: number;
  lastY: number;
}

export function createDriveFreeCamState(): DriveFreeCamState {
  return { yaw: 0, pitch: 0, zoom: 1.0, dragging: false, ptrId: null, lastX: 0, lastY: 0 };
}

export function resetDriveFreeCamState(fc: DriveFreeCamState): void {
  fc.yaw = 0;
  fc.pitch = 0;
  fc.zoom = 1.0;
}

export interface DriveInputState {
  keys: Set<string>;
  bKeyDownAt: number;
  centerSteerFlag: boolean;
  freeCam: DriveFreeCamState;
}

export interface DriveInputBindingDeps {
  canvasEl: HTMLCanvasElement;
  isRouteMode: boolean;
  mouseSteerRef: MutableRefObject<boolean>;
  mouseSteerValRef: MutableRefObject<number>;
  mouseCenterClientXRef: MutableRefObject<number | null>;
  camSettingsRef: MutableRefObject<CameraSettings>;
  driveCamRef: MutableRefObject<DriveCam>;
  onDriveEnd: () => void;
  recenterDriveCam: () => void;
  onRouteUnload: () => void;
  onRKey: () => void;
  onCycleVebStage: () => void;
  cycleDriveCam: () => void;
  toggleXrayBox: () => void;
  doToggleTagLift: () => void;
  toggleEsc: () => void;
  toggleDiffLock: () => void;
  toggleManualMode: () => void;
  onQKey: () => void;
  onZKey: () => void;
  onToggleCruise: () => void;
  adjustCruiseKmh: (delta: number) => void;
  toggleDollyLock: () => void;
  cycleTrajMode: () => void;
  cycleMirrorMode: () => void;
  toggleMouseSteer: () => void;
  toggleReverseHoldSteer: () => void;
  doPhysicalToggleCouple: () => void;
  toggleTractionAssist: () => void;
  toggleCrawlerGear: () => void;
  cycleDriveMode: () => void;
  cycleTrailerAxleLift: () => void;
  toggleTagReverseLock: () => void;
  toggleBlinker: (mode: 'left' | 'right' | 'hazard') => void;
  toggleHighBeam: () => void;
  toggleWorkLights: () => void;
  onHorn: () => void;
  toggleEngineHud: () => void;
}

const DRIVE_HANDLED_KEYS: ReadonlySet<string> = new Set([
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
  ' ',
  'shift',
  'w',
  'a',
  's',
  'd',
  'r',
  'b',
  'h',
  'c',
  'x',
  'l',
  'e',
  'g',
  'm',
  'q',
  'z',
  'f',
  'u',
  'j',
  'v',
  'n',
  'k',
  't',
  'p',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  ',',
  '.',
  'i',
  'o',
  'y',
  '+',
  '=',
  '-',
]);

export function attachDriveSessionInput(state: DriveInputState, d: DriveInputBindingDeps): () => void {
  const { keys, freeCam } = state;
  const { canvasEl } = d;

  const onKey = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    const tg = e.target as HTMLElement | null;
    const inModalOrField =
      tg instanceof HTMLInputElement ||
      tg instanceof HTMLSelectElement ||
      tg instanceof HTMLTextAreaElement ||
      Boolean(tg?.isContentEditable) ||
      Boolean(document.querySelector('.overlay, .modal-backdrop, .print-modal-backdrop'));
    if (inModalOrField) {
      if (e.type === 'keyup') keys.delete(k);
      return;
    }
    if (e.type === 'keydown') {
      if (k === 'escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        d.onDriveEnd();
        return;
      }
      if ((k === '0' || k === 'home') && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        d.recenterDriveCam();
        return;
      }
      if (d.isRouteMode && k === 'u' && !e.repeat) {
        e.preventDefault();
        d.onRouteUnload();
        return;
      }
      if (k === 'r' && !e.repeat) d.onRKey();
      if (k === 'b' && !e.repeat) state.bKeyDownAt = performance.now();
      if (k === 'c' && !e.repeat) d.cycleDriveCam();
      if (k === 'x' && !e.repeat) d.toggleXrayBox();
      if (k === 'l' && !e.repeat) d.doToggleTagLift();
      if (k === 'e' && !e.repeat) d.toggleEsc();
      if (k === 'g' && !e.repeat) d.toggleDiffLock();
      if (k === 'm' && !e.repeat) d.toggleManualMode();
      if (k === 'q' && !e.repeat) d.onQKey();
      if (k === 'z' && !e.repeat) d.onZKey();
      if (k === 'f' && !e.repeat) d.onToggleCruise();
      if ((k === '+' || k === '=') && !e.repeat) d.adjustCruiseKmh(5);
      if (k === '-' && !e.repeat) d.adjustCruiseKmh(-5);
      if (k === 'u' && !e.repeat) d.toggleDollyLock();
      if (k === 'j' && !e.repeat) d.cycleTrajMode();
      if (k === 'v' && !e.repeat) d.cycleMirrorMode();
      if (k === 'n' && !e.repeat) d.toggleMouseSteer();
      if (k === 'k' && !e.repeat) d.toggleReverseHoldSteer();
      if (k === 't' && !e.repeat) d.doPhysicalToggleCouple();
      if (k === 'p' && !e.repeat) d.toggleTractionAssist();
      if (k === '1' && !e.repeat) d.toggleCrawlerGear();
      if (k === '2' && !e.repeat) d.cycleDriveMode();
      if (k === '3' && !e.repeat) d.cycleTrailerAxleLift();
      if (k === '4' && !e.repeat) d.toggleTagReverseLock();
      if (k === ',' && !e.repeat) d.toggleBlinker('left');
      if (k === '.' && !e.repeat) d.toggleBlinker('right');
      if (k === '5' && !e.repeat) d.toggleBlinker('hazard');
      if (k === 'i' && !e.repeat) d.toggleHighBeam();
      if (k === 'o' && !e.repeat) d.toggleWorkLights();
      if (k === 'y' && !e.repeat) d.onHorn();
      if (k === '6' && !e.repeat) d.toggleEngineHud();
      keys.add(k);
    } else {
      if (k === 'b' && keys.has('b') && performance.now() - state.bKeyDownAt < 220) {
        d.onCycleVebStage();
      }
      keys.delete(k);
    }
    if (DRIVE_HANDLED_KEYS.has(k)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };

  const onMouseMoveDrive = (e: PointerEvent) => {
    if (!d.mouseSteerRef.current) return;
    // Uppdatera endast när pekaren befinner sig direkt över 3D-canvasen så besök på HUD-knappar aldrig vrider ratten fullt!
    if (e.target !== canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    if (d.mouseCenterClientXRef.current === null) {
      d.mouseCenterClientXRef.current = rect.left + rect.width * 0.5;
    }
    const span = Math.max(120, Math.min(280, rect.width * 0.32));
    const rel = (e.clientX - d.mouseCenterClientXRef.current) / span;
    d.mouseSteerValRef.current = Math.abs(rel) < 0.03 ? 0 : Math.max(-1, Math.min(1, -rel));
  };

  const onMouseDownDrive = (e: MouseEvent) => {
    if (d.mouseSteerRef.current && e.button === 2) {
      e.preventDefault();
      // Nollställ styrningens mittpunkt till exakt aktuell musposition så 1 px rörelse aldrig snäpper tillbaka ratten!
      d.mouseCenterClientXRef.current = e.clientX;
      d.mouseSteerValRef.current = 0;
      state.centerSteerFlag = true;
    }
  };

  const onContextMenuDrive = (e: MouseEvent) => {
    if (d.mouseSteerRef.current) e.preventDefault();
  };

  // Fri kamerarotation (dra med mus/finger på canvas), mushjulszoom och dubbelklick för återcentrering
  const onDriveCamDown = (e: PointerEvent) => {
    if (d.mouseSteerRef.current || !d.camSettingsRef.current.driveFreeLook) return;
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 2) return;
    freeCam.dragging = true;
    freeCam.ptrId = e.pointerId;
    freeCam.lastX = e.clientX;
    freeCam.lastY = e.clientY;
    try {
      canvasEl.setPointerCapture(e.pointerId);
    } catch {
      /* äldre webbläsare */
    }
  };

  const onDriveCamMove = (e: PointerEvent) => {
    if (!freeCam.dragging || freeCam.ptrId !== e.pointerId) return;
    if (d.mouseSteerRef.current || !d.camSettingsRef.current.driveFreeLook) {
      freeCam.dragging = false;
      freeCam.ptrId = null;
      return;
    }
    const dx = e.clientX - freeCam.lastX;
    const dy = e.clientY - freeCam.lastY;
    freeCam.lastX = e.clientX;
    freeCam.lastY = e.clientY;
    const cs = d.camSettingsRef.current;
    const sens = 0.0055 * cs.rotateSpeed;
    const ySign = cs.invertY ? -1 : 1;
    const mode = d.driveCamRef.current;
    if (mode === 'cab') {
      freeCam.yaw = Math.max(-1.3, Math.min(1.3, freeCam.yaw - dx * sens));
      freeCam.pitch = Math.max(-0.36, Math.min(0.42, freeCam.pitch - dy * sens * ySign));
    } else if (mode === 'window') {
      freeCam.yaw = Math.max(-0.95, Math.min(0.95, freeCam.yaw - dx * sens));
      freeCam.pitch = Math.max(-0.32, Math.min(0.32, freeCam.pitch - dy * sens * ySign));
    } else {
      freeCam.yaw -= dx * sens;
      if (freeCam.yaw > Math.PI) freeCam.yaw -= 2 * Math.PI;
      if (freeCam.yaw < -Math.PI) freeCam.yaw += 2 * Math.PI;
      freeCam.pitch = Math.max(-0.28, Math.min(0.85, freeCam.pitch + dy * sens * ySign));
    }
  };

  const onDriveCamUp = (e: PointerEvent) => {
    if (freeCam.ptrId !== e.pointerId) return;
    freeCam.dragging = false;
    freeCam.ptrId = null;
  };

  const onDriveCamWheel = (e: WheelEvent) => {
    if (!d.camSettingsRef.current.driveFreeLook) return;
    e.preventDefault();
    const step = Math.sign(e.deltaY) * 0.08 * d.camSettingsRef.current.zoomSpeed;
    freeCam.zoom = Math.max(0.55, Math.min(1.85, freeCam.zoom * (1 + step)));
  };

  const onDriveCamDblClick = () => {
    if (d.camSettingsRef.current.driveFreeLook) d.recenterDriveCam();
  };

  const clearKeys = () => {
    keys.clear();
    freeCam.dragging = false;
    freeCam.ptrId = null;
  };

  const onVisChange = () => {
    if (document.hidden) clearKeys();
  };

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onKey, true);
  window.addEventListener('pointermove', onMouseMoveDrive, { passive: true });
  window.addEventListener('mousedown', onMouseDownDrive);
  window.addEventListener('contextmenu', onContextMenuDrive);
  canvasEl.addEventListener('pointerdown', onDriveCamDown);
  canvasEl.addEventListener('pointermove', onDriveCamMove);
  canvasEl.addEventListener('pointerup', onDriveCamUp);
  canvasEl.addEventListener('pointercancel', onDriveCamUp);
  canvasEl.addEventListener('wheel', onDriveCamWheel, { passive: false });
  canvasEl.addEventListener('dblclick', onDriveCamDblClick);
  window.addEventListener('blur', clearKeys);
  document.addEventListener('visibilitychange', onVisChange);

  return () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onKey, true);
    window.removeEventListener('pointermove', onMouseMoveDrive);
    window.removeEventListener('mousedown', onMouseDownDrive);
    window.removeEventListener('contextmenu', onContextMenuDrive);
    canvasEl.removeEventListener('pointerdown', onDriveCamDown);
    canvasEl.removeEventListener('pointermove', onDriveCamMove);
    canvasEl.removeEventListener('pointerup', onDriveCamUp);
    canvasEl.removeEventListener('pointercancel', onDriveCamUp);
    canvasEl.removeEventListener('wheel', onDriveCamWheel);
    canvasEl.removeEventListener('dblclick', onDriveCamDblClick);
    window.removeEventListener('blur', clearKeys);
    document.removeEventListener('visibilitychange', onVisChange);
  };
}
