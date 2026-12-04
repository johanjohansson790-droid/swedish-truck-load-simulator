/**
 * Kontrollvägning i spelet.
 *
 * "Verkligheten" är ett stickprov inom fordonsprofilens dokumenterade osäkerheter: tomvikt per axel, boggiandel,
 * lastutrymmets läge, varje kollis massa och läge. Det är samma fördelningar som osäkerhetsbanden i analysen, så
 * en last som analysen visar som "inom gräns" (hela bandet under gränsen) klarar vägningen i minst ~97,5 % av fallen
 * per kontroll. "Nära gräns" betyder verklig risk.
 *
 * Överlastavgift beräknas enligt lag (1972:435) om överlastavgift, lydelse t.o.m. SFS 2024:1090
 * (docs/sources/overlastavgift_lag1972-435_2026-11-28.txt):
 *  2 § Axel/boggi/trippelaxel: överlasten avrundas nedåt till hela 100 kg, därefter dras 1 000 kg per axel
 *      (boggi = 2 axlar → 2 000 kg, se förarbetena i docs/sources/overlastavgift_forarbeten_utdrag_2026-11-28.txt).
 *      Grundbelopp 2 000 kr + progressiv avgift per enhet: 400/600/800/1 000 kr per 100 kg för delarna
 *      100–2 000, 2 100–4 000, 4 100–6 000 och 6 100 kg och däröver.
 *  3 § Bruttovikt (fordon utan släp): överlasten fördelas lika på fordonets axlar, avrundas nedåt till hela 100 kg
 *      och minskas med 500 kg per axel; grundbelopp och samma tabell.
 *  5 § Om både axel-/boggitryck och bruttovikt överskridits tas det högsta beloppet ut.
 * Högsta tillåtna värde = lägsta av vägens gräns (bärighetsklass) och fordonets garanterade/registrerade värde (1 §).
 *
 * Förenklingar (spelet): överskrids både en axel inom en boggi och boggin räknas båda som egna enheter (lagtextens
 * ordalydelse "för varje axel, boggi eller trippelaxel"). Återfall (5 § andra stycket), nedsättning (8 §) och böter
 * enligt trafikförordningen ingår inte. Vågens upplösning antas vara 10 kg.
 */
import { analyze, exceedsAnyLimit, perturbedSolve } from '../analysis';
import { itemsToLoads, type RoadClass } from '../cargo/scenario';
import type { CargoItem } from '../cargo/types';
import type { PointLoad } from '../physics/types';
import { mulberry32 } from '../physics/uncertainty';
import { nToKg } from '../physics/units';
import { evaluate, type Check, type Evaluation } from '../regulations/evaluate';
import type { VehicleProfile } from '../vehicles/types';

/** Vågens upplösning [kg] – spelantagande */
export const SCALE_RESOLUTION_KG = 10;

export const FEE = {
  base: 2000,
  axleDeductionPerAxle: 1000,
  grossDeductionPerAxle: 500,
  /** [övre gräns för delen (kg, inklusive), kr per 100 kg] */
  brackets: [
    [2000, 400],
    [4000, 600],
    [6000, 800],
    [Infinity, 1000],
  ] as [number, number][],
  source: 'Lag (1972:435) om överlastavgift 2, 3 och 5 §§, lydelse t.o.m. SFS 2024:1090',
} as const;

/** Avgift [kr] för en avgiftspliktig överlast (hela 100-tal kg) enligt tabellen i 2 § – progressivt per del. */
export function tableFee(chargeableKg: number): number {
  let rest = Math.max(0, Math.floor(chargeableKg / 100)) * 100;
  let lower = 0;
  let fee = 0;
  for (const [upper, rate] of FEE.brackets) {
    if (rest <= 0) break;
    const part = Math.min(rest, upper - lower);
    fee += (part / 100) * rate;
    rest -= part;
    lower = upper;
  }
  return fee;
}

const floor100 = (kg: number) => (kg > 0 ? Math.floor(kg / 100 + 1e-9) * 100 : 0);

