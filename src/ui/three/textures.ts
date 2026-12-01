/**
 * Procedurgenererade texturer (canvas). Inga bildfiler behövs, vilket håller enfilsbygget och Windows-appen
 * fristående. Brus är deterministiskt (fast frö) så att scenen ser likadan ut varje gång.
 */
import * as THREE from 'three';
import { mulberry32 } from '../../physics/uncertainty';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function tex(c: HTMLCanvasElement, repeat?: [number, number], srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeat[0], repeat[1]);
  }
  return t;
}

/** Fyll med brus kring en grundfärg (ljusvariation ±amp). */
function noise(g: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], amp: number, seed: number, dots = 0, dotAmp = 0) {
  const rnd = mulberry32(seed);
  const img = g.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const d = (rnd() - 0.5) * 2 * amp;
    img.data[i * 4] = base[0] + d;
    img.data[i * 4 + 1] = base[1] + d;
    img.data[i * 4 + 2] = base[2] + d;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  for (let k = 0; k < dots; k++) {
    const v = (rnd() - 0.5) * 2 * dotAmp;
    g.fillStyle = `rgba(${base[0] + v},${base[1] + v},${base[2] + v},0.9)`;
    const r = 0.6 + rnd() * 1.6;
    g.beginPath();
    g.arc(rnd() * w, rnd() * h, r, 0, Math.PI * 2);
    g.fill();
  }
}

export function asphaltTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  noise(g, 512, 512, [44, 47, 52], 9, 11, 2600, 26);
  return tex(c, [28, 28]);
}

/** Packad snö på gården: ljus, svagt blåaktig, med fläckar där asfalten skymtar. */
export function snowTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  noise(g, 512, 512, [214, 222, 230], 10, 41, 1400, 18);
  const rnd = mulberry32(43);
  for (let k = 0; k < 40; k++) {
    g.fillStyle = `rgba(150,158,168,${0.05 + rnd() * 0.08})`;
    g.beginPath();
    g.ellipse(rnd() * 512, rnd() * 512, 10 + rnd() * 40, 4 + rnd() * 14, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
  return tex(c, [28, 28]);
}

export function concreteTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  noise(g, 512, 512, [128, 131, 134], 7, 23, 900, 14);
  // Fogar mellan gjutna plattor
  g.strokeStyle = 'rgba(70,72,76,0.55)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 510, 510);
  // Svaga hjulspår/fläckar
  const rnd = mulberry32(5);
  for (let k = 0; k < 14; k++) {
    g.fillStyle = `rgba(60,62,66,${0.04 + rnd() * 0.06})`;
    g.beginPath();
    g.ellipse(rnd() * 512, rnd() * 512, 30 + rnd() * 90, 10 + rnd() * 40, rnd() * 3, 0, Math.PI * 2);
    g.fill();
  }
  return tex(c, [6, 6]);
}

/** Furu för pallbrädor (ådring längs brädan). */
export function woodTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 64);
  noise(g, 256, 64, [196, 160, 112], 8, 31);
  const rnd = mulberry32(7);
  for (let k = 0; k < 22; k++) {
    g.strokeStyle = `rgba(140,100,60,${0.12 + rnd() * 0.18})`;
    g.lineWidth = 0.6 + rnd() * 1.4;
    g.beginPath();
    const y = rnd() * 64;
    g.moveTo(0, y);
    for (let x = 0; x <= 256; x += 32) g.lineTo(x, y + Math.sin(x / 40 + k) * 2.5);
    g.stroke();
  }
  // Kvist
  g.fillStyle = 'rgba(120,80,40,0.5)';
  g.beginPath();
  g.ellipse(170, 30, 5, 3, 0, 0, Math.PI * 2);
  g.fill();
  return tex(c);
}

/**
 * Kartonger staplade på pall, inplastade: rutnät av kartonger med tejp. w×h i meter styr antalet kartonger.
 * `tint` = kartongens färg (godset blir mörkare ju tyngre det är).
 */
export function cartonTexture(wM: number, hM: number, tint: string): THREE.CanvasTexture {
  const s = 180;
  const [c, g] = canvas(Math.max(64, Math.round(wM * s)), Math.max(64, Math.round(hM * s)));
  g.fillStyle = tint;
  g.fillRect(0, 0, c.width, c.height);
  const cols = Math.max(1, Math.round(wM / 0.4));
  const rows = Math.max(1, Math.round(hM / 0.3));
  const cw = c.width / cols;
  const rh = c.height / rows;
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < cols; k++) {
      const x = k * cw + (r % 2 ? cw / 2 : 0);
      g.strokeStyle = 'rgba(70,45,20,0.45)';
      g.lineWidth = 2;
      g.strokeRect(x % c.width, r * rh, cw, rh);
      // Tejp
      g.fillStyle = 'rgba(214,190,140,0.55)';
      g.fillRect((x % c.width) + cw * 0.44, r * rh, cw * 0.12, rh * 0.22);
    }
  // Plastfilmens glans
  const grad = g.createLinearGradient(0, 0, c.width, c.height);
  grad.addColorStop(0, 'rgba(255,255,255,0.10)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0)');
  grad.addColorStop(1, 'rgba(255,255,255,0.08)');
  g.fillStyle = grad;
  g.fillRect(0, 0, c.width, c.height);
  return tex(c);
}

