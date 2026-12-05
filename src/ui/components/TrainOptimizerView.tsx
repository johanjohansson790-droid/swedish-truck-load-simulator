/**
 * Vy för Smart Hel-ekipagefördelare (Auto-split Bil + Släp / HCT S1 + S2 / L1 + S2).
 * Visas som flik inuti Lastplaner-modalen när minst två lastbara enheter finns.
 */
import { useState } from 'react';
import {
  optimizeTrainSplit,
  type TrainOptimizeInput,
  type TrainSplitPlan,
} from '../../optimizer/trainOptimizer';
import { kgs, pct, statusText } from './format';
import { MiniTop } from './OptimizerPanel';

export function TrainOptimizerView({
  trainInput,
  onApplyPlan,
}: {
  trainInput: TrainOptimizeInput;
  onApplyPlan: (plan: TrainSplitPlan) => void;
}) {
  const [includeDock, setIncludeDock] = useState(true);
  const [res, setRes] = useState<{ plans: TrainSplitPlan[]; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = () => {
    setBusy(true);
    setTimeout(() => {
      const r = optimizeTrainSplit({ ...trainInput, includeDockItems: includeDock });
      setRes({ plans: r.plans, message: r.message });
      setBusy(false);
    }, 10);
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="panel">
        <h2>Smart hel-ekipagefördelare (Auto-split)</h2>
        <p className="small muted">
          Samlar alla olåsta kollin i fordonståget, provar flera vikt-, kapacitets- och stoppbaserade fördelningar
          mellan enheterna och räknar kopplingskaskaden bakifrån och framåt (stödlast S / kingpinlast U) genom samma
          fysik- och regelmotor som huvudvyn. Låsta kollin flyttas aldrig.
        </p>
        <div className="row" style={{ gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn primary" onClick={run} disabled={busy}>
            {busy ? 'Fördelar hela ekipaget…' : 'Beräkna hel-ekipagefördelning'}
          </button>
          <label className="check">
            <input
              type="checkbox"
              checked={includeDock}
              onChange={(e) => setIncludeDock(e.target.checked)}
            />{' '}
            Ta med olastade kollin på kajen
          </label>
        </div>
        {res && (
          <p className="small muted" style={{ marginBottom: 0 }}>
            {res.message}
          </p>
        )}
      </div>

      {res && res.plans.length > 0 && (
        <div className="plans">
          {res.plans.map((p) => {
            const s = p.summary;
            return (
              <div key={p.id} className="plan">
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong>{p.title}</strong>
                  <div className="row" style={{ gap: 4 }}>
                    {s.unplacedCount > 0 && (
                      <span className="chip near">{s.unplacedCount} kvar på kaj</span>
                    )}
                    <span className={`chip ${s.legalStatus}`}>
                      {statusText[s.legalStatus]}
                    </span>
                  </div>
                </div>
                <div className="small muted">{p.description}</div>

                <div className="train-split-units">
                  {s.unitSummaries.map((u) => (
                    <div key={u.unitId} className="train-split-unit">
                      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong className="small">{u.label}</strong>
                        <span className={`chip ${u.status}`} style={{ fontSize: 11 }}>
                          {u.loadedCount} st · {kgs(u.payload_kg)} · {u.ldm.toFixed(1).replace('.', ',')} ldm
                        </span>
                      </div>
                      <MiniTop
                        vehicle={u.vehicle}
                        items={u.items}
                        cargoCog={u.cargoCog}
                        thermoWall={
                          trainInput.mode === 'ekipage'
                            ? u.unitId === 'truck'
                              ? trainInput.truckThermoWall
                              : u.unitId === 'trailer'
                                ? trainInput.trailerThermoWall
                                : undefined
                            : undefined
                        }
                      />
                      <div className="small num muted">{u.axleText}</div>
                    </div>
                  ))}
                </div>

                <div className="small num" style={{ marginTop: 4 }}>
                  Tågbruttovikt <strong>{kgs(s.trainGross_kg)}</strong>
                  {s.trainGrossLimit_kg !== null ? ` / max ${kgs(s.trainGrossLimit_kg)}` : ''}
                  {s.couplingLabel ? ` · ${s.couplingLabel}` : ''} · Drivaxel {pct(s.driveShare)} · Totalt{' '}
                  {s.totalLdm.toFixed(1).replace('.', ',')} ldm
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

                <button type="button" className="btn primary" onClick={() => onApplyPlan(p)}>
                  Använd på hela ekipaget
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