export interface FeeLine {
  label: string;
  overKg: number;
  roundedKg: number;
  deductionKg: number;
  chargeableKg: number;
  fee: number;
}

export interface OverloadFee {
  /** Avgift att betala [kr] (det högsta av axel- och bruttoberäkningen, 5 §) */
  total: number;
  axleBased: number;
  grossBased: number;
  basis: 'axle' | 'gross' | null;
  axleLines: FeeLine[];
  grossLines: FeeLine[];
  /** Enheter vars gräns är okänd – kan inte fastställas */
  unknown: string[];
}

export interface OverloadUnit {
  label: string;
  overKg: number;
  /** Antal axlar i enheten (1 = axel, 2 = boggi, 3 = trippelaxel) */
  axles: number;
}

/** Ren beräkning enligt 2, 3 och 5 §§ (se modulens kommentar). */
export function feeFromOverloads(units: OverloadUnit[], gross: { overKg: number; nAxles: number } | null): OverloadFee {
  const axleLines: FeeLine[] = units
    .filter((u) => u.overKg > 0)
    .map((u) => {
      const roundedKg = floor100(u.overKg);
      const deductionKg = FEE.axleDeductionPerAxle * u.axles;
      const chargeableKg = Math.max(0, roundedKg - deductionKg);
      return { label: u.label, overKg: u.overKg, roundedKg, deductionKg, chargeableKg, fee: tableFee(chargeableKg) };
    });
  const axleCharge = axleLines.some((l) => l.chargeableKg > 0);
  const axleBased = axleCharge ? FEE.base + axleLines.reduce((s, l) => s + l.fee, 0) : 0;

  const grossLines: FeeLine[] = [];
  if (gross && gross.overKg > 0 && gross.nAxles > 0) {
    const per = gross.overKg / gross.nAxles;
    for (let k = 0; k < gross.nAxles; k++) {
      const roundedKg = floor100(per);
      const chargeableKg = Math.max(0, roundedKg - FEE.grossDeductionPerAxle);
      grossLines.push({
        label: `Bruttovikt, axel ${k + 1} av ${gross.nAxles}`,
        overKg: per,
        roundedKg,
        deductionKg: FEE.grossDeductionPerAxle,
        chargeableKg,
        fee: tableFee(chargeableKg),
      });
    }
  }
  const grossCharge = grossLines.some((l) => l.chargeableKg > 0);
  const grossBased = grossCharge ? FEE.base + grossLines.reduce((s, l) => s + l.fee, 0) : 0;
  const total = Math.max(axleBased, grossBased);
  return {
    total,
    axleBased,
    grossBased,
    basis: total === 0 ? null : axleBased >= grossBased ? 'axle' : 'gross',
    axleLines,
    grossLines,
    unknown: [],
  };
}

