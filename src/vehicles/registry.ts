/**
 * Fordonsregister. Inbyggda profiler + användarens egna (localStorage / JSON-import).
 * Nya fordon (t.ex. CMO123, EJM75C, TUN52A, RJW454, DNL393, AFG089) läggs till som
 * nya profilfiler i ./profiles utan ändringar i fysikmotorn.
 */
import { CMO123 } from './profiles/CMO123';
import { EAO533 } from './profiles/EAO533';
import { TYP_DRAGBIL_6X4 } from './profiles/TYP_DRAGBIL_6X4';
import type { VehicleProfile } from './types';
import { validateProfile } from './adapter';

/** Första profilen är standardfordon. */
export const BUILTIN_PROFILES: VehicleProfile[] = [CMO123, EAO533, TYP_DRAGBIL_6X4];

/** Registreringsnummer som är förberedda men ännu saknar data. */
export const PLANNED_REGISTRATIONS = ['EJM75C', 'TUN52A', 'RJW454', 'DNL393', 'AFG089'];

/** Returnerar true om fordons-id:t tillhör en inbyggd profil (får aldrig raderas). */
export function isBuiltinVehicleId(id: string, builtins: readonly VehicleProfile[] = BUILTIN_PROFILES): boolean {
  return builtins.some((b) => b.id === id);
}

export function cloneProfile(p: VehicleProfile): VehicleProfile {
  return JSON.parse(JSON.stringify(p)) as VehicleProfile;
}

export function findProfile(list: VehicleProfile[], registration: string): VehicleProfile | undefined {
  const r = registration.toUpperCase().replace(/\s+/g, '');
  return list.find((p) => p.registration === r);
}

export function parseProfileJson(text: string): { profile: VehicleProfile | null; errors: string[] } {
  try {
    const p = JSON.parse(text) as VehicleProfile;
    const errors = validateProfile(p);
    return { profile: errors.length ? null : p, errors };
  } catch (e) {
    return { profile: null, errors: [`Ogiltig JSON: ${(e as Error).message}`] };
  }
}

/** Källa som gränssnittet sätter på manuellt inmatade värden. */
export const MANUAL_SOURCE = 'Manuellt inmatat i simulatorn';

type AnyObj = Record<string, unknown>;

/** Läs/skriv ett fält i en profil via proveniensnyckel ("axles.A1.tare_kg", "groups.bogie.share", "cargoSpace.front_mm" …). */
function fieldRef(p: VehicleProfile, key: string): { obj: AnyObj; field: string } | null {
  const parts = key.split('.');
  if (parts[0] === 'axles' && parts.length === 3) {
    const ax = p.axles.find((a) => a.id === parts[1]);
    return ax ? { obj: ax as unknown as AnyObj, field: parts[2]! } : null;
  }
  if (parts[0] === 'groups' && parts.length === 3) {
    const g = p.groups.find((x) => x.id === parts[1]);
    return g ? { obj: g as unknown as AnyObj, field: parts[2]! } : null;
  }
  if (
    (parts[0] === 'weights' ||
      parts[0] === 'cargoSpace' ||
      parts[0] === 'coupling' ||
      parts[0] === 'dimensions' ||
      parts[0] === 'powertrain' ||
      parts[0] === 'dynamics' ||
      parts[0] === 'bodyAccess') &&
    parts.length === 2
  ) {
    const sub = (p as unknown as AnyObj)[parts[0]];
    if (sub && typeof sub === 'object') return { obj: sub as AnyObj, field: parts[1]! };
    return null;
  }
  if (parts.length === 1 && parts[0] === 'rearOverhang_mm') return { obj: p as unknown as AnyObj, field: parts[0] };
  return null;
}

export interface MigrationResult {
  profile: VehicleProfile;
  migrated: boolean;
  /** Egna värden som behölls */
  kept: string[];
  /** Egna värden som ersattes av verifierade registeruppgifter */
  replacedByVerified: string[];
}

/**
 * Sparad (användarändrad) profil mot inbyggd profil. Om den inbyggda har högre revision används den, och
 * användarens manuella/uppmätta värden förs över – utom där den nya profilen har en verifierad uppgift.
 */
