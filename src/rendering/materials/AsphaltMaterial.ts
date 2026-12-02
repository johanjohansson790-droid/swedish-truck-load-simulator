/**
 * Procedurgenererad PBR-asfalt med albedo-, normal- och roughness-kartor, anisotropisk filtrering
 * och shader-baserad lågfrekvent makrovariation (anti-tiling mellan roughness 0.68 och 0.92).
 *
 * Inga externa bildfiler krävs (fungerar direkt i både enfilsbygge, Electron, PWA och headless Vitest).
 * Färgrymder:
 *  - albedoMap:    THREE.SRGBColorSpace
 *  - normalMap:    THREE.NoColorSpace (linjär tangentrymd)
 *  - roughnessMap: THREE.NoColorSpace (linjär)
 */
import * as THREE from 'three';
import { getGraphicsProfile, type ExtendedQuality } from '../GraphicsConfig';

/** Fristående deterministisk 32-bitars PRNG (noll beroenden mot physics/). */
function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface AsphaltMaterialOptions {
  quality?: ExtendedQuality;
  maxRendererAnisotropy?: number;
  /** Texturupplösning (potens av 2, standard 512) */
  textureSize?: 128 | 256 | 512 | 1024;
  /** Antal repetitioner över gårdsplanen (standard 36 × 36 över 300 m ≈ 8,3 m per grundruta + anti-tiling i shader) */
  repeat?: [number, number];
}

export class AsphaltMaterial {
  public readonly material: THREE.MeshStandardMaterial;
  public readonly albedoMap: THREE.DataTexture;
  public readonly normalMap: THREE.DataTexture;
  public readonly roughnessMap: THREE.DataTexture;
  /** Shader-uniform (1 = torr asfalt med anti-tiling 0.68–0.92, 0 = åsidosatt vid snö/is/våta pölar) */
  public readonly macroStrengthUniform = { value: 1.0 };
  /** Shader-uniform för väta och speglande hjulspårspölar (0 = torr, 1 = regnvåt landsväg/gårdsplan) */
  public readonly wetnessUniform = { value: 0.0 };

  private isDisposed = false;

  constructor(options: AsphaltMaterialOptions = {}) {
    const size = options.textureSize ?? 512;
    const repeat = options.repeat ?? [36, 36];
    const profile = getGraphicsProfile(options.quality ?? 'high');
    const maxAniso = options.maxRendererAnisotropy ?? 16;
    const anisotropy = Math.max(1, Math.min(profile.anisotropy, maxAniso));

    const { albedo, normal, roughness } = AsphaltMaterial.generateMaps(size);
    this.albedoMap = this.configureTexture(albedo, repeat, anisotropy, THREE.SRGBColorSpace);
    this.normalMap = this.configureTexture(normal, repeat, anisotropy, THREE.NoColorSpace);
    this.roughnessMap = this.configureTexture(roughness, repeat, anisotropy, THREE.NoColorSpace);

    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: this.albedoMap,
      normalMap: this.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: this.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      envMapIntensity: 0.65,
    });

    // Anti-tiling + regnvåta hjulspårspölar: injicera lågfrekventa oktaver i världskoordinater
    // som varierar roughness mellan 0.68 och 0.92 på torr väg och ned till 0.14–0.28 vid väta (uWetness).
    const macroUniform = this.macroStrengthUniform;
    const wetnessUniform = this.wetnessUniform;
    this.material.customProgramCacheKey = () => 'stls-pbr-asphalt-v2';
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uAsphaltMacro = macroUniform;
      shader.uniforms.uWetness = wetnessUniform;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec2 vAsphaltWorldXZ;`,
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
vec4 stlsWp = modelMatrix * vec4(transformed, 1.0);
vAsphaltWorldXZ = stlsWp.xz;`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uAsphaltMacro;
uniform float uWetness;
varying vec2 vAsphaltWorldXZ;
float stlsHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float stlsValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = stlsHash21(i);
  float b = stlsHash21(i + vec2(1.0, 0.0));
  float c = stlsHash21(i + vec2(0.0, 1.0));
  float d = stlsHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