/** Avgift utifrån en regelutvärdering av vägda värden. */
export function overloadFee(v: VehicleProfile, ev: Evaluation, lifted: string[]): OverloadFee {
  const byId = new Map(ev.checks.map((c) => [c.id, c]));
  const unknown: string[] = [];
  const minLimit = (...cs: (Check | undefined)[]) => {
    const ls = cs.filter((c): c is Check => !!c && c.limit !== null && c.status !== 'indeterminate').map((c) => c.limit!);
    return ls.length ? Math.min(...ls) : null;
  };
  const anyIndet = (...cs: (Check | undefined)[]) => cs.some((c) => c?.status === 'indeterminate');
  const units: OverloadUnit[] = [];
  for (const a of v.axles) {
    if (lifted.includes(a.id)) continue;
    const legal = byId.get(`legal.axle.${a.id}`);
    const tech = byId.get(`tech.axle.${a.id}`);
    const limit = minLimit(legal, tech);
    const value = (legal ?? tech)?.value.nominal;
    if (value === undefined) continue;
    if (limit === null) {
      unknown.push(`Axeltryck ${a.id}`);
      continue;
    }
    if (anyIndet(legal)) unknown.push(`Axeltryck ${a.id}`);
    units.push({ label: `Axeltryck ${a.id}`, overKg: value - limit, axles: 1 });
  }
  for (const g of v.groups) {
    const rawLegal = byId.get(`legal.group.${g.id}`);
    // ≥ 2,0 m (två enkelaxlar enligt lag 2001:559) ger bara en vägledande rad – ingen juridisk grupp att avgiftsbelägga
    const legal = rawLegal?.category === 'advisory' ? undefined : rawLegal;
    const tech = byId.get(`tech.group.${g.id}`);
    if (!legal && !tech) continue;
    const active = g.axleIds.filter((id) => !lifted.includes(id)).length;
    if (active < 2) continue;
    const limit = minLimit(legal, tech);
    const value = (legal ?? tech)!.value.nominal;
    const label = `${active >= 3 ? 'Trippelaxeltryck' : 'Boggitryck'} ${g.axleIds.filter((id) => !lifted.includes(id)).join('+')}`;
    if (limit === null) {
      if (legal) unknown.push(label);
      continue;
    }
    if (anyIndet(legal)) unknown.push(label);
    units.push({ label, overKg: value - limit, axles: active });
  }
  const grossChecks = ev.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross'));
  const grossLimit = minLimit(...grossChecks);
  const grossValue = grossChecks[0]?.value.nominal ?? 0;
  if (grossChecks.length && (grossLimit === null || grossChecks.some((c) => c.category === 'legal' && c.status === 'indeterminate'))) {
    unknown.push('Bruttovikt');
  }
  const realAxles = v.axles.filter((a) => !a.coupling && !lifted.includes(a.id)).length;
  const fee = feeFromOverloads(
    units,
    grossLimit === null || realAxles === 0 ? null : { overKg: grossValue - grossLimit, nAxles: realAxles },
  );
  return { ...fee, unknown };
}

export interface TrainOverloadFeeInput {
  /** Överlast på fordonstågets samlade bruttovikt [kg] (≤ 0 om inom tågvikt) */
  trainOverKg: number;
  /** Totalt antal axlar i fordonståget */
  totalTrainAxles: number;
  /** Dragbilens eventuella egna bruttoviktsöverlast [kg] */
  truckOverKg: number;
  /** Antal axlar på dragbilen */
  truckAxles: number;
  /** Släpets eventuella egna bruttoviktsöverlast [kg] */
  trailerOverKg: number;
  /** Antal axlar på släpet */
  trailerAxles: number;
}

export interface TrainOverloadFee {
  /** Avgift att betala [kr] enligt 4 § (det högsta av tågberäkningen och summan per fordon) */
  total: number;
  trainBased: number;
  perVehicleSum: number;
  truckFee: number;
  trailerFee: number;
  basis: 'train' | 'vehicles' | null;
  trainLines: FeeLine[];
  source: string;
}

/**
 * Överlastavgift för fordonståg enligt lag (1972:435) om överlastavgift 4 § (lydelse t.o.m. SFS 2024:1090):
 *  - Första stycket: har tågets högsta tillåtna bruttovikt överskridits, fördelas överlasten lika på tågets axlar
 *    och beräknas enligt 3 § (avrundat nedåt till hela 100 kg, −500 kg per axel, grundbelopp 2 000 kr + tabellen).
 *  - Andra stycket: har högsta tillåtna bruttovikt överskridits även för ett eller flera i tåget ingående fordon,
 *    beräknas i stället avgift för varje fordon för sig om det sammanlagda beloppet därvid blir högre.
 */
