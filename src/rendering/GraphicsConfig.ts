/**
 * Kvalitetsprofiler och färgrymds-/tonmappningsregler för renderingslagret.
 *
 * Helt frikopplad från fysikmotorn och React: styr huruvida efterbehandling (postprocessing + n8ao + HDR-bloom)
 * är aktiv, kantutjämning (MSAA), skuggkartans upplösning, asfaltens anisotropi samt var ACES Filmic appliceras
 * så att dubbel tone mapping aldrig kan uppstå.
 */
import * as THREE from 'three';

export type GraphicsQuality = 'low' | 'medium' | 'high';

/** Bakåtkompatibel union för UI-val som även har 'ultra' */
export type ExtendedQuality = GraphicsQuality | 'ultra';

export interface GraphicsProfile {
  readonly quality: GraphicsQuality;
  /** true = kör pmndrs EffectComposer (n8ao + selektiv bloom + ACES i EffectPass); false = direkt renderer.render */
  readonly usePostProcessing: boolean;
  /** Hårdvaru-MSAA på WebGL2 HalfFloat-kompositorn (0 på medium, 4 på high) */
  readonly multisampling: number;
  readonly ao: {
    readonly enabled: boolean;
    readonly halfRes: boolean;
    readonly denoiseSamples: number;
    readonly aoRadius: number;
    readonly distanceFalloff: number;
    readonly intensity: number;
  };
  readonly shadowMapSize: 1024 | 2048 | 4096;
  /** Halva bredden [m] för solens ortografiska skuggfrustum (±28 m runt ekipaget) */
  readonly shadowFrustumHalfExtent_m: number;
  /** Önskad anisotropisk filtrering på markkartor */
  readonly anisotropy: 4 | 8 | 16;
  /**
   * Tone mapping på själva WebGLRenderer när denna profil är aktiv i fullt läge:
   *  - THREE.NoToneMapping när usePostProcessing === true (eftersom ACES körs sist i EffectPass!)
   *  - THREE.ACESFilmicToneMapping när usePostProcessing === false ('low')
   */
  readonly rendererToneMapping: THREE.ToneMapping;
  readonly toneMappingExposure: number;
}

export const GRAPHICS_PROFILES: Readonly<Record<GraphicsQuality, GraphicsProfile>> = {
  low: {
    quality: 'low',
    usePostProcessing: false,
    multisampling: 0,
    ao: {
      enabled: false,
      halfRes: true,
      denoiseSamples: 2,
      aoRadius: 1.2,
      distanceFalloff: 1.0,
      intensity: 2.4,
    },
    shadowMapSize: 1024,
    shadowFrustumHalfExtent_m: 28,
    anisotropy: 4,
    rendererToneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1.0,
  },
  medium: {
    quality: 'medium',
    usePostProcessing: true,
    multisampling: 0,
    ao: {
      enabled: true,
      halfRes: true,
      denoiseSamples: 2,
      aoRadius: 1.2,
      distanceFalloff: 1.0,
      intensity: 2.4,
    },
    shadowMapSize: 2048,
    shadowFrustumHalfExtent_m: 28,
    anisotropy: 8,
    rendererToneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1.0,
  },
  high: {
    quality: 'high',
    usePostProcessing: true,
    multisampling: 4,
    ao: {
      enabled: true,
      halfRes: false,
      denoiseSamples: 4,
      aoRadius: 1.2,
      distanceFalloff: 1.0,
      intensity: 2.4,
    },
    shadowMapSize: 2048,
    shadowFrustumHalfExtent_m: 28,
    anisotropy: 16,
    rendererToneMapping: THREE.NoToneMapping,
    toneMappingExposure: 1.0,
  },
};

/** Mappa ev. UI-kvalitet ('ultra' mappas till 'high'-profilen) till en strikt GraphicsQuality. */
export function resolveGraphicsQuality(q: ExtendedQuality | undefined): GraphicsQuality {
  if (q === 'low' || q === 'medium') return q;
  return 'high';
}

export function getGraphicsProfile(q: ExtendedQuality): GraphicsProfile {
  return GRAPHICS_PROFILES[resolveGraphicsQuality(q)];
}

export interface RendererColorTarget {
  outputColorSpace: string;
  shadowMap: { enabled: boolean; type: THREE.ShadowMapType };
  toneMapping: THREE.ToneMapping;
  toneMappingExposure: number;
}

/**
 * Konfigurera färgrymd, skuggtyp och tone mapping på en WebGLRenderer.
 * Garanti: om postProcessingActive && profile.usePostProcessing är sant sätts ALLTID THREE.NoToneMapping
 * på WebGLRenderer så att ACES Filmic aldrig körs dubbelt.
 */
export function configureRendererForProfile(
  renderer: RendererColorTarget,
  profile: GraphicsProfile,
  postProcessingActive: boolean = profile.usePostProcessing,
): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const runInComposer = postProcessingActive && profile.usePostProcessing;
  renderer.toneMapping = runInComposer ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = profile.toneMappingExposure;
}
