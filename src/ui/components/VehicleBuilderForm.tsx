/**
 * Registreringsbevis-guide för att skapa nya egna fordonsprofiler (4×2, 6×2/6×2*4, 6×4 skåpbil eller 6×4 dragbil).
 * All logik och provenienshantering ligger i ren TS i `src/vehicles/builder.ts`.
 * Tomma valfria fält lämnas alltid `null` och redovisas som "kan inte fastställas".
 */
import { useMemo, useState } from 'react';
import {
  createCustomVehicleProfile,
  CUSTOM_VEHICLE_TEMPLATES,
  defaultDraftForTemplate,
  normalizeRegistration,
  type CustomVehicleDraft,
  type CustomVehicleTemplateId,
} from '../../vehicles/builder';
import { PLANNED_REGISTRATIONS } from '../../vehicles/registry';
import type { VehicleProfile } from '../../vehicles/types';

type Tri = boolean | null;
const triVal = (v: Tri) => (v === null ? '' : v ? 'ja' : 'nej');
const parseTri = (s: string): Tri => (s === '' ? null : s === 'ja');

function parseNumOrNull(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!s) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

export function VehicleBuilderForm({
  existingVehicles,
  onCreated,
  onCancel,
}: {
  existingVehicles: readonly VehicleProfile[];
  onCreated: (profile: VehicleProfile) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<CustomVehicleDraft>(() => defaultDraftForTemplate('6x2_rigid'));
  const [submitted, setSubmitted] = useState(false);

  const isTwoAxle = draft.template === '4x2_rigid';
  const isTractor = draft.template === '6x4_tractor';
  const is6x2 = draft.template === '6x2_rigid';

  const patch = <K extends keyof CustomVehicleDraft>(key: K, value: CustomVehicleDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const selectTemplate = (tpl: CustomVehicleTemplateId) => {
    setDraft((prev) => {
      const next = defaultDraftForTemplate(tpl);
      return {
        ...next,
        registration: prev.registration,
        make: prev.make,
        model: prev.model,
        modelYear: prev.modelYear,
      };
    });
  };

  const existingRegs = useMemo(
    () => new Set(existingVehicles.map((v) => normalizeRegistration(v.registration))),
    [existingVehicles],
  );
  const availablePlanned = useMemo(
    () => PLANNED_REGISTRATIONS.filter((r) => !existingRegs.has(r)),
    [existingRegs],
  );

  const preview = useMemo(
    () => createCustomVehicleProfile(draft, existingVehicles),
    [draft, existingVehicles],
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (preview.profile) {
      onCreated(preview.profile);
    }
  };

  const explicitTareSum = isTwoAxle
    ? draft.tareA1_kg !== null && draft.tareA2_kg !== null
      ? Math.round(draft.tareA1_kg + draft.tareA2_kg)
      : null
    : draft.tareA1_kg !== null && draft.tareA2_kg !== null && draft.tareA3_kg !== null
      ? Math.round(draft.tareA1_kg + draft.tareA2_kg + draft.tareA3_kg)
      : null;

  return (
    <form className="panel vb-card" onSubmit={handleSubmit} aria-label="Skapa nytt fordon">
      <div className="vb-head">
        <div>
          <h2>Nytt fordon – Registreringsbevis-guide</h2>
          <p className="small muted" style={{ margin: '2px 0 0' }}>
            Fyll i de uppgifter du har från <strong>registreringsbevis del 1</strong>. Alla valfria fält som lämnas tomma
            sparas som okända (<em>kan inte fastställas</em>) – inget hittas på.
          </p>
        </div>
        <button type="button" className="btn ghost small" onClick={onCancel}>
          Avbryt
        </button>
      </div>

      <h3>1. Grundkonfiguration</h3>
      <div className="vb-templates" role="radiogroup" aria-label="Chassityp">
        {CUSTOM_VEHICLE_TEMPLATES.map((tpl) => {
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
            placeholder="t.ex. EJM75C"
            maxLength={10}
            onChange={(e) => patch('registration', e.target.value.toUpperCase())}
          />
        </label>
        <label className="field">
          <span>Märke / Fabrikat *</span>
          <input
            type="text"
            value={draft.make}
            placeholder="t.ex. Volvo, Scania, Mercedes"
            onChange={(e) => patch('make', e.target.value)}
          />
        </label>
        <label className="field">
          <span>Modell *</span>
          <input
            type="text"
            value={draft.model}
            placeholder="t.ex. FH 500, R450, Actros"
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
            placeholder={isTractor ? 'Dragbil med vändskiva' : 't.ex. Isolerat skåp, flak'}
            onChange={(e) => patch('bodyType', e.target.value || null)}
          />
        </label>
      </div>
      {availablePlanned.length > 0 && (
        <div className="row small muted" style={{ marginBottom: 8, gap: 6, alignItems: 'center' }}>
          <span>Snabbval förberedda regnr:</span>
          {availablePlanned.map((reg) => (
            <button
              key={reg}
              type="button"
              className="btn ghost small"
              onClick={() => patch('registration', reg)}
            >
              {reg}
            </button>
          ))}
        </div>
      )}

      <h3>3. Axelavstånd &amp; yttermått (mm)</h3>
      <div className="dyn-grid">
        <label className="field">
          <span>Axelavstånd A1–A2 (fält L) *</span>
          <input
            type="number"
            value={draft.wheelbase_mm || ''}
            onChange={(e) => patch('wheelbase_mm', parseNumOrNull(e.target.value) ?? 0)}
          />
        </label>
        {!isTwoAxle && (
          <label className="field">
            <span>Boggiaxelavstånd A2–A3 *</span>
            <input
              type="number"
              value={draft.bogieSpacing_mm ?? ''}
              onChange={(e) => patch('bogieSpacing_mm', parseNumOrNull(e.target.value))}
            />
          </label>
        )}
        <label className="field">
          <span>Bakre överhäng (mm)</span>
          <input
            type="number"
            value={draft.rearOverhang_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('rearOverhang_mm', parseNumOrNull(e.target.value))}
          />
        </label>
        {isTractor && (
          <label className="field">
            <span>Vändskiva bakom A1 (mm)</span>
            <input
              type="number"
              value={draft.fifthWheelPos_mm ?? ''}
              placeholder="schablon: 450 mm framför boggi"
              onChange={(e) => patch('fifthWheelPos_mm', parseNumOrNull(e.target.value))}
            />
          </label>
        )}
        <label className="field">
          <span>Totallängd (mm)</span>
          <input
            type="number"
            value={draft.length_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('length_mm', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Totalbredd (mm)</span>
          <input
            type="number"
            value={draft.width_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('width_mm', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Totalhöjd (mm)</span>
          <input
            type="number"
            value={draft.height_mm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('height_mm', parseNumOrNull(e.target.value))}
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
          <span>Totalvikt (fält F.1)</span>
          <input
            type="number"
            value={draft.grossTechnical_kg ?? ''}
            placeholder="okänt"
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
          <span>Tekn. max A1 (fält N.1)</span>
          <input
            type="number"
            value={draft.techMaxA1_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('techMaxA1_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Tekn. max A2 (fält N.2)</span>
          <input
            type="number"
            value={draft.techMaxA2_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('techMaxA2_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        {!isTwoAxle && (
          <>
            <label className="field">
              <span>Tekn. max A3 (fält N.3)</span>
              <input
                type="number"
                value={draft.techMaxA3_kg ?? ''}
                placeholder="okänt"
                onChange={(e) => patch('techMaxA3_kg', parseNumOrNull(e.target.value))}
              />
            </label>
            <label className="field">
              <span>Tekn. max boggi (kg)</span>
              <input
                type="number"
                value={draft.techMaxBogie_kg ?? ''}
                placeholder="okänt"
                onChange={(e) => patch('techMaxBogie_kg', parseNumOrNull(e.target.value))}
              />
            </label>
          </>
        )}
      </div>

      <div className="dyn-grid">
        <label className="field">
          <span>Uppmätt tomvikt A1 (valfritt)</span>
          <input
            type="number"
            value={draft.tareA1_kg ?? ''}
            placeholder="schablon ur tjänstevikt"
            onChange={(e) => patch('tareA1_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Uppmätt tomvikt A2 (valfritt)</span>
          <input
            type="number"
            value={draft.tareA2_kg ?? ''}
            placeholder="schablon ur tjänstevikt"
            onChange={(e) => patch('tareA2_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        {!isTwoAxle && (
          <label className="field">
            <span>Uppmätt tomvikt A3 (valfritt)</span>
            <input
              type="number"
              value={draft.tareA3_kg ?? ''}
              placeholder="schablon ur tjänstevikt"
              onChange={(e) => patch('tareA3_kg', parseNumOrNull(e.target.value))}
            />
          </label>
        )}
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        {explicitTareSum !== null
          ? `Egna axeltomvikter summerar till ${explicitTareSum.toLocaleString('sv-SE')} kg (märks preliminära).`
          : 'Lämnas axeltomvikterna tomma fördelas tjänstevikten med en uppskattad schablon (estimated, ± 350 kg) som du kan vågkalibrera senare.'}
      </p>

      {!isTractor && (
        <>
          <h3>5. Lastutrymme &amp; öppningar</h3>
          <div className="dyn-grid">
            <label className="field">
              <span>Framstam bakom A1 (mm) *</span>
              <input
                type="number"
                value={draft.cargoFront_mm}
                onChange={(e) => patch('cargoFront_mm', parseNumOrNull(e.target.value) ?? 0)}
              />
            </label>
            <label className="field">
              <span>Lastlängd (mm) *</span>
              <input
                type="number"
                value={draft.cargoLength_mm || ''}
                onChange={(e) => patch('cargoLength_mm', parseNumOrNull(e.target.value) ?? 0)}
              />
            </label>
            <label className="field">
              <span>Innerbredd (mm) *</span>
              <input
                type="number"
                value={draft.cargoWidth_mm || ''}
                onChange={(e) => patch('cargoWidth_mm', parseNumOrNull(e.target.value) ?? 0)}
              />
            </label>
            <label className="field">
              <span>Innerhöjd (mm)</span>
              <input
                type="number"
                value={draft.cargoHeight_mm ?? ''}
                placeholder="okänt"
                onChange={(e) => patch('cargoHeight_mm', parseNumOrNull(e.target.value))}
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
          </div>
          <div className="dyn-grid">
            <label className="field">
              <span>Bakdörrar / bakport</span>
              <select value={triVal(draft.accessRear)} onChange={(e) => patch('accessRear', parseTri(e.target.value))}>
                <option value="">Okänt</option>
                <option value="ja">Ja</option>
                <option value="nej">Nej</option>
              </select>
            </label>
            <label className="field">
              <span>Öppningsbar vänstersida</span>
              <select value={triVal(draft.accessLeft)} onChange={(e) => patch('accessLeft', parseTri(e.target.value))}>
                <option value="">Okänt</option>
                <option value="ja">Ja</option>
                <option value="nej">Nej</option>
              </select>
            </label>
            <label className="field">
              <span>Öppningsbar högersida</span>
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
          </div>
        </>
      )}

      <h3>{isTractor ? '5' : '6'}. Axelutrustning, drivlina &amp; koppling (valfritt)</h3>
      <div className="dyn-grid">
        <label className="field">
          <span>Luftfjädring</span>
          <select value={triVal(draft.airSuspension)} onChange={(e) => patch('airSuspension', parseTri(e.target.value))}>
            <option value="">Okänt (kan inte fastställas)</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        <label className="field">
          <span>Tvillingmontage drivaxel</span>
          <select value={triVal(draft.twinTyresDrive)} onChange={(e) => patch('twinTyresDrive', parseTri(e.target.value))}>
            <option value="">Okänt (kan inte fastställas)</option>
            <option value="ja">Ja</option>
            <option value="nej">Nej</option>
          </select>
        </label>
        {is6x2 && (
          <>
            <label className="field">
              <span>Medstyrande stödaxel A3</span>
              <select value={triVal(draft.tagSteered)} onChange={(e) => patch('tagSteered', parseTri(e.target.value))}>
                <option value="">Okänt</option>
                <option value="ja">Ja (6×2*4)</option>
                <option value="nej">Nej (stel)</option>
              </select>
            </label>
            <label className="field">
              <span>Lyftbar stödaxel A3</span>
              <select
                value={draft.tagLiftable ? 'ja' : 'nej'}
                onChange={(e) => patch('tagLiftable', e.target.value === 'ja')}
              >
                <option value="ja">Ja</option>
                <option value="nej">Nej</option>
              </select>
            </label>
          </>
        )}
        <label className="field">
          <span>Märkeffekt kW (fält P.2)</span>
          <input
            type="number"
            value={draft.power_kW ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('power_kW', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Max vridmoment (Nm)</span>
          <input
            type="number"
            value={draft.torque_Nm ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('torque_Nm', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Motorbroms / VEB+ (kW)</span>
          <input
            type="number"
            value={draft.engineBrake_kW ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('engineBrake_kW', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Max släpvikt kg (fält O.1)</span>
          <input
            type="number"
            value={draft.maxTrailer_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('maxTrailer_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Max tågvikt kg (fält F.3)</span>
          <input
            type="number"
            value={draft.maxTrain_kg ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('maxTrain_kg', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Kopplingens D-värde (kN)</span>
          <input
            type="number"
            step="0.5"
            value={draft.couplingD_kN ?? ''}
            placeholder="okänt"
            onChange={(e) => patch('couplingD_kN', parseNumOrNull(e.target.value))}
          />
        </label>
        <label className="field">
          <span>Däckdimension fram</span>
          <input
            type="text"
            value={draft.tyreFront ?? ''}
            placeholder="t.ex. 385/55 R22.5"
            onChange={(e) => patch('tyreFront', e.target.value || null)}
          />
        </label>
        <label className="field">
          <span>Däckdimension bak</span>
          <input
            type="text"
            value={draft.tyreRear ?? ''}
            placeholder="t.ex. 315/70 R22.5"
            onChange={(e) => patch('tyreRear', e.target.value || null)}
          />
        </label>
      </div>

      {submitted && preview.errors.length > 0 && (
        <div className="notice err" role="alert">
          {preview.errors.join(' ')}
        </div>
      )}

      <div className="vb-foot">
        <div className="small muted num">
          {preview.profile ? (
            <>
              Klar profil: <strong>{preview.profile.registration}</strong> · {preview.profile.make} {preview.profile.model}{' '}
              {preview.profile.axleConfiguration} ({preview.profile.axles.length} axlar, tjänstevikt{' '}
              {preview.profile.weights.kerb_kg.toLocaleString('sv-SE')} kg)
            </>
          ) : (
            <span>Fyll i obligatoriska fält (*) för att skapa profilen.</span>
          )}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className="btn ghost" onClick={onCancel}>
            Avbryt
          </button>
          <button type="submit" className="btn primary">
            Skapa &amp; välj fordon
          </button>
        </div>
      </div>
    </form>
  );
}
