/**
 * Fysisk himmel (Preetham/Rayleigh/Mie), PMREM-miljöbelysning (IBL) och texelsnappade solskuggor.
 *
 *  - Nordiskt dagsljus (BeamNG-stil): turbidity 2.5, rayleigh 1.2, mieCoefficient 0.004, mieDirectionalG 0.82,
 *    solhöjd ~36° (ger tydliga skuggor under axlar, chassiram och skåp).
 *  - PMREMGenerator.fromScene(skyScene, 0.04) bakar in exakt samma himmel och sol i scene.environment utan externa .hdr-filer.
 *  - Svag HemisphereLight(0xdce8f8, 0x3a3d42, 0.35) lyfter skuggsidan under chassit.
 *  - DirectionalLight med 1024/2048-skuggkarta och snäv ortografisk frustum (±28 m) som följer fordonet,
 *    avrundad till skuggkartans ortonormala texel-rutnät (texelSize = frustumWidth / shadowMapSize) för noll "shadow swimming".
 */
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { getGraphicsProfile, type ExtendedQuality, type GraphicsProfile } from './GraphicsConfig';

export type LightingTimeOfDay = 'day' | 'evening' | 'night';
export type LightingWeather = 'clear' | 'rain' | 'snow' | 'ice';

export interface SkyParameters {
  readonly turbidity: number;
  readonly rayleigh: number;
  readonly mieCoefficient: number;
  readonly mieDirectionalG: number;
  /** Solhöjd över horisonten [grader] */
  readonly elevation_deg: number;
  /** Azimutvinkel i XZ-planet [grader] */
  readonly azimuth_deg: number;
}

/** Nordiskt skarpt dagsljus enligt specifikationen (solhöjd 36° ∈ [32°, 42°]). */
export const NORDIC_DAY_SKY: SkyParameters = {
  turbidity: 2.5,
  rayleigh: 1.2,
  mieCoefficient: 0.004,
  mieDirectionalG: 0.82,
  elevation_deg: 36,
  azimuth_deg: 128,
};

interface TodPreset {
  sky: SkyParameters;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  envIntensity: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
}

const TOD_PRESETS: Record<LightingTimeOfDay, TodPreset> = {
  day: {
    sky: NORDIC_DAY_SKY,
    sunColor: 0xfff6eb,
    sunIntensity: 2.6,
    hemiSky: 0xdce8f8,
    hemiGround: 0x3a3d42,
    hemiIntensity: 0.35,
    envIntensity: 1.0,
    fogColor: 0xc8d6e5,
    fogNear: 95,
    fogFar: 295,
  },
  evening: {
    sky: {
      turbidity: 6.5,
      rayleigh: 2.4,
      mieCoefficient: 0.006,
      mieDirectionalG: 0.84,
      elevation_deg: 6,
      azimuth_deg: 112,
    },
    sunColor: 0xffa860,
    sunIntensity: 1.55,
    hemiSky: 0xe8b894,
    hemiGround: 0x2a2629,
    hemiIntensity: 0.28,
    envIntensity: 0.65,
    fogColor: 0x9c8584,
    fogNear: 85,
    fogFar: 265,
  },
  night: {
    sky: {
      turbidity: 2.0,
      rayleigh: 0.6,
      mieCoefficient: 0.003,
      mieDirectionalG: 0.8,
      elevation_deg: -9,
      azimuth_deg: 140,
    },
    sunColor: 0x9fb4ff,
    sunIntensity: 0.24,
    hemiSky: 0x22304a,
    hemiGround: 0x0a0c0f,
    hemiIntensity: 0.14,
    envIntensity: 0.18,
    fogColor: 0x0b1119,
    fogNear: 70,
    fogFar: 225,
  },
};

interface WeatherMod {
  turbidityAdd: number;
  rayleighScale: number;
  mieAdd: number;
  sunScale: number;
  hemiScale: number;
  envScale: number;
  fogNearScale: number;
  fogFarScale: number;
  dayFogHex: number | null;
}

const WEATHER_MODS: Record<LightingWeather, WeatherMod> = {
  clear: {
    turbidityAdd: 0,
    rayleighScale: 1,
    mieAdd: 0,
    sunScale: 1,
    hemiScale: 1,
    envScale: 1,
    fogNearScale: 1,
    fogFarScale: 1,
    dayFogHex: null,
  },
  rain: {
    turbidityAdd: 4.5,
    rayleighScale: 0.52,
    mieAdd: 0.006,
    sunScale: 0.45,
    hemiScale: 1.15,
    envScale: 0.72,
    fogNearScale: 0.55,
    fogFarScale: 0.62,
    dayFogHex: 0x8d9aa8,
  },
  snow: {
    turbidityAdd: 3.2,
    rayleighScale: 0.75,
    mieAdd: 0.005,
    sunScale: 0.62,
    hemiScale: 1.35,
    envScale: 0.88,
    fogNearScale: 0.52,
    fogFarScale: 0.58,
    dayFogHex: 0xcbd5e0,
  },
  ice: {
    turbidityAdd: -0.4,
    rayleighScale: 1.12,
    mieAdd: -0.001,
    sunScale: 0.96,
    hemiScale: 1.08,
    envScale: 1.05,
    fogNearScale: 0.9,
    fogFarScale: 0.92,
    dayFogHex: 0xc6d9eb,
  },
};

