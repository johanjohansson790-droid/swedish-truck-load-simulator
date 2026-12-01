// @vitest-environment jsdom
/**
 * Regressionstester för v1.4.1 (granskning av v1.2.0–v1.4.0):
 *  1. Fastlåst 2-zons mellanvägg prövas mot sin egen, uppskattade kapacitet (800 daN), inte mot framstammens
 *     EN 12642-krav. Gods på bomplanet (Plan 2) prövas dessutom mot väggens övre del (riktlinjerna avsnitt 6.3).
 *  3. Fordonsmenyn visar aldrig en uppgift utan källa som "Verifierad".
 * (Punkt 2, källan till lag (2001:559), testas i tests/regulations-source.test.ts.)
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { makePallet } from '../src/cargo/scenario';
import { THERMO_WALL_MODEL, thermoWallSpan, type ThermoWallConfig } from '../src/cargo/thermoWall';
import type { CargoItem } from '../src/cargo/types';
import { lashingPlan } from '../src/physics/lashing';
import { resolvePowertrain } from '../src/physics/powertrain';
import { barrierLabel, deckUpperWallShare, securingAnalysis, wallCapacity } from '../src/physics/securing';
import { G } from '../src/physics/units';
import { AdvancedVehicleModal } from '../src/ui/components/AdvancedVehicleModal';
import { SecuringPanel } from '../src/ui/components/PhysicsPanels';
import { provText } from '../src/ui/components/format';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { provenanceStatus } from '../src/vehicles/provenance';
import type { VehicleProfile } from '../src/vehicles/types';

const space = { length: 7.3, width: 2.45, height: 2.6 };
const PAYLOAD = 13000;
const tw: ThermoWallConfig = { enabled: true, u_m: 3.6, frontZone: 'frozen', rearZone: 'chilled', lockedInRails: true };
const span = thermoWallSpan(tw);
const colV = (c: number) => 0.025 + c * 0.8;

/** EUR-pallar i rader om tre, längsgående, med första raden vid u0 (kedja utan glapp). */
function rows(u0: number, nRows: number, mass: number, w = 0, skipLast = 0): CargoItem[] {
  const out: CargoItem[] = [];
  for (let r = 0; r < nRows; r++)
    for (let c = 0; c < 3; c++) out.push({ ...makePallet('EUR', mass, u0 + r * 1.2, colV(c), `P${r}-${c}`), w });
  return skipLast ? out.slice(0, out.length - skipLast) : out;
}

describe('Punkt 1a – mellanväggen prövas mot sin egen kapacitet', () => {
  const DIV_CAP_N = THERMO_WALL_MODEL.blockingCapacity_daN * 10;

  it('8 t förstängt mot mellanväggen: 47 088 N > 8 000 N → klarar inte (tidigare godkänt mot framstammens 50 000 N)', () => {
    const items = rows(span.u1, 3, 1000, 0, 1); // 8 pallar à 1 000 kg direkt bakom väggen
    const sec = securingAnalysis(items, space, { body: 'L', payload_kg: PAYLOAD, dividerSpan: span });
    expect(sec.items.every((r) => r.status.forward === 'blocked')).toBe(true);
    // Framstammen bär inget av detta gods
    expect(sec.walls.forward.mass).toBe(0);
    expect(sec.walls.forward.load_N).toBe(0);
    const div = sec.barriers.find((b) => b.kind === 'divider' && b.dir === 'forward')!;
    expect(div.mass).toBe(8000);
    expect(div.load_N).toBeCloseTo(8000 * (0.8 - 0.2) * G, 6); // 47 088 N
    expect(div.capacity_N).toBe(DIV_CAP_N);
    expect(div.capacityEstimated).toBe(true);
    expect(div.ok).toBe(false);
    // Det gamla felet: samma kraft ligger under framstammens provkrav och gav "klarar"
    expect(div.load_N).toBeLessThan(wallCapacity('L', 'forward', PAYLOAD)!);
  });

  it('1 t mot mellanväggen: 5 886 N ≤ 8 000 N (uppskattat typvärde) → kan inte fastställas, aldrig godkänt', () => {
    const sec = securingAnalysis([makePallet('EUR', 1000, span.u1, colV(1), 'Kyl')], space, {
      body: 'L',
      payload_kg: PAYLOAD,
      dividerSpan: span,
    });
    const div = sec.barriers.find((b) => b.kind === 'divider' && b.dir === 'forward')!;
    expect(div.load_N).toBeCloseTo(1000 * 0.6 * G, 6);
    expect(div.ok).toBeNull();
    expect(barrierLabel(div)).toBe('mellanväggen (gods bakom, framåt)');
  });

  it('gods framför mellanväggen förstängs bakåt mot den och belastar inte bakdörrarna', () => {
    const sec = securingAnalysis([makePallet('EUR', 1000, span.u0 - 1.2, colV(1), 'Frys')], space, {
      body: 'L',
      payload_kg: PAYLOAD,
      dividerSpan: span,
    });
    expect(sec.items[0]!.status.backward).toBe('blocked');
    expect(sec.walls.backward.mass).toBe(0);
    const div = sec.barriers.find((b) => b.kind === 'divider' && b.dir === 'backward')!;
    expect(div.load_N).toBeCloseTo(1000 * (0.5 - 0.2) * G, 6); // 2 943 N
    expect(div.ok).toBeNull();
  });

  it('gods mot framstammen i främre zonen räknas fortfarande mot framstammen, gods bakom väggen mot väggen', () => {
    const items = [makePallet('EUR', 1000, 0, colV(1), 'Fram'), makePallet('EUR', 1000, span.u1, colV(1), 'Bak')];
    const sec = securingAnalysis(items, space, { body: 'L', payload_kg: PAYLOAD, dividerSpan: span });
    expect(sec.walls.forward.mass).toBe(1000);
    expect(sec.walls.forward.ok).toBe(true);
    expect(sec.barriers.find((b) => b.kind === 'divider' && b.dir === 'forward')!.mass).toBe(1000);
  });

  it('utan låst mellanvägg finns inga extra kontroller', () => {
    const sec = securingAnalysis(rows(0, 2, 800), space, { body: 'L', payload_kg: PAYLOAD });
    expect(sec.barriers).toEqual([]);
  });

  it('spärrbalk direkt bakom sista golvraden framför mellanväggen tar lasten bakåt (balken, inte väggen)', () => {
    const sec = securingAnalysis([makePallet('EUR', 1000, 0, colV(1), 'Fram')], space, {
      body: 'L',
      payload_kg: PAYLOAD,
      dividerSpan: span,
      bar: { count: 1, capacity_daN: 800 },
    });
    expect(sec.bar!.u).toBeCloseTo(1.2, 9);
    expect(sec.walls.backward.mass).toBe(1000);
    expect(sec.walls.backward.capacity_N).toBe(8000);
    expect(sec.barriers.some((b) => b.kind === 'divider')).toBe(false);
  });
});

