/**
 * Uppdrag och poäng. Lösbarheten kontrolleras med samma fysikmotor och regelverk som spelet använder.
 * Poängen jämförs med handräknade värden enligt formeln i src/game/missions.ts.
 */
import { describe, expect, it } from 'vitest';
import { analyze } from '../src/analysis';
import { coachTip, MISSIONS, missionExtraLoads, missionHctUnitItems, missionItems, missionScenario, missionSecuring, missionState, missionTrailerItems, recordResult, scoreMission, type Mission } from '../src/game/missions';
import { isCylinderKind, type CargoItem } from '../src/cargo/types';
import { generateCandidates } from '../src/optimizer/optimize';
import { analyzeEkipage, analyzeHctCombination } from '../src/trailerUnit';
import { unloadingPlan } from '../src/unloading';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { BUILTIN_PROFILES, findProfile } from '../src/vehicles/registry';

const mission = (id: string) => MISSIONS.find((m) => m.id === id)!;
const vehicleOf = (m: Mission) => findProfile(BUILTIN_PROFILES, m.vehicleId) ?? CMO123;
const stateOf = (
  m: Mission,
  items: CargoItem[],
  lifted: string[] = m.lifted,
  trailerItems?: CargoItem[],
  hctUnitItems?: Record<string, CargoItem[]>,
) => {
  const v = vehicleOf(m);
  const extraLoads = missionExtraLoads(m, v);
  const trItems = trailerItems ?? (m.trailerId ? missionTrailerItems(m) : []);
  if (m.hctPresetId) {
    const unitItems = hctUnitItems ?? missionHctUnitItems(m);
    const hctAn = analyzeHctCombination({
      tractor: v,
      tractorItems: items,
      presetId: m.hctPresetId,
      unitItems,
      roadClass: m.roadClass,
      routeAllowance: 'hct_345m',
      lifted,
      samples: 0,
      equipmentPremises: m.hctPremises ?? null,
    });
    const o = { roadClass: m.roadClass, lifted };
    return missionState(m, v, items, hctAn.tractorAnalysis, unloadingPlan(v, items, o), lifted, null, undefined, hctAn, unitItems);
  }
  if (m.trailerId) {
    const { truckAnalysis, ekipage } = analyzeEkipage({
      truck: v,
      truckItems: items,
      trailerId: m.trailerId,
      trailerItems: trItems,
      roadClass: m.roadClass,
      lifted,
      couplingPos_m: m.couplingPos_m ?? null,
      samples: 0,
      otherExtraLoads: extraLoads,
    });
    const o = { roadClass: m.roadClass, lifted, extraLoads: [...extraLoads, ...ekipage.couplingExtraLoads] };
    return missionState(m, v, items, truckAnalysis, unloadingPlan(v, items, o), lifted, ekipage, trItems);
  }
  const o = { roadClass: m.roadClass, lifted, ...(extraLoads.length ? { extraLoads } : {}) };
  return missionState(m, v, items, analyze(v, items, { ...o, samples: 0 }), unloadingPlan(v, items, o), lifted);
};
/** Lägg kollin i rader om 3 (längsgående EUR-pallar) bakifrån i given ordning, med start på rad `row0`. */
const rows = (items: CargoItem[], row0 = 0): CargoItem[] =>
  items.map((it, k) => ({ ...it, loaded: true, u: (row0 + Math.floor(k / 3)) * 1.2, v: 0.025 + (k % 3) * 0.8 }));

