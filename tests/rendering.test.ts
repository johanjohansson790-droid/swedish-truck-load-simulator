/**
 * Headless Vitest-tester för renderingslagret (src/rendering/).
 * Verifierar kvalitetsprofiler, tonmappningsisolering (aldrig dubbel ACES), fysisk himmel och texelsnappade skuggor.
 */
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  configureRendererForProfile,
   getGraphicsProfile,
  GRAPHICS_PROFILES,
  type GraphicsQuality,
} from '../src/rendering/GraphicsConfig';
import {
  LightingRig,
  NORDIC_DAY_SKY,
  snapTargetToShadowTexel,
  sunDirectionFromAngles,
} from '../src/rendering/LightingRig';

describe('GraphicsConfig – kvalitetsprofiler & tonmappningsgaranti', () => {
  it('aktiverar aldrig dubbel tone mapping samtidigt som PostProcessingPipeline är påslagen', () => {
    for (const q of ['low', 'medium', 'high'] as GraphicsQuality[]) {
      const p = GRAPHICS_PROFILES[q];
      const mockRenderer = {
        outputColorSpace: THREE.LinearSRGBColorSpace as THREE.ColorSpace,
        shadowMap: { enabled: false, type: THREE.BasicShadowMap as THREE.ShadowMapType },
        toneMapping: THREE.LinearToneMapping as THREE.ToneMapping,
        toneMappingExposure: 0.5,
      };
      configureRendererForProfile(mockRenderer, p, p.usePostProcessing);
      expect(mockRenderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
      expect(mockRenderer.shadowMap.enabled).toBe(true);
      expect(mockRenderer.shadowMap.type).toBe(THREE.PCFSoftShadowMap);
      expect(mockRenderer.toneMappingExposure).toBe(1.0);

      if (p.usePostProcessing) {
        // ACES körs i EffectPass → WebGLRenderer MÅSTE ha NoToneMapping!
        expect(p.rendererToneMapping).toBe(THREE.NoToneMapping);
        expect(mockRenderer.toneMapping).toBe(THREE.NoToneMapping);
      } else {
        // Utan kompositor ('low') körs ACES direkt på WebGLRenderer
        expect(p.rendererToneMapping).toBe(THREE.ACESFilmicToneMapping);
        expect(mockRenderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
      }
    }
  });

  it('matchar specifikationens skuggkarta, MSAA, n8ao och anisotropi per profil', () => {
    expect(getGraphicsProfile('low')).toMatchObject({
      usePostProcessing: false,
      multisampling: 0,
      shadowMapSize: 1024,
      anisotropy: 4,
    });
    expect(getGraphicsProfile('medium')).toMatchObject({
      usePostProcessing: true,
      multisampling: 0,
      shadowMapSize: 2048,
      anisotropy: 8,
      ao: { enabled: true, halfRes: true, denoiseSamples: 2 },
    });
    expect(getGraphicsProfile('high')).toMatchObject({
      usePostProcessing: true,
      multisampling: 4,
      shadowMapSize: 2048,
      anisotropy: 16,
      ao: { enabled: true, halfRes: false, denoiseSamples: 4 },
    });
    // 'ultra' i befintligt UI mappas säkert till 'high'
    expect(getGraphicsProfile('ultra').quality).toBe('high');
  });
});

describe('LightingRig – fysisk nordisk himmel, skuggparametrar & texel-snapping', () => {
  it('sätter nordiskt dagsljus (turbidity 2.5, rayleigh 1.2, solhöjd 32°–42°), HemisphereLight och skuggbias', () => {
    expect(NORDIC_DAY_SKY.turbidity).toBe(2.5);
    expect(NORDIC_DAY_SKY.rayleigh).toBe(1.2);
    expect(NORDIC_DAY_SKY.mieCoefficient).toBe(0.004);
    expect(NORDIC_DAY_SKY.mieDirectionalG).toBe(0.82);
    expect(NORDIC_DAY_SKY.elevation_deg).toBeGreaterThanOrEqual(32);
    expect(NORDIC_DAY_SKY.elevation_deg).toBeLessThanOrEqual(42);

    const scene = new THREE.Scene();
    const rig = new LightingRig(scene, null, 'high');

    expect(rig.hemiLight.intensity).toBeCloseTo(0.35, 5);
    expect(rig.hemiLight.color.getHex()).toBe(0xdce8f8);
    expect(rig.hemiLight.groundColor.getHex()).toBe(0x3a3d42);
    expect(rig.sunLight.shadow.bias).toBeCloseTo(-0.0003, 6);
    expect(rig.sunLight.shadow.normalBias).toBeCloseTo(0.025, 6);
    expect(rig.sunLight.shadow.mapSize.x).toBe(2048);
    expect(rig.sunLight.shadow.camera.right - rig.sunLight.shadow.camera.left).toBe(56);

    rig.setQuality('low');
    expect(rig.sunLight.shadow.mapSize.x).toBe(1024);

    rig.dispose();
    expect(rig.disposed).toBe(true);
    expect(scene.children).not.toContain(rig.sky);
    expect(scene.children).not.toContain(rig.sunLight);
  });

  it('texel-snapping låser skuggkameran mot exakt texel-rutnät (eliminerar sub-texel shadow swimming)', () => {
    const dir = sunDirectionFromAngles(36, 128);
    const frustumW = 56; // ±28 m
    const mapSize = 2048;
    const texel = frustumW / mapSize; // 0,02734375 m

    // En mikroförflyttning (2 mm << 27,3 mm texel) kring en punkt mitt i en texel ska ge exakt samma snappade mål!
    const a = snapTargetToShadowTexel(10.0, 0, -4.0, dir, frustumW, mapSize);
    expect(a.texelSize_m).toBeCloseTo(texel, 8);
    // Flytta 1 mm längs skuggkamerans plan (vinkelrätt mot dir)
    const perp = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const nudged = a.target.clone().addScaledVector(perp, texel * 0.2);
    const b = snapTargetToShadowTexel(nudged.x, nudged.y, nudged.z, dir, frustumW, mapSize);
    expect(b.target.distanceTo(a.target)).toBeLessThan(1e-9);
  });
});