export function migrateProfile(stored: VehicleProfile, builtin: VehicleProfile | undefined): MigrationResult {
  if (!builtin || (stored.revision ?? 1) >= (builtin.revision ?? 1)) return { profile: stored, migrated: false, kept: [], replacedByVerified: [] };
  const next = cloneProfile(builtin);
  const kept: string[] = [];
  const replacedByVerified: string[] = [];
  for (const [key, prov] of Object.entries(stored.provenance)) {
    const userValue = prov.status === 'measured' || prov.source === MANUAL_SOURCE;
    if (!userValue) continue;
    if (next.provenance[key]?.status === 'verified') {
      replacedByVerified.push(key);
      continue;
    }
    const from = fieldRef(stored, key);
    const to = fieldRef(next, key);
    if (!from || !to || !(from.field in from.obj)) continue;
    to.obj[to.field] = JSON.parse(JSON.stringify(from.obj[from.field]));
    if (key.endsWith('.share')) {
      // Boggiandel: osäkerheten hör ihop med andelen
      (to.obj as AnyObj).shareUncertainty = (from.obj as AnyObj).shareUncertainty;
    }
    next.provenance[key] = { ...prov };
    kept.push(key);
  }
  return { profile: next, migrated: true, kept, replacedByVerified };
}

/**
 * Returnerar true om en lagrad kopia av en inbyggd profil innehåller egna användarändringar
 * (manuella inmatningar eller användarens egna mätningar som inte finns i originalprofilen).
 */
export function hasUserProfileEdits(stored: VehicleProfile, builtin: VehicleProfile): boolean {
  for (const [key, prov] of Object.entries(stored.provenance ?? {})) {
    if (prov.source === MANUAL_SOURCE) return true;
    const baseProv = builtin.provenance?.[key];
    if (prov.status === 'measured' && (!baseProv || baseProv.source !== prov.source || baseProv.note !== prov.note)) {
      return true;
    }
    if (prov.status === 'preliminary' && baseProv?.status !== 'preliminary') {
      return true;
    }
  }
  return false;
}

/**
 * Filtrera fordonslistan inför lagring i localStorage: spara aldrig inbyggda profiler som
 * inte ändrats (annars fryses gamla data hos användaren och rättelser i nya versioner blockeras).
 */
export function filterStorableVehicles(
  list: readonly VehicleProfile[],
  builtins: readonly VehicleProfile[] = BUILTIN_PROFILES,
): VehicleProfile[] {
  const byId = new Map(builtins.map((b) => [b.id, b]));
  return list.filter((v) => {
    const b = byId.get(v.id);
    if (!b) return true;
    return JSON.stringify(v) !== JSON.stringify(b);
  });
}

/**
 * Slå ihop inbyggda fordonsprofiler med användarens lagrade lista:
 *  - Egna importerade/skapade profiler behålls.
 *  - Inbyggda profiler utan användarändringar använder alltid den färska inbyggda profilen (och rensas ur lagringen).
 *  - Inbyggda profiler med användarändringar migreras vid nyare revision.
 */
export function resolveStoredVehicles(
  stored: readonly VehicleProfile[],
  builtins: readonly VehicleProfile[] = BUILTIN_PROFILES,
): { vehicles: VehicleProfile[]; messages: string[]; shouldRewriteStorage: boolean } {
  const out = builtins.map(cloneProfile);
  const messages: string[] = [];
  let shouldRewriteStorage = false;
  for (const u of stored) {
    if (!u || typeof u !== 'object' || typeof u.id !== 'string') {
      shouldRewriteStorage = true;
      continue;
    }
    const k = out.findIndex((p) => p.id === u.id);
    if (k < 0) {
      out.push(u);
      continue;
    }
    const builtin = builtins[k]!;
    if (!hasUserProfileEdits(u, builtin)) {
      // Oförändrad kopia av inbyggd profil (t.ex. från äldre version) – behåll färsk inbyggd profil och rensa lagringen
      shouldRewriteStorage = true;
      continue;
    }
    const m = migrateProfile(u, builtin);
    out[k] = m.profile;
    if (m.migrated) {
      shouldRewriteStorage = true;
      messages.push(
        `Fordonsprofilen ${u.registration} har uppdaterats med verifierade registeruppgifter.` +
          (m.kept.length ? ` Dina egna värden behölls (${m.kept.length} st).` : '') +
          (m.replacedByVerified.length ? ` ${m.replacedByVerified.length} egna värden ersattes av registeruppgifter.` : ''),
      );
    }
  }
  return { vehicles: out, messages, shouldRewriteStorage };
}
