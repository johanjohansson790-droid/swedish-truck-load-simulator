/**
 * Ren domänbyggare för egna registrerade släpprofiler (registreringsbevis del 1 → CustomTrailerProfile,
 * VehicleProfile & TrailerSpec) samt säker duplicering och JSON-export/import.
 *
 * Principer (strikt proveniens, noll påhittade släpdata):
 *  - Inga tekniska gränser (F.1 totalvikt, N.1–N.5 axeltryck, boggi-/trippeltryck, dragöglans D/Dc/V/S)
 *    eller utrustningsuppgifter (luftfjädring, tvillingmontage, innerhöjd, öppningar) fylls i bakom ryggen
 *    på användaren: allt som lämnas tomt sparas som `null` och märks `status: 'unknown'` ("kan inte fastställas").
 *  - Alla mått och vikter som användaren matar in märks `status: 'preliminary'` med `source: MANUAL_SOURCE`.
 *  - Fysikkrävda schabloner som saknas i registreringsbeviset (tomviktsfördelning mellan axelgrupper,
 *    tomviktens TP-höjd, boggidelning och tröghetsmoment) märks uttryckligen `status: 'estimated'`.
 *  - Vid duplicering av inbyggt typsläp eller befintlig egen släpprofil nedgraderas all ev. `verified`/`measured`-
 *    proveniens och aldrig muteras källprofilen.
 */
import { TRAILER_PRESETS, type TrailerSpec } from '../physics/trailer';
import { validateProfile } from './adapter';
import { normalizeRegistration } from './builder';
import {
  applyTrailerSpecOverride,
  pruneTrailerOverride,
  type LoadableTrailerKey,
  type TrailerChassisOverride,
} from './chassisLab';
import { MANUAL_SOURCE } from './registry';
import type { Provenance, VehicleAxleProfile, VehicleProfile } from './types';

export type CustomTrailerTemplateId = 'center_axle_2' | 'full_trailer_4' | 'full_trailer_5';

export interface CustomTrailerTemplateMeta {
  id: CustomTrailerTemplateId;
  label: string;
  short: string;
  description: string;
  basePreset: LoadableTrailerKey;
  kind: 'center_axle' | 'full_trailer';
  axleCount: 2 | 4 | 5;
  rearBogieAxles: 2 | 3;
}

export const CUSTOM_TRAILER_TEMPLATES: readonly CustomTrailerTemplateMeta[] = [
  {
    id: 'center_axle_2',
    label: '2-axlig centralaxelkärra',
    short: '2-axl kärra',
    description: 'Skåp- eller flakkärra (T1 + T2) med vertikal stödlast S på dragbilens dragkrok.',
    basePreset: 'box18',
    kind: 'center_axle',
    axleCount: 2,
    rearBogieAxles: 2,
  },
  {
    id: 'full_trailer_4',
    label: '4-axligt fullsläp (2+2, 24 m)',
    short: '4-axl fullsläp',
    description: 'Vändskivesläp med 2-axlig styrbar dolly (D1–D2) och 2-axlig bakboggi (B1–B2). Stödlast S = 0 kg.',
    basePreset: 'full32',
    kind: 'full_trailer',
    axleCount: 4,
    rearBogieAxles: 2,
  },
  {
    id: 'full_trailer_5',
    label: '5-axligt BK4-fullsläp (2+3, 25,25 m)',
    short: '5-axl BK4-fullsläp',
    description: 'BK4-vändskivesläp med 2-axlig dolly (D1–D2) och 3-axlig trippelboggi bak (B1–B3). Stödlast S = 0 kg.',
    basePreset: 'full38',
    kind: 'full_trailer',
    axleCount: 5,
    rearBogieAxles: 3,
  },
];

export interface CustomTrailerDraft {
  template: CustomTrailerTemplateId;
  /** Valfri bas-preset (t.ex. 'box12' vid duplicering av 12 t typsläp); annars styrs den av mallen */
  basePreset?: LoadableTrailerKey;
  registration: string;
  make: string;
  model: string;
  modelYear: number | null;
  bodyType: string | null;
  /** Avstånd kopplingsögla → skåpets framvägg (dragstångslängd) [mm] */
  drawbarLength_mm: number;
  /** Centralaxelkärra: avstånd kopplingsögla → boggicentrum [mm] */
  hitchToAxle_mm: number;
  /** Fullsläp: avstånd kopplingsögla → främre dollyboggi/vändkrans L_d [mm] */
  dollyHitchToAxle_mm: number | null;
  /** Fullsläp: avstånd vändkrans → bakre boggi-/trippelcentrum L_w [mm] */
  turntableToRearAxle_mm: number | null;
  /** Inbördes axelavstånd inom boggi eller per steg i trippel [mm] (≥ 1 020 mm) */
  bogieSpread_mm: number;
  /** Yttre skåplängd [mm] */
  boxLength_mm: number;
  /** Yttre skåpbredd [mm] */
  boxWidth_mm: number;
  /** Valfri totalhöjd [mm] (null → okänd i profilen, schablon i 3D) */
  boxHeight_mm: number | null;
  /** Valfri golvhöjd över mark [mm] (null → okänd i profilen, schablon i 3D) */
  floorHeight_mm: number | null;
  /** Valfri fri innerhöjd i lastutrymmet [mm] (null → "kan inte fastställas") */
  cargoHeight_mm: number | null;
  /** Tjänstevikt [kg] (fält G i registreringsbevis del 1) */
  kerb_kg: number;
  /** Valfria tekniska maxgränser [kg] (fält F.1, N.1–N.5); null → "kan inte fastställas" */
  grossTechnical_kg: number | null;
  payloadMax_kg: number | null;
  techMaxPerAxle_kg: number | null;
  techMaxFrontGroup_kg: number | null;
  techMaxRearGroup_kg: number | null;
  /** Valfri dragöglans typskylt (UNECE R55); null → "kan inte fastställas" */
  couplingD_kN: number | null;
  couplingDc_kN: number | null;
  couplingV_kN: number | null;
  maxVertical_kg: number | null;
  /** Utrustning (tre-värd: true / false / null = okänt) */
  airSuspension: boolean | null;
  twinTyres: boolean | null;
  accessRear: boolean | null;
  accessLeft: boolean | null;
  accessRight: boolean | null;
  accessTailLift: boolean | null;
  tyreSize: string | null;
}

