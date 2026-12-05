/**
 * Avancerad Fordonsinfo- & Drivlinemeny (4 flikar):
 *  1. Fordonskort & Jämförelse (2D-sidoprofil med måttkedjor, fullständigt datablad med proveniensbrickor,
 *     däckrullradie samt sida-vid-sida-jämförelse mellan två fordonsprofiler)
 *  2. Drivlina, Diagram & Drivlinelabb (interaktivt motor-/VEB+-diagram, sågtandsdiagram km/h vs RPM,
 *     dragkrafts- & backtagningsdiagram vid aktuell bruttovikt samt icke-förstörande Drivlinelabb)
 *  3. Axlar, Boggi & Redigering (VehiclePanel inkl. redigerbar drivlina & däckdimension)
 *  4. Kalibrering & Vågprotokoll (CalibrationPanel)
 */
import { useMemo, useState } from 'react';
import type { Measurement } from '../../calibration/calibration';
import type { CargoItem } from '../../cargo/types';
import {
  computeEngineCurvePoints,
  computeSawtoothChart,
  computeTractiveEffortChart,
  ENGINE_PRESET_LIST,
  GEARBOX_FAMILIES,
  hasPowertrainOverride,
  resolveDriveTyreRadius,
  resolvePowertrain,
  type GearboxFamily,
  type PowertrainOverride,
  type ResolvedPowertrainSpec,
} from '../../physics/powertrain';
import type { HctPresetId } from '../../physics/multiArticulation';
import { parseTyreSize } from '../../physics/tyres';
import { provenanceStatus } from '../../vehicles/provenance';
import type { CustomSemiProfile } from '../../vehicles/semiBuilder';
import type { CustomTrailerProfile } from '../../vehicles/trailerBuilder';
import type { ProvenanceStatus, VehicleProfile } from '../../vehicles/types';
import { CalibrationPanel } from './CalibrationPanel';
import { kgs, mms, provText } from './format';
import { TrailerProfilesPanel } from './TrailerProfilesPanel';
import { VehiclePanel } from './VehiclePanel';

export type VehicleModalTab = 'card' | 'powertrain' | 'edit' | 'calibration' | 'trailers';
type TabId = VehicleModalTab;

const f1 = (v: number) => v.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const f2 = (v: number) => v.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function ProvChip({ status, title }: { status: ProvenanceStatus; title?: string }) {
  return (
    <span className={`chip prov-${status}`} title={title}>
      {provText[status]}
    </span>
  );
}

