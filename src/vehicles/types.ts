/**
 * Fordonsdatabasens schema. Varje fordon är en profil kopplad till registreringsnumret.
 * Profiler lagras i millimeter och kilogram (som i registreringsbevis och mätprotokoll)
 * och konverteras till SI av adaptern (adapter.ts) innan fysikmotorn anropas.
 */
import type { ShareBasis } from '../physics/types';

/**
 * Proveniens för en uppgift:
 *  verified     – kontrollerad mot primärkälla (registreringsbevis, Transportstyrelsen, tillverkare)
 *  measured     – egen mätning (våg, måttband) med angiven osäkerhet
 *  calculated   – härledd ur andra uppgifter (formeln ska anges i note)
 *  preliminary  – uppgift från användaren som ännu inte verifierats
 *  estimated    – uppskattning (typvärde), får inte presenteras som verklig uppgift
 *  unknown      – saknas
 */
export type ProvenanceStatus = 'verified' | 'measured' | 'calculated' | 'preliminary' | 'estimated' | 'unknown';

export interface Provenance {
  status: ProvenanceStatus;
  source?: string;
  note?: string;
  /** Osäkerhet (±) i fältets egen enhet (mm, kg eller andel) */
  uncertainty?: number;
}

export type VehicleCategory =
  | 'rigid_truck'
  | 'tractor'
  | 'full_trailer'
  | 'semi_trailer'
  | 'center_axle_trailer'
  | 'dolly';

export type AxleRole = 'steer' | 'drive' | 'tag' | 'pusher' | 'trailer';

export interface VehicleAxleProfile {
  id: string;
  label: string;
  /** Avstånd bakåt från första axeln [mm] */
  position_mm: number;
  role: AxleRole;
  driven: boolean;
  steered: boolean | null;
  liftable: boolean;
  /** Dubbelmonterade hjul (tvillingmontage). null = okänt */
  twinTyres: boolean | null;
  /** Luftfjädring eller likvärdig fjädring. null = okänt */
  airSuspension: boolean | null;
  trackWidth_mm: number | null;
  /** Tomvikt på axeln [kg] */
  tare_kg: number;
  /** Tekniskt tillåtet (garanti-)axeltryck [kg]. null = okänt */
  technicalMax_kg: number | null;
  tyre?: { size: string | null; loadIndex: string | null };
  /**
   * Stödpunkt i dragöglan (släpkärra/centralaxelsläp): ingen verklig axel utan dragbilens krok som bär stödlasten S.
   * Ingår i jämvikten men prövas inte mot axeltrycksgränserna i 4 kap. 12 §.
   */
  coupling?: boolean;
}

export interface ShareModelProfile {
  kind: 'fixed' | 'table';
  /** fixed: andel per axel */
  shares?: Record<string, number>;
  /** table: grupplast [kg] → andelar */
  points?: { groupLoad_kg: number; shares: Record<string, number> }[];
}

export interface AxleGroupProfile {
  id: string;
  label: string;
  kind: 'single' | 'bogie' | 'triple' | 'coupling';
  axleIds: string[];
  share: ShareModelProfile;
  shareBasis: ShareBasis;
  /** ± osäkerhet i andel för första axeln i gruppen (t.ex. 0.05 = ±5 procentenheter) */
  shareUncertainty: number;
  /** Tekniskt tillåtet grupptryck [kg]. null = okänt */
  technicalMax_kg: number | null;
}

export interface CouplingProfile {
  kind: 'none' | 'unknown' | 'drawbar_hitch' | 'fifth_wheel' | 'kingpin' | 'drawbar_eye';
  position_mm: number | null;
  /** D-värde [kN] */
  dValue_kN: number | null;
  /** Dc-värde [kN] (centralaxelsläp) */
  dcValue_kN: number | null;
  /** V-värde [kN] */
  vValue_kN: number | null;
  /** Max vertikal last S [kg] */
  maxVertical_kg: number | null;
  /** Max släpvagnsvikt [kg] */
  maxTrailer_kg: number | null;
  /** Max vikt för släpkärra / centralaxelsläp [kg] (om separat angiven i registret) */
  maxCenterAxleTrailer_kg?: number | null;
  /** Max tågvikt (bruttovikt för fordonståg) [kg] */
  maxTrain_kg?: number | null;
}

/** Drivlina – lagras för information och framtida dynamiska beräkningar (acceleration, bromsning, lutning). */
export interface PowertrainProfile {
  engine: string | null;
  power_kW: number | null;
  torque_Nm: number | null;
  engineBrake_kW: number | null;
  /** Hjälpbroms, t.ex. "VEB+" (motorbroms) eller "EPGC" (avgasbroms). null/saknas = okänt */
  auxBrake?: string | null;
  gearbox: string | null;
  rearAxle: string | null;
  rearAxleRatio: number | null;
  fuelTank_l: number | null;
  adBlueTank_l: number | null;
  /**
   * Extra teknikvikt för alternativt bränsle [kg] enligt registreringsbevis/typgodkännande
   * (TrF bilaga 1 a, c, e & bilaga 2 a: högst +1 000 kg, eller +2 000 kg vid utsläppsfri drift).
   * null/saknas = inget tillägg räknas.
   */
  alternativeFuelExtra_kg?: number | null;
  /** true = utsläppsfri drift (t.ex. batteriel/bränslecell → max +2 000 kg i bilaga 1 a, c, e & bilaga 2 a) */
  zeroEmission?: boolean | null;
}

