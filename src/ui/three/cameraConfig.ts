/**
 * Ren TypeScript-modul för kamerainställningar, kajinramning och överlappsfri PIP-layout
 * (dubbla backspeglar + back-/VBG-kamera + Motor-HUD).
 *
 * Noll DOM-/Three.js-beroenden så att både webb, skrivbordsapp och enhetstester kan
 * räkna fram exakt samma pixelgeometri och kamerapositioner.
 */

export type DockView = 'snett' | 'last' | 'sida' | 'ovan';

export interface CameraSettings {
  /** Vertikalt synfält (FOV) vid lastkajen [°] (35–65, standard 42). Offset (fovDeg − 42) tillämpas även i körkameror. */
  fovDeg: number;
  /** Mjuk kameradämpning (tröghet) för OrbitControls vid lastkajen */
  damping: boolean;
  /** Känslighet för kamerarotation (0,4–2,0×) */
  rotateSpeed: number;
  /** Känslighet för zoom med mushjul (0,4–2,0×) */
  zoomSpeed: number;
  /** Känslighet för panorering med höger musknapp (0,4–2,0×) */
  panSpeed: number;
  /** Invertera vertikal kamerastyrning (pitch) vid fri kamerarotation */
  invertY: boolean;
  /** Tillåt fri musrotation & mushjulszoom i Provkörning och Truckläge (pausas automatiskt när Musratt [N] är aktiv) */
  driveFreeLook: boolean;
  /** Återcentrera fri körkamera mjukt mot färdriktningen när fordonet rör sig */
  driveAutoCenter: boolean;
  /** Avståndsskala för följekamera i Provkörning och Truckläge (0,7–1,6×) */
  chaseDistanceScale: number;
  /** Ovanifrån-körkamera: true = fordonets nos uppåt, false = fast kartorientering */
  topCamFollowHeading: boolean;
}

export const CAMERA_STORAGE_KEY = 'stls.camera.v1';

export const DEFAULT_CAMERA_SETTINGS: CameraSettings = {
  fovDeg: 42,
  damping: true,
  rotateSpeed: 1.0,
  zoomSpeed: 1.0,
  panSpeed: 1.0,
  invertY: false,
  driveFreeLook: true,
  driveAutoCenter: true,
  chaseDistanceScale: 1.0,
  topCamFollowHeading: false,
};

const clampNum = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
};

const boolOr = (v: unknown, fallback: boolean): boolean => (typeof v === 'boolean' ? v : fallback);

/** Validera och begränsa kamerainställningar till säkra intervall. */
export function sanitizeCameraSettings(raw: Partial<CameraSettings> | null | undefined): CameraSettings {
  const r = raw ?? {};
  return {
    fovDeg: Math.round(clampNum(r.fovDeg, 35, 65, DEFAULT_CAMERA_SETTINGS.fovDeg)),
    damping: boolOr(r.damping, DEFAULT_CAMERA_SETTINGS.damping),
    rotateSpeed: Math.round(clampNum(r.rotateSpeed, 0.4, 2.0, DEFAULT_CAMERA_SETTINGS.rotateSpeed) * 20) / 20,
    zoomSpeed: Math.round(clampNum(r.zoomSpeed, 0.4, 2.0, DEFAULT_CAMERA_SETTINGS.zoomSpeed) * 20) / 20,
    panSpeed: Math.round(clampNum(r.panSpeed, 0.4, 2.0, DEFAULT_CAMERA_SETTINGS.panSpeed) * 20) / 20,
    invertY: boolOr(r.invertY, DEFAULT_CAMERA_SETTINGS.invertY),
    driveFreeLook: boolOr(r.driveFreeLook, DEFAULT_CAMERA_SETTINGS.driveFreeLook),
    driveAutoCenter: boolOr(r.driveAutoCenter, DEFAULT_CAMERA_SETTINGS.driveAutoCenter),
    chaseDistanceScale: Math.round(clampNum(r.chaseDistanceScale, 0.7, 1.6, DEFAULT_CAMERA_SETTINGS.chaseDistanceScale) * 20) / 20,
    topCamFollowHeading: boolOr(r.topCamFollowHeading, DEFAULT_CAMERA_SETTINGS.topCamFollowHeading),
  };
}

