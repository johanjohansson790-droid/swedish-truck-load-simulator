/**
 * Samlad Åkeribackup (JSON) för 1-klicks säkerhetskopiering och flytt mellan Windows-dator och iPad Pro.
 *
 * Ren TypeScript-modul (noll Three.js/React):
 *  - Exporterar egna fordon (aldrig oförändrade inbyggda profiler CMO123/EAO533/TYP6X4),
 *    egna släpprofiler, vågmätningar och sparade scenarier i en enda JSON-fil.
 *  - Validerar samtliga importerade poster mot befintliga scheman (`validateProfile`,
 *    `sanitizeStoredCustomTrailers`, `parseMeasurementsJson`, `sanitizeScenario`).
 *  - Skyddar alltid inbyggda fordonsprofiler (`isBuiltinVehicleId`) mot överskrivning.
 *  - Slår ihop icke-destruktivt med dubblettskydd och tydlig sammanfattning.
 */
import { parseMeasurementsJson, type Measurement } from '../calibration/calibration';
import { sanitizeStoredCargoPresets, type CustomCargoPreset } from '../cargo/cargoPresets';
import { sanitizeScenario, type Scenario } from '../cargo/scenario';
import { validateProfile } from '../vehicles/adapter';
import { normalizeRegistration } from '../vehicles/builder';
import { BUILTIN_PROFILES, filterStorableVehicles, isBuiltinVehicleId } from '../vehicles/registry';
import { sanitizeStoredCustomSemis, type CustomSemiProfile } from '../vehicles/semiBuilder';
import { sanitizeStoredCustomTrailers, type CustomTrailerProfile } from '../vehicles/trailerBuilder';
import type { VehicleProfile } from '../vehicles/types';

export const FLEET_BACKUP_SCHEMA_VERSION = 1 as const;

export interface FleetBackupFile {
  schemaVersion: typeof FLEET_BACKUP_SCHEMA_VERSION;
  kind: 'stls-fleet-backup';
  appVersion: string;
  exportedAt: string;
  customVehicles: VehicleProfile[];
  customTrailers: CustomTrailerProfile[];
  /** Egna påhängsvagnar / semitrailers (valfritt i v2.10.0-backupfiler → bakåtkompatibelt) */
  customSemis?: CustomSemiProfile[];
  /** Egna återanvändbara godsmallar (valfritt i v2.10–v2.11-backupfiler → bakåtkompatibelt) */
  customCargoPresets?: CustomCargoPreset[];
  measurements: Measurement[];
  savedScenarios: Scenario[];
}

export interface ParsedFleetBackup {
  backup: {
    customVehicles: VehicleProfile[];
    customTrailers: CustomTrailerProfile[];
    customSemis: CustomSemiProfile[];
    customCargoPresets: CustomCargoPreset[];
    measurements: Measurement[];
    savedScenarios: Scenario[];
  } | null;
  errors: string[];
  warnings: string[];
}

export interface FleetBackupImportSummary {
  addedVehicles: number;
  skippedVehicles: number;
  addedTrailers: number;
  skippedTrailers: number;
  addedSemis: number;
  skippedSemis: number;
  addedCargoPresets: number;
  skippedCargoPresets: number;
  addedMeasurements: number;
  skippedMeasurements: number;
  addedScenarios: number;
  skippedScenarios: number;
  warnings: string[];
}

export interface MergedFleetBackupResult {
  nextVehicles: VehicleProfile[];
  nextCustomTrailers: CustomTrailerProfile[];
  nextCustomSemis: CustomSemiProfile[];
  nextCargoPresets: CustomCargoPreset[];
  nextMeasurements: Measurement[];
  nextSavedScenarios: Scenario[];
  summary: FleetBackupImportSummary;
}

