/**
 * Fordonsregister. Inbyggda profiler + användarens egna (localStorage / JSON-import).
 * Nya fordon (t.ex. CMO123, EJM75C, TUN52A, RJW454, DNL393, AFG089) läggs till som
 * nya profilfiler i ./profiles utan ändringar i fysikmotorn.
 */
import { EAO533 } from './profiles/EAO533';
import type { VehicleProfile } from './types';
import { validateProfile } from './adapter';

export const BUILTIN_PROFILES: VehicleProfile[] = [EAO533];

/** Registreringsnummer som är förberedda men ännu saknar data. */
export const PLANNED_REGISTRATIONS = ['CMO123', 'EJM75C', 'TUN52A', 'RJW454', 'DNL393', 'AFG089'];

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