describe('Punkt 1c – lastsäkringspanelen visar mellanväggens kontroll', () => {
  const panelText = (items: CargoItem[]) => {
    const result = securingAnalysis(items, space, { body: 'L', payload_kg: PAYLOAD, dividerSpan: span });
    const html = renderToStaticMarkup(
      createElement(SecuringPanel, {
        result,
        plan: lashingPlan(items, space, result, { stf_daN: 500 }),
        settings: { frictionId: 'none', body: 'L', stf: 500, deformable: false, lashOn: false, bar: false, barCount: 1, barLc: null, loop: false, loopLc: 2000 },
        onSettings: () => undefined,
        show3d: false,
        onShow3d: () => undefined,
        onBrakeTest: () => undefined,
        onCurveTest: () => undefined,
        busy: false,
        payload: PAYLOAD,
        items,
      }),
    );
    document.body.innerHTML = html;
    return (document.body.textContent ?? '').replace(/\s+/g, ' ');
  };

  it('överlast mot mellanväggen visas som fel med uppskattat typvärde', () => {
    const txt = panelText(rows(span.u1, 3, 1000, 0, 1));
    expect(txt).toContain('Väggen klarar inte kraften');
    expect(txt).toContain('mellanväggen (gods bakom, framåt)');
    expect(txt).toContain('uppskattat typvärde');
  });

  it('last under typvärdet visas som "kan inte fastställas"', () => {
    const txt = panelText([makePallet('EUR', 1000, span.u1, colV(1), 'Kyl')]);
    expect(txt).toContain('Kan inte fastställas: mellanväggens kapacitet');
    expect(txt).not.toContain('Väggen klarar inte kraften');
  });
});

