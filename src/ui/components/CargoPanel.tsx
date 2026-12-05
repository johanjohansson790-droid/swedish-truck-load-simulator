import { useState } from 'react';
import type { CustomCargoPreset } from '../../cargo/cargoPresets';
import { canPlace, type PlacementOptions } from '../../cargo/collision';
import { cargoSpaceOf, makePallet, newId } from '../../cargo/scenario';
import { PALLET_TYPES, type CargoItem, type CargoKind } from '../../cargo/types';
import { isRolling, itemRollThreshold, minWedgeHeight_mm, rollDirection } from '../../physics/rolling';
import type { VehicleProfile } from '../../vehicles/types';
import { findFree, rotate } from './cargoActions';
import { CargoPresetsBar } from './CargoPresetsBar';
import { kgs } from './format';
import { QuickActions } from './QuickActions';

interface Props {
  vehicle: VehicleProfile;
  items: CargoItem[];
  selectedId: string | null;
  placeOpts?: PlacementOptions;
  cargoPresets?: readonly CustomCargoPreset[];
  onSaveCargoPreset?: (preset: CustomCargoPreset) => void;
  onUpdateCargoPreset?: (preset: CustomCargoPreset) => void;
  onDeleteCargoPreset?: (id: string) => void;
  onOpenOrderImport?: () => void;
  onSelect: (id: string | null) => void;
  onUpdate: (id: string, patch: Partial<CargoItem>) => void;
  onAdd: (item: CargoItem) => void;
  onRemove: (id: string) => void;
  onSetItems: (items: CargoItem[], message: string) => void;
}

/** Numeriskt fält i valfri visningsenhet (t.ex. cm för meter internt). */
function Num({ label, value, onChange, factor = 1, step = 1, min, disabled }: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  factor?: number;
  step?: number;
  min?: number;
  disabled?: boolean;
}) {
  const shown = Math.round(value * factor * 1000) / 1000;
  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        key={shown}
        defaultValue={shown}
        step={step}
        min={min}
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        onBlur={(e) => {
          const v = parseFloat(e.target.value.replace(',', '.'));
          if (Number.isFinite(v) && v !== shown) onChange(v / factor);
          else e.target.value = String(shown);
        }}
      />
    </label>
  );
}

