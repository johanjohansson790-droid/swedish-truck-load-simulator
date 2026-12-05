/**
 * Hantering av egna återanvändbara godsmallar (CustomCargoPreset) i CargoPanel.
 * Låter användaren spara nuvarande valda kolli som mall, skapa nya mallar manuellt,
 * lägga till kollin ur sparade mallar till kajen eller ta bort mallar.
 */
import { useState } from 'react';
import {
  cargoItemToPresetDraft,
  createCustomCargoPreset,
  formatCargoPresetSummary,
  presetToCargoItem,
  updateCustomCargoPreset,
  validateCargoPresetDraft,
  type CustomCargoPreset,
  type CustomCargoPresetDraft,
} from '../../cargo/cargoPresets';
import { PALLET_TYPES, type CargoItem, type CargoKind, type TempZone } from '../../cargo/types';

export interface CargoPresetsBarProps {
  presets: readonly CustomCargoPreset[];
  selectedItem: CargoItem | null;
  onSavePreset: (preset: CustomCargoPreset) => void;
  onUpdatePreset?: (preset: CustomCargoPreset) => void;
  onDeletePreset: (id: string) => void;
  onSpawnFromPreset: (items: CargoItem[], presetName: string) => void;
}

const EMPTY_DRAFT: CustomCargoPresetDraft = {
  name: '',
  kind: 'EUR',
  length_mm: 1200,
  width_mm: 800,
  height_mm: 1200,
  mass_kg: 750,
  cogHeight_mm: 600,
  stackable: false,
  tempZone: 'ambient',
};

