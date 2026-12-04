/**
 * Svenska viktbestämmelser – DATA. Separat från logiken (evaluate.ts).
 *
 * PRIMÄRKÄLLA: Trafikförordning (1998:1276) i lydelse t.o.m. SFS 2026:1052,
 * 4 kap. 12 § (axel-, boggi-, trippelaxeltryck) samt bilaga 1–4 (bruttoviktstabeller).
 * Hämtad 2026-11-27 från riksdagen.se. Ordagrant utdrag: docs/sources/trafikforordningen_4kap_bilagor_2026-11-27.txt
 *
 * Kontrollera mot ny lydelse vid varje förordningsändring (se "Ändrad: t.o.m. SFS ..." på riksdagen.se).
 */
import type { RoadClass } from '../cargo/scenario';

export type RuleVerification = 'primary' | 'secondary' | 'derived' | 'unverified';

export interface RuleSource {
  verification: RuleVerification;
  ref: string;
  url?: string;
  note?: string;
}

export interface Band {
  /** Undre gräns för axelavstånd [m], inklusive */
  from: number;
  /** Övre gräns [m], exklusive (Infinity = ingen) */
  to: number;
  /** Gräns per bärighetsklass [kg]. null = ej angiven → obestämd */
  limit: Record<RoadClass, number | null>;
  /** Förhöjd gräns om villkoret (se RAISED_CONDITION_TEXT) är uppfyllt */
  raised?: Partial<Record<RoadClass, number>>;
  source: RuleSource;
}

export const SFS_VERSION = 'SFS 1998:1276 i lydelse t.o.m. SFS 2026:1052 (hämtad 2026-11-27)';
const TRF_URL =
  'https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/trafikforordning-19981276_sfs-1998-1276/';
const src = (ref: string, note?: string): RuleSource => ({
  verification: 'primary',
  ref: `TrF ${ref}; ${SFS_VERSION}`,
  url: TRF_URL,
  note,
});

/**
 * Definitioner ur lag (2001:559) om vägtrafikdefinitioner 2 § (ändrad t.o.m. SFS 2017:360, hämtad 2026-12-01).
 * Ordagrant utdrag: docs/sources/vagtrafikdefinitioner_lag2001-559_2026-12-01.txt
 *  Boggi: "Två hjulaxlar på ett fordon med ett inbördes avstånd som är mindre än 2 meter."
 *  Trippelaxel: "Tre hjulaxlar på ett fordon med ett inbördes avstånd mellan den första och den tredje axeln som är
 *  mindre än 5 meter."
 * Två axlar med minst 2 m respektive tre axlar med minst 5 m mellan första och tredje axeln är alltså ingen boggi
 * respektive trippelaxel. Lag (1972:435) om överlastavgift 1 a § hänvisar till samma definitioner.
 */
export const VTD_VERSION = 'SFS 2001:559 ändrad t.o.m. SFS 2017:360 (hämtad 2026-12-01)';
const VTD_URL =
  'https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-2001559-om-vagtrafikdefinitioner_sfs-2001-559/';
export const AXLE_GROUP_DEFINITION: {
  /** Boggi: inbördes avstånd mindre än detta [m] */
  bogieSpacingBelow_m: number;
  /** Trippelaxel: avstånd mellan första och tredje axeln mindre än detta [m] */
  tripleSpanBelow_m: number;
  source: RuleSource;
} = {
  bogieSpacingBelow_m: 2,
  tripleSpanBelow_m: 5,
  source: { verification: 'primary', ref: `Lag (2001:559) om vägtrafikdefinitioner 2 §; ${VTD_VERSION}`, url: VTD_URL },
};

export const RAISED_CONDITION_TEXT =
  'Drivaxeln är försedd med dubbelmonterade hjul och luftfjädring eller likvärdig fjädring, eller varje drivaxel är försedd med dubbelmonterade hjul och vikten inte överstiger 9,5 ton på någon axel.';

export const AXLE_LIMITS: { nonDriven: Record<RoadClass, number>; driven: Record<RoadClass, number>; source: RuleSource } = {
  nonDriven: { BK1: 10000, BK2: 10000, BK3: 8000, BK4: 10000 },
  driven: { BK1: 11500, BK2: 10000, BK3: 8000, BK4: 11500 },
  source: src('4 kap. 12 § första stycket 1'),
};

const all = (a: number, b: number, c: number, d: number) => ({ BK1: a, BK2: b, BK3: c, BK4: d });

