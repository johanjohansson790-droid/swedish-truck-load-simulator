import { useState } from 'react';
import { canPlace, checkPlacement } from '../../cargo/collision';
import type { DoubleDeckConfig } from '../../cargo/doubleDeck';
import { cargoSpaceOf, newId } from '../../cargo/scenario';
import { TEMP_ZONES, type ThermoWallConfig } from '../../cargo/thermoWall';
import type { CargoItem, TempZone } from '../../cargo/types';
import { isRolling, itemRollThreshold, minWedgeHeight_mm, rollDirection } from '../../physics/rolling';
import type { VehicleProfile } from '../../vehicles/types';
import { findFree, nudge, rotate } from './cargoActions';

const STEPS = [0.01, 0.05, 0.1] as const;

/**
 * Pekvänlig verktygsrad för valt kolli, direkt under vyn ovanifrån:
 * finjustering i 1/5/10 cm, vikt, rotation, klossning/vagga (8 §), lossa, kopiera, ta bort.
 */
export function SelectionBar({
  vehicle,
  items,
  item,
  locked = false,
  onUpdate,
  onAdd,
  onRemove,
  onMoveUnit,
  moveUnitLabel,
  doubleDeck,
  thermoWall,
  onClose,
}: {
  vehicle: VehicleProfile;
  /** Uppdragsläge: bara flytta, rotera, klossa och lossa (godset får inte ändras i vikt) */
  locked?: boolean;
  items: CargoItem[];
  item: CargoItem;
  onUpdate: (id: string, patch: Partial<CargoItem>) => void;
  onAdd: (item: CargoItem) => void;
  onRemove: (id: string) => void;
  onMoveUnit?: () => void;
  moveUnitLabel?: string;
  doubleDeck?: DoubleDeckConfig;
  thermoWall?: ThermoWallConfig;
  onClose: () => void;
}) {
  const [step, setStep] = useState<(typeof STEPS)[number]>(0.01);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const rolling = isRolling(item);
  const rollReqG = rolling && rollDirection(item) === 'lateral' ? 0.5 : 0.8;
  const rollTh = rolling ? itemRollThreshold(item) : null;
  const reqMm = rolling ? minWedgeHeight_mm(item.cylinderRadius_m ?? item.height / 2, rollReqG) : 0;

  const placeOpts = { doubleDeck, thermoWall };
  const move = (du: number, dv: number) => {
    const p = nudge(item, du, dv, items, vehicle, placeOpts);
    if (p) {
      onUpdate(item.id, p);
      setMsg(null);
    } else setMsg('Det går inte längre åt det hållet (vägg, mellanvägg eller annat kolli).');
  };
  const setMass = (m: number) => {
    const nextM = Math.max(0, Math.round(m));
    if (item.kind === 'IBC') {
      const fill = Math.max(0.1, Math.min(1, (nextM - 60) / 1000));
      const tankH = Math.max(0.25, item.height - 0.16);
      onUpdate(item.id, { mass: nextM, liquidFill: fill, cogHeight: 0.16 + 0.5 * fill * tankH });
    } else {
      onUpdate(item.id, { mass: nextM });
    }
  };
  const setStop = (n: number) => onUpdate(item.id, { stop: n > 0 ? n : null });

  return (
    <div className="selbar" aria-label={`Valt: ${item.name}`}>
      <div className="selhead">
        <strong>{item.name}</strong>
        <span className="muted small num">
          {Math.round(item.mass)} kg
          {item.liquidFill != null ? ` (${Math.round(item.liquidFill * 100)} % vätska)` : ''}
          {rolling
            ? rollTh === null
              ? ' · klosshöjd okänd'
              : ` · c_rull ${rollTh.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} g (${rollTh >= rollReqG - 1e-9 ? '✓' : `krav ≥ ${reqMm} mm för ${rollReqG.toLocaleString('sv-SE')} g`})`
            : ''}{' '}
          · {Math.round(item.u * 100)} cm från framstam · {Math.round(item.v * 100)} cm från vänster vägg
          {item.w > 0.05 ? ` · Plan 2 (${item.w.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} m)` : ''}
          {item.tempZone ? ` · ${TEMP_ZONES[item.tempZone].short}` : ''}
          {item.rotated ? ' · roterad' : ''}
        </span>
        <button className="btn ghost" onClick={onClose} aria-label="Avmarkera">
          ✕
        </button>
      </div>
      <div className="selrow">
        <div className="pad" role="group" aria-label="Flytta">
          <button className="btn" aria-label="Flytta mot höger sida" onClick={() => move(0, step)} style={{ gridArea: 'up' }}>
            ▲
          </button>
          <button className="btn" aria-label="Flytta framåt" onClick={() => move(-step, 0)} style={{ gridArea: 'left' }}>
            ◀
          </button>
          <button className="btn" aria-label="Flytta bakåt" onClick={() => move(step, 0)} style={{ gridArea: 'right' }}>
            ▶
          </button>
          <button className="btn" aria-label="Flytta mot vänster sida" onClick={() => move(0, -step)} style={{ gridArea: 'down' }}>
            ▼
          </button>
        </div>
        <div className="seg" role="radiogroup" aria-label="Steglängd">
          {STEPS.map((s) => (
            <button key={s} role="radio" aria-checked={step === s} className={`btn ${step === s ? 'sel' : ''}`} onClick={() => setStep(s)}>
              {Math.round(s * 100)} cm
            </button>
          ))}
        </div>
        {!locked && (
        <div className="massctl" role="group" aria-label="Vikt">
          <button className="btn" onClick={() => setMass(item.mass - 50)} aria-label="Minska vikt 50 kg">
            −50
          </button>
          <label className="massin">
            <input
              id="sel-mass"
              type="number"
              inputMode="numeric"
              key={`${item.id}-${item.mass}`}
              defaultValue={Math.round(item.mass)}
              onBlur={(e) => {
                const v = parseFloat(e.target.value);
                if (Number.isFinite(v) && v !== item.mass) setMass(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              aria-label="Vikt i kg"
            />
            <span>kg</span>
          </label>
          <button className="btn" onClick={() => setMass(item.mass + 50)} aria-label="Öka vikt 50 kg">
            +50
          </button>
        </div>
        )}
        {!locked && (
        <div className="massctl" role="group" aria-label="Lossningsstopp">
          <span className="muted small">Stopp</span>
          <button className="btn" onClick={() => setStop((item.stop ?? 0) - 1)} disabled={!item.stop} aria-label="Tidigare stopp">
            −
          </button>
          <span className="stopval num" aria-live="polite">
            {item.stop ?? '–'}
          </span>
          <button className="btn" onClick={() => setStop((item.stop ?? 0) + 1)} aria-label="Senare stopp">
            +
          </button>
        </div>
        )}
        <div className="row">
          <button
            className="btn"
            onClick={() => {
              const r = rotate(item, items, vehicle, placeOpts);
              if (r) onUpdate(item.id, r);
              else setMsg('Ingen plats för det roterade kollit.');
            }}
          >
            ⟳ 90° <kbd>R</kbd>
          </button>
          {!locked && (
          <button
            className="btn"
            onClick={() => {
              const c = { ...item, id: newId(), name: `${item.name} (kopia)` };
              const pos = findFree(c, items, vehicle, undefined, placeOpts);
              onAdd(pos ? { ...c, ...pos } : { ...c, loaded: false });
              if (!pos) setMsg('Ingen ledig plats – kopian lades till som olastad.');
            }}
          >
            Kopiera
          </button>
          )}
          <button className="btn" onClick={() => onUpdate(item.id, { loaded: false })} title="Delete">
            Lossa
          </button>
          {onMoveUnit && moveUnitLabel && !locked && (
            <button className="btn" onClick={onMoveUnit} title="Flytta kollit mellan dragbil och släp">
              ⇄ {moveUnitLabel}
            </button>
          )}
          {doubleDeck?.enabled && !locked && (
            <button
              className={`btn ${item.w > 0.05 ? 'sel' : ''}`}
              onClick={() => {
                const nextW = item.w > 0.05 ? 0 : doubleDeck.deckHeight_m;
                const sp = cargoSpaceOf(vehicle);
                const cand: CargoItem = { ...item, w: nextW };
                const opts = { doubleDeck, thermoWall };
                if (canPlace(cand, item.u, item.v, items, sp, undefined, opts)) {
                  onUpdate(item.id, { w: nextW });
                  setMsg(null);
                } else {
                  const probs = checkPlacement(
                    items.map((o) => (o.id === item.id ? cand : o)),
                    sp,
                    opts,
                  ).filter((pr) => pr.itemId === item.id);
                  setMsg(probs[0]?.message ?? 'Kan inte flytta kollit till valt plan här.');
                }
              }}
              title="Flytta pallen mellan Plan 1 (golv) och Plan 2 (bomplan)"
            >
              {item.w > 0.05 ? '↓ Till Plan 1' : '↑ Till Plan 2'}
            </button>
          )}
          {locked ? null : !confirmDelete ? (
            <button className="btn danger" onClick={() => setConfirmDelete(true)}>
              Ta bort
            </button>
          ) : (
            <button className="btn danger" onClick={() => onRemove(item.id)}>
              Bekräfta borttagning
            </button>
          )}
        </div>
      </div>
      {rolling && (
        <div className="selrow wedge-row" role="group" aria-label="Klossning / stålvagga (TSFS 2017:25 8 §)">
          <span className="small muted">Kloss / vagga (8 §):</span>
          {[
            { lbl: 'Oklossad (0 mm)', w: 0, c: 0 },
            { lbl: '100 mm', w: 100, c: 0 },
            { lbl: '140 mm', w: 140, c: 0 },
            { lbl: '200 mm', w: 200, c: 0 },
            { lbl: 'Stålvagga 39°', w: 0, c: 39 },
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
                onClick={() => onUpdate(item.id, { wedgeHeight_mm: opt.w, cradleAngle_deg: opt.c })}
              >
                {opt.lbl}
              </button>
            );
          })}
        </div>
      )}
      {thermoWall?.enabled && !locked && (
        <div className="selrow wedge-row" role="group" aria-label="Temperaturkrav för kolli">
          <span className="small muted">Termozon:</span>
          {([undefined, 'frozen', 'chilled', 'ambient', 'heated'] as (TempZone | undefined)[]).map((z) => (
            <button
              key={z ?? 'none'}
              type="button"
              className={`btn small ${item.tempZone === z ? 'sel' : ''}`}
              onClick={() => onUpdate(item.id, { tempZone: z })}
            >
              {z ? TEMP_ZONES[z].label : 'Inget krav'}
            </button>
          ))}
        </div>
      )}
      {msg && <div className="small" style={{ color: 'var(--near)' }}>{msg}</div>}
    </div>
  );
}
