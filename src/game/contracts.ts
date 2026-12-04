/**
 * Frakttavla & Åkerikontrakt (Dispatch) — ren TypeScript-modul (noll UI/3D).
 *
 * Binder samman lastkajen (gods, temperaturzoner, 8 § kloss/vagga, 2-stopp, BK1–BK4, 34,5 m HCT)
 * med de 4 svenska rutterna, ETA-tidsfönster, bräckligt gods (G-gräns), miljöbränslebonus
 * och åkerirykte. Alla arvoden, bonusar och viten är tydligt märkta spelpremisser.
 */
import type { RoadClass } from '../cargo/scenario';
import type { CargoItem, TempZone } from '../cargo/types';
import { makePallet } from '../cargo/scenario';
import type { HctPresetId } from '../physics/multiArticulation';
import type { RoadSurface } from '../physics/road';
import type { HctEquipmentPremises, LoadableTrailerId } from '../trailerUnit';
import type { FleetUpgradeId } from './fleet';
import type { CargoSpec } from './missions';
import type { RouteId, RouteReport } from './route';

export type ContractCategory =
  | 'distribution'
  | 'thermo'
  | 'coil'
  | 'liquid'
  | 'winter'
  | 'forestry'
  | 'hct';

export type ContractTimeOfDay = 'day' | 'evening' | 'night';

export interface ContractCargoSpec extends CargoSpec {
  tempZone?: TempZone;
}

export interface FreightContract {
  id: string;
  customer: string;
  title: string;
  category: ContractCategory;
  description: string;
  routeId: RouteId;
  vehicleId: string;
  trailerId?: LoadableTrailerId;
  hctPresetId?: HctPresetId;
  /** Uttalade spelpremisser för utrustningskrav i TSFS 2025:17 på HCT-kontrakt */
  hctPremises?: HctEquipmentPremises;
  roadClass: RoadClass;
  road: RoadSurface;
  timeOfDay: ContractTimeOfDay;
  cargo: ContractCargoSpec[];
  trailerCargo?: ContractCargoSpec[];
  hctUnitCargo?: Record<string, ContractCargoSpec[]>;
  requireThermoWall?: boolean;
  /** Leveranstidsfönster [s] för full punktlighetsbonus */
  targetTime_s: number;
  /** Max horisontell G-kraft för bräckligt gods (null = inget extra G-krav) */
  maxPeakG: number | null;
  /** Ger extra miljöbonus (+1 100 kr) om körningen görs med HVO100 eller Bio-LNG */
  ecoPreferred: boolean;
  /** Avtalsbonus vid godkänd leverans inom ETA [kr] (spelpremiss) */
  contractBonus_kr: number;
  /** Förseningsvite om körtiden överstiger targetTime_s [kr] (spelpremiss) */
  latePenalty_kr: number;
  /** Skadeavdrag om maxPeakG överskrids [kr] (spelpremiss) */
  fragilePenalty_kr: number;
  /** Miljöbonus vid grönt bränsle [kr] (spelpremiss) */
  greenBonus_kr: number;
  /** Minsta åkerirykte (0–100) som krävs */
  minReputation: number;
  /** Eventuell åkeriutrustning/ekipage som krävs för att ta kontraktet */
  requiredUpgrade: FleetUpgradeId | null;
}

export interface ContractCompletionResult {
  contractId: string;
  contractTitle: string;
  onTime: boolean;
  fragileOk: boolean;
  greenBonusAwarded: boolean;
  contractBonus_kr: number;
  greenBonus_kr: number;
  latePenalty_kr: number;
  fragilePenalty_kr: number;
  /** Nettojustering [kr] från kontraktet (+ bonus − viten) */
  netAdjustment_kr: number;
  /** Förändring i åkerirykte [−12..+8] */
  reputationDelta: number;
  notes: string[];
}

export interface ContractTemplate extends Omit<FreightContract, 'id'> {
  templateId: string;
}