export const BOGIE_BANDS: Band[] = [
  { from: 0, to: 1.0, limit: all(11500, 11500, 11500, 11500), source: src('4 kap. 12 § första stycket 2 a') },
  { from: 1.0, to: 1.3, limit: all(16000, 16000, 12000, 16000), source: src('4 kap. 12 § första stycket 2 b') },
  {
    from: 1.3,
    to: 1.8,
    limit: all(18000, 16000, 12000, 18000),
    raised: { BK1: 19000, BK4: 19000 },
    source: src('4 kap. 12 § första stycket 2 c–d'),
  },
  { from: 1.8, to: Infinity, limit: all(20000, 16000, 12000, 20000), source: src('4 kap. 12 § första stycket 2 e') },
];

export const TRIPLE_BANDS: Band[] = [
  { from: 0, to: 2.6, limit: all(21000, 20000, 13000, 21000), source: src('4 kap. 12 § första stycket 3 a') },
  { from: 2.6, to: 4.4, limit: all(24000, 22000, 13000, 24000), source: src('4 kap. 12 § första stycket 3 b') },
  { from: 4.4, to: 4.7, limit: all(25000, 22000, 13000, 25000), source: src('4 kap. 12 § första stycket 3 c') },
  { from: 4.7, to: Infinity, limit: all(26000, 22000, 13000, 26000), source: src('4 kap. 12 § första stycket 3 d') },
];

/** Bygg band ur [övre gräns (exkl.), ton]-par. Första bandet börjar på 0, sista fortsätter till ∞. */
function table(c: RoadClass, rows: [number, number][], last: number, ref: string): Band[] {
  const out: Band[] = [];
  let from = 0;
  for (const [to, t] of rows) {
    out.push({ from, to, limit: one(c, t * 1000), source: src(ref) });
    from = to;
  }
  out.push({ from, to: Infinity, limit: one(c, last * 1000), source: src(ref) });
  return out;
}
function one(c: RoadClass, v: number): Record<RoadClass, number | null> {
  return { BK1: c === 'BK1' ? v : null, BK2: c === 'BK2' ? v : null, BK3: c === 'BK3' ? v : null, BK4: c === 'BK4' ? v : null };
}

// Bilaga 1 (BK1)
const BK1_ROWS: [number, number][] = [
  [1.0, 11.5], [1.3, 16], [1.8, 18], [2.0, 20], [2.6, 21], [4.4, 24], [4.7, 25], [5.2, 26], [5.4, 27], [5.6, 28],
  [5.8, 29], [6.0, 30], [6.2, 31], [8.25, 32], [8.5, 33], [8.75, 34], [9.0, 35], [9.25, 36], [9.5, 37], [9.75, 38],
  [10.0, 39], [10.25, 40], [10.5, 41], [10.75, 42], [11.0, 43], [11.25, 44], [11.5, 45], [11.75, 46], [12.0, 47],
  [12.5, 48], [13.0, 49], [13.5, 50], [14.0, 51], [14.5, 52], [15.0, 53], [15.5, 54], [16.0, 55], [16.5, 56],
  [17.0, 57], [17.5, 58], [18.0, 59], [18.5, 60], [19.0, 61], [19.6, 62], [20.2, 63],
];
// Bilaga 2 (BK2)
const BK2_ROWS: [number, number][] = [
  [2.0, 16.0], [2.6, 20.0], [4.8, 22.0], [5.0, 22.16], [5.2, 22.5], [5.4, 22.84], [5.6, 23.18], [5.8, 23.52],
  [6.0, 23.86], [6.2, 24.2], [6.4, 24.54], [6.6, 24.88], [6.8, 25.22], [7.0, 25.56], [7.2, 25.9], [7.4, 26.24],
  [7.6, 26.58], [7.8, 26.92], [8.0, 27.26], [8.2, 27.6], [8.4, 27.94], [8.6, 28.28], [8.8, 28.62], [9.0, 28.96],
  [9.2, 29.3], [9.4, 29.64], [9.6, 29.98], [9.8, 30.32], [10.0, 30.66], [10.2, 31.0], [10.4, 31.34], [10.6, 31.68],
  [10.8, 32.02], [11.0, 32.36], [11.2, 32.7], [11.4, 33.04], [13.4, 38.0], [13.6, 38.04], [13.8, 38.56],
  [14.0, 39.08], [14.2, 39.6], [14.4, 40.12], [14.6, 40.64], [14.8, 41.16], [15.0, 41.68], [15.2, 42.2],
  [15.4, 42.72], [15.6, 43.24], [15.8, 43.76], [16.0, 44.28], [16.2, 44.8], [16.4, 45.32], [16.6, 45.84],
  [16.8, 46.36], [17.0, 46.88], [17.2, 47.4], [17.4, 47.92], [17.6, 48.44], [17.8, 48.96], [18.0, 49.48],
  [18.2, 50.0], [18.4, 50.52], [18.5, 51.04],
];
// Bilaga 3 (BK3): 12,0 t under 2,0 m, därefter +0,5 t per 0,4 m upp till 22,0 m (37,0 t)
const BK3_ROWS: [number, number][] = [[2.0, 12.0]];
for (let k = 0; k < 50; k++) BK3_ROWS.push([Math.round((2.4 + 0.4 * k) * 10) / 10, 12.5 + 0.5 * k]);
// Bilaga 4 (BK4)
const BK4_ROWS: [number, number][] = [
  [1.0, 11.5], [1.3, 16], [1.8, 18], [2.0, 20], [2.6, 21], [4.4, 24], [4.7, 25], [5.2, 26], [5.4, 27], [5.6, 28],
  [5.8, 29], [6.0, 30], [6.2, 31], [6.4, 32], [6.8, 33], [7.0, 34], [7.2, 35], [7.6, 36], [7.8, 37], [8.0, 38],
  [8.2, 39], [8.4, 40], [8.6, 41], [8.8, 42], [9.0, 43], [9.2, 44], [9.4, 45], [9.6, 46], [9.8, 47], [10.0, 48],
  [10.2, 49], [10.6, 50], [11.0, 51], [11.4, 52], [11.8, 53], [12.2, 54], [12.6, 55], [13.0, 56], [13.4, 57],
  [13.8, 58], [14.2, 59], [14.6, 60], [15.0, 61], [15.4, 62], [15.8, 63], [16.2, 64], [16.6, 65], [17.0, 66],
  [17.4, 67], [17.8, 68], [18.2, 69], [18.7, 70], [19.2, 71], [19.7, 72], [20.2, 73],
];

