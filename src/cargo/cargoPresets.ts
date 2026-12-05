/**
 * Egna återanvändbara godsmallar (CustomCargoPreset).
 *
 * Ren TypeScript-modul (noll Three.js / React):
 *  - Låter användaren spara valfritt konfigurerat kolli (mått, vikt, tyngdpunkt, tempzon,
 *    IBC-fyllnad, klossning/vagga och stapelbarhet) som en återanvändbar mall lokalt.
 *  - Bevarar ärliga okända värden (t.ex. `wedgeHeight_mm: null` för rullande gods).
 *  - Inkluderas bakåtkompatibelt i 1-klicks Åkeribackup (fleetBackup.ts).
 */
import { isCylinderKind, palletType, type CargoItem, type CargoKind, type RollAxis, type TempZone } from './types';
import { newId } from './scenario';

export const CARGO_PRESET_SCHEMA_VERSION = 1 as const;

const VALID_KINDS: readonly CargoKind[] = [
  'EUR',
  'FIN',
  'HALF',
  'QUARTER',
  'IND',
  'IBC',
  'custom',
  'colli',
  'ROLL_ST',
  'ROLL_LY',
  'COIL',
  'DRUM',
];

const VALID_TEMP_ZONES: readonly TempZone[] = ['frozen', 'chilled', 'ambient', 'heated'];
const VALID_ROLL_AXES: readonly RollAxis[] = ['none', 'u', 'v'];

export interface CustomCargoPresetDraft {
  name: string;
  kind: CargoKind;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  mass_kg: number;
  cogHeight_mm: number;
  stackable: boolean;
  tempZone?: TempZone;
  liquidFill?: number | null;
  rollAxis?: RollAxis;
  cylinderRadius_mm?: number | null;
  wedgeHeight_mm?: number | null;
  cradleAngle_deg?: number | null;
  note?: string;
}

export interface CustomCargoPreset extends CustomCargoPresetDraft {
  schemaVersion: typeof CARGO_PRESET_SCHEMA_VERSION;
  id: string;
  createdAt: string;
  updatedAt: string;
}

const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validera utkast till egen godsmall. Returnerar lista med svenska felmeddelanden (tom = giltig). */
export function validateCargoPresetDraft(draft: CustomCargoPresetDraft): string[] {
  const errs: string[] = [];
  if (!draft.name || !draft.name.trim()) {
    errs.push('Ange ett namn för godsmallen.');
  } else if (draft.name.trim().length > 80) {
    errs.push('Namnet på godsmallen får vara högst 80 tecken.');
  }
  if (!VALID_KINDS.includes(draft.kind)) {
    errs.push(`Ogiltig godstyp: ${String(draft.kind)}.`);
  }
  if (!isFiniteNum(draft.length_mm) || draft.length_mm < 100 || draft.length_mm > 13_500) {
    errs.push('Längd måste vara mellan 100 och 13 500 mm.');
  }
  if (!isFiniteNum(draft.width_mm) || draft.width_mm < 100 || draft.width_mm > 2_550) {
    errs.push('Bredd måste vara mellan 100 och 2 550 mm.');
  }
  if (!isFiniteNum(draft.height_mm) || draft.height_mm < 50 || draft.height_mm > 4_000) {
    errs.push('Höjd måste vara mellan 50 och 4 000 mm.');
  }
  if (!isFiniteNum(draft.mass_kg) || draft.mass_kg < 0 || draft.mass_kg > 40_000) {
    errs.push('Vikt måste vara mellan 0 och 40 000 kg.');
  }
  if (!isFiniteNum(draft.cogHeight_mm) || draft.cogHeight_mm < 10 || (isFiniteNum(draft.height_mm) && draft.cogHeight_mm > draft.height_mm)) {
    errs.push('Tyngdpunktshöjd måste vara minst 10 mm och högst lika med kollits höjd.');
  }
  if (draft.tempZone !== undefined && !VALID_TEMP_ZONES.includes(draft.tempZone)) {
    errs.push(`Ogiltig temperaturzon: ${String(draft.tempZone)}.`);
  }
  if (draft.liquidFill !== undefined && draft.liquidFill !== null) {
    if (!isFiniteNum(draft.liquidFill) || draft.liquidFill < 0 || draft.liquidFill > 1) {
      errs.push('Fyllnadsgrad (IBC) måste vara mellan 0 och 100 %.');
    }
  }
  if (draft.wedgeHeight_mm !== undefined && draft.wedgeHeight_mm !== null) {
    if (!isFiniteNum(draft.wedgeHeight_mm) || draft.wedgeHeight_mm < 0 || draft.wedgeHeight_mm > 500) {
      errs.push('Klosshöjd måste vara mellan 0 och 500 mm (eller lämnas okänd).');
    }
  }
  if (draft.cradleAngle_deg !== undefined && draft.cradleAngle_deg !== null) {
    if (!isFiniteNum(draft.cradleAngle_deg) || draft.cradleAngle_deg < 0 || draft.cradleAngle_deg > 75) {
      errs.push('Vaggvinkel måste vara mellan 0° och 75°.');
    }
  }
  return errs;
}

