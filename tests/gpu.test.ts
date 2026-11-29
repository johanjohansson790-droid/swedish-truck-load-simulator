import { describe, expect, it } from 'vitest';
import { classifyGpu } from '../src/ui/three/gpu';

describe('Grafikkort', () => {
  it('känner igen RTX 3070 Laptop som eget kort och Ryzens Radeon som inbyggt', () => {
    expect(classifyGpu('ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Laptop GPU (0x0000249D) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toMatchObject({ discrete: true, integrated: false });
    expect(classifyGpu('ANGLE (AMD, AMD Radeon(TM) Graphics (0x00001638) Direct3D11 vs_5_0 ps_5_0, D3D11)')).toMatchObject({ discrete: false, integrated: true });
    expect(classifyGpu('ANGLE (AMD, AMD Radeon RX 6800M Direct3D11)')).toMatchObject({ discrete: true, integrated: false });
    expect(classifyGpu('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))').software).toBe(true);
    expect(classifyGpu(null)).toMatchObject({ discrete: false, integrated: false, software: false });
  });

  it('klassificerar Apple M-chip som högprestanda och flaggar inte iPadOS Apple GPU som svag inbyggd PC-grafik', () => {
    expect(classifyGpu('Apple M5')).toMatchObject({ discrete: true, integrated: false, software: false });
    expect(classifyGpu('Apple GPU')).toMatchObject({ integrated: false, software: false });
  });
});
