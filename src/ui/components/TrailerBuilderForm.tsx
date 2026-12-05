/**
 * Registreringsbevis-guide för att skapa nya egna släpprofiler (2-axlig centralaxelkärra,
 * 4-axligt 2+2 fullsläp eller 5-axligt 2+3 BK4-fullsläp).
 *
 * All logik, validering och provenienshantering ligger i ren TS i `src/vehicles/trailerBuilder.ts`.
 * Tomma valfria fält lämnas alltid `null` och redovisas som "kan inte fastställas".
 */
import { useMemo, useState } from 'react';
import {
  createCustomTrailerProfile,
  CUSTOM_TRAILER_TEMPLATES,
  customTrailerToDraft,
  defaultTrailerDraftForTemplate,
  updateCustomTrailerProfile,
  type CustomTrailerDraft,
  type CustomTrailerProfile,
  type CustomTrailerTemplateId,
} from '../../vehicles/trailerBuilder';
import { TrailerSideProfileSvg } from './TrailerSideProfileSvg';

type Tri = boolean | null;
const triVal = (v: Tri) => (v === null ? '' : v ? 'ja' : 'nej');
const parseTri = (s: string): Tri => (s === '' ? null : s === 'ja');

function parseNumOrNull(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

export function TrailerBuilderForm({
  existingTrailers,
  canAttach,
  initialTrailer = null,
  onCreated,
  onCancel,
}: {
  existingTrailers: readonly CustomTrailerProfile[];
  /** Om släpet kan kopplas direkt vid Kajport B (false på ren dragbil eller i låst uppdrag) */
  canAttach: boolean;
  /** Om angiven: redigeringsläge för befintlig egen släpprofil (bevarar id) */
  initialTrailer?: CustomTrailerProfile | null;
  onCreated: (trailer: CustomTrailerProfile) => void;
  onCancel: () => void;
}) {
  const isEditing = initialTrailer !== null;
  const [draft, setDraft] = useState<CustomTrailerDraft>(() =>
    initialTrailer ? customTrailerToDraft(initialTrailer) : defaultTrailerDraftForTemplate('center_axle_2'),
  );
  const [submitted, setSubmitted] = useState(false);

  const isFull = draft.template !== 'center_axle_2';
  const isTriple = draft.template === 'full_trailer_5';

  const patch = <K extends keyof CustomTrailerDraft>(key: K, value: CustomTrailerDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const selectTemplate = (tpl: CustomTrailerTemplateId) => {
    setDraft((prev) => {
      const next = defaultTrailerDraftForTemplate(tpl);
      return {
        ...next,
        registration: prev.registration,
        make: prev.make,
        model: prev.model,
        modelYear: prev.modelYear,
        bodyType: prev.bodyType,
      };
    });
  };

  const preview = useMemo(
    () =>
      initialTrailer
        ? updateCustomTrailerProfile(initialTrailer.id, draft, existingTrailers)
        : createCustomTrailerProfile(draft, existingTrailers),
    [initialTrailer, draft, existingTrailers],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (preview.trailer) {
      onCreated(preview.trailer);
    }
  };

  return (
    <form
      className="panel vb-card"
      onSubmit={handleSubmit}
      aria-label={isEditing ? `Redigera släp ${initialTrailer.registration}` : 'Skapa nytt släp'}
    >
      <div className="vb-head">
        <div>
          <h2>
            {isEditing
              ? `Redigera släp – ${initialTrailer.registration} (Registreringsbevis del 1)`
              : 'Nytt släp – Registreringsbevis-guide (Del 1)'}
          </h2>
          <p className="small muted" style={{ margin: '2px 0 0' }}>
            Fyll i de uppgifter du har från <strong>registreringsbevis del 1 för släpfordon</strong> och dragöglans typskylt.
            Alla valfria fält som lämnas tomma sparas som okända (<em>kan inte fastställas</em>) – inget hittas på.
          </p>
        </div>
        <button type="button" className="btn ghost small" onClick={onCancel}>
          Avbryt
        </button>
      </div>

      <h3>1. Släptyp</h3>
      <div className="vb-templates" role="radiogroup" aria-label="Släptyp">
        {CUSTOM_TRAILER_TEMPLATES.map((tpl) => {
          const active = draft.template === tpl.id;
          return (
            <button
              key={tpl.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`vb-tpl ${active ? 'sel' : ''}`}
              onClick={() => selectTemplate(tpl.id)}
            >
              <strong>{tpl.label}</strong>
              <span className="small muted">{tpl.description}</span>
            </button>
          );
        })}
      </div>

      <h3>2. Identitet</h3>
      <div className="dyn-grid">
        <label className="field">
          <span>Registreringsnummer *</span>
          <input
            type="text"
            value={draft.registration}
            placeholder="t.ex. SLX24A"
            maxLength={10}
            onChange={(e) => patch('registration', e.target.value.toUpperCase())}
          />
        </label>
        <label className="field">
          <span>Märke / Fabrikat *</span>
          <input
            type="text"
            value={draft.make}
            placeholder="t.ex. Kilafors, Närko, Krone"
            onChange={(e) => patch('make', e.target.value)}
          />
        </label>
        <label className="field">
          <span>Modell *</span>
          <input
            type="text"
            value={draft.model}
            placeholder="t.ex. SK-18, K4, Profi Liner"
            onChange={(e) => patch('model', e.target.value)}
          />
        </label>
        <label className="field">
          <span>Årsmodell</span>
          <input
            type="number"
            value={draft.modelYear ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('modelYear', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Påbyggnad / kaross</span>
          <input
            type="text"
            value={draft.bodyType ?? ''}
            placeholder="t.ex. Skåp, FNA-kylskåp, Flak"
            onChange={(e) => patch('bodyType', e.target.value || null)}
          />
        </label>
      </div>

      <h3>3. Mått &amp; axelgeometri (mm)</h3>
      <div className="dyn-grid">
        <label className="field">
          <span>Dragstångslängd ögla → skåp *</span>
          <input
            type="number"
            value={draft.drawbarLength_mm || ''}
            onChange={(e) => patch('drawbarLength_mm', parseNumOrNull(e.target.value) ?? 0)}
          />
        </label>
        {!isFull ? (
          <label className="field">
            <span>Dragögla → boggicentrum *</span>
            <input
              type="number"
              value={draft.hitchToAxle_mm || ''}
              onChange={(e) => patch('hitchToAxle_mm', parseNumOrNull(e.target.value) ?? 0)}
            />
          </label>
        ) : (
          <>
            <label className="field">
              <span>Dragögla → dollycentrum L_d *</span>
              <input
                type="number"
                value={draft.dollyHitchToAxle_mm ?? ''}
                onChange={(e) => patch('dollyHitchToAxle_mm', parseNumOrNull(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Vändkrans → {isTriple ? 'trippel' : 'bakboggi'} L_w *</span>
              <input
                type="number"
                value={draft.turntableToRearAxle_mm ?? ''}
                onChange={(e) => patch('turntableToRearAxle_mm', parseNumOrNull(e.target.value))}
              />
            </label>
          </>
        )}
        <label className="field">
          <span>{isTriple ? 'Axelsteg i boggi/trippel *' : 'Boggispridning (axelavstånd) *'}</span>
          <input
            type="number"
            value={draft.bogieSpread_mm || ''}
            onChange={(e) => patch('bogieSpread_mm', parseNumOrNull(e.target.value) ?? 0)}
          />
        </label>
        <label className="field">
          <span>Skåplängd utvändig *</span>
          <input
            type="number"
            value={draft.boxLength_mm || ''}
            onChange={(e) => patch('boxLength_mm', parseNumOrNull(e.target.value) ?? 0)}
          />
        </label>
        <label className="field">
          <span>Skåpbredd utvändig *</span>
          <input
            type="number"
            value={draft.boxWidth_mm || ''}
            onChange={(e) => patch('boxWidth_mm', parseNumOrNull(e.target.value) ?? 0)}
          />
        </label>
        <label className="field">
          <span>Totalhöjd (mm)</span>
          <input
            type="number"
            value={draft.boxHeight_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('boxHeight_mm', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Golvhöjd över mark (mm)</span>
          <input
            type="number"
            value={draft.floorHeight_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('floorHeight_mm', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Fri innerhöjd i skåp (mm)</span>
          <input
            type="number"
            value={draft.cargoHeight_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('cargoHeight_mm', parseNumOrNull(e.target.value))}
          />
        </label>
      </div>

      <h3>4. Vikter &amp; tekniska gränser (kg – lämna tomt om okänt)</h3>
      <div className="dyn-grid">
        <label className="field">
          <span>Tjänstevikt (fält G) *</span>
          <input
            type="number"
            value={draft.kerb_kg || ''}
            onChange={(e) => patch('kerb_kg', parseNumOrNull(e.target.value) ?? 0)}
          />
        </label>
        <label className="field">
          <span>Teknisk totalvikt (fält F.1)</span>
          <input
            type="number"
            value={draft.grossTechnical_kg ?? ''}
            placeholder="okänt (kan ej fastställas)"
            onChange={(e) => patch('grossTechnical_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Maxlast (kg)</span>
          <input
            type="number"
            value={draft.payloadMax_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('payloadMax_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Tekniskt axeltryck N.1–N.{isFull ? (isTriple ? '5' : '4') : '2'}</span>
          <input
            type="number"
            value={draft.techMaxPerAxle_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('techMaxPerAxle_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        {isFull && (
          <label className="field">
            <span>Tekniskt max dollyboggi</span>
            <input
              type="number"
              value={draft.techMaxFrontGroup_kg ?? ''}
              placeholder="okänt"
              onChange={(e) => patch('techMaxFrontGroup_kg', parseNumOrNull(e.target.value))}
            />
          </label>
        )}
        <label className="field">
          <span>Tekniskt max {isTriple ? 'trippelboggi' : 'bakboggi'}</span>
          <input
            type="number"
            value={draft.techMaxRearGroup_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('techMaxRearGroup_kg', parseNumOrNull(e.target.value))}
          />
        </label>
      </div>

      <h3>5. Dragögla (UNECE R55) &amp; utrustning (valfritt)</h3>
      <div className="dyn-grid">
        {isFull ? (
          <label className="field">
            <span>Dragöglans D-värde (kN)</span>
            <input
              type="number"
              step="0.5"
              value={draft.couplingD_kN ?? ''}
              placeholder="okänt"
              onChange={(e) => patch('couplingD_kN', parseNumOrNull(e.target.value))}
            />
          </label>
        ) : (
          <>
            <label className="field">
              <span>Dragöglans Dc-värde (kN)</span>
              <input
                type="number"
                step="0.5"
                value={draft.couplingDc_kN ?? ''}
                placeholder="okänt"
                onChange={(e) => patch('couplingDc_kN', parseNumOrNull(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Dragöglans V-värde (kN)</span>
              <input
                type="number"
                step="0.5"
                value={draft.couplingV_kN ?? ''}
                placeholder="okänt"
                onChange={(e) => patch('couplingV_kN', parseNumOrNull(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Max vertikal stödlast S (kg)</span>
              <input
                type="number"
                value={draft.maxVertical_kg ?? ''}
                placeholder="okänt"
                onChange={(e) => patch('maxVertical_kg', parseNumOrNull(e.target.value))}
              />
            </label>
          </>
        )}
        <label className="field">
          <span>Luftfjädring</span>
          <select value={triVal(draft.airSuspension)} onChange={(e) => patch('airSuspension', parseTri(e.target.value))}>
            <option value="">Okänt</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Tvillingmontage</span>
          <select value={triVal(draft.twinTyres)} onChange={(e) => patch('twinTyres', parseTri(e.target.value))}>
            <option value="">Okänt</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Bakdörrar</span>
          <select value={triVal(draft.accessRear)} onChange={(e) => patch('accessRear', parseTri(e.target.value))}>
            <option value="">Okänt</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Öppningsbar vänster sida</span>
          <select value={triVal(draft.accessLeft)} onChange={(e) => patch('accessLeft', parseTri(e.target.value))}>
            <option value="">Okänt</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Öppningsbar höger sida</span>
          <select value={triVal(draft.accessRight)} onChange={(e) => patch('accessRight', parseTri(e.target.value))}>
            <option value="">Okänt</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Bakgavellyft</span>
          <select value={triVal(draft.accessTailLift)} onChange={(e) => patch('accessTailLift', parseTri(e.target.value))}>
            <option value="">Okänt</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Däckdimension</span>
          <input
            type="text"
            value={draft.tyreSize ?? ''}
            placeholder="t.ex. 385/55 R22.5"
            onChange={(e) => patch('tyreSize', e.target.value || null)}
          />
        </label>
      </div>

      <h3>6. Förhandsgranskning – 2D-sidoprofil</h3>
      <TrailerSideProfileSvg spec={draft} />

      {submitted && preview.errors.length > 0 && (
        <div className="notice err" role="alert">
          {preview.errors.join(' ')}
        </div>
      )}

      <div className="vb-foot">
        <div className="small muted num">
          {preview.trailer ? (
            <>
              {isEditing ? 'Uppdaterad släpprofil: ' : 'Klar släpprofil: '}
              <strong>{preview.trailer.registration}</strong> · {preview.trailer.make}{' '}
              {preview.trailer.model} (tjänstevikt {preview.trailer.kerb_kg.toLocaleString('sv-SE')} kg, skåp{' '}
              {(preview.trailer.boxLength_mm / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m ×{' '}
              {(preview.trailer.boxWidth_mm / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m)
            </>
          ) : (
            <span>Fyll i obligatoriska fält (*) för att {isEditing ? 'spara ändringarna' : 'skapa släpprofilen'}.</span>
          )}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn ghost" onClick={onCancel}>
            Avbryt
          </button>
          <button type="submit" className="btn primary">
            {isEditing ? 'Spara ändringar' : canAttach ? 'Skapa & koppla släp' : 'Skapa & spara släp'}
          </button>
        </div>
      </div>
    </form>
  );
}
