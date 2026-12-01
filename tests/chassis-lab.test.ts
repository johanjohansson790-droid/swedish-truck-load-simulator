// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { analyze } from '../src/analysis';
import { defaultScenarioCMO123, makePallet } from '../src/cargo/scenario';
import { computeHandlingMetrics } from '../src/physics/inertia';
import { computeTrailerAxleLoads, TRAILER_PRESETS } from '../src/physics/trailer';
import { euTurningCircle, turningScrub } from '../src/physics/turning';
import { evaluateCombination } from '../src/regulations/combination';
import { initHistory, reducer } from '../src/state/store';
import { analyzeEkipage, trailerAxleLayout, trailerProfile } from '../src/trailerUnit';
import { AxleLabPanel } from '../src/ui/components/AxleLabPanel';
import {
  buildAxleLabHandles,
  buildTruck,
  Cache,
  disposeTruckModel,
  syncTruckAxleGeometry,
  truckGeometry,
  type AxleHandleTag,
} from '../src/ui/three/models';
import {
  applyTrailerSpecOverride,
  applyTruckChassisOverride,
  bodyRearEndMm,
  hasTruckChassisOverride,
  MIN_AXLE_CLEARANCE_MM,
  moveTruckAxle,
  moveTruckGroupToDelta,
  pruneTrailerOverride,
  setTruckAxleSteered,
  setTruckGroupSpread,
  truckPresetOverride,
} from '../src/vehicles/chassisLab';
import { CMO123 } from '../src/vehicles/profiles/CMO123';
import { EAO533 } from '../src/vehicles/profiles/EAO533';