export function CargoPresetsBar({
  presets,
  selectedItem,
  onSavePreset,
  onUpdatePreset,
  onDeletePreset,
  onSpawnFromPreset,
}: CargoPresetsBarProps) {
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<CustomCargoPreset | null>(null);
  const [draft, setDraft] = useState<CustomCargoPresetDraft>(EMPTY_DRAFT);
  const [spawnCount, setSpawnCount] = useState(1);
  const [err, setErr] = useState<string | null>(null);

  const openFromSelected = () => {
    if (!selectedItem) return;
    setEditing(null);
    setDraft(cargoItemToPresetDraft(selectedItem));
    setErr(null);
    setFormOpen(true);
  };

  const openBlank = () => {
    setEditing(null);
    setDraft({ ...EMPTY_DRAFT });
    setErr(null);
    setFormOpen(true);
  };

  const openEdit = (p: CustomCargoPreset) => {
    setEditing(p);
    setDraft({
      name: p.name,
      kind: p.kind,
      length_mm: p.length_mm,
      width_mm: p.width_mm,
      height_mm: p.height_mm,
      mass_kg: p.mass_kg,
      cogHeight_mm: p.cogHeight_mm,
      stackable: p.stackable,
      tempZone: p.tempZone ?? 'ambient',
      liquidFill: p.liquidFill,
      rollAxis: p.rollAxis,
      cylinderRadius_mm: p.cylinderRadius_mm,
      wedgeHeight_mm: p.wedgeHeight_mm,
      cradleAngle_deg: p.cradleAngle_deg,
    });
    setErr(null);
    setFormOpen(true);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateCargoPresetDraft(draft);
    if (errs.length > 0) {
      setErr(errs[0]!);
      return;
    }
    try {
      if (editing && onUpdatePreset) {
        const updated = updateCustomCargoPreset(editing, draft);
        onUpdatePreset(updated);
      } else {
        const created = createCustomCargoPreset(draft);
        onSavePreset(created);
      }
      setEditing(null);
      setFormOpen(false);
      setErr(null);
    } catch (ex) {
      setErr((ex as Error).message);
    }
  };

  const spawn = (p: CustomCargoPreset) => {
    const n = Math.max(1, Math.min(40, Math.floor(spawnCount) || 1));
    const items = Array.from({ length: n }, (_, k) =>
      presetToCargoItem(p, { index: n > 1 ? k + 1 : undefined, loaded: false }),
    );
    onSpawnFromPreset(items, p.name);
  };

  return (
    <details className="quick" open={presets.length > 0 || formOpen}>
      <summary>Egna godsmallar ({presets.length})</summary>
      <div className="col" style={{ gap: 8, marginTop: 8 }}>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {selectedItem && (
            <button
              type="button"
              className="btn small"
              onClick={openFromSelected}
              title={`Spara "${selectedItem.name}" med mått, vikt och egenskaper som egen mall`}
            >
              ★ Spara &ldquo;{selectedItem.name}&rdquo; som mall
            </button>
          )}
          <button type="button" className="btn small" onClick={openBlank}>
            + Ny godsmall
          </button>
          {presets.length > 0 && (
            <label className="row small muted" style={{ gap: 4, marginLeft: 'auto', alignItems: 'center' }}>
              <span>Antal:</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={40}
                value={spawnCount}
                onChange={(e) => setSpawnCount(Math.max(1, Math.min(40, Number(e.target.value) || 1)))}
                aria-label="Antal kollin per mallklick"
                style={{ width: 54 }}
              />
            </label>
          )}
        </div>

        {formOpen && (
          <form className="panel" style={{ background: 'var(--panel-2)', padding: 10 }} onSubmit={handleSave}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <strong className="small">{editing ? `Redigera mall – ${editing.name}` : 'Spara egen godsmall'}</strong>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(false);
                }}
              >
                Avbryt
              </button>
            </div>
            <div className="grid2" style={{ gap: 8 }}>
              <label className="field">
                <span>Mallnamn</span>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="t.ex. Arla Kylpall 750 kg"
                  autoFocus
                />
              </label>
              <label className="field">
                <span>Typ</span>
                <select
                  value={draft.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as CargoKind;
                    const pt = PALLET_TYPES.find((x) => x.kind === nextKind);
                    setDraft({
                      ...draft,
                      kind: nextKind,
                      ...(pt
                        ? {
                            length_mm: Math.round(pt.length * 1000),
                            width_mm: Math.round(pt.width * 1000),
                            height_mm: Math.round((pt.height ?? 1.2) * 1000),
                            cogHeight_mm: Math.round(((pt.height ?? 1.2) * 1000) / 2),
                          }
                        : {}),
                    });
                  }}
                >
                  {PALLET_TYPES.map((p) => (
                    <option key={p.kind} value={p.kind}>
                      {p.name.replace(' (EPAL 1)', '')}
                    </option>
                  ))}
                  <option value="colli">Kolli (egna mått)</option>
                </select>
              </label>
            </div>
            <div className="grid4" style={{ gap: 6, marginTop: 6 }}>
              <label className="field">
                <span>Vikt (kg)</span>
                <input
                  type="number"
                  min={0}
                  max={40000}
                  value={draft.mass_kg}
                  onChange={(e) => setDraft({ ...draft, mass_kg: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
              <label className="field">
                <span>Längd (mm)</span>
                <input
                  type="number"
                  min={100}
                  max={13500}
                  value={draft.length_mm}
                  onChange={(e) => setDraft({ ...draft, length_mm: Math.max(100, Number(e.target.value) || 0) })}
                />
              </label>
              <label className="field">
                <span>Bredd (mm)</span>
                <input
                  type="number"
                  min={100}
                  max={2550}
                  value={draft.width_mm}
                  onChange={(e) => setDraft({ ...draft, width_mm: Math.max(100, Number(e.target.value) || 0) })}
                />
              </label>
              <label className="field">
                <span>Höjd (mm)</span>
                <input
                  type="number"
                  min={50}
                  max={4000}
                  value={draft.height_mm}
                  onChange={(e) => {
                    const h = Math.max(50, Number(e.target.value) || 50);
                    setDraft({ ...draft, height_mm: h, cogHeight_mm: Math.min(draft.cogHeight_mm, h) });
                  }}
                />
              </label>
            </div>
            <div className="row" style={{ gap: 10, marginTop: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <label className="field" style={{ width: 130 }}>
                <span>TP-höjd (mm)</span>
                <input
                  type="number"
                  min={10}
                  max={draft.height_mm}
                  value={draft.cogHeight_mm}
                  onChange={(e) => setDraft({ ...draft, cogHeight_mm: Math.max(10, Number(e.target.value) || 10) })}
                />
              </label>
              <label className="field" style={{ width: 130 }}>
                <span>Tempzon</span>
                <select
                  value={draft.tempZone ?? 'ambient'}
                  onChange={(e) => setDraft({ ...draft, tempZone: e.target.value as TempZone })}
                >
                  <option value="ambient">Normal</option>
                  <option value="chilled">Kyl</option>
                  <option value="frozen">Frys</option>
                  <option value="heated">Värme</option>
                </select>
              </label>
              <label className="check" style={{ marginTop: 14 }}>
                <input
                  type="checkbox"
                  checked={draft.stackable}
                  onChange={(e) => setDraft({ ...draft, stackable: e.target.checked })}
                />{' '}
                Stapelbar
              </label>
              <button type="submit" className="btn primary small" style={{ marginLeft: 'auto', marginTop: 14 }}>
                {editing ? 'Uppdatera mall' : 'Spara mall'}
              </button>
            </div>
            {err && (
              <div className="notice err" role="alert" style={{ marginTop: 6 }}>
                {err}
              </div>
            )}
          </form>
        )}

        {presets.length === 0 ? (
          <div className="small muted">
            Inga egna godsmallar sparade ännu. Markera ett kolli eller klicka &ldquo;+ Ny godsmall&rdquo; – dina mallar
            visas även direkt i kajens väljare och följer med i Åkeribackup.
          </div>
        ) : (
          <div className="col" style={{ gap: 4 }}>
            {presets.map((p) => (
              <div key={p.id} className="itemrow" style={{ cursor: 'default' }}>
                <span className="grow">
                  <strong>{p.name}</strong>{' '}
                  <span className="small muted num">{formatCargoPresetSummary(p)}</span>
                </span>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => spawn(p)}
                  title={`Lägg till ${spawnCount} st "${p.name}" på kajen`}
                >
                  + {spawnCount > 1 ? `${spawnCount}× ` : ''}Kaj
                </button>
                {onUpdatePreset && (
                  <button
                    type="button"
                    className="btn ghost small"
                    aria-label={`Redigera mall ${p.name}`}
                    title="Redigera mall"
                    onClick={() => openEdit(p)}
                  >
                    ✎
                  </button>
                )}
                <button
                  type="button"
                  className="btn ghost small"
                  aria-label={`Ta bort mall ${p.name}`}
                  title="Ta bort mall"
                  onClick={() => {
                    if (editing?.id === p.id) {
                      setEditing(null);
                      setFormOpen(false);
                    }
                    onDeletePreset(p.id);
                  }}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </details>
  );
}
