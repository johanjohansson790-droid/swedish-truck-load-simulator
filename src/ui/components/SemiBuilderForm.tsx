/**
 * Registreringsbevis-guide (Del 1) för att skapa eller redigera egna påhängsvagnar / semitrailers
 * och link-trailers (3-axlig 13,6 m, 2-axlig kort/city samt 3-axlig B-dubbel link).
 *
 * Principer (noll påhittad fordonsdata):
 *  - Samtliga valfria fält (F.1, maxlast, N.1–N.3, tekn. axelgrupp, max kingpintryck K,
 *    höjder, temperaturkontroll 2,60 m, luftfjädring, tvillingmontage, lyftbar 1:a axel,
 *    medstyrande sista axel, öppningar, däckdimension) lämnas som `null` ("okänt") om användaren inte fyller i dem.
 *  - Live 2D-sidoprofil (`SemiSideProfileSvg`) + live TrF 4 kap. 17/17 f § & TSFS 2025:17 måttindikator.
 */
import { useState } from 'react';
import {
  CUSTOM_SEMI_TEMPLATES,
  computeSemiLegalGeometryHints,
  createCustomSemiProfile,
  customSemiToDraft,
  defaultSemiDraftForTemplate,
  updateCustomSemiProfile,
  type CustomSemiDraft,
  type CustomSemiProfile,
  type CustomSemiTemplateId,
} from '../../vehicles/semiBuilder';
import { SemiSideProfileSvg } from './SemiSideProfileSvg';