/** Skalriktig 2D-sidoprofil i SVG med måttkedjor för totallängd, axelavstånd, boggi, överhäng, skåp/vändskiva och höjd. */
function VehicleSideProfileSvg({ vehicle }: { vehicle: VehicleProfile }) {
  const isTractor = vehicle.category === 'tractor';
  const a1 = vehicle.axles[0]?.position_mm ?? 0;
  const lastAx = vehicle.axles.at(-1)?.position_mm ?? 6000;
  const rearOv = vehicle.rearOverhang_mm ?? (isTractor ? 850 : 2400);
  const lenKnown = vehicle.dimensions?.length_mm != null;
  const heightKnown = vehicle.dimensions?.height_mm != null;
  const totalLen = vehicle.dimensions?.length_mm ?? lastAx + rearOv + 1350;
  const frontOv = Math.max(850, totalLen - lastAx - rearOv);
  const totalH = vehicle.dimensions?.height_mm ?? (isTractor ? 3850 : 4300);
  const floorH = vehicle.cargoSpace.floorHeight_mm ?? 1200;
  const boxFront = vehicle.cargoSpace.front_mm;
  const boxLen = vehicle.cargoSpace.length_mm;
  const fwPos = isTractor ? (vehicle.coupling?.position_mm ?? Math.round(lastAx - 700)) : null;
  const fwEstimated = isTractor && vehicle.provenance['coupling.position_mm']?.status !== 'verified' && vehicle.provenance['coupling.position_mm']?.status !== 'measured';

  const padL = 56;
  const padR = 88;
  const padT = 26;
  const padB = 56;
  const W = 660;
  const H = 228;
  const scale = Math.min((W - padL - padR) / Math.max(7000, totalLen), (H - padT - padB) / Math.max(3800, totalH));
  const groundY = H - padB;
  // x_mm = 0 vid A1 → fronten ligger på -frontOv (vänster i ritningen)
  const xPx = (mmFromA1: number) => padL + (mmFromA1 + frontOv) * scale;
  const yPx = (mmAboveGround: number) => groundY - mmAboveGround * scale;

  const cabX0 = xPx(-frontOv);
  const cabEndMm = isTractor
    ? Math.max(950, Math.min((fwPos ?? 2600) - 700, 1750))
    : Math.max(500, boxFront - 120);
  const cabX1 = xPx(cabEndMm);
  const cabTopY = yPx(isTractor ? totalH : Math.min(totalH - 250, 3450));
  const boxX0 = xPx(boxFront);
  const boxX1 = xPx(boxFront + boxLen);
  const boxTopY = yPx(totalH);
  const floorY = yPx(floorH);
  const frameY = yPx(920);
  const rearX = xPx(lastAx + rearOv);
  const fwX = fwPos !== null ? xPx(fwPos) : null;
  const fwTopY = yPx(1250);
  const dimTopY = isTractor ? cabTopY : boxTopY;

  return (
    <div className="avm-svg-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="avm-svg" aria-label={`2D sidoprofil med mått för ${vehicle.registration}`}>
        {/* Marklinje */}
        <line x1={padL - 20} y1={groundY} x2={W - padR + 20} y2={groundY} stroke="rgba(148,163,184,0.35)" strokeWidth="1.2" />

        {/* Chassiram */}
        <rect x={cabX0 + 8} y={frameY} width={Math.max(40, rearX - cabX0 - 12)} height={Math.max(6, 220 * scale)} rx="2" fill="#233042" stroke="#475569" strokeWidth="1" />

        {/* Hytt */}
        <path
          d={`M ${cabX0 + 6} ${frameY} L ${cabX0} ${yPx(1900)} L ${cabX0 + 12} ${cabTopY} L ${cabX1} ${cabTopY} L ${cabX1} ${frameY} Z`}
          fill="rgba(56,189,248,0.16)"
          stroke="#58a6ff"
          strokeWidth="1.4"
        />
        {/* Vindruta */}
        <path
          d={`M ${cabX0 + 4} ${yPx(2150)} L ${cabX0 + 13} ${yPx(3080)} L ${cabX0 + 34} ${yPx(3080)} L ${cabX0 + 34} ${yPx(2150)} Z`}
          fill="rgba(121,192,255,0.28)"
          stroke="rgba(121,192,255,0.65)"
          strokeWidth="1"
        />

        {isTractor && fwX !== null && fwPos !== null ? (
          /* Vändskiva (kingpin-sadel) för dragbil */
          <g>
            {/* Sadelplatta & konsol */}
            <path
              d={`M ${fwX - 24} ${frameY} L ${fwX - 18} ${fwTopY} L ${fwX + 18} ${fwTopY} L ${fwX + 26} ${frameY} Z`}
              fill="rgba(245,158,11,0.28)"
              stroke="#f59e0b"
              strokeWidth="1.5"
            />
            <line x1={fwX} y1={fwTopY - 22} x2={fwX} y2={frameY + 2} stroke="#f59e0b" strokeWidth="1.4" strokeDasharray="3 2" />
            <circle cx={fwX} cy={fwTopY} r={3.5} fill="#fbbf24" stroke="#0e1520" strokeWidth="1" />
            <text x={fwX} y={fwTopY - 27} textAnchor="middle" fontSize="10" fill="#fbbf24" fontWeight="600">
              Vändskiva {fwPos.toLocaleString('sv-SE')} mm bakom A1{fwEstimated ? ' (uppsk.)' : ''}
            </text>
          </g>
        ) : (
          /* Skåp / Lastutrymme */
          <>
            <rect x={boxX0} y={boxTopY} width={Math.max(40, boxX1 - boxX0)} height={Math.max(20, floorY - boxTopY)} rx="2" fill="rgba(148,163,184,0.14)" stroke="#94a3b8" strokeWidth="1.4" />
            <text x={(boxX0 + boxX1) / 2} y={(boxTopY + floorY) / 2 + 4} textAnchor="middle" fontSize="11" fill="#cdd6e0" fontWeight="600">
              Lastutrymme {(boxLen / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m ×{' '}
              {(vehicle.cargoSpace.width_mm / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m
            </text>
          </>
        )}

        {/* Axlar & Hjul */}
        {vehicle.axles.map((ax) => {
          const parsed = parseTyreSize(ax.tyre?.size);
          const rMm = parsed ? parsed.diameter * 500 : 506;
          const rPx = Math.max(10, rMm * scale);
          const cx = xPx(ax.position_mm);
          const cy = groundY - rPx;
          return (
            <g key={ax.id}>
              <circle cx={cx} cy={cy} r={rPx} fill="#0e1520" stroke={ax.driven ? '#f59e0b' : ax.steered ? '#38bdf8' : '#94a3b8'} strokeWidth="2.4" />
              <circle cx={cx} cy={cy} r={rPx * 0.48} fill="#1e293b" stroke="#64748b" strokeWidth="1" />
              <text x={cx} y={cy + 3.5} textAnchor="middle" fontSize="8.5" fill="#f8fafc" fontWeight="700">
                {ax.id}
              </text>
            </g>
          );
        })}

        {/* Måttkedja: Totalhöjd till höger */}
        <g stroke="#79c0ff" strokeWidth="1" fill="#79c0ff" fontSize="9.5">
          <line x1={rearX + 14} y1={dimTopY} x2={rearX + 14} y2={groundY} />
          <line x1={rearX + 9} y1={dimTopY} x2={rearX + 19} y2={dimTopY} />
          <line x1={rearX + 9} y1={groundY} x2={rearX + 19} y2={groundY} />
          <text x={rearX + 20} y={(dimTopY + groundY) / 2 + 3} stroke="none" fontWeight="600">
            {heightKnown ? `${totalH.toLocaleString('sv-SE')} mm` : `~${totalH.toLocaleString('sv-SE')} mm`}
          </text>
          {!heightKnown && (
            <text x={rearX + 20} y={(dimTopY + groundY) / 2 + 14} stroke="none" fontSize="8" fill="#94a3b8">
              (ej angivet)
            </text>
          )}
        </g>

        {/* Måttkedja 1 (under mark): Axelavstånd & överhäng */}
        {(() => {
          const yDim1 = groundY + 18;
          const pts = [
            { x0: -frontOv, x1: a1, lbl: `FÖ ${Math.round(frontOv)}` },
            ...vehicle.axles.slice(1).map((ax, i) => ({
              x0: vehicle.axles[i]!.position_mm,
              x1: ax.position_mm,
              lbl: `${Math.round(ax.position_mm - vehicle.axles[i]!.position_mm).toLocaleString('sv-SE')}`,
            })),
            { x0: lastAx, x1: lastAx + rearOv, lbl: `BÖ ${Math.round(rearOv)}` },
          ];
          return pts.map((seg, i) => {
            const sx0 = xPx(seg.x0);
            const sx1 = xPx(seg.x1);
            return (
              <g key={i} fontSize="9" fill="#cbd5e1">
                <line x1={sx0} y1={groundY + 4} x2={sx0} y2={yDim1 + 5} stroke="rgba(148,163,184,0.45)" strokeWidth="0.9" />
                <line x1={sx1} y1={groundY + 4} x2={sx1} y2={yDim1 + 5} stroke="rgba(148,163,184,0.45)" strokeWidth="0.9" />
                <line x1={sx0 + 2} y1={yDim1} x2={sx1 - 2} y2={yDim1} stroke="#94a3b8" strokeWidth="1" />
                <text x={(sx0 + sx1) / 2} y={yDim1 - 3} textAnchor="middle">
                  {seg.lbl}
                </text>
              </g>
            );
          });
        })()}

        {/* Måttkedja 2 (längst ned): Totallängd */}
        <g fontSize="10" fill="#e6edf3">
          <line x1={cabX0} y1={groundY + 38} x2={rearX} y2={groundY + 38} stroke="#58a6ff" strokeWidth="1.2" />
          <line x1={cabX0} y1={groundY + 33} x2={cabX0} y2={groundY + 43} stroke="#58a6ff" strokeWidth="1.2" />
          <line x1={rearX} y1={groundY + 33} x2={rearX} y2={groundY + 43} stroke="#58a6ff" strokeWidth="1.2" />
          <text x={(cabX0 + rearX) / 2} y={groundY + 51} textAnchor="middle" fontWeight="700">
            Totallängd {lenKnown ? `${totalLen.toLocaleString('sv-SE')} mm` : `~${totalLen.toLocaleString('sv-SE')} mm (ej angivet)`} ·
            Orange = drivaxel, Cyan = styrd axel
          </text>
        </g>
      </svg>
    </div>
  );
}

/** Interaktivt Motor-, Effekt- & VEB+-diagram (hovra för exakta värden vid valfritt varvtal). */
function EngineCurvesSvg({
  spec,
  compareSpec,
  compareLabel,
}: {
  spec: ResolvedPowertrainSpec;
  compareSpec?: ResolvedPowertrainSpec | null;
  compareLabel?: string;
}) {
  const pts = useMemo(() => computeEngineCurvePoints(spec, 50), [spec]);
  const cmpPts = useMemo(() => (compareSpec ? computeEngineCurvePoints(compareSpec, 50) : null), [compareSpec]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const W = 540;
  const H = 220;
  const padL = 46;
  const padR = 46;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const rpmMin = 600;
  const rpmMax = 2400;
  const maxTorque = Math.ceil((Math.max(spec.torque_Nm, compareSpec?.torque_Nm ?? 0) * 1.12) / 500) * 500;
  const maxPower =
    Math.ceil((Math.max(spec.power_kW, spec.engineBrake_kW ?? 0, compareSpec?.power_kW ?? 0) * 1.15) / 100) * 100;

  const xOf = (r: number) => padL + ((r - rpmMin) / (rpmMax - rpmMin)) * plotW;
  const yTorq = (nm: number) => padT + plotH - (Math.max(0, Math.min(1, nm / maxTorque)) * plotH);
  const yPwr = (kw: number) => padT + plotH - (Math.max(0, Math.min(1, kw / maxPower)) * plotH);

  const pathOf = (arr: typeof pts, fn: (p: (typeof pts)[number]) => number) =>
    arr.map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.rpm).toFixed(1)},${fn(p).toFixed(1)}`).join(' ');

  const hovered = hoverIdx !== null ? pts[hoverIdx] ?? null : null;

  return (
    <div className="avm-chart-box">
      <div className="avm-chart-head">
        <strong>Motor-, Vridmoment- &amp; Motorbromsdiagram</strong>
        <span className="small muted">
          {hovered ? (
            <>
              <strong style={{ color: '#e6edf3' }}>{hovered.rpm} rpm</strong> · Moment{' '}
              <strong style={{ color: '#f59e0b' }}>{Math.round(hovered.torque_Nm)} Nm</strong> · Effekt{' '}
              <strong style={{ color: '#58a6ff' }}>{Math.round(hovered.power_kW)} kW</strong>
              {spec.engineBrake_kW ? (
                <>
                  {' '}· {spec.auxBrakeLabel} <strong style={{ color: '#38bdf8' }}>{Math.round(hovered.retarder_kW)} kW</strong>
                </>
              ) : null}{' '}
              · BSFC <strong>{Math.round(hovered.bsfcFull_gPerKwh)} g/kWh</strong>
            </>
          ) : (
            'Hovra över kurvan för exakta värden vid valfritt varvtal'
          )}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="avm-svg"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
          const frac = Math.max(0, Math.min(1, (relX - padL) / plotW));
          setHoverIdx(Math.round(frac * (pts.length - 1)));
        }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="#0c131d" stroke="rgba(148,163,184,0.22)" />
        {/* Grönt ekonomiband */}
        <rect
          x={xOf(spec.peakTorqueLow_rpm)}
          y={padT}
          width={Math.max(4, xOf(spec.peakTorqueHigh_rpm) - xOf(spec.peakTorqueLow_rpm))}
          height={plotH}
          fill="rgba(63,185,80,0.12)"
        />
        <text x={(xOf(spec.peakTorqueLow_rpm) + xOf(spec.peakTorqueHigh_rpm)) / 2} y={padT + 12} textAnchor="middle" fontSize="8.5" fill="#4ade80">
          Grön ekonomizon
        </text>
        {/* Grid */}
        {[800, 1000, 1200, 1400, 1600, 1800, 2000, 2200].map((r) => (
          <g key={r}>
            <line x1={xOf(r)} y1={padT} x2={xOf(r)} y2={padT + plotH} stroke="rgba(148,163,184,0.12)" strokeDasharray="2 3" />
            <text x={xOf(r)} y={H - 11} textAnchor="middle" fontSize="9" fill="#8b98a8">
              {r}
            </text>
          </g>
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = padT + plotH * (1 - f);
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="rgba(148,163,184,0.1)" />
              <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="8.5" fill="#f59e0b">
                {Math.round(maxTorque * f)}
              </text>
              <text x={W - padR + 5} y={y + 3} textAnchor="start" fontSize="8.5" fill="#58a6ff">
                {Math.round(maxPower * f)}
              </text>
            </g>
          );
        })}
        <text x={padL - 5} y={padT - 5} textAnchor="end" fontSize="8.5" fill="#f59e0b">
          Nm
        </text>
        <text x={W - padR + 5} y={padT - 5} textAnchor="start" fontSize="8.5" fill="#58a6ff">
          kW
        </text>
        <text x={padL + plotW / 2} y={H - 1} textAnchor="middle" fontSize="8.5" fill="#8b98a8">
          Motorvarvtal [rpm]
        </text>

        {/* Jämförelsefordonets momentkurva */}
        {cmpPts && (
          <path d={pathOf(cmpPts, (p) => yTorq(p.torque_Nm))} fill="none" stroke="#a371f7" strokeWidth="1.6" strokeDasharray="5 3" opacity="0.8" />
        )}
        {/* VEB+ / motorbroms */}
        {spec.engineBrake_kW && spec.engineBrake_kW > 0 && (
          <path d={pathOf(pts, (p) => yPwr(p.retarder_kW))} fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeDasharray="4 2" />
        )}
        {/* Effekt & Moment */}
        <path d={pathOf(pts, (p) => yPwr(p.power_kW))} fill="none" stroke="#58a6ff" strokeWidth="2.2" />
        <path d={pathOf(pts, (p) => yTorq(p.torque_Nm))} fill="none" stroke="#f59e0b" strokeWidth="2.5" />

        {/* Hover-markör */}
        {hovered && (
          <g>
            <line x1={xOf(hovered.rpm)} y1={padT} x2={xOf(hovered.rpm)} y2={padT + plotH} stroke="rgba(255,255,255,0.45)" strokeWidth="1" />
            <circle cx={xOf(hovered.rpm)} cy={yTorq(hovered.torque_Nm)} r="4" fill="#f59e0b" stroke="#fff" strokeWidth="1.2" />
            <circle cx={xOf(hovered.rpm)} cy={yPwr(hovered.power_kW)} r="4" fill="#58a6ff" stroke="#fff" strokeWidth="1.2" />
            {spec.engineBrake_kW && (
              <circle cx={xOf(hovered.rpm)} cy={yPwr(hovered.retarder_kW)} r="3.5" fill="#38bdf8" stroke="#fff" strokeWidth="1" />
            )}
          </g>
        )}
      </svg>
      <div className="pt-legend small">
        <span>
          <i style={{ background: '#f59e0b' }} /> Vridmoment ({Math.round(spec.torque_Nm).toLocaleString('sv-SE')} Nm)
        </span>
        <span>
          <i style={{ background: '#58a6ff' }} /> Effekt ({Math.round(spec.power_kW)} kW)
        </span>
        {spec.engineBrake_kW && (
          <span>
            <i style={{ background: '#38bdf8' }} /> {spec.auxBrakeLabel} ({Math.round(spec.engineBrake_kW)} kW)
          </span>
        )}
        {compareSpec && compareLabel && (
          <span>
            <i style={{ background: '#a371f7' }} /> Jämförelse: {compareLabel} ({Math.round(compareSpec.torque_Nm)} Nm)
          </span>
        )}
      </div>
    </div>
  );
}

/** Sågtandsdiagram (km/h vs RPM för C1 + 1–12) med markerad 80 km/h-linje. */
function SawtoothSvg({ spec }: { spec: ResolvedPowertrainSpec }) {
  const chart = useMemo(() => computeSawtoothChart(spec), [spec]);
  const W = 540;
  const H = 205;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const vMax = 100;
  const rpmMin = 500;
  const rpmMax = 2400;

  const xV = (v: number) => padL + (Math.max(0, Math.min(vMax, v)) / vMax) * plotW;
  const yR = (r: number) => padT + plotH - (Math.max(0, Math.min(1, (r - rpmMin) / (rpmMax - rpmMin))) * plotH);

  return (
    <div className="avm-chart-box">
      <div className="avm-chart-head">
        <strong>Sågtandsdiagram (Växelstege km/h ↔ RPM)</strong>
        <span className="small muted">
          80 km/h på 12:an:{' '}
          <strong style={{ color: chart.topGearInGreenAt80 ? '#3fb950' : '#d29922' }}>
            {Math.round(chart.topGearRpmAt80_kmh)} rpm
          </strong>{' '}
          · 90 km/h: <strong>{Math.round(chart.topGearRpmAt90_kmh)} rpm</strong>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="avm-svg">
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="#0c131d" stroke="rgba(148,163,184,0.22)" />
        {/* Grönt ekonomiband horisontellt */}
        <rect
          x={padL}
          y={yR(spec.peakTorqueHigh_rpm)}
          width={plotW}
          height={Math.max(4, yR(spec.peakTorqueLow_rpm) - yR(spec.peakTorqueHigh_rpm))}
          fill="rgba(63,185,80,0.13)"
        />
        {[800, 1200, 1600, 2000, 2300].map((r) => (
          <g key={r}>
            <line x1={padL} y1={yR(r)} x2={padL + plotW} y2={yR(r)} stroke="rgba(148,163,184,0.11)" />
            <text x={padL - 5} y={yR(r) + 3} textAnchor="end" fontSize="8.5" fill="#8b98a8">
              {r}
            </text>
          </g>
        ))}
        {[0, 20, 40, 60, 80, 100].map((v) => (
          <g key={v}>
            <line
              x1={xV(v)}
              y1={padT}
              x2={xV(v)}
              y2={padT + plotH}
              stroke={v === 80 ? 'rgba(56,189,248,0.55)' : 'rgba(148,163,184,0.11)'}
              strokeDasharray={v === 80 ? '4 2' : '2 3'}
            />
            <text x={xV(v)} y={H - 10} textAnchor="middle" fontSize="9" fill={v === 80 ? '#38bdf8' : '#8b98a8'}>
              {v}
            </text>
          </g>
        ))}
        <text x={padL + plotW / 2} y={H - 1} textAnchor="middle" fontSize="8.5" fill="#8b98a8">
          Hastighet [km/h]
        </text>
        {/* Växellinjer (C1 och 1–12) */}
        {chart.gears.map((g) => {
          const x0 = xV(g.speedAtIdle_kmh);
          const y0 = yR(spec.idle_rpm);
          const cappedV = Math.min(vMax, g.speedAtMax_kmh);
          const endRpm = g.speedAtMax_kmh > vMax ? spec.redline_rpm * (vMax / g.speedAtMax_kmh) : spec.redline_rpm;
          const x1 = xV(cappedV);
          const y1 = yR(endRpm);
          const col = g.gear === 0 ? '#94a3b8' : g.gear === spec.directGear ? '#3fb950' : g.range === 'low' ? '#f59e0b' : '#58a6ff';
          return (
            <g key={g.gear}>
              <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={col} strokeWidth={g.gear === spec.directGear || g.gear === 12 ? 2.1 : 1.3} opacity={g.gear === 0 ? 0.7 : 0.92} />
              {(g.gear === 0 || g.gear === 1 || g.gear === 4 || g.gear === 6 || g.gear === 8 || g.gear === 10 || g.gear === 11 || g.gear === 12) && (
                <text x={Math.min(W - padR - 6, x1 + 2)} y={Math.max(padT + 9, y1 - 2)} fontSize="8" fill={col} fontWeight="700">
                  {g.label}
                </text>
              )}
            </g>
          );
        })}
        {/* 80 km/h arbetspunkt på högsta växeln */}
        <circle cx={xV(80)} cy={yR(chart.topGearRpmAt80_kmh)} r="4.5" fill="#38bdf8" stroke="#fff" strokeWidth="1.4" />
      </svg>
    </div>
  );
}

/** Dragkrafts- & backtagningsdiagram (kN & % vid aktuell bruttovikt). */
function TractiveEffortSvg({
  spec,
  grossMass_kg,
  driveLoad_kg,
  roadMu,
  frontArea_m2,
}: {
  spec: ResolvedPowertrainSpec;
  grossMass_kg: number;
  driveLoad_kg: number;
  roadMu: number;
  frontArea_m2: number;
}) {
  const chart = useMemo(
    () => computeTractiveEffortChart(spec, grossMass_kg, { frontArea_m2, driveLoad_kg, mu: roadMu }),
    [spec, grossMass_kg, frontArea_m2, driveLoad_kg, roadMu],
  );
  const W = 540;
  const H = 210;
  const padL = 44;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const vMax = 90;
  const d1Peak = chart.gears[1]?.peakForce_kN ?? 120;
  const fMax = Math.min(240, Math.ceil((Math.max(d1Peak * 0.9, (chart.gripLimit_kN ?? 80) * 1.25, 80)) / 20) * 20);

  const xV = (v: number) => padL + (Math.max(0, Math.min(vMax, v)) / vMax) * plotW;
  const yF = (kn: number) => padT + plotH - (Math.max(0, Math.min(1, kn / fMax)) * plotH);

  return (
    <div className="avm-chart-box">
      <div className="avm-chart-head">
        <strong>Dragkrafts- &amp; Backtagningsdiagram vid {(grossMass_kg / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} t bruttovikt</strong>
        <span className="small muted">
          Startförmåga C1: <strong>{f1(chart.startGradeC1_pct)} %</strong> · D1: <strong>{f1(chart.startGradeD1_pct)} %</strong>
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="avm-svg">
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="#0c131d" stroke="rgba(148,163,184,0.22)" />
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = padT + plotH * (1 - f);
          return (
            <g key={f}>
              <line x1={padL} y1={y} x2={padL + plotW} y2={y} stroke="rgba(148,163,184,0.1)" />
              <text x={padL - 5} y={y + 3} textAnchor="end" fontSize="8.5" fill="#8b98a8">
                {Math.round(fMax * f)}
              </text>
            </g>
          );
        })}
        {[0, 15, 30, 45, 60, 75, 90].map((v) => (
          <g key={v}>
            <line x1={xV(v)} y1={padT} x2={xV(v)} y2={padT + plotH} stroke="rgba(148,163,184,0.1)" strokeDasharray="2 3" />
            <text x={xV(v)} y={H - 10} textAnchor="middle" fontSize="9" fill="#8b98a8">
              {v}
            </text>
          </g>
        ))}
        <text x={padL - 5} y={padT - 5} textAnchor="end" fontSize="8.5" fill="#8b98a8">
          kN
        </text>
        <text x={padL + plotW / 2} y={H - 1} textAnchor="middle" fontSize="8.5" fill="#8b98a8">
          Hastighet [km/h]
        </text>

        {/* Drivaxelgrepp-linje μ·N_drive */}
        {chart.gripLimit_kN != null && chart.gripLimit_kN <= fMax && (
          <g>
            <line x1={padL} y1={yF(chart.gripLimit_kN)} x2={padL + plotW} y2={yF(chart.gripLimit_kN)} stroke="#f85149" strokeWidth="1.3" strokeDasharray="5 3" />
            <text x={padL + plotW - 4} y={yF(chart.gripLimit_kN) - 3} textAnchor="end" fontSize="8" fill="#f85149">
              Drivgrepp μ={f1(roadMu)} ({f1(chart.gripLimit_kN)} kN)
            </text>
          </g>
        )}

        {/* Motståndskurvor för 0 %, 4 %, 6 %, 8 % och 10 % */}
        {[0, 4, 6, 8, 10].map((gp) => {
          const pts = chart.resistances[gp] ?? [];
          if (pts.length < 2) return null;
          const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xV(p.speed_kmh).toFixed(1)},${yF(p.force_kN).toFixed(1)}`).join(' ');
          const last = pts[pts.length - 1]!;
          return (
            <g key={gp}>
              <path d={d} fill="none" stroke={gp === 0 ? '#64748b' : '#d29922'} strokeWidth={gp === 0 ? 1 : 1.1} strokeDasharray="3 3" opacity={gp === 0 ? 0.65 : 0.78} />
              {last.force_kN <= fMax && (
                <text x={xV(last.speed_kmh) - 2} y={yF(last.force_kN) - 2} textAnchor="end" fontSize="7.5" fill={gp === 0 ? '#94a3b8' : '#e3b341'}>
                  {gp === 0 ? '0%' : `+${gp}%`}
                </text>
              )}
            </g>
          );
        })}

        {/* Växlarnas dragkraftskurvor (växel 1–12) */}
        {chart.gears.slice(1).map((g) => {
          if (g.points.length < 2) return null;
          const d = g.points
            .map((p, i) => `${i === 0 ? 'M' : 'L'}${xV(p.speed_kmh).toFixed(1)},${yF(p.force_kN).toFixed(1)}`)
            .join(' ');
          const col = g.gear === spec.directGear ? '#3fb950' : g.gear <= 6 ? '#f59e0b' : '#58a6ff';
          return <path key={g.gear} d={d} fill="none" stroke={col} strokeWidth={g.gear === spec.directGear || g.gear === 12 ? 2 : 1.35} opacity="0.9" />;
        })}
      </svg>

      {/* Jämviktsfarter i motlut */}
      <div className="avm-grade-strip num">
        {chart.gradeBalances.map((gb) => (
          <div key={gb.gradePct} className="avm-grade-cell">
            <span className="muted">Motlut +{gb.gradePct} %</span>
            <strong>{gb.balanceSpeed_kmh > 0 ? `${Math.round(gb.balanceSpeed_kmh)} km/h` : 'Orkar ej'}</strong>
            <small className="muted">{gb.balanceSpeed_kmh > 0 ? `${gb.gearLabel} · ${gb.rpm} rpm` : 'Överlast / halt'}</small>
          </div>
        ))}
      </div>
    </div>
  );
}