/** Fraktsedel/pallettikett: vit etikett med svart text och färgad stopprand. */
export function palletLabel(name: string, mass: number, stop: number | null, stopColor: string | null): THREE.CanvasTexture {
  const [c, g] = canvas(256, 180);
  g.fillStyle = '#f7f7f2';
  g.fillRect(0, 0, 256, 180);
  g.strokeStyle = '#222';
  g.lineWidth = 4;
  g.strokeRect(2, 2, 252, 176);
  let y = 10;
  if (stop !== null && stopColor) {
    g.fillStyle = stopColor;
    g.fillRect(4, 4, 248, 44);
    g.fillStyle = '#0b0f14';
    g.font = `800 34px system-ui, 'Segoe UI', sans-serif`;
    g.textAlign = 'center';
    g.fillText(`STOPP ${stop}`, 128, 38);
    y = 52;
  }
  g.fillStyle = '#111';
  g.textAlign = 'center';
  g.font = `800 ${stop !== null ? 58 : 66}px system-ui, 'Segoe UI', sans-serif`;
  g.fillText(`${Math.round(mass).toLocaleString('sv-SE')}`, 128, y + (stop !== null ? 62 : 82));
  g.font = `600 22px system-ui, 'Segoe UI', sans-serif`;
  g.fillText(`kg · ${name}`.slice(0, 24), 128, y + (stop !== null ? 96 : 120), 236);
  // Streckkod
  const rnd = mulberry32(Math.round(mass) + (stop ?? 0) * 7919);
  for (let x = 20; x < 236; x += 3) if (rnd() > 0.45) g.fillRect(x, 160, 2, 14);
  return tex(c);
}

/** Gul-svarta varningsränder. */
export function hazardTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 32);
  g.fillStyle = '#e0a800';
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = '#111';
  for (let x = -32; x < 160; x += 32) {
    g.beginPath();
    g.moveTo(x, 32);
    g.lineTo(x + 16, 32);
    g.lineTo(x + 48, 0);
    g.lineTo(x + 32, 0);
    g.closePath();
    g.fill();
  }
  return tex(c, [6, 1]);
}

/** Durkplåt (rutmönstrad stålplåt) för lastbryggan. */
export function checkerPlateTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  noise(g, 128, 128, [118, 124, 130], 6, 41);
  g.fillStyle = 'rgba(200,206,212,0.55)';
  for (let y = 0; y < 128; y += 16)
    for (let x = 0; x < 128; x += 16) {
      g.save();
      g.translate(x + 8 + (y % 32 ? 8 : 0), y + 8);
      g.rotate((y % 32 ? 1 : -1) * 0.785);
      g.fillRect(-5, -1.5, 10, 3);
      g.restore();
    }
  return tex(c, [3, 3]);
}

/** Lackad plåt med svag struktur (hytt). */
export function paintTexture(base: [number, number, number]): THREE.CanvasTexture {
  const [c, g] = canvas(128, 128);
  noise(g, 128, 128, base, 3, 51);
  return tex(c);
}

/** LED-display (vågens avläsningstavla). */
export function ledCanvas(lines: { text: string; color?: string; size?: number }[]): HTMLCanvasElement {
  const [c, g] = canvas(512, 256);
  g.fillStyle = '#050607';
  g.fillRect(0, 0, 512, 256);
  g.strokeStyle = '#2a2f35';
  g.lineWidth = 10;
  g.strokeRect(5, 5, 502, 246);
  let y = 22;
  for (const l of lines) {
    const size = l.size ?? 56;
    y += size;
    g.font = `700 ${size}px ui-monospace, 'Cascadia Mono', Consolas, monospace`;
    g.textAlign = 'center';
    g.shadowColor = l.color ?? '#ff5a2a';
    g.shadowBlur = 14;
    g.fillStyle = l.color ?? '#ff7a3a';
    g.fillText(l.text, 256, y, 480);
    y += 10;
  }
  return c;
}

/** Himmel som vertikal gradient (används som scenens bakgrund). */
export function skyTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(16, 512);
  const grad = g.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#5f8fc4');
  grad.addColorStop(0.55, '#a9c6e2');
  grad.addColorStop(0.8, '#d9e4ec');
  grad.addColorStop(1, '#c9d2d8');
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 512);
  return tex(c);
}

