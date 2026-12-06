/**
 * Kopplat hel-ekipage lossningsförlopp för Bil + Släp och 16,5–34,5 m HCT-fordonståg.
 *
 * Ren TypeScript-modul (noll React/Three.js):
 *  - Samlar samtliga unika stoppnummer över dragbil, släp respektive HCT-enheter (S1/L1/S2).
 *  - Utvärderar HELA fordonståget vid Avgång och efter varje stopp genom exakta `analyzeEkipage`
 *    respektive `analyzeHctCombination` (samples: 0), så att vertikal stödlast S, kingpin-kaskad U,
 *    drivaxelandel och kombinationskontroller (TrF 4 kap. 13 § / UNECE R55 / TSFS 2025:17) uppdateras exakt.
 *  - Ger konkreta svenska tips om lossningsordning (t.ex. om S blir negativ eller om drivaxelandelen
 *    faller under laggränsen när främre enhet lossas före bakre).
 */
import type { Analysis } from './analysis';
import { stopsByRowFromRear } from './cargo/bulk';
import type { DoubleDeckConfig } from './cargo/doubleDeck';
import type { RoadClass } from './cargo/scenario';
import type { ThermoWallConfig } from './cargo/thermoWall';
import type { CargoItem } from './cargo/types';
import type { HctPresetId } from './physics/multiArticulation';
import type { PointLoad } from './physics/types';
import { worst, type CheckStatus } from './regulations/evaluate';
import {
  analyzeEkipage,
  analyzeHctCombination,
  type HctEquipmentPremises,
  type LoadableTrailerId,
} from './trailerUnit';
import type { TrailerChassisOverride } from './vehicles/chassisLab';
import type { CustomSemiProfile } from './vehicles/semiBuilder';
import type { CustomTrailerProfile } from './vehicles/trailerBuilder';
import type { VehicleProfile } from './vehicles/types';

export interface TrainUnloadUnitStatus {
  unitId: string;
  label: string;
  gross_kg: number;
  remaining: number;
  legal: CheckStatus;
  techOver: boolean;
}

export interface TrainUnloadStep {
  /** null = Avgång (allt lastat) */
  stop: number | null;
  label: string;
  unloadedByUnit: { unitId: string; unitLabel: string; names: string[] }[];
  remainingTotal: number;
  trainGross_kg: number;
  tractorAnalysis: Analysis;
  couplingSymbol: 'S' | 'U' | null;
  couplingLoad_kg: number | null;
  negativeCoupling: boolean;
  driveShareOfTrain: number;
  driveShareStatus: CheckStatus;
  unitStatuses: TrainUnloadUnitStatus[];
  legal: CheckStatus;
  techOver: boolean;
  warnings: string[];
}

export interface TrainUnloadProblem {
  label: string;
  status: CheckStatus;
  category: 'legal' | 'technical' | 'coupling';
  checks: string[];
}

export interface TrainUnloadPlan {
  kind: 'ekipage' | 'hct';
  steps: TrainUnloadStep[];
  worstLegal: CheckStatus;
  worstTechnical: CheckStatus;
  problems: TrainUnloadProblem[];
  orderHints: string[];
}

export type TrainUnloadingInput =
  | {
      kind: 'ekipage';
      truck: VehicleProfile;
      truckItems: CargoItem[];
      trailerId: LoadableTrailerId;
      trailerItems: CargoItem[];
      roadClass: RoadClass;
      lifted: string[];
      couplingPos_m?: number | null;
      otherExtraLoads?: PointLoad[];
      trailerOverride?: TrailerChassisOverride | null;
      customTrailer?: CustomTrailerProfile | null;
      truckDoubleDeck?: DoubleDeckConfig | null;
      truckThermoWall?: ThermoWallConfig | null;
      trailerDoubleDeck?: DoubleDeckConfig | null;
      trailerThermoWall?: ThermoWallConfig | null;
    }
  | {
      kind: 'hct';
      tractor: VehicleProfile;
      tractorItems: CargoItem[];
      presetId: HctPresetId;
      unitItems: Record<string, CargoItem[]>;
      roadClass: RoadClass;
      lifted: string[];
      couplingPos_m?: number | null;
      hctPremises?: HctEquipmentPremises | null;
      customSemis?: Partial<Record<string, CustomSemiProfile>> | null;
    };

