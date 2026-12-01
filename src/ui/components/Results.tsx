import type { Analysis } from '../../analysis';
import type { Check, CheckStatus } from '../../regulations/evaluate';
import type { RuleSource } from '../../regulations/se-data';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs, mms, pct, statusColor, statusText, tons } from './format';

function Gauge({ label, value, low, high, legal, tech, status, sub }: {
  label: string;
  value: number;
  low: number;
  high: number;
  legal: number | null;
  tech: number | null;
  status: CheckStatus;
  sub: React.ReactNode;
}) {
  const max = Math.max(value, high, legal ?? 0, tech ?? 0, 1000) * 1.12;
  const X = (v: number) => (Math.max(0, v) / max) * 100;
  const c = statusColor(status);
  return (
    <div className="gauge">
      <div className="hdr">
        <span className="name">{label}</span>
        <span className="val num" style={{ color: c }}>
          {kgs(value)}
        </span>
      </div>
      <svg viewBox="0 0 100 9" width="100%" height="26" preserveAspectRatio="none" aria-hidden>
        <rect x={0} y={1.5} width={100} height={6} rx={1.5} fill="#1e2833" />
        <rect x={0} y={1.5} width={X(value)} height={6} rx={1.5} fill={c} />
        <rect x={X(low)} y={0.5} width={Math.max(0.3, X(high) - X(low))} height={8} fill="#fff" fillOpacity={0.14} />
        {legal !== null && <line x1={X(legal)} x2={X(legal)} y1={0} y2={9} stroke="#e6edf3" strokeWidth={0.6} vectorEffect="non-scaling-stroke" />}
        {tech !== null && <line x1={X(tech)} x2={X(tech)} y1={0} y2={9} stroke="#58a6ff" strokeWidth={0.6} strokeDasharray="1 1" />}
      </svg>
      <div className="sub num">{sub}</div>
    </div>
  );
}

export function StatusBanner({ analysis }: { analysis: Analysis }) {
  if (!analysis.evaluation) {
    return (
      <div className="status-banner st-over">
        <span className="dot" />
        <span>Beräkningen kunde inte genomföras: {analysis.issues.map((i) => i.message).join(' ')}</span>
      </div>
    );
  }
  const e = analysis.evaluation;
  const text: Record<CheckStatus, string> = {
    ok: 'Juridiskt: inom tillåtna vikter',
    near: 'Juridiskt: nära gräns – kan överskridas inom osäkerheten',
    over: 'Juridiskt: ÖVERLAST',
    indeterminate: 'Juridiskt: lagligheten kan inte fastställas',
  };
  const ttext: Record<CheckStatus, string> = {
    ok: 'Tekniskt: inom fordonets gränser',
    near: 'Tekniskt: nära fordonets gränser',
    over: 'Tekniskt: fordonets gränser överskrids',
    indeterminate: 'Tekniskt: kan inte fastställas (uppgifter saknas)',
  };
  const why = (cat: 'legal' | 'technical', st: CheckStatus) =>
    st === 'ok' ? [] : e.checks.filter((c) => c.category === cat && c.status === st).slice(0, 4);
  const line = (c: Check) => {
    if (c.status === 'indeterminate') return `${c.label.split(' (')[0]}: ${c.message || 'uppgift saknas'}`;
    const m = c.margin ?? 0;
    const base = `${c.label.split(' (')[0]}: ${kgs(c.value.nominal)} av ${kgs(c.limit)}`;
    if (c.status === 'over') return `${base} – ${kgs(-m)} för mycket`;
    if (c.value.high > (c.limit ?? Infinity)) return `${base} (marginal ${kgs(m)}, men osäkerhetsbandet når ${kgs(c.value.high)})`;
    return `${base} (marginal ${kgs(m)})`;
  };
  const techWhy = why('technical', e.technical);
  const missingTech = techWhy.filter((c) => c.status === 'indeterminate' && c.id.startsWith('tech.axle.'));
  return (
    <div className="col" style={{ gap: 6 }}>
      <div className={`status-banner st-${e.legal}`}>
        <span className="dot" />
        <div>
          <div>{text[e.legal]}</div>
          {why('legal', e.legal).map((c) => (
            <div key={c.id} className="why">
              {line(c)}
            </div>
          ))}
        </div>
      </div>
      <div className={`status-banner st-${e.technical}`}>
        <span className="dot" />
        <div>
          <div>{ttext[e.technical]}</div>
          {missingTech.length > 0 ? (
            <div className="why">
              Tekniskt tillåtet axeltryck saknas för {missingTech.map((c) => c.id.slice('tech.axle.'.length)).join(', ')} – ange det under
              fliken Fordon (står i registreringsbeviset).
            </div>
          ) : (
            techWhy.map((c) => (
              <div key={c.id} className="why">
                {line(c)}
              </div>
            ))
          )}
        </div>
      </div>
      {!analysis.ok && (
        <div className="notice err">
          {analysis.issues
            .filter((i) => i.severity === 'error')
            .map((i) => i.message)
            .join(' ')}
        </div>
      )}
      {analysis.placement.length > 0 && <div className="notice err">{analysis.placement.map((p) => p.message).join(' ')}</div>}
    </div>
  );
}