/**
 * Däckmönster som bump-karta: längsgående kanaler (mörka, nedsänkta) och tvärgående klackar (ljusa).
 * Gråskala, linjär färgrymd. Upprepas en gång runt däcket och sex gånger över slitbanan.
 */
export function tyreTreadTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 256);
  g.fillStyle = 'rgb(148,148,148)';
  g.fillRect(0, 0, 256, 256);
  // Längsgående kanaler: konstant längs texturens x, som löper runt däcket.
  g.fillStyle = 'rgb(36,36,36)';
  for (const y of [22, 74, 126, 178, 230]) g.fillRect(0, y, 256, 12);
  // Tvärgående klackar mellan kanalerna, förskjutna varannan rad.
  g.fillStyle = 'rgb(214,214,214)';
  for (let row = 0; row < 5; row++) {
    const y = 4 + row * 52;
    for (let x = (row % 2) * 18; x < 256; x += 36) g.fillRect(x, y, 20, 16);
  }
  return tex(c, [1, 6], false);
}

/** Mörk räfflad plywood på flakgolvet. */
export function cargoFloorTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  const rnd = mulberry32(17);
  g.fillStyle = 'rgb(54,42,32)';
  g.fillRect(0, 0, 512, 512);
  const boards = 8;
  const bh = 512 / boards;
  for (let i = 0; i < boards; i++) {
    const y = i * bh;
    const shade = 38 + Math.floor(rnd() * 22);
    g.fillStyle = `rgb(${shade + 16},${shade + 4},${shade - 4})`;
    g.fillRect(0, y, 512, bh - 2);
    g.strokeStyle = `rgba(90,70,48,${0.25 + rnd() * 0.35})`;
    g.lineWidth = 1;
    g.beginPath();
    const gy = y + 6 + rnd() * (bh - 14);
    g.moveTo(0, gy);
    for (let x = 0; x <= 512; x += 24) g.lineTo(x, gy + Math.sin(x / 38 + i) * 1.6);
    g.stroke();
    g.fillStyle = 'rgba(12,8,6,0.8)';
    g.fillRect(0, y + bh - 3, 512, 3);
  }
  return tex(c, [4, 2], true);
}

/** Kornighet för asfalten (gråskala, linjär färgrymd) – ger djup i släpljus och strålkastare. */
export function asphaltBumpTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  noise(g, 512, 512, [128, 128, 128], 35, 71, 3200, 60);
  return tex(c, [28, 28], false);
}

/**
 * Roughness-karta för våt asfalt: mörka fläckar = vattenpölar (låg roughness, spegelblanka),
 * ljusare ytor = fuktig, strävare asfalt.
 */
