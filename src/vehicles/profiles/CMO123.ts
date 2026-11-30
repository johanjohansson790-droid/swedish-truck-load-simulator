import type { VehicleProfile } from '../types';

/**
 * CMO123 – Volvo FM 62TR 6×2, 2021 (LNG), isolerat skåp med värmare och öppningsbar vänstersida.
 *
 * Registeruppgifter kontrollerade av användaren i Transportstyrelsens fordonsregister 2026-11-28.
 * Tomvikt per axel är härledd ur användarens två vägningar 2026-11-26 (stödaxel uppe/nere, 200 kg gods längst fram).
 */
const TS = 'Transportstyrelsen, fordonsuppgifter för CMO123 (kontrollerat av användaren 2026-11-28)';
const WEIGH = 'Härlett ur vägningar 2026-11-26 (stödaxel nere: A1 5 280 / boggi 8 260 kg; uppe: A1 4 740 / A2 8 940 kg; 200 kg gods längst fram)';

export const CMO123: VehicleProfile = {
  schemaVersion: 1,
  revision: 4,
  id: 'CMO123',
  registration: 'CMO123',
  category: 'rigid_truck',
  make: 'Volvo',
  model: 'FM 62TR',
  modelYear: 2021,
  manufactured: '2021-02',
  vin: 'YV2XZ80C9MA876844',
  axleConfiguration: '6x2',
  bodyType: 'Isolerat skåp med värmare, öppningsbar vänstersida (karosskod BA/04)',
  bodyAccess: { rear: true, left: true, right: false, tailLift: null },
  dimensions: { length_mm: 9901, width_mm: 2590, height_mm: 4311 },
  powertrain: {
    engine: 'LNG 12 777 cm³, Euro VI',
    power_kW: 345,
    torque_Nm: null,
    engineBrake_kW: 327,
    auxBrake: 'VEB+',
    gearbox: 'Automat (modell ej bekräftad)',
    rearAxle: null,
    rearAxleRatio: null,
    fuelTank_l: null,
    adBlueTank_l: null,
  },
  dynamics: {
    rollRate_degPerG: null,
    rollAxisHeight_mm: null,
    brakeShares: null,
    engineBrakeCurve: [
      { rpm: 2100, kW: 327 },
      { rpm: 2300, kW: 357 },
    ],
    rolloverEstimate: {
      tagDown: { g: 0.46, min: 0.34, max: 0.57 },
      tagLifted: { g: 0.41, min: 0.34, max: 0.54, firstWheelLift_g: 0.4, roll_deg: 10.7 },
      note:
        'Extern beräkning 2026-11-29 (granskad två gånger), overifierad för just denna bil. Tyngdpunktens höjd är den största ' +
        'osäkerheten; extrema kombinationer av antaganden ger ned till 0,12 g.',
    },
  },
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
      tare_kg: 5147,
      technicalMax_kg: 9000,
      tyre: { size: '385/55 R22,5 (fälg 11,75")', loadIndex: null },
    },
    {
      id: 'A2',
      label: 'Drivaxel',
      position_mm: 4800,
      role: 'drive',
      driven: true,
      steered: false,
      liftable: false,
      twinTyres: true,
      airSuspension: true,
      trackWidth_mm: 1830,
      tare_kg: 6148,
      technicalMax_kg: null,
      tyre: { size: '315/70 R22,5 dubbelmontage (fälg 9,00")', loadIndex: null },
    },
    {
      id: 'A3',
      label: 'Stödaxel (medstyrande, lyftbar)',
      position_mm: 6170,
      role: 'tag',
      driven: false,
      steered: true,
      liftable: true,
      twinTyres: false,
      airSuspension: null,
      trackWidth_mm: 2050,
      tare_kg: 2045,
      technicalMax_kg: null,
      tyre: { size: '385/55 R22,5 (fälg 11,75")', loadIndex: null },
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
      // Lastberoende fördelning av HELA boggilasten (luftfjädring regleras efter last).
      share: {
        kind: 'table',
        points: [
          { groupLoad_kg: 8200, shares: { A2: 0.75, A3: 0.25 } },
          { groupLoad_kg: 19000, shares: { A2: 0.605, A3: 0.395 } },
        ],
      },
      shareBasis: 'total',
      shareUncertainty: 0.06,
      technicalMax_kg: 19000,
    },
  ],
  weights: {
    kerb_kg: 13203,
    grossTechnical_kg: 28000,
    payloadMax_kg: 14797,
    tareMeasuredWithLifted: [],
    tareCogHeight_mm: 1000,
    tareCogLateral_mm: 0,
  },
  rearOverhang_mm: 2506,
  cargoSpace: {
    front_mm: 1326,
    length_mm: 7350,
    width_mm: 2450,
    height_mm: null,
    floorHeight_mm: null,
  },
  coupling: {
    kind: 'drawbar_hitch',
    position_mm: null,
    dValue_kN: 190,
    dcValue_kN: 130,
    vValue_kN: 75,
    maxVertical_kg: 1000,
    maxTrailer_kg: 60000,
    maxCenterAxleTrailer_kg: 24000,
    maxTrain_kg: 65000,
  },
  uncertainty: {
    tarePerAxle_kg: 100,
    axlePosition_mm: 10,
    cargoMassFraction: 0.02,
    cargoPosition_mm: 30,
  },
  provenance: {
    make: { status: 'verified', source: TS },
    model: { status: 'verified', source: TS, note: 'Volvo FM 62TR 6×2, fordonsår 2021, i trafik 2021-04-21.' },
    modelYear: { status: 'verified', source: TS },
    vin: { status: 'verified', source: TS },
    axleConfiguration: { status: 'verified', source: TS, note: '3 axlar, 8 hjul. Tredje axeln medstyrande och lyftbar.' },
    'axles.A2.position_mm': { status: 'verified', source: `${TS}: axelavstånd A1–A2 4 800 mm`, uncertainty: 10 },
    'axles.A3.position_mm': { status: 'verified', source: `${TS}: A2–A3 1 370 mm, framaxel–sista axel 6 170 mm`, uncertainty: 10 },
    'axles.A3.steered': { status: 'verified', source: TS },
    'axles.A3.liftable': { status: 'verified', source: TS },
    'axles.A2.twinTyres': { status: 'verified', source: `${TS}: 315/70 R22,5 dubbelmontage` },
    'axles.A2.airSuspension': {
      status: 'verified',
      source: `${TS}: "vägvänlig fjädring"`,
      note: 'Vägvänlig fjädring motsvarar "luftfjädring eller likvärdig fjädring" i TrF 4 kap. 12 § och bilaga 1 → 19 t boggi och 28 t bruttovikt (BK1).',
    },
    'axles.A1.technicalMax_kg': { status: 'verified', source: `${TS}: teknisk gräns fram 9 000 kg` },
    'axles.A2.technicalMax_kg': { status: 'unknown', note: 'Registret anger bara bakboggin gemensamt (19 000 kg).' },
    'axles.A3.technicalMax_kg': { status: 'unknown', note: 'Registret anger bara bakboggin gemensamt (19 000 kg).' },
    'axles.A1.trackWidth_mm': { status: 'estimated', note: 'Typisk spårvidd för 22,5"-styraxel (385/55 R22,5), inte uppmätt.' },
    'axles.A2.trackWidth_mm': { status: 'estimated', note: 'Typisk spårvidd för dubbelmonterad 22,5"-drivaxel (315/70 R22,5), inte uppmätt.' },
    'axles.A3.trackWidth_mm': { status: 'estimated', note: 'Typisk spårvidd för 22,5"-stödaxel (385/55 R22,5), inte uppmätt.' },
    'groups.bogie.technicalMax_kg': { status: 'verified', source: `${TS}: teknisk gräns bakboggi 19 000 kg` },
    'axles.A1.tare_kg': {
      status: 'measured',
      source: WEIGH,
      note: 'Serien med stödaxeln nere: 5 280 kg minus framaxelns andel av 200 kg gods (≈ 133 kg). Godsets exakta läge okänt.',
      uncertainty: 100,
    },
    'axles.A2.tare_kg': {
      status: 'estimated',
      source: WEIGH,
      note: 'Boggin (8 195 kg utan gods) delad 75/25. Andelen 75 % är beräknad ur båda serierna och känslig för vågfel: ±70 kg på en avläsning ger 72–78 %.',
      uncertainty: 300,
    },
    'axles.A3.tare_kg': { status: 'estimated', source: WEIGH, note: 'Se A2.', uncertainty: 300 },
    'groups.bogie.share': {
      status: 'preliminary',
      note:
        'Lastberoende, på hela boggilasten. 75 % på drivaxeln vid 8,2 t är HÄRLETT ur vägningarna (stödaxel uppe/nere). ' +
        '60,5 % vid 19 t är ett ANTAGANDE (drivaxeln når 11,5 t när boggin når 19 t) – inte uppmätt. ' +
        'Väg lastad bil axel för axel med stödaxeln nere för att kalibrera.',
      uncertainty: 0.06,
    },
    'weights.kerb_kg': {
      status: 'verified',
      source: `${TS}: tjänstevikt 13 203 kg`,
      note: 'Vägningen 2026-11-26 gav 13 340–13 480 kg utan gods (medel 13 410 kg). Serierna skiljer 140 kg.',
    },
    'weights.grossTechnical_kg': { status: 'verified', source: `${TS}: totalvikt 28 000 kg` },
    'weights.payloadMax_kg': { status: 'verified', source: `${TS}: maxlast 14 797 kg` },
    'weights.tareCogHeight_mm': { status: 'estimated', note: 'Endast för kvasistatiska fall.', uncertainty: 300 },
    'weights.tareCogLateral_mm': { status: 'estimated', note: 'Antas symmetrisk.', uncertainty: 30 },
    'powertrain.auxBrake': {
      status: 'preliminary',
      source: 'Uppgift från användaren 2026-11-29',
      note: 'Ej kontrollerat mot registreringsbevis del 1 eller Volvos utrustningslista för chassinumret.',
    },
    'powertrain.engineBrake_kW': {
      status: 'estimated',
      source: 'Härlett ur användarens beräkning 2026-11-29: VEB+ håller 66 km/h vid 2 100 varv (72 km/h vid 2 300 varv) i 8 % med 25 t',
      note:
        'P = m·g·(sin θ − C_rr·cos θ)·v i appens modell (utan luftmotstånd) ger 327 kW vid 2 100 varv och 357 kW vid 2 300 varv. ' +
        'Motorvariant (t.ex. G13 VGT med annan motorbroms), hjälpbroms och växellåda är inte verifierade.',
    },
    'dynamics.engineBrakeCurve': {
      status: 'estimated',
      source: 'Härlett ur användarens beräkning 2026-11-29 (VEB+, 8 %, 25 t)',
      note: 'Se powertrain.engineBrake_kW.',
    },
    'dynamics.rolloverEstimate': {
      status: 'estimated',
      source: 'Användarens externa beräkning 2026-11-29 (granskad två gånger)',
      note:
        'Stödaxel nere ≈ 0,46 g (0,34–0,57), lyft ≈ 0,41 g (0,34–0,54), första hjulet lyfter ≈ 0,40 g, krängning 10,7° i grundfallet med ' +
        'stödaxeln lyft. Lastfallet i beräkningen är inte känt i appen, så värdet används som ett försiktigt tak bredvid appens stela gräns.',
    },
    rearOverhang_mm: { status: 'verified', source: `${TS}: bakre överhäng 2 506 mm` },
    'bodyAccess.left': { status: 'verified', source: `${TS}: isolerat skåp, öppningsbar vänstersida (karosskod BA/04)` },
    'bodyAccess.rear': {
      status: 'estimated',
      note: 'Registret anger inte bakdörrar. Ett skåp har normalt bakdörrar eller bakport – kontrollera.',
    },
    'bodyAccess.right': { status: 'calculated', note: 'Registret anger bara vänstersidan som öppningsbar.' },
    'bodyAccess.tailLift': { status: 'unknown', note: 'Bakgavellyft anges inte i registret.' },
    dimensions: {
      status: 'verified',
      source: `${TS}: 9 901 × 2 590 × 4 311 mm`,
      note: 'Främre överhäng beräknat: 9 901 − 6 170 − 2 506 = 1 225 mm.',
    },
    'cargoSpace.length_mm': { status: 'verified', source: `${TS}: lastutrymmets längd 7 350 mm` },
    'cargoSpace.width_mm': {
      status: 'estimated',
      note: 'Ytterbredd 2 590 mm (verifierad) minus isolerade väggar ≈ 2 × 70 mm. Mät invändigt – 3 EUR-pallar i bredd kräver 2 400 mm.',
      uncertainty: 40,
    },
    'cargoSpace.front_mm': {
      status: 'calculated',
      note:
        '1 326 = 6 170 + 2 506 − 7 350, dvs. om lastutrymmets invändiga bakkant ligger exakt vid fordonets bakkant. ' +
        'Bakportal och isolerade väggar gör sannolikt verkligt värde 50–150 mm MINDRE. Mät framaxelns centrum → invändig framstam.',
      uncertainty: 100,
    },
    coupling: {
      status: 'verified',
      source: `${TS}: tågvikt 65 000, släpvagnsvikt 60 000, släpkärra 24 000 kg; D 190/190 kN, Dc 145/130 kN, S 1 000 kg, V 75 kN; pneumatiskt bromsuttag`,
      note: 'Kopplingsavstånd 9 716 mm (referenspunkt ej bekräftad). Dc i profilen = kopplingens 130 kN (lägst).',
    },
    powertrain: { status: 'verified', source: TS, note: 'Växellådsmodell och bakaxelutväxling obekräftade.' },
  },
  notes: [
    'Registeruppgifter kontrollerade mot Transportstyrelsen 2026-11-28.',
    'Tomvikt per axel härledd ur två vägningar 2026-11-26 – boggins inbördes fördelning är osäker.',
    'Boggins fördelning vid full last är ett antagande tills en lastad bil vägts axel för axel.',
    'Skåpet har öppningsbar vänstersida: lossning behöver inte ske bakifrån.',
    'Max släpkärra 24 000 kg, besiktad 2026-01-26 (799 353 km), nästa senast 2027-01-31.',
  ],
};