export interface CustomTrailerProfile {
  schemaVersion: 1;
  id: string;
  registration: string;
  make: string;
  model: string;
  modelYear: number | null;
  bodyType: string | null;
  template: CustomTrailerTemplateId;
  basePreset: LoadableTrailerKey;
  drawbarLength_mm: number;
  hitchToAxle_mm: number;
  dollyHitchToAxle_mm: number | null;
  turntableToRearAxle_mm: number | null;
  bogieSpread_mm: number;
  boxLength_mm: number;
  boxWidth_mm: number;
  boxHeight_mm: number | null;
  floorHeight_mm: number | null;
  cargoHeight_mm: number | null;
  kerb_kg: number;
  grossTechnical_kg: number | null;
  payloadMax_kg: number | null;
  techMaxPerAxle_kg: number | null;
  techMaxFrontGroup_kg: number | null;
  techMaxRearGroup_kg: number | null;
  couplingD_kN: number | null;
  couplingDc_kN: number | null;
  couplingV_kN: number | null;
  maxVertical_kg: number | null;
  airSuspension: boolean | null;
  twinTyres: boolean | null;
  accessRear: boolean | null;
  accessLeft: boolean | null;
  accessRight: boolean | null;
  accessTailLift: boolean | null;
  tyreSize: string | null;
  provenance: Record<string, Provenance>;
  notes: string[];
}

export interface TrailerBuildResult {
  trailer: CustomTrailerProfile | null;
  errors: string[];
}

export const CUSTOM_TRAILER_PROFILE_PREFIX = '__custom_trailer_';
export const customTrailerProfileId = (id: string) => `${CUSTOM_TRAILER_PROFILE_PREFIX}${id}`;

const REG_RE = /^[A-ZÅÄÖ0-9]{2,8}$/;
const EST_SPLIT_SRC = 'Schablonfördelning ur tjänstevikt – ej vägd per axel';
const EST_MODEL_SRC = 'Modellparameter (uppskattad) – inte uppgift ur registreringsbevis';

/** Schablontjänstevikter för de 4 inbyggda typsläpen (används endast vid "Duplicera som eget släp"). */
const BUILTIN_TRAILER_TARES: Record<LoadableTrailerKey, { tare_kg: number; template: CustomTrailerTemplateId }> = {
  box12: { tare_kg: 4200, template: 'center_axle_2' },
  box18: { tare_kg: 5200, template: 'center_axle_2' },
  full32: { tare_kg: 8600, template: 'full_trailer_4' },
  full38: { tare_kg: 9800, template: 'full_trailer_5' },
};

function templateMeta(tpl: CustomTrailerTemplateId): CustomTrailerTemplateMeta {
  return CUSTOM_TRAILER_TEMPLATES.find((t) => t.id === tpl) ?? CUSTOM_TRAILER_TEMPLATES[0]!;
}