export const CONTRACT_TEMPLATES: readonly ContractTemplate[] = [
  {
    templateId: 'dist-bygg-2stopp',
    customer: 'Svea Bygglogistik AB',
    title: 'Tvåstopps distribution: Bygg & Terminal',
    category: 'distribution',
    description:
      '5 pallar till kundgården (Stopp 1) och 5 pallar till logistiknavet (Stopp 2). Planera lastningen så framaxeln A1 håller efter delavlastning!',
    routeId: 'kaj_till_kund',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    road: 'dry',
    timeOfDay: 'day',
    cargo: [
      { kind: 'EUR', mass: 700, count: 5, stop: 1, name: 'Bygg Stopp 1' },
      { kind: 'EUR', mass: 750, count: 5, stop: 2, name: 'Terminal Stopp 2' },
    ],
    targetTime_s: 245,
    maxPeakG: null,
    ecoPreferred: true,
    contractBonus_kr: 1_500,
    latePenalty_kr: 700,
    fragilePenalty_kr: 0,
    greenBonus_kr: 1_100,
    minReputation: 0,
    requiredUpgrade: null,
  },
  {
    templateId: 'vinter-ibc-fjall',
    customer: 'Nordic Kemi & Fjäll AB',
    title: 'Vätsketransport IBC över Vinterfjället',
    category: 'liquid',
    description:
      '6 delvis fyllda IBC-tankar (60 % vätska) i packad snö över ±9 %-fjällpasset. Skvalpkraften kräver mjuk styrning (≤ 0,42 g) och VEB+ utför!',
    routeId: 'vinterfjall',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    road: 'snow',
    timeOfDay: 'day',
    cargo: [
      { kind: 'IBC', mass: 660, count: 2, stop: 1, liquidFill: 0.6, name: 'IBC Stopp 1' },
      { kind: 'IBC', mass: 660, count: 4, stop: 2, liquidFill: 0.6, name: 'IBC Stopp 2' },
    ],
    targetTime_s: 295,
    maxPeakG: 0.42,
    ecoPreferred: false,
    contractBonus_kr: 2_300,
    latePenalty_kr: 900,
    fragilePenalty_kr: 1_400,
    greenBonus_kr: 0,
    minReputation: 0,
    requiredUpgrade: null,
  },
  {
    templateId: 'norrland-eao533-skog',
    customer: 'Mellannorrlands Sågverk',
    title: 'Inlandsfrakt längs Norrlands Skogsled',
    category: 'forestry',
    description:
      '8 tunga pallar (3 till Timmerupplaget, 5 till Massabruket) längs 1,4 km grusväg (±8,5 %), tjälskott och älvdalsdimma. HVO100 ger grön kundbonus!',
    routeId: 'norrland_skog',
    vehicleId: 'EAO533',
    roadClass: 'BK4',
    road: 'dry',
    timeOfDay: 'evening',
    cargo: [
      { kind: 'EUR', mass: 950, count: 3, stop: 1, name: 'Sågverk Stopp 1' },
      { kind: 'EUR', mass: 950, count: 5, stop: 2, name: 'Massabruk Stopp 2' },
    ],
    targetTime_s: 300,
    maxPeakG: null,
    ecoPreferred: true,
    contractBonus_kr: 2_200,
    latePenalty_kr: 850,
    fragilePenalty_kr: 0,
    greenBonus_kr: 1_200,
    minReputation: 0,
    requiredUpgrade: null,
  },
  {
    templateId: 'thermo-2zon-livsmedel',
    customer: 'Norrmejerier Kyl & Frys',
    title: '2-zons Kyl & Frys · Bräcklig livsmedelsrunda',
    category: 'thermo',
    description:
      '4 fryspallar + 5 kylpallar (2 till Stopp 1) i regn och skymning med 2-zons mellanvägg. Skört gods: håll toppkraften under 0,38 g hela vägen!',
    routeId: 'kaj_till_kund',
    vehicleId: 'CMO123',
    roadClass: 'BK1',
    road: 'wet',
    timeOfDay: 'evening',
    cargo: [
      { kind: 'EUR', mass: 650, count: 4, stop: 2, tempZone: 'frozen', name: 'Frysvaror' },
      { kind: 'EUR', mass: 600, count: 2, stop: 1, tempZone: 'chilled', name: 'Kyl Stopp 1' },
      { kind: 'EUR', mass: 600, count: 3, stop: 2, tempZone: 'chilled', name: 'Kyl Stopp 2' },
    ],
    requireThermoWall: true,
    targetTime_s: 235,
    maxPeakG: 0.38,
    ecoPreferred: true,
    contractBonus_kr: 2_900,
    latePenalty_kr: 1_100,
    fragilePenalty_kr: 1_800,
    greenBonus_kr: 1_200,
    minReputation: 35,
    requiredUpgrade: 'thermo_wall',
  },
  {
    templateId: 'coil-norrland-8par',
    customer: 'Svea Stål & Coil AB',
    title: 'Stålcoils (8 §) över Norrlands grusbackar',
    category: 'coil',
    description:
      '3 tunga stålcoils i stålvagga (39° / 150 mm kloss) + 2 pallar till Stopp 1 längs Norrlands Timmer- & Gruvled. Mjuk bromsning krävs (≤ 0,40 g).',
    routeId: 'norrland_skog',
    vehicleId: 'EAO533',
    roadClass: 'BK4',
    road: 'dry',
    timeOfDay: 'day',
    cargo: [
      { kind: 'COIL', mass: 2400, count: 3, stop: 2, cradleAngle_deg: 39, wedgeHeight_mm: 150, name: 'Stålcoil' },
      { kind: 'EUR', mass: 600, count: 2, stop: 1, name: 'Reservdel Stopp 1' },
    ],
    targetTime_s: 295,
    maxPeakG: 0.4,
    ecoPreferred: true,
    contractBonus_kr: 3_500,
    latePenalty_kr: 1_200,
    fragilePenalty_kr: 2_000,
    greenBonus_kr: 1_300,
    minReputation: 40,
    requiredUpgrade: 'coil_kit',
  },
  {
    templateId: 'bk4-full38-norrland',
    customer: 'Billerud & Nordskog Logistik',
    title: '25,25 m BK4 Fjärrtåg · Norrlands Skogsled',
    category: 'forestry',
    description:
      'Fullt 25,25 m BK4-ekipage (CMO123 + 38 t fullsläp) över grusväg, ±8,5 % stigning och älvdalsdimma. Hög nyttolast och topparvode!',
    routeId: 'norrland_skog',
    vehicleId: 'CMO123',
    trailerId: 'full38',
    roadClass: 'BK4',
    road: 'dry',
    timeOfDay: 'day',
    cargo: [
      { kind: 'EUR', mass: 800, count: 3, stop: 1, name: 'Skogsstopp 1' },
      { kind: 'EUR', mass: 850, count: 4, stop: 2, name: 'Massabruk Bil' },
    ],
    trailerCargo: [{ kind: 'EUR', mass: 950, count: 14, stop: 2, name: 'Släppall' }],
    targetTime_s: 320,
    maxPeakG: null,
    ecoPreferred: true,
    contractBonus_kr: 4_800,
    latePenalty_kr: 1_500,
    fragilePenalty_kr: 0,
    greenBonus_kr: 1_500,
    minReputation: 45,
    requiredUpgrade: 'trailer_full38',
  },
  {
    templateId: 'e4-hct-adouble-express',
    customer: 'Scandic Intermodal HCT',
    title: 'E4 Högbron · 34,5 m / 74 t A-dubbel Express',
    category: 'hct',
    description:
      'Tungt 34,5 m HCT-fjärrtåg (TYP6X4 + A-dubbel) i kustregnskur och 18 m/s sidvind över Högbron till Hamnterminalen. Kräver TSFS 2025:17-efterlevnad! Spelpremiss: fordonståget förutsätts ha ESC (7 §), EBS (9 §) och koppling enligt 18–19 §§ / TSFS 2019:127.',
    routeId: 'e4_hct',
    vehicleId: 'TYP6X4',
    hctPresetId: 'adouble34',
    hctPremises: { hasEsc: true, hasEbs: true, couplingMeetsTsfs2019_127: true },
    roadClass: 'BK4',
    road: 'wet',
    timeOfDay: 'day',
    cargo: [],
    hctUnitCargo: {
      S1: [{ kind: 'EUR', mass: 1150, count: 14, stop: 2, name: 'S1 Hamngods' }],
      S2: [{ kind: 'EUR', mass: 1150, count: 14, stop: 2, name: 'S2 Hamngods' }],
    },
    targetTime_s: 310,
    maxPeakG: null,
    ecoPreferred: true,
    contractBonus_kr: 6_800,
    latePenalty_kr: 2_000,
    fragilePenalty_kr: 0,
    greenBonus_kr: 1_800,
    minReputation: 50,
    requiredUpgrade: 'hct_adouble',
  },
];