export function CargoPanel({
  vehicle,
  items,
  selectedId,
  placeOpts,
  cargoPresets,
  onSaveCargoPreset,
  onUpdateCargoPreset,
  onDeleteCargoPreset,
  onOpenOrderImport,
  onSelect,
  onUpdate,
  onAdd,
  onRemove,
  onSetItems,
}: Props) {
  const [kind, setKind] = useState<CargoKind>('EUR');
  const [mass, setMass] = useState(900);
  const [msg, setMsg] = useState<string | null>(null);
  const sel = items.find((i) => i.id === selectedId) ?? null;
  const space = cargoSpaceOf(vehicle);

  const tryPatch = (patch: Partial<CargoItem>) => {
    if (!sel) return;
    const next = { ...sel, ...patch };
    if (next.loaded && !canPlace(next, next.u, next.v, items, space, next.rotated, placeOpts) && next.w === 0) {
      setMsg('Ändringen ger kollision (eller krockar med mellanvägg/lastutrymme) – den genomfördes inte.');
      return;
    }
    setMsg(null);
    onUpdate(sel.id, patch);
  };

  const add = () => {
    const base = kind === 'colli'
      ? { ...makePallet('EUR', mass, 0, 0, 'Kolli'), kind: 'colli' as const, length: 1.0, width: 1.0, height: 1.0, cogHeight: 0.5 }
      : makePallet(kind, mass);
    const n = items.length + 1;
    const prefix: Partial<Record<CargoKind, string>> = {
      colli: 'Kolli',
      IBC: 'IBC-tank',
      ROLL_ST: 'Pappersrulle',
      ROLL_LY: 'Liggande rulle',
      COIL: 'Stålcoil',
      DRUM: 'Kabeltrumma',
    };
    const it = { ...base, id: newId(), name: `${prefix[kind] ?? 'Pall'} ${n}` };
    const pos = findFree(it, items, vehicle, undefined, placeOpts);
    if (!pos) {
      onAdd({ ...it, loaded: false });
      setMsg('Ingen ledig plats – kollit lades till som olastat.');
    } else {
      onAdd({ ...it, ...pos });
      setMsg(null);
    }
  };

  const loaded = items.filter((i) => i.loaded);
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="row">
        <select
          value={kind}
          onChange={(e) => {
            const nextKind = e.target.value as CargoKind;
            setKind(nextKind);
            const defs: Partial<Record<CargoKind, number>> = { IBC: 660, ROLL_ST: 1150, ROLL_LY: 1150, COIL: 2400, DRUM: 1400, EUR: 900 };
            if (defs[nextKind] !== undefined) setMass(defs[nextKind]!);
          }}
          aria-label="Typ av lastbärare"
        >
          {PALLET_TYPES.map((p) => (
            <option key={p.kind} value={p.kind}>
              {p.name} {Math.round(p.length * 1000)}×{Math.round(p.width * 1000)}
            </option>
          ))}
          <option value="colli">Kolli (egna mått)</option>
        </select>
        <input type="number" value={mass} onChange={(e) => setMass(Math.max(0, +e.target.value))} style={{ width: 110 }} aria-label="Vikt kg" />
        <span className="muted">kg</span>
        <button className="btn primary" onClick={add}>
          + Lägg till
        </button>
      </div>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <div className="small muted">
          {loaded.length} lastade kollin · {kgs(loaded.reduce((s, i) => s + i.mass, 0))} · {items.length - loaded.length} olastade
        </div>
        {onOpenOrderImport && (
          <button type="button" className="btn small" onClick={onOpenOrderImport}>
            Importera / Exportera CSV…
          </button>
        )}
      </div>
      {cargoPresets && onSaveCargoPreset && onDeleteCargoPreset && (
        <CargoPresetsBar
          presets={cargoPresets}
          selectedItem={sel}
          onSavePreset={(cp) => {
            onSaveCargoPreset(cp);
            setMsg(`Sparade godsmallen "${cp.name}".`);
          }}
          onUpdatePreset={
            onUpdateCargoPreset
              ? (cp) => {
                  onUpdateCargoPreset(cp);
                  setMsg(`Uppdaterade godsmallen "${cp.name}".`);
                }
              : undefined
          }
          onDeletePreset={onDeleteCargoPreset}
          onSpawnFromPreset={(added, name) => {
            onSetItems([...items, ...added], `${added.length} st "${name}" placerade på kajen.`);
          }}
        />
      )}
      <QuickActions vehicle={vehicle} items={items} onSetItems={onSetItems} />
      {msg && <div className="notice">{msg}</div>}
      <div className="itemlist">
        {items.map((i) => (
          <div key={i.id} className={`itemrow ${i.id === selectedId ? 'sel' : ''} ${i.loaded ? '' : 'unloaded'}`} onClick={() => onSelect(i.id)}>
            <span className="grow">
              {i.name} <span className="muted small">{i.kind}{i.stop !== null ? ` · stopp ${i.stop}` : ''}</span>
            </span>
            <span className="num small">{kgs(i.mass)}</span>
            <span className="num small muted">
              {Math.round(i.u * 100)}/{Math.round(i.v * 100)} cm
            </span>
            <button
              className="btn"
              style={{ minHeight: 30, padding: '2px 8px' }}
              onClick={(e) => {
                e.stopPropagation();
                if (i.loaded) onUpdate(i.id, { loaded: false });
                else {
                  const pos = canPlace(i, i.u, i.v, items, space, undefined, placeOpts) ? { u: i.u, v: i.v } : findFree(i, items, vehicle, undefined, placeOpts);
                  if (pos) onUpdate(i.id, { loaded: true, ...pos });
                  else setMsg(`${i.name} får inte plats.`);
                }
              }}
            >
              {i.loaded ? 'Lossa' : 'Lasta'}
            </button>
          </div>
        ))}
      </div>
      {sel && (
        <div className="panel" style={{ background: 'var(--panel-2)' }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <input type="text" value={sel.name} onChange={(e) => onUpdate(sel.id, { name: e.target.value })} aria-label="Namn" />
            <div className="row">
              <button
                className="btn"
                onClick={() => {
                  const r = rotate(sel, items, vehicle, placeOpts);
                  if (r) onUpdate(sel.id, r);
                  else setMsg('Ingen plats för det roterade kollit.');
                }}
                title="Rotera 90°"
              >
                ⟳ 90°
              </button>
              <button
                className="btn"
                onClick={() => {
                  const c = { ...sel, id: newId(), name: `${sel.name} (kopia)` };
                  const pos = findFree(c, items, vehicle, undefined, placeOpts);
                  onAdd(pos ? { ...c, ...pos } : { ...c, loaded: false });
                }}
              >
                Kopiera
              </button>
              <button className="btn danger" onClick={() => onRemove(sel.id)}>
                Ta bort
              </button>
            </div>
          </div>
          <h3>Vikt och mått</h3>
          <div className="grid4">
            <Num
              label="Vikt (kg)"
              value={sel.mass}
              min={0}
              onChange={(v) => {
                const nextM = Math.max(0, v);
                if (sel.kind === 'IBC') {
                  const fill = Math.max(0.1, Math.min(1, (nextM - 60) / 1000));
                  const tankH = Math.max(0.25, sel.height - 0.16);
                  onUpdate(sel.id, { mass: nextM, liquidFill: fill, cogHeight: 0.16 + 0.5 * fill * tankH });
                } else {
                  onUpdate(sel.id, { mass: nextM });
                }
              }}
            />
            <Num label="Längd (mm)" value={sel.length} factor={1000} step={10} min={1} onChange={(v) => tryPatch({ length: Math.max(0.01, v) })} />
            <Num label="Bredd (mm)" value={sel.width} factor={1000} step={10} min={1} onChange={(v) => tryPatch({ width: Math.max(0.01, v) })} />
            <Num
              label="Höjd (mm)"
              value={sel.height}
              factor={1000}
              step={10}
              min={50}
              onChange={(v) => {
                const nextH = Math.max(0.05, v);
                onUpdate(sel.id, { height: nextH, cogHeight: Math.max(0, Math.min(sel.cogHeight, nextH)) });
              }}
            />
            <Num label="TP-höjd över underkant (mm)" value={sel.cogHeight} factor={1000} step={10} min={0} onChange={(v) => onUpdate(sel.id, { cogHeight: Math.min(Math.max(0, v), sel.height) })} />
            <Num label="TP-förskjutning längs (mm)" value={sel.cogOffsetU} factor={1000} step={10} onChange={(v) => onUpdate(sel.id, { cogOffsetU: v })} />
            <Num label="TP-förskjutning sida (mm)" value={sel.cogOffsetV} factor={1000} step={10} onChange={(v) => onUpdate(sel.id, { cogOffsetV: v })} />
            <Num label="Lossningsstopp (0 = inget)" value={sel.stop ?? 0} min={0} onChange={(v) => onUpdate(sel.id, { stop: v > 0 ? Math.round(v) : null })} />
          </div>
          {(sel.kind === 'IBC' || sel.liquidFill != null) && (
            <div className="row" style={{ marginTop: 8, alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
              <span className="small muted">
                Vätskenivå: <strong>{Math.round((sel.liquidFill ?? 0.6) * 100)} %</strong>
                {(sel.liquidFill ?? 0.6) >= 0.98 ? ' (full – inget skvalp)' : ' (fri skvalpyta)'}
              </span>
              {[0.4, 0.6, 0.8, 1].map((fill) => (
                <button
                  key={fill}
                  type="button"
                  className={`btn small ${Math.abs((sel.liquidFill ?? 0.6) - fill) < 0.03 ? 'sel' : ''}`}
                  onClick={() => {
                    const tankH = Math.max(0.25, sel.height - 0.16);
                    onUpdate(sel.id, {
                      liquidFill: fill,
                      mass: sel.kind === 'IBC' ? Math.round(60 + fill * 1000) : sel.mass,
                      cogHeight: 0.16 + 0.5 * fill * tankH,
                    });
                  }}
                >
                  {Math.round(fill * 100)} %
                </button>
              ))}
            </div>
          )}
          {isRolling(sel) && (() => {
            const reqG = rollDirection(sel) === 'lateral' ? 0.5 : 0.8;
            const th = itemRollThreshold(sel);
            const req = minWedgeHeight_mm(sel.cylinderRadius_m ?? sel.height / 2, reqG);
            return (
              <div className="row" style={{ marginTop: 8, alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <span className="small muted">
                  Rullande gods (8 §):{' '}
                  <strong>
                    {th === null ? 'klosshöjd okänd' : `tröskel ${th.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} g`}
                  </strong>{' '}
                  (krav ≥ {req} mm för {reqG.toLocaleString('sv-SE')} g)
                </span>
                {[
                  { lbl: '0 mm', w: 0, c: 0 },
                  { lbl: '100 mm', w: 100, c: 0 },
                  { lbl: '140 mm', w: 140, c: 0 },
                  { lbl: '200 mm', w: 200, c: 0 },
                  { lbl: 'Vagga 39°', w: 0, c: 39 },
                  { lbl: 'Okänd', w: null as number | null, c: 0 },
                ].map((opt) => (
                  <button
                    key={opt.lbl}
                    type="button"
                    className={`btn small ${
                      opt.c > 0
                        ? (sel.cradleAngle_deg ?? 0) >= 38
                          ? 'sel'
                          : ''
                        : opt.w === null
                          ? sel.wedgeHeight_mm === null && !(sel.cradleAngle_deg && sel.cradleAngle_deg > 0)
                            ? 'sel'
                            : ''
                          : sel.wedgeHeight_mm === opt.w && !(sel.cradleAngle_deg && sel.cradleAngle_deg > 0)
                            ? 'sel'
                            : ''
                    }`}
                    onClick={() => onUpdate(sel.id, { wedgeHeight_mm: opt.w, cradleAngle_deg: opt.c })}
                  >
                    {opt.lbl}
                  </button>
                ))}
              </div>
            );
          })()}
          <h3>Position (cm, från framstam / vänster vägg / golv)</h3>
          <div className="grid3">
            <Num label="Längs (cm)" value={sel.u} factor={100} onChange={(v) => tryPatch({ u: Math.round(v * 100) / 100 })} />
            <Num label="Sida (cm)" value={sel.v} factor={100} onChange={(v) => tryPatch({ v: Math.round(v * 100) / 100 })} />
            <Num label="Höjd (cm)" value={sel.w} factor={100} min={0} onChange={(v) => onUpdate(sel.id, { w: Math.max(0, Math.round(v * 100) / 100) })} />
          </div>
          <div className="row" style={{ marginTop: 8 }}>
            <label className="check">
              <input type="checkbox" checked={sel.fixed} onChange={(e) => onUpdate(sel.id, { fixed: e.target.checked })} /> Låst position (optimeraren flyttar inte)
            </label>
            <label className="check">
              <input type="checkbox" checked={sel.stackable} onChange={(e) => onUpdate(sel.id, { stackable: e.target.checked })} /> Stapelbar
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