function makeCustomTrailerId(reg: string, existing: readonly CustomTrailerProfile[]): string {
  const existingIds = new Set(existing.map((t) => t.id.toUpperCase()));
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
 * Rent formulärutkast för vald släptyp.
 * Samtliga valfria tekniska gränser, kopplingsmärkningar och tre-värda utrustningsval startar som `null` ("okänt").
 */
export function defaultTrailerDraftForTemplate(template: CustomTrailerTemplateId): CustomTrailerDraft {
  const meta = templateMeta(template);
  const preset = TRAILER_PRESETS[meta.basePreset];
  const isFull = meta.kind === 'full_trailer';
  const tare = BUILTIN_TRAILER_TARES[meta.basePreset].tare_kg;
  return {
    template,
    basePreset: meta.basePreset,
    registration: '',
    make: '',
    model: '',
    modelYear: null,
    bodyType: 'Skåp',
    drawbarLength_mm: Math.round(preset.drawbarLength_m * 1000),
    hitchToAxle_mm: Math.round(preset.hitchToAxle_m * 1000),
    dollyHitchToAxle_mm: isFull ? Math.round((preset.dollyHitchToAxle_m ?? 3.15) * 1000) : null,
    turntableToRearAxle_mm: isFull ? Math.round((preset.turntableToRearAxle_m ?? 7.45) * 1000) : null,
    bogieSpread_mm: Math.round(preset.bogieSpread_m * 1000),
    boxLength_mm: Math.round(preset.boxLength_m * 1000),
    boxWidth_mm: Math.round(preset.boxWidth_m * 1000),
    boxHeight_mm: null,
    floorHeight_mm: null,
    cargoHeight_mm: null,
    kerb_kg: tare,
    grossTechnical_kg: null,
    payloadMax_kg: null,
    techMaxPerAxle_kg: null,
    techMaxFrontGroup_kg: null,
    techMaxRearGroup_kg: null,
    couplingD_kN: null,
    couplingDc_kN: null,
    couplingV_kN: null,
    maxVertical_kg: null,
    airSuspension: null,
    twinTyres: null,
    accessRear: null,
    accessLeft: null,
    accessRight: null,
    accessTailLift: null,
    tyreSize: null,
  };
}

/**
 * Konvertera en egen släpprofil till realtidsfysikens/3D-modellens `TrailerSpec`.
 * Tröghetsmoment och krängstyvhet skalas fysikaliskt utifrån mallen och skåplängden.
 */
export function customTrailerToSpec(
  ct: CustomTrailerProfile,
  override?: TrailerChassisOverride | null,
): TrailerSpec {
  const meta = templateMeta(ct.template);
  const preset = TRAILER_PRESETS[ct.basePreset];
  const isFull = meta.kind === 'full_trailer';
  const rearBogieAxles = meta.rearBogieAxles;

  const boxLength_m = ct.boxLength_mm / 1000;
  const boxWidth_m = ct.boxWidth_mm / 1000;
  const boxHeight_m = (ct.boxHeight_mm ?? Math.round(preset.boxHeight_m * 1000)) / 1000;
  const floorHeight_m = (ct.floorHeight_mm ?? Math.round(preset.floorHeight_m * 1000)) / 1000;
  const drawbarLength_m = ct.drawbarLength_mm / 1000;
  const bogieSpread_m = ct.bogieSpread_mm / 1000;

  const dollyHitchToAxle_m = isFull ? (ct.dollyHitchToAxle_mm ?? 3150) / 1000 : undefined;
  const turntableToRearAxle_m = isFull ? (ct.turntableToRearAxle_mm ?? 7450) / 1000 : undefined;
  const hitchToAxle_m = isFull
    ? (dollyHitchToAxle_m! + turntableToRearAxle_m!)
    : ct.hitchToAxle_mm / 1000;

  const refMass_kg = Math.max(ct.kerb_kg, ct.grossTechnical_kg ?? preset.mass_kg);
  const massScale = refMass_kg / Math.max(1000, preset.mass_kg);
  const lenScale = boxLength_m / Math.max(2, preset.boxLength_m);

  const frontAxleShare = isFull ? (rearBogieAxles >= 3 ? 0.4 : 0.45) : undefined;
  const emptyCoupling_kg = isFull ? 0 : Math.round(ct.kerb_kg * 0.065);
  const hitchToCog_m = isFull
    ? dollyHitchToAxle_m! + turntableToRearAxle_m! * (1 - frontAxleShare!)
    : hitchToAxle_m * (1 - emptyCoupling_kg / Math.max(1, ct.kerb_kg));

  const baseSpec: TrailerSpec = {
    id: ct.basePreset,
    kind: meta.kind,
    label: `${ct.registration} · ${ct.make} ${ct.model}`,
    short: ct.registration,
    mass_kg: Math.round(refMass_kg),
    couplingLoad_kg: emptyCoupling_kg,
    hitchToAxle_m,
    hitchToCog_m,
    ...(isFull
      ? {
          dollyHitchToAxle_m,
          turntableToRearAxle_m,
          frontAxleShare,
        }
      : {}),
    rearBogieAxles,
    boxLength_m,
    boxWidth_m,
    boxHeight_m,
    floorHeight_m,
    drawbarLength_m,
    bogieSpread_m,
    trackWidth_m: preset.trackWidth_m,
    twinTyres: ct.twinTyres === true,
    cogHeight_m: preset.cogHeight_m,
    rollAxisHeight_m: preset.rollAxisHeight_m,
    izz_kgm2: Math.max(20_000, Math.round(preset.izz_kgm2 * massScale * lenScale * lenScale)),
    ixx_kgm2: Math.max(8_000, Math.round(preset.ixx_kgm2 * massScale)),
    rollStiffness_NmPerRad: Math.round(preset.rollStiffness_NmPerRad * Math.max(0.6, Math.min(1.6, massScale))),
    rollDamping_NmsPerRad: Math.round(preset.rollDamping_NmsPerRad * Math.max(0.6, Math.min(1.6, massScale))),
    extraAeroArea_m2: Math.round(preset.extraAeroArea_m2 * (boxWidth_m / preset.boxWidth_m) * (boxHeight_m / preset.boxHeight_m) * 10) / 10,
    note: `Egen släpprofil ${ct.registration} (${ct.make} ${ct.model}) – sparad lokalt.`,
  };

  return applyTrailerSpecOverride(baseSpec, override);
}

/**
 * Konvertera en egen släpprofil till regel- och fysikmotorns `VehicleProfile`.
 * Håller ramens koordinatnollpunkt fast vid originalets första axel även när Axellabbet är aktivt.
 */
export function customTrailerToProfile(
  ct: CustomTrailerProfile,
  override?: TrailerChassisOverride | null,
): VehicleProfile {
  const baseSp = customTrailerToSpec(ct, null);
  const cleanOv = pruneTrailerOverride(ct.basePreset, override, baseSp);
  const sp = cleanOv ? applyTrailerSpecOverride(baseSp, cleanOv) : baseSp;
  const isFull = sp.kind === 'full_trailer';
  const s = sp.bogieSpread_m;
  const mm = (m: number) => Math.round(m * 1000);

  const buildLayout = (spec: TrailerSpec) => {
    const entries: { id: string; label: string; xFromHitch: number; group: 'front' | 'rear'; coupling?: boolean }[] = [];
    if (spec.kind === 'full_trailer') {
      const ld = spec.dollyHitchToAxle_m ?? 3.15;
      const lw = spec.turntableToRearAxle_m ?? 7.45;
      const bs = spec.bogieSpread_m;
      entries.push({ id: 'D1', label: 'Dolly fram', xFromHitch: ld - bs / 2, group: 'front' });
      entries.push({ id: 'D2', label: 'Dolly bak', xFromHitch: ld + bs / 2, group: 'front' });
      const rc = ld + lw;
      if ((spec.rearBogieAxles ?? 2) >= 3) {
        entries.push({ id: 'B1', label: 'Trippel 1', xFromHitch: rc - bs, group: 'rear' });
        entries.push({ id: 'B2', label: 'Trippel 2', xFromHitch: rc, group: 'rear' });
        entries.push({ id: 'B3', label: 'Trippel 3', xFromHitch: rc + bs, group: 'rear' });
      } else {
        entries.push({ id: 'B1', label: 'Boggi fram', xFromHitch: rc - bs / 2, group: 'rear' });
        entries.push({ id: 'B2', label: 'Boggi bak', xFromHitch: rc + bs / 2, group: 'rear' });
      }
    } else {
      const bs = spec.bogieSpread_m;
      entries.push({ id: 'K', label: 'Dragögla (stödlast S)', xFromHitch: 0, group: 'front', coupling: true });
      entries.push({ id: 'T1', label: 'Släpaxel 1', xFromHitch: spec.hitchToAxle_m - bs / 2, group: 'rear' });
      entries.push({ id: 'T2', label: 'Släpaxel 2', xFromHitch: spec.hitchToAxle_m + bs / 2, group: 'rear' });
    }
    return { origin_m: entries[0]!.xFromHitch, axles: entries };
  };

  const baseLay = buildLayout(baseSp);
  const lay = cleanOv ? buildLayout(sp) : baseLay;
  const origin = baseLay.origin_m;
  const front = lay.axles.filter((a) => a.group === 'front');
  const rear = lay.axles.filter((a) => a.group === 'rear');

  // Statisk tomviktsfördelning som alltid summerar exakt till ct.kerb_kg
  const tare: Record<string, number> = {};
  if (isFull) {
    const baseLd = baseSp.dollyHitchToAxle_m ?? 3.15;
    const baseLw = baseSp.turntableToRearAxle_m ?? 7.45;
    const share0 = rear.length >= 3 ? 0.4 : 0.45;
    let share = share0;
    if (cleanOv) {
      const ld = sp.dollyHitchToAxle_m ?? baseLd;
      const lw = sp.turntableToRearAxle_m ?? baseLw;
      const rearC = ld + lw;
      const baseRearC = baseLd + baseLw;
      const xTare0 = baseLd * share0 + baseRearC * (1 - share0);
      const axleUnsprung = Math.min(600, (ct.kerb_kg * 0.35) / (front.length + rear.length));
      const xTareNew =
        xTare0 + (axleUnsprung * front.length * (ld - baseLd) + axleUnsprung * rear.length * (rearC - baseRearC)) / ct.kerb_kg;
      share = Math.min(0.88, Math.max(0.12, (rearC - xTareNew) / Math.max(2.0, lw)));
    }
    const frontTotal = Math.round(ct.kerb_kg * share);
    const rearTotal = ct.kerb_kg - frontTotal;
    const fBase = Math.floor(frontTotal / front.length);
    front.forEach((a, i) => {
      tare[a.id] = fBase + (i === 0 ? frontTotal - fBase * front.length : 0);
    });
    const rBase = Math.floor(rearTotal / rear.length);
    rear.forEach((a, i) => {
      tare[a.id] = rBase + (i === 0 ? rearTotal - rBase * rear.length : 0);
    });
  } else {
    const s0Base = Math.round(ct.kerb_kg * 0.065);
    let s0 = s0Base;
    if (cleanOv) {
      const baseHta = baseSp.hitchToAxle_m;
      const xTare0 = ((ct.kerb_kg - s0Base) * baseHta) / ct.kerb_kg;
      const axleUnsprung = Math.min(600, (ct.kerb_kg * 0.35) / rear.length);
      const xTareNew = xTare0 + (axleUnsprung * rear.length * (sp.hitchToAxle_m - baseHta)) / ct.kerb_kg;
      s0 = Math.max(0, Math.round(ct.kerb_kg * (1 - xTareNew / sp.hitchToAxle_m)));
    }
    tare.K = s0;
    const rearTotal = Math.max(0, ct.kerb_kg - s0);
    const rBase = Math.floor(rearTotal / rear.length);
    rear.forEach((a, i) => {
      tare[a.id] = rBase + (i === 0 ? rearTotal - rBase * rear.length : 0);
    });
  }

  const axles: VehicleAxleProfile[] = lay.axles.map((a) => ({
    id: a.id,
    label: a.label,
    position_mm: mm(a.xFromHitch - origin),
    role: 'trailer',
    driven: false,
    steered: isFull && a.group === 'front' ? true : false,
    liftable: false,
    twinTyres: a.coupling ? null : ct.twinTyres,
    airSuspension: a.coupling ? null : ct.airSuspension,
    trackWidth_mm: a.coupling ? null : mm(sp.trackWidth_m),
    tare_kg: tare[a.id]!,
    technicalMax_kg: a.coupling ? null : ct.techMaxPerAxle_kg,
    tyre: a.coupling ? { size: null, loadIndex: null } : { size: ct.tyreSize, loadIndex: null },
    ...(a.coupling ? { coupling: true } : {}),
  }));

  const equal = (ids: string[]) => Object.fromEntries(ids.map((x) => [x, 1 / ids.length]));
  const vehicleRear_m = sp.drawbarLength_m + sp.boxLength_m;
  const totalRearFromOriginMm = mm(vehicleRear_m - origin);
  const lastAxlePosMm = axles[axles.length - 1]!.position_mm;
  const realAxleCount = axles.filter((a) => !a.coupling).length;
  const tareCogHeight_mm = isFull ? 1050 : 1000;

  const provenance: Record<string, Provenance> = {
    ...ct.provenance,
    'weights.tareCogHeight_mm': {
      status: 'estimated',
      source: EST_MODEL_SRC,
      note: 'Schablonvärde för tomviktens tyngdpunktshöjd på släp.',
    },
    ...(isFull
      ? {
          'groups.dolly.share': { status: 'estimated', source: EST_MODEL_SRC, note: 'Lika fördelning inom dollyboggin antas.' },
          'groups.bak.share': { status: 'estimated', source: EST_MODEL_SRC, note: 'Lika fördelning inom bakre axelgruppen antas.' },
        }
      : {
          'groups.boggi.share': { status: 'estimated', source: EST_MODEL_SRC, note: 'Mekaniskt balanserad boggi antas (lika fördelning).' },
        }),
    ...Object.fromEntries(
      axles.map((a) => [
        `axles.${a.id}.tare_kg`,
        { status: 'estimated' as const, source: EST_SPLIT_SRC, note: 'Schablonfördelning ur tjänstevikt (fält G).', uncertainty: 180 },
      ]),
    ),
    ...(cleanOv
      ? Object.fromEntries(
          axles.map((a) => [
            `axles.${a.id}.position_mm`,
            { status: 'preliminary' as const, source: 'Axellabb (experimentläge)', note: `Släpets axelläge justerat i Axellabbet (spridning ${s.toFixed(2).replace('.', ',')} m).` },
          ]),
        )
      : {}),
  };

  return {
    schemaVersion: 1,
    revision: 1,
    id: customTrailerProfileId(ct.id),
    registration: ct.registration,
    category: isFull ? 'full_trailer' : 'center_axle_trailer',
    make: ct.make,
    model: ct.model,
    modelYear: ct.modelYear,
    axleConfiguration: `${realAxleCount}-axligt ${isFull ? 'fullsläp' : 'centralaxelsläp'}`,
    bodyType: ct.bodyType ?? 'Skåp (egen släpprofil)',
    bodyAccess: {
      rear: ct.accessRear,
      left: ct.accessLeft,
      right: ct.accessRight,
      tailLift: ct.accessTailLift,
    },
    dimensions: {
      length_mm: ct.drawbarLength_mm + ct.boxLength_mm,
      width_mm: ct.boxWidth_mm,
      height_mm: ct.boxHeight_mm,
    },
    powertrain: null,
    dynamics: null,
    axles,
    groups: [
      isFull
        ? {
            id: 'dolly',
            label: 'Dollyboggi',
            kind: 'bogie',
            axleIds: front.map((a) => a.id),
            share: { kind: 'fixed', shares: equal(front.map((a) => a.id)) },
            shareBasis: 'total',
            shareUncertainty: 0.03,
            technicalMax_kg: ct.techMaxFrontGroup_kg,
          }
        : {
            id: 'K',
            label: 'Dragögla',
            kind: 'coupling',
            axleIds: ['K'],
            share: { kind: 'fixed', shares: { K: 1 } },
            shareBasis: 'total',
            shareUncertainty: 0,
            technicalMax_kg: null,
          },
      {
        id: isFull ? 'bak' : 'boggi',
        label: rear.length >= 3 ? 'Trippelboggi' : 'Släpboggi',
        kind: rear.length >= 3 ? 'triple' : 'bogie',
        axleIds: rear.map((a) => a.id),
        share: { kind: 'fixed', shares: equal(rear.map((a) => a.id)) },
        shareBasis: 'total',
        shareUncertainty: rear.length === 2 ? 0.03 : 0,
        technicalMax_kg: ct.techMaxRearGroup_kg,
      },
    ],
    weights: {
      kerb_kg: ct.kerb_kg,
      grossTechnical_kg: ct.grossTechnical_kg,
      payloadMax_kg: ct.payloadMax_kg,
      tareMeasuredWithLifted: [],
      tareCogHeight_mm,
      tareCogLateral_mm: 0,
    },
    rearOverhang_mm: Math.max(0, totalRearFromOriginMm - lastAxlePosMm),
    cargoSpace: {
      front_mm: mm(sp.drawbarLength_m + 0.05 - origin),
      length_mm: Math.max(1000, ct.boxLength_mm - 100),
      width_mm: Math.max(1000, ct.boxWidth_mm - 100),
      height_mm: ct.cargoHeight_mm,
      floorHeight_mm: ct.floorHeight_mm,
    },
    coupling: {
      kind: 'drawbar_eye',
      position_mm: mm(-origin),
      dValue_kN: ct.couplingD_kN,
      dcValue_kN: ct.couplingDc_kN,
      vValue_kN: ct.couplingV_kN,
      maxVertical_kg: ct.maxVertical_kg,
      maxTrailer_kg: null,
    },
    uncertainty: { tarePerAxle_kg: 180, axlePosition_mm: 20, cargoMassFraction: 0.02, cargoPosition_mm: 30 },
    provenance,
    notes: [
      ...ct.notes,
      ...(cleanOv ? ['Axellabb aktivt: släpets axelgrupper är flyttade från profilens grundmått.'] : []),
    ],
  };
}

/**
 * Konvertera en sparad egen släpprofil tillbaka till ett redigerbart formulärutkast utan dataförlust.
 */
export function customTrailerToDraft(ct: CustomTrailerProfile): CustomTrailerDraft {
  return {
    template: ct.template,
    basePreset: ct.basePreset,
    registration: ct.registration,
    make: ct.make,
    model: ct.model,
    modelYear: ct.modelYear,
    bodyType: ct.bodyType,
    drawbarLength_mm: ct.drawbarLength_mm,
    hitchToAxle_mm: ct.hitchToAxle_mm,
    dollyHitchToAxle_mm: ct.dollyHitchToAxle_mm,
    turntableToRearAxle_mm: ct.turntableToRearAxle_mm,
    bogieSpread_mm: ct.bogieSpread_mm,
    boxLength_mm: ct.boxLength_mm,
    boxWidth_mm: ct.boxWidth_mm,
    boxHeight_mm: ct.boxHeight_mm,
    floorHeight_mm: ct.floorHeight_mm,
    cargoHeight_mm: ct.cargoHeight_mm,
    kerb_kg: ct.kerb_kg,
    grossTechnical_kg: ct.grossTechnical_kg,
    payloadMax_kg: ct.payloadMax_kg,
    techMaxPerAxle_kg: ct.techMaxPerAxle_kg,
    techMaxFrontGroup_kg: ct.techMaxFrontGroup_kg,
    techMaxRearGroup_kg: ct.techMaxRearGroup_kg,
    couplingD_kN: ct.couplingD_kN,
    couplingDc_kN: ct.couplingDc_kN,
    couplingV_kN: ct.couplingV_kN,
    maxVertical_kg: ct.maxVertical_kg,
    airSuspension: ct.airSuspension,
    twinTyres: ct.twinTyres,
    accessRear: ct.accessRear,
    accessLeft: ct.accessLeft,
    accessRight: ct.accessRight,
    accessTailLift: ct.accessTailLift,
    tyreSize: ct.tyreSize,
  };
}

function buildCustomTrailerInternal(
  draft: CustomTrailerDraft,
  existing: readonly CustomTrailerProfile[],
  existingIdToUpdate: string | null,
): TrailerBuildResult {
  const errors: string[] = [];
  if (existingIdToUpdate !== null && !existing.some((t) => t.id === existingIdToUpdate)) {
    return { trailer: null, errors: [`Släpprofilen "${existingIdToUpdate}" hittades inte.`] };
  }
  const otherTrailers = existingIdToUpdate !== null ? existing.filter((t) => t.id !== existingIdToUpdate) : existing;

  const reg = normalizeRegistration(draft.registration);
  if (!REG_RE.test(reg)) {
    errors.push('Ange ett giltigt registreringsnummer (2–8 tecken, A–Ö och 0–9, t.ex. SLX24A).');
  } else if (otherTrailers.some((t) => normalizeRegistration(t.registration) === reg)) {
    errors.push(`Registreringsnumret ${reg} finns redan bland dina egna släpprofiler.`);
  }

  const make = draft.make.trim();
  const model = draft.model.trim();
  if (!make) errors.push('Ange fabrikat/märke (t.ex. Kilafors, Närko, Krone eller Schmitz).');
  if (!model) errors.push('Ange modellbeteckning (t.ex. SK-18 eller K4).');

  const meta = templateMeta(draft.template);
  const isFull = meta.kind === 'full_trailer';
  const isTriple = meta.rearBogieAxles >= 3;

  if (!(Number.isFinite(draft.kerb_kg) && draft.kerb_kg >= 800 && draft.kerb_kg <= 25000)) {
    errors.push('Tjänstevikt (fält G) måste vara mellan 800 och 25 000 kg.');
  }
  if (!(Number.isFinite(draft.drawbarLength_mm) && draft.drawbarLength_mm >= 800 && draft.drawbarLength_mm <= 4500)) {
    errors.push('Dragstångslängd måste vara mellan 800 och 4 500 mm.');
  }
  if (!(Number.isFinite(draft.bogieSpread_mm) && draft.bogieSpread_mm >= 1020 && draft.bogieSpread_mm <= 2500)) {
    errors.push('Boggispridning (axelavstånd i axelgrupp) måste vara mellan 1 020 och 2 500 mm.');
  }
  if (!(Number.isFinite(draft.boxLength_mm) && draft.boxLength_mm >= 2500 && draft.boxLength_mm <= 16500)) {
    errors.push('Skåplängd måste vara mellan 2 500 och 16 500 mm.');
  }
  if (!(Number.isFinite(draft.boxWidth_mm) && draft.boxWidth_mm >= 1500 && draft.boxWidth_mm <= 2600)) {
    errors.push('Skåpbredd måste vara mellan 1 500 och 2 600 mm.');
  }
  if (draft.boxHeight_mm !== null && !(Number.isFinite(draft.boxHeight_mm) && draft.boxHeight_mm >= 1800 && draft.boxHeight_mm <= 4600)) {
    errors.push('Totalhöjd måste vara mellan 1 800 och 4 600 mm (eller lämnas tom).');
  }
  if (draft.floorHeight_mm !== null && !(Number.isFinite(draft.floorHeight_mm) && draft.floorHeight_mm >= 600 && draft.floorHeight_mm <= 1800)) {
    errors.push('Golvhöjd måste vara mellan 600 och 1 800 mm (eller lämnas tom).');
  }
  if (draft.cargoHeight_mm !== null && !(Number.isFinite(draft.cargoHeight_mm) && draft.cargoHeight_mm >= 1000 && draft.cargoHeight_mm <= 3500)) {
    errors.push('Fri innerhöjd måste vara mellan 1 000 och 3 500 mm (eller lämnas tom).');
  }

  const spread = Math.round(draft.bogieSpread_mm);
  const drawbar = Math.round(draft.drawbarLength_mm);
  const boxLen = Math.round(draft.boxLength_mm);
  const totalLen = drawbar + boxLen;

  let hitchToAxle = Math.round(draft.hitchToAxle_mm);
  let dollyHitch: number | null = null;
  let turntableRear: number | null = null;

  if (isFull) {
    const ld = Math.round(draft.dollyHitchToAxle_mm ?? 0);
    const lw = Math.round(draft.turntableToRearAxle_mm ?? 0);
    dollyHitch = ld;
    turntableRear = lw;
    hitchToAxle = ld + lw;
    const minLd = Math.max(1800, Math.round(spread / 2) + 800);
    if (!(Number.isFinite(ld) && ld >= minLd && ld <= 6000)) {
      errors.push(`Avstånd dragögla → dollycentrum måste vara mellan ${minLd.toLocaleString('sv-SE')} och 6 000 mm.`);
    }
    const minLw = Math.max(3000, Math.round(spread * (isTriple ? 1.8 : 1.5)) + 1000);
    if (!(Number.isFinite(lw) && lw >= minLw && lw <= 14000)) {
      errors.push(`Avstånd vändkrans → bakboggi måste vara mellan ${minLw.toLocaleString('sv-SE')} och 14 000 mm.`);
    }
    const lastAxle = ld + lw + (isTriple ? spread : Math.round(spread / 2));
    if (Number.isFinite(lastAxle) && lastAxle > totalLen + 200) {
      errors.push('Sista släpaxeln hamnar bakom skåpets bakkant – öka skåplängden eller minska axelavståndet.');
    }
  } else {
    const minHta = Math.max(2000, Math.round(spread / 2) + 1000);
    const maxHta = totalLen - Math.round(spread / 2) - 200;
    if (!(Number.isFinite(hitchToAxle) && hitchToAxle >= minHta && hitchToAxle <= Math.max(minHta, maxHta))) {
      errors.push(
        `Avstånd dragögla → boggicentrum måste vara mellan ${minHta.toLocaleString('sv-SE')} och ${Math.max(minHta, maxHta).toLocaleString('sv-SE')} mm.`,
      );
    }
  }

  if (draft.grossTechnical_kg !== null) {
    if (!(Number.isFinite(draft.grossTechnical_kg) && draft.grossTechnical_kg > 0)) {
      errors.push('Teknisk totalvikt (fält F.1) måste vara > 0 kg.');
    } else if (Number.isFinite(draft.kerb_kg) && draft.grossTechnical_kg < draft.kerb_kg) {
      errors.push('Teknisk totalvikt (fält F.1) kan inte vara lägre än tjänstevikten (fält G).');
    }
  }
  if (draft.payloadMax_kg !== null && !(Number.isFinite(draft.payloadMax_kg) && draft.payloadMax_kg > 0)) {
    errors.push('Maxlast måste vara > 0 kg.');
  }
  if (draft.techMaxPerAxle_kg !== null && !(Number.isFinite(draft.techMaxPerAxle_kg) && draft.techMaxPerAxle_kg > 0)) {
    errors.push('Tekniskt axeltryck (fält N.1–N.5) måste vara > 0 kg.');
  }
  if (isFull && draft.techMaxFrontGroup_kg !== null && !(Number.isFinite(draft.techMaxFrontGroup_kg) && draft.techMaxFrontGroup_kg > 0)) {
    errors.push('Tekniskt max dollyboggi måste vara > 0 kg.');
  }
  if (draft.techMaxRearGroup_kg !== null && !(Number.isFinite(draft.techMaxRearGroup_kg) && draft.techMaxRearGroup_kg > 0)) {
    errors.push('Tekniskt max bakboggi/trippel måste vara > 0 kg.');
  }
  if (draft.couplingD_kN !== null && !(Number.isFinite(draft.couplingD_kN) && draft.couplingD_kN > 0)) {
    errors.push('Dragöglans D-värde måste vara > 0 kN.');
  }
  if (draft.couplingDc_kN !== null && !(Number.isFinite(draft.couplingDc_kN) && draft.couplingDc_kN > 0)) {
    errors.push('Dragöglans Dc-värde måste vara > 0 kN.');
  }
  if (draft.couplingV_kN !== null && !(Number.isFinite(draft.couplingV_kN) && draft.couplingV_kN > 0)) {
    errors.push('Dragöglans V-värde måste vara > 0 kN.');
  }
  if (draft.maxVertical_kg !== null && !(Number.isFinite(draft.maxVertical_kg) && draft.maxVertical_kg > 0)) {
    errors.push('Max vertikal stödlast S på dragöglan måste vara > 0 kg.');
  }

  if (errors.length) return { trailer: null, errors };

  const grossTech = posOrNull(draft.grossTechnical_kg);
  const payloadMax = posOrNull(draft.payloadMax_kg);
  const techAxle = posOrNull(draft.techMaxPerAxle_kg);
  const techFrontGrp = isFull ? posOrNull(draft.techMaxFrontGroup_kg) : null;
  const techRearGrp = posOrNull(draft.techMaxRearGroup_kg);
  const cD = posOrNull(draft.couplingD_kN);
  const cDc = posOrNull(draft.couplingDc_kN);
  const cV = posOrNull(draft.couplingV_kN);
  const cS = posOrNull(draft.maxVertical_kg);
  const boxH = posOrNull(draft.boxHeight_mm);
  const floorH = posOrNull(draft.floorHeight_mm);
  const cargoH = posOrNull(draft.cargoHeight_mm);

  const provenance: Record<string, Provenance> = {
    'weights.kerb_kg': { status: 'preliminary', source: MANUAL_SOURCE },
    'weights.grossTechnical_kg':
      grossTech !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven – teknisk totalvikt (F.1) kan inte fastställas.' },
    'weights.payloadMax_kg':
      payloadMax !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven.' },
    'dimensions.length_mm': { status: 'preliminary', source: MANUAL_SOURCE },
    'dimensions.width_mm': { status: 'preliminary', source: MANUAL_SOURCE },
    'dimensions.height_mm':
      boxH !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven.' },
    'cargoSpace.length_mm': { status: 'estimated', source: EST_MODEL_SRC, note: 'Innerlängd ur skåplängd minus 100 mm antagen väggtjocklek.' },
    'cargoSpace.width_mm': { status: 'estimated', source: EST_MODEL_SRC, note: 'Innerbredd ur skåpbredd minus 100 mm antagen väggtjocklek.' },
    'cargoSpace.height_mm':
      cargoH !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven – fri innerhöjd kan inte fastställas.' },
    'cargoSpace.floorHeight_mm':
      floorH !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven.' },
    ...(isFull
      ? {
          'groups.dolly.technicalMax_kg':
            techFrontGrp !== null
              ? { status: 'preliminary', source: MANUAL_SOURCE }
              : { status: 'unknown', note: 'Ej angivet – tekniskt max dollyboggi kan inte fastställas.' },
          'groups.bak.technicalMax_kg':
            techRearGrp !== null
              ? { status: 'preliminary', source: MANUAL_SOURCE }
              : { status: 'unknown', note: 'Ej angivet – tekniskt max bakboggi/trippel kan inte fastställas.' },
        }
      : {
          'groups.boggi.technicalMax_kg':
            techRearGrp !== null
              ? { status: 'preliminary', source: MANUAL_SOURCE }
              : { status: 'unknown', note: 'Ej angivet – tekniskt boggitryck kan inte fastställas.' },
        }),
    'coupling.dValue_kN':
      cD !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – kontrollera dragöglans typskylt.' },
    'coupling.dcValue_kN':
      cDc !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – kontrollera dragöglans typskylt.' },
    'coupling.vValue_kN':
      cV !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – kontrollera dragöglans typskylt.' },
    'coupling.maxVertical_kg':
      cS !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – kontrollera dragöglans typskylt.' },
  };

  const axleIds = isFull ? (isTriple ? ['D1', 'D2', 'B1', 'B2', 'B3'] : ['D1', 'D2', 'B1', 'B2']) : ['T1', 'T2'];
  for (const aid of axleIds) {
    provenance[`axles.${aid}.position_mm`] = { status: 'preliminary', source: MANUAL_SOURCE };
    provenance[`axles.${aid}.technicalMax_kg`] =
      techAxle !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: `Ej angivet – tekniskt axeltryck ${aid} kan inte fastställas.` };
  }

  const validBasePreset: LoadableTrailerKey =
    draft.template === 'center_axle_2'
      ? draft.basePreset === 'box12' || draft.basePreset === 'box18'
        ? draft.basePreset
        : meta.basePreset
      : meta.basePreset;

  const trailer: CustomTrailerProfile = {
    schemaVersion: 1,
    id: existingIdToUpdate ?? makeCustomTrailerId(reg, existing),
    registration: reg,
    make,
    model,
    modelYear: draft.modelYear !== null && Number.isFinite(draft.modelYear) ? Math.round(draft.modelYear) : null,
    bodyType: cleanStr(draft.bodyType),
    template: draft.template,
    basePreset: validBasePreset,
    drawbarLength_mm: drawbar,
    hitchToAxle_mm: hitchToAxle,
    dollyHitchToAxle_mm: dollyHitch,
    turntableToRearAxle_mm: turntableRear,
    bogieSpread_mm: spread,
    boxLength_mm: boxLen,
    boxWidth_mm: Math.round(draft.boxWidth_mm),
    boxHeight_mm: boxH !== null ? Math.round(boxH) : null,
    floorHeight_mm: floorH !== null ? Math.round(floorH) : null,
    cargoHeight_mm: cargoH !== null ? Math.round(cargoH) : null,
    kerb_kg: Math.round(draft.kerb_kg),
    grossTechnical_kg: grossTech !== null ? Math.round(grossTech) : null,
    payloadMax_kg: payloadMax !== null ? Math.round(payloadMax) : null,
    techMaxPerAxle_kg: techAxle !== null ? Math.round(techAxle) : null,
    techMaxFrontGroup_kg: techFrontGrp !== null ? Math.round(techFrontGrp) : null,
    techMaxRearGroup_kg: techRearGrp !== null ? Math.round(techRearGrp) : null,
    couplingD_kN: cD,
    couplingDc_kN: cDc,
    couplingV_kN: cV,
    maxVertical_kg: cS !== null ? Math.round(cS) : null,
    airSuspension: triOrNull(draft.airSuspension),
    twinTyres: triOrNull(draft.twinTyres),
    accessRear: triOrNull(draft.accessRear),
    accessLeft: triOrNull(draft.accessLeft),
    accessRight: triOrNull(draft.accessRight),
    accessTailLift: triOrNull(draft.accessTailLift),
    tyreSize: cleanStr(draft.tyreSize),
    provenance,
    notes: [
      'Egen släpprofil skapad i simulatorn – kontrollera mått, vikter och dragöglans typskylt mot registreringsbevis del 1.',
      'Tomviktsfördelningen mellan axlarna är en schablon ur tjänstevikten (estimated).',
    ],
  };

  const schemaErrors = validateProfile(customTrailerToProfile(trailer));
  if (schemaErrors.length) return { trailer: null, errors: schemaErrors };
  return { trailer, errors: [] };
}

