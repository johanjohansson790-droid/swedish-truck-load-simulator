/**
 * Ren domänbyggare för egna registrerade påhängsvagnar / semitrailers och link-trailers
 * (registreringsbevis del 1 → CustomSemiProfile, ArticulatedUnitSpec & VehicleProfile)
 * samt säker duplicering, JSON-export/import och live-geometrikontroll mot TrF 4 kap. 17/17 f § & TSFS 2025:17.
 *
 * Principer (strikt proveniens, noll påhittade släpdata):
 *  - Inga tekniska gränser (F.1 totalvikt, N.1–N.3 axeltryck, boggi-/trippeltryck, max kingpintryck K)
 *    eller utrustnings-/TSFS-uppgifter (temperaturkontroll 2,60 m, luftfjädring, tvillingmontage,
 *    lyftbar 1:a axel, medstyrande sista axel, totalhöjd/golvhöjd/innerhöjd, öppningar, däckdimension)
 *    fylls i bakom ryggen på användaren: allt som lämnas tomt sparas strikt som `null` (`status: 'unknown'`).
 *  - Alla mått och vikter som användaren matar in märks `status: 'preliminary'` med `source: MANUAL_SOURCE`.
 *  - Fysikkrävda schabloner som saknas i registreringsbeviset (tomviktsfördelning mellan kingpin och
 *    bakre axelgrupp, tomviktens TP-höjd, spårvidd, väggtjocklek) märks uttryckligen `status: 'estimated'`.
 *  - Vid duplicering av inbyggd typpåhängsvagn lämnas tekniska gränser och TSFS-utrustning `null`;
 *    vid duplicering av egen påhängsvagn nedgraderas all ev. `verified`/`measured`-proveniens till `preliminary`.
 */
import { HCT_PRESETS, type ArticulatedUnitSpec } from '../physics/multiArticulation';
import { TRF_LENGTH_LIMITS, TSFS_2025_17_HCT } from '../regulations/hct';
import { validateProfile } from './adapter';
import { normalizeRegistration } from './builder';
import { MANUAL_SOURCE } from './registry';
import type { Provenance, VehicleAxleProfile, VehicleProfile } from './types';

export type CustomSemiTemplateId = 'semi_3ax_136' | 'semi_2ax_city' | 'link_3ax';
export type BuiltinSemiSourceKey = 'semi136_rear' | 'semi136_front' | 'link_l1';

export interface CustomSemiTemplateMeta {
  id: CustomSemiTemplateId;
  label: string;
  short: string;
  description: string;
  kind: 'semi_trailer' | 'link_trailer';
  axleCount: 2 | 3;
}

export const CUSTOM_SEMI_TEMPLATES: readonly CustomSemiTemplateMeta[] = [
  {
    id: 'semi_3ax_136',
    label: '3-axlig påhängsvagn (13,6 m skåp / kyl / kapell)',
    short: '3-axl semi',
    description:
      'Standard 3-axlig semitrailer med trippelaxel (B1–B3). Passar 16,9 m Semi, Nordisk 26 m, B-dubbel (S2) och A-dubbel (S1/S2).',
    kind: 'semi_trailer',
    axleCount: 3,
  },
  {
    id: 'semi_2ax_city',
    label: '2-axlig kort / city-påhängsvagn (~10,5 m)',
    short: '2-axl city-semi',
    description:
      'Kort 2-axlig distributions-/citysemitrailer (B1–B2) för trånga stadsmiljöer eller kortare ekipage.',
    kind: 'semi_trailer',
    axleCount: 2,
  },
  {
    id: 'link_3ax',
    label: '3-axlig link-påhängsvagn (B-dubbel, 7,8 m)',
    short: '3-axl B-link',
    description:
      'Link-trailer med främre kingpin och bakre vändskiva för B-dubbel (L1, TSFS 2025:17 2 och 33–34 §§).',
    kind: 'link_trailer',
    axleCount: 3,
  },
];

export interface CustomSemiDraft {
  template: CustomSemiTemplateId;
  registration: string;
  make: string;
  model: string;
  modelYear: number | null;
  bodyType: string | null;
  /** Utvändig skåplängd [mm] */
  boxLength_mm: number;
  /** Utvändig skåpbredd [mm] */
  boxWidth_mm: number;
  /** Valfri totalhöjd [mm] (null → okänd i profilen, schablon 4 150 mm i 3D) */
  boxHeight_mm: number | null;
  /** Valfri golvhöjd över mark [mm] (null → okänd i profilen, schablon 1 320 mm i 3D) */
  floorHeight_mm: number | null;
  /** Valfri fri innerhöjd i lastutrymmet [mm] (null → "kan inte fastställas") */
  cargoHeight_mm: number | null;
  /** Främre överhäng: avstånd från kingpin till skåpets framkant [mm] */
  frontOverhangFromHitch_mm: number;
  /** Avstånd från kingpin till bakre axelgruppens centrum [mm] */
  hitchToAxle_mm: number;
  /** Inbördes axelavstånd mellan intilliggande axlar i boggi/trippel [mm] (≥ 1 020 mm) */
  axleSpread_mm: number;
  /** Avstånd kingpin → bakre kopplingspunkt (vändskiva på link_3ax eller bygelkoppling på A-dubbel S1) [mm]; null om ingen/okänd */
  hitchToRearCoupling_mm: number | null;
  /** Tjänstevikt [kg] (fält G i registreringsbevis del 1) */
  kerb_kg: number;
  /** Valfria tekniska maxgränser [kg] (fält F.1, N.1–N.3); null → "kan inte fastställas" */
  grossTechnical_kg: number | null;
  payloadMax_kg: number | null;
  techMaxPerAxle_kg: number | null;
  techMaxAxleGroup_kg: number | null;
  techMaxKingpin_kg: number | null;
  /** Temperaturkontrollerad påbyggnad (2,60 m-undantag i TrF 4 kap. 17 § 9 / 17 f § 7; tre-värd, default null) */
  isTemperatureControlled: boolean | null;
  /** Utrustning & TSFS 2025:17 (samtliga tre-värda: true / false / null = okänt) */
  airSuspension: boolean | null;
  twinTyres: boolean | null;
  liftableFirstAxle: boolean | null;
  steeredLastAxleUpTo30kmh: boolean | null;
  accessRear: boolean | null;
  accessLeft: boolean | null;
  accessRight: boolean | null;
  accessTailLift: boolean | null;
  tyreSize: string | null;
}

