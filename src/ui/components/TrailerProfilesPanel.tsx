/**
 * Släpprofiler-fliken i Fordonsinfo-menyn:
 *  - Skapa nya egna släp ur registreringsbevis del 1 (TrailerBuilderForm)
 *  - Importera och exportera egna släpprofiler som JSON
 *  - Koppla ett eget släp vid Kajport B, duplicera under nytt regnr eller ta bort med inline-bekräftelse
 *  - Duplicera något av de 4 inbyggda antagna typsläpen som utgångspunkt för ett eget registrerat släp
 */
import { useRef, useState } from 'react';
import type { HctPresetId } from '../../physics/multiArticulation';
import { TRAILER_PRESETS } from '../../physics/trailer';
import { LOADABLE_TRAILERS, type LoadableTrailerId } from '../../trailerUnit';
import {
  BUILTIN_SEMI_LIST,
  CUSTOM_SEMI_TEMPLATES,
  duplicateBuiltinSemiAsCustom,
  duplicateCustomSemi,
  exportCustomSemiJson,
  parseCustomSemiJson,
  type BuiltinSemiSourceKey,
  type CustomSemiProfile,
} from '../../vehicles/semiBuilder';
import {
  CUSTOM_TRAILER_TEMPLATES,
  duplicateBuiltinTrailerAsCustom,
  duplicateCustomTrailer,
  exportCustomTrailerJson,
  parseCustomTrailerJson,
  type CustomTrailerProfile,
} from '../../vehicles/trailerBuilder';
import { SemiBuilderForm } from './SemiBuilderForm';
import { SemiSideProfileSvg } from './SemiSideProfileSvg';
import { TrailerBuilderForm } from './TrailerBuilderForm';
import { TrailerSideProfileSvg } from './TrailerSideProfileSvg';