/**
 * Bygg och validera en ny egen `CustomTrailerProfile` ur formulärutkastet.
 * Kontrollerar dubblettregistrering, fysikaliska minimigränser och kör `validateProfile` på den resulterande profilen.
 */
export function createCustomTrailerProfile(
  draft: CustomTrailerDraft,
  existing: readonly CustomTrailerProfile[],
): TrailerBuildResult {
  return buildCustomTrailerInternal(draft, existing, null);
}

/**
 * Uppdatera en befintlig egen släpprofil (`existingId`) med nya fält ur formulärutkastet.
 * Bevarar alltid `id` så att aktiv Kajport B-koppling och sparade scenarier inte bryts,
 * tillåter eget registreringsnummer men nekar dubblett mot övriga egna släpprofiler.
 */
export function updateCustomTrailerProfile(
  existingId: string,
  draft: CustomTrailerDraft,
  existing: readonly CustomTrailerProfile[],
): TrailerBuildResult {
  return buildCustomTrailerInternal(draft, existing, existingId);
}

/**
 * Duplicera ett inbyggt antaget typsläp (`box12`, `box18`, `full32`, `full38`) som utgångspunkt för ett eget registrerat släp.
 * Alla tekniska maxgränser, kopplingsmärkningar och tre-värda utrustningsval lämnas strikt `null` ("okänt") så att
 * spelantaganden från typsläpet aldrig kopieras som registrerade gränser.
 */
