/**
 * Provkörning på gården: realtidsfysik för en lastbil som spelaren kör själv.
 *
 * Stöder två nivåer med gemensamt gränssnitt:
 *  1. Grundmodell (utan `chassis`): kvasistatisk längs- och tvågruppers friktionscirkelmodell (för snabba
 *     enhetskontroller mot analytisk handräkning).
 *  2. Full 4-DOF fordonsdynamik (när `chassis` anges från inertia.ts, alltid aktiv i 3D-provkörningen):
 *     - 2-DOF dynamisk sidodynamik (v_y, girhastighet r) med Fiala/tanh-däckkraftskurvor per axel, däckens
 *       lastkänslighet vid sidolastöverföring, boggiskrubbmoment, äkta driftvinkel β och fungerande motstyrning
 *       (countersteer) vid bakvagnssladd. Vid krypfart (< 1,5 m/s) och backning blandas mjukt mot ren Ackermann.
 *     - 1-DOF 2:a ordningens krängningspendel (I_xx·φ̈ + c_φ·φ̇ + k_φ·φ = M·h_s·(a_y·cosφ + g·sinφ) + M_asym + M_imp)
 *       med P-delta-avstyvning, realtids 4/6-hjulslaster (vänster/höger per axel), hjullyft vid N_inre → 0 och
 *       dynamisk tippning vid undanmanöver-översläng (älgtest).
 *     - 1-DOF 2:a ordningens nigningsoscillator (I_yy·θ̈) med bromsdykning, accelerationssättning och guppimpuls.
 *     - 12-stegs automatlåda (I-Shift-modell) med utväxlingar, växlingspaus, motorvarvtal (RPM) och varvtalsberoende
 *       VEB+-motorbroms ur profilens `engineBrakeCurve`.
 *     - Realtids termisk färdbromsmodell (`brakeTemp_C`) med bromsfading över 320 °C (VEB+ värmer inte färdbromsarna).
 *     - Tvåvägskoppling från `cargoDynamics.ts`: glidande/tippande osäkrat gods förskjuter tyngdpunkten (Δx_G, Δy_G)
 *       och ger väggslagimpulser direkt in i krängning, nigning, hjullaster och tippgräns.
 *
 * Koordinater som i 3D-scenen: X bakåt (bilen står med fronten mot −X), Z åt vänster. Kursvinkeln h = 0 betyder
 * färd mot −X; framåtriktningen är (−cos h, sin h). Positionen avser den effektiva bakaxeln (girningscentrum).
 */
import { axleCorneringStiffness, CHASSIS_MODEL } from './inertia';
import { PNEUMATIC_MODEL, stepPneumatics } from './pneumatics';
import {
  evaluateEngineAtRpm,
  evaluateParasiticLosses,
  evaluateRetarderAtRpm,
  gearRatioInfo,
  gearShiftTiming,
  rotationalInertiaFactor,
  stepClutch,
  stepEngineThermalAndFuel,
  type FuelKind,
  type ResolvedPowertrainSpec,
} from './powertrain';
import { applyTractionAssist } from './tractionAssist';
import {
  computeBlowoutEffects,
  computeHydroplaningSpeed,
  computeSteeringFeelTorque,
  computeTyreDeflection,
  hydroplaningGripFactor,
  pacejkaLateralForce,
  stepTyreTemperature,
  TYRE_COMPLIANCE_MODEL,
  type BlowoutWheel,
} from './tyres';
import { G } from './units';

export const DRIVE_TEST = {
  /** Luftens densitet [kg/m³] */
  rho: 1.2,
  /** Luftmotståndskoefficient (UPPSKATTAD, skåpbil) */
  cd: 0.6,
  /** Drivlinans verkningsgrad (uppskattad, samma som longitudinal.ts) */
  eta: 0.9,
  /** Rullmotstånd (uppskattat) */
  crr: 0.007,
  /** Största hjulvinkel fram [rad] (ANTAGANDE ≈ 40°, styrgeometrin är okänd) */
  maxSteer: (40 * Math.PI) / 180,
  /** Hur fort ratten vrids [rad/s hjulvinkel] (tung servostyrning: ~41 °/s, ~0,24 s för 10° undanmanöver) */
  steerRate: 0.72,
  /** Högsta fart framåt [m/s] (90 km/h), backväxel R1 [m/s] (9 km/h), högback R2 [m/s] (~16,6 km/h) och krypväxel C1/RC1 [m/s] (~3,6 km/h) */
  vMax: 25,
  vReverse: 2.5,
  vReverseHigh: 4.6,
  vCrawlerMax: 1.0,
  /** Total utväxling per växel 1–12 (I-Shift 12-steg × bakaxel ~2,64, uppskattat typvärde) samt backväxlar R1/R2 och krypväxel C1/RC1 */
  gearRatios: [39.4, 31.0, 24.1, 18.9, 14.8, 11.7, 9.2, 7.2, 5.6, 4.4, 3.4, 2.64] as readonly number[],
  reverseRatios: [35.2, 12.8] as readonly number[],
  crawlerRatioFwd: 82.0,
  crawlerRatioRev: 85.0,
  /** Däckets relaxationslängd σ_α [m] för 315/70 R22.5 lastbilsdäck (bygger upp sidokraft över ~0,55 m rullsträcka) */
  tyreRelaxationLength_m: 0.55,
  /** Antagen drivhjulsradie [m] (315/70 R22,5 = 0,506 m) */
  wheelRadius_m: 0.506,
  /** Färdbromsens termiska kapacitet [J/K] (~180 kg skivor/trummor × 460 J/(kg·K), uppskattat) */
  brakeThermalCap_JPerK: 82_800,
  /** Omgivningstemperatur [°C] och fading-tröskel [°C] */
  ambientTemp_C: 20,
  brakeFadeStart_C: 320,
  brakeFadeMax_C: 650,
} as const;

export interface DriveChassisParams {
  /** Avstånd från A1 till TP (a) och från TP till bakre effektiva axel (b) [m] */
  a_m: number;
  b_m: number;
  /** Tröghetsmoment [kg·m²] från inertia.ts */
  izz_kgm2: number;
  ixx_kgm2: number;
  iyy_kgm2: number;
  /** Krängningshävarm h_s = z_G − z_r [m] och tyngdpunktshöjd z_G [m] */
  rollArm_m: number;
  cogHeight_m: number;
  /** Statisk sidoförskjutning y_G [m] (+ = vänster, − = höger) */
  cogY_m: number;
  /** Krängstyvhet k_φ [Nm/rad], främre andel (0–1) och krängningsdämpning c_φ [Nms/rad] */
  rollStiffness_NmPerRad: number;
  frontRollStiffnessShare: number;
  rollDamping_NmsPerRad: number;
  /** Spårvidder [m] */
  frontTrack_m: number;
  rearTrack_m: number;
  /** Dubbelmontage (styr däckens lastkänslighet) */
  frontTwin: boolean;
  driveTwin: boolean;
  tagTwin: boolean;
  /** Medstyrande bakaxel A3? */
  tagSteered: boolean;
  /** Boggiskrubb-viktarm Σ N_i·|x_i − x_piv| [kg·m] (0 vid medstyrande eller 1 bakaxel) */
  scrubArm_kgm: number;
  /** Motorbromskurva (rpm → kW) för varvtalsberoende VEB+ */
  engineBrakeCurve?: { rpm: number; kW: number }[] | null;
}

export interface DriveCarParams {
  mass_kg: number;
  power_kW: number;
  /** Statisk last på drivande axlar [kg] */
  driveLoad_kg: number;
  /** Drivaxellastens förändring per m/s² längsacceleration (ur fysikmotorn, positiv = ökar vid acc. framåt) [kg/(m/s²)] */
  driveLoadPerAx?: number;
  /** Statisk framaxellast [kg] (valfri – ger live dynamiskt axeltryck och understyrning när framaxeln avlastas vid gas) */
  frontLoad_kg?: number;
  /** Framaxellastens förändring per m/s² längsacceleration [kg/(m/s²)] (negativ = minskar vid acc. framåt, ökar vid broms) */
  frontLoadPerAx?: number;
  /** Statisk last på icke-drivna bakaxlar (t.ex. stödaxel A3 nere; 0 när A3 är upplyft) [kg] (valfri – aktiverar tvågruppers sidogrepp) */
  rearNonDrivenLoad_kg?: number;
  /** Lastförändring på icke-drivna bakaxlar per m/s² längsacceleration [kg/(m/s²)] */
  rearNonDrivenLoadPerAx?: number;
  /** Effektivt axelavstånd (framaxel – girningscentrum) [m] */
  wheelbase: number;
  /** Friktionstal däck–väg */
  mu: number;
  /** Frontarea [m²] (ur bredd × höjd) */
  frontArea: number;
  /** Tippgräns [m/s²], null = okänd (gäller båda riktningar om riktningsfälten utelämnas) */
  rolloverAy: number | null;
  /** Tippgräns i vänsterkurva (a_y > 0) respektive högerkurva (a_y < 0) [m/s²] */
  rolloverLeftAy?: number | null;
  rolloverRightAy?: number | null;
  /** Sidoacceleration då första hjulet lyfter [m/s²], null = okänd */
  wheelLiftAy: number | null;
  /** Godsets gräns i sidled respektive vid inbromsning [m/s²], null = allt säkrat */
  cargoAy: number | null;
  /** Godsets gräns när tröghetskraften verkar åt vänster (högerkurva, a_y < 0) respektive åt höger (vänsterkurva, a_y > 0) [m/s²] */
  cargoLeftAy?: number | null;
  cargoRightAy?: number | null;
  cargoAx: number | null;
  /** Hjälpbromsens effekt (t.ex. VEB+) [kW], null/saknas = okänd → ingen hjälpbroms */
  engineBrake_kW?: number | null;
  /** Full 4-DOF chassiparametrar (valfri – när den anges aktiveras dynamiska slipvinklar, krängningspendel, växellåda och bromsvärme) */
  chassis?: DriveChassisParams;
  /** Fysikalisk drivlinespecifikation från powertrain.ts (valfri – utelämnas i äldre grundtester för 100 % bakåtkompatibilitet) */
  powertrain?: ResolvedPowertrainSpec;
}

export interface DriveState {
  x: number;
  z: number;
  heading: number;
  /** Längsfart [m/s], negativ = backar */
  v: number;
  /** Hjulvinkel [rad], positiv = vänster */
  steer: number;
  /** 4-DOF-tillstånd (initieras automatiskt till 0 / grundvärden om utelämnade) */
  vy?: number;
  yawRate?: number;
  /** Föregående stegs verkliga sidoacceleration inkl. dv_y/dt [m/s²] och RSP-hysteresstatus */
  ay?: number;
  rspActive?: boolean;
  /** Dynamisk krängningsvinkel [rad] (>0 = lutar åt höger i vänsterkurva) */
  roll?: number;
  rollRate?: number;
  /** Dynamisk nigningsvinkel [rad] (>0 = nos dyker vid inbromsning) */
  pitch?: number;
  pitchRate?: number;
  /** Aktuell växel (1–12 framåt, −1 = R1 lågback, −2 = R2 högback) och motorvarvtal [rpm] */
  gear?: number;
  rpm?: number;
  shiftTimer?: number;
  /** Turboladdtrycksnivå 0…1 (spoolar upp under last med τ ≈ 0,32 s) */
  turboBoost?: number;
  /** Däckens effektiva (relaxerade) slipvinklar fram och bak [rad] */
  alphaFrontEff?: number;
  alphaRearEff?: number;
  /** Färdbromstemperatur [°C] */
  brakeTemp_C?: number;
  /** Slitbane-/stomtemperatur i däcken [°C] (standard 45 °C i optimalt fönster om utelämnad) */
  tyreTemp_C?: number;
  /** Tryckluftstankens tryck [bar], bromscylindertryck (0–1) och kompressortillstånd (används när `usePneumatics` är aktivt) */
  airPressure_bar?: number;
  brakeChamber?: number;
  compressorOn?: boolean;
  /** Fysikalisk drivlinas tillstånd: range-växling, kopplings- och motortermik samt ackumulerad förbrukning */
  isRangeShift?: boolean;
  clutchTemp_C?: number;
  coolantTemp_C?: number;
  oilTemp_C?: number;
  egt_C?: number;
  fanActive?: boolean;
  fuelUsed_l?: number;
  lngUsed_kg?: number;
  adBlueUsed_l?: number;
  distance_m?: number;
}

export type DriveMode = 'eco' | 'standard' | 'power';