/** Enhetsvektor mot solen ur solhöjd [°] och azimut [°]. */
export function sunDirectionFromAngles(elevation_deg: number, azimuth_deg: number): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - elevation_deg);
  const theta = THREE.MathUtils.degToRad(azimuth_deg);
  return new THREE.Vector3().setFromSphericalCoords(1, phi, theta).normalize();
}

/**
 * Avrunda fokuspositionen till solkamerans texel-rutnät i ljusets eget ortonormala koordinatsystem.
 * Eliminerar skuggflimmer ("shadow swimming") när lastbilen rullar genom scenen.
 */
export function snapTargetToShadowTexel(
  focusX: number,
  focusY: number,
  focusZ: number,
  lightDir: THREE.Vector3,
  frustumWidth_m: number,
  shadowMapSize: number,
): { target: THREE.Vector3; texelSize_m: number } {
  const texelSize_m = frustumWidth_m / Math.max(1, shadowMapSize);
  const dir = lightDir.clone().normalize();
  const upRef = Math.abs(dir.y) > 0.98 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const rightAxis = new THREE.Vector3().crossVectors(upRef, dir).normalize();
  const upAxis = new THREE.Vector3().crossVectors(dir, rightAxis).normalize();

  const focus = new THREE.Vector3(focusX, focusY, focusZ);
  const u = Math.round(focus.dot(rightAxis) / texelSize_m) * texelSize_m;
  const v = Math.round(focus.dot(upAxis) / texelSize_m) * texelSize_m;
  const w = focus.dot(dir);

  const target = new THREE.Vector3()
    .addScaledVector(rightAxis, u)
    .addScaledVector(upAxis, v)
    .addScaledVector(dir, w);
  return { target, texelSize_m };
}