export function trainOverloadFee(inp: TrainOverloadFeeInput): TrainOverloadFee {
  const trainCalc =
    inp.trainOverKg > 0 && inp.totalTrainAxles > 0
      ? feeFromOverloads([], { overKg: inp.trainOverKg, nAxles: inp.totalTrainAxles })
      : null;
  const truckCalc =
    inp.truckOverKg > 0 && inp.truckAxles > 0
      ? feeFromOverloads([], { overKg: inp.truckOverKg, nAxles: inp.truckAxles })
      : null;
  const trailerCalc =
    inp.trailerOverKg > 0 && inp.trailerAxles > 0
      ? feeFromOverloads([], { overKg: inp.trailerOverKg, nAxles: inp.trailerAxles })
      : null;

  const trainBased = trainCalc?.grossBased ?? 0;
  const truckFee = truckCalc?.grossBased ?? 0;
  const trailerFee = trailerCalc?.grossBased ?? 0;
  const perVehicleSum = truckFee + trailerFee;
  const total = Math.max(trainBased, perVehicleSum);
  return {
    total,
    trainBased,
    perVehicleSum,
    truckFee,
    trailerFee,
    basis: total === 0 ? null : perVehicleSum > trainBased ? 'vehicles' : 'train',
    trainLines: trainCalc?.grossLines ?? [],
    source: 'Lag (1972:435) om överlastavgift 3–4 §§, lydelse t.o.m. SFS 2024:1090',
  };
}

export interface FullTrainOverloadFeeInput {
  /** Överlast på fordonstågets samlade bruttovikt [kg] (4 § 1 st.) */
  trainOverKg: number;
  /** Totalt antal aktiva axlar i fordonståget */
  totalTrainAxles: number;
  /** Bruttoviktsöverlast per enskilt ingående fordon (4 § 2 st.) */
  vehicleGrossOverloads: { label: string; overKg: number; axles: number }[];
  /** Samtliga axel-, boggi- och trippelaxelöverlaster i tåget (2 §) */
  axleAndGroupUnits: OverloadUnit[];
}

export interface FullTrainOverloadFee extends TrainOverloadFee {
  /** Sammanlagd avgift enligt 2 § (axel, boggi, trippelaxel över alla ingående fordon) */
  axleBased: number;
  /** Styrande beräkningsgrund enligt 5 § */
  governingBasis: 'axle' | 'train' | 'vehicles' | null;
  axleLines: FeeLine[];
}

/**
 * Fullständig överlastavgift för fordonståg (inkl. flerledade HCT-tåg) enligt lag (1972:435) 2–5 §§:
 *  - 2 §: axel-, boggi- och trippelaxelöverlaster över dragfordon, dolly och samtliga släp;
 *  - 4 § 1 st. (via 3 §): tågets bruttoviktsöverlast fördelad lika på tågets samtliga axlar (−500 kg/axel);
 *  - 4 § 2 st.: summa av 3 § per ingående fordon om det blir högre än 4 § 1 st.;
 *  - 5 §: högsta beloppet av axel-/gruppberäkningen (2 §) och bruttoviktsberäkningen (4 §) tas ut.
 */
export function fullTrainOverloadFee(inp: FullTrainOverloadFeeInput): FullTrainOverloadFee {
  const trainCalc =
    inp.trainOverKg > 0 && inp.totalTrainAxles > 0
      ? feeFromOverloads([], { overKg: inp.trainOverKg, nAxles: inp.totalTrainAxles })
      : null;
  const trainBased = trainCalc?.grossBased ?? 0;

  let truckFee = 0;
  let trailerFee = 0;
  let perVehicleSum = 0;
  for (let i = 0; i < inp.vehicleGrossOverloads.length; i++) {
    const veh = inp.vehicleGrossOverloads[i]!;
    if (veh.overKg <= 0 || veh.axles <= 0) continue;
    const f = feeFromOverloads([], { overKg: veh.overKg, nAxles: veh.axles }).grossBased;
    perVehicleSum += f;
    if (i === 0) truckFee += f;
    else trailerFee += f;
  }

  const grossMax = Math.max(trainBased, perVehicleSum);
  const axleCalc = feeFromOverloads(inp.axleAndGroupUnits, null);
  const axleBased = axleCalc.axleBased;
  const total = Math.max(axleBased, grossMax);

  const basis: 'train' | 'vehicles' | null =
    grossMax === 0 ? null : perVehicleSum > trainBased ? 'vehicles' : 'train';
  const governingBasis: 'axle' | 'train' | 'vehicles' | null =
    total === 0 ? null : axleBased >= grossMax ? 'axle' : perVehicleSum > trainBased ? 'vehicles' : 'train';

  return {
    total,
    trainBased,
    perVehicleSum,
    truckFee,
    trailerFee,
    basis,
    trainLines: trainCalc?.grossLines ?? [],
    axleBased,
    governingBasis,
    axleLines: axleCalc.axleLines,
    source: 'Lag (1972:435) om överlastavgift 2–5 §§, lydelse t.o.m. SFS 2024:1090',
  };
}