float stlsMacro1 = stlsValueNoise(vAsphaltWorldXZ * 0.058);
float stlsMacro2 = stlsValueNoise(vAsphaltWorldXZ * 0.021 + vec2(11.7, 5.3));
float stlsMacroMix = clamp(0.62 * stlsMacro1 + 0.38 * stlsMacro2, 0.0, 1.0);
diffuseColor.rgb *= mix(1.0, mix(0.90, 1.08, stlsMacroMix), uAsphaltMacro);
float stlsPuddle = smoothstep(0.46, 0.72, stlsValueNoise(vAsphaltWorldXZ * 0.085 + vec2(3.1, 7.4)));
diffuseColor.rgb *= mix(1.0, mix(0.68, 0.50, stlsPuddle), uWetness);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
float stlsRoughMacro = mix(0.68, 0.92, stlsMacroMix);
roughnessFactor = mix(roughnessFactor, clamp(roughnessFactor * 0.35 + stlsRoughMacro * 0.65, 0.68, 0.92), uAsphaltMacro);
roughnessFactor = mix(roughnessFactor, mix(0.28, 0.14, stlsPuddle), uWetness);`,
        );
    };
  }

  private configureTexture(
    tex: THREE.DataTexture,
    repeat: [number, number],
    anisotropy: number,
    colorSpace: THREE.ColorSpace,
  ): THREE.DataTexture {
    tex.colorSpace = colorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = anisotropy;
    tex.needsUpdate = true;
    return tex;
  }

  private static generateMaps(size: number): {
    albedo: THREE.DataTexture;
    normal: THREE.DataTexture;
    roughness: THREE.DataTexture;
  } {
    const rnd = seededRandom(20261130);
    const n = size * size;
    const height = new Float32Array(n);
    const albedoData = new Uint8Array(n * 4);
    const normalData = new Uint8Array(n * 4);
    const roughData = new Uint8Array(n * 4);

    // 1. Bygg kornigt granit-/bitumenhöjdfält + sRGB-albedo och bas-roughness
    for (let i = 0; i < n; i++) {
      const fine = rnd();
      const stone = rnd() > 0.84 ? 0.35 + rnd() * 0.65 : 0;
      const pore = rnd() < 0.1 ? -0.45 : 0;
      const h = Math.max(0, Math.min(1, 0.45 + (fine - 0.5) * 0.36 + stone * 0.42 + pore));
      height[i] = h;

      // Albedo: mörk skandinavisk granit-asfalt med ljusa fältspats-/kvartskorn
      const base = 44 + (fine - 0.5) * 14 + stone * 34 + pore * 16;
      const r = Math.max(20, Math.min(120, Math.round(base * 0.98)));
      const g = Math.max(22, Math.min(122, Math.round(base * 1.0)));
      const b = Math.max(24, Math.min(128, Math.round(base * 1.05)));
      albedoData[i * 4] = r;
      albedoData[i * 4 + 1] = g;
      albedoData[i * 4 + 2] = b;
      albedoData[i * 4 + 3] = 255;

      // Roughness: polerade stentoppar har lägre roughness (~0.70), bitumenporer högre (~0.94)
      const rgh = Math.max(0.68, Math.min(0.95, 0.89 - stone * 0.17 - pore * 0.12 + (fine - 0.5) * 0.06));
      const rByte = Math.round(rgh * 255);
      roughData[i * 4] = rByte;
      roughData[i * 4 + 1] = rByte;
      roughData[i * 4 + 2] = rByte;
      roughData[i * 4 + 3] = 255;
    }

    // 2. Beräkna sömlös normalMap via Sobel-liknande centraldifferens (wrapS/wrapT)
    const mask = size - 1;
    const strength = 2.1;
    for (let y = 0; y < size; y++) {
      const ym = ((y - 1) & mask) * size;
      const yc = y * size;
      const yp = ((y + 1) & mask) * size;
      for (let x = 0; x < size; x++) {
        const xm = (x - 1) & mask;
        const xp = (x + 1) & mask;
        const dx = (height[yc + xp]! - height[yc + xm]!) * strength;
        const dy = (height[yp + x]! - height[ym + x]!) * strength;
        const invLen = 1 / Math.hypot(dx, dy, 1);
        const nx = -dx * invLen;
        const ny = -dy * invLen;
        const nz = invLen;
        const idx = (yc + x) * 4;
        normalData[idx] = Math.round((nx * 0.5 + 0.5) * 255);
        normalData[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
        normalData[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
        normalData[idx + 3] = 255;
      }
    }

    return {
      albedo: new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat),
      normal: new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat),
      roughness: new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat),
    };
  }

  /** Uppdatera anisotropi på alla tre PBR-kartor när grafikprofilen ändras. */
  setQuality(quality: ExtendedQuality, maxRendererAnisotropy = 16): void {
    if (this.isDisposed) return;
    const target = Math.max(1, Math.min(getGraphicsProfile(quality).anisotropy, maxRendererAnisotropy));
    for (const tex of [this.albedoMap, this.normalMap, this.roughnessMap]) {
      if (tex.anisotropy !== target) {
        tex.anisotropy = target;
        tex.needsUpdate = true;
      }
    }
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.albedoMap.dispose();
    this.normalMap.dispose();
    this.roughnessMap.dispose();
    this.material.dispose();
  }
}