export function wetRoughnessTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(512, 512);
  g.fillStyle = 'rgb(195,195,195)';
  g.fillRect(0, 0, 512, 512);
  const rnd = mulberry32(89);
  for (let k = 0; k < 28; k++) {
    const x = rnd() * 512;
    const y = rnd() * 512;
    const r = 24 + rnd() * 75;
    const grad = g.createRadialGradient(x, y, r * 0.15, x, y, r);
    grad.addColorStop(0, 'rgba(28,28,28,0.95)');
    grad.addColorStop(0.65, 'rgba(45,45,45,0.75)');
    grad.addColorStop(1, 'rgba(195,195,195,0)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  return tex(c, [14, 14], false);
}

/** Svensk registreringsskylt med blå EU-remsa (S) och fordonets verkliga registreringsnummer. */
export function plateTexture(registration: string): THREE.CanvasTexture {
  const [c, g] = canvas(256, 64);
  g.fillStyle = '#f5f6f7';
  g.fillRect(0, 0, 256, 64);
  g.strokeStyle = '#14171a';
  g.lineWidth = 4;
  g.strokeRect(2, 2, 252, 60);
  // Blå EU-remsa
  g.fillStyle = '#003399';
  g.fillRect(4, 4, 30, 56);
  // Gul stjärnkrans (förenklad cirkel av punkter)
  g.fillStyle = '#ffcc00';
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    g.beginPath();
    g.arc(19 + Math.cos(a) * 8, 22 + Math.sin(a) * 8, 1.3, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#ffffff';
  g.font = `800 20px system-ui, 'Segoe UI', sans-serif`;
  g.textAlign = 'center';
  g.fillText('S', 19, 54);
  const clean = registration.trim().toUpperCase();
  const formatted = /^[A-ZÅÄÖ]{3}\d{2}[A-Z0-9]$/.test(clean) ? `${clean.slice(0, 3)} ${clean.slice(3)}` : clean || 'SE';
  g.fillStyle = '#111417';
  g.font = `800 40px ui-monospace, 'Cascadia Mono', 'Segoe UI', sans-serif`;
  g.fillText(formatted, 144, 46, 206);
  return tex(c);
}

/** Avståndsmarkering på asfalten (för bromsprov längs gården). */
export function distanceMarkTexture(label: string): THREE.CanvasTexture {
  const [c, g] = canvas(256, 128);
  g.clearRect(0, 0, 256, 128);
  g.fillStyle = 'rgba(240,244,248,0.88)';
  g.fillRect(16, 16, 224, 12);
  g.font = `800 58px ui-monospace, 'Cascadia Mono', Consolas, sans-serif`;
  g.textAlign = 'center';
  g.fillText(label, 128, 98, 232);
  return tex(c);
}

/** Blå LNG-kryotankmärkning (visas på höger sida för fordon med verifierad LNG-motor, t.ex. CMO123). */
export function lngBadgeTexture(): THREE.CanvasTexture {
  const [c, g] = canvas(256, 96);
  g.fillStyle = '#0c3b6e';
  g.fillRect(0, 0, 256, 96);
  g.strokeStyle = '#e6f2ff';
  g.lineWidth = 5;
  g.strokeRect(4, 4, 248, 88);
  g.fillStyle = '#ffffff';
  g.font = `800 46px system-ui, 'Segoe UI', sans-serif`;
  g.textAlign = 'center';
  g.fillText('LNG', 128, 56);
  g.fillStyle = '#9fd0ff';
  g.font = `600 18px system-ui, 'Segoe UI', sans-serif`;
  g.fillText('FLYTANDE GAS · −162 °C', 128, 80);
  return tex(c);
}

export interface DashboardTelemetry {
  speedKmh: number;
  rpm: number;
  gearLabel: string;
  airBar: number;
  brakeTempC: number;
  torqueNm: number;
  retarder: boolean;
  abs: boolean;
  esc: boolean;
  diffLock: boolean;
  lowAir: boolean;
  hydroplaning: boolean;
  blowout?: boolean;
  vebStage?: number;
  cruiseKmh?: number | null;
  dollyLocked?: boolean;
  hillHold?: boolean;
  turboBoost?: number;
  driveMode?: 'eco' | 'standard' | 'power';
  iRoll?: boolean;
  crawler?: boolean;
  tractionAssist?: boolean;
  blinkLeft?: boolean;
  blinkRight?: boolean;
  highBeam?: boolean;
  workLights?: boolean;
  onboardScale?: { front_t: number; rear_t: number; trailer_t: number | null; total_t: number };
}

export interface DashboardDisplay {
  texture: THREE.CanvasTexture;
  update: (t: DashboardTelemetry) => void;
  dispose: () => void;
}

/**
 * Fysikdrivet digitalt kombiinstrument för 1:a-persons 3D-hyttvyn:
 * ritar hastighet, växel, varvräknare med grönt momentband (950–1 450 rpm) och blått VEB+-band,
 * lufttryck (bar), bromstemperatur (°C) samt aktiva varningslampor direkt på 3D-instrumentbrädan.
 */
export function createDashboardDisplay(): DashboardDisplay {
  const [c, g] = canvas(512, 160);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  const update = (t: DashboardTelemetry) => {
    g.fillStyle = '#071019';
    g.fillRect(0, 0, 512, 160);
    g.strokeStyle = t.blowout ? '#ef4444' : '#1b3148';
    g.lineWidth = 3;
    g.strokeRect(2, 2, 508, 156);

    // --- Vänster: Hastighetsmätare (0–100 km/h) ---
    const sx = 92;
    const sy = 90;
    const sr = 58;
    const a0 = Math.PI * 0.78;
    const a1 = Math.PI * 2.22;
    g.lineWidth = 9;
    g.strokeStyle = '#182b3f';
    g.beginPath();
    g.arc(sx, sy, sr, a0, a1);
    g.stroke();
    const spdFrac = Math.max(0, Math.min(1, t.speedKmh / 100));
    g.strokeStyle = t.blowout ? '#ef4444' : t.hydroplaning ? '#38bdf8' : t.speedKmh > 82 ? '#f59e0b' : '#22c55e';
    g.beginPath();
    g.arc(sx, sy, sr, a0, a0 + (a1 - a0) * spdFrac);
    g.stroke();
    g.fillStyle = '#f0f6fc';
    g.font = `800 42px ui-monospace, 'Cascadia Mono', Consolas, sans-serif`;
    g.textAlign = 'center';
    g.fillText(`${Math.round(Math.abs(t.speedKmh))}`, sx, sy + 10);
    g.fillStyle = '#7d9ab8';
    g.font = `600 13px system-ui, sans-serif`;
    g.fillText(t.cruiseKmh != null ? `CC ${Math.round(t.cruiseKmh)}` : t.hillHold ? 'HILL-HOLD' : 'km/h', sx, sy + 28);

    // --- Höger: Varvräknare (0–2 500 rpm) med grönt eko-/momentband + blått VEB+-band ---
    const rx = 420;
    const ry = 90;
    const rr = 58;
    g.lineWidth = 9;
    g.strokeStyle = '#182b3f';
    g.beginPath();
    g.arc(rx, ry, rr, a0, a1);
    g.stroke();
    // Grönt vridmomentsband 950–1 450 rpm
    g.strokeStyle = 'rgba(34,197,94,0.45)';
    g.beginPath();
    g.arc(rx, ry, rr, a0 + (a1 - a0) * (950 / 2500), a0 + (a1 - a0) * (1450 / 2500));
    g.stroke();
    // Blått VEB+-band 1 850–2 350 rpm
    g.strokeStyle = 'rgba(56,189,248,0.5)';
    g.beginPath();
    g.arc(rx, ry, rr, a0 + (a1 - a0) * (1850 / 2500), a0 + (a1 - a0) * (2350 / 2500));
    g.stroke();
    const rpmFrac = Math.max(0, Math.min(1, t.rpm / 2500));
    const rpmAng = a0 + (a1 - a0) * rpmFrac;
    g.strokeStyle = t.retarder ? '#38bdf8' : t.rpm > 2150 ? '#ef4444' : '#f8fafc';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(rx, ry);
    g.lineTo(rx + Math.cos(rpmAng) * (rr - 6), ry + Math.sin(rpmAng) * (rr - 6));
    g.stroke();
    g.fillStyle = '#e6edf3';
    g.font = `700 22px ui-monospace, Consolas, sans-serif`;
    g.fillText(`${Math.round(t.rpm)}`, rx, ry + 34);
    g.fillStyle = '#7d9ab8';
    g.font = `600 12px system-ui, sans-serif`;
    g.fillText('RPM', rx, ry + 48);

    // --- Mitten: Blinkers, helljus, växel, körläge, lufttryck, bromstemp & ombordvåg ---
    // Blinkerspilar + helljus-/arbetsljusindikator högst upp
    g.font = `800 15px system-ui, sans-serif`;
    g.textAlign = 'left';
    g.fillStyle = t.blinkLeft ? '#22c55e' : '#182b3f';
    g.fillText('◀', 170, 15);
    g.textAlign = 'right';
    g.fillStyle = t.blinkRight ? '#22c55e' : '#182b3f';
    g.fillText('▶', 342, 15);
    g.textAlign = 'center';
    g.font = `700 11px system-ui, sans-serif`;
    if (t.highBeam) {
      g.fillStyle = '#38bdf8';
      g.fillText('HELLJUS', 228, 14);
    }
    if (t.workLights) {
      g.fillStyle = '#f59e0b';
      g.fillText('ARBLJUS', 286, 14);
    }

    g.fillStyle = '#102234';
    g.fillRect(172, 18, 168, 50);
    g.strokeStyle = t.iRoll ? '#22c55e' : t.crawler ? '#38bdf8' : '#284a6b';
    g.lineWidth = 2;
    g.strokeRect(172, 18, 168, 50);
    g.fillStyle = t.crawler ? '#38bdf8' : t.gearLabel.startsWith('M') ? '#f59e0b' : '#60a5fa';
    g.font = `800 30px ui-monospace, Consolas, sans-serif`;
    g.fillText(t.gearLabel, 214, 48);
    // Körläge under växeln (ECO / I-ROLL / PWR / KRYP)
    const modeLbl = t.iRoll
      ? 'I-ROLL'
      : t.crawler
        ? 'KRYP'
        : t.driveMode === 'eco'
          ? 'ECO'
          : t.driveMode === 'power'
            ? 'PWR'
            : 'STD';
    g.fillStyle = t.iRoll || t.driveMode === 'eco' ? '#4ade80' : t.driveMode === 'power' ? '#fbbf24' : '#7d9ab8';
    g.font = `700 10px ui-monospace, Consolas, sans-serif`;
    g.fillText(modeLbl, 214, 62);
    g.fillStyle = '#cbd5e1';
    g.font = `600 13px ui-monospace, Consolas, sans-serif`;
    g.fillText(`${Math.round(t.torqueNm)} Nm`, 298, 38);
    g.fillStyle = t.brakeTempC > 320 ? '#f87171' : '#94a3b8';
    g.fillText(`${Math.round(t.brakeTempC)}°C`, 298, 58);

    // Lufttrycks- & turboladdstaplar
    g.fillStyle = '#7d9ab8';
    g.font = `600 10px system-ui, sans-serif`;
    g.textAlign = 'left';
    g.fillText(`LUFT ${t.airBar.toFixed(1)}b`, 174, 81);
    g.textAlign = 'right';
    g.fillText(`TURBO ${((t.turboBoost ?? 0) * 2.4).toFixed(1)}b`, 338, 81);
    g.fillStyle = '#182b3f';
    g.fillRect(174, 85, 80, 8);
    g.fillRect(258, 85, 80, 8);
    const airW = Math.max(0, Math.min(1, t.airBar / 11)) * 80;
    g.fillStyle = t.lowAir ? '#ef4444' : t.airBar < 7.5 ? '#f59e0b' : '#22c55e';
    g.fillRect(174, 85, airW, 8);
    const boostW = Math.max(0, Math.min(1, t.turboBoost ?? 0)) * 80;
    g.fillStyle = '#38bdf8';
    g.fillRect(258, 85, boostW, 8);

    // Varnings- och statuslampor i mitten
    const vebLbl = t.vebStage && t.vebStage > 0 ? `V${t.vebStage}` : 'VEB';
    const badges: [string, boolean, string][] = [
      [vebLbl, Boolean(t.retarder || (t.vebStage && t.vebStage > 0)), '#38bdf8'],
      ['ABS', t.abs, '#f59e0b'],
      ['ESC', t.esc, '#f59e0b'],
      [t.tractionAssist ? 'BOG' : t.dollyLocked ? 'DOL' : 'DIFF', Boolean(t.tractionAssist || t.dollyLocked || t.diffLock), t.tractionAssist ? '#38bdf8' : t.dollyLocked ? '#22c55e' : '#eab308'],
      [t.blowout ? 'PUNK' : 'H₂O', Boolean(t.blowout || t.hydroplaning), t.blowout ? '#ef4444' : '#38bdf8'],
      ['AIR!', t.lowAir, '#ef4444'],
    ];
    let bx = 172;
    g.textAlign = 'center';
    g.font = `700 10px system-ui, sans-serif`;
    for (const [lbl, on, col] of badges) {
      g.fillStyle = on ? col : '#122232';
      g.fillRect(bx, 101, 26, 20);
      g.fillStyle = on ? '#071019' : '#3d556e';
      g.fillText(lbl, bx + 13, 115);
      bx += 28;
    }

    // Ombordvåg (Load Indicator) längst ned i mitten
    if (t.onboardScale) {
      const s = t.onboardScale;
      g.fillStyle = '#0c1b2a';
      g.fillRect(162, 126, 188, 24);
      g.strokeStyle = '#1f3b58';
      g.lineWidth = 1;
      g.strokeRect(162, 126, 188, 24);
      g.fillStyle = '#93c5fd';
      g.font = `700 10px ui-monospace, Consolas, sans-serif`;
      g.textAlign = 'center';
      const trPart = s.trailer_t != null ? ` SL:${s.trailer_t.toFixed(1)}` : '';
      g.fillText(`VÅG A1:${s.front_t.toFixed(1)} B:${s.rear_t.toFixed(1)}${trPart}t`, 256, 141);
    }

    texture.needsUpdate = true;
  };

  // Initial bild direkt
  update({
    speedKmh: 0,
    rpm: 650,
    gearLabel: 'D1',
    airBar: 10.5,
    brakeTempC: 35,
    torqueNm: 0,
    retarder: false,
    abs: false,
    esc: false,
    diffLock: false,
    lowAir: false,
    hydroplaning: false,
    blowout: false,
  });

  return {
    texture,
    update,
    dispose: () => texture.dispose(),
  };
}

export interface SideDisplayTelemetry {
  engineLabel: string;
  fuelKind: 'diesel' | 'lng';
  rpm: number;
  redlineRpm: number;
  peakTorqueLow_rpm: number;
  peakTorqueHigh_rpm: number;
  peakTorque_Nm: number;
  torque_Nm: number;
  power_kW: number;
  loadPct: number;
  gearLabel: string;
  gearRange: 'low' | 'high' | 'crawler' | 'reverse';
  gearSplit: 'L' | 'H' | null;
  totalRatio: number;
  clutchTemp_C: number;
  clutchSlipPct: number;
  clutchWarn: boolean;
  coolantTemp_C: number;
  fanActive: boolean;
  oilTemp_C: number;
  oilPressure_bar: number;
  egt_C: number;
  fuelCutOff: boolean;
  primaryRate: number;
  fuelPer100km: number | null;
  avgPer100km: number | null;
  curvePts: readonly { rpm: number; torque_Nm: number }[];
}

export interface SideDisplay {
  texture: THREE.CanvasTexture;
  update: (t: SideDisplayTelemetry) => void;
  dispose: () => void;
}

/**
 * Live-uppdaterad sekundär 3D-skärm (infotainment / motortelemetri) till höger om ratten i Hyttvy.
 * Ritar kompakt live-vridmomentskurva med arbetspunkt, kylvätske-/olje-/EGT-/kopplingstemperatur och förbrukning.
 */
export function createSideDisplay(): SideDisplay {
  const c = document.createElement('canvas');
  c.width = 384;
  c.height = 224;
  const g = c.getContext('2d')!;
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;

  const update = (t: SideDisplayTelemetry) => {
    // Bakgrund & ram
    g.fillStyle = '#07111c';
    g.fillRect(0, 0, 384, 224);
    g.strokeStyle = '#1d3650';
    g.lineWidth = 2;
    g.strokeRect(2, 2, 380, 220);

    // Topprad: motor & växelkedja
    g.fillStyle = '#0d1d2e';
    g.fillRect(4, 4, 376, 26);
    g.fillStyle = '#79c0ff';
    g.font = '700 11px system-ui, sans-serif';
    g.textAlign = 'left';
    g.fillText(t.engineLabel.slice(0, 28), 10, 21);
    g.textAlign = 'right';
    g.fillStyle = '#e6edf3';
    g.font = '700 11px ui-monospace, Consolas, sans-serif';
    const rng =
      t.gearRange === 'crawler'
        ? 'KRYP'
        : t.gearRange === 'reverse'
          ? 'BACK'
          : t.gearRange === 'low'
            ? 'LÅG'
            : 'HÖG';
    const spl = t.gearSplit ? `/${t.gearSplit}` : '';
    g.fillText(`${t.gearLabel} ${rng}${spl} · ${t.totalRatio.toFixed(2)}:1`, 374, 21);

    // Vänster sektion: kompakt live-momentkurva med arbetspunkt
    const gx = 10;
    const gy = 38;
    const gw = 176;
    const gh = 114;
    g.fillStyle = '#0b1826';
    g.fillRect(gx, gy, gw, gh);
    g.strokeStyle = '#1b3148';
    g.lineWidth = 1;
    g.strokeRect(gx, gy, gw, gh);

    const rMin = 600;
    const rMax = Math.max(2300, t.redlineRpm);
    const tMax = Math.max(1500, t.peakTorque_Nm * 1.12);
    const mapX = (r: number) => gx + 6 + (Math.max(0, Math.min(1, (r - rMin) / (rMax - rMin))) * (gw - 12));
    const mapY = (nm: number) => gy + gh - 14 - (Math.max(0, Math.min(1, nm / tMax)) * (gh - 28));

    // Grönt ekonomiband
    const gr0 = mapX(t.peakTorqueLow_rpm);
    const gr1 = mapX(t.peakTorqueHigh_rpm);
    g.fillStyle = 'rgba(63,185,80,0.16)';
    g.fillRect(gr0, gy + 10, Math.max(4, gr1 - gr0), gh - 24);

    // Kurva
    if (t.curvePts.length >= 2) {
      g.strokeStyle = '#f59e0b';
      g.lineWidth = 2;
      g.beginPath();
      t.curvePts.forEach((p, i) => {
        const px = mapX(p.rpm);
        const py = mapY(p.torque_Nm);
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      });
      g.stroke();
    }

    // Live arbetspunkt
    const dotX = mapX(t.rpm);
    const dotY = mapY(t.torque_Nm);
    g.strokeStyle = 'rgba(121,192,255,0.45)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(dotX, gy + 10);
    g.lineTo(dotX, gy + gh - 14);
    g.stroke();

    g.fillStyle = '#38bdf8';
    g.beginPath();
    g.arc(dotX, dotY, 4.5, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#ffffff';
    g.lineWidth = 1.5;
    g.stroke();

    g.fillStyle = '#94a3b8';
    g.font = '600 10px ui-monospace, Consolas, sans-serif';
    g.textAlign = 'left';
    g.fillText('MOMENTKURVA', gx + 6, gy + 12);
    g.textAlign = 'right';
    g.fillStyle = '#f8fafc';
    g.fillText(`${Math.round(t.power_kW)} kW`, gx + gw - 6, gy + 12);

    // Last & varvtal under kurvan
    g.fillStyle = '#0d1d2e';
    g.fillRect(gx, 158, gw, 56);
    g.strokeStyle = '#1b3148';
    g.strokeRect(gx, 158, gw, 56);
    g.textAlign = 'left';
    g.fillStyle = '#7d9ab8';
    g.font = '600 10px system-ui, sans-serif';
    g.fillText('MOTORLAST', gx + 8, 174);
    g.textAlign = 'right';
    g.fillStyle = '#e6edf3';
    g.font = '700 12px ui-monospace, Consolas, sans-serif';
    g.fillText(`${Math.round(t.loadPct)} % · ${Math.round(t.torque_Nm)} Nm`, gx + gw - 8, 174);
    g.fillStyle = '#182b3f';
    g.fillRect(gx + 8, 181, gw - 16, 8);
    g.fillStyle = t.loadPct > 85 ? '#f59e0b' : '#38bdf8';
    g.fillRect(gx + 8, 181, (gw - 16) * Math.max(0, Math.min(1, t.loadPct / 100)), 8);
    g.textAlign = 'left';
    g.fillStyle = '#94a3b8';
    g.font = '600 10px ui-monospace, Consolas, sans-serif';
    g.fillText(`${Math.round(t.rpm)} rpm`, gx + 8, 206);
    g.textAlign = 'right';
    g.fillStyle = t.fuelCutOff ? '#4ade80' : '#cbd5e1';
    const unit = t.fuelKind === 'lng' ? 'kg/h' : 'l/h';
    g.fillText(t.fuelCutOff ? 'CUT-OFF 0,0' : `${t.primaryRate.toFixed(1)} ${unit}`, gx + gw - 8, 206);

    // Höger sektion: 6 telemetrirutor (2 × 3)
    const drawTile = (
      x: number,
      y: number,
      w: number,
      h: number,
      title: string,
      val: string,
      sub: string,
      col: string,
    ) => {
      g.fillStyle = '#0d1d2e';
      g.fillRect(x, y, w, h);
      g.strokeStyle = '#1b3148';
      g.strokeRect(x, y, w, h);
      g.textAlign = 'left';
      g.fillStyle = '#7d9ab8';
      g.font = '600 9px system-ui, sans-serif';
      g.fillText(title, x + 7, y + 14);
      g.fillStyle = col;
      g.font = '700 16px ui-monospace, Consolas, sans-serif';
      g.fillText(val, x + 7, y + 34);
      g.fillStyle = '#94a3b8';
      g.font = '600 10px ui-monospace, Consolas, sans-serif';
      g.fillText(sub, x + 7, y + 48);
    };

    const rx0 = 194;
    const tw = 88;
    const th = 55;
    const gap = 6;
    const coolCol = t.coolantTemp_C >= 98 ? '#ef4444' : t.fanActive ? '#f59e0b' : '#4ade80';
    drawTile(rx0, 38, tw, th, 'KYLVÄTSKA', `${Math.round(t.coolantTemp_C)}°C`, t.fanActive ? 'FLÄKT PÅ' : 'Termostat', coolCol);
    drawTile(
      rx0 + tw + gap,
      38,
      tw,
      th,
      'OLJA',
      `${Math.round(t.oilTemp_C)}°C`,
      `${t.oilPressure_bar.toFixed(1)} bar`,
      t.oilPressure_bar < 1.8 ? '#f59e0b' : '#e6edf3',
    );
    drawTile(
      rx0,
      38 + th + gap,
      tw,
      th,
      'AVGAS EGT',
      `${Math.round(t.egt_C)}°C`,
      t.fuelCutOff ? 'Motorbroms' : 'Turbo ut',
      t.egt_C > 580 ? '#f59e0b' : '#cbd5e1',
    );
    drawTile(
      rx0 + tw + gap,
      38 + th + gap,
      tw,
      th,
      'KOPPLING',
      `${Math.round(t.clutchTemp_C)}°C`,
      `Slir ${Math.round(t.clutchSlipPct)}%`,
      t.clutchTemp_C >= 360 ? '#ef4444' : t.clutchWarn ? '#f59e0b' : '#4ade80',
    );
    const u100 = t.fuelKind === 'lng' ? 'kg/100' : 'l/100';
    drawTile(
      rx0,
      38 + (th + gap) * 2,
      tw,
      th,
      t.fuelKind === 'lng' ? 'LNG NU' : 'DIESEL NU',
      t.fuelCutOff ? '0,0' : t.fuelPer100km != null ? t.fuelPer100km.toFixed(1) : '–',
      t.fuelCutOff ? 'CUT-OFF' : u100,
      t.fuelCutOff ? '#4ade80' : '#38bdf8',
    );
    drawTile(
      rx0 + tw + gap,
      38 + (th + gap) * 2,
      tw,
      th,
      'SNITT PASS',
      t.avgPer100km != null ? t.avgPer100km.toFixed(1) : '–',
      u100,
      '#e6edf3',
    );

    texture.needsUpdate = true;
  };

  update({
    engineLabel: 'Drivlina',
    fuelKind: 'diesel',
    rpm: 600,
    redlineRpm: 2300,
    peakTorqueLow_rpm: 1000,
    peakTorqueHigh_rpm: 1400,
    peakTorque_Nm: 2400,
    torque_Nm: 0,
    power_kW: 0,
    loadPct: 0,
    gearLabel: 'D1',
    gearRange: 'low',
    gearSplit: 'L',
    totalRatio: 39.4,
    clutchTemp_C: 40,
    clutchSlipPct: 0,
    clutchWarn: false,
    coolantTemp_C: 86,
    fanActive: false,
    oilTemp_C: 92,
    oilPressure_bar: 2.1,
    egt_C: 175,
    fuelCutOff: false,
    primaryRate: 2.0,
    fuelPer100km: null,
    avgPer100km: null,
    curvePts: [],
  });

  return {
    texture,
    update,
    dispose: () => texture.dispose(),
  };
}