function normalizeDraft(draft: CustomCargoPresetDraft): CustomCargoPresetDraft {
  const cyl = isCylinderKind(draft.kind);
  const pt = palletType(draft.kind);
  const base: CustomCargoPresetDraft = {
    name: draft.name.trim(),
    kind: draft.kind,
    length_mm: Math.round(draft.length_mm),
    width_mm: Math.round(draft.width_mm),
    height_mm: Math.round(draft.height_mm),
    mass_kg: Math.round(draft.mass_kg),
    cogHeight_mm: Math.round(draft.cogHeight_mm),
    stackable: Boolean(draft.stackable),
  };
  if (draft.tempZone && draft.tempZone !== 'ambient') base.tempZone = draft.tempZone;
  if (draft.kind === 'IBC') {
    base.liquidFill =
      draft.liquidFill === undefined || draft.liquidFill === null
        ? Math.round(Math.max(0.15, Math.min(1, (base.mass_kg - 60) / 1000)) * 100) / 100
        : Math.round(Math.max(0, Math.min(1, draft.liquidFill)) * 100) / 100;
  }
  if (cyl) {
    base.rollAxis = draft.rollAxis ?? pt?.rollAxis ?? 'none';
    base.cylinderRadius_mm =
      draft.cylinderRadius_mm != null
        ? Math.round(draft.cylinderRadius_mm)
        : pt?.radius != null
          ? Math.round(pt.radius * 1000)
          : Math.round(base.height_mm / 2);
    // Bevara null (okänd klosshöjd) helt ärligt!
    base.wedgeHeight_mm = draft.wedgeHeight_mm === null ? null : Math.round(draft.wedgeHeight_mm ?? 0);
    base.cradleAngle_deg = draft.cradleAngle_deg != null ? Math.round(draft.cradleAngle_deg) : 0;
  }
  if (draft.note && draft.note.trim()) base.note = draft.note.trim().slice(0, 200);
  return base;
}

/** Skapa ny sparbar egen godsmall. Kastar Error om valideringen misslyckas. */
export function createCustomCargoPreset(draft: CustomCargoPresetDraft): CustomCargoPreset {
  const errs = validateCargoPresetDraft(draft);
  if (errs.length > 0) throw new Error(errs[0]);
  const now = new Date().toISOString();
  return {
    schemaVersion: CARGO_PRESET_SCHEMA_VERSION,
    id: newId('cp_'),
    ...normalizeDraft(draft),
    createdAt: now,
    updatedAt: now,
  };
}

