import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { cargoSpaceOf, defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import { lashingPlan } from '../src/physics/lashing';
import { securingAnalysis } from '../src/physics/securing';
import { formatLoadReport } from '../src/report';
import { unloadingPlan } from '../src/unloading';
import { CMO123 } from '../src/vehicles/profiles/CMO123';

describe('Beräkningsbesked (formatLoadReport)', () => {
  const space = cargoSpaceOf(CMO123);

  it('redovisar fordon, förbehåll, axeltryck, placerade kollin och uttryckligt "kan inte fastställas" för okända gränser', () => {
    const s = defaultScenarioCMO123();
    const analysis = analyze(CMO123, s.items, { roadClass: 'BK1', lifted: [], samples: 50 });
    const securing = securingAnalysis(s.items, space, { mu: 0.2, body: 'unknown', payload_kg: CMO123.weights.payloadMax_kg });
    const lashing = lashingPlan(s.items, space, securing, { stf_daN: 250 });
    const unload = unloadingPlan(CMO123, s.items, { roadClass: 'BK1', lifted: [] });

    const txt = formatLoadReport({
      version: '0.28.0',
      scenarioName: s.name,
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      items: s.items,
      analysis,
      securing,
      lashing,
      stf_daN: 250,
      needsFrictionCertificate: false,
      unload,
    });

    expect(txt).toContain('BERÄKNINGSUNDERLAG – LASTSIMULATOR v0.28.0');
    expect(txt).toContain('Ersätter inte vägning');
    expect(txt).toContain('CMO123 – Volvo FM 62TR');
    expect(txt).toContain('1. AXELTRYCK OCH VIKTKONTROLLER');
    expect(txt).toContain('kan inte fastställas'); // A2/A3 teknisk max eller okänd karossklass
    expect(txt).toContain('Karossklass: okänd (kan inte fastställas)');
    expect(txt).toContain('4. PLACERADE KOLLIN');
  });

  it('redovisar varning vid delavlastning, intygskrav för friktion samt okänd/känd surrningspunkt enligt 15 §', () => {
    const items = [
      ...Array.from({ length: 6 }, (_, k) => ({
        ...makePallet('EUR', 1300, Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `S2-${k + 1}`),
        stop: 2,
      })),
      ...Array.from({ length: 6 }, (_, k) => ({
        ...makePallet('EUR', 800, 4.8 + Math.floor(k / 3) * 1.2, 0.025 + (k % 3) * 0.8, `S1-${k + 1}`),
        stop: 1,
      })),
    ];
    const opts = { roadClass: 'BK1' as const, lifted: [] as string[] };
    const analysis = analyze(CMO123, items, { ...opts, samples: 0 });
    const securing = securingAnalysis(items, space, { mu: 0.45, body: 'XL', payload_kg: CMO123.weights.payloadMax_kg });
    const lashing = lashingPlan(items, space, securing, { stf_daN: 500, anchorLc_daN: null });
    const unload = unloadingPlan(CMO123, items, opts);

    const txt = formatLoadReport({
      version: '0.28.0',
      scenarioName: 'Framaxelfällan',
      vehicle: CMO123,
      roadClass: 'BK1',
      lifted: [],
      items,
      analysis,
      securing,
      lashing,
      stf_daN: 500,
      needsFrictionCertificate: true,
      unload,
    });

    expect(txt).toContain('2. LOSSNINGSFÖRLOPP');
    expect(txt).toContain('! Varning Efter stopp 1');
    expect(txt).toContain('KRÄVER INTYG enligt bilaga 1');
    expect(txt).toContain('EN 12642 kod XL');
    expect(txt).toContain('Surrningspunkter (15 §): kraft per punkt 500 daN · märkt kapacitet okänd – kan inte fastställas');
  });
});
