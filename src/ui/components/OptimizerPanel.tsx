import { useState } from 'react';
import type { DoubleDeckConfig } from '../../cargo/doubleDeck';
import type { RoadClass } from '../../cargo/scenario';
import type { ThermoWallConfig } from '../../cargo/thermoWall';
import type { CargoItem } from '../../cargo/types';
import { optimize, type CouplingBounds, type Plan } from '../../optimizer/optimize';
import type { TrainOptimizeInput, TrainSplitPlan } from '../../optimizer/trainOptimizer';
import type { PointLoad } from '../../physics/types';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs, mms, pct, statusText } from './format';
import { TrainOptimizerView } from './TrainOptimizerView';

export function OptimizerPanel({
  vehicle,
  items,
  roadClass,
  lifted,
  extraLoads,
  couplingBounds,
  doubleDeck,
  thermoWall,
  unitLabel,
  onApply,
  trainInput,
  onApplyTrainPlan,
  initialMode = 'unit',
}: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  extraLoads?: PointLoad[];
  couplingBounds?: CouplingBounds;
  doubleDeck?: DoubleDeckConfig | null;
  thermoWall?: ThermoWallConfig | null;
  unitLabel?: string;
  onApply: (items: CargoItem[]) => void;
  /** Om ≥ 2 lastbara enheter är kopplade (Bil+Släp eller flerledat HCT): aktiverar fliken "Hela ekipaget (Auto-split)" */
  trainInput?: TrainOptimizeInput | null;
  onApplyTrainPlan?: (plan: TrainSplitPlan) => void;
  initialMode?: 'unit' | 'train';
}) {
  const hasTrainSplit = Boolean(trainInput && onApplyTrainPlan);
  const [mode, setMode] = useState<'unit' | 'train'>(hasTrainSplit ? initialMode : 'unit');
  const [res, setRes] = useState<{ plans: Plan[]; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    setTimeout(() => {
      setRes(optimize({ vehicle, items, roadClass, lifted, extraLoads, couplingBounds, doubleDeck, thermoWall }));
      setBusy(false);
    }, 10);
  };
  return (
    <div className="col">
      {hasTrainSplit && (
        <div className="seg" role="tablist" aria-label="Optimeringsläge" style={{ alignSelf: 'flex-start' }}>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'unit'}
            className={`btn ${mode === 'unit' ? 'sel' : ''}`}
            onClick={() => setMode('unit')}
          >
            Aktiv enhet ({unitLabel ?? vehicle.registration})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'train'}
            className={`btn ${mode === 'train' ? 'sel' : ''}`}
            onClick={() => setMode('train')}
          >
            ★ Hela ekipaget (Auto-split)
          </button>
        </div>
      )}
      {hasTrainSplit && mode === 'train' && trainInput && onApplyTrainPlan ? (
        <TrainOptimizerView trainInput={trainInput} onApplyPlan={onApplyTrainPlan} />
      ) : (
        <>
          <div className="panel">
            <h2>{unitLabel ? `Automatisk lastplanering – ${unitLabel}` : 'Automatisk lastplanering'}</h2>
            <p className="small muted">
              Optimeraren packar lastade, olåsta kollin i rader tvärs lastutrymmet (längs- eller tvärgående), provar olika
              sorteringar och förskjutningar, och räknar varje kandidat med samma fysikmotor och regelverk som huvudvyn.
              Lossningsstopp respekteras (stopp 1 närmast bakdörren). Låsta kollin flyttas inte.
              {thermoWall?.enabled ? ' Aktiv termovägg respekteras (zoner hålls åtskilda).' : ''}
              {doubleDeck?.enabled ? ' Dubbeldäck (Plan 2) provas automatiskt vid behov.' : ''}
            </p>
            <button className="btn primary" onClick={run} disabled={busy}>
              {busy ? 'Beräknar…' : 'Beräkna lastplaner'}
            </button>
            {res && <p className="small muted">{res.message}</p>}
          </div>
          {res && (
            <div className="plans">
              {res.plans.map((p) => (
                <div key={p.id} className="plan">
                  <div className="row" style={{ justifyContent: 'space-between' }}>
                    <strong>{p.title}</strong>
                    <div className="row" style={{ gap: 4 }}>
                      {p.items.some((i) => i.loaded && i.stop !== null) && (
                        <span className={`chip ${p.metrics.allUnloadStepsLegal ? 'ok' : 'over'}`}>
                          {p.metrics.allUnloadStepsLegal ? 'Alla stopp OK' : 'Överlast vid lossning'}
                        </span>
                      )}
                      <span className={`chip ${p.analysis.evaluation?.legal ?? 'indeterminate'}`}>
                        {statusText[p.analysis.evaluation?.legal ?? 'indeterminate']}
                      </span>
                    </div>
                  </div>
                  <div className="small muted">{p.description}</div>
                  <MiniTop vehicle={vehicle} items={p.items} cargoCog={p.analysis.cargoCog} thermoWall={thermoWall} />
                  <div className="small num">
                    {p.analysis.axles
                      .filter((a) => !a.lifted)
                      .map((a) => `${a.id} ${kgs(a.load)}`)
                      .join(' · ')}
                  </div>
                  <div className="small num muted">
                    {p.metrics.isTrailer ? (
                      p.metrics.couplingKind === 'drawbar' && p.metrics.couplingLoadKg !== null ? (
                        <>Stödlast S {kgs(p.metrics.couplingLoadKg)} · sidled {mms(p.metrics.lateralOffsetMm)}</>
                      ) : p.metrics.couplingKind === 'kingpin' && p.metrics.couplingLoadKg !== null ? (
                        <>Kingpinlast U {kgs(p.metrics.couplingLoadKg)} · sidled {mms(p.metrics.lateralOffsetMm)}</>
                      ) : p.metrics.groupBalanceDiff !== null ? (
                        <>
                          Axelgruppsskillnad {(p.metrics.groupBalanceDiff * 100).toFixed(1).replace('.', ',')} %-enh · sidled{' '}
                          {mms(p.metrics.lateralOffsetMm)}
                        </>
                      ) : (
                        <>Sidled {mms(p.metrics.lateralOffsetMm)}</>
                      )
                    ) : (
                      <>
                        Styraxel {pct(p.metrics.steerShare)} · drivaxel {pct(p.metrics.driveShare)} · sidled{' '}
                        {mms(p.metrics.lateralOffsetMm)}
                      </>
                    )}
                  </div>
                  <ul>
                    {p.pros.map((t) => (
                      <li key={t} className="pro">
                        {t}
                      </li>
                    ))}
                    {p.cons.map((t) => (
                      <li key={t} className="con">
                        {t}
                      </li>
                    ))}
                  </ul>
                  <button className="btn" onClick={() => onApply(p.items)}>
                    Använd denna plan
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const PLAN_STOP_COLORS = ['#58a6ff', '#3fb950', '#d29922', '#a371f7', '#f778ba', '#79c0ff'];

export function MiniTop({
  vehicle,
  items,
  cargoCog,
  thermoWall,
}: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  cargoCog: { x: number; y: number } | null;
  thermoWall?: ThermoWallConfig | null;
}) {
  const cs = vehicle.cargoSpace;
  const loaded = items.filter((i) => i.loaded);
  // Rita golvplan (w ≤ 0.05) först och Plan 2 ovanpå så båda syns tydligt
  const ordered = [...loaded].sort((a, b) => a.w - b.w);
  return (
    <svg viewBox={`-50 -50 ${cs.length_mm + 100} ${cs.width_mm + 100}`} width="100%" style={{ margin: '6px 0' }} aria-hidden>
      <rect x={0} y={0} width={cs.length_mm} height={cs.width_mm} fill="#141c25" stroke="#58a6ff" strokeWidth={20} />
      {ordered.map((i) => {
        const lu = (i.rotated ? i.width : i.length) * 1000;
        const lv = (i.rotated ? i.length : i.width) * 1000;
        const isPlan2 = i.w > 0.05;
        const fill = i.stop !== null ? PLAN_STOP_COLORS[(i.stop - 1) % PLAN_STOP_COLORS.length]! : '#c08a4a';
        const x = i.u * 1000 + (isPlan2 ? 42 : 12);
        const y = cs.width_mm - i.v * 1000 - lv + (isPlan2 ? 42 : 12);
        const w = Math.max(40, lu - (isPlan2 ? 84 : 24));
        const h = Math.max(40, lv - (isPlan2 ? 84 : 24));
        return (
          <g key={i.id}>
            <rect
              x={x}
              y={y}
              width={w}
              height={h}
              rx={30}
              fill={fill}
              opacity={isPlan2 ? 0.92 : 0.85}
              stroke={isPlan2 ? '#38bdf8' : 'none'}
              strokeWidth={isPlan2 ? 36 : 0}
              strokeDasharray={isPlan2 ? '80 45' : undefined}
            />
            {isPlan2 && w >= 400 && h >= 350 && (
              <text
                x={x + w / 2}
                y={y + h / 2 + 70}
                textAnchor="middle"
                fill="#0d1117"
                fontSize={210}
                fontWeight="bold"
              >
                P2
              </text>
            )}
          </g>
        );
      })}
      {thermoWall?.enabled && (
        <line
          x1={thermoWall.u_m * 1000}
          y1={0}
          x2={thermoWall.u_m * 1000}
          y2={cs.width_mm}
          stroke="#38bdf8"
          strokeWidth={45}
          strokeDasharray="120 70"
        />
      )}
      {cargoCog && (
        <circle cx={cargoCog.x - cs.front_mm} cy={cs.width_mm / 2 - cargoCog.y} r={95} fill="#ff8a3d" stroke="#0d1117" strokeWidth={24} />
      )}
    </svg>
  );
}
