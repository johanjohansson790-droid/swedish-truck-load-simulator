import { useEffect, useState, type ReactNode } from 'react';
import { MISSIONS, SCORE, type Mission, type MissionRecord, type MissionState, type Score } from '../../game/missions';
import { FEE, SCALE_RESOLUTION_KG, type Weighing } from '../../game/weighing';
import { ROAD } from '../../physics/road';
import type { Check } from '../../regulations/evaluate';

const kgf = (kg: number) => `${Math.round(kg).toLocaleString('sv-SE')} kg`;
const kr = (x: number) => `${Math.round(x).toLocaleString('sv-SE')} kr`;
const pctf = (x: number) => `${(x * 100).toLocaleString('sv-SE', { maximumFractionDigits: x < 0.1 ? 1 : 0 })} %`;

/** Risk för överlast vid vägning som färgklass */
export const riskClass = (r: number | null) => (r === null ? 'indeterminate' : r < 0.02 ? 'ok' : r < 0.15 ? 'near' : 'over');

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
        <div className="start-progress" aria-label={`Stjärnor ${total} av ${MISSIONS.length * 3}`}>
          <span style={{ width: `${(total / (MISSIONS.length * 3)) * 100}%` }} />
        </div>
        <div className="small muted">
          Stjärnor: {total} av {MISSIONS.length * 3}. Fysik och viktregler är desamma som i planeringsverktyget – spelet gör dem aldrig
          snällare. Ett godkänt uppdrag ersätter inte vägning.
        </div>
      </div>
      <div className="menu-grid">
        {MISSIONS.map((m, i) => {
          const r = records[m.id];
          return (
            <button key={m.id} className={`mcard ${r && r.stars > 0 ? 'done' : ''}`} onClick={() => onStart(m.id)}>
              <div className="mc-top">
                <span className="mc-num">Uppdrag {i + 1}</span>
                <span className={`diff d-${m.difficulty === 'Lätt' ? 'easy' : m.difficulty === 'Medel' ? 'mid' : 'hard'}`}>{m.difficulty}</span>
              </div>
              <div className="mc-title">{m.title}</div>
              <p className="mc-brief">{m.summary ?? m.briefing}</p>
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
export function MissionHud({ mission, index, state, seconds, moves, hints, risk, coach, busy = false, onFinish, onRestart }: {
  mission: Mission;
  index: number;
  state: MissionState;
  seconds: number;
  moves: number;
  hints: number;
  /** Sannolikhet för överlast vid kontrollvägningen (null = okänd) */
  risk: number | null;
  /** Instruktörens nästa steg */
  coach?: string | null;
  /** Bilen är på väg till vågen / uppdraget är inlämnat */
  busy?: boolean;
  onFinish: () => void;
  onRestart: () => void;
}) {
  return (
    <div className="mhud">
      <div className="mhud-head">
        <span className="mc-num">Uppdrag {index + 1}</span>
        <span className={`diff d-${mission.difficulty === 'Lätt' ? 'easy' : mission.difficulty === 'Medel' ? 'mid' : 'hard'}`}>{mission.difficulty}</span>
      </div>
      {mission.road && mission.road !== 'dry' && <div className="chip road-chip">Väglag: {ROAD[mission.road].label.toLowerCase()} (μ ≈ {ROAD[mission.road].mu.toLocaleString('sv-SE')}, uppskattat)</div>}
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
      {coach && !busy && (
        <div className="coach small" role="status" aria-live="polite">
          <span className="coach-label">Instruktör</span>
          {coach}
        </div>
      )}
      <div className="mhud-stats num">
        <span title="Tid">⏱ {fmtTime(seconds)}</span>
        <span title="Drag">↔ {moves} drag</span>
        {hints > 0 && <span title="Hjälp">★ {hints}</span>}
      </div>
      {state.objectives.some((o) => o.id === 'legal' && o.done) && (
        <div className={`risk chip ${riskClass(risk)}`} title="Sannolikheten att kontrollvägningen visar överlast, givet osäkerheten i fordonsdata (tomvikt per axel, boggins fördelning) och godset">
          Risk vid vägning: {risk === null ? '–' : pctf(risk)}
        </div>
      )}
      <button className={`btn go ${state.passed && !busy ? 'ready' : ''}`} onClick={onFinish} disabled={busy}>
        {busy ? 'Kontrollvägning…' : (
          <>
            Kör iväg <kbd>Enter</kbd>
          </>
        )}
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

export function ResultDialog({ mission, score, record, seconds, moves, margin, weighing, hasNext, onNext, onRetry, onMenu }: {
  mission: Mission;
  score: Score;
  weighing: Weighing | null;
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
  const failed = !!weighing && weighing.over.length > 0;
  // Poängen räknas upp
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const f = Math.min(1, (now - start) / 900);
      setShown(Math.round(score.total * (1 - (1 - f) ** 3)));
      if (f < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [score.total]);
  return (
    <div className="result">
      <div className="result-stars">
        <Stars n={score.stars} />
      </div>
      {failed ? <div className="result-total bad">Underkänd vid vägningen</div> : <div className="result-total num">{shown} p</div>}
      {newBest && <div className="chip ok">Nytt rekord</div>}
      {weighing && <WeighingReport weighing={weighing} />}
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
        {!failed && hasNext && (
          <button className="btn primary" onClick={onNext}>
            Nästa uppdrag ▶
          </button>
        )}
        <button className={`btn ${failed || !hasNext ? 'primary' : ''}`} onClick={onRetry}>
          ↺ Försök igen
        </button>
        {failed && hasNext && (
          <button className="btn" onClick={onNext}>
            Nästa uppdrag ▶
          </button>
        )}
        <button className="btn" onClick={onMenu}>
          Uppdragslista
        </button>
      </div>
    </div>
  );
}

/** Styrande (lägsta kända) gräns ur juridisk och teknisk kontroll. */
function governingLimit(checks: Check[], ...ids: string[]): number | null {
  const ls = checks.filter((c) => ids.includes(c.id) && c.limit !== null).map((c) => c.limit!);
  return ls.length ? Math.min(...ls) : null;
}

/** Kontrollvägningens utfall: vägt mot beräknat, överskridna gränser och överlastavgift. */
export function WeighingReport({ weighing: w }: { weighing: Weighing }) {
  const checks = w.evaluation.checks;
  const grossLimit = governingLimit(checks, ...checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')).map((c) => c.id));
  const rows = [
    ...w.axles.map((a) => ({
      key: a.id,
      label: `${a.id}${a.lifted ? ' (lyft)' : ''}`,
      calc: a.calculated,
      kg: a.lifted ? null : a.kg,
      limit: a.lifted ? null : governingLimit(checks, `legal.axle.${a.id}`, `tech.axle.${a.id}`),
    })),
    ...w.groups.map((g) => ({
      key: g.id,
      label: g.label.startsWith('Släp ') ? g.label : `Boggi ${g.label}`,
      calc: g.calculated,
      kg: g.kg,
      limit: governingLimit(checks, `legal.group.${g.id}`, `tech.group.${g.id}`),
    })),
    { key: 'gross', label: 'Brutto', calc: w.gross.calculated, kg: w.gross.kg, limit: grossLimit },
  ];
  const ok = w.over.length === 0;
  return (
    <div className="weigh">
      <div className={`weigh-verdict ${ok ? 'ok' : 'over'}`}>{ok ? '✔ Vågen godkänner lasten' : '✖ Överlast vid kontrollvägningen'}</div>
      <table className="checks weigh-table">
        <thead>
          <tr>
            <td />
            <td className="r">Beräknat</td>
            <td className="r">Vägt</td>
            <td className="r">Skillnad</td>
            <td className="r">Gräns</td>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const over = r.kg !== null && r.limit !== null && r.kg > r.limit;
            return (
              <tr key={r.key} className={over ? 'over' : ''}>
                <td>{r.label}</td>
                <td className="r num">{kgf(r.calc)}</td>
                <td className="r num">
                  <strong>{r.kg === null ? '–' : kgf(r.kg)}</strong>
                </td>
                <td className="r num">{r.kg === null ? '' : `${r.kg - r.calc >= 0 ? '+' : '−'}${Math.abs(Math.round(r.kg - r.calc)).toLocaleString('sv-SE')}`}</td>
                <td className="r num">{r.limit === null ? 'okänd' : kgf(r.limit)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!ok && (
        <div className="weigh-fee">
          <div>
            Överskridet:{' '}
            {w.over
              .filter((c, i, all) => all.findIndex((d) => Math.round(d.value.nominal) === Math.round(c.value.nominal) && d.limit === c.limit) === i)
              .map((c) => `${c.label.split(' (')[0]} ${kgf(c.value.nominal)} / ${kgf(c.limit!)} (+${kgf(c.value.nominal - c.limit!)})`)
              .join('; ')}
            .
          </div>
          <div className="fee-total">
            Överlastavgift: <strong>{kr(w.fee.total)}</strong>
          </div>
          {w.fee.total === 0 ? (
            <div className="small muted">
              Överlasten ligger inom lagens avdrag (1 000 kg per axel, 2 000 kg för boggi; vid bruttovikt 500 kg per axel), så ingen avgift tas ut. Färden är
              ändå inte tillåten: polisen kan förbjuda fortsatt färd och böter kan bli aktuellt.
            </div>
          ) : (
            <div className="small muted">
              {(w.fee.basis === 'gross' ? w.fee.grossLines : w.fee.axleLines)
                .filter((l) => l.chargeableKg > 0)
                .map((l) => `${l.label}: ${kgf(l.overKg)} → ${kgf(l.roundedKg)} − ${kgf(l.deductionKg)} = ${kgf(l.chargeableKg)} avgiftspliktigt (${kr(l.fee)})`)
                .join('; ')}
              . Grundbelopp {kr(FEE.base)}. Böter kan tillkomma.
            </div>
          )}
          <div className="small muted">Källa: {FEE.source}.</div>
        </div>
      )}
      <div className="small muted">
        Vägningen är ett stickprov inom fordonsdatans osäkerhet (tomvikt per axel, boggins fördelning, godsets vikt och läge) – samma modell som
        osäkerhetsbanden. Vågens upplösning antas vara {SCALE_RESOLUTION_KG} kg. Simulatorn ersätter inte riktig vägning.
      </div>
    </div>
  );
}

const KEYS: [string, string][] = [
  ['Pekskärm (iPad / platta)', 'Dra pall med fingret, dubbeltryck för att rotera, nyp/dra för kamera. I provkörningen visas skärmpedaler för gas, broms, VEB+, växel och styrning.'],
  ['Vänster musknapp på pall', 'Pallyften hämtar pallen – släpp i skåpet eller på kajen. Vägen in måste vara fri (lasta framifrån och bakåt).'],
  ['Dubbelklick på pall', 'Rotera 90°'],
  ['Vänster musknapp i tomrum', 'Rotera kameran'],
  ['Höger musknapp', 'Panorera'],
  ['Mushjul', 'Zooma'],
  ['1 2 3 4', 'Kamera vid kaj: översikt, från kajen, sida, ovanifrån (anpassas automatiskt efter fordonslängd)'],
  ['0 / Home', 'Centrera och anpassa kameran (vid kaj, i Provkörning och i Truckläge; dubbelklick i körvy centrerar också)'],
  ['Q / E', 'Rotera kameran 15°'],
  ['+ / −', 'Zooma'],
  ['Dra / mushjul i kör- & truckläge', 'Fri kamerarotation (även huvudvridning i Hyttvy & Sidoruta) samt zoom – kan konfigureras under Kamerainställningar'],
  ['Piltangenter', 'Finjustera vald pall 1 cm (Skift: 10 cm)'],
  ['R', 'Rotera vald pall'],
  ['Delete', 'Lossa vald pall till kajen'],
  ['B / F', 'Pall på kajen: bästa plats / längst fram'],
  ['Tab', 'Välj nästa pall på kajen'],
  ['Enter', 'Kör iväg till vågen (lämna in uppdraget). Under vägningen: hoppa till resultatet'],
  ['Ctrl+Z / Ctrl+Y', 'Ångra / gör om'],
  ['D', 'Visa/dölj detaljpanelen (flikar: Status, Axlar, Säkring, Dynamik, Lossning, Gods, Regler)'],
  ['L', 'Visa lastsäkring i 3D (grön ✔ = förstängd, gul = friktion, röd ! = kräver säkring, blå = surrad; blå = överfall, orange = grimma, grön = diagonalsurrning)'],
  ['K', 'Provsväng 0,5 g – osäkrat gods glider i sidled'],
  ['N', 'Tid på dygnet: dag, kväll, natt'],
  ['T', 'Bakgavellyft (vid kaj): infälld → kajhöjd → marknivå'],
  ['Y', 'Truckläge vid kajen (körbar 3D-motviktstruck / el-pallyft): W/S kör, A/D bakhjulsstyrning, R/F gaffelhöjd, Mellanslag lyft/ställ ned, Tab byt truck, C kamera, Esc/Y avsluta'],
  ['Ctrl+P', 'Öppna utskrivbart grafiskt A4-lastblad (SVG-ritning, LDM, axeltryck, lastsäkring, ekipage)'],
  ['P', 'Provkör på gården (12 körprov): W/S gas/broms (Skift/Mellanslag = 100 %), A/D hastighetsadaptiv styrning (K back-ratthållning), N musratt (högerklick centrerar), USB-ratt/Gamepad plug-and-play, B 3-stegs VEB+ (0–3 / håll för max), F farthållare + utförsfarthållare (+/− ±5 km/h), U dollyspärr (< 15 km/h på fullsläp), J 3D-spårlinjer, V dubbla backspeglar, H släpsträckbroms, Q/Z/M I-Shift & R1/R2 backväxlar, E ESC/RSP, G diffspärr, X genomsikt, L stödaxel, C körkamera (inkl. Sidoruta back), R back/omstart, Esc avsluta'],
  ['V', 'Byt väglag: torrt, vått, snö, is (påverkar grepp, stoppsträcka, kurvgräns och vädret)'],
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
        Grönt golv när du drar en pall: där kan pallens mitt stå utan att någon känd gräns överskrids. Blå korridor: pallyftens väg in genom
        bakdörrarna – röd om något står i vägen. Den orange kulan är lastens tyngdpunkt. Siffrorna vid hjulen är beräknade axeltryck mot styrande
        gräns; vågen visar sedan verkligheten, som kan avvika inom fordonsdatans osäkerhet. Fjädringen är illustrativ: bakaxlarnas luftfjädring
        nivåreglerar efter en kort dykning, framaxeln sjunker med lasten.
      </p>
    </div>
  );
}