export interface AxleReading {
  id: string;
  label: string;
  lifted: boolean;
  /** Vågens avläsning [kg] */
  kg: number;
  /** Simulatorns beräknade (nominella) värde [kg] */
  calculated: number;
}

export interface Weighing {
  seed: number;
  axles: AxleReading[];
  groups: { id: string; label: string; kg: number; calculated: number }[];
  gross: { kg: number; calculated: number };
  /** Regelutvärdering av de vägda värdena (utan osäkerhetsband) */
  evaluation: Evaluation;
  /** Kända gränser som överskrids vid vägningen */
  over: Check[];
  fee: OverloadFee;
}

const round = (kg: number) => Math.round(kg / SCALE_RESOLUTION_KG) * SCALE_RESOLUTION_KG;

/** Väg fordonet: ett stickprov av verkligheten (frö = försök), avläst axel för axel. */
export function weigh(
  v: VehicleProfile,
  items: CargoItem[],
  o: { roadClass: RoadClass; lifted: string[]; extraLoads?: PointLoad[] },
  seed: number,
): Weighing | null {
  const nominal = analyze(v, items, { ...o, samples: 0 });
  if (!nominal.solve) return null;
  const loads = o.extraLoads?.length ? [...itemsToLoads(v, items), ...o.extraLoads] : itemsToLoads(v, items);
  const r = perturbedSolve(v, loads, { ...o }, mulberry32(seed));
  if (!r || !r.valid) return null;
  const axles: AxleReading[] = r.axles.map((a) => {
    const lifted = o.lifted.includes(a.id);
    return {
      id: a.id,
      label: v.axles.find((x) => x.id === a.id)!.label,
      lifted,
      kg: lifted ? 0 : round(nToKg(a.loadN)),
      calculated: nominal.axles.find((x) => x.id === a.id)?.load ?? 0,
    };
  });
  const kgOf = (id: string) => axles.find((a) => a.id === id)?.kg ?? 0;
  const calcOf = (id: string) => axles.find((a) => a.id === id)?.calculated ?? 0;
  const groups = v.groups
    .map((g) => ({ g, ids: g.axleIds.filter((id) => !o.lifted.includes(id)) }))
    .filter((x) => x.ids.length >= 2)
    .map(({ g, ids }) => ({ id: g.id, label: `${ids.join('+')}`, kg: ids.reduce((s, id) => s + kgOf(id), 0), calculated: ids.reduce((s, id) => s + calcOf(id), 0) }));
  const grossKg = axles.reduce((s, a) => s + a.kg, 0);
  const cargo = items.filter((i) => i.loaded).reduce((s, i) => s + i.mass, 0);
  const axleLoads = Object.fromEntries(axles.map((a) => [a.id, { nominal: a.kg, low: a.kg, high: a.kg }]));
  const evaluation = evaluate({
    vehicle: v,
    roadClass: o.roadClass,
    lifted: o.lifted,
    axleLoads,
    gross: { nominal: grossKg, low: grossKg, high: grossKg },
    payload: { nominal: cargo, low: cargo, high: cargo },
    physicallyValid: true,
  });
  const over = evaluation.checks.filter((c) => c.category !== 'advisory' && !c.isMinimum && c.limit !== null && c.status === 'over');
  return {
    seed,
    axles,
    groups,
    gross: { kg: grossKg, calculated: nominal.gross.nominal },
    evaluation,
    over,
    fee: overloadFee(v, evaluation, o.lifted),
  };
}