export function loadCameraSettings(): CameraSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_CAMERA_SETTINGS };
    const raw = localStorage.getItem(CAMERA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAMERA_SETTINGS };
    return sanitizeCameraSettings(JSON.parse(raw) as Partial<CameraSettings>);
  } catch {
    return { ...DEFAULT_CAMERA_SETTINGS };
  }
}

export function saveCameraSettings(s: CameraSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CAMERA_STORAGE_KEY, JSON.stringify(sanitizeCameraSettings(s)));
  } catch {
    /* privat surfläge eller fullt lokalt lager */
  }
}

/** Fordonsgeometri som krävs för exakt inramning vid lastkajen. */
export interface DockFrameGeo {
  front: number;
  rearEnd: number;
  frontOverhang: number;
  floorY: number;
  boxTop: number;
  L: number;
  W: number;
}

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface DockCameraPose {
  pos: Vec3Tuple;
  target: Vec3Tuple;
  /** Rekommenderad maxDistance för OrbitControls så även 13,6 m släp kan zoomas ut helt */
  maxDistance: number;
}

/**
 * Beräkna kameraposition och blickpunkt vid lastkajen så att hela fordonet
 * (från främre stötfångare/dolly till bakdörrar och kajöppning) ryms utan att
 * klippas i sidled – oavsett om fordonet är en 7,35 m skåpbil eller ett 13,6 m BK4-släp
 * och oavsett skärmens bildförhållande.
 */
export function computeDockCameraPose(
  view: DockView,
  geo: DockFrameGeo,
  dockX0: number,
  aspect: number,
  fovDeg = DEFAULT_CAMERA_SETTINGS.fovDeg,
): DockCameraPose {
  const safeAspect = Math.max(0.55, Math.min(2.6, Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9));
  const safeFov = Math.max(30, Math.min(75, Number.isFinite(fovDeg) ? fovDeg : DEFAULT_CAMERA_SETTINGS.fovDeg));
  const tanV = Math.tan(((safeFov * Math.PI) / 180) / 2);
  const tanH = tanV * safeAspect;

  const xMin = -Math.max(0.6, geo.frontOverhang);
  const xMax = Math.max(geo.rearEnd, dockX0);
  const vehLen = Math.max(5.0, xMax - xMin);
  const vehCx = (xMin + xMax) / 2;
  const boxH = Math.max(3.6, geo.boxTop);
  const maxDistance = Math.max(60, Math.round(vehLen * 4.8));

  const fitDist = (spanX: number, spanY: number, fillX: number, fillY: number) =>
    Math.max(spanX / (2 * tanH * fillX), spanY / (2 * tanV * fillY));

  if (view === 'last') {
    const lookX = geo.front + Math.min(3.0, geo.L * 0.35);
    return {
      pos: { x: dockX0 + 8.6, y: geo.floorY + 3.3, z: -0.35 },
      target: { x: lookX, y: geo.floorY + 0.65, z: 0 },
      maxDistance,
    };
  }

  if (view === 'sida') {
    const spanX = vehLen + 2.6;
    const dist = Math.max(15, fitDist(spanX, boxH + 1.4, 0.76, 0.72));
    const cx = vehCx + 0.45;
    return {
      pos: { x: cx, y: Math.max(3.8, geo.floorY + 2.6 + dist * 0.05), z: dist },
      target: { x: cx, y: geo.floorY + 0.8, z: 0 },
      maxDistance,
    };
  }

  if (view === 'ovan') {
    const spanX = vehLen + 3.0;
    const spanZ = Math.max(geo.W + 5.5, 9.5);
    const height = Math.max(18, fitDist(spanX, spanZ, 0.76, 0.76));
    const cx = vehCx + 0.6;
    return {
      pos: { x: cx, y: geo.floorY + height, z: 0.01 },
      target: { x: cx, y: geo.floorY, z: 0 },
      maxDistance,
    };
  }

  // 'snett' (1 Översikt): tydlig 3/4-vinkel framifrån/vänster som inkluderar hytt/dolly, hela skåpet och kajbryggan
  const spanX = vehLen + 3.6;
  const d = Math.max(16.5, fitDist(spanX, boxH + 2.2, 0.74, 0.70));
  const cx = vehCx + 0.7;
  return {
    pos: {
      x: cx - d * 0.30,
      y: geo.floorY + d * 0.56,
      z: d * 0.86,
    },
    target: { x: cx - 0.15, y: geo.floorY + 0.45, z: 0.2 },
    maxDistance,
  };
}

