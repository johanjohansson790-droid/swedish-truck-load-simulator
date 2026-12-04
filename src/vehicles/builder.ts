/**
 * Ren domänbyggare för egna fordonsprofiler (registreringsbevis del 1 → VehicleProfile) samt
 * säker duplicering av befintliga profiler under nytt registreringsnummer.
 *
 * Principer (strikt proveniens, noll påhittade fordonsdata):
 *  - Inga tekniska gränser (totalvikt, axeltryck, boggitryck, max släp-/tågvikt, D-värde) eller
 *    utrustningsuppgifter (luftfjädring, tvillingmontage, innerhöjd, effekt) fylls i bakom ryggen på
 *    användaren: allt som lämnas tomt blir `null` och märks `status: 'unknown'` ("kan inte fastställas").
 *  - Alla fält som användaren matar in märks `status: 'preliminary'` med `source: MANUAL_SOURCE`.
 *  - Fysikkrävda schablonvärden som saknas vid nybygge (t.ex. axelfördelning av tjänstevikten när
 *    enskilda axelvikter inte vägts ännu, boggiandel eller tomviktens tyngdpunktshöjd) märks uttryckligen
 *    `status: 'estimated'` med förklarande `note` och osäkerhet.
 *  - Vid duplicering av en befintlig profil (t.ex. CMO123) nedgraderas ALL `verified`- och `measured`-
 *    proveniens automatiskt till `preliminary` och gammalt VIN / tillverkningsmånad rensas.
 */
import { validateProfile } from './adapter';
import { cloneProfile, MANUAL_SOURCE } from './registry';
import type {
  AxleGroupProfile,
  CouplingProfile,
  Provenance,
  VehicleAxleProfile,
  VehicleCategory,
  VehicleProfile,
} from './types';

export type CustomVehicleTemplateId = '4x2_rigid' | '6x2_rigid' | '6x4_rigid' | '6x4_tractor';

export interface CustomVehicleTemplateMeta {
  id: CustomVehicleTemplateId;
  label: string;
  short: string;
  description: string;
  axleCount: 2 | 3;
  category: VehicleCategory;
}

export const CUSTOM_VEHICLE_TEMPLATES: readonly CustomVehicleTemplateMeta[] = [
  {
    id: '4x2_rigid',
    label: '4×2 Skåp-/flakbil',
    short: '4×2 (2 axlar)',
    description: 'Tvåaxlig distributionsbil med styrande framaxel A1 och drivande bakaxel A2 (enkelaxel, ingen boggi).',
    axleCount: 2,
    category: 'rigid_truck',
  },
  {
    id: '6x2_rigid',
    label: '6×2 / 6×2*4 Skåp-/flakbil',
    short: '6×2 (3 axlar)',
    description: 'Treaxlig skåp-/flakbil med drivaxel A2 och stödaxel A3 (valbart lyftbar och/eller medstyrande 6×2*4).',
    axleCount: 3,
    category: 'rigid_truck',
  },
  {
    id: '6x4_rigid',
    label: '6×4 Skåp-/flakbil (tandem)',
    short: '6×4 (3 axlar)',
    description: 'Treaxlig skåp-/flakbil med tandemboggi (två drivande bakaxlar A2 + A3).',
    axleCount: 3,
    category: 'rigid_truck',
  },
  {
    id: '6x4_tractor',
    label: '6×4 Dragbil med vändskiva',
    short: '6×4 Dragbil',
    description: 'Treaxlig tandemdragbil med skjutbar vändskiva för semitrailer, B-dubbel och 34,5 m HCT.',
    axleCount: 3,
    category: 'tractor',
  },
];

