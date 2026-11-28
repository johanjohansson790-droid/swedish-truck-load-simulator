import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useReducer, useRef, useState } from 'react';

// 3D-läget (three.js) laddas först när det väljs.
const Scene3D = lazy(() => import('./three/Scene3D'));
import { analyze } from '../analysis';
import { capacityProfile } from '../capacity';
import { footprint } from '../cargo/types';
import { unloadingPlan } from '../unloading';
import { applyShift, shiftRemedy } from '../remedy';
import { stopsByRowFromRear } from '../cargo/bulk';
import type { Measurement } from '../calibration/calibration';
import { defaultScenarioCMO123, defaultScenarioFor, makePallet, type RoadClass, type Scenario } from '../cargo/scenario';
import { seedMeasurementsCMO123 } from '../calibration/calibration';
import type { CargoItem } from '../cargo/types';
import { downloadJson, initHistory, KEYS, readJson, reducer, writeJson } from '../state/store';
import { BUILTIN_PROFILES, cloneProfile, migrateProfile } from '../vehicles/registry';
import type { VehicleProfile } from '../vehicles/types';
import { CalibrationPanel } from './components/CalibrationPanel';
import { CapacityChart } from './components/CapacityChart';
import { UnloadingPanel } from './components/UnloadingPanel';
import { CargoPanel } from './components/CargoPanel';
import { kgs } from './components/format';
import { nudge } from './components/cargoActions';
import { InfoPanel } from './components/InfoPanel';
import { LiveStrip } from './components/LiveStrip';
import { SelectionBar } from './components/SelectionBar';
import { OptimizerPanel } from './components/OptimizerPanel';
import { AxleGauges, ChecksTable, Kpis } from './components/Results';
import { MissionCard } from './components/MissionCard';
import { Section } from './components/Section';
import { DockBar, DockSelection } from './components/DockBar';
import { findFree, rotate } from './components/cargoActions';
import { bestPlacement } from '../placement';
import { SideView } from './components/SideView';
import { TopView } from './components/TopView';
import { VehiclePanel } from './components/VehiclePanel';

type Tab = 'plan' | 'opt' | 'veh' | 'info';
const TABS: [Tab, string][] = [
  ['plan', 'Lasta'],
  ['opt', 'Planer'],
  ['veh', 'Fordon & vägning'],
  ['info', 'Info'],
];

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