export function AxleGauges({ analysis, vehicle }: { analysis: Analysis; vehicle: VehicleProfile }) {
  const ck = (id: string) => analysis.evaluation?.checks.find((c) => c.id === id);
  return (
    <div>
      {analysis.axles.map((a) => {
        const legal = ck(`legal.axle.${a.id}`);
        const tech = ck(`tech.axle.${a.id}`);
        const p = vehicle.axles.find((x) => x.id === a.id)!;
        if (a.lifted)
          return (
            <div className="gauge" key={a.id}>
              <div className="hdr">
                <span className="name">
                  {a.id} {a.label}
                </span>
                <span className="muted">UPPLYFT</span>
              </div>
            </div>
          );
        return (
          <Gauge
            key={a.id}
            label={`${a.id} ${a.label}`}
            value={a.load}
            low={a.range.low}
            high={a.range.high}
            legal={legal?.limit ?? null}
            tech={p.technicalMax_kg}
            status={
              legal && tech
                ? legal.status === 'over' || tech.status === 'over'
                  ? 'over'
                  : legal.status === 'indeterminate' || tech.status === 'indeterminate'
                    ? 'indeterminate'
                    : legal.status === 'near' || tech.status === 'near'
                      ? 'near'
                      : 'ok'
                : legal?.status ?? tech?.status ?? 'ok'
            }
            sub={
              <>
                <span>
                  tom {kgs(a.tare)} + last {kgs(a.cargo)}
                </span>
                <span>
                  band {kgs(a.range.low)}–{kgs(a.range.high)}
                </span>
                <span>
                  gräns {legal?.limit ? kgs(legal.limit) : '–'} · marginal {legal?.margin !== null && legal?.margin !== undefined ? kgs(legal.margin) : '–'}
                </span>
                {a.left !== null && (
                  <span>
                    V {kgs(a.left)} / H {kgs(a.right)}
                  </span>
                )}
              </>
            }
          />
        );
      })}
      {analysis.evaluation?.checks
        .filter((c) => c.id.startsWith('legal.group.') && c.category !== 'advisory')
        .map((c) => {
          const gid = c.id.replace('legal.group.', '');
          const techG = ck(`tech.group.${gid}`);
          const grp = vehicle.groups.find((g) => g.id === gid);
          const grpStatus =
            c.status === 'over' || techG?.status === 'over'
              ? 'over'
              : c.status === 'indeterminate' || techG?.status === 'indeterminate'
                ? 'indeterminate'
                : c.status === 'near' || techG?.status === 'near'
                  ? 'near'
                  : 'ok';
          return (
            <Gauge
              key={c.id}
              label={c.label.split(' (')[0]!}
              value={c.value.nominal}
              low={c.value.low}
              high={c.value.high}
              legal={c.limit}
              tech={grp?.technicalMax_kg ?? null}
              status={grpStatus}
              sub={
                <>
                  <span>gräns {c.limit ? kgs(c.limit) : '–'}</span>
                  <span>marginal {c.margin !== null ? kgs(c.margin) : '–'}</span>
                </>
              }
            />
          );
        })}
      <div className="small muted">
        Vit linje = juridisk gräns · blå streckad = teknisk gräns · ljust band = osäkerhetsintervall (boggimodell, tomvikter, mått)
      </div>
    </div>
  );
}