describe('Uppdrag – data', () => {
  it('id:n är unika, alla kollin börjar på kajen med deterministiska id:n', () => {
    expect(new Set(MISSIONS.map((m) => m.id)).size).toBe(MISSIONS.length);
    for (const m of MISSIONS) {
      const s = missionScenario(m);
      expect(findProfile(BUILTIN_PROFILES, s.vehicleId)).toBeDefined();
      expect(s.items.every((i) => !i.loaded)).toBe(true);
      expect(s.items.length).toBe(m.cargo.reduce((a, c) => a + c.count, 0));
      expect(missionItems(m).map((i) => i.id)).toEqual(s.items.map((i) => i.id));
    }
  });

  it('varje uppdrag går att klara (lösning finns bland optimerarens kandidater; för lastsäkring även rader om tre från framstammen)', () => {
    for (const m of MISSIONS) {
      const v = vehicleOf(m);
      const all = missionItems(m);
      // För HCT-uppdrag (m27, m28): placera HCT-enheternas kollin balanserat i rader om tre kring mitten av 13,6 m-skåpet
      const hctSolved: Record<string, CargoItem[]> | undefined = m.hctPresetId
        ? Object.fromEntries(
            Object.entries(missionHctUnitItems(m)).map(([uid, list]) => [
              uid,
              list.map((it, k) => ({
                ...it,
                loaded: true,
                u: 2.0 + Math.floor(k / 3) * 1.2,
                v: 0.05 + (k % 3) * 0.8,
              })),
            ]),
          )
        : undefined;
      if (v.category === 'tractor') {
        expect(stateOf(m, [], m.lifted, undefined, hctSolved).passed, `${m.id} ${m.title}`).toBe(true);
        continue;
      }
      const subsets: CargoItem[][] = [];
      if (m.goals.minPayload_kg) {
        const heavy = all.filter((i) => i.name.startsWith('Tung'));
        const light = all.filter((i) => i.name.startsWith('Lätt'));
        for (let h = heavy.length; h >= 0; h--)
          for (let l = light.length; l >= 0; l--) {
            const s = [...heavy.slice(0, h), ...light.slice(0, l)];
            if (s.reduce((a, i) => a + i.mass, 0) >= m.goals.minPayload_kg) subsets.push(s);
          }
      } else subsets.push(all);
      let found = false;
      for (const s of subsets) {
        const ids = new Set(s.map((i) => i.id));
        // För rullande gods i lastsäkringsuppdrag (t.ex. m22) prövas att spelaren klossar till 140 mm (8 §)
        const items = all.map((i) => ({
          ...i,
          loaded: ids.has(i.id),
          ...(m.securing && isCylinderKind(i.kind) && i.kind !== 'ROLL_ST' ? { wedgeHeight_mm: 140 } : {}),
        }));
        const cands = generateCandidates({ vehicle: v, items, roadClass: m.roadClass, lifted: m.lifted }).map((c) => c.items);
        // Optimeraren känner inte till lastsäkring: pröva också den täta uppställningen från framstammen
        if (m.securing || m.goals.startGrade) cands.push(rows(items.filter((i) => i.loaded)));
        // För uppdrag med lastbart typsläp (t.ex. m23): placera släpgodset balanserat kring släpets mitt
        const trSolved = m.trailerId
          ? missionTrailerItems(m).map((it, k) => ({
              ...it,
              loaded: true,
              u: 2.4 + Math.floor(k / 3) * 1.2,
              v: 0.025 + (k % 3) * 0.8,
            }))
          : undefined;
        // Vinterbacken: stödaxeln får lyftas (dragkraftshjälp)
        const liftOptions = m.goals.startGrade && !m.liftLocked ? [m.lifted, ['A3']] : [m.lifted];
        for (const c of cands.flatMap((c) => liftOptions.map((l) => [c, l] as const)))
          if (stateOf(m, c[0], c[1], trSolved, hctSolved).passed) {
            found = true;
            break;
          }
        if (found) break;
      }
      expect(found, `${m.id} ${m.title}`).toBe(true);
    }
  }, 60000);
});

describe('Uppdrag – mål', () => {
  it('Fullt flak: tunga pallar längst bak ger överlast, längst fram klarar uppdraget', () => {
    const m = mission('m5');
    const all = missionItems(m);
    const heavy = all.filter((i) => i.mass === 1200);
    const light = all.filter((i) => i.mass === 400);
    const bad = stateOf(m, rows([...light, ...heavy]));
    expect(bad.passed).toBe(false);
    expect(bad.objectives.find((o) => o.id === 'legal')!.done).toBe(false);
    expect(bad.objectives.find((o) => o.id === 'all')!.done).toBe(true);
    const good = stateOf(m, rows([...heavy, ...light]));
    expect(good.passed).toBe(true);
    expect(good.margin!).toBeGreaterThan(0);
  });

  it('Stödaxeln uppe: lasten längst bak ger överlast på drivaxeln, längst fram klarar sig', () => {
    const m = mission('m2');
    const all = missionItems(m);
    expect(stateOf(m, rows(all, 0)).passed).toBe(true);
    expect(stateOf(m, rows(all, 4)).passed).toBe(false);
  });

  it('Två stopp: stopp 1 längst fram går inte att lossa bakifrån; längst bak går det', () => {
    const m = mission('m4');
    const all = missionItems(m);
    const s1 = all.filter((i) => i.stop === 1);
    const s2 = all.filter((i) => i.stop === 2);
    const wrong = stateOf(m, rows([...s1, ...s2]));
    const o1 = wrong.objectives.find((o) => o.id === 'order1')!;
    expect(o1.done).toBe(false);
    expect(o1.text).toMatch(/bakifrån/);
    expect(o1.detail).toMatch(/6 pallar blockeras/);
    expect(wrong.passed).toBe(false);
    const right = stateOf(m, rows([...s2, ...s1]));
    expect(right.objectives.find((o) => o.id === 'order1')!.done).toBe(true);
  });

  it('Kund utan kaj: godset står blandat; lastat i tur och ordning, tre i bredd, hamnar byggpall bakom terminalpall sett från vänster', () => {
    const m = mission('m7');
    const all = missionItems(m);
    expect(all.slice(0, 4).map((i) => i.stop)).toEqual([1, 2, 1, 2]);
    const naive = stateOf(m, rows(all));
    expect(naive.objectives.find((o) => o.id === 'order1')!.done).toBe(false);
  });

  it('Kund utan kaj: stopp 1 lossas från vänster sida – längs vänster vägg fungerar, i högra filen blockerat', () => {
    const m = mission('m7');
    const all = missionItems(m);
    const s1 = all.filter((i) => i.stop === 1);
    const s2 = all.filter((i) => i.stop === 2);
    // Stopp 1 i en rad längs vänster vägg (v = 0,025), stopp 2 i mittenfilen
    const along = (its: typeof all, v: number) => its.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v }));
    const good = stateOf(m, [...along(s1, 0.025), ...along(s2, 0.825)]);
    expect(good.objectives.find((o) => o.id === 'order1')!.done).toBe(true);
    // Omvänt: stopp 1 i mittenfilen bakom stopp 2 längs vänster vägg – trucken når inte fram
    const bad = stateOf(m, [...along(s2, 0.025), ...along(s1, 0.825)]);
    const o1 = bad.objectives.find((o) => o.id === 'order1')!;
    expect(o1.done).toBe(false);
    expect(o1.text).toMatch(/från vänster sida/);
  });

  it('Tungt och lätt: marginalmålet räknas mot minsta marginal till någon känd gräns', () => {
    const m = mission('m3');
    const st = stateOf(m, rows(missionItems(m)));
    const marginGoal = st.objectives.find((o) => o.id === 'margin')!;
    expect(marginGoal.done).toBe(st.margin! >= 0.08 && st.objectives.find((o) => o.id === 'legal')!.done);
  });

  it('BK2: för lite last ger inte godkänt även om allt är lagligt', () => {
    const m = mission('m6');
    const all = missionItems(m);
    const items = rows(all.slice(0, 3)).concat(all.slice(3));
    const st = stateOf(m, items);
    expect(st.objectives.find((o) => o.id === 'legal')!.done).toBe(true);
    expect(st.objectives.find((o) => o.id === 'payload')!.done).toBe(false);
    expect(st.passed).toBe(false);
  });

  it('laglighet som inte kan fastställas ger aldrig godkänt', () => {
    const m = mission('m1');
    const items = rows(missionItems(m));
    const a = analyze(CMO123, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const ind = { ...a, evaluation: { ...a.evaluation!, legal: 'indeterminate' as const } };
    const st = missionState(m, CMO123, items, ind, null);
    expect(st.passed).toBe(false);
    expect(st.objectives.find((o) => o.id === 'legal')!.detail).toMatch(/kan inte fastställas/);
  });

  it('tom lastbil klarar inte "ingen överlast"-målet (inget lastat)', () => {
    const m = mission('m1');
    expect(stateOf(m, missionItems(m)).passed).toBe(false);
  });
});