export interface DriveInput {
  /** 0–1 */
  throttle: number;
  /** 0–1 */
  brake: number;
  /** −1 (höger) … 1 (vänster) */
  steer: number;
  /** Backväxel samt valbar högback (1 = R1 kryp/kaj ≤ 9 km/h, 2 = R2 gårdsback ≤ 16,6 km/h) */
  reverse: boolean;
  reverseGear?: 1 | 2;
  /** Hjälpbroms (motorbroms VEB+): boolean eller steglös spaknivå 0…1 (steg 1=0,35, 2=0,70, 3=1,0) */
  retarder?: boolean | number;
  /** Ackumulerad tyngdpunktsförflyttning från förskjutet osäkrat gods [m] (+x bakåt, +y vänster) */
  cogShiftX_m?: number;
  cogShiftY_m?: number;
  /** Impulser på karossen under detta steg från kolliderande gods eller vägbulor [N·m·s] */
  rollImpulse_Nms?: number;
  pitchImpulse_Nms?: number;
  /** Kontinuerliga yttre moment på karossen (t.ex. vätskeskvalp i IBC-tankar) [Nm] */
  rollTorque_Nm?: number;
  pitchTorque_Nm?: number;
  /** Elektroniska säkerhetssystem (ESC antisladd, RSP vältningsskydd, ASR antispinn); standard false om utelämnad */
  escEnabled?: boolean;
  /** Väglutning [%] (+ = uppförsbacke, − = nedförsbacke); standard 0 */
  gradePct?: number;
  /** Manuellt valt växelläge (1–12) i 4-DOF-växellådan; null/utelämnad = automatlåda */
  manualGear?: number | null;
  /** Yttre släpmassa som accelereras/bromsas i längsled tillsammans med dragbilen [kg] */
  externalMass_kg?: number;
  /** Yttre längskraft på dragkroken [N] (+ = skjuter framåt, − = bromsar/drar bakåt) */
  externalLongForce_N?: number;
  /** Yttre hållkraft vid stillastående i backe (t.ex. släpets EBS-broms + rullmotstånd) [N] */
  externalHoldForce_N?: number;
  /** Yttre sidokraft [N] (+vänster) och girmoment [Nm] (+vänster) från släpvagnens dragkrok eller sidvind */
  externalLatForce_N?: number;
  externalYawTorque_Nm?: number;
  /** Skenbar lateral släpmassa vid dragkroken [kg] och krokens avstånd bakom tyngdpunkten [m] (för exakt 2×2-massmatris utan fördröjningsoscillation) */
  externalLatMass_kg?: number;
  externalHitchArm_m?: number;
  /** Dynamisk vertikal kraft nedåt på dragkroken [N] (t.ex. nigningslast från inbromsande centralaxelsläp) */
  externalHitchVertForce_N?: number;
  /** Aktivera realistiskt 2-krets tryckluftsbromssystem (svälltid, luftförbrukning, kompressor och fjäderbroms < 4,5 bar) */
  usePneumatics?: boolean;
  /** Om släp är tillkopplat (ökar luftförbrukningen vid bromsansättning med 35 %) */
  hasTrailer?: boolean;
  /** Valfri asymmetrisk friktion för vänster resp. höger hjulspår (Split-μ, t.ex. iskant höger μ=0,1 / asfalt vänster μ=0,8) */
  muLeft?: number;
  muRight?: number;
  /** Mekanisk differentialspärr på drivaxeln (kopplas automatiskt ur över 30 km/h för att skydda drivlinan) */
  diffLock?: boolean;
  /** Stående vattendjup på vägbanan [mm] (gemensamt, eller separat under fram- och bakaxel för 3D-vattenpöl) */
  waterDepth_mm?: number;
  frontWaterDepth_mm?: number;
  rearWaterDepth_mm?: number;
  /** Däckens mönsterdjup [mm] (standard 10 mm; slitna däck 2 mm vattenplanar avsevärt tidigare) */
  treadDepth_mm?: number;
  /** Omgivningstemperatur för däcktermik [°C] (standard 20 °C) */
  ambientTemp_C?: number;
  /** Dynamisk vertikal kontaktkraftsfaktor från 2-DOF-fjädringsmodellen (suspension.ts) ∈ (0, 1] */
  frontGripScale?: number;
  rearGripScale?: number;
  /** Eventuellt punkterat hjul ('none' | 'FL' | 'FR' | 'RL' | 'RR') – skapar asymmetriskt drag, girmoment och grepptapp */
  blowout?: BlowoutWheel;
  /** I-Shift körläge ('eco' med I-Roll-frirullning, 'standard', 'power'); standard 'standard' */
  driveMode?: DriveMode;
  /** Ultra-låg krypväxel C1 / RC1 (max ~3,6 km/h) för millimeterprecision vid kaj & VBG-koppling */
  crawlerGear?: boolean;
  /** ECAS Boggipress / Traktionshjälp (≤ 30 km/h, flyttar upp till +30 % drivaxeltryck från A3 → A2) */
  tractionAssist?: boolean;
  /** Släpets krängkvot (rollRatio) från föregående steg för kopplad Trailer-RSP när ESC är på */
  externalRollThreat?: number;
}

export interface LiveAxleWheels {
  /** Vänster resp. höger hjulsidas dynamiska normalkraft [kg] (0 = hjulet har lyft från marken) */
  left_kg: number;
  right_kg: number;
}

export interface DriveOutput {
  /** Längsacceleration [m/s²] (positiv = ökar farten framåt) */
  ax: number;
  /** Sidoacceleration [m/s²] (positiv = vänsterkurva) */
  ay: number;
  /** Andel av tippgränsen (0–1+), null om okänd */
  rollRatio: number | null;
  /** Bilen glider (greppet räcker inte i kurvan) */
  skidding: boolean;
  /** Vilken axelgrupp som tappar sidogreppet först i kurvan ('understeer' = framaxeln plogar, 'oversteer' = bakvagnen kastar ut) */
  skidMode: 'none' | 'understeer' | 'oversteer';
  /** Drivhjulen spinner (effektkraften överstiger drivaxelns grepp) */
  wheelspin: boolean;
  wheelLift: boolean;
  tipped: boolean;
  /** Osäkrat gods glider i sidled ('left'/'right' = åt vilket håll) eller framåt */
  cargoSlide: 'left' | 'right' | 'forward' | null;
  /** Kurvradie [m] (Infinity rakt fram) */
  radius: number;
  /** Total utnyttjad andel av väglagets friktionscirkel (0 = stilla, 1 = vid gränsen μ·g) */
  gripUsage: number;
  /** true när hjälpbromsen (t.ex. VEB+) aktivt bromsar bilen */
  retarderActive: boolean;
  /** Sladd-/driftvinkel [rad] (>0 i vänsterkurva vid understyrning, <0 i vänsterkurva vid överstyrning) */
  slipRad: number;
  /** Verklig driftvinkel β = atan2(v_y, v_x) [rad] */
  betaRad: number;
  /** Dynamisk krängningsvinkel [rad] (>0 = lutar åt höger) och nigning [rad] (>0 = nos dyker) */
  rollRad: number;
  pitchRad: number;
  /** Dynamisk last på framaxeln [kg], null om frontLoad_kg saknas */
  dynFront_kg: number | null;
  /** Dynamisk last på drivaxeln [kg] */
  dynDrive_kg: number;
  /** Dynamisk last på icke-driven bakaxel (stödaxel) [kg], null om rearNonDrivenLoad_kg saknas */
  dynRearNonDriven_kg: number | null;
  /** Dynamiska vänster-/högerhjulslaster per axelgrupp [kg] (för 4/6-hjuls telemetri och hjullyft) */
  wheelLoads: {
    front: LiveAxleWheels;
    drive: LiveAxleWheels;
    tag: LiveAxleWheels | null;
  };
  /** Framaxelsidans sidoaccelerationsgräns i steget [m/s²] */
  frontLatLimit_mps2: number;
  /** Bakgruppens sidoaccelerationsgräns i steget [m/s²] */
  rearLatLimit_mps2: number;
  /** Aktuell växel (1–12 eller −1 för back) och motorvarvtal [rpm] */
  gear: number;
  rpm: number;
  /** Färdbromsens temperatur [°C] och kvarvarande bromsverkan (1,0 = kall, 0,55 = kraftig fading) */
  brakeTemp_C: number;
  brakeFade: number;
  /** Elektroniska säkerhetssystem: aktiva ingrepp i detta steg */
  absActive: boolean;
  asrActive: boolean;
  escActive: boolean;
  rspActive: boolean;
  /** Aktuell väglutning [%] */
  gradePct: number;
  /** Dragbilens giracceleration ṙ [rad/s²] (används bl.a. av släpvagnsmodellen) */
  yawAcc: number;
  /** Förrådstryck i tryckluftstankarna [bar], lågtrycksvarning (< 6 bar), fjäderbroms (< 4,5 bar) och kompressor */
  airPressure_bar: number;
  lowAirWarn: boolean;
  springBrakeActive: boolean;
  compressorOn: boolean;
  /** Mekanisk diffspärr aktiv i steget (kräver diffLock = true och |v| ≤ 30 km/h) */
  diffLockActive: boolean;
  /** Självcentrerande styrmoment i ratten [Nm] (avtar när framaxeln tappar greppet eller vattenplanar) */
  steeringFeel_Nm: number;
  /** Faktiskt friktionstal under vänster resp. höger hjulspår */
  muLeft: number;
  muRight: number;
  /** Däckens slitbane-/stomtemperatur [°C] och termisk greppfaktor */
  tyreTemp_C: number;
  /** Vattenplaningsstatus (hydrodynamisk vattenkil på fram- och/eller bakaxel) samt kritisk vattenplaningsfart [km/h] */
  hydroplaning: boolean;
  frontHydroplaning: boolean;
  rearHydroplaning: boolean;
  hydroplaningSpeed_kmh: number | null;
  /** Utnyttjat motorvridmoment [Nm], effekt [kW], turboladdtryck (0…1) och aktiv VEB+-nivå (0…1) i detta steg */
  engineTorque_Nm: number;
  enginePower_kW: number;
  turboBoost: number;
  retarderLevel: number;
  /** Eventuell aktiv däckpunktering och det asymmetriska girmoment den ger på chassit [Nm] */
  blowout: BlowoutWheel;
  blowoutYawTorque_Nm: number;
  /** ECAS Boggipress / traktionshjälp aktiv och faktiskt överförd vikt från A3 → A2 [kg] */
  tractionAssistActive: boolean;
  tractionTransfer_kg: number;
  /** I-Shift Eco I-Roll frirullning aktiv (kopplar ur drivlinan i svag medlut) */
  iRollActive: boolean;
  /** Krypväxel C1/RC1 aktiv */
  crawlerActive: boolean;
  /** Aktivt I-Shift körläge */
  driveMode: DriveMode;
  /** Detaljerad drivlinetelemetri (utväxling, split/range, koppling, motortermik & bränsleflöde) */
  gearboxRatio: number;
  rearAxleRatio: number;
  totalRatio: number;
  gearRange: 'low' | 'high' | 'crawler' | 'reverse';
  gearSplit: 'L' | 'H' | null;
  isRangeShift: boolean;
  rotationalInertiaFactor: number;
  clutchSlipRatio: number;
  clutchTemp_C: number;
  clutchOverheatWarn: boolean;
  coolantTemp_C: number;
  fanActive: boolean;
  oilTemp_C: number;
  oilPressure_bar: number;
  egt_C: number;
  engineLoadPct: number;
  wheelPower_kW: number;
  drivetrainLoss_kW: number;
  retarderPower_kW: number;
  fuelKind: FuelKind;
  fuelCutOff: boolean;
  fuelRate_lph: number;
  lngRate_kgph: number;
  adBlueRate_lph: number;
  fuelPer100km: number | null;
  bsfc_gPerKwh: number;
  instantThermalEff: number;
  fuelUsed_l: number;
  lngUsed_kg: number;
  adBlueUsed_l: number;
  distance_m: number;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const forwardVector = (h: number): [number, number] => [-Math.cos(h), Math.sin(h)];

/**
 * Varvtalsberoende motorvridmoment [Nm] och effekt [kW] för tung Euro VI-motor, härlett direkt ur
 * fordonets registrerade märkeffekt `ratedPower_kW` utan att fabricera separata vridmomentsdata:
 *  - Konstant maxvridmoment T_max = P_rated / ω(1 400 rpm) i det gröna bandet 950–1 400 rpm
 *    (t.ex. 345 kW → 2 353 Nm).
 *  - Laddtrycksuppbyggnad 600–950 rpm (58 % → 100 % av T_max).
 *  - Konstant märkeffekt P_rated i effektbandet 1 400–1 850 rpm.
 *  - Regulatoravtrappning över 1 850 rpm ned till 35 % av P_rated vid 2 250 rpm.
 */
export function engineTorqueAtRpm(
  ratedPower_kW: number,
  rpm: number,
): { torque_Nm: number; power_kW: number; maxTorque_Nm: number; inGreenBand: boolean } {
  if (!(ratedPower_kW > 0)) return { torque_Nm: 0, power_kW: 0, maxTorque_Nm: 0, inGreenBand: false };
  const r = clamp(rpm, 550, 2400);
  const omega = (r * 2 * Math.PI) / 60;
  const omegaKnee = (1400 * 2 * Math.PI) / 60;
  const maxTorque_Nm = (ratedPower_kW * 1000) / omegaKnee;
  let torque_Nm: number;
  if (r < 950) {
    const frac = 0.58 + 0.42 * clamp((r - 600) / 350, 0, 1);
    torque_Nm = maxTorque_Nm * frac;
  } else if (r <= 1400) {
    torque_Nm = maxTorque_Nm;
  } else if (r <= 1850) {
    torque_Nm = (ratedPower_kW * 1000) / omega;
  } else {
    const drop = clamp((r - 1850) / 400, 0, 1);
    const effPower_W = ratedPower_kW * 1000 * (1 - 0.65 * drop);
    torque_Nm = effPower_W / omega;
  }
  return {
    torque_Nm,
    power_kW: (torque_Nm * omega) / 1000,
    maxTorque_Nm,
    inGreenBand: r >= 950 && r <= 1450,
  };
}

/** Beräkna bromsfading-faktor (1,0 under 320 °C, linjärt ned till 0,55 vid 650 °C). */
export function brakeFadeFactor(temp_C: number): number {
  const { brakeFadeStart_C: lo, brakeFadeMax_C: hi } = DRIVE_TEST;
  if (temp_C <= lo) return 1;
  if (temp_C >= hi) return 0.55;
  return 1 - 0.45 * ((temp_C - lo) / (hi - lo));
}

/** Interpolera VEB+-effekt [kW] ur motorbromskurvan vid givet motorvarvtal. */
function retarderPowerAtRpm(base_kW: number | null | undefined, curve: { rpm: number; kW: number }[] | null | undefined, rpm: number): number {
  if (base_kW == null || base_kW <= 0) return 0;
  if (!curve || curve.length === 0) {
    // Typisk varvtalsskalning när bara märkeffekt finns: full effekt från 2 100 varv, svagare på låga varv
    return base_kW * clamp((rpm - 700) / 1400, 0.35, 1.05);
  }
  const sorted = [...curve].sort((a, b) => a.rpm - b.rpm);
  const lo = sorted[0]!;
  const hi = sorted[sorted.length - 1]!;
  if (rpm <= lo.rpm) {
    const f = clamp((rpm - 700) / Math.max(200, lo.rpm - 700), 0.35, 1);
    return lo.kW * f;
  }
  if (rpm >= hi.rpm) return hi.kW;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (rpm >= a.rpm && rpm <= b.rpm) {
      const t = (rpm - a.rpm) / Math.max(1, b.rpm - a.rpm);
      return a.kW * (1 - t) + b.kW * t;
    }
  }
  return base_kW;
}

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * Uppdatera 12-stegs växellåda (I-Shift-modell med last-/lutningsadaptivt växelhopp Skip-Shift,
 * 3-stegs VEB+ Brake Program samt två backväxlar R1/R2).
 */
