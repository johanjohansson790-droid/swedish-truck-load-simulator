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
  /** Vänster resp. höger körriktningsvisare / varningsblinkers (boolean eller 0..1+) */
  readonly turnLeft?: boolean | number;
  readonly turnRight?: boolean | number;
}

export type LampKind = 'headlight' | 'position' | 'brake' | 'reverse' | 'turn';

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
  public readonly brakeDisc: THREE.MeshStandardMaterial;
  public readonly trailerBrakeDisc: THREE.MeshStandardMaterial;
  public readonly iceSheet: THREE.MeshPhysicalMaterial;
  public readonly waterPool: THREE.MeshPhysicalMaterial;

  public readonly headlight: THREE.MeshStandardMaterial;
  public readonly positionLight: THREE.MeshStandardMaterial;
  public readonly brakeLight: THREE.MeshStandardMaterial;
  public readonly reverseLight: THREE.MeshStandardMaterial;
  public readonly turnSignalLeft: THREE.MeshStandardMaterial;
  public readonly turnSignalRight: THREE.MeshStandardMaterial;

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
    this.turnSignalLeft = this.createLampMaterial('turn');
    this.turnSignalRight = this.createLampMaterial('turn');

    // Ventilerad gjutjärnsbromsskiva (får fysikalisk HDR-glöd över 330 °C vid bromsfading)
    this.brakeDisc = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x6e737b,
        metalness: 0.84,
        roughness: 0.34,
        envMapIntensity: 1.05,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        toneMapped: false,
      }),
    );

    // Separat bromsskivematerial för tillkopplat släp (oberoende bromstemperatur och HDR-glöd)
    this.trailerBrakeDisc = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x6e737b,
        metalness: 0.84,
        roughness: 0.34,
        envMapIntensity: 1.05,
        emissive: 0x000000,
        emissiveIntensity: 0.0,
        toneMapped: false,
      }),
    );

    // Spegelblank blåvit blankis (utan dyr transmission-pass) för Split-μ-provbanan
    this.iceSheet = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0xcbe3f6,
        metalness: 0.08,
        roughness: 0.06,
        clearcoat: 1.0,
        clearcoatRoughness: 0.04,
        reflectivity: 0.92,
        envMapIntensity: 1.75,
        transmission: 0,
      }),
    );

    // Stående regnvatten (6 mm vattenplaningsbassäng – spegelblank PBR-yta utan dyr transmission-pass)
    this.waterPool = this.track(
      new THREE.MeshPhysicalMaterial({
        color: 0x1e3a52,
        metalness: 0.14,
        roughness: 0.04,
        clearcoat: 1.0,
        clearcoatRoughness: 0.03,
        reflectivity: 0.95,
        envMapIntensity: 1.9,
        transparent: true,
        opacity: 0.78,
        transmission: 0,
      }),
    );
  }

  private track<T extends THREE.Material>(mat: T): T {
    this.ownedMaterials.add(mat);
    mat.addEventListener('dispose', () => {
      this.disposedSet.add(mat);
    });
    return mat;
  }

  /** Frigör och avregistrera ett tillfälligt material (t.ex. släplyktor vid släpbyte) utan att läcka referenser. */
  releaseMaterial(mat: THREE.Material): void {
    this.ownedMaterials.delete(mat);
    this.disposedSet.delete(mat);
    mat.dispose();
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
      turn: { color: 0xff9810, emissive: 0xff8400 },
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
    if (signals.turnLeft !== undefined) this.turnSignalLeft.emissiveIntensity = resolveEmissive(signals.turnLeft);
    if (signals.turnRight !== undefined) this.turnSignalRight.emissiveIntensity = resolveEmissive(signals.turnRight);
  }

  private applyDiscGlow(mat: THREE.MeshStandardMaterial, temp_C: number): void {
    if (!(temp_C > 330)) {
      mat.emissiveIntensity = 0.0;
      return;
    }
    const t = Math.min(1, (temp_C - 330) / 430);
    mat.emissive.setRGB(0.62 + 0.38 * t, 0.04 + 0.32 * t * t, 0.01 + 0.05 * t * t);
    mat.emissiveIntensity = Math.pow(t, 1.35) * 2.35;
  }

  /**
   * Uppdatera bromsskivornas termiska svartkroppsglöd utifrån skivtemperatur [°C].
   * Kalla/varma skivor (≤ 330 °C) har 0.0 emissive; vid kraftig överhettning (330–760 °C) skiftar glöden från
   * djupt körsbärsröd till lysande orangeröd med HDR-intensitet > 1.1 som triggar selektiv bloom.
   */
  setBrakeDiscTemperature(temp_C: number): void {
    if (this.isDisposed) return;
    this.applyDiscGlow(this.brakeDisc, temp_C);
  }

  /** Uppdatera släpets bromsskivor oberoende av dragbilens skivtemperatur [°C]. */
  setTrailerBrakeDiscTemperature(temp_C: number): void {
    if (this.isDisposed) return;
    this.applyDiscGlow(this.trailerBrakeDisc, temp_C);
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
