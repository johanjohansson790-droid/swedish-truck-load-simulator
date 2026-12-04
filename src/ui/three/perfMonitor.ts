import type { GpuInfo } from './gpu';

export type PerfQuality = 'low' | 'medium' | 'high' | 'ultra';

export interface PerfRenderInfo {
  calls: number;
  triangles: number;
}

export interface PerfSnapshot {
  /** 'idle' = inga bildrutor ritade under senaste 1 s (0 % GPU vid kajen), 'active' = pågående rendering */
  mode: 'idle' | 'active';
  /** Genomsnittlig bildhastighet under aktiv rendering (0 i viloläge) */
  fps: number;
  /** 95:e percentilen för bildruteintervall [ms] under aktiv rendering (fångar mikrolagg) */
  p95FrameMs: number;
  /** Genomsnittlig CPU-tid inne i render()-anropet [ms] */
  avgRenderCpuMs: number;
  /** Senaste antal WebGL draw calls per bildruta */
  drawCalls: number;
  /** Senaste antal ritade trianglar per bildruta */
  triangles: number;
  /** Antal aktiva bildruteintervall i mätfönstret */
  sampleCount: number;
  /** Aktuell grafiknivå */
  quality: PerfQuality;
  /** Varningstext om aktiv rendering ligger ihållande under 30 FPS på Hög/Ultra */
  lowFpsWarning: string | null;
}

/** Efter 1 000 ms utan anrop till render() anses 3D-motorn vara i viloläge (0 % GPU). */
export const PERF_IDLE_TIMEOUT_MS = 1000;

/** Längre gap mellan två renderingar betyder en vila mellan interaktioner, inte en långsam bildruta. */
const MAX_ACTIVE_FRAME_GAP_MS = 250;
const WINDOW_SIZE = 60;
const LOW_FPS_THRESHOLD = 30;
const LOW_FPS_RECOVER_THRESHOLD = 33;
const LOW_FPS_HOLD_MS = 3000;
const MIN_SAMPLES_FOR_WARNING = 15;

/**
 * Passiv prestandamätare för demand-driven 3D-rendering.
 * Startar ALDRIG någon egen requestAnimationFrame-loop – matas enbart inifrån render().
 */
export class FramePerfTracker {
  private quality: PerfQuality;
  private readonly frameGaps: number[] = [];
  private readonly renderCpus: number[] = [];
  private lastRenderAt: number | null = null;
  private lastCalls = 0;
  private lastTriangles = 0;
  private lowFpsSince: number | null = null;

  constructor(quality: PerfQuality = 'high') {
    this.quality = quality;
  }

  setQuality(quality: PerfQuality): void {
    if (this.quality !== quality) {
      this.quality = quality;
      this.lowFpsSince = null;
    }
  }

  reset(quality?: PerfQuality): void {
    if (quality) this.quality = quality;
    this.frameGaps.length = 0;
    this.renderCpus.length = 0;
    this.lastRenderAt = null;
    this.lastCalls = 0;
    this.lastTriangles = 0;
    this.lowFpsSince = null;
  }

  /** Registrera en faktiskt ritad bildruta inifrån render(). */
  recordFrame(nowMs: number, renderCpuMs: number, info: PerfRenderInfo): void {
    if (this.lastRenderAt !== null) {
      const gap = nowMs - this.lastRenderAt;
      if (gap > 0 && gap <= MAX_ACTIVE_FRAME_GAP_MS) {
        this.frameGaps.push(gap);
        if (this.frameGaps.length > WINDOW_SIZE) this.frameGaps.shift();
      } else if (gap > PERF_IDLE_TIMEOUT_MS) {
        // Nytt aktivt skov efter viloläge – nollställ gamla intervall så mätvärdet speglar nuet
        this.frameGaps.length = 0;
        this.lowFpsSince = null;
      }
    }
    this.lastRenderAt = nowMs;
    const cpu = Math.max(0, Number.isFinite(renderCpuMs) ? renderCpuMs : 0);
    this.renderCpus.push(cpu);
    if (this.renderCpus.length > WINDOW_SIZE) this.renderCpus.shift();
    this.lastCalls = Math.max(0, Math.round(info.calls));
    this.lastTriangles = Math.max(0, Math.round(info.triangles));

    this.updateLowFpsState(nowMs);
  }

  private computeFps(): number {
    if (this.frameGaps.length === 0) return 0;
    let sum = 0;
    for (const g of this.frameGaps) sum += g;
    const avg = sum / this.frameGaps.length;
    return avg > 0 ? 1000 / avg : 0;
  }

  private computeP95(): number {
    if (this.frameGaps.length === 0) return 0;
    const sorted = [...this.frameGaps].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
    return sorted[idx]!;
  }