function stepGearbox(
  prevGear: number,
  prevShiftTimer: number,
  prevIsRangeShift: boolean,
  v: number,
  throttle: number,
  retarderLevel: number,
  reverse: boolean,
  dt: number,
  manualGear?: number | null,
  mLong = 24_000,
  ratedPower_kW = 330,
  gradeRad = 0,
  reverseGear: 1 | 2 = 1,
  driveMode: DriveMode = 'standard',
  crawlerGear = false,
  pt?: ResolvedPowertrainSpec,
): { gear: number; rpm: number; shiftTimer: number; isRangeShift: boolean; torqueCut: number } {
  const spd = Math.abs(v);
  const wheelRadius = pt ? pt.rollingRadius_m : DRIVE_TEST.wheelRadius_m;
  const idleRpm = pt ? pt.idle_rpm : 650;
  const maxRpmCap = pt ? Math.min(2500, pt.redline_rpm + 150) : 2450;
  if (crawlerGear) {
    const wheelRpmC = (spd / (2 * Math.PI * wheelRadius)) * 60;
    const ratio = pt
      ? reverse
        ? pt.crawlerRevTotalRatio
        : pt.crawlerFwdTotalRatio
      : reverse
        ? DRIVE_TEST.crawlerRatioRev
        : DRIVE_TEST.crawlerRatioFwd;
    const rpm = clamp(Math.max(idleRpm, wheelRpmC * ratio) + throttle * 190, idleRpm, 2050);
    return { gear: reverse ? -3 : 0, rpm, shiftTimer: 0, isRangeShift: false, torqueCut: 1 };
  }
  if (reverse) {
    const revIdx = reverseGear === 2 || manualGear === -2 ? 1 : 0;
    const revGear = revIdx === 1 ? -2 : -1;
    const wheelRpmRev = (spd / (2 * Math.PI * wheelRadius)) * 60;
    const revRatio = pt ? pt.reverseTotalRatios[revIdx]! : DRIVE_TEST.reverseRatios[revIdx]!;
    const rpm = clamp(Math.max(idleRpm, wheelRpmRev * revRatio) + (spd < 1.0 ? throttle * 220 : throttle * 95), idleRpm, 2150);
    return { gear: revGear, rpm, shiftTimer: 0, isRangeShift: false, torqueCut: 1 };
  }
  const ratios = pt ? pt.totalRatios : DRIVE_TEST.gearRatios;
  const optStartGear =
    mLong <= 19_500 && gradeRad <= 0.012 ? 3 : mLong <= 29_000 && gradeRad <= 0.022 ? 2 : 1;
  let gear = clamp(Math.round(prevGear >= 1 ? prevGear : 1), 1, ratios.length);
  if (manualGear == null && spd < 0.45 && prevGear <= 1 && throttle > 0.12) {
    gear = optStartGear;
  }
  let shiftTimer = Math.max(0, prevShiftTimer - dt);
  let isRangeShift = shiftTimer > 0 ? prevIsRangeShift : false;
  const wheelRpm = (spd / (2 * Math.PI * wheelRadius)) * 60;
  const retarderOn = retarderLevel >= 0.25;

  if (manualGear != null && manualGear >= 1) {
    let want = clamp(Math.round(manualGear), 1, ratios.length);
    // Övervarvningsskydd: låt inte motorn spränga 2 450 rpm i låg växel i hög fart
    while (want < ratios.length && wheelRpm * ratios[want - 1]! > maxRpmCap) want++;
    if (want !== gear) {
      if (pt) {
        const timing = gearShiftTiming(gear, want);
        shiftTimer = timing.duration_s;
        isRangeShift = timing.isRangeShift;
      } else {
        shiftTimer = 0.14;
        isRangeShift = (gear <= 6 && want >= 7) || (gear >= 7 && want <= 6);
      }
      gear = want;
    }
    const rpm = clamp(Math.max(idleRpm, wheelRpm * ratios[gear - 1]!) + (spd < 1.2 ? throttle * 260 : 0), idleRpm, maxRpmCap);
    const torqueCut = shiftTimer > 0 && !retarderOn ? (isRangeShift ? 0.12 : 0.25) : 1;
    return { gear, rpm, shiftTimer, isRangeShift, torqueCut };
  }

  let rpm = Math.max(idleRpm, wheelRpm * ratios[gear - 1]!);

  if (shiftTimer <= 0) {
    if (retarderLevel >= 0.55 && spd > 2) {
      // I-Shift Brake Program (VEB+ steg 2–3): växlar ned för högt motorvarvtal (~2 100–2 300 rpm) för full VEB+-effekt
      if (gear > 1 && wheelRpm * ratios[gear - 2]! <= 2320 && rpm < 1850) {
        const nextGear = gear - 1;
        if (pt) {
          const timing = gearShiftTiming(gear, nextGear);
          shiftTimer = timing.duration_s;
          isRangeShift = timing.isRangeShift;
        } else {
          shiftTimer = 0.16;
          isRangeShift = gear === 7;
        }
        gear = nextGear;
      } else if (gear < ratios.length && rpm > 2380) {
        const nextGear = gear + 1;
        if (pt) {
          const timing = gearShiftTiming(gear, nextGear);
          shiftTimer = timing.duration_s;
          isRangeShift = timing.isRangeShift;
        } else {
          shiftTimer = 0.14;
          isRangeShift = gear === 6;
        }
        gear = nextGear;
      }
    } else if (!retarderOn) {
      const upRpm =
        driveMode === 'eco'
          ? throttle > 0.5
            ? 1480
            : 1220
          : driveMode === 'power'
            ? throttle > 0.5
              ? 1900
              : 1550
            : throttle > 0.5
              ? 1700
              : 1360;
      const downRpm =
        driveMode === 'eco'
          ? throttle > 0.5
            ? 950
            : 840
          : driveMode === 'power'
            ? throttle > 0.5
              ? 1200
              : 1020
            : throttle > 0.5
              ? 1020
              : 880;
      if (gear < ratios.length && rpm > upRpm) {
        // Last- och lutningsadaptivt växelhopp (Skip-Shift): hoppa 2 växlar vid lätt last när momentreserven räcker!
        let step = 1;
        if (gear + 2 <= ratios.length && gradeRad <= 0.035) {
          const rpmSkip = wheelRpm * ratios[gear + 1]!;
          const engSkip = pt
            ? evaluateEngineAtRpm(pt, Math.max(980, rpmSkip))
            : engineTorqueAtRpm(ratedPower_kW, Math.max(980, rpmSkip));
          const etaSkip = pt ? gearRatioInfo(pt, gear + 2).efficiency : DRIVE_TEST.eta;
          const fWheelSkip = (engSkip.torque_Nm * etaSkip * ratios[gear + 1]!) / wheelRadius;
          const fLoad = Math.max(
            500,
            mLong * G * (Math.sin(gradeRad) + DRIVE_TEST.crr * Math.cos(gradeRad)) +
              0.5 * DRIVE_TEST.rho * DRIVE_TEST.cd * 9.5 * spd * spd,
          );
          if (rpmSkip >= 1000 && fWheelSkip >= fLoad * 1.42) {
            step = 2;
          }
        }
        const nextGear = gear + step;
        if (pt) {
          const timing = gearShiftTiming(gear, nextGear);
          shiftTimer = timing.duration_s;
          isRangeShift = timing.isRangeShift;
        } else {
          shiftTimer = step > 1 ? 0.22 : 0.2;
          isRangeShift = gear <= 6 && nextGear >= 7;
        }
        gear = nextGear;
      } else if (
        gear > 1 &&
        !(throttle > 0.1 && spd < 2.6 && gear <= optStartGear) &&
        (spd < 0.8 || (rpm < downRpm && wheelRpm * ratios[gear - 2]! < 1680))
      ) {
        const nextGear = spd < 0.8 ? (throttle > 0.12 ? optStartGear : 1) : gear - 1;
        if (spd < 0.8) {
          shiftTimer = 0;
          isRangeShift = false;
        } else if (pt) {
          const timing = gearShiftTiming(gear, nextGear);
          shiftTimer = timing.duration_s;
          isRangeShift = timing.isRangeShift;
        } else {
          shiftTimer = 0.18;
          isRangeShift = gear >= 7 && nextGear <= 6;
        }
        gear = nextGear;
      }
    }
  }
  rpm = clamp(Math.max(idleRpm, wheelRpm * ratios[gear - 1]!) + (spd < 1.2 ? throttle * 260 : 0), idleRpm, maxRpmCap);
  const torqueCut = shiftTimer > 0 && !retarderOn ? (isRangeShift ? 0.12 : 0.2) : 1;
  return { gear, rpm, shiftTimer, isRangeShift, torqueCut };
}

/** Skala axelns sidogrepp med hänsyn till däckens lastkänslighet vid ojämn hjullast vänster/höger. */
function loadTransferGripFactor(left_kg: number, right_kg: number): number {
  const sum = left_kg + right_kg;
  if (sum <= 1e-6) return 0;
  const asym = Math.abs(right_kg - left_kg) / sum; // 0 = helt jämnt, 1 = ett hjul har lyft (100 % på ytterhjulet)
  return Math.max(0.76, 1 - 0.18 * asym * asym);
}