export interface CustomVehicleDraft {
  template: CustomVehicleTemplateId;
  registration: string;
  make: string;
  model: string;
  modelYear: number | null;
  bodyType: string | null;
  /** Axelavstånd A1–A2 [mm] (fält L i registreringsbevis del 1) */
  wheelbase_mm: number;
  /** Boggiaxelavstånd A2–A3 [mm] (endast 6×2 och 6×4, ≥ 1 020 mm) */
  bogieSpacing_mm: number | null;
  /** Bakre överhäng bakom sista axel [mm] (valfritt) */
  rearOverhang_mm: number | null;
  /** Yttermått [mm] (valfria) */
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  /** Tjänstevikt [kg] (fält G i registreringsbevis del 1) */
  kerb_kg: number;
  /** Valfria kända axeltomvikter [kg]; null → ärlig 'estimated' schablonfördelning som summerar till kerb_kg */
  tareA1_kg: number | null;
  tareA2_kg: number | null;
  tareA3_kg: number | null;
  /** Valfria tekniska maxgränser [kg] (fält F.1, N.1–N.3); null → "kan inte fastställas" */
  grossTechnical_kg: number | null;
  payloadMax_kg: number | null;
  techMaxA1_kg: number | null;
  techMaxA2_kg: number | null;
  techMaxA3_kg: number | null;
  techMaxBogie_kg: number | null;
  /** Lastutrymme [mm] (skåp-/flakbil; för dragbil används nominell ramyta + vändskiva) */
  cargoFront_mm: number;
  cargoLength_mm: number;
  cargoWidth_mm: number;
  cargoHeight_mm: number | null;
  floorHeight_mm: number | null;
  /** Öppningar (tre-värda: true / false / null = okänt) */
  accessRear: boolean | null;
  accessLeft: boolean | null;
  accessRight: boolean | null;
  accessTailLift: boolean | null;
  /** Vändskiveläge bakom A1 [mm] (endast dragbil; null → schablon 450 mm framför boggimitt som 'estimated') */
  fifthWheelPos_mm: number | null;
  /** Axelutrustning (tre-värd; null → prövas ärligt med tre-värd 19/28 t-logik) */
  airSuspension: boolean | null;
  twinTyresDrive: boolean | null;
  tagSteered: boolean | null;
  tagLiftable: boolean;
  /** Valfri drivlina & koppling (fält P.2, O.1, F.3) */
  power_kW: number | null;
  torque_Nm: number | null;
  engineBrake_kW: number | null;
  maxTrailer_kg: number | null;
  maxTrain_kg: number | null;
  couplingD_kN: number | null;
  tyreFront: string | null;
  tyreRear: string | null;
}

export interface ProfileBuildResult {
  profile: VehicleProfile | null;
  errors: string[];
}

const REG_RE = /^[A-ZÅÄÖ0-9]{2,8}$/;
const EST_SPLIT_SRC = 'Schablonfördelning ur tjänstevikt – ej vägd per axel';
const EST_MODEL_SRC = 'Modellparameter (uppskattad) – kalibrera med vågmätning';

/** Normalisera svenskt registreringsnummer (versaler, utan mellanslag/bindestreck). */
export function normalizeRegistration(raw: string): string {
  return raw.toUpperCase().replace(/[^A-ZÅÄÖ0-9]/g, '');
}

/** Skapa unikt fordons-id utifrån normaliserat registreringsnummer. */
function makeCustomVehicleId(reg: string, existing: readonly VehicleProfile[]): string {
  const existingIds = new Set(existing.map((v) => v.id.toUpperCase()));
  if (!existingIds.has(reg)) return reg;
  let k = 2;
  while (existingIds.has(`${reg}_${k}`)) k++;
  return `${reg}_${k}`;
}

