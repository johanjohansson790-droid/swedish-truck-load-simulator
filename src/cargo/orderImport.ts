/**
 * Fraktsedel- & orderimport (CSV / semikolon-CSV / direkt Excel-inklistring med tabb) samt CSV-export.
 *
 * Ren TypeScript-modul (noll Three.js / React):
 *  - Detekterar automatiskt avgränsare (`\t`, `;`, `,`), UTF-8 BOM och citattecken.
 *  - Hanterar svensk decimalkomma (`1,2`), tusentalsmellanslag (`1 200`) och både svenska & engelska rubriker.
 *  - Expanderar kolumnen `Antal` till individuella kollin (med säkerhetsgräns mot överdimensionerade filer).
 *  - Stödjer valfria kolumner: Längd/Bredd/Höjd (mm eller m), Stopp, Stapelbar, Tempzon och Enhet.
 */
import { makePallet, newId } from './scenario';
import { PALLET_TYPES, type CargoItem, type CargoKind, type TempZone } from './types';

export const MAX_ITEMS_PER_ROW = 60;
export const MAX_ITEMS_PER_IMPORT = 120;

export type OrderDelimiter = '\t' | ';' | ',';

export interface ParsedOrderRow {
  lineNumber: number;
  raw: string;
  status: 'ok' | 'warning' | 'error';
  name: string;
  kind: CargoKind;
  count: number;
  unitMass_kg: number;
  stop: number | null;
  unitHint: string | null;
  items: CargoItem[];
  messages: string[];
}

export interface ParsedOrderResult {
  delimiter: OrderDelimiter;
  hasHeader: boolean;
  rows: ParsedOrderRow[];
  items: CargoItem[];
  /** Karta från kolli-id till eventuell enhetsangivelse från CSV-kolumnen "Enhet" (t.ex. "truck", "trailer", "S1", "S2") */
  unitHints: Record<string, string>;
  totalCount: number;
  totalMass_kg: number;
  estimatedLdm: number;
  warnings: string[];
  errors: string[];
}

export interface SampleOrder {
  id: string;
  title: string;
  description: string;
  csv: string;
}

/** Tre färdiga svenska exempelordrar för snabb provning av CSV-import & hel-ekipagefördelning. */
export const SAMPLE_ORDERS: readonly SampleOrder[] = [
  {
    id: 'dagligvaror_ekipage',
    title: 'Dagligvaror 3 stopp (Bil + Släp, 24 pall)',
    description: '24 blandade EUR/FIN-pallar (~17,4 t) med 3 kundstopp och kyl-/fryszoner – perfekt för Bil + Släp.',
    csv: [
      'Namn;Typ;Antal;Vikt (kg);Stopp;Tempzon;Stapelbar',
      'Frysvaror ICA Maxi;EUR;6;720;1;frys;nej',
      'Mejeri & Kyl;EUR;6;780;1;kyl;nej',
      'Dryckespall Coop;EUR;6;920;2;normal;nej',
      'Torrvaror Hemköp;FIN;6;480;3;normal;ja',
    ].join('\n'),
  },
  {
    id: 'industri_blandgods',
    title: 'Industri & Blandgods (EUR + IBC + Colli)',
    description: '10 blandade kollin (~9,2 t) med vätsketankar (IBC), industripall och specialmått.',
    csv: [
      'Namn;Typ;Antal;Vikt (kg);Längd (mm);Bredd (mm);Höjd (mm);Stopp',
      'Kemi IBC-tank 80%;IBC;2;860;;;;1',
      'Maskindelar;IND;4;950;;;;1',
      'Byggskiva paket;colli;2;1150;2400;1200;900;2',
      'Reservdelar;EUR;2;680;;;;2',
    ].join('\n'),
  },
  {
    id: 'hct_fjarr_48',
    title: 'Fjärrtransport HCT (48 EUR-pallar, 28,8 t)',
    description: '48 EUR-pallar à 600 kg (~28,8 t) över 2 terminalstopp – för 32–34,5 m HCT (S1 + S2 / L1 + S2).',
    csv: [
      'Namn;Typ;Antal;Vikt (kg);Stopp',
      'Terminal Sundsvall;EUR;24;600;1',
      'Terminal Umeå;EUR;24;600;2',
    ].join('\n'),
  },
];

