import { useState } from 'react';
import { clearStops, distributeTotal, fillPallets, setAllMass, stopsByRowFromRear } from '../../cargo/bulk';
import type { Orientation } from '../../cargo/packing';
import { PALLET_TYPES, type CargoItem, type CargoKind } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';

/** Snabbåtgärder för hela lasten. Varje åtgärd är ett steg i ångra-historiken. */
export function QuickActions({ vehicle, items, onSetItems }: { vehicle: VehicleProfile; items: CargoItem[]; onSetItems: (items: CargoItem[], message: string) => void }) {
  const [count, setCount] = useState(13);
  const [kind, setKind] = useState<CargoKind>('EUR');
  const [each, setEach] = useState(900);
  const [orient, setOrient] = useState<Orientation>('length');
  const [allMass, setAllMassValue] = useState(900);
  const [total, setTotal] = useState(11700);
  const [err, setErr] = useState<string | null>(null);
  const loaded = items.filter((i) => i.loaded).length;
  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(Math.max(0, Number(e.target.value) || 0));

  return (
    <details className="quick">
      <summary>Snabbåtgärder</summary>
      <div className="col" style={{ gap: 12, marginTop: 10 }}>
        <form
          className="qrow"
          onSubmit={(e) => {
            e.preventDefault();
            const r = fillPallets(vehicle, kind, count, each, orient);
            if (!r.ok) return setErr(r.error);
            setErr(null);
            onSetItems(r.items, `Lasten ersattes med ${count} pallar à ${each} kg. Ångra med ↶ om det blev fel.`);
          }}
        >
          <span className="qlabel">Fyll flaket</span>
          <input id="q-count" type="number" inputMode="numeric" min={1} value={count} onChange={num(setCount)} aria-label="Antal pallar" style={{ width: 70 }} />
          <select id="q-kind" value={kind} onChange={(e) => setKind(e.target.value as CargoKind)} aria-label="Palltyp">
            {PALLET_TYPES.map((p) => (
              <option key={p.kind} value={p.kind}>
                {p.name}
              </option>
            ))}
          </select>
          <span className="muted">à</span>
          <input id="q-each" type="number" inputMode="numeric" min={0} value={each} onChange={num(setEach)} aria-label="Vikt per pall i kg" style={{ width: 90 }} />
          <span className="muted">kg</span>
          <select id="q-orient" value={orient} onChange={(e) => setOrient(e.target.value as Orientation)} aria-label="Orientering">
            <option value="length">längsgående</option>
            <option value="cross">tvärgående</option>
          </select>
          <button type="submit" className="btn">
            Ersätt lasten
          </button>
        </form>
        <form
          className="qrow"
          onSubmit={(e) => {
            e.preventDefault();
            onSetItems(setAllMass(items, allMass), `Alla ${loaded} lastade kollin har nu ${allMass} kg.`);
          }}
        >
          <span className="qlabel">Samma vikt på alla</span>
          <input id="q-all" type="number" inputMode="numeric" min={0} value={allMass} onChange={num(setAllMassValue)} aria-label="Vikt per kolli i kg" style={{ width: 90 }} />
          <span className="muted">kg</span>
          <button type="submit" className="btn" disabled={!loaded}>
            Verkställ
          </button>
        </form>
        <form
          className="qrow"
          onSubmit={(e) => {
            e.preventDefault();
            onSetItems(distributeTotal(items, total), `${total} kg fördelades jämnt på ${loaded} kollin.`);
          }}
        >
          <span className="qlabel">Fördela totalvikt (följesedel)</span>
          <input id="q-total" type="number" inputMode="numeric" min={0} value={total} onChange={num(setTotal)} aria-label="Total godsvikt i kg" style={{ width: 100 }} />
          <span className="muted">kg</span>
          <button type="submit" className="btn" disabled={!loaded}>
            Verkställ
          </button>
        </form>
        <div className="qrow">
          <span className="qlabel">Lossningsstopp</span>
          <button className="btn" disabled={!loaded} onClick={() => onSetItems(stopsByRowFromRear(items), 'Stopp numrerade rad för rad: raden närmast bakdörren är stopp 1.')}>
            Numrera rad för rad bakifrån
          </button>
          <button className="btn" onClick={() => onSetItems(clearStops(items), 'Alla lossningsstopp borttagna.')}>
            Rensa stopp
          </button>
        </div>
        {err && <div className="notice">{err}</div>}
      </div>
    </details>
  );
}
