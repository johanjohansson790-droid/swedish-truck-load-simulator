import { useState } from 'react';
import { presetToCargoItem, type CustomCargoPreset } from '../../cargo/cargoPresets';
import type { PlacementOptions } from '../../cargo/collision';
import { makePallet, newId } from '../../cargo/scenario';
import { PALLET_TYPES, type CargoItem, type CargoKind } from '../../cargo/types';
import { isRolling, itemRollThreshold, minWedgeHeight_mm, rollDirection } from '../../physics/rolling';
import type { VehicleProfile } from '../../vehicles/types';
import { findFree } from './cargoActions';

const DEFAULT_KIND_MASS: Partial<Record<CargoKind, number>> = {
  EUR: 700,
  FIN: 800,
  IND: 900,
  HALF: 350,
  IBC: 660,
  ROLL_ST: 1150,
  ROLL_LY: 1150,
  COIL: 2400,
  DRUM: 1400,
  colli: 500,
};

const KIND_NAMES: Partial<Record<CargoKind, [string, string, string]>> = {
  colli: ['kolli', 'kollin', 'Kolli'],
  IBC: ['IBC-tank', 'IBC-tankar', 'IBC-tank'],
  ROLL_ST: ['stående rulle', 'stående rullar', 'Pappersrulle'],
  ROLL_LY: ['liggande rulle', 'liggande rullar', 'Liggande rulle'],
  COIL: ['stålcoil', 'stålcoils', 'Stålcoil'],
  DRUM: ['kabeltrumma', 'kabeltrummor', 'Kabeltrumma'],
};

const PRESET_PREFIX = 'preset:';