describe('Poäng', () => {
  const m1 = mission('m1'); // ref 90 s, 8 drag

  it('handräknat: marginal 12,34 %, 60 s, 10 drag, ingen hjälp → 980 p, 3 stjärnor', () => {
    // marginal 12,34 · 30 = 370 → tak 300; tid ≤ 90 s → 200; drag (10 − 8) · 10 = −20
    const s = scoreMission(m1, { passed: true, margin: 0.1234, seconds: 60, moves: 10, hints: 0 });
    expect(s.total).toBe(980);
    expect(s.stars).toBe(3);
  });

  it('handräknat: marginal 5 %, 180 s, 8 drag, 1 hjälp → 650 p, 1 stjärna', () => {
    // 500 + 5 · 30 = 150 + tid 200 · (1 − 90/180) = 100 − 100 = 650
    const s = scoreMission(m1, { passed: true, margin: 0.05, seconds: 180, moves: 8, hints: 1 });
    expect(s.total).toBe(650);
    expect(s.stars).toBe(1);
  });

  it('tidspoäng är 0 vid tre gånger referenstiden, dragavdraget har tak', () => {
    const s = scoreMission(m1, { passed: true, margin: 0.1, seconds: 270, moves: 100, hints: 0 });
    // 500 + 300 + 0 − 150 = 650
    expect(s.parts.find((p) => p.label === 'Tid')!.points).toBe(0);
    expect(s.total).toBe(650);
  });

  it('två stjärnor från 750 p', () => {
    // 500 + 2 % · 30 = 60 + 200 = 760
    expect(scoreMission(m1, { passed: true, margin: 0.02, seconds: 10, moves: 8, hints: 0 }).stars).toBe(2);
  });

  it('inte klarat eller okänd marginal → 0 p, 0 stjärnor; totalen blir aldrig negativ', () => {
    expect(scoreMission(m1, { passed: false, margin: 0.2, seconds: 1, moves: 1, hints: 0 })).toMatchObject({ total: 0, stars: 0 });
    expect(scoreMission(m1, { passed: true, margin: null, seconds: 1, moves: 1, hints: 0 })).toMatchObject({ total: 0, stars: 0 });
    expect(scoreMission(m1, { passed: true, margin: 0, seconds: 999, moves: 99, hints: 9 }).total).toBe(0);
  });

  it('bästa resultat sparas per uppdrag', () => {
    let r = recordResult({}, 'm1', { total: 700, stars: 1, parts: [] });
    r = recordResult(r, 'm1', { total: 650, stars: 1, parts: [] });
    expect(r.m1).toEqual({ best: 700, stars: 1 });
    r = recordResult(r, 'm1', { total: 920, stars: 3, parts: [] });
    expect(r.m1).toEqual({ best: 920, stars: 3 });
  });
});

