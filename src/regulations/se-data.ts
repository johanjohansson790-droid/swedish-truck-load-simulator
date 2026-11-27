/**
 * Svenska viktbestämmelser – DATA. Separat från logiken (evaluate.ts).
 *
 * Rättslig grund: Trafikförordningen (1998:1276) 4 kap. 12–17 §§ samt bilaga 1–3,
 * och Transportstyrelsens sammanställningar "Tillåtet axel-, boggi- och trippelaxeltryck"
 * och "Bruttoviktstabeller".
 *
 * VERIFIERINGSSTATUS (v0.1.0, 2026-11-27):
 * Byggmiljön saknade nätverksåtkomst till transportstyrelsen.se, riksdagen.se och lagen.nu.
 * Värdena nedan har därför hämtats via sökmotorutdrag av Transportstyrelsens sidor och
 * branschsammanställningar ("Lasta lagligt"). De är markerade 'secondary' och ska
 * kontrolleras mot författningstexten. Rader som inte kunnat beläggas är UTELÄMNADE
 * (null), vilket gör att simulatorn redovisar "kan inte fastställas" i stället för att gissa.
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
  /** Gräns per bärighetsklass [kg]. null = ej belagd i källorna → obestämd */
  limit: Record<RoadClass, number | null>;
  /** Förhöjd gräns om villkoret (dubbelmontage + luftfjädring, el. drivaxel ≤ 9,5 t) är uppfyllt */
  raised?: Partial<Record<RoadClass, number>>;
  source: RuleSource;
}

const TS_AXLE_URL =
  'https://www.transportstyrelsen.se/sv/vagtrafik/yrkestrafik/gods-och-buss/matt-och-vikt/viktbestammelser/tillatet-axel-boggi-och-trippelaxeltryck/';
const TS_GROSS_URL =
  'https://www.transportstyrelsen.se/sv/vagtrafik/Yrkestrafik/Gods-och-buss/Matt-och-vikt/viktbestammelser/Bruttoviktstabeller/';
const LASTA_LAGLIGT_2025 = 'https://www.trafiktillstand.se/wp-content/uploads/2025/04/lasta-lagligt.pdf';

export const RAISED_CONDITION_TEXT =
  'Drivaxeln har dubbelmonterade hjul och luftfjädring (eller likvärdig fjädring), eller axeltrycket på ingen drivaxel överstiger 9,5 ton.';

export const AXLE_LIMITS: { nonDriven: Record<RoadClass, number>; driven: Record<RoadClass, number>; source: RuleSource } = {
  nonDriven: { BK1: 10000, BK2: 10000, BK3: 8000, BK4: 10000 },
  driven: { BK1: 11500, BK2: 10000, BK3: 8000, BK4: 11500 },
  source: {
    verification: 'secondary',
    ref: 'TrF 4 kap. 12 §; Transportstyrelsen, Tillåtet axel-, boggi- och trippelaxeltryck',
    url: TS_AXLE_URL,
  },
};

export const BOGIE_BANDS: Band[] = [
  {
    from: 0,
    to: 1.0,
    limit: { BK1: 11500, BK2: 11500, BK3: 11500, BK4: 11500 },
    source: {
      verification: 'secondary',
      ref: 'TrF bilaga (Länsstyrelsens sammanställning av vägar)',
      note: 'Äldre sammanställning; BK4-värdet antas lika BK1 – kontrollera.',
    },
  },
  {
    from: 1.0,
    to: 1.3,
    limit: { BK1: 16000, BK2: null, BK3: null, BK4: 16000 },
    source: {
      verification: 'secondary',
      ref: 'Transportstyrelsen, Tillåtet axel-, boggi- och trippelaxeltryck',
      url: TS_AXLE_URL,
      note: 'BK2/BK3 för detta intervall ej belagda i tillgängliga källor.',
    },
  },
  {
    from: 1.3,
    to: 1.8,
    limit: { BK1: 18000, BK2: 16000, BK3: 12000, BK4: 18000 },
    raised: { BK1: 19000, BK4: 19000 },
    source: {
      verification: 'secondary',
      ref: 'Transportstyrelsen, Tillåtet axel-, boggi- och trippelaxeltryck ("18 (19)")',
      url: TS_AXLE_URL,
    },
  },
  {
    from: 1.8,
    to: Infinity,
    limit: { BK1: 20000, BK2: 16000, BK3: 12000, BK4: 20000 },
    source: { verification: 'secondary', ref: 'Transportstyrelsen, Tillåtet axel-, boggi- och trippelaxeltryck', url: TS_AXLE_URL },
  },
];