export function stepDrive(s: DriveState, inp: DriveInput, p: DriveCarParams, dt: number): { state: DriveState; out: DriveOutput } {
  const q = DRIVE_TEST;
  const m = p.mass_kg;
  const ch = p.chassis;

  // Ratt: hjulvinkeln följer spelaren med begränsad hastighet
  const target = clamp(inp.steer, -1, 1) * q.maxSteer;
  const steer = s.steer + clamp(target - s.steer, -q.steerRate * dt, q.steerRate * dt);

  const v = s.v;
  const speed = Math.abs(v);
  const dir = inp.reverse ? -1 : 1;
  const gradePct = inp.gradePct ?? 0;
  const gradeRad = gradePct !== 0 ? Math.atan(gradePct / 100) : 0;
  const cosG = Math.cos(gradeRad);
  const sinG = Math.sin(gradeRad);
  const gradeF = m * G * sinG; // > 0 uppför (bromsar framåtrörelse), < 0 nedför (driver på framåt)
  let throttleIn = clamp(inp.throttle, 0, 1);
  let brakeIn = clamp(inp.brake, 0, 1);
  const retarderLevel = typeof inp.retarder === 'number' ? clamp(inp.retarder, 0, 1) : inp.retarder ? 1 : 0;
  const mLong = m + Math.max(0, inp.externalMass_kg ?? 0);

  // Växellåda + termisk broms (aktiv i 4-DOF-läget; utan `chassis` behålls exakt enkel modell)
  const pt = p.powertrain;
  const ambientTemp = inp.ambientTemp_C ?? q.ambientTemp_C;
  const driveMode: DriveMode = inp.driveMode ?? 'standard';
  const crawlerActive = Boolean(inp.crawlerGear);
  const prevTemp = s.brakeTemp_C ?? 40;
  const fade = ch ? brakeFadeFactor(prevTemp) : 1;
  const gb = ch
    ? stepGearbox(
        s.gear ?? 1,
        s.shiftTimer ?? 0,
        s.isRangeShift ?? false,
        v,
        throttleIn,
        retarderLevel,
        inp.reverse,
        dt,
        inp.manualGear,
        mLong,
        pt ? pt.power_kW : p.power_kW,
        gradeRad,
        inp.reverseGear ?? 1,
        driveMode,
        crawlerActive,
        pt,
      )
    : {
        gear: crawlerActive ? (inp.reverse ? -3 : 0) : inp.reverse ? (inp.reverseGear === 2 ? -2 : -1) : 1,
        rpm: (pt ? pt.idle_rpm : 650) + Math.min(1, speed / 25) * 1100,
        shiftTimer: 0,
        isRangeShift: false,
        torqueCut: 1,
      };
  // I-Shift Eco I-Roll: kopplar ur drivlinan till tomgångsfrirullning i lätt medlut utan gas/broms
  const iRollActive =
    driveMode === 'eco' &&
    !inp.reverse &&
    !crawlerActive &&
    throttleIn < 0.02 &&
    brakeIn < 0.02 &&
    retarderLevel < 0.05 &&
    v > 8.0 &&
    gradePct <= -0.3 &&
    gradePct >= -3.0;
  if (iRollActive) {
    gb.rpm = pt ? pt.idle_rpm : 650;
  }

  // Eventuell tyngdpunktsförskjutning från glidande/skvalpande gods + backlutningens statiska lastförflyttning
  const cogShiftX = inp.cogShiftX_m ?? 0;
  const cogShiftY = inp.cogShiftY_m ?? 0;
  const gradeAxEquiv = G * sinG;
  const shiftDeltaFront = ch ? (-m * cogShiftX) / Math.max(1, p.wheelbase) : 0;
  const baseFront =
    p.frontLoad_kg !== undefined
      ? Math.max(0, p.frontLoad_kg * cosG + shiftDeltaFront + (p.frontLoadPerAx ?? 0) * gradeAxEquiv)
      : undefined;
  const rearTotal0 = p.driveLoad_kg + (p.rearNonDrivenLoad_kg ?? 0);
  const driveShareOfRear = rearTotal0 > 1e-6 ? p.driveLoad_kg / rearTotal0 : 1;
  const baseDrive0 = Math.max(0, p.driveLoad_kg * cosG - shiftDeltaFront * driveShareOfRear + (p.driveLoadPerAx ?? 0) * gradeAxEquiv);
  const baseTag0 =
    p.rearNonDrivenLoad_kg !== undefined
      ? Math.max(0, p.rearNonDrivenLoad_kg * cosG - shiftDeltaFront * (1 - driveShareOfRear) + (p.rearNonDrivenLoadPerAx ?? 0) * gradeAxEquiv)
      : undefined;
  // ECAS Boggipress / Traktionshjälp (EU nr 1230/2012, ≤ 30 km/h): flyttar vikt från stödaxel A3 till drivaxel A2
  const taRes =
    baseTag0 !== undefined && baseTag0 > 0
      ? applyTractionAssist(baseDrive0, baseTag0, speed * 3.6, Boolean(inp.tractionAssist))
      : { driveLoad_kg: baseDrive0, tagLoad_kg: baseTag0 ?? 0, transfer_kg: 0, activeNow: false, fadeFactor: 0 };
  const baseDrive = taRes.driveLoad_kg;
  const baseTag = baseTag0 !== undefined ? taRes.tagLoad_kg : undefined;
  const tractionAssistActive = taRes.activeNow;
  const tractionTransfer_kg = taRes.transfer_kg;

  // Vattenplaning (Horne / NASA TN D-2056) per axelgrupp + däcktermik + vertikal fjädringsgreppfaktor (ISO 8608 / vägbulor)
  const frontWater_mm = Math.max(0, inp.frontWaterDepth_mm ?? inp.waterDepth_mm ?? 0);
  const rearWater_mm = Math.max(0, inp.rearWaterDepth_mm ?? inp.waterDepth_mm ?? 0);
  const meanWater_mm = 0.5 * (frontWater_mm + rearWater_mm);
  const tread_mm = inp.treadDepth_mm ?? 10;
  let frontWaterGrip = 1;
  let rearWaterGrip = 1;
  let frontTrailScale = 1;
  let frontHydroplaning = false;
  let rearHydroplaning = false;
  let hydroplaningSpeed_kmh: number | null = null;
  if (ch && (frontWater_mm > 0 || rearWater_mm > 0)) {
    const fLoadEst = baseFront ?? m * (ch.b_m / Math.max(1, p.wheelbase));
    const fDefl = computeTyreDeflection(fLoadEst / 2, 0.5, ch.frontTwin);
    const fVp = computeHydroplaningSpeed(fDefl.meanPressure_kPa, tread_mm, frontWater_mm);
    const fHydro = hydroplaningGripFactor(v, fVp?.criticalSpeed_kmh ?? null, frontWater_mm);
    frontWaterGrip = fHydro.gripScale;
    frontTrailScale = fHydro.trailScale;
    frontHydroplaning = fHydro.hydroplaning;

    const dDefl = computeTyreDeflection(baseDrive / 2, pt ? pt.freeTyreRadius_m : q.wheelRadius_m, ch.driveTwin);
    const dVp = computeHydroplaningSpeed(dDefl.meanPressure_kPa, tread_mm, rearWater_mm);
    let rVpKmh = dVp?.criticalSpeed_kmh ?? null;
    if (baseTag !== undefined && baseTag > 50) {
      const tDefl = computeTyreDeflection(baseTag / 2, 0.5, ch.tagTwin);
      const tVp = computeHydroplaningSpeed(tDefl.meanPressure_kPa, tread_mm, rearWater_mm);
      if (tVp && (rVpKmh === null || tVp.criticalSpeed_kmh < rVpKmh)) rVpKmh = tVp.criticalSpeed_kmh;
    }
    const rHydro = hydroplaningGripFactor(v, rVpKmh, rearWater_mm);
    rearWaterGrip = rHydro.gripScale;
    rearHydroplaning = rHydro.hydroplaning;
    const cands = [fVp?.criticalSpeed_kmh, rVpKmh].filter((x): x is number => x != null);
    hydroplaningSpeed_kmh = cands.length > 0 ? Math.min(...cands) : null;
  }
  const hydroplaning = frontHydroplaning || rearHydroplaning;

  // Däcktermik: standard 45 °C (mitt i optimala arbetsfönstret → faktor 1,00) så tester utan explicit temp är oförändrade
  const prevTyreTemp = s.tyreTemp_C ?? 45;
  const tyreTherm0 =
    ch && s.tyreTemp_C !== undefined
      ? stepTyreTemperature(prevTyreTemp, 0, m, 0, meanWater_mm, inp.ambientTemp_C ?? q.ambientTemp_C, 0)
      : { temp_C: prevTyreTemp, thermalGripFactor: 1 };
  const frontSuspScale = clamp(inp.frontGripScale ?? 1, 0.55, 1);
  const rearSuspScale = clamp(inp.rearGripScale ?? 1, 0.55, 1);
  const frontExtraScale = frontWaterGrip * frontSuspScale * tyreTherm0.thermalGripFactor;
  const rearExtraScale = rearWaterGrip * rearSuspScale * tyreTherm0.thermalGripFactor;
  const overallGripScale = 0.35 * frontExtraScale + 0.65 * rearExtraScale;

  const muLeft = Math.max(0.02, (inp.muLeft ?? p.mu) * overallGripScale);
  const muRight = Math.max(0.02, (inp.muRight ?? p.mu) * overallGripScale);
  const muMean = 0.5 * (muLeft + muRight);
  const muHigh = Math.max(muLeft, muRight);
  const isSplitMu = Math.abs(muLeft - muRight) > 1e-4;
  const diffLockActive = Boolean(inp.diffLock) && speed <= TYRE_COMPLIANCE_MODEL.diffLockMaxSpeed_ms;
  const blowoutWheel: BlowoutWheel = inp.blowout ?? 'none';
  const blowoutStaticDrag =
    blowoutWheel !== 'none'
      ? computeBlowoutEffects(
          blowoutWheel,
          blowoutWheel === 'FL' || blowoutWheel === 'FR' ? (baseFront ?? m * 0.33) * 0.5 : baseDrive * 0.5,
          blowoutWheel === 'FL' || blowoutWheel === 'FR' ? (ch?.frontTrack_m ?? 2.02) : (ch?.rearTrack_m ?? 1.84),
          blowoutWheel === 'FL' || blowoutWheel === 'FR' ? (ch?.frontTwin ?? false) : (ch?.driveTwin ?? true),
          v,
        ).dragForce_N
      : 0;
  const resistBase = q.crr * m * G * cosG + 0.5 * q.rho * q.cd * p.frontArea * v * v + blowoutStaticDrag;
  const resist = iRollActive ? resistBase * 0.88 : resistBase;
  const lim = muMean * G * cosG;

  // Ingående sidoacceleration för driv- och bromsfriktionscirkeln (använder verklig föregående a_y inkl. dv_y/dt i 4-DOF)
  const yawKin = (vel: number) => (Math.abs(steer) > 1e-6 ? (vel * Math.tan(steer)) / p.wheelbase : 0);
  let skidding = false;
  let ay0 = ch && speed >= 1.5 ? (s.ay ?? v * (s.yawRate ?? yawKin(v))) : v * yawKin(v);
  const ayForRsp = ay0;
  if (Math.abs(ay0) > lim && speed > 0.1) {
    ay0 = Math.sign(ay0) * lim;
    skidding = true;
  }

  // RSP (Roll Stability Program – vältningsskydd): prediktiv detektering på verklig a_y (inkl. dv_y/dt),
  // krängning + krängningshastighet samt ev. släp-RSP-signal, med hysteres både i vältningskvot och hastighet (till vid v > 4,0 m/s, hålls kvar ned till v > 1,2 m/s).
  let rspActive = false;
  let rspIntensity = 0;
  let rspAyCap = Infinity;
  if (ch && inp.escEnabled && (v > 4.0 || (Boolean(s.rspActive) && v > 1.2))) {
    const estRoll = s.roll ?? 0;
    const estRollRate = s.rollRate ?? 0;
    const estSusp = ch.rollStiffness_NmPerRad * estRoll;
    const estUnsprung = m * ayForRsp * Math.max(0, ch.cogHeight_m - ch.rollArm_m);
    const estRestore =
      ((baseFront ?? m * 0.32) * ch.frontTrack_m + baseDrive * ch.rearTrack_m + (baseTag ?? 0) * ch.frontTrack_m) * (G / 2);
    const estRatio = estRestore > 1 ? Math.abs(estSusp + estUnsprung) / estRestore : 0;
    const extLim = p.rolloverAy ?? null;
    const estTipAy = Math.min(extLim ?? Infinity, estRestore / Math.max(1, m * ch.cogHeight_m));
    const safeAy = 0.68 * estTipAy;
    const ayRatio = Math.abs(ayForRsp) / Math.max(1, estTipAy);
    const trThreat = Math.max(0, inp.externalRollThreat ?? 0);
    const predRatio = Math.max(estRatio + 0.20 * Math.abs(estRollRate), ayRatio + 0.12 * Math.abs(estRollRate), trThreat * 0.92);
    const keepActive =
      Boolean(s.rspActive) &&
      !(predRatio < 0.48 && Math.abs(estRoll) < 0.060 && ayRatio < 0.48 && trThreat < 0.52);
    if (keepActive || (v > 4.0 && (predRatio >= 0.68 || Math.abs(estRoll) >= 0.095 || trThreat >= 0.72))) {
      rspActive = true;
      rspAyCap = safeAy;
      const spdRamp = smoothstep(1.2, 2.2, v);
      rspIntensity = clamp((Math.max(predRatio, Math.abs(estRoll) / 0.13) - 0.56) / 0.32, 0.20, 1) * spdRamp;
      throttleIn = 0;
      const rspBrake = clamp(0.28 + 0.62 * rspIntensity, 0.28, 0.90) * spdRamp;
      brakeIn = Math.max(brakeIn, rspBrake);
    }
  }

  // Pneumatiskt 2-kretssystem (svälltid, luftförbrukning vid bromspumpning, kompressorladdning och fjäderbroms < 4,5 bar)
  let airPressure_bar: number = s.airPressure_bar ?? PNEUMATIC_MODEL.nominalPressure_bar;
  let brakeChamber = s.brakeChamber ?? 0;
  let compressorOn = s.compressorOn ?? false;
  let lowAirWarn = false;
  let springBrakeActive = false;
  if (ch && inp.usePneumatics) {
    const pneu = stepPneumatics(
      { tankPressure_bar: airPressure_bar, chamberDemand: brakeChamber, compressorOn },
      brakeIn,
      gb.rpm,
      !!inp.hasTrailer,
      dt,
    );
    airPressure_bar = pneu.state.tankPressure_bar;
    brakeChamber = pneu.state.chamberDemand;
    compressorOn = pneu.state.compressorOn;
    lowAirWarn = pneu.lowPressureWarn;
    springBrakeActive = pneu.springBrakeActive;
    brakeIn = pneu.effectiveBrake;
    if (springBrakeActive) throttleIn = 0;
  }
  const airCap = ch && inp.usePneumatics ? clamp(airPressure_bar / 6.5, 0.15, 1) : 1;

  // Friktionscirkel för färdbroms + termisk fading + eventuell Split-μ (vänster vs höger hjulspår)
  const latFactor = lim > 1e-9 ? Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(ay0) / lim) ** 2)) : 0;
  const availBrakeL_N = 0.5 * m * muLeft * G * cosG * latFactor;
  const availBrakeR_N = 0.5 * m * muRight * G * cosG * latFactor;
  const availBrakeA = (availBrakeL_N + availBrakeR_N) / Math.max(1, m);
  const pedalDemandPerSide_N = 0.5 * brakeIn * fade * (isSplitMu ? muHigh : muMean) * G * cosG * m;
  let brkLeft_N = Math.min(pedalDemandPerSide_N, availBrakeL_N);
  let brkRight_N = Math.min(pedalDemandPerSide_N, availBrakeR_N);
  // EBS GMA / MIR (Giermomentabschwächung + Select-Low bak): begränsar bromskraftsöverskottet på högfriktionssidan när ESC/EBS är på
  if (isSplitMu && ch && inp.escEnabled) {
    if (brkLeft_N > brkRight_N) brkLeft_N = brkRight_N + 0.35 * (brkLeft_N - brkRight_N);
    else brkRight_N = brkLeft_N + 0.35 * (brkRight_N - brkLeft_N);
  }
  const brakeF = isSplitMu ? brkLeft_N + brkRight_N : brakeIn * fade * lim * m;
  const minSideCap_N = Math.min(availBrakeL_N, availBrakeR_N);
  const absActive =
    brakeIn > 0.05 &&
    speed > 0.5 &&
    (isSplitMu ? pedalDemandPerSide_N >= minSideCap_N - 0.025 * m * G : brakeIn * fade * lim >= availBrakeA - 0.05);
  if (brakeIn > 0 && speed > 0.1 && !isSplitMu && brakeIn * fade * lim > availBrakeA + 1e-6) skidding = true;

  // Friktionscirkel på drivaxeln (inklusive öppen differential vs ASR-bromsdiff vs mekanisk diffspärr på Split-μ!)
  const latRatio = lim > 1e-9 ? Math.min(1, Math.abs(ay0) / lim) : 0;
  const latScale = Math.sqrt(Math.max(0, 1 - latRatio * latRatio));
  const muEffL = muLeft * latScale;
  const muEffR = muRight * latScale;
  const muEffDrive = isSplitMu
    ? (() => {
        const lo = Math.min(muEffL, muEffR);
        const hi = Math.max(muEffL, muEffR);
        if (diffLockActive) return 0.5 * (muEffL + muEffR);
        if (ch && inp.escEnabled) {
          return Math.min(0.5 * (hi + lo), lo + 0.5 * TYRE_COMPLIANCE_MODEL.asrSplitMuTransferFactor * (hi - lo));
        }
        return lo; // Öppen differential: det spinnande hjulet på is begränsar båda sidor till 2 · min(F_L, F_R)!
      })()
    : muMean * latScale;
  const kDrive = p.driveLoadPerAx ?? 0;
  const tractionLong = muEffDrive * baseDrive * G;
  const cAcc = (muEffDrive * kDrive * G) / mLong;
  const tractionDrive = dir === 1 ? (cAcc < 0.9 ? Math.max(0, (tractionLong - cAcc * (resist + Math.max(0, gradeF))) / (1 - cAcc)) : tractionLong) : tractionLong;
  const cBrk = (muEffDrive * kDrive * G) / mLong;
  const tractionRetarder = Math.abs(1 + cBrk) > 1e-6 ? Math.max(0, (tractionLong - cBrk * (resist + brakeF)) / (1 + cBrk)) : tractionLong;

  // Turboladdtrycksdynamik (τ_spool ≈ 0,32 s under last, snabb avlastning τ ≈ 0,18 s vid gassläpp)
  const prevBoost = s.turboBoost ?? (speed > 3.0 && throttleIn > 0.5 ? 1.0 : 0.25);
  const boostTarget =
    throttleIn > 0.05 && gb.torqueCut > 0.5
      ? clamp(throttleIn * (0.45 + 0.55 * clamp((gb.rpm - 650) / 550, 0, 1)), 0, 1)
      : 0.05;
  const tauBoost = boostTarget > prevBoost ? 0.32 : 0.18;
  const turboBoost = ch ? clamp(prevBoost + ((boostTarget - prevBoost) / tauBoost) * Math.min(dt, 0.32), 0, 1) : 1;
  const boostTorqueScale = ch ? 0.76 + 0.24 * turboBoost : 1;

  // Motorns dragkraft ur varvtalsberoende momentkurva + koppling + roterande tröghet + turboladdtryck + ASR
  const effPower_kW = pt ? pt.power_kW : p.power_kW;
  const wheelRadius = pt ? pt.rollingRadius_m : q.wheelRadius_m;
  const rawPowerForce = (q.eta * effPower_kW * 1000) / Math.max(speed, 1);
  const gInfo = pt
    ? gearRatioInfo(pt, gb.gear)
    : (() => {
        const totR =
          gb.gear === 0
            ? q.crawlerRatioFwd
            : gb.gear === -3
              ? q.crawlerRatioRev
              : gb.gear > 0
                ? q.gearRatios[Math.max(0, gb.gear - 1)]!
                : q.reverseRatios[gb.gear === -2 ? 1 : 0]!;
        const rearR = 2.64;
        return {
          gearboxRatio: totR / rearR,
          totalRatio: totR,
          efficiency: q.eta,
          range: (gb.gear === 0 ? 'crawler' : gb.gear < 0 ? 'reverse' : gb.gear <= 6 ? 'low' : 'high') as 'low' | 'high' | 'crawler' | 'reverse',
          split: (gb.gear >= 1 ? (gb.gear % 2 === 1 ? 'L' : 'H') : null) as 'L' | 'H' | null,
          label: `${gb.gear}`,
        };
      })();
  const gearRatio = gInfo.totalRatio;
  // Kopplingen modulerar varvtalet upp mot ~1 050 rpm så länge ingående axel ligger under 780 rpm (låser direkt i låg fart på C1!)
  const launchRpm = pt ? Math.max(1050, pt.peakTorqueLow_rpm) : 1050;
  const inputShaftRpmNow = (speed / (2 * Math.PI * wheelRadius)) * 60 * gearRatio;
  const clutchModBlend = pt ? clamp((780 - inputShaftRpmNow) / 220, 0, 1) : speed < 2.2 ? 1 : 0;
  const effEngRpm =
    throttleIn > 0.05 && clutchModBlend > 0
      ? gb.rpm + Math.max(0, launchRpm - gb.rpm) * clutchModBlend
      : gb.rpm;
  const eng = pt ? evaluateEngineAtRpm(pt, effEngRpm) : engineTorqueAtRpm(p.power_kW, effEngRpm);
  const prevFanActive = s.fanActive ?? false;
  const parasitics = pt
    ? evaluateParasiticLosses(pt, gb.rpm, compressorOn, prevFanActive)
    : { aux_kW: 0, compressor_kW: 0, fan_kW: 0, friction_kW: 0 };
  const auxTorque_Nm = pt ? (parasitics.aux_kW * 1000) / Math.max(50, (effEngRpm * 2 * Math.PI) / 60) : 0;
  const netAvailTorque_Nm = Math.max(0, eng.torque_Nm * boostTorqueScale - auxTorque_Nm);

  // Torrlamellkoppling med slirningsvärme och överhettningsskydd (aktiv när `powertrain` anges)
  const prevClutchTemp = s.clutchTemp_C ?? Math.max(40, ambientTemp);
  const clutchRes = pt
    ? stepClutch(
        prevClutchTemp,
        effEngRpm,
        v,
        gearRatio,
        wheelRadius,
        netAvailTorque_Nm * throttleIn * gb.torqueCut,
        throttleIn,
        iRollActive,
        ambientTemp,
        dt,
      )
    : {
        clutchTemp_C: prevClutchTemp,
        clutchSlipRatio: speed < 1.5 && throttleIn > 0.05 ? clamp(1 - speed / 1.5, 0, 1) : 0,
        slipPower_kW: 0,
        inputShaftRpm: gb.rpm,
        clutchOverheatWarn: false,
        torqueLimitScale: 1,
      };

  const wheelTorqueForce = pt
    ? (netAvailTorque_Nm * clutchRes.torqueLimitScale * gInfo.efficiency * gearRatio) / wheelRadius
    : (eng.torque_Nm * boostTorqueScale * q.eta * gearRatio) / q.wheelRadius_m;
  const powerForce = ch
    ? (pt ? wheelTorqueForce : Math.min(rawPowerForce * 1.08, wheelTorqueForce)) * gb.torqueCut
    : rawPowerForce;
  const engineTorque_Nm = ch
    ? (pt ? netAvailTorque_Nm * clutchRes.torqueLimitScale : eng.torque_Nm * boostTorqueScale) * throttleIn * gb.torqueCut
    : eng.torque_Nm * throttleIn;
  const enginePower_kW = ch
    ? pt
      ? (engineTorque_Nm * ((effEngRpm * 2 * Math.PI) / 60)) / 1000
      : eng.power_kW * boostTorqueScale * throttleIn * gb.torqueCut
    : effPower_kW * throttleIn;
  let asrActive = false;
  let drive = throttleIn * Math.min(powerForce, tractionDrive);
  let wheelspin = throttleIn > 0 && powerForce * throttleIn > tractionDrive + 1e-3;
  // Om ASR är påslaget på Split-μ utan mekanisk diffspärr arbetar ASR-bromsdiffen aktivt så snart mer än 2·F_låg tas ut
  if (ch && inp.escEnabled && !diffLockActive && isSplitMu && throttleIn > 0) {
    const openDiffLimit = Math.min(muEffL, muEffR) * baseDrive * G;
    if (drive > openDiffLimit + 50) asrActive = true;
  }
  if (ch && inp.escEnabled && wheelspin && tractionDrive > 1) {
    asrActive = true;
    wheelspin = false;
    drive = tractionDrive * 0.94;
  }

  // Hjälpbroms (VEB+, 3-stegs 0…1): varvtalsberoende i 4-DOF, annars fast engineBrake_kW
  const ebk = ch
    ? pt
      ? evaluateRetarderAtRpm(pt, gb.rpm)
      : retarderPowerAtRpm(p.engineBrake_kW, ch.engineBrakeCurve, gb.rpm)
    : (p.engineBrake_kW ?? 0);
  const retarderF =
    retarderLevel > 0 && ebk > 0 && v > 0.5 ? Math.min((ebk * retarderLevel * 1000) / Math.max(speed, 1), tractionRetarder) : 0;
  // Inre motorfriktion ger svag motorbroms vid gassläpp i växel (noll vid I-Roll när kopplingen är öppen)
  const coastFrictionF =
    ch && pt && !iRollActive && throttleIn < 0.02 && speed > 1.5
      ? (parasitics.friction_kW * 0.45 * 1000) / Math.max(speed, 2)
      : 0;
  const totalBrakeF = Math.min(brakeF + retarderF, availBrakeA * m);
  const appliedServiceBrakeF = Math.max(0, totalBrakeF - retarderF);
  const retarderPower_kW = (retarderF * speed) / 1000;

  // Uppdatera bromstemperatur (bara färdbromsen värmer skivor/trummor – VEB+ avlastar termiskt!)
  let brakeTemp_C = prevTemp;
  if (ch) {
    const heatW = appliedServiceBrakeF * speed;
    const coolW = (45 + 14 * speed) * (prevTemp - q.ambientTemp_C);
    brakeTemp_C = clamp(prevTemp + ((heatW - coolW) / q.brakeThermalCap_JPerK) * dt, q.ambientTemp_C, 800);
  }

  // Rotationsmasstilläggsfaktor γ_m(g): påverkar längsaccelerationen när motor och hjul är hopkopplade
  const rawGammaM = pt ? rotationalInertiaFactor(pt, gb.gear, mLong) : 1;
  const effGammaM = pt && !iRollActive ? 1 + (rawGammaM - 1) * (1 - clutchRes.clutchSlipRatio) : 1;
  const mLongDyn = mLong * effGammaM;

  // Integrera längsfart (inklusive gravitationskomponent i backe samt ev. påkopplad släpvagns massa och dragkrokskraft!)
  const extLongF = inp.externalLongForce_N ?? 0;
  const extHoldF = Math.max(0, inp.externalHoldForce_N ?? 0);
  const totalResist = resist + coastFrictionF;
  let nv: number;
  if (speed > 1e-3) {
    const fNet = dir * drive - gradeF + extLongF - Math.sign(v) * (totalResist + totalBrakeF);
    nv = v + (fNet / mLongDyn) * dt;
    if (
      Math.sign(nv) !== Math.sign(v) &&
      !(drive > 0 && Math.sign(nv) === dir) &&
      Math.abs(gradeF - extLongF) <= totalResist + totalBrakeF + extHoldF
    ) {
      nv = 0;
    }
  } else {
    const fDrive = dir * drive - gradeF + extLongF;
    const fHold = totalResist + totalBrakeF + extHoldF;
    if (Math.abs(fDrive) > fHold) {
      nv = ((fDrive - Math.sign(fDrive) * fHold) / mLongDyn) * dt;
    } else {
      nv = 0;
    }
  }
  const fwdSpeedCap = crawlerActive ? q.vCrawlerMax : q.vMax;
  const revSpeedCap = crawlerActive ? q.vCrawlerMax : gb.gear === -2 ? q.vReverseHigh : q.vReverse;
  nv = clamp(nv, -revSpeedCap, fwdSpeedCap);
  const ax = dt > 1e-6 ? (nv - v) / dt : 0;

  // Motortermik & 2D BSFC-förbrukning (kylvätska, kylfläkt, olja, EGT, diesel/LNG/AdBlue)
  const engineLoadFrac = eng.torque_Nm > 1 ? clamp(engineTorque_Nm / eng.torque_Nm, 0, 1) : 0;
  const prevTherm = {
    coolantTemp_C: s.coolantTemp_C ?? 86,
    oilTemp_C: s.oilTemp_C ?? 92,
    egt_C: s.egt_C ?? 210,
    fanActive: prevFanActive,
  };
  const thermFuel = pt
    ? stepEngineThermalAndFuel(
        prevTherm,
        pt,
        gb.rpm,
        enginePower_kW,
        parasitics.aux_kW,
        retarderPower_kW,
        engineLoadFrac,
        throttleIn,
        nv,
        iRollActive,
        ambientTemp,
        dt,
      )
    : null;
  const coolantTemp_C = thermFuel ? thermFuel.state.coolantTemp_C : prevTherm.coolantTemp_C;
  const oilTemp_C = thermFuel ? thermFuel.state.oilTemp_C : prevTherm.oilTemp_C;
  const egt_C = thermFuel ? thermFuel.state.egt_C : prevTherm.egt_C;
  const fanActive = thermFuel ? thermFuel.state.fanActive : prevTherm.fanActive;
  const oilPressure_bar = thermFuel ? thermFuel.oilPressure_bar : 3.8;
  const fuelCutOff = thermFuel ? thermFuel.fuelCutOff : false;
  const fuelRate_lph = thermFuel ? thermFuel.dieselRate_lph : 0;
  const lngRate_kgph = thermFuel ? thermFuel.lngRate_kgph : 0;
  const adBlueRate_lph = thermFuel ? thermFuel.adBlueRate_lph : 0;
  const fuelPer100km = thermFuel ? thermFuel.fuelPer100km : null;
  const bsfc_gPerKwh = thermFuel ? thermFuel.bsfc_gPerKwh : 195;
  const instantThermalEff = thermFuel ? thermFuel.instantThermalEff : 0;
  const fuelUsed_l = (s.fuelUsed_l ?? 0) + (thermFuel?.dDiesel_l ?? 0);
  const lngUsed_kg = (s.lngUsed_kg ?? 0) + (thermFuel?.dLng_kg ?? 0);
  const adBlueUsed_l = (s.adBlueUsed_l ?? 0) + (thermFuel?.dAdBlue_l ?? 0);
  const distance_m = (s.distance_m ?? 0) + Math.abs(v + nv) * 0.5 * dt;
  const wheelPower_kW = (drive * Math.abs(nv)) / 1000;
  const drivetrainLoss_kW = Math.max(0, enginePower_kW - wheelPower_kW) + parasitics.aux_kW;
  const ptTelemetry = {
    gearboxRatio: gInfo.gearboxRatio,
    rearAxleRatio: pt ? pt.rearAxleRatio : 2.64,
    totalRatio: gInfo.totalRatio,
    gearRange: gInfo.range,
    gearSplit: gInfo.split,
    isRangeShift: gb.isRangeShift,
    rotationalInertiaFactor: effGammaM,
    clutchSlipRatio: clutchRes.clutchSlipRatio,
    clutchTemp_C: clutchRes.clutchTemp_C,
    clutchOverheatWarn: clutchRes.clutchOverheatWarn,
    coolantTemp_C,
    fanActive,
    oilTemp_C,
    oilPressure_bar,
    egt_C,
    engineLoadPct: engineLoadFrac * 100,
    wheelPower_kW,
    drivetrainLoss_kW,
    retarderPower_kW,
    fuelKind: (pt?.fuelKind ?? 'diesel') as FuelKind,
    fuelCutOff,
    fuelRate_lph,
    lngRate_kgph,
    adBlueRate_lph,
    fuelPer100km,
    bsfc_gPerKwh,
    instantThermalEff,
    fuelUsed_l,
    lngUsed_kg,
    adBlueUsed_l,
    distance_m,
  };

  // Dynamiska axellaster ur längsaccelerationen + eventuell dynamisk vertikal dragkrokslast (centralaxelsläps bromsnigning!)
  const hitchVertKg = ch && inp.externalHitchVertForce_N ? clamp(inp.externalHitchVertForce_N / G, -2500, 3500) : 0;
  const hitchOverhang_m = ch ? Math.max(0, (inp.externalHitchArm_m ?? ch.b_m) - ch.b_m) : 0;
  const hitchFrontDeltaKg = -hitchVertKg * (hitchOverhang_m / Math.max(1.5, p.wheelbase));
  const hitchRearDeltaKg = hitchVertKg - hitchFrontDeltaKg;
  const dynFront_kg =
    baseFront !== undefined ? Math.max(0, baseFront + (p.frontLoadPerAx ?? 0) * ax + hitchFrontDeltaKg) : null;
  const dynDrive_kg = Math.max(0, baseDrive + kDrive * ax + hitchRearDeltaKg * driveShareOfRear);
  const dynRearNonDriven_kg =
    baseTag !== undefined ? Math.max(0, baseTag + (p.rearNonDrivenLoadPerAx ?? 0) * ax + hitchRearDeltaKg * (1 - driveShareOfRear)) : null;

  // ==================== GREN A: FULL 4-DOF CHASSI- & DÄCKDYNAMIK ====================
  if (ch) {
    const nFront = dynFront_kg ?? m * (ch.b_m / Math.max(1, p.wheelbase));
    const nDrive = dynDrive_kg;
    const nTag = dynRearNonDriven_kg ?? 0;
    const nDynTot = Math.max(1, nFront + nDrive + nTag);

    const aEff = clamp(ch.a_m + cogShiftX, 0.4, p.wheelbase - 0.4);
    const bEff = Math.max(0.4, p.wheelbase - aEff);
    const cogYEff = ch.cogY_m + cogShiftY;

    // Längskrafter per axel (för däckens friktionsellips)
    const fxFront = appliedServiceBrakeF * (nFront / nDynTot);
    const fxTag = appliedServiceBrakeF * (nTag / nDynTot);
    const fxDriveBrk = appliedServiceBrakeF * (nDrive / nDynTot);
    const fxDrive = dir * drive - (speed > 1e-3 ? Math.sign(v) : 1) * (retarderF + fxDriveBrk);

    // Nuvarande krängningstillstånd och hjullaster (för däckens lastkänslighet)
    let roll = s.roll ?? 0;
    let rollRate = s.rollRate ?? 0;
    let pitch = s.pitch ?? 0;
    let pitchRate = s.pitchRate ?? 0;
    let vy = s.vy ?? 0;
    let r = s.yawRate ?? 0;

    // Lägg på externa impulser (från kolliderande osäkrat gods eller farthinder)
    if (inp.rollImpulse_Nms) rollRate += inp.rollImpulse_Nms / Math.max(500, ch.ixx_kgm2);
    if (inp.pitchImpulse_Nms) pitchRate += inp.pitchImpulse_Nms / Math.max(1000, ch.iyy_kgm2);

    const extLatF = inp.externalLatForce_N ?? 0;
    const extYawM = inp.externalYawTorque_Nm ?? 0;
    const extLatMass = Math.max(0, inp.externalLatMass_kg ?? 0);
    const extHitchArm = Math.max(0, inp.externalHitchArm_m ?? 0);

    const computeWheelLoads = (phi: number, phiDot: number, ayCur: number, yawAccCur = 0) => {
      const mElastic = ch.rollStiffness_NmPerRad * phi;
      const mSusp = mElastic + ch.rollDamping_NmsPerRad * phiDot;
      // Markreaktionsmoment under krängaxeln = däckens sidokraft (m·a_y − F_y,yttre,tot) · z_r
      const totalExtLat = extLatF - extLatMass * (ayCur - extHitchArm * yawAccCur);
      const mUnsprung = (m * ayCur - totalExtLat) * Math.max(0, ch.cogHeight_m - ch.rollArm_m);
      const mFront = mSusp * ch.frontRollStiffnessShare + mUnsprung * (nFront / nDynTot);
      const mRearTot = mSusp * (1 - ch.frontRollStiffnessShare) + mUnsprung * ((nDrive + nTag) / nDynTot);
      const rearTagShare = nTag > 1 ? CHASSIS_MODEL.rollStiffness_NmPerRad.tag / (CHASSIS_MODEL.rollStiffness_NmPerRad.drive + CHASSIS_MODEL.rollStiffness_NmPerRad.tag) : 0;
      const mDrive = mRearTot * (1 - rearTagShare);
      const mTag = mRearTot * rearTagShare;

      const split = (n: number, momentNm: number, track: number): { rawLeft: number; rawRight: number; left_kg: number; right_kg: number } => {
        const dN = momentNm / Math.max(0.5, G * track);
        const rawLeft = n / 2 - dN;
        const rawRight = n / 2 + dN;
        // Bevara total axellast N vid hjullyft (ytterhjulet tar hela axelvikten, ingen fantomvikt > n)
        return { rawLeft, rawRight, left_kg: clamp(rawLeft, 0, n), right_kg: clamp(rawRight, 0, n) };
      };
      const fl = split(nFront, mFront, ch.frontTrack_m);
      const dr = split(nDrive, mDrive, ch.rearTrack_m);
      const tg = nTag > 1 ? split(nTag, mTag, ch.frontTrack_m) : null;
      const mRestore = (nFront * ch.frontTrack_m + nDrive * ch.rearTrack_m + nTag * ch.frontTrack_m) * (G / 2);
      const mOverturnElastic = Math.abs(mElastic + mUnsprung);
      const anyLift = fl.rawLeft <= 0 || fl.rawRight <= 0 || dr.rawLeft <= 0 || dr.rawRight <= 0 || (tg !== null && (tg.rawLeft <= 0 || tg.rawRight <= 0));
      return { fl, dr, tg, mRestore, mOverturnElastic, anyLift };
    };

    let ay = 0;
    let yawAcc = 0;
    let frontLatLimit_mps2 = lim;
    let rearLatLimit_mps2 = lim;
    let skidMode: DriveOutput['skidMode'] = 'none';
    let escActive = false;

    const wl0 = computeWheelLoads(roll, rollRate, ay0);
    let steeringFeel_Nm = 0;

    // Dynamiska punkteringseffekter baserade på den faktiska dynamiska hjullasten på det punkterade hjulet
    const blowoutWheelLoad_kg =
      blowoutWheel === 'FL'
        ? wl0.fl.left_kg
        : blowoutWheel === 'FR'
          ? wl0.fl.right_kg
          : blowoutWheel === 'RL'
            ? wl0.dr.left_kg
            : blowoutWheel === 'RR'
              ? wl0.dr.right_kg
              : 0;
    const blowoutEff = computeBlowoutEffects(
      blowoutWheel,
      blowoutWheelLoad_kg,
      blowoutWheel === 'FL' || blowoutWheel === 'FR' ? ch.frontTrack_m : ch.rearTrack_m,
      blowoutWheel === 'FL' || blowoutWheel === 'FR' ? ch.frontTwin : ch.driveTwin,
      nv,
    );

    // Girmoment från asymmetrisk bromsning på Split-μ (högfriktionssidan drar bakåt hårdare → vrider nosen mot högfriktionssidan)
    const meanTrack_m = 0.5 * (ch.frontTrack_m + ch.rearTrack_m);
    const totalServiceScale = brakeF > 1e-6 ? appliedServiceBrakeF / brakeF : 0;
    const splitBrakeDiff_N = isSplitMu && speed > 0.15 ? (brkLeft_N - brkRight_N) * totalServiceScale : 0;
    const mSplitBrake = speed > 0.15 ? Math.sign(v) * splitBrakeDiff_N * (meanTrack_m * 0.5) : 0;
    // Asymmetrisk drivkraft på Split-μ när mekanisk diffspärr tvingar lika hjulhastighet
    const mSplitDrive =
      isSplitMu && diffLockActive && drive > 1
        ? -dir * drive * ((muLeft - muRight) / Math.max(0.1, muLeft + muRight)) * (ch.rearTrack_m * 0.35)
        : 0;

    let alphaFrontEff = s.alphaFrontEff;
    let alphaRearEff = s.alphaRearEff;

    // 2-DOF dynamisk sidodynamik med däckrelaxationslängd (σ_α ≈ 0,55 m) och sömlös Hermite-övergång 1,0–2,4 m/s
    if (nv >= 1.0) {
      const subSteps = 2;
      const h = dt / subSteps;
      let lastSatF = 0;
      let lastSatR = 0;

      const gFront = loadTransferGripFactor(wl0.fl.left_kg, wl0.fl.right_kg);
      const gDrive = loadTransferGripFactor(wl0.dr.left_kg, wl0.dr.right_kg);
      const gTag = wl0.tg ? loadTransferGripFactor(wl0.tg.left_kg, wl0.tg.right_kg) : 1;

      // Sidokapacitet per axel viktas med vänster/höger normalkraftandel ∈ [0, 1] och respektive axels vattenplaning/fjädring/punktering
      const frontRelScale = frontExtraScale / Math.max(0.05, overallGripScale);
      const rearRelScale = rearExtraScale / Math.max(0.05, overallGripScale);
      const shareFL = nFront > 1e-6 ? clamp(wl0.fl.left_kg / nFront, 0, 1) : 0.5;
      const capF = (muLeft * shareFL + muRight * (1 - shareFL)) * frontRelScale * blowoutEff.frontGripScale * nFront * gFront * G;
      // Under RSP-ingrepp bromsas ytterframhjulet hårt → mättar framaxelns friktionscirkel och begränsar sidokraften (kontrollerad understyrning)
      const fxFrontEff = rspActive ? Math.min(capF * 0.97, Math.max(fxFront, capF * (0.72 + 0.25 * rspIntensity) * airCap)) : fxFront;
      const fyFMax = Math.sqrt(Math.max(0, capF * capF - Math.min(capF, Math.abs(fxFrontEff)) ** 2));
      const shareDL = nDrive > 1e-6 ? clamp(wl0.dr.left_kg / nDrive, 0, 1) : 0.5;
      const capD = (muLeft * shareDL + muRight * (1 - shareDL)) * rearRelScale * blowoutEff.rearGripScale * nDrive * gDrive * G;
      const fyDMax = Math.sqrt(Math.max(0, capD * capD - Math.min(capD, Math.abs(fxDrive)) ** 2));
      const shareTL = wl0.tg && nTag > 1e-6 ? clamp(wl0.tg.left_kg / nTag, 0, 1) : 0.5;
      const capT = (muLeft * shareTL + muRight * (1 - shareTL)) * rearRelScale * nTag * gTag * G;
      const fyTMax = Math.sqrt(Math.max(0, capT * capT - Math.min(capT, Math.abs(fxTag)) ** 2));
      const fyRMax = fyDMax + fyTMax;

      const caFront = axleCorneringStiffness(nFront, ch.frontTwin) * gFront * frontWaterGrip * blowoutEff.frontCorneringScale;
      const caRear =
        (axleCorneringStiffness(nDrive, ch.driveTwin) * gDrive * blowoutEff.rearCorneringScale +
          (nTag > 1 ? axleCorneringStiffness(nTag, ch.tagTwin) * gTag : 0)) *
        rearWaterGrip;

      // Medstyrande stödaxel hjälper i låg fart (< 40 km/h) och låser mjukt i rakt läge vid landsvägsfart
      const tagSteerFade = ch.tagSteered && nTag > 1 ? clamp(1 - (nv - 5) / 7, 0, 1) : 0;
      const rearSteerEff = -steer * 0.14 * tagSteerFade * (nTag / Math.max(1, nDrive + nTag));

      const nFront0 = baseFront ?? nFront;
      const nRear0 = Math.max(1, baseDrive + (baseTag ?? 0));
      frontLatLimit_mps2 = nFront0 > 1e-6 ? fyFMax / nFront0 : lim;
      rearLatLimit_mps2 = nRear0 > 1e-6 ? fyRMax / nRear0 : lim;

      // Referensgirhastighet för ESC (selektiv hjulbroms skapar ett korrigerande girmoment M_ESC)
      const kusRef = Math.max(0, (nFront * G) / Math.max(1, caFront) - ((nDrive + nTag) * G) / Math.max(1, caRear));
      const maxEscMoment = 0.45 * muMean * m * G * (ch.rearTrack_m / 2);

      for (let k = 0; k < subSteps; k++) {
        const vx = Math.max(1.5, nv);
        const effSteer = steer + blowoutEff.steerDeflection_rad;
        const alphaFRaw = effSteer - Math.atan2(vy + aEff * r, vx);
        const alphaRRaw = rearSteerEff - Math.atan2(vy - bEff * r, vx);

        // Första ordningens däckrelaxation: stommen bygger upp sidokraft över σ_α ≈ 0,55 m rullsträcka
        const tauAlpha = q.tyreRelaxationLength_m / Math.max(2.0, vx);
        const blendAlpha = h > 0 ? 1 - Math.exp(-h / Math.max(0.008, tauAlpha)) : 1;
        alphaFrontEff = alphaFrontEff === undefined ? alphaFRaw : alphaFrontEff + (alphaFRaw - alphaFrontEff) * blendAlpha;
        alphaRearEff = alphaRearEff === undefined ? alphaRRaw : alphaRearEff + (alphaRRaw - alphaRearEff) * blendAlpha;
        const alphaF = alphaFrontEff;
        const alphaR = alphaRearEff;

        const fyF = pacejkaLateralForce(alphaF, caFront, fyFMax, muMean, capF);
        const fyR = pacejkaLateralForce(alphaR, caRear, fyRMax, muMean, capD + capT);

        // Boggiskrubb + ev. låst differentialspärr (ger understyrande girmotstånd i snäva svängar på fast underlag)
        const mScrub = ch.scrubArm_kgm > 0 ? -Math.tanh(r * 4) * muMean * G * ch.scrubArm_kgm : 0;
        const mDiffLock = diffLockActive ? -Math.tanh(r * 5) * 0.22 * muMean * nDrive * G * (ch.rearTrack_m * 0.5) : 0;

        // ESC antisladd & RSP ytterhjulsbromsning: korrigerar överstyrning/sladd och öppnar kurvradien innan tippgränsen,
        // utan att styra in bilen hårdare vid naturlig understyrning/däckrelaxation i ingången.
        let mEsc = 0;
        if (inp.escEnabled && (vx > 3.5 || (rspActive && vx > 1.2))) {
          const rWanted = (vx * Math.tan(steer)) / (p.wheelbase + (kusRef * vx * vx) / G);
          const ayCap = Math.min(0.95 * lim, rspAyCap);
          const rCap = ayCap / vx;
          const rRef = clamp(rWanted, -rCap, rCap);
          const yawErr = r - rRef;
          const isUndersteerLag = r * rRef >= 0 && Math.abs(r) <= Math.abs(rRef);
          if (!isUndersteerLag && Math.abs(yawErr) > (rspActive ? 0.02 : 0.065)) {
            if (!rspActive) escActive = true;
            const gain = rspActive ? 900_000 : 380_000;
            const limM = rspActive ? maxEscMoment * 1.85 : maxEscMoment;
            mEsc = clamp(-yawErr * gain, -limM, limM);
          }
        }

        const cosD = Math.cos(effSteer);
        const fLatTot = fyF * cosD + fyR + extLatF;
        const mYawTot = aEff * fyF * cosD - bEff * fyR + mScrub + mDiffLock + mSplitBrake + mSplitDrive + blowoutEff.yawTorque_Nm + mEsc + extYawM;
        const izz = Math.max(2000, ch.izz_kgm2);
        let ayStep: number;
        let rDot: number;
        if (extLatMass > 0) {
          // Exakt 2×2-massmatris (Schur-komplement) med släpets laterala dragkrokströghet på vänsterledet:
          // (m + m_h)·a_y − m_h·d·ṙ = F_tot,  −m_h·d·a_y + (I_zz + m_h·d²)·ṙ = M_tot
          const det = m * izz + extLatMass * (izz + m * extHitchArm * extHitchArm);
          ayStep = ((izz + extLatMass * extHitchArm * extHitchArm) * fLatTot + extLatMass * extHitchArm * mYawTot) / det;
          rDot = (extLatMass * extHitchArm * fLatTot + (m + extLatMass) * mYawTot) / det;
        } else {
          ayStep = fLatTot / m;
          rDot = mYawTot / izz;
        }
        const vyDot = ayStep - vx * r;

        vy = clamp(vy + vyDot * h, -12, 12);
        r = clamp(r + rDot * h, -2.5, 2.5);
        ay = ayStep;
        yawAcc = rDot;
        lastSatF = fyFMax > 1 ? Math.abs(fyF) / fyFMax : 0;
        lastSatR = fyRMax > 1 ? Math.abs(fyR) / fyRMax : 0;
        const satAngle = caFront > 1 ? fyFMax / caFront : 0.09;
        steeringFeel_Nm =
          computeSteeringFeelTorque(fyF, alphaF, satAngle).handwheelTorque_Nm * frontTrailScale +
          blowoutEff.steeringPull_Nm;
      }

      // Mjuk C¹-övergång mellan Ackermann-kinematik (1,0 m/s) och full 2-DOF-dynamik (2,4 m/s)
      if (nv < 2.4) {
        const wDyn = smoothstep(1.0, 2.4, nv);
        const rKin = yawKin(nv);
        const vyKin = bEff * rKin;
        const ayKin = nv * rKin;
        const prevR = s.yawRate ?? rKin;
        r = wDyn * r + (1 - wDyn) * rKin;
        vy = wDyn * vy + (1 - wDyn) * vyKin;
        ay = wDyn * ay + (1 - wDyn) * ayKin;
        yawAcc = dt > 1e-6 ? clamp((r - prevR) / dt, -4, 4) : yawAcc * wDyn;
        steeringFeel_Nm *= wDyn;
      }

      if (lastSatF > 0.88 || lastSatR > 0.88 || hydroplaning) {
        skidding = true;
        skidMode = lastSatR > lastSatF + 0.03 ? 'oversteer' : 'understeer';
      } else if (skidding) {
        skidMode = rearLatLimit_mps2 < frontLatLimit_mps2 - 1e-6 ? 'oversteer' : 'understeer';
      }
    } else {
      // Krypfart eller backning: ren Ackermann-kinematik utan lågfartssingularitet.
      // (st.x, st.z) är tyngdpunkten (avstånd b framför bakaxeln), så bakaxel utan sidglidning ger vy = b·r.
      const prevR = s.yawRate ?? 0;
      r = yawKin(nv);
      yawAcc = dt > 1e-6 ? clamp((r - prevR) / dt, -4, 4) : 0;
      ay = nv * r;
      vy = bEff * r;
      alphaFrontEff = 0;
      alphaRearEff = 0;
      frontLatLimit_mps2 = lim;
      rearLatLimit_mps2 = lim;
    }

    // 1-DOF Krängningsoscillator (P-delta + asymmetrisk last + yttre skvalpmoment + punkteringslutning + sidoacceleration)
    // Efter fullt innerhjulslyft mättas markens återställande reaktion kring ytterhjulslinjen (fysisk tippprogression runt ytterhjulen).
    const mAsym = -m * G * cogYEff; // y > 0 (vänster) → negativt moment → lutar åt vänster (−)
    const zRoll = Math.max(0, ch.cogHeight_m - ch.rollArm_m);
    const totalExtLatNow = extLatF - extLatMass * (ay - extHitchArm * yawAcc);
    const mUnsprungNow = (m * ay - totalExtLatNow) * zRoll;
    const mRestorePre = (nFront * ch.frontTrack_m + nDrive * ch.rearTrack_m + nTag * ch.frontTrack_m) * (G / 2);
    const mGroundElastic = ch.rollStiffness_NmPerRad * roll + mUnsprungNow;
    const isFullLift = mRestorePre > 1 && Math.abs(mGroundElastic) > mRestorePre;
    const rollSuspRestore = isFullLift
      ? Math.sign(mGroundElastic) * Math.max(0, mRestorePre * Math.cos(roll)) -
        m * G * zRoll * Math.sin(roll) -
        mUnsprungNow * Math.cos(roll)
      : ch.rollStiffness_NmPerRad * roll;
    const rollDampEff = (isFullLift ? 0.4 * ch.rollDamping_NmsPerRad : ch.rollDamping_NmsPerRad) * rollRate;
    const effHalfTrack =
      0.5 * ((nFront * ch.frontTrack_m + nDrive * ch.rearTrack_m + nTag * ch.frontTrack_m) / Math.max(1, nDynTot));
    // P3: Växellådans/kardanaxelns vridmomentreaktion i låga växlar (noll på direktväxel 1:1, starkast på C1/1:an)
    const rearRatioRoll = pt?.rearAxleRatio ?? 2.64;
    const gbRatioRoll = Math.max(1, gInfo.gearboxRatio);
    const gbReactionShare = clamp((gbRatioRoll - 1) / gbRatioRoll, 0, 1);
    const driveTorqueRoll_Nm =
      drive > 100 && gb.shiftTimer <= 0 && gbReactionShare > 0.01
        ? clamp(dir * ((drive * wheelRadius) / rearRatioRoll) * gbReactionShare * 0.38, -12_000, 12_000)
        : 0;
    const mRoll =
      m * ch.rollArm_m * (ay * Math.cos(roll) + G * Math.sin(roll)) +
      mAsym +
      driveTorqueRoll_Nm +
      blowoutEff.rollTorque_Nm +
      (inp.rollTorque_Nm ?? 0) -
      rollSuspRestore -
      rollDampEff;
    // Steiners sats vid fullt innerhjulslyft: kroppen tippar kring ytterhjulslinjen (±effHalfTrack, 0) i stället för rollcentrum (0, zRoll)
    const iRollEff = isFullLift
      ? ch.ixx_kgm2 +
        m * Math.max(0, effHalfTrack * effHalfTrack + ch.cogHeight_m * ch.cogHeight_m - ch.rollArm_m * ch.rollArm_m)
      : ch.ixx_kgm2;
    const rollAcc = mRoll / Math.max(500, iRollEff);
    rollRate = clamp(rollRate + rollAcc * dt, -3.5, 3.5);
    roll = clamp(roll + rollRate * dt, -0.6, 0.6);

    // 1-DOF Nigningsoscillator (bromsdykning, gaslyft, väggsmäll, skvalp, gupp)
    const mPitch =
      m * ch.cogHeight_m * (-ax - gradeAxEquiv * 0.4) +
      (inp.pitchTorque_Nm ?? 0) -
      CHASSIS_MODEL.pitchStiffness_NmPerRad * pitch -
      CHASSIS_MODEL.pitchDamping_NmsPerRad * pitchRate;
    const pitchAcc = mPitch / Math.max(1000, ch.iyy_kgm2);
    pitchRate = clamp(pitchRate + pitchAcc * dt, -2.5, 2.5);
    pitch = clamp(pitch + pitchRate * dt, -0.2, 0.2);

    // Slutliga dynamiska hjullaster och fysisk 4-DOF vältningskontroll (separerat hjullyft från fullbordad vältning)
    const wl = computeWheelLoads(roll, rollRate, ay, yawAcc);
    const dynRollRatio = wl.mRestore > 1 ? wl.mOverturnElastic / wl.mRestore : 0;
    const aay = Math.abs(ay);
    const rollRatio = dynRollRatio;
    const wheelLift = wl.anyLift || (p.wheelLiftAy !== null && aay >= p.wheelLiftAy);
    const tipAngleRad = clamp(Math.atan2(effHalfTrack, Math.max(0.5, ch.cogHeight_m)) * 0.52, 0.22, 0.34);
    const tipped = (dynRollRatio >= 1.0 && Math.abs(roll) >= tipAngleRad * 0.82 && roll * rollRate >= 0) || Math.abs(roll) >= tipAngleRad;

    // Integrera läge i världskoordinater (inklusive verklig sidohastighet vy!)
    const heading = s.heading + r * dt;
    const hMid = (s.heading + heading) / 2;
    const [fx, fz] = forwardVector(hMid);
    // Vänster-vektor (vinkelrätt mot framåtriktningen (−cos h, sin h) åt vänster i XZ-planet är (sin h, cos h))
    const lx = Math.sin(hMid);
    const lz = Math.cos(hMid);
    const vxMid = (v + nv) / 2;
    const slipIntensity =
      (skidding ? 0.6 : 0) +
      (wheelspin ? 0.85 : 0) +
      (absActive ? 0.45 : 0) +
      (blowoutWheel !== 'none' ? 0.55 : 0) +
      Math.min(0.6, Math.abs(vy) / Math.max(3, speed));
    const nextTyreTemp_C = stepTyreTemperature(
      prevTyreTemp,
      nv,
      m,
      slipIntensity,
      meanWater_mm,
      inp.ambientTemp_C ?? q.ambientTemp_C,
      dt,
    ).temp_C;

    const state: DriveState = {
      x: s.x + (fx * vxMid + lx * vy) * dt,
      z: s.z + (fz * vxMid + lz * vy) * dt,
      heading,
      v: nv,
      steer,
      vy,
      yawRate: r,
      ay,
      rspActive,
      roll,
      rollRate,
      pitch,
      pitchRate,
      gear: gb.gear,
      rpm: gb.rpm,
      shiftTimer: gb.shiftTimer,
      isRangeShift: gb.isRangeShift,
      turboBoost,
      alphaFrontEff,
      alphaRearEff,
      brakeTemp_C,
      tyreTemp_C: nextTyreTemp_C,
      airPressure_bar,
      brakeChamber,
      compressorOn,
      clutchTemp_C: clutchRes.clutchTemp_C,
      coolantTemp_C,
      oilTemp_C,
      egt_C,
      fanActive,
      fuelUsed_l,
      lngUsed_kg,
      adBlueUsed_l,
      distance_m,
    };

    const betaRad = Math.abs(nv) > 0.5 ? Math.atan2(vy, Math.abs(nv)) : 0;
    const slipRad = clamp(betaRad, -0.45, 0.45);
    const aTireX =
      Math.abs(v) < 1e-3 && Math.abs(nv) < 1e-3
        ? 0
        : (dir * drive - (speed > 1e-3 ? Math.sign(v) * totalBrakeF : totalBrakeF)) / m;
    const gripUsage = lim > 1e-9 ? Math.hypot(aTireX, ay) / lim : 0;

    // Godskontroll (kvar som backup-flagga även när cargoDynamics körs separat)
    const effCargoAy =
      ay > 1e-9
        ? p.cargoRightAy !== undefined
          ? p.cargoRightAy
          : p.cargoAy
        : ay < -1e-9
          ? p.cargoLeftAy !== undefined
            ? p.cargoLeftAy
            : p.cargoAy
          : p.cargoAy;
    let cargoSlide: DriveOutput['cargoSlide'] = null;
    const brakeA = nv > 0 ? Math.max(0, -ax) : 0;
    if (effCargoAy !== null && aay > effCargoAy) cargoSlide = ay > 0 ? 'right' : 'left';
    else if (p.cargoAx !== null && brakeA > p.cargoAx) cargoSlide = 'forward';
    else if (effCargoAy !== null && p.cargoAx !== null && effCargoAy > 1e-9 && p.cargoAx > 1e-9 && aay > 0 && brakeA > 0) {
      const ry = aay / effCargoAy;
      const rx = brakeA / p.cargoAx;
      if (ry * ry + rx * rx > 1) cargoSlide = ry >= rx ? (ay > 0 ? 'right' : 'left') : 'forward';
    }

    return {
      state,
      out: {
        ax,
        ay,
        rollRatio,
        skidding,
        skidMode,
        wheelspin,
        wheelLift,
        tipped,
        cargoSlide,
        radius: Math.abs(r) > 1e-4 ? Math.abs(nv / r) : Math.abs(steer) > 1e-6 ? p.wheelbase / Math.tan(Math.abs(steer)) : Infinity,
        gripUsage,
        retarderActive: retarderF > 1,
        slipRad,
        betaRad,
        rollRad: roll,
        pitchRad: pitch,
        dynFront_kg: nFront,
        dynDrive_kg: nDrive,
        dynRearNonDriven_kg: baseTag !== undefined ? nTag : null,
        wheelLoads: {
          front: { left_kg: wl.fl.left_kg, right_kg: wl.fl.right_kg },
          drive: { left_kg: wl.dr.left_kg, right_kg: wl.dr.right_kg },
          tag: wl.tg ? { left_kg: wl.tg.left_kg, right_kg: wl.tg.right_kg } : null,
        },
        frontLatLimit_mps2,
        rearLatLimit_mps2,
        gear: gb.gear,
        rpm: gb.rpm,
        brakeTemp_C,
        brakeFade: fade,
        absActive,
        asrActive,
        escActive,
        rspActive,
        gradePct,
        yawAcc,
        airPressure_bar,
        lowAirWarn,
        springBrakeActive,
        compressorOn,
        diffLockActive,
        steeringFeel_Nm,
        muLeft,
        muRight,
        tyreTemp_C: nextTyreTemp_C,
        hydroplaning,
        frontHydroplaning,
        rearHydroplaning,
        hydroplaningSpeed_kmh,
        engineTorque_Nm,
        enginePower_kW,
        turboBoost,
        retarderLevel,
        blowout: blowoutWheel,
        blowoutYawTorque_Nm: blowoutEff.yawTorque_Nm,
        tractionAssistActive,
        tractionTransfer_kg,
        iRollActive,
        crawlerActive,
        driveMode,
        ...ptTelemetry,
      },
    };
  }

  // ==================== GREN B: BAKÅTKOMPATIBEL GRUNDMODELL (UTAN `chassis`) ====================
  let frontLatLimit_mps2 = lim;
  let rearLatLimit_mps2 = lim;
  if (
    dynFront_kg !== null &&
    dynRearNonDriven_kg !== null &&
    baseFront !== undefined &&
    baseTag !== undefined &&
    baseFront + baseDrive + baseTag > 1e-6
  ) {
    const nFront0 = baseFront;
    const nRear0 = baseDrive + baseTag;
    const nDynTot = dynFront_kg + dynDrive_kg + dynRearNonDriven_kg;
    const fxFront = nDynTot > 1e-6 ? appliedServiceBrakeF * (dynFront_kg / nDynTot) : 0;
    const fxTag = nDynTot > 1e-6 ? appliedServiceBrakeF * (dynRearNonDriven_kg / nDynTot) : 0;
    const fxDriveBrk = nDynTot > 1e-6 ? appliedServiceBrakeF * (dynDrive_kg / nDynTot) : 0;
    const fxDrive = dir * drive - (speed > 1e-3 ? Math.sign(v) : 1) * (retarderF + fxDriveBrk);

    const capFront = p.mu * dynFront_kg * G;
    const fyFrontMax = Math.sqrt(Math.max(0, capFront * capFront - Math.min(capFront, Math.abs(fxFront)) ** 2));

    const capDrive = p.mu * dynDrive_kg * G;
    const fyDriveMax = Math.sqrt(Math.max(0, capDrive * capDrive - Math.min(capDrive, Math.abs(fxDrive)) ** 2));

    const capTag = p.mu * dynRearNonDriven_kg * G;
    const fyTagMax = Math.sqrt(Math.max(0, capTag * capTag - Math.min(capTag, Math.abs(fxTag)) ** 2));

    frontLatLimit_mps2 = nFront0 > 1e-6 ? fyFrontMax / nFront0 : lim;
    rearLatLimit_mps2 = nRear0 > 1e-6 ? (fyDriveMax + fyTagMax) / nRear0 : lim;
  } else {
    const frontGripFactor =
      dynFront_kg !== null && baseFront !== undefined && baseFront > 1e-6 && ax > 0
        ? Math.min(1, dynFront_kg / baseFront)
        : 1;
    frontLatLimit_mps2 = lim * frontGripFactor;
    rearLatLimit_mps2 = lim;
  }

  const latLim = Math.min(lim, frontLatLimit_mps2, rearLatLimit_mps2);
  let r = yawKin(nv);
  let ay = nv * r;
  let slipRad = 0;
  let skidMode: DriveOutput['skidMode'] = 'none';
  if (Math.abs(ay) > latLim && Math.abs(nv) > 0.1) {
    const excess = Math.abs(ay) - latLim;
    const rearFirst = rearLatLimit_mps2 < frontLatLimit_mps2 - 1e-6;
    skidMode = rearFirst ? 'oversteer' : 'understeer';
    const mag = Math.min(0.28, (excess / Math.max(lim, 1)) * 0.25);
    slipRad = (rearFirst ? -1 : 1) * Math.sign(ay) * mag;
    r = (Math.sign(r) * latLim) / Math.abs(nv);
    ay = nv * r;
    skidding = true;
  } else if (skidding) {
    skidMode = rearLatLimit_mps2 < frontLatLimit_mps2 - 1e-6 ? 'oversteer' : 'understeer';
  }
  const heading = s.heading + r * dt;
  const [fx, fz] = forwardVector((s.heading + heading) / 2);
  const ds = ((v + nv) / 2) * dt;
  const state: DriveState = { x: s.x + fx * ds, z: s.z + fz * ds, heading, v: nv, steer };
  const aTireX =
    Math.abs(v) < 1e-3 && Math.abs(nv) < 1e-3
      ? 0
      : (dir * drive - (speed > 1e-3 ? Math.sign(v) * totalBrakeF : totalBrakeF)) / m;
  const gripUsage = lim > 1e-9 ? Math.hypot(aTireX, ay) / lim : 0;
  const retarderActive = retarderF > 1;
  const aay = Math.abs(ay);
  const baseRoll =
    p.rolloverAy ?? (p.rolloverLeftAy != null && p.rolloverRightAy != null ? Math.min(p.rolloverLeftAy, p.rolloverRightAy) : null);
  const effRoll =
    ay > 1e-9
      ? p.rolloverLeftAy !== undefined
        ? p.rolloverLeftAy
        : p.rolloverAy
      : ay < -1e-9
        ? p.rolloverRightAy !== undefined
          ? p.rolloverRightAy
          : p.rolloverAy
        : baseRoll;
  const rollRatio = effRoll ? aay / effRoll : null;
  const tipped = effRoll !== null && aay >= effRoll;
  const wheelLift = p.wheelLiftAy !== null && aay >= p.wheelLiftAy;
  const effCargoAy =
    ay > 1e-9
      ? p.cargoRightAy !== undefined
        ? p.cargoRightAy
        : p.cargoAy
      : ay < -1e-9
        ? p.cargoLeftAy !== undefined
          ? p.cargoLeftAy
          : p.cargoAy
        : p.cargoAy;
  let cargoSlide: DriveOutput['cargoSlide'] = null;
  const brakeA = nv > 0 ? Math.max(0, -ax) : 0;
  if (effCargoAy !== null && aay > effCargoAy) {
    cargoSlide = ay > 0 ? 'right' : 'left';
  } else if (p.cargoAx !== null && brakeA > p.cargoAx) {
    cargoSlide = 'forward';
  } else if (
    effCargoAy !== null &&
    p.cargoAx !== null &&
    effCargoAy > 1e-9 &&
    p.cargoAx > 1e-9 &&
    aay > 0 &&
    brakeA > 0
  ) {
    const ry = aay / effCargoAy;
    const rx = brakeA / p.cargoAx;
    if (ry * ry + rx * rx > 1) {
      cargoSlide = ry >= rx ? (ay > 0 ? 'right' : 'left') : 'forward';
    }
  }
  const fHalf = (dynFront_kg ?? m * 0.35) / 2;
  const dHalf = dynDrive_kg / 2;
  const tHalf = dynRearNonDriven_kg !== null ? dynRearNonDriven_kg / 2 : null;
  return {
    state,
    out: {
      ax,
      ay,
      rollRatio,
      skidding,
      skidMode,
      wheelspin,
      wheelLift,
      tipped,
      cargoSlide,
      radius: Math.abs(steer) > 1e-6 ? p.wheelbase / Math.tan(Math.abs(steer)) : Infinity,
      gripUsage,
      retarderActive,
      slipRad,
      betaRad: 0,
      rollRad: 0,
      pitchRad: 0,
      dynFront_kg,
      dynDrive_kg,
      dynRearNonDriven_kg,
      wheelLoads: {
        front: { left_kg: fHalf, right_kg: fHalf },
        drive: { left_kg: dHalf, right_kg: dHalf },
        tag: tHalf !== null ? { left_kg: tHalf, right_kg: tHalf } : null,
      },
      frontLatLimit_mps2,
      rearLatLimit_mps2,
      gear: gb.gear,
      rpm: gb.rpm,
      brakeTemp_C,
      brakeFade: 1,
      absActive,
      asrActive: false,
      escActive: false,
      rspActive: false,
      gradePct,
      yawAcc: 0,
      airPressure_bar,
      lowAirWarn,
      springBrakeActive,
      compressorOn,
      diffLockActive,
      steeringFeel_Nm: 0,
      muLeft,
      muRight,
      tyreTemp_C: prevTyreTemp,
      hydroplaning: false,
      frontHydroplaning: false,
      rearHydroplaning: false,
      hydroplaningSpeed_kmh: null,
      engineTorque_Nm,
      enginePower_kW,
      turboBoost,
      retarderLevel,
      blowout: blowoutWheel,
      blowoutYawTorque_Nm: 0,
      tractionAssistActive,
      tractionTransfer_kg,
      iRollActive,
      crawlerActive,
      driveMode,
      ...ptTelemetry,
    },
  };
}