export const GROSS_TABLES: Record<RoadClass, Band[]> = {
  BK1: table('BK1', BK1_ROWS, 64, 'bilaga 1'),
  BK2: table('BK2', BK2_ROWS, 51.4, 'bilaga 2'),
  // Över 22,0 m: 37,5 t + 0,25 t per (hel) 0,2 m utöver 22,0 m – hanteras i grossTableLimit().
  BK3: table('BK3', BK3_ROWS, 37.5, 'bilaga 3'),
  BK4: table('BK4', BK4_ROWS, 74, 'bilaga 4'),
};

/**
 * Bilaga 1, särskild tabell: släpvagn eller dolly med tillkopplad påhängsvagn med minsta avstånd
 * första–sista axel 6,6 m (BK1). Används i fordonskombinationer (combination.ts) och enligt 4 kap. 13 § 2 st.
 */
export const BK1_TRAILER_TABLE: { from: number; to: number; ton: number }[] = [
  { from: 6.6, to: 6.8, ton: 33 },
  { from: 6.8, to: 7.0, ton: 34 },
  { from: 7.0, to: 7.2, ton: 35 },
  { from: 7.2, to: 7.6, ton: 36 },
  { from: 7.6, to: 7.8, ton: 37 },
  { from: 7.8, to: Infinity, ton: 38 },
];

/** Särskild släpvagnstabell i bilaga 1 [kg] för avstånd d ≥ 6,6 m, annars null. */
export function bk1TrailerTableLimit(d: number): number | null {
  const b = BK1_TRAILER_TABLE.find((x) => d >= x.from - 1e-9 && d < x.to - 1e-9);
  return b ? b.ton * 1000 : null;
}

/**
 * 4 kap. 13 § första stycket: minsta avstånd [m] mellan sista axeln på dragfordonet och första axeln
 * på ett tillkopplat fordon. null motsvarar "–" i förordningen (då måste undantagsregeln i 13 § andra
 * stycket – varje möjlig kombination av axlar enligt bilaga 1–4 – uppfyllas).
 */
export type CoupledAxlePairKind = 'single-single' | 'single-group' | 'bogie-bogie' | 'triple-group';

