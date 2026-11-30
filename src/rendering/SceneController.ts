/**
 * Ramverksoberoende Three.js-scenkontroller (envägs dataflöde: fysik-ögonblicksbild → WebGL2-rendering).
 *
 * Binder samman WebGLRenderer, GraphicsConfig, LightingRig, MaterialLibrary, AsphaltMaterial och
 * PostProcessingPipeline, utan några beroenden mot React eller src/physics/.
 */
import * as THREE from 'three';
import {
  configureRendererForProfile,
  getGraphicsProfile,
  resolveGraphicsQuality,
  type ExtendedQuality,
  type GraphicsProfile,
  type GraphicsQuality,
} from './GraphicsConfig';
import { LightingRig, type LightingTimeOfDay } from './LightingRig';
import { AsphaltMaterial } from './materials/AsphaltMaterial';
import { MaterialLibrary, type LightSignalState } from './materials/MaterialLibrary';
import { PostProcessingPipeline } from './PostProcessingPipeline';

export interface WheelPoseSnapshot {
  readonly id: string;
  readonly spinRad: number;
  readonly steerRad?: number;
  readonly liftM?: number;
}

export interface SimulationSnapshot {
  readonly chassisPosition: { readonly x: number; readonly y: number; readonly z: number };
  readonly chassisHeadingRad: number;
  /** Fjädringsrörelse relativt chassiramen */
  readonly bodyHeaveM?: number;
  readonly bodyPitchRad?: number;
  readonly bodyRollRad?: number;
  readonly wheels?: readonly WheelPoseSnapshot[];
  readonly lights?: LightSignalState;
  readonly brakeTemp_C?: number;
  readonly camera?: {
    readonly position: { readonly x: number; readonly y: number; readonly z: number };
    readonly target: { readonly x: number; readonly y: number; readonly z: number };
    readonly fovDeg?: number;
  };
}

export interface RegisteredVehicleRig {
  readonly rig: THREE.Object3D;
  readonly body?: THREE.Object3D;
  readonly wheels?: ReadonlyMap<string, { spinners: readonly THREE.Object3D[]; baseY?: number }>;
}

export class SceneController {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly lightingRig: LightingRig;
  public readonly materials: MaterialLibrary;
  public readonly asphalt: AsphaltMaterial;

  private readonly groundMesh: THREE.Mesh;
  private pipeline: PostProcessingPipeline | null = null;
  private profile: GraphicsProfile;
  private width = 1;
  private height = 1;
  private vehicleRig: RegisteredVehicleRig | null = null;
  private rafId = 0;
  private lastTimeMs = 0;
  private snapshotProvider: (() => SimulationSnapshot | null) | null = null;
  private isDisposed = false;

