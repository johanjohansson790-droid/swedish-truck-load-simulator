/**
 * Samlad fordons- och hel-ekipagedynamik för Dynamikfliken (`DynamicsPanel`).
 *
 * Ren TypeScript-modul (noll React/Three.js):
 *  - Samlar backtagning, motorbroms (VEB+), 6 km bromsvärme, uppförsbacke, transportenergi,
 *    vägslitage (ESAL), hantering (4-DOF), ramvridning, sidvind, däck, fjädring, skvalp,
 *    släpkombination (RWA / inskärning) och UNECE R13 bromskompatibilitet.
 *  - När dragstångssläp (inkl. egen släpprofil) eller 16,5–34,5 m HCT-fordonståg är kopplat
 *    räknas backtagning, motorbroms, bromsvärme, uppförsbacke, transportenergi, vägslitage (ESAL),
 *    IBC-skvalp och osäkrat gods över HELA fordonstågets verkliga bruttovikt och enheter.
 */
import { analyze, type AnalyzeOptions } from '../analysis';
import { DEFAULT_FLOOR_HEIGHT_M } from '../cargo/scenario';
import type { CargoItem } from '../cargo/types';
import type { EkipageAnalysis, HctCombinationAnalysis } from '../trailerUnit';
import { MANUAL_SOURCE } from '../vehicles/registry';
import { customTrailerToSpec, type CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';
import { computeHandlingMetrics, type HandlingMetrics } from './inertia';
import { HCT_PRESETS } from './multiArticulation';
import { analyzeBrakeCompatibility, type BrakeCompatibilityResult } from './pneumatics';
import {
  brakeLimit,
  cargoForwardLimit,
  cargoLateralLimit,
  cruiseEnergyBudget,
  downhillAuxBrakeHold,
  downhillBrakePower,
  roadWearEsal,
  tractionComparison,
  uphillBalanceSpeed,
  type AuxBrakeHold,
  type CruiseEnergyBudget,
  type DownhillThermal,
  type RoadWearEsal,
  type TractionComparison,
  type UphillSpeed,
} from './road';
import type { SecuringResult } from './securing';
import { analyzeSlosh, type SloshSummary } from './slosh';
import { rolloverWithRoll, torsionalRolloverThreshold, type Rollover, type TorsionalRollover } from './stability';
import { analyzeSuspension, type SuspensionSummary } from './suspension';
import { analyzeTrailerCombination, TRAILER_PRESETS, type TrailerAnalytics, type TrailerSpec } from './trailer';
import { euTurningCircle, turningScrub, type EuTurningCheck, type TurningScrub } from './turning';
import {
  analyzeBlowout,
  analyzeHydroplaning,
  analyzeSplitMu,
  computeTyreDeflection,
  parseTyreSize,
  type BlowoutAnalysisSummary,
  type HydroplaningSummary,
  type SplitMuSummary,
} from './tyres';
import { analyzeCrosswind, type CrosswindSummary } from './wind';

export interface TrainCargoUnitInput {
  unitId: string;
  unitLabel: string;
  items: CargoItem[];
  securing: SecuringResult;
  lashed: Set<string>;
}

export interface TrainCargoLimits {
  cargoAy: { ay: number; reason: 'slide' | 'tip'; id: string; unitLabel?: string } | null;
  cargoAx: { ax: number; reason: 'slide' | 'tip'; id: string; unitLabel?: string } | null;
}

/**
 * Hitta mest begränsande osäkrat gods i sidled och längsled över samtliga lastbara enheter i ekipaget.
 * På skåplös dragbil + HCT (där dragbilen har 0 kollin) fångas osäkrat gods i S1/L1/S2 upp direkt.
 */
export function computeTrainCargoLimits(units: readonly TrainCargoUnitInput[]): TrainCargoLimits {
  let bestAy: TrainCargoLimits['cargoAy'] = null;
  let bestAx: TrainCargoLimits['cargoAx'] = null;
  const multi = units.length > 1;
  for (const u of units) {
    const ay = cargoLateralLimit(u.items, u.securing, u.lashed);
    if (ay && (!bestAy || ay.ay < bestAy.ay)) {
      bestAy = { ...ay, ...(multi ? { unitLabel: u.unitLabel } : {}) };
    }
    const ax = cargoForwardLimit(u.items, u.securing, u.lashed);
    if (ax && (!bestAx || ax.ax < bestAx.ax)) {
      bestAx = { ...ax, ...(multi ? { unitLabel: u.unitLabel } : {}) };
    }
  }
  return { cargoAy: bestAy, cargoAx: bestAx };
}

export interface DynamicsRollEst {
  lifted: boolean;
  range: { g: number; min: number; max: number };
  chosen: number;
  firstWheel: number | null;
  roll_deg: number | null;
  note: string;
}

export interface DynamicsTrainContext {
  kind: 'solo' | 'ekipage' | 'hct';
  label: string;
  gross_kg: number;
  tractorGross_kg: number;
  totalAxles: number;
  couplingText: string | null;
  driveShareOfTrain: number;
}

export interface DynamicsTrailerEntry extends TrailerAnalytics {
  isActiveAttached?: boolean;
}

export interface DynamicsBrakeCompatEntry {
  spec: TrailerSpec;
  ebs: BrakeCompatibilityResult | null;
  delayed: BrakeCompatibilityResult | null;
  isActiveAttached?: boolean;
}

export interface DynamicsSummary {
  trainContext: DynamicsTrainContext;
  traction: TractionComparison;
  retard_kW: number | null;
  auxBrake: string | null;
  power_kW: number | null;
  curve: { rpm: number; kW: number }[] | null;
  rpm: number | null;
  rollEst: DynamicsRollEst | null;
  hold: { slopePct: number; r: AuxBrakeHold | null }[];
  thermal: { slopePct: number; speed_kmh: number; distance_km: number; r: DownhillThermal }[];
  uphill: { slopePct: number; r: UphillSpeed | null }[];
  rollRigid: number | null;
  rollWith: number | null;
  rollTorsion: TorsionalRollover;
  brake: { decel: number; axle: string } | null;
  roadMu: number;
  turning: EuTurningCheck | null;
  scrub: TurningScrub | null;
  energy: CruiseEnergyBudget | null;
  wear: RoadWearEsal;
  wearLifted: RoadWearEsal | null;
  /** Totalt vägslitage (ESAL) över samtliga aktiva axlar i hela fordonståget, null vid solokörning */
  trainWear: RoadWearEsal | null;
  handling: HandlingMetrics;
  handlingLifted: HandlingMetrics | null;
  slosh: SloshSummary;
  trailers: DynamicsTrailerEntry[];
  crosswind: CrosswindSummary | null;
  tyres: {
    id: string;
    twin: boolean;
    lifted: boolean;
    deflection_mm: number;
    contactLength_mm: number;
    meanPressure_kPa: number;
  }[];
  splitMu: SplitMuSummary | null;
  blowout: BlowoutAnalysisSummary | null;
  hydroplaning: HydroplaningSummary;
  suspension: SuspensionSummary;
  brakeCompat: DynamicsBrakeCompatEntry[];
}

export interface DynamicsSummaryInput {
  vehicle: VehicleProfile;
  items: CargoItem[];
  heavyOpts: Pick<AnalyzeOptions, 'roadClass' | 'lifted' | 'extraLoads' | 'doubleDeck' | 'thermoWall'>;
  rollover: Rollover;
  rollEst: DynamicsRollEst | null;
  roadMu: number;
  dynRpm: number | null;
  ekipage?: EkipageAnalysis | null;
  activeCustomTrailer?: CustomTrailerProfile | null;
  trailerItems?: CargoItem[];
  hctAnalysis?: HctCombinationAnalysis | null;
  hctUnitItems?: Record<string, CargoItem[]>;
}

export function computeDynamicsSummary(inp: DynamicsSummaryInput): DynamicsSummary {
  const { vehicle, items, heavyOpts, rollover, rollEst, roadMu, dynRpm, ekipage, activeCustomTrailer, hctAnalysis } = inp;
  const dyn = vehicle.dynamics ?? null;
  const baseAn = analyze(vehicle, items, { ...heavyOpts, samples: 0 });
  const tractorGross = baseAn.gross.nominal;
  const axleMap = Object.fromEntries(baseAn.axles.map((a) => [a.id, a.load]));

  // Samlad fordonstågskontext & verklig bruttovikt för backtagning, motorbroms, bromsvärme, energi & vägslitage
  const effectiveGross = hctAnalysis
    ? hctAnalysis.multiCombination.trainGross_kg
    : ekipage
      ? ekipage.combination.trainGross_kg
      : tractorGross;
  const trainMassArg = hctAnalysis || ekipage ? effectiveGross : undefined;

  const driveStaticKg = vehicle.axles
    .filter((a) => a.driven)
    .reduce((s, a) => {
      const r = baseAn.axles.find((x) => x.id === a.id);
      return s + (r && !r.lifted ? r.load : 0);
    }, 0);

  const tractorActiveAxles = baseAn.axles.filter((a) => !a.lifted).length;
  let totalAxles = tractorActiveAxles;
  const allTrainAxles: { id: string; load_kg: number; lifted?: boolean }[] = baseAn.axles.map((a) => ({
    id: a.id,
    load_kg: a.load,
    lifted: a.lifted,
  }));

  if (ekipage) {
    for (const a of ekipage.trailerAnalysis.axles) {
      if (a.id === 'K') continue;
      if (!a.lifted) totalAxles++;
      allTrainAxles.push({ id: `Släp ${a.id}`, load_kg: a.load, lifted: a.lifted });
    }
  } else if (hctAnalysis) {
    for (let idx = 0; idx < hctAnalysis.units.length; idx++) {
      const u = hctAnalysis.units[idx]!;
      if (u.analysis) {
        for (const a of u.analysis.axles) {
          if (a.id === 'K') continue;
          if (!a.lifted) totalAxles++;
          allTrainAxles.push({ id: `${u.spec.id} ${a.id}`, load_kg: a.load, lifted: a.lifted });
        }
      } else {
        const cUnit = hctAnalysis.cascade.units[idx];
        const perAxle = cUnit?.perAxleLoads_kg ?? [];
        for (let k = 0; k < perAxle.length; k++) {
          totalAxles++;
          allTrainAxles.push({ id: `${u.spec.id} A${k + 1}`, load_kg: perAxle[k]!, lifted: false });
        }
      }
    }
  }

  const trainContext: DynamicsTrainContext = hctAnalysis
    ? {
        kind: 'hct',
        label: `${vehicle.registration} + ${HCT_PRESETS[hctAnalysis.presetId].short}`,
        gross_kg: effectiveGross,
        tractorGross_kg: tractorGross,
        totalAxles,
        couplingText:
          vehicle.category === 'tractor'
            ? `U = ${Math.round(hctAnalysis.cascade.tractorCouplingLoad_kg).toLocaleString('sv-SE')} kg`
            : `S = ${Math.round(hctAnalysis.cascade.tractorCouplingLoad_kg).toLocaleString('sv-SE')} kg`,
        driveShareOfTrain: effectiveGross > 0 ? driveStaticKg / effectiveGross : 0,
      }
    : ekipage
      ? {
          kind: 'ekipage',
          label: `${vehicle.registration} + ${ekipage.isCustomTrailer ? ekipage.trailerProfile.registration : ekipage.trailerProfile.model}`,
          gross_kg: effectiveGross,
          tractorGross_kg: tractorGross,
          totalAxles,
          couplingText:
            ekipage.trailerProfile.category === 'full_trailer'
              ? 'Fullsläp (S = 0 kg)'
              : `S = ${Math.round(ekipage.couplingLoad_kg).toLocaleString('sv-SE')} kg`,
          driveShareOfTrain: effectiveGross > 0 ? driveStaticKg / effectiveGross : 0,
        }
      : {
          kind: 'solo',
          label: vehicle.registration,
          gross_kg: tractorGross,
          tractorGross_kg: tractorGross,
          totalAxles,
          couplingText: null,
          driveShareOfTrain: tractorGross > 0 ? driveStaticKg / tractorGross : 0,
        };

  const curve = dyn?.engineBrakeCurve ?? null;
  const manualEngineBrake = vehicle.provenance['powertrain.engineBrake_kW']?.source === MANUAL_SOURCE;
  const point = !manualEngineBrake && curve && dynRpm !== null ? curve.find((p) => p.rpm === dynRpm) : null;
  const retard = point ? point.kW : (vehicle.powertrain?.engineBrake_kW ?? null);
  const rigid = rollover.leftTurn === null || rollover.rightTurn === null ? null : Math.min(rollover.leftTurn, rollover.rightTurn);

  const traction = tractionComparison(vehicle, items, heavyOpts, roadMu, trainMassArg);
  const hold = [4, 6, 8, 10].map((slopePct) => ({
    slopePct,
    r: downhillAuxBrakeHold(vehicle, items, heavyOpts, retard, slopePct, roadMu, undefined, trainMassArg),
  }));
  const frontArea =
    vehicle.dimensions?.width_mm && vehicle.dimensions?.height_mm
      ? (vehicle.dimensions.width_mm / 1000) * (vehicle.dimensions.height_mm / 1000)
      : null;
  const thermal = [
    [6, 60],
    [8, 70],
    [10, 60],
  ].map(([slopePct, speed_kmh]) => {
    const h = hold.find((x) => x.slopePct === slopePct)?.r ?? null;
    return {
      slopePct: slopePct!,
      speed_kmh: speed_kmh!,
      distance_km: 6,
      r: downhillBrakePower(effectiveGross, slopePct!, speed_kmh!, {
        retard_kW: retard,
        driveGrip_N: h?.driveGrip_N ?? null,
        frontArea_m2: frontArea,
        distance_km: 6,
      }),
    };
  });

  const tag = vehicle.axles.find((x) => x.liftable && !x.driven && !heavyOpts.lifted.includes(x.id));
  const liftedAn = tag ? analyze(vehicle, items, { ...heavyOpts, lifted: [...heavyOpts.lifted, tag.id], samples: 0 }) : null;
  const handling = computeHandlingMetrics(vehicle, items, baseAn, heavyOpts.lifted);
  const floorH = vehicle.cargoSpace.floorHeight_mm != null ? vehicle.cargoSpace.floorHeight_mm / 1000 : DEFAULT_FLOOR_HEIGHT_M;
  const wbM = (baseAn.theoreticalWheelbase ?? vehicle.axles.at(-1)!.position_mm) / 1000;
  const hitchM =
    (vehicle.coupling?.position_mm ?? (vehicle.axles.at(-1)!.position_mm + (vehicle.rearOverhang_mm ?? 2600))) / 1000;

  // Bygg släplista: inkludera ev. aktivt kopplat släp (inkl. egen släpprofil!) överst med verklig vikt
  const activeAttachedSpec: TrailerSpec | null = ekipage
    ? (() => {
        const baseSpec = activeCustomTrailer
          ? customTrailerToSpec(activeCustomTrailer)
          : TRAILER_PRESETS[ekipage.trailerId];
        const actualMass = Math.max(1000, ekipage.trailerAnalysis.gross.nominal);
        return {
          ...baseSpec,
          short: ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} (kopplat)` : `${baseSpec.short} (kopplat)`,
          mass_kg: actualMass,
        };
      })()
    : null;

  const trailerSpecs: Array<{ spec: TrailerSpec; isActive: boolean }> = [
    ...(activeAttachedSpec ? [{ spec: activeAttachedSpec, isActive: true }] : []),
    ...[TRAILER_PRESETS.box12, TRAILER_PRESETS.box18, TRAILER_PRESETS.full32, TRAILER_PRESETS.full38].map((spec) => ({
      spec,
      isActive: false,
    })),
  ];

  const trailers: DynamicsTrailerEntry[] = trailerSpecs.map(({ spec, isActive }) => ({
    ...analyzeTrailerCombination(tractorGross, wbM, hitchM, spec),
    isActiveAttached: isActive,
  }));

  const brakeCompat: DynamicsBrakeCompatEntry[] = trailerSpecs.map(({ spec, isActive }) => ({
    spec,
    ebs: analyzeBrakeCompatibility(tractorGross, spec.mass_kg, 4.5, 'ebs'),
    delayed: analyzeBrakeCompatibility(tractorGross, spec.mass_kg, 4.5, 'delayed'),
    isActiveAttached: isActive,
  }));

  const rollTorsion = torsionalRolloverThreshold(vehicle, items, heavyOpts);
  const frontTrackMm = vehicle.axles[0]?.trackWidth_mm ?? null;
  const driveTrackMm = vehicle.axles.find((x) => x.driven)?.trackWidth_mm ?? null;
  const crosswind =
    vehicle.dimensions?.length_mm != null &&
    vehicle.dimensions?.height_mm != null &&
    frontTrackMm != null &&
    driveTrackMm != null
      ? analyzeCrosswind(
          vehicle.dimensions.length_mm / 1000,
          vehicle.dimensions.height_mm / 1000,
          (vehicle.dimensions.length_mm / 1000) * 0.42,
          handling.mass.a_m,
          handling.mass.cog.z - handling.mass.rollArm_m,
          tractorGross,
          (frontTrackMm + driveTrackMm) / 2000,
        )
      : null;

  const tyres = vehicle.axles.map((ax) => {
    const res = baseAn.axles.find((a) => a.id === ax.id);
    const lifted = Boolean(res?.lifted);
    const parsed = parseTyreSize(ax.tyre?.size);
    const radiusM = (parsed?.diameter ?? 1.0) / 2;
    const twin = ax.twinTyres === true;
    const sideKg = lifted || !res ? 0 : Math.max(res.left ?? res.load / 2, res.right ?? res.load / 2);
    const defl = computeTyreDeflection(sideKg, radiusM, twin);
    return {
      id: ax.id,
      twin,
      lifted,
      deflection_mm: defl.deflection_m * 1000,
      contactLength_mm: defl.contactLength_m * 1000,
      meanPressure_kPa: defl.meanPressure_kPa,
    };
  });

  const knownTracks = vehicle.axles.map((a) => a.trackWidth_mm).filter((t): t is number => t != null && t > 500);
  const splitTrackM = knownTracks.length > 0 ? knownTracks.reduce((s, x) => s + x, 0) / knownTracks.length / 1000 : null;
  const frontStaticKg = baseAn.axles[0] && !baseAn.axles[0].lifted ? baseAn.axles[0].load : 0;
  const splitMu = analyzeSplitMu(tractorGross, frontStaticKg, driveStaticKg, splitTrackM, wbM, 0.8, 0.1);
  const frontTrackRaw = vehicle.axles[0]?.trackWidth_mm;
  const driveAxleObj = vehicle.axles.find((a) => a.driven);
  const driveTrackRaw = driveAxleObj?.trackWidth_mm;
  const blowout = analyzeBlowout(
    frontStaticKg,
    driveStaticKg,
    frontTrackRaw != null && frontTrackRaw > 500 ? frontTrackRaw / 1000 : null,
    driveTrackRaw != null && driveTrackRaw > 500 ? driveTrackRaw / 1000 : null,
    wbM,
    vehicle.axles[0]?.twinTyres === true,
    driveAxleObj?.twinTyres === true,
  );
  const hydroplaning = analyzeHydroplaning(tyres, 6);
  const suspension = analyzeSuspension(
    vehicle.axles.map((ax) => {
      const res = baseAn.axles.find((a) => a.id === ax.id);
      return {
        id: ax.id,
        load_kg: res?.load ?? 0,
        lifted: Boolean(res?.lifted),
        steered: ax.steered === true,
        driven: ax.driven === true,
        twin: ax.twinTyres === true,
      };
    }),
    80,
  );

  // Samla alla lastade kollin över hela fordonståget för IBC-skvalpanalys
  const allTrainItems: CargoItem[] = [
    ...items,
    ...(ekipage ? (inp.trailerItems ?? []) : []),
    ...(hctAnalysis
      ? hctAnalysis.units.flatMap((u) => (u.profile ? (inp.hctUnitItems?.[u.spec.id] ?? []) : []))
      : []),
  ];

  const wear = roadWearEsal(baseAn.axles.map((a) => ({ id: a.id, load_kg: a.load, lifted: a.lifted })));
  const trainWear = ekipage || hctAnalysis ? roadWearEsal(allTrainAxles) : null;

  return {
    trainContext,
    traction,
    retard_kW: retard,
    auxBrake: vehicle.powertrain?.auxBrake ?? null,
    power_kW: vehicle.powertrain?.power_kW ?? null,
    curve,
    rpm: point ? point.rpm : (curve?.find((p) => p.kW === retard)?.rpm ?? null),
    rollEst,
    hold,
    thermal,
    uphill: [4, 6, 8, 10].map((slopePct) => ({
      slopePct,
      r: uphillBalanceSpeed(vehicle, items, heavyOpts, slopePct, roadMu, { trainMass_kg: trainMassArg }),
    })),
    rollRigid: rigid,
    rollWith: rolloverWithRoll(
      rigid,
      rollover.cogHeight,
      dyn?.rollRate_degPerG ?? null,
      dyn?.rollAxisHeight_mm != null ? dyn.rollAxisHeight_mm / 1000 : null,
    ),
    rollTorsion,
    brake: brakeLimit(vehicle, items, heavyOpts, roadMu, dyn?.brakeShares ?? null),
    roadMu,
    turning: euTurningCircle(vehicle, axleMap, heavyOpts.lifted),
    scrub: turningScrub(vehicle, axleMap, heavyOpts.lifted, roadMu),
    energy: cruiseEnergyBudget(vehicle, effectiveGross, 80, 0),
    wear,
    wearLifted: liftedAn?.ok ? roadWearEsal(liftedAn.axles.map((a) => ({ id: a.id, load_kg: a.load, lifted: a.lifted }))) : null,
    trainWear,
    handling,
    handlingLifted:
      tag && liftedAn?.ok ? computeHandlingMetrics(vehicle, items, liftedAn, [...heavyOpts.lifted, tag.id]) : null,
    slosh: analyzeSlosh(allTrainItems, effectiveGross, floorH, handling.mass.cog.z - handling.mass.rollArm_m),
    trailers,
    crosswind,
    tyres,
    splitMu,
    blowout,
    hydroplaning,
    suspension,
    brakeCompat,
  };
}
