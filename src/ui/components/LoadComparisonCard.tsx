/**
 * Snabbjämförelse (Före / Efter-referens) i Axlar-fliken.
 * Låter användaren frysa nuvarande lastfall som referens och se live Δ-skillnader per axel,
 * bruttovikt, tågbruttovikt, kopplingslast S/U, LDM och minsta marginal.
 */
import { diffLoadSnapshots, type LoadSnapshot } from '../../comparison';
import { kgs, pct } from './format';

export interface LoadComparisonCardProps {
  reference: LoadSnapshot | null;
  current: LoadSnapshot;
  onCapture: () => void;
  onClear: () => void;
}

const fmtDeltaKg = (d: number) =>
  Math.abs(d) < 1 ? '0 kg' : `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d)).toLocaleString('sv-SE')} kg`;

export function LoadComparisonCard({ reference, current, onCapture, onClear }: LoadComparisonCardProps) {
  if (!reference || reference.unitId !== current.unitId || reference.vehicleId !== current.vehicleId) {
    return (
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: 10, gap: 8 }}>
        <span className="small muted">Jämför laständringar direkt axel för axel</span>
        <button type="button" className="btn small" onClick={onCapture}>
          📌 Spara referensläge
        </button>
      </div>
    );
  }

  const diff = diffLoadSnapshots(reference, current);
  const verdictChip =
    diff.verdict === 'improved'
      ? { cls: 'ok', txt: 'Förbättrad marginal' }
      : diff.verdict === 'worsened'
        ? { cls: 'over', txt: 'Försämrad marginal' }
        : { cls: 'near', txt: 'Oförändrad' };

  return (
    <div className="panel" style={{ background: 'var(--panel-2)', marginTop: 10, padding: 10 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
        <strong className="small">📌 Jämförelse mot referens ({reference.unitLabel})</strong>
        <div className="row" style={{ gap: 4, alignItems: 'center' }}>
          <span className={`chip ${verdictChip.cls}`} style={{ fontSize: 11 }}>
            {verdictChip.txt}
          </span>
          <button type="button" className="btn ghost small" onClick={onCapture} title="Ersätt referens med nuvarande läge">
            Uppdatera
          </button>
          <button type="button" className="btn ghost small" onClick={onClear} title="Rensa referensläge">
            Rensa
          </button>
        </div>
      </div>

      <table className="checks phys-table">
        <thead>
          <tr className="small muted">
            <td>Storhet</td>
            <td className="r">Före</td>
            <td className="r">Nu</td>
            <td className="r">Δ</td>
          </tr>
        </thead>
        <tbody>
          {diff.axles.map((a) => {
            const marginColor =
              a.deltaMarginKg === null || Math.abs(a.deltaMarginKg) < 5
                ? undefined
                : a.deltaMarginKg > 0
                  ? '#3fb950'
                  : '#f85149';
            return (
              <tr key={a.id}>
                <td>{a.id}</td>
                <td className="r num muted">{a.refLifted ? 'lyft' : kgs(a.refKg)}</td>
                <td className="r num">{a.curLifted ? 'lyft' : kgs(a.curKg)}</td>
                <td className="r num" style={{ color: marginColor, fontWeight: marginColor ? 700 : undefined }}>
                  {a.refLifted && a.curLifted ? '–' : fmtDeltaKg(a.deltaKg)}
                </td>
              </tr>
            );
          })}
          <tr>
            <td>Brutto ({current.unitLabel})</td>
            <td className="r num muted">{kgs(reference.gross_kg)}</td>
            <td className="r num">{kgs(current.gross_kg)}</td>
            <td className="r num">{fmtDeltaKg(diff.deltaGross_kg)}</td>
          </tr>
          {diff.deltaTrainGross_kg !== null && reference.trainGross_kg !== null && current.trainGross_kg !== null && (
            <tr>
              <td>Tågbruttovikt</td>
              <td className="r num muted">{kgs(reference.trainGross_kg)}</td>
              <td className="r num">{kgs(current.trainGross_kg)}</td>
              <td className="r num">{fmtDeltaKg(diff.deltaTrainGross_kg)}</td>
            </tr>
          )}
          {diff.deltaCoupling_kg !== null && current.couplingSymbol && reference.couplingLoad_kg !== null && current.couplingLoad_kg !== null && (
            <tr>
              <td>{current.couplingSymbol === 'U' ? 'Kingpinlast U' : 'Stödlast S'}</td>
              <td className="r num muted">{kgs(reference.couplingLoad_kg)}</td>
              <td className="r num">{kgs(current.couplingLoad_kg)}</td>
              <td className="r num">{fmtDeltaKg(diff.deltaCoupling_kg)}</td>
            </tr>
          )}
          {diff.deltaDriveSharePct !== null && reference.driveShare !== null && current.driveShare !== null && (
            <tr>
              <td>Drivaxelandel</td>
              <td className="r num muted">{pct(reference.driveShare)}</td>
              <td className="r num">{pct(current.driveShare)}</td>
              <td className="r num">
                {Math.abs(diff.deltaDriveSharePct) < 0.05
                  ? '0,0 %-enh'
                  : `${diff.deltaDriveSharePct > 0 ? '+' : '−'}${Math.abs(diff.deltaDriveSharePct).toFixed(1).replace('.', ',')} %-enh`}
              </td>
            </tr>
          )}
          {diff.deltaMinMargin_kg !== null && reference.minMargin_kg !== null && current.minMargin_kg !== null && (
            <tr>
              <td>Minsta marginal</td>
              <td className="r num muted">{kgs(reference.minMargin_kg)}</td>
              <td className="r num">{kgs(current.minMargin_kg)}</td>
              <td
                className="r num"
                style={{
                  color: diff.deltaMinMargin_kg > 10 ? '#3fb950' : diff.deltaMinMargin_kg < -10 ? '#f85149' : undefined,
                  fontWeight: 700,
                }}
              >
                {fmtDeltaKg(diff.deltaMinMargin_kg)}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