describe('Uppdrag – lastsäkring (Säkrad last)', () => {
  const m = mission('m8');
  const all = missionItems(m);
  const objective = (items: CargoItem[], id: string) => stateOf(m, items).objectives.find((o) => o.id === id)!;

  it('förutsättningarna står i följesedeln: kod L, STF 500 daN, μ 0,2, högst 6 band', () => {
    expect(m.securing).toEqual({ frictionId: 'none', body: 'L', stf_daN: 500, maxStraps: 6 });
    expect(m.briefing).toContain('EN 12642 kod L');
    expect(m.briefing).toContain('STF 500 daN');
  });

  it('två rader om tre mot framstammen: förstängt framåt och i sidled, 3 + 3 band bakåt → klarat', () => {
    const items = rows(all);
    const ms = missionSecuring(m, CMO123, items)!;
    // Handräknat: ett band klarar 2·0,2·sin α·5 000 / (g·0,3·1,1) ≈ 618 kg bakåt (α ≈ 89°) → 1 800 kg kräver 3
    expect(ms.plan.rows.map((r) => r.total)).toEqual([3, 3]);
    expect(ms.plan.rows.every((r) => r.governing === 'backward')).toBe(true);
    // Vägglast mot L-framstammen: 3 600·(0,8 − 0,2)·g ≈ 21,2 kN ≤ 50 kN
    expect(ms.result.walls.forward.ok).toBe(true);
    const st = stateOf(m, items);
    expect(st.objectives.find((o) => o.id === 'secured')!.done).toBe(true);
    expect(st.objectives.find((o) => o.id === 'straps')!.done).toBe(true);
    expect(st.passed).toBe(true);
  });

  it('tvärställda pallar två i bredd (2,40 m) i tre rader: 2 + 2 + 2 band → också klarat', () => {
    const items = all.map((it, k) => ({ ...it, loaded: true, rotated: true, u: Math.floor(k / 2) * 0.8, v: 0.025 + (k % 2) * 1.2 }));
    const ms = missionSecuring(m, CMO123, items)!;
    expect(ms.plan.rows.map((r) => r.total)).toEqual([2, 2, 2]);
    expect(stateOf(m, items).passed).toBe(true);
  });

  it('två filer mitt i skåpet: osäkrat i sidled kräver fler band än 6 → inte klarat', () => {
    const items = all.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 2) * 1.2, v: 0.425 + (k % 2) * 0.8 }));
    const straps = objective(items, 'straps');
    expect(straps.done).toBe(false);
    expect(straps.detail).toBe('9 band behövs');
  });

  it('lasten en bit från framstammen: framåt kräver 7 band per rad (≈ 272 kg/band) → inte klarat', () => {
    const items = all.map((it, k) => ({ ...it, loaded: true, u: 2 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 }));
    const ms = missionSecuring(m, CMO123, items)!;
    expect(ms.plan.rows.map((r) => r.sliding.forward)).toEqual([7, 7]);
    expect(objective(items, 'straps').done).toBe(false);
  });

  it('okänd karossklass skulle ge "kan inte fastställas" – därför är klassen en uttalad förutsättning', () => {
    const unknown: Mission = { ...m, securing: { ...m.securing!, body: 'unknown' } };
    const items = rows(all);
    const o = missionState(unknown, CMO123, items, analyze(CMO123, items, { roadClass: 'BK1', lifted: [], samples: 0 }), null).objectives.find((x) => x.id === 'secured')!;
    expect(o.done).toBe(false);
    expect(o.detail).toContain('kan inte fastställas');
  });
});

describe('Instruktören', () => {
  const m = mission('m1');
  const all = missionItems(m);
  it('pekar på nästa steg: börja lasta, lasta resten, kör iväg', () => {
    expect(coachTip(m, stateOf(m, all), 0)).toContain('Dra en pall');
    const half = rows(all).map((it, k) => (k < 4 ? it : { ...it, loaded: false }));
    expect(coachTip(m, stateOf(m, half), 4)).toContain('Lasta resten');
    expect(coachTip(m, stateOf(m, rows(all)), 8)).toContain('Enter');
  });
  it('vid överlast hänvisar den till åtgärdsförslaget, för lastsäkring till säkringen', () => {
    const m5 = mission('m5');
    const a5 = missionItems(m5);
    const bad = rows([...a5.filter((i) => i.mass === 400), ...a5.filter((i) => i.mass === 1200)]);
    expect(coachTip(m5, stateOf(m5, bad), bad.length)).toContain('En gräns överskrids');
    const m8 = mission('m8');
    const far = missionItems(m8).map((it, k) => ({ ...it, loaded: true, u: 2 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 }));
    expect(coachTip(m8, stateOf(m8, far), 6)).toMatch(/band|framstammen/);
  });
});

describe('Spärrbalk', () => {
  it('balk bakom sista raden förstänger bakåt; kapacitet ur märkningen, annars kan inte fastställas', async () => {
    const { securingAnalysis } = await import('../src/physics/securing');
    const space = { length: 7.35, width: 2.45, height: null };
    const items = rows(missionItems(mission('m8')));
    const none = securingAnalysis(items, space);
    expect(none.needs.backward).toBe(6);
    const unk = securingAnalysis(items, space, { bar: { count: 2, capacity_daN: null } });
    expect(unk.bar!.u).toBeCloseTo(2.4, 9);
    expect(unk.needs.backward).toBe(0);
    expect(unk.walls.backward.mass).toBe(3600);
    expect(unk.walls.backward.ok).toBeNull();
    // 3 600·(0,5 − 0,2)·g ≈ 10 592 N: två balkar à 800 daN (16 000 N) räcker, en räcker inte
    expect(securingAnalysis(items, space, { bar: { count: 2, capacity_daN: 800 } }).walls.backward.ok).toBe(true);
    expect(securingAnalysis(items, space, { bar: { count: 1, capacity_daN: 800 } }).walls.backward.ok).toBe(false);
    expect(securingAnalysis([], space, { bar: { count: 1, capacity_daN: 800 } }).bar).toBeNull();
  });
});