/**
 * Uppgifter för fordonsdynamiken. Ingen av dem finns i registret; de ska komma från tillverkarens datablad, mätning
 * eller provning och märks med ursprung i provenance.
 */
export interface DynamicsProfile {
  /** Krängvinkel per g sidoacceleration [°/g] (krängstyvhet), null = okänt */
  rollRate_degPerG: number | null;
  /** Krängaxelns höjd över mark [mm], null = okänt */
  rollAxisHeight_mm: number | null;
  /** Bromskraftens fördelning per axel (andel 0–1, summa 1), null = okänt */
  brakeShares: Record<string, number> | null;
  /** Hjälpbromsens effekt vid olika motorvarvtal [kW] (spelaren väljer varvtal) */
  engineBrakeCurve?: { rpm: number; kW: number }[] | null;
  /** Tippgräns enligt en extern beräkning (med fjädring och däck), per läge för stödaxeln */
  rolloverEstimate?: RolloverEstimate | null;
}

/** Ett uppskattat värde med rimligt spann [g]. */
export interface RangeG {
  g: number;
  min: number;
  max: number;
}

export interface RolloverEstimate {
  tagDown: RangeG;
  tagLifted: RangeG & {
    /** Sidoacceleration då första hjulet lyfter [g] */
    firstWheelLift_g?: number | null;
    /** Krängvinkel i beräkningens grundfall [°] */
    roll_deg?: number | null;
  };
  /** Vad beräkningen gäller och dess största osäkerhet */
  note: string;
}

export interface CargoSpaceProfile {
  /** Avstånd från första axeln till lastutrymmets framvägg (framstam) [mm]. Negativt = framför axeln */
  front_mm: number;
  length_mm: number;
  width_mm: number;
  height_mm: number | null;
  /** Golvhöjd över mark [mm] */
  floorHeight_mm: number | null;
}

/**
 * Var lastutrymmet kan nås vid lastning och lossning. null = okänt.
 * Används av spelets åtkomstregler (pallar förs in genom en öppning och kan inte passera andra pallar).
 */
export interface BodyAccess {
  /** Bakdörrar/bakport */
  rear: boolean | null;
  /** Öppningsbar vänstersida (förarsidan) */
  left: boolean | null;
  /** Öppningsbar högersida */
  right: boolean | null;
  /** Bakgavellyft */
  tailLift: boolean | null;
}

export interface VehicleProfile {
  schemaVersion: 1;
  /** Revision av den inbyggda profilen. Höjs när profilens grunddata ändras (t.ex. verifierade registeruppgifter). */
  revision?: number;
  id: string;
  registration: string;
  category: VehicleCategory;
  make: string;
  model: string;
  modelYear: number | null;
  axleConfiguration: string;
  bodyType: string | null;
  /** Är påbyggnaden temperaturkontrollerad (för 2,60 m-undantaget i TrF 4 kap. 17 § 9 / 17 f § 7)? null/saknas = okänt. */
  isTemperatureControlled?: boolean | null;
  /** Chassinummer (VIN) */
  vin?: string | null;
  /** Tillverkningsmånad, t.ex. "2014-03" */
  manufactured?: string | null;
  /** Lastutrymmets öppningar (se BodyAccess). Saknas = okänt. */
  bodyAccess?: BodyAccess | null;
  /** Fordonets yttermått [mm] */
  dimensions?: { length_mm: number | null; width_mm: number | null; height_mm: number | null } | null;
  powertrain?: PowertrainProfile | null;
  /** Dynamikdata som fysiken använder när de är kända (annars "kan inte fastställas") */
  dynamics?: DynamicsProfile | null;
  axles: VehicleAxleProfile[];
  /** Exakt två grupper (främre, bakre) för 'groups'-modellen */
  groups: [AxleGroupProfile, AxleGroupProfile];
  weights: {
    /** Tjänstevikt [kg] (inkl. förare 75 kg och bränsle enligt definition i registret) */
    kerb_kg: number;
    /** Totalvikt (tekniskt tillåten bruttovikt) [kg] */
    grossTechnical_kg: number | null;
    /** Maxlast [kg] */
    payloadMax_kg: number | null;
    /** Vilka axlar var upplyfta när tomvikterna bestämdes */
    tareMeasuredWithLifted: string[];
    /** Tomviktens tyngdpunktshöjd [mm] */
    tareCogHeight_mm: number;
    /** Tomviktens tyngdpunkt i sidled [mm], positiv åt vänster */
    tareCogLateral_mm: number;
  };
  rearOverhang_mm: number | null;
  cargoSpace: CargoSpaceProfile;
  coupling: CouplingProfile | null;
  /** Osäkerheter för Monte Carlo-analys (±, likformig fördelning) */
  uncertainty: {
    tarePerAxle_kg: number;
    axlePosition_mm: number;
    cargoMassFraction: number;
    cargoPosition_mm: number;
  };
  /** Proveniens per fält, nyckel = punktnotation, t.ex. "axles.A1.tare_kg" */
  provenance: Record<string, Provenance>;
  notes: string[];
}
