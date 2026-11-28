import type { ReactNode } from 'react';
import { MISSIONS, SCORE, type Mission, type MissionRecord, type MissionState, type Score } from '../../game/missions';

export const fmtTime = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};
const Stars = ({ n }: { n: number }) => (
  <span className="stars" aria-label={`${n} av 3 stjärnor`}>
    {[0, 1, 2].map((k) => (
      <span key={k} className={k < n ? 'on' : ''}>
        ★
      </span>
    ))}
  </span>
);

/** Modal ruta ovanpå 3D-scenen. Esc stänger (hanteras i App). */
export function Overlay({ title, onClose, wide, children }: { title: string; onClose?: () => void; wide?: boolean; children: ReactNode }) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title} onPointerDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`dialog ${wide ? 'wide' : ''}`}>
        <div className="dialog-head">
          <h2>{title}</h2>
          {onClose && (
            <button className="btn ghost" onClick={onClose} aria-label="Stäng" title="Stäng (Esc)">
              ✕
            </button>
          )}
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

/** Startskärm: uppdrag och fritt läge. */
export function MissionSelect({ records, onStart, onFree }: { records: Record<string, MissionRecord>; onStart: (id: string) => void; onFree: () => void }) {
  const total = Object.values(records).reduce((a, r) => a + r.stars, 0);
  return (
    <div className="start">
      <div className="start-hero">
        <div className="start-title">Lastsimulator</div>
        <div className="start-sub">Lasta rätt – innan vågen säger ifrån.</div>
        <div className="small muted">
          Stjärnor: {total} av {MISSIONS.length * 3}. Fysik och viktregler är desamma som i planeringsverktyget – spelet gör dem aldrig
          snällare. Ett godkänt uppdrag ersätter inte vägning.
        </div>
      </div>
      <div className="menu-grid">
        {MISSIONS.map((m, i) => {
          const r = records[m.id];
          return (
            <button key={m.id} className="mcard" onClick={() => onStart(m.id)}>
              <div className="mc-top">
                <span className="mc-num">Uppdrag {i + 1}</span>
                <span className={`diff d-${m.difficulty === 'Lätt' ? 'easy' : m.difficulty === 'Medel' ? 'mid' : 'hard'}`}>{m.difficulty}</span>
              </div>
              <div className="mc-title">{m.title}</div>
              <p className="mc-brief">{m.briefing}</p>
              <div className="mc-foot">
                <Stars n={r?.stars ?? 0} />
                <span className="small muted num">{r ? `Bäst ${r.best} p` : 'Ej spelat'}</span>
              </div>
            </button>
          );
        })}
        <button className="mcard free" onClick={onFree}>
          <div className="mc-top">
            <span className="mc-num">Verktyg</span>
          </div>
          <div className="mc-title">Fritt läge</div>
          <p className="mc-brief">Planera egna laster med alla verktyg: valfria pallar och vikter, optimering, vägning och kalibrering, egna fordon.</p>
        </button>
      </div>
    </div>
  );
}

/** Uppdragsrutan till vänster: mål, tid, drag och "Kör iväg". */
export function MissionHud({ mission, index, state, seconds, moves, hints, onFinish, onRestart }: {
  mission: Mission;
  index: number;
  state: MissionState;
  seconds: number;
  moves: number;
  hints: number;
  onFinish: () => void;
  onRestart: () => void;
}) {
  return (
    <div className="mhud">
      <div className="mhud-head">
        <span className="mc-num">Uppdrag {index + 1}</span>
        <span className={`diff d-${mission.difficulty === 'Lätt' ? 'easy' : mission.difficulty === 'Medel' ? 'mid' : 'hard'}`}>{mission.difficulty}</span>
      </div>
      <div className="mhud-title">{mission.title}</div>
      <p className="small mhud-brief">{mission.briefing}</p>
      <ul className="objectives">
        {state.objectives.map((o) => (
          <li key={o.id} className={o.done ? 'done' : ''}>
            <span className="tick" aria-hidden>
              {o.done ? '✔' : '○'}
            </span>
            <span>
              {o.text}
              {!o.done && o.detail && <em>{o.detail}</em>}
            </span>
          </li>
        ))}
      </ul>
      <div className="mhud-stats num">
        <span title="Tid">⏱ {fmtTime(seconds)}</span>
        <span title="Drag">↔ {moves} drag</span>
        {hints > 0 && <span title="Hjälp">★ {hints}</span>}
      </div>
      <button className={`btn go ${state.passed ? 'ready' : ''}`} onClick={onFinish}>
        Kör iväg <kbd>Enter</kbd>
      </button>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="small muted mhud-tip">💡 {mission.tip}</span>
      </div>
      <button className="btn ghost small" onClick={onRestart}>
        ↺ Börja om
      </button>
    </div>
  );
}