describe('Uppdrag – Vinterbacken (start i 14 % på packad snö)', () => {
  const m = mission('m9');
  const all = missionItems(m);
  const start = (items: CargoItem[], lifted: string[]) => stateOf(m, items, lifted).objectives.find((o) => o.id === 'start')!;
  const at = (u0: number) => all.map((it, k) => ({ ...it, loaded: true, u: u0 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 }));

  it('stödaxeln nere: inte ens lasten längst bak räcker (≈ 13 %)', () => {
    const o = start(at(4.8), []);
    expect(o.done).toBe(false);
    expect(o.detail).toMatch(/^klarar 1[23](,\d)? %$/);
  });
  it('stödaxeln uppe och lasten längst fram: klarar backen (≈ 15,9 %) utan överlast → klarat', () => {
    const st = stateOf(m, at(0), ['A3']);
    expect(st.objectives.find((o) => o.id === 'start')!.done).toBe(true);
    expect(st.objectives.find((o) => o.id === 'legal')!.done).toBe(true);
    expect(st.passed).toBe(true);
  });
  it('stödaxeln uppe och lasten bak: greppet räcker men drivaxeln blir överlastad', () => {
    const st = stateOf(m, at(2.4), ['A3']);
    expect(st.objectives.find((o) => o.id === 'start')!.done).toBe(true);
    expect(st.objectives.find((o) => o.id === 'legal')!.done).toBe(false);
  });
  it('väglaget är en uttalad förutsättning och instruktören pekar mot drivaxeln', () => {
    expect(m.road).toBe('snow');
    expect(m.briefing).toContain('packad snö');
    expect(coachTip(m, stateOf(m, at(0), []), 6)).toContain('drivaxeln');
  });
});

describe('Uppdrag – Höga maskinpallar (tipprisk i sidled)', () => {
  const m = mission('m10');
  const all = missionItems(m);

  it('två rader om tre mot framstammen förstänger mot sidoväggarna → ingen tipprisk, 0 band → klarat', () => {
    expect(all.every((i) => i.height === 1.9 && i.cogHeight === 0.95)).toBe(true);
    const items = rows(all);
    const ms = missionSecuring(m, CMO123, items)!;
    expect(ms.result.tipping).toBe(0);
    expect(ms.plan.total).toBe(0);
    expect(stateOf(m, items).passed).toBe(true);
  });

  it('två filer mitt i skåpet ger tipprisk i sidled (0,6·0,95 = 0,57 > 0,40) trots friktionsmatta → 3 band och inte klarat', () => {
    const mid = all.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 2) * 1.2, v: 0.425 + (k % 2) * 0.8 }));
    const ms = missionSecuring(m, CMO123, mid)!;
    expect(ms.result.tipping).toBe(6);
    expect(ms.plan.total).toBe(3);
    expect(stateOf(m, mid).passed).toBe(false);
  });
});

describe('Uppdrag – Framaxelfällan (m11)', () => {
  const m = mission('m11');
  const all = missionItems(m);
  const s2 = all.filter((i) => i.stop === 2);
  const s1 = all.filter((i) => i.stop === 1);

  it('stopp 2 kloss mot framstammen + stopp 1 längst bak är lagligt vid avgång men ger överlast på A1 (> 9 000 kg) efter stopp 1', () => {
    const trap = [
      ...s2.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
      ...s1.map((it, k) => ({ ...it, loaded: true, u: 4.8 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
    ];
    const st = stateOf(m, trap);
    expect(st.objectives.find((o) => o.id === 'legal')!.done).toBe(true);
    expect(st.objectives.find((o) => o.id === 'order1')!.done).toBe(true);
    const stepsObj = st.objectives.find((o) => o.id === 'steps')!;
    expect(stepsObj.done).toBe(false);
    expect(stepsObj.detail).toContain('Efter stopp 1');
    expect(st.passed).toBe(false);
  });

  it('bakåtförskjutet paket (0,8 m från framstammen) håller A1 ≤ 9 000 kg både vid avgång och efter stopp 1 → klarat', () => {
    const good = [
      ...s2.map((it, k) => ({ ...it, loaded: true, u: 0.8 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
      ...s1.map((it, k) => ({ ...it, loaded: true, u: 3.2 + Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
    ];
    const st = stateOf(m, good);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
  });
});

describe('Uppdrag – Snedlast & kurvstabilitet (m12)', () => {
  const m = mission('m12');
  const all = missionItems(m);
  const heavy = all.filter((i) => i.mass === 1100);
  const light = all.filter((i) => i.mass === 350);

  it('tunga pallar längs vänster vägg + lätta längs höger vägg är viktlagligt men ger > 30 mm snedlast → inte klarat', () => {
    const skewed = [
      ...heavy.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 0.025 })),
      ...light.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 1.625 })),
    ];
    const st = stateOf(m, skewed);
    expect(st.objectives.find((o) => o.id === 'legal')!.done).toBe(true);
    const lat = st.objectives.find((o) => o.id === 'lateral')!;
    expect(lat.done).toBe(false);
    expect(lat.detail).toContain('åt vänster');
    expect(st.passed).toBe(false);
  });

  it('symmetriska rader (tre tunga per rad, tre lätta per rad) ger centrerad tyngdpunkt → klarat', () => {
    const sym = rows([...heavy, ...light]);
    const st = stateOf(m, sym);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
  });
});

describe('Uppdrag – Halvfulla vätsketankar (m13)', () => {
  const m = mission('m13');
  const all = missionItems(m);
  const ibcs = all.filter((i) => i.kind === 'IBC');
  const eurs = all.filter((i) => i.kind === 'EUR');

  it('4 halvfulla IBC-tankar (60 %, 1,2×1,0 m) + 6 maskinpallar; osymmetrisk placering ger > 30 mm snedlast', () => {
    expect(ibcs).toHaveLength(4);
    expect(eurs).toHaveLength(6);
    expect(ibcs.every((i) => i.liquidFill === 0.6 && i.width === 1.0)).toBe(true);
    const skewed = [
      ...eurs.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
      ...ibcs.map((it, k) => ({ ...it, loaded: true, u: 2.4 + k * 1.2, v: 0.05 })),
    ];
    const st = stateOf(m, skewed);
    expect(st.objectives.find((o) => o.id === 'lateral')!.done).toBe(false);
    expect(st.passed).toBe(false);
  });

  it('symmetrisk placering (2 rader × 3 EUR + 2 rader × 2 centrerade IBC) ger centrerad TP → klarat', () => {
    const sym = [
      ...eurs.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 3) * 1.2, v: 0.025 + (k % 3) * 0.8 })),
      ...ibcs.map((it, k) => ({ ...it, loaded: true, u: 2.4 + Math.floor(k / 2) * 1.2, v: 0.225 + (k % 2) * 1.0 })),
    ];
    const st = stateOf(m, sym);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
  });
});

