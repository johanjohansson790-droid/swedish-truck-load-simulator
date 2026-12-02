/**
 * Utfällbar realtidspanel för motor- och drivlinetelemetri under Provkörning (öppnas med Motor [6]).
 * Visar live SVG-motordiagram med arbetspunkt, split/range-utväxlingskedja, kopplingsslir & kopplingstemp,
 * kylvätske-/olje-/EGT-temperaturer, oljetryck, 2D BSFC-förbrukning med fuel cut-off samt 15 s telemetrigraf.
 */
import { useMemo } from 'react';
import { computeEngineCurvePoints, type FuelKind, type ResolvedPowertrainSpec } from '../../physics/powertrain';

export interface PowertrainHudSample {
  rpm: number;
  loadPct: number;
  rate: number;
}

export interface PowertrainLiveTelemetry {
  speed_kmh: number;
  gearLabel: string;
  gearRange: 'low' | 'high' | 'crawler' | 'reverse';
  gearSplit: 'L' | 'H' | null;
  gearboxRatio: number;
  rearAxleRatio: number;
  totalRatio: number;
  isRangeShift: boolean;
  rotationalInertiaFactor: number;
  rpm: number;
  engineTorque_Nm: number;
  enginePower_kW: number;
  wheelPower_kW: number;
  drivetrainLoss_kW: number;
  retarderPower_kW: number;
  retarderActive: boolean;
  engineLoadPct: number;
  turboBoost: number;
  clutchSlipRatio: number;
  clutchTemp_C: number;
  clutchOverheatWarn: boolean;
  coolantTemp_C: number;
  fanActive: boolean;
  oilTemp_C: number;
  oilPressure_bar: number;
  egt_C: number;
  fuelKind: FuelKind;
  fuelCutOff: boolean;
  fuelRate_lph: number;
  lngRate_kgph: number;
  adBlueRate_lph: number;
  fuelPer100km: number | null;
  bsfc_gPerKwh: number;
  instantThermalEff: number;
  fuelUsed_l: number;
  lngUsed_kg: number;
  adBlueUsed_l: number;
  distance_m: number;
  iRollActive: boolean;
}