export function App() {
  const [initial] = useState(loadVehicles);
  const [vehicles, setVehicles] = useState<VehicleProfile[]>(initial.vehicles);
  // Engångsbyte av standardfordon till CMO123 (v0.5). Sparade scenarier påverkas inte.
  const [switchedToCmo] = useState(() => {
    const done = readJson<string | null>(KEYS.defaultVehicle, null) === 'CMO123';
    if (!done) writeJson(KEYS.defaultVehicle, 'CMO123');
    return !done;
  });
  const [hist, dispatch] = useReducer(reducer, undefined, () =>
    initHistory(switchedToCmo ? defaultScenarioCMO123() : (readJson<Scenario | null>(KEYS.current, null) ?? defaultScenarioCMO123())),
  );
  const [tab, setTab] = useState<Tab>('plan');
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
  const [showCog, setShowCog] = useState(true);
  const [showCap, setShowCap] = useState(true);
  const [mode, setMode] = useState<'2d' | '3d'>(() => (readJson<string>('stls.view.v1', '2d') === '3d' ? '3d' : '2d'));
  useEffect(() => void writeJson('stls.view.v1', mode), [mode]);
  const fileRef = useRef<HTMLInputElement>(null);

  const scenario = hist.present;
  const vehicle = vehicles.find((v) => v.id === scenario.vehicleId) ?? vehicles[0]!;

  useEffect(() => void writeJson(KEYS.current, scenario), [scenario]);
  useEffect(() => void writeJson(KEYS.measurements, measurements), [measurements]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'redo' });
      } else if (e.key.startsWith('Arrow') && hist.selectedId && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
        const it = scenario.items.find((i) => i.id === hist.selectedId);
        if (!it || !it.loaded) return;
        e.preventDefault();
        const st = e.shiftKey ? 0.1 : 0.01;
        const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key] as [number, number] | undefined;
        if (!d) return;
        const p = nudge(it, d[0], d[1], scenario.items, vehicle);
        if (p) dispatch({ type: 'updateItem', id: it.id, patch: p });
      } else if (e.key === 'Escape') {
        dispatch({ type: 'select', id: null });
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && hist.selectedId && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLSelectElement)) {
        const it = scenario.items.find((i) => i.id === hist.selectedId);
        if (it && it.loaded) {
          e.preventDefault();
          dispatch({ type: 'updateItem', id: it.id, patch: { loaded: false } });
        }
      } else if (e.key.toLowerCase() === 'r' && hist.selectedId && !(e.target instanceof HTMLInputElement)) {
        const it = scenario.items.find((i) => i.id === hist.selectedId);
        if (it) dispatch({ type: 'updateItem', id: it.id, patch: { rotated: !it.rotated } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [hist.selectedId, scenario.items, vehicle]);

  const items: CargoItem[] = useMemo(
    () => (preview ? scenario.items.map((i) => (i.id === preview.id ? { ...i, u: preview.u, v: preview.v, loaded: true } : i)) : scenario.items),
    [scenario.items, preview],
  );
  // Under dragning: snabb analys utan Monte Carlo. Annars full analys med osäkerhetsband.
  const analysis = useMemo(
    () => analyze(vehicle, items, { roadClass: scenario.roadClass, lifted: scenario.liftedAxles, samples: preview ? 0 : 200 }),
    [vehicle, items, scenario.roadClass, scenario.liftedAxles, preview],
  );
  // Förhandsvisad position under dragning, så att verktygsraden följer med.
  const selected = items.find((i) => i.id === hist.selectedId) ?? null;
  // Tyngre beräkningar (kapacitet, åtgärd, lossning, lyft) görs på det BEKRÄFTADE läget och med låg prioritet:
  // React ritar först ut den släppta pallen och HUD:en, sedan dessa (useDeferredValue). Under dragning räknas
  // de inte om alls.
  const deferredItems = useDeferredValue(scenario.items);
  const stale = deferredItems !== scenario.items;
  const heavyOpts = useMemo(() => ({ roadClass: scenario.roadClass, lifted: scenario.liftedAxles }), [scenario.roadClass, scenario.liftedAxles]);
  const capacity = useMemo(() => capacityProfile(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const unload = useMemo(() => unloadingPlan(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const remedy = useMemo(() => shiftRemedy(vehicle, deferredItems, heavyOpts), [vehicle, deferredItems, heavyOpts]);
  const selectedU = selected && selected.loaded ? (footprint(selected).u0 + footprint(selected).u1) / 2 : null;
  const setItems = (next: CargoItem[], message: string) => {
    dispatch({ type: 'setItems', items: next });
    setNotice(message);
  };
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

  const updateVehicle = (p: VehicleProfile) => {
    const next = vehicles.map((v) => (v.id === p.id ? p : v));
    setVehicles(next);
    const builtinIds = new Set(BUILTIN_PROFILES.map((b) => b.id));
    writeJson(
      KEYS.vehicles,
      next.filter((v) => !builtinIds.has(v.id) || JSON.stringify(v) !== JSON.stringify(BUILTIN_PROFILES.find((b) => b.id === v.id))),
    );
  };

  // Inbyggda dialogrutor (prompt/confirm/alert) blockeras i vissa inbäddade vyer och är
  // svåra på pekskärm. Därför egna fält/meddelanden i sidan.
  const [saveName, setSaveName] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(
    [switchedToCmo ? 'Standardfordon är nu CMO123 (Volvo FM). EAO533 finns kvar i fordonslistan och dina sparade scenarier är orörda.' : null, initial.message]
      .filter(Boolean)
      .join(' ') || null,
  );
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

  return (
    <div className="app">
      <div className="sticky">
      <header className="topbar">
        <div className="brand">
          Lastsimulator<small>v0.8.0</small>
        </div>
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
        {liftable.map((a) => (
          <button key={a.id} className={`btn ${scenario.liftedAxles.includes(a.id) ? 'on' : ''}`} onClick={() => dispatch({ type: 'toggleLift', axleId: a.id })}>
            {a.id} {scenario.liftedAxles.includes(a.id) ? 'upplyft' : 'nedsänkt'}
          </button>
        ))}
        <div className="spacer" />
        <button className="btn icon" onClick={() => dispatch({ type: 'undo' })} disabled={!hist.past.length} title="Ångra (Ctrl+Z)" aria-label="Ångra">
          ↶
        </button>
        <button className="btn icon" onClick={() => dispatch({ type: 'redo' })} disabled={!hist.future.length} title="Gör om (Ctrl+Y)" aria-label="Gör om">
          ↷
        </button>
        <button className="btn" onClick={() => setSaveName(scenario.name)}>
          Spara
        </button>
        <select
          value=""
          className="opensel"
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
      {tab === 'plan' && <LiveStrip analysis={analysis} />}
      </div>
      {saveName !== null && (
        <form
          className="row panel"
          style={{ margin: '10px 16px 0' }}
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
        <div className="notice info row" style={{ margin: '10px 16px 0', justifyContent: 'space-between' }} role="status">
          <span>{notice}</span>
          <button className="btn" onClick={() => setNotice(null)}>
            OK
          </button>
        </div>
      )}
      <nav className="tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button key={id} role="tab" className="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </nav>

      {tab === 'plan' && (
        <main className="game">
          <section className="stage">
            <div className="stage-bar">
              <strong className="stage-title">{scenario.name}</strong>
              <span className="muted small">
                {vehicle.registration} · {scenario.roadClass} · {scenario.items.filter((i) => i.loaded).length} på flaket ·{' '}
                {scenario.items.filter((i) => !i.loaded).length} på kajen
              </span>
              <span className="spacer" />
              <div className="seg" role="radiogroup" aria-label="Vy">
                <button role="radio" aria-checked={mode === '2d'} className={`btn ${mode === '2d' ? 'sel' : ''}`} onClick={() => setMode('2d')}>
                  2D
                </button>
                <button role="radio" aria-checked={mode === '3d'} className={`btn ${mode === '3d' ? 'sel' : ''}`} onClick={() => setMode('3d')}>
                  3D
                </button>
              </div>
              {mode === '2d' && (
                <>
                  <label className="toggle">
                    <input type="checkbox" checked={showCog} onChange={(e) => setShowCog(e.target.checked)} /> Tyngdpunkt
                  </label>
                  <label className="toggle">
                    <input type="checkbox" checked={showCap} onChange={(e) => setShowCap(e.target.checked)} /> Kapacitetskurva
                  </label>
                </>
              )}
            </div>
            {mode === '3d' ? (
              <Suspense fallback={<div className="small muted" style={{ padding: 24 }}>Laddar 3D…</div>}>
                <Scene3D
                  vehicle={vehicle}
                  items={items}
                  selectedId={hist.selectedId}
                  analysis={analysis}
                  onSelect={(id) => dispatch({ type: 'select', id })}
                  onPreview={(id, u, v) => setPreview({ id, u, v })}
                  onCommit={(id, u, v) => {
                    setPreview(null);
                    const it = scenario.items.find((i) => i.id === id);
                    if (it && (it.u !== u || it.v !== v || !it.loaded)) dispatch({ type: 'updateItem', id, patch: { u, v, loaded: true } });
                  }}
                  onUnload={(id) => {
                    setPreview(null);
                    dispatch({ type: 'updateItem', id, patch: { loaded: false } });
                  }}
                  onCancel={() => setPreview(null)}
                  onRotate={(id) => {
                    const it = scenario.items.find((i) => i.id === id);
                    if (!it) return;
                    const r = rotate(it, scenario.items, vehicle);
                    if (r) dispatch({ type: 'updateItem', id, patch: r });
                    else setNotice(`${it.name} kan inte roteras här – ingen plats.`);
                  }}
                />
              </Suspense>
            ) : (
            <>
            <SideView vehicle={vehicle} items={items} analysis={analysis} showCog={showCog} />
            <TopView
              vehicle={vehicle}
              items={items}
              selectedId={hist.selectedId}
              analysis={analysis}
              showCog={showCog}
              onSelect={(id) => dispatch({ type: 'select', id })}
              onPreview={(id, u, v) => setPreview({ id, u, v })}
              onCommit={(id, u, v) => {
                setPreview(null);
                const it = scenario.items.find((i) => i.id === id);
                if (it && (it.u !== u || it.v !== v || !it.loaded)) dispatch({ type: 'updateItem', id, patch: { u, v, loaded: true } });
              }}
              onUnload={(id) => {
                setPreview(null);
                dispatch({ type: 'updateItem', id, patch: { loaded: false } });
              }}
              onCancel={() => setPreview(null)}
              onRotate={(id) => {
                const it = scenario.items.find((i) => i.id === id);
                if (!it) return;
                const r = rotate(it, scenario.items, vehicle);
                if (r) dispatch({ type: 'updateItem', id, patch: r });
                else setNotice(`${it.name} kan inte roteras här – ingen plats.`);
              }}
            />
            {showCap && (
              <div className={stale ? 'stale' : undefined}>
                <CapacityChart vehicle={vehicle} cap={capacity} selectedU={selectedU} />
              </div>
            )}
            </>
            )}
            {selected && selected.loaded ? (
              <SelectionBar
                key={selected.id}
                vehicle={vehicle}
                items={scenario.items}
                item={selected}
                onUpdate={(id, patch) => dispatch({ type: 'updateItem', id, patch })}
                onAdd={(item) => dispatch({ type: 'addItem', item })}
                onRemove={(id) => dispatch({ type: 'removeItem', id })}
                onClose={() => dispatch({ type: 'select', id: null })}
              />
            ) : selected && !selected.loaded ? (
              <DockSelection
                key={selected.id}
                item={selected}
                onBest={() => {
                  const p = bestPlacement(vehicle, scenario.items, selected.id, heavyOpts);
                  if (!p) return setNotice(`${selected.name} får inte plats på flaket.`);
                  dispatch({ type: 'updateItem', id: selected.id, patch: { u: p.u, v: p.v, rotated: p.rotated, loaded: true } });
                  setNotice(
                    p.allowed
                      ? `${selected.name} placerad där marginalen blir störst (${(p.margin * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %).`
                      : `${selected.name} placerad på minst dåliga plats – ingen plats klarar alla gränser.`,
                  );
                }}
                onFront={() => {
                  const pos = findFree(selected, scenario.items, vehicle);
                  if (pos) dispatch({ type: 'updateItem', id: selected.id, patch: { ...pos, loaded: true } });
                  else setNotice(`${selected.name} får inte plats på flaket.`);
                }}
                onMass={(kg) => dispatch({ type: 'updateItem', id: selected.id, patch: { mass: Math.max(0, Math.round(kg)) } })}
                onRemove={() => dispatch({ type: 'removeItem', id: selected.id })}
                onClose={() => dispatch({ type: 'select', id: null })}
              />
            ) : (
              <div className="small muted hint">
                Dra pallar från kajen upp på flaket – och tillbaka för att lossa. Tryck på en pall för verktyg, dubbeltryck för att rotera.
              </div>
            )}
            <DockBar vehicle={vehicle} items={scenario.items} onSetItems={setItems} />
          </section>

          <aside className="side">
            <MissionCard
              analysis={analysis}
              remedy={stale || preview ? null : remedy}
              unload={unload}
              onApplyShift={(shift, text) => setItems(applyShift(scenario.items, shift), text)}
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
            <Section id="kpi" title="Nyckeltal" summary="tyngdpunkt, fördelning, kapacitet">
              <Kpis analysis={analysis} vehicle={vehicle} />
            </Section>
            <Section id="checks" title="Alla kontroller och källor" summary="juridiskt, tekniskt, vägledande">
              {analysis.evaluation && <ChecksTable checks={analysis.evaluation.checks} />}
            </Section>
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
                    .map((a) => `${a.id} ${kgs(a.load)} (${a.load - (analysis.axles.find((x) => x.id === a.id)?.load ?? 0) >= 0 ? '+' : ''}${Math.round(a.load - (analysis.axles.find((x) => x.id === a.id)?.load ?? 0))})`)
                    .join(' · ')}
                  <div className="muted">
                    Beror på tyngdpunktshöjder som är antagna (golvhöjd, tomviktens TP-höjd). Endast för överslag – juridiska
                    gränser gäller statisk last.
                  </div>
                </div>
              )}
            </Section>
          </aside>
        </main>
      )}
      {tab === 'opt' && (
        <div className="main" style={{ gridTemplateColumns: '1fr' }}>
          <OptimizerPanel
            vehicle={vehicle}
            items={scenario.items}
            roadClass={scenario.roadClass}
            lifted={scenario.liftedAxles}
            onApply={(it) => {
              dispatch({ type: 'setItems', items: it });
              setTab('plan');
            }}
          />
        </div>
      )}
      {tab === 'veh' && (
        <div className="main" style={{ gridTemplateColumns: '1fr' }}>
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
      )}
      {tab === 'info' && (
        <div className="main" style={{ gridTemplateColumns: '1fr' }}>
          <InfoPanel />
        </div>
      )}
      <footer className="footer">
        Hjälpmedel för lastplanering. Ersätter inte vägning eller kontroll av tillåtna vikter. Se Fordon & vägning för
        vilka uppgifter som är verifierade, uppmätta eller antagna.
      </footer>
    </div>
  );
}