const parseOptNum = (raw: string): number | null => {
  const t = raw.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const parseReqNum = (raw: string): number => {
  const t = raw.trim().replace(',', '.');
  if (!t) return NaN;
  return Number(t);
};

const triVal = (b: boolean | null): '' | 'yes' | 'no' => (b === true ? 'yes' : b === false ? 'no' : '');
const parseTri = (v: string): boolean | null => (v === 'yes' ? true : v === 'no' ? false : null);

export function SemiBuilderForm({
  existingSemis,
  initialSemi = null,
  onSave,
  onCancel,
}: {
  existingSemis: readonly CustomSemiProfile[];
  /** Om angiven öppnas formuläret i redigeringsläge (bevarar id och förifyller sparade fält). */
  initialSemi?: CustomSemiProfile | null;
  onSave: (semi: CustomSemiProfile, mode: 'create' | 'edit') => void;
  onCancel: () => void;
}) {
  const isEdit = initialSemi !== null;
  const [draft, setDraft] = useState<CustomSemiDraft>(() =>
    initialSemi ? customSemiToDraft(initialSemi) : defaultSemiDraftForTemplate('semi_3ax_136'),
  );
  const [errors, setErrors] = useState<string[]>([]);

  const isLink = draft.template === 'link_3ax';
  const hints = computeSemiLegalGeometryHints(draft);

  const selectTemplate = (tpl: CustomSemiTemplateId) => {
    const fresh = defaultSemiDraftForTemplate(tpl);
    setDraft((prev) => ({
      ...fresh,
      registration: prev.registration,
      make: prev.make,
      model: prev.model,
      modelYear: prev.modelYear,
    }));
    setErrors([]);
  };

  const submit = () => {
    const res = isEdit
      ? updateCustomSemiProfile(initialSemi.id, draft, existingSemis)
      : createCustomSemiProfile(draft, existingSemis);
    if (res.errors.length || !res.semi) {
      setErrors(res.errors);
      return;
    }
    setErrors([]);
    onSave(res.semi, isEdit ? 'edit' : 'create');
  };

  const optStr = (v: number | null) => (v === null ? '' : String(v));
  const reqStr = (v: number) => (Number.isFinite(v) ? String(v) : '');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="notice info small">
        <strong>
          {isEdit
            ? `Redigera egen påhängsvagn – ${initialSemi.registration}`
            : 'Registreringsbevis-guide (Del 1) – Egen påhängsvagn / semitrailer'}
          :
        </strong>{' '}
        Fyll i mått och vikter från påhängsvagnens registreringsbevis del 1. Alla valfria fält du lämnar tomma sparas som{' '}
        <em>okända</em> (<code>kan inte fastställas</code>) – simulatorn hittar aldrig på tekniska gränser eller
        TSFS 2025:17-utrustning.
      </div>

      {/* 1. Mallval */}
      <div>
        <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          1. Välj påhängsvagnstyp
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: 6 }}>
          {CUSTOM_SEMI_TEMPLATES.map((tpl) => {
            const active = draft.template === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => selectTemplate(tpl.id)}
                className={active ? 'primary' : ''}
                style={{ textAlign: 'left', padding: '7px 9px', lineHeight: 1.3 }}
              >
                <div style={{ fontWeight: 600, fontSize: 12 }}>{tpl.label}</div>
                <div style={{ fontSize: 10.5, opacity: 0.85, marginTop: 2 }}>{tpl.description}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Live 2D-sidoprofil + TrF/TSFS måttindikator */}
      <div>
        <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          Live 2D-sidoprofil &amp; TrF 4 kap. 17/17 f § / TSFS 2025:17-kontroll (uppdateras medan du skriver)
        </div>
        <SemiSideProfileSvg spec={draft} />
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            marginTop: 6,
            fontSize: 11,
          }}
        >
          <span
            className="badge"
            style={{
              background: hints.kingpinToRearOk ? 'rgba(34,197,94,0.16)' : 'rgba(239,68,68,0.2)',
              color: hints.kingpinToRearOk ? '#86efac' : '#fca5a5',
              padding: '2px 7px',
              borderRadius: 6,
            }}
          >
            {hints.kingpinToRearOk ? '✔' : '✖'} KP→bak: {hints.kingpinToRear_m.toFixed(2)} m (≤ 12,00 m)
          </span>
          <span
            className="badge"
            style={{
              background: hints.frontCornerRadiusOk ? 'rgba(34,197,94,0.16)' : 'rgba(239,68,68,0.2)',
              color: hints.frontCornerRadiusOk ? '#86efac' : '#fca5a5',
              padding: '2px 7px',
              borderRadius: 6,
            }}
          >
            {hints.frontCornerRadiusOk ? '✔' : '✖'} Hörnradie fram: {hints.frontCornerRadius_m.toFixed(2)} m (≤ 2,04 m)
          </span>
          <span
            className="badge"
            style={{
              background: hints.rearSemiMinOk ? 'rgba(34,197,94,0.16)' : 'rgba(245,158,11,0.2)',
              color: hints.rearSemiMinOk ? '#86efac' : '#fde68a',
              padding: '2px 7px',
              borderRadius: 6,
            }}
          >
            KP→B1: {hints.kingpinToFirstAxle_m.toFixed(2)} m ({hints.aDoubleFrontMinOk ? 'OK S1 & S2' : hints.rearSemiMinOk ? 'OK bakre S2 (≥6,2 m)' : '< 6,2 m'})
          </span>
          {hints.widthNeedsThermo && (
            <span
              className="badge"
              style={{
                background:
                  hints.widthStatus === 'ok'
                    ? 'rgba(34,197,94,0.16)'
                    : hints.widthStatus === 'over'
                      ? 'rgba(239,68,68,0.2)'
                      : 'rgba(245,158,11,0.2)',
                color: hints.widthStatus === 'ok' ? '#86efac' : hints.widthStatus === 'over' ? '#fca5a5' : '#fde68a',
                padding: '2px 7px',
                borderRadius: 6,
              }}
            >
              Bredd {hints.width_m.toFixed(2)} m:{' '}
              {hints.widthStatus === 'ok'
                ? '✔ 2,60 m temperaturkontrollerad'
                : hints.widthStatus === 'over'
                  ? '✖ Över 2,55 m utan temperaturkontroll'
                  : '? Ange temperaturkontroll nedan'}
            </span>
          )}
        </div>
      </div>

      {/* 2. Identitet */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 6 }}>
        <label style={{ fontSize: 11.5 }}>
          Regnr * (t.ex. SMX34A)
          <input
            aria-label="Registreringsnummer påhängsvagn"
            value={draft.registration}
            onChange={(e) => setDraft({ ...draft, registration: e.target.value.toUpperCase() })}
            placeholder="SMX34A"
            style={{ width: '100%', marginTop: 2 }}
          />
        </label>
        <label style={{ fontSize: 11.5 }}>
          Fabrikat * (D.1)
          <input
            aria-label="Fabrikat påhängsvagn"
            value={draft.make}
            onChange={(e) => setDraft({ ...draft, make: e.target.value })}
            placeholder="Krone / Schmitz / Ekeri"
            style={{ width: '100%', marginTop: 2 }}
          />
        </label>
        <label style={{ fontSize: 11.5 }}>
          Modell * (D.3)
          <input
            aria-label="Modell påhängsvagn"
            value={draft.model}
            onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            placeholder="Profi Liner / S.KO Cool"
            style={{ width: '100%', marginTop: 2 }}
          />
        </label>
        <label style={{ fontSize: 11.5 }}>
          Årsmodell (valfri)
          <input
            type="number"
            value={optStr(draft.modelYear)}
            onChange={(e) => setDraft({ ...draft, modelYear: parseOptNum(e.target.value) })}
            placeholder="t.ex. 2023"
            style={{ width: '100%', marginTop: 2 }}
          />
        </label>
        <label style={{ fontSize: 11.5 }}>
          Påbyggnadstyp (valfri)
          <input
            value={draft.bodyType ?? ''}
            onChange={(e) => setDraft({ ...draft, bodyType: e.target.value || null })}
            placeholder="Skåp / Kyl / Kapell"
            style={{ width: '100%', marginTop: 2 }}
          />
        </label>
      </div>

      {/* 3. Mått & kingpin-geometri */}
      <div>
        <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          2. Mått &amp; kingpin-geometri [mm]
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6 }}>
          <label style={{ fontSize: 11.5 }}>
            Skåplängd * [mm]
            <input
              aria-label="Skåplängd mm"
              type="number"
              value={reqStr(draft.boxLength_mm)}
              onChange={(e) => setDraft({ ...draft, boxLength_mm: parseReqNum(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Skåpbredd * [mm]
            <input
              aria-label="Skåpbredd mm"
              type="number"
              value={reqStr(draft.boxWidth_mm)}
              onChange={(e) => setDraft({ ...draft, boxWidth_mm: parseReqNum(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Främre överhäng (KP→fram) * [mm]
            <input
              aria-label="Främre överhäng från kingpin mm"
              type="number"
              value={reqStr(draft.frontOverhangFromHitch_mm)}
              onChange={(e) => setDraft({ ...draft, frontOverhangFromHitch_mm: parseReqNum(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Kingpin → axelgruppens mitt * [mm]
            <input
              aria-label="Kingpin till axelgrupp mm"
              type="number"
              value={reqStr(draft.hitchToAxle_mm)}
              onChange={(e) => setDraft({ ...draft, hitchToAxle_mm: parseReqNum(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Inbördes axelavstånd * [mm]
            <input
              aria-label="Inbördes axelavstånd mm"
              type="number"
              value={reqStr(draft.axleSpread_mm)}
              onChange={(e) => setDraft({ ...draft, axleSpread_mm: parseReqNum(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            {isLink ? 'KP → bakre vändskiva * [mm]' : 'KP → bakre koppling (valfri A-dubbel) [mm]'}
            <input
              aria-label="Kingpin till bakre koppling mm"
              type="number"
              value={optStr(draft.hitchToRearCoupling_mm)}
              onChange={(e) => setDraft({ ...draft, hitchToRearCoupling_mm: parseOptNum(e.target.value) })}
              placeholder={isLink ? '8450' : 'lämna tom om ej S1'}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Totalhöjd (valfri) [mm]
            <input
              type="number"
              value={optStr(draft.boxHeight_mm)}
              onChange={(e) => setDraft({ ...draft, boxHeight_mm: parseOptNum(e.target.value) })}
              placeholder="okänt"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Golvhöjd (valfri) [mm]
            <input
              type="number"
              value={optStr(draft.floorHeight_mm)}
              onChange={(e) => setDraft({ ...draft, floorHeight_mm: parseOptNum(e.target.value) })}
              placeholder="okänt"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Fri innerhöjd (valfri) [mm]
            <input
              type="number"
              value={optStr(draft.cargoHeight_mm)}
              onChange={(e) => setDraft({ ...draft, cargoHeight_mm: parseOptNum(e.target.value) })}
              placeholder="okänt"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
        </div>
      </div>

      {/* 4. Vikter & tekniska gränser */}
      <div>
        <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          3. Vikter &amp; tekniska maxgränser ur registreringsbevis del 1 [kg] (lämna tomt = &quot;kan inte fastställas&quot;)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6 }}>
          <label style={{ fontSize: 11.5 }}>
            Tjänstevikt (fält G) * [kg]
            <input
              aria-label="Tjänstevikt kg"
              type="number"
              value={reqStr(draft.kerb_kg)}
              onChange={(e) => setDraft({ ...draft, kerb_kg: parseReqNum(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Teknisk totalvikt (F.1, valfri) [kg]
            <input
              aria-label="Teknisk totalvikt F.1 kg"
              type="number"
              value={optStr(draft.grossTechnical_kg)}
              onChange={(e) => setDraft({ ...draft, grossTechnical_kg: parseOptNum(e.target.value) })}
              placeholder="t.ex. 39000"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Max lastvikt (valfri) [kg]
            <input
              type="number"
              value={optStr(draft.payloadMax_kg)}
              onChange={(e) => setDraft({ ...draft, payloadMax_kg: parseOptNum(e.target.value) })}
              placeholder="okänt"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Max axeltryck N.1–N.3 (valfri) [kg]
            <input
              type="number"
              value={optStr(draft.techMaxPerAxle_kg)}
              onChange={(e) => setDraft({ ...draft, techMaxPerAxle_kg: parseOptNum(e.target.value) })}
              placeholder="t.ex. 9000"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Tekn. max axelgrupp (valfri) [kg]
            <input
              type="number"
              value={optStr(draft.techMaxAxleGroup_kg)}
              onChange={(e) => setDraft({ ...draft, techMaxAxleGroup_kg: parseOptNum(e.target.value) })}
              placeholder="t.ex. 27000"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
          <label style={{ fontSize: 11.5 }}>
            Tekn. max kingpintryck K (valfri) [kg]
            <input
              type="number"
              value={optStr(draft.techMaxKingpin_kg)}
              onChange={(e) => setDraft({ ...draft, techMaxKingpin_kg: parseOptNum(e.target.value) })}
              placeholder="t.ex. 12000"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
        </div>
      </div>

      {/* 5. Utrustning & TSFS 2025:17 (tre-värda) */}
      <div>
        <div className="muted" style={{ fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
          4. Utrustning &amp; TSFS 2025:17 (tre-värda: Okänt / Ja / Nej)
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 6 }}>
          <label style={{ fontSize: 11.5 }}>
            Temperaturkontrollerad (2,60 m)
            <select
              aria-label="Temperaturkontrollerad 2,60 m"
              value={triVal(draft.isTemperatureControlled)}
              onChange={(e) => setDraft({ ...draft, isTemperatureControlled: parseTri(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            >
              <option value="">Okänt</option>
              <option value="yes">Ja (kyl/frys/värme, max 2,60 m)</option>
              <option value="no">Nej (standard, max 2,55 m)</option>
            </select>
          </label>
          <label style={{ fontSize: 11.5 }}>
            Lyftbar 1:a axel (TSFS 16/34 §)
            <select
              aria-label="Lyftbar första axel"
              value={triVal(draft.liftableFirstAxle)}
              onChange={(e) => setDraft({ ...draft, liftableFirstAxle: parseTri(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            >
              <option value="">Okänt</option>
              <option value="yes">Ja</option>
              <option value="no">Nej</option>
            </select>
          </label>
          <label style={{ fontSize: 11.5 }}>
            Medstyrande sista axel ≤ 30 km/h
            <select
              aria-label="Medstyrande sista axel"
              value={triVal(draft.steeredLastAxleUpTo30kmh)}
              onChange={(e) => setDraft({ ...draft, steeredLastAxleUpTo30kmh: parseTri(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            >
              <option value="">Okänt</option>
              <option value="yes">Ja</option>
              <option value="no">Nej</option>
            </select>
          </label>
          <label style={{ fontSize: 11.5 }}>
            Luftfjädring
            <select
              value={triVal(draft.airSuspension)}
              onChange={(e) => setDraft({ ...draft, airSuspension: parseTri(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            >
              <option value="">Okänt</option>
              <option value="yes">Ja</option>
              <option value="no">Nej</option>
            </select>
          </label>
          <label style={{ fontSize: 11.5 }}>
            Tvillingmontage
            <select
              value={triVal(draft.twinTyres)}
              onChange={(e) => setDraft({ ...draft, twinTyres: parseTri(e.target.value) })}
              style={{ width: '100%', marginTop: 2 }}
            >
              <option value="">Okänt</option>
              <option value="yes">Ja</option>
              <option value="no">Nej (singel/supersingel)</option>
            </select>
          </label>
          <label style={{ fontSize: 11.5 }}>
            Däckdimension (valfri)
            <input
              value={draft.tyreSize ?? ''}
              onChange={(e) => setDraft({ ...draft, tyreSize: e.target.value || null })}
              placeholder="t.ex. 385/65 R22.5"
              style={{ width: '100%', marginTop: 2 }}
            />
          </label>
        </div>
      </div>

      {errors.length > 0 && (
        <div className="notice over small" role="alert">
          <strong>Kontrollera uppgifterna:</strong>
          <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>
            {errors.map((err, idx) => (
              <li key={idx}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
        <button type="button" onClick={onCancel}>
          Avbryt
        </button>
        <button type="button" className="primary" onClick={submit}>
          {isEdit ? 'Spara ändringar' : 'Spara påhängsvagn'}
        </button>
      </div>
    </div>
  );
}