describe('Uppdrag – Skåp med kärra – stödlastfällan (m14)', () => {
  const m = mission('m14');
  const all = missionItems(m);
  const heavy = all.filter((i) => i.mass === 1100);
  const light = all.filter((i) => i.mass === 700);

  it('1 000 kg stödlast på kroken höjer boggitrycket > 1 550 kg och sänker A1; baklast ger boggiöverlast med kärra men hade klarat sig solo', () => {
    expect(m.couplingLoad_kg).toBe(1000);
    expect(m.defaultTrailer).toBe('box12');
    const rearHeavy = rows([...light, ...heavy], 1); // u = 1,2..6,0 m (laglig solo, men överlast på boggin med 1 000 kg stödlast!)
    const solo = analyze(CMO123, rearHeavy, { roadClass: 'BK1', lifted: [], samples: 0 });
    const withCoupling = analyze(CMO123, rearHeavy, { roadClass: 'BK1', lifted: [], samples: 0, extraLoads: missionExtraLoads(m, CMO123) });
    const a1Solo = solo.axles.find((a) => a.id === 'A1')!.load;
    const a1Coupled = withCoupling.axles.find((a) => a.id === 'A1')!.load;
    const bogieSolo = solo.axles.filter((a) => a.id !== 'A1').reduce((s, a) => s + a.load, 0);
    const bogieCoupled = withCoupling.axles.filter((a) => a.id !== 'A1').reduce((s, a) => s + a.load, 0);

    expect(bogieCoupled - bogieSolo).toBeGreaterThan(1550);
    expect(a1Solo - a1Coupled).toBeGreaterThan(550);
    expect(bogieSolo).toBeLessThan(19000); // laglig utan stödlast!
    expect(bogieCoupled).toBeGreaterThan(19000); // överlast med 1 000 kg stödlast!
    expect(stateOf(m, rearHeavy).passed).toBe(false);
  });

  it('tunga pallar framtill motverkar stödlastens hävstång och klarar alla mål med ≥ 4 % marginal', () => {
    const frontHeavy = rows([...heavy, ...light], 0);
    const st = stateOf(m, frontHeavy);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
    expect(st.margin!).toBeGreaterThanOrEqual(0.04);
  });
});

describe('Uppdrag – Stormbron & höga skåp (m15)', () => {
  const m = mission('m15');
  const all = missionItems(m);
  const tall = all.filter((i) => i.mass === 500);
  const heavy = all.filter((i) => i.mass === 1250);

  it('spelpremisser: våt asfalt, stormvind, gummimatta μ = 0,6, XL-skåp och 0 spännband', () => {
    expect(m.road).toBe('wet');
    expect(m.defaultWind).toBe('storm');
    expect(m.securing).toEqual({ frictionId: 'rubber', body: 'XL', stf_daN: 500, maxStraps: 0 });
    expect(tall).toHaveLength(6);
    expect(heavy).toHaveLength(6);
  });

  it('tunga 1 250 kg-pallar längst fram överlastar framaxeln A1 (> 9 000 kg), och glipa framför 2,0 m elskåp kräver band p.g.a. tipprisk', () => {
    const heavyFirst = rows([...heavy, ...tall], 0);
    const a1HeavyFirst = analyze(CMO123, heavyFirst, { roadClass: 'BK1', lifted: [], samples: 0 }).axles[0]!.load;
    expect(a1HeavyFirst).toBeGreaterThan(9000);
    expect(stateOf(m, heavyFirst).passed).toBe(false);

    // Lämna 0,4 m glipa framför elskåpen (u = 0,40..5,20 m): elskåpen (b_u/d = 0,6 < 0,8) kan tippa framåt → kräver band (> 0)!
    const gapped = [...tall, ...heavy].map((it, k) => ({
      ...it,
      loaded: true,
      u: 0.4 + Math.floor(k / 3) * 1.2,
      v: 0.025 + (k % 3) * 0.8,
    }));
    const stGapped = stateOf(m, gapped);
    expect(stGapped.objectives.find((o) => o.id === 'straps')!.done).toBe(false);
    expect(stGapped.passed).toBe(false);
  });

  it('höga elskåp i två täta rader mot framstammen + tunga baspallar tätt bakom ger 0 band, lagliga axlar och centrerad TP → klarat', () => {
    const solved = rows([...tall, ...heavy], 0);
    const st = stateOf(m, solved);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
  });
});

