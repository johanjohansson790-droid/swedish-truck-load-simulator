import type { Remedy, ShiftOption } from '../../remedy';
import { kgs } from './format';

const cm = (m: number) => Math.round(Math.abs(m) * 100);
const dir = (s: number) => (s >= 0 ? 'bakåt' : 'framåt');
const loadsText = (o: ShiftOption) =>
  Object.entries(o.axleKg)
    .map(([id, kg]) => `${id} ${kgs(kg)}`)
    .join(' · ');

/** Åtgärdsförslag: flytta hela lasten (eller lasta av om bruttovikten är för hög). */
export function RemedyBox({ remedy, onApply }: { remedy: Remedy | null; onApply: (shift: number, text: string) => void }) {
  if (!remedy) return null;
  const r = remedy.range;

  if (remedy.currentAllowed && r) {
    const back = Math.max(0, r.max);
    const fwd = Math.max(0, -r.min);
    return (
      <div className="small muted" style={{ marginTop: 6 }}>
        {back === 0 && fwd === 0
          ? 'Lasten kan inte flyttas utan att en gräns överskrids.'
          : `Hela lasten kan flyttas ${fwd > 0 ? `${cm(fwd)} cm framåt` : ''}${fwd > 0 && back > 0 ? ' eller ' : ''}${back > 0 ? `${cm(back)} cm bakåt` : ''} utan att någon känd gräns överskrids.`}
      </div>
    );
  }

  if (!r) {
    const rr = remedy.removeFromRear;
    return (
      <div className="remedy err">
        <strong>
          {remedy.unloadKg
            ? `Lasta av minst ${kgs(remedy.unloadKg)}`
            : rr
              ? `Lämna kvar minst ${kgs(rr.kg)} av bakersta raden`
              : 'Ingen förflyttning av hela lasten räcker'}
        </strong>
        <div className="small">
          {remedy.unloadKg
            ? 'Bruttovikten beror inte på var lasten står – ingen placering klarar gränsen.'
            : rr
              ? `Lasten kan inte flyttas så att alla gränser hålls. Bakersta raden (${rr.items.join(', ')}, totalt ${kgs(rr.rowMass)}) belastar boggin mest – minska den med minst ${kgs(rr.kg)}, eller byt plats så att tyngre gods står längre fram.`
              : 'Prova fliken Optimering (andra radordningar och orienteringar), eller lasta av.'}{' '}
          Begränsande nu: {remedy.blocking.join(', ')}.
        </div>
      </div>
    );
  }

  const m = remedy.minimal!;
  const rec = remedy.recommended!;
  const far = m.shift >= 0 ? r.max : r.min;
  return (
    <div className="remedy">
      <strong>
        Åtgärd: flytta hela lasten {cm(m.shift)}
        {cm(far) !== cm(m.shift) ? `–${cm(far)}` : ''} cm {dir(m.shift)}
      </strong>
      <div className="small">
        Rekommenderat {cm(rec.shift)} cm ger störst marginal ({(rec.minMargin * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %):{' '}
        <span className="num">{loadsText(rec)}</span>.
      </div>
      <div className="row" style={{ marginTop: 6 }}>
        <button className="btn primary" onClick={() => onApply(rec.shift, `Lasten flyttades ${cm(rec.shift)} cm ${dir(rec.shift)}. Ångra med ↶.`)}>
          Flytta {cm(rec.shift)} cm {dir(rec.shift)}
        </button>
        {cm(m.shift) !== cm(rec.shift) && (
          <button className="btn" onClick={() => onApply(m.shift, `Lasten flyttades ${cm(m.shift)} cm ${dir(m.shift)} (minsta förflyttning). Ångra med ↶.`)}>
            Bara {cm(m.shift)} cm (minst)
          </button>
        )}
      </div>
      {remedy.minimalIfFrontCloser !== null && cm(remedy.minimalIfFrontCloser) !== cm(m.shift) && (
        <div className="small" style={{ marginTop: 6 }}>
          Om framstammen sitter {cm(remedy.frontUncertainty)} cm längre fram än antaget krävs minst {cm(remedy.minimalIfFrontCloser)} cm. Mät avståndet
          framaxelns centrum → invändig framstam.
        </div>
      )}
      {m.shift > 0 && <div className="small muted">Luckan mot framstammen måste blockeras (lastsäkring framåt).</div>}
    </div>
  );
}
