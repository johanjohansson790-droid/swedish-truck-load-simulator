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
