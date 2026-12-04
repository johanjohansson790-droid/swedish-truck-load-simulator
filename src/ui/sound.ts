/**
 * Små ljudeffekter, syntetiserade med Web Audio (inga ljudfiler). Kan stängas av; valet sparas.
 * Allt är inslaget i try/catch – ljud är aldrig nödvändigt för funktionen.
 */
import { readJson, writeJson } from '../state/store';

const KEY = 'stls.mute.v1';
let ctx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;
let muted = readJson<boolean>(KEY, false);

export const isMuted = () => muted;
export function setMuted(m: boolean) {
  muted = m;
  writeJson(KEY, m);
  if (ctx) {
    try {
      if (m && ctx.state === 'running') void ctx.suspend();
      else if (!m && ctx.state === 'suspended') void ctx.resume();
    } catch {
      /* ignoreras */
    }
  }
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

// iOS / iPadOS Safari kräver att AudioContext väcks under en direkt användargest, och ljudet ska tystna när fliken döljs.
if (typeof window !== 'undefined') {
  const removeUnlock = () => {
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('touchstart', unlock, true);
    window.removeEventListener('keydown', unlock, true);
  };
  const unlock = () => {
    if (muted) return;
    const a = ac();
    if (a && a.state === 'running') removeUnlock();
  };
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('touchstart', unlock, true);
  window.addEventListener('keydown', unlock, true);
  document.addEventListener('visibilitychange', () => {
    if (!ctx) return;
    try {
      if (document.hidden && ctx.state === 'running') void ctx.suspend();
      else if (!document.hidden && !muted && ctx.state === 'suspended') void ctx.resume();
    } catch {
      /* ignoreras */
    }
  });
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

/** Brusstöt (tryckluft) – filtrerat vitt brus med kort attack och avklingning (återanvänder en cachad brusbuffert). */
function hiss(dur: number, gain: number, freq: number) {
  const a = ac();
  if (!a) return;
  try {
    if (!noiseBuf || noiseBuf.sampleRate !== a.sampleRate) {
      const n = Math.floor(a.sampleRate * 1.5);
      noiseBuf = a.createBuffer(1, n, a.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = a.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = dur > 1.4;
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
    src.stop(t0 + dur + 0.03);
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
  /** Tung smäll när osäkrat gods slår i skåpvägg eller framstam (intensity 0–1) */
  cargoImpact: (intensity = 0.7) => {
    const k = Math.max(0.2, Math.min(1, intensity));
    tone(95 + k * 25, 0.18 + k * 0.12, 'triangle', 0.18 * k, 0, 34);
    hiss(0.14 + k * 0.1, 0.08 * k, 420);
  },
  /** Däckexplosion / punktering (8,5 bar trycksmäll + gummiduns) */
  blowout: () => {
    tone(110, 0.24, 'sawtooth', 0.28, 0, 26);
    hiss(0.42, 0.24, 900);
    hiss(0.28, 0.16, 2600);
    tone(68, 0.12, 'triangle', 0.14, 0.16, 36);
    tone(64, 0.12, 'triangle', 0.12, 0.31, 34);
  },
  /** Fjädringsduns vid farthinder / ojämnhet */
  bump: (intensity = 0.6) => {
    const k = Math.max(0.2, Math.min(1, intensity));
    tone(78, 0.14, 'sine', 0.16 * k, 0, 38);
  },
  /** Metallisk-gummidunk över broexpansionsfog (framaxel något högre pitch än tung bakboggi) */
  bridgeJoint: (intensity = 0.6, isFront = true) => {
    const k = Math.max(0.2, Math.min(1, intensity));
    tone(isFront ? 92 : 74, 0.095, 'triangle', 0.15 * k, 0, isFront ? 42 : 34);
    tone(isFront ? 270 : 215, 0.055, 'sine', 0.055 * k, 0.004, isFront ? 155 : 125);
    hiss(0.055, 0.032 * k, isFront ? 980 : 760);
  },
  /** Tung, dov fjädringssmäll vid tjälskott / grov vägskada */
  frostHeave: (intensity = 0.7) => {
    const k = Math.max(0.2, Math.min(1, intensity));
    tone(62, 0.17, 'triangle', 0.19 * k, 0, 26);
    hiss(0.11, 0.048 * k, 280);
  },
  /** I-Shift pneumatisk växlingsimpuls (split/range-luftventil + mekaniskt klonk) */
  gearShift: (skipShift = false, isRangeShift = false) => {
    hiss(isRangeShift ? 0.13 : 0.085, isRangeShift ? 0.048 : 0.036, isRangeShift ? 1900 : 2500);
    tone(isRangeShift ? 92 : 118, isRangeShift ? 0.08 : 0.055, 'triangle', isRangeShift ? 0.088 : 0.068, 0.015, isRangeShift ? 48 : 64);
    if (isRangeShift) tone(108, 0.06, 'triangle', 0.062, 0.095, 58);
    else if (skipShift) tone(142, 0.045, 'triangle', 0.052, 0.065, 78);
  },
  /** Dovt VBG-kopplingsklonk när dragstången slår över mellan drag och påskjutning */
  couplingClunk: () => {
    tone(82, 0.11, 'triangle', 0.11, 0, 36);
    hiss(0.06, 0.025, 620);
  },
  /** Pneumatisk dolly-/vändkransspärr till/från */
  dollyLock: (locked: boolean) => {
    hiss(0.18, 0.045, locked ? 2900 : 2100);
    tone(locked ? 210 : 165, 0.07, 'triangle', 0.08, 0.03, locked ? 310 : 110);
  },
  /** Blinkersrelä (klick-klack i instrumentpanelen) */
  turnTick: (on: boolean) => {
    tone(on ? 960 : 720, 0.022, 'triangle', 0.035, 0, on ? 680 : 520);
  },
  /** Tvåtonigt pneumatiskt tryckluftshorn (tuta) */
  horn: () => {
    const a = ac();
    if (!a) return;
    try {
      const t0 = a.currentTime;
      const f = a.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1050;
      const g = a.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.14, t0 + 0.04);
      g.gain.setValueAtTime(0.14, t0 + 0.36);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.52);
      f.connect(g).connect(a.destination);
      for (const freq of [233, 294]) {
        const o = a.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(freq, t0);
        o.connect(f);
        o.start(t0);
        o.stop(t0 + 0.55);
      }
    } catch {
      /* ljud stöds inte */
    }
  },
  /** Fysisk VBG-koppling (stålklonk + DUOMATIC-tryckluftspys vid till-/frånkoppling) */
  vbgLatch: (coupled: boolean) => {
    if (coupled) {
      tone(105, 0.14, 'triangle', 0.19, 0, 44);
      tone(290, 0.08, 'square', 0.06, 0.09, 210);
      hiss(0.32, 0.07, 2600);
    } else {
      tone(155, 0.11, 'triangle', 0.15, 0, 72);
      hiss(0.55, 0.09, 2100);
    }
  },
  /** Öppningsbar viksida / skjutvägg */
  doorSlide: () => {
    hiss(0.24, 0.032, 1700);
    tone(195, 0.09, 'triangle', 0.048, 0.03, 145);
  },
  /** ATK-fartkamera fotoblixt (skarpt slutarklick + dubbelpip) */
  cameraFlash: () => {
    hiss(0.055, 0.14, 3800);
    tone(1480, 0.08, 'square', 0.06, 0.02, 980);
    tone(1120, 0.11, 'square', 0.055, 0.12, 740);
  },
  /** Kort varningssignal vid viltpassage / väghändelse */
  wildlifeAlert: () => {
    tone(880, 0.1, 'triangle', 0.09, 0);
    tone(1175, 0.12, 'triangle', 0.09, 0.12);
  },
  /** Plastkon fälls på provbanan */
  cone: () => tone(360, 0.09, 'triangle', 0.09, 0, 170),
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

export interface DriveAudioState {
  speed_ms: number;
  throttle: number;
  brake: number;
  reverse: boolean;
  retarderActive: boolean;
  skidding: boolean;
  wheelspin: boolean;
  snowOrIce: boolean;
  /** Faktiskt motorvarvtal från växellådsmodellen [rpm] (valfritt) */
  rpm?: number;
  /** Aktiv ABS/ESC/RSP-bromsventilpulsering */
  absEscPulse?: boolean;
  /** Lågt lufttryck i bromstankarna (< 6 bar – varningssignal i hytten) */
  lowAirWarn?: boolean;
  /** Vindstyrka utomhus [m/s] för vindbrus mot skåp och hytt */
  windSpeed_ms?: number;
  /** Aktuellt turboladdtryck (0…1), VEB+-nivå (0…1) och växel för I-Shift-ljud & turbo-dump */
  turboBoost?: number;
  retarderLevel?: number;
  gear?: number;
  /** Cylinderantal (6 = rak 6:a 3:e ordningen, 8 = 90° V8 4:e ordningen med subharmonisk puls) */
  engineCylinders?: 6 | 8;
  /** Termostatstyrd visko-kylfläkt inkopplad (> 96 °C kylvätska) */
  fanActive?: boolean;
  /** Range-växling (6 ↔ 7) ger djupare pneumatisk skiftpuls */
  isRangeShift?: boolean;
  /** Kontinuerligt grusvägsknaster & rullmuller (0…1, t.ex. Norrlands Skogsled) */
  gravelLevel?: number;
  /** Kontinuerligt vatten-/regnstänkbrus (0…1, våt asfalt, E4 regnskur & vattenbassäng) */
  wetSprayLevel?: number;
}

export interface DriveAudio {
  update: (s: DriveAudioState) => void;
  dispose: () => void;
}

/**
 * Kontinuerligt, helt syntetiserat körljud för provkörningen (Web Audio, inga ljudfiler):
 * motor (illustrativ 12-stegs växling), VEB+/motorbroms, däckskrik/snöfras vid sladd eller hjulspinn,
 * grusvägsknaster, vattenstänk, backvarnare och tryckluftspys vid inbromsning till stopp. Respekterar alltid ljud-av-inställningen.
 */
export function createDriveAudio(): DriveAudio {
  let started = false;
  let disposed = false;
  let master: GainNode | null = null;
  let eng1: OscillatorNode | null = null;
  let eng2: OscillatorNode | null = null;
  let engFilter: BiquadFilterNode | null = null;
  let engGain: GainNode | null = null;
  let turboOsc: OscillatorNode | null = null;
  let turboGain: GainNode | null = null;
  let retOsc: OscillatorNode | null = null;
  let retGain: GainNode | null = null;
  let skidSrc: AudioBufferSourceNode | null = null;
  let skidFilter: BiquadFilterNode | null = null;
  let skidGain: GainNode | null = null;
  let windFilter: BiquadFilterNode | null = null;
  let windGain: GainNode | null = null;
  let fanFilter: BiquadFilterNode | null = null;
  let fanGain: GainNode | null = null;
  let gravelFilter: BiquadFilterNode | null = null;
  let gravelGain: GainNode | null = null;
  let gravelLowFilter: BiquadFilterNode | null = null;
  let gravelLowGain: GainNode | null = null;
  let sprayFilter: BiquadFilterNode | null = null;
  let sprayGain: GainNode | null = null;
  let v8SubOsc: OscillatorNode | null = null;
  let v8SubGain: GainNode | null = null;
  let lastBeep = 0;
  let lastAbsPulse = 0;
  let lastAirWarn = 0;
  let wasBrakingFast = false;
  let lastGear: number | null = null;
  let peakBoostHeld = 0;
  let lastDumpAt = 0;

  const ensureStart = () => {
    if (started || disposed) return;
    const a = ac();
    if (!a) return;
    try {
      master = a.createGain();
      master.gain.setValueAtTime(0.0001, a.currentTime);
      master.connect(a.destination);

      // Motor: sågtand + sub-triangel genom lågpassfilter
      engFilter = a.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 210;
      engFilter.Q.value = 1.1;
      engGain = a.createGain();
      engGain.gain.value = 0.09;
      engFilter.connect(engGain).connect(master);

      eng1 = a.createOscillator();
      eng1.type = 'sawtooth';
      eng1.frequency.value = 46;
      eng1.connect(engFilter);

      eng2 = a.createOscillator();
      eng2.type = 'triangle';
      eng2.frequency.value = 23;
      eng2.connect(engFilter);

      // Extra subharmonisk tvärplans-puls för 90° V8-motorer (slås bara upp när engineCylinders === 8)
      v8SubGain = a.createGain();
      v8SubGain.gain.value = 0.0001;
      v8SubOsc = a.createOscillator();
      v8SubOsc.type = 'sawtooth';
      v8SubOsc.frequency.value = 31;
      v8SubOsc.connect(v8SubGain).connect(engFilter);

      // Turbo-vissling vid last och högt varvtal
      turboGain = a.createGain();
      turboGain.gain.value = 0.0001;
      turboOsc = a.createOscillator();
      turboOsc.type = 'sine';
      turboOsc.frequency.value = 1400;
      turboOsc.connect(turboGain).connect(master);

      // Hjälpbroms (VEB+): råare kompressionston genom bandpassfilter
      const retFilter = a.createBiquadFilter();
      retFilter.type = 'bandpass';
      retFilter.frequency.value = 210;
      retFilter.Q.value = 1.6;
      retGain = a.createGain();
      retGain.gain.value = 0.0001;
      retOsc = a.createOscillator();
      retOsc.type = 'sawtooth';
      retOsc.frequency.value = 80;
      retOsc.connect(retFilter).connect(retGain).connect(master);

      // Sladd och hjulspinn: loopande vitt brus genom bandpassfilter
      const len = Math.floor(a.sampleRate * 1.5);
      const buf = a.createBuffer(1, len, a.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
      skidSrc = a.createBufferSource();
      skidSrc.buffer = buf;
      skidSrc.loop = true;
      skidFilter = a.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 1200;
      skidFilter.Q.value = 2.2;
      skidGain = a.createGain();
      skidGain.gain.value = 0.0001;
      skidSrc.connect(skidFilter).connect(skidGain).connect(master);

      // Lågfrekvent vindbrus (återanvänder brusbufferten via eget lågpassfilter)
      windFilter = a.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 260;
      windFilter.Q.value = 0.7;
      windGain = a.createGain();
      windGain.gain.value = 0.0001;
      skidSrc.connect(windFilter).connect(windGain).connect(master);

      // Visko-kylfläktbrus (hörs tydligt när motorn blir varm i tunga uppförsbackar)
      fanFilter = a.createBiquadFilter();
      fanFilter.type = 'bandpass';
      fanFilter.frequency.value = 420;
      fanFilter.Q.value = 1.05;
      fanGain = a.createGain();
      fanGain.gain.value = 0.0001;
      skidSrc.connect(fanFilter).connect(fanGain).connect(master);

      // Grusvägsknaster & lågt rullmuller (återanvänder samma brusbuffert – noll extra AudioBuffer)
      gravelFilter = a.createBiquadFilter();
      gravelFilter.type = 'bandpass';
      gravelFilter.frequency.value = 2100;
      gravelFilter.Q.value = 0.85;
      gravelGain = a.createGain();
      gravelGain.gain.value = 0.0001;
      skidSrc.connect(gravelFilter).connect(gravelGain).connect(master);

      gravelLowFilter = a.createBiquadFilter();
      gravelLowFilter.type = 'bandpass';
      gravelLowFilter.frequency.value = 195;
      gravelLowFilter.Q.value = 0.9;
      gravelLowGain = a.createGain();
      gravelLowGain.gain.value = 0.0001;
      skidSrc.connect(gravelLowFilter).connect(gravelLowGain).connect(master);

      // Vatten- och regnstänkbrus (våt asfalt, E4 kustregnskur & vattenbassäng)
      sprayFilter = a.createBiquadFilter();
      sprayFilter.type = 'bandpass';
      sprayFilter.frequency.value = 1150;
      sprayFilter.Q.value = 0.65;
      sprayGain = a.createGain();
      sprayGain.gain.value = 0.0001;
      skidSrc.connect(sprayFilter).connect(sprayGain).connect(master);

      const now = a.currentTime;
      eng1.start(now);
      eng2.start(now);
      v8SubOsc.start(now);
      turboOsc.start(now);
      retOsc.start(now);
      skidSrc.start(now);
      started = true;
    } catch {
      /* ljud stöds inte */
    }
  };

  const update = (s: DriveAudioState) => {
    if (disposed) return;
    if (muted) {
      if (master && ctx) master.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.06);
      return;
    }
    ensureStart();
    if (!started || !ctx || !master || !eng1 || !eng2 || !engFilter || !engGain || !turboOsc || !turboGain || !retOsc || !retGain || !skidFilter || !skidGain) return;
    try {
      const now = ctx.currentTime;
      master.gain.setTargetAtTime(1, now, 0.08);
      const spd = Math.abs(s.speed_ms);
      // Använd faktiskt motorvarvtal från drive.ts växellåda när det finns
      let rpm = s.rpm ?? 650;
      if (s.rpm === undefined) {
        if (s.reverse) {
          rpm = 700 + Math.min(1, spd / 2.5) * 750;
        } else {
          const gearSpeeds = [2.2, 3.6, 5.2, 7.0, 9.0, 11.2, 13.6, 16.0, 18.5, 21.0, 23.2, 25.5];
          let g = 0;
          while (g < gearSpeeds.length - 1 && spd > gearSpeeds[g]!) g++;
          const lo = g === 0 ? 0 : gearSpeeds[g - 1]! * 0.72;
          const hi = gearSpeeds[g]!;
          const frac = Math.max(0, Math.min(1, (spd - lo) / Math.max(0.5, hi - lo)));
          rpm = 650 + frac * 1150 + s.throttle * 180;
        }
      }
      // Distinkt tändordning: 90° V8 (4:e ordningen + mullrig 1,5:e/2:a subharmonisk) vs rak 6:a (3:e ordningen)
      const isV8 = s.engineCylinders === 8;
      const fBase = isV8 ? 36 + (rpm / 2200) * 84 : 32 + (rpm / 2200) * 68;
      eng1.frequency.setTargetAtTime(fBase, now, 0.05);
      eng2.frequency.setTargetAtTime(isV8 ? fBase * 0.375 : fBase * 0.5, now, 0.05);
      if (v8SubOsc && v8SubGain) {
        v8SubOsc.frequency.setTargetAtTime(fBase * 0.625, now, 0.05);
        v8SubGain.gain.setTargetAtTime(isV8 ? 0.42 + s.throttle * 0.25 : 0.0001, now, 0.08);
      }
      engFilter.frequency.setTargetAtTime(
        (isV8 ? 155 : 175) + s.throttle * (isV8 ? 310 : 340) + (rpm / 2200) * 180,
        now,
        0.07,
      );
      engGain.gain.setTargetAtTime(0.065 + s.throttle * 0.065 + Math.min(0.03, spd * 0.002), now, 0.08);

      // Visko-kylfläktbrus när kylvätskan passerat 96 °C
      if (fanFilter && fanGain) {
        const fanOn = Boolean(s.fanActive);
        const rpmScale = Math.max(0.45, Math.min(1.4, rpm / 1500));
        fanFilter.frequency.setTargetAtTime(340 + rpmScale * 260, now, 0.15);
        fanGain.gain.setTargetAtTime(fanOn ? 0.022 * rpmScale : 0.0001, now, 0.28);
      }

      // I-Shift / Opticruise växlingsklonk (split vs range 6 ↔ 7)
      if (s.gear !== undefined) {
        if (lastGear !== null && s.gear !== lastGear && spd > 0.6) {
          const crossedRange =
            Boolean(s.isRangeShift) ||
            (lastGear >= 1 && s.gear >= 1 && ((lastGear <= 6 && s.gear >= 7) || (lastGear >= 7 && s.gear <= 6)));
          sfx.gearShift(Math.abs(s.gear - lastGear) >= 2, crossedRange);
        }
        lastGear = s.gear;
      }

      // Turbo-vissling när motorn laddar + mjuk avlastningssuck vid gassläpp från högt laddtryck
      const boost =
        s.turboBoost !== undefined
          ? s.throttle > 0.08
            ? s.turboBoost
            : s.turboBoost * 0.4
          : s.throttle > 0.25 && rpm > 1050
            ? s.throttle * Math.min(1, (rpm - 1000) / 900)
            : 0;
      if (boost > peakBoostHeld) peakBoostHeld = boost;
      if (s.throttle < 0.08 && peakBoostHeld > 0.68 && now - lastDumpAt > 0.8) {
        lastDumpAt = now;
        peakBoostHeld = 0;
        hiss(0.19, 0.028, 1950);
      } else if (s.throttle < 0.08) {
        peakBoostHeld *= 0.92;
      }
      turboOsc.frequency.setTargetAtTime(1220 + (rpm / 2200) * 1350 + boost * 320, now, 0.08);
      turboGain.gain.setTargetAtTime(boost > 0.08 ? 0.0095 * boost : 0.0001, now, 0.1);

      // Hjälpbroms (VEB+, steg 1–3 ger gradvis råare dekompressionsbromston)
      const retLvl = s.retarderLevel !== undefined ? (s.retarderActive ? Math.max(0.25, s.retarderLevel) : 0) : s.retarderActive ? 1 : 0;
      retOsc.frequency.setTargetAtTime(fBase * (1.28 + 0.22 * retLvl), now, 0.05);
      retGain.gain.setTargetAtTime(retLvl > 0.02 ? 0.045 + 0.075 * retLvl : 0.0001, now, 0.06);

      // Sladd / hjulspinn
      const slipOn = (s.skidding && spd > 1.2) || s.wheelspin;
      skidFilter.frequency.setTargetAtTime(s.snowOrIce ? 520 : 1220, now, 0.08);
      skidFilter.Q.setTargetAtTime(s.snowOrIce ? 0.8 : 2.3, now, 0.08);
      skidGain.gain.setTargetAtTime(slipOn ? (s.snowOrIce ? 0.055 : 0.065) : 0.0001, now, 0.05);

      // Backvarnare (svensk standard: jämna pip i backväxeln)
      if (s.reverse && now - lastBeep > 0.72) {
        lastBeep = now;
        tone(1180, 0.24, 'sine', 0.045);
      }

      // Mekaniskt ABS/EBS-ventilpulsande (~11 Hz) vid ABS-, ESC- eller RSP-ingrepp
      if (s.absEscPulse && spd > 1.0 && now - lastAbsPulse > 0.09) {
        lastAbsPulse = now;
        tone(135, 0.045, 'triangle', 0.04, 0, 85);
      }

      // Hyttens lågtrycksvarnare vid bromslufttryck < 6,0 bar
      if (s.lowAirWarn && now - lastAirWarn > 0.85) {
        lastAirWarn = now;
        tone(940, 0.14, 'square', 0.035);
        tone(740, 0.14, 'square', 0.035, 0.15);
      }

      // Vindbrus i kuling / storm + fartvind
      if (windFilter && windGain) {
        const wEff = Math.hypot(s.windSpeed_ms ?? 0, spd * 0.55);
        const wInt = wEff > 9 ? Math.min(1, (wEff - 9) / 22) : 0;
        windFilter.frequency.setTargetAtTime(210 + wInt * 240, now, 0.12);
        windGain.gain.setTargetAtTime(wInt > 0 ? 0.032 * wInt : 0.0001, now, 0.14);
      }

      // Grusvägsknaster & rullmuller på skogsbilväg
      if (gravelFilter && gravelGain && gravelLowFilter && gravelLowGain) {
        const gLvl = Math.max(0, Math.min(1, s.gravelLevel ?? 0));
        gravelFilter.frequency.setTargetAtTime(1650 + gLvl * 1200, now, 0.1);
        gravelGain.gain.setTargetAtTime(gLvl > 0.01 ? 0.026 * gLvl : 0.0001, now, 0.12);
        gravelLowFilter.frequency.setTargetAtTime(175 + gLvl * 85, now, 0.1);
        gravelLowGain.gain.setTargetAtTime(gLvl > 0.01 ? 0.036 * gLvl : 0.0001, now, 0.12);
      }

      // Vatten- och regnstänkbrus på våt asfalt, i regnskur & genom vattenbassäng
      if (sprayFilter && sprayGain) {
        const sLvl = Math.max(0, Math.min(1, s.wetSprayLevel ?? 0));
        sprayFilter.frequency.setTargetAtTime(820 + sLvl * 1130, now, 0.1);
        sprayGain.gain.setTargetAtTime(sLvl > 0.01 ? 0.034 * sLvl : 0.0001, now, 0.1);
      }

      // Tryckluftspys när bilen bromsas ned till stillastående
      if (s.brake > 0.15 && spd > 1.5) wasBrakingFast = true;
      else if (wasBrakingFast && spd < 0.08) {
        wasBrakingFast = false;
        sfx.air();
      }
    } catch {
      /* ljud stöds inte */
    }
  };

  const dispose = () => {
    disposed = true;
    try {
      eng1?.stop();
      eng2?.stop();
      v8SubOsc?.stop();
      turboOsc?.stop();
      retOsc?.stop();
      skidSrc?.stop();
      master?.disconnect();
    } catch {
      /* redan stoppat */
    }
    master = eng1 = eng2 = v8SubOsc = v8SubGain = engFilter = engGain = turboOsc = turboGain = retOsc = retGain = skidSrc = skidFilter = skidGain = windFilter = windGain = fanFilter = fanGain = gravelFilter = gravelGain = gravelLowFilter = gravelLowGain = sprayFilter = sprayGain = null;
  };

  return { update, dispose };
}