export function duplicateBuiltinTrailerAsCustom(
  presetId: LoadableTrailerKey,
  newRegistration: string,
  existing: readonly CustomTrailerProfile[],
): TrailerBuildResult {
  const preset = TRAILER_PRESETS[presetId];
  const info = BUILTIN_TRAILER_TARES[presetId];
  const isFull = preset.kind === 'full_trailer';
  const draft: CustomTrailerDraft = {
    ...defaultTrailerDraftForTemplate(info.template),
    basePreset: presetId,
    registration: newRegistration,
    make: 'Eget släp',
    model: preset.short,
    drawbarLength_mm: Math.round(preset.drawbarLength_m * 1000),
    hitchToAxle_mm: Math.round(preset.hitchToAxle_m * 1000),
    dollyHitchToAxle_mm: isFull ? Math.round((preset.dollyHitchToAxle_m ?? 3.15) * 1000) : null,
    turntableToRearAxle_mm: isFull ? Math.round((preset.turntableToRearAxle_m ?? 7.45) * 1000) : null,
    bogieSpread_mm: Math.round(preset.bogieSpread_m * 1000),
    boxLength_mm: Math.round(preset.boxLength_m * 1000),
    boxWidth_mm: Math.round(preset.boxWidth_m * 1000),
    kerb_kg: info.tare_kg,
  };
  const res = createCustomTrailerProfile(draft, existing);
  if (res.trailer) {
    res.trailer.notes = [
      `Skapad ur typsläpet ${preset.label}. Alla tekniska gränser, kopplingsvärden och utrustningsval har lämnats okända (null) – fyll i från registreringsbevis del 1.`,
    ];
  }
  return res;
}