/** Begränsa OrbitControls blickpunkt vid lastkajen så panorering inte tappar bort fordonet i fjärran. */
export function clampDockTarget(target: Vec3Tuple, geo: DockFrameGeo, dockX0: number): Vec3Tuple {
  const minX = -Math.max(0.6, geo.frontOverhang) - 10;
  const maxX = dockX0 + 16;
  return {
    x: Math.max(minX, Math.min(maxX, target.x)),
    y: Math.max(0.2, Math.min(geo.boxTop + 5, target.y)),
    z: Math.max(-14, Math.min(14, target.z)),
  };
}

/** Rektangel i skärmpixlar med origo i nedre vänstra hörnet (matchar WebGL setViewport/setScissor och CSS left/bottom). */
export interface PipRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PipLayout {
  leftMirror: PipRect | null;
  rightMirror: PipRect | null;
  backupCam: PipRect | null;
  /** Rekommenderad CSS `bottom` [px] för Motor-HUD (.pt-hud) så den aldrig täcker vänster backspegel */
  ptHudBottomPx: number;
}

/**
 * Beräkna överlappsfri PIP-layout för vänster backspegel, höger backspegel och back-/VBG-kamera.
 * Exakt samma koordinater driver både WebGL-scissor-passet och CSS-ramarna, vilket garanterar
 * noll pixelavvikelse och noll överlapp vid alla skärmstorlekar (t.ex. 1144 px, 1280 px, 1920 px, iPad).
 */