export interface CustomSemiProfile {
  schemaVersion: 1;
  id: string;
  registration: string;
  make: string;
  model: string;
  modelYear: number | null;
  bodyType: string | null;
  template: CustomSemiTemplateId;
  boxLength_mm: number;
  boxWidth_mm: number;
  boxHeight_mm: number | null;
  floorHeight_mm: number | null;
  cargoHeight_mm: number | null;
  frontOverhangFromHitch_mm: number;
  hitchToAxle_mm: number;
  axleSpread_mm: number;
  hitchToRearCoupling_mm: number | null;
  kerb_kg: number;
  grossTechnical_kg: number | null;
  payloadMax_kg: number | null;
  techMaxPerAxle_kg: number | null;
  techMaxAxleGroup_kg: number | null;
  techMaxKingpin_kg: number | null;
  isTemperatureControlled: boolean | null;
  airSuspension: boolean | null;
  twinTyres: boolean | null;
  liftableFirstAxle: boolean | null;
  steeredLastAxleUpTo30kmh: boolean | null;
  accessRear: boolean | null;
  accessLeft: boolean | null;
  accessRight: boolean | null;
  accessTailLift: boolean | null;
  tyreSize: string | null;
  provenance: Record<string, Provenance>;
  notes: string[];
}

export interface SemiBuildResult {
  semi: CustomSemiProfile | null;
  errors: string[];
}

export interface SemiLegalGeometryHints {
  kingpinToRear_m: number;
  kingpinToRearOk: boolean;
  frontCornerRadius_m: number;
  frontCornerRadiusOk: boolean;
  kingpinToFirstAxle_m: number;
  rearSemiMinOk: boolean;
  aDoubleFrontMinOk: boolean;
  lastAxleToRearCoupling_m: number | null;
  lastAxleToRearCouplingOk: boolean | null;
  width_m: number;
  widthNeedsThermo: boolean;
  widthStatus: 'ok' | 'indeterminate' | 'over';
}

export const CUSTOM_SEMI_PROFILE_PREFIX = '__custom_semi_';
export const customSemiProfileId = (id: string, slotId?: string) =>
  slotId ? `${CUSTOM_SEMI_PROFILE_PREFIX}${slotId}_${id}` : `${CUSTOM_SEMI_PROFILE_PREFIX}${id}`;

const REG_RE = /^[A-ZÅÄÖ0-9]{2,8}$/;
const EST_SPLIT_SRC = 'Schablonfördelning ur tjänstevikt – ej vägd per axel';
const EST_MODEL_SRC = 'Modellparameter (uppskattad) – inte uppgift ur registreringsbevis';

const DEFAULT_HEIGHT_M = 4.15;
const DEFAULT_FLOOR_HEIGHT_M = 1.32;
const DEFAULT_TRACK_WIDTH_M = 2.04;

function templateMeta(tpl: CustomSemiTemplateId): CustomSemiTemplateMeta {
  return CUSTOM_SEMI_TEMPLATES.find((t) => t.id === tpl) ?? CUSTOM_SEMI_TEMPLATES[0]!;
}

function makeCustomSemiId(reg: string, existing: readonly CustomSemiProfile[]): string {
  const existingIds = new Set(existing.map((s) => s.id.toUpperCase()));
  if (!existingIds.has(reg)) return reg;
  let k = 2;
  while (existingIds.has(`${reg}_${k}`)) k++;
  return `${reg}_${k}`;
}

function cleanStr(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  return t.length ? t : null;
}

