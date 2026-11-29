/**
 * Vilket grafikkort renderar spelet? På bärbara speldatorer med två grafikkort (t.ex. Ryzen 7 5800H med inbyggd
 * Radeon + RTX 3070) kan Windows välja det svagare. Det syns här, och inställningarna visar hur man byter.
 */
export interface GpuInfo {
  renderer: string | null;
  /** Programvarurendering (ingen grafikdrivrutin) */
  software: boolean;
  /** Troligen processorns inbyggda grafik */
  integrated: boolean;
  /** Eget grafikkort (NVIDIA RTX/GTX, AMD Radeon RX, Intel Arc) */
  discrete: boolean;
}

export function classifyGpu(name: string | null): GpuInfo {
  const n = name ?? '';
  const software = /swiftshader|llvmpipe|software|basic render/i.test(n);
  const discrete = /\b(RTX|GTX|Quadro)\b|Radeon\s+(RX|Pro)|\bArc\b|\bApple\s+M\d/i.test(n);
  const integrated = !discrete && !software && /Radeon\(TM\) Graphics|Radeon Graphics|Vega\s*\d|Intel\(R\)\s*(UHD|Iris|HD)|Intel.*Graphics/i.test(n);
  return { renderer: name, software, integrated, discrete };
}

let cached: GpuInfo | null = null;

export function gpuInfo(): GpuInfo {
  if (cached) return cached;
  let name: string | null = null;
  try {
    const c = document.createElement('canvas');
    const gl = (c.getContext('webgl2', { powerPreference: 'high-performance' }) ?? c.getContext('webgl', { powerPreference: 'high-performance' })) as WebGLRenderingContext | null;
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    if (gl && ext) name = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    name = null;
  }
  cached = classifyGpu(name);
  return cached;
}

/** Körs spelet som Windows-appen (Electron)? */
export const isDesktopApp = () => typeof navigator !== 'undefined' && /Electron/i.test(navigator.userAgent);