  constructor(canvas: HTMLCanvasElement, initialQuality: ExtendedQuality = 'high') {
    const q: GraphicsQuality = resolveGraphicsQuality(initialQuality);
    this.profile = getGraphicsProfile(q);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.profile.usePostProcessing,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(q === 'low' ? 1 : Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 2));

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xc8d6e5, 80, 300);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 400);
    this.camera.position.set(-14, 6.5, 16);
    this.camera.lookAt(0, 1.4, 0);

    this.lightingRig = new LightingRig(this.scene, this.renderer, q);
    this.materials = new MaterialLibrary();
    this.asphalt = new AsphaltMaterial({
      quality: q,
      maxRendererAnisotropy: this.renderer.capabilities.getMaxAnisotropy(),
    });

    const groundGeo = new THREE.PlaneGeometry(300, 300);
    this.groundMesh = new THREE.Mesh(groundGeo, this.asphalt.material);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.receiveShadow = true;
    this.scene.add(this.groundMesh);

    this.rebuildPostProcessing();
  }

  get quality(): GraphicsQuality {
    return this.profile.quality;
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  /** Registrera 3D-fordonsriggen vars position, fjädring och hjul uppdateras av sync(). */
  attachVehicleRig(rig: RegisteredVehicleRig | null): void {
    if (this.isDisposed) return;
    if (this.vehicleRig) this.scene.remove(this.vehicleRig.rig);
    this.vehicleRig = rig;
    if (rig) this.scene.add(rig.rig);
  }

  /** Envägs dataflöde: läs en skrivskyddad ögonblicksbild från simuleringen utan att mutera indata. */
  sync(snapshot: SimulationSnapshot): void {
    if (this.isDisposed) return;
    const { chassisPosition: p, chassisHeadingRad } = snapshot;

    if (this.vehicleRig) {
      this.vehicleRig.rig.position.set(p.x, p.y, p.z);
      this.vehicleRig.rig.rotation.y = chassisHeadingRad;
      if (this.vehicleRig.body) {
        this.vehicleRig.body.position.y = snapshot.bodyHeaveM ?? 0;
        // Positiv bodyPitchRad (bromsning/nigning) roterar +Z så nosen (−x) sänks, precis som i Scene3D
        this.vehicleRig.body.rotation.z = +(snapshot.bodyPitchRad ?? 0);
        this.vehicleRig.body.rotation.x = -(snapshot.bodyRollRad ?? 0);
      }
      if (snapshot.wheels && this.vehicleRig.wheels) {
        for (const w of snapshot.wheels) {
          const entry = this.vehicleRig.wheels.get(w.id);
          if (!entry) continue;
          for (const sp of entry.spinners) {
            if (w.steerRad !== undefined) {
              sp.rotation.order = 'YZX';
              sp.rotation.y = w.steerRad;
            }
            sp.rotation.z = w.spinRad;
            if (w.liftM !== undefined) sp.position.y = (entry.baseY ?? 0) + w.liftM;
          }
        }
      }
    }

    if (snapshot.lights) {
      this.materials.setLightSignals(snapshot.lights);
    }
    if (snapshot.brakeTemp_C !== undefined) {
      this.materials.setBrakeDiscTemperature(snapshot.brakeTemp_C);
    }

    if (snapshot.camera) {
      const cp = snapshot.camera.position;
      const ct = snapshot.camera.target;
      this.camera.position.set(cp.x, cp.y, cp.z);
      this.camera.lookAt(ct.x, ct.y, ct.z);
      if (snapshot.camera.fovDeg !== undefined && Math.abs(this.camera.fov - snapshot.camera.fovDeg) > 0.01) {
        this.camera.fov = snapshot.camera.fovDeg;
        this.camera.updateProjectionMatrix();
      }
    }

    this.lightingRig.updateShadowTarget(p.x, p.z, p.y);
  }

  setTimeOfDay(tod: LightingTimeOfDay): void {
    if (this.isDisposed) return;
    this.lightingRig.setTimeOfDay(tod);
  }

  setQuality(nextQuality: ExtendedQuality): void {
    if (this.isDisposed) return;
    const q = resolveGraphicsQuality(nextQuality);
    if (q === this.profile.quality) return;
    this.profile = getGraphicsProfile(q);
    this.renderer.setPixelRatio(q === 'low' ? 1 : Math.min(typeof window !== 'undefined' ? window.devicePixelRatio : 1, 2));
    this.lightingRig.setQuality(q);
    this.asphalt.setQuality(q, this.renderer.capabilities.getMaxAnisotropy());
    this.rebuildPostProcessing();
  }

  private rebuildPostProcessing(): void {
    this.pipeline?.dispose();
    this.pipeline = null;
    if (this.profile.usePostProcessing) {
      this.pipeline = new PostProcessingPipeline(
        this.renderer,
        this.scene,
        this.camera,
        this.width,
        this.height,
        this.profile.quality,
      );
    }
    configureRendererForProfile(this.renderer, this.profile, this.pipeline !== null);
  }

  resize(width: number, height: number): void {
    if (this.isDisposed) return;
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
    this.pipeline?.resize(this.width, this.height);
  }

  render(deltaSeconds = 1 / 60): void {
    if (this.isDisposed) return;
    if (this.pipeline) {
      this.pipeline.render(deltaSeconds);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Starta en 60 Hz renderingsloop helt utanför React. */
  startLoop(provider?: () => SimulationSnapshot | null): void {
    if (this.isDisposed) return;
    if (provider) this.snapshotProvider = provider;
    if (this.rafId) return;
    this.lastTimeMs = typeof performance !== 'undefined' ? performance.now() : 0;
    const step = (nowMs: number) => {
      if (this.isDisposed) return;
      const dt = Math.min(0.1, Math.max(1 / 240, (nowMs - this.lastTimeMs) / 1000));
      this.lastTimeMs = nowMs;
      const snap = this.snapshotProvider?.() ?? null;
      if (snap) this.sync(snap);
      this.render(dt);
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  stopLoop(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.stopLoop();
    this.pipeline?.dispose();
    this.pipeline = null;
    this.scene.remove(this.groundMesh);
    this.groundMesh.geometry.dispose();
    this.asphalt.dispose();
    this.materials.dispose();
    this.lightingRig.dispose();
    this.renderer.dispose();
  }
}