export function computePipLayout(
  viewportW: number,
  viewportH: number,
  touchUi: boolean,
  wantLeft: boolean,
  wantRight: boolean,
  wantBackup: boolean,
): PipLayout {
  const cw = Math.max(0, Math.round(viewportW));
  const ch = Math.max(0, Math.round(viewportH));

  if (ch < 420 || cw < 640) {
    return {
      leftMirror: null,
      rightMirror: null,
      backupCam: null,
      ptHudBottomPx: touchUi ? 196 : 16,
    };
  }

  const showLeft = wantLeft && cw >= 640;
  const showBackup = wantBackup && cw >= 680;
  const showRight = wantRight && cw >= 860;

  const baseMw = 224;
  const baseMh = 122;
  const baseBw = 240;
  const baseBh = 136;
  const gap = 10;
  const leftMargin = 14;
  const bottomMargin = 16;

  if (touchUi) {
    // Pekskärm: skärmpedaler sitter längst ned (~186 px höga), .test-hud.touch-top sitter uppe till höger.
    // Backspeglarna placeras i en rad under toppfältet/trackbaren (top ≈ 204 px), backkameran i mitten ovanför pedalerna.
    const topMirrorY = Math.max(186, ch - 204 - baseMh);
    const leftMirror: PipRect | null = showLeft ? { x: leftMargin, y: topMirrorY, w: baseMw, h: baseMh } : null;
    const rightMirror: PipRect | null =
      showRight && cw >= leftMargin + baseMw + gap + baseMw + 340
        ? { x: leftMargin + baseMw + gap, y: topMirrorY, w: baseMw, h: baseMh }
        : null;
    let backupCam: PipRect | null = null;
    if (showBackup) {
      const bx = Math.round((cw - baseBw) / 2);
      const by = 186;
      // Om fönstret är lågt så backkameran skulle nudda spegelraden, placera den till höger om speglarna eller skala ned
      if (leftMirror && by + baseBh + 8 > leftMirror.y) {
        const bhFit = Math.max(96, leftMirror.y - by - 8);
        const bwFit = Math.round((bhFit * baseBw) / baseBh);
        backupCam = { x: Math.round((cw - bwFit) / 2), y: by, w: bwFit, h: bhFit };
      } else {
        backupCam = { x: bx, y: by, w: baseBw, h: baseBh };
      }
    }
    return {
      leftMirror,
      rightMirror,
      backupCam,
      ptHudBottomPx: 196,
    };
  }

  // Skrivbord: .test-hud ligger till höger (width 310 + right 16 + marginal 12 = 338 px)
  const rightHudReserve = 338;
  const availW = Math.max(0, cw - leftMargin - rightHudReserve);
  const availRightEdge = leftMargin + availW;

  let leftMirror: PipRect | null = null;
  let rightMirror: PipRect | null = null;
  let backupCam: PipRect | null = null;

  if (showLeft && showRight && showBackup) {
    const fullNeeded = baseMw + gap + baseBw + gap + baseMw; // 708 px
    if (availW >= fullNeeded) {
      leftMirror = { x: leftMargin, y: bottomMargin, w: baseMw, h: baseMh };
      rightMirror = { x: availRightEdge - baseMw, y: bottomMargin, w: baseMw, h: baseMh };
      const freeStart = leftMirror.x + leftMirror.w;
      const freeEnd = rightMirror.x;
      const bx = Math.round(freeStart + (freeEnd - freeStart - baseBw) / 2);
      backupCam = { x: bx, y: bottomMargin, w: baseBw, h: baseBh };
    } else if (availW >= 510) {
      // Skala alla tre proportionellt så alla får plats i rad utan överlapp
      const scale = (availW - 2 * gap) / (baseMw + baseBw + baseMw);
      const mw = Math.floor(baseMw * scale);
      const mh = Math.round((mw * baseMh) / baseMw);
      const bw = Math.floor(baseBw * scale);
      const bh = Math.round((bw * baseBh) / baseBw);
      leftMirror = { x: leftMargin, y: bottomMargin, w: mw, h: mh };
      backupCam = { x: leftMargin + mw + gap, y: bottomMargin, w: bw, h: bh };
      rightMirror = { x: leftMargin + mw + gap + bw + gap, y: bottomMargin, w: mw, h: mh };
    } else {
      // Smalt skrivbordsfönster: lägg vänster + höger spegel nedtill (skalade vid behov) och backkameran ovanför dem
      const pairScale = Math.min(1, Math.max(0.65, (availW - gap) / (2 * baseMw)));
      const mw = Math.floor(baseMw * pairScale);
      const mh = Math.round((mw * baseMh) / baseMw);
      leftMirror = { x: leftMargin, y: bottomMargin, w: mw, h: mh };
      rightMirror = { x: Math.max(leftMargin + mw + gap, availRightEdge - mw), y: bottomMargin, w: mw, h: mh };
      const bw = Math.min(baseBw, Math.max(160, availW));
      const bh = Math.round((bw * baseBh) / baseBw);
      backupCam = {
        x: Math.round(leftMargin + Math.max(0, availW - bw) / 2),
        y: bottomMargin + mh + gap,
        w: bw,
        h: bh,
      };
    }
  } else if (showLeft && showRight) {
    const pairScale = Math.min(1, Math.max(0.65, (availW - gap) / (2 * baseMw)));
    const mw = Math.floor(baseMw * pairScale);
    const mh = Math.round((mw * baseMh) / baseMw);
    leftMirror = { x: leftMargin, y: bottomMargin, w: mw, h: mh };
    rightMirror = { x: Math.max(leftMargin + mw + gap, availRightEdge - mw), y: bottomMargin, w: mw, h: mh };
  } else if (showLeft && showBackup) {
    const needed = baseMw + gap + baseBw;
    const scale = Math.min(1, Math.max(0.65, (availW - gap) / (baseMw + baseBw)));
    const mw = Math.floor(baseMw * scale);
    const mh = Math.round((mw * baseMh) / baseMw);
    const bw = Math.floor(baseBw * scale);
    const bh = Math.round((bw * baseBh) / baseBw);
    leftMirror = { x: leftMargin, y: bottomMargin, w: mw, h: mh };
    const freeStart = leftMargin + mw + gap;
    const bx = availW >= needed ? Math.round(freeStart + (availRightEdge - freeStart - bw) / 2) : freeStart;
    backupCam = { x: bx, y: bottomMargin, w: bw, h: bh };
  } else if (showRight && showBackup) {
    const scale = Math.min(1, Math.max(0.65, (availW - gap) / (baseMw + baseBw)));
    const mw = Math.floor(baseMw * scale);
    const mh = Math.round((mw * baseMh) / baseMw);
    const bw = Math.floor(baseBw * scale);
    const bh = Math.round((bw * baseBh) / baseBw);
    rightMirror = { x: Math.max(leftMargin + bw + gap, availRightEdge - mw), y: bottomMargin, w: mw, h: mh };
    backupCam = { x: Math.max(leftMargin, Math.round((rightMirror.x - leftMargin - bw) / 2) + leftMargin), y: bottomMargin, w: bw, h: bh };
  } else if (showLeft) {
    const mw = Math.min(baseMw, Math.max(150, availW));
    const mh = Math.round((mw * baseMh) / baseMw);
    leftMirror = { x: leftMargin, y: bottomMargin, w: mw, h: mh };
  } else if (showRight) {
    const mw = Math.min(baseMw, Math.max(150, availW));
    const mh = Math.round((mw * baseMh) / baseMw);
    rightMirror = { x: Math.max(leftMargin, availRightEdge - mw), y: bottomMargin, w: mw, h: mh };
  } else if (showBackup) {
    const bw = Math.min(baseBw, Math.max(160, availW));
    const bh = Math.round((bw * baseBh) / baseBw);
    backupCam = { x: Math.round(leftMargin + Math.max(0, availW - bw) / 2), y: bottomMargin, w: bw, h: bh };
  }

  // Motor-HUD (.pt-hud) ligger till vänster: lyft upp den över vänster backspegel (och ev. staplad backkamera till vänster)
  let ptHudBottomPx = bottomMargin;
  if (leftMirror) {
    ptHudBottomPx = Math.max(ptHudBottomPx, leftMirror.y + leftMirror.h + 12);
  }
  if (backupCam && backupCam.x < 344) {
    ptHudBottomPx = Math.max(ptHudBottomPx, backupCam.y + backupCam.h + 12);
  }

  return {
    leftMirror,
    rightMirror,
    backupCam,
    ptHudBottomPx,
  };
}

