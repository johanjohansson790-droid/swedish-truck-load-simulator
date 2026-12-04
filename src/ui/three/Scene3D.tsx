/**
 * 3D-scenen (three.js) – spelets enda vy.
 *
 * Lastbilen står backad mot en lastkaj. Pallarna står på kajen och körs in genom bakdörrarna med pallyft:
 * ett kolli kan bara placeras där det har fri väg från en öppning (src/game/access.ts). Vid avfärd stängs dörrarna,
 * bilen kör till en axelvåg och avläses axel för axel (src/game/weighing.ts levererar värdena).
 *
 * Scenen räknar aldrig själv fram axeltryck – allt den visar kommer från analysen.
 * Koordinater: X = fordonets x (bakåt från framaxeln, m), Y = höjd, Z = vänster sida (+) / höger (−);
 * lastutrymmets v (från vänster innervägg) blir Z = B/2 − v.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { analyze, type Analysis } from '../../analysis';
import { footprint, type CargoItem } from '../../cargo/types';
import { evaluateDockLevel } from '../../physics/dockLeveling';
import { DRIVE_DEFAULTS, motionProfile, sampleAt } from '../../physics/longitudinal';
import { ROAD, type RoadSurface } from '../../physics/road';
import { computeTyreDeflection } from '../../physics/tyres';
import { G } from '../../physics/units';
import { configureRendererForProfile, getGraphicsProfile } from '../../rendering/GraphicsConfig';
import { LightingRig } from '../../rendering/LightingRig';
import { AsphaltMaterial } from '../../rendering/materials/AsphaltMaterial';
import { MaterialLibrary } from '../../rendering/materials/MaterialLibrary';
import { PostProcessingPipeline } from '../../rendering/PostProcessingPipeline';
import { statusColor } from '../components/format';
import { hudItems, t1, t2 } from '../components/limits';
import { sfx } from '../sound';
import {
  clampDockTarget,
  computeDockCameraPose,
  computePipLayout,
  DEFAULT_CAMERA_SETTINGS,
  type CameraSettings,
} from './cameraConfig';
import { attachDockPointerHandlers } from './dockPointerController';
import { mountVehicleRig, unmountVehicleRig } from './dockRig';
import { DepartHudOverlay, ForkliftHudOverlay, TestDriveHudOverlay } from './DriveHudOverlay';
import { startDriveSession } from './driveSessionController';
import { startForkliftSession } from './forkliftController';
import { gpuInfo } from './gpu';
import {
  buildAxleLabHandles,
  buildPallet,
  buildPalletJack,
  buildTruck,
  buildYard,
  Cache,
  disposeTruckModel,
  disposeYardModel,
  palletKey,
  setDoors,
  setSideWallFold,
  setTailLift,
  syncDoubleDeckVisual,
  syncThermoWallVisual,
  syncTruckAxleGeometry,
  truckGeometry,
  updateCutaway,
} from './models';
import {
  FramePerfTracker,
  PERF_IDLE_TIMEOUT_MS,
  formatPerfHudSummary,
  type PerfSnapshot,
} from './perfMonitor';
import { fmtKg, labelCanvas, overlay, setOutline, spriteFrom } from './sceneHelpers';
import {
  AIR_DIP_PER_KG,
  COL,
  OVERLAY,
  SAG_DYN,
  SAG_FRONT_AT_LIMIT,
  SPRING_W,
  SPRING_Z,
  TOD,
  TYRE_AT_LIMIT,
  VIEWS,
  type AxleDragState,
  type CompanionUnitView,
  type DepartPlan,
  type Drag,
  type DriveHudState,
  type ForkliftHudState,
  type ForkliftTouchState,
  type Quality,
  type Scene3DProps,
  type Sequence,
  type TestDriveSpec,
  type Three,
  type TimeOfDay,
  type View,
} from './sceneTypes';
import { ledCanvas, snowTexture, tyreTreadTexture, wetRoughnessTexture } from './textures';
import { useDriveControlsState } from './useDriveControlsState';
export { VIEWS };
export type { CompanionUnitView, DepartPlan, Quality, Scene3DProps, TestDriveSpec, TimeOfDay, View };


export default function Scene3D(props: Scene3DProps) {
  const { vehicle, items, selectedId, analysis } = props;
  const mountRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>('snett');
  const viewRef = useRef<View>(view);
  viewRef.current = view;
  const camSettingsRef = useRef<CameraSettings>(props.cameraSettings ?? DEFAULT_CAMERA_SETTINGS);
  camSettingsRef.current = props.cameraSettings ?? DEFAULT_CAMERA_SETTINGS;
  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 720,
  }));
  const trackStackRef = useRef<HTMLDivElement>(null);
  const [trackBottomPx, setTrackBottomPx] = useState(124);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [webglLost, setWebglLost] = useState(false);
  const [perfSnap, setPerfSnap] = useState<PerfSnapshot | null>(null);
  const [engineRestartNonce, setEngineRestartNonce] = useState(0);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [axleHoverKey, setAxleHoverKey] = useState<string | null>(null);
  const axleHoverRef = useRef<string | null>(null);
  const [tip, setTip] = useState<{ text: string; bad: boolean } | null>(null);
  const axleDragRef = useRef<AxleDragState | null>(null);
  const [driveHud, setDriveHud] = useState<DriveHudState | null>(null);
  const [forkliftHud, setForkliftHud] = useState<ForkliftHudState | null>(null);
  const flTouchRef = useRef<ForkliftTouchState>({
    throttle: 0,
    steer: 0,
    lift: 0,
    brake: false,
    togglePickup: false,
    cycleCam: false,
    resetTipped: false,
  });
  const [departRunning, setDepartRunning] = useState(false);
  const [tailLiftMode, setTailLiftMode] = useState<'stowed' | 'level' | 'ground'>('stowed');
  const tailLiftTargetRef = useRef<{ deploy: number; drop: number }>({ deploy: 0, drop: 0 });
  const drive = useDriveControlsState();
  const isTrailerVehicle =
    vehicle.category === 'full_trailer' ||
    vehicle.category === 'center_axle_trailer' ||
    vehicle.category === 'semi_trailer';
  const cycleTailLift = () => {
    if (isTrailerVehicle) return;
    setTailLiftMode((prev) => {
      const next: 'stowed' | 'level' | 'ground' = prev === 'stowed' ? 'level' : prev === 'level' ? 'ground' : 'stowed';
      tailLiftTargetRef.current =
        next === 'stowed' ? { deploy: 0, drop: 0 } : next === 'level' ? { deploy: 1, drop: 0 } : { deploy: 1, drop: 1 };
      sfx.air();
      three.current?.kick();
      return next;
    });
  };
  // Programvarurendering (dator utan grafikkort/drivrutin): använd delad gpuInfo() som frigör sin testkontext direkt.
  const [softwareGL] = useState(() => {
    try {
      if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('hq')) return false;
      return gpuInfo().software;
    } catch {
      return false;
    }
  });
  const quality: Quality = softwareGL && (props.quality === 'high' || props.quality === 'ultra') ? 'medium' : (props.quality ?? 'high');
  const hq = quality === 'high' || quality === 'ultra';
  const ultra = quality === 'ultra';

  const three = useRef<Three | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dragRef = useRef<Drag | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const committed = useRef(new Map<string, { loaded: boolean; u: number; v: number; w: number; rotated: boolean }>());
  const lastRear = useRef<number | null>(null);

  const geo = truckGeometry(vehicle);
  const { W, L, front, floorY, rearEnd } = geo;
  const geoRef = useRef(geo);
  geoRef.current = geo;
  const isTrailerRef = useRef(isTrailerVehicle);
  isTrailerRef.current = isTrailerVehicle;
  const rigKey = `${vehicle.id}|${W}|${L}|${front}|${floorY}|${rearEnd}`;
  const rigKeyRef = useRef<string | null>(null);

  /** Lokal position i lastbilskroppen för ett lastat kolli (fotavtryckets mitt på golvet). */
  const localOf = (it: CargoItem, u = it.u, v = it.v) => {
    const g = geoRef.current;
    const f = footprint({ ...it, u, v });
    return new THREE.Vector3(g.front + (f.u0 + f.u1) / 2, g.floorY + it.w, g.W / 2 - (f.v0 + f.v1) / 2);
  };

  const camPose = (v: View, dockX0: number) => {
    const mount = mountRef.current;
    const aspect = mount && mount.clientHeight > 0 ? mount.clientWidth / mount.clientHeight : 16 / 9;
    const pose = computeDockCameraPose(v, geoRef.current, dockX0, aspect, camSettingsRef.current.fovDeg);
    return {
      pos: new THREE.Vector3(pose.pos.x, pose.pos.y, pose.pos.z),
      target: new THREE.Vector3(pose.target.x, pose.target.y, pose.target.z),
      maxDistance: pose.maxDistance,
    };
  };

  // ---------- Init: persistent WebGL-motor + terminalmiljö (återanvänds vid alla enhets- och fordonsbyten) ----------
  useEffect(() => {
    const mount = mountRef.current!;
    const gfxProfile = getGraphicsProfile(quality);
    const geo0 = geoRef.current;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !gfxProfile.usePostProcessing,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('Spelet kräver WebGL (3D-grafik), som inte är tillgängligt i den här webbläsaren. Uppdatera grafikdrivrutinen eller prova Edge/Chrome.');
      return;
    }
    renderer.setPixelRatio(quality === 'low' ? 1 : Math.min(window.devicePixelRatio, hq ? 2 : 1.5));
    configureRendererForProfile(renderer, gfxProfile, gfxProfile.usePostProcessing);
    mount.appendChild(renderer.domElement);
    Object.assign(renderer.domElement.style, { touchAction: 'none', display: 'block', width: '100%', height: '100%' });

    const cache = new Cache();
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xc8d6e5, 80, 300);

    // Fysisk nordisk himmel, PMREM-miljökarta och texelsnappade solskuggor (LightingRig)
    const lightingRig = new LightingRig(scene, renderer, quality);
    lightingRig.updateShadowTarget(geo0.rearEnd - 2, 0);

    const cs0 = camSettingsRef.current;
    const camera = new THREE.PerspectiveCamera(cs0.fovDeg, 1, 0.1, 400);
    camera.layers.enable(OVERLAY);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = cs0.damping;
    controls.dampingFactor = 0.12;
    controls.rotateSpeed = cs0.rotateSpeed;
    controls.zoomSpeed = cs0.zoomSpeed;
    controls.panSpeed = cs0.panSpeed;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 3;
    controls.maxDistance = Math.max(65, Math.round((geo0.rearEnd + geo0.frontOverhang) * 4.8));
    controls.screenSpacePanning = false;

    const matLib = new MaterialLibrary({ tyreBumpMap: cache.texture('tyreTread', tyreTreadTexture) });
    matLib.setLightSignals({ headlights: false, positionLights: 0.1, brakeLights: 0.11, reverseLights: false });
    const asphaltPbr = new AsphaltMaterial({
      quality,
      maxRendererAnisotropy: renderer.capabilities.getMaxAnisotropy(),
    });
    const yard = buildYard(geo0, cache, asphaltPbr.albedoMap, asphaltPbr.material, matLib);
    scene.add(yard.group);
    // Ultra: planspegel strax över marken för våt asfalt och is. Egen skuggare som blandar in speglingen med
    // genomskinlighet (Reflectors standardskuggare ritar helt ogenomskinligt). Spärras när scene.overrideMaterial är
    // satt (GTAO:s normalpass), så att speglingen inte renderas om i fel pass.
    let reflector: Reflector | null = null;
    if (ultra) {
      reflector = new Reflector(new THREE.PlaneGeometry(300, 300), {
        clipBias: 0.003,
        textureWidth: 1024,
        textureHeight: 1024,
        color: 0x8899aa,
        shader: {
          name: 'WetReflector',
          uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, opacity: { value: 0.22 } },
          vertexShader: `
            uniform mat4 textureMatrix;
            varying vec4 vUv;
            #include <common>
            #include <logdepthbuf_pars_vertex>
            void main() {
              vUv = textureMatrix * vec4( position, 1.0 );
              gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
              #include <logdepthbuf_vertex>
            }`,
          fragmentShader: `
            uniform vec3 color;
            uniform sampler2D tDiffuse;
            uniform float opacity;
            varying vec4 vUv;
            #include <logdepthbuf_pars_fragment>
            void main() {
              #include <logdepthbuf_fragment>
              vec4 base = texture2DProj( tDiffuse, vUv );
              gl_FragColor = vec4( base.rgb * color, opacity );
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }`,
        },
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.set(-30, 0.002, 0);
      reflector.visible = false;
      reflector.raycast = () => undefined;
      const mat = reflector.material as THREE.ShaderMaterial;
      mat.transparent = true;
      mat.depthWrite = false;
      const origBeforeRender = reflector.onBeforeRender.bind(reflector);
      reflector.onBeforeRender = (r, sc, c, g, m, grp) => {
        if (sc.overrideMaterial || c === mirrorCam || c === mirrorRightCam || c === backupCam) return;
        origBeforeRender(r, sc, c, g, m, grp);
      };
      scene.add(reflector);
    }
    // Gatlyktor (tänds på kvällen och natten); bakre lyktan (index 2) följer fordonets bakstam vid riggbyte
    const lampLights = [-30, -6, geo0.rearEnd + 2].map((x) => {
      const l = new THREE.PointLight(0xffd7a0, 0, 34, 1.3);
      l.position.set(x, 6.8, -7.2);
      scene.add(l);
      return l;
    });
    const initRig = mountVehicleRig({
      scene,
      vehicle: propsRef.current.vehicle,
      geo: geo0,
      cache,
      matLib,
      hq,
      yard,
      lampLights,
    });
    rigKeyRef.current = rigKey;

    let todNow: TimeOfDay = props.timeOfDay ?? 'day';
    let lightingTod: TimeOfDay = 'day';
    // Tid på dygnet: fysisk himmel, PMREM-miljökarta, texelsnappad sol och lokal belysning via LightingRig
    const follow = (x: number, z: number, y = 0) => {
      lightingRig.updateShadowTarget(x, z, y);
    };
    const setWeather = (road: RoadSurface) => {
      lightingRig.setWeather(road === 'wet' ? 'rain' : road === 'snow' ? 'snow' : road === 'ice' ? 'ice' : 'clear');
    };
    const updateHeadBeam = (tod: TimeOfDay, road: RoadSurface) => {
      const tr = three.current?.truck ?? initRig.truck;
      const misty = road === 'wet' || road === 'snow';
      const op = tod === 'night' ? (misty ? 0.11 : 0.075) : tod === 'evening' ? (misty ? 0.055 : 0.035) : 0;
      tr.headBeam.opacity = op;
      tr.headBeam.visible = tr.headBeam.opacity > 0;
    };
    const setTimeOfDay = (tod: TimeOfDay) => {
      todNow = tod;
      const c = TOD[tod];
      const tr = three.current?.truck ?? initRig.truck;
      const hLights = three.current?.headLights ?? initRig.headLights;
      if (tod !== lightingTod) {
        lightingRig.setTimeOfDay(tod);
        lightingTod = tod;
      }
      renderer.toneMappingExposure = tod === 'day' ? gfxProfile.toneMappingExposure : c.exposure;
      for (const l of lampLights) l.intensity = c.lamps;
      for (const l of hLights) l.intensity = c.head;
      matLib.setLightSignals({
        headlights: tod === 'night' ? true : tod === 'evening' ? 0.72 : false,
        positionLights: tod === 'night' ? 0.85 : tod === 'evening' ? 0.55 : 0.1,
      });
      yard.windowMat.emissiveIntensity = tod === 'night' ? 1.4 : tod === 'evening' ? 0.65 : 0;
      updateHeadBeam(tod, propsRef.current.road ?? 'dry');
      follow(tr.rig.position.x + geoRef.current.rearEnd - 2, tr.rig.position.z);
    };
    const setDisplay = (lines: { text: string; color?: string; size?: number }[]) => {
      const old = yard.display.map;
      const t = new THREE.CanvasTexture(ledCanvas(lines));
      t.colorSpace = THREE.SRGBColorSpace;
      yard.display.map = t;
      yard.display.needsUpdate = true;
      old?.dispose();
    };
    setDisplay([{ text: 'AXELVÅG', size: 64 }, { text: 'KÖR UPP', color: '#6be36b', size: 52 }, { text: 'EN AXEL I TAGET', color: '#6be36b', size: 36 }]);

    const world = new THREE.Group();
    scene.add(world);
    const info = new THREE.Group();
    scene.add(info);

    // Efterbehandling (pmndrs postprocessing + n8ao + selektiv HDR-bloom 1.1 + ACES Filmic i ett gemensamt shader-pass;
    // WebGLRenderer har då NoToneMapping för att undvika dubbel tone mapping)
    const postPipeline: PostProcessingPipeline | null = gfxProfile.usePostProcessing
      ? new PostProcessingPipeline(
          renderer,
          scene,
          camera,
          Math.max(1, mount.clientWidth),
          Math.max(1, mount.clientHeight),
          gfxProfile.quality,
        )
      : null;
    // Live vänster & höger konvexa backspeglar (horisontellt spegelvända, aktiva i Hyttvy, Sidorutavy, backning och med släp)
    const mirrorCam = new THREE.PerspectiveCamera(38, 224 / 122, 0.3, 220);
    const mirrorRT = new THREE.WebGLRenderTarget(352, 192, { type: THREE.HalfFloatType });
    const mirrorScene = new THREE.Scene();
    const mirrorOrtho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mirrorQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: mirrorRT.texture, side: THREE.DoubleSide }),
    );
    mirrorQuad.scale.x = -1;
    mirrorScene.add(mirrorQuad);

    const mirrorRightCam = new THREE.PerspectiveCamera(38, 224 / 122, 0.3, 220);
    const mirrorRightRT = new THREE.WebGLRenderTarget(352, 192, { type: THREE.HalfFloatType });
    const mirrorRightScene = new THREE.Scene();
    const mirrorRightQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: mirrorRightRT.texture, side: THREE.DoubleSide }),
    );
    mirrorRightQuad.scale.x = -1;
    mirrorRightScene.add(mirrorRightQuad);
    // 3D-back-/VBG-kopplingskamera (ej spegelvänd – visar rakt bakåt mot dragkrok & släpögla i backväxel eller nära parkerat släp)
    const backupCam = new THREE.PerspectiveCamera(64, 240 / 136, 0.25, 95);
    const backupRT = new THREE.WebGLRenderTarget(320, 180, { type: THREE.HalfFloatType });
    const backupScene = new THREE.Scene();
    const backupQuad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.MeshBasicMaterial({ map: backupRT.texture, side: THREE.DoubleSide }),
    );
    backupScene.add(backupQuad);
    let mirrorParity = 0;
    let mirrorPrimedL = false;
    let mirrorPrimedR = false;
    // Cachade viewportmått (uppdateras i ResizeObserver) så render() aldrig tvingar DOM-layout/reflow
    let viewW = Math.max(1, mount.clientWidth);
    let viewH = Math.max(1, mount.clientHeight);

    const perfTracker = new FramePerfTracker(quality);
    let lastPerfEmit = 0;
    let perfIdleTimer: ReturnType<typeof setTimeout> | null = null;
    const emitPerf = (nowMs: number, force = false) => {
      if (disposed) return;
      if (!propsRef.current.showPerfHud && !propsRef.current.onPerfSnapshot) return;
      if (!force && nowMs - lastPerfEmit < 500) return;
      lastPerfEmit = nowMs;
      const snap = perfTracker.snapshot(nowMs);
      if (propsRef.current.showPerfHud) setPerfSnap(snap);
      propsRef.current.onPerfSnapshot?.(snap);
    };

    const render = () => {
      const cwNow = viewW;
      const chNow = viewH;
      const tNow = three.current;
      if (!tNow) return;
      const tr = tNow.truck;
      const dk = tNow.dock;
      if (tNow.brakeLight) tNow.brakeLight.intensity = tr.rearLamp.emissiveIntensity > 1 ? (todNow === 'day' ? 1.2 : 4.5) : 0;
      const perfT0 = performance.now();
      const prevAutoReset = renderer.info.autoReset;
      renderer.info.autoReset = false;
      renderer.info.reset();
      let frameCalls = 0;
      let frameTriangles = 0;
      try {
        const pip = computePipLayout(
          cwNow,
          chNow,
          drive.touchUiRef.current,
          Boolean(tNow.mirrorActive),
          Boolean(tNow.mirrorRightActive),
          Boolean(tNow.backupCamActive),
        );
        const showMirror = pip.leftMirror !== null;
        const showMirrorR = pip.rightMirror !== null;
        const showBackupCam = pip.backupCam !== null;
        if (!showMirror) mirrorPrimedL = false;
        if (!showMirrorR) mirrorPrimedR = false;
        if (showMirror || showMirrorR || showBackupCam) {
          mirrorParity = (mirrorParity + 1) & 1;
          const bothActive = showMirror && showMirrorR;
          const doLeft = showMirror && (hq || !bothActive || !mirrorPrimedL || mirrorParity === 0);
          const doRight = showMirrorR && (hq || !bothActive || !mirrorPrimedR || mirrorParity === 1);
          const wasCabVis = tr.cabInterior.visible;
          tr.cabInterior.visible = false;
          const prevRt = renderer.getRenderTarget();
          if (doLeft) {
            renderer.setRenderTarget(mirrorRT);
            renderer.clear();
            renderer.render(scene, mirrorCam);
            mirrorPrimedL = true;
          }
          if (doRight) {
            renderer.setRenderTarget(mirrorRightRT);
            renderer.clear();
            renderer.render(scene, mirrorRightCam);
            mirrorPrimedR = true;
          }
          if (showBackupCam) {
            renderer.setRenderTarget(backupRT);
            renderer.clear();
            renderer.render(scene, backupCam);
          }
          renderer.setRenderTarget(prevRt);
          tr.cabInterior.visible = wasCabVis;
        }
        // Genomskärningen gäller bara lastningen vid kajen; under provkörning och vägning visas skåpet helt
        if (!tNow.driving && !(tNow.anim.seq && !tNow.anim.seq.done)) {
          updateCutaway(tr.panels, camera, tr.rig.position.x);
        }
        updateCutaway(dk.panels, camera, 0);
        if (postPipeline) {
          // Skyltar och markörer (lager 1) ritas efter efterbehandlingen så att de förblir skarpa
          const prevAutoClear = renderer.autoClear;
          camera.layers.disable(OVERLAY);
          postPipeline.render(1 / 60);
          camera.layers.set(OVERLAY);
          renderer.autoClear = false;
          renderer.render(scene, camera);
          renderer.autoClear = prevAutoClear;
          camera.layers.enable(0);
        } else renderer.render(scene, camera);

        if (showMirror || showMirrorR || showBackupCam) {
          const prevTm = renderer.toneMapping;
          const prevAutoClear = renderer.autoClear;
          renderer.toneMapping = THREE.ACESFilmicToneMapping;
          renderer.autoClear = false;
          renderer.setScissorTest(true);
          if (pip.leftMirror) {
            const r = pip.leftMirror;
            renderer.setViewport(r.x, r.y, r.w, r.h);
            renderer.setScissor(r.x, r.y, r.w, r.h);
            renderer.clearDepth();
            renderer.render(mirrorScene, mirrorOrtho);
          }
          if (pip.rightMirror) {
            const r = pip.rightMirror;
            renderer.setViewport(r.x, r.y, r.w, r.h);
            renderer.setScissor(r.x, r.y, r.w, r.h);
            renderer.clearDepth();
            renderer.render(mirrorRightScene, mirrorOrtho);
          }
          if (pip.backupCam) {
            const r = pip.backupCam;
            renderer.setViewport(r.x, r.y, r.w, r.h);
            renderer.setScissor(r.x, r.y, r.w, r.h);
            renderer.clearDepth();
            renderer.render(backupScene, mirrorOrtho);
          }
          renderer.setScissorTest(false);
          renderer.setViewport(0, 0, cwNow, chNow);
          renderer.autoClear = prevAutoClear;
          renderer.toneMapping = prevTm;
        }
        frameCalls = renderer.info.render.calls;
        frameTriangles = renderer.info.render.triangles;
      } finally {
        renderer.info.autoReset = prevAutoReset;
      }

      const perfT1 = performance.now();
      perfTracker.recordFrame(perfT1, perfT1 - perfT0, {
        calls: frameCalls,
        triangles: frameTriangles,
      });
      emitPerf(perfT1);
      if (perfIdleTimer !== null) clearTimeout(perfIdleTimer);
      perfIdleTimer = setTimeout(() => {
        perfIdleTimer = null;
        if (!disposed) emitPerf(performance.now(), true);
      }, PERF_IDLE_TIMEOUT_MS + 100);
    };
    const anim: Three['anim'] = { sagF: 0, sagR: 0, tSagF: 0, tSagR: 0, dip: 0, vF: 0, vR: 0, roll: 0, vRoll: 0, tRoll: 0, cam: null, moves: [], seq: null, last: performance.now() };
    let raf = 0;
    let disposed = false;
    let inTick = false;
    let controlsInternalUpdate = false;
    const clampOrbitTargetIfNeeded = () => {
      const tNow = three.current;
      if (!tNow) return;
      const clamped = clampDockTarget(controls.target, geoRef.current, tNow.dock.x0);
      const dx = clamped.x - controls.target.x;
      const dy = clamped.y - controls.target.y;
      const dz = clamped.z - controls.target.z;
      if (Math.abs(dx) > 1e-4 || Math.abs(dy) > 1e-4 || Math.abs(dz) > 1e-4) {
        controls.target.set(clamped.x, clamped.y, clamped.z);
        camera.position.x += dx;
        camera.position.y += dy;
        camera.position.z += dz;
      }
    };
    const updateControlsSilent = (resetDamping = false) => {
      controlsInternalUpdate = true;
      const prevDamp = controls.enableDamping;
      if (resetDamping) controls.enableDamping = false;
      try {
        controls.update();
      } finally {
        if (resetDamping) controls.enableDamping = prevDamp;
        controlsInternalUpdate = false;
      }
    };
    const tick = (now: number) => {
      raf = 0;
      if (disposed) return;
      const tNow = three.current;
      if (!tNow) return;
      const tr = tNow.truck;
      const dk = tNow.dock;
      const gNow = geoRef.current;
      inTick = true;
      let active = false;
      try {
        const dt = Math.max(0, Math.min(0.1, (now - anim.last) / 1000));
        anim.last = now;
        // Fjädring: fram följer lasten, bak nivåregleras (luftfjädring) efter en kort dykning
        anim.dip *= Math.exp(-dt / 0.7);
        if (Math.abs(anim.dip) > 1e-4) active = true;
        else anim.dip = 0;
        // Dynamisk nigning vid acceleration/inbromsning (axellastöverföring ur fysikmotorn)
        const sq = anim.seq && !anim.seq.done ? anim.seq : null;
        const dynF = sq ? ((sq.kF * sq.a) / sq.limF) * SAG_DYN : 0;
        const dynR = sq ? ((sq.kR * sq.a) / sq.limR) * SAG_DYN : 0;
        // Dämpad svängning (fjäder + stötdämpare) mot målet
        const spring = (x: number, v: number, target: number): [number, number] => {
          const steps = Math.max(1, Math.ceil(dt / 0.008));
          const h = dt / steps;
          for (let k = 0; k < steps; k++) {
            const acc = -SPRING_W * SPRING_W * (x - target) - 2 * SPRING_Z * SPRING_W * v;
            v += acc * h;
            x += v * h;
          }
          return [x, v];
        };
        const tf = anim.tSagF + dynF;
        const trGoal = anim.tSagR + anim.dip + dynR;
        [anim.sagF, anim.vF] = spring(anim.sagF, anim.vF, tf);
        [anim.sagR, anim.vR] = spring(anim.sagR, anim.vR, trGoal);
        [anim.roll, anim.vRoll] = spring(anim.roll, anim.vRoll, anim.tRoll);
        if (Math.abs(anim.sagF - tf) + Math.abs(anim.vF) + Math.abs(anim.sagR - trGoal) + Math.abs(anim.vR) + Math.abs(anim.roll - anim.tRoll) + Math.abs(anim.vRoll) > 2e-4) active = true;
        const xRear = (propsRef.current.vehicle.axles.at(-1)!.position_mm || 1) / 1000;
        const ecasY = !tNow.driving && !(anim.seq && !anim.seq.done) ? (propsRef.current.ecasOffset_mm ?? 0) / 1000 : 0;
        tr.body.position.y = -anim.sagF + ecasY;
        tr.body.rotation.z = -Math.atan((anim.sagR - anim.sagF) / xRear);
        tr.body.rotation.x = anim.roll;
        // Öppningsbar 4-bladig viksida på vänster sida (animeras mjukt mellan 0 och 1)
        if (tr.sideWallFold) {
          const swCur = (tr.sideWallFold.group.userData.open01 as number | undefined) ?? 0;
          const swGoal =
            !tNow.driving && !(anim.seq && !anim.seq.done) && propsRef.current.sideWallOpen ? 1 : 0;
          const swNext = swCur + Math.max(-1.8 * dt, Math.min(1.8 * dt, swGoal - swCur));
          tr.sideWallFold.group.userData.open01 = swNext;
          setSideWallFold(tr, swNext);
          if (Math.abs(swNext - swGoal) > 1e-3) active = true;
        }
        // Kamera (förinställd mjuk förflyttning + OrbitControls-dämpning vid kajen)
        if (anim.cam) {
          const t = Math.max(0, Math.min(1, (now - anim.cam.start) / anim.cam.dur));
          if (t > 0) {
            const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
            camera.position.lerpVectors(anim.cam.p0, anim.cam.p1, e);
            controls.target.lerpVectors(anim.cam.t0, anim.cam.t1, e);
            // Nollställ eventuell kvarvarande dämpningsrörelse utan att trigga re-entrant 'change'
            updateControlsSilent(true);
          }
          if (t >= 1) anim.cam = null;
          else active = true;
        } else if (
          controls.enabled &&
          controls.enableDamping &&
          !tNow.driving &&
          !tNow.forklifting
        ) {
          const pPrevX = camera.position.x;
          const pPrevY = camera.position.y;
          const pPrevZ = camera.position.z;
          const tPrevX = controls.target.x;
          const tPrevY = controls.target.y;
          const tPrevZ = controls.target.z;
          updateControlsSilent(false);
          if (!(anim.seq && !anim.seq.done)) clampOrbitTargetIfNeeded();
          const moved =
            Math.abs(camera.position.x - pPrevX) +
            Math.abs(camera.position.y - pPrevY) +
            Math.abs(camera.position.z - pPrevZ) +
            Math.abs(controls.target.x - tPrevX) +
            Math.abs(controls.target.y - tPrevY) +
            Math.abs(controls.target.z - tPrevZ);
          if (moved > 5e-4) active = true;
        }
        // Pallyftar
        for (const m of [...anim.moves]) {
          const pal = tNow.pallets.get(m.id);
          const dist = ((now - m.start) / 1000) * m.speed;
          const done = dist >= m.total || !pal;
          if (pal) {
            let d = Math.min(dist, m.total);
            let k = 0;
            while (k < m.lens.length - 1 && d > m.lens[k]!) d -= m.lens[k++]!;
            const a = m.path[k]!;
            const b = m.path[k + 1]!;
            const f = m.lens[k]! > 0 ? Math.min(1, d / m.lens[k]!) : 1;
            const p = a.clone().lerp(b, f);
            p.y += 0.03;
            pal.position.copy(p);
            pal.rotation.y = m.rot0 + (m.rot1 - m.rot0) * Math.min(1, dist / m.total);
            m.jack.position.set(p.x + 0.62, a.y + (b.y - a.y) * f, p.z);
          }
          if (done) {
            anim.moves = anim.moves.filter((x) => x !== m);
            world.remove(m.jack);
            if (pal) {
              if (m.toTruck) {
                tr.body.add(pal);
                pal.position.copy(m.local);
              } else {
                world.add(pal);
                pal.position.copy(m.local);
              }
              pal.rotation.y = m.rot1;
              sfx.place();
            }
          } else active = true;
        }
        // Nederbörd & vindrutetorkare
        const wx = tNow.weather;
        if (wx) {
          wx.update(dt);
          const rdDock = propsRef.current.road ?? 'dry';
          if (tr.wipers.length && !tNow.driving) {
            const speedW = rdDock === 'wet' ? 3.8 : 2.3;
            const ang = Math.sin((now / 1000) * speedW) * 0.58 - 0.58;
            for (const wp of tr.wipers) wp.rotation.x = ang;
          }
          active = true;
        } else if (tr.wipers.length && !tNow.driving) {
          for (const wp of tr.wipers) wp.rotation.x = -1.18;
        }
        // Underhängd bakgavellyft: mjuk sekvens (vid sänkning skjut ut först; vid infällning lyft upp först)
        const tlCur = (tr.tailLift.slider.userData.animState as { deploy: number; drop: number } | undefined) ?? { deploy: 0, drop: 0 };
        tr.tailLift.slider.userData.animState = tlCur;
        const inForklift = Boolean(propsRef.current.forkliftMode && propsRef.current.forkliftMode !== 'off');
        const forceStow = Boolean(tNow.driving || (anim.seq && !anim.seq.done) || dragRef.current || inForklift || isTrailerRef.current);
        const tlGoal = forceStow ? { deploy: 0, drop: 0 } : tailLiftTargetRef.current;
        const stepRate = 1.65 * dt;
        if (tlGoal.deploy > tlCur.deploy) {
          tlCur.deploy = Math.min(tlGoal.deploy, tlCur.deploy + stepRate);
        } else if (tlGoal.drop < tlCur.drop) {
          tlCur.drop = Math.max(tlGoal.drop, tlCur.drop - stepRate);
        } else if (tlGoal.drop > tlCur.drop && tlCur.deploy >= 0.98) {
          tlCur.drop = Math.min(tlGoal.drop, tlCur.drop + stepRate);
        } else if (tlGoal.deploy < tlCur.deploy && tlCur.drop <= 0.02) {
          tlCur.deploy = Math.max(tlGoal.deploy, tlCur.deploy - stepRate);
        }
        setTailLift(tr, tlCur.deploy, tlCur.drop);
        if (!tNow.driving && !(anim.seq && !anim.seq.done)) {
          tr.rig.position.x = -tlCur.deploy * 1.68;
          if (tlCur.deploy > 0.01) {
            dk.lip.rotation.z = tlCur.deploy * 1.25;
          } else {
            const ecasMmNow = propsRef.current.ecasOffset_mm ?? 0;
            const dl = evaluateDockLevel(gNow.floorY, ecasMmNow, { dockHeight_m: gNow.floorY });
            dk.lip.rotation.z = Math.max(-0.45, Math.min(0.45, -dl.slopeRad * 1.6));
          }
        }
        if (Math.abs(tlCur.deploy - tlGoal.deploy) + Math.abs(tlCur.drop - tlGoal.drop) > 1e-3) active = true;

        // Avfärd och vägning
        if (anim.seq && !anim.seq.done) {
          active = runSequence(now) || active;
        }
        if (active && !tNow.driving) yard.forklift.update(now / 1000);
        // I truckläge ritar truckens egen 60 fps-loop scenen – undvik dubbelrendering under nederbörd
        if (!tNow.forklifting) render();
      } finally {
        inTick = false;
      }
      // Garanti: schemalägg högst EN enda requestAnimationFrame åt gången (förhindrar 2^N RAF-förgrening!)
      if (active && !disposed && raf === 0) raf = requestAnimationFrame(tick);
    };
    const kick = () => {
      if (disposed) return;
      if (raf === 0) {
        anim.last = performance.now();
        raf = requestAnimationFrame(tick);
      }
    };

    /**
     * Avfärd: dörrar stängs (0–0,9 s), sedan körning till vågen enligt längsdynamiken (motoreffekt ur registret,
     * friktion på drivaxeln, rullmotstånd, inbromsning) och stopp vid varje axel (1,1 s). Returnerar om aktiv.
     */
    const startSegment = (s: Sequence, now: number) => {
      const target = s.stops.length ? s.stops[s.shown]!.x : -45;
      s.x0 = s.x;
      s.profile = motionProfile(Math.max(0, s.x - target), s.drive);
      s.segStart = now;
      s.phase = 'drive';
    };
    const runSequence = (now: number): boolean => {
      const tNow = three.current;
      if (!tNow) return false;
      const tr = tNow.truck;
      const dk = tNow.dock;
      const s = anim.seq!;
      const t = (now - s.start) / 1000;
      setDoors(tr, Math.max(0, 1 - t / 0.9));
      dk.lip.rotation.z = -Math.min(1, t / 0.9) * (Math.PI / 2);
      if (t < 1.0) return true;
      if (s.phase === 'doors') startSegment(s, now);
      if (s.phase === 'stalled') return false;
      if (s.phase === 'drive') {
        const ts = (now - s.segStart) / 1000;
        const m = sampleAt(s.profile!, ts);
        s.x = s.x0 - m.x;
        s.a = m.a;
        s.v = m.v;
        tr.rig.position.x = s.x;
        follow(s.x + geoRef.current.rearEnd - 2, 0);
        spinWheels(-s.x);
        tr.rearLamp.emissiveIntensity = m.a < 0 ? 2.5 : 0.35;
        if (now - s.hudAt > 120) {
          s.hudAt = now;
          setDriveHud({ v: m.v, a: m.a, a1: s.a1 + s.kF * m.a, rear: s.rear + s.kR * m.a });
        }
        if (ts >= s.profile![s.profile!.length - 1]!.t) {
          s.a = 0;
          s.v = 0;
          tr.rearLamp.emissiveIntensity = 2.5;
          const target = s.stops[s.shown]?.x ?? -45;
          if (s.x > target + 1e-6) {
            s.phase = 'stalled';
            propsRef.current.onBlocked?.('Bilen nådde inte vågen. Tryck Enter för att hoppa över körningen.');
            return false;
          }
          if (s.stops.length === 0) {
            s.done = true;
            setDepartRunning(false);
            setDriveHud(null);
            propsRef.current.onDepartDone?.();
            return false;
          }
          s.phase = 'dwell';
          s.arrived = now;
          const next = s.stops[s.shown]!;
          setDisplay([
            { text: 'AXELVÅG', size: 44 },
            { text: next.label, color: '#ffb23a', size: 50 },
            { text: `${Math.round(next.kg).toLocaleString('sv-SE')} kg`, size: 76 },
          ]);
          setDriveHud({ v: 0, a: 0, a1: s.a1, rear: s.rear });
          sfx.beep();
        }
        return true;
      }
      if (s.phase === 'dwell') {
        if (now - s.arrived > 1100) {
          s.shown++;
          if (s.shown >= s.stops.length) {
            if (s.gross !== null)
              setDisplay([
                { text: 'BRUTTO', size: 48 },
                { text: `${Math.round(s.gross).toLocaleString('sv-SE')} kg`, size: 76 },
                { text: 'VÄGNING KLAR', color: '#6be36b', size: 38 },
              ]);
            s.phase = 'end';
            s.endAt = now + 1400;
          } else startSegment(s, now);
        }
        return true;
      }
      if (now > s.endAt) {
        s.done = true;
        setDepartRunning(false);
        setDriveHud(null);
        propsRef.current.onDepartDone?.();
        return false;
      }
      return true;
    };
    const spinWheels = (dist: number) => {
      const tr = three.current?.truck;
      if (!tr) return;
      for (const axle of tr.axles) {
        if (propsRef.current.lifted.includes(axle.id)) continue;
        for (const wheel of axle.spinners) wheel.rotation.z = dist / axle.R;
      }
      tr.propShaft.rotation.x = (dist / 0.5) * 2.64;
    };

    const resize = () => {
      const w = Math.max(1, mount.clientWidth);
      const h = Math.max(1, mount.clientHeight);
      viewW = w;
      viewH = h;
      renderer.setSize(w, h, false);
      postPipeline?.resize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      setViewportSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
      kick();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);
    let clampingTarget = false;
    controls.addEventListener('start', () => {
      // Avbryt pågående kameraförflyttning omedelbart när spelaren själv drar eller zoomar
      anim.cam = null;
    });
    controls.addEventListener('change', () => {
      // Kör aldrig re-entrant inifrån tick() eller updateControlsSilent() – annars kan RAF förgrenas!
      if (controlsInternalUpdate || inTick || clampingTarget) return;
      if (!three.current?.driving && !three.current?.forklifting && !(anim.seq && !anim.seq.done) && !anim.cam) {
        clampingTarget = true;
        clampOrbitTargetIfNeeded();
        clampingTarget = false;
      }
      // Samla alltid ihop högfrekventa mus-/hjulevents (500–1000 Hz) till högst en rendering per bildruta
      if (controls.enabled && !three.current?.driving && !three.current?.forklifting) {
        kick();
      }
    });

    three.current = {
      renderer,
      scene,
      camera,
      mirrorCam,
      mirrorRightCam,
      backupCam,
      lampLights,
      headLights: initRig.headLights,
      brakeLight: initRig.brakeLight,
      workPointLight: initRig.workPointLight,
      controls,
      cache,
      matLib,
      asphaltPbr,
      rig: initRig,
      truck: initRig.truck,
      dock: initRig.dock,
      yard,
      world,
      pallets: new Map(),
      keys: new Map(),
      labels: initRig.labels,
      marker: initRig.marker,
      zones: initRig.zones,
      path: initRig.path,
      ghost: initRig.ghost,
      info,
      straps: initRig.straps,
      bars: initRig.bars,
      axleHandles: initRig.axleHandles,
      reflector,
      wetRough: null,
      weather: null,
      setTimeOfDay,
      setWeather,
      updateHeadBeam,
      follow,
      snow: null,
      updateControlsSilent,
      render,
      kick,
      anim,
    };
    const start = camPose(viewRef.current, initRig.dock.x0);
    controls.maxDistance = start.maxDistance;
    camera.position.copy(start.pos);
    controls.target.copy(start.target);
    updateControlsSilent(true);
    resize();

    const finishSequence = () => {
      const s = anim.seq;
      const tNow = three.current;
      if (!s || s.done || !tNow) return;
      const tr = tNow.truck;
      const dk = tNow.dock;
      const lastStop = s.stops.at(-1);
      s.x = lastStop ? lastStop.x : -40;
      tr.rig.position.x = s.x;
      follow(s.x + geoRef.current.rearEnd - 2, 0);
      spinWheels(-s.x);
      tr.rearLamp.emissiveIntensity = 2.5;
      setDoors(tr, 0);
      dk.lip.rotation.z = -Math.PI / 2;
      if (s.gross !== null)
        setDisplay([
          { text: 'BRUTTO', size: 48 },
          { text: `${Math.round(s.gross).toLocaleString('sv-SE')} kg`, size: 76 },
          { text: 'VÄGNING KLAR', color: '#6be36b', size: 38 },
        ]);
      s.done = true;
      s.a = 0;
      setDepartRunning(false);
      setDriveHud(null);
      render();
      propsRef.current.onDepartDone?.();
    };
    three.current.finish = finishSequence;
    three.current.setDisplay = setDisplay;
    three.current.emitPerfNow = () => emitPerf(performance.now(), true);

    const detachPointer = attachDockPointerHandlers({
      threeRef: three,
      propsRef,
      geoRef,
      dragRef,
      axleDragRef,
      axleHoverRef,
      lastTapRef: lastTap,
      tailLiftTargetRef,
      localOf,
      finishSequence,
      setTip,
      setHoverId,
      setAxleHoverKey,
      setTailLiftMode,
    });

    const onCtxLost = (e: Event) => {
      e.preventDefault();
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      setWebglLost(true);
    };
    const onCtxRestored = () => {
      setWebglLost(false);
      perfTracker.reset(quality);
      renderer.shadowMap.needsUpdate = true;
      render();
      kick();
    };
    const el = renderer.domElement;
    el.addEventListener('webglcontextlost', onCtxLost);
    el.addEventListener('webglcontextrestored', onCtxRestored);

    // Testkrok för automatiska gränssnittstester (endast med ?e2e i adressen).
    if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('e2e')) {
      const project = (wp: THREE.Vector3) => {
        wp.project(camera);
        const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((wp.x + 1) / 2) * r.width, y: r.top + ((1 - wp.y) / 2) * r.height };
      };
      (window as unknown as { __stls3d?: unknown }).__stls3d = {
        screenOf: (id: string) => {
          const o = three.current?.pallets.get(id);
          if (!o) return null;
          const wp = new THREE.Vector3();
          o.getWorldPosition(wp);
          wp.y += 0.6;
          return project(wp);
        },
        floorPoint: (u: number, v: number) => {
          const tNow = three.current;
          const gNow = geoRef.current;
          if (!tNow) return null;
          return project(tNow.truck.body.localToWorld(new THREE.Vector3(gNow.front + u, gNow.floorY + 0.4, gNow.W / 2 - v)));
        },
        busy: () => anim.moves.length > 0 || (anim.seq !== null && !anim.seq.done),
        straps: () => three.current?.straps.children.length ?? 0,
        weather: () => (three.current?.weather ? three.current.weather.obj.type : null),
        canvas: () => renderer.domElement,
        perf: () => perfTracker.snapshot(performance.now()),
      };
    }

    return () => {
      disposed = true;
      ro.disconnect();
      if (perfIdleTimer !== null) {
        clearTimeout(perfIdleTimer);
        perfIdleTimer = null;
      }
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      el.removeEventListener('webglcontextlost', onCtxLost);
      el.removeEventListener('webglcontextrestored', onCtxRestored);
      detachPointer();
      controls.dispose();
      lightingRig.dispose();
      if (three.current) {
        unmountVehicleRig(scene, three.current.rig, cache);
      }
      disposeYardModel(yard, cache, asphaltPbr.material);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !cache.hasGeo(m.geometry)) m.geometry.dispose();
      });
      mirrorRT.dispose();
      mirrorQuad.geometry.dispose();
      (mirrorQuad.material as THREE.Material).dispose();
      mirrorRightRT.dispose();
      mirrorRightQuad.geometry.dispose();
      (mirrorRightQuad.material as THREE.Material).dispose();
      backupRT.dispose();
      backupQuad.geometry.dispose();
      (backupQuad.material as THREE.Material).dispose();
      reflector?.dispose();
      three.current?.wetRough?.dispose();
      three.current?.snow?.dispose();
      asphaltPbr.dispose();
      matLib.dispose();
      postPipeline?.dispose();
      cache.dispose();
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      three.current = null;
      rigKeyRef.current = null;
      committed.current = new Map();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality, engineRestartNonce]);

  // ---------- Snabbt riggbyte vid enhets- och fordonsbyte (återanvänder WebGL-kontext, shaders & gård) ----------
  useEffect(() => {
    const t = three.current;
    if (!t || rigKeyRef.current === rigKey) return;
    rigKeyRef.current = rigKey;
    dragRef.current = null;
    axleDragRef.current = null;
    tailLiftTargetRef.current = { deploy: 0, drop: 0 };
    setTailLiftMode('stowed');
    setTip(null);
    for (const m of t.anim.moves) t.world.remove(m.jack);
    t.anim.moves = [];
    for (const g of t.pallets.values()) g.parent?.remove(g);
    t.pallets.clear();
    t.keys.clear();
    t.info.clear();
    committed.current = new Map();
    lastRear.current = null;

    unmountVehicleRig(t.scene, t.rig, t.cache);
    const nextRig = mountVehicleRig({
      scene: t.scene,
      vehicle,
      geo,
      cache: t.cache,
      matLib: t.matLib,
      hq,
      yard: t.yard,
      lampLights: t.lampLights,
    });
    t.rig = nextRig;
    t.truck = nextRig.truck;
    t.dock = nextRig.dock;
    t.headLights = nextRig.headLights;
    t.brakeLight = nextRig.brakeLight;
    t.workPointLight = nextRig.workPointLight;
    t.labels = nextRig.labels;
    t.marker = nextRig.marker;
    t.zones = nextRig.zones;
    t.path = nextRig.path;
    t.ghost = nextRig.ghost;
    t.straps = nextRig.straps;
    t.bars = nextRig.bars;
    t.axleHandles = nextRig.axleHandles;

    t.controls.maxDistance = Math.max(65, Math.round((geo.rearEnd + geo.frontOverhang) * 4.8));
    t.setTimeOfDay(propsRef.current.timeOfDay ?? 'day');
    t.setWeather(propsRef.current.road ?? 'dry');
    if (!t.driving && !propsRef.current.testDrive && !propsRef.current.depart) {
      const pose = camPose(viewRef.current, nextRig.dock.x0);
      t.anim.cam = null;
      t.controls.maxDistance = pose.maxDistance;
      t.camera.up.set(0, 1, 0);
      t.camera.fov = camSettingsRef.current.fovDeg;
      t.camera.updateProjectionMatrix();
      t.camera.position.copy(pose.pos);
      t.controls.target.copy(pose.target);
      t.updateControlsSilent(true);
    }
    t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rigKey, quality, engineRestartNonce]);

  const hasPerfSink = Boolean(props.showPerfHud || props.onPerfSnapshot);
  useEffect(() => {
    if (hasPerfSink) three.current?.emitPerfNow?.();
  }, [props.showPerfHud, hasPerfSink]);

  const setCamera = (v: View) => {
    setView(v);
    viewRef.current = v;
    const t = three.current;
    if (!t || t.driving || t.forklifting) return;
    const pose = camPose(v, t.dock.x0);
    t.controls.maxDistance = pose.maxDistance;
    t.camera.up.set(0, 1, 0);
    t.anim.cam = { p0: t.camera.position.clone(), p1: pose.pos, t0: t.controls.target.clone(), t1: pose.target, start: performance.now(), dur: 520 };
    t.kick();
  };
  const snapCamera = (v: View) => {
    setView(v);
    viewRef.current = v;
    const t = three.current;
    if (!t) return;
    const pose = camPose(v, t.dock.x0);
    t.anim.cam = null;
    t.controls.maxDistance = pose.maxDistance;
    t.camera.up.set(0, 1, 0);
    t.camera.fov = camSettingsRef.current.fovDeg;
    t.camera.updateProjectionMatrix();
    t.camera.position.copy(pose.pos);
    t.controls.target.copy(pose.target);
    t.updateControlsSilent(true);
    t.kick();
  };
  const orbit = (deg: number) => {
    const t = three.current;
    if (!t || t.driving || t.forklifting) return;
    const off = t.camera.position.clone().sub(t.controls.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180);
    t.anim.cam = { p0: t.camera.position.clone(), p1: t.controls.target.clone().add(off), t0: t.controls.target.clone(), t1: t.controls.target.clone(), start: performance.now(), dur: 220 };
    t.kick();
  };
  const zoom = (f: number) => {
    const t = three.current;
    if (!t || t.driving || t.forklifting) return;
    const off = t.camera.position.clone().sub(t.controls.target).multiplyScalar(f);
    off.setLength(Math.min(t.controls.maxDistance, Math.max(t.controls.minDistance, off.length())));
    t.anim.cam = { p0: t.camera.position.clone(), p1: t.controls.target.clone().add(off), t0: t.controls.target.clone(), t1: t.controls.target.clone(), start: performance.now(), dur: 200 };
    t.kick();
  };

  // ---------- Synka användarens kamerainställningar live till OrbitControls & FOV ----------
  useEffect(() => {
    const t = three.current;
    const cs = props.cameraSettings ?? DEFAULT_CAMERA_SETTINGS;
    if (!t) return;
    t.controls.enableDamping = cs.damping;
    t.controls.rotateSpeed = cs.rotateSpeed;
    t.controls.zoomSpeed = cs.zoomSpeed;
    t.controls.panSpeed = cs.panSpeed;
    if (!t.driving && !t.forklifting && !(t.anim.seq && !t.anim.seq.done)) {
      if (Math.abs(t.camera.fov - cs.fovDeg) > 0.05) {
        t.camera.fov = cs.fovDeg;
        t.camera.updateProjectionMatrix();
      }
      t.kick();
    }
  }, [props.cameraSettings, vehicle.id, quality]);

  // ---------- Fyll Motor-HUD-historik direkt när panelen öppnas ----------
  useEffect(() => {
    if (drive.engineHudOpen) drive.ptHistFlushRef.current?.();
  }, [drive.engineHudOpen, drive.ptHistFlushRef]);

  // ---------- Mät toppanelens faktiska nederkant i Provkörning (0 DOM-läsningar i renderloopen) ----------
  const driveHudMounted = Boolean(props.testDrive && drive.testHud);
  useEffect(() => {
    if (!driveHudMounted) return;
    const el = trackStackRef.current;
    if (!el) return;
    const measure = () => {
      const bottom = Math.ceil(el.offsetTop + el.offsetHeight);
      if (bottom > 0) setTrackBottomPx((prev) => (Math.abs(prev - bottom) <= 1 ? prev : bottom));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [driveHudMounted, viewportSize.w, viewportSize.h]);

  // ---------- Tangentbord: 1–4 vyer, 0/Home centrera, Q/E rotera, +/− zooma; under vägning hoppar Enter/Esc/Mellanslag till slutet ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tg = e.target as HTMLElement | null;
      if (
        tg instanceof HTMLInputElement ||
        tg instanceof HTMLSelectElement ||
        tg instanceof HTMLTextAreaElement ||
        tg?.isContentEditable ||
        Boolean(document.querySelector('.overlay, .modal-backdrop, .print-modal-backdrop'))
      )
        return;
      const t = three.current;
      if (propsRef.current.depart && t?.anim.seq && !t.anim.seq.done && (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) t.finish?.();
        return;
      }
      if (!propsRef.current.keysEnabled || e.ctrlKey || e.metaKey || e.altKey) return;
      if (propsRef.current.testDrive || propsRef.current.depart) return;
      if (propsRef.current.forkliftMode && propsRef.current.forkliftMode !== 'off') return;
      const v = VIEWS.find((x) => x[2] === e.key);
      if (v) setCamera(v[0]);
      else if (e.key === '0' || e.key === 'Home') setCamera(viewRef.current);
      else if (e.key === 'q' || e.key === 'Q') orbit(15);
      else if (e.key === 'e' || e.key === 'E') orbit(-15);
      else if (e.key === '+' || e.key === '=') zoom(0.85);
      else if (e.key === '-') zoom(1 / 0.85);
      else if ((e.key === 't' || e.key === 'T') && !isTrailerVehicle) cycleTailLift();
      else if ((e.key === 'o' || e.key === 'O') && propsRef.current.vehicle.bodyAccess?.left === true) {
        propsRef.current.onToggleSideWall?.();
        sfx.doorSlide();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id]);

  // ---------- Tid på dygnet ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.setTimeOfDay(props.timeOfDay ?? 'day');
    t.kick();
  }, [props.timeOfDay, rigKey, quality, engineRestartNonce]);

  // ---------- Påbyggnad i 3D: Dubbla lastplan (Plan 2), 2-zons mellanvägg, ECAS & viksida ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    syncDoubleDeckVisual(t.truck, vehicle, props.doubleDeck, t.cache);
    syncThermoWallVisual(t.truck, vehicle, props.thermoWall, t.cache);
    t.kick();
  }, [props.doubleDeck, props.thermoWall, vehicle, rigKey, quality, engineRestartNonce]);

  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.kick();
  }, [props.ecasOffset_mm, props.sideWallOpen]);

  // ---------- Provkörning & ruttläge: 4-DOF realtidsfysik, levande lastfysik, släp/HCT och AI-trafik ----------
  useEffect(() => {
    const t = three.current;
    const td = props.testDrive;
    if (!t || !td) return;
    return startDriveSession({
      three: t,
      testDrive: td,
      geo,
      quality,
      propsRef,
      camSettingsRef,
      viewRef,
      localOf,
      snapCamera,
      tailLiftTargetRef,
      setTailLiftMode,
      drive,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.testDrive?.id]);

  // ---------- Ekipagelastning: parkerad motpart (släp vid Kajport B eller dragbil bredvid) i 3D ----------
  useEffect(() => {
    const t = three.current;
    const comp = props.companion;
    if (!t || !comp || props.testDrive || props.depart) {
      if (t) t.companionRig = null;
      return;
    }
    const compGeo = truckGeometry(comp.vehicle);
    const compModel = buildTruck(comp.vehicle, compGeo, t.cache, t.matLib, { companion: true });
    setDoors(compModel, 1);
    // Justera så motpartens bakstam ligger exakt dikt mot Kajport B (x = dock.x0 − 0,08, z = −4,8 m, bakom aktivt fordon)
    const offsetX = t.dock.x0 - 0.08 - compGeo.rearEnd;
    compModel.rig.position.set(offsetX, 0, -4.8);
    // Gör skåpväggar och tak halvgenomskinliga så alla lastade pallar/coils på släpet syns direkt!
    for (const p of compModel.panels) {
      p.mesh.material = p.ghost;
      p.mesh.castShadow = false;
    }
    const builtPalletGeos: THREE.BufferGeometry[] = [];
    for (const it of comp.items) {
      if (!it.loaded) continue;
      const pm = buildPallet(it, t.cache);
      pm.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry && !t.cache.hasGeo(m.geometry)) builtPalletGeos.push(m.geometry);
      });
      const f = footprint(it);
      pm.position.set(
        compGeo.front + (f.u0 + f.u1) / 2,
        compGeo.floorY + it.w,
        compGeo.W / 2 - (f.v0 + f.v1) / 2,
      );
      pm.rotation.y = it.rotated ? Math.PI / 2 : 0;
      compModel.body.add(pm);
    }
    // Diskret 3D-skylt ovanför motparten (Kajport B / Kajport A) med djuptest så den aldrig täcker HUD eller aktiv axelskylt
    const tagSprite = spriteFrom(
      t.cache,
      `comp|${comp.vehicle.id}|${comp.label}|${comp.items.filter((i) => i.loaded).length}|${Math.round(comp.items.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0))}`,
      () =>
        labelCanvas(
          [
            { text: comp.label, color: '#f0f6fc', size: 42, weight: 700 },
            {
              text: `${comp.items.filter((i) => i.loaded).length} kollin · ${fmtKg(
                comp.items.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0),
              )}`,
              color: '#79c0ff',
              size: 34,
            },
          ],
          '#58a6ff',
        ),
      true,
    );
    tagSprite.scale.set(2.2, 0.98, 1);
    tagSprite.position.set(offsetX + compGeo.front + compGeo.L / 2, compGeo.boxTop + 1.0, -4.8);
    t.companionRig = compModel.rig;
    t.scene.add(compModel.rig);
    t.scene.add(tagSprite);
    t.kick();
    return () => {
      if (t.companionRig === compModel.rig) t.companionRig = null;
      t.scene.remove(compModel.rig);
      t.scene.remove(tagSprite);
      disposeTruckModel(compModel, t.cache);
      for (const g of builtPalletGeos) g.dispose();
      t.kick();
    };
  }, [props.companion, props.testDrive, props.depart, rigKey, quality, engineRestartNonce]);

  // ---------- Körbar 3D-motviktstruck & el-pallyft vid lastkajen (Truckläge [Y]) ----------
  useEffect(() => {
    const t = three.current;
    const mode = props.forkliftMode ?? 'off';
    if (!t || mode === 'off' || props.testDrive || props.depart) {
      setForkliftHud(null);
      return;
    }
    return startForkliftSession({
      three: t,
      mode,
      vehicle,
      propsRef,
      camSettingsRef,
      flTouchRef,
      viewRef,
      setForkliftHud,
      snapCamera,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.forkliftMode, props.testDrive, props.depart, rigKey]);

  // ---------- Avfärd och vägning ----------
  useEffect(() => {
    const t = three.current as (Three & { setDisplay?: (l: { text: string; color?: string; size?: number }[]) => void }) | null;
    if (!t) return;
    const dep = props.depart;
    if (dep) {
      setDepartRunning(true);
      t.labels.visible = false;
      t.info.clear();
      // Avsluta ev. pågående pallyftsanimationer direkt innan dörrarna stängs så ingen blå pallyft följer med till vågen
      if (t.anim.moves.length > 0) {
        for (const m of t.anim.moves) {
          t.world.remove(m.jack);
          const pal = t.pallets.get(m.id);
          if (pal) {
            if (m.toTruck) t.truck.body.add(pal);
            else t.world.add(pal);
            pal.position.copy(m.local);
            pal.rotation.y = m.rot1;
          }
        }
        t.anim.moves = [];
      }
      const scaleX = t.yard.scaleX;
      const stops = (dep.readings ?? [])
        .filter((r) => !r.lifted)
        .map((r) => ({ r, x: (vehicle.axles.find((a) => a.id === r.id)?.position_mm ?? 0) / 1000 }))
        .sort((a, b) => a.x - b.x)
        .map(({ r, x }) => ({ x: scaleX - x, label: r.id, kg: r.kg }));
      // Längsdynamik: massa och drivaxellast ur analysen, effekt ur registret
      const its = propsRef.current.items;
      const o = { roadClass: propsRef.current.roadClass, lifted: propsRef.current.lifted, samples: 0 };
      const base = analyze(vehicle, its, o);
      const acc = analyze(vehicle, its, { ...o, quasiStatic: { gradeRad: 0, ax: 1, ay: 0 } });
      const loadOf = (a: Analysis, id: string) => a.axles.find((x) => x.id === id)?.load ?? 0;
      const a1id = vehicle.axles[0]!.id;
      const rearIds = vehicle.axles.slice(1).map((x) => x.id);
      const rearOf = (a: Analysis) => rearIds.reduce((sum, id) => sum + loadOf(a, id), 0);
      const driveLoad = vehicle.axles.filter((x) => x.driven).reduce((sum, x) => sum + loadOf(base, x.id), 0);
      const limF = vehicle.axles[0]!.technicalMax_kg ?? 10000;
      const limR =
        vehicle.groups[1]?.technicalMax_kg ??
        (vehicle.axles.length === 2 ? (vehicle.axles[1]?.technicalMax_kg ?? 11500) : 19000);
      t.anim.seq = {
        start: performance.now(),
        stops,
        gross: dep.gross,
        shown: 0,
        done: false,
        x: 0,
        phase: 'doors',
        profile: null,
        segStart: 0,
        x0: 0,
        arrived: 0,
        endAt: 0,
        a: 0,
        v: 0,
        drive: {
          mass_kg: base.gross.nominal,
          power_kW: vehicle.powertrain?.power_kW ?? DRIVE_DEFAULTS.powerFallback_kW,
          driveLoad_kg: driveLoad,
          // Väglaget begränsar greppet vid start och inbromsning (uppskattade friktionstal)
          mu: ROAD[propsRef.current.road ?? 'dry'].mu,
          brake: Math.min(DRIVE_DEFAULTS.brake, ROAD[propsRef.current.road ?? 'dry'].mu * G),
        },
        kF: loadOf(acc, a1id) - loadOf(base, a1id),
        kR: rearOf(acc) - rearOf(base),
        limF,
        limR,
        a1: loadOf(base, a1id),
        rear: rearOf(base),
        hudAt: 0,
      };
      t.setDisplay?.([{ text: 'AXELVÅG', size: 64 }, { text: 'KÖR UPP', color: '#6be36b', size: 52 }, { text: 'EN AXEL I TAGET', color: '#6be36b', size: 36 }]);
      const p1 = new THREE.Vector3(scaleX - 1.5, 4.6, 14);
      const tg = new THREE.Vector3(scaleX - 1.5, 1.7, 0);
      t.anim.cam = { p0: t.camera.position.clone(), p1, t0: t.controls.target.clone(), t1: tg, start: performance.now() + 900, dur: 1600 };
      sfx.air();
      sfx.engine();
      t.kick();
    } else {
      t.anim.seq = null;
      setDepartRunning(false);
      setDriveHud(null);
      // Om scenen redan är i Provkörning (t.ex. ommonterad direkt från Släpfliken i Kajport B), rör INTE dörrar, skyltar eller kamera!
      if (t.driving || propsRef.current.testDrive) return;
      t.labels.visible = true;
      t.truck.rig.position.x = 0;
      t.follow(rearEnd - 2, 0);
      t.truck.rearLamp.emissiveIntensity = 0.35;
      for (const a of t.truck.axles) for (const sp of a.spinners) sp.rotation.z = 0;
      setDoors(t.truck, 1);
      t.dock.lip.rotation.z = 0;
      t.setDisplay?.([{ text: 'AXELVÅG', size: 64 }, { text: 'KÖR UPP', color: '#6be36b', size: 52 }, { text: 'EN AXEL I TAGET', color: '#6be36b', size: 36 }]);
      setCamera('snett');
      t.kick();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.depart]);

  // ---------- Pallar: skapa, flytta (med pallyft) och ta bort ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const prev = committed.current;
    const changed = items.filter((it) => {
      const p = prev.get(it.id);
      return (
        p &&
        (p.loaded !== it.loaded ||
          Math.abs(p.u - it.u) > 1e-6 ||
          Math.abs(p.v - it.v) > 1e-6 ||
          Math.abs((p.w ?? 0) - it.w) > 1e-6 ||
          p.rotated !== it.rotated)
      );
    });
    const inForkliftNow = Boolean(propsRef.current.forkliftMode && propsRef.current.forkliftMode !== 'off');
    const animate = !t.driving && !propsRef.current.testDrive && !inForkliftNow && changed.length > 0 && changed.length <= 3;
    const ids = new Set(items.map((i) => i.id));
    for (const [id, g] of t.pallets)
      if (!ids.has(id)) {
        g.parent?.remove(g);
        t.pallets.delete(id);
        t.keys.delete(id);
      }
    items.forEach((it, idx) => {
      let g = t.pallets.get(it.id);
      const key = palletKey(it);
      if (!g || t.keys.get(it.id) !== key) {
        const parent = g?.parent ?? null;
        const pos = g?.position.clone();
        const rot = g?.rotation.y;
        g?.parent?.remove(g);
        g = buildPallet(it, t.cache);
        g.userData.itemId = it.id;
        const f = footprint({ ...it, u: 0, v: 0, rotated: false });
        const outline = new THREE.LineSegments(t.cache.edges(f.u1 - f.u0 + 0.04, it.height + 0.04, f.v1 - f.v0 + 0.04), t.cache.line(0xffffff));
        outline.position.y = it.height / 2;
        outline.visible = false;
        outline.raycast = () => undefined;
        g.add(outline);
        g.userData.outline = outline;
        if (parent && pos) {
          parent.add(g);
          g.position.copy(pos);
          g.rotation.y = rot ?? 0;
        }
        t.pallets.set(it.id, g);
        t.keys.set(it.id, key);
      }
      const rot1 = it.rotated ? Math.PI / 2 : 0;
      const toTruck = it.loaded;
      const local = toTruck ? localOf(it) : t.dock.slot(idx);
      const isChanged = changed.includes(it);
      const moving = t.anim.moves.find((m) => m.id === it.id);
      if (animate && isChanged && g.parent) {
        // Från nuvarande världsläge till målet, via kajens ramp (pallyftens väg)
        const from = new THREE.Vector3();
        g.getWorldPosition(from);
        const to = toTruck ? t.truck.body.localToWorld(local.clone()) : local.clone();
        const rampX = t.dock.x0 + 1.6;
        const wasIn = prev.get(it.id)!.loaded;
        const pts = [from];
        if (!wasIn && toTruck) pts.push(new THREE.Vector3(rampX, floorY, to.z));
        else if (wasIn && !toTruck) pts.push(new THREE.Vector3(rampX, floorY, from.z));
        else if (wasIn && toTruck && Math.abs(from.z - to.z) > 0.05) pts.push(new THREE.Vector3(Math.max(from.x, to.x), from.y, to.z));
        pts.push(to);
        const lens = pts.slice(1).map((p, k) => p.distanceTo(pts[k]!));
        const total = lens.reduce((a, b) => a + b, 0);
        if (moving) {
          t.anim.moves = t.anim.moves.filter((m) => m !== moving);
          t.world.remove(moving.jack);
        }
        if (total > 0.02) {
          t.world.attach(g);
          const jack = buildPalletJack(t.cache);
          t.world.add(jack);
          t.anim.moves.push({ id: it.id, path: pts, lens, total, speed: toTruck && wasIn ? 2.2 : 3.4, start: performance.now(), rot0: g.rotation.y, rot1, jack, toTruck, local });
          return;
        }
      }
      if (moving) return;
      const parent = toTruck ? t.truck.body : t.world;
      if (g.parent !== parent) parent.add(g);
      g.position.copy(local);
      g.rotation.y = rot1;
    });
    committed.current = new Map(items.map((i) => [i.id, { loaded: i.loaded, u: i.u, v: i.v, w: i.w, rotated: i.rotated }]));
    if (!t.driving && !propsRef.current.testDrive) t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, vehicle, rigKey, quality, engineRestartNonce]);

  // ---------- Markeringar (vald / under muspekaren) ----------
  useEffect(() => {
    const t = three.current;
    if (!t || dragRef.current) return;
    for (const [id, g] of t.pallets) setOutline(g, id === selectedId ? 0xffffff : id === hoverId ? COL.sel : null);
    t.kick();
  }, [selectedId, hoverId, items, rigKey]);

  // ---------- Live 3D-axelsynk & interaktiva 3D-draghandtag vid kajen (noll WebGL-flimmer!) ----------
  const axleLayoutKey = vehicle.axles.map((a) => `${a.id}:${a.position_mm}:${a.steered ? 1 : 0}`).join('|');
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    syncTruckAxleGeometry(t.truck, vehicle);
    t.axleHandles.clear();
    const showHandles =
      Boolean(props.axleLabMode) &&
      !props.testDrive &&
      !props.depart &&
      (!props.forkliftMode || props.forkliftMode === 'off');
    t.axleHandles.visible = showHandles;
    if (showHandles) {
      const gizmos = buildAxleLabHandles(vehicle, truckGeometry(vehicle), t.cache, axleHoverKey);
      t.axleHandles.add(gizmos);
    }
    t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axleLayoutKey, props.axleLabMode, axleHoverKey, props.testDrive, props.depart, props.forkliftMode, rigKey, quality, engineRestartNonce]);

  // ---------- Axeltryck vid hjulen, sviktning, tyngdpunkt ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const c = t.cache;
    t.labels.clear();
    t.marker.clear();
    const hud = hudItems(analysis);
    vehicle.axles.forEach((a, idx) => {
      const res = analysis.axles.find((x) => x.id === a.id);
      const lifted = !!res?.lifted;
      const ax = t.truck.axles.find((x) => x.id === a.id);
      if (ax) {
        ax.group.position.y = ax.R + (lifted ? 0.22 : 0);
        for (const w of ax.wheels) {
          const sideKg = lifted || !res ? 0 : (w.side === 'left' ? res.left : res.right) ?? res.load / 2;
          const defl = computeTyreDeflection(sideKg, ax.R, w.twin);
          const eps = defl.squishRatio;
          w.pivot.position.y = -defl.deflection_m;
          w.squish.scale.set(1 + 0.14 * eps, 1 - eps, 1 + 0.36 * eps);
        }
      }
      const x = a.position_mm / 1000;
      const item = hud.find((h) => h.key === a.id);
      const color = item && !lifted ? statusColor(item.gov.status) : '#6f7d8e';
      const text = lifted ? 'LYFT' : item?.value != null ? `${t2(item.value)} t` : '–';
      const sub = !lifted && item?.gov.limit ? `av ${t1(item.gov.limit)} t${item.gov.technical ? ' tekn.' : ''}` : '';
      const sprite = spriteFrom(c, `axle|${a.id}|${text}|${sub}|${color}`, () =>
        labelCanvas(
          [{ text: `${a.id} beräknat`, color: '#8b98a8', size: 40 }, { text, color, size: 84, weight: 800 }, ...(sub ? [{ text: sub, color: '#8b98a8', size: 38, weight: 500 }] : [])],
          color,
        ),
      );
      const lift = idx % 2 === 0 ? 0 : 0.85;
      sprite.scale.set(1.35, 0.68, 1);
      sprite.position.set(x, geo.boxTop + 0.9 + lift, 0);
      sprite.renderOrder = 10;
      t.labels.add(overlay(sprite));
      const stalkH = 0.5 + lift;
      const stalk = new THREE.Mesh(c.box(0.04, stalkH, 0.04), c.basic(color));
      stalk.position.set(x, geo.boxTop + 0.25 + stalkH / 2 - 0.05, 0);
      stalk.raycast = () => undefined;
      t.labels.add(overlay(stalk));
    });
    // Lastens tyngdpunkt (syns genom pallarna)
    if (analysis.cargoCog && items.some((i) => i.loaded)) {
      const x = analysis.cargoCog.x / 1000;
      const z = analysis.cargoCog.y / 1000;
      const y = analysis.cargoCog.z / 1000;
      const mat = c.basic(0xff8a3d, { depthTest: false, transparent: true, opacity: 0.95 });
      const ball = new THREE.Mesh(c.sphere(0.11), mat);
      ball.position.set(x, y, z);
      ball.renderOrder = 15;
      const stalk = new THREE.Mesh(c.cyl(0.015, 1, 8), mat);
      stalk.scale.y = Math.max(0.01, y - floorY);
      stalk.position.set(x, (y + floorY) / 2, z);
      stalk.renderOrder = 15;
      const ring = new THREE.Mesh(c.ring(0.16, 0.22), c.basic(0xff8a3d, { transparent: true, opacity: 0.9, depthWrite: false }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x, floorY + 0.01, z);
      for (const o of [ball, stalk, ring]) o.raycast = () => undefined;
      t.marker.add(overlay(ball), overlay(stalk), ring);
    }
    // Sviktning (illustrativ): fram efter A1; bak nivåregleras av luftfjädringen – bara däcken trycks ihop,
    // men en lastförändring ger en kort dykning innan nivåregleringen hinner ikapp.
    const frontItem = hud.find((h) => h.key === vehicle.axles[0]!.id);
    const rearItem = hud.find((h) => h.key.startsWith('legal.group.')) ?? hud.find((h) => h.key === vehicle.axles[1]?.id);
    const util = (h: typeof frontItem) => (h && h.value !== null && h.gov.limit ? Math.min(1.25, h.value / h.gov.limit) : 0);
    const air = vehicle.axles.slice(1).some((a) => a.airSuspension === true);
    // Krängning (illustrativ): andel av lasten på vänster sida ur fysikmotorns hjullaster
    let left = 0;
    let right = 0;
    for (const x of analysis.axles)
      if (x.left !== null && x.right !== null) {
        left += x.left;
        right += x.right;
      }
    t.anim.tRoll = left + right > 0 ? Math.max(-0.03, Math.min(0.03, ((left - right) / (left + right)) * 0.15)) : 0;
    t.anim.tSagF = util(frontItem) * SAG_FRONT_AT_LIMIT;
    t.anim.tSagR = util(rearItem) * (air ? TYRE_AT_LIMIT : SAG_FRONT_AT_LIMIT);
    if (!props.preview && rearItem?.value != null) {
      const prevRear = lastRear.current;
      lastRear.current = rearItem.value;
      if (air && prevRear !== null && Math.abs(rearItem.value - prevRear) > 150) {
        t.anim.dip += Math.max(-0.05, Math.min(0.05, (rearItem.value - prevRear) * AIR_DIP_PER_KG));
        window.setTimeout(() => sfx.air(), 350);
      }
    }
    if (!t.driving && !propsRef.current.testDrive) t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, vehicle, rigKey, quality, engineRestartNonce]);

  // ---------- Lastsäkring i 3D: färgad bricka ovanpå varje pall ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const g of t.pallets.values()) {
      const old = g.userData.secMark as THREE.Object3D | undefined;
      if (old) {
        g.remove(old);
        g.userData.secMark = undefined;
      }
    }
    const sec = props.securing;
    if (sec && !props.depart) {
      for (const r of sec.items) {
        const g = t.pallets.get(r.id);
        const it = items.find((i) => i.id === r.id);
        if (!g || !it) continue;
        const dirs = ['forward', 'backward', 'left', 'right'] as const;
        const needs = dirs.filter((d) => r.status[d] === 'needs' || r.tips[d]);
        const isLashed = needs.length > 0 && !!props.lashed?.has(r.id);
        const color = isLashed ? '#58a6ff' : needs.length ? '#f85149' : dirs.some((d) => r.status[d] === 'friction') ? '#d29922' : '#3fb950';
        const label = isLashed ? 'surrad' : needs.length ? `! ${needs.map((d) => ({ forward: 'fram', backward: 'bak', left: 'vä', right: 'hö' })[d]).join(' ')}` : '✔';
        const sp = spriteFrom(t.cache, `sec|${label}|${color}`, () => labelCanvas([{ text: label, color, size: needs.length ? 64 : 96, weight: 800 }], color, 320, 160));
        sp.scale.set(0.62, 0.31, 1);
        sp.position.set(0, it.height + 0.32, 0);
        sp.renderOrder = 18;
        g.add(overlay(sp));
        g.userData.secMark = sp;
      }
    }
    t.kick();
  }, [props.securing, props.lashed, props.depart, items, rigKey, quality, engineRestartNonce]);

  // ---------- Spännband: överfallssurrning över varje rad som behöver band ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.straps.clear();
    const plan = props.showLashing3d === false ? null : props.lashing;
    if (plan) {
      // Blå överfallssurrningar, orange grimmor (ekv. 35) och smaragdgröna diagonalsurrningar (direktsurrning EN 12195-1)
      const mat = t.cache.std(0x2f6fde, { roughness: 0.6, emissive: 0x0b2a66 });
      const loopMat = t.cache.std(0xf08826, { roughness: 0.55, emissive: 0x5c2b00 });
      const directMat = t.cache.std(0x1f9d5e, { roughness: 0.52, emissive: 0x083b21 });
      const metal = t.cache.std(0x9aa3ad, { metalness: 0.8, roughness: 0.35 });
      // Orientering i kroppens lokala koordinater (Object3D.lookAt tar en världspunkt, så den används inte här)
      const Z = new THREE.Vector3(0, 0, 1);
      const orient = (m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) => m.quaternion.setFromUnitVectors(Z, b.clone().sub(a).normalize());
      const seg = (a: THREE.Vector3, b: THREE.Vector3, width: number, mMat: THREE.Material = mat) => {
        const len = a.distanceTo(b);
        if (len < 1e-4) return;
        const m = new THREE.Mesh(t.cache.box(width, 0.01, len), mMat);
        m.position.copy(a).add(b).multiplyScalar(0.5);
        orient(m, a, b);
        m.castShadow = true;
        t.straps.add(m);
      };
      for (const r of plan.rows) {
        if (!(r.total > 0) || !Number.isFinite(r.total)) continue;
        const directN = Math.min(r.directSets ?? 0, 3);
        const overN = Math.min(Math.max(0, r.total - r.loops - (r.directSets ?? 0) * 4), 8);
        const top = floorY + r.height + 0.008;
        const zl = W / 2 - r.v0 + 0.004;
        const zr = W / 2 - r.v1 - 0.004;
        for (let k = 0; k < overN; k++) {
          const x = front + r.u0 + ((k + 0.5) * (r.u1 - r.u0)) / overN;
          const pts = [
            new THREE.Vector3(x, floorY + 0.01, W / 2 - 0.02),
            new THREE.Vector3(x, top, zl),
            new THREE.Vector3(x, top, zr),
            new THREE.Vector3(x, floorY + 0.01, -W / 2 + 0.02),
          ];
          for (let j = 0; j < 3; j++) seg(pts[j]!, pts[j + 1]!, 0.05);
          // Spärrhandtag på högersidan
          const ratchet = new THREE.Mesh(t.cache.box(0.07, 0.05, 0.16), metal);
          ratchet.position.copy(pts[2]!).lerp(pts[3]!, 0.6);
          orient(ratchet, pts[2]!, pts[3]!);
          t.straps.add(ratchet);
        }
        // Grimmor framåt: anliggning mot radens framsida runt halva höjden och fästa vid golvkanten en radlängd bakåt
        const loopsN = Math.min(r.loops, 4);
        for (let k = 0; k < loopsN; k++) {
          const yMid = floorY + r.height * (loopsN === 1 ? 0.5 : 0.35 + (k * 0.35) / (loopsN - 1));
          const xFront = front + r.u0 - 0.012;
          const xAnchor = front + r.u1;
          const lPts = [
            new THREE.Vector3(xAnchor, floorY + 0.01, W / 2 - 0.02),
            new THREE.Vector3(xFront, yMid, zl),
            new THREE.Vector3(xFront, yMid, zr),
            new THREE.Vector3(xAnchor, floorY + 0.01, -W / 2 + 0.02),
          ];
          for (let j = 0; j < 3; j++) seg(lPts[j]!, lPts[j + 1]!, 0.055, loopMat);
        }
        // Diagonalsurrning (direktsurrning EN 12195-1): 4 symmetriska diagonalband från radens övre hörn till golvöglor
        const spanOut = Math.max(0.42, Math.min(1.1, (r.u1 - r.u0) * 0.65));
        for (let k = 0; k < directN; k++) {
          const yAttach = floorY + r.height * (directN === 1 ? 0.82 : 0.58 + (k * 0.3) / (directN - 1));
          const xFwdAnchor = front + Math.max(0.04, r.u0 - spanOut);
          const xAftAnchor = front + Math.min(L - 0.04, r.u1 + spanOut);
          const xRowFwd = front + r.u0 + 0.04;
          const xRowAft = front + r.u1 - 0.04;
          const diagPairs: [THREE.Vector3, THREE.Vector3][] = [
            [new THREE.Vector3(xRowFwd, yAttach, zl), new THREE.Vector3(xFwdAnchor, floorY + 0.015, W / 2 - 0.03)],
            [new THREE.Vector3(xRowFwd, yAttach, zr), new THREE.Vector3(xFwdAnchor, floorY + 0.015, -W / 2 + 0.03)],
            [new THREE.Vector3(xRowAft, yAttach, zl), new THREE.Vector3(xAftAnchor, floorY + 0.015, W / 2 - 0.03)],
            [new THREE.Vector3(xRowAft, yAttach, zr), new THREE.Vector3(xAftAnchor, floorY + 0.015, -W / 2 + 0.03)],
          ];
          for (const [pA, pB] of diagPairs) {
            seg(pA, pB, 0.052, directMat);
            const hook = new THREE.Mesh(t.cache.box(0.065, 0.045, 0.14), metal);
            hook.position.copy(pA).lerp(pB, 0.58);
            orient(hook, pA, pB);
            t.straps.add(hook);
          }
        }
      }
    }
    t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.lashing, props.showLashing3d, rigKey, quality, engineRestartNonce]);

  // ---------- Spärrbalkar: aluminiumrör mellan sidoväggarna direkt bakom sista raden ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.bars.clear();
    const b = props.bar;
    if (b) {
      const alu = t.cache.std(0xc3cad2, { metalness: 0.85, roughness: 0.3 });
      const pad = t.cache.std(0x22262b, { roughness: 0.9 });
      const n = Math.max(1, Math.min(3, b.count));
      const r = 0.025;
      for (let k = 0; k < n; k++) {
        const y = floorY + (n === 1 ? 0.9 : 0.35 + (k * 0.7) / (n - 1));
        const x = front + b.u + r + 0.005;
        const tube = new THREE.Mesh(t.cache.cyl(r, W - 0.06, 16), alu);
        tube.rotation.x = Math.PI / 2;
        tube.position.set(x, y, 0);
        tube.castShadow = true;
        t.bars.add(tube);
        for (const s of [-1, 1]) {
          const foot = new THREE.Mesh(t.cache.box(0.09, 0.14, 0.03), pad);
          foot.position.set(x, y, s * (W / 2 - 0.015));
          t.bars.add(foot);
        }
      }
    }
    t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.bar?.u, props.bar?.count, rigKey, quality, engineRestartNonce]);

  // ---------- Provsväng: osäkrade pallar glider i sidled, skåpet kränger ----------
  useEffect(() => {
    const t = three.current;
    const ct = props.curveTest;
    if (!t || !ct) return;
    const moves: { g: THREE.Group; z0: number; z1: number }[] = [];
    for (const it of items) {
      if (!it.loaded) continue;
      const g = t.pallets.get(it.id);
      const nv = ct.newV[it.id];
      if (!g || nv === undefined || Math.abs(nv - it.v) < 0.005 || g.parent !== t.truck.body) continue;
      moves.push({ g, z0: g.position.z, z1: g.position.z - (nv - it.v) });
    }
    // Godset glider åt vänster (+Z) i en högerkurva: skåpet kränger utåt åt samma håll
    const sign = ct.side === 'left' ? 1 : -1;
    const baseRoll = t.anim.tRoll;
    t.anim.tRoll = baseRoll + sign * 0.035;
    t.anim.vRoll += sign * 0.12;
    t.kick();
    if (moves.length) sfx.error();
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      if (t.driving || propsRef.current.depart) {
        t.anim.tRoll = baseRoll;
        for (const m of moves) m.g.position.z = m.z0;
        return;
      }
      const s = (now - start) / 1000;
      const f = s < 0.6 ? (s / 0.6) ** 2 : s < 1.8 ? 1 : s < 2.6 ? 1 - ((s - 1.8) / 0.8) ** 2 : 0;
      for (const m of moves) m.g.position.z = m.z0 + (m.z1 - m.z0) * f;
      if (s >= 1.8 && t.anim.tRoll !== baseRoll) {
        t.anim.tRoll = baseRoll;
        t.kick();
      }
      t.kick();
      if (s < 2.6) raf = requestAnimationFrame(step);
      else for (const m of moves) m.g.position.z = m.z0;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      t.anim.tRoll = baseRoll;
      for (const m of moves) m.g.position.z = m.z0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.curveTest]);

  // ---------- Väglag: markens textur och glans, regn eller snöfall ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const road = props.road ?? 'dry';
    const gm = t.yard.groundMat;
    if (road === 'snow') {
      t.snow ??= snowTexture();
      gm.map = t.snow;
    } else gm.map = t.asphaltPbr.albedoMap;
    const look: Record<RoadSurface, { color: number; rough: number; metal: number; fog: number }> = {
      dry: { color: 0xffffff, rough: 1.0, metal: 0, fog: 0xc8d6e5 },
      wet: { color: 0xd8dde4, rough: 1.0, metal: 0.08, fog: 0xa9b4bf },
      snow: { color: 0xffffff, rough: 0.85, metal: 0, fog: 0xd4dce4 },
      ice: { color: 0xb9c9d8, rough: 0.1, metal: 0.25, fog: 0xc8d6e2 },
    };
    const l = look[road];
    gm.color.setHex(l.color);
    gm.roughness = l.rough;
    gm.metalness = l.metal;
    gm.bumpMap = null;
    t.asphaltPbr.wetnessUniform.value = road === 'wet' ? 1.0 : 0.0;
    if (road === 'dry') {
      gm.normalMap = t.asphaltPbr.normalMap;
      gm.roughnessMap = t.asphaltPbr.roughnessMap;
      t.asphaltPbr.macroStrengthUniform.value = 1.0;
    } else if (road === 'wet') {
      gm.normalMap = t.asphaltPbr.normalMap;
      t.wetRough ??= wetRoughnessTexture();
      gm.roughnessMap = t.wetRough;
      t.asphaltPbr.macroStrengthUniform.value = 0.0;
    } else {
      gm.normalMap = null;
      gm.roughnessMap = null;
      t.asphaltPbr.macroStrengthUniform.value = 0.0;
    }
    if (t.reflector) {
      const allowRefl = propsRef.current.wetReflections !== false;
      const showRefl = allowRefl && !propsRef.current.testDrive?.routeMode && (road === 'wet' || road === 'ice');
      t.reflector.visible = showRefl;
      if (showRefl) {
        const mat = t.reflector.material as THREE.ShaderMaterial;
        mat.uniforms.opacity!.value = road === 'ice' ? 0.38 : 0.22;
      }
    }
    gm.needsUpdate = true;
    t.setWeather(road);
    t.updateHeadBeam(propsRef.current.timeOfDay ?? 'day', road);
    if (road !== 'wet' && road !== 'snow') {
      for (const wp of t.truck.wipers) wp.rotation.x = -1.18;
    }
    // Nederbörd (inte på låg grafiknivå)
    if (t.weather) {
      t.scene.remove(t.weather.obj);
      t.weather.obj.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        (m.material as THREE.Material | undefined)?.dispose?.();
      });
      t.weather = null;
    }
    if ((road === 'wet' || road === 'snow') && quality !== 'low') {
      const halfX = 26;
      const halfZ = 22;
      const yH = 16;
      const rnd = (a: number, b: number) => a + Math.random() * (b - a);
      const centerXYZ = (): [number, number, number] =>
        t.driving
          ? [t.truck.rig.position.x, t.truck.rig.position.y, t.truck.rig.position.z]
          : [(front + rearEnd) / 2 + 4, 0, 0];
      if (road === 'wet') {
        const N = ultra ? 4000 : quality === 'high' ? 2400 : 1400;
        const pos = new Float32Array(N * 6);
        const len = 0.45;
        for (let i = 0; i < N; i++) {
          const x = rnd(-halfX, halfX);
          const y = rnd(0, yH);
          const z = rnd(-halfZ, halfZ);
          pos.set([x, y, z, x + 0.04, y + len, z], i * 6);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xc8d4e0, transparent: true, opacity: 0.38, depthWrite: false }));
        lines.frustumCulled = false;
        const [cx0, cy0, cz0] = centerXYZ();
        lines.position.set(cx0, cy0, cz0);
        t.scene.add(lines);
        const attr = geo.getAttribute('position') as THREE.BufferAttribute;
        t.weather = {
          obj: lines,
          update: (dt) => {
            const [cx, cy, cz] = centerXYZ();
            lines.position.set(cx, cy, cz);
            const a = attr.array as Float32Array;
            const dy = 13 * dt;
            for (let i = 0; i < N; i++) {
              const k = i * 6;
              a[k + 1]! -= dy;
              a[k + 4]! -= dy;
              if (a[k + 1]! < 0) {
                a[k + 1]! += yH;
                a[k + 4]! += yH;
              }
            }
            attr.needsUpdate = true;
          },
        };
      } else {
        const N = ultra ? 5000 : quality === 'high' ? 3000 : 1800;
        const pos = new Float32Array(N * 3);
        const phase = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          pos.set([rnd(-halfX, halfX), rnd(0, yH), rnd(-halfZ, halfZ)], i * 3);
          phase[i] = Math.random() * Math.PI * 2;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.07, transparent: true, opacity: 0.9, depthWrite: false }));
        pts.frustumCulled = false;
        const [cx0, cy0, cz0] = centerXYZ();
        pts.position.set(cx0, cy0, cz0);
        t.scene.add(pts);
        const attr = geo.getAttribute('position') as THREE.BufferAttribute;
        let time = 0;
        t.weather = {
          obj: pts,
          update: (dt) => {
            const [cx, cy, cz] = centerXYZ();
            pts.position.set(cx, cy, cz);
            time += dt;
            const a = attr.array as Float32Array;
            for (let i = 0; i < N; i++) {
              const k = i * 3;
              a[k + 1]! -= 1.1 * dt;
              a[k + 2]! += Math.sin(time * 1.3 + phase[i]!) * 0.35 * dt;
              if (a[k + 1]! < 0) a[k + 1]! += yH;
            }
            attr.needsUpdate = true;
          },
        };
      }
    }
    t.kick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.road, rigKey, quality, engineRestartNonce]);

  // ---------- Live-växling av planspegel i våt asfalt & is (Ultra, 0 ms utan WebGL-omstart) ----------
  useEffect(() => {
    const t = three.current;
    if (!t?.reflector) return;
    const road = propsRef.current.road ?? 'dry';
    const showRefl = props.wetReflections !== false && !propsRef.current.testDrive?.routeMode && (road === 'wet' || road === 'ice');
    t.reflector.visible = showRefl;
    if (showRefl) {
      const mat = t.reflector.material as THREE.ShaderMaterial;
      mat.uniforms.opacity!.value = road === 'ice' ? 0.38 : 0.22;
    }
    t.kick();
  }, [props.wetReflections, quality, engineRestartNonce]);

  // ---------- Provbromsning: osäkrade pallar glider fram och tillbaka ----------
  useEffect(() => {
    const t = three.current;
    const bt = props.brakeTest;
    if (!t || !bt) return;
    const moves: { g: THREE.Group; x0: number; x1: number }[] = [];
    for (const it of items) {
      if (!it.loaded) continue;
      const g = t.pallets.get(it.id);
      const nu = bt.newU[it.id];
      if (!g || nu === undefined || Math.abs(nu - it.u) < 0.005 || g.parent !== t.truck.body) continue;
      moves.push({ g, x0: g.position.x, x1: g.position.x - (it.u - nu) });
    }
    t.anim.vF += 0.5; // framvagnen nigar
    t.kick();
    if (!moves.length) return;
    sfx.error();
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      if (t.driving || propsRef.current.depart) {
        for (const m of moves) m.g.position.x = m.x0;
        return;
      }
      const s = (now - start) / 1000;
      // 0–0,6 s glider (accelererar), håller 1,2 s, tillbaka på 0,8 s
      const f = s < 0.6 ? (s / 0.6) ** 2 : s < 1.8 ? 1 : s < 2.6 ? 1 - ((s - 1.8) / 0.8) ** 2 : 0;
      for (const m of moves) m.g.position.x = m.x0 + (m.x1 - m.x0) * f;
      t.kick();
      if (s < 2.6) raf = requestAnimationFrame(step);
      else for (const m of moves) m.g.position.x = m.x0;
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      for (const m of moves) m.g.position.x = m.x0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.brakeTest]);

  // ---------- Infoskylt över pall under muspekaren (eller vald pall) ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.info.clear();
    const id = props.depart || props.testDrive ? null : (hoverId ?? selectedId);
    const it = id ? items.find((i) => i.id === id) : null;
    const g = it ? t.pallets.get(it.id) : null;
    if (!it || !g) return void t.kick();
    const wp = new THREE.Vector3();
    g.getWorldPosition(wp);
    const lines = [
      { text: it.name, color: '#e6edf3', size: 52, weight: 700 },
      { text: fmtKg(it.mass), color: '#f0b45a', size: 70, weight: 800 },
      { text: it.stop !== null ? `Stopp ${it.stop}${it.loaded ? '' : ' · på kajen'}` : it.loaded ? 'i skåpet' : 'på kajen', color: '#8b98a8', size: 40, weight: 500 },
    ];
    const s = spriteFrom(t.cache, `info|${lines.map((l) => l.text).join('|')}`, () => labelCanvas(lines, '#f0b45a'));
    s.scale.set(1.5, 0.75, 1);
    s.position.set(wp.x, wp.y + it.height + 0.75, wp.z);
    s.renderOrder = 20;
    t.info.add(overlay(s));
    t.kick();
  }, [hoverId, selectedId, items, props.depart, props.testDrive]);

  const cams = (
    <div className="scene3d-cams" role="group" aria-label="Kameravinkel">
      {VIEWS.map(([v, label, key]) => (
        <button key={v} className={`btn ${view === v ? 'sel' : ''}`} onClick={() => setCamera(v)} title={`${label} (${key})`}>
          {label}
          <kbd>{key}</kbd>
        </button>
      ))}
      <button className="btn" onClick={() => orbit(15)} title="Rotera vänster (Q)" aria-label="Rotera kameran vänster">
        ⟲<kbd>Q</kbd>
      </button>
      <button className="btn" onClick={() => orbit(-15)} title="Rotera höger (E)" aria-label="Rotera kameran höger">
        ⟳<kbd>E</kbd>
      </button>
      <button className="btn" onClick={() => setCamera(viewRef.current)} title="Centrera och anpassa kameran efter fordonet (0 eller Home)" aria-label="Centrera kamera">
        ⌖<kbd>0</kbd>
      </button>
      {props.onOpenCameraSettings && (
        <button className="btn" onClick={props.onOpenCameraSettings} title="Kamerainställningar (FOV, dämpning, känslighet, fri körkamera)" aria-label="Kamerainställningar">
          ⚙ Kamera
        </button>
      )}
      {!props.testDrive && !props.depart && !isTrailerVehicle && (!props.forkliftMode || props.forkliftMode === 'off') && (
        <button
          className={`btn ${tailLiftMode !== 'stowed' ? 'sel' : ''}`}
          onClick={cycleTailLift}
          title="Underhängd bakgavellyft (T): infälld → kajhöjd → marknivå"
        >
          Lyft: {tailLiftMode === 'stowed' ? 'Inne' : tailLiftMode === 'level' ? 'Kaj' : 'Mark'}
          <kbd>T</kbd>
        </button>
      )}
      {!props.testDrive && !props.depart && vehicle.bodyAccess?.left === true && props.onToggleSideWall && (
        <button
          className={`btn ${props.sideWallOpen ? 'sel' : ''}`}
          onClick={() => {
            props.onToggleSideWall?.();
            sfx.doorSlide();
          }}
          title="Öppna eller stäng den 4-bladiga vänstra viksidan (O)"
        >
          Viksida: {props.sideWallOpen ? 'Öppen' : 'Stängd'}
          <kbd>O</kbd>
        </button>
      )}
    </div>
  );
  if (webglError) return <div className="notice err" style={{ margin: 24 }}>{webglError}</div>;
  const inDriveOrForklift = Boolean(props.testDrive || (props.forkliftMode && props.forkliftMode !== 'off'));
  const perfHudNode =
    props.showPerfHud && perfSnap ? (
      <div
        className={`perf-hud num${perfSnap.mode === 'idle' ? ' idle' : ''}${perfSnap.lowFpsWarning ? ' warn' : ''}${inDriveOrForklift ? ' in-drive' : ''}`}
        role="status"
        aria-live="off"
      >
        <span>{formatPerfHudSummary(perfSnap)}</span>
        {perfSnap.lowFpsWarning && <span className="perf-hud-warn">{perfSnap.lowFpsWarning}</span>}
      </div>
    ) : null;
  const dockPerfInSlot = Boolean(props.camSlot && !inDriveOrForklift);
  return (
    <div className="scene3d">
      <div ref={mountRef} className="scene3d-canvas" />
      {webglLost && (
        <div className="webgl-lost-banner" role="alert">
          <strong>3D-grafiken pausades tillfälligt (WebGL-kontext förlorad)</strong>
          <div className="small muted">
            Detta kan hända när fliken varit i bakgrunden (t.ex. på iPad) eller när grafikdrivrutinen återställts. 3D-vyn återställs
            automatiskt – om den inte kommer tillbaka direkt kan du återstarta den här.
          </div>
          <div className="row">
            <button
              type="button"
              className="btn primary small"
              onClick={() => {
                setWebglLost(false);
                setEngineRestartNonce((n) => n + 1);
              }}
            >
              Återstarta 3D-vy
            </button>
          </div>
        </div>
      )}
      {!dockPerfInSlot && perfHudNode}
      {props.camSlot
        ? createPortal(
            <>
              {dockPerfInSlot && perfHudNode}
              {cams}
            </>,
            props.camSlot,
          )
        : cams}
      {tip && <div className={`zone-tip ${tip.bad ? 'bad' : ''}`}>{tip.text}</div>}
      {props.depart && departRunning && (
        <button
          type="button"
          className="skip-tip"
          onClick={() => three.current?.finish?.()}
          title="Hoppa direkt till vägningsresultatet"
        >
          Enter, mellanslag eller klick: hoppa till resultatet
        </button>
      )}
      {props.testDrive && drive.testHud && (
        <TestDriveHudOverlay
          testDrive={props.testDrive}
          testHud={drive.testHud}
          vehicle={vehicle}
          viewportSize={viewportSize}
          trackBottomPx={trackBottomPx}
          trackStackRef={trackStackRef}
          touchUi={drive.touchUi}
          touchPressed={drive.touchPressed}
          setTouchPressed={drive.setTouchPressed}
          touchCtrlRef={drive.touchCtrlRef}
          analogSteer={drive.analogSteer}
          setAnalogSteer={drive.setAnalogSteer}
          sliderPtrIdRef={drive.sliderPtrIdRef}
          activeTrack={drive.activeTrack}
          trackRecords={drive.trackRecords}
          jumpToTrack={drive.jumpToTrack}
          trailerId={drive.trailerId}
          selectTrailer={drive.selectTrailer}
          triggerCoupleToggle={drive.triggerCoupleToggle}
          trailerLoadPreset={drive.trailerLoadPreset}
          selectTrailerLoadPreset={drive.selectTrailerLoadPreset}
          gradePct={drive.gradePct}
          selectGrade={drive.selectGrade}
          windId={drive.windId}
          selectWind={drive.selectWind}
          isoRoadClass={drive.isoRoadClass}
          selectIsoRoad={drive.selectIsoRoad}
          treadDepthMm={drive.treadDepthMm}
          selectTreadDepth={drive.selectTreadDepth}
          blowoutWheel={drive.blowoutWheel}
          triggerBlowoutWheel={drive.triggerBlowoutWheel}
          trailerBrakeMode={drive.trailerBrakeMode}
          selectTrailerBrakeMode={drive.selectTrailerBrakeMode}
          escEnabled={drive.escEnabled}
          toggleEsc={drive.toggleEsc}
          dollyLock={drive.dollyLock}
          toggleDollyLock={drive.toggleDollyLock}
          cruiseEnabled={drive.cruiseEnabled}
          cruiseTargetKmh={drive.cruiseTargetKmh}
          toggleCruise={drive.toggleCruise}
          adjustCruiseKmh={drive.adjustCruiseKmh}
          driveMode={drive.driveMode}
          cycleDriveMode={drive.cycleDriveMode}
          crawlerGear={drive.crawlerGear}
          toggleCrawlerGear={drive.toggleCrawlerGear}
          tractionAssist={drive.tractionAssist}
          toggleTractionAssist={drive.toggleTractionAssist}
          trailerAxleLiftMode={drive.trailerAxleLiftMode}
          cycleTrailerAxleLift={drive.cycleTrailerAxleLift}
          tagReverseLock={drive.tagReverseLock}
          toggleTagReverseLock={drive.toggleTagReverseLock}
          driveLabOpen={drive.driveLabOpen}
          setDriveLabOpen={drive.setDriveLabOpen}
          chassisLabModified={props.chassisLabModified}
          renderDriveLab={props.renderDriveLab}
          driveCam={drive.driveCam}
          cycleDriveCam={drive.cycleDriveCam}
          onRecenterDriveCam={() => drive.driveRecenterRef.current?.()}
          onOpenCameraSettings={props.onOpenCameraSettings}
          mirrorMode={drive.mirrorMode}
          cycleMirrorMode={drive.cycleMirrorMode}
          trajMode={drive.trajMode}
          cycleTrajMode={drive.cycleTrajMode}
          vebStage={drive.vebStage}
          cycleVebStage={drive.cycleVebStage}
          mouseSteer={drive.mouseSteer}
          toggleMouseSteer={drive.toggleMouseSteer}
          reverseHoldSteer={drive.reverseHoldSteer}
          toggleReverseHoldSteer={drive.toggleReverseHoldSteer}
          xrayBox={drive.xrayBox}
          toggleXrayBox={drive.toggleXrayBox}
          manualGear={drive.manualGear}
          reverseGearRef={drive.reverseGearRef}
          shiftManualGear={drive.shiftManualGear}
          toggleManualMode={drive.toggleManualMode}
          diffLock={drive.diffLock}
          toggleDiffLock={drive.toggleDiffLock}
          blinkerMode={drive.blinkerMode}
          toggleBlinker={drive.toggleBlinker}
          highBeam={drive.highBeam}
          toggleHighBeam={drive.toggleHighBeam}
          workLights={drive.workLights}
          toggleWorkLights={drive.toggleWorkLights}
          engineHudOpen={drive.engineHudOpen}
          setEngineHudOpen={drive.setEngineHudOpen}
          ptHistory={drive.ptHistory}
          routeHudSnap={drive.routeHudSnap}
          onRouteUnloadStop1={() => {
            drive.routeUnloadPendingRef.current = true;
          }}
          onRouteCycleTraffic={() => {
            drive.routeTrafficCycleRef.current = true;
          }}
          onRouteRestart={() => {
            drive.routeRestartPendingRef.current = true;
          }}
          onDriveEnd={props.onDriveEnd}
          onOpenCareer={props.onOpenCareer}
        />
      )}
      {forkliftHud && (
        <ForkliftHudOverlay
          forkliftHud={forkliftHud}
          touchUi={drive.touchUi}
          flTouchRef={flTouchRef}
          onForkliftMode={props.onForkliftMode}
        />
      )}
      {props.depart && driveHud && (
        <DepartHudOverlay driveHud={driveHud} frontAxleId={vehicle.axles[0]!.id} />
      )}
    </div>
  );
}