describe('Uppdrag – Skyfall på motorvägen (m17)', () => {
  const m = mission('m17');
  const all = missionItems(m);
  const heavy = all.filter((i) => i.mass === 1050);
  const light = all.filter((i) => i.mass === 400);

  it('spelpremisser: våt asfalt, vattenplaningsbana, plastpallar på räfflat aluminium (μ 0,15), kod L, diagonalsurrning LC 2 000 daN, ≤ 12 band', () => {
    expect(m.road).toBe('wet');
    expect(m.defaultTrack).toBe('hydroplane');
    expect(m.securing).toEqual({ frictionId: 'plastic-alu', body: 'L', stf_daN: 500, directLc_daN: 2000, maxStraps: 12 });
    expect(heavy).toHaveLength(6);
    expect(light).toHaveLength(3);
  });

  it('tunga 1 050 kg-pallar längst fram ger < 8 % axelmarginal på A1, och glesa 2-i-bredd-rader kräver > 12 band → inte klarat', () => {
    const frontHeavy = rows([...heavy, ...light], 0);
    const stFront = stateOf(m, frontHeavy);
    expect(stFront.objectives.find((o) => o.id === 'margin')!.done).toBe(false);
    expect(stFront.passed).toBe(false);

    // 5 glesa rader (2 i bredd): varje rad kräver 1 kryss (4 band) → 20 band > 12!
    const fiveRows = [...light, ...heavy].map((it, k) => ({
      ...it,
      loaded: true,
      u: Math.floor(k / 2) * 1.2,
      v: 0.425 + (k % 2) * 0.8,
    }));
    const stFive = stateOf(m, fiveRows);
    expect(stFive.objectives.find((o) => o.id === 'straps')!.done).toBe(false);
    expect(stFive.passed).toBe(false);
  });

  it('3 täta symmetriska rader mot framstammen (3 lätta först + 6 tunga bakom) ger 3 diagonalkryss (12 band), kod L-framstam OK och ≥ 8 % marginal → klarat', () => {
    const solved = rows([...light, ...heavy], 0);
    const ms = missionSecuring(m, CMO123, solved)!;
    expect(ms.plan.rows.map((r) => r.directSets)).toEqual([1, 1, 1]);
    expect(ms.plan.total).toBe(12);
    expect(ms.result.walls.forward.ok).toBe(true);
    const st = stateOf(m, solved);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
    expect(st.margin!).toBeGreaterThanOrEqual(0.08);
  });
});

describe('Uppdrag – 24 m-ekipaget med fullsläp (m18)', () => {
  const m = mission('m18');
  const all = missionItems(m);
  const heavy = all.filter((i) => i.mass === 1150);
  const light = all.filter((i) => i.mass === 600);

  it('spelpremisser: 32 t 4-axligt fullsläp (0 kg stödlast), 24 m Rondell & Svepprov, ≥ 8 % marginal och ≤ 20 mm i sidled', () => {
    expect(m.defaultTrailer).toBe('full32');
    expect(m.defaultTrack).toBe('swept_turn');
    expect(m.couplingLoad_kg).toBeUndefined();
    expect(m.goals.minMargin).toBe(0.08);
    expect(m.goals.maxLateralCog_mm).toBe(20);
    expect(heavy).toHaveLength(6);
    expect(light).toHaveLength(6);
  });

  it('tunga 1 150 kg pappersrullar längst fram sänker A1-marginalen under 8 %, och snedlast (> 20 mm) ger underkänt', () => {
    const frontHeavy = rows([...heavy, ...light], 0);
    const stFront = stateOf(m, frontHeavy);
    expect(stFront.objectives.find((o) => o.id === 'margin')!.done).toBe(false);
    expect(stFront.passed).toBe(false);

    // 6 tunga längs vänster sida + 6 lätta längs höger sida → kraftig sidoförskjutning > 20 mm
    const skewed = [
      ...heavy.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 0.025 })),
      ...light.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 1.625 })),
    ];
    const stSkew = stateOf(m, skewed);
    expect(stSkew.objectives.find((o) => o.id === 'lateral')!.done).toBe(false);
    expect(stSkew.passed).toBe(false);
  });

  it('6 lätta förpackningspallar främst + 6 tunga pappersrullar bakom, helt symmetriskt i bredd, ger ≥ 8 % marginal och ≤ 20 mm sidobalans → klarat', () => {
    const solved = rows([...light, ...heavy], 0);
    const st = stateOf(m, solved);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
    expect(st.margin!).toBeGreaterThanOrEqual(0.08);
  });
});