/**
 * Duplicera en befintlig egen släpprofil under nytt registreringsnummer.
 * Källan muteras aldrig och all ev. `verified`/`measured`-proveniens nedgraderas till `preliminary`.
 */
export function duplicateCustomTrailer(
  source: CustomTrailerProfile,
  newRegistration: string,
  existing: readonly CustomTrailerProfile[],
): TrailerBuildResult {
  const reg = normalizeRegistration(newRegistration);
  const errors: string[] = [];
  if (!REG_RE.test(reg)) {
    errors.push('Ange ett giltigt registreringsnummer (2–8 tecken, A–Ö och 0–9, t.ex. SLX24A).');
  } else if (existing.some((t) => normalizeRegistration(t.registration) === reg)) {
    errors.push(`Registreringsnumret ${reg} finns redan bland dina egna släpprofiler.`);
  }
  if (errors.length) return { trailer: null, errors };

  const copy = JSON.parse(JSON.stringify(source)) as CustomTrailerProfile;
  copy.id = makeCustomTrailerId(reg, existing);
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

  const schemaErrors = validateProfile(customTrailerToProfile(copy));
  if (schemaErrors.length) return { trailer: null, errors: schemaErrors };
  return { trailer: copy, errors: [] };
}

/** Exportera en egen släpprofil som läsbar JSON-sträng. */
export function exportCustomTrailerJson(ct: CustomTrailerProfile): string {
  return JSON.stringify(ct, null, 2);
}

