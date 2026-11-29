import { memo } from 'react';
import { worst, type Check, type CheckStatus } from '../../regulations/evaluate';
import type { UnloadPlan } from '../../unloading';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor, statusText } from './format';

const t2 = (kg: number) => (kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Axeltryck, boggitryck och bruttovikt efter varje lossningsstopp – med valfri 3D-förhandsgranskning per stopp. */
export const UnloadingPanel = memo(function UnloadingPanel({
  vehicle,
  plan,
  onAutoStops,
  previewStop = null,
  onPreviewStop,
}: {
  vehicle: VehicleProfile;
  plan: UnloadPlan | null;
  onAutoStops: () => void;
  /** Aktivt stopp som förhandsgranskas i 3D-vyn (null = avgång / normalvy) */
  previewStop?: number | null;
  onPreviewStop?: (stop: number | null) => void;
}) {
  if (!plan)
    return (
      <div className="small muted col" style={{ gap: 8 }}>
        <span>
          Ange lossningsstopp på kollina (verktygsraden för vald pall) så visas hur axeltrycken förändras när du lossar. När
          bakre rader lossas flyttas tyngdpunkten framåt och framaxeln kan bli tyngre än vid avgång.
        </span>
        <div>
          <button className="btn" onClick={onAutoStops}>
            Numrera stopp rad för rad bakifrån
          </button>
        </div>
      </div>
    );
  const axles = vehicle.axles.map((a) => a.id);
  const cell = (status: CheckStatus | undefined, text: string) => (
    <td className="r num" style={status && status !== 'ok' ? { color: statusColor(status), fontWeight: 700 } : undefined}>
      {text}
    </td>
  );
  return (
    <div className="col" style={{ gap: 8 }}>
      {previewStop !== null && onPreviewStop && (
        <div className="notice info small row" style={{ justifyContent: 'space-between' }}>
          <span>
            Förhandsgranskar i 3D: <strong>Efter stopp {previewStop}</strong>
          </span>
          <button className="btn small" onClick={() => onPreviewStop(null)}>
            Återgå till Avgång
          </button>
        </div>
      )}
      {plan.problems.length > 0 && (
        <div className="notice err">
          {plan.problems
            .map((p) => `${p.label}: ${p.category === 'technical' ? 'teknisk överlast' : p.status === 'over' ? 'överlast' : 'kan inte fastställas'} (${p.checks.join(', ')})`)
            .join(' · ')}
        </div>
      )}
      <div className="table-scroll">
        <table className="checks unload">
          <thead>
            <tr className="small muted">
              <td>Läge</td>
              {axles.map((id) => (
                <td key={id} className="r">
                  {id}
                </td>
              ))}
              <td className="r">Boggi</td>
              <td className="r">Brutto</td>
              <td>Status</td>
            </tr>
          </thead>
          <tbody>
            {plan.steps.map((s) => {
              const a = s.analysis;
              const ck = (id: string) => a.evaluation?.checks.find((c) => c.id === id);
              const bogie = a.evaluation?.checks.find((c) => c.id.startsWith('legal.group.'));
              const grossStatus = (a.evaluation?.checks ?? [])
                .filter((c) => (c.category === 'legal' || (c.category === 'technical' && c.limit !== null)) && c.id.includes('gross'))
                .reduce<CheckStatus>((w, c) => worst(w, c.status), 'ok');
              const legal = a.evaluation?.legal ?? 'indeterminate';
              const techOver = (a.evaluation?.checks ?? []).some((c) => c.category === 'technical' && c.limit !== null && c.status === 'over');
              const active = s.stop === previewStop;
              return (
                <tr
                  key={s.label}
                  onClick={onPreviewStop ? () => onPreviewStop(active ? null : s.stop) : undefined}
                  style={
                    onPreviewStop
                      ? {
                          cursor: 'pointer',
                          background: active ? 'rgba(88,166,255,.14)' : undefined,
                        }
                      : undefined
                  }
                  title={onPreviewStop ? 'Klicka för att förhandsgranska detta läge i 3D' : undefined}
                >
                  <td>
                    <strong>
                      {active ? '👁 ' : ''}
                      {s.label}
                    </strong>
                    <div className="msg">
                      {s.stop === null ? `${s.remaining} kollin lastade` : `Lossas: ${s.unloaded.join(', ')} · ${s.remaining} kvar`}
                      {s.canLift.length > 0 && ` · ${s.canLift.join(', ')} kan lyftas`}
                    </div>
                  </td>
                  {axles.map((id) => {
                    const ax = a.axles.find((x) => x.id === id);
                    return ax?.lifted ? (
                      <td key={id} className="r muted">
                        lyft
                      </td>
                    ) : (
                      <td key={id} className="r num" style={styleFor(worstKnown(ck(`legal.axle.${id}`)?.status, ck(`tech.axle.${id}`)))}>
                        {ax ? t2(ax.load) : '–'}
                      </td>
                    );
                  })}
                  {bogie ? cell(worstKnown(bogie.status, ck('tech.group.bogie')) ?? bogie.status, t2(bogie.value.nominal)) : <td className="r muted">–</td>}
                  {cell(grossStatus, t2(a.gross.nominal))}
                  <td>
                    {techOver ? <span className="chip over">Teknisk överlast</span> : <span className={`chip ${legal}`}>{statusText[legal]}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="small muted">
        Ton. {onPreviewStop ? 'Klicka på ett stopp för att förhandsgranska axeltryck och kvarvarande last i 3D. ' : ''}Stödaxelns läge (nere/lyft)
        enligt toppraden. Kollin utan stopp antas ligga kvar hela rundan.
      </div>
    </div>
  );
});

/** Juridisk status, skärpt med teknisk överlast (okänd teknisk gräns påverkar inte färgen). */
const worstKnown = (legal: CheckStatus | undefined, tech: Check | undefined): CheckStatus | undefined =>
  tech && tech.limit !== null && tech.status === 'over' ? 'over' : legal;
const styleFor = (s: CheckStatus | undefined) => (s && s !== 'ok' ? { color: statusColor(s), fontWeight: 700 } : undefined);
