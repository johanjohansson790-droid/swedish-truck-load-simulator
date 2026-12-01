/**
 * Ursprung (proveniens) för en enskild uppgift i en fordonsprofil.
 *
 * Ägarens regel 1: hitta aldrig på fordonsdata. En uppgift utan angiven källa i `provenance` har därför alltid
 * statusen "unknown". Den får aldrig visas som "verified" eller som någon annan status bara för att den saknas.
 */
import type { ProvenanceStatus, VehicleProfile } from './types';

export function provenanceStatus(v: Pick<VehicleProfile, 'provenance'>, key: string): ProvenanceStatus {
  return v.provenance?.[key]?.status ?? 'unknown';
}
