import { useState } from 'react';
import { makePallet, newId } from '../../cargo/scenario';
import { PALLET_TYPES, type CargoItem, type CargoKind } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { findFree } from './cargoActions';

/** Kajens kontroller: ställ fram nya kollin, lasta allt som står på kajen, töm flaket. */
export function DockBar({ vehicle, items, onSetItems, accept }: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  onSetItems: (items: CargoItem[], message: string) => void;
  /** Extra villkor för en plats (åtkomstregeln: pallyften måste komma fram) */
  accept?: (item: CargoItem, items: CargoItem[], u: number, v: number) => boolean;
}) {
  const [kind, setKind] = useState<CargoKind>('EUR');
  const [mass, setMass] = useState(700);
  const [count, setCount] = useState(1);
  const onDock = items.filter((i) => !i.loaded);
  const onTruck = items.filter((i) => i.loaded);

  const spawn = () => {
    const n = Math.max(1, Math.min(40, Math.floor(count)));
    const base = items.length;
    const labelSing = kind === 'colli' ? 'kolli' : kind === 'IBC' ? 'IBC-tank' : 'pall';
    const labelPlur = kind === 'colli' ? 'kollin' : kind === 'IBC' ? 'IBC-tankar' : 'pallar';
    const namePrefix = kind === 'colli' ? 'Kolli' : kind === 'IBC' ? 'IBC-tank' : 'Pall';
    const added = Array.from({ length: n }, (_, k) => {
      const p =
        kind === 'colli'
          ? { ...makePallet('EUR', mass, 0, 0), kind: 'colli' as const, length: 1.0, width: 1.0, height: 1.0, cogHeight: 0.5 }
          : makePallet(kind, mass);
      return { ...p, id: newId(), name: `${namePrefix} ${base + k + 1}`, loaded: false };
    });
    onSetItems([...items, ...added], `${n} ${n === 1 ? labelSing : labelPlur} à ${mass} kg står på kajen. Dra upp ${n === 1 ? 'den' : 'dem'} på flaket.`);
  };

  const loadAll = () => {
    let next = [...items];
    let placed = 0;
    for (const it of onDock) {
      const pos = findFree(it, next, vehicle, accept ? (u, v) => accept(it, next, u, v) : undefined);
      if (!pos) continue;
      next = next.map((x) => (x.id === it.id ? { ...x, ...pos, loaded: true } : x));
      placed++;
    }
    onSetItems(next, placed === onDock.length ? `${placed} kollin lastade.` : `${placed} av ${onDock.length} kollin fick plats.`);
  };

  return (
    <div className="dockbar">
      <select
        value={kind}
        onChange={(e) => {
          const next = e.target.value as CargoKind;
          setKind(next);
          if (next === 'IBC') setMass(660);
        }}
        aria-label="Typ"
      >
        {PALLET_TYPES.map((p) => (
          <option key={p.kind} value={p.kind}>
            {p.name.replace(' (EPAL 1)', '')}
          </option>
        ))}
        <option value="colli">Kolli 1×1 m</option>
      </select>
      <input type="number" inputMode="numeric" min={1} max={40} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} aria-label="Antal" style={{ width: 64 }} />
      <span className="muted">st à</span>
      <input type="number" inputMode="numeric" min={0} value={mass} onChange={(e) => setMass(Math.max(0, Number(e.target.value) || 0))} aria-label="Vikt per styck i kg" style={{ width: 84 }} />
      <span className="muted">kg</span>
      <button className="btn" onClick={spawn}>
        + Till kajen
      </button>
      <span className="spacer" />
      <button className="btn" disabled={!onDock.length} onClick={loadAll}>
        Lasta allt på kajen
      </button>
      <button className="btn" disabled={!onTruck.length} onClick={() => onSetItems(items.map((i) => ({ ...i, loaded: false })), 'Flaket tömt – allt står på kajen.')}>
        Töm flaket
      </button>
    </div>
  );
}

/** Verktygsrad för ett kolli som står på kajen. */
export function DockSelection({ item, locked = false, onBest, onFront, onMass, onRemove, onClose }: {
  item: CargoItem;
  /** Uppdragsläge: vikten får inte ändras, bästa plats kostar poäng */
  locked?: boolean;
  onBest: () => void;
  onFront: () => void;
  onMass: (kg: number) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  return (
    <div className="selbar" aria-label={`Valt på kajen: ${item.name}`}>
      <div className="selhead">
        <strong>{item.name}</strong>
        <span className="muted small num">på kajen · {Math.round(item.mass)} kg</span>
        <button className="btn ghost" onClick={onClose} aria-label="Avmarkera">
          ✕
        </button>
      </div>
      <div className="selrow">
        <button className="btn primary" onClick={onBest} title="Placera där marginalen till alla gränser blir störst">
          ★ Bästa plats <kbd>B</kbd>
          {locked && <span className="small">(−100 p)</span>}
        </button>
        <button className="btn" onClick={onFront}>
          Längst fram <kbd>F</kbd>
        </button>
        {!locked && (
        <div className="massctl" role="group" aria-label="Vikt">
          <button className="btn" onClick={() => onMass(item.mass - 50)}>
            −50
          </button>
          <span className="num" style={{ minWidth: 70, textAlign: 'center' }}>
            {Math.round(item.mass)} kg
          </span>
          <button className="btn" onClick={() => onMass(item.mass + 50)}>
            +50
          </button>
        </div>
        )}
        {!locked && (
        <button className="btn danger" onClick={onRemove}>
          Ta bort
        </button>
        )}
      </div>
    </div>
  );
}
