/**
 * Hook för autosparning av aktivt fritt scenario, sparade scenarier (med sanitizeScenario)
 * samt JSON-import och -radering.
 */
import { useCallback, useEffect, useState } from 'react';
import { defaultScenarioCMO123, sanitizeScenario, type Scenario } from '../../cargo/scenario';
import { KEYS, readJson, writeJson } from '../../state/store';

export interface UseScenarioPersistenceOpts {
  validVehicleIds: string[];
  validCustomTrailerIds?: string[];
  validCustomSemiIds?: string[];
}

export function useScenarioPersistence({
  validVehicleIds,
  validCustomTrailerIds,
  validCustomSemiIds,
}: UseScenarioPersistenceOpts) {
  // Engångsbyte av standardfordon till CMO123 (v0.5). Meddelas bara om det fanns ett tidigare scenario.
  const [switchedToCmo] = useState(() => {
    const done = readJson<string | null>(KEYS.defaultVehicle, null) === 'CMO123';
    if (!done) writeJson(KEYS.defaultVehicle, 'CMO123');
    return !done;
  });
  const [hadPrevious] = useState(() => readJson<Scenario | null>(KEYS.current, null) !== null);

  const loadFreeScenario = useCallback(
    (consumeMigration = false): Scenario => {
      if (consumeMigration && switchedToCmo) return defaultScenarioCMO123();
      const raw = readJson<unknown>(KEYS.current, null);
      if (!raw) return defaultScenarioCMO123();
      const res = sanitizeScenario(raw, {
        validVehicleIds,
        validCustomTrailerIds,
        validCustomSemiIds,
        fallbackVehicleId: 'CMO123',
      });
      return res.scenario ?? defaultScenarioCMO123();
    },
    [switchedToCmo, validVehicleIds, validCustomTrailerIds, validCustomSemiIds],
  );

  const [saved, setSaved] = useState<Scenario[]>(() => {
    const raw = readJson<unknown>(KEYS.scenarios, []);
    if (!Array.isArray(raw)) return [];
    return raw
      .map(
        (s) =>
          sanitizeScenario(s, {
            validVehicleIds,
            validCustomTrailerIds,
            validCustomSemiIds,
            fallbackVehicleId: 'CMO123',
          }).scenario,
      )
      .filter((s): s is Scenario => s !== null);
  });

  const saveScenarioEntry = useCallback((scenario: Scenario, rawName: string): Scenario | null => {
    const name = rawName.trim();
    if (!name) return null;
    const entry: Scenario = { ...scenario, name, id: `s-${Date.now()}`, updatedAt: new Date().toISOString() };
    setSaved((prev) => {
      const next = [entry, ...prev.filter((x) => x.name !== name)];
      writeJson(KEYS.scenarios, next);
      return next;
    });
    return entry;
  }, []);

  const deleteSavedScenario = useCallback((id: string) => {
    setSaved((prev) => {
      const next = prev.filter((q) => q.id !== id);
      writeJson(KEYS.scenarios, next);
      return next;
    });
  }, []);

  const replaceSavedScenarios = useCallback((next: Scenario[]) => {
    setSaved(next);
    writeJson(KEYS.scenarios, next);
  }, []);

  const parseImportedScenario = useCallback(
    (jsonText: string) => {
      const parsed: unknown = JSON.parse(jsonText);
      return sanitizeScenario(parsed, {
        validVehicleIds,
        validCustomTrailerIds,
        validCustomSemiIds,
        fallbackVehicleId: 'CMO123',
      });
    },
    [validVehicleIds, validCustomTrailerIds, validCustomSemiIds],
  );

  return {
    switchedToCmo,
    hadPrevious,
    loadFreeScenario,
    saved,
    saveScenarioEntry,
    deleteSavedScenario,
    replaceSavedScenarios,
    parseImportedScenario,
  };
}

/** Autosparar aktivt scenario till localStorage när spelaren befinner sig i Fritt läge. */
export function useAutosaveFreeScenario(scenario: Scenario, isFree: boolean) {
  useEffect(() => {
    if (isFree) writeJson(KEYS.current, scenario);
  }, [scenario, isFree]);
}