export const COUPLED_AXLE_MIN_SPACING: Record<CoupledAxlePairKind, { label: string; min_m: Record<RoadClass, number | null>; source: RuleSource }> = {
  'single-single': {
    label: 'Båda axlarna är enkelaxlar',
    min_m: { BK1: 3, BK2: 3, BK3: 3, BK4: 3 },
    source: src('4 kap. 13 § första stycket 1'),
  },
  'single-group': {
    label: 'Enkelaxel och axel i boggi eller trippelaxel',
    min_m: { BK1: 3, BK2: 4, BK3: 4, BK4: 3 },
    source: src('4 kap. 13 § första stycket 2'),
  },
  'bogie-bogie': {
    label: 'Axlarna ingår i var sin boggi',
    min_m: { BK1: 4, BK2: 4, BK3: 4, BK4: 4 },
    source: src('4 kap. 13 § första stycket 3'),
  },
  'triple-group': {
    label: 'Boggi och trippelaxel eller två trippelaxlar',
    min_m: { BK1: 5, BK2: null, BK3: null, BK4: 4 },
    source: src('4 kap. 13 § första stycket 4'),
  },
};

/** Tabellvärde [kg] för avstånd d [m]. */
export function grossTableLimit(c: RoadClass, d: number): { limit: number | null; source: RuleSource | undefined } {
  if (c === 'BK3' && d >= 22.0) {
    const steps = Math.floor((d - 22.0) / 0.2 + 1e-9);
    return { limit: 37500 + 250 * steps, source: src('bilaga 3 (sista stycket)', 'Tillägg räknas per hel 0,2 m (konservativ tolkning).') };
  }
  const b = GROSS_TABLES[c].find((x) => d >= x.from - 1e-9 && d < x.to - 1e-9);
  return { limit: b?.limit[c] ?? null, source: b?.source };
}

/**
 * Särskild bruttoviktsgräns för motordrivna fordon efter antal axlar ("Bruttovikten för ett motordrivet
 * fordon får dock inte överstiga ..."). Finns i bilaga 1 (BK1) och bilaga 2 (BK2, endast tvåaxliga).
 * Bilaga 3 och 4 innehåller ingen sådan begränsning.
 */
export interface AxleCountCap {
  roadClasses: RoadClass[];
  axles: number;
  /** true = gäller fordon med minst så många axlar */
  orMore: boolean;
  bus: boolean | null;
  limit: number;
  raised?: number;
  /**
   * true om grundgränsen (`limit`) omfattas av bilaga 1/2:s tillägg för alternativt bränsle
   * (bilaga 1 a, c, e samt bilaga 2 a; förordning 2020:1094). Gäller inte `raised` (d/g) eller f.
   */
  altFuelEligible?: boolean;
  source: RuleSource;
}

/**
 * Tillägg för motordrivet fordon med alternativt bränsle i bilaga 1 (a, c, e) och bilaga 2 (a) till
 * trafikförordningen (1998:1276), lydelse enligt förordning (2020:1094):
 * den extra vikt som tekniken kräver, dock högst 1 000 kg (eller 2 000 kg vid utsläppsfri drift).
 */
export const ALTERNATIVE_FUEL_GROSS_BONUS = {
  maxAlternativeFuel_kg: 1000,
  maxZeroEmission_kg: 2000,
  source: src(
    'bilaga 1 (a, c, e – alternativt bränsle); bilaga 2 (a – alternativt bränsle)',
    'Gäller endast den dokumenterade extra teknikvikten, dock högst +1 t (alternativt bränsle) eller +2 t (utsläppsfri drift).',
  ),
} as const;

export const MOTOR_VEHICLE_AXLE_COUNT_CAP: AxleCountCap[] = [
  { roadClasses: ['BK1', 'BK2'], axles: 2, orMore: false, bus: false, limit: 18000, altFuelEligible: true, source: src('bilaga 1 a; bilaga 2 a') },
  { roadClasses: ['BK1', 'BK2'], axles: 2, orMore: false, bus: true, limit: 19500, source: src('bilaga 1 b; bilaga 2 b') },
  { roadClasses: ['BK1'], axles: 3, orMore: false, bus: false, limit: 25000, raised: 28000, altFuelEligible: true, source: src('bilaga 1 c–d') },
  { roadClasses: ['BK1'], axles: 4, orMore: true, bus: null, limit: 31000, raised: 32000, source: src('bilaga 1 f–g') },
];

/** Vägledande (ej juridiska) kontroller. Värden kan ändras i gränssnittet. */
export const ADVISORY_DEFAULTS = {
  /** Lägsta andel av bruttovikten på styraxel(ar) för säker styrning. Kontrollera tillverkarens påbyggnadsanvisning. */
  minSteerShare: 0.2,
  /** Lägsta andel på drivaxel(ar). 25 % motsvarar EU-direktiv 96/53/EG bil. I p. 3.4 (fordonståg, internationell trafik). */
  minDriveShare: 0.25,
  /** Gul varning när marginalen understiger denna andel av gränsen */
  warnFraction: 0.03,
};