const VALID_TEMPLATES = new Set<CustomTrailerTemplateId>(['center_axle_2', 'full_trailer_4', 'full_trailer_5']);
const VALID_BASE_PRESETS = new Set<LoadableTrailerKey>(['box12', 'box18', 'full32', 'full38']);

function numFieldOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Importera och strikt validera en egen släpprofil från JSON-text.
 * Avvisar ogiltig JSON, fel schemaversion, okänd mall, ogiltiga mått eller dubblett-regnr.
 */
export function parseCustomTrailerJson(
  text: string,
  existing: readonly CustomTrailerProfile[],
): TrailerBuildResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { trailer: null, errors: ['Filen innehåller inte giltig JSON.'] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { trailer: null, errors: ['Ogiltigt släpformat (förväntar ett JSON-objekt).'] };
  }
  const o = raw as Record<string, unknown>;
  if (o.schemaVersion !== 1) {
    return { trailer: null, errors: ['Okänd schemaversion i släpfilen (kräver schemaVersion: 1).'] };
  }
  if (typeof o.template !== 'string' || !VALID_TEMPLATES.has(o.template as CustomTrailerTemplateId)) {
    return { trailer: null, errors: ['Ogiltig eller saknad släptyp (template) i släpfilen.'] };
  }
  const template = o.template as CustomTrailerTemplateId;
  const basePreset =
    typeof o.basePreset === 'string' && VALID_BASE_PRESETS.has(o.basePreset as LoadableTrailerKey)
      ? (o.basePreset as LoadableTrailerKey)
      : undefined;

  const draft: CustomTrailerDraft = {
    template,
    basePreset,
    registration: typeof o.registration === 'string' ? o.registration : '',
    make: typeof o.make === 'string' ? o.make : '',
    model: typeof o.model === 'string' ? o.model : '',
    modelYear: numFieldOrNull(o.modelYear),
    bodyType: typeof o.bodyType === 'string' ? o.bodyType : null,
    drawbarLength_mm: numFieldOrNull(o.drawbarLength_mm) ?? NaN,
    hitchToAxle_mm: numFieldOrNull(o.hitchToAxle_mm) ?? NaN,
    dollyHitchToAxle_mm: numFieldOrNull(o.dollyHitchToAxle_mm),
    turntableToRearAxle_mm: numFieldOrNull(o.turntableToRearAxle_mm),
    bogieSpread_mm: numFieldOrNull(o.bogieSpread_mm) ?? NaN,
    boxLength_mm: numFieldOrNull(o.boxLength_mm) ?? NaN,
    boxWidth_mm: numFieldOrNull(o.boxWidth_mm) ?? NaN,
    boxHeight_mm: numFieldOrNull(o.boxHeight_mm),
    floorHeight_mm: numFieldOrNull(o.floorHeight_mm),
    cargoHeight_mm: numFieldOrNull(o.cargoHeight_mm),
    kerb_kg: numFieldOrNull(o.kerb_kg) ?? NaN,
    grossTechnical_kg: numFieldOrNull(o.grossTechnical_kg),
    payloadMax_kg: numFieldOrNull(o.payloadMax_kg),
    techMaxPerAxle_kg: numFieldOrNull(o.techMaxPerAxle_kg),
    techMaxFrontGroup_kg: numFieldOrNull(o.techMaxFrontGroup_kg),
    techMaxRearGroup_kg: numFieldOrNull(o.techMaxRearGroup_kg),
    couplingD_kN: numFieldOrNull(o.couplingD_kN),
    couplingDc_kN: numFieldOrNull(o.couplingDc_kN),
    couplingV_kN: numFieldOrNull(o.couplingV_kN),
    maxVertical_kg: numFieldOrNull(o.maxVertical_kg),
    airSuspension: triOrNull(o.airSuspension),
    twinTyres: triOrNull(o.twinTyres),
    accessRear: triOrNull(o.accessRear),
    accessLeft: triOrNull(o.accessLeft),
    accessRight: triOrNull(o.accessRight),
    accessTailLift: triOrNull(o.accessTailLift),
    tyreSize: typeof o.tyreSize === 'string' ? o.tyreSize : null,
  };

  return createCustomTrailerProfile(draft, existing);
}

/**
 * Defensiv laddning av lagrade egna släpprofiler från localStorage.
 * Hoppar över korrupta poster utan att krascha uppstarten och bevarar ursprungliga id:n.
 */
export function sanitizeStoredCustomTrailers(raw: unknown): CustomTrailerProfile[] {
  if (!Array.isArray(raw)) return [];
  const valid: CustomTrailerProfile[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawId = typeof (item as Record<string, unknown>).id === 'string' ? ((item as Record<string, unknown>).id as string).trim() : '';
    const parsed = parseCustomTrailerJson(JSON.stringify(item), valid);
    if (parsed.trailer) {
      if (rawId && !valid.some((t) => t.id === rawId)) {
        parsed.trailer.id = rawId;
      }
      valid.push(parsed.trailer);
    }
  }
  return valid;
}