/** Sannolikhet för överlast vid vägning, skattad med n stickprov (samma modell som weigh()). */
export function overloadProbability(
  v: VehicleProfile,
  items: CargoItem[],
  o: { roadClass: RoadClass; lifted: string[]; extraLoads?: PointLoad[] },
  n = 400,
  seed = 7,
): number {
  const rng = mulberry32(seed);
  const loads = o.extraLoads?.length ? [...itemsToLoads(v, items), ...o.extraLoads] : itemsToLoads(v, items);
  let over = 0;
  let valid = 0;
  for (let k = 0; k < n; k++) {
    const r = perturbedSolve(v, loads, { ...o }, rng);
    if (!r || !r.valid) continue;
    valid++;
    if (exceedsAnyLimit(v, r, o)) over++;
  }
  return valid ? over / valid : NaN;
}

export interface MergeTrainOptions {
  /** Vägda fordonstågets totala bruttovikt [kg] */
  trainGrossKg?: number;
  /** Beräknad nominell bruttovikt för hela fordonståget [kg] */
  trainGrossCalculated?: number;
  /** Överlast på fordonstågets bruttovikt [kg] (lag 1972:435 4 § 1 st.) */
  trainOverKg?: number;
  /** Totalt antal verkliga aktiva axlar i tåget */
  totalTrainAxles?: number;
  /** Aktiva verkliga axlar på dragbilen */
  truckAxles?: number;
  /** Verkliga axlar på släpet */
  trailerAxles?: number;
  /** Dragbilens egna bruttoviktsöverlast [kg] */
  truckGrossOverKg?: number;
  /** Släpets egna bruttoviktsöverlast [kg] */
  trailerGrossOverKg?: number;
  /** Ytterligare fordonstågskontroller (t.ex. tågvikt 4 kap. 12 § / teknisk tågvikt / 4 kap. 13 §) */
  trainChecks?: Check[];
}

function grossOverFromChecks(checks: Check[]): number {
  let max = 0;
  for (const c of checks) {
    if (c.category === 'advisory' || c.isMinimum || c.limit === null) continue;
    if (!c.id.includes('gross')) continue;
    const over = c.value.nominal - c.limit;
    if (over > max) max = over;
  }
  return max;
}

/**
 * Slå ihop kontrollvägning av dragbil (`w1`) och tillkopplat typsläp (`w2`) så att både
 * släpets vägda axlar, axelgrupper (boggi/trippel), tågvikt (4 §) och en gemensam
 * lag (1972:435) 2–5 §§ överlastavgift (ett grundbelopp 2 000 kr) följer med i `WeighingReport`.
 */
