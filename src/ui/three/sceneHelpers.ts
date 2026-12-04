import * as THREE from 'three';
import type { Cache } from './models';
import { OVERLAY } from './sceneTypes';

export const fmtKg = (kg: number) => `${Math.round(kg).toLocaleString('sv-SE')} kg`;

export function labelCanvas(
  lines: { text: string; color: string; size: number; weight?: number }[],
  border: string,
  w = 512,
  h = 256,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(11,15,20,0.9)';
  g.strokeStyle = border;
  g.lineWidth = 12;
  const r = 40;
  g.beginPath();
  g.moveTo(r + 6, 6);
  g.arcTo(w - 6, 6, w - 6, h - 6, r);
  g.arcTo(w - 6, h - 6, 6, h - 6, r);
  g.arcTo(6, h - 6, 6, 6, r);
  g.arcTo(6, 6, w - 6, 6, r);
  g.closePath();
  g.fill();
  g.stroke();
  g.textAlign = 'center';
  const total = lines.reduce((a, l) => a + l.size, 0) + 12 * (lines.length - 1);
  let y = (h - total) / 2;
  for (const l of lines) {
    y += l.size * 0.86;
    g.font = `${l.weight ?? 600} ${l.size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    g.fillStyle = l.color;
    g.fillText(l.text, w / 2, y, w - 40);
    y += l.size * 0.14 + 12;
  }
  return c;
}

const spriteLruMap = new WeakMap<Cache, Map<string, THREE.SpriteMaterial>>();
const MAX_SPRITE_CACHE = 96;

export function spriteFrom(
  cache: Cache,
  key: string,
  make: () => HTMLCanvasElement,
  depthTest = false,
): THREE.Sprite {
  let lru = spriteLruMap.get(cache);
  if (!lru) {
    lru = new Map();
    spriteLruMap.set(cache, lru);
  }
  const fullKey = `sprite${depthTest ? 'D' : ''}${key}`;
  let mat = lru.get(fullKey);
  if (mat) {
    lru.delete(fullKey);
    lru.set(fullKey, mat);
  } else {
    mat = cache.m(fullKey, () => {
      const t = new THREE.CanvasTexture(make());
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.SpriteMaterial({ map: t, depthTest, transparent: true });
    });
    lru.set(fullKey, mat);
    while (lru.size > MAX_SPRITE_CACHE) {
      const oldest = lru.entries().next().value as [string, THREE.SpriteMaterial] | undefined;
      if (!oldest) break;
      lru.delete(oldest[0]);
      cache.mat.delete(oldest[0]);
      oldest[1].map?.dispose();
      oldest[1].dispose();
    }
  }
  const s = new THREE.Sprite(mat);
  s.raycast = () => undefined;
  return s;
}

export function overlay<T extends THREE.Object3D>(o: T): T {
  o.layers.set(OVERLAY);
  return o;
}

export function setOutline(g: THREE.Group, color: number | null): void {
  const o = g.userData.outline as THREE.LineSegments | undefined;
  if (!o) return;
  o.visible = color !== null;
  if (color !== null) (o.material as THREE.LineBasicMaterial).color.setHex(color);
}
