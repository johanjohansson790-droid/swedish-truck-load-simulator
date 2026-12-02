/**
 * Digital färdskrivare & Eco-Coach för ruttläget (ren TypeScript, noll UI/3D).
 *
 * Samplar fordonets färddata längs rutten (~1 punkt per 30 m, max 240 punkter) och räknar ut ett
 * handräkningsbart Eco- & Säkerhetsbetyg (0–100) i fyra delmått plus upp till 3 datadrivna
 * svenska körtips med exakt kilometerangivelse för Transportrapport 3.0.
 */
import type { RouteReport } from './route';

export interface RouteTelemetrySample {
  /** Båglängd längs rutten [m] */
  s: number;
  /** Tid sedan ruttstart [s] */
  t_s: number;
  speed_kmh: number;
  speedLimit_kmh: number;
  brakeTemp_C: number;
  latG: number;
  longG: number;
  combinedG: number;
  rpm: number;
  gear: number;
  vebActive: boolean;
  gradePct: number;
  throttle: number;
}

export interface RouteTelemetryRecorder {
  minStep_m: number;
  lastSampleS: number;
  samples: RouteTelemetrySample[];
}

export interface EcoCoachReport {
  /** Totalt Eco- & säkerhetsbetyg [0..100] */
  ecoScore: number;
  gradeLabel: 'Utmärkt' | 'Bra' | 'Godkänd' | 'Behöver slipas';
  /** 0–25: efterlevnad av hastighetsgränser inkl. TMA & ATK */
  speedDiscipline: number;
  /** 0–25: användning av VEB+ och sval bromstemperatur i nedförsbackar */
  downhillTechnique: number;
  /** 0–25: andel gaspådrag i gröna varvtalsfältet (1 000–1 550 rpm) */
  greenZoneDrivetrain: number;
  /** 0–25: mjuk kurvtagning/inbromsning (låg peak-g, noll godsskift) */
  cargoSmoothness: number;
  /** Andel av belastad körning i gröna fältet [0..100 %] */
  greenZonePct: number;
  /** Andel nedförsbacke med VEB+ aktiv [0..100 %] (null om ingen nedförsbacke samplades) */
  downhillVebPct: number | null;
  peakCombinedG: number;
  /** Upp till 3 konkreta datadrivna körtips på svenska */
  tips: string[];
  /** Sparade datapunkter för 3-kanals SVG-färdskrivare i Transportrapport 3.0 */
  samples: RouteTelemetrySample[];
}

export function createTelemetryRecorder(minStep_m = 30): RouteTelemetryRecorder {
  return {
    minStep_m: Math.max(5, minStep_m),
    lastSampleS: -1e9,
    samples: [],
  };
}

export function recordTelemetrySample(
  rec: RouteTelemetryRecorder,
  sample: RouteTelemetrySample,
  force = false,
): boolean {
  if (rec.samples.length >= 240) return false;
  if (!force && rec.samples.length > 0 && Math.abs(sample.s - rec.lastSampleS) < rec.minStep_m) {
    return false;
  }
  rec.lastSampleS = sample.s;
  rec.samples.push({
    s: Math.round(sample.s * 10) / 10,
    t_s: Math.round(sample.t_s * 10) / 10,
    speed_kmh: Math.round(sample.speed_kmh * 10) / 10,
    speedLimit_kmh: Math.round(sample.speedLimit_kmh),
    brakeTemp_C: Math.round(sample.brakeTemp_C),
    latG: Math.round(sample.latG * 1000) / 1000,
    longG: Math.round(sample.longG * 1000) / 1000,
    combinedG: Math.round(sample.combinedG * 1000) / 1000,
    rpm: Math.round(sample.rpm),
    gear: Math.round(sample.gear),
    vebActive: Boolean(sample.vebActive),
    gradePct: Math.round(sample.gradePct * 10) / 10,
    throttle: Math.round(sample.throttle * 100) / 100,
  });
  return true;
}

const fmtKm = (s: number) => `${(s / 1000).toFixed(1).replace('.', ',')} km`;

/**
 * Handräkningsbar analys av färdskrivarsampel + transportrapport → Eco- & Säkerhetsbetyg (0–100).
 */
