import { useState } from 'react';
import type { RoadClass } from '../../cargo/scenario';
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
      setRes(optimize({ vehicle, items, roadClass, lifted, extraLoads, couplingBounds }));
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
                  <MiniTop vehicle={vehicle} items={p.items} cargoCog={p.analysis.cargoCog} />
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
}: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  cargoCog: { x: number; y: number } | null;
}) {
  const cs = vehicle.cargoSpace;
  return (
    <svg viewBox={`-50 -50 ${cs.length_mm + 100} ${cs.width_mm + 100}`} width="100%" style={{ margin: '6px 0' }} aria-hidden>
      <rect x={0} y={0} width={cs.length_mm} height={cs.width_mm} fill="#141c25" stroke="#58a6ff" strokeWidth={20} />
      {items
        .filter((i) => i.loaded)
        .map((i) => {
          const lu = (i.rotated ? i.width : i.length) * 1000;
          const lv = (i.rotated ? i.length : i.width) * 1000;
          const fill = i.stop !== null ? PLAN_STOP_COLORS[(i.stop - 1) % PLAN_STOP_COLORS.length]! : '#c08a4a';
          return (
            <rect
              key={i.id}
              x={i.u * 1000 + 12}
              y={cs.width_mm - i.v * 1000 - lv + 12}
              width={lu - 24}
              height={lv - 24}
              rx={30}
              fill={fill}
              opacity={0.9}
            />
          );
        })}
      {cargoCog && (
        <circle cx={cargoCog.x - cs.front_mm} cy={cs.width_mm / 2 - cargoCog.y} r={95} fill="#ff8a3d" stroke="#0d1117" strokeWidth={24} />
      )}
    </svg>
  );
}