/** Skapa rent formulärutkast för vald chassityp. Samtliga valfria gränser och utrustningsval startar som `null` ("okänt"). */
export function defaultDraftForTemplate(template: CustomVehicleTemplateId): CustomVehicleDraft {
  const isTwoAxle = template === '4x2_rigid';
  const isTractor = template === '6x4_tractor';
  return {
    template,
    registration: '',
    make: '',
    model: '',
    modelYear: null,
    bodyType: isTractor ? 'Dragbil med vändskiva' : 'Skåp',
    wheelbase_mm: isTractor ? 3400 : isTwoAxle ? 5200 : 4700,
    bogieSpacing_mm: isTwoAxle ? null : 1370,
    rearOverhang_mm: isTractor ? 850 : isTwoAxle ? 2300 : 2500,
    length_mm: null,
    width_mm: null,
    height_mm: null,
    kerb_kg: isTractor ? 9800 : isTwoAxle ? 8800 : 12800,
    tareA1_kg: null,
    tareA2_kg: null,
    tareA3_kg: null,
    grossTechnical_kg: null,
    payloadMax_kg: null,
    techMaxA1_kg: null,
    techMaxA2_kg: null,
    techMaxA3_kg: null,
    techMaxBogie_kg: null,
    cargoFront_mm: isTractor ? 3100 : 1100,
    cargoLength_mm: isTractor ? 1000 : isTwoAxle ? 7200 : 7350,
    cargoWidth_mm: isTractor ? 2400 : 2480,
    cargoHeight_mm: null,
    floorHeight_mm: null,
    accessRear: isTractor ? false : true,
    accessLeft: isTractor ? false : null,
    accessRight: isTractor ? false : null,
    accessTailLift: isTractor ? false : null,
    fifthWheelPos_mm: null,
    airSuspension: null,
    twinTyresDrive: null,
    tagSteered: template === '6x2_rigid' ? null : false,
    tagLiftable: template === '6x2_rigid',
    power_kW: null,
    torque_Nm: null,
    engineBrake_kW: null,
    maxTrailer_kg: null,
    maxTrain_kg: null,
    couplingD_kN: null,
    tyreFront: null,
    tyreRear: null,
  };
}

function cleanStr(s: string | null | undefined): string | null {
  const t = (s ?? '').trim();
  return t.length ? t : null;
}