const f1 = (v: number) => v.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (v: number) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PowertrainHud({
  spec,
  telemetry: t,
  history,
  bottomPx = 16,
  maxHeightPx,
  onClose,
}: {
  spec: ResolvedPowertrainSpec;
  telemetry: PowertrainLiveTelemetry;
  history: readonly PowertrainHudSample[];
  /** Nederkant i pixlar (lyfts automatiskt över vänster backspegel så ingen överlappning sker) */
  bottomPx?: number;
  /** Högsta höjd i pixlar så panelen aldrig överlappar toppanelen (.track-stack) */
  maxHeightPx?: number;
  onClose: () => void;
}) {
  const curve = useMemo(() => computeEngineCurvePoints(spec, 50), [spec]);

  // SVG-koordinater för live motor-dyno (288 × 126)
  const W = 288;
  const H = 126;
  const padL = 30;
  const padR = 30;
  const padT = 12;
  const padB = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const rpmMin = 600;
  const rpmMax = Math.max(2400, spec.redline_rpm);
  const maxTorqueAxis = Math.ceil((spec.torque_Nm * 1.12) / 500) * 500;
  const maxPowerAxis = Math.ceil((Math.max(spec.power_kW, spec.engineBrake_kW ?? 0) * 1.15) / 100) * 100;

  const xRpm = (r: number) => padL + (Math.max(0, Math.min(1, (r - rpmMin) / (rpmMax - rpmMin))) * plotW);
  const yTorq = (nm: number) => padT + plotH - (Math.max(0, Math.min(1, nm / maxTorqueAxis)) * plotH);
  const yPwr = (kw: number) => padT + plotH - (Math.max(0, Math.min(1, kw / maxPowerAxis)) * plotH);

  const torquePath = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${xRpm(p.rpm).toFixed(1)},${yTorq(p.torque_Nm).toFixed(1)}`).join(' ');
  const powerPath = curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${xRpm(p.rpm).toFixed(1)},${yPwr(p.power_kW).toFixed(1)}`).join(' ');
  const vebPath =
    spec.engineBrake_kW && spec.engineBrake_kW > 0
      ? curve.map((p, i) => `${i === 0 ? 'M' : 'L'}${xRpm(p.rpm).toFixed(1)},${yPwr(p.retarder_kW).toFixed(1)}`).join(' ')
      : '';

  const curX = xRpm(t.rpm);
  const curY = t.retarderActive && t.retarderPower_kW > 1 ? yPwr(t.retarderPower_kW) : yTorq(t.engineTorque_Nm);
  const greenX0 = xRpm(spec.peakTorqueLow_rpm);
  const greenX1 = xRpm(spec.peakTorqueHigh_rpm);

  const rangeText =
    t.gearRange === 'crawler'
      ? 'Kryp'
      : t.gearRange === 'reverse'
        ? 'Back'
        : t.gearRange === 'low'
          ? 'Range Låg'
          : 'Range Hög';
  const splitText = t.gearSplit ? ` · Split ${t.gearSplit}` : '';
  const isLng = t.fuelKind === 'lng';
  const primaryRate = isLng ? t.lngRate_kgph : t.fuelRate_lph;
  const primaryUsed = isLng ? t.lngUsed_kg : t.fuelUsed_l;
  const distKm = t.distance_m / 1000;
  const avgPer100 = distKm >= 0.05 ? (primaryUsed / distKm) * 100 : null;
  const flowUnit = isLng ? 'kg/h' : 'l/h';
  const per100Unit = isLng ? 'kg/100 km' : 'l/100 km';

  const clutchCol = t.clutchTemp_C >= 360 ? '#f85149' : t.clutchOverheatWarn ? '#d29922' : '#3fb950';
  const coolCol = t.coolantTemp_C >= 98 ? '#f85149' : t.fanActive ? '#d29922' : '#3fb950';
  const egtCol = t.egt_C >= 580 ? '#f85149' : t.egt_C >= 460 ? '#d29922' : '#cdd6e0';

  // 15-sekunders rullande sparkline (268 × 46)
  const SW = 268;
  const SH = 46;
  const sparkPath = (getVal: (s: PowertrainHudSample) => number, maxV: number) => {
    if (history.length < 2) return '';
    const n = history.length - 1;
    return history
      .map((s, i) => {
        const x = (i / Math.max(1, n)) * SW;
        const y = SH - 3 - Math.max(0, Math.min(1, getVal(s) / Math.max(1, maxV))) * (SH - 6);
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  };
  const maxRateAxis = Math.max(55, ...history.map((s) => s.rate));

  return (
    <aside
      className="pt-hud num"
      role="region"
      aria-label="Live motortelemetri"
      style={{
        bottom: bottomPx,
        maxHeight: maxHeightPx !== undefined ? `${maxHeightPx}px` : `calc(100vh - ${bottomPx + 130}px)`,
      }}
    >
      <div className="pt-head">
        <div className="pt-title">
          <strong>{spec.engineLabel}</strong>
          <span className="small muted">
            {spec.cylinders === 8 ? 'V8' : 'Rak-6'} · {f1(spec.displacement_l)} l · {Math.round(spec.power_kW)} kW / {Math.round(spec.torque_Nm).toLocaleString('sv-SE')} Nm
            {spec.isLabModified && <em className="pt-lab-tag"> LABB</em>}
          </span>
        </div>
        <button type="button" className="btn ghost small" onClick={onClose} title="Stäng motortelemetri (6)" aria-label="Stäng motortelemetri">
          ✕
        </button>
      </div>

      {/* Live Motor-Dyno i SVG */}
      <div className="pt-dyno-box">
        <svg viewBox={`0 0 ${W} ${H}`} className="pt-dyno-svg" aria-label="Live motorkurva med arbetspunkt">
          <rect x={padL} y={padT} width={plotW} height={plotH} fill="rgba(255,255,255,0.025)" stroke="rgba(148,163,184,0.2)" />
          <rect x={greenX0} y={padT} width={Math.max(4, greenX1 - greenX0)} height={plotH} fill="rgba(63,185,80,0.13)" />
          {[1000, 1400, 1800, 2200].map((r) => (
            <g key={r}>
              <line x1={xRpm(r)} y1={padT} x2={xRpm(r)} y2={padT + plotH} stroke="rgba(148,163,184,0.14)" strokeDasharray="2 2" />
              <text x={xRpm(r)} y={H - 5} textAnchor="middle" fontSize="8" fill="#8b98a8">
                {(r / 1000).toFixed(1)}k
              </text>
            </g>
          ))}
          <text x={padL - 3} y={padT + 7} textAnchor="end" fontSize="7.5" fill="#f59e0b">
            {maxTorqueAxis}
          </text>
          <text x={padL - 3} y={padT + plotH} textAnchor="end" fontSize="7.5" fill="#8b98a8">
            Nm
          </text>
          <text x={W - padR + 3} y={padT + 7} textAnchor="start" fontSize="7.5" fill="#58a6ff">
            {maxPowerAxis}
          </text>
          <text x={W - padR + 3} y={padT + plotH} textAnchor="start" fontSize="7.5" fill="#8b98a8">
            kW
          </text>
          {vebPath && <path d={vebPath} fill="none" stroke="#38bdf8" strokeWidth="1.3" strokeDasharray="3 2" opacity="0.8" />}
          <path d={powerPath} fill="none" stroke="#58a6ff" strokeWidth="1.6" />
          <path d={torquePath} fill="none" stroke="#f59e0b" strokeWidth="1.9" />
          <line x1={curX} y1={padT} x2={curX} y2={padT + plotH} stroke="rgba(255,255,255,0.35)" strokeWidth="1" />
          <circle
            cx={curX}
            cy={curY}
            r="4.4"
            fill={t.retarderActive ? '#38bdf8' : t.fuelCutOff ? '#3fb950' : '#f59e0b'}
            stroke="#ffffff"
            strokeWidth="1.4"
          />
        </svg>
        <div className="pt-legend small">
          <span>
            <i style={{ background: '#f59e0b' }} /> Moment <strong>{Math.round(t.engineTorque_Nm)} Nm</strong>
          </span>
          <span>
            <i style={{ background: '#58a6ff' }} /> Effekt <strong>{Math.round(t.enginePower_kW)} kW</strong>
          </span>
          {spec.engineBrake_kW && (
            <span>
              <i style={{ background: '#38bdf8' }} /> {spec.auxBrakeLabel} <strong>{Math.round(t.retarderPower_kW)} kW</strong>
            </span>
          )}
        </div>
      </div>

      {/* Växellåda, utväxlingskedja & koppling */}
      <div className="pt-sec">
        <div className="pt-row">
          <span className="muted">Växellåda</span>
          <strong>
            {t.gearLabel} · {rangeText}
            {splitText}
            {t.isRangeShift && <span className="pt-pill warn"> RANGE-SKIFTE</span>}
          </strong>
        </div>
        <div className="pt-row small">
          <span className="muted">Utväxling · Tröghet</span>
          <span>
            <strong>
              {f2(t.gearboxRatio)} × {f2(t.rearAxleRatio)} = {f2(t.totalRatio)}:1
            </strong>{' '}
            <span className="muted">(γₘ {f2(t.rotationalInertiaFactor)}×)</span>
          </span>
        </div>
        <div className="pt-row small">
          <span className="muted">Torrlamellkoppling</span>
          <span>
            Slir <strong>{Math.round(t.clutchSlipRatio * 100)} %</strong> ·{' '}
            <strong style={{ color: clutchCol }}>{Math.round(t.clutchTemp_C)} °C</strong>
            {t.clutchTemp_C >= 360 ? (
              <span className="pt-pill bad"> SKYDD</span>
            ) : t.clutchOverheatWarn ? (
              <span className="pt-pill warn"> VARM</span>
            ) : null}
          </span>
        </div>
      </div>

      {/* Temperaturer, tryck & effektflöde */}
      <div className="pt-grid4">
        <div className="pt-tile" title="Kylvätsketemperatur (termostat 87 °C, visko-kylfläkt 96 °C till / 91 °C från)">
          <span className="muted">Kylvätska</span>
          <strong style={{ color: coolCol }}>{Math.round(t.coolantTemp_C)} °C</strong>
          <small className={t.fanActive ? 'warn' : 'muted'}>{t.fanActive ? 'FLÄKT PÅ' : 'Termostat'}</small>
        </div>
        <div className="pt-tile" title="Motorolja temperatur och oljetryck (varvtals- och viskositetsberoende)">
          <span className="muted">Olja</span>
          <strong>{Math.round(t.oilTemp_C)} °C</strong>
          <small className="muted">{f1(t.oilPressure_bar)} bar</small>
        </div>
        <div className="pt-tile" title="Avgastemperatur före turbo (EGT)">
          <span className="muted">Avgas EGT</span>
          <strong style={{ color: egtCol }}>{Math.round(t.egt_C)} °C</strong>
          <small className="muted">Turbo {f1(t.turboBoost * 2.4)} b</small>
        </div>
        <div className="pt-tile" title="Effektflöde: på drivhjulen vs drivline- och hjälpagregatsförlust">
          <span className="muted">Hjul / Förlust</span>
          <strong>{Math.round(t.wheelPower_kW)} kW</strong>
          <small className="muted">−{Math.round(t.drivetrainLoss_kW)} kW</small>
        </div>
      </div>

      {/* 2D BSFC & bränsle / LNG */}
      <div className="pt-sec">
        <div className="pt-row">
          <span className="muted">{isLng ? 'LNG + tänddiesel' : 'Diesel (2D BSFC)'}</span>
          {t.fuelCutOff ? (
            <strong style={{ color: '#3fb950' }}>0,0 {per100Unit} · FUEL CUT-OFF</strong>
          ) : (
            <strong>
              {f1(primaryRate)} {flowUnit}
              {t.fuelPer100km != null ? ` · ${f1(t.fuelPer100km)} ${per100Unit}` : ''}
            </strong>
          )}
        </div>
        <div className="pt-row small muted">
          <span>
            Snitt: <strong style={{ color: '#e6edf3' }}>{avgPer100 != null ? `${f1(avgPer100)} ${per100Unit}` : '–'}</strong>
            {isLng && ` (+${f1(t.fuelRate_lph)} l/h tändd.)`}
          </span>
          <span>
            BSFC {Math.round(t.bsfc_gPerKwh)} g/kWh
            {t.instantThermalEff > 0.01 ? ` · η ${Math.round(t.instantThermalEff * 100)} %` : ''}
          </span>
        </div>
      </div>

      {/* 15-sekunders rullande telemetrigraf */}
      <div className="pt-spark-box">
        <div className="pt-row small muted" style={{ marginBottom: 3 }}>
          <span>15 s telemetri</span>
          <span className="pt-spark-leg">
            <b style={{ color: '#58a6ff' }}>RPM</b> · <b style={{ color: '#f59e0b' }}>Last</b> · <b style={{ color: '#3fb950' }}>Flöde</b>
          </span>
        </div>
        <svg viewBox={`0 0 ${SW} ${SH}`} className="pt-spark-svg" aria-label="15 sekunders rullande motorgraf">
          <line x1="0" y1={SH / 2} x2={SW} y2={SH / 2} stroke="rgba(148,163,184,0.14)" strokeDasharray="2 3" />
          <path d={sparkPath((s) => s.rpm, rpmMax)} fill="none" stroke="#58a6ff" strokeWidth="1.4" />
          <path d={sparkPath((s) => s.loadPct, 100)} fill="none" stroke="#f59e0b" strokeWidth="1.3" opacity="0.88" />
          <path d={sparkPath((s) => s.rate, maxRateAxis)} fill="none" stroke="#3fb950" strokeWidth="1.3" opacity="0.85" />
        </svg>
      </div>
    </aside>
  );
}
