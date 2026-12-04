import { useRef, useState } from 'react';
import { validateProfile } from '../../vehicles/adapter';
import { duplicateVehicleProfile } from '../../vehicles/builder';
import { isBuiltinVehicleId, MANUAL_SOURCE, parseProfileJson, PLANNED_REGISTRATIONS } from '../../vehicles/registry';
import type { ProvenanceStatus, VehicleAxleProfile, VehicleProfile } from '../../vehicles/types';
import { downloadJson } from '../../state/store';
import { provText } from './format';
import { VehicleBuilderForm } from './VehicleBuilderForm';

type Tri = boolean | null;
const triVal = (v: Tri) => (v === null ? '' : v ? 'ja' : 'nej');
const parseTri = (s: string): Tri => (s === '' ? null : s === 'ja');

export function VehiclePanel({
  vehicle,
  vehicles = [],
  onChange,
  onReset,
  onImport,
  onCreate,
  onDelete,
}: {
  vehicle: VehicleProfile;
  vehicles?: readonly VehicleProfile[];
  onChange: (p: VehicleProfile) => void;
  onReset: () => void;
  onImport: (p: VehicleProfile) => void;
  onCreate?: (p: VehicleProfile) => void;
  onDelete?: (vehicleId: string) => void;
}) {
  const [errors, setErrors] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showBuilder, setShowBuilder] = useState(false);
  const [showDuplicate, setShowDuplicate] = useState(false);
  const [dupReg, setDupReg] = useState('');
  const [dupErrors, setDupErrors] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const isBuiltin = isBuiltinVehicleId(vehicle.id);
  const allVehicles = vehicles.length ? vehicles : [vehicle];
  const handleCreate = onCreate ?? onImport;

  const patch = (f: (p: VehicleProfile) => void, provKey?: string, status: ProvenanceStatus = 'preliminary') => {
    const p = JSON.parse(JSON.stringify(vehicle)) as VehicleProfile;
    f(p);
    if (provKey) p.provenance[provKey] = { ...(p.provenance[provKey] ?? {}), status, source: MANUAL_SOURCE };
    const e = validateProfile(p);
    setErrors(e);
    if (!e.length) onChange(p);
  };
  const axPatch = (id: string, f: (a: VehicleAxleProfile) => void, key: string) =>
    patch((p) => f(p.axles.find((a) => a.id === id)!), `axles.${id}.${key}`);

  const numIn = (value: number | null, onSet: (v: number | null) => void, allowNull = false) => (
    // Okontrollerat fält som sparas vid fokusbyte/Enter, så att ofullständiga mellanvärden inte valideras.
    <input
      type="number"
      key={String(value)}
      defaultValue={value ?? ''}
      placeholder={allowNull ? 'okänt' : ''}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      onBlur={(e) => {
        if (e.target.value === '' && allowNull) return onSet(null);
        const v = parseFloat(e.target.value);
        if (Number.isFinite(v) && v !== value) onSet(v);
      }}
    />
  );
  const bogieIdx = vehicle.groups.findIndex((g) => g.axleIds.length >= 2);
  const bogie = bogieIdx >= 0 ? vehicle.groups[bogieIdx] : null;
  const [ga, gb] = bogie ? bogie.axleIds : [undefined, undefined];

  const handleDuplicateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = duplicateVehicleProfile(vehicle, dupReg, allVehicles);
    setDupErrors(res.errors);
    if (res.profile) {
      handleCreate(res.profile);
      setShowDuplicate(false);
      setDupReg('');
      setDupErrors([]);
    }
  };

  return (
    <div className="col">
      <div className="panel vb-toolbar">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={`btn ${showBuilder ? 'ghost' : 'primary'}`}
            onClick={() => {
              setShowBuilder((s) => !s);
              setShowDuplicate(false);
            }}
          >
            {showBuilder ? 'Stäng fordonsguide' : '+ Nytt fordon'}
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setShowDuplicate((s) => !s);
              setShowBuilder(false);
              setDupErrors([]);
            }}
          >
            Duplicera profil
          </button>
          {!isBuiltin && onDelete && (
            !confirmDelete ? (
              <button
                type="button"
                className="btn danger"
                onClick={() => setConfirmDelete(true)}
              >
                Ta bort egen profil
              </button>
            ) : (
              <>
                <span className="small err">Ta bort {vehicle.registration} permanent?</span>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete(vehicle.id);
                  }}
                >
                  Ja, ta bort
                </button>
                <button type="button" className="btn ghost" onClick={() => setConfirmDelete(false)}>
                  Avbryt
                </button>
              </>
            )
          )}
        </div>
        {showDuplicate && (
          <form className="vb-dup-bar" onSubmit={handleDuplicateSubmit}>
            <div className="small muted">
              Skapar en kopia av <strong>{vehicle.registration}</strong> under nytt registreringsnummer. Tidigare verifierade
              och uppmätta värden nedgraderas automatiskt till <em>preliminära</em> och VIN/tillverkningsmånad rensas.
            </div>
            <div className="row" style={{ gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="field" style={{ maxWidth: 220 }}>
                <span>Nytt registreringsnummer</span>
                <input
                  type="text"
                  value={dupReg}
                  placeholder="t.ex. EJM75C"
                  maxLength={10}
                  onChange={(e) => setDupReg(e.target.value.toUpperCase())}
                />
              </label>
              <button type="submit" className="btn primary">
                Skapa kopia
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => {
                  setShowDuplicate(false);
                  setDupErrors([]);
                }}
              >
                Avbryt
              </button>
            </div>
            {dupErrors.length > 0 && <div className="notice err">{dupErrors.join(' ')}</div>}
          </form>
        )}
      </div>

      {showBuilder && (
        <VehicleBuilderForm
          existingVehicles={allVehicles}
          onCreated={(profile) => {
            handleCreate(profile);
            setShowBuilder(false);
          }}
          onCancel={() => setShowBuilder(false)}
        />
      )}

      <div className="panel">
        <h2>
          Fordonsprofil {vehicle.registration} – {vehicle.make} {vehicle.model} {vehicle.axleConfiguration} {vehicle.modelYear ?? ''}
        </h2>
        <div className="notice">
          Varje uppgift har ett ursprung (se listan längst ned): <strong>Verifierad</strong> = kontrollerad mot Transportstyrelsen,
          övriga är preliminära, beräknade eller uppskattade. Ändringar här markeras som "preliminär – manuellt inmatat". Använd
          kalibreringsfliken för uppmätta värden.
        </div>
        {vehicle.id === 'typ-tractor-6x4' && (
          <div className="notice warn">
            <strong>Antaget typfordon – ej registrerat fordon:</strong> {vehicle.registration} är en generisk 6×4 tandemdragbil
            med skjutbar vändskiva för simulering av semitrailer, B-dubbel och 34,5 m / 74 t HCT (TSFS 2025:17). Tekniska
            maxgränser saknas (<em>kan inte fastställas</em>) – inga registreringsuppgifter hittas på.
          </div>
        )}
        {!isBuiltin && (
          <div className="notice info">
            <strong>Egen fordonsprofil – sparad lokalt:</strong> {vehicle.registration} är skapad eller importerad av dig och
            sparas i webbläsaren/appen. Tomma valfria fält redovisas alltid ärligt som <em>kan inte fastställas</em>. Använd
            Exportera profil (JSON) för säkerhetskopiering.
          </div>
        )}
        {errors.length > 0 && <div className="notice err">{errors.join(' ')}</div>}
        <h3>Registeruppgifter och utrustning</h3>
        <dl className="reg">
          {vehicle.manufactured && (
            <>
              <dt>Tillverkad</dt>
              <dd>{vehicle.manufactured}</dd>
            </>
          )}
          {vehicle.vin && (
            <>
              <dt>Chassinummer</dt>
              <dd className="num">{vehicle.vin}</dd>
            </>
          )}
          {vehicle.bodyType && (
            <>
              <dt>Påbyggnad</dt>
              <dd>{vehicle.bodyType}</dd>
            </>
          )}
          {vehicle.dimensions && (
            <>
              <dt>Längd × bredd × höjd</dt>
              <dd className="num">
                {[vehicle.dimensions.length_mm, vehicle.dimensions.width_mm, vehicle.dimensions.height_mm].map((x) => (x === null ? '?' : x.toLocaleString('sv-SE'))).join(' × ')} mm
              </dd>
            </>
          )}
          {vehicle.coupling && (vehicle.coupling.maxTrailer_kg !== null || vehicle.coupling.maxTrain_kg) && (
            <>
              <dt>Släp / tågvikt</dt>
              <dd className="num">
                max släpvagnsvikt {vehicle.coupling.maxTrailer_kg?.toLocaleString('sv-SE') ?? '?'} kg · max tågvikt{' '}
                {vehicle.coupling.maxTrain_kg?.toLocaleString('sv-SE') ?? '?'} kg
              </dd>
            </>
          )}
          {vehicle.powertrain && (
            <>
              <dt>Drivlina</dt>
              <dd>
                {[
                  vehicle.powertrain.engine,
                  vehicle.powertrain.power_kW ? `${vehicle.powertrain.power_kW} kW` : null,
                  vehicle.powertrain.torque_Nm ? `${vehicle.powertrain.torque_Nm.toLocaleString('sv-SE')} Nm` : null,
                  vehicle.powertrain.engineBrake_kW
                    ? `${vehicle.powertrain.auxBrake ?? 'motorbroms'} ${vehicle.powertrain.engineBrake_kW} kW${vehicle.provenance['powertrain.engineBrake_kW']?.status === 'verified' ? '' : ' (uppskattat)'}`
                    : vehicle.powertrain.auxBrake
                      ? `hjälpbroms ${vehicle.powertrain.auxBrake}`
                      : null,
                  vehicle.powertrain.gearbox,
                  vehicle.powertrain.rearAxle && vehicle.powertrain.rearAxleRatio
                    ? `${vehicle.powertrain.rearAxle} ${vehicle.powertrain.rearAxleRatio.toLocaleString('sv-SE')}:1`
                    : null,
                  vehicle.powertrain.fuelTank_l ? `diesel ${vehicle.powertrain.fuelTank_l} l` : null,
                  vehicle.powertrain.adBlueTank_l ? `AdBlue ${vehicle.powertrain.adBlueTank_l} l` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </dd>
            </>
          )}
        </dl>
        <h3>Drivlina &amp; Dynamikdata</h3>
        <div className="small muted">
          Uppgifter om vridmoment, slutväxel, växellåda och dynamik saknas ofta i registret. Ange egna databladsvärden här –
          de sparas med proveniens "preliminär – manuellt inmatat" och styr direkt körfysik och diagram.
        </div>
        <div className="dyn-grid">
          <label className="field">
            <span>Märkeffekt (kW)</span>
            {numIn(vehicle.powertrain?.power_kW ?? null, (v) =>
              patch((p) => {
                p.powertrain = {
                  ...(p.powertrain ?? { engine: null, power_kW: null, torque_Nm: null, engineBrake_kW: null, gearbox: null, rearAxle: null, rearAxleRatio: null, fuelTank_l: null, adBlueTank_l: null }),
                  power_kW: v,
                };
              }, 'powertrain.power_kW'),
            true)}
          </label>
          <label className="field">
            <span>Max vridmoment (Nm)</span>
            {numIn(vehicle.powertrain?.torque_Nm ?? null, (v) =>
              patch((p) => {
                p.powertrain = {
                  ...(p.powertrain ?? { engine: null, power_kW: null, torque_Nm: null, engineBrake_kW: null, gearbox: null, rearAxle: null, rearAxleRatio: null, fuelTank_l: null, adBlueTank_l: null }),
                  torque_Nm: v,
                };
              }, 'powertrain.torque_Nm'),
            true)}
          </label>
          <label className="field">
            <span>Slutväxel / bakaxelutväxling (:1)</span>
            {numIn(vehicle.powertrain?.rearAxleRatio ?? null, (v) =>
              patch((p) => {
                p.powertrain = {
                  ...(p.powertrain ?? { engine: null, power_kW: null, torque_Nm: null, engineBrake_kW: null, gearbox: null, rearAxle: null, rearAxleRatio: null, fuelTank_l: null, adBlueTank_l: null }),
                  rearAxleRatio: v,
                };
              }, 'powertrain.rearAxleRatio'),
            true)}
          </label>
          <label className="field">
            <span>Växellåda (t.ex. AT2612 direkt / GRSO925R överväxel)</span>
            <input
              type="text"
              key={vehicle.powertrain?.gearbox ?? ''}
              defaultValue={vehicle.powertrain?.gearbox ?? ''}
              placeholder="okänd"
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              onBlur={(e) => {
                const v = e.target.value.trim() || null;
                if (v !== (vehicle.powertrain?.gearbox ?? null)) {
                  patch((p) => {
                    p.powertrain = {
                      ...(p.powertrain ?? { engine: null, power_kW: null, torque_Nm: null, engineBrake_kW: null, gearbox: null, rearAxle: null, rearAxleRatio: null, fuelTank_l: null, adBlueTank_l: null }),
                      gearbox: v,
                    };
                  }, 'powertrain.gearbox');
                }
              }}
            />
          </label>
          <label className="field">
            <span>Motorbroms + retarder (kW)</span>
            {numIn(vehicle.powertrain?.engineBrake_kW ?? null, (v) =>
              patch((p) => {
                p.powertrain = { ...(p.powertrain ?? { engine: null, power_kW: null, torque_Nm: null, gearbox: null, rearAxle: null, rearAxleRatio: null, fuelTank_l: null, adBlueTank_l: null }), engineBrake_kW: v };
              }, 'powertrain.engineBrake_kW'),
            true)}
          </label>
          <label className="field">
            <span>Krängvinkel (°/g)</span>
            {numIn(vehicle.dynamics?.rollRate_degPerG ?? null, (v) =>
              patch((p) => {
                p.dynamics = {
                  ...(p.dynamics ?? { rollRate_degPerG: null, rollAxisHeight_mm: null, brakeShares: null }),
                  rollRate_degPerG: v,
                };
              }, 'dynamics.rollRate_degPerG'),
            true)}
          </label>
          <label className="field">
            <span>Krängaxelns höjd (mm)</span>
            {numIn(vehicle.dynamics?.rollAxisHeight_mm ?? null, (v) =>
              patch((p) => {
                p.dynamics = {
                  ...(p.dynamics ?? { rollRate_degPerG: null, rollAxisHeight_mm: null, brakeShares: null }),
                  rollAxisHeight_mm: v,
                };
              }, 'dynamics.rollAxisHeight_mm'),
            true)}
          </label>
          <label className="field">
            <span>Bromsfördelning % ({vehicle.axles.map((a) => a.id).join('/')})</span>
            <input
              type="text"
              key={JSON.stringify(vehicle.dynamics?.brakeShares ?? null)}
              placeholder="okänd, t.ex. 40/35/25"
              defaultValue={vehicle.dynamics?.brakeShares ? vehicle.axles.map((a) => Math.round((vehicle.dynamics!.brakeShares![a.id] ?? 0) * 1000) / 10).join('/') : ''}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              onBlur={(e) => {
                const t = e.target.value.trim();
                const parts = t ? t.split('/').map((x) => parseFloat(x.replace(',', '.'))) : [];
                if (t && (parts.length !== vehicle.axles.length || parts.some((x) => !Number.isFinite(x)))) {
                  setErrors([`Ange en andel per axel (${vehicle.axles.length} st), till exempel 40/35/25.`]);
                  return;
                }
                const shares = t ? Object.fromEntries(vehicle.axles.map((a, k) => [a.id, parts[k]! / 100])) : null;
                patch((p) => {
                  p.dynamics = {
                    ...(p.dynamics ?? { rollRate_degPerG: null, rollAxisHeight_mm: null, brakeShares: null }),
                    brakeShares: shares,
                  };
                }, 'dynamics.brakeShares');
              }}
            />
          </label>
        </div>
        <h3>Axlar</h3>
        <div className="table-scroll">
          <table className="checks">
            <thead>
              <tr className="small muted">
                <td>Axel</td>
                <td>Position från A1 (mm)</td>
                <td>Tomvikt (kg)</td>
                <td>Tekn. max (kg)</td>
                <td>Spårvidd (mm)</td>
                <td>Däckdimension</td>
                <td>Dubbelmontage</td>
                <td>Luftfjädring</td>
              </tr>
            </thead>
            <tbody>
              {vehicle.axles.map((a, k) => (
                <tr key={a.id}>
                  <td>
                    {a.id}
                    <div className="msg">{a.label}</div>
                  </td>
                  <td>{k === 0 && a.position_mm === 0 ? '0' : numIn(a.position_mm, (v) => v !== null && axPatch(a.id, (x) => (x.position_mm = v), 'position_mm'))}</td>
                  <td>{numIn(a.tare_kg, (v) => v !== null && axPatch(a.id, (x) => (x.tare_kg = v), 'tare_kg'))}</td>
                  <td>{numIn(a.technicalMax_kg, (v) => axPatch(a.id, (x) => (x.technicalMax_kg = v), 'technicalMax_kg'), true)}</td>
                  <td>{numIn(a.trackWidth_mm, (v) => axPatch(a.id, (x) => (x.trackWidth_mm = v), 'trackWidth_mm'), true)}</td>
                  <td>
                    <input
                      type="text"
                      key={a.tyre?.size ?? ''}
                      defaultValue={a.tyre?.size ?? ''}
                      placeholder="315/70 R22,5"
                      title={a.tyre?.size ?? ''}
                      style={{ minWidth: 265 }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      }}
                      onBlur={(e) => {
                        const val = e.target.value.trim() || null;
                        if (val !== (a.tyre?.size ?? null)) {
                          axPatch(a.id, (x) => (x.tyre = { size: val, loadIndex: x.tyre?.loadIndex ?? null }), 'tyre');
                        }
                      }}
                    />
                  </td>
                  <td>
                    <select value={triVal(a.twinTyres)} onChange={(e) => axPatch(a.id, (x) => (x.twinTyres = parseTri(e.target.value)), 'twinTyres')}>
                      <option value="">okänt</option>
                      <option value="ja">ja</option>
                      <option value="nej">nej</option>
                    </select>
                  </td>
                  <td>
                    <select value={triVal(a.airSuspension)} onChange={(e) => axPatch(a.id, (x) => (x.airSuspension = parseTri(e.target.value)), 'airSuspension')}>
                      <option value="">okänt</option>
                      <option value="ja">ja</option>
                      <option value="nej">nej</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {bogie && ga && gb && (
          <>
            <h3>Boggifördelning ({bogie.label})</h3>
            <div className="grid3">
              {bogie.share.kind === 'table' && bogie.share.points?.length ? (
                <label className="field">
                  <span>Lastberoende boggikurva ({ga} andel)</span>
                  <input
                    type="text"
                    readOnly
                    value={bogie.share.points
                      .map((pt) => `${Math.round(pt.groupLoad_kg / 1000)} t → ${Math.round((pt.shares[ga] ?? 0) * 100)} %`)
                      .join(' · ')}
                    title="Lastberoende styrtabell (kalibreras via Kalibrering nedan)"
                  />
                </label>
              ) : (
                <label className="field">
                  <span>Andel {ga} av lasttillskott</span>
                  {numIn(bogie.share.shares?.[ga] ?? 0.5, (v) =>
                    v !== null &&
                    patch(
                      (p) => {
                        const s = Math.min(1, Math.max(0, v));
                        p.groups[bogieIdx]!.share = { kind: 'fixed', shares: { [ga]: s, [gb]: Math.round((1 - s) * 1e6) / 1e6 } };
                      },
                      'groups.bogie.share',
                    ),
                  )}
                </label>
              )}
              <label className="field">
                <span>Osäkerhet ± (andel)</span>
                {numIn(bogie.shareUncertainty, (v) => v !== null && patch((p) => (p.groups[bogieIdx]!.shareUncertainty = Math.min(0.5, Math.max(0, v)))))}
              </label>
              <label className="field">
                <span>Tekn. max boggi (kg)</span>
                {numIn(bogie.technicalMax_kg, (v) => patch((p) => (p.groups[bogieIdx]!.technicalMax_kg = v), 'groups.bogie.technicalMax_kg'), true)}
              </label>
            </div>
            <p className="small muted">
              Boggins inbördes fördelning kan inte bestämmas med statisk jämvikt. Värdet ovan är en modellparameter som ska
              kalibreras med vågmätningar; osäkerheten redovisas som band i resultaten.
            </p>
          </>
        )}
        <h3>Vikter och lastutrymme</h3>
        <div className="grid4">
          <label className="field">
            <span>Totalvikt (kg)</span>
            {numIn(vehicle.weights.grossTechnical_kg, (v) => patch((p) => (p.weights.grossTechnical_kg = v), 'weights.grossTechnical_kg'), true)}
          </label>
          <label className="field">
            <span>Maxlast (kg)</span>
            {numIn(vehicle.weights.payloadMax_kg, (v) => patch((p) => (p.weights.payloadMax_kg = v), 'weights.payloadMax_kg'), true)}
          </label>
          <label className="field">
            <span>Framstam bakom A1 (mm)</span>
            {numIn(vehicle.cargoSpace.front_mm, (v) => v !== null && patch((p) => (p.cargoSpace.front_mm = v), 'cargoSpace.front_mm'))}
          </label>
          <label className="field">
            <span>Lastlängd (mm)</span>
            {numIn(vehicle.cargoSpace.length_mm, (v) => v !== null && patch((p) => (p.cargoSpace.length_mm = v), 'cargoSpace.length_mm'))}
          </label>
          <label className="field">
            <span>Innerbredd (mm)</span>
            {numIn(vehicle.cargoSpace.width_mm, (v) => v !== null && patch((p) => (p.cargoSpace.width_mm = v), 'cargoSpace.width_mm'))}
          </label>
          <label className="field">
            <span>Innerhöjd (mm)</span>
            {numIn(vehicle.cargoSpace.height_mm, (v) => patch((p) => (p.cargoSpace.height_mm = v), 'cargoSpace.height_mm'), true)}
          </label>
          <label className="field">
            <span>Golvhöjd (mm)</span>
            {numIn(vehicle.cargoSpace.floorHeight_mm, (v) => patch((p) => (p.cargoSpace.floorHeight_mm = v), 'cargoSpace.floorHeight_mm'), true)}
          </label>
          <label className="field">
            <span>Tjänstevikt (register, kg)</span>
            <input type="number" value={vehicle.weights.kerb_kg} disabled />
          </label>
          <label className="field">
            <span>Tomvikt i modellen (summa axlar)</span>
            <input type="number" value={vehicle.axles.reduce((s, a) => s + a.tare_kg, 0)} disabled />
          </label>
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn" onClick={() => downloadJson(`${vehicle.registration}.json`, vehicle)}>
            Exportera profil (JSON)
          </button>
          <button className="btn" onClick={() => fileRef.current?.click()}>
            Importera profil
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const r = parseProfileJson(await f.text());
              setErrors(r.errors);
              if (r.profile) onImport(r.profile);
              e.target.value = '';
            }}
          />
          {isBuiltin && (
            !confirmReset ? (
              <button className="btn danger" onClick={() => setConfirmReset(true)}>
                Återställ inbyggd profil
              </button>
            ) : (
              <>
                <span className="small">Manuella ändringar försvinner.</span>
                <button
                  className="btn danger"
                  onClick={() => {
                    setConfirmReset(false);
                    onReset();
                  }}
                >
                  Ja, återställ
                </button>
                <button className="btn" onClick={() => setConfirmReset(false)}>
                  Avbryt
                </button>
              </>
            )
          )}
        </div>
      </div>
      <div className="panel">
        <h2>Uppgifternas ursprung (proveniens)</h2>
        <table className="checks">
          <tbody>
            {Object.entries(vehicle.provenance).map(([k, p]) => (
              <tr key={k}>
                <td>
                  <span className={`chip prov-${p.status}`}>{provText[p.status]}</span>
                </td>
                <td>
                  <code className="small">{k}</code>
                  {(p.source || p.note) && <div className="msg">{[p.source, p.note].filter(Boolean).join(' – ')}</div>}
                </td>
                <td className="r small muted">{p.uncertainty !== undefined ? `± ${p.uncertainty}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="small muted">Förberedda registreringsnummer (saknar data): {PLANNED_REGISTRATIONS.join(', ')}.</p>
      </div>
    </div>
  );
}