/** Uppdatera befintlig egen godsmall med bibehållet id och createdAt. */
export function updateCustomCargoPreset(existing: CustomCargoPreset, draft: CustomCargoPresetDraft): CustomCargoPreset {
  const errs = validateCargoPresetDraft(draft);
  if (errs.length > 0) throw new Error(errs[0]);
  return {
    ...normalizeDraft(draft),
    schemaVersion: CARGO_PRESET_SCHEMA_VERSION,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

/** Bygg ett godsmallsutkast direkt från ett markerat kolli på kajen eller flaket. */
export function cargoItemToPresetDraft(item: CargoItem, customName?: string): CustomCargoPresetDraft {
  const cyl = isCylinderKind(item.kind);
  return {
    name: (customName ?? item.name).trim() || 'Egen godsmall',
    kind: item.kind,
    length_mm: Math.round(item.length * 1000),
    width_mm: Math.round(item.width * 1000),
    height_mm: Math.round(item.height * 1000),
    mass_kg: Math.round(item.mass),
    cogHeight_mm: Math.max(10, Math.min(Math.round(item.height * 1000), Math.round(item.cogHeight * 1000))),
    stackable: Boolean(item.stackable),
    ...(item.tempZone && item.tempZone !== 'ambient' ? { tempZone: item.tempZone } : {}),
    ...(item.kind === 'IBC' && item.liquidFill !== undefined ? { liquidFill: item.liquidFill } : {}),
    ...(cyl
      ? {
          rollAxis: item.rollAxis ?? palletType(item.kind)?.rollAxis ?? 'none',
          cylinderRadius_mm:
            item.cylinderRadius_m != null ? Math.round(item.cylinderRadius_m * 1000) : Math.round((item.height * 1000) / 2),
          wedgeHeight_mm: item.wedgeHeight_mm === undefined ? 0 : item.wedgeHeight_mm,
          cradleAngle_deg: item.cradleAngle_deg ?? 0,
        }
      : {}),
  };
}

/** Skapa ett nytt färdigt CargoItem utifrån en egen godsmall (redo för kajen eller flaket). */
export function presetToCargoItem(
  preset: CustomCargoPreset,
  opts?: { index?: number; loaded?: boolean; stop?: number | null },
): CargoItem {
  const cyl = isCylinderKind(preset.kind);
  const label = opts?.index !== undefined ? `${preset.name} #${opts.index}` : preset.name;
  const item: CargoItem = {
    id: newId(),
    name: label,
    kind: preset.kind,
    length: Math.round(preset.length_mm) / 1000,
    width: Math.round(preset.width_mm) / 1000,
    height: Math.round(preset.height_mm) / 1000,
    mass: Math.round(preset.mass_kg),
    cogHeight: Math.round(preset.cogHeight_mm) / 1000,
    cogOffsetU: 0,
    cogOffsetV: 0,
    rotated: false,
    u: 0,
    v: 0,
    w: 0,
    loaded: opts?.loaded ?? false,
    stop: opts?.stop ?? null,
    fixed: false,
    stackable: Boolean(preset.stackable),
  };
  if (preset.tempZone && preset.tempZone !== 'ambient') item.tempZone = preset.tempZone;
  if (preset.kind === 'IBC') {
    item.liquidFill = preset.liquidFill ?? Math.round(Math.max(0.15, Math.min(1, (preset.mass_kg - 60) / 1000)) * 100) / 100;
  }
  if (cyl) {
    item.rollAxis = preset.rollAxis ?? palletType(preset.kind)?.rollAxis ?? 'none';
    item.cylinderRadius_m =
      preset.cylinderRadius_mm != null ? preset.cylinderRadius_mm / 1000 : item.height / 2;
    item.wedgeHeight_mm = preset.wedgeHeight_mm === undefined ? 0 : preset.wedgeHeight_mm;
    item.cradleAngle_deg = preset.cradleAngle_deg ?? 0;
  }
  return item;
}

/** Sanera och validera en array av lagrade eller importerade godsmallar (filtrerar bort trasiga poster). */
export function sanitizeStoredCargoPresets(raw: unknown): CustomCargoPreset[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomCargoPreset[] = [];
  const seenIds = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const obj = entry as Record<string, unknown>;
    if (obj.schemaVersion !== CARGO_PRESET_SCHEMA_VERSION) continue;
    if (typeof obj.id !== 'string' || !obj.id.trim() || seenIds.has(obj.id)) continue;
    if (typeof obj.name !== 'string' || !VALID_KINDS.includes(obj.kind as CargoKind)) continue;
    const draft: CustomCargoPresetDraft = {
      name: obj.name,
      kind: obj.kind as CargoKind,
      length_mm: Number(obj.length_mm),
      width_mm: Number(obj.width_mm),
      height_mm: Number(obj.height_mm),
      mass_kg: Number(obj.mass_kg),
      cogHeight_mm: Number(obj.cogHeight_mm),
      stackable: Boolean(obj.stackable),
      ...(VALID_TEMP_ZONES.includes(obj.tempZone as TempZone) ? { tempZone: obj.tempZone as TempZone } : {}),
      ...(obj.liquidFill === null || isFiniteNum(obj.liquidFill) ? { liquidFill: obj.liquidFill as number | null } : {}),
      ...(VALID_ROLL_AXES.includes(obj.rollAxis as RollAxis) ? { rollAxis: obj.rollAxis as RollAxis } : {}),
      ...(obj.cylinderRadius_mm === null || isFiniteNum(obj.cylinderRadius_mm)
        ? { cylinderRadius_mm: obj.cylinderRadius_mm as number | null }
        : {}),
      ...(obj.wedgeHeight_mm === null || isFiniteNum(obj.wedgeHeight_mm)
        ? { wedgeHeight_mm: obj.wedgeHeight_mm as number | null }
        : {}),
      ...(obj.cradleAngle_deg === null || isFiniteNum(obj.cradleAngle_deg)
        ? { cradleAngle_deg: obj.cradleAngle_deg as number | null }
        : {}),
      ...(typeof obj.note === 'string' ? { note: obj.note } : {}),
    };
    if (validateCargoPresetDraft(draft).length > 0) continue;
    seenIds.add(obj.id);
    const now = new Date().toISOString();
    out.push({
      ...normalizeDraft(draft),
      schemaVersion: CARGO_PRESET_SCHEMA_VERSION,
      id: obj.id,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    });
  }
  return out;
}

/** Kort svensk sammanfattning för visning i rullistor och mallkort. */
export function formatCargoPresetSummary(p: CustomCargoPreset): string {
  const dims = `${(p.length_mm / 1000).toFixed(2).replace('.', ',')}×${(p.width_mm / 1000).toFixed(2).replace('.', ',')} m`;
  const temp =
    p.tempZone === 'frozen'
      ? ' · Frys'
      : p.tempZone === 'chilled'
        ? ' · Kyl'
        : p.tempZone === 'heated'
          ? ' · Värme'
          : '';
  return `${p.mass_kg.toLocaleString('sv-SE')} kg · ${dims}${temp}`;
}
