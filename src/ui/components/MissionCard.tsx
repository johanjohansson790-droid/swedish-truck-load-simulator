import type { Analysis } from '../../analysis';
import type { Check, CheckStatus } from '../../regulations/evaluate';
import type { Remedy } from '../../remedy';
import type { TrainUnloadPlan } from '../../trainUnloading';
import type { UnloadPlan } from '../../unloading';
import { kgs } from './format';
import { overallStatus, tightest } from './limits';
import { RemedyBox } from './RemedyBox';

const VERDICT: Record<CheckStatus, { icon: string; text: string }> = {
  ok: { icon: '✔', text: 'Lagligt lastad' },
  near: { icon: '!', text: 'Nära gräns' },
  over: { icon: '✖', text: 'Överlast' },
  indeterminate: { icon: '?', text: 'Kan inte fastställas' },
};

const short = (c: Check) => c.label.split(' (')[0]!.replace('Tekniskt ', 'Tekn. ').replace('Bruttovikt för motorfordon med 3 axlar', 'Bruttovikt');

/** Uppdragskort: ett tydligt besked, varför, marginal till närmaste gräns och åtgärd med ett tryck. */
export function MissionCard({ analysis, remedy, unload, trainUnload = null, risk, onApplyShift }: {
  analysis: Analysis;
  /** Sannolikhet för överlast vid vägning (osäkerhet i fordonsdata), null = okänd */
  risk?: number | null;
  remedy: Remedy | null;
  unload: UnloadPlan | null;
  trainUnload?: TrainUnloadPlan | null;
  onApplyShift: (shift: number, text: string) => void;
}) {
  const ev = analysis.evaluation;
  const { status, techOver } = overallStatus(ev);
  const v = VERDICT[status];
  const tight = tightest(ev);
  const known = (ev?.checks ?? []).filter((c) => c.category !== 'advisory' && !c.isMinimum && (c.category === 'legal' || c.limit !== null));
  const over = known.filter((c) => c.status === 'over');
  // Samma värde mot samma gräns (t.ex. boggin juridiskt och tekniskt) visas en gång – den juridiska först.
  const dedupe = (cs: Check[]) =>
    cs.filter((c, i) => cs.findIndex((d) => Math.round(d.value.nominal) === Math.round(c.value.nominal) && d.limit === c.limit) === i);
  const reasons: Check[] = dedupe(over.length ? over : known.filter((c) => c.status === status)).slice(0, 4);
  const unknownTech = (ev?.checks ?? []).filter((c) => c.category === 'technical' && c.limit === null).map((c) => c.id.replace('tech.axle.', ''));
  const margin = tight ? tight.margin : 0;
  const meter = Math.max(0, Math.min(1, margin / 0.15));

  return (
    <div className={`mission st-${status}`}>
      <div className="mission-head">
        <span className="mission-icon" aria-hidden>
          {v.icon}
        </span>
        <div>
          <div className="mission-title">{techOver ? 'Teknisk överlast' : v.text}</div>
          <div className="small muted">
            {analysis.gross.nominal ? `${(analysis.gross.nominal / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 2 })} t brutto` : ''}
            {ev ? ` · ${ev.legalRulesVerified ? 'regler verifierade' : 'regler ej verifierade'}` : ''}
          </div>
        </div>
      </div>

      {status !== 'ok' && reasons.length > 0 && (
        <ul className="mission-why">
          {reasons.map((c) => (
            <li key={c.id}>
              <span>{short(c)}</span>
              <span className="num">
                {kgs(c.value.nominal)}
                {c.limit !== null ? ` / ${kgs(c.limit)}` : ''}
                {c.status === 'over' && c.limit !== null ? <strong> (+{kgs(c.value.nominal - c.limit)})</strong> : null}
              </span>
              {c.status === 'indeterminate' && c.message && <em className="small">{c.message}</em>}
            </li>
          ))}
        </ul>
      )}

      {tight && (
        <div className="meter-wrap">
          <div className="meter-label small">
            <span>Marginal till närmaste gräns</span>
            <span className="num">
              {tight.kg >= 0 ? `${(margin * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} % · ${kgs(tight.kg)}` : `överskriden ${kgs(-tight.kg)}`}
            </span>
          </div>
          <div className="meter" aria-hidden>
            <span style={{ width: `${meter * 100}%` }} className={`m-${status}`} />
          </div>
          <div className="small muted">{short(tight.check)}</div>
        </div>
      )}

      {risk !== undefined && risk !== null && status !== 'over' && (
        <div className={`small risk-line r-${risk < 0.02 ? 'ok' : risk < 0.15 ? 'near' : 'over'}`}>
          Risk för överlast vid vägning: <strong>{(risk * 100).toLocaleString('sv-SE', { maximumFractionDigits: risk < 0.1 ? 1 : 0 })} %</strong>
          <span className="muted"> – osäkerhet i fordonsdata och godsvikter</span>
        </div>
      )}

      <RemedyBox remedy={remedy} onApply={onApplyShift} />

      {trainUnload && trainUnload.problems.some((p) => p.label !== 'Avgång') ? (
        <div className="notice err small" style={{ marginTop: 8 }}>
          Under lossningen (hela ekipaget):{' '}
          {trainUnload.problems
            .filter((p) => p.label !== 'Avgång')
            .slice(0, 3)
            .map((p) => `${p.label.toLowerCase()} ${p.category === 'coupling' ? 'kopplingsfel' : p.category === 'technical' ? 'teknisk överlast' : p.status === 'over' ? 'överlast' : 'kan inte fastställas'} (${p.checks.join(', ')})`)
            .join('; ')}
        </div>
      ) : unload && unload.problems.some((p) => p.label !== 'Avgång') ? (
        <div className="notice err small" style={{ marginTop: 8 }}>
          Under lossningen:{' '}
          {unload.problems
            .filter((p) => p.label !== 'Avgång')
            .map((p) => `${p.label.toLowerCase()} ${p.category === 'technical' ? 'teknisk överlast' : p.status === 'over' ? 'överlast' : 'kan inte fastställas'} (${p.checks.join(', ')})`)
            .join('; ')}
        </div>
      ) : null}
      {!analysis.ok && (
        <div className="notice err small" style={{ marginTop: 8 }}>
          {analysis.issues
            .filter((i) => i.severity === 'error')
            .map((i) => i.message)
            .join(' ')}
        </div>
      )}
      {analysis.placement.length > 0 && <div className="notice err small" style={{ marginTop: 8 }}>{analysis.placement.map((p) => p.message).join(' ')}</div>}
      {unknownTech.length > 0 && (
        <div className="small muted" style={{ marginTop: 8 }}>
          Tekniskt tillåtet axeltryck saknas för {unknownTech.join(', ')} – ingår inte i bedömningen.
        </div>
      )}
    </div>
  );
}
