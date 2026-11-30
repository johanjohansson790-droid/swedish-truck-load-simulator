/**
 * Pneumatiskt tryckluftsbromssystem för tung lastbil (EBS + tryckluftstankar + fjäderbroms).
 *
 * Modellerar tre verkliga fysikaliska effekter hos tunga tryckluftsbromsar (ECE R13 / WABCO EBS):
 *  1. Pneumatisk ansättnings- och släppfördröjning: bromscylindrarnas tryck följer pedalkommandot med
 *     tidskonstanten τ_apply ≈ 0,18 s (och τ_release ≈ 0,14 s), vilket ger verklig svälltid vid nödstopp.
 *  2. Luftförbrukning vid bromsning: varje tryckökning i bromscylindrarna drar luft ur förrådstankarna
 *     (normalt arbetstryck 10,5 bar, kompressor styrd av regulator 9,2–10,8 bar och motorvarvtal rpm).
 *     Upprepad snabb "pumpning" av fotbromsen tömmer tankarna snabbare än kompressorn hinner ladda!
 *  3. Lågtrycksvarning (< 6,0 bar) och automatisk fjäderbroms / nödbroms (< 4,5 bar):
 *     - Under 6,5 bar börjar tillgängligt bromstryck begränsas proportionellt (p / 6,5).
 *     - Under 4,5 bar orkar fjäderbromscylindrarna inte längre hållas fria av tryckluften, utan fjäderbromsen
 *       ansätts mekaniskt upp till ~0,38 av full bromskraft tills trycket åter laddats upp!
 *
 * OBS: Tidskonstanter, volymkvoter och tryckgränser är typvärden enligt ECE R13 / tunga europeiska lastbilar
 * och påverkar aldrig statisk laglighetskontroll.
 */

export const PNEUMATIC_MODEL = {
  /** Nominellt fullt arbetstryck i krets 1 & 2 [bar] */
  nominalPressure_bar: 10.5,
  /** Kompressorns tillslags- och frånslagstryck (regulator) [bar] */
  cutIn_bar: 9.4,
  cutOut_bar: 10.8,
  /** Varningsgräns för lågt bromstryck i hytten [bar] */
  lowWarning_bar: 6.0,
  /** Tryck där fjäderbromsen (parkerings-/nödbromscylindrarna) börjar ansättas mekaniskt [bar] */
  springBrakeStart_bar: 4.5,
  /** Tryck där fjäderbromsen är helt ansatt [bar] */
  springBrakeFull_bar: 2.8,
  /** Pneumatisk svälltidskonstant vid ansättning resp. lossning [s] */
  applyTau_s: 0.18,
  releaseTau_s: 0.14,
  /** Luftförbrukning ur tankarna per full bromsansättning (0 → 1) [bar] (med släp ~35 % högre p.g.a. släpkretsen) */
  airDropPerFullApply_bar: 0.58,
  trailerAirFactor: 1.35,
  /** Kompressorns laddningshastighet vid 1 500 rpm [bar/s] (skalas linjärt med rpm) */
  chargeRateAt1500Rpm_barPerS: 0.16,
  source: 'Typvärden för tungt 2-krets tryckluftsbromssystem enligt UNECE R13 (ej fordonsspecifik registeruppgift)',
} as const;

export interface PneumaticState {
  /** Aktuellt förrådstryck i lufttankarna [bar] */
  tankPressure_bar: number;
  /** Faktisk (fördröjd) bromsansättning i bromscylindrarna (0–1) */
  chamberDemand: number;
  /** Om kompressorn för närvarande laddar lufttankarna */
  compressorOn: boolean;
}

