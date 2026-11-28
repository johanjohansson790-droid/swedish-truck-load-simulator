import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { analyze } from '../analysis';
import { unloadingPlan } from '../unloading';
import { applyShift, shiftRemedy } from '../remedy';
import { stopsByRowFromRear } from '../cargo/bulk';
import type { Measurement } from '../calibration/calibration';
import { cargoSpaceOf, defaultScenarioCMO123, defaultScenarioFor, makePallet, type RoadClass, type Scenario } from '../cargo/scenario';
import { seedMeasurementsCMO123 } from '../calibration/calibration';
import type { CargoItem } from '../cargo/types';
import { MISSIONS, missionScenario, missionState, recordResult, scoreMission, type MissionRecord, type Score } from '../game/missions';
import { canReachPlace, canTakeOut, openSides, type AccessSide } from '../game/access';
import { weigh, type Weighing } from '../game/weighing';
import type { DepartPlan, Quality } from './three/Scene3D';
import { downloadJson, initHistory, KEYS, readJson, reducer, writeJson } from '../state/store';
import { BUILTIN_PROFILES, cloneProfile, migrateProfile } from '../vehicles/registry';
import type { VehicleProfile } from '../vehicles/types';
import { bestPlacement } from '../placement';
import { CalibrationPanel } from './components/CalibrationPanel';
import { UnloadingPanel } from './components/UnloadingPanel';
import { CargoPanel } from './components/CargoPanel';
import { kgs } from './components/format';
import { findFree, nudge, rotate } from './components/cargoActions';
import { InfoPanel } from './components/InfoPanel';
import { LiveStrip } from './components/LiveStrip';
import { SelectionBar } from './components/SelectionBar';
import { OptimizerPanel } from './components/OptimizerPanel';
import { AxleGauges, ChecksTable, Kpis } from './components/Results';
import { MissionCard } from './components/MissionCard';
import { Section } from './components/Section';
import { DockBar, DockSelection } from './components/DockBar';
import { VehiclePanel } from './components/VehiclePanel';
import { ControlsHelp, MissionHud, MissionSelect, Overlay, ResultDialog, WeighingReport } from './components/GameMenus';
import { isMuted, setMuted, sfx } from './sound';

// 3D-scenen (three.js) laddas som egen del så att menyerna syns direkt.
const Scene3D = lazy(() => import('./three/Scene3D'));

const VERSION = '0.11.0';

type Menu = null | 'start' | 'opt' | 'veh' | 'info' | 'result' | 'weigh';
/** Lastning i fritt läge: bakifrån med pallyft, bak + öppningsbar sida, eller fri placering (planering) */
type AccessMode = 'rear' | 'rearSide' | 'free';

type Game =
  | { kind: 'free' }
  | {
      kind: 'mission';
      id: string;
      /** Spelad tid [ms] före runningSince */
      elapsed: number;
      /** Klockan går sedan (ms), null = pausad (meny öppen) eller avslutad */
      runningSince: number | null;
      moves: number;
      hints: number;
      ended: boolean;
      score: Score | null;
      /** Kontrollvägningen efter avfärd */
      weighing: Weighing | null;
    };

/** Ladda fordon: inbyggda profiler + användarens sparade. Äldre sparade revisioner migreras (se migrateProfile). */
function loadVehicles(): { vehicles: VehicleProfile[]; message: string | null } {
  const user = readJson<VehicleProfile[]>(KEYS.vehicles, []);
  const out = BUILTIN_PROFILES.map(cloneProfile);
  const messages: string[] = [];
  let changed = false;
  for (const u of user) {
    const k = out.findIndex((p) => p.id === u.id);
    if (k < 0) {
      out.push(u);
      continue;
    }
    const m = migrateProfile(u, BUILTIN_PROFILES[k]);
    out[k] = m.profile;
    if (m.migrated) {
      changed = true;
      messages.push(
        `Fordonsprofilen ${u.registration} har uppdaterats med verifierade registeruppgifter.` +
          (m.kept.length ? ` Dina egna värden behölls (${m.kept.length} st).` : '') +
          (m.replacedByVerified.length ? ` ${m.replacedByVerified.length} egna värden ersattes av registeruppgifter.` : ''),
      );
    }
  }
  if (changed) writeJson(KEYS.vehicles, out);
  return { vehicles: out, message: messages.length ? messages.join(' ') : null };
}

const isField = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