describe('Uppdrag – BK4 64 t fjärrtåg (m19)', () => {
  const m = mission('m19');
  const all = missionItems(m);
  const heavy = all.filter((i) => i.mass === 1100);
  const light = all.filter((i) => i.mass === 600);

  it('spelpremisser: BK4 bärighetsklass, 38 t 5-axligt 25,25 m fullsläp (0 kg stödlast), Backprov +8 %, ≥ 5 % marginal och ≤ 20 mm sidobalans', () => {
    expect(m.roadClass).toBe('BK4');
    expect(m.defaultTrailer).toBe('full38');
    expect(m.defaultTrack).toBe('hill_climb');
    expect(m.couplingLoad_kg).toBeUndefined();
    expect(m.goals.minMargin).toBe(0.05);
    expect(m.goals.maxLateralCog_mm).toBe(20);
    expect(heavy).toHaveLength(6);
    expect(light).toHaveLength(9);
  });

  it('varken tunga stålrullar längst fram (A1 marginal < 5 %), längst bak (A2 marginal < 5 %) eller snedlast (> 20 mm) klarar målen', () => {
    const frontHeavy = rows([...heavy, ...light], 0);
    const stFront = stateOf(m, frontHeavy);
    expect(stFront.objectives.find((o) => o.id === 'margin')!.done).toBe(false);
    expect(stFront.passed).toBe(false);

    const rearHeavy = rows([...light, ...heavy], 0);
    const stRear = stateOf(m, rearHeavy);
    expect(stRear.objectives.find((o) => o.id === 'margin')!.done).toBe(false);
    expect(stRear.passed).toBe(false);

    // 6 tunga längs vänster kant + 9 lätta i mitt/höger fil → kraftig sidoförskjutning > 20 mm
    const skewed = [
      ...heavy.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 0.025 })),
      ...light.map((it, k) => ({ ...it, loaded: true, u: Math.floor(k / 2) * 1.2, v: 0.825 + (k % 2) * 0.8 })),
    ];
    const stSkew = stateOf(m, skewed);
    expect(stSkew.objectives.find((o) => o.id === 'lateral')!.done).toBe(false);
    expect(stSkew.passed).toBe(false);
  });

  it('1 rad emballage främst + 2 rader stålrullar i mitten (rad 2–3) + 2 rader emballage bakom klarar BK4 med ≥ 5 % marginal och ≤ 20 mm sidobalans', () => {
    const solved = rows([...light.slice(0, 3), ...heavy, ...light.slice(3)], 0);
    const st = stateOf(m, solved);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
    expect(st.margin!).toBeGreaterThanOrEqual(0.05);
  });
});

describe('Uppdrag – Punktering på E4 (m20)', () => {
  const m = mission('m20');
  const all = missionItems(m);
  const heavy = all.filter((i) => i.mass === 1050);
  const light = all.filter((i) => i.mass === 450);

  it('spelpremisser: Punkteringsprov 70 km/h, sågat trä på aluminium (μ 0,4), kod L, ≤ 4 band, ≥ 12 % marginal och ≤ 15 mm i sidled', () => {
    expect(m.defaultTrack).toBe('blowout_test');
    expect(m.securing).toEqual({ frictionId: 'sawn-alu', body: 'L', stf_daN: 500, maxStraps: 4 });
    expect(m.goals.minMargin).toBe(0.12);
    expect(m.goals.maxLateralCog_mm).toBe(15);
    expect(heavy).toHaveLength(6);
    expect(light).toHaveLength(6);
  });

  it('tunga maskinblock längst fram (A1 < 12 %), i mitten (< 12 %), snedlast (> 15 mm) eller glesa rader (> 4 band) underkänns', () => {
    const frontHeavy = rows([...heavy, ...light], 0);
    const stFront = stateOf(m, frontHeavy);
    expect(stFront.objectives.find((o) => o.id === 'margin')!.done).toBe(false);
    expect(stFront.passed).toBe(false);

    const centerHeavy = rows([...light.slice(0, 3), ...heavy, ...light.slice(3)], 0);
    const stCenter = stateOf(m, centerHeavy);
    expect(stCenter.objectives.find((o) => o.id === 'margin')!.done).toBe(false);
    expect(stCenter.passed).toBe(false);

    // 6 tunga längs vänster sida + 6 lätta längs höger sida → kraftig sidoförskjutning > 15 mm
    const skewed = [
      ...heavy.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 0.025 })),
      ...light.map((it, k) => ({ ...it, loaded: true, u: k * 1.2, v: 1.625 })),
    ];
    const stSkew = stateOf(m, skewed);
    expect(stSkew.objectives.find((o) => o.id === 'lateral')!.done).toBe(false);
    expect(stSkew.passed).toBe(false);

    // 6 glesa rader (2 i bredd): varje rad kräver band → > 4 överfallssurringar
    const sixRows = [...light, ...heavy].map((it, k) => ({
      ...it,
      loaded: true,
      u: Math.floor(k / 2) * 1.2,
      v: 0.425 + (k % 2) * 0.8,
    }));
    const stSix = stateOf(m, sixRows);
    expect(stSix.objectives.find((o) => o.id === 'straps')!.done).toBe(false);
    expect(stSix.passed).toBe(false);
  });

  it('6 lätta reservdelspallar främst + 6 tunga maskinblock tätt bakom i 4 symmetriska rader ger 4 band, ≥ 12 % marginal och 0 mm i sidled → klarat', () => {
    const solved = rows([...light, ...heavy], 0);
    const ms = missionSecuring(m, CMO123, solved)!;
    expect(ms.plan.total).toBe(4);
    expect(ms.result.walls.forward.ok).toBe(true);
    const st = stateOf(m, solved);
    expect(st.objectives.every((o) => o.done)).toBe(true);
    expect(st.passed).toBe(true);
    expect(st.margin!).toBeGreaterThanOrEqual(0.12);
  });
});



