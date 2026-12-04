import { describe, expect, it } from 'vitest';
import {
  FramePerfTracker,
  PERF_IDLE_TIMEOUT_MS,
  QUALITY_LABELS,
  formatPerfHudSummary,
  hardwarePresetHint,
  recommendedStepDownQuality,
} from '../src/ui/three/perfMonitor';

describe('FramePerfTracker (0 % vilo-GPU + P95 + låg-FPS-varning)', () => {
  it('rapporterar viloläge innan första bildrutan och efter 1 s tystnad', () => {
    const tracker = new FramePerfTracker('ultra');
    const initial = tracker.snapshot(100);
    expect(initial.mode).toBe('idle');
    expect(initial.fps).toBe(0);
    expect(initial.lowFpsWarning).toBeNull();
    expect(formatPerfHudSummary(initial)).toBe('Viloläge · 0 % GPU');

    // Rita några aktiva 60 FPS-rutor
    for (let i = 0; i < 10; i++) {
      tracker.recordFrame(1000 + i * 16.67, 2.5, { calls: 120, triangles: 45_000 });
    }
    const active = tracker.snapshot(1160);
    expect(active.mode).toBe('active');
    expect(active.fps).toBeGreaterThan(58);
    expect(active.fps).toBeLessThan(62);
    expect(active.drawCalls).toBe(120);
    expect(active.triangles).toBe(45_000);

    // Efter > 1 000 ms utan nya renderingar faller mätaren tillbaka till viloläge
    const idle = tracker.snapshot(1160 + PERF_IDLE_TIMEOUT_MS + 50);
    expect(idle.mode).toBe('idle');
    expect(idle.fps).toBe(0);
    expect(idle.lowFpsWarning).toBeNull();
    expect(formatPerfHudSummary(idle)).toContain('Viloläge · 0 % GPU');
    expect(formatPerfHudSummary(idle)).toContain('120 DC');
  });

  it('ignorerar långa vilogap mellan interaktioner så vilopauser inte ser ut som låg FPS', () => {
    const tracker = new FramePerfTracker('high');
    // Enskild rendering vid t=0, sedan paus 600 ms (fortfarande < 1000 ms), sedan 60 FPS
    tracker.recordFrame(0, 1.5, { calls: 80, triangles: 20_000 });
    tracker.recordFrame(600, 1.5, { calls: 80, triangles: 20_000 });
    for (let i = 1; i <= 20; i++) {
      tracker.recordFrame(600 + i * 16.67, 1.8, { calls: 80, triangles: 20_000 });
    }
    const snap = tracker.snapshot(950);
    expect(snap.mode).toBe('active');
    expect(snap.fps).toBeGreaterThan(58);
    expect(snap.p95FrameMs).toBeLessThan(20);
  });

  it('beräknar P95-bildrutetid korrekt vid mikrolagg', () => {
    const tracker = new FramePerfTracker('ultra');
    let t = 1000;
    tracker.recordFrame(t, 2, { calls: 100, triangles: 30_000 });
    for (let i = 0; i < 18; i++) {
      t += 16.67;
      tracker.recordFrame(t, 2, { calls: 100, triangles: 30_000 });
    }
    // 2 spikar på 48 ms bland 20 intervall (10 %) -> 95:e percentilen ska fånga spiken
    for (let i = 0; i < 2; i++) {
      t += 48;
      tracker.recordFrame(t, 14, { calls: 100, triangles: 30_000 });
    }
    const snap = tracker.snapshot(t + 10);
    expect(snap.p95FrameMs).toBeGreaterThanOrEqual(45);
    expect(formatPerfHudSummary(snap)).toContain('FPS');
    expect(formatPerfHudSummary(snap)).toContain('P95');
  });

  it('varnar endast vid ihållande < 30 FPS under minst 3 s på Hög/Ultra och återhämtar sig över 33 FPS', () => {
    const tracker = new FramePerfTracker('ultra');
    let t = 0;
    // 20 FPS (50 ms/ruta) under 2 s -> ingen varning ännu
    for (let i = 0; i <= 40; i++) {
      t = i * 50;
      tracker.recordFrame(t, 12, { calls: 180, triangles: 90_000 });
    }
    expect(tracker.snapshot(t).lowFpsWarning).toBeNull();

    // Fortsätt 20 FPS tills totalt > 4,5 s -> varning aktiveras
    for (let i = 41; i <= 95; i++) {
      t = i * 50;
      tracker.recordFrame(t, 12, { calls: 180, triangles: 90_000 });
    }
    const warned = tracker.snapshot(t);
    expect(warned.lowFpsWarning).toContain('Ultra');
    expect(warned.lowFpsWarning).toContain('Hög eller Medel');

    // På Medel/Låg ska ingen sänkningsvarning ges
    tracker.setQuality('medium');
    tracker.recordFrame(t + 50, 12, { calls: 180, triangles: 90_000 });
    expect(tracker.snapshot(t + 50).lowFpsWarning).toBeNull();

    // Tillbaka på Ultra med stabila 60 FPS ska varningen försvinna
    tracker.reset('ultra');
    let t2 = 10_000;
    for (let i = 0; i < 30; i++) {
      t2 += 16.67;
      tracker.recordFrame(t2, 2, { calls: 100, triangles: 40_000 });
    }
    expect(tracker.snapshot(t2).lowFpsWarning).toBeNull();
  });

  it('ger begriplig rekommendation för RTX 3070, iPad Pro (Apple M-serie), integrerad och mjukvara', () => {
    expect(hardwarePresetHint({ renderer: 'NVIDIA GeForce RTX 3070 Laptop GPU', software: false, integrated: false, discrete: true })).toContain('Ultra');
    expect(hardwarePresetHint({ renderer: 'Apple M5 GPU', software: false, integrated: false, discrete: true })).toContain('120 Hz');
    expect(hardwarePresetHint({ renderer: 'Intel(R) UHD Graphics', software: false, integrated: true, discrete: false })).toContain('Medel');
    expect(hardwarePresetHint({ renderer: 'Google SwiftShader', software: true, integrated: false, discrete: false })).toContain('Låg');
  });

  it('rekommenderar korrekt nedväxlingssteg (Ultra → Hög → Medel → null)', () => {
    expect(recommendedStepDownQuality('ultra')).toBe('high');
    expect(recommendedStepDownQuality('high')).toBe('medium');
    expect(recommendedStepDownQuality('medium')).toBeNull();
    expect(recommendedStepDownQuality('low')).toBeNull();
    expect(QUALITY_LABELS[recommendedStepDownQuality('ultra')!]).toBe('Hög');
    expect(QUALITY_LABELS[recommendedStepDownQuality('high')!]).toBe('Medel');
  });
});