export function App() {
  const [initial] = useState(loadVehicles);
  const [vehicles, setVehicles] = useState<VehicleProfile[]>(initial.vehicles);
  // Engångsbyte av standardfordon till CMO123 (v0.5). Meddelas bara om det fanns ett tidigare scenario.
  const [switchedToCmo] = useState(() => {
    const done = readJson<string | null>(KEYS.defaultVehicle, null) === 'CMO123';
    if (!done) writeJson(KEYS.defaultVehicle, 'CMO123');
    return !done;
  });
  const [hadPrevious] = useState(() => readJson<Scenario | null>(KEYS.current, null) !== null);
  const freeScenario = () => (switchedToCmo ? null : readJson<Scenario | null>(KEYS.current, null)) ?? defaultScenarioCMO123();
  const [hist, dispatch] = useReducer(reducer, undefined, () => initHistory(freeScenario()));
  const [game, setGame] = useState<Game>({ kind: 'free' });
  const [menu, setMenu] = useState<Menu>('start');
  const [records, setRecords] = useState<Record<string, MissionRecord>>(() => readJson(KEYS.missions, {}));
  const [depart, setDepart] = useState<DepartPlan | null>(null);
  const [freeWeighing, setFreeWeighing] = useState<Weighing | null>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>(() => readJson<AccessMode>('stls.access.v1', 'rear'));
  const [quality, setQuality] = useState<Quality>(() => readJson<Quality>('stls.quality.v1', 'high'));
  const [sideOpen, setSideOpen] = useState<boolean>(() => readJson('stls.side.v1', typeof window === 'undefined' || window.innerWidth > 1100));
  const [muted, setMutedState] = useState(isMuted());
  const [preview, setPreview] = useState<{ id: string; u: number; v: number } | null>(null);
  const [saved, setSaved] = useState<Scenario[]>(() => readJson<Scenario[]>(KEYS.scenarios, []));
  const [measurements, setMeasurements] = useState<Measurement[]>(() => {
    const stored = readJson<Measurement[]>(KEYS.measurements, []);
    if (stored.some((m) => m.vehicleId === 'CMO123')) return stored;
    // Användarens vägningar 2026-11-26: 200 kg gods mot framstammen (kolli 0,8 m långt → tyngdpunkt 0,4 m)
    const cargo = { ...makePallet('EUR', 200, 0, 0.825, 'Gods 200 kg'), kind: 'colli' as const, length: 0.8, width: 0.8, height: 0.5, cogHeight: 0.25 };
    return [...stored, ...seedMeasurementsCMO123(cargo)];
  });
  const [qs, setQs] = useState({ gradePct: 0, ax: 0 });
  const [now, setNow] = useState(() => Date.now());
  const [saveName, setSaveName] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    [switchedToCmo && hadPrevious ? 'Standardfordon är nu CMO123 (Volvo FM). EAO533 finns kvar i fordonslistan och dina sparade scenarier är orörda.' : null, initial.message]
      .filter(Boolean)
      .join(' ') || null,
  );
  const fileRef = useRef<HTMLInputElement>(null);
  const [camSlot, setCamSlot] = useState<HTMLDivElement | null>(null);

  const scenario = hist.present;
  const mission = game.kind === 'mission' ? MISSIONS.find((m) => m.id === game.id)! : null;
  const missionIndex = mission ? MISSIONS.indexOf(mission) : -1;
  // Uppdrag använder alltid den inbyggda fordonsprofilen, så att alla spelar på samma villkor.
  const builtin = useMemo(() => (mission ? cloneProfile(BUILTIN_PROFILES.find((p) => p.id === mission.vehicleId)!) : null), [mission]);
  const vehicle = builtin ?? vehicles.find((v) => v.id === scenario.vehicleId) ?? vehicles[0]!;

  useEffect(() => {
    if (game.kind === 'free') writeJson(KEYS.current, scenario);
  }, [scenario, game.kind]);
  useEffect(() => void writeJson(KEYS.measurements, measurements), [measurements]);
  useEffect(() => void writeJson('stls.side.v1', sideOpen), [sideOpen]);
  useEffect(() => void writeJson('stls.access.v1', accessMode), [accessMode]);
  useEffect(() => void writeJson('stls.quality.v1', quality), [quality]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 9000);
    return () => clearTimeout(t);
  }, [notice]);

  // Uppdragsklockan går bara när ingen meny är öppen.
  useEffect(() => {
    setGame((g) => {
      if (g.kind !== 'mission' || g.ended) return g;
      const running = menu === null;
      if (running && g.runningSince === null) return { ...g, runningSince: Date.now() };
      if (!running && g.runningSince !== null) return { ...g, elapsed: g.elapsed + Date.now() - g.runningSince, runningSince: null };
      return g;
    });
  }, [menu, game.kind]);
  const clockRunning = game.kind === 'mission' && game.runningSince !== null;
  useEffect(() => {
    if (!clockRunning) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [clockRunning]);
  const seconds = game.kind === 'mission' ? (game.elapsed + (game.runningSince !== null ? Math.max(0, now - game.runningSince) : 0)) / 1000 : 0;

  // Öppningar som pallarna får föras in/ut genom. Uppdrag: alltid bakifrån vid kajen.
  const space = useMemo(() => cargoSpaceOf(vehicle), [vehicle]);
  const accessSides: AccessSide[] | null = useMemo(() => {
    const open = openSides(vehicle);
    const sides = mission ? open.filter((s) => s === 'rear') : accessMode === 'free' ? null : accessMode === 'rearSide' ? open : open.filter((s) => s === 'rear');
    return sides && sides.length ? sides : null;
  }, [vehicle, mission, accessMode]);
  const reachFilter = (it: CargoItem) =>
    accessSides ? (u: number, v: number, rotated: boolean = it.rotated) => canReachPlace(it, u, v, scenario.items, space, accessSides, rotated).ok : undefined;

  const items: CargoItem[] = useMemo(
    () => (preview ? scenario.items.map((i) => (i.id === preview.id ? { ...i, u: preview.u, v: preview.v, loaded: true } : i)) : scenario.items),
    [scenario.items, preview],
  );
  // Under dragning: snabb analys utan Monte Carlo. Annars full analys med osäkerhetsband.
  const analysis = useMemo(
    () => analyze(vehicle, items, { roadClass: scenario.roadClass, lifted: scenario.liftedAxles, samples: preview ? 0 : 200 }),
    [vehicle, items, scenario.roadClass, scenario.liftedAxles, preview],
  );
  const selected = items.find((i) => i.id === hist.selectedId) ?? null;
  // Senaste riskskattning (Monte Carlo körs inte under dragning)
  const riskRef = useRef<number | null>(null);
  if (analysis.overRisk !== null) riskRef.current = analysis.overRisk;
  const risk = riskRef.current;
  const deferredItems = useDeferredValue(scenario.items);
  const stale = deferredItems !== scenario.items;
  const heavyOpts = useMemo(() => ({ roadClass: scenario.roadClass, lifted: scenario.liftedAxles }), [scenario.roadClass, scenario.liftedAxles]);
  const unload = useMemo(() => unloadingPlan(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const remedy = useMemo(() => shiftRemedy(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const mState = useMemo(
    () => (mission ? missionState(mission, vehicle, scenario.items, analyze(vehicle, scenario.items, { ...heavyOpts, samples: 0 }), unloadingPlan(vehicle, scenario.items, heavyOpts)) : null),
    [mission, vehicle, scenario.items, heavyOpts],
  );
  const liftable = useMemo(() => vehicle.axles.filter((a) => a.liftable), [vehicle]);
  const liftInfo = useMemo(() => {
    const base = analyze(vehicle, deferredItems, { ...heavyOpts, samples: 0 });
    return liftable.map((a) => {
      const toggled = heavyOpts.lifted.includes(a.id) ? heavyOpts.lifted.filter((x) => x !== a.id) : [...heavyOpts.lifted, a.id];
      const other = analyze(vehicle, deferredItems, { roadClass: heavyOpts.roadClass, lifted: toggled, samples: 0 });
      return {
        id: a.id,
        lifting: !heavyOpts.lifted.includes(a.id),
        delta: other.axles.map((x) => ({ id: x.id, d: x.load - (base.axles.find((y) => y.id === x.id)?.load ?? 0) })),
        legal: other.evaluation?.legal,
      };
    });
  }, [vehicle, deferredItems, heavyOpts, liftable]);
  const dynamic = useMemo(() => {
    if (qs.gradePct === 0 && qs.ax === 0) return null;
    return analyze(vehicle, deferredItems, { ...heavyOpts, samples: 0, quasiStatic: { gradeRad: Math.atan(qs.gradePct / 100), ax: qs.ax, ay: 0 } });
  }, [vehicle, deferredItems, heavyOpts, qs]);

  // ---------- Åtgärder ----------
  const countMove = () => setGame((g) => (g.kind === 'mission' && !g.ended ? { ...g, moves: g.moves + 1 } : g));
  const countHint = () => setGame((g) => (g.kind === 'mission' && !g.ended ? { ...g, hints: g.hints + 1 } : g));
  const setItems = (next: CargoItem[], message: string) => {
    dispatch({ type: 'setItems', items: next });
    setNotice(message);
  };
  const update = (id: string, patch: Partial<CargoItem>, move = true) => {
    dispatch({ type: 'updateItem', id, patch });
    if (move) countMove();
  };
  /** Lossa till kajen – bara om kollit har fri väg till en öppning. */
  const unloadItem = (id: string) => {
    const it = scenario.items.find((i) => i.id === id);
    if (!it || !it.loaded) return;
    if (accessSides) {
      const r = canTakeOut(it, scenario.items, space, accessSides);
      if (!r.ok) {
        sfx.error();
        setNotice(`${it.name} kan inte tas ut – ${r.blockedBy.slice(0, 3).map((b) => b.name).join(', ')} står i vägen.`);
        return;
      }
    }
    update(id, { loaded: false });
    sfx.lift();
  };

  const startMission = (id: string) => {
    const m = MISSIONS.find((x) => x.id === id)!;
    setPreview(null);
    setDepart(null);
    dispatch({ type: 'reset', scenario: missionScenario(m) });
    setGame({ kind: 'mission', id, elapsed: 0, runningSince: null, moves: 0, hints: 0, ended: false, score: null, weighing: null });
    setMenu(null);
    setNotice(null);
  };
  const toFree = () => {
    setPreview(null);
    setDepart(null);
    setFreeWeighing(null);
    if (game.kind !== 'free') dispatch({ type: 'reset', scenario: freeScenario() });
    setGame({ kind: 'free' });
    setMenu(null);
    setNotice(null);
  };
  const finishMission = () => {
    if (game.kind !== 'mission' || game.ended || !mission || !mState) return;
    if (!mState.passed) {
      sfx.fail();
      const missing = mState.objectives.filter((o) => !o.done).map((o) => (o.detail ? `${o.text} (${o.detail})` : o.text));
      setNotice(`Inte klart än: ${missing.join('; ')}.`);
      return;
    }
    const secs = seconds;
    // Kontrollvägning: verkligheten är ett stickprov inom fordonsdatans osäkerhet (nytt frö varje försök).
    const w = weigh(vehicle, scenario.items, heavyOpts, (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
    const weighedOk = !!w && w.over.length === 0;
    const score: Score = weighedOk
      ? scoreMission(mission, { passed: true, margin: mState.margin, seconds: secs, moves: game.moves, hints: game.hints })
      : { total: 0, stars: 0, parts: [{ label: 'Överlast vid kontrollvägningen', points: 0 }] };
    setGame({ ...game, ended: true, elapsed: secs * 1000, runningSince: null, score, weighing: w });
    if (weighedOk) {
      const rec = recordResult(records, mission.id, score);
      setRecords(rec);
      writeJson(KEYS.missions, rec);
    }
    dispatch({ type: 'select', id: null });
    setDepart({ readings: w ? w.axles.map((a) => ({ id: a.id, kg: a.kg, lifted: a.lifted })) : null, gross: w?.gross.kg ?? null });
  };
  /** Fritt läge: kör till vågen (simulerad vägning med samma osäkerhetsmodell). */
  const weighFree = () => {
    if (!scenario.items.some((i) => i.loaded)) return setNotice('Lasta något först.');
    const w = weigh(vehicle, scenario.items, heavyOpts, (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0);
    if (!w) return setNotice('Lastfallet kan inte vägas (fysikaliskt orimligt).');
    dispatch({ type: 'select', id: null });
    setFreeWeighing(w);
    setDepart({ readings: w.axles.map((a) => ({ id: a.id, kg: a.kg, lifted: a.lifted })), gross: w.gross.kg });
  };
  const onDepartDone = () => {
    const w = game.kind === 'mission' ? game.weighing : freeWeighing;
    if (w && w.over.length === 0) sfx.success();
    else sfx.fail();
    setMenu(game.kind === 'mission' ? 'result' : 'weigh');
  };

  const bestFor = (it: CargoItem) => {
    const p = bestPlacement(vehicle, scenario.items, it.id, heavyOpts, reachFilter(it));
    if (!p) return setNotice(accessSides ? `${it.name} får inte plats – eller pallyften kommer inte fram. Lasta framifrån och bakåt.` : `${it.name} får inte plats på flaket.`);
    update(it.id, { u: p.u, v: p.v, rotated: p.rotated, loaded: true });
    if (mission) countHint();
    sfx.place();
    setNotice(
      p.allowed
        ? `${it.name} placerad där marginalen blir störst (${(p.margin * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %).${mission ? ' Hjälp: −100 p.' : ''}`
        : `${it.name} placerad på minst dåliga plats – ingen plats klarar alla gränser.`,
    );
  };
  const frontFor = (it: CargoItem) => {
    const pos = findFree(it, scenario.items, vehicle, reachFilter(it));
    if (!pos) {
      sfx.error();
      return setNotice(accessSides ? `${it.name} får inte plats där pallyften kommer fram.` : `${it.name} får inte plats på flaket.`);
    }
    update(it.id, { ...pos, loaded: true });
    sfx.place();
  };
  const rotateItem = (id: string) => {
    const it = scenario.items.find((i) => i.id === id);
    if (!it) return;
    const r = rotate(it, scenario.items, vehicle);
    if (r) update(id, r);
    else {
      sfx.error();
      setNotice(`${it.name} kan inte roteras här – ingen plats.`);
    }
  };

  const updateVehicle = (p: VehicleProfile) => {
    const next = vehicles.map((v) => (v.id === p.id ? p : v));
    setVehicles(next);
    const builtinIds = new Set(BUILTIN_PROFILES.map((b) => b.id));
    writeJson(
      KEYS.vehicles,
      next.filter((v) => !builtinIds.has(v.id) || JSON.stringify(v) !== JSON.stringify(BUILTIN_PROFILES.find((b) => b.id === v.id))),
    );
  };
  const saveScenario = (raw: string) => {
    const name = raw.trim();
    if (!name) return;
    setSaveName(null);
    setNotice(`Sparat: ${name}`);
    const s = { ...scenario, name, id: `s-${Date.now()}`, updatedAt: new Date().toISOString() };
    const next = [s, ...saved.filter((x) => x.name !== name)];
    setSaved(next);
    writeJson(KEYS.scenarios, next);
    dispatch({ type: 'setName', name });
  };
  const toggleFullscreen = () => {
    try {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    } catch {
      setNotice('Helskärm stöds inte här – tryck F11.');
    }
  };

  // ---------- Tangentbord ----------
  const keyState = useRef({ hist, scenario, vehicle, menu, mission });
  keyState.current = { hist, scenario, vehicle, menu, mission };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { hist: h, scenario: s, vehicle: v, menu: mn, mission: ms } = keyState.current;
      const field = isField(e.target);
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        if (saveName !== null) setSaveName(null);
        else if (mn === 'result') return;
        else if (mn === 'weigh') {
          setMenu(null);
          setDepart(null);
          setFreeWeighing(null);
        } else if (mn) setMenu(null);
        else if (h.selectedId) dispatch({ type: 'select', id: null });
        else setMenu('start');
        return;
      }
      if (mn || field || depart) return;
      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
        return;
      }
      if (ctrl || e.altKey) return;
      const it = s.items.find((i) => i.id === h.selectedId);
      if (e.key.startsWith('Arrow') && it?.loaded) {
        e.preventDefault();
        const st = e.shiftKey ? 0.1 : 0.01;
        const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key] as [number, number] | undefined;
        if (!d) return;
        const p = nudge(it, d[0], d[1], s.items, v);
        if (p) dispatch({ type: 'updateItem', id: it.id, patch: p });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && it?.loaded) {
        e.preventDefault();
        unloadItem(it.id);
      } else if (e.key.toLowerCase() === 'r' && it) {
        rotateItem(it.id);
      } else if (e.key.toLowerCase() === 'b' && it && !it.loaded) {
        bestFor(it);
      } else if (e.key.toLowerCase() === 'f' && it && !it.loaded) {
        frontFor(it);
      } else if (e.key === 'Tab') {
        const dock = s.items.filter((i) => !i.loaded);
        if (!dock.length) return;
        e.preventDefault();
        const k = dock.findIndex((i) => i.id === h.selectedId);
        dispatch({ type: 'select', id: dock[(k + (e.shiftKey ? dock.length - 1 : 1)) % dock.length]!.id });
      } else if (e.key === 'Enter' && ms) {
        e.preventDefault();
        finishMission();
      } else if (e.key.toLowerCase() === 'd') {
        setSideOpen((o) => !o);
      } else if (e.key === 'F1' || e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setMenu('info');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const inMission = !!mission;
  const ended = game.kind === 'mission' && game.ended;
  const liftLocked = !!mission?.liftLocked || ended;

  return (
    <div className="game3d">
      <Suspense fallback={<div className="loading3d">Laddar 3D…</div>}>
        <Scene3D
          key={quality}
          quality={quality}
          vehicle={vehicle}
          items={scenario.items}
          preview={preview}
          selectedId={hist.selectedId}
          analysis={analysis}
          roadClass={scenario.roadClass}
          lifted={scenario.liftedAxles}
          access={accessSides}
          depart={depart}
          keysEnabled={menu === null && !depart}
          onSelect={(id) => dispatch({ type: 'select', id })}
          onPreview={(id, u, v) => setPreview({ id, u, v })}
          onCommit={(id, u, v) => {
            setPreview(null);
            const it = scenario.items.find((i) => i.id === id);
            if (it && (it.u !== u || it.v !== v || !it.loaded)) update(id, { u, v, loaded: true });
          }}
          onUnload={(id) => {
            setPreview(null);
            unloadItem(id);
          }}
          onCancel={() => setPreview(null)}
          onRotate={rotateItem}
          onBlocked={(msg) => {
            sfx.error();
            setNotice(msg);
          }}
          onDepartDone={onDepartDone}
          camSlot={camSlot}
        />
      </Suspense>

      <div className={`hud ${mission ? 'has-left' : ''}`}>
        <div className="hud-top">
          <header className="topbar">
            <button className="brand" onClick={() => setMenu('start')} title="Meny (Esc)">
              Lastsimulator<small>v{VERSION}</small>
            </button>
            {mission ? (
              <span className="chip mode">
                Uppdrag {missionIndex + 1}: {mission.title}
              </span>
            ) : (
              <span className="chip mode free">Fritt läge</span>
            )}
            {inMission ? (
              <span className="small muted">
                {vehicle.registration} · {scenario.roadClass}
              </span>
            ) : (
              <>
                <select
                  value={vehicle.id}
                  aria-label="Fordon"
                  onChange={(e) => dispatch({ type: 'load', scenario: { ...scenario, vehicleId: e.target.value, liftedAxles: [] } })}
                >
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.registration} · {v.make} {v.model} {v.axleConfiguration}
                    </option>
                  ))}
                </select>
                <select value={scenario.roadClass} aria-label="Bärighetsklass" onChange={(e) => dispatch({ type: 'setRoadClass', roadClass: e.target.value as RoadClass })}>
                  {(['BK1', 'BK2', 'BK3', 'BK4'] as RoadClass[]).map((b) => (
                    <option key={b}>{b}</option>
                  ))}
                </select>
                <select
                  value={accessMode}
                  aria-label="Lastning"
                  title="Hur pallarna kommer in i lastutrymmet"
                  onChange={(e) => setAccessMode(e.target.value as AccessMode)}
                >
                  <option value="rear">Pallyft bakifrån</option>
                  {openSides(vehicle).some((x) => x !== 'rear') && <option value="rearSide">Bak + öppningsbar sida</option>}
                  <option value="free">Fri placering</option>
                </select>
              </>
            )}
            {liftable.map((a) => (
              <button
                key={a.id}
                className={`btn ${scenario.liftedAxles.includes(a.id) ? 'on' : ''}`}
                disabled={liftLocked}
                title={mission?.liftLocked ? 'Låst i det här uppdraget' : undefined}
                onClick={() => {
                  dispatch({ type: 'toggleLift', axleId: a.id });
                  countMove();
                }}
              >
                {a.id} {scenario.liftedAxles.includes(a.id) ? 'upplyft' : 'nedsänkt'}
              </button>
            ))}
            <div className="spacer" />
            <button className="btn icon" onClick={() => dispatch({ type: 'undo' })} disabled={!hist.past.length || ended} title="Ångra (Ctrl+Z)" aria-label="Ångra">
              ↶
            </button>
            <button className="btn icon" onClick={() => dispatch({ type: 'redo' })} disabled={!hist.future.length || ended} title="Gör om (Ctrl+Y)" aria-label="Gör om">
              ↷
            </button>
            <button className="btn" onClick={() => setMenu('start')}>
              Uppdrag
            </button>
            {!inMission && (
              <>
                <button className="btn" onClick={() => setMenu('opt')}>
                  Planer
                </button>
                <button className="btn" onClick={() => setMenu('veh')} title="Fordon, vägning och kalibrering">
                  Fordon
                </button>
                <button className="btn" onClick={weighFree} disabled={!!depart} title="Kör till axelvågen (simulerad vägning inom fordonsdatans osäkerhet)">
                  Till vågen
                </button>
                <button className="btn" onClick={() => setSaveName(scenario.name)}>
                  Spara
                </button>
                <select
                  value=""
                  className="opensel"
                  title="Öppna, exportera eller importera scenario"
                  aria-label="Öppna sparat scenario"
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === '__default') dispatch({ type: 'load', scenario: defaultScenarioFor(vehicle.id) });
                    else if (v === '__import') fileRef.current?.click();
                    else if (v === '__export') downloadJson(`${scenario.name.replace(/[^\wåäöÅÄÖ-]+/g, '_')}.json`, scenario);
                    else if (v.startsWith('del:')) {
                      const next = saved.filter((s) => s.id !== v.slice(4));
                      setSaved(next);
                      writeJson(KEYS.scenarios, next);
                    } else {
                      const s = saved.find((x) => x.id === v);
                      if (s) dispatch({ type: 'load', scenario: s });
                    }
                  }}
                >
                  <option value="">Öppna…</option>
                  <option value="__default">Grundscenario för {vehicle.registration}</option>
                  {saved.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  <option value="__export">Exportera aktuellt scenario (JSON)</option>
                  <option value="__import">Importera scenario (JSON)…</option>
                  {saved.map((s) => (
                    <option key={`d${s.id}`} value={`del:${s.id}`}>
                      Radera: {s.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <button className="btn" onClick={() => setMenu('info')} title="Kontroller och information (F1)">
              Hjälp
            </button>
            <button
              className="btn icon"
              onClick={() => {
                setMuted(!muted);
                setMutedState(!muted);
              }}
              title={muted ? 'Slå på ljud' : 'Stäng av ljud'}
              aria-label={muted ? 'Slå på ljud' : 'Stäng av ljud'}
            >
              {muted ? '🔇' : '🔊'}
            </button>
            <button className="btn icon" onClick={toggleFullscreen} title="Helskärm (F11)" aria-label="Helskärm">
              ⛶
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                try {
                  const s = JSON.parse(await f.text()) as Scenario;
                  if (s.schemaVersion !== 1 || !Array.isArray(s.items)) throw new Error('Fel format');
                  dispatch({ type: 'load', scenario: s });
                } catch (err) {
                  setNotice(`Kunde inte läsa filen: ${(err as Error).message}`);
                }
                e.target.value = '';
              }}
            />
          </header>
          <LiveStrip analysis={analysis} />
          {saveName !== null && (
            <form
              className="row panel savebar"
              onSubmit={(e) => {
                e.preventDefault();
                saveScenario(saveName);
              }}
            >
              <label className="field" style={{ flex: 1, minWidth: 0 }}>
                <span>Namn på lastscenariot</span>
                <input id="save-name" type="text" autoFocus value={saveName} onChange={(e) => setSaveName(e.target.value)} />
              </label>
              <button type="submit" className="btn primary" disabled={!saveName.trim()}>
                Spara
              </button>
              <button type="button" className="btn" onClick={() => setSaveName(null)}>
                Avbryt
              </button>
            </form>
          )}
          {notice && (
            <div className="toast" role="status">
              <span>{notice}</span>
              <button className="btn ghost" onClick={() => setNotice(null)} aria-label="Stäng meddelande">
                ✕
              </button>
            </div>
          )}
        </div>

        {mission && mState && game.kind === 'mission' && (
          <aside className="hud-left">
            <MissionHud
              mission={mission}
              index={missionIndex}
              state={mState}
              seconds={seconds}
              moves={game.moves}
              hints={game.hints}
              risk={risk}
              busy={game.ended}
              onFinish={finishMission}
              onRestart={() => startMission(mission.id)}
            />
          </aside>
        )}

        <aside className={`hud-right ${sideOpen && !depart ? 'open' : 'closed'}`} hidden={!!depart}>
          <button className="btn side-toggle" onClick={() => setSideOpen(!sideOpen)} title="Detaljpanel (D)" aria-expanded={sideOpen}>
            {sideOpen ? 'Dölj ▸' : '◂ Detaljer'}
          </button>
          {sideOpen && (
            <div className="side-scroll">
              <MissionCard
                analysis={analysis}
                remedy={stale || preview ? null : remedy}
                unload={unload}
                risk={risk}
                onApplyShift={(shift, text) => {
                  setItems(applyShift(scenario.items, shift), text);
                  if (inMission) {
                    countHint();
                    setNotice(`${text} Hjälp: −100 p.`);
                  }
                }}
              />
              <Section id="axles" title="Axeltryck i detalj" summary="band, marginal, vänster/höger">
                <AxleGauges analysis={analysis} vehicle={vehicle} />
                {liftInfo.map((l) => (
                  <div key={l.id} className="small muted" style={{ marginTop: 6 }}>
                    Om {l.id} {l.lifting ? 'lyfts' : 'sänks'}:{' '}
                    {l.delta
                      .filter((d) => Math.abs(d.d) > 0.5)
                      .map((d) => `${d.id} ${d.d > 0 ? '+' : '−'}${kgs(Math.abs(d.d))}`)
                      .join(', ')}
                    {l.legal === 'over' ? ' → ÖVERLAST' : ''}
                  </div>
                ))}
              </Section>
              <Section id="unload" title="Lossningsförlopp" summary={unload ? `${unload.steps.length - 1} stopp` : 'inga stopp'}>
                <UnloadingPanel
                  vehicle={vehicle}
                  plan={unload}
                  onAutoStops={() => setItems(stopsByRowFromRear(scenario.items), 'Stopp numrerade rad för rad: raden närmast bakdörren är stopp 1.')}
                />
              </Section>
              {!inMission && (
                <Section id="cargo" title="Godslista och snabbåtgärder" summary={`${scenario.items.length} kollin`}>
                  <CargoPanel
                    vehicle={vehicle}
                    items={scenario.items}
                    selectedId={hist.selectedId}
                    onSelect={(id) => dispatch({ type: 'select', id })}
                    onUpdate={(id, patch) => dispatch({ type: 'updateItem', id, patch })}
                    onAdd={(item) => dispatch({ type: 'addItem', item })}
                    onRemove={(id) => dispatch({ type: 'removeItem', id })}
                    onSetItems={setItems}
                  />
                </Section>
              )}
              <Section id="kpi" title="Nyckeltal" summary="tyngdpunkt, fördelning, kapacitet">
                <Kpis analysis={analysis} vehicle={vehicle} />
              </Section>
              <Section id="checks" title="Alla kontroller och källor" summary="juridiskt, tekniskt, vägledande">
                {analysis.evaluation && <ChecksTable checks={analysis.evaluation.checks} />}
              </Section>
              {!inMission && (
                <Section id="dyn" title="Broms och lutning (förberett)" summary="ej validerat">
                  <div className="grid2">
                    <label className="field">
                      <span>Lutning (%), + = uppför</span>
                      <input type="number" value={qs.gradePct} onChange={(e) => setQs({ ...qs, gradePct: +e.target.value || 0 })} />
                    </label>
                    <label className="field">
                      <span>Acceleration (m/s²), − = broms</span>
                      <input type="number" step={0.5} value={qs.ax} onChange={(e) => setQs({ ...qs, ax: +e.target.value || 0 })} />
                    </label>
                  </div>
                  {dynamic && (
                    <div className="small num" style={{ marginTop: 6 }}>
                      {dynamic.axles
                        .filter((a) => !a.lifted)
                        .map((a) => {
                          const d = a.load - (analysis.axles.find((x) => x.id === a.id)?.load ?? 0);
                          return `${a.id} ${kgs(a.load)} (${d >= 0 ? '+' : ''}${Math.round(d)})`;
                        })
                        .join(' · ')}
                      <div className="muted">
                        Beror på tyngdpunktshöjder som är antagna (golvhöjd, tomviktens TP-höjd). Endast för överslag – juridiska gränser gäller
                        statisk last.
                      </div>
                    </div>
                  )}
                </Section>
              )}
              <div className="small muted disclaimer">
                Hjälpmedel för lastplanering. Ersätter inte vägning eller kontroll av tillåtna vikter.
              </div>
            </div>
          )}
        </aside>

        <div className="hud-cams" ref={setCamSlot} />
        <div className="hud-bottom">
          {ended ? null : selected && selected.loaded ? (
            <SelectionBar
              key={selected.id}
              vehicle={vehicle}
              items={scenario.items}
              item={selected}
              locked={inMission}
              onUpdate={(id, patch) => (patch.loaded === false ? unloadItem(id) : update(id, patch, patch.rotated !== undefined))}
              onAdd={(item) => dispatch({ type: 'addItem', item })}
              onRemove={(id) => dispatch({ type: 'removeItem', id })}
              onClose={() => dispatch({ type: 'select', id: null })}
            />
          ) : selected && !selected.loaded ? (
            <DockSelection
              key={selected.id}
              item={selected}
              locked={inMission}
              onBest={() => bestFor(selected)}
              onFront={() => frontFor(selected)}
              onMass={(kg) => dispatch({ type: 'updateItem', id: selected.id, patch: { mass: Math.max(0, Math.round(kg)) } })}
              onRemove={() => dispatch({ type: 'removeItem', id: selected.id })}
              onClose={() => dispatch({ type: 'select', id: null })}
            />
          ) : (
            <div className="hintbar small">
              <span>
                {accessSides ? 'Pallyften kör in bakifrån – lasta framifrån och bakåt. ' : ''}
                <kbd>Vänsterklick</kbd> dra pall · <kbd>Dubbelklick</kbd> rotera · <kbd>Höger</kbd> panorera · <kbd>Hjul</kbd> zooma ·{' '}
                <kbd>Tab</kbd> nästa pall på kajen
                {inMission ? (
                  <>
                    {' '}
                    · <kbd>Enter</kbd> kör iväg
                  </>
                ) : null}
              </span>
            </div>
          )}
          {!inMission && !depart && (
            <DockBar
              vehicle={vehicle}
              items={scenario.items}
              onSetItems={setItems}
              accept={accessSides ? (it, its, u, v) => canReachPlace(it, u, v, its, space, accessSides).ok : undefined}
            />
          )}
        </div>
      </div>

      {menu === 'start' && (
        <Overlay title="Meny" wide onClose={() => setMenu(null)}>
          <MissionSelect records={records} onStart={startMission} onFree={toFree} />
        </Overlay>
      )}
      {menu === 'result' && mission && game.kind === 'mission' && game.score && (
        <Overlay title={`Uppdrag klart: ${mission.title}`}>
          <ResultDialog
            mission={mission}
            score={game.score}
            record={records[mission.id]}
            seconds={game.elapsed / 1000}
            moves={game.moves}
            margin={mState?.margin ?? null}
            weighing={game.weighing}
            hasNext={missionIndex < MISSIONS.length - 1}
            onNext={() => startMission(MISSIONS[missionIndex + 1]!.id)}
            onRetry={() => startMission(mission.id)}
            onMenu={() => setMenu('start')}
          />
        </Overlay>
      )}
      {menu === 'weigh' && freeWeighing && (
        <Overlay
          title="Kontrollvägning (simulerad)"
          onClose={() => {
            setMenu(null);
            setDepart(null);
            setFreeWeighing(null);
          }}
        >
          <WeighingReport weighing={freeWeighing} />
          <div className="row result-actions">
            <button
              className="btn primary"
              autoFocus
              onClick={() => {
                setMenu(null);
                setDepart(null);
                setFreeWeighing(null);
              }}
            >
              Tillbaka till kajen
            </button>
          </div>
        </Overlay>
      )}
      {menu === 'opt' && (
        <Overlay title="Lastplaner" wide onClose={() => setMenu(null)}>
          <OptimizerPanel
            vehicle={vehicle}
            items={scenario.items}
            roadClass={scenario.roadClass}
            lifted={scenario.liftedAxles}
            onApply={(it) => {
              dispatch({ type: 'setItems', items: it });
              setMenu(null);
            }}
          />
        </Overlay>
      )}
      {menu === 'veh' && (
        <Overlay title="Fordon & vägning" wide onClose={() => setMenu(null)}>
          <div className="col">
            <VehiclePanel
              vehicle={vehicle}
              onChange={updateVehicle}
              onImport={(p) => {
                const exists = vehicles.some((v) => v.id === p.id);
                const next = exists ? vehicles.map((v) => (v.id === p.id ? p : v)) : [...vehicles, p];
                setVehicles(next);
                writeJson(KEYS.vehicles, next);
              }}
              onReset={() => {
                const b = BUILTIN_PROFILES.find((x) => x.id === vehicle.id);
                if (b) updateVehicle(cloneProfile(b));
              }}
            />
            <CalibrationPanel
              vehicle={vehicle}
              items={scenario.items}
              lifted={scenario.liftedAxles}
              measurements={measurements}
              onAddMeasurement={(m) => setMeasurements([...measurements, m])}
              onRemoveMeasurement={(id) => setMeasurements(measurements.filter((m) => m.id !== id))}
              onApplyProfile={updateVehicle}
            />
          </div>
        </Overlay>
      )}
      {menu === 'info' && (
        <Overlay title="Hjälp och information" wide onClose={() => setMenu(null)}>
          <div className="col">
            <div className="panel">
              <h2>Inställningar</h2>
              <label className="field" style={{ maxWidth: 360 }}>
                <span>Grafiknivå</span>
                <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}>
                  <option value="high">Hög – skarpa skuggor, ambient occlusion, glöd, kantutjämning</option>
                  <option value="medium">Medel – skuggor, utan efterbehandling</option>
                  <option value="low">Låg – utan skuggor (äldre datorer)</option>
                </select>
              </label>
            </div>
            <ControlsHelp />
            <InfoPanel />
          </div>
        </Overlay>
      )}
    </div>
  );
}
