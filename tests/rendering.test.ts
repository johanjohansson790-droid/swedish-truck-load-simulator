/**
 * Headless Vitest-tester för renderingslagret (src/rendering/).
 * Verifierar kvalitetsprofiler, tonmappningsisolering (aldrig dubbel ACES), fysisk himmel och texelsnappade skuggor.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { AsphaltMaterial } from '../src/rendering/materials/AsphaltMaterial';
import { ACTIVE_LAMP_EMISSIVE_INTENSITY, MaterialLibrary } from '../src/rendering/materials/MaterialLibrary';
import { BLOOM_CONFIG, PostProcessingPipeline } from '../src/rendering/PostProcessingPipeline';
import type { SimulationSnapshot } from '../src/rendering/SceneController';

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

  it('setWeather anpassar himmel (turbidity/rayleigh), solljus och tätare dimma i regn/snö/is och återställer exakt dagsljus vid clear', () => {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0xc8d6e5, 80, 260);
    const rig = new LightingRig(scene, null, 'high');
    const clearSun = rig.sunLight.intensity;
    const clearTurb = (rig.sky.material.uniforms.turbidity!.value as number);
    expect(rig.weather).toBe('clear');

    rig.setWeather('rain');
    expect(rig.weather).toBe('rain');
    expect(rig.sunLight.intensity).toBeLessThan(clearSun * 0.6);
    expect(rig.sky.material.uniforms.turbidity!.value as number).toBeGreaterThan(clearTurb);
    expect((scene.fog as THREE.Fog).near).toBeLessThan(80);
    expect((scene.fog as THREE.Fog).far).toBeLessThan(260);

    rig.setWeather('snow');
    expect(rig.weather).toBe('snow');
    expect(rig.sunLight.intensity).toBeLessThan(clearSun);
    expect((scene.fog as THREE.Fog).near).toBeLessThan(50);

    rig.setWeather('ice');
    expect(rig.weather).toBe('ice');
    expect(rig.sunLight.intensity).toBeGreaterThan(clearSun * 0.6);

    rig.setWeather('clear');
    expect(rig.weather).toBe('clear');
    expect(rig.sunLight.intensity).toBeCloseTo(clearSun, 5);
    expect(rig.sky.material.uniforms.turbidity!.value as number).toBeCloseTo(NORDIC_DAY_SKY.turbidity, 5);
    expect((scene.fog as THREE.Fog).near).toBe(95);

    rig.dispose();
  });
});

describe('MaterialLibrary – PBR-parametrar, HDR-lyktor (toneMapped: false) & strikt dispose()', () => {
  it('sätter klarlack, Fresnel-hyttglas utan transmission, samt toneMapped: false & emissiveIntensity > 1.0 på aktiva lyktor', () => {
    const dummyBump = new THREE.DataTexture(new Uint8Array(16), 2, 2);
    let bumpDisposed = false;
    dummyBump.addEventListener('dispose', () => {
      bumpDisposed = true;
    });

    const lib = new MaterialLibrary({ tyreBumpMap: dummyBump, ownTyreBumpMap: true });

    // Klarlack (hytt & skåp)
    expect(lib.cabPaint).toBeInstanceOf(THREE.MeshPhysicalMaterial);
    expect(lib.cabPaint.clearcoat).toBeCloseTo(0.9, 5);
    expect(lib.cabPaint.clearcoatRoughness).toBeCloseTo(0.1, 5);
    expect(lib.cabPaint.metalness).toBeCloseTo(0.15, 5);
    expect(lib.cabPaint.roughness).toBeCloseTo(0.32, 5);
    expect(lib.cabPaint.envMapIntensity).toBeCloseTo(1.15, 5);

    // Chassiram, gummi, fälgaluminium
    expect(lib.chassisSteel.color.getHex()).toBe(0x26292e);
    expect(lib.chassisSteel.metalness).toBeCloseTo(0.65, 5);
    expect(lib.tyreRubber.metalness).toBe(0);
    expect(lib.tyreRubber.roughness).toBeCloseTo(0.88, 5);
    expect(lib.brushedAluminum.metalness).toBeCloseTo(0.85, 5);

    // Hyttglas: ingen transmission (>0 förbjudet p.g.a. extra pass & n8ao-artefakter!)
    expect(lib.cabGlass.transmission).toBe(0);
    expect(lib.cabGlass.transparent).toBe(true);
    expect(lib.cabGlass.opacity).toBeCloseTo(0.52, 5);
    expect(lib.cabGlass.envMapIntensity).toBeCloseTo(1.6, 5);

    // Alla lyktor har toneMapped: false och 0.0 i släckt utgångsläge
    for (const lamp of [lib.headlight, lib.positionLight, lib.brakeLight, lib.reverseLight]) {
      expect(lamp.toneMapped).toBe(false);
      expect(lamp.emissiveIntensity).toBe(0);
    }

    // Aktivera ljussignaler → emissiveIntensity = 2.5 (> 1.1 luminanceThreshold för selektiv HDR-bloom!)
    lib.setLightSignals({ headlights: true, positionLights: true, brakeLights: true, reverseLights: true });
    expect(ACTIVE_LAMP_EMISSIVE_INTENSITY).toBeCloseTo(2.5, 5);
    for (const lamp of [lib.headlight, lib.positionLight, lib.brakeLight, lib.reverseLight]) {
      expect(lamp.emissiveIntensity).toBeGreaterThan(1.0);
      expect(lamp.emissiveIntensity).toBeCloseTo(2.5, 5);
    }

    // Släck broms- och backljus igen
    lib.setLightSignals({ brakeLights: false, reverseLights: false });
    expect(lib.brakeLight.emissiveIntensity).toBe(0);
    expect(lib.reverseLight.emissiveIntensity).toBe(0);

    // Körriktningsvisare (amber toneMapped: false) och blankis (transmission === 0)
    expect(lib.turnSignalLeft.toneMapped).toBe(false);
    expect(lib.turnSignalRight.toneMapped).toBe(false);
    lib.setLightSignals({ turnLeft: true, turnRight: false });
    expect(lib.turnSignalLeft.emissiveIntensity).toBeCloseTo(2.5, 5);
    expect(lib.turnSignalRight.emissiveIntensity).toBe(0);
    expect(lib.iceSheet.transmission).toBe(0);
    expect(lib.iceSheet.clearcoat).toBeCloseTo(1.0, 5);

    // Termisk glöd på bromsskivor: 0 under 330 °C, selektiv HDR-bloom (> 1,1) vid kraftig överhettning 700 °C
    expect(lib.brakeDisc.toneMapped).toBe(false);
    lib.setBrakeDiscTemperature(180);
    expect(lib.brakeDisc.emissiveIntensity).toBe(0);
    lib.setBrakeDiscTemperature(700);
    expect(lib.brakeDisc.emissiveIntensity).toBeGreaterThan(BLOOM_CONFIG.luminanceThreshold);

    // Släpets bromsskivor styrs oberoende av dragbilens temperatur och har också toneMapped: false
    expect(lib.trailerBrakeDisc.toneMapped).toBe(false);
    lib.setTrailerBrakeDiscTemperature(150);
    expect(lib.trailerBrakeDisc.emissiveIntensity).toBe(0);
    lib.setTrailerBrakeDiscTemperature(680);
    expect(lib.trailerBrakeDisc.emissiveIntensity).toBeGreaterThan(BLOOM_CONFIG.luminanceThreshold);
    expect(lib.brakeDisc.emissiveIntensity).toBeGreaterThan(BLOOM_CONFIG.luminanceThreshold);

    // 6 mm vattenbassäng: blank vattenyta med clearcoat 1,0 och strikt transmission === 0 (inga n8ao-artefakter)
    expect(lib.waterPool.transmission).toBe(0);
    expect(lib.waterPool.clearcoat).toBeCloseTo(1.0, 5);

    // Extra släplykta ska också spåras och frigöras i dispose()
    const trailerBrake = lib.createLampMaterial('brake');
    expect(trailerBrake.toneMapped).toBe(false);
    const totalTracked = lib.materialCount;
    expect(totalTracked).toBeGreaterThanOrEqual(14);

    lib.dispose();
    expect(lib.disposed).toBe(true);
    expect(lib.disposedMaterialCount).toBe(totalTracked);
    expect(bumpDisposed).toBe(true);
  });
});

describe('AsphaltMaterial – färgrymder, anisotropi, anti-tiling shader & dispose()', () => {
  it('sätter SRGB på albedo, NoColorSpace på normal/roughness, anisotropi per profil och injicerar anti-tiling 0.68–0.92', () => {
    const asphalt = new AsphaltMaterial({ quality: 'high', maxRendererAnisotropy: 16, textureSize: 128 });

    expect(asphalt.albedoMap.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(asphalt.normalMap.colorSpace).toBe(THREE.NoColorSpace);
    expect(asphalt.roughnessMap.colorSpace).toBe(THREE.NoColorSpace);

    expect(asphalt.albedoMap.anisotropy).toBe(16);
    expect(asphalt.normalMap.anisotropy).toBe(16);
    expect(asphalt.roughnessMap.anisotropy).toBe(16);

    // Kvalitetsväxling respekterar både profil och hårdvarutak
    asphalt.setQuality('medium', 16);
    expect(asphalt.albedoMap.anisotropy).toBe(8);
    asphalt.setQuality('high', 4);
    expect(asphalt.albedoMap.anisotropy).toBe(4);

    // Verifiera att onBeforeCompile injicerar makrovariationen (0.68–0.92) utan shaderfel
    const fakeShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <worldpos_vertex>\n}',
      fragmentShader: '#include <common>\nvoid main() {\n#include <map_fragment>\n#include <roughnessmap_fragment>\n}',
    };
    asphalt.material.onBeforeCompile(fakeShader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    expect(fakeShader.uniforms.uAsphaltMacro).toBeDefined();
    expect(fakeShader.vertexShader).toContain('vAsphaltWorldXZ');
    expect(fakeShader.fragmentShader).toContain('mix(0.68, 0.92');

    let disposedCount = 0;
    for (const r of [asphalt.albedoMap, asphalt.normalMap, asphalt.roughnessMap, asphalt.material]) {
      r.addEventListener('dispose', () => {
        disposedCount++;
      });
    }
    asphalt.dispose();
    expect(asphalt.disposed).toBe(true);
    expect(disposedCount).toBe(4);
  });

  it('G1 orakel: AsphaltMaterial exponerar wetnessUniform (default 0 → 1) med shader-nyckel stls-pbr-asphalt-v2', () => {
    const asphalt = new AsphaltMaterial({ quality: 'high', maxRendererAnisotropy: 8, textureSize: 128 });
    expect(asphalt.wetnessUniform.value).toBe(0);
    asphalt.wetnessUniform.value = 1.0;
    expect(asphalt.wetnessUniform.value).toBe(1.0);
    expect(asphalt.material.customProgramCacheKey()).toBe('stls-pbr-asphalt-v2');

    const fakeShader = {
      uniforms: {} as Record<string, { value: unknown }>,
      vertexShader: '#include <common>\nvoid main() {\n#include <worldpos_vertex>\n}',
      fragmentShader: '#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n}',
    };
    asphalt.material.onBeforeCompile(fakeShader as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    expect(fakeShader.uniforms.uWetness).toBe(asphalt.wetnessUniform);
    expect(fakeShader.fragmentShader).toContain('uWetness');
    asphalt.dispose();
    expect(asphalt.disposed).toBe(true);
  });
});

describe('PostProcessingPipeline & envägs snapshot-kontrakt', () => {
  it('selektiv HDR-bloom har luminanceThreshold 1.1 (> 1.0 vit lack, < 2.5 aktiv lykta) och konstruerar n8ao + ACES i rätt ordning', () => {
    expect(BLOOM_CONFIG.luminanceThreshold).toBeCloseTo(1.1, 5);
    expect(BLOOM_CONFIG.luminanceThreshold).toBeGreaterThan(1.0);
    expect(ACTIVE_LAMP_EMISSIVE_INTENSITY).toBeGreaterThan(BLOOM_CONFIG.luminanceThreshold);

    // Lättviktig mock av WebGLRenderer så PostProcessingPipeline kan verifieras helt headless i Node utan GPU
    let bufW = 1280;
    let bufH = 720;
    const fakeRenderer = {
      domElement: { width: 1280, height: 720 },
      outputColorSpace: THREE.SRGBColorSpace,
      autoClear: true,
      capabilities: {
        isWebGL2: true,
        maxSamples: 8,
        precision: 'highp',
        logarithmicDepthBuffer: false,
        reversedDepthBuffer: false,
      },
      extensions: { has: () => true, get: () => ({}) },
      getDrawingBufferSize: (v: THREE.Vector2) => v.set(bufW, bufH),
      getSize: (v: THREE.Vector2) => v.set(bufW, bufH),
      setSize: (w: number, h: number) => {
        bufW = w;
        bufH = h;
      },
      getPixelRatio: () => 1,
      getContext: () => ({
        getParameter: () => 0,
        getExtension: () => null,
        getContextAttributes: () => ({ alpha: false }),
      }),
      debug: { checkShaderErrors: false },
    } as unknown as THREE.WebGLRenderer;

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 300);

    const pipeHigh = new PostProcessingPipeline(fakeRenderer, scene, cam, 1280, 720, 'high');
    expect(pipeHigh.composer.passes).toHaveLength(3);
    expect(pipeHigh.composer.passes[0]).toBe(pipeHigh.renderPass);
    expect(pipeHigh.composer.passes[1]).toBe(pipeHigh.aoPass);
    expect(pipeHigh.composer.passes[2]).toBe(pipeHigh.effectPass);
    expect(pipeHigh.aoPass.configuration.aoRadius).toBeCloseTo(1.2, 5);
    expect(pipeHigh.aoPass.configuration.intensity).toBeCloseTo(2.4, 5);
    expect(pipeHigh.aoPass.configuration.halfRes).toBe(false);
    expect(pipeHigh.aoPass.configuration.denoiseSamples).toBe(4);
    expect(pipeHigh.bloomEffect.luminanceMaterial.threshold).toBeCloseTo(1.1, 5);

    pipeHigh.resize(1920, 1080);
    pipeHigh.dispose();
    expect(pipeHigh.disposed).toBe(true);

    const pipeMed = new PostProcessingPipeline(fakeRenderer, scene, cam, 1280, 720, 'medium');
    expect(pipeMed.aoPass.configuration.halfRes).toBe(true);
    expect(pipeMed.aoPass.configuration.denoiseSamples).toBe(2);
    pipeMed.dispose();
    expect(pipeMed.disposed).toBe(true);

    // Verifiera att SimulationSnapshot är strikt skrivskyddad typmässigt och bär ljussignaler
    const snap: SimulationSnapshot = {
      chassisPosition: { x: -12, y: 0, z: 1.5 },
      chassisHeadingRad: 0.12,
      bodyRollRad: -0.02,
      lights: { headlights: true, brakeLights: true, reverseLights: false },
    };
    expect(snap.lights?.brakeLights).toBe(true);
  });
});

describe('Arkitekturisolering – src/physics, src/rendering & SimulationCanvas', () => {
  const collectTsFiles = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collectTsFiles(full));
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full);
    }
    return out;
  };

  it('src/physics har noll three-importer, src/rendering är ramverks-/fysikoberoende och SimulationCanvas saknar useState', () => {
    for (const file of collectTsFiles(join(process.cwd(), 'src', 'physics'))) {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/from\s+['"](three|postprocessing|n8ao)/);
      expect(src).not.toMatch(/rendering\//);
    }

    for (const file of collectTsFiles(join(process.cwd(), 'src', 'rendering'))) {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/from\s+['"]react/);
      expect(src).not.toMatch(/from\s+['"][^'"]*physics\//);
      expect(src).not.toMatch(/from\s+['"][^'"]*vehicles\//);
    }

    const canvasBridge = readFileSync(join(process.cwd(), 'src', 'components', 'SimulationCanvas.tsx'), 'utf8');
    expect(canvasBridge).not.toMatch(/\buseState\b\s*[(<]/);
    expect(canvasBridge).not.toMatch(/import\s*\{[^}]*\buseState\b/);
  });
});