type ColKey =
  | 'name'
  | 'kind'
  | 'count'
  | 'mass'
  | 'totalMass'
  | 'length'
  | 'width'
  | 'height'
  | 'stop'
  | 'stackable'
  | 'tempZone'
  | 'unit';

interface ColDef {
  key: ColKey;
  /** True om kolumnrubriken explicit angav meter `(m)` i stället för mm */
  inMeters?: boolean;
}

const HEADER_ALIASES: Record<ColKey, RegExp> = {
  name: /^(namn|benämning|gods|beskrivning|artikel|vara|kolli|name|item|description)$/,
  kind: /^(typ|palltyp|godstyp|lastbärare|kind|type|pallet)$/,
  count: /^(antal|st|styck|qty|count|quantity|pallar|kollin)$/,
  mass: /^(vikt|vikt\s*\(kg\)|vikt\s*kg|massa|massa\s*\(kg\)|kg|styckvikt|mass|weight|weight\s*\(kg\)|kg\/st)$/,
  totalMass: /^(totalvikt|totalvikt\s*\(kg\)|total\s*kg|total\s*vikt|total\s*weight|bruttovikt)$/,
  length: /^(längd|längd\s*\((mm|m)\)|längd\s*(mm|m)|length|length\s*\((mm|m)\)|l)$/,
  width: /^(bredd|bredd\s*\((mm|m)\)|bredd\s*(mm|m)|width|width\s*\((mm|m)\)|b|w)$/,
  height: /^(höjd|höjd\s*\((mm|m)\)|höjd\s*(mm|m)|height|height\s*\((mm|m)\)|h)$/,
  stop: /^(stopp|lossning|lossningsstopp|tur|stop|drop|sequence)$/,
  stackable: /^(stapelbar|staplingsbar|stapla|stackable)$/,
  tempZone: /^(tempzon|temperatur|temperaturzon|temp|zon|tempzone|zone)$/,
  unit: /^(enhet|fordon|flak|unit|trailer|truck)$/,
};

function detectDelimiter(lines: string[]): OrderDelimiter {
  const sample = lines.slice(0, 6);
  const score = (d: OrderDelimiter) => sample.reduce((s, l) => s + (l.split(d).length - 1), 0);
  const tabs = score('\t');
  const semis = score(';');
  const commas = score(',');
  if (tabs >= semis && tabs >= commas && tabs > 0) return '\t';
  if (semis >= commas && semis > 0) return ';';
  if (commas > 0) return ',';
  return ';';
}

/** Dela en CSV/TSV-rad med stöd för citattecken (`"a;b"` och `""`). */
function splitRow(line: string, delimiter: OrderDelimiter): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function matchHeader(cell: string): ColDef | null {
  const norm = cell.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const [key, rx] of Object.entries(HEADER_ALIASES) as [ColKey, RegExp][]) {
    if (rx.test(norm)) {
      const inMeters = (key === 'length' || key === 'width' || key === 'height') && /(\(m\)|\bm\b)$/.test(norm) && !/mm/.test(norm);
      return { key, ...(inMeters ? { inMeters: true } : {}) };
    }
  }
  return null;
}