/** Exportera ett komplett åkeripaket (egna fordon, egna släp, egna påhängsvagnar, egna godsmallar, vågmätningar & sparade scenarier) som JSON. */
export function exportFleetBackupJson(input: {
  appVersion: string;
  vehicles: readonly VehicleProfile[];
  customTrailers: readonly CustomTrailerProfile[];
  customSemis?: readonly CustomSemiProfile[];
  customCargoPresets?: readonly CustomCargoPreset[];
  measurements: readonly Measurement[];
  savedScenarios: readonly Scenario[];
}): string {
  // Exportera endast egna fordon (aldrig inbyggda CMO123/EAO533/TYP6X4 så registerdata inte fryses)
  const customVehicles = filterStorableVehicles([...input.vehicles], BUILTIN_PROFILES).filter(
    (v) => !isBuiltinVehicleId(v.id),
  );
  const payload: FleetBackupFile = {
    schemaVersion: FLEET_BACKUP_SCHEMA_VERSION,
    kind: 'stls-fleet-backup',
    appVersion: input.appVersion,
    exportedAt: new Date().toISOString(),
    customVehicles,
    customTrailers: [...input.customTrailers],
    customSemis: [...(input.customSemis ?? [])],
    customCargoPresets: [...(input.customCargoPresets ?? [])],
    measurements: [...input.measurements],
    savedScenarios: [...input.savedScenarios],
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * Tolka och strikt validera en importerad Åkeribackup-fil (JSON).
 * Inbyggda fordonsprofiler skyddas alltid och ogiltiga poster hoppas över med tydliga varningar.
 */
export function parseFleetBackupJson(
  text: string,
  ctx: {
    existingVehicles: readonly VehicleProfile[];
    existingTrailers: readonly CustomTrailerProfile[];
    existingSemis?: readonly CustomSemiProfile[];
  },
): ParsedFleetBackup {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { backup: null, errors: [`Ogiltig JSON i Åkeribackup: ${(e as Error).message}`], warnings: [] };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { backup: null, errors: ['Filen är inte en giltig Åkeribackup-fil (förväntar ett JSON-objekt).'], warnings: [] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== FLEET_BACKUP_SCHEMA_VERSION) {
    return {
      backup: null,
      errors: [`Okänd schemaversion i Åkeribackup (${String(obj.schemaVersion)}). Förväntar version ${FLEET_BACKUP_SCHEMA_VERSION}.`],
      warnings: [],
    };
  }
  if (obj.kind !== undefined && obj.kind !== 'stls-fleet-backup') {
    return {
      backup: null,
      errors: ['Filen ser inte ut att vara en Åkeribackup från Lastsimulator (fel filtyp).'],
      warnings: [],
    };
  }

  const warnings: string[] = [];

  // 1. Validera egna fordon (aldrig tillåtet att skriva över inbyggda profiler)
  const customVehicles: VehicleProfile[] = [];
  const rawVehicles = Array.isArray(obj.customVehicles) ? obj.customVehicles : [];
  for (let i = 0; i < rawVehicles.length; i++) {
    const item = rawVehicles[i];
    if (!item || typeof item !== 'object') {
      warnings.push(`Fordon #${i + 1} hoppades över (ogiltigt objekt).`);
      continue;
    }
    const cand = item as VehicleProfile;
    if (typeof cand.id !== 'string' || !cand.id.trim()) {
      warnings.push(`Fordon #${i + 1} hoppades över (saknar id).`);
      continue;
    }
    if (isBuiltinVehicleId(cand.id) || isBuiltinVehicleId(cand.registration)) {
      warnings.push(`Inbyggd profil ${cand.registration || cand.id} hoppades över (skyddad mot överskrivning).`);
      continue;
    }
    const errs = validateProfile(cand);
    if (errs.length > 0) {
      warnings.push(`Fordon ${cand.registration || cand.id} hoppades över: ${errs[0]}`);
      continue;
    }
    customVehicles.push(cand);
  }

  // 2. Validera egna släpprofiler
  const rawTrailers = Array.isArray(obj.customTrailers) ? obj.customTrailers : [];
  const customTrailers = sanitizeStoredCustomTrailers(rawTrailers);
  if (rawTrailers.length > customTrailers.length) {
    warnings.push(`${rawTrailers.length - customTrailers.length} ogiltiga släpprofiler i backupen hoppades över.`);
  }

  // 2b. Validera egna påhängsvagnar (valfritt för bakåtkompatibilitet med v2.10.0)
  const rawSemis = Array.isArray(obj.customSemis) ? obj.customSemis : [];
  const customSemis = sanitizeStoredCustomSemis(rawSemis);
  if (rawSemis.length > customSemis.length) {
    warnings.push(`${rawSemis.length - customSemis.length} ogiltiga påhängsvagnsprofiler i backupen hoppades över.`);
  }

  // 2c. Validera egna godsmallar (valfritt för bakåtkompatibilitet med v2.10–v2.11)
  const rawPresets = Array.isArray(obj.customCargoPresets) ? obj.customCargoPresets : [];
  const customCargoPresets = sanitizeStoredCargoPresets(rawPresets);
  if (rawPresets.length > customCargoPresets.length) {
    warnings.push(`${rawPresets.length - customCargoPresets.length} ogiltiga godsmallar i backupen hoppades över.`);
  }

  // Sammanlagd fordons-, släp- och påhängsvagnslista för att validera mätningar & scenarier
  const allVehicles: VehicleProfile[] = [...ctx.existingVehicles];
  for (const v of customVehicles) {
    if (!allVehicles.some((x) => x.id === v.id)) allVehicles.push(v);
  }
  const allVehicleIds = [...new Set(allVehicles.flatMap((v) => [v.id, v.registration]))];
  const allTrailerIds = [
    ...new Set([...ctx.existingTrailers.map((t) => t.id), ...customTrailers.map((t) => t.id)]),
  ];
  const allSemiIds = [
    ...new Set([...(ctx.existingSemis ?? []).map((s) => s.id), ...customSemis.map((s) => s.id)]),
  ];

  // 3. Validera vågmätningar per fordon via parseMeasurementsJson
  const measurements: Measurement[] = [];
  const rawMeas = Array.isArray(obj.measurements) ? obj.measurements : [];
  const byVeh = new Map<string, unknown[]>();
  for (let i = 0; i < rawMeas.length; i++) {
    const m = rawMeas[i];
    if (!m || typeof m !== 'object' || typeof (m as { vehicleId?: unknown }).vehicleId !== 'string') {
      warnings.push(`Vågmätning #${i + 1} hoppades över (saknar fordons-id).`);
      continue;
    }
    const vid = (m as { vehicleId: string }).vehicleId;
    const arr = byVeh.get(vid) ?? [];
    arr.push(m);
    byVeh.set(vid, arr);
  }
  for (const [vid, list] of byVeh.entries()) {
    const veh = allVehicles.find(
      (v) => v.id === vid || v.registration.toUpperCase() === vid.toUpperCase(),
    );
    if (!veh) {
      warnings.push(`${list.length} vågmätning(ar) för okänt fordon "${vid}" hoppades över.`);
      continue;
    }
    const parsedM = parseMeasurementsJson(JSON.stringify(list), veh);
    measurements.push(...parsedM.measurements);
    if (parsedM.errors.length > 0) {
      warnings.push(`Vågmätningar för ${veh.registration}: ${parsedM.errors[0]}`);
    }
  }

  // 4. Validera sparade scenarier mot sammanslagna fordon + släp + påhängsvagnar
  const savedScenarios: Scenario[] = [];
  const rawScen = Array.isArray(obj.savedScenarios) ? obj.savedScenarios : [];
  for (let i = 0; i < rawScen.length; i++) {
    const res = sanitizeScenario(rawScen[i], {
      validVehicleIds: allVehicleIds,
      validCustomTrailerIds: allTrailerIds,
      validCustomSemiIds: allSemiIds,
      fallbackVehicleId: 'CMO123',
    });
    if (res.scenario) {
      savedScenarios.push(res.scenario);
      if (res.warnings.length > 0) {
        warnings.push(`Scenario "${res.scenario.name}": ${res.warnings[0]}`);
      }
    } else {
      warnings.push(`Sparat scenario #${i + 1} hoppades över (ogiltigt format).`);
    }
  }

  return {
    backup: { customVehicles, customTrailers, customSemis, customCargoPresets, measurements, savedScenarios },
    errors: [],
    warnings,
  };
}

/**
 * Icke-destruktiv sammanslagning av en validerad Åkeribackup med lokalt tillstånd.
 * Befintliga egna fordon, släp, påhängsvagnar, godsmallar, vågmätningar och scenarier bevaras och dubbletter hoppas över.
 */
export function mergeFleetBackup(
  current: {
    vehicles: readonly VehicleProfile[];
    customTrailers: readonly CustomTrailerProfile[];
    customSemis?: readonly CustomSemiProfile[];
    customCargoPresets?: readonly CustomCargoPreset[];
    measurements: readonly Measurement[];
    savedScenarios: readonly Scenario[];
  },
  incoming: NonNullable<ParsedFleetBackup['backup']>,
  parseWarnings: readonly string[] = [],
): MergedFleetBackupResult {
  const nextVehicles = [...current.vehicles];
  const existingVehKeys = new Set(
    current.vehicles.flatMap((v) => [v.id.toUpperCase(), normalizeRegistration(v.registration)]),
  );
  let addedVehicles = 0;
  let skippedVehicles = 0;
  for (const v of incoming.customVehicles) {
    if (
      isBuiltinVehicleId(v.id) ||
      existingVehKeys.has(v.id.toUpperCase()) ||
      existingVehKeys.has(normalizeRegistration(v.registration))
    ) {
      skippedVehicles++;
      continue;
    }
    nextVehicles.push(v);
    existingVehKeys.add(v.id.toUpperCase());
    existingVehKeys.add(normalizeRegistration(v.registration));
    addedVehicles++;
  }

  const nextCustomTrailers = [...current.customTrailers];
  const existingTrailerIds = new Set(current.customTrailers.map((t) => t.id.toUpperCase()));
  const existingTrailerRegs = new Set(current.customTrailers.map((t) => normalizeRegistration(t.registration)));
  let addedTrailers = 0;
  let skippedTrailers = 0;
  for (const t of incoming.customTrailers) {
    if (existingTrailerIds.has(t.id.toUpperCase()) || existingTrailerRegs.has(normalizeRegistration(t.registration))) {
      skippedTrailers++;
      continue;
    }
    nextCustomTrailers.push(t);
    existingTrailerIds.add(t.id.toUpperCase());
    existingTrailerRegs.add(normalizeRegistration(t.registration));
    addedTrailers++;
  }

  const curSemis = current.customSemis ?? [];
  const nextCustomSemis = [...curSemis];
  const existingSemiIds = new Set(curSemis.map((s) => s.id.toUpperCase()));
  const existingSemiRegs = new Set(curSemis.map((s) => normalizeRegistration(s.registration)));
  let addedSemis = 0;
  let skippedSemis = 0;
  for (const s of incoming.customSemis) {
    if (existingSemiIds.has(s.id.toUpperCase()) || existingSemiRegs.has(normalizeRegistration(s.registration))) {
      skippedSemis++;
      continue;
    }
    nextCustomSemis.push(s);
    existingSemiIds.add(s.id.toUpperCase());
    existingSemiRegs.add(normalizeRegistration(s.registration));
    addedSemis++;
  }

  const curPresets = current.customCargoPresets ?? [];
  const nextCargoPresets = [...curPresets];
  const existingPresetIds = new Set(curPresets.map((p) => p.id));
  const existingPresetNames = new Set(curPresets.map((p) => p.name.trim().toLowerCase()));
  let addedCargoPresets = 0;
  let skippedCargoPresets = 0;
  for (const p of incoming.customCargoPresets) {
    if (existingPresetIds.has(p.id) || existingPresetNames.has(p.name.trim().toLowerCase())) {
      skippedCargoPresets++;
      continue;
    }
    nextCargoPresets.push(p);
    existingPresetIds.add(p.id);
    existingPresetNames.add(p.name.trim().toLowerCase());
    addedCargoPresets++;
  }

  const nextMeasurements = [...current.measurements];
  const existingMeasIds = new Set(current.measurements.map((m) => m.id));
  let addedMeasurements = 0;
  let skippedMeasurements = 0;
  for (const m of incoming.measurements) {
    if (existingMeasIds.has(m.id)) {
      skippedMeasurements++;
      continue;
    }
    nextMeasurements.push(m);
    existingMeasIds.add(m.id);
    addedMeasurements++;
  }

  const nextSavedScenarios = [...current.savedScenarios];
  const existingScenIds = new Set(current.savedScenarios.map((s) => s.id));
  const existingScenNames = new Set(current.savedScenarios.map((s) => s.name.trim().toLowerCase()));
  let addedScenarios = 0;
  let skippedScenarios = 0;
  for (const s of incoming.savedScenarios) {
    if (existingScenIds.has(s.id) || existingScenNames.has(s.name.trim().toLowerCase())) {
      skippedScenarios++;
      continue;
    }
    nextSavedScenarios.push(s);
    existingScenIds.add(s.id);
    existingScenNames.add(s.name.trim().toLowerCase());
    addedScenarios++;
  }

  return {
    nextVehicles,
    nextCustomTrailers,
    nextCustomSemis,
    nextCargoPresets,
    nextMeasurements,
    nextSavedScenarios,
    summary: {
      addedVehicles,
      skippedVehicles,
      addedTrailers,
      skippedTrailers,
      addedSemis,
      skippedSemis,
      addedCargoPresets,
      skippedCargoPresets,
      addedMeasurements,
      skippedMeasurements,
      addedScenarios,
      skippedScenarios,
      warnings: [...parseWarnings],
    },
  };
}