export function analyzeRouteTelemetry(
  samples: readonly RouteTelemetrySample[],
  report: RouteReport,
): EcoCoachReport {
  // 1. Hastighetsföljsamhet (0–25)
  const moving = samples.filter((p) => p.speed_kmh >= 5);
  const compliant = moving.filter((p) => p.speed_kmh <= p.speedLimit_kmh + 3).length;
  const speedRatio = moving.length > 0 ? compliant / moving.length : 1;
  const speedViolCount = report.violations.filter(
    (v) => v.kind === 'speeding' || v.kind === 'speed_camera',
  ).length;
  const speedDiscipline = Math.max(0, Math.min(25, Math.round(speedRatio * 25 - speedViolCount * 5)));

  // 2. Motorbromsteknik i nedförsbacke (0–25)
  const downhill = samples.filter((p) => p.gradePct <= -2.0 && p.speed_kmh >= 20);
  const downhillVebRatio =
    downhill.length > 0 ? downhill.filter((p) => p.vebActive).length / downhill.length : 1;
  const downhillVebPct = downhill.length > 0 ? Math.round(downhillVebRatio * 100) : null;
  const peakBrake = Math.max(
    report.peakBrakeTemp_C,
    samples.reduce((m, p) => Math.max(m, p.brakeTemp_C), 60),
  );
  const brakeTempPenalty = peakBrake <= 260 ? 0 : Math.min(18, Math.round((peakBrake - 260) * 0.08));
  const downhillTechnique = Math.max(
    0,
    Math.min(25, Math.round(13 + downhillVebRatio * 12 - brakeTempPenalty)),
  );

  // 3. Drivlineeffektivitet – gröna varvtalsfältet 1 000–1 550 rpm (0–25)
  const driven = samples.filter((p) => p.speed_kmh >= 15 && p.throttle > 0.05 && p.rpm > 500);
  const inGreen = driven.filter((p) => p.rpm >= 1000 && p.rpm <= 1550).length;
  const greenRatio = driven.length > 0 ? inGreen / driven.length : 0.8;
  const greenZonePct = Math.round(greenRatio * 100);
  const greenZoneDrivetrain = Math.max(0, Math.min(25, Math.round(greenRatio * 25)));

  // 4. Lastskonsamhet – mjuka sid-/bromskrafter och noll godsskift (0–25)
  let peakCombinedG = report.peakCombinedG ?? 0;
  let peakGSample: RouteTelemetrySample | null = null;
  for (const p of samples) {
    if (p.combinedG > peakCombinedG) {
      peakCombinedG = p.combinedG;
      peakGSample = p;
    } else if (peakGSample == null && p.combinedG >= peakCombinedG && p.combinedG > 0) {
      peakGSample = p;
    }
  }
  const gPenalty = peakCombinedG <= 0.3 ? 0 : Math.min(18, Math.round((peakCombinedG - 0.3) * 40));
  const roughViolCount = report.violations.filter(
    (v) => v.kind === 'cargo_shift' || v.kind === 'frost_heave_speed',
  ).length;
  const cargoSmoothness = Math.max(0, Math.min(25, 25 - gPenalty - roughViolCount * 6));

  const ecoScore = speedDiscipline + downhillTechnique + greenZoneDrivetrain + cargoSmoothness;
  const gradeLabel: EcoCoachReport['gradeLabel'] =
    ecoScore >= 88 ? 'Utmärkt' : ecoScore >= 72 ? 'Bra' : ecoScore >= 52 ? 'Godkänd' : 'Behöver slipas';

  // Generera upp till 3 konkreta datadrivna körtips på svenska
  const tips: string[] = [];

  if (peakBrake > 310) {
    const hottest = samples.reduce<RouteTelemetrySample | null>(
      (best, p) => (!best || p.brakeTemp_C > best.brakeTemp_C ? p : best),
      null,
    );
    tips.push(
      hottest
        ? `Vid ${fmtKm(hottest.s)} (${hottest.gradePct.toFixed(1).replace('.', ',')} %) steg bromstemperaturen till ${Math.round(peakBrake)} °C – koppla in VEB+ [B] och växla ned tidigare före utförsbacken.`
        : `Hög bromstemperatur (${Math.round(peakBrake)} °C) – använd motorbromsen VEB+ [B] i nedförsbackarna för att spara bromsbelägg och undvika fading.`,
    );
  } else if (downhillVebPct != null && downhillVebPct >= 70) {
    tips.push(
      `Utmärkt utförskörning: VEB+ användes under ${downhillVebPct} % av nedförsbacken och höll bromsarna svala (${Math.round(peakBrake)} °C).`,
    );
  }

  const worstOver = samples.reduce<RouteTelemetrySample | null>((best, p) => {
    const over = p.speed_kmh - p.speedLimit_kmh;
    const bestOver = best ? best.speed_kmh - best.speedLimit_kmh : 3;
    return over > bestOver ? p : best;
  }, null);
  if (worstOver && worstOver.speed_kmh - worstOver.speedLimit_kmh > 5) {
    tips.push(
      `Vid ${fmtKm(worstOver.s)} höll du ${Math.round(worstOver.speed_kmh)} km/h på ${worstOver.speedLimit_kmh}-sträcka – använd farthållare [C] eller sänk farten före skyltar och TMA.`,
    );
  }

  if (peakCombinedG > 0.4) {
    tips.push(
      peakGSample
        ? `Hårdaste krafttoppen var ${peakCombinedG.toFixed(2).replace('.', ',')} g vid ${fmtKm(peakGSample.s)} – mjukare styr- och bromsrörelser skyddar gods och minskar däckslitaget.`
        : `Krafttopp ${peakCombinedG.toFixed(2).replace('.', ',')} g uppmätt – mjukare körstil sparar både däck och bräckligt gods.`,
    );
  }

  if (tips.length < 3) {
    if (greenZonePct >= 75) {
      tips.push(
        `Stark Eco-körning: ${greenZonePct} % av gaspådragen låg i gröna fältet (1 000–1 550 rpm) vilket ger låg specifik förbrukning.`,
      );
    } else if (driven.length >= 4) {
      tips.push(
        `Endast ${greenZonePct} % av gaspådragen låg i gröna fältet (1 000–1 550 rpm) – undvik höga varvtal vid acceleration för att kapa diesel-/LNG-notan.`,
      );
    }
  }

  return {
    ecoScore,
    gradeLabel,
    speedDiscipline,
    downhillTechnique,
    greenZoneDrivetrain,
    cargoSmoothness,
    greenZonePct,
    downhillVebPct,
    peakCombinedG: Math.round(peakCombinedG * 100) / 100,
    tips: tips.slice(0, 3),
    samples: [...samples],
  };
}