/** Tolka svenskt eller internationellt tal (hanterar mellanslag som tusentalsavgränsare och decimalkomma). */
export function parseLocaleNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  let s = raw.trim().replace(/[\s\u00a0]+/g, '').replace(/(kg|mm|cm|m|st)$/i, '');
  if (!s) return null;
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  if (hasComma && hasDot) {
    // T.ex. "1.200,5" eller "1,200.5" – den sista skiljeteckenpositionen är decimaltecknet
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    s = s.replace(',', '.');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseKind(raw: string | undefined, hasCustomDims: boolean): { kind: CargoKind; unknownLabel?: string } {
  const norm = (raw ?? '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (!norm) return { kind: hasCustomDims ? 'colli' : 'EUR' };
  if (norm === 'EUR' || norm === 'EUROPALL' || norm === 'EPAL' || norm === 'EPAL1' || norm === 'PALL') return { kind: 'EUR' };
  if (norm === 'FIN' || norm === 'FINPALL') return { kind: 'FIN' };
  if (norm === 'IND' || norm === 'INDUSTRI' || norm === 'INDUSTRIPALL') return { kind: 'IND' };
  if (norm === 'HALF' || norm === 'HALV' || norm === 'HALVPALL') return { kind: 'HALF' };
  if (norm === 'QUARTER' || norm === 'KVARTS' || norm === 'KVARTSPALL') return { kind: 'QUARTER' };
  if (norm === 'IBC' || norm === 'IBCTANK' || norm === 'TANK') return { kind: 'IBC' };
  if (norm === 'ROLLST' || norm === 'STÅENDERULLE' || norm === 'PAPPERSRULLE' || norm === 'RULLE') return { kind: 'ROLL_ST' };
  if (norm === 'ROLLLY' || norm === 'LIGGANDERULLE') return { kind: 'ROLL_LY' };
  if (norm === 'COIL' || norm === 'STÅLCOIL' || norm === 'STALCOIL') return { kind: 'COIL' };
  if (norm === 'DRUM' || norm === 'TRUMMA' || norm === 'KABELTRUMMA') return { kind: 'DRUM' };
  if (norm === 'COLLI' || norm === 'KOLLI' || norm === 'CUSTOM' || norm === 'STYCKEGODS' || norm === 'PAKET') return { kind: 'colli' };
  return { kind: hasCustomDims ? 'colli' : 'EUR', unknownLabel: raw?.trim() };
}

function parseTempZone(raw: string | undefined): TempZone | undefined {
  const norm = (raw ?? '').trim().toLowerCase();
  if (!norm || norm === 'normal' || norm === 'ambient' || norm === 'torr' || norm === '-') return undefined;
  if (norm.startsWith('frys') || norm === 'frozen' || norm === 'f') return 'frozen';
  if (norm.startsWith('kyl') || norm === 'chilled' || norm === 'k') return 'chilled';
  if (norm.startsWith('värm') || norm.startsWith('varm') || norm === 'heated' || norm === 'v') return 'heated';
  return undefined;
}

function parseBool(raw: string | undefined): boolean | null {
  const norm = (raw ?? '').trim().toLowerCase();
  if (!norm) return null;
  if (['ja', 'j', 'yes', 'y', 'true', '1', 'x'].includes(norm)) return true;
  if (['nej', 'n', 'no', 'false', '0'].includes(norm)) return false;
  return null;
}

function parseUnitHint(raw: string | undefined): string | null {
  const norm = (raw ?? '').trim().toLowerCase();
  if (!norm) return null;
  if (norm === 'bil' || norm === 'dragbil' || norm === 'lastbil' || norm === 'truck' || norm === 'a') return 'truck';
  if (norm === 'släp' || norm === 'slap' || norm === 'trailer' || norm === 'b') return 'trailer';
  const upper = raw!.trim().toUpperCase();
  if (upper === 'S1' || upper === 'S2' || upper === 'L1') return upper;
  return null;
}

function dimToMeters(val: number | null, headerInMeters?: boolean): number | null {
  if (val === null || !(val > 0)) return null;
  if (headerInMeters) return val;
  // Heuristik när rubrik inte angav enhet: ≤ 15 tolkas som meter, > 15 tolkas som millimeter
  return val <= 15 ? val : val / 1000;
}

/**
 * Tolka en klistrad eller uppladdad order-/fraktsedelstext till validerade kollin.
 */
export function parseOrderCsvText(text: string): ParsedOrderResult {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = cleaned.split('\n');
  const nonEmpty: Array<{ lineNumber: number; text: string }> = [];
  rawLines.forEach((line, idx) => {
    const t = line.trim();
    if (t && !t.startsWith('#')) nonEmpty.push({ lineNumber: idx + 1, text: line });
  });

  if (nonEmpty.length === 0) {
    return {
      delimiter: ';',
      hasHeader: false,
      rows: [],
      items: [],
      unitHints: {},
      totalCount: 0,
      totalMass_kg: 0,
      estimatedLdm: 0,
      warnings: [],
      errors: ['Ingen ordertext att tolka. Klistra in rader från Excel/CSV eller välj ett exempel ovan.'],
    };
  }

  const delimiter = detectDelimiter(nonEmpty.map((l) => l.text));
  const firstCells = splitRow(nonEmpty[0]!.text, delimiter);
  const matchedHeaders = firstCells.map(matchHeader);
  const matchedCount = matchedHeaders.filter(Boolean).length;
  const hasHeader = matchedCount >= 2 || (matchedCount === 1 && nonEmpty.length > 1 && parseLocaleNumber(firstCells[2]) === null);

  const colMap: Array<ColDef | null> = hasHeader
    ? matchedHeaders
    : [{ key: 'name' }, { key: 'kind' }, { key: 'count' }, { key: 'mass' }, { key: 'stop' }];

  const dataLines = hasHeader ? nonEmpty.slice(1) : nonEmpty;
  const rows: ParsedOrderRow[] = [];
  const allItems: CargoItem[] = [];
  const unitHints: Record<string, string> = {};
  const globalWarnings: string[] = [];
  const globalErrors: string[] = [];

  if (!hasHeader) {
    globalWarnings.push('Ingen kolumnrubrik hittades – raderna tolkades som standardordning: Namn · Typ · Antal · Vikt (kg) · Stopp.');
  }

  let runningTotalItems = 0;

  for (const line of dataLines) {
    const cells = splitRow(line.text, delimiter);
    const get = (k: ColKey): { raw: string | undefined; def?: ColDef } => {
      const idx = colMap.findIndex((c) => c?.key === k);
      return idx >= 0 ? { raw: cells[idx], def: colMap[idx] ?? undefined } : { raw: undefined };
    };

    const messages: string[] = [];
    let status: 'ok' | 'warning' | 'error' = 'ok';
    const rawName = (get('name').raw ?? '').trim();
    const rawKind = get('kind').raw;
    const rawCount = get('count').raw;
    const rawMass = get('mass').raw;
    const rawTotalMass = get('totalMass').raw;
    const lenCell = get('length');
    const widCell = get('width');
    const hgtCell = get('height');
    const rawStop = get('stop').raw;
    const rawStack = get('stackable').raw;
    const rawTemp = get('tempZone').raw;
    const rawUnit = get('unit').raw;

    const parsedLen = dimToMeters(parseLocaleNumber(lenCell.raw), lenCell.def?.inMeters);
    const parsedWid = dimToMeters(parseLocaleNumber(widCell.raw), widCell.def?.inMeters);
    const parsedHgt = dimToMeters(parseLocaleNumber(hgtCell.raw), hgtCell.def?.inMeters);
    const hasCustomDims = parsedLen !== null || parsedWid !== null || parsedHgt !== null;

    const kindRes = parseKind(rawKind, hasCustomDims);
    if (kindRes.unknownLabel) {
      status = 'warning';
      messages.push(`Okänd typ "${kindRes.unknownLabel}" – tolkades som ${kindRes.kind}.`);
    }

    const parsedCountNum = parseLocaleNumber(rawCount);
    let count = rawCount && rawCount.trim() ? (parsedCountNum !== null ? Math.round(parsedCountNum) : NaN) : 1;
    if (!Number.isFinite(count) || count < 1) {
      status = 'error';
      messages.push(`Ogiltigt antal "${rawCount ?? ''}" (måste vara minst 1).`);
      rows.push({
        lineNumber: line.lineNumber,
        raw: line.text,
        status,
        name: rawName || `Rad ${line.lineNumber}`,
        kind: kindRes.kind,
        count: 0,
        unitMass_kg: 0,
        stop: null,
        unitHint: null,
        items: [],
        messages,
      });
      continue;
    }
    if (count > MAX_ITEMS_PER_ROW) {
      status = 'warning';
      messages.push(`Antalet begränsades från ${count} till ${MAX_ITEMS_PER_ROW} kollin per rad.`);
      count = MAX_ITEMS_PER_ROW;
    }

    const massNum = parseLocaleNumber(rawMass);
    const totalMassNum = parseLocaleNumber(rawTotalMass);
    let unitMass: number | null = null;
    if (massNum !== null) {
      unitMass = massNum;
    } else if (totalMassNum !== null) {
      unitMass = Math.round((totalMassNum / count) * 10) / 10;
      if (status === 'ok') status = 'warning';
      messages.push(`Styckvikt beräknad ur totalvikt (${Math.round(totalMassNum)} kg / ${count} = ${Math.round(unitMass)} kg/st).`);
    }

    if (unitMass === null || unitMass < 0 || unitMass > 40_000) {
      status = 'error';
      messages.push(`Ogiltig eller saknad vikt "${rawMass ?? rawTotalMass ?? ''}" (ange kg per kolli, 0–40 000).`);
      rows.push({
        lineNumber: line.lineNumber,
        raw: line.text,
        status,
        name: rawName || `Rad ${line.lineNumber}`,
        kind: kindRes.kind,
        count,
        unitMass_kg: 0,
        stop: null,
        unitHint: null,
        items: [],
        messages,
      });
      continue;
    }

    // Validera ev. egna mått
    const pt = PALLET_TYPES.find((p) => p.kind === kindRes.kind);
    const length_m = parsedLen ?? pt?.length ?? 1.0;
    const width_m = parsedWid ?? pt?.width ?? 1.0;
    const height_m = parsedHgt ?? pt?.height ?? 1.2;
    if (length_m < 0.1 || length_m > 13.5 || width_m < 0.1 || width_m > 2.55 || height_m < 0.05 || height_m > 4.0) {
      status = 'error';
      messages.push(
        `Orimliga mått (${Math.round(length_m * 1000)}×${Math.round(width_m * 1000)}×${Math.round(height_m * 1000)} mm).`,
      );
      rows.push({
        lineNumber: line.lineNumber,
        raw: line.text,
        status,
        name: rawName || `Rad ${line.lineNumber}`,
        kind: kindRes.kind,
        count,
        unitMass_kg: unitMass,
        stop: null,
        unitHint: null,
        items: [],
        messages,
      });
      continue;
    }

    let stop: number | null = null;
    if (rawStop && rawStop.trim()) {
      const sn = parseLocaleNumber(rawStop);
      if (sn !== null && sn >= 1 && sn <= 20) {
        stop = Math.round(sn);
      } else {
        if (status === 'ok') status = 'warning';
        messages.push(`Stopp "${rawStop.trim()}" ignorerades (ange heltal 1–20).`);
      }
    }

    const stackable = parseBool(rawStack) ?? false;
    const tempZone = parseTempZone(rawTemp);
    const unitHint = parseUnitHint(rawUnit);

    // Säkerhetsgräns totalt antal kollin
    const remainingBudget = MAX_ITEMS_PER_IMPORT - runningTotalItems;
    if (remainingBudget <= 0) {
      status = 'error';
      messages.push(`Maxgränsen (${MAX_ITEMS_PER_IMPORT} kollin per import) nådd – raden hoppades över.`);
      rows.push({
        lineNumber: line.lineNumber,
        raw: line.text,
        status,
        name: rawName || `Rad ${line.lineNumber}`,
        kind: kindRes.kind,
        count,
        unitMass_kg: unitMass,
        stop,
        unitHint,
        items: [],
        messages,
      });
      continue;
    }
    if (count > remainingBudget) {
      status = 'warning';
      messages.push(`Trunkerad till ${remainingBudget} kollin (max ${MAX_ITEMS_PER_IMPORT} per import).`);
      count = remainingBudget;
    }

    const baseName = rawName || (pt ? pt.name.replace(' (EPAL 1)', '') : 'Kolli');
    const created: CargoItem[] = [];
    for (let k = 0; k < count; k++) {
      const label = count > 1 ? `${baseName} ${k + 1}` : baseName;
      const base =
        kindRes.kind === 'colli' || kindRes.kind === 'custom'
          ? {
              ...makePallet('EUR', Math.round(unitMass), 0, 0, label),
              kind: kindRes.kind,
              length: Math.round(length_m * 1000) / 1000,
              width: Math.round(width_m * 1000) / 1000,
              height: Math.round(height_m * 1000) / 1000,
              cogHeight: Math.round((height_m / 2) * 1000) / 1000,
            }
          : {
              ...makePallet(kindRes.kind, Math.round(unitMass), 0, 0, label),
              length: Math.round(length_m * 1000) / 1000,
              width: Math.round(width_m * 1000) / 1000,
              height: Math.round(height_m * 1000) / 1000,
              ...(parsedHgt !== null && kindRes.kind !== 'IBC'
                ? { cogHeight: Math.round((height_m / 2) * 1000) / 1000 }
                : {}),
            };
      const it: CargoItem = {
        ...base,
        id: newId('ord_'),
        loaded: false,
        stop,
        stackable,
        ...(tempZone ? { tempZone } : {}),
      };
      created.push(it);
      allItems.push(it);
      if (unitHint) unitHints[it.id] = unitHint;
    }
    runningTotalItems += created.length;

    rows.push({
      lineNumber: line.lineNumber,
      raw: line.text,
      status,
      name: baseName,
      kind: kindRes.kind,
      count: created.length,
      unitMass_kg: Math.round(unitMass),
      stop,
      unitHint,
      items: created,
      messages,
    });
  }

  const totalMass_kg = allItems.reduce((s, i) => s + i.mass, 0);
  // Standard flakmeter: area / 2,4 m
  const estimatedLdm = Math.round((allItems.reduce((s, i) => s + i.length * i.width, 0) / 2.4) * 100) / 100;
  const errRows = rows.filter((r) => r.status === 'error').length;
  if (errRows > 0) {
    globalErrors.push(`${errRows} rad${errRows > 1 ? 'er' : ''} hade tolkningsfel och hoppades över.`);
  }
  if (allItems.length === 0 && globalErrors.length === 0) {
    globalErrors.push('Inga giltiga kollin kunde tolkas ur texten.');
  }

  return {
    delimiter,
    hasHeader,
    rows,
    items: allItems,
    unitHints,
    totalCount: allItems.length,
    totalMass_kg: Math.round(totalMass_kg),
    estimatedLdm,
    warnings: globalWarnings,
    errors: globalErrors,
  };
}

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? '' : String(v);
  if (/[;"\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Exportera en lastlista (eller flera enheters lastlistor) som svensk semikolon-CSV med UTF-8 BOM
 * som öppnas direkt snyggt i Microsoft Excel och kan återimporteras utan förlust.
 */
export function exportCargoItemsToCsv(
  entries: readonly { item: CargoItem; unitTag?: string }[] | readonly CargoItem[],
): string {
  const normalized: Array<{ item: CargoItem; unitTag?: string }> = entries.map((e) =>
    'item' in e ? e : { item: e },
  );
  const hasUnits = normalized.some((e) => Boolean(e.unitTag));
  const header = [
    'Namn',
    'Typ',
    'Antal',
    'Vikt (kg)',
    'Längd (mm)',
    'Bredd (mm)',
    'Höjd (mm)',
    'Stopp',
    'Stapelbar',
    'Tempzon',
    ...(hasUnits ? ['Enhet'] : []),
  ];
  const lines = [header.join(';')];
  for (const { item, unitTag } of normalized) {
    const tempSv =
      item.tempZone === 'frozen'
        ? 'frys'
        : item.tempZone === 'chilled'
          ? 'kyl'
          : item.tempZone === 'heated'
            ? 'värme'
            : 'normal';
    const cols = [
      csvCell(item.name),
      csvCell(item.kind),
      '1',
      csvCell(Math.round(item.mass)),
      csvCell(Math.round(item.length * 1000)),
      csvCell(Math.round(item.width * 1000)),
      csvCell(Math.round(item.height * 1000)),
      csvCell(item.stop ?? ''),
      item.stackable ? 'ja' : 'nej',
      tempSv,
      ...(hasUnits ? [csvCell(unitTag ?? '')] : []),
    ];
    lines.push(cols.join(';'));
  }
  return `\uFEFF${lines.join('\n')}`;
}