export function ResultDialog({ mission, score, record, seconds, moves, margin, hasNext, onNext, onRetry, onMenu }: {
  mission: Mission;
  score: Score;
  record: MissionRecord | undefined;
  seconds: number;
  moves: number;
  margin: number | null;
  hasNext: boolean;
  onNext: () => void;
  onRetry: () => void;
  onMenu: () => void;
}) {
  const newBest = record !== undefined && record.best === score.total && score.total > 0;
  return (
    <div className="result">
      <div className="result-stars">
        <Stars n={score.stars} />
      </div>
      <div className="result-total num">{score.total} p</div>
      {newBest && <div className="chip ok">Nytt rekord</div>}
      <table className="checks result-table">
        <tbody>
          {score.parts.map((p) => (
            <tr key={p.label}>
              <td>{p.label}</td>
              <td className="r num">{p.points > 0 ? `+${p.points}` : p.points}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">
        {mission.title} · {fmtTime(seconds)} (ref. {fmtTime(mission.parSeconds)}) · {moves} drag (ref. {mission.parMoves})
        {margin !== null ? ` · minsta marginal ${(margin * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %` : ''}
      </div>
      <div className="small muted">
        Poäng: {SCORE.base} för klarat, {SCORE.perMarginPct} per procentenhet marginal (högst {SCORE.marginMax}), tid högst {SCORE.timeMax}. Två
        stjärnor från {SCORE.twoStars} p, tre från {SCORE.threeStars} p.
      </div>
      <div className="row result-actions">
        {hasNext && (
          <button className="btn primary" onClick={onNext} autoFocus>
            Nästa uppdrag ▶
          </button>
        )}
        <button className="btn" onClick={onRetry}>
          ↺ Försök igen
        </button>
        <button className="btn" onClick={onMenu}>
          Uppdragslista
        </button>
      </div>
    </div>
  );
}

const KEYS: [string, string][] = [
  ['Vänster musknapp på pall', 'Lyft och flytta – släpp på flaket eller på kajen'],
  ['Dubbelklick på pall', 'Rotera 90°'],
  ['Vänster musknapp i tomrum', 'Rotera kameran'],
  ['Höger musknapp', 'Panorera'],
  ['Mushjul', 'Zooma'],
  ['1 2 3 4', 'Kamera: snett, sida, bakifrån, ovanifrån'],
  ['Q / E', 'Rotera kameran 15°'],
  ['+ / −', 'Zooma'],
  ['Piltangenter', 'Finjustera vald pall 1 cm (Skift: 10 cm)'],
  ['R', 'Rotera vald pall'],
  ['Delete', 'Lossa vald pall till kajen'],
  ['B / F', 'Pall på kajen: bästa plats / längst fram'],
  ['Tab', 'Välj nästa pall på kajen'],
  ['Enter', 'Kör iväg (lämna in uppdraget)'],
  ['Ctrl+Z / Ctrl+Y', 'Ångra / gör om'],
  ['D', 'Visa/dölj detaljpanelen'],
  ['F11', 'Helskärm'],
  ['Esc', 'Avmarkera / meny'],
];

export function ControlsHelp() {
  return (
    <div className="panel">
      <h2>Kontroller</h2>
      <table className="checks keys">
        <tbody>
          {KEYS.map(([k, v]) => (
            <tr key={k}>
              <td>
                <kbd>{k}</kbd>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">
        Grönt golv när du drar en pall: där kan pallens mitt stå utan att någon känd gräns överskrids. Den orange kulan är lastens tyngdpunkt.
        Siffrorna vid hjulen är axeltrycken mot styrande gräns. Flakets sviktning är överdriven för att synas – den är inte beräknad.
      </p>
    </div>
  );
}