function posOrNull(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

function triOrNull(v: unknown): boolean | null {
  return v === true ? true : v === false ? false : null;
}

/**
 * Rent formulärutkast för vald påhängsvagnsmall.
 * Samtliga valfria tekniska gränser, höjder och tre-värda TSFS-/utrustningsval startar strikt som `null` ("okänt").
 */
export function defaultSemiDraftForTemplate(template: CustomSemiTemplateId): CustomSemiDraft {
  if (template === 'semi_2ax_city') {
    return {
      template,
      registration: '',
      make: '',
      model: '',
      modelYear: null,
      bodyType: 'Cityskåp',
      boxLength_mm: 10500,
      boxWidth_mm: 2550,
      boxHeight_mm: null,
      floorHeight_mm: null,
      cargoHeight_mm: null,
      frontOverhangFromHitch_mm: 1550,
      hitchToAxle_mm: 6600,
      axleSpread_mm: 1810,
      hitchToRearCoupling_mm: null,
      kerb_kg: 5800,
      grossTechnical_kg: null,
      payloadMax_kg: null,
      techMaxPerAxle_kg: null,
      techMaxAxleGroup_kg: null,
      techMaxKingpin_kg: null,
      isTemperatureControlled: null,
      airSuspension: null,
      twinTyres: null,
      liftableFirstAxle: null,
      steeredLastAxleUpTo30kmh: null,
      accessRear: null,
      accessLeft: null,
      accessRight: null,
      accessTailLift: null,
      tyreSize: null,
    };
  }
  if (template === 'link_3ax') {
    return {
      template,
      registration: '',
      make: '',
      model: '',
      modelYear: null,
      bodyType: 'Link-skåp (B-dubbel)',
      boxLength_mm: 7800,
      boxWidth_mm: 2550,
      boxHeight_mm: null,
      floorHeight_mm: null,
      cargoHeight_mm: null,
      frontOverhangFromHitch_mm: 1550,
      hitchToAxle_mm: 7050,
      axleSpread_mm: 1310,
      hitchToRearCoupling_mm: 8450,
      kerb_kg: 6200,
      grossTechnical_kg: null,
      payloadMax_kg: null,
      techMaxPerAxle_kg: null,
      techMaxAxleGroup_kg: null,
      techMaxKingpin_kg: null,
      isTemperatureControlled: null,
      airSuspension: null,
      twinTyres: null,
      liftableFirstAxle: null,
      steeredLastAxleUpTo30kmh: null,
      accessRear: null,
      accessLeft: null,
      accessRight: null,
      accessTailLift: null,
      tyreSize: null,
    };
  }
  return {
    template: 'semi_3ax_136',
    registration: '',
    make: '',
    model: '',
    modelYear: null,
    bodyType: 'Skåp',
    boxLength_mm: 13550,
    boxWidth_mm: 2550,
    boxHeight_mm: null,
    floorHeight_mm: null,
    cargoHeight_mm: null,
    frontOverhangFromHitch_mm: 1550,
    hitchToAxle_mm: 7700,
    axleSpread_mm: 1310,
    hitchToRearCoupling_mm: null,
    kerb_kg: 7600,
    grossTechnical_kg: null,
    payloadMax_kg: null,
    techMaxPerAxle_kg: null,
    techMaxAxleGroup_kg: null,
    techMaxKingpin_kg: null,
    isTemperatureControlled: null,
    airSuspension: null,
    twinTyres: null,
    liftableFirstAxle: null,
    steeredLastAxleUpTo30kmh: null,
    accessRear: null,
    accessLeft: null,
    accessRight: null,
    accessTailLift: null,
    tyreSize: null,
  };
}

/** Konvertera en befintlig sparad egen påhängsvagn till redigerbart formulärutkast (för Redigera-läget). */
export function customSemiToDraft(cs: CustomSemiProfile): CustomSemiDraft {
  return {
    template: cs.template,
    registration: cs.registration,
    make: cs.make,
    model: cs.model,
    modelYear: cs.modelYear,
    bodyType: cs.bodyType,
    boxLength_mm: cs.boxLength_mm,
    boxWidth_mm: cs.boxWidth_mm,
    boxHeight_mm: cs.boxHeight_mm,
    floorHeight_mm: cs.floorHeight_mm,
    cargoHeight_mm: cs.cargoHeight_mm,
    frontOverhangFromHitch_mm: cs.frontOverhangFromHitch_mm,
    hitchToAxle_mm: cs.hitchToAxle_mm,
    axleSpread_mm: cs.axleSpread_mm,
    hitchToRearCoupling_mm: cs.hitchToRearCoupling_mm,
    kerb_kg: cs.kerb_kg,
    grossTechnical_kg: cs.grossTechnical_kg,
    payloadMax_kg: cs.payloadMax_kg,
    techMaxPerAxle_kg: cs.techMaxPerAxle_kg,
    techMaxAxleGroup_kg: cs.techMaxAxleGroup_kg,
    techMaxKingpin_kg: cs.techMaxKingpin_kg,
    isTemperatureControlled: cs.isTemperatureControlled,
    airSuspension: cs.airSuspension,
    twinTyres: cs.twinTyres,
    liftableFirstAxle: cs.liftableFirstAxle,
    steeredLastAxleUpTo30kmh: cs.steeredLastAxleUpTo30kmh,
    accessRear: cs.accessRear,
    accessLeft: cs.accessLeft,
    accessRight: cs.accessRight,
    accessTailLift: cs.accessTailLift,
    tyreSize: cs.tyreSize,
  };
}

/**
 * Live-geometrikontroll mot TrF 4 kap. 17/17 f §§ och TSFS 2025:17 för formulärindikatorn.
 * Ren funktion utan sidoeffekter.
 */
export function computeSemiLegalGeometryHints(
  draft: Pick<
    CustomSemiDraft,
    | 'template'
    | 'boxLength_mm'
    | 'boxWidth_mm'
    | 'frontOverhangFromHitch_mm'
    | 'hitchToAxle_mm'
    | 'axleSpread_mm'
    | 'hitchToRearCoupling_mm'
    | 'isTemperatureControlled'
  >,
): SemiLegalGeometryHints {
  const meta = templateMeta(draft.template);
  const boxLen_m = (Number.isFinite(draft.boxLength_mm) ? draft.boxLength_mm : 0) / 1000;
  const boxW_m = (Number.isFinite(draft.boxWidth_mm) ? draft.boxWidth_mm : 0) / 1000;
  const frontOv_m = (Number.isFinite(draft.frontOverhangFromHitch_mm) ? draft.frontOverhangFromHitch_mm : 0) / 1000;
  const xB_m = (Number.isFinite(draft.hitchToAxle_mm) ? draft.hitchToAxle_mm : 0) / 1000;
  const spread_m = (Number.isFinite(draft.axleSpread_mm) ? draft.axleSpread_mm : 0) / 1000;
  const halfSpan = ((meta.axleCount - 1) * spread_m) / 2;

  const kingpinToRear_m = Math.max(0, boxLen_m - frontOv_m);
  const frontCornerRadius_m = Math.hypot(frontOv_m, boxW_m / 2);
  const kingpinToFirstAxle_m = Math.max(0, xB_m - halfSpan);
  const lastAxle_m = xB_m + halfSpan;
  const rearCoupling_m =
    draft.hitchToRearCoupling_mm !== null && Number.isFinite(draft.hitchToRearCoupling_mm)
      ? draft.hitchToRearCoupling_mm / 1000
      : null;
  const lastAxleToRearCoupling_m = rearCoupling_m !== null ? rearCoupling_m - lastAxle_m : null;

  const aDoubleMin =
    meta.axleCount === 2
      ? TSFS_2025_17_HCT.aDoubleFrontSemi2AxMinKingpinToA1_m
      : TSFS_2025_17_HCT.aDoubleFrontSemi3AxMinKingpinToA1_m;

  const widthNeedsThermo = boxW_m > TRF_LENGTH_LIMITS.maxWidthStandard_m + 1e-4;
  let widthStatus: 'ok' | 'indeterminate' | 'over' = 'ok';
  if (boxW_m > TRF_LENGTH_LIMITS.maxWidthThermo_m + 1e-4) {
    widthStatus = 'over';
  } else if (widthNeedsThermo) {
    widthStatus =
      draft.isTemperatureControlled === true ? 'ok' : draft.isTemperatureControlled === false ? 'over' : 'indeterminate';
  }

  return {
    kingpinToRear_m,
    kingpinToRearOk: kingpinToRear_m <= TRF_LENGTH_LIMITS.maxKingpinToRear_m + 1e-4,
    frontCornerRadius_m,
    frontCornerRadiusOk: frontCornerRadius_m <= TRF_LENGTH_LIMITS.maxKingpinToFront_m + 1e-4,
    kingpinToFirstAxle_m,
    rearSemiMinOk: kingpinToFirstAxle_m >= TSFS_2025_17_HCT.rearSemiMinKingpinToA1_m - 1e-4,
    aDoubleFrontMinOk: kingpinToFirstAxle_m >= aDoubleMin - 1e-4,
    lastAxleToRearCoupling_m,
    lastAxleToRearCouplingOk:
      lastAxleToRearCoupling_m === null
        ? null
        : lastAxleToRearCoupling_m <= TSFS_2025_17_HCT.aDoubleFrontSemiMaxLastAxleToCoupling_m + 1e-4,
    width_m: boxW_m,
    widthNeedsThermo,
    widthStatus,
  };
}

/**
 * Schablonmässig tomvikts-TP bakom kingpin [m]:
 * Placeras strax framför bakre axelgruppen (ca 78 % av hitchToAxle för semi, ca 64 % för link)
 * så att tom påhängsvagn alltid har rimlig positiv kingpin-last (~20–36 % av tjänstevikten).
 */
function estimatedTareCogFromHitch_m(cs: CustomSemiProfile): number {
  const xB = Math.max(1.5, cs.hitchToAxle_mm / 1000);
  const boxCenter = cs.boxLength_mm / 2000 - cs.frontOverhangFromHitch_mm / 1000;
  const ratio = cs.template === 'link_3ax' ? 0.64 : 0.78;
  const raw = 0.55 * (xB * ratio) + 0.45 * Math.max(1.0, boxCenter);
  return Math.min(xB * 0.88, Math.max(xB * 0.45, raw));
}

/** Konvertera en egen påhängsvagn till `ArticulatedUnitSpec` för kingpin-kaskad, 3D-fysik, rutt och TSFS 2025:17. */
export function customSemiToArticulatedSpec(cs: CustomSemiProfile, slotId: string): ArticulatedUnitSpec {
  const meta = templateMeta(cs.template);
  const height_m = cs.boxHeight_mm !== null ? cs.boxHeight_mm / 1000 : DEFAULT_HEIGHT_M;
  const floorHeight_m = cs.floorHeight_mm !== null ? cs.floorHeight_mm / 1000 : DEFAULT_FLOOR_HEIGHT_M;
  return {
    id: slotId,
    label: `${cs.registration} (${cs.make} ${cs.model})`.trim(),
    kind: meta.kind,
    hitchToAxle_m: cs.hitchToAxle_mm / 1000,
    hitchToRearCoupling_m: cs.hitchToRearCoupling_mm !== null ? cs.hitchToRearCoupling_mm / 1000 : null,
    frontOverhangFromHitch_m: cs.frontOverhangFromHitch_mm / 1000,
    boxLength_m: cs.boxLength_mm / 1000,
    boxWidth_m: cs.boxWidth_mm / 1000,
    height_m,
    floorHeight_m,
    tare_kg: cs.kerb_kg,
    tareCogFromHitch_m: estimatedTareCogFromHitch_m(cs),
    axleCount: meta.axleCount,
    axleSpread_m: cs.axleSpread_mm / 1000,
    trackWidth_m: DEFAULT_TRACK_WIDTH_M,
    transfersVerticalForward: true,
    isTemperatureControlled: cs.isTemperatureControlled,
    liftableFirstAxle: cs.liftableFirstAxle,
    steeredLastAxleUpTo30kmh: cs.steeredLastAxleUpTo30kmh,
  };
}

/**
 * Bygg en fullständig `VehicleProfile` för lastning, regelutvärdering, optimering och kontrollvägning
 * ur en egen registrerad `CustomSemiProfile`.
 * All utelämnad teknisk data lämnas strikt `null` ("kan inte fastställas").
 */
export function customSemiToProfile(cs: CustomSemiProfile, slotId = 'S1'): VehicleProfile {
  const meta = templateMeta(cs.template);
  const spec = customSemiToArticulatedSpec(cs, slotId);
  const mm = (m: number) => Math.round(m * 1000);

  const xB = Math.max(1.0, spec.hitchToAxle_m);
  const tareK = Math.round(cs.kerb_kg * (1 - spec.tareCogFromHitch_m / xB));
  const tareRearTotal = Math.max(0, cs.kerb_kg - tareK);
  const basePerAxle = Math.floor(tareRearTotal / meta.axleCount);
  const rem = tareRearTotal - basePerAxle * meta.axleCount;

  const rearAxles: VehicleAxleProfile[] = [];
  const halfSpan = ((meta.axleCount - 1) * spec.axleSpread_m) / 2;
  for (let i = 0; i < meta.axleCount; i++) {
    const x_m = xB - halfSpan + i * spec.axleSpread_m;
    const isFirst = i === 0;
    const isLast = i === meta.axleCount - 1;
    rearAxles.push({
      id: `B${i + 1}`,
      label: meta.axleCount === 3 ? `Trippel ${i + 1}` : `Boggi ${i + 1}`,
      position_mm: mm(x_m),
      role: 'trailer',
      driven: false,
      steered: isLast && cs.steeredLastAxleUpTo30kmh === true,
      liftable: isFirst && cs.liftableFirstAxle === true,
      twinTyres: cs.twinTyres,
      airSuspension: cs.airSuspension,
      trackWidth_mm: mm(spec.trackWidth_m),
      tare_kg: basePerAxle + (i === 0 ? rem : 0),
      technicalMax_kg: cs.techMaxPerAxle_kg,
      tyre: { size: cs.tyreSize, loadIndex: null },
    });
  }

  const axles: VehicleAxleProfile[] = [
    {
      id: 'K',
      label: 'Kingpin (vändskivelast U)',
      position_mm: 0,
      role: 'trailer',
      driven: false,
      steered: false,
      liftable: false,
      twinTyres: null,
      airSuspension: null,
      trackWidth_mm: null,
      tare_kg: tareK,
      technicalMax_kg: cs.techMaxKingpin_kg,
      tyre: { size: null, loadIndex: null },
      coupling: true,
    },
    ...rearAxles,
  ];

  const rearIds = rearAxles.map((a) => a.id);
  const rearShares = Object.fromEntries(rearIds.map((id) => [id, 1 / rearIds.length]));
  const boxRearFromKingpin_m = spec.boxLength_m - spec.frontOverhangFromHitch_m;
  const lastAxle_m = rearAxles[rearAxles.length - 1]!.position_mm / 1000;

  return {
    schemaVersion: 1,
    revision: 1,
    id: customSemiProfileId(cs.id, slotId),
    registration: cs.registration,
    category: 'semi_trailer',
    make: cs.make,
    model: cs.model,
    modelYear: cs.modelYear,
    axleConfiguration: `${meta.axleCount}-axlig ${meta.kind === 'link_trailer' ? 'link-påhängsvagn' : 'påhängsvagn'}`,
    bodyType: cs.bodyType ?? (meta.kind === 'link_trailer' ? 'Link-påhängsvagn' : 'Påhängsvagn'),
    bodyAccess: {
      rear: cs.accessRear,
      left: cs.accessLeft,
      right: cs.accessRight,
      tailLift: cs.accessTailLift,
    },
    dimensions: {
      length_mm: cs.boxLength_mm,
      width_mm: cs.boxWidth_mm,
      height_mm: cs.boxHeight_mm,
    },
    powertrain: null,
    dynamics: null,
    axles,
    groups: [
      {
        id: 'K',
        label: 'Kingpin',
        kind: 'coupling',
        axleIds: ['K'],
        share: { kind: 'fixed', shares: { K: 1 } },
        shareBasis: 'total',
        shareUncertainty: 0,
        technicalMax_kg: cs.techMaxKingpin_kg,
      },
      {
        id: 'bak',
        label: meta.axleCount === 3 ? 'Trippelaxel' : 'Boggi',
        kind: meta.axleCount === 3 ? 'triple' : 'bogie',
        axleIds: rearIds,
        share: { kind: 'fixed', shares: rearShares },
        shareBasis: 'total',
        shareUncertainty: 0.03,
        technicalMax_kg: cs.techMaxAxleGroup_kg,
      },
    ],
    weights: {
      kerb_kg: cs.kerb_kg,
      grossTechnical_kg: cs.grossTechnical_kg,
      payloadMax_kg: cs.payloadMax_kg,
      tareMeasuredWithLifted: [],
      tareCogHeight_mm: 1080,
      tareCogLateral_mm: 0,
    },
    rearOverhang_mm: Math.max(0, mm(boxRearFromKingpin_m - lastAxle_m)),
    cargoSpace: {
      front_mm: mm(-spec.frontOverhangFromHitch_m + 0.05),
      length_mm: Math.max(1000, cs.boxLength_mm - 100),
      width_mm: Math.max(1500, cs.boxWidth_mm - 100),
      height_mm: cs.cargoHeight_mm,
      floorHeight_mm: cs.floorHeight_mm,
    },
    coupling: {
      kind: 'kingpin',
      position_mm: 0,
      dValue_kN: null,
      dcValue_kN: null,
      vValue_kN: null,
      maxVertical_kg: cs.techMaxKingpin_kg,
      maxTrailer_kg: null,
    },
    uncertainty: { tarePerAxle_kg: 150, axlePosition_mm: 20, cargoMassFraction: 0.02, cargoPosition_mm: 30 },
    provenance: { ...cs.provenance },
    notes: [...cs.notes],
  };
}

function buildCustomSemiInternal(
  draft: CustomSemiDraft,
  existing: readonly CustomSemiProfile[],
  existingIdToUpdate: string | null,
): SemiBuildResult {
  const errors: string[] = [];
  const meta = templateMeta(draft.template);
  const reg = normalizeRegistration(draft.registration);
  const make = (draft.make ?? '').trim();
  const model = (draft.model ?? '').trim();

  if (existingIdToUpdate !== null && !existing.some((s) => s.id === existingIdToUpdate)) {
    errors.push(`Kunde inte hitta den egna påhängsvagnen (${existingIdToUpdate}) för uppdatering.`);
  }
  if (!REG_RE.test(reg)) {
    errors.push('Ange ett giltigt registreringsnummer (2–8 tecken, A–Ö och 0–9, t.ex. SMX34A).');
  } else if (
    existing.some((s) => s.id !== existingIdToUpdate && normalizeRegistration(s.registration) === reg)
  ) {
    errors.push(`Registreringsnumret ${reg} finns redan bland dina egna påhängsvagnar.`);
  }
  if (!make) errors.push('Ange fabrikat (t.ex. Krone, Schmitz Cargobull, Ekeri, Närko).');
  if (!model) errors.push('Ange modell (t.ex. Profi Liner, S.KO Cool, Link 7,8).');

  if (!Number.isFinite(draft.boxLength_mm) || draft.boxLength_mm < 4500 || draft.boxLength_mm > 15500) {
    errors.push('Skåplängden måste vara mellan 4 500 och 15 500 mm.');
  }
  if (!Number.isFinite(draft.boxWidth_mm) || draft.boxWidth_mm < 2000 || draft.boxWidth_mm > 2650) {
    errors.push('Skåpbredden måste vara mellan 2 000 och 2 650 mm.');
  }
  if (
    !Number.isFinite(draft.frontOverhangFromHitch_mm) ||
    draft.frontOverhangFromHitch_mm < 600 ||
    draft.frontOverhangFromHitch_mm > 3000
  ) {
    errors.push('Främre överhänget (kingpin → framkant) måste vara mellan 600 och 3 000 mm.');
  }
  if (!Number.isFinite(draft.hitchToAxle_mm) || draft.hitchToAxle_mm < 3500 || draft.hitchToAxle_mm > 11500) {
    errors.push('Avståndet kingpin → axelgruppscentrum måste vara mellan 3 500 och 11 500 mm.');
  }
  if (!Number.isFinite(draft.axleSpread_mm) || draft.axleSpread_mm < 1020 || draft.axleSpread_mm > 2200) {
    errors.push('Inbördes axelavstånd inom boggi/trippel måste vara mellan 1 020 och 2 200 mm.');
  }
  if (!Number.isFinite(draft.kerb_kg) || draft.kerb_kg < 2000 || draft.kerb_kg > 20000) {
    errors.push('Tjänstevikten (fält G) måste vara mellan 2 000 och 20 000 kg.');
  }

  const rearCoupling = posOrNull(draft.hitchToRearCoupling_mm);
  if (draft.template === 'link_3ax') {
    if (rearCoupling === null || rearCoupling < 5000 || rearCoupling > 12500) {
      errors.push('Link-påhängsvagn kräver avstånd kingpin → bakre vändskiva mellan 5 000 och 12 500 mm.');
    }
  } else if (rearCoupling !== null && (rearCoupling < 5000 || rearCoupling > 13000)) {
    errors.push('Bakre kopplingsavstånd (kingpin → bakre koppling) måste vara mellan 5 000 och 13 000 mm.');
  }

  const boxH = posOrNull(draft.boxHeight_mm);
  if (boxH !== null && (boxH < 2200 || boxH > 4600)) {
    errors.push('Totalhöjden måste vara mellan 2 200 och 4 600 mm (eller lämnas tom).');
  }
  const floorH = posOrNull(draft.floorHeight_mm);
  if (floorH !== null && (floorH < 700 || floorH > 1800)) {
    errors.push('Golvhöjden måste vara mellan 700 och 1 800 mm (eller lämnas tom).');
  }
  const cargoH = posOrNull(draft.cargoHeight_mm);
  if (cargoH !== null && (cargoH < 1200 || cargoH > 3400)) {
    errors.push('Fri innerhöjd måste vara mellan 1 200 och 3 400 mm (eller lämnas tom).');
  }

  const grossTech = posOrNull(draft.grossTechnical_kg);
  if (grossTech !== null && grossTech <= draft.kerb_kg) {
    errors.push('Teknisk totalvikt (F.1) måste vara större än tjänstevikten (G).');
  }
  const payloadMax = posOrNull(draft.payloadMax_kg);
  const techAxle = posOrNull(draft.techMaxPerAxle_kg);
  const techGroup = posOrNull(draft.techMaxAxleGroup_kg);
  const techKingpin = posOrNull(draft.techMaxKingpin_kg);

  if (errors.length) return { semi: null, errors };

  const boxLen = Math.round(draft.boxLength_mm);
  const boxWidth = Math.round(draft.boxWidth_mm);
  const frontOv = Math.round(draft.frontOverhangFromHitch_mm);
  const hitchToAxle = Math.round(draft.hitchToAxle_mm);
  const spread = Math.round(draft.axleSpread_mm);

  const halfSpan = ((meta.axleCount - 1) * spread) / 2;
  if (hitchToAxle - halfSpan < 1500) {
    errors.push('Första axeln hamnar för nära kingpin (< 1 500 mm) – kontrollera axelavståndet.');
    return { semi: null, errors };
  }

  const provenance: Record<string, Provenance> = {
    identity: { status: 'preliminary', source: MANUAL_SOURCE },
    'dimensions.length_mm': { status: 'preliminary', source: MANUAL_SOURCE },
    'dimensions.width_mm': { status: 'preliminary', source: MANUAL_SOURCE },
    'dimensions.height_mm':
      boxH !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – totalhöjd kan inte fastställas.' },
    'weights.kerb_kg': { status: 'preliminary', source: MANUAL_SOURCE },
    'weights.grossTechnical_kg':
      grossTech !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – kontrollera fält F.1 i registreringsbevis del 1.' },
    'weights.payloadMax_kg':
      payloadMax !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet i registreringsbevisformuläret.' },
    'weights.tareSplit': { status: 'estimated', source: EST_SPLIT_SRC },
    'weights.tareCogHeight_mm': { status: 'estimated', source: EST_MODEL_SRC },
    'groups.bak.technicalMax_kg':
      techGroup !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – tekniskt axelgruppstryck kan inte fastställas.' },
    'groups.K.technicalMax_kg':
      techKingpin !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – tekniskt max kingpintryck kan inte fastställas.' },
    'cargoSpace.length_mm': { status: 'estimated', source: 'Innerlängd = skåplängd − 100 mm väggtjocklek (schablon)' },
    'cargoSpace.width_mm': { status: 'estimated', source: 'Innerbredd = skåpbredd − 100 mm väggtjocklek (schablon)' },
    'cargoSpace.height_mm':
      cargoH !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – fri innerhöjd kan inte fastställas.' },
    'cargoSpace.floorHeight_mm':
      floorH !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – golvhöjd kan inte fastställas.' },
  };

  for (let i = 1; i <= meta.axleCount; i++) {
    const aid = `B${i}`;
    provenance[`axles.${aid}.position_mm`] = { status: 'preliminary', source: MANUAL_SOURCE };
    provenance[`axles.${aid}.technicalMax_kg`] =
      techAxle !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: `Ej angivet – tekniskt axeltryck ${aid} kan inte fastställas.` };
  }

  const semi: CustomSemiProfile = {
    schemaVersion: 1,
    id: existingIdToUpdate ?? makeCustomSemiId(reg, existing),
    registration: reg,
    make,
    model,
    modelYear: draft.modelYear !== null && Number.isFinite(draft.modelYear) ? Math.round(draft.modelYear) : null,
    bodyType: cleanStr(draft.bodyType),
    template: draft.template,
    boxLength_mm: boxLen,
    boxWidth_mm: boxWidth,
    boxHeight_mm: boxH !== null ? Math.round(boxH) : null,
    floorHeight_mm: floorH !== null ? Math.round(floorH) : null,
    cargoHeight_mm: cargoH !== null ? Math.round(cargoH) : null,
    frontOverhangFromHitch_mm: frontOv,
    hitchToAxle_mm: hitchToAxle,
    axleSpread_mm: spread,
    hitchToRearCoupling_mm: rearCoupling !== null ? Math.round(rearCoupling) : null,
    kerb_kg: Math.round(draft.kerb_kg),
    grossTechnical_kg: grossTech !== null ? Math.round(grossTech) : null,
    payloadMax_kg: payloadMax !== null ? Math.round(payloadMax) : null,
    techMaxPerAxle_kg: techAxle !== null ? Math.round(techAxle) : null,
    techMaxAxleGroup_kg: techGroup !== null ? Math.round(techGroup) : null,
    techMaxKingpin_kg: techKingpin !== null ? Math.round(techKingpin) : null,
    isTemperatureControlled: triOrNull(draft.isTemperatureControlled),
    airSuspension: triOrNull(draft.airSuspension),
    twinTyres: triOrNull(draft.twinTyres),
    liftableFirstAxle: triOrNull(draft.liftableFirstAxle),
    steeredLastAxleUpTo30kmh: triOrNull(draft.steeredLastAxleUpTo30kmh),
    accessRear: triOrNull(draft.accessRear),
    accessLeft: triOrNull(draft.accessLeft),
    accessRight: triOrNull(draft.accessRight),
    accessTailLift: triOrNull(draft.accessTailLift),
    tyreSize: cleanStr(draft.tyreSize),
    provenance,
    notes: [
      'Egen påhängsvagnsprofil skapad i simulatorn – kontrollera mått, vikter och kingpin-gränser mot registreringsbevis del 1.',
      'Tomviktsfördelningen mellan kingpin och bakre axelgrupp är en schablon ur tjänstevikten (estimated).',
    ],
  };

  const schemaErrors = validateProfile(customSemiToProfile(semi));
  if (schemaErrors.length) return { semi: null, errors: schemaErrors };
  return { semi, errors: [] };
}