describe('Punkt 1b – gods på Plan 2 prövas mot väggens övre del (riktlinjerna avsnitt 6.3)', () => {
  const DECK = 1.35;

  it('andelen av väggen ovanför bomplanet är (H − h)/H; okänd höjd → null', () => {
    expect(deckUpperWallShare(2.6, DECK)).toBeCloseTo((2.6 - 1.35) / 2.6, 12); // 0,4808
    expect(deckUpperWallShare(null, DECK)).toBeNull();
    expect(deckUpperWallShare(2.6, null)).toBeNull();
    expect(deckUpperWallShare(2.6, 2.6)).toBeNull();
  });

  it('5,4 t på Plan 2 mot framstammen: hela väggen klarar 31 784 N av 50 000 N, men övre delen bara 24 038 N → klarar inte', () => {
    const deck = rows(0, 3, 600, DECK); // 9 pallar à 600 kg (1 800 kg per bomsektion)
    const sec = securingAnalysis(deck, space, { body: 'L', payload_kg: PAYLOAD, deckHeight_m: DECK });
    const load = 5400 * 0.6 * G;
    expect(sec.walls.forward.mass).toBe(5400);
    expect(sec.walls.forward.load_N).toBeCloseTo(load, 6);
    expect(sec.walls.forward.ok).toBe(true);
    const upper = sec.barriers.find((b) => b.kind === 'deck' && b.dir === 'forward')!;
    expect(upper.share).toBeCloseTo(1.25 / 2.6, 12);
    expect(upper.capacity_N).toBeCloseTo(50000 * (1.25 / 2.6), 6); // 24 038 N
    expect(upper.load_N).toBeCloseTo(load, 6);
    expect(upper.ok).toBe(false);
    expect(upper.capacityEstimated).toBe(false);
    expect(barrierLabel(upper)).toBe('framstammens övre del (Plan 2)');
  });

  it('1,8 t på Plan 2: 10 595 N ≤ 24 038 N → klarar', () => {
    const sec = securingAnalysis(rows(0, 1, 600, DECK), space, { body: 'L', payload_kg: PAYLOAD, deckHeight_m: DECK });
    expect(sec.barriers.find((b) => b.kind === 'deck' && b.dir === 'forward')!.ok).toBe(true);
  });

  it('okänd invändig höjd → övre delens andel kan inte fastställas', () => {
    const sec = securingAnalysis(rows(0, 1, 600, DECK), { ...space, height: null }, {
      body: 'L',
      payload_kg: PAYLOAD,
      deckHeight_m: DECK,
    });
    const upper = sec.barriers.find((b) => b.kind === 'deck' && b.dir === 'forward')!;
    expect(upper.capacity_N).toBeNull();
    expect(upper.ok).toBeNull();
  });

  it('med spärrbalk når gods på Plan 2 inte balken utan bakdörrarnas övre del', () => {
    const floor = rows(0, 1, 500); // 1 500 kg på golvet, balken direkt bakom (u = 1,2 m)
    const deck = rows(space.length - 1.2, 1, 600, DECK); // 1 800 kg på Plan 2 mot bakdörrarna
    const sec = securingAnalysis([...floor, ...deck], space, {
      body: 'L',
      payload_kg: PAYLOAD,
      deckHeight_m: DECK,
      bar: { count: 2, capacity_daN: 800 },
    });
    expect(sec.walls.backward.mass).toBe(1500);
    expect(sec.walls.backward.capacity_N).toBe(16000);
    const upper = sec.barriers.find((b) => b.kind === 'deck' && b.dir === 'backward')!;
    expect(upper.mass).toBe(1800);
    expect(upper.capacity_N).toBeCloseTo(wallCapacity('L', 'backward', PAYLOAD)! * (1.25 / 2.6), 6);
    expect(upper.load_N).toBeCloseTo(1800 * 0.3 * G, 6);
    expect(upper.ok).toBe(true);
  });
});

describe('Punkt 3 – uppgift utan källa visas aldrig som verifierad', () => {
  const stripped = (): VehicleProfile => {
    const v = structuredClone(CMO123);
    for (const k of ['model', 'modelYear', 'axleConfiguration', 'bodyAccess.left']) delete v.provenance[k];
    return v;
  };

  it('provenanceStatus: angiven källa behålls, saknad källa → unknown', () => {
    expect(provenanceStatus(CMO123, 'model')).toBe('verified');
    expect(provenanceStatus(stripped(), 'model')).toBe('unknown');
    expect(provenanceStatus(CMO123, 'finns.inte')).toBe('unknown');
    expect(provenanceStatus({ provenance: undefined as unknown as VehicleProfile['provenance'] }, 'model')).toBe('unknown');
  });

  it('fordonskortet visar "Okänd" för modell, årsmodell, axelkonfiguration och laståtkomst utan källa', () => {
    const v = stripped();
    const html = renderToStaticMarkup(
      createElement(AdvancedVehicleModal, {
        baseVehicle: v,
        vehicle: v,
        vehicles: [v],
        resolvedPowertrain: resolvePowertrain(v),
        onChangePowertrainLab: () => undefined,
        chassisLabModified: false,
        onResetChassisLab: () => undefined,
        grossMass_kg: 26000,
        driveLoad_kg: 11000,
        roadMu: 0.8,
        hasTrailer: false,
        lockedMission: false,
        items: [],
        lifted: [],
        measurements: [],
        onUpdateVehicle: () => undefined,
        onImportVehicle: () => undefined,
        onResetVehicle: () => undefined,
        onAddMeasurement: () => undefined,
        onRemoveMeasurement: () => undefined,
      }),
    );
    document.body.innerHTML = html;
    const chipOf = (label: string) => {
      const cell = [...document.querySelectorAll('td')].find((td) => td.textContent?.trim() === label);
      expect(cell, label).toBeTruthy();
      return cell!.closest('tr')!.querySelector('.chip')!.textContent;
    };
    for (const label of ['Reg.nr / Märke', 'Årsmodell / Tillverkad', 'Axelkonfiguration', 'Laståtkomst']) {
      expect(chipOf(label), label).toBe(provText.unknown);
    }
    // Med källa visas den verkliga statusen
    expect(provenanceStatus(CMO123, 'axleConfiguration')).toBe('verified');
  });
});