export function Kpis({ analysis, vehicle }: { analysis: Analysis; vehicle: VehicleProfile }) {
  const lateral = analysis.cog?.y ?? 0;
  return (
    <div className="kpis">
      <div className="kpi">
        <div className="l">Bruttovikt</div>
        <div className="v num">{tons(analysis.gross.nominal)}</div>
        <div className="small muted num">
          ± {kgs((analysis.gross.high - analysis.gross.low) / 2)}
        </div>
      </div>
      <div className="kpi">
        <div className="l">Last</div>
        <div className="v num">{tons(analysis.payload)}</div>
        <div className="small muted num">maxlast {kgs(vehicle.weights.payloadMax_kg)}</div>
      </div>
      <div className="kpi">
        <div className="l">Kvar till bruttogräns</div>
        <div className="v num">{kgs(analysis.remainingCapacity.kg)}</div>
        <div className="small muted">{analysis.remainingCapacity.limitedBy ?? 'gräns okänd'}</div>
      </div>
      <div className="kpi">
        <div className="l">Tyngdpunkt (längs / sida)</div>
        <div className="v num">{mms(analysis.cog?.x)}</div>
        <div className="small muted num">
          {Math.abs(lateral) < 0.5 ? 'centrerad' : `${mms(Math.abs(lateral))} åt ${lateral > 0 ? 'vänster' : 'höger'}`}
        </div>
      </div>
      <div className="kpi">
        <div className="l">Lastens tyngdpunkt</div>
        <div className="v num">{mms(analysis.cargoCog?.x)}</div>
        <div className="small muted num">
          höjd {mms(analysis.cargoCog?.z)} · sida {mms(analysis.cargoCog?.y)}
        </div>
      </div>
      <div className="kpi">
        <div className="l">Teoretiskt axelavstånd</div>
        <div className="v num">{mms(analysis.theoreticalWheelbase)}</div>
        <div className="small muted">framaxel → boggins effektiva centrum</div>
      </div>
      {analysis.axles.length > 0 && (
        <div className="kpi" style={{ gridColumn: '1 / -1' }}>
          <div className="l">Fördelning längs / sida</div>
          <div className="small num" style={{ marginTop: 4 }}>
            {analysis.axles
              .filter((a) => !a.lifted)
              .map((a) => `${a.id} ${pct(a.load / (analysis.gross.nominal || 1))}`)
              .join(' · ')}
          </div>
          <LateralBar analysis={analysis} />
        </div>
      )}
    </div>
  );
}

function LateralBar({ analysis }: { analysis: Analysis }) {
  const ax = analysis.axles.filter((a) => !a.lifted && a.left !== null);
  if (!ax.length) return <div className="small muted">Spårvidd saknas – vänster/höger kan inte beräknas.</div>;
  const L = ax.reduce((s, a) => s + a.left!, 0);
  const Rr = ax.reduce((s, a) => s + a.right!, 0);
  const f = L / (L + Rr || 1);
  return (
    <div style={{ marginTop: 6 }}>
      <svg viewBox="0 0 100 6" width="100%" height="16" preserveAspectRatio="none" aria-hidden>
        <rect x={0} y={0} width={f * 100} height={6} fill="#58a6ff" />
        <rect x={f * 100} y={0} width={100 - f * 100} height={6} fill="#3a6ea5" />
        <line x1={50} x2={50} y1={0} y2={6} stroke="#fff" strokeWidth={0.5} />
      </svg>
      <div className="small num row" style={{ justifyContent: 'space-between' }}>
        <span>Vänster {kgs(L)} ({pct(f)})</span>
        <span>Höger {kgs(Rr)} ({pct(1 - f)})</span>
      </div>
      <div className="small muted">Uppskattning: förutsätter att varje lasts sidomoment tas av axlarna i samma proportion som dess vertikallast.</div>
    </div>
  );
}

export function ChecksTable({ checks }: { checks: Check[] }) {
  const groups: [string, Check['category']][] = [
    ['Juridiska gränser', 'legal'],
    ['Fordonets tekniska gränser', 'technical'],
    ['Vägledande', 'advisory'],
  ];
  return (
    <div className="table-scroll">
      {groups.map(([title, cat]) => (
        <div key={cat}>
          <h3>{title}</h3>
          <table className="checks">
            <tbody>
              {checks
                .filter((c) => c.category === cat)
                .map((c) => (
                  <tr key={c.id}>
                    <td>
                      <span className={`chip ${c.status}`}>{statusText[c.status]}</span>
                    </td>
                    <td>
                      {c.label}
                      {c.message && <div className="msg">{c.message}</div>}
                      {typeof c.source === 'object' && (
                        <div className="msg">
                          Källa: {(c.source as RuleSource).ref} [{verText[(c.source as RuleSource).verification]}]
                        </div>
                      )}
                      {typeof c.source === 'string' && c.category === 'technical' && c.limit !== null && <div className="msg">Källa: {c.source}</div>}
                    </td>
                    <td className="r num">
                      {kgs(c.value.nominal)}
                      <div className="msg">{c.limit !== null ? `${c.isMinimum ? 'min' : 'max'} ${kgs(c.limit)}` : 'gräns okänd'}</div>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

const verText: Record<RuleSource['verification'], string> = {
  primary: 'verifierad mot författning',
  secondary: 'sekundärkälla – verifiera',
  derived: 'härledd',
  unverified: 'ej verifierad',
};