export class LightingRig {
  public readonly sky: Sky;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly sunLight: THREE.DirectionalLight;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer | null;
  private profile: GraphicsProfile;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private sunDir: THREE.Vector3;
  private lightDir: THREE.Vector3;
  private focusPoint = new THREE.Vector3(0, 0, 0);
  private currentTod: LightingTimeOfDay = 'day';
  private currentWeather: LightingWeather = 'clear';
  private isDisposed = false;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer | null, quality: ExtendedQuality = 'high') {
    this.scene = scene;
    this.renderer = renderer;
    this.profile = getGraphicsProfile(quality);

    this.sky = new Sky();
    // Större himmelsskala (900 m) så följekameran aldrig klipper ut ur himmelskuben ens längst ut på 300 m-gården
    this.sky.scale.setScalar(900);
    this.scene.add(this.sky);

    this.hemiLight = new THREE.HemisphereLight(0xdce8f8, 0x3a3d42, 0.35);
    this.scene.add(this.hemiLight);

    this.sunDir = sunDirectionFromAngles(NORDIC_DAY_SKY.elevation_deg, NORDIC_DAY_SKY.azimuth_deg);
    this.lightDir = this.sunDir.clone();

    this.sunLight = new THREE.DirectionalLight(0xfff6eb, 2.6);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.bias = -0.0003;
    this.sunLight.shadow.normalBias = 0.025;
    this.applyShadowFrustum();
    this.scene.add(this.sunLight, this.sunLight.target);

    this.applyAtmosphere();
    this.updateShadowTarget(0, 0);
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  get currentProfile(): GraphicsProfile {
    return this.profile;
  }

  get timeOfDay(): LightingTimeOfDay {
    return this.currentTod;
  }

  get weather(): LightingWeather {
    return this.currentWeather;
  }

  private applyShadowFrustum(): void {
    const half = this.profile.shadowFrustumHalfExtent_m;
    const size = this.profile.shadowMapSize;
    this.sunLight.shadow.mapSize.set(size, size);
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
    const cam = this.sunLight.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    cam.near = 1;
    cam.far = 130;
    cam.updateProjectionMatrix();
  }

  setQuality(quality: ExtendedQuality): void {
    if (this.isDisposed) return;
    const next = getGraphicsProfile(quality);
    const sizeChanged = next.shadowMapSize !== this.profile.shadowMapSize;
    this.profile = next;
    if (sizeChanged) {
      this.applyShadowFrustum();
      this.updateShadowTarget(this.focusPoint.x, this.focusPoint.z, this.focusPoint.y);
    }
  }

  /** Uppdatera himmel, sol, fyllnadsljus och PMREM-miljökarta efter dygnstid. */
  setTimeOfDay(tod: LightingTimeOfDay): void {
    if (this.isDisposed || this.currentTod === tod) return;
    this.currentTod = tod;
    this.applyAtmosphere();
  }

  /** Uppdatera väderatmosfär (klar sol, regndis, snödis eller klar vinteris) utan att ändra dygnstid. */
  setWeather(weather: LightingWeather): void {
    if (this.isDisposed) return;
    if (this.currentWeather === weather) return;
    this.currentWeather = weather;
    this.applyAtmosphere();
  }

  private applyAtmosphere(): void {
    const p = TOD_PRESETS[this.currentTod];
    const w = WEATHER_MODS[this.currentWeather];
    const su = this.sky.material.uniforms;
    su.turbidity!.value = Math.max(1.2, p.sky.turbidity + w.turbidityAdd);
    su.rayleigh!.value = Math.max(0.25, p.sky.rayleigh * w.rayleighScale);
    su.mieCoefficient!.value = Math.max(0.001, p.sky.mieCoefficient + w.mieAdd);
    su.mieDirectionalG!.value = p.sky.mieDirectionalG;

    this.sunDir = sunDirectionFromAngles(p.sky.elevation_deg, p.sky.azimuth_deg);
    su.sunPosition!.value.copy(this.sunDir);

    // På natten står månljuset högt så skuggor på gården förblir naturliga
    this.lightDir = this.currentTod === 'night' ? new THREE.Vector3(14, 30, -10).normalize() : this.sunDir.clone();

    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity * w.sunScale;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity * w.hemiScale;
    this.scene.environmentIntensity = p.envIntensity * w.envScale;

    if (this.scene.fog instanceof THREE.Fog) {
      const fogHex = this.currentTod === 'day' && w.dayFogHex !== null ? w.dayFogHex : p.fogColor;
      this.scene.fog.color.setHex(fogHex);
      this.scene.fog.near = p.fogNear * w.fogNearScale;
      this.scene.fog.far = p.fogFar * w.fogFarScale;
    }

    this.bakeSkyEnvironment();
    this.updateShadowTarget(this.focusPoint.x, this.focusPoint.z, this.focusPoint.y);
  }

  /** Baka en temporär Sky-scen till scene.environment via PMREMGenerator.fromScene(skyScene, 0.04). */
  bakeSkyEnvironment(): void {
    if (!this.renderer || this.isDisposed) return;
    if (!this.pmrem) {
      this.pmrem = new THREE.PMREMGenerator(this.renderer);
      this.pmrem.compileCubemapShader();
    }
    const skyScene = new THREE.Scene();
    const envSky = new Sky();
    envSky.scale.setScalar(100);
    const srcU = this.sky.material.uniforms;
    const dstU = envSky.material.uniforms;
    dstU.turbidity!.value = srcU.turbidity!.value;
    dstU.rayleigh!.value = srcU.rayleigh!.value;
    dstU.mieCoefficient!.value = srcU.mieCoefficient!.value;
    dstU.mieDirectionalG!.value = srcU.mieDirectionalG!.value;
    dstU.sunPosition!.value.copy(srcU.sunPosition!.value);
    skyScene.add(envSky);

    const nextRT = this.pmrem.fromScene(skyScene, 0.04);
    this.envRenderTarget?.dispose();
    this.envRenderTarget = nextRT;
    this.scene.environment = nextRT.texture;

    envSky.geometry.dispose();
    envSky.material.dispose();
  }

  /** Flytta solens skuggfrustum med ekipaget, texelsnappat mot skuggkartans rutnät. */
  updateShadowTarget(x: number, z: number, y = 0): void {
    if (this.isDisposed) return;
    this.focusPoint.set(x, y, z);
    const frustumWidth = this.profile.shadowFrustumHalfExtent_m * 2;
    const { target } = snapTargetToShadowTexel(x, y, z, this.lightDir, frustumWidth, this.profile.shadowMapSize);
    this.sunLight.target.position.copy(target);
    this.sunLight.position.copy(target).addScaledVector(this.lightDir, 55);
    this.sunLight.target.updateMatrixWorld();
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.scene.remove(this.sky, this.hemiLight, this.sunLight, this.sunLight.target);
    if (this.scene.environment === this.envRenderTarget?.texture) {
      this.scene.environment = null;
    }
    this.envRenderTarget?.dispose();
    this.envRenderTarget = null;
    this.pmrem?.dispose();
    this.pmrem = null;
    this.sunLight.shadow.map?.dispose();
    this.sunLight.shadow.map = null;
    this.sky.geometry.dispose();
    this.sky.material.dispose();
  }
}
