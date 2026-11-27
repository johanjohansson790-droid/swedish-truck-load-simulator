import type { VehicleProfile } from '../types';

/**
 * EAO533 – Scania R520 6×2*4, 2014 (PRELIMINÄRT, se provenance).
 *
 * Uppgifterna kommer från användarens preliminära specifikation 2026-11-27.
 * Verifierat (car.info): Scania R-Series, lastbil, en drivande axel. Transportstyrelsens
 * fordonsuppslag kräver CAPTCHA och har inte gjorts automatiskt.
 * Verifiera mot registreringsbeviset (del 1) och kalibrera med vågmätningar.
 */
export const EAO533: VehicleProfile = {
  schemaVersion: 1,
  id: 'EAO533',
  registration: 'EAO533',
  category: 'rigid_truck',
  make: 'Scania',
  model: 'R520',
  modelYear: 2014,
  axleConfiguration: '6x2*4',
  bodyType: null,
  axles: [
    {
      id: 'A1',
      label: 'Framaxel (styraxel)',
      position_mm: 0,
      role: 'steer',
      driven: false,
      steered: true,
      liftable: false,
      twinTyres: false,
      airSuspension: null,
      trackWidth_mm: 2050,
      tare_kg: 5800,
      technicalMax_kg: null,
      tyre: { size: null, loadIndex: null },
    },
    {
      id: 'A2',
      label: 'Drivaxel',
      position_mm: 4700,
      role: 'drive',
      driven: true,
      steered: false,
      liftable: false,
      twinTyres: null,
      airSuspension: null,
      trackWidth_mm: 1830,
      tare_kg: 4371,
      technicalMax_kg: null,
      tyre: { size: null, loadIndex: null },
    },
    {
      id: 'A3',
      label: 'Stödaxel (boggiaxel)',
      position_mm: 6055,
      role: 'tag',
      driven: false,
      steered: null,
      liftable: true,
      twinTyres: null,
      airSuspension: null,
      trackWidth_mm: 2050,
      tare_kg: 2914,
      technicalMax_kg: null,
      tyre: { size: null, loadIndex: null },
    },
  ],
  groups: [
    {
      id: 'front',
      label: 'Framaxel',
      kind: 'single',
      axleIds: ['A1'],
      share: { kind: 'fixed', shares: { A1: 1 } },
      shareBasis: 'increment',
      shareUncertainty: 0,
      technicalMax_kg: null,
    },
    {
      id: 'bogie',
      label: 'Boggi (A2 + A3)',
      kind: 'bogie',
      axleIds: ['A2', 'A3'],
      share: { kind: 'fixed', shares: { A2: 0.6, A3: 0.4 } },
      shareBasis: 'increment',
      shareUncertainty: 0.08,
      technicalMax_kg: null,
    },
  ],
  weights: {
    kerb_kg: 13085,
    grossTechnical_kg: 27000,
    payloadMax_kg: 13915,
    tareMeasuredWithLifted: [],
    tareCogHeight_mm: 1000,
    tareCogLateral_mm: 0,
  },
  rearOverhang_mm: 2390,
  cargoSpace: {
    front_mm: 1045,
    length_mm: 7400,
    width_mm: 2500,
    height_mm: null,
    floorHeight_mm: null,
  },
  coupling: null,
  uncertainty: {
    tarePerAxle_kg: 150,
    axlePosition_mm: 10,
    cargoMassFraction: 0.02,
    cargoPosition_mm: 30,
  },
  provenance: {
    make: {
      status: 'verified',
      source: 'car.info (öppen del), hämtad 2026-11-27: "Scania R-Series", kaross Lastbil, automatlåda, tvåhjulsdrift',
    },
    model: {
      status: 'preliminary',
      source: 'Användarens specifikation 2026-11-27',
      note: 'R-Series bekräftad (car.info); motorvarianten 520 ej verifierad.',
    },
    modelYear: { status: 'preliminary', source: 'Användarens specifikation 2026-11-27' },
    axleConfiguration: {
      status: 'preliminary',
      source: 'Användarens specifikation 2026-11-27',
      note:
        'Scanias beteckning med * respektive / skiljer mellan stödaxel bakom och framför drivaxeln. ' +
        'Modellen antar ordningen A1 fram – A2 drivaxel – A3 stödaxel. Kontrollera fysiskt vilken axel som driver och vilken som kan lyftas.',
    },
    'axles.A2.position_mm': {
      status: 'preliminary',
      source: 'Användarens specifikation: axelavstånd A1–A2 4 700 mm',
      uncertainty: 10,
    },
    'axles.A3.position_mm': {
      status: 'calculated',
      note: '4 700 + 1 355 = 6 055 mm (A2–A3 1 355 mm preliminärt)',
      uncertainty: 10,
    },
    'axles.A1.tare_kg': {
      status: 'preliminary',
      note: 'Preliminär utvecklingsvikt – INTE en verklig mätning. Ersätt med vågmätning.',
      uncertainty: 300,
    },
    'axles.A2.tare_kg': {
      status: 'preliminary',
      note: 'Preliminär utvecklingsvikt – INTE en verklig mätning. Ersätt med vågmätning.',
      uncertainty: 300,
    },
    'axles.A3.tare_kg': {
      status: 'preliminary',
      note: 'Preliminär utvecklingsvikt – INTE en verklig mätning. Ersätt med vågmätning.',
      uncertainty: 300,
    },
    'axles.A1.trackWidth_mm': {
      status: 'estimated',
      note: 'Typvärde för framaxel med singelhjul på tung lastbil. Mät avståndet mellan däckens mittlinjer.',
      uncertainty: 60,
    },
    'axles.A2.trackWidth_mm': {
      status: 'estimated',
      note: 'Typvärde för drivaxel med tvillingmontage (avstånd mellan hjulparens mitt). Mät.',
      uncertainty: 60,
    },
    'axles.A3.trackWidth_mm': {
      status: 'estimated',
      note: 'Typvärde för stödaxel med singelhjul. Mät.',
      uncertainty: 60,
    },
    'axles.A2.twinTyres': { status: 'unknown', note: 'Avgör 19 t boggitryck och 28 t bruttovikt (TrF 4 kap. 12 § 2 d, bilaga 1 d).' },
    'axles.A2.airSuspension': { status: 'unknown', note: 'Avgör 19 t boggitryck och 28 t bruttovikt (TrF 4 kap. 12 § 2 d, bilaga 1 d).' },
    'axles.A1.technicalMax_kg': { status: 'unknown', note: 'Se registreringsbevis/typintyg (tekniskt tillåten axellast).' },
    'axles.A2.technicalMax_kg': { status: 'unknown', note: 'Se registreringsbevis/typintyg.' },
    'axles.A3.technicalMax_kg': { status: 'unknown', note: 'Se registreringsbevis/typintyg.' },
    'groups.bogie.share': {
      status: 'preliminary',
      note:
        'Startvärde 60/40 för lasttillskott är ett ANTAGANDE (motsvarar kvoten i de preliminära tomvikterna), ' +
        'inte en verifierad egenskap. Osäkerheten ±8 procentenheter redovisas i resultaten. Kalibrera med vågmätningar.',
      uncertainty: 0.08,
    },
    'weights.kerb_kg': { status: 'preliminary', source: 'Användarens specifikation: tjänstevikt 13 085 kg', uncertainty: 0 },
    'weights.grossTechnical_kg': { status: 'preliminary', source: 'Användarens specifikation: totalvikt 27 000 kg' },
    'weights.payloadMax_kg': {
      status: 'calculated',
      note: '27 000 − 13 085 = 13 915 kg (överensstämmer med användarens uppgift)',
    },
    'weights.tareCogHeight_mm': {
      status: 'estimated',
      note: 'Används endast i kvasistatiska fall (bromsning/lutning). Påverkar inte statiska axeltryck.',
      uncertainty: 300,
    },
    'weights.tareCogLateral_mm': { status: 'estimated', note: 'Antas symmetrisk.', uncertainty: 30 },
    rearOverhang_mm: { status: 'preliminary', source: 'Användarens specifikation: bakre överhäng 2 390 mm' },
    'cargoSpace.length_mm': { status: 'preliminary', source: 'Användarens specifikation: lastutrymme 7 400 mm' },
    'cargoSpace.width_mm': { status: 'estimated', source: 'Användarens uppskattning: invändig bredd 2 500 mm' },
    'cargoSpace.front_mm': {
      status: 'calculated',
      note:
        'Användarens uppskattning 1 045 mm. Konsistent med 4 700 + 1 355 + 2 390 − 7 400 = 1 045 mm, ' +
        'dvs. om lastutrymmet slutar exakt vid fordonets bakkant. Mät avståndet framaxelns centrum → framstam.',
      uncertainty: 30,
    },
  },
  notes: [
    'Alla uppgifter är preliminära tills de verifierats mot registreringsbevis och vågmätning.',
    'Tjänstevikt enligt vägtrafikregistret inkluderar förare (75 kg) och bränsle – kontrollera vad tomvikterna per axel omfattar.',
  ],
};