/**
 * Generera deterministisk frakttavla med 6 kontrakt: alltid minst 3 startbara grundkontrakt
 * + uppgraderade premiumkontrakt så spelaren ser progressionen tydligt.
 */
export function generateContractBoard(
  seed: number,
  _reputation: number,
  _ownedUpgrades: readonly FleetUpgradeId[],
): FreightContract[] {
  const s = Math.max(0, Math.floor(seed));
  const basics = CONTRACT_TEMPLATES.filter((t) => t.requiredUpgrade === null);
  const premiums = CONTRACT_TEMPLATES.filter((t) => t.requiredUpgrade !== null);
  const rotatedPremiums = premiums.map((_, idx) => premiums[(idx + s) % premiums.length]!);
  const chosen = [...basics, ...rotatedPremiums].slice(0, 6);
  return chosen.map((tpl, idx) => {
    const { templateId, ...rest } = tpl;
    return {
      ...rest,
      id: `${templateId}#${s}-${idx}`,
    };
  });
}

/** Konvertera ett kontrakts CargoSpec-lista till deterministiska kollin på lastkajen. */
export function contractSpecsToItems(specs: readonly ContractCargoSpec[], prefix: string): CargoItem[] {
  const out: CargoItem[] = [];
  let n = 1;
  for (const c of specs) {
    for (let k = 0; k < c.count; k++) {
      const p = makePallet(c.kind, c.mass, 0, 0, c.name ? `${c.name} ${k + 1}` : `Kolli ${n}`);
      out.push({
        ...p,
        id: `${prefix}-${n}`,
        loaded: false,
        stop: c.stop ?? null,
        height: c.height ?? p.height,
        cogHeight: c.cogHeight ?? (c.height !== undefined ? c.height / 2 : p.cogHeight),
        liquidFill: c.liquidFill !== undefined ? c.liquidFill : p.liquidFill,
        ...(c.wedgeHeight_mm !== undefined ? { wedgeHeight_mm: c.wedgeHeight_mm } : {}),
        ...(c.cradleAngle_deg !== undefined ? { cradleAngle_deg: c.cradleAngle_deg } : {}),
        ...(c.tempZone !== undefined ? { tempZone: c.tempZone } : {}),
      });
      n += 1;
    }
  }
  return out;
}