export const TRIPLE_BANDS: Band[] = [
  {
    from: 0,
    to: 2.6,
    limit: { BK1: 21000, BK2: 20000, BK3: null, BK4: null },
    source: { verification: 'secondary', ref: 'Transportstyrelsen, trippelaxeltryck', url: TS_AXLE_URL },
  },
  {
    from: 2.6,
    to: 4.4,
    limit: { BK1: 24000, BK2: 22000, BK3: 13000, BK4: 24000 },
    source: {
      verification: 'secondary',
      ref: 'Transportstyrelsen, trippelaxeltryck; Trafikverket Handbok Dispenstransporter 2025',
      url: TS_AXLE_URL,
    },
  },
];

/**
 * Bruttoviktstabeller (avstånd mellan fordonets första och sista axel → högsta bruttovikt).
 * Endast belagda rader. Luckor ger "kan inte fastställas".
 */
export const GROSS_TABLES: Record<RoadClass, Band[]> = {
  BK1: [
    { from: 4.7, to: 5.2, limit: lim(26000, 'BK1'), source: grossSrc('BK1') },
    { from: 5.4, to: 5.6, limit: lim(28000, 'BK1'), source: grossSrc('BK1') },
    { from: 5.6, to: 5.8, limit: lim(29000, 'BK1'), source: grossSrc('BK1') },
    { from: 6.0, to: 6.2, limit: lim(31000, 'BK1'), source: grossSrc('BK1') },
    { from: 6.2, to: 8.25, limit: lim(32000, 'BK1'), source: grossSrc('BK1') },
  ],
  BK2: [{ from: 6.0, to: 6.2, limit: lim(24200, 'BK2'), source: grossSrc('BK2') }],
  BK3: [],
  BK4: [],
};

/**
 * BK4: bruttoviktstabellen saknas i tillgängliga källor. BK4 är en högre bärighetsklass
 * vars gränser enligt Transportstyrelsen/Trafikverket inte understiger BK1. Därför används
 * BK1-tabellen som en KONSERVATIV undre gräns för BK4 (markerad 'derived').
 */
export const BK4_USES_BK1_AS_LOWER_BOUND = true;

/** Högsta bruttovikt för enskilt motorfordon efter antal axlar. */
export const MOTOR_VEHICLE_AXLE_COUNT_CAP: { axles: number; limit: number; raised: number; source: RuleSource }[] = [
  {
    axles: 3,
    limit: 25000,
    raised: 26000,
    source: {
      verification: 'secondary',
      ref: 'TrF 4 kap.; "Lasta lagligt" (Trafikverket/Transportstyrelsen m.fl., uppl. 2025): treaxligt motorfordon 25 (26*) ton',
      url: LASTA_LAGLIGT_2025,
    },
  },
  {
    axles: 4,
    limit: 31000,
    raised: 32000,
    source: {
      verification: 'secondary',
      ref: '"Lasta lagligt" (uppl. 2025): motorfordon med fyra eller fler axlar 31 (32*) ton',
      url: LASTA_LAGLIGT_2025,
    },
  },
];

function lim(v: number, c: RoadClass): Record<RoadClass, number | null> {
  return { BK1: c === 'BK1' ? v : null, BK2: c === 'BK2' ? v : null, BK3: c === 'BK3' ? v : null, BK4: null };
}
function grossSrc(c: RoadClass): RuleSource {
  return { verification: 'secondary', ref: `TrF bilaga – bruttoviktstabell ${c} (Transportstyrelsen)`, url: TS_GROSS_URL };
}

/** Vägledande (ej juridiska) kontroller. Värden kan ändras i gränssnittet. */
export const ADVISORY_DEFAULTS = {
  /** Lägsta andel av bruttovikten på styraxel(ar) för säker styrning. Kontrollera tillverkarens påbyggnadsanvisning. */
  minSteerShare: 0.2,
  /** Lägsta andel på drivaxel(ar). 25 % motsvarar EU-direktiv 96/53/EG bil. I p. 3.4 (fordonståg, internationell trafik). */
  minDriveShare: 0.25,
  /** Gul varning när marginalen understiger denna andel av gränsen */
  warnFraction: 0.03,
};