beforeAll(() => {
  const grad = { addColorStop: () => undefined };
  const ctxStub = new Proxy(
    {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      getImageData: (x: number, y: number, w: number, h: number) => ({
        x,
        y,
        width: w,
        height: h,
        data: new Uint8ClampedArray(Math.max(1, w * h * 4)),
      }),
      createLinearGradient: () => grad,
      createRadialGradient: () => grad,
      measureText: (t: string) => ({ width: t.length * 8 }),
    },
    {
      get(target, prop) {
        if (prop in target) return target[prop as keyof typeof target];
        return () => undefined;
      },
      set() {
        return true;
      },
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => ctxStub) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

const axleOf = (v: typeof CMO123, id: string) => v.axles.find((a) => a.id === id)!;
const sumTare = (v: typeof CMO123) => v.axles.reduce((s, a) => s + a.tare_kg, 0);

describe('Chassi- & axellabb: grundläggande integritet och proveniens', () => {
  it('tom eller 0 mm-override ger 100 % identisk profil och bevarad verifierad proveniens', () => {
    const out = applyTruckChassisOverride(CMO123, { axlePositions_mm: { A1: 0, A2: 4800, A3: 6170 } });
    expect(hasTruckChassisOverride(CMO123, { axlePositions_mm: { A2: 4800 } })).toBe(false);
    expect(out.axles.map((a) => a.position_mm)).toEqual(CMO123.axles.map((a) => a.position_mm));
    expect(out.axles.map((a) => a.tare_kg)).toEqual(CMO123.axles.map((a) => a.tare_kg));
    expect(out.rearOverhang_mm).toBe(CMO123.rearOverhang_mm);
    expect(out.provenance['axles.A2.position_mm']?.status).toBe(CMO123.provenance['axles.A2.position_mm']?.status);
  });

  it('muterar aldrig originalprofilen och märker flyttade axlar med preliminär/beräknad proveniens', () => {
    const origA2 = axleOf(CMO123, 'A2').position_mm;
    const origTareA1 = axleOf(CMO123, 'A1').tare_kg;
    const ov = moveTruckGroupToDelta(CMO123, undefined, 'bogie', -600);
    const mod = applyTruckChassisOverride(CMO123, ov);

    expect(axleOf(CMO123, 'A2').position_mm).toBe(origA2);
    expect(axleOf(CMO123, 'A1').tare_kg).toBe(origTareA1);
    expect(axleOf(mod, 'A2').position_mm).toBe(origA2 - 600);
    expect(mod.provenance['axles.A2.position_mm']?.status).toBe('preliminary');
    expect(mod.provenance['axles.A1.tare_kg']?.status).toBe('calculated');
  });
});

describe('Chassi- & axellabb: exakt Newtonsk tomviktsjämvikt och geometri', () => {
  it('bevarar total tomvikt exakt och skiftar tomvikten fysikaliskt vid boggiflytt', () => {
    const baseSum = sumTare(CMO123);
    const baseEnd = bodyRearEndMm(CMO123);

    // Skjut bakboggin 800 mm framåt → bakboggin bär MER av det tomma skåpet, A1 avlastas, baköverhänget ökar 800 mm
    const fwdOv = moveTruckGroupToDelta(CMO123, undefined, 'bogie', -800);
    const fwd = applyTruckChassisOverride(CMO123, fwdOv);
    expect(sumTare(fwd)).toBe(baseSum);
    expect(axleOf(fwd, 'A1').tare_kg).toBeLessThan(axleOf(CMO123, 'A1').tare_kg - 400);
    expect(axleOf(fwd, 'A2').tare_kg + axleOf(fwd, 'A3').tare_kg).toBeGreaterThan(
      axleOf(CMO123, 'A2').tare_kg + axleOf(CMO123, 'A3').tare_kg + 400,
    );
    // Skåpets bakkant (sista axel + baköverhäng) står helt stilla i 3D!
    expect(axleOf(fwd, 'A3').position_mm + (fwd.rearOverhang_mm ?? 0)).toBe(baseEnd);

    // Skjut bakboggin 750 mm bakåt → A1 tar MER av tomvikten, baköverhänget krymper 750 mm
    const backOv = moveTruckGroupToDelta(CMO123, undefined, 'bogie', 750);
    const back = applyTruckChassisOverride(CMO123, backOv);
    expect(sumTare(back)).toBe(baseSum);
    expect(axleOf(back, 'A1').tare_kg).toBeGreaterThan(axleOf(CMO123, 'A1').tare_kg + 300);
    expect(axleOf(back, 'A3').position_mm + (back.rearOverhang_mm ?? 0)).toBe(baseEnd);
  });

  it('respekterar minsta fysiska däckfrigång (≥ 1 020 mm) och bevarar spridning vid gruppflytt', () => {
    const baseSpread = axleOf(CMO123, 'A3').position_mm - axleOf(CMO123, 'A2').position_mm;
    const grpOv = moveTruckGroupToDelta(CMO123, undefined, 'bogie', -500);
    const grpMod = applyTruckChassisOverride(CMO123, grpOv);
    expect(axleOf(grpMod, 'A3').position_mm - axleOf(grpMod, 'A2').position_mm).toBe(baseSpread);

    // Försök flytta A2 rakt in i A3 → ska stoppas vid A3 − MIN_AXLE_CLEARANCE_MM
    const squeezeOv = moveTruckAxle(CMO123, undefined, 'A2', 6000);
    const squeeze = applyTruckChassisOverride(CMO123, squeezeOv);
    expect(axleOf(squeeze, 'A3').position_mm - axleOf(squeeze, 'A2').position_mm).toBeGreaterThanOrEqual(
      MIN_AXLE_CLEARANCE_MM,
    );
  });

  it('flytt av framaxel A1 fungerar i analys och momentjämvikt utan att anta position_mm === 0', () => {
    const ov = moveTruckAxle(CMO123, undefined, 'A1', 500);
    const mod = applyTruckChassisOverride(CMO123, ov);
    expect(axleOf(mod, 'A1').position_mm).toBe(500);
    expect(sumTare(mod)).toBe(sumTare(CMO123));
    const items = [makePallet('EUR', 1200, 2.5, 0.8)];
    const aBase = analyze(CMO123, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const aMod = analyze(mod, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    expect(aMod.ok).toBe(true);
    // Kortare axelavstånd när A1 skjuts bakåt närmare tyngdpunkten → A1 tar större andel
    expect(aMod.theoreticalWheelbase!).toBeLessThan(aBase.theoreticalWheelbase! - 350);
    expect(aMod.axles.find((x) => x.id === 'A1')!.load).toBeGreaterThan(aBase.axles.find((x) => x.id === 'A1')!.load);
  });
});

describe('Svenska laggränser vid ändrat axelavstånd (TrF 4 kap. 12–13 §§ & lag 2001:559)', () => {
  const heavyItems = [
    makePallet('EUR', 1200, 3.0, 0.2),
    makePallet('EUR', 1200, 3.0, 1.1),
    makePallet('EUR', 1200, 4.5, 0.2),
    makePallet('EUR', 1200, 4.5, 1.1),
  ];

  it('boggispridning växlar laggräns i BK1: 1,15 m → 16 t, 1,37 m → 19 t, 1,85 m → 20 t, ≥ 2,0 m → två enkelaxlar', () => {
    const tight = applyTruckChassisOverride(CMO123, setTruckGroupSpread(CMO123, undefined, 'bogie', 1150));
    const orig = CMO123;
    const wide = applyTruckChassisOverride(CMO123, setTruckGroupSpread(CMO123, undefined, 'bogie', 1850));
    const split = applyTruckChassisOverride(CMO123, setTruckGroupSpread(CMO123, undefined, 'bogie', 2050));

    const limOf = (v: typeof CMO123) =>
      analyze(v, heavyItems, { roadClass: 'BK1', lifted: [], samples: 0 }).evaluation!.checks.find((c) => c.id === 'legal.group.bogie')!;

    expect(limOf(tight).limit).toBe(16000);
    expect(limOf(orig).limit).toBe(19000);
    expect(limOf(wide).limit).toBe(20000);
    // ≥ 2,0 m är juridiskt två enkelaxlar enligt lag (2001:559) 2 § (ingen boggigräns!)
    expect(limOf(split).category).toBe('advisory');
    expect(limOf(split).limit).toBeNull();
    expect(limOf(split).message).toContain('enkelaxlar');
  });

  it('vid ≥ 2,0 m bakaxelavstånd räknas dragbilens sista axel som enkelaxel i TrF 4 kap. 13 § (3 m vs 4 m)', () => {
    const split = applyTruckChassisOverride(CMO123, truckPresetOverride(CMO123, 'split_single_2m'));
    const common = {
      roadClass: 'BK1' as const,
      lifted: [],
      truckAxleLoads_kg: { A1: 6000, A2: 7000, A3: 5000 },
      truckGross_kg: 18000,
      trailer: {
        kind: 'full_trailer' as const,
        gross_kg: 24000,
        couplingAxleSpacing_m: 3.4,
        axlePositions_m: [0, 1.36, 7.45, 8.81],
        frontGroupKind: 'bogie' as const,
      },
    };
    const resBogie = evaluateCombination({ ...common, vehicle: CMO123 });
    const resSplit = evaluateCombination({ ...common, vehicle: split });
    expect(resBogie.minSpacing_m).toBe(4); // boggi–boggi kräver 4 m
    expect(resSplit.minSpacing_m).toBe(3); // enkelaxel–boggi kräver bara 3 m i BK1!
  });
});

describe('Kördynamik: vändradie, boggiskrubb och styrbar stödaxel', () => {
  it('kortare hjulbas ger bättre vändcirkelmarginal; stel stödaxel skapar kraftig boggiskrubb', () => {
    const items = [makePallet('EUR', 1000, 3.0, 0.8), makePallet('EUR', 1000, 4.4, 0.8)];
    const loadMap = (v: typeof CMO123) => {
      const a = analyze(v, items, { roadClass: 'BK1', lifted: [], samples: 0 });
      return { a, loads: Object.fromEntries(a.axles.map((x) => [x.id, x.load])) };
    };

    const base = loadMap(CMO123);
    const shortV = applyTruckChassisOverride(CMO123, truckPresetOverride(CMO123, 'short_city'));
    const short = loadMap(shortV);

    const turnBase = euTurningCircle(CMO123, base.loads, [])!;
    const turnShort = euTurningCircle(shortV, short.loads, [])!;
    expect(turnShort.innerRadius_m).toBeGreaterThan(turnBase.innerRadius_m);

    // Original CMO123 har medstyrande A3 → 0 Nm boggiskrubb
    expect(turningScrub(CMO123, base.loads, [], 0.8)!.scrubMoment_Nm).toBe(0);

    // Lås stödaxeln (stel A3) → stor boggiskrubb, som dessutom växer med ökad boggispridning!
    const rigidTight = applyTruckChassisOverride(
      CMO123,
      setTruckAxleSteered(CMO123, setTruckGroupSpread(CMO123, undefined, 'bogie', 1150), 'A3', false),
    );
    const rigidWide = applyTruckChassisOverride(
      CMO123,
      setTruckAxleSteered(CMO123, setTruckGroupSpread(CMO123, undefined, 'bogie', 1850), 'A3', false),
    );
    const sTight = turningScrub(rigidTight, loadMap(rigidTight).loads, [], 0.8)!.scrubMoment_Nm;
    const sWide = turningScrub(rigidWide, loadMap(rigidWide).loads, [], 0.8)!.scrubMoment_Nm;
    expect(sTight).toBeGreaterThan(10_000);
    expect(sWide).toBeGreaterThan(sTight * 1.4);

    // Understyrning / tröghetsmått beräknas rent även för EAO533 med flyttad boggi
    const eaoLong = applyTruckChassisOverride(EAO533, truckPresetOverride(EAO533, 'long_wheelbase'));
    const eaoAn = analyze(eaoLong, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const hand = computeHandlingMetrics(eaoLong, items, eaoAn, []);
    expect(Number.isFinite(hand.understeerGradient_degPerG)).toBe(true);
    expect(hand.mass.wheelbase_m).toBeGreaterThan(5.3);
  });
});

describe('Flyttbara axelgrupper på typsläp (centralaxel + 24/25,25 m fullsläp)', () => {
  it('flytt av centralboggi framåt på box12 sänker stödlast S (och kan göra S negativ), bakåt höjer S', () => {
    const trItems = [makePallet('EUR', 1000, 3.2, 0.8), makePallet('EUR', 1000, 4.5, 0.8)];
    const run = (hta?: number) =>
      analyzeEkipage({
        truck: CMO123,
        truckItems: [],
        trailerId: 'box12',
        trailerItems: trItems,
        roadClass: 'BK1',
        lifted: [],
        samples: 0,
        trailerOverride: hta ? { hitchToAxle_m: hta } : undefined,
      }).ekipage;

    const base = run();
    const fwd = run(4.2);
    const back = run(6.6);
    expect(fwd.couplingLoad_kg).toBeLessThan(base.couplingLoad_kg - 600);
    expect(fwd.couplingLoad_kg).toBeLessThan(0); // Lyfter dragkroken!
    expect(back.couplingLoad_kg).toBeGreaterThan(base.couplingLoad_kg + 600);
  });

  it('full38: snäv trippelspridning (< 2,6 m ytteravstånd) sänker laggränsen från 24 t till 21 t, och bakkanten står stilla', () => {
    const baseProf = trailerProfile('full38');
    const baseEnd = baseProf.axles.at(-1)!.position_mm + (baseProf.rearOverhang_mm ?? 0);

    const ov = pruneTrailerOverride('full38', { dollyHitchToAxle_m: 3.9, rearAxleCenter_m: 10.6, bogieSpread_m: 1.15 });
    const modProf = trailerProfile('full38', ov);
    const modEnd = modProf.axles.at(-1)!.position_mm + (modProf.rearOverhang_mm ?? 0);
    // Exakt samma bakkant i mm → noll WebGL-ombyggnad i 3D-vyn!
    expect(modEnd).toBe(baseEnd);
    expect(modProf.cargoSpace.front_mm).toBe(baseProf.cargoSpace.front_mm);

    // 2 × 1,15 m = 2,30 m (< 2,60 m) → trippelaxelgräns sjunker till 21 000 kg!
    const effSpec = applyTrailerSpecOverride(TRAILER_PRESETS.full38, ov);
    expect(computeTrailerAxleLoads(effSpec, 'balanced').rearGroupLimit_kg).toBe(21_000);
    expect(trailerAxleLayout('full38', ov).axles.length).toBe(5);
  });
});

describe('Historik (Ångra/Gör om) med drag-sammanslagning i store.ts', () => {
  it('slår ihop kontinuerliga slider-steg (replace: true) till ett enda ångra-steg och återställer rent', () => {
    const sc = defaultScenarioCMO123();
    let h = initHistory(sc);

    // Simulera en kontinuerlig slider-dragning: 1:a tick replace=false, nästa 3 ticks replace=true
    h = reducer(h, { type: 'setTruckChassis', override: { axlePositions_mm: { A2: 4700 } }, replace: false });
    h = reducer(h, { type: 'setTruckChassis', override: { axlePositions_mm: { A2: 4600 } }, replace: true });
    h = reducer(h, { type: 'setTruckChassis', override: { axlePositions_mm: { A2: 4500 } }, replace: true });
    h = reducer(h, { type: 'setTruckChassis', override: { axlePositions_mm: { A2: 4400 } }, replace: true });

    expect(h.past.length).toBe(1);
    expect(h.present.chassisLab?.truck?.axlePositions_mm?.A2).toBe(4400);

    // Ett enda Ctrl+Z backar hela dragningen!
    h = reducer(h, { type: 'undo' });
    expect(h.present.chassisLab).toBeUndefined();

    // Redo återställer till 4 400 mm
    h = reducer(h, { type: 'redo' });
    expect(h.present.chassisLab?.truck?.axlePositions_mm?.A2).toBe(4400);

    // resetChassisLab rensar fältet helt
    h = reducer(h, { type: 'resetChassisLab', scope: 'all' });
    expect(h.present.chassisLab).toBeUndefined();
  });
});

describe('3D-axelsynk, 3D-draghandtag och AxleLabPanel UI', () => {
  it('syncTruckAxleGeometry flyttar hjul, skärmar, stänklappar och kardanaxel i realtid samt bevarar rearEnd', () => {
    const cache = new Cache();
    const baseGeo = truckGeometry(CMO123);
    const model = buildTruck(CMO123, baseGeo, cache);

    const ov = moveTruckGroupToDelta(CMO123, undefined, 'bogie', -700);
    const mod = applyTruckChassisOverride(CMO123, ov);
    const modGeo = truckGeometry(mod);

    // Exakt oförändrade WebGL-nyckelmått → noll ombyggnad av 3D-scenen!
    expect(modGeo.rearEnd).toBeCloseTo(baseGeo.rearEnd, 6);
    expect(modGeo.front).toBeCloseTo(baseGeo.front, 6);

    syncTruckAxleGeometry(model, mod);
    const a2 = model.axles.find((x) => x.id === 'A2')!;
    const a3 = model.axles.find((x) => x.id === 'A3')!;
    expect(a2.x).toBeCloseTo(4.1, 3);
    expect(a2.group.position.x).toBeCloseTo(4.1, 3);
    expect(a2.fenders[0]!.position.x).toBeCloseTo(4.1, 3);
    expect(a3.x).toBeCloseTo(5.47, 3);
    expect(model.rearFlaps[0]!.position.x).toBeCloseTo(5.47 + a3.R + 0.12, 3);
    expect(model.propShaft.scale.x).toBeLessThan(0.9); // Kardanaxeln kortades när drivaxeln kom närmare växellådan!

    const handles = buildAxleLabHandles(mod, modGeo, cache, 'group:bogie');
    const tags = new Set<string>();
    handles.traverse((o) => {
      const t = o.userData.axleHandle as AxleHandleTag | undefined;
      if (t) tags.add(`${t.kind}:${t.id}`);
    });
    expect(tags.has('axle:A1')).toBe(true);
    expect(tags.has('axle:A2')).toBe(true);
    expect(tags.has('axle:A3')).toBe(true);
    expect(tags.has('group:bogie')).toBe(true);

    disposeTruckModel(model, cache);
    cache.dispose();
  });

  it('AxleLabPanel renderar reglage, reagerar på snabbval och stöder släpflik', () => {
    const items = [makePallet('EUR', 1000, 2.5, 0.8)];
    const an = analyze(CMO123, items, { roadClass: 'BK1', lifted: [], samples: 0 });
    const onChangeTruck = vi.fn();
    const onChangeTrailer = vi.fn();
    const onResetAll = vi.fn();

    render(
      createElement(AxleLabPanel, {
        baseTruck: CMO123,
        truck: CMO123,
        truckItems: items,
        truckAnalysis: an,
        roadClass: 'BK1',
        lifted: [],
        roadMu: 0.8,
        onChangeTruck,
        trailerId: 'full38',
        onChangeTrailer,
        onResetAll,
      }),
    );

    expect(screen.getByText('Chassi- & axellabb')).toBeTruthy();
    fireEvent.click(screen.getByText('Kort hjulbas'));
    expect(onChangeTruck).toHaveBeenCalledTimes(1);
    const arg = onChangeTruck.mock.calls[0]![0];
    expect(arg.axlePositions_mm.A2).toBeLessThan(4800);

    // Byt till släpfliken och verifiera trippelboggireglagen
    fireEvent.click(screen.getByText(/Släp \(BK4 38 t\)/));
    expect(screen.getByText(/Dolly D1\+D2/)).toBeTruthy();
    expect(screen.getByText(/Trippelboggi B1–B3/)).toBeTruthy();
  });
});
