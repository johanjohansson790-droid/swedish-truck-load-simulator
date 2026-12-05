/**
 * Hook för fordonsprofiler och vågkalibreringsmätningar (laddning, lagring, import och återställning).
 * Oförändrade inbyggda profiler skrivs aldrig ned till localStorage (resolveStoredVehicles / filterStorableVehicles).
 */
import { useEffect, useMemo, useState } from 'react';
import { seedMeasurementsCMO123, type Measurement } from '../../calibration/calibration';
import { makePallet } from '../../cargo/scenario';
import { KEYS, readJson, writeJson } from '../../state/store';
import { BUILTIN_PROFILES, cloneProfile, filterStorableVehicles, isBuiltinVehicleId, resolveStoredVehicles } from '../../vehicles/registry';
import { sanitizeStoredCustomTrailers, type CustomTrailerProfile } from '../../vehicles/trailerBuilder';
import type { VehicleProfile } from '../../vehicles/types';

function loadVehicles(): { vehicles: VehicleProfile[]; message: string | null } {
  const user = readJson<VehicleProfile[]>(KEYS.vehicles, []);
  const res = resolveStoredVehicles(Array.isArray(user) ? user : [], BUILTIN_PROFILES);
  if (res.shouldRewriteStorage) {
    writeJson(KEYS.vehicles, filterStorableVehicles(res.vehicles, BUILTIN_PROFILES));
  }
  return { vehicles: res.vehicles, message: res.messages.length ? res.messages.join(' ') : null };
}

function loadCustomTrailers(): CustomTrailerProfile[] {
  const raw = readJson<unknown>(KEYS.customTrailers, []);
  const valid = sanitizeStoredCustomTrailers(raw);
  if (Array.isArray(raw) && raw.length !== valid.length) {
    writeJson(KEYS.customTrailers, valid);
  }
  return valid;
}

export function useVehicleStore() {
  const [initial] = useState(loadVehicles);
  const [vehicles, setVehicles] = useState<VehicleProfile[]>(initial.vehicles);
  const [customTrailers, setCustomTrailers] = useState<CustomTrailerProfile[]>(loadCustomTrailers);
  const validVehicleIds = useMemo(
    () => [...new Set(vehicles.flatMap((v) => [v.id, v.registration]))],
    [vehicles],
  );
  const validCustomTrailerIds = useMemo(
    () => customTrailers.map((t) => t.id),
    [customTrailers],
  );
  const [measurements, setMeasurements] = useState<Measurement[]>(() => {
    const stored = readJson<Measurement[]>(KEYS.measurements, []);
    if (stored.some((m) => m.vehicleId === 'CMO123')) return stored;
    // Användarens vägningar 2026-11-26: 200 kg gods mot framstammen (kolli 0,8 m långt → tyngdpunkt 0,4 m)
    const cargo = {
      ...makePallet('EUR', 200, 0, 0.825, 'Gods 200 kg'),
      kind: 'colli' as const,
      length: 0.8,
      width: 0.8,
      height: 0.5,
      cogHeight: 0.25,
    };
    return [...stored, ...seedMeasurementsCMO123(cargo)];
  });

  useEffect(() => void writeJson(KEYS.measurements, measurements), [measurements]);

  const persistVehicles = (next: VehicleProfile[]) => {
    setVehicles(next);
    writeJson(KEYS.vehicles, filterStorableVehicles(next, BUILTIN_PROFILES));
  };

  const persistCustomTrailers = (next: CustomTrailerProfile[]) => {
    setCustomTrailers(next);
    writeJson(KEYS.customTrailers, next);
  };

  const addCustomTrailer = (ct: CustomTrailerProfile) => {
    const exists = customTrailers.some((t) => t.id === ct.id);
    persistCustomTrailers(exists ? customTrailers.map((t) => (t.id === ct.id ? ct : t)) : [...customTrailers, ct]);
  };

  const updateCustomTrailer = (ct: CustomTrailerProfile): boolean => {
    if (!customTrailers.some((t) => t.id === ct.id)) return false;
    persistCustomTrailers(customTrailers.map((t) => (t.id === ct.id ? ct : t)));
    return true;
  };

  const deleteCustomTrailer = (trailerId: string): boolean => {
    if (!customTrailers.some((t) => t.id === trailerId)) return false;
    persistCustomTrailers(customTrailers.filter((t) => t.id !== trailerId));
    return true;
  };

  const replaceVehicle = (p: VehicleProfile) => {
    persistVehicles(vehicles.map((v) => (v.id === p.id ? p : v)));
  };

  const importVehicle = (p: VehicleProfile) => {
    const exists = vehicles.some((v) => v.id === p.id);
    persistVehicles(exists ? vehicles.map((v) => (v.id === p.id ? p : v)) : [...vehicles, p]);
  };

  const deleteCustomVehicle = (vehicleId: string): boolean => {
    if (isBuiltinVehicleId(vehicleId)) return false;
    if (!vehicles.some((v) => v.id === vehicleId)) return false;
    persistVehicles(vehicles.filter((v) => v.id !== vehicleId));
    setMeasurements((prev) => prev.filter((m) => m.vehicleId !== vehicleId));
    return true;
  };

  const resetBuiltinVehicle = (vehicleId: string) => {
    const b = BUILTIN_PROFILES.find((x) => x.id === vehicleId);
    if (b) replaceVehicle(cloneProfile(b));
    return b ?? null;
  };

  const addMeasurement = (m: Measurement) => setMeasurements((prev) => [...prev, m]);
  const importMeasurements = (incoming: readonly Measurement[]) => {
    const existingIds = new Set(measurements.map((x) => x.id));
    const freshCount = incoming.filter((m) => !existingIds.has(m.id)).length;
    if (freshCount > 0) {
      setMeasurements((prev) => {
        const ids = new Set(prev.map((x) => x.id));
        const toAdd = incoming.filter((m) => !ids.has(m.id));
        return toAdd.length ? [...prev, ...toAdd] : prev;
      });
    }
    return freshCount;
  };
  const removeMeasurement = (id: string) => setMeasurements((prev) => prev.filter((m) => m.id !== id));

  const applyBackupSlice = (slice: {
    nextVehicles: VehicleProfile[];
    nextCustomTrailers: CustomTrailerProfile[];
    nextMeasurements: Measurement[];
  }) => {
    persistVehicles(slice.nextVehicles);
    persistCustomTrailers(slice.nextCustomTrailers);
    setMeasurements(slice.nextMeasurements);
  };

  return {
    initialMessage: initial.message,
    vehicles,
    validVehicleIds,
    customTrailers,
    validCustomTrailerIds,
    addCustomTrailer,
    updateCustomTrailer,
    deleteCustomTrailer,
    measurements,
    replaceVehicle,
    importVehicle,
    deleteCustomVehicle,
    resetBuiltinVehicle,
    addMeasurement,
    importMeasurements,
    removeMeasurement,
    applyBackupSlice,
  };
}