export function canAcceptContract(
  contract: FreightContract,
  reputation: number,
  ownedUpgrades: readonly FleetUpgradeId[],
): { ok: boolean; reason: string | null } {
  if (contract.requiredUpgrade && !ownedUpgrades.includes(contract.requiredUpgrade)) {
    return { ok: false, reason: `Kräver utrustning i Flotta & Verkstad (${contract.requiredUpgrade}).` };
  }
  if (reputation < contract.minReputation) {
    return { ok: false, reason: `Kräver minst ${contract.minReputation} % åkerirykte (du har ${Math.round(reputation)} %).` };
  }
  return { ok: true, reason: null };
}

/**
 * Handräkningsbar kontraktsutvärdering efter målgång (Stopp 2).
 */
export function evaluateContractCompletion(
  contract: FreightContract,
  report: RouteReport,
  opts: { isGreenFuel: boolean },
): ContractCompletionResult {
  const notes: string[] = [];
  const onTime = report.passed && report.elapsed_s <= contract.targetTime_s;
  const peakG = report.peakCombinedG ?? 0;
  const fragileOk = contract.maxPeakG == null || peakG <= contract.maxPeakG;
  const greenBonusAwarded = Boolean(contract.ecoPreferred && opts.isGreenFuel && report.passed);

  let contractBonus_kr = 0;
  let latePenalty_kr = 0;
  let fragilePenalty_kr = 0;
  let greenBonus_kr = 0;
  let reputationDelta = 0;

  if (!report.passed) {
    latePenalty_kr = contract.latePenalty_kr;
    reputationDelta = -10;
    notes.push(`Kontraktet underkändes (avtalsvite −${latePenalty_kr.toLocaleString('sv-SE')} kr, −10 % rykte).`);
  } else {
    if (onTime) {
      contractBonus_kr = contract.contractBonus_kr;
      reputationDelta += report.stars === 3 ? 6 : 4;
      notes.push(
        `Leverans i tid (${report.elapsed_s} s ≤ ${contract.targetTime_s} s): avtalsbonus +${contractBonus_kr.toLocaleString('sv-SE')} kr.`,
      );
    } else {
      latePenalty_kr = contract.latePenalty_kr;
      reputationDelta -= 3;
      notes.push(
        `Försenad ankomst (${report.elapsed_s} s > ${contract.targetTime_s} s): förseningsvite −${latePenalty_kr.toLocaleString('sv-SE')} kr.`,
      );
    }

    if (contract.maxPeakG != null) {
      if (fragileOk) {
        reputationDelta += 2;
        notes.push(
          `Bräckligt gods oskadat (toppkraft ${peakG.toFixed(2).replace('.', ',')} g ≤ ${contract.maxPeakG.toFixed(2).replace('.', ',')} g).`,
        );
      } else {
        fragilePenalty_kr = contract.fragilePenalty_kr;
        reputationDelta -= 5;
        notes.push(
          `G-gräns överskriden (${peakG.toFixed(2).replace('.', ',')} g > ${contract.maxPeakG.toFixed(2).replace('.', ',')} g): skadeavdrag −${fragilePenalty_kr.toLocaleString('sv-SE')} kr.`,
        );
      }
    }

    if (greenBonusAwarded) {
      greenBonus_kr = contract.greenBonus_kr;
      reputationDelta += 2;
      notes.push(`Förnybart drivmedel (HVO100/Bio-LNG): miljöbonus +${greenBonus_kr.toLocaleString('sv-SE')} kr.`);
    }
  }

  reputationDelta = Math.max(-12, Math.min(8, reputationDelta));
  const netAdjustment_kr = contractBonus_kr + greenBonus_kr - latePenalty_kr - fragilePenalty_kr;

  return {
    contractId: contract.id,
    contractTitle: contract.title,
    onTime,
    fragileOk,
    greenBonusAwarded,
    contractBonus_kr,
    greenBonus_kr,
    latePenalty_kr,
    fragilePenalty_kr,
    netAdjustment_kr,
    reputationDelta,
    notes,
  };
}