/** Bygg och validera en ny egen `CustomSemiProfile` ur formulärutkastet. */
export function createCustomSemiProfile(
  draft: CustomSemiDraft,
  existing: readonly CustomSemiProfile[],
): SemiBuildResult {
  return buildCustomSemiInternal(draft, existing, null);
}

/**
 * Uppdatera en befintlig egen påhängsvagnsprofil (`existingId`) med nya fält ur formulärutkastet.
 * Bevarar alltid `id` så att aktiv HCT-koppling (`customSemiIds`) och sparade scenarier inte bryts.
 */
export function updateCustomSemiProfile(
  existingId: string,
  draft: CustomSemiDraft,
  existing: readonly CustomSemiProfile[],
): SemiBuildResult {
  return buildCustomSemiInternal(draft, existing, existingId);
}

const BUILTIN_SEMI_SOURCES: Record<
  BuiltinSemiSourceKey,
  { label: string; template: CustomSemiTemplateId; unit: () => ArticulatedUnitSpec }
> = {
  semi136_rear: {
    label: 'Påhängsvagn 13,55 m (standard/bakre)',
    template: 'semi_3ax_136',
    unit: () => HCT_PRESETS.semi136.units[0]!,
  },
  semi136_front: {
    label: 'Främre påhängsvagn 13,55 m (A-dubbel)',
    template: 'semi_3ax_136',
    unit: () => HCT_PRESETS.adouble34.units[0]!,
  },
  link_l1: {
    label: 'Link-påhängsvagn 7,8 m (B-dubbel)',
    template: 'link_3ax',
    unit: () => HCT_PRESETS.bdouble32.units[0]!,
  },
};

