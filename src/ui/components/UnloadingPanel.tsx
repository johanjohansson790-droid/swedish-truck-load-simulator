import { memo } from 'react';
import { worst, type Check, type CheckStatus } from '../../regulations/evaluate';
import type { TrainUnloadPlan } from '../../trainUnloading';
import type { UnloadPlan } from '../../unloading';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs, statusColor, statusText } from './format';

const t2 = (kg: number) => (kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct1 = (v: number) => `${(v * 100).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;

/** Axeltryck, boggitryck, kopplingslast S/U och bruttovikt efter varje lossningsstopp – med hel-ekipage- och 3D-förhandsgranskning. */
export const UnloadingPanel = memo(function UnloadingPanel({
  vehicle,
  plan,
  trainPlan = null,
  onAutoStops,
  onAutoStopsAll,
  previewStop = null,
  onPreviewStop,
}: {
  vehicle: VehicleProfile;
  plan: UnloadPlan | null;
  /** Kopplat hel-ekipage lossningsförlopp (Bil + Släp / HCT) */
  trainPlan?: TrainUnloadPlan | null;
  onAutoStops: () => void;
  /** Numrera hela fordonståget bakifrån (t.ex. Släp/S2 först, sedan Bil/S1) i ett ångra-steg */
  onAutoStopsAll?: () => void;
  /** Aktivt stopp som förhandsgranskas i 3D-vyn (null = avgång / normalvy) */
  previewStop?: number | null;
  onPreviewStop?: (stop: number | null) => void;
}) {
  if (!plan && !trainPlan)
    return (
      <div className="small muted col" style={{ gap: 8 }}>
        <span>
          Ange lossningsstopp på kollina (verktygsraden för vald pall) så visas hur axeltrycken, stödlasten S / kingpinlasten U och
          drivaxelandelen förändras när du lossar. När bakre rader lossas flyttas tyngdpunkten framåt och framaxeln kan bli tyngre än vid
          avgång.
        </span>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {vehicle.category !== 'tractor' && (
            <button className="btn" onClick={onAutoStops}>
              Numrera stopp rad för rad bakifrån
            </button>
          )}
          {onAutoStopsAll && (
            <button className="btn primary" onClick={onAutoStopsAll}>
              Numrera hela ekipaget bakifrån
            </button>
          )}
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
            {trainPlan ? ' (hela ekipaget)' : ''}
          </span>
          <button className="btn small" onClick={() => onPreviewStop(null)}>
            Återgå till Avgång
          </button>
        </div>
      )}

      {trainPlan && (
        <div className="col" style={{ gap: 6 }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
            <strong className="small">
              {trainPlan.kind === 'hct' ? 'Hela HCT-fordonståget – lossning per stopp' : 'Hela ekipaget (Bil + Släp) – lossning per stopp'}
            </strong>
            {onAutoStopsAll && (
              <button type="button" className="btn ghost small" onClick={onAutoStopsAll} title="Numrera om stopp bakifrån över hela tåget">
                Numrera hela ekipaget
              </button>
            )}
          </div>

          {trainPlan.orderHints.length > 0 && (
            <div className="notice err small">
              <strong>Lossningsordning:</strong> {trainPlan.orderHints.join(' ')}
            </div>
          )}

          {trainPlan.problems.length > 0 && (
            <div className="notice err small">
              {trainPlan.problems
                .slice(0, 4)
                .map(
                  (p) =>
                    `${p.label}: ${
                      p.category === 'coupling'
                        ? 'kopplingsfel'
                        : p.category === 'technical'
                          ? 'teknisk överlast'
                          : p.status === 'over'
                            ? 'överlast'
                            : 'kan inte fastställas'
                    } (${p.checks.join(', ')})`,
                )
                .join(' · ')}
            </div>
          )}

          <div className="table-scroll">
            <table className="checks unload">
              <thead>
                <tr className="small muted">
                  <td>Läge</td>
                  <td className="r">Dragbil</td>
                  <td className="r">{trainPlan.steps[0]?.couplingSymbol === 'U' ? 'Kingpin U' : 'Stödlast S'}</td>
                  <td className="r">Drivandel</td>
                  <td className="r">Tågvikt</td>
                  <td>Status</td>
                </tr>
              </thead>
              <tbody>
                {trainPlan.steps.map((st) => {
                  const active = st.stop === previewStop;
                  const a1 = st.tractorAnalysis.axles.find((x) => x.id === 'A1');
                  const bogie = st.tractorAnalysis.evaluation?.checks.find((c) => c.id.startsWith('legal.group.'));
                  const unloadTxt =
                    st.stop === null
                      ? `${st.remainingTotal} kollin lastade`
                      : `Lossas: ${st.unloadedByUnit.map((u) => `${u.unitLabel} (${u.names.length})`).join(', ')} · ${st.remainingTotal} kvar`;
                  return (
                    <tr
                      key={`train-${st.label}`}
                      onClick={onPreviewStop ? () => onPreviewStop(active ? null : st.stop) : undefined}
                      style={
                        onPreviewStop
                          ? { cursor: 'pointer', background: active ? 'rgba(88,166,255,.14)' : undefined }
                          : undefined
                      }
                      title={onPreviewStop ? 'Klicka för att förhandsgranska hela ekipaget efter detta stopp i 3D' : undefined}
                    >
                      <td>
                        <strong>
                          {active ? '👁 ' : ''}
                          {st.label}
                        </strong>
                        <div className="msg">{unloadTxt}</div>
                      </td>
                      <td className="r num">
                        {a1 ? `A1 ${t2(a1.load)}` : t2(st.tractorAnalysis.gross.nominal)}
                        {bogie && <div className="small muted">Boggi {t2(bogie.value.nominal)}</div>}
                      </td>
                      <td
                        className="r num"
                        style={st.negativeCoupling ? { color: statusColor('over'), fontWeight: 700 } : undefined}
                      >
                        {st.couplingLoad_kg === null ? '–' : kgs(st.couplingLoad_kg)}
                      </td>
                      <td
                        className="r num"
                        style={
                          st.driveShareStatus !== 'ok' ? { color: statusColor(st.driveShareStatus), fontWeight: 700 } : undefined
                        }
                      >
                        {pct1(st.driveShareOfTrain)}
                      </td>
                      <td className="r num">{t2(st.trainGross_kg)} t</td>
                      <td>
                        {st.techOver || st.negativeCoupling ? (
                          <span className="chip over">{st.negativeCoupling ? 'Negativ S/U' : 'Teknisk överlast'}</span>
                        ) : (
                          <span className={`chip ${st.legal}`}>{statusText[st.legal]}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {plan && (
        <>
          {trainPlan && <strong className="small" style={{ marginTop: 4 }}>Aktiv enhet – detaljer per axel</strong>}
          {!trainPlan && plan.problems.length > 0 && (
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
        </>
      )}
      <div className="small muted">
        Ton. {onPreviewStop ? 'Klicka på ett stopp för att förhandsgranska axeltryck, kopplingslast och kvarvarande last i 3D. ' : ''}Stödaxelns läge (nere/lyft)
        enligt toppraden. Kollin utan stopp antas ligga kvar hela rundan.
      </div>
    </div>
  );
});

/** Juridisk status, skärpt med teknisk överlast (okänd teknisk gräns påverkar inte färgen). */
const worstKnown = (legal: CheckStatus | undefined, tech: Check | undefined): CheckStatus | undefined =>
  tech && tech.limit !== null && tech.status === 'over' ? 'over' : legal;
const styleFor = (s: CheckStatus | undefined) => (s && s !== 'ok' ? { color: statusColor(s), fontWeight: 700 } : undefined);
