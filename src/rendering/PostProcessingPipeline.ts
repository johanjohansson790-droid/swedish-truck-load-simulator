/**
 * Efterbehandlingskedja baserad på pmndrs `postprocessing` och `n8ao`.
 *
 * Pass-ordning (kritisk för linjär HDR-korrekthet):
 *  1. RenderPass(scene, camera)              → linjär HalfFloat HDR-buffert (med WebGL2-MSAA på 'high')
 *  2. N8AOPostPass(scene, camera, w, h)      → skärmrymds-AO skalad för 1 enhet = 1 meter (innan tone mapping!)
 *  3. EffectPass(camera, bloom, toneMapping) → selektiv HDR-bloom (luminanceThreshold 1.1) + ACES Filmic i ett gemensamt shader-pass
 */
import * as THREE from 'three';
import {
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  ToneMappingEffect,
  ToneMappingMode,
} from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { getGraphicsProfile, type GraphicsQuality } from './GraphicsConfig';

export const BLOOM_CONFIG = {
  mipmapBlur: true,
  luminanceThreshold: 1.1,
  luminanceSmoothing: 0.15,
  intensity: 0.55,
} as const;

interface N8AOInternalResources {
  writeTargetInternal?: { dispose?: () => void };
  readTargetInternal?: { dispose?: () => void };
  outputTargetInternal?: { dispose?: () => void };
  accumulationRenderTarget?: { dispose?: () => void };
  depthDownsampleTarget?: { dispose?: () => void };
  transparencyRenderTargetDWFalse?: { dispose?: () => void };
  transparencyRenderTargetDWTrue?: { dispose?: () => void };
  depthMipAtlas?: { dispose?: () => void };
  bluenoise?: { dispose?: () => void };
  copyQuad?: { dispose?: () => void; material?: { dispose?: () => void } };
  accumulationQuad?: { dispose?: () => void; material?: { dispose?: () => void } };
  effectShaderQuad?: { dispose?: () => void; material?: { dispose?: () => void } };
  poissonBlurQuad?: { dispose?: () => void };
  effectCompositerQuad?: { dispose?: () => void };
  depthDownsampleQuad?: { dispose?: () => void; material?: { dispose?: () => void } };
  standardDenoiseMaterial?: { dispose?: () => void };
  neuralDenoiseMaterial?: { dispose?: () => void } | null;
  standardCompositerMaterial?: { dispose?: () => void };
  neuralCompositerMaterial?: { dispose?: () => void } | null;
}

export class PostProcessingPipeline {
  public readonly composer: EffectComposer;
  public readonly renderPass: RenderPass;
  public readonly aoPass: N8AOPostPass;
  public readonly bloomEffect: BloomEffect;
  public readonly toneMappingEffect: ToneMappingEffect;
  public readonly effectPass: EffectPass;

  private isDisposed = false;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    width: number,
    height: number,
    quality: GraphicsQuality,
  ) {
    const profile = getGraphicsProfile(quality);
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));

    this.composer = new EffectComposer(renderer, {
      frameBufferType: THREE.HalfFloatType,
      multisampling: profile.multisampling,
    });

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    // Skalat för 1 enhet = 1 meter (axelavstånd, chassihöjd, däckkontakt)
    this.aoPass = new N8AOPostPass(scene, camera, safeW, safeH);
    this.aoPass.configuration.aoRadius = profile.ao.aoRadius;
    this.aoPass.configuration.distanceFalloff = profile.ao.distanceFalloff;
    this.aoPass.configuration.intensity = profile.ao.intensity;
    this.aoPass.configuration.halfRes = profile.ao.halfRes;
    this.aoPass.configuration.denoiseSamples = profile.ao.denoiseSamples;
    // Transparensmedveten pass avstängd för att inte rendera om glaset i extra pass (se prestandanotis i spec)
    this.aoPass.configuration.transparencyAware = false;
    this.composer.addPass(this.aoPass);

    this.bloomEffect = new BloomEffect({
      mipmapBlur: BLOOM_CONFIG.mipmapBlur,
      luminanceThreshold: BLOOM_CONFIG.luminanceThreshold,
      luminanceSmoothing: BLOOM_CONFIG.luminanceSmoothing,
      intensity: BLOOM_CONFIG.intensity,
    });

    this.toneMappingEffect = new ToneMappingEffect({
      mode: ToneMappingMode.ACES_FILMIC,
    });

    this.effectPass = new EffectPass(camera, this.bloomEffect, this.toneMappingEffect);
    this.composer.addPass(this.effectPass);
  }

  get disposed(): boolean {
    return this.isDisposed;
  }

  resize(width: number, height: number): void {
    if (this.isDisposed) return;
    const safeW = Math.max(1, Math.floor(width));
    const safeH = Math.max(1, Math.floor(height));
    this.composer.setSize(safeW, safeH, false);
  }

  render(deltaSeconds: number): void {
    if (this.isDisposed) return;
    this.composer.render(deltaSeconds);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;

    // N8AOPostPass ärver Pass.dispose() utan att frigöra sina egna interna renderTargets & material –
    // rensa samtliga uttryckligen så att Electron/HMR och kvalitetsbyten aldrig läcker GPU-minne.
    const internal = this.aoPass as unknown as N8AOInternalResources;
    internal.writeTargetInternal?.dispose?.();
    internal.readTargetInternal?.dispose?.();
    internal.outputTargetInternal?.dispose?.();
    internal.accumulationRenderTarget?.dispose?.();
    internal.depthDownsampleTarget?.dispose?.();
    internal.transparencyRenderTargetDWFalse?.dispose?.();
    internal.transparencyRenderTargetDWTrue?.dispose?.();
    internal.depthMipAtlas?.dispose?.();
    internal.bluenoise?.dispose?.();
    internal.copyQuad?.material?.dispose?.();
    internal.copyQuad?.dispose?.();
    internal.accumulationQuad?.material?.dispose?.();
    internal.accumulationQuad?.dispose?.();
    internal.effectShaderQuad?.material?.dispose?.();
    internal.effectShaderQuad?.dispose?.();
    internal.depthDownsampleQuad?.material?.dispose?.();
    internal.depthDownsampleQuad?.dispose?.();
    internal.poissonBlurQuad?.dispose?.();
    internal.effectCompositerQuad?.dispose?.();
    internal.standardDenoiseMaterial?.dispose?.();
    internal.neuralDenoiseMaterial?.dispose?.();
    internal.standardCompositerMaterial?.dispose?.();
    internal.neuralCompositerMaterial?.dispose?.();

    this.bloomEffect.dispose();
    this.toneMappingEffect.dispose();
    this.effectPass.dispose();
    this.renderPass.dispose();
    this.composer.dispose();
  }
}