export const BUILTIN_SEMI_LIST: readonly { key: BuiltinSemiSourceKey; label: string; template: CustomSemiTemplateId }[] = [
  { key: 'semi136_rear', label: BUILTIN_SEMI_SOURCES.semi136_rear.label, template: 'semi_3ax_136' },
  { key: 'semi136_front', label: BUILTIN_SEMI_SOURCES.semi136_front.label, template: 'semi_3ax_136' },
  { key: 'link_l1', label: BUILTIN_SEMI_SOURCES.link_l1.label, template: 'link_3ax' },
];

/**
 * Duplicera en inbyggd typpåhängsvagn som utgångspunkt för en egen registrerad påhängsvagn.
 * Alla tekniska maxgränser, höjder och TSFS-utrustningsval lämnas strikt `null` ("okänt") så att
 * typfordonets spelantaganden aldrig kopieras som registrerade uppgifter.
 */
export function duplicateBuiltinSemiAsCustom(
  sourceKey: BuiltinSemiSourceKey,
  newRegistration: string,
  existing: readonly CustomSemiProfile[],
): SemiBuildResult {
  const src = BUILTIN_SEMI_SOURCES[sourceKey];
  const u = src.unit();
  const draft: CustomSemiDraft = {
    ...defaultSemiDraftForTemplate(src.template),
    registration: newRegistration,
    make: 'Egen påhängsvagn',
    model: src.label,
    boxLength_mm: Math.round(u.boxLength_m * 1000),
    boxWidth_mm: Math.round(u.boxWidth_m * 1000),
    frontOverhangFromHitch_mm: Math.round(u.frontOverhangFromHitch_m * 1000),
    hitchToAxle_mm: Math.round(u.hitchToAxle_m * 1000),
    axleSpread_mm: Math.round(u.axleSpread_m * 1000),
    hitchToRearCoupling_mm: u.hitchToRearCoupling_m !== null ? Math.round(u.hitchToRearCoupling_m * 1000) : null,
    kerb_kg: Math.round(u.tare_kg),
  };
  const res = createCustomSemiProfile(draft, existing);
  if (res.semi) {
    res.semi.notes = [
      `Skapad ur typfordonet ${src.label}. Alla tekniska gränser, höjder och TSFS 2025:17-utrustningsval har lämnats okända (null) – fyll i från registreringsbevis del 1.`,
    ];
  }
  return res;
}