function posOrNull(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * Bygg och validera en ny egen `VehicleProfile` från användarens formulärutkast.
 * Kontrollerar dubblettregistrering, fysikaliska minimigränser och kör `validateProfile`.
 */
export function createCustomVehicleProfile(
  draft: CustomVehicleDraft,
  existingVehicles: readonly VehicleProfile[],
): ProfileBuildResult {
  const errors: string[] = [];
  const reg = normalizeRegistration(draft.registration);
  if (!REG_RE.test(reg)) {
    errors.push('Ange ett giltigt registreringsnummer (2–8 tecken, A–Ö och 0–9, t.ex. EJM75C).');
  } else if (existingVehicles.some((v) => normalizeRegistration(v.registration) === reg)) {
    errors.push(`Registreringsnumret ${reg} finns redan i fordonslistan.`);
  }

  const make = draft.make.trim();
  const model = draft.model.trim();
  if (!make) errors.push('Ange fabrikat/märke (t.ex. Volvo eller Scania).');
  if (!model) errors.push('Ange modellbeteckning (t.ex. FH 500 eller R450).');

  const isTwoAxle = draft.template === '4x2_rigid';
  const isTractor = draft.template === '6x4_tractor';
  const is6x4 = draft.template === '6x4_rigid' || draft.template === '6x4_tractor';

  if (!(Number.isFinite(draft.wheelbase_mm) && draft.wheelbase_mm >= 2500 && draft.wheelbase_mm <= 8500)) {
    errors.push('Axelavstånd A1–A2 måste vara mellan 2 500 och 8 500 mm.');
  }
  const bogieSpacing = isTwoAxle ? 0 : Math.round(draft.bogieSpacing_mm ?? 0);
  if (!isTwoAxle && !(Number.isFinite(bogieSpacing) && bogieSpacing >= 1020 && bogieSpacing <= 2500)) {
    errors.push('Boggiaxelavstånd A2–A3 måste vara mellan 1 020 och 2 500 mm.');
  }
  if (!(Number.isFinite(draft.kerb_kg) && draft.kerb_kg >= 2000 && draft.kerb_kg <= 30000)) {
    errors.push('Tjänstevikt (fält G) måste vara mellan 2 000 och 30 000 kg.');
  }
  if (!isTractor) {
    if (!(Number.isFinite(draft.cargoLength_mm) && draft.cargoLength_mm >= 1500 && draft.cargoLength_mm <= 14000)) {
      errors.push('Lastlängd måste vara mellan 1 500 och 14 000 mm.');
    }
    if (!(Number.isFinite(draft.cargoWidth_mm) && draft.cargoWidth_mm >= 1500 && draft.cargoWidth_mm <= 2600)) {
      errors.push('Innerbredd måste vara mellan 1 500 och 2 600 mm.');
    }
    if (!Number.isFinite(draft.cargoFront_mm) || draft.cargoFront_mm < -500 || draft.cargoFront_mm > 4000) {
      errors.push('Framstammens läge bakom A1 måste vara mellan −500 och 4 000 mm.');
    }
  }
  if (draft.tareA1_kg !== null && !(draft.tareA1_kg >= 0)) errors.push('Tomvikt A1 måste vara ≥ 0 kg.');
  if (draft.tareA2_kg !== null && !(draft.tareA2_kg >= 0)) errors.push('Tomvikt A2 måste vara ≥ 0 kg.');
  if (!isTwoAxle && draft.tareA3_kg !== null && !(draft.tareA3_kg >= 0)) errors.push('Tomvikt A3 måste vara ≥ 0 kg.');
  if (draft.grossTechnical_kg !== null && !(draft.grossTechnical_kg > 0)) errors.push('Teknisk totalvikt måste vara > 0 kg.');
  if (draft.payloadMax_kg !== null && !(draft.payloadMax_kg > 0)) errors.push('Maxlast måste vara > 0 kg.');
  if (draft.techMaxA1_kg !== null && !(draft.techMaxA1_kg > 0)) errors.push('Tekniskt max A1 måste vara > 0 kg.');
  if (draft.techMaxA2_kg !== null && !(draft.techMaxA2_kg > 0)) errors.push('Tekniskt max A2 måste vara > 0 kg.');
  if (!isTwoAxle && draft.techMaxA3_kg !== null && !(draft.techMaxA3_kg > 0)) errors.push('Tekniskt max A3 måste vara > 0 kg.');
  if (!isTwoAxle && draft.techMaxBogie_kg !== null && !(draft.techMaxBogie_kg > 0)) errors.push('Tekniskt max boggi måste vara > 0 kg.');

  if (errors.length) return { profile: null, errors };

  const kerb = Math.round(draft.kerb_kg);
  const wb = Math.round(draft.wheelbase_mm);

  // Axeltomvikter: använd användarens inmatning om alla axlar är angivna, annars schablonfördelning ur kerb_kg märkt 'estimated'
  const hasExplicitTare = isTwoAxle
    ? draft.tareA1_kg !== null && draft.tareA2_kg !== null
    : draft.tareA1_kg !== null && draft.tareA2_kg !== null && draft.tareA3_kg !== null;

  let tareA1: number;
  let tareA2: number;
  let tareA3 = 0;
  if (hasExplicitTare) {
    tareA1 = Math.round(draft.tareA1_kg!);
    tareA2 = Math.round(draft.tareA2_kg!);
    tareA3 = isTwoAxle ? 0 : Math.round(draft.tareA3_kg!);
  } else if (isTwoAxle) {
    tareA1 = Math.round(kerb * 0.56);
    tareA2 = kerb - tareA1;
  } else if (isTractor) {
    tareA1 = Math.round(kerb * 0.58);
    tareA2 = Math.round((kerb - tareA1) * 0.52);
    tareA3 = kerb - tareA1 - tareA2;
  } else if (is6x4) {
    tareA1 = Math.round(kerb * 0.45);
    tareA2 = Math.round((kerb - tareA1) * 0.5);
    tareA3 = kerb - tareA1 - tareA2;
  } else {
    // 6×2 skåpbil
    tareA1 = Math.round(kerb * 0.45);
    tareA2 = Math.round((kerb - tareA1) * 0.6);
    tareA3 = kerb - tareA1 - tareA2;
  }

  const tyreFront = cleanStr(draft.tyreFront);
  const tyreRear = cleanStr(draft.tyreRear);

  const axles: VehicleAxleProfile[] = [
    {
      id: 'A1',
      label: 'Framaxel',
      position_mm: 0,
      role: 'steer',
      driven: false,
      steered: true,
      liftable: false,
      twinTyres: false,
      airSuspension: draft.airSuspension,
      trackWidth_mm: null,
      tare_kg: tareA1,
      technicalMax_kg: posOrNull(draft.techMaxA1_kg),
      ...(tyreFront ? { tyre: { size: tyreFront, loadIndex: null } } : {}),
    },
    {
      id: 'A2',
      label: is6x4 ? 'Drivaxel 1 (tandem)' : 'Drivaxel',
      position_mm: wb,
      role: 'drive',
      driven: true,
      steered: false,
      liftable: false,
      twinTyres: draft.twinTyresDrive,
      airSuspension: draft.airSuspension,
      trackWidth_mm: null,
      tare_kg: tareA2,
      technicalMax_kg: posOrNull(draft.techMaxA2_kg),
      ...(tyreRear ? { tyre: { size: tyreRear, loadIndex: null } } : {}),
    },
  ];

  if (!isTwoAxle) {
    axles.push({
      id: 'A3',
      label: is6x4 ? 'Drivaxel 2 (tandem)' : 'Stödaxel',
      position_mm: wb + bogieSpacing,
      role: is6x4 ? 'drive' : 'tag',
      driven: is6x4,
      steered: is6x4 ? false : draft.tagSteered,
      liftable: is6x4 ? false : draft.tagLiftable,
      twinTyres: is6x4 ? draft.twinTyresDrive : false,
      airSuspension: draft.airSuspension,
      trackWidth_mm: null,
      tare_kg: tareA3,
      technicalMax_kg: posOrNull(draft.techMaxA3_kg),
      ...(tyreRear ? { tyre: { size: tyreRear, loadIndex: null } } : {}),
    });
  }

  const rearGroup: AxleGroupProfile = isTwoAxle
    ? {
        id: 'rear',
        label: 'Bakaxel (enkelaxel)',
        kind: 'single',
        axleIds: ['A2'],
        share: { kind: 'fixed', shares: { A2: 1 } },
        shareBasis: 'total',
        shareUncertainty: 0,
        technicalMax_kg: posOrNull(draft.techMaxA2_kg),
      }
    : {
        id: 'bogie',
        label: is6x4 ? 'Tandemboggi (6×4)' : 'Bakre boggi (A2 + A3)',
        kind: 'bogie',
        axleIds: ['A2', 'A3'],
        share: { kind: 'fixed', shares: is6x4 ? { A2: 0.5, A3: 0.5 } : { A2: 0.6, A3: 0.4 } },
        shareBasis: 'total',
        shareUncertainty: is6x4 ? 0.03 : 0.05,
        technicalMax_kg: posOrNull(draft.techMaxBogie_kg),
      };

  const groups: [AxleGroupProfile, AxleGroupProfile] = [
    {
      id: 'front',
      label: 'Framaxel',
      kind: 'single',
      axleIds: ['A1'],
      share: { kind: 'fixed', shares: { A1: 1 } },
      shareBasis: 'total',
      shareUncertainty: 0,
      technicalMax_kg: posOrNull(draft.techMaxA1_kg),
    },
    rearGroup,
  ];

  const axleConfiguration = isTwoAxle
    ? '4×2'
    : is6x4
      ? '6×4'
      : draft.tagSteered === true
        ? '6×2*4'
        : '6×2';

  const fifthWheelPos = isTractor
    ? draft.fifthWheelPos_mm !== null && Number.isFinite(draft.fifthWheelPos_mm)
      ? Math.round(draft.fifthWheelPos_mm)
      : Math.round(wb + bogieSpacing / 2 - 450)
    : null;

  const hasCouplingData =
    isTractor ||
    posOrNull(draft.maxTrailer_kg) !== null ||
    posOrNull(draft.maxTrain_kg) !== null ||
    posOrNull(draft.couplingD_kN) !== null;

  const coupling: CouplingProfile | null = hasCouplingData
    ? {
        kind: isTractor ? 'fifth_wheel' : 'unknown',
        position_mm: fifthWheelPos,
        dValue_kN: posOrNull(draft.couplingD_kN),
        dcValue_kN: null,
        vValue_kN: null,
        maxVertical_kg: null,
        maxTrailer_kg: posOrNull(draft.maxTrailer_kg),
        maxTrain_kg: posOrNull(draft.maxTrain_kg),
      }
    : null;

  const hasPowertrainData =
    posOrNull(draft.power_kW) !== null ||
    posOrNull(draft.torque_Nm) !== null ||
    posOrNull(draft.engineBrake_kW) !== null;

  const provenance: Record<string, Provenance> = {
    'axles.A1.position_mm': { status: 'preliminary', source: MANUAL_SOURCE },
    'axles.A2.position_mm': { status: 'preliminary', source: MANUAL_SOURCE },
    ...(isTwoAxle ? {} : { 'axles.A3.position_mm': { status: 'preliminary', source: MANUAL_SOURCE } }),
    'weights.kerb_kg': { status: 'preliminary', source: MANUAL_SOURCE },
    'weights.grossTechnical_kg':
      posOrNull(draft.grossTechnical_kg) !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven – teknisk totalvikt kan inte fastställas.' },
    'weights.payloadMax_kg':
      posOrNull(draft.payloadMax_kg) !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angiven.' },
    'weights.tareCogHeight_mm': {
      status: 'estimated',
      source: EST_MODEL_SRC,
      note: 'Schablonvärde för tomviktens tyngdpunktshöjd.',
    },
    'axles.A1.tare_kg': hasExplicitTare
      ? { status: 'preliminary', source: MANUAL_SOURCE }
      : {
          status: 'estimated',
          source: EST_SPLIT_SRC,
          note: 'Schablonfördelning ur tjänstevikt – kalibrera med vågmätning i Kalibrering-fliken.',
          uncertainty: 350,
        },
    'axles.A2.tare_kg': hasExplicitTare
      ? { status: 'preliminary', source: MANUAL_SOURCE }
      : {
          status: 'estimated',
          source: EST_SPLIT_SRC,
          note: 'Schablonfördelning ur tjänstevikt – kalibrera med vågmätning i Kalibrering-fliken.',
          uncertainty: 350,
        },
    ...(isTwoAxle
      ? {}
      : {
          'axles.A3.tare_kg': hasExplicitTare
            ? { status: 'preliminary', source: MANUAL_SOURCE }
            : {
                status: 'estimated',
                source: EST_SPLIT_SRC,
                note: 'Schablonfördelning ur tjänstevikt – kalibrera med vågmätning i Kalibrering-fliken.',
                uncertainty: 350,
              },
        }),
    'axles.A1.technicalMax_kg':
      posOrNull(draft.techMaxA1_kg) !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – tekniskt axeltryck A1 kan inte fastställas.' },
    'axles.A2.technicalMax_kg':
      posOrNull(draft.techMaxA2_kg) !== null
        ? { status: 'preliminary', source: MANUAL_SOURCE }
        : { status: 'unknown', note: 'Ej angivet – tekniskt axeltryck A2 kan inte fastställas.' },
    ...(isTwoAxle
      ? {}
      : {
          'axles.A3.technicalMax_kg':
            posOrNull(draft.techMaxA3_kg) !== null
              ? { status: 'preliminary', source: MANUAL_SOURCE }
              : { status: 'unknown', note: 'Ej angivet – tekniskt axeltryck A3 kan inte fastställas.' },
          'groups.bogie.technicalMax_kg':
            posOrNull(draft.techMaxBogie_kg) !== null
              ? { status: 'preliminary', source: MANUAL_SOURCE }
              : { status: 'unknown', note: 'Ej angivet – tekniskt boggitryck kan inte fastställas.' },
          'groups.bogie.share': {
            status: 'estimated',
            source: EST_MODEL_SRC,
            note: is6x4
              ? 'Antagen 50/50-fördelning i tandemboggi – kalibrera med vågmätning.'
              : 'Antagen 60/40-fördelning mellan A2 och A3 – kalibrera med vågmätning.',
            uncertainty: is6x4 ? 0.03 : 0.05,
          },
        }),
    'cargoSpace.front_mm': isTractor
      ? { status: 'estimated', source: EST_MODEL_SRC, note: 'Nominell ramyta för dragbil (gods bärs på påhängsvagn).' }
      : { status: 'preliminary', source: MANUAL_SOURCE },
    'cargoSpace.length_mm': isTractor
      ? { status: 'estimated', source: EST_MODEL_SRC }
      : { status: 'preliminary', source: MANUAL_SOURCE },
    'cargoSpace.width_mm': isTractor
      ? { status: 'estimated', source: EST_MODEL_SRC }
      : { status: 'preliminary', source: MANUAL_SOURCE },
    ...(posOrNull(draft.cargoHeight_mm) !== null
      ? { 'cargoSpace.height_mm': { status: 'preliminary', source: MANUAL_SOURCE } }
      : { 'cargoSpace.height_mm': { status: 'unknown', note: 'Ej angiven.' } }),
    ...(posOrNull(draft.floorHeight_mm) !== null
      ? { 'cargoSpace.floorHeight_mm': { status: 'preliminary', source: MANUAL_SOURCE } }
      : { 'cargoSpace.floorHeight_mm': { status: 'unknown', note: 'Ej angiven.' } }),
    ...(posOrNull(draft.rearOverhang_mm) !== null
      ? { rearOverhang_mm: { status: 'preliminary', source: MANUAL_SOURCE } }
      : { rearOverhang_mm: { status: 'unknown', note: 'Ej angivet.' } }),
    ...(posOrNull(draft.length_mm) !== null ? { 'dimensions.length_mm': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
    ...(posOrNull(draft.width_mm) !== null ? { 'dimensions.width_mm': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
    ...(posOrNull(draft.height_mm) !== null ? { 'dimensions.height_mm': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
    ...(posOrNull(draft.power_kW) !== null ? { 'powertrain.power_kW': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
    ...(posOrNull(draft.torque_Nm) !== null ? { 'powertrain.torque_Nm': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
    ...(posOrNull(draft.engineBrake_kW) !== null
      ? { 'powertrain.engineBrake_kW': { status: 'preliminary', source: MANUAL_SOURCE } }
      : {}),
    ...(isTractor
      ? {
          'coupling.position_mm':
            draft.fifthWheelPos_mm !== null && Number.isFinite(draft.fifthWheelPos_mm)
              ? { status: 'preliminary', source: MANUAL_SOURCE }
              : {
                  status: 'estimated',
                  source: EST_MODEL_SRC,
                  note: 'Startläge 450 mm framför boggimitten (justerbar i Chassi- & axellabb).',
                },
        }
      : {}),
    ...(posOrNull(draft.couplingD_kN) !== null
      ? { 'coupling.dValue_kN': { status: 'preliminary', source: MANUAL_SOURCE } }
      : hasCouplingData
        ? { 'coupling.dValue_kN': { status: 'unknown', note: 'Ej angivet – kontrollera kopplingens typskylt.' } }
        : {}),
    ...(posOrNull(draft.maxTrailer_kg) !== null ? { 'coupling.maxTrailer_kg': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
    ...(posOrNull(draft.maxTrain_kg) !== null ? { 'coupling.maxTrain_kg': { status: 'preliminary', source: MANUAL_SOURCE } } : {}),
  };

  const hasDims =
    posOrNull(draft.length_mm) !== null ||
    posOrNull(draft.width_mm) !== null ||
    posOrNull(draft.height_mm) !== null;

  const profile: VehicleProfile = {
    schemaVersion: 1,
    revision: 1,
    id: makeCustomVehicleId(reg, existingVehicles),
    registration: reg,
    category: isTractor ? 'tractor' : 'rigid_truck',
    make,
    model,
    modelYear: draft.modelYear !== null && Number.isFinite(draft.modelYear) ? Math.round(draft.modelYear) : null,
    axleConfiguration,
    bodyType: cleanStr(draft.bodyType),
    vin: null,
    manufactured: null,
    bodyAccess: isTractor
      ? { rear: false, left: false, right: false, tailLift: false }
      : {
          rear: draft.accessRear,
          left: draft.accessLeft,
          right: draft.accessRight,
          tailLift: draft.accessTailLift,
        },
    dimensions: hasDims
      ? {
          length_mm: posOrNull(draft.length_mm),
          width_mm: posOrNull(draft.width_mm),
          height_mm: posOrNull(draft.height_mm),
        }
      : null,
    powertrain: hasPowertrainData
      ? {
          engine: null,
          power_kW: posOrNull(draft.power_kW),
          torque_Nm: posOrNull(draft.torque_Nm),
          engineBrake_kW: posOrNull(draft.engineBrake_kW),
          gearbox: null,
          rearAxle: null,
          rearAxleRatio: null,
          fuelTank_l: null,
          adBlueTank_l: null,
        }
      : null,
    dynamics: {
      rollRate_degPerG: null,
      rollAxisHeight_mm: null,
      brakeShares: null,
    },
    axles,
    groups,
    weights: {
      kerb_kg: kerb,
      grossTechnical_kg: posOrNull(draft.grossTechnical_kg),
      payloadMax_kg: posOrNull(draft.payloadMax_kg),
      tareMeasuredWithLifted: [],
      tareCogHeight_mm: isTractor ? 980 : 1150,
      tareCogLateral_mm: 0,
    },
    rearOverhang_mm: posOrNull(draft.rearOverhang_mm),
    cargoSpace: isTractor
      ? { front_mm: Math.max(1200, wb - 300), length_mm: 1000, width_mm: 2400, height_mm: null, floorHeight_mm: 1200 }
      : {
          front_mm: Math.round(draft.cargoFront_mm),
          length_mm: Math.round(draft.cargoLength_mm),
          width_mm: Math.round(draft.cargoWidth_mm),
          height_mm: posOrNull(draft.cargoHeight_mm),
          floorHeight_mm: posOrNull(draft.floorHeight_mm),
        },
    coupling,
    uncertainty: {
      tarePerAxle_kg: hasExplicitTare ? 120 : 350,
      axlePosition_mm: 20,
      cargoMassFraction: 0.02,
      cargoPosition_mm: 30,
    },
    provenance,
    notes: [
      'Egen fordonsprofil skapad i simulatorn – kontrollera och komplettera värden mot registreringsbevis del 1 och vågmätning.',
      ...(hasExplicitTare
        ? []
        : ['Axeltomvikterna är schablonfördelade ur tjänstevikten (estimated) tills fordonet vågkalibreras.']),
    ],
  };

  const schemaErrors = validateProfile(profile);
  if (schemaErrors.length) return { profile: null, errors: schemaErrors };
  return { profile, errors: [] };
}

/**
 * Duplicera en befintlig fordonsprofil under nytt registreringsnummer.
 * Nedgraderar strikt all `verified`- och `measured`-proveniens till `preliminary` och
 * rensar VIN / tillverkningsmånad så att registeruppgifter aldrig falskt kopieras mellan bilar.
 */
export function duplicateVehicleProfile(
  source: VehicleProfile,
  newRegistration: string,
  existingVehicles: readonly VehicleProfile[],
): ProfileBuildResult {
  const reg = normalizeRegistration(newRegistration);
  const errors: string[] = [];
  if (!REG_RE.test(reg)) {
    errors.push('Ange ett giltigt registreringsnummer (2–8 tecken, A–Ö och 0–9, t.ex. EJM75C).');
  } else if (existingVehicles.some((v) => normalizeRegistration(v.registration) === reg)) {
    errors.push(`Registreringsnumret ${reg} finns redan i fordonslistan.`);
  }
  if (errors.length) return { profile: null, errors };

  const copy = cloneProfile(source);
  copy.id = makeCustomVehicleId(reg, existingVehicles);
  copy.registration = reg;
  copy.revision = 1;
  copy.vin = null;
  copy.manufactured = null;

  const downgradedProv: Record<string, Provenance> = {};
  const copySrc = `Kopierad från ${source.registration} – kontrollera mot registreringsbevis`;
  for (const [k, prov] of Object.entries(copy.provenance ?? {})) {
    if (prov.status === 'verified' || prov.status === 'measured') {
      downgradedProv[k] = {
        status: 'preliminary',
        source: copySrc,
        ...(prov.note ? { note: prov.note } : {}),
        ...(prov.uncertainty !== undefined ? { uncertainty: prov.uncertainty } : {}),
      };
    } else {
      downgradedProv[k] = { ...prov };
    }
  }
  copy.provenance = downgradedProv;
  copy.notes = [
    `Duplicerad från ${source.registration}. Samtliga tidigare verifierade/uppmätta uppgifter har nedgraderats till preliminära – kontrollera mot registreringsbevis del 1.`,
  ];

  const schemaErrors = validateProfile(copy);
  if (schemaErrors.length) return { profile: null, errors: schemaErrors };
  return { profile: copy, errors: [] };
}