const m2 = (mm: number) => (mm / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kgFmt = (kg: number) => `${Math.round(kg).toLocaleString('sv-SE')} kg`;

export function TrailerProfilesPanel({
  customTrailers,
  activeCustomTrailerId,
  canAttach,
  attachDisabledReason,
  onCreateTrailer,
  onUpdateTrailer,
  onAttachTrailer,
  onDeleteTrailer,
  customSemis = [],
  activeHctPresetId = null,
  activeCustomSemiIds = null,
  isTractor = false,
  initialSection = 'drawbar',
  onCreateSemi,
  onUpdateSemi,
  onAttachSemi,
  onAttachSemiToSlot,
  onDeleteSemi,
}: {
  customTrailers: readonly CustomTrailerProfile[];
  activeCustomTrailerId: string | null;
  canAttach: boolean;
  attachDisabledReason?: string;
  onCreateTrailer: (ct: CustomTrailerProfile, attachNow: boolean) => void;
  onUpdateTrailer?: (ct: CustomTrailerProfile) => void;
  onAttachTrailer: (ct: CustomTrailerProfile) => void;
  onDeleteTrailer: (id: string) => void;
  customSemis?: readonly CustomSemiProfile[];
  activeHctPresetId?: HctPresetId | null;
  activeCustomSemiIds?: Record<string, string> | null;
  isTractor?: boolean;
  initialSection?: 'drawbar' | 'semi';
  onCreateSemi?: (cs: CustomSemiProfile, attachNow: boolean) => void;
  onUpdateSemi?: (cs: CustomSemiProfile) => void;
  onAttachSemi?: (cs: CustomSemiProfile) => void;
  onAttachSemiToSlot?: (slotId: string, cs: CustomSemiProfile) => void;
  onDeleteSemi?: (id: string) => void;
}) {
  const [section, setSection] = useState<'drawbar' | 'semi'>(initialSection);
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingTrailerId, setEditingTrailerId] = useState<string | null>(null);
  const [toggledDrawings, setToggledDrawings] = useState<Record<string, boolean>>({});
  const [dupTarget, setDupTarget] = useState<{ kind: 'custom'; source: CustomTrailerProfile } | { kind: 'builtin'; presetId: LoadableTrailerId } | null>(null);
  const [dupReg, setDupReg] = useState('');
  const [dupErrors, setDupErrors] = useState<string[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Påhängsvagnar / Semi state
  const [showSemiBuilder, setShowSemiBuilder] = useState(false);
  const [editingSemiId, setEditingSemiId] = useState<string | null>(null);
  const [toggledSemiDrawings, setToggledSemiDrawings] = useState<Record<string, boolean>>({});
  const [dupSemiTarget, setDupSemiTarget] = useState<
    { kind: 'custom'; source: CustomSemiProfile } | { kind: 'builtin'; sourceKey: BuiltinSemiSourceKey; label: string } | null
  >(null);
  const [dupSemiReg, setDupSemiReg] = useState('');
  const [dupSemiErrors, setDupSemiErrors] = useState<string[]>([]);
  const [importSemiErrors, setImportSemiErrors] = useState<string[]>([]);
  const [confirmDeleteSemiId, setConfirmDeleteSemiId] = useState<string | null>(null);
  const semiFileRef = useRef<HTMLInputElement>(null);

  const editingTrailer = editingTrailerId ? customTrailers.find((t) => t.id === editingTrailerId) ?? null : null;
  const editingSemi = editingSemiId ? customSemis.find((s) => s.id === editingSemiId) ?? null : null;
  const isDrawingOpen = (ct: CustomTrailerProfile, isActive: boolean) =>
    ct.id in toggledDrawings ? Boolean(toggledDrawings[ct.id]) : isActive;
  const isSemiDrawingOpen = (cs: CustomSemiProfile, isActive: boolean) =>
    cs.id in toggledSemiDrawings ? Boolean(toggledSemiDrawings[cs.id]) : isActive;

  const tplLabel = (tplId: CustomTrailerProfile['template']) =>
    CUSTOM_TRAILER_TEMPLATES.find((t) => t.id === tplId)?.short ?? tplId;
  const semiTplLabel = (tplId: CustomSemiProfile['template']) =>
    CUSTOM_SEMI_TEMPLATES.find((t) => t.id === tplId)?.short ?? tplId;

  const handleDuplicateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dupTarget) return;
    const res =
      dupTarget.kind === 'custom'
        ? duplicateCustomTrailer(dupTarget.source, dupReg, customTrailers)
        : duplicateBuiltinTrailerAsCustom(dupTarget.presetId, dupReg, customTrailers);
    setDupErrors(res.errors);
    if (res.trailer) {
      onCreateTrailer(res.trailer, canAttach);
      setDupTarget(null);
      setDupReg('');
      setDupErrors([]);
    }
  };

  const handleDuplicateSemiSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dupSemiTarget) return;
    const res =
      dupSemiTarget.kind === 'custom'
        ? duplicateCustomSemi(dupSemiTarget.source, dupSemiReg, customSemis)
        : duplicateBuiltinSemiAsCustom(dupSemiTarget.sourceKey, dupSemiReg, customSemis);
    setDupSemiErrors(res.errors);
    if (res.semi) {
      onCreateSemi?.(res.semi, true);
      setDupSemiTarget(null);
      setDupSemiReg('');
      setDupSemiErrors([]);
    }
  };

  const handleExport = (ct: CustomTrailerProfile) => {
    const text = exportCustomTrailerJson(ct);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${ct.registration}_slap.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportSemi = (cs: CustomSemiProfile) => {
    const text = exportCustomSemiJson(cs);
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cs.registration}_semi.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const activeSlotsOfSemi = (semiId: string): string[] => {
    if (!activeCustomSemiIds) return [];
    return Object.entries(activeCustomSemiIds)
      .filter(([, id]) => id === semiId)
      .map(([slot]) => slot);
  };

  return (
    <div className="col">
      <div className="row" style={{ gap: 6, marginBottom: 4, flexWrap: 'wrap' }} role="tablist" aria-label="Släpkategori">
        <button
          type="button"
          role="tab"
          aria-selected={section === 'drawbar'}
          className={`btn small ${section === 'drawbar' ? 'primary' : ''}`}
          onClick={() => setSection('drawbar')}
        >
          Dragstångssläp ({customTrailers.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'semi'}
          className={`btn small ${section === 'semi' ? 'primary' : ''}`}
          onClick={() => setSection('semi')}
        >
          Påhängsvagnar / Semi ({customSemis.length})
        </button>
      </div>

      {section === 'semi' ? (
        <>
          <div className="panel vb-toolbar">
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                className={`btn ${showSemiBuilder ? 'ghost' : 'primary'}`}
                onClick={() => {
                  setShowSemiBuilder((s) => !s);
                  setEditingSemiId(null);
                  setDupSemiTarget(null);
                  setImportSemiErrors([]);
                }}
              >
                {showSemiBuilder ? 'Stäng påhängsvagnsguide' : '+ Ny påhängsvagn'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setImportSemiErrors([]);
                  semiFileRef.current?.click();
                }}
              >
                Importera påhängsvagn (JSON)…
              </button>
              <input
                ref={semiFileRef}
                type="file"
                accept="application/json"
                hidden
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  try {
                    const res = parseCustomSemiJson(await f.text(), customSemis);
                    setImportSemiErrors(res.errors);
                    if (res.semi) {
                      onCreateSemi?.(res.semi, true);
                      setShowSemiBuilder(false);
                    }
                  } catch (err) {
                    setImportSemiErrors([`Kunde inte läsa filen: ${(err as Error).message}`]);
                  }
                }}
              />
            </div>
            <div className="small muted">
              Egna påhängsvagnar &amp; B-dubbel-links sparas lokalt i webbläsaren (och följer med i Åkeribackup) och fungerar i
              16,9 m Semi, Nordisk 26 m, B-dubbel 25,4 m och 32–34,5 m A-dubbel med full TrF 4 kap. 17/17 f §, TSFS 2025:17,
              kontrollvägning, 3D-fysik, ruttläge och A4-lastblad.
            </div>
            {importSemiErrors.length > 0 && (
              <div className="notice err" role="alert">
                {importSemiErrors.join(' ')}
              </div>
            )}
            {dupSemiTarget && (
              <form className="vb-dup-bar" onSubmit={handleDuplicateSemiSubmit}>
                <div className="small">
                  <strong>
                    {dupSemiTarget.kind === 'custom'
                      ? `Duplicera ${dupSemiTarget.source.registration} (${dupSemiTarget.source.make} ${dupSemiTarget.source.model})`
                      : `Skapa egen påhängsvagn ur typfordon: ${dupSemiTarget.label}`}
                  </strong>{' '}
                  — ange nytt registreringsnummer.{' '}
                  {dupSemiTarget.kind === 'builtin'
                    ? 'Alla tekniska maxgränser, höjder och TSFS 2025:17-utrustningsval sätts till okända (null).'
                    : 'Eventuella verifierade/uppmätta fält nedgraderas automatiskt till preliminära.'}
                </div>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    type="text"
                    value={dupSemiReg}
                    placeholder="Nytt regnr (t.ex. SMX34A)"
                    maxLength={10}
                    autoFocus
                    onChange={(e) => setDupSemiReg(e.target.value.toUpperCase())}
                  />
                  <button type="submit" className="btn primary small">
                    Skapa påhängsvagn
                  </button>
                  <button
                    type="button"
                    className="btn ghost small"
                    onClick={() => {
                      setDupSemiTarget(null);
                      setDupSemiReg('');
                      setDupSemiErrors([]);
                    }}
                  >
                    Avbryt
                  </button>
                </div>
                {dupSemiErrors.length > 0 && (
                  <div className="notice err" role="alert">
                    {dupSemiErrors.join(' ')}
                  </div>
                )}
              </form>
            )}
          </div>

          {showSemiBuilder && (
            <SemiBuilderForm
              existingSemis={customSemis}
              onSave={(cs) => {
                onCreateSemi?.(cs, true);
                setShowSemiBuilder(false);
              }}
              onCancel={() => setShowSemiBuilder(false)}
            />
          )}

          {editingSemi && (
            <SemiBuilderForm
              key={`edit-semi-${editingSemi.id}`}
              existingSemis={customSemis}
              initialSemi={editingSemi}
              onSave={(cs) => {
                onUpdateSemi?.(cs);
                setEditingSemiId(null);
              }}
              onCancel={() => setEditingSemiId(null)}
            />
          )}

          <div className="panel">
            <h2>Dina egna påhängsvagnar ({customSemis.length})</h2>
            {customSemis.length === 0 ? (
              <p className="small muted">
                Du har inga egna påhängsvagnar ännu. Klicka <strong>+ Ny påhängsvagn</strong> ovan för att lägga in din
                semitrailer eller B-dubbel-link från registreringsbevis del 1, eller duplicera ett av typfordonen nedan.
              </p>
            ) : (
              <div className="tp-list">
                {customSemis.map((cs) => {
                  const slots = activeSlotsOfSemi(cs.id);
                  const isActive = slots.length > 0;
                  const confirming = confirmDeleteSemiId === cs.id;
                  const drawingOpen = isSemiDrawingOpen(cs, isActive);
                  const isEditingThis = editingSemiId === cs.id;
                  const isLink = cs.template === 'link_3ax';
                  return (
                    <div key={cs.id} className={`tp-card ${isActive ? 'active' : ''}`}>
                      <div className="tp-card-head">
                        <div>
                          <strong>{cs.registration}</strong> · {cs.make} {cs.model}
                          {cs.modelYear ? ` (${cs.modelYear})` : ''}
                          <span className="chip" style={{ marginLeft: 8 }}>
                            {semiTplLabel(cs.template)}
                          </span>
                          {cs.isTemperatureControlled === true && (
                            <span className="chip" style={{ marginLeft: 6 }}>
                              Kyl/2,60 m
                            </span>
                          )}
                          {isActive && (
                            <span className="chip prov-verified" style={{ marginLeft: 6 }}>
                              Kopplad ({slots.join(', ')})
                            </span>
                          )}
                        </div>
                        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                          {onAttachSemi && (
                            <button
                              type="button"
                              className={`btn small ${isActive ? 'ghost' : 'primary'}`}
                              disabled={isLink && !isTractor}
                              title={isLink && !isTractor ? 'B-dubbel link kräver dragbil med vändskiva' : undefined}
                              onClick={() => onAttachSemi(cs)}
                            >
                              {isLink
                                ? 'Koppla i B-dubbel (L1)'
                                : isTractor
                                  ? 'Koppla som 16,9 m Semi'
                                  : 'Koppla i Nordisk 26 m'}
                            </button>
                          )}
                          {onAttachSemiToSlot && activeHctPresetId === 'adouble34' && !isLink && (
                            <>
                              <button type="button" className="btn small" onClick={() => onAttachSemiToSlot('S1', cs)}>
                                Sätt som S1
                              </button>
                              <button type="button" className="btn small" onClick={() => onAttachSemiToSlot('S2', cs)}>
                                Sätt som S2
                              </button>
                            </>
                          )}
                          {onAttachSemiToSlot && activeHctPresetId === 'bdouble32' && !isLink && (
                            <button type="button" className="btn small" onClick={() => onAttachSemiToSlot('S2', cs)}>
                              Sätt som S2
                            </button>
                          )}
                          {onUpdateSemi && (
                            <button
                              type="button"
                              className={`btn small ${isEditingThis ? 'primary' : ''}`}
                              onClick={() => {
                                setEditingSemiId((prev) => (prev === cs.id ? null : cs.id));
                                setShowSemiBuilder(false);
                                setDupSemiTarget(null);
                                setConfirmDeleteSemiId(null);
                              }}
                            >
                              {isEditingThis ? 'Stäng redigering' : 'Redigera'}
                            </button>
                          )}
                          <button
                            type="button"
                            className={`btn small ${drawingOpen ? 'primary' : 'ghost'}`}
                            onClick={() => setToggledSemiDrawings((prev) => ({ ...prev, [cs.id]: !drawingOpen }))}
                          >
                            {drawingOpen ? 'Dölj 2D' : '2D-ritning'}
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => {
                              setDupSemiTarget({ kind: 'custom', source: cs });
                              setDupSemiReg('');
                              setDupSemiErrors([]);
                              setShowSemiBuilder(false);
                              setEditingSemiId(null);
                            }}
                          >
                            Duplicera
                          </button>
                          <button type="button" className="btn small" onClick={() => handleExportSemi(cs)}>
                            Exportera JSON
                          </button>
                          {confirming ? (
                            <>
                              <button
                                type="button"
                                className="btn small"
                                style={{ background: 'var(--bad)', color: '#fff', borderColor: 'var(--bad)' }}
                                onClick={() => {
                                  onDeleteSemi?.(cs.id);
                                  setConfirmDeleteSemiId(null);
                                }}
                              >
                                Bekräfta borttagning
                              </button>
                              <button
                                type="button"
                                className="btn ghost small"
                                onClick={() => setConfirmDeleteSemiId(null)}
                              >
                                Avbryt
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn ghost small"
                              onClick={() => setConfirmDeleteSemiId(cs.id)}
                            >
                              Ta bort
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="small muted" style={{ marginTop: 4 }}>
                        Skåp {m2(cs.boxLength_mm)} × {m2(cs.boxWidth_mm)} m · Tjänstevikt {kgFmt(cs.kerb_kg)} · F.1:{' '}
                        {cs.grossTechnical_kg !== null ? kgFmt(cs.grossTechnical_kg) : 'kan inte fastställas'} · KP→axel{' '}
                        {m2(cs.hitchToAxle_mm)} m
                      </div>
                      {drawingOpen && (
                        <div style={{ marginTop: 8 }}>
                          <SemiSideProfileSvg spec={cs} compact />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="panel">
            <h2>Inbyggda typpåhängsvagnar (antagna – ej registrerade fordon)</h2>
            <div className="tp-list">
              {BUILTIN_SEMI_LIST.map((b) => (
                <div key={b.key} className="tp-card">
                  <div className="tp-card-head">
                    <div>
                      <strong>{b.label}</strong>
                      <span className="chip prov-estimated" style={{ marginLeft: 8 }}>
                        Typfordon
                      </span>
                    </div>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => {
                        setDupSemiTarget({ kind: 'builtin', sourceKey: b.key, label: b.label });
                        setDupSemiReg('');
                        setDupSemiErrors([]);
                        setShowSemiBuilder(false);
                        setEditingSemiId(null);
                      }}
                    >
                      Duplicera som egen påhängsvagn
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : (
        <>
          <div className="panel vb-toolbar">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn ${showBuilder ? 'ghost' : 'primary'}`}
            onClick={() => {
              setShowBuilder((s) => !s);
              setEditingTrailerId(null);
              setDupTarget(null);
              setImportErrors([]);
            }}
          >
            {showBuilder ? 'Stäng släpguide' : '+ Nytt släp'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setImportErrors([]);
              fileRef.current?.click();
            }}
          >
            Importera släpprofil (JSON)…
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                const res = parseCustomTrailerJson(await f.text(), customTrailers);
                setImportErrors(res.errors);
                if (res.trailer) {
                  onCreateTrailer(res.trailer, canAttach);
                  setShowBuilder(false);
                }
              } catch (err) {
                setImportErrors([`Kunde inte läsa filen: ${(err as Error).message}`]);
              }
            }}
          />
        </div>
        <div className="small muted">
          Egna släpprofiler sparas lokalt i webbläsaren och kan kopplas vid Kajport B, analyseras mot svenska viktregler
          (TrF 4 kap. 12–13 §§ + UNECE R55 dragögla), vägas, provköras i 3D/ruttläge och skrivas ut på A4-lastbladet.
        </div>
        {importErrors.length > 0 && (
          <div className="notice err" role="alert">
            {importErrors.join(' ')}
          </div>
        )}
        {dupTarget && (
          <form className="vb-dup-bar" onSubmit={handleDuplicateSubmit}>
            <div className="small">
              <strong>
                {dupTarget.kind === 'custom'
                  ? `Duplicera ${dupTarget.source.registration} (${dupTarget.source.make} ${dupTarget.source.model})`
                  : `Skapa eget släp ur typsläp: ${TRAILER_PRESETS[dupTarget.presetId].label}`}
              </strong>
              {' '}— ange nytt registreringsnummer.{' '}
              {dupTarget.kind === 'builtin'
                ? 'Alla tekniska maxgränser och dragöglevärden sätts till okända (null) så inget typsläpsantagande kopieras.'
                : 'Eventuella verifierade/uppmätta fält nedgraderas automatiskt till preliminära.'}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                value={dupReg}
                placeholder="Nytt regnr (t.ex. SLX24A)"
                maxLength={10}
                autoFocus
                onChange={(e) => setDupReg(e.target.value.toUpperCase())}
              />
              <button type="submit" className="btn primary small">
                Skapa släpprofil
              </button>
              <button
                type="button"
                className="btn ghost small"
                onClick={() => {
                  setDupTarget(null);
                  setDupReg('');
                  setDupErrors([]);
                }}
              >
                Avbryt
              </button>
            </div>
            {dupErrors.length > 0 && (
              <div className="notice err" role="alert">
                {dupErrors.join(' ')}
              </div>
            )}
          </form>
        )}
      </div>

      {showBuilder && (
        <TrailerBuilderForm
          existingTrailers={customTrailers}
          canAttach={canAttach}
          onCreated={(ct) => {
            onCreateTrailer(ct, canAttach);
            setShowBuilder(false);
          }}
          onCancel={() => setShowBuilder(false)}
        />
      )}

      {editingTrailer && (
        <TrailerBuilderForm
          key={`edit-${editingTrailer.id}`}
          existingTrailers={customTrailers}
          canAttach={canAttach}
          initialTrailer={editingTrailer}
          onCreated={(ct) => {
            if (onUpdateTrailer) onUpdateTrailer(ct);
            else onCreateTrailer(ct, false);
            setEditingTrailerId(null);
          }}
          onCancel={() => setEditingTrailerId(null)}
        />
      )}

      <div className="panel">
        <h2>Dina egna släpprofiler ({customTrailers.length})</h2>
        {customTrailers.length === 0 ? (
          <p className="small muted">
            Du har inga egna släpprofiler ännu. Klicka <strong>+ Nytt släp</strong> ovan för att lägga in ditt släp från
            registreringsbevis del 1, eller välj <strong>Duplicera som eget släp</strong> på ett av typsläpen nedan.
          </p>
        ) : (
          <div className="tp-list">
            {customTrailers.map((ct) => {
              const isActive = ct.id === activeCustomTrailerId;
              const confirming = confirmDeleteId === ct.id;
              const drawingOpen = isDrawingOpen(ct, isActive);
              const isEditingThis = editingTrailerId === ct.id;
              return (
                <div key={ct.id} className={`tp-card ${isActive ? 'active' : ''}`}>
                  <div className="tp-card-head">
                    <div>
                      <strong>{ct.registration}</strong> · {ct.make} {ct.model}
                      {ct.modelYear ? ` (${ct.modelYear})` : ''}
                      <span className="chip" style={{ marginLeft: 8 }}>
                        {tplLabel(ct.template)}
                      </span>
                      {isActive && (
                        <span className="chip prov-verified" style={{ marginLeft: 6 }}>
                          Tillkopplat (Kaj B)
                        </span>
                      )}
                    </div>
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className={`btn small ${isActive ? 'ghost' : 'primary'}`}
                        disabled={!canAttach || isActive}
                        title={
                          isActive
                            ? 'Redan tillkopplat vid Kajport B'
                            : !canAttach
                              ? (attachDisabledReason ?? 'Kan inte koppla släp i detta läge')
                              : `Koppla ${ct.registration} vid Kajport B`
                        }
                        onClick={() => onAttachTrailer(ct)}
                      >
                        {isActive ? 'Tillkopplat' : 'Koppla vid Kajport B'}
                      </button>
                      <button
                        type="button"
                        className={`btn small ${isEditingThis ? 'on' : ''}`}
                        onClick={() => {
                          setEditingTrailerId(isEditingThis ? null : ct.id);
                          setShowBuilder(false);
                          setDupTarget(null);
                          setConfirmDeleteId(null);
                        }}
                      >
                        {isEditingThis ? 'Stäng redigering' : 'Redigera'}
                      </button>
                      <button
                        type="button"
                        className={`btn small ${drawingOpen ? 'on' : ''}`}
                        onClick={() =>
                          setToggledDrawings((prev) => ({ ...prev, [ct.id]: !drawingOpen }))
                        }
                      >
                        {drawingOpen ? 'Dölj 2D-ritning' : '2D-ritning'}
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          setDupTarget({ kind: 'custom', source: ct });
                          setDupReg('');
                          setDupErrors([]);
                          setShowBuilder(false);
                          setEditingTrailerId(null);
                        }}
                      >
                        Duplicera
                      </button>
                      <button type="button" className="btn small" onClick={() => handleExport(ct)}>
                        Exportera JSON
                      </button>
                      {!confirming ? (
                        <button
                          type="button"
                          className="btn danger small"
                          onClick={() => setConfirmDeleteId(ct.id)}
                        >
                          Ta bort
                        </button>
                      ) : (
                        <>
                          <span className="small err">Ta bort {ct.registration}?</span>
                          <button
                            type="button"
                            className="btn danger small"
                            onClick={() => {
                              setConfirmDeleteId(null);
                              if (editingTrailerId === ct.id) setEditingTrailerId(null);
                              onDeleteTrailer(ct.id);
                            }}
                          >
                            Ja, ta bort
                          </button>
                          <button
                            type="button"
                            className="btn ghost small"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Avbryt
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="tp-meta small muted num">
                    <span>Tjänstevikt: <strong>{kgFmt(ct.kerb_kg)}</strong></span>
                    <span>
                      Tekn. totalvikt (F.1):{' '}
                      <strong>{ct.grossTechnical_kg != null ? kgFmt(ct.grossTechnical_kg) : 'kan inte fastställas'}</strong>
                    </span>
                    <span>
                      Skåp: <strong>{m2(ct.boxLength_mm)} m × {m2(ct.boxWidth_mm)} m</strong>
                      {ct.cargoHeight_mm != null ? ` · innerhöjd ${m2(ct.cargoHeight_mm)} m` : ''}
                    </span>
                    <span>Boggispridning: <strong>{m2(ct.bogieSpread_mm)} m</strong></span>
                    {(ct.couplingD_kN != null || ct.couplingDc_kN != null || ct.couplingV_kN != null || ct.maxVertical_kg != null) && (
                      <span>
                        Dragögla:{' '}
                        {[
                          ct.couplingD_kN != null ? `D ${ct.couplingD_kN} kN` : null,
                          ct.couplingDc_kN != null ? `Dc ${ct.couplingDc_kN} kN` : null,
                          ct.couplingV_kN != null ? `V ${ct.couplingV_kN} kN` : null,
                          ct.maxVertical_kg != null ? `S ${kgFmt(ct.maxVertical_kg)}` : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
                  </div>
                  {drawingOpen && <TrailerSideProfileSvg spec={ct} compact />}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="panel">
        <h3>Inbyggda antagna typsläp (referensmallar – ej registrerade fordon)</h3>
        <div className="tp-list">
          {LOADABLE_TRAILERS.map((pid) => {
            const sp = TRAILER_PRESETS[pid];
            return (
              <div key={pid} className="tp-card builtin">
                <div className="tp-card-head">
                  <div>
                    <strong>{sp.label}</strong>
                    <span className="small muted" style={{ marginLeft: 8 }}>
                      Skåp {sp.boxLength_m.toFixed(1).replace('.', ',')} m × {sp.boxWidth_m.toFixed(2).replace('.', ',')} m · spridning{' '}
                      {sp.bogieSpread_m.toFixed(2).replace('.', ',')} m
                    </span>
                  </div>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setDupTarget({ kind: 'builtin', presetId: pid });
                      setDupReg('');
                      setDupErrors([]);
                      setShowBuilder(false);
                    }}
                  >
                    Duplicera som eget släp
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
        </>
      )}
    </div>
  );
}
