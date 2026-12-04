import { useMemo, useRef, useState } from 'react';
import {
  applySuggestions,
  calibrate,
  exportMeasurementsJson,
  parseMeasurementsJson,
  SCALE_DEFAULT_UNCERTAINTY,
  type Measurement,
  type ScaleType,
} from '../../calibration/calibration';
import { newId } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import { downloadJson } from '../../state/store';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs } from './format';

const SCALE_TEXT: Record<ScaleType, string> = {
  axle_scale: 'Axelvåg (certifierad)',
  weighbridge_per_axle: 'Fordonsvåg, axelvis',
  axle_load_indicator: 'Axellastindikator i fordonet',
  other: 'Annan',
};

export function CalibrationPanel({
  vehicle,
  items,
  lifted,
  measurements,
  onAddMeasurement,
  onImportMeasurements,
  onRemoveMeasurement,
  onApplyProfile,
}: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  lifted: string[];
  measurements: Measurement[];
  onAddMeasurement: (m: Measurement) => void;
  onImportMeasurements?: (list: Measurement[]) => number;
  onRemoveMeasurement: (id: string) => void;
  onApplyProfile: (p: VehicleProfile) => void;
}) {
  const [scale, setScale] = useState<ScaleType>('axle_scale');
  const [unc, setUnc] = useState(SCALE_DEFAULT_UNCERTAINTY.axle_scale);
  const [withLoad, setWithLoad] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [desc, setDesc] = useState('');
  const [readings, setReadings] = useState<Record<string, string>>({});
  const [bogieReading, setBogieReading] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);
  const [ioMsg, setIoMsg] = useState<{ kind: 'info' | 'err'; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const mine = useMemo(() => measurements.filter((m) => m.vehicleId === vehicle.id), [measurements, vehicle.id]);
  const report = useMemo(() => calibrate(vehicle, mine), [vehicle, mine]);
  const bogieGroup = useMemo(() => vehicle.groups.find((g) => g.axleIds.length >= 2) ?? null, [vehicle.groups]);
  const bogieHasLifted = Boolean(bogieGroup?.axleIds.some((id) => lifted.includes(id)));
  const hasLiftableAxle = vehicle.axles.some((a) => a.liftable);

  const save = () => {
    const r: Record<string, number | null> = {};
    for (const a of vehicle.axles) {
      const t = readings[a.id];
      const v = t === undefined || t.trim() === '' ? null : parseFloat(t.replace(',', '.'));
      r[a.id] = v !== null && Number.isFinite(v) && v >= 0 ? v : null;
    }
    let groupReadings: Record<string, number | null> | undefined;
    if (bogieGroup && !bogieHasLifted && bogieReading.trim() !== '') {
      const bv = parseFloat(bogieReading.replace(',', '.'));
      if (!(Number.isFinite(bv) && bv >= 0)) {
        setFormErr('Ange ett giltigt tal (≥ 0 kg) för samlad boggivikt.');
        return;
      }
      const individualBogieEntered = bogieGroup.axleIds.some((id) => r[id] !== null);
      if (individualBogieEntered) {
        setFormErr(
          `Fyll i antingen enskilda boggiaxlars vikter (${bogieGroup.axleIds.join('/')}) eller samlad boggivikt – inte båda samtidigt.`,
        );
        return;
      }
      groupReadings = { [bogieGroup.id]: bv };
    }
    const hasAnyAxle = Object.values(r).some((v) => v !== null);
    const hasAnyGroup = Boolean(groupReadings && Object.values(groupReadings).some((v) => v !== null));
    if (!hasAnyAxle && !hasAnyGroup) {
      setFormErr(
        bogieGroup
          ? 'Ange minst ett giltigt axel- eller boggivärde (kg) innan mätningen sparas.'
          : 'Ange minst ett giltigt axelvärde (kg) innan mätningen sparas.',
      );
      return;
    }
    setFormErr(null);
    onAddMeasurement({
      id: newId('m'),
      vehicleId: vehicle.id,
      date,
      description: desc,
      scaleType: scale,
      uncertainty_kg: unc,
      lifted: [...lifted],
      axleReadings: r,
      ...(groupReadings ? { groupReadings } : {}),
      items: withLoad ? JSON.parse(JSON.stringify(items.filter((i) => i.loaded))) : [],
      notes: '',
    });
    setReadings({});
    setBogieReading('');
    setDesc('');
  };

  const handleExport = () => {
    const json = exportMeasurementsJson(measurements, vehicle);
    downloadJson(`vagprotokoll-${vehicle.registration}.json`, JSON.parse(json));
    setIoMsg({ kind: 'info', text: `Exporterade ${mine.length} mätning(ar) för ${vehicle.registration}.` });
  };

  const handleImport = async (file: File) => {
    const res = parseMeasurementsJson(await file.text(), vehicle);
    if (res.errors.length) {
      setIoMsg({ kind: 'err', text: res.errors.join(' ') });
      return;
    }
    let added = 0;
    if (onImportMeasurements) {
      added = onImportMeasurements(res.measurements);
    } else {
      const existing = new Set(measurements.map((m) => m.id));
      for (const m of res.measurements) {
        if (!existing.has(m.id)) {
          onAddMeasurement(m);
          added++;
        }
      }
    }
    setIoMsg({
      kind: 'info',
      text:
        added > 0
          ? `Importerade ${added} ny(a) mätning(ar) för ${vehicle.registration}.`
          : `Samtliga ${res.measurements.length} mätningar i filen fanns redan registrerade.`,
    });
  };

  return (
    <div className="col">
      <div className="panel">
        <h2>Registrera mätning – {vehicle.registration}</h2>
        <div className="grid3">
          <label className="field">
            <span>Datum</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Mätmetod</span>
            <select
              value={scale}
              onChange={(e) => {
                const s = e.target.value as ScaleType;
                setScale(s);
                setUnc(SCALE_DEFAULT_UNCERTAINTY[s]);
              }}
            >
              {Object.entries(SCALE_TEXT).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Osäkerhet per axel (± kg)</span>
            <input type="number" value={unc} onChange={(e) => setUnc(Math.max(0, +e.target.value))} />
          </label>
        </div>
        <label className="field" style={{ marginTop: 8 }}>
          <span>Beskrivning</span>
          <input
            type="text"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
            placeholder="t.ex. Tom, full tank, förare i hytten"
          />
        </label>
        <div className="grid3" style={{ marginTop: 8 }}>
          {vehicle.axles.map((a) => (
            <label className="field" key={a.id}>
              <span>
                {a.id} uppmätt (kg){lifted.includes(a.id) ? ' – lyft' : ''}
              </span>
              <input
                type="number"
                inputMode="decimal"
                disabled={lifted.includes(a.id)}
                value={readings[a.id] ?? ''}
                onChange={(e) => setReadings({ ...readings, [a.id]: e.target.value })}
              />
            </label>
          ))}
          {bogieGroup && (
            <label className="field">
              <span>
                Hela boggin vägd samlat (kg){bogieHasLifted ? ' – stödaxel lyft' : ''}
              </span>
              <input
                type="number"
                inputMode="decimal"
                disabled={bogieHasLifted}
                placeholder={`valfritt (${bogieGroup.axleIds.join(' + ')})`}
                value={bogieReading}
                onChange={(e) => setBogieReading(e.target.value)}
              />
            </label>
          )}
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <label className="check">
            <input type="checkbox" checked={withLoad} onChange={(e) => setWithLoad(e.target.checked)} /> Mätningen gjordes med
            nuvarande last (positioner och vikter från lastplanen)
          </label>
        </div>
        <p className="small muted">
          Utan last = tomviktsmätning.
          {hasLiftableAxle ? ' Lyftstatus för stödaxeln tas från huvudvyn.' : ''}
          {bogieGroup
            ? ` Väger fordonsvågen hela boggin på en gång kan du lämna ${bogieGroup.axleIds.join('/')} tomma och fylla i "Hela boggin vägd samlat". För att kalibrera boggins inbördes fördelning krävs enskilda axelvärden med känd last.`
            : ' För 2-axliga fordon (4×2) kalibrerar tomviktsmätningar fram- och bakaxelns egenvikt direkt.'}
        </p>
        {formErr && <div className="notice err small">{formErr}</div>}
        <button className="btn primary" onClick={save}>
          Spara mätning
        </button>
      </div>

      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <h2 style={{ margin: 0 }}>Kalibreringsrapport</h2>
          <div className="row" style={{ gap: 6 }}>
            <button type="button" className="btn small" disabled={mine.length === 0} onClick={handleExport}>
              Exportera vågprotokoll (JSON)
            </button>
            <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
              Importera vågprotokoll
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImport(f);
                e.target.value = '';
              }}
            />
          </div>
        </div>
        {ioMsg && <div className={`notice ${ioMsg.kind} small`} style={{ marginTop: 8 }}>{ioMsg.text}</div>}
        <div className={`notice ${report.reliability === 'hög' ? 'info' : ''}`} style={{ marginTop: 8 }}>
          Tillförlitlighet: <strong>{report.reliability}</strong>. {report.reliabilityText}
        </div>
        {report.suggestions.length > 0 && (
          <>
            <h3>Föreslagna parametrar</h3>
            <table className="checks">
              <tbody>
                {report.suggestions.map((s) => (
                  <tr key={s.parameter}>
                    <td>
                      {s.label}
                      <div className="msg">{s.note}</div>
                    </td>
                    <td className="r num">
                      {s.parameter.includes('share') ? s.current.toFixed(3) : kgs(s.current)} →{' '}
                      <strong>{s.parameter.includes('share') ? s.suggested.toFixed(3) : kgs(s.suggested)}</strong>
                      <div className="msg">
                        ±{' '}
                        {s.standardError !== null
                          ? s.parameter.includes('share')
                            ? (2 * s.standardError).toFixed(3)
                            : kgs(2 * s.standardError)
                          : '–'}{' '}
                        (≈95 %) · {s.basedOn} mätn.
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button
              className="btn"
              style={{ marginTop: 8 }}
              onClick={() =>
                onApplyProfile(applySuggestions(vehicle, report.suggestions, `Kalibrering ${new Date().toISOString().slice(0, 10)}`))
              }
            >
              Godkänn och uppdatera fordonsprofilen
            </button>
          </>
        )}
        <h3>Mätningar och jämförelse</h3>
        {mine.length === 0 && <p className="small muted">Inga mätningar ännu.</p>}
        {mine.map((m) => {
          const c = report.comparisons.find((x) => x.measurementId === m.id);
          return (
            <div key={m.id} className="plan" style={{ marginBottom: 8 }}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong>
                  {m.date} · {m.description || (m.items.length ? 'Lastad' : 'Tom')}
                </strong>
                <button className="btn danger" onClick={() => onRemoveMeasurement(m.id)}>
                  Ta bort
                </button>
              </div>
              <div className="small muted">
                {SCALE_TEXT[m.scaleType]} ± {m.uncertainty_kg} kg · {m.items.length} kollin · lyft: {m.lifted.join(', ') || 'ingen'}
                {c && c.grossMeasured !== null
                  ? ` · Brutto uppmätt ${kgs(c.grossMeasured)} vs simulerat ${kgs(c.grossSimulated)}`
                  : ''}
                {c && Number.isFinite(c.rmsKg) ? ` · RMS ${Math.round(c.rmsKg)} kg` : ''}
              </div>
              <table className="checks">
                <tbody>
                  {c?.axles.map((a) => (
                    <tr key={a.axleId}>
                      <td>{a.axleId}</td>
                      <td className="r num">uppmätt {kgs(a.measured)}</td>
                      <td className="r num">simulerad {kgs(a.simulated)}</td>
                      <td className="r num">
                        <span className={`chip ${a.withinUncertainty ? 'ok' : 'near'}`}>
                          {a.deviationKg >= 0 ? '+' : ''}
                          {Math.round(a.deviationKg)} kg ({a.deviationPct.toFixed(1).replace('.', ',')} %)
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </div>
    </div>
  );
}