export function AdvancedVehicleModal({
  baseVehicle,
  vehicle,
  vehicles,
  resolvedPowertrain,
  powertrainLab,
  onChangePowertrainLab,
  chassisLabModified,
  onResetChassisLab,
  grossMass_kg,
  driveLoad_kg,
  roadMu,
  hasTrailer,
  lockedMission,
  items,
  lifted,
  measurements,
  onUpdateVehicle,
  onImportVehicle,
  onCreateVehicle,
  onDeleteVehicle,
  onResetVehicle,
  initialTab = 'card',
  initialTrailerSection = 'drawbar',
  customTrailers = [],
  activeCustomTrailerId = null,
  onCreateCustomTrailer,
  onUpdateCustomTrailer,
  onAttachCustomTrailer,
  onDeleteCustomTrailer,
  customSemis = [],
  activeHctPresetId = null,
  activeCustomSemiIds = null,
  onCreateCustomSemi,
  onUpdateCustomSemi,
  onAttachCustomSemi,
  onAttachCustomSemiToSlot,
  onDeleteCustomSemi,
  onAddMeasurement,
  onImportMeasurements,
  onRemoveMeasurement,
  onStartTestDrive,
}: {
  baseVehicle: VehicleProfile;
  vehicle: VehicleProfile;
  vehicles: VehicleProfile[];
  resolvedPowertrain: ResolvedPowertrainSpec;
  powertrainLab?: PowertrainOverride;
  onChangePowertrainLab: (ov: PowertrainOverride | undefined, replace?: boolean) => void;
  chassisLabModified: boolean;
  onResetChassisLab: () => void;
  grossMass_kg: number;
  driveLoad_kg: number;
  roadMu: number;
  hasTrailer: boolean;
  lockedMission: boolean;
  items: CargoItem[];
  lifted: string[];
  measurements: Measurement[];
  onUpdateVehicle: (p: VehicleProfile) => void;
  onImportVehicle: (p: VehicleProfile) => void;
  onCreateVehicle?: (p: VehicleProfile) => void;
  onDeleteVehicle?: (vehicleId: string) => void;
  onResetVehicle: () => void;
  initialTab?: VehicleModalTab;
  initialTrailerSection?: 'drawbar' | 'semi';
  customTrailers?: readonly CustomTrailerProfile[];
  activeCustomTrailerId?: string | null;
  onCreateCustomTrailer?: (ct: CustomTrailerProfile, attachNow: boolean) => void;
  onUpdateCustomTrailer?: (ct: CustomTrailerProfile) => void;
  onAttachCustomTrailer?: (ct: CustomTrailerProfile) => void;
  onDeleteCustomTrailer?: (id: string) => void;
  customSemis?: readonly CustomSemiProfile[];
  activeHctPresetId?: HctPresetId | null;
  activeCustomSemiIds?: Record<string, string> | null;
  onCreateCustomSemi?: (cs: CustomSemiProfile, attachNow: boolean) => void;
  onUpdateCustomSemi?: (cs: CustomSemiProfile) => void;
  onAttachCustomSemi?: (cs: CustomSemiProfile) => void;
  onAttachCustomSemiToSlot?: (slotId: string, cs: CustomSemiProfile) => void;
  onDeleteCustomSemi?: (id: string) => void;
  onAddMeasurement: (m: Measurement) => void;
  onImportMeasurements?: (list: Measurement[]) => number;
  onRemoveMeasurement: (id: string) => void;
  onStartTestDrive?: () => void;
}) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const otherVehicles = useMemo(() => vehicles.filter((v) => v.id !== vehicle.id), [vehicles, vehicle.id]);
  const [compareId, setCompareId] = useState<string>('');
  const compareVehicle = useMemo(
    () => (compareId ? vehicles.find((v) => v.id === compareId) ?? null : null),
    [compareId, vehicles],
  );
  const comparePowertrain = useMemo(
    () => (compareVehicle ? resolvePowertrain(compareVehicle) : null),
    [compareVehicle],
  );

  const sawtooth = useMemo(() => computeSawtoothChart(resolvedPowertrain), [resolvedPowertrain]);
  const compareSawtooth = useMemo(
    () => (comparePowertrain ? computeSawtoothChart(comparePowertrain) : null),
    [comparePowertrain],
  );
  const frontArea = ((vehicle.dimensions?.width_mm ?? 2590) / 1000) * ((vehicle.dimensions?.height_mm ?? 4300) / 1000);
  const tractive = useMemo(
    () => computeTractiveEffortChart(resolvedPowertrain, grossMass_kg, { frontArea_m2: frontArea, driveLoad_kg, mu: roadMu }),
    [resolvedPowertrain, grossMass_kg, frontArea, driveLoad_kg, roadMu],
  );
  const compareTractive = useMemo(
    () =>
      comparePowertrain
        ? computeTractiveEffortChart(comparePowertrain, grossMass_kg, { frontArea_m2: frontArea, driveLoad_kg, mu: roadMu })
        : null,
    [comparePowertrain, grossMass_kg, frontArea, driveLoad_kg, roadMu],
  );
  const driveTyre = useMemo(() => resolveDriveTyreRadius(vehicle), [vehicle]);
  const labActive = !lockedMission && hasPowertrainOverride(powertrainLab);

  // Saknad källa visas alltid som "okänd" – aldrig som verifierad (regel 1)
  const provOf = (key: string): ProvenanceStatus => provenanceStatus(vehicle, key);

  const updateLab = (patch: Partial<PowertrainOverride>, replace = false) => {
    if (lockedMission) return;
    const next: PowertrainOverride = { ...(powertrainLab ?? {}), ...patch };
    onChangePowertrainLab(hasPowertrainOverride(next) ? next : undefined, replace);
  };

  return (
    <div className="avm">
      <div className="avm-header-bar">
        <div className="avm-tabs" role="tablist" aria-label="Avancerad fordonsmeny">
          {(
            [
              ['card', 'Fordonskort & Jämförelse'],
              ['powertrain', `Drivlina & Diagram${labActive ? ' ●' : ''}`],
              ['edit', 'Axlar, Boggi & Redigering'],
              ['calibration', 'Kalibrering & Vågprotokoll'],
              [
                'trailers',
                customTrailers.length + customSemis.length > 0
                  ? `Släpprofiler (${customTrailers.length + customSemis.length})`
                  : 'Släpprofiler',
              ],
            ] as [TabId, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`btn ${tab === id ? 'primary' : ''}`}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {onStartTestDrive && (
          <button type="button" className="btn primary" onClick={onStartTestDrive} title="Stäng menyn och starta 3D-provkörning med aktuell drivlina">
            Provkör {labActive ? '(Drivlinelabb)' : 'nu'} ▶
          </button>
        )}
      </div>

      {(chassisLabModified || labActive) && (
        <div className="axle-lab-banner">
          <span>
            {labActive && (
              <>
                <strong>Drivlinelabb aktivt (Experiment):</strong> {resolvedPowertrain.engineLabel} · {GEARBOX_FAMILIES[resolvedPowertrain.gearboxFamily].shortLabel} ·{' '}
                {f2(resolvedPowertrain.rearAxleRatio)}:1.{' '}
              </>
            )}
            {chassisLabModified && (
              <>
                <strong>Axellabb aktivt:</strong> Flyttade axellägen på {vehicle.registration}.
              </>
            )}
          </span>
          <div className="row" style={{ gap: 6 }}>
            {labActive && (
              <button type="button" className="btn ghost small" onClick={() => onChangePowertrainLab(undefined)}>
                Återställ Drivlinelabb
              </button>
            )}
            {chassisLabModified && (
              <button type="button" className="btn ghost small" onClick={onResetChassisLab}>
                Återställ Axellabb
              </button>
            )}
          </div>
        </div>
      )}

      {/* ==================== FLIK 1: FORDONSKORT & JÄMFÖRELSE ==================== */}
      {tab === 'card' && (
        <div className="col">
          <div className="panel">
            <div className="avm-card-head">
              <div>
                <h2 style={{ margin: 0 }}>
                  {vehicle.registration} — {vehicle.make} {vehicle.model} {vehicle.axleConfiguration} {vehicle.modelYear ?? ''}
                </h2>
                <div className="small muted">
                  {vehicle.bodyType ?? 'Tung lastbil'} · {resolvedPowertrain.engineLabel} · {Math.round(resolvedPowertrain.power_kW)} kW /{' '}
                  {Math.round(resolvedPowertrain.torque_Nm).toLocaleString('sv-SE')} Nm
                </div>
              </div>
              {otherVehicles.length > 0 && (
                <label className="avm-compare-pick small">
                  <span className="muted">Jämför med:</span>
                  <select value={compareId} onChange={(e) => setCompareId(e.target.value)}>
                    <option value="">Ingen jämförelse</option>
                    {otherVehicles.map((ov) => (
                      <option key={ov.id} value={ov.id}>
                        {ov.registration} · {ov.make} {ov.model}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <VehicleSideProfileSvg vehicle={vehicle} />
          </div>

          {/* Sida-vid-sida jämförelsetabell om jämförelsefordon är valt */}
          {compareVehicle && comparePowertrain && compareSawtooth && compareTractive && (
            <div className="panel avm-compare-panel">
              <h3>
                Jämförelse: {vehicle.registration} ({vehicle.make} {vehicle.model}) vs {compareVehicle.registration} ({compareVehicle.make} {compareVehicle.model})
              </h3>
              <div className="table-scroll">
                <table className="checks num">
                  <thead>
                    <tr className="small muted">
                      <td>Egenskap</td>
                      <td>
                        <strong>{vehicle.registration}</strong>
                      </td>
                      <td>
                        <strong>{compareVehicle.registration}</strong>
                      </td>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>Motor &amp; Bränsle</td>
                      <td>
                        {resolvedPowertrain.engineLabel} ({resolvedPowertrain.fuelKind === 'lng' ? 'LNG' : 'Diesel'})
                      </td>
                      <td>
                        {comparePowertrain.engineLabel} ({comparePowertrain.fuelKind === 'lng' ? 'LNG' : 'Diesel'})
                      </td>
                    </tr>
                    <tr>
                      <td>Effekt / Max vridmoment</td>
                      <td>
                        <strong>{Math.round(resolvedPowertrain.power_kW)} kW</strong> / {Math.round(resolvedPowertrain.torque_Nm).toLocaleString('sv-SE')} Nm
                      </td>
                      <td>
                        <strong>{Math.round(comparePowertrain.power_kW)} kW</strong> / {Math.round(comparePowertrain.torque_Nm).toLocaleString('sv-SE')} Nm
                      </td>
                    </tr>
                    <tr>
                      <td>Motorbroms / Hjälpbroms</td>
                      <td>
                        {resolvedPowertrain.auxBrakeLabel} {resolvedPowertrain.engineBrake_kW ?? '–'} kW
                      </td>
                      <td>
                        {comparePowertrain.auxBrakeLabel} {comparePowertrain.engineBrake_kW ?? '–'} kW
                      </td>
                    </tr>
                    <tr>
                      <td>Växellåda × Slutväxel</td>
                      <td>
                        {GEARBOX_FAMILIES[resolvedPowertrain.gearboxFamily].shortLabel} × {f2(resolvedPowertrain.rearAxleRatio)}:1
                      </td>
                      <td>
                        {GEARBOX_FAMILIES[comparePowertrain.gearboxFamily].shortLabel} × {f2(comparePowertrain.rearAxleRatio)}:1
                      </td>
                    </tr>
                    <tr>
                      <td>Varvtal i 80 km/h (12:an)</td>
                      <td>
                        <strong>{Math.round(sawtooth.topGearRpmAt80_kmh)} rpm</strong>
                      </td>
                      <td>
                        <strong>{Math.round(compareSawtooth.topGearRpmAt80_kmh)} rpm</strong>
                      </td>
                    </tr>
                    <tr>
                      <td>Startförmåga C1 / D1 (vid {f1(grossMass_kg / 1000)} t)</td>
                      <td>
                        {f1(tractive.startGradeC1_pct)} % / {f1(tractive.startGradeD1_pct)} %
                      </td>
                      <td>
                        {f1(compareTractive.startGradeC1_pct)} % / {f1(compareTractive.startGradeD1_pct)} %
                      </td>
                    </tr>
                    <tr>
                      <td>Tjänstevikt / Maxlast / Totalvikt</td>
                      <td>
                        {kgs(vehicle.weights.kerb_kg)} / {kgs(vehicle.weights.payloadMax_kg)} / {kgs(vehicle.weights.grossTechnical_kg)}
                      </td>
                      <td>
                        {kgs(compareVehicle.weights.kerb_kg)} / {kgs(compareVehicle.weights.payloadMax_kg)} / {kgs(compareVehicle.weights.grossTechnical_kg)}
                      </td>
                    </tr>
                    <tr>
                      <td>Yttermått (L × B × H)</td>
                      <td>
                        {mms(vehicle.dimensions?.length_mm)} × {mms(vehicle.dimensions?.width_mm)} × {mms(vehicle.dimensions?.height_mm)}
                      </td>
                      <td>
                        {mms(compareVehicle.dimensions?.length_mm)} × {mms(compareVehicle.dimensions?.width_mm)} × {mms(compareVehicle.dimensions?.height_mm)}
                      </td>
                    </tr>
                    <tr>
                      <td>Skåp innermått (L × B)</td>
                      <td>
                        {mms(vehicle.cargoSpace.length_mm)} × {mms(vehicle.cargoSpace.width_mm)}
                      </td>
                      <td>
                        {mms(compareVehicle.cargoSpace.length_mm)} × {mms(compareVehicle.cargoSpace.width_mm)}
                      </td>
                    </tr>
                    <tr>
                      <td>Max släp / Max tågvikt</td>
                      <td>
                        {kgs(vehicle.coupling?.maxTrailer_kg)} / {kgs(vehicle.coupling?.maxTrain_kg)}
                      </td>
                      <td>
                        {kgs(compareVehicle.coupling?.maxTrailer_kg)} / {kgs(compareVehicle.coupling?.maxTrain_kg)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <EngineCurvesSvg spec={resolvedPowertrain} compareSpec={comparePowertrain} compareLabel={compareVehicle.registration} />
            </div>
          )}

          {/* Tekniskt datablad i 2-kolumnsrutnät med proveniensbrickor */}
          <div className="avm-grid2">
            <div className="panel">
              <h3>Identitet &amp; Chassi</h3>
              <table className="checks">
                <tbody>
                  <tr>
                    <td className="muted">Reg.nr / Märke</td>
                    <td>
                      <strong>{vehicle.registration}</strong> · {vehicle.make} {vehicle.model}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('model')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Årsmodell / Tillverkad</td>
                    <td className="num">
                      {vehicle.modelYear ?? '–'} {vehicle.manufactured ? `(${vehicle.manufactured})` : ''}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('modelYear')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Chassinummer (VIN)</td>
                    <td className="num">{vehicle.vin ?? '–'}</td>
                    <td className="r">
                      <ProvChip status={provOf('vin')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Axelkonfiguration</td>
                    <td>{vehicle.axleConfiguration}</td>
                    <td className="r">
                      <ProvChip status={provOf('axleConfiguration')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Längd × Bredd × Höjd</td>
                    <td className="num">
                      {mms(vehicle.dimensions?.length_mm)} × {mms(vehicle.dimensions?.width_mm)} × {mms(vehicle.dimensions?.height_mm)}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('dimensions')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Bakre överhäng</td>
                    <td className="num">{mms(vehicle.rearOverhang_mm)}</td>
                    <td className="r">
                      <ProvChip status={provOf('rearOverhang_mm')} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="panel">
              <h3>Vikter &amp; Koppling</h3>
              <table className="checks">
                <tbody>
                  <tr>
                    <td className="muted">Tjänstevikt (register)</td>
                    <td className="num">
                      <strong>{kgs(vehicle.weights.kerb_kg)}</strong>
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('weights.kerb_kg')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Totalvikt / Maxlast</td>
                    <td className="num">
                      {kgs(vehicle.weights.grossTechnical_kg)} / {kgs(vehicle.weights.payloadMax_kg)}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('weights.grossTechnical_kg')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Tekn. max Fram / Boggi</td>
                    <td className="num">
                      {kgs(vehicle.axles[0]?.technicalMax_kg)} / {kgs(vehicle.groups[1]?.technicalMax_kg)}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('groups.bogie.technicalMax_kg')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Max släp / Max tåg</td>
                    <td className="num">
                      {kgs(vehicle.coupling?.maxTrailer_kg)} / {kgs(vehicle.coupling?.maxTrain_kg)}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('coupling')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Kopplingsvärden D / Dc / V / S</td>
                    <td className="num">
                      {vehicle.coupling?.dValue_kN ?? '–'} / {vehicle.coupling?.dcValue_kN ?? '–'} / {vehicle.coupling?.vValue_kN ?? '–'} kN · S{' '}
                      {vehicle.coupling?.maxVertical_kg ?? '–'} kg
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('coupling')} />
                    </td>
                  </tr>
                  <tr>
                    <td className="muted">Laståtkomst</td>
                    <td className="small">
                      Bak: {vehicle.bodyAccess?.rear ? 'Ja' : vehicle.bodyAccess?.rear === false ? 'Nej' : '?'} · Vänster:{' '}
                      {vehicle.bodyAccess?.left ? 'Ja' : vehicle.bodyAccess?.left === false ? 'Nej' : '?'} · Bakgavellyft:{' '}
                      {vehicle.bodyAccess?.tailLift ? 'Ja' : vehicle.bodyAccess?.tailLift === false ? 'Nej' : '?'}
                    </td>
                    <td className="r">
                      <ProvChip status={provOf('bodyAccess.left')} />
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Däck, hjul & rullradie */}
          <div className="panel">
            <h3>Axlar, Däckdimension &amp; Beräknad Rullradie</h3>
            <div className="table-scroll">
              <table className="checks num">
                <thead>
                  <tr className="small muted">
                    <td>Axel</td>
                    <td>Läge</td>
                    <td>Däckdimension</td>
                    <td>Montage &amp; Fjädring</td>
                    <td>Spårvidd</td>
                    <td>Fri radie / r_rull</td>
                    <td>Varv/km</td>
                  </tr>
                </thead>
                <tbody>
                  {vehicle.axles.map((ax) => {
                    const parsed = parseTyreSize(ax.tyre?.size);
                    const rFree = parsed ? parsed.diameter / 2 : 0.50625;
                    const rRoll = rFree * 0.975;
                    const rpk = 1000 / (2 * Math.PI * rRoll);
                    return (
                      <tr key={ax.id}>
                        <td>
                          <strong>{ax.id}</strong>{' '}
                          <span className="small muted">
                            {ax.driven ? 'Driv' : ax.role === 'steer' ? 'Styr' : 'Stöd'}
                          </span>
                        </td>
                        <td>{mms(ax.position_mm)}</td>
                        <td>{ax.tyre?.size ?? <span className="muted">Okänd (typ 315/70 R22,5)</span>}</td>
                        <td className="small">
                          {ax.twinTyres === true ? 'Dubbel' : ax.twinTyres === false ? 'Enkel' : 'Montage ?'} ·{' '}
                          {ax.airSuspension === true ? 'Luft' : ax.airSuspension === false ? 'Blad' : 'Fjädr. ?'}
                          {ax.steered ? ' · Styrd' : ''}
                          {ax.liftable ? ' · Lyftbar' : ''}
                        </td>
                        <td>{mms(ax.trackWidth_mm)}</td>
                        <td>
                          {Math.round(rFree * 1000)} / <strong>{Math.round(rRoll * 1000)} mm</strong>{' '}
                          {!parsed && <span className="small muted">(uppsk.)</span>}
                        </td>
                        <td>{Math.round(rpk)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              Aktiv drivhjulsrullradie i körfysiken: <strong>{Math.round(driveTyre.rollingRadius_m * 1000)} mm</strong> ({Math.round(driveTyre.revsPerKm)} varv/km) ·{' '}
              <ProvChip status={driveTyre.provenance.status} title={driveTyre.provenance.note} />
            </div>
          </div>
        </div>
      )}

      {/* ==================== FLIK 2: DRIVLINA, DIAGRAM & DRIVLINELABB ==================== */}
      {tab === 'powertrain' && (
        <div className="col">
          {/* Nyckeltalsrad */}
          <div className="avm-kpi-strip num">
            <div className="avm-kpi">
              <span className="muted small">Motor &amp; Bränsle</span>
              <strong>
                {Math.round(resolvedPowertrain.power_kW)} kW / {Math.round(resolvedPowertrain.torque_Nm).toLocaleString('sv-SE')} Nm
              </strong>
              <div className="avm-kpi-sub">
                <span>
                  {resolvedPowertrain.cylinders === 8 ? 'V8' : 'Rak-6'} · {resolvedPowertrain.fuelKind === 'lng' ? 'LNG HPDI' : 'Diesel'}
                </span>
                <ProvChip status={resolvedPowertrain.provenance.torque_Nm.status} title={resolvedPowertrain.provenance.torque_Nm.note} />
              </div>
            </div>
            <div className="avm-kpi">
              <span className="muted small">Växellåda × Slutväxel</span>
              <strong>
                {resolvedPowertrain.gearboxRatios[11] === 0.8 ? 'Överväxel 0,80' : 'Direkt 1,00'} × {f2(resolvedPowertrain.rearAxleRatio)}:1
              </strong>
              <div className="avm-kpi-sub">
                <span>12:an tot {f2(resolvedPowertrain.totalRatios[11]!)}:1</span>
                <ProvChip status={resolvedPowertrain.provenance.rearAxleRatio.status} title={resolvedPowertrain.provenance.rearAxleRatio.note} />
              </div>
            </div>
            <div className="avm-kpi">
              <span className="muted small">Marschvarv i 80 km/h</span>
              <strong style={{ color: sawtooth.topGearInGreenAt80 ? '#3fb950' : '#d29922' }}>
                {Math.round(sawtooth.topGearRpmAt80_kmh)} rpm
              </strong>
              <div className="avm-kpi-sub">
                <span>Grön zon {resolvedPowertrain.peakTorqueLow_rpm}–{resolvedPowertrain.peakTorqueHigh_rpm}</span>
              </div>
            </div>
            <div className="avm-kpi">
              <span className="muted small">Startförmåga ({hasTrailer ? 'ekipage' : 'bil'} {f1(grossMass_kg / 1000)} t)</span>
              <strong>
                C1 {f1(tractive.startGradeC1_pct)} % · D1 {f1(tractive.startGradeD1_pct)} %
              </strong>
              <div className="avm-kpi-sub">
                <span>vid μ = {f1(roadMu)}</span>
              </div>
            </div>
          </div>

          {/* Drivlinelabb (Fritt läge) */}
          <div className="panel avm-lab">
            <div className="avm-card-head">
              <div>
                <h3 style={{ margin: 0 }}>
                  Drivlinelabb {labActive && <span className="avm-badge-exp">EXPERIMENT AKTIVT</span>}
                </h3>
                <div className="small muted">
                  Experimentera fritt med referensmotorer, direkt-/överväxellåda och bakaxelutväxling utan att ändra fordonets sparade registerprofil.
                </div>
              </div>
              {labActive && !lockedMission && (
                <button type="button" className="btn small" onClick={() => onChangePowertrainLab(undefined)}>
                  Återställ till original
                </button>
              )}
            </div>

            {lockedMission ? (
              <div className="notice">
                Drivlinelabbet är låst i pågående uppdrag så alla spelar med fordonets originaldrivlina. Byt till <strong>Fritt läge</strong> för att experimentera!
              </div>
            ) : (
              <div className="avm-lab-controls">
                {/* Referensmotorer */}
                <div className="avm-lab-group">
                  <span className="small muted">Motor / Referensmotor (Experiment):</span>
                  <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    <button
                      type="button"
                      className={`btn small ${!powertrainLab?.enginePresetId ? 'sel' : ''}`}
                      onClick={() => updateLab({ enginePresetId: null, customPower_kW: null, customTorque_Nm: null })}
                    >
                      Original ({vehicle.registration})
                    </button>
                    {ENGINE_PRESET_LIST.map((ep) => (
                      <button
                        key={ep.id}
                        type="button"
                        className={`btn small ${powertrainLab?.enginePresetId === ep.id ? 'sel' : ''}`}
                        onClick={() => updateLab({ enginePresetId: ep.id, customPower_kW: null, customTorque_Nm: null })}
                        title={ep.note}
                      >
                        {ep.shortLabel} ({ep.power_kW} kW / {ep.torque_Nm} Nm)
                      </button>
                    ))}
                  </div>
                </div>

                {/* Växellådstyp */}
                <div className="avm-lab-row2">
                  <div className="avm-lab-group">
                    <span className="small muted">Växellådstyp:</span>
                    <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                      <button
                        type="button"
                        className={`btn small ${!powertrainLab?.gearboxFamily ? 'sel' : ''}`}
                        onClick={() => updateLab({ gearboxFamily: null })}
                      >
                        Profilens standard
                      </button>
                      {(['direct_12', 'overdrive_12'] as GearboxFamily[]).map((fam) => (
                        <button
                          key={fam}
                          type="button"
                          className={`btn small ${powertrainLab?.gearboxFamily === fam ? 'sel' : ''}`}
                          onClick={() => updateLab({ gearboxFamily: fam })}
                        >
                          {GEARBOX_FAMILIES[fam].shortLabel}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Slutväxel */}
                  <div className="avm-lab-group">
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="small muted">Slutväxel (bakaxelutväxling):</span>
                      <strong className="num">{f2(resolvedPowertrain.rearAxleRatio)}:1</strong>
                    </div>
                    <input
                      type="range"
                      min={2.47}
                      max={3.91}
                      step={0.01}
                      value={resolvedPowertrain.rearAxleRatio}
                      onChange={(e) => updateLab({ rearAxleRatio: parseFloat(e.target.value) }, true)}
                      style={{ width: '100%' }}
                    />
                    <div className="row" style={{ flexWrap: 'wrap', gap: 5 }}>
                      {[2.59, 2.64, 2.85, 3.08, 3.27, 3.67].map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={`btn ghost small num ${Math.abs(resolvedPowertrain.rearAxleRatio - r) < 0.015 ? 'sel' : ''}`}
                          onClick={() => updateLab({ rearAxleRatio: r })}
                        >
                          {f2(r)}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Diagrammen */}
          <EngineCurvesSvg spec={resolvedPowertrain} />
          <div className="avm-grid2">
            <SawtoothSvg spec={resolvedPowertrain} />
            <TractiveEffortSvg
              spec={resolvedPowertrain}
              grossMass_kg={grossMass_kg}
              driveLoad_kg={driveLoad_kg}
              roadMu={roadMu}
              frontArea_m2={frontArea}
            />
          </div>

          {/* Kompakt växellådstabell */}
          <div className="panel">
            <h3>Växelstege &amp; Dragkraft per växel ({resolvedPowertrain.gearboxLabel})</h3>
            <div className="table-scroll">
              <table className="checks num">
                <thead>
                  <tr className="small muted">
                    <td>Växel</td>
                    <td>Range / Split</td>
                    <td>Låda</td>
                    <td>Total (×{f2(resolvedPowertrain.rearAxleRatio)})</td>
                    <td>η</td>
                    <td>Grön zon (km/h)</td>
                    <td>Max (km/h)</td>
                    <td>Max hjulkraft</td>
                    <td>Max lutning (motor / grepp)</td>
                  </tr>
                </thead>
                <tbody>
                  {sawtooth.gears.map((g, i) => {
                    const tr = tractive.gears[i]!;
                    const isDirect = g.gear === resolvedPowertrain.directGear;
                    return (
                      <tr key={g.gear} className={isDirect ? 'avm-direct-row' : undefined}>
                        <td>
                          <strong>{g.label}</strong>
                          {isDirect && <span className="small muted"> (Direkt)</span>}
                        </td>
                        <td className="small">
                          {g.range === 'crawler' ? 'Kryp' : g.range === 'low' ? 'Låg' : 'Hög'}
                          {g.split ? ` / ${g.split}` : ''}
                        </td>
                        <td>{f2(g.gearboxRatio)}</td>
                        <td>
                          <strong>{f2(g.totalRatio)}</strong>
                        </td>
                        <td>{(g.efficiency * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %</td>
                        <td>
                          {f1(g.speedAtGreenLow_kmh)}–{f1(g.speedAtGreenHigh_kmh)}
                        </td>
                        <td>{f1(g.speedAtMax_kmh)}</td>
                        <td>{f1(tr.peakForce_kN)} kN</td>
                        <td>
                          {f1(tr.engineMaxGrade_pct)} % / <strong>{f1(tr.effectiveMaxGrade_pct)} %</strong>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== FLIK 3: AXLAR, BOGGI & REDIGERING ==================== */}
      {tab === 'edit' && (
        <VehiclePanel
          key={baseVehicle.id}
          vehicle={baseVehicle}
          vehicles={vehicles}
          onChange={onUpdateVehicle}
          onImport={onImportVehicle}
          onCreate={onCreateVehicle}
          onDelete={onDeleteVehicle}
          onReset={onResetVehicle}
        />
      )}

      {/* ==================== FLIK 4: KALIBRERING & VÅGPROTOKOLL ==================== */}
      {tab === 'calibration' && (
        <CalibrationPanel
          key={baseVehicle.id}
          vehicle={baseVehicle}
          items={items}
          lifted={lifted}
          measurements={measurements}
          onAddMeasurement={onAddMeasurement}
          onImportMeasurements={onImportMeasurements}
          onRemoveMeasurement={onRemoveMeasurement}
          onApplyProfile={onUpdateVehicle}
        />
      )}

      {/* ==================== FLIK 5: EGNA SLÄPPROFILER ==================== */}
      {tab === 'trailers' && (
        <TrailerProfilesPanel
          customTrailers={customTrailers}
          activeCustomTrailerId={activeCustomTrailerId}
          canAttach={!lockedMission && vehicle.category !== 'tractor'}
          attachDisabledReason={
            lockedMission
              ? 'Släpbyte är låst i pågående uppdrag.'
              : vehicle.category === 'tractor'
                ? 'Dragbil med vändskiva kan inte koppla dragstångssläp – byt till skåp-/flakbil eller välj Påhängsvagnar / Semi ovan.'
                : undefined
          }
          onCreateTrailer={(ct, attachNow) => onCreateCustomTrailer?.(ct, attachNow)}
          onUpdateTrailer={(ct) => onUpdateCustomTrailer?.(ct)}
          onAttachTrailer={(ct) => onAttachCustomTrailer?.(ct)}
          onDeleteTrailer={(id) => onDeleteCustomTrailer?.(id)}
          customSemis={customSemis}
          activeHctPresetId={activeHctPresetId}
          activeCustomSemiIds={activeCustomSemiIds}
          isTractor={vehicle.category === 'tractor'}
          initialSection={initialTrailerSection}
          onCreateSemi={(cs, attachNow) => onCreateCustomSemi?.(cs, attachNow)}
          onUpdateSemi={(cs) => onUpdateCustomSemi?.(cs)}
          onAttachSemi={!lockedMission ? (cs) => onAttachCustomSemi?.(cs) : undefined}
          onAttachSemiToSlot={!lockedMission ? (slotId, cs) => onAttachCustomSemiToSlot?.(slotId, cs) : undefined}
          onDeleteSemi={(id) => onDeleteCustomSemi?.(id)}
        />
      )}
    </div>
  );
}