function remainingAfterStop(items: CargoItem[], stop: number | null): CargoItem[] {
  if (stop === null) return items.filter((i) => i.loaded);
  return items.filter((i) => i.loaded && (i.stop === null || i.stop > stop));
}

function unloadedAtStop(items: CargoItem[], stop: number): string[] {
  return items.filter((i) => i.loaded && i.stop === stop).map((i) => i.name);
}

function hasTechOver(a: Analysis | null): boolean {
  if (!a) return false;
  return (a.evaluation?.checks ?? []).some((c) => c.category === 'technical' && c.limit !== null && c.status === 'over');
}

function driveShareOf(tractor: VehicleProfile, tractorAnalysis: Analysis, trainGross_kg: number): number {
  if (!(trainGross_kg > 0)) return 0;
  const drivenIds = new Set(tractor.axles.filter((a) => a.driven).map((a) => a.id));
  const driveKg = tractorAnalysis.axles
    .filter((a) => drivenIds.has(a.id) && !a.lifted)
    .reduce((s, a) => s + a.load, 0);
  return driveKg / trainGross_kg;
}

export function trainUnloadingPlan(input: TrainUnloadingInput): TrainUnloadPlan | null {
  // Samla alla unika stoppnummer över samtliga enheter
  const stopSet = new Set<number>();
  if (input.kind === 'ekipage') {
    for (const i of input.truckItems) if (i.loaded && i.stop !== null) stopSet.add(i.stop);
    for (const i of input.trailerItems) if (i.loaded && i.stop !== null) stopSet.add(i.stop);
  } else {
    if (input.tractor.category !== 'tractor') {
      for (const i of input.tractorItems) if (i.loaded && i.stop !== null) stopSet.add(i.stop);
    }
    for (const list of Object.values(input.unitItems)) {
      for (const i of list) if (i.loaded && i.stop !== null) stopSet.add(i.stop);
    }
  }
  const stops = [...stopSet].sort((a, b) => a - b);
  if (stops.length === 0) return null;

  const stopSequence: (number | null)[] = [null, ...stops];
  const steps: TrainUnloadStep[] = [];
  const problems: TrainUnloadProblem[] = [];
  const hintSet = new Set<string>();
  let worstLegal: CheckStatus = 'ok';
  let worstTechnical: CheckStatus = 'ok';

  for (const s of stopSequence) {
    const label = s === null ? 'Avgång' : `Efter stopp ${s}`;

    if (input.kind === 'ekipage') {
      const remTruck = remainingAfterStop(input.truckItems, s);
      const remTrailer = remainingAfterStop(input.trailerItems, s);
      const unloadedByUnit: TrainUnloadStep['unloadedByUnit'] = [];
      if (s !== null) {
        const tNames = unloadedAtStop(input.truckItems, s);
        if (tNames.length) unloadedByUnit.push({ unitId: 'truck', unitLabel: input.truck.registration, names: tNames });
        const trNames = unloadedAtStop(input.trailerItems, s);
        if (trNames.length) {
          unloadedByUnit.push({
            unitId: 'trailer',
            unitLabel: input.customTrailer ? input.customTrailer.registration : 'Släp',
            names: trNames,
          });
        }
      }

      const pack = analyzeEkipage({
        truck: input.truck,
        truckItems: remTruck,
        trailerId: input.trailerId,
        trailerItems: remTrailer,
        roadClass: input.roadClass,
        lifted: input.lifted,
        couplingPos_m: input.couplingPos_m ?? null,
        samples: 0,
        otherExtraLoads: input.otherExtraLoads,
        trailerOverride: input.trailerOverride,
        customTrailer: input.customTrailer,
        truckDoubleDeck: input.truckDoubleDeck,
        truckThermoWall: input.truckThermoWall,
        trailerDoubleDeck: input.trailerDoubleDeck,
        trailerThermoWall: input.trailerThermoWall,
      });
      const ek = pack.ekipage;
      const trLegal = pack.truckAnalysis.evaluation?.legal ?? 'indeterminate';
      const trailerLegal = ek.trailerAnalysis.evaluation?.legal ?? 'indeterminate';
      const combLegal = ek.combination.legal;
      const stepLegal = worst(worst(trLegal, trailerLegal), combLegal);
      const trTech = hasTechOver(pack.truckAnalysis);
      const trailerTech = hasTechOver(ek.trailerAnalysis);
      const combTech = ek.combination.checks.some((c) => c.category === 'technical' && c.limit !== null && c.status === 'over');
      const stepTechOver = trTech || trailerTech || combTech;

      const isCenterAxle = ek.trailerProfile.category === 'center_axle_trailer';
      const couplingSymbol: 'S' | null = isCenterAxle ? 'S' : null;
      const couplingLoad_kg = isCenterAxle ? ek.couplingLoad_kg : null;
      const negativeCoupling = isCenterAxle && ek.couplingLoad_kg < -1e-3;
      const trainGross_kg = ek.combination.trainGross_kg;
      const ds = driveShareOf(input.truck, pack.truckAnalysis, trainGross_kg);
      const dsCheck = ek.combination.checks.find((c) => c.id.includes('driveShare') || c.id.includes('drive'));
      const driveShareStatus: CheckStatus = dsCheck?.status ?? 'ok';

      const warnings: string[] = [];
      if (negativeCoupling) {
        warnings.push(`Negativ stödlast S (${Math.round(ek.couplingLoad_kg)} kg) – släpkärran lyfter i dragkroken`);
        if (s !== null) {
          hintSet.add('Lossa bakre delen av centralaxelsläpet före framdelen så att stödlasten S inte blir negativ.');
        }
      }
      if (driveShareStatus === 'over') {
        warnings.push(`Drivaxelandel ${(ds * 100).toFixed(1).replace('.', ',')} % under kravet`);
        if (s !== null) {
          hintSet.add('Lossa släpet före dragbilen (eller spara tyngre gods på dragbilen) för att behålla tillräcklig drivaxelandel.');
        }
      }

      const unitStatuses: TrainUnloadUnitStatus[] = [
        {
          unitId: 'truck',
          label: input.truck.registration,
          gross_kg: pack.truckAnalysis.gross.nominal,
          remaining: remTruck.length,
          legal: trLegal,
          techOver: trTech,
        },
        {
          unitId: 'trailer',
          label: ek.isCustomTrailer ? ek.trailerProfile.registration : ek.trailerProfile.model,
          gross_kg: ek.trailerAnalysis.gross.nominal,
          remaining: remTrailer.length,
          legal: trailerLegal,
          techOver: trailerTech,
        },
      ];

      worstLegal = worst(worstLegal, stepLegal);
      if (stepTechOver) worstTechnical = 'over';

      // Samla konkreta problem för steget
      const badLegalLabels: string[] = [];
      for (const c of pack.truckAnalysis.evaluation?.checks ?? []) {
        if (c.category === 'legal' && (c.status === 'over' || c.status === 'indeterminate')) {
          badLegalLabels.push(`${input.truck.registration}: ${c.label.split(' (')[0]!}`);
        }
      }
      for (const c of ek.trailerAnalysis.evaluation?.checks ?? []) {
        if (c.category === 'legal' && (c.status === 'over' || c.status === 'indeterminate')) {
          badLegalLabels.push(`Släp: ${c.label.split(' (')[0]!}`);
        }
      }
      for (const c of ek.combination.checks) {
        if (c.category === 'legal' && (c.status === 'over' || c.status === 'indeterminate')) {
          badLegalLabels.push(c.label.split(' (')[0]!);
        }
      }
      if (stepLegal === 'over' || stepLegal === 'indeterminate') {
        problems.push({ label, status: stepLegal, category: 'legal', checks: badLegalLabels.slice(0, 4) });
      }
      if (stepTechOver) {
        const badTech = [
          ...(pack.truckAnalysis.evaluation?.checks ?? [])
            .filter((c) => c.category === 'technical' && c.limit !== null && c.status === 'over')
            .map((c) => `${input.truck.registration}: ${c.label}`),
          ...(ek.trailerAnalysis.evaluation?.checks ?? [])
            .filter((c) => c.category === 'technical' && c.limit !== null && c.status === 'over')
            .map((c) => `Släp: ${c.label}`),
          ...ek.combination.checks
            .filter((c) => c.category === 'technical' && c.limit !== null && c.status === 'over')
            .map((c) => c.label),
        ];
        problems.push({ label, status: 'over', category: 'technical', checks: badTech.slice(0, 4) });
      }
      if (negativeCoupling) {
        problems.push({
          label,
          status: 'over',
          category: 'coupling',
          checks: [`Negativ stödlast S (${Math.round(ek.couplingLoad_kg)} kg)`],
        });
      }

      steps.push({
        stop: s,
        label,
        unloadedByUnit,
        remainingTotal: remTruck.length + remTrailer.length,
        trainGross_kg,
        tractorAnalysis: pack.truckAnalysis,
        couplingSymbol,
        couplingLoad_kg,
        negativeCoupling,
        driveShareOfTrain: ds,
        driveShareStatus,
        unitStatuses,
        legal: stepLegal,
        techOver: stepTechOver,
        warnings,
      });
    } else {
      // HCT-fordonståg
      const remTractor = input.tractor.category === 'tractor' ? [] : remainingAfterStop(input.tractorItems, s);
      const remUnitItems: Record<string, CargoItem[]> = {};
      const unloadedByUnit: TrainUnloadStep['unloadedByUnit'] = [];
      if (s !== null && input.tractor.category !== 'tractor') {
        const tNames = unloadedAtStop(input.tractorItems, s);
        if (tNames.length) unloadedByUnit.push({ unitId: 'truck', unitLabel: input.tractor.registration, names: tNames });
      }
      for (const [uid, list] of Object.entries(input.unitItems)) {
        remUnitItems[uid] = remainingAfterStop(list, s);
        if (s !== null) {
          const uNames = unloadedAtStop(list, s);
          if (uNames.length) unloadedByUnit.push({ unitId: uid, unitLabel: uid, names: uNames });
        }
      }

      const hct = analyzeHctCombination({
        tractor: input.tractor,
        tractorItems: remTractor,
        presetId: input.presetId,
        unitItems: remUnitItems,
        roadClass: input.roadClass,
        lifted: input.lifted,
        couplingPos_m: input.couplingPos_m ?? null,
        samples: 0,
        equipmentPremises: input.hctPremises,
        customSemis: input.customSemis,
      });

      const tractorLegal = hct.tractorAnalysis.evaluation?.legal ?? 'indeterminate';
      let stepLegal = worst(worst(tractorLegal, hct.multiCombination.legal), hct.hct.status);
      let stepTechOver = hasTechOver(hct.tractorAnalysis);

      const unitStatuses: TrainUnloadUnitStatus[] = [
        {
          unitId: 'truck',
          label: input.tractor.registration,
          gross_kg: hct.tractorAnalysis.gross.nominal,
          remaining: remTractor.length,
          legal: tractorLegal,
          techOver: hasTechOver(hct.tractorAnalysis),
        },
      ];
      let remainingTotal = remTractor.length;

      for (const u of hct.units) {
        if (!u.analysis) continue;
        const uRem = (remUnitItems[u.spec.id] ?? []).length;
        remainingTotal += uRem;
        const uLeg = u.analysis.evaluation?.legal ?? 'indeterminate';
        const uTech = hasTechOver(u.analysis);
        stepLegal = worst(stepLegal, uLeg);
        if (uTech) stepTechOver = true;
        unitStatuses.push({
          unitId: u.spec.id,
          label: u.isCustom && u.registration ? `${u.spec.id} (${u.registration})` : u.spec.id,
          gross_kg: u.analysis.gross.nominal,
          remaining: uRem,
          legal: uLeg,
          techOver: uTech,
        });
      }

      const trainGross_kg = hct.multiCombination.trainGross_kg;
      const couplingSymbol: 'S' | 'U' = input.tractor.category === 'tractor' ? 'U' : 'S';
      const couplingLoad_kg = hct.cascade.tractorCouplingLoad_kg;
      const negativeCoupling = hct.cascade.hasNegativeCouplingLoad || couplingLoad_kg < -1e-3;
      const ds = driveShareOf(input.tractor, hct.tractorAnalysis, trainGross_kg);
      const dsCheck = hct.multiCombination.checks.find((c) => c.id.includes('driveShare') || c.id.includes('drive'));
      const driveShareStatus: CheckStatus = dsCheck?.status ?? 'ok';

      const warnings: string[] = [];
      if (negativeCoupling) {
        warnings.push('Negativ (lyftande) vertikal kopplingslast i kingpin-kaskaden');
        if (s !== null) {
          hintSet.add('Lossa bakre påhängsvagnen (t.ex. S2) och bakre rader före främre enheter för att undvika negativ kingpinlast.');
        }
      }
      if (driveShareStatus === 'over') {
        warnings.push(`Drivaxelandel ${(ds * 100).toFixed(1).replace('.', ',')} % under lagkravet`);
        if (s !== null) {
          hintSet.add('Lossa bakre enheten (S2) före främre (S1/L1) så att dragbilens drivaxlar behåller tillräcklig andel av tågvikten.');
        }
      }

      worstLegal = worst(worstLegal, stepLegal);
      if (stepTechOver) worstTechnical = 'over';

      const badLegalLabels: string[] = [];
      for (const c of hct.tractorAnalysis.evaluation?.checks ?? []) {
        if (c.category === 'legal' && (c.status === 'over' || c.status === 'indeterminate')) {
          badLegalLabels.push(`${input.tractor.registration}: ${c.label.split(' (')[0]!}`);
        }
      }
      for (const u of hct.units) {
        for (const c of u.analysis?.evaluation?.checks ?? []) {
          if (c.category === 'legal' && (c.status === 'over' || c.status === 'indeterminate')) {
            badLegalLabels.push(`${u.spec.id}: ${c.label.split(' (')[0]!}`);
          }
        }
      }
      for (const c of hct.multiCombination.checks) {
        if (c.category === 'legal' && (c.status === 'over' || c.status === 'indeterminate')) {
          badLegalLabels.push(c.label.split(' (')[0]!);
        }
      }
      if (stepLegal === 'over' || stepLegal === 'indeterminate') {
        problems.push({ label, status: stepLegal, category: 'legal', checks: badLegalLabels.slice(0, 4) });
      }
      if (stepTechOver) {
        problems.push({ label, status: 'over', category: 'technical', checks: ['Teknisk gräns överskriden i fordonståget'] });
      }
      if (negativeCoupling) {
        problems.push({ label, status: 'over', category: 'coupling', checks: ['Negativ kopplingslast i kingpin-kaskaden'] });
      }

      steps.push({
        stop: s,
        label,
        unloadedByUnit,
        remainingTotal,
        trainGross_kg,
        tractorAnalysis: hct.tractorAnalysis,
        couplingSymbol,
        couplingLoad_kg,
        negativeCoupling,
        driveShareOfTrain: ds,
        driveShareStatus,
        unitStatuses,
        legal: stepLegal,
        techOver: stepTechOver,
        warnings,
      });
    }
  }

  return {
    kind: input.kind,
    steps,
    worstLegal,
    worstTechnical,
    problems,
    orderHints: [...hintSet],
  };
}

/**
 * Numrera lossningsstopp rad för rad bakifrån över hela fordonståget:
 * bakre enheten (släp eller S2) får lägsta stoppnumren (Stopp 1..k), därefter framförvarande enhet (Stopp k+1..n).
 * Bevarar alltid olastade kollin orörda.
 */
export function autoNumberTrainStopsFromRear(unitsBackToFront: { unitId: string; items: CargoItem[] }[]): Record<string, CargoItem[]> {
  let offset = 0;
  const out: Record<string, CargoItem[]> = {};
  for (const u of unitsBackToFront) {
    const numbered = stopsByRowFromRear(u.items);
    let maxStop = 0;
    const shifted = numbered.map((it) => {
      if (!it.loaded || it.stop === null) return it;
      const nextStop = it.stop + offset;
      if (it.stop > maxStop) maxStop = it.stop;
      return { ...it, stop: nextStop };
    });
    offset += maxStop;
    out[u.unitId] = shifted;
  }
  return out;
}