/**
 * Duplicera en befintlig egen påhängsvagn under nytt registreringsnummer.
 * Källan muteras aldrig och all ev. `verified`/`measured`-proveniens nedgraderas till `preliminary`.
 */
export function duplicateCustomSemi(
  source: CustomSemiProfile,
  newRegistration: string,
  existing: readonly CustomSemiProfile[],
): SemiBuildResult {
  const reg = normalizeRegistration(newRegistration);
  const errors: string[] = [];
  if (!REG_RE.test(reg)) {
    errors.push('Ange ett giltigt registreringsnummer (2–8 tecken, A–Ö och 0–9, t.ex. SMX34A).');
  } else if (existing.some((s) => normalizeRegistration(s.registration) === reg)) {
    errors.push(`Registreringsnumret ${reg} finns redan bland dina egna påhängsvagnar.`);
  }
  if (errors.length) return { semi: null, errors };

  const copy = JSON.parse(JSON.stringify(source)) as CustomSemiProfile;
  copy.id = makeCustomSemiId(reg, existing);
  copy.registration = reg;

  const downgraded: Record<string, Provenance> = {};
  const copySrc = `Kopierad från ${source.registration} – kontrollera mot registreringsbevis`;
  for (const [k, prov] of Object.entries(copy.provenance ?? {})) {
    if (prov.status === 'verified' || prov.status === 'measured') {
      downgraded[k] = {
        status: 'preliminary',
        source: copySrc,
        ...(prov.note ? { note: prov.note } : {}),
        ...(prov.uncertainty !== undefined ? { uncertainty: prov.uncertainty } : {}),
      };
    } else {
      downgraded[k] = { ...prov };
    }
  }
  copy.provenance = downgraded;
  copy.notes = [
    `Duplicerad från ${source.registration}. Samtliga tidigare verifierade/uppmätta uppgifter har nedgraderats till preliminära – kontrollera mot registreringsbevis del 1.`,
  ];

  const schemaErrors = validateProfile(customSemiToProfile(copy));
  if (schemaErrors.length) return { semi: null, errors: schemaErrors };
  return { semi: copy, errors: [] };
}

