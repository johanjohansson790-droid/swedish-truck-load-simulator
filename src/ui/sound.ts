/**
 * Små ljudeffekter, syntetiserade med Web Audio (inga ljudfiler). Kan stängas av; valet sparas.
 * Allt är inslaget i try/catch – ljud är aldrig nödvändigt för funktionen.
 */
import { readJson, writeJson } from '../state/store';

const KEY = 'stls.mute.v1';
let ctx: AudioContext | null = null;
let muted = readJson<boolean>(KEY, false);

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  writeJson(KEY, m);
}

function ac(): AudioContext | null {
  if (muted) return null;
  try {
    if (!ctx) {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!C) return null;
      ctx = new C();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.12, when = 0, slideTo?: number) {
  const a = ac();
  if (!a) return;
  try {
    const t0 = a.currentTime + when;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(a.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  } catch {
    /* ljud stöds inte */
  }
}

/** Brusstöt (tryckluft) – filtrerat vitt brus med kort attack och avklingning. */
function hiss(dur: number, gain: number, freq: number) {
  const a = ac();
  if (!a) return;
  try {
    const n = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, n, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const src = a.createBufferSource();
    src.buffer = buf;
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 0.7;
    const g = a.createGain();
    const t0 = a.currentTime;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(a.destination);
    src.start(t0);
  } catch {
    /* ljud stöds inte */
  }
}

export const sfx = {
  /** Luftfjädringen nivåreglerar / tryckluft släpps */
  air: () => hiss(0.55, 0.05, 3200),
  /** Vågen har avläst en axel */
  beep: () => {
    tone(1320, 0.09, 'square', 0.04);
    tone(1760, 0.12, 'square', 0.04, 0.1);
  },
  /** Pall ställs ned */
  place: () => tone(150, 0.13, 'triangle', 0.22, 0, 70),
  /** Pall lyfts */
  lift: () => tone(260, 0.06, 'triangle', 0.06, 0, 330),
  /** Går inte */
  error: () => {
    tone(196, 0.12, 'square', 0.05);
    tone(147, 0.18, 'square', 0.05, 0.1);
  },
  success: () => {
    tone(523, 0.16, 'triangle', 0.12);
    tone(659, 0.16, 'triangle', 0.12, 0.13);
    tone(784, 0.4, 'triangle', 0.14, 0.26);
  },
  fail: () => {
    tone(330, 0.2, 'sawtooth', 0.05);
    tone(247, 0.35, 'sawtooth', 0.05, 0.18);
  },
  /** Motorljud vid avfärd (ca 3 s) */
  engine: () => {
    const a = ac();
    if (!a) return;
    try {
      const t0 = a.currentTime;
      const o = a.createOscillator();
      const f = a.createBiquadFilter();
      const g = a.createGain();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(42, t0);
      o.frequency.exponentialRampToValueAtTime(95, t0 + 2.6);
      f.type = 'lowpass';
      f.frequency.value = 420;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.16, t0 + 0.3);
      g.gain.setValueAtTime(0.16, t0 + 2.2);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 3.1);
      o.connect(f).connect(g).connect(a.destination);
      o.start(t0);
      o.stop(t0 + 3.2);
    } catch {
      /* ljud stöds inte */
    }
  },
};
