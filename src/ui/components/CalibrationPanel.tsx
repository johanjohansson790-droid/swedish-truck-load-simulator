import { useMemo, useState } from 'react';
import { applySuggestions, calibrate, SCALE_DEFAULT_UNCERTAINTY, type Measurement, type ScaleType } from '../../calibration/calibration';
import { newId } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs } from './format';

const SCALE_TEXT: Record<ScaleType, string> = {
  axle_scale: 'Axelvåg (certifierad)',
  weighbridge_per_axle: 'Fordonsvåg, axelvis',
  axle_load_indicator: 'Axellastindikator i fordonet',
  other: 'Annan',
};

export function CalibrationPanel({ vehicle, items, lifted, measurements, onAddMeasurement, onRemoveMeasurement, onApplyProfile }: {
  vehicle: VehicleProfile;
  items: CargoItem[];
  lifted: string[];
  measurements: Measurement[];
  onAddMeasurement: (m: Measurement) => void;
  onRemoveMeasurement: (id: string) => void;
  onApplyProfile: (p: VehicleProfile) => void;
}) {
  const [scale, setScale] = useState<ScaleType>('axle_scale');
  const [unc, setUnc] = useState(SCALE_DEFAULT_UNCERTAINTY.axle_scale);
  const [withLoad, setWithLoad] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [desc, setDesc] = useState('');
  const [readings, setReadings] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState<string | null>(null);
  const mine = measurements.filter((m) => m.vehicleId === vehicle.id);
  const report = useMemo(() => calibrate(vehicle, mine), [vehicle, mine]);

  const save = () => {
    const r: Record<string, number | null> = {};
    for (const a of vehicle.axles) {
      const t = readings[a.id];
      const v = t === undefined || t.trim() === '' ? null : parseFloat(t.replace(',', '.'));
      r[a.id] = v !== null && Number.isFinite(v) && v >= 0 ? v : null;
    }
    if (!Object.values(r).some((v) => v !== null)) {
      setFormErr('Ange minst ett giltigt axelvärde (kg) innan mätningen sparas.');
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
      items: withLoad ? JSON.parse(JSON.stringify(items.filter((i) => i.loaded))) : [],
      notes: '',
    });
    setReadings({});
    setDesc('');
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
          <input type="text" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="t.ex. Tom, full tank, förare i hytten" />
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
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          <label className="check">
            <input type="checkbox" checked={withLoad} onChange={(e) => setWithLoad(e.target.checked)} /> Mätningen gjordes med nuvarande last (positioner och vikter från lastplanen)
          </label>
        </div>
        <p className="small muted">
          Utan last = tomviktsmätning. Lyftstatus för stödaxeln tas från huvudvyn. Lastens vikter och positioner måste vara
          kända för att mätningen ska kunna kalibrera boggifördelningen.
        </p>
        {formErr && <div className="notice err small">{formErr}</div>}
        <button className="btn primary" onClick={save}>
          Spara mätning
        </button>
      </div>

      <div className="panel">
        <h2>Kalibreringsrapport</h2>
        <div className={`notice ${report.reliability === 'hög' ? 'info' : ''}`}>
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
                      {s.parameter.includes('share') ? s.current.toFixed(3) : kgs(s.current)} → <strong>{s.parameter.includes('share') ? s.suggested.toFixed(3) : kgs(s.suggested)}</strong>
                      <div className="msg">
                        ± {s.standardError !== null ? (s.parameter.includes('share') ? (2 * s.standardError).toFixed(3) : kgs(2 * s.standardError)) : '–'} (≈95 %) · {s.basedOn} mätn.
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn" style={{ marginTop: 8 }} onClick={() => onApplyProfile(applySuggestions(vehicle, report.suggestions, `Kalibrering ${new Date().toISOString().slice(0, 10)}`))}>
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
