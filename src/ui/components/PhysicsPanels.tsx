import type { Analysis } from '../../analysis';
import type { Rollover } from '../../physics/stability';
import { SECURING_REQ, type Dir, type SecuringResult } from '../../physics/securing';
import { G } from '../../physics/units';
import { kgs } from './format';
import { Icon } from './Icon';

const DIR_NAME: Record<Dir, string> = { forward: 'Framåt', backward: 'Bakåt', left: 'Vänster', right: 'Höger' };
const DIR_REQ: Record<Dir, number> = { forward: SECURING_REQ.forward, backward: SECURING_REQ.backward, left: SECURING_REQ.sideways, right: SECURING_REQ.sideways };
const nf = (x: number, d = 2) => x.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Lastsäkring (förenklad): blockering, friktion och tippning per riktning, med provbromsning. */
export function SecuringPanel({ result, mu, onMu, show3d, onShow3d, onBrakeTest, busy }: {
  result: SecuringResult;
  mu: number;
  onMu: (mu: number) => void;
  show3d: boolean;
  onShow3d: (v: boolean) => void;
  onBrakeTest: () => void;
  busy: boolean;
}) {
  const total = result.items.length;
  const dirs: Dir[] = ['forward', 'backward', 'left', 'right'];
  const worst = result.items.filter((r) => dirs.some((d) => r.status[d] === 'needs') || dirs.some((d) => r.tips[d]));
  return (
    <div className="phys">
      <div className="phys-lead small">
        Krav: lastsäkringen ska klara <strong>0,8 × lastens vikt framåt</strong> och <strong>0,5 bakåt och åt sidorna</strong> ({SECURING_REQ.source}).
      </div>
      <label className="field">
        <span>Friktionstal pall–golv (antagande)</span>
        <div className="row">
          <select value={mu} onChange={(e) => onMu(Number(e.target.value))} aria-label="Friktionstal">
            <option value={0.2}>0,20 – vått/halt golv</option>
            <option value={0.3}>0,30 – utan halkskydd</option>
            <option value={0.45}>0,45</option>
            <option value={0.6}>0,60 – med halkskyddsmatta</option>
          </select>
        </div>
      </label>
      {total === 0 ? (
        <div className="small muted">Inget lastat.</div>
      ) : (
        <>
          <table className="checks phys-table">
            <thead>
              <tr>
                <td>Riktning</td>
                <td className="r">Krav</td>
                <td className="r">Blockerade</td>
                <td className="r">Friktion räcker</td>
                <td className="r">Kräver säkring</td>
              </tr>
            </thead>
            <tbody>
              {dirs.map((d) => {
                const blocked = result.items.filter((r) => r.status[d] === 'blocked').length;
                const fric = result.items.filter((r) => r.status[d] === 'friction').length;
                const needs = result.needs[d];
                return (
                  <tr key={d} className={needs ? 'over' : ''}>
                    <td>{DIR_NAME[d]}</td>
                    <td className="r num">{nf(DIR_REQ[d], 1)} g</td>
                    <td className="r num">{blocked}</td>
                    <td className="r num">{fric}</td>
                    <td className="r num">
                      <strong>{needs}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {worst.length > 0 ? (
            <div className="notice small">
              <strong>{worst.length} av {total} kollin</strong> behöver spännband, spärrbalk eller fyllnad i minst en riktning
              {result.tipping ? `, varav ${result.tipping} med tipprisk (hög tyngdpunkt)` : ''}. Exempel:{' '}
              {worst
                .slice(0, 4)
                .map((r) => `${r.name} (${dirs.filter((d) => r.status[d] === 'needs' || r.tips[d]).map((d) => DIR_NAME[d].toLowerCase()).join(', ')})`)
                .join('; ')}
              .
            </div>
          ) : (
            <div className="notice info small">Alla kollin är blockerade eller hålls av friktionen i alla riktningar.</div>
          )}
          <div className="row">
            <button className="btn" onClick={onBrakeTest} disabled={busy}>
              <Icon name="brake" /> Provbromsa 0,8 g
            </button>
            <label className="check">
              <input type="checkbox" checked={show3d} onChange={(e) => onShow3d(e.target.checked)} /> Visa i 3D <kbd>L</kbd>
            </label>
          </div>
        </>
      )}
      <div className="small muted">
        Blockering räknas när pallen står mot väggen eller mot en annan blockerad pall med högst 3 cm glipa. Väggarnas och
        bakdörrarnas hållfasthet beror på karossens certifiering, som inte är känd. Antalet spännband dimensioneras inte.
        Provbromsningen är en illustration: osäkrade pallar glider fram till närmaste stöd.
      </div>
    </div>
  );
}

/** Fordonsdynamik: tyngdpunkt, tippgräns i kurva och axeltryck vid inbromsning. */
export function DynamicsPanel({ analysis, rollover, braking }: { analysis: Analysis; rollover: Rollover | null; braking: { decel: number; analysis: Analysis }[] }) {
  const g = (a: number | null) => (a === null ? '–' : `${nf(a, 1)} m/s² (${nf(a / G, 2)} g)`);
  return (
    <div className="phys">
      <div className="kpis">
        <div className="kpi">
          <div className="l">Tyngdpunktens höjd</div>
          <div className="v num">{rollover?.cogHeight != null ? `${nf(rollover.cogHeight, 2)} m` : '–'}</div>
        </div>
        <div className="kpi">
          <div className="l">Lastens tyngdpunkt</div>
          <div className="v num">{analysis.cargoCog ? `${nf(analysis.cargoCog.z / 1000, 2)} m` : '–'}</div>
        </div>
      </div>
      <h3>Tippgräns i kurva (stel kropp)</h3>
      <table className="checks phys-table">
        <tbody>
          <tr>
            <td>Vänsterkurva</td>
            <td className="r num">{g(rollover?.leftTurn ?? null)}</td>
            <td className="r small muted">{rollover?.leftAxle ? `${rollover.leftAxle} lyfter först` : ''}</td>
          </tr>
          <tr>
            <td>Högerkurva</td>
            <td className="r num">{g(rollover?.rightTurn ?? null)}</td>
            <td className="r small muted">{rollover?.rightAxle ? `${rollover.rightAxle} lyfter först` : ''}</td>
          </tr>
        </tbody>
      </table>
      <div className="small muted">
        Sidoacceleration då första hjulsidan avlastas helt, ur fysikmotorns hjullaster. Fjädring, däck och ramens vridning gör den
        verkliga tippgränsen <strong>lägre</strong> – värdet är en övre gräns. Tomviktens tyngdpunktshöjd är uppskattad.
      </div>
      <h3>Axeltryck vid inbromsning</h3>
      <table className="checks phys-table">
        <thead>
          <tr>
            <td>Retardation</td>
            {analysis.axles
              .filter((a) => !a.lifted)
              .map((a) => (
                <td key={a.id} className="r">
                  {a.id}
                </td>
              ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Stillastående</td>
            {analysis.axles
              .filter((a) => !a.lifted)
              .map((a) => (
                <td key={a.id} className="r num">
                  {kgs(a.load)}
                </td>
              ))}
          </tr>
          {braking.map((b) => (
            <tr key={b.decel}>
              <td className="num">
                {nf(b.decel, 1)} m/s² ({nf(b.decel / G, 1)} g)
              </td>
              {b.analysis.axles
                .filter((a) => !a.lifted)
                .map((a) => {
                  const d = a.load - (analysis.axles.find((x) => x.id === a.id)?.load ?? 0);
                  return (
                    <td key={a.id} className="r num">
                      {kgs(a.load)}
                      <div className="small muted">{`${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d)).toLocaleString('sv-SE')}`}</div>
                    </td>
                  );
                })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">Lastöverföring framåt (kvasistatiskt). Lagens axeltrycksgränser gäller stillastående last.</div>
    </div>
  );
}