export function mergeWeighings(w1: Weighing, w2: Weighing, trainOpts?: MergeTrainOptions): Weighing {
  const trailerAxles = w2.axles
    .filter((a) => w2.evaluation.checks.some((c) => c.id === `legal.axle.${a.id}` || c.id === `tech.axle.${a.id}`))
    .map((a) => ({ ...a, id: `Släp ${a.id}` }));
  const trailerGroups = w2.groups.map((g) => ({
    ...g,
    id: `Släp ${g.id}`,
    label: `Släp ${g.label}`,
  }));
  const hasTrainGross = trainOpts?.trainGrossKg != null;
  const truckChecks: Check[] = hasTrainGross
    ? w1.evaluation.checks.map((c) =>
        c.category !== 'advisory' && c.id.includes('gross')
          ? { ...c, id: `truck.${c.id.replace(/gross/gi, 'total')}`, label: `Dragbil: ${c.label}` }
          : c,
      )
    : w1.evaluation.checks;
  const trailerChecks: Check[] = w2.evaluation.checks.map((c) => {
    if (c.id.startsWith('legal.axle.')) {
      return { ...c, id: `legal.axle.Släp ${c.id.slice('legal.axle.'.length)}`, label: `Släp: ${c.label}` };
    }
    if (c.id.startsWith('tech.axle.')) {
      return { ...c, id: `tech.axle.Släp ${c.id.slice('tech.axle.'.length)}`, label: `Släp: ${c.label}` };
    }
    if (c.id.startsWith('legal.group.')) {
      return { ...c, id: `legal.group.Släp ${c.id.slice('legal.group.'.length)}`, label: `Släp: ${c.label}` };
    }
    if (c.id.startsWith('tech.group.')) {
      return { ...c, id: `tech.group.Släp ${c.id.slice('tech.group.'.length)}`, label: `Släp: ${c.label}` };
    }
    // Byt namn på släpets bruttoviktskontroller så de inte blandas ihop med tågets/dragbilens bruttogräns i WeighingReport
    return { ...c, id: `trailer.${c.id.replace(/gross/gi, 'total')}`, label: `Släp: ${c.label}` };
  });
  const extraTrainChecks = trainOpts?.trainChecks ?? [];
  const trainOverChecks = extraTrainChecks.filter(
    (c) => c.category !== 'advisory' && !c.isMinimum && c.limit !== null && c.status === 'over',
  );

  // Gemensam 2–5 §§ överlastavgift för fordonståget: ett enda grundbelopp (2 000 kr) + 4 § tågviktsprövning
  const axleUnits: OverloadUnit[] = [
    ...w1.fee.axleLines.map((l) => ({
      label: `Dragbil ${l.label}`,
      overKg: l.overKg,
      axles: Math.max(1, Math.round(l.deductionKg / 1000)),
    })),
    ...w2.fee.axleLines.map((l) => ({
      label: `Släp ${l.label}`,
      overKg: l.overKg,
      axles: Math.max(1, Math.round(l.deductionKg / 1000)),
    })),
  ];
  const truckAxles =
    trainOpts?.truckAxles ??
    w1.axles.filter(
      (a) => !a.lifted && w1.evaluation.checks.some((c) => c.id === `legal.axle.${a.id}` || c.id === `tech.axle.${a.id}`),
    ).length;
  const trailerAxleCount = trainOpts?.trailerAxles ?? trailerAxles.length;
  const truckGrossOverKg = trainOpts?.truckGrossOverKg ?? grossOverFromChecks(w1.evaluation.checks);
  const trailerGrossOverKg = trainOpts?.trailerGrossOverKg ?? grossOverFromChecks(w2.evaluation.checks);
  const trainOverKg = trainOpts?.trainOverKg ?? 0;
  const totalTrainAxles = trainOpts?.totalTrainAxles ?? truckAxles + trailerAxleCount;

  const fullFee = fullTrainOverloadFee({
    trainOverKg,
    totalTrainAxles,
    vehicleGrossOverloads: [
      { label: 'Dragbil', overKg: truckGrossOverKg, axles: truckAxles },
      { label: 'Släp', overKg: trailerGrossOverKg, axles: trailerAxleCount },
    ],
    axleAndGroupUnits: axleUnits,
  });

  const combinedGrossLines: FeeLine[] =
    fullFee.governingBasis === 'train'
      ? fullFee.trainLines
      : [
          ...w1.fee.grossLines.map((l) => ({ ...l, label: `Dragbil ${l.label}` })),
          ...w2.fee.grossLines.map((l) => ({ ...l, label: `Släp ${l.label}` })),
        ];

  return {
    ...w1,
    axles: [...w1.axles, ...trailerAxles],
    groups: [...w1.groups, ...trailerGroups],
    gross: hasTrainGross
      ? { kg: trainOpts!.trainGrossKg!, calculated: trainOpts!.trainGrossCalculated ?? trainOpts!.trainGrossKg! }
      : w1.gross,
    evaluation: {
      ...w1.evaluation,
      checks: [...truckChecks, ...trailerChecks, ...extraTrainChecks],
    },
    over: [...w1.over, ...w2.over.map((c) => ({ ...c, label: `Släp: ${c.label}` })), ...trainOverChecks],
    fee: {
      total: fullFee.total,
      axleBased: fullFee.axleBased,
      grossBased: Math.max(fullFee.trainBased, fullFee.perVehicleSum),
      basis: fullFee.total === 0 ? null : fullFee.governingBasis === 'axle' ? 'axle' : 'gross',
      axleLines: fullFee.axleLines,
      grossLines: combinedGrossLines,
      unknown: [...w1.fee.unknown, ...w2.fee.unknown],
    },
  };
}