/** Kajens kontroller: ställ fram nya kollin, lasta allt som står på kajen, töm flaket. */
export function DockBar({
  vehicle,
  items,
  onSetItems,
  accept,
  placeOpts,
  cargoPresets,
  onOpenOrderImport,
}: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  onSetItems: (items: CargoItem[], message: string) => void;
  /** Extra villkor för en plats (åtkomstregeln: pallyften måste komma fram) */
  accept?: (item: CargoItem, items: CargoItem[], u: number, v: number) => boolean;
  /** Påbyggnadsbegränsningar (dubbla lastplan / 2-zons mellanvägg) */
  placeOpts?: PlacementOptions;
  /** Användarens egna sparade godsmallar */
  cargoPresets?: readonly CustomCargoPreset[];
  /** Öppna modal för Fraktsedel-/CSV-import */
  onOpenOrderImport?: () => void;
}) {
  const [selectedKey, setSelectedKey] = useState<string>('EUR');
  const [mass, setMass] = useState(700);
  const [count, setCount] = useState(1);
  const onDock = items.filter((i) => !i.loaded);
  const onTruck = items.filter((i) => i.loaded);

  const activePreset =
    selectedKey.startsWith(PRESET_PREFIX) && cargoPresets
      ? cargoPresets.find((p) => p.id === selectedKey.slice(PRESET_PREFIX.length)) ?? null
      : null;
  const effectiveKey = selectedKey.startsWith(PRESET_PREFIX) && !activePreset ? 'EUR' : selectedKey;

  const spawn = () => {
    const n = Math.max(1, Math.min(40, Math.floor(count)));
    if (activePreset) {
      const added = Array.from({ length: n }, (_, k) => ({
        ...presetToCargoItem(activePreset, { index: n > 1 ? k + 1 : undefined, loaded: false }),
        mass: Math.max(0, Math.round(mass)),
      }));
      onSetItems(
        [...items, ...added],
        `${n} st "${activePreset.name}" à ${Math.round(mass)} kg står på kajen. Dra upp ${n === 1 ? 'den' : 'dem'} på flaket.`,
      );
      return;
    }
    const kind = effectiveKey as CargoKind;
    const base = items.length;
    const [labelSing, labelPlur, namePrefix] = KIND_NAMES[kind] ?? ['pall', 'pallar', 'Pall'];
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
      const pos = findFree(it, next, vehicle, accept ? (u, v) => accept(it, next, u, v) : undefined, placeOpts);
      if (!pos) continue;
      next = next.map((x) => (x.id === it.id ? { ...x, ...pos, loaded: true } : x));
      placed++;
    }
    onSetItems(next, placed === onDock.length ? `${placed} kollin lastade.` : `${placed} av ${onDock.length} kollin fick plats.`);
  };

  return (
    <div className="dockbar">
      <select
        value={effectiveKey}
        onChange={(e) => {
          const val = e.target.value;
          setSelectedKey(val);
          if (val.startsWith(PRESET_PREFIX)) {
            const p = cargoPresets?.find((x) => x.id === val.slice(PRESET_PREFIX.length));
            if (p) setMass(p.mass_kg);
          } else {
            const next = val as CargoKind;
            if (DEFAULT_KIND_MASS[next] !== undefined) setMass(DEFAULT_KIND_MASS[next]!);
          }
        }}
        aria-label="Typ"
      >
        <optgroup label="Standardpallar & kollin">
          {PALLET_TYPES.map((p) => (
            <option key={p.kind} value={p.kind}>
              {p.name.replace(' (EPAL 1)', '')}
            </option>
          ))}
          <option value="colli">Kolli 1×1 m</option>
        </optgroup>
        {cargoPresets && cargoPresets.length > 0 && (
          <optgroup label="Egna godsmallar">
            {cargoPresets.map((p) => (
              <option key={p.id} value={`${PRESET_PREFIX}${p.id}`}>
                ★ {p.name} ({p.mass_kg} kg)
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <input type="number" inputMode="numeric" min={1} max={40} value={count} onChange={(e) => setCount(Number(e.target.value) || 1)} aria-label="Antal" style={{ width: 64 }} />
      <span className="muted">st à</span>
      <input type="number" inputMode="numeric" min={0} value={mass} onChange={(e) => setMass(Math.max(0, Number(e.target.value) || 0))} aria-label="Vikt per styck i kg" style={{ width: 84 }} />
      <span className="muted">kg</span>
      <button className="btn" onClick={spawn}>
        + Till kajen
      </button>
      {onOpenOrderImport && (
        <button
          type="button"
          className="btn"
          onClick={onOpenOrderImport}
          title="Importera fraktsedel / orderlista (CSV eller direkt från Excel) eller exportera lastlista"
        >
          Order / CSV
        </button>
      )}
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
export function DockSelection({
  item,
  locked = false,
  onBest,
  onFront,
  onMass,
  onPatch,
  onMoveUnit,
  moveUnitLabel,
  onRemove,
  onClose,
}: {
  item: CargoItem;
  /** Uppdragsläge: vikten får inte ändras, bästa plats kostar poäng */
  locked?: boolean;
  onBest: () => void;
  onFront: () => void;
  onMass: (kg: number) => void;
  onPatch?: (patch: Partial<CargoItem>) => void;
  onMoveUnit?: () => void;
  moveUnitLabel?: string;
  onRemove: () => void;
  onClose: () => void;
}) {
  const rolling = isRolling(item);
  const rollReqG = rolling && rollDirection(item) === 'lateral' ? 0.5 : 0.8;
  const rollTh = rolling ? itemRollThreshold(item) : null;
  const reqMm = rolling ? minWedgeHeight_mm(item.cylinderRadius_m ?? item.height / 2, rollReqG) : 0;
  return (
    <div className="selbar" aria-label={`Valt på kajen: ${item.name}`}>
      <div className="selhead">
        <strong>{item.name}</strong>
        <span className="muted small num">
          på kajen · {Math.round(item.mass)} kg
          {rolling &&
            (rollTh === null
              ? ' · klosshöjd okänd'
              : ` · kloss/vagga ${rollTh.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} g (krav ${rollReqG.toLocaleString('sv-SE', { minimumFractionDigits: 2 })} g)`)}
        </span>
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
        {rolling && onPatch && (
          <div className="seg wedge-row" role="group" aria-label="Klossning / stålvagga (TSFS 8 §)" title={`Minsta kloss för ${rollReqG.toLocaleString('sv-SE')} g: ${reqMm} mm`}>
            {[
              { lbl: '0 mm', w: 0, c: 0 },
              { lbl: '100 mm', w: 100, c: 0 },
              { lbl: '140 mm', w: 140, c: 0 },
              { lbl: '200 mm', w: 200, c: 0 },
              { lbl: 'Vagga 39°', w: 0, c: 39 },
              { lbl: 'Okänd', w: null as number | null, c: 0 },
            ].map((opt) => {
              const active =
                opt.c > 0
                  ? (item.cradleAngle_deg ?? 0) >= 38
                  : opt.w === null
                    ? item.wedgeHeight_mm === null && !(item.cradleAngle_deg && item.cradleAngle_deg > 0)
                    : item.wedgeHeight_mm === opt.w && !(item.cradleAngle_deg && item.cradleAngle_deg > 0);
              return (
                <button
                  key={opt.lbl}
                  type="button"
                  className={`btn small ${active ? 'sel' : ''}`}
                  onClick={() => onPatch({ wedgeHeight_mm: opt.w, cradleAngle_deg: opt.c })}
                >
                  {opt.lbl}
                </button>
              );
            })}
          </div>
        )}
        {onMoveUnit && moveUnitLabel && !locked && (
          <button className="btn" onClick={onMoveUnit} title="Flytta kollit mellan dragbil och släp">
            ⇄ {moveUnitLabel}
          </button>
        )}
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
