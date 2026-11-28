import { describe, expect, it } from 'vitest';
import { cloneProfile, MANUAL_SOURCE, migrateProfile } from '../src/vehicles/registry';
import { validateProfile } from '../src/vehicles/adapter';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

/** Simulerar en profil som sparats i webbläsaren med v0.3 (revision saknas = 1). */
function storedOld() {
  const p = cloneProfile(EAO533);
  delete p.revision;
  p.axles[0]!.technicalMax_kg = 7500; // felaktig manuell uppgift
  p.provenance['axles.A1.technicalMax_kg'] = { status: 'preliminary', source: MANUAL_SOURCE };
  p.axles[1]!.twinTyres = true; // manuellt angivet
  p.provenance['axles.A2.twinTyres'] = { status: 'preliminary', source: MANUAL_SOURCE };
  p.axles[0]!.tare_kg = 6000; // uppmätt via kalibrering
  p.provenance['axles.A1.tare_kg'] = { status: 'measured', source: 'Kalibrering 2026-11-27', uncertainty: 100 };
  p.groups[1].share = { kind: 'fixed', shares: { A2: 0.55, A3: 0.45 } };
  p.groups[1].shareUncertainty = 0.03;
  p.provenance['groups.bogie.share'] = { status: 'measured', source: 'Kalibrering 2026-11-27', uncertainty: 0.03 };
  return p;
}

describe('Migrering av sparade fordonsprofiler', () => {
  it('nyare inbyggd revision: verifierade registeruppgifter vinner, egna värden och mätningar behålls', () => {
    const m = migrateProfile(storedOld(), EAO533);
    expect(m.migrated).toBe(true);
    expect(m.profile.revision).toBe(EAO533.revision);
    // Registret (verifierat) går före gammal manuell uppgift
    expect(m.profile.axles[0]!.technicalMax_kg).toBe(8000);
    expect(m.replacedByVerified).toContain('axles.A1.technicalMax_kg');
    // Manuellt angivet dubbelmontage och uppmätt tomvikt/boggiandel behålls
    expect(m.profile.axles[1]!.twinTyres).toBe(true);
    expect(m.profile.axles[0]!.tare_kg).toBe(6000);
    expect(m.profile.provenance['axles.A1.tare_kg']!.status).toBe('measured');
    expect(m.profile.groups[1].share.shares).toEqual({ A2: 0.55, A3: 0.45 });
    expect(m.profile.groups[1].shareUncertainty).toBe(0.03);
    expect(m.kept).toEqual(expect.arrayContaining(['axles.A2.twinTyres', 'axles.A1.tare_kg', 'groups.bogie.share']));
    // Tjänstevikten är registrets värde (oförändrad); modellens tomvikt är summan av axlarna
    expect(m.profile.weights.kerb_kg).toBe(13085);
    expect(validateProfile(m.profile)).toEqual([]);
  });

  it('samma revision: sparad profil används oförändrad', () => {
    const p = cloneProfile(EAO533);
    p.axles[1]!.twinTyres = true;
    const m = migrateProfile(p, EAO533);
    expect(m.migrated).toBe(false);
    expect(m.profile).toBe(p);
  });
});