export interface PneumaticStepOut {
  state: PneumaticState;
  /** Effektiv bromsandel (0–1) inklusive tryckbegränsning och eventuell fjäderbroms */
  effectiveBrake: number;
  /** Lågtrycksvarning (< 6,0 bar) */
  lowPressureWarn: boolean;
  /** Fjäderbroms har gått in automatiskt p.g.a. luftbrist (< 4,5 bar) */
  springBrakeActive: boolean;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const initPneumatics = (pressure_bar: number = PNEUMATIC_MODEL.nominalPressure_bar): PneumaticState => ({
  tankPressure_bar: clamp(pressure_bar, 0, PNEUMATIC_MODEL.cutOut_bar),
  chamberDemand: 0,
  compressorOn: pressure_bar < PNEUMATIC_MODEL.cutIn_bar,
});

/**
 * Stega tryckluftsbromssystemet ett tidssteg `dt` [s].
 */
export function stepPneumatics(
  prev: PneumaticState,
  pedalBrake: number,
  rpm: number,
  hasTrailer: boolean,
  dt: number,
): PneumaticStepOut {
  const m = PNEUMATIC_MODEL;
  const cmd = clamp(pedalBrake, 0, 1);

  // 1. Första ordningens pneumatiska tryckuppbyggnad / tömning i bromscylindrarna
  const tau = cmd >= prev.chamberDemand ? m.applyTau_s : m.releaseTau_s;
  const alpha = dt > 0 ? 1 - Math.exp(-dt / Math.max(0.01, tau)) : 0;
  const nextChamber = clamp(prev.chamberDemand + (cmd - prev.chamberDemand) * alpha, 0, 1);

  // 2. Luftförbrukning när bromscylindrarna fylls på (positiv ökning av chamberDemand drar ny luft ur tanken)
  const dPos = Math.max(0, nextChamber - prev.chamberDemand);
  const trFactor = hasTrailer ? m.trailerAirFactor : 1;
  const consumed_bar = dPos * m.airDropPerFullApply_bar * trFactor;

  // 3. Kompressorregulator med hysteres (9,4 → 10,8 bar), skalad med motorvarvtalet
  let tank = Math.max(0, prev.tankPressure_bar - consumed_bar);
  let compressorOn = prev.compressorOn;
  if (tank <= m.cutIn_bar) compressorOn = true;
  else if (tank >= m.cutOut_bar) compressorOn = false;

  if (compressorOn && dt > 0) {
    const chargeRate = m.chargeRateAt1500Rpm_barPerS * clamp(rpm / 1500, 0.35, 1.65);
    tank = Math.min(m.cutOut_bar, tank + chargeRate * dt);
    if (tank >= m.cutOut_bar - 1e-4) compressorOn = false;
  }

  // 4. Tillgängligt kretstryck för färdbromsen samt automatisk fjäderbroms vid tryckfall < 4,5 bar
  const pressureCap = clamp(tank / 6.5, 0.15, 1);
  const serviceBrake = nextChamber * pressureCap;
  const springBrakeActive = tank < m.springBrakeStart_bar;
  const springBrake = springBrakeActive
    ? 0.38 * clamp((m.springBrakeStart_bar - tank) / (m.springBrakeStart_bar - m.springBrakeFull_bar), 0, 1)
    : 0;

  return {
    state: {
      tankPressure_bar: tank,
      chamberDemand: nextChamber,
      compressorOn,
    },
    effectiveBrake: clamp(Math.max(serviceBrake, springBrake), 0, 1),
    lowPressureWarn: tank < m.lowWarning_bar,
    springBrakeActive,
  };
}

// ============================================================================================================
// Släpvagnens 2-lednings tryckluftsbroms (DUOMATIC röd matningsledning + gul styrledning, UNECE R13 bilaga 10)
// ============================================================================================================

export type TrailerBrakeMode = 'ebs' | 'delayed';

export const TRAILER_PNEUMATIC_MODEL = {
  /** Nominellt förrådstryck i släpets lufttank (matas via röd ledning + backventil) [bar] */
  nominalTank_bar: 9.8,
  /** Gul styrledning – EBS-synkroniserad svälltid [s] resp. äldre/fördröjd pneumatisk släpbroms [s] */
  ebsApplyTau_s: 0.21,
  ebsReleaseTau_s: 0.16,
  delayedApplyTau_s: 0.46,
  delayedReleaseTau_s: 0.26,
  /** Lätt EBS-förinställning (predominance): släpet bromsar något tidigt/hårdare så ekipaget sträcks */
  ebsPredominanceGain: 1.04,
  /** Luftförbrukning i släpets tank per full ansättning [bar] och återfyllnadshastighet från röd ledning [bar/s] */
  airDropPerFullApply_bar: 0.42,
  supplyFillRate_barPerS: 0.55,
  /** Röd matningsledning under 4,5 bar → släpets relänödventil ansätter automatiskt full nödbroms! */
  breakawaySupply_bar: 4.5,
  /** Termisk kapacitet för 2-axlig centralaxelkärra [J/K] (~115 kg skivor/trummor × 460 J/(kg·K), UPPSKATTAD) */
  trailerBrakeThermalCap_JPerK: 52_900,
  source: 'Typvärden för 2-lednings släpvagnsbroms enligt UNECE R13 (bilaga 10 kompatibilitetskorridor, ej fordonsdata)',
} as const;

export interface TrailerPneumaticState {
  /** Tryck i släpets egna förrådstank [bar] */
  tankPressure_bar: number;
  /** Faktiskt bromstryck i släpets bromscylindrar (0–1) */
  chamberDemand: number;
}

export interface TrailerPneumaticStepOut {
  state: TrailerPneumaticState;
  /** Effektiv bromsandel (0–1) inklusive tryckbegränsning, predominance och eventuell nödbroms vid tryckbortfall */
  effectiveBrake: number;
  /** Automatisk nödbroms (brott/tryckfall på röda matningsledningen < 4,5 bar) */
  emergencyBrakeActive: boolean;
}

export const initTrailerPneumatics = (
  tankPressure_bar: number = TRAILER_PNEUMATIC_MODEL.nominalTank_bar,
): TrailerPneumaticState => ({
  tankPressure_bar: clamp(tankPressure_bar, 0, PNEUMATIC_MODEL.cutOut_bar),
  chamberDemand: 0,
});

/**
 * Stega släpets egen 2-lednings bromskrets (röd matningsledning + gul styrledning).
 * - I `'ebs'`-läge ger elektronisk styrning kort svälltid (0,21 s) och lätt förinställning (+4 %) som sträcker dragstången.
 * - I `'delayed'`-läge simuleras försenad pneumatisk släpventil (0,46 s), vilket ger tydlig påskjutning i början av en inbromsning!
 * - Om dragbilens röda matningsledning sjunker under 4,5 bar går släpets relänödventil in och bromsar med släpets egen tank.
 */
export function stepTrailerPneumatics(
  prev: TrailerPneumaticState,
  controlCmd: number,
  supplyPressure_bar: number,
  mode: TrailerBrakeMode,
  dt: number,
): TrailerPneumaticStepOut {
  const m = TRAILER_PNEUMATIC_MODEL;
  const cmd = clamp(controlCmd, 0, 1);
  const emergencyBrakeActive = supplyPressure_bar < m.breakawaySupply_bar;

  const tauApply = mode === 'delayed' ? m.delayedApplyTau_s : m.ebsApplyTau_s;
  const tauRel = mode === 'delayed' ? m.delayedReleaseTau_s : m.ebsReleaseTau_s;
  const targetCmd = emergencyBrakeActive ? 0.65 : cmd;
  const tau = targetCmd >= prev.chamberDemand ? tauApply : tauRel;
  const alpha = dt > 0 ? 1 - Math.exp(-dt / Math.max(0.01, tau)) : 0;
  const nextChamber = clamp(prev.chamberDemand + (targetCmd - prev.chamberDemand) * alpha, 0, 1);

  // Förbrukning ur släpets tank + backventilsmatning från dragbilens röda ledning
  const dPos = Math.max(0, nextChamber - prev.chamberDemand);
  let tank = Math.max(0, prev.tankPressure_bar - dPos * m.airDropPerFullApply_bar);
  if (!emergencyBrakeActive && supplyPressure_bar > tank && dt > 0) {
    tank = Math.min(supplyPressure_bar, tank + m.supplyFillRate_barPerS * dt);
  }

  const tankCap = clamp(tank / 6.5, 0.15, 1);
  const gain = !emergencyBrakeActive && mode === 'ebs' ? m.ebsPredominanceGain : 1.0;
  const effectiveBrake = clamp(nextChamber * tankCap * gain, 0, 1);

  return {
    state: { tankPressure_bar: tank, chamberDemand: nextChamber },
    effectiveBrake,
    emergencyBrakeActive,
  };
}

export interface BrakeCompatibilityResult {
  /** Styrtryck i gula ledningen p_m [bar] (t.ex. 4,5 bar vid kraftig inbromsning) */
  controlPressure_bar: number;
  /** Dragbilens bromskvot z_bil = F_broms,bil / (m_bil·g) */
  truckZ: number;
  /** Släpets bromskvot z_släp = F_broms,släp / (m_släp·g) */
  trailerZ: number;
  /** Ekipagets gemensamma retardation z_tåg */
  combinationZ: number;
  /** Resulterande längskraft i dragstången [kN]: > 0 = släpet sträcker (stabilt), < 0 = släpet skjuter på! */
  drawbarTension_kN: number;
  /** Kompatibilitetsbedömning enligt UNECE R13 bilaga 10 */
  status: 'ok' | 'push' | 'overbrake';
  note: string;
}

/**
 * Analytisk bromskompatibilitet dragbil–släp enligt UNECE R13 bilaga 10 vid styrtryck `controlPressure_bar` (0,5–6,5 bar).
 * Vid p_m = 6,5 bar motsvarar normalfullbromsning z ≈ 0,55 (bil) resp. z ≈ 0,55 + predominance (släp).
 * Retunerar null om massor saknas eller ≤ 0.
 */
export function analyzeBrakeCompatibility(
  truckMass_kg: number,
  trailerMass_kg: number,
  controlPressure_bar = 4.5,
  mode: TrailerBrakeMode = 'ebs',
): BrakeCompatibilityResult | null {
  if (!(truckMass_kg > 0) || !(trailerMass_kg > 0)) return null;
  const pm = clamp(controlPressure_bar, 0.5, 6.5);
  // UNECE R13 bilaga 10: tröskeltryck ~0,4–0,6 bar, nominell linjär lutning mot z = 0,55 vid 6,5 bar
  const norm = clamp((pm - 0.5) / 6.0, 0, 1);
  const truckZ = 0.55 * norm;
  // EBS ger lätt förinställning (+0,03 i z → sträcker ekipaget); fördröjd/underbromsad släpkrets ger −0,12 i z → påskjutning!
  const trailerZ = clamp(mode === 'ebs' ? 0.58 * norm : 0.43 * norm, 0, 0.65);
  const totMass = truckMass_kg + trailerMass_kg;
  const combinationZ = (truckMass_kg * truckZ + trailerMass_kg * trailerZ) / totMass;
  // Kraft i dragstången: F_drag = m_släp · g · (z_släp − z_tåg)  (> 0 = släpet håller tillbaka och sträcker ekipaget!)
  const drawbarTension_kN = (trailerMass_kg * 9.80665 * (trailerZ - combinationZ)) / 1000;
  const diffZ = trailerZ - truckZ;
  const status: BrakeCompatibilityResult['status'] =
    diffZ < -0.05 ? 'push' : diffZ > 0.1 ? 'overbrake' : 'ok';
  const note =
    status === 'push'
      ? 'Släpet skjuter på dragkroken under inbromsning – ökad knäckningsrisk i kurva/halka!'
      : status === 'overbrake'
        ? 'Släpet över-bromsar kraftigt – risk för tidig släphjulslåsning och ökad bromsvärme på kärran.'
        : 'Inom UNECE R13 bilaga 10 kompatibilitetskorridor – lätt sträckande kraft i dragstången.';
  return {
    controlPressure_bar: pm,
    truckZ,
    trailerZ,
    combinationZ,
    drawbarTension_kN,
    status,
    note,
  };
}