/** Exportera en egen påhängsvagn som läsbar JSON-sträng. */
export function exportCustomSemiJson(cs: CustomSemiProfile): string {
  return JSON.stringify(cs, null, 2);
}

const VALID_TEMPLATES = new Set<CustomSemiTemplateId>(['semi_3ax_136', 'semi_2ax_city', 'link_3ax']);

function numFieldOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Importera och strikt validera en egen påhängsvagn från JSON-text. */
export function parseCustomSemiJson(
  text: string,
  existing: readonly CustomSemiProfile[],
): SemiBuildResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { semi: null, errors: ['Filen innehåller inte giltig JSON.'] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { semi: null, errors: ['Ogiltigt påhängsvagnsformat (förväntar ett JSON-objekt).'] };
  }
  const o = raw as Record<string, unknown>;
  if (o.schemaVersion !== 1) {
    return { semi: null, errors: ['Okänd schemaversion i påhängsvagnsfilen (kräver schemaVersion: 1).'] };
  }
  if (typeof o.template !== 'string' || !VALID_TEMPLATES.has(o.template as CustomSemiTemplateId)) {
    return { semi: null, errors: ['Ogiltig eller saknad påhängsvagnstyp (template) i filen.'] };
  }
  const template = o.template as CustomSemiTemplateId;

  const draft: CustomSemiDraft = {
    template,
    registration: typeof o.registration === 'string' ? o.registration : '',
    make: typeof o.make === 'string' ? o.make : '',
    model: typeof o.model === 'string' ? o.model : '',
    modelYear: numFieldOrNull(o.modelYear),
    bodyType: typeof o.bodyType === 'string' ? o.bodyType : null,
    boxLength_mm: numFieldOrNull(o.boxLength_mm) ?? NaN,
    boxWidth_mm: numFieldOrNull(o.boxWidth_mm) ?? NaN,
    boxHeight_mm: numFieldOrNull(o.boxHeight_mm),
    floorHeight_mm: numFieldOrNull(o.floorHeight_mm),
    cargoHeight_mm: numFieldOrNull(o.cargoHeight_mm),
    frontOverhangFromHitch_mm: numFieldOrNull(o.frontOverhangFromHitch_mm) ?? NaN,
    hitchToAxle_mm: numFieldOrNull(o.hitchToAxle_mm) ?? NaN,
    axleSpread_mm: numFieldOrNull(o.axleSpread_mm) ?? NaN,
    hitchToRearCoupling_mm: numFieldOrNull(o.hitchToRearCoupling_mm),
    kerb_kg: numFieldOrNull(o.kerb_kg) ?? NaN,
    grossTechnical_kg: numFieldOrNull(o.grossTechnical_kg),
    payloadMax_kg: numFieldOrNull(o.payloadMax_kg),
    techMaxPerAxle_kg: numFieldOrNull(o.techMaxPerAxle_kg),
    techMaxAxleGroup_kg: numFieldOrNull(o.techMaxAxleGroup_kg),
    techMaxKingpin_kg: numFieldOrNull(o.techMaxKingpin_kg),
    isTemperatureControlled: triOrNull(o.isTemperatureControlled),
    airSuspension: triOrNull(o.airSuspension),
    twinTyres: triOrNull(o.twinTyres),
    liftableFirstAxle: triOrNull(o.liftableFirstAxle),
    steeredLastAxleUpTo30kmh: triOrNull(o.steeredLastAxleUpTo30kmh),
    accessRear: triOrNull(o.accessRear),
    accessLeft: triOrNull(o.accessLeft),
    accessRight: triOrNull(o.accessRight),
    accessTailLift: triOrNull(o.accessTailLift),
    tyreSize: typeof o.tyreSize === 'string' ? o.tyreSize : null,
  };

  return createCustomSemiProfile(draft, existing);
}

/** Defensiv laddning av lagrade egna påhängsvagnar från localStorage. */
export function sanitizeStoredCustomSemis(raw: unknown): CustomSemiProfile[] {
  if (!Array.isArray(raw)) return [];
  const valid: CustomSemiProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawId =
      typeof (item as Record<string, unknown>).id === 'string'
        ? ((item as Record<string, unknown>).id as string).trim()
        : '';
    const parsed = parseCustomSemiJson(JSON.stringify(item), valid);
    if (parsed.semi) {
      if (rawId && !valid.some((s) => s.id === rawId)) {
        parsed.semi.id = rawId;
      }
      valid.push(parsed.semi);
    }
  }
  return valid;
}