  private computeAvgCpu(): number {
    if (this.renderCpus.length === 0) return 0;
    let sum = 0;
    for (const c of this.renderCpus) sum += c;
    return sum / this.renderCpus.length;
  }

  private updateLowFpsState(nowMs: number): void {
    if (this.quality !== 'ultra' && this.quality !== 'high') {
      this.lowFpsSince = null;
      return;
    }
    if (this.frameGaps.length < MIN_SAMPLES_FOR_WARNING) return;
    const fps = this.computeFps();
    if (fps > 0 && fps < LOW_FPS_THRESHOLD) {
      if (this.lowFpsSince === null) this.lowFpsSince = nowMs;
    } else if (fps >= LOW_FPS_RECOVER_THRESHOLD) {
      this.lowFpsSince = null;
    }
  }

  snapshot(nowMs: number): PerfSnapshot {
    const isIdle = this.lastRenderAt === null || nowMs - this.lastRenderAt > PERF_IDLE_TIMEOUT_MS;
    if (isIdle) {
      this.lowFpsSince = null;
      return {
        mode: 'idle',
        fps: 0,
        p95FrameMs: 0,
        avgRenderCpuMs: this.computeAvgCpu(),
        drawCalls: this.lastCalls,
        triangles: this.lastTriangles,
        sampleCount: 0,
        quality: this.quality,
        lowFpsWarning: null,
      };
    }

    const fps = this.computeFps();
    const p95FrameMs = this.computeP95();
    const avgRenderCpuMs = this.computeAvgCpu();
    const warned =
      this.lowFpsSince !== null &&
      nowMs - this.lowFpsSince >= LOW_FPS_HOLD_MS &&
      (this.quality === 'ultra' || this.quality === 'high');

    return {
      mode: 'active',
      fps,
      p95FrameMs,
      avgRenderCpuMs,
      drawCalls: this.lastCalls,
      triangles: this.lastTriangles,
      sampleCount: this.frameGaps.length,
      quality: this.quality,
      lowFpsWarning: warned
        ? `Låg bildhastighet (${Math.round(fps)} FPS på ${this.quality === 'ultra' ? 'Ultra' : 'Hög'}). Sänk till ${this.quality === 'ultra' ? 'Hög eller Medel' : 'Medel'} i Inställningar för jämnare 60 FPS.`
        : null,
    };
  }
}

/** Kompakt svensk enradstext för FPS-/GPU-pillret i 3D-vyn. */
export function formatPerfHudSummary(snap: PerfSnapshot): string {
  if (snap.mode === 'idle') {
    return snap.drawCalls > 0 ? `Viloläge · 0 % GPU · ${snap.drawCalls} DC` : 'Viloläge · 0 % GPU';
  }
  const fpsStr = snap.fps > 0 ? `${Math.round(snap.fps)} FPS` : 'Aktiv';
  const p95Str =
    snap.p95FrameMs > 0
      ? `P95 ${snap.p95FrameMs.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ms`
      : `CPU ${snap.avgRenderCpuMs.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ms`;
  return `${fpsStr} · ${p95Str} · ${snap.drawCalls} DC`;
}

/** Svenska visningsnamn för grafiknivåerna. */
export const QUALITY_LABELS: Record<PerfQuality, string> = {
  low: 'Låg',
  medium: 'Medel',
  high: 'Hög',
  ultra: 'Ultra',
};

/** Rekommenderad nästa lägre grafiknivå vid ihållande låg FPS (< 30 FPS), eller null om redan Medel/Låg. */
export function recommendedStepDownQuality(q: PerfQuality): PerfQuality | null {
  if (q === 'ultra') return 'high';
  if (q === 'high') return 'medium';
  return null;
}

/** Kort rekommendation för grafiknivå utifrån detekterad GPU (inkl. RTX och Apple Silicon / iPad Pro). */
export function hardwarePresetHint(gpu: GpuInfo): string {
  const n = gpu.renderer ?? '';
  if (gpu.software) {
    return 'Rekommenderad grafiknivå: Låg (programvarurendering saknar GPU-acceleration).';
  }
  if (/Apple\s+M\d|Apple GPU/i.test(n)) {
    return 'Rekommenderad grafiknivå: Ultra eller Hög (Apple Silicon / iPad Pro hanterar n8ao och 2048-skuggor smidigt; välj Hög för extra marginal i 120 Hz).';
  }
  if (gpu.discrete) {
    return 'Rekommenderad grafiknivå: Ultra (dedikerat grafikkort – 4× MSAA, full n8ao och våta asfaltspeglingar med god marginal över 60 FPS).';
  }
  if (gpu.integrated) {
    return 'Rekommenderad grafiknivå: Medel eller Hög (inbyggd grafik).';
  }
  return 'Rekommenderad grafiknivå: Hög (standard). Sänk till Medel om du märker ojämn bildhastighet under provkörning.';
}
