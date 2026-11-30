/**
 * Delat PBR-materialbibliotek för lastbil, skåp, chassi, hjul, glas och HDR-belysning.
 *
 * Bygger på fysikaliskt rimlig materialkontrast (BeamNG-stil):
 *  - Blank klarlack (MeshPhysicalMaterial clearcoat 0.9) över mjuk baslack på hytt och skåp.
 *  - Halvmatt blästrat chassistål, matt däckgummi och borstad aluminium på fälgar/tankar.
 *  - Halvtransparent Fresnel-hyttglas UTAN transmission (> 0 undviks för hög FPS och noll djupbuffertartefakter i n8ao).
 *  - Strålkastare, positionsljus, bromsljus och backljus med toneMapped: false och emissiveIntensity = 2.5 (tänd) / 0.0 (släckt)
 *    så att enbart tända lyktor överstiger luminanceThreshold (1.1) i den selektiva HDR-bloompassen.
 */
import * as THREE from 'three';

export const ACTIVE_LAMP_EMISSIVE_INTENSITY = 2.5;

export interface LightSignalState {
  /** Halvljus / strålkastare (boolean eller 0..1+) */
  readonly headlights?: boolean | number;
  /** Positions- och sidomarkeringsljus (boolean eller 0..1+) */
  readonly positionLights?: boolean | number;
  /** Bromsljus (boolean eller 0..1+; bakljus i normalläge kan t.ex. ligga på 0.14 → 0.35, broms = true → 2.5) */
  readonly brakeLights?: boolean | number;
  /** Vita backljus (boolean eller 0..1+) */
  readonly reverseLights?: boolean | number;
}

export type LampKind = 'headlight' | 'position' | 'brake' | 'reverse';

function resolveEmissive(signal: boolean | number | undefined): number {
  if (signal === undefined || signal === false) return 0.0;
  if (signal === true) return ACTIVE_LAMP_EMISSIVE_INTENSITY;
  return Math.max(0, signal) * ACTIVE_LAMP_EMISSIVE_INTENSITY;
}

export class MaterialLibrary {
  public readonly cabPaint: THREE.MeshPhysicalMaterial;
  public readonly boxPaint: THREE.MeshPhysicalMaterial;
  public readonly chassisSteel: THREE.MeshStandardMaterial;
  public readonly darkTrim: THREE.MeshStandardMaterial;
  public readonly tyreRubber: THREE.MeshStandardMaterial;
  public readonly brushedAluminum: THREE.MeshStandardMaterial;
  public readonly cabGlass: THREE.MeshPhysicalMaterial;

  public readonly headlight: THREE.MeshStandardMaterial;
  public readonly positionLight: THREE.MeshStandardMaterial;
  public readonly brakeLight: THREE.MeshStandardMaterial;
  public readonly reverseLight: THREE.MeshStandardMaterial;

  private readonly ownedMaterials = new Set<THREE.Material>();
  private readonly ownedTextures = new Set<THREE.Texture>();
  private readonly disposedSet = new Set<THREE.Material>();
  private isDisposed = false;

  constructor(options?: { tyreBumpMap?: THREE.Texture | null; ownTyreBumpMap?: boolean }) {
    this.cabPaint = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0xeaeef2,
        metalness: 0.15,
        roughness: 0.32,
        clearcoat: 0.9,
        clearcoatRoughness: 0.1,
        envMapIntensity: 1.15,
      }),
    );

    this.boxPaint = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0xf3f4f1,
        metalness: 0.15,
        roughness: 0.32,
        clearcoat: 0.9,
        clearcoatRoughness: 0.1,
        envMapIntensity: 1.15,
      }),
    );

    this.chassisSteel = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x26292e,
        metalness: 0.65,
        roughness: 0.55,
        envMapIntensity: 0.9,
      }),
    );

    this.darkTrim = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x1b1f24,
        metalness: 0.25,
        roughness: 0.62,
        envMapIntensity: 0.75,
      }),
    );

    this.tyreRubber = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x1a1a1d,
        metalness: 0.0,
        roughness: 0.88,
        envMapIntensity: 0.4,
        ...(options?.tyreBumpMap ? { bumpMap: options.tyreBumpMap, bumpScale: 0.015 } : {}),
      }),
    );
    if (options?.tyreBumpMap && options.ownTyreBumpMap) {
      this.ownedTextures.add(options.tyreBumpMap);
    }

    this.brushedAluminum = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xc9cdd2,
        metalness: 0.85,
        roughness: 0.28,
        envMapIntensity: 1.2,
      }),
    );

    // Fresnel-hyttglas utan dyr transmission-pass (transmission === 0)
    this.cabGlass = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0x101820,
        roughness: 0.05,
        metalness: 0.1,
        transparent: true,
        opacity: 0.52,
        reflectivity: 0.95,
        envMapIntensity: 1.6,
        transmission: 0,
      }),
    );

    this.headlight = this.createLampMaterial('headlight');
    this.positionLight = this.createLampMaterial('position');
    this.brakeLight = this.createLampMaterial('brake');
    this.reverseLight = this.createLampMaterial('reverse');
  }

  private track<T extends THREE.Material>(mat: T): T {
    this.ownedMaterials.add(mat);
    mat.addEventListener('dispose', () => {
      this.disposedSet.add(mat);
    });
    return mat;
  }

  /**
   * Skapa en HDR-lykta (toneMapped: false) – t.ex. separat broms-/backljus för tillkopplat släp – som registreras
   * i biblioteket och frigörs automatiskt vid dispose().
   */
  createLampMaterial(kind: LampKind): THREE.MeshStandardMaterial {
    const palette: Record<LampKind, { color: number; emissive: number }> = {
      headlight: { color: 0xfff6dc, emissive: 0xfff2cc },
      position: { color: 0xffa020, emissive: 0xff8c12 },
      brake: { color: 0xb81414, emissive: 0xff1e18 },
      reverse: { color: 0xf5f7fa, emissive: 0xffffff },
    };
    const p = palette[kind];
    const mat = new THREE.MeshStandardMaterial({
      color: p.color,
      emissive: p.emissive,
      emissiveIntensity: 0.0,
      roughness: 0.28,
      metalness: 0.1,
      toneMapped: false,
    });
    return this.track(mat);
  }

  /** Uppdatera lyktornas HDR-emissive utifrån simuleringens ljussignaler (2.5 vid tänd, 0.0 vid släckt). */
  setLightSignals(signals: LightSignalState): void {
    if (this.isDisposed) return;
    if (signals.headlights !== undefined) this.headlight.emissiveIntensity = resolveEmissive(signals.headlights);
    if (signals.positionLights !== undefined) this.positionLight.emissiveIntensity = resolveEmissive(signals.positionLights);
    if (signals.brakeLights !== undefined) this.brakeLight.emissiveIntensity = resolveEmissive(signals.brakeLights);
    if (signals.reverseLights !== undefined) this.reverseLight.emissiveIntensity = resolveEmissive(signals.reverseLights);
  }

  get materialCount(): number {
    return this.ownedMaterials.size;
  }

  get disposedMaterialCount(): number {
    return this.disposedSet.size;
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    for (const tex of this.ownedTextures) {
      tex.dispose();
    }
    this.ownedTextures.clear();
    for (const mat of this.ownedMaterials) {
      mat.dispose();
    }
    this.ownedMaterials.clear();
  }
}