export interface DriveHudBounds {
  /** Högsta tillåtna höjd [px] för högra .test-hud utan att den krockar med toppanelen eller touch-pedaler */
  testHudMaxHeightPx: number;
  /** Toppposition [px] för pekskärmslägets .test-hud.touch-top (null = desktop förankrad mot bottom: 16px) */
  testHudTopPx: number | null;
  /** True när vertikalt utrymme är begränsat och .test-hud bör komprimeras lätt */
  compact: boolean;
  /** Minsta säkra överkant [px] (inkl. marginal under .track-stack) för .test-hud och .pt-hud */
  safeTopPx: number;
  /** Högsta tillåtna höjd [px] för vänstra Motor-HUD (.pt-hud) utan överlapp mot .track-stack */
  ptHudMaxHeightPx: number;
}

/**
 * Beräkna överlappsfria vertikala gränser för provkörningens telemetripaneler (.test-hud till höger
 * och Motor-HUD .pt-hud till vänster) utifrån skärmhöjd och uppmätt nederkant på toppanelen (.track-stack).
 */
export function computeDriveHudBounds(
  viewportH: number,
  trackStackBottomPx: number,
  touchUi: boolean,
  ptHudBottomPx = 16,
): DriveHudBounds {
  const ch = Math.max(360, Math.floor(Number.isFinite(viewportH) ? viewportH : 800));
  const trackBottom = Math.max(66, Math.ceil(Number.isFinite(trackStackBottomPx) ? trackStackBottomPx : 124));
  const gap = 8;
  const bottomMargin = 16;
  const safeTopPx = Math.min(Math.max(66, ch - 220 - bottomMargin), trackBottom + gap);

  if (touchUi) {
    // På pekskärm ligger .track-stack till vänster om .test-hud.touch-top (right: 340px),
    // så .test-hud.touch-top placeras under toppfältet och ovanför skärmpedalerna (~200 px)
    const topPx = 62;
    const bottomReserve = 200;
    const testHudMaxHeightPx = Math.max(200, ch - topPx - bottomReserve);
    const ptHudMaxHeightPx = Math.max(180, ch - safeTopPx - ptHudBottomPx);
    return {
      testHudMaxHeightPx,
      testHudTopPx: topPx,
      compact: testHudMaxHeightPx < 560,
      safeTopPx,
      ptHudMaxHeightPx,
    };
  }

  const testHudMaxHeightPx = Math.max(220, ch - safeTopPx - bottomMargin);
  const ptHudMaxHeightPx = Math.max(180, ch - safeTopPx - ptHudBottomPx);
  return {
    testHudMaxHeightPx,
    testHudTopPx: null,
    compact: testHudMaxHeightPx < 640,
    safeTopPx,
    ptHudMaxHeightPx,
  };
}
