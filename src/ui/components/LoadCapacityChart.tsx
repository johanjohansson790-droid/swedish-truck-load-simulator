/**
 * Interaktivt Lastdiagram (Lastkapacitetskurva / Load Distribution Curve) i SVG.
 *
 * Visar max ytterligare nyttolast [ton] som kan placeras vid varje längsposition u [m] från framstammen
 * utan att överskrida juridiska/tekniska axel-, boggi-, bruttovikts- eller kopplingsgränser (S / U),
 * färgkodad efter vilken gräns som styr i respektive zon.
 */
import { useMemo, useState } from 'react';
import { capacityProfile, type CapacityOptions, type CapacityPoint, type CapacityResult } from '../../capacity';
import type { ThermoWallConfig } from '../../cargo/thermoWall';
import type { CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs } from './format';

export interface LoadCapacityChartProps {
  vehicle: VehicleProfile;
  items: CargoItem[];
  options: CapacityOptions;
  cargoCog?: { x: number; y: number } | null;
  thermoWall?: ThermoWallConfig | null;
  /** Kompakt utskriftsläge för A4-lastbladet (ljus bakgrund, ingen interaktiv hovring) */
  compact?: boolean;
  /** Valfri rubrik */
  title?: string;
}

function limitCategory(id: string | undefined): { key: string; label: string; color: string } {
  if (!id) return { key: 'none', label: 'Ingen nådd gräns', color: '#64748b' };
  if (id.startsWith('coupling.')) return { key: 'coupling', label: 'Stödlast S / Kingpin U', color: '#eab308' };
  if (id.startsWith('physics')) return { key: 'physics', label: 'Axel lyfter', color: '#ef4444' };
  if (id.includes('gross')) return { key: 'gross', label: 'Bruttovikt / Totalvikt', color: '#a855f7' };
  if (id.includes('group.')) return { key: 'group', label: 'Boggi / Trippel', color: '#22c55e' };
  if (id.endsWith('.A1') || id.endsWith('.D1')) return { key: 'front', label: 'Framaxel', color: '#3b82f6' };
  return { key: 'axle', label: 'Axeltryck', color: '#06b6d4' };
}

const nf1 = (n: number) => n.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = (n: number) => n.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function LoadCapacityChart({
  vehicle,
  items,
  options,
  cargoCog = null,
  thermoWall = null,
  compact = false,
  title,
}: LoadCapacityChartProps) {
  const [showEmptyRef, setShowEmptyRef] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const L = vehicle.cargoSpace.length_mm / 1000;
  const frontM = vehicle.cargoSpace.front_mm / 1000;
  const isTractor = vehicle.category === 'tractor';
  const hasLoaded = items.some((i) => i.loaded);

  const current: CapacityResult = useMemo(() => {
    if (isTractor || !(L > 0)) return { points: [], baseAllowed: false, baseProblems: [], ignored: [], best: null };
    return capacityProfile(vehicle, items, { ...options, stepM: L > 10 ? 0.25 : 0.15 });
  }, [vehicle, items, options, L, isTractor]);

  const emptyRef: CapacityResult | null = useMemo(() => {
    if (isTractor || !showEmptyRef || !hasLoaded || !(L > 0)) return null;
    return capacityProfile(vehicle, [], { ...options, stepM: L > 10 ? 0.25 : 0.15 });
  }, [showEmptyRef, hasLoaded, vehicle, options, L, isTractor]);

  if (isTractor || !(L > 0)) return null;

  const W = compact ? 520 : 460;
  const H = compact ? 148 : 196;
  const padL = 42;
  const padR = 14;
  const padT = 16;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxKg = Math.max(
    2000,
    ...(current.points.map((p) => p.kg)),
    ...(emptyRef ? emptyRef.points.map((p) => p.kg) : []),
  );
  // Avrunda Y-tak snyggt till närmaste jämna 2 eller 5 ton
  const stepTon = maxKg > 20000 ? 5 : maxKg > 8000 ? 2 : 1;
  const yMaxKg = Math.ceil(maxKg / (stepTon * 1000)) * stepTon * 1000;

  const toX = (u: number) => padL + (Math.max(0, Math.min(L, u)) / L) * plotW;
  const toY = (kg: number) => padT + plotH - (Math.max(0, Math.min(yMaxKg, kg)) / yMaxKg) * plotH;

  // Bygg sammanhängande färgade segment utifrån begränsande gräns
  const segments: Array<{ color: string; points: CapacityPoint[] }> = [];
  for (const pt of current.points) {
    const col = limitCategory(pt.limitedBy?.id).color;
    const prev = segments[segments.length - 1];
    if (prev && prev.color === col) {
      prev.points.push(pt);
    } else {
      segments.push({
        color: col,
        points: prev ? [prev.points[prev.points.length - 1]!, pt] : [pt],
      });
    }
  }

  // Samla unika kategorier som faktiskt förekommer i diagrammet till förklaringen
  const legendMap = new Map<string, { label: string; color: string }>();
  for (const pt of current.points) {
    if (pt.kg <= 0 && !current.baseAllowed) continue;
    const cat = limitCategory(pt.limitedBy?.id);
    if (!legendMap.has(cat.key)) legendMap.set(cat.key, { label: cat.label, color: cat.color });
  }

  const cogU = cargoCog ? cargoCog.x / 1000 - frontM : null;
  const activePt = hoverIdx !== null && current.points[hoverIdx] ? current.points[hoverIdx]! : null;

  const yTicks: number[] = [];
  for (let t = 0; t <= yMaxKg / 1000 + 1e-6; t += stepTon) yTicks.push(t);

  const xStep = L > 10 ? 2 : L > 6 ? 1 : 1;
  const xTicks: number[] = [];
  for (let u = 0; u <= L + 1e-6; u += xStep) xTicks.push(u);

  const fg = compact ? '#1e293b' : '#cbd5e1';
  const muted = compact ? '#475569' : '#94a3b8';
  const grid = compact ? '#e2e8f0' : '#263242';
  const bg = compact ? '#f8fafc' : '#0f1620';

  return (
    <div className={compact ? 'ps-cap-chart' : 'cap-chart'} style={{ marginTop: compact ? 8 : 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
        <strong className="small">{title ?? 'Lastdiagram – max tilläggslast längs flaket'}</strong>
        {!compact && hasLoaded && (
          <label className="check small muted" style={{ margin: 0 }}>
            <input
              type="checkbox"
              checked={showEmptyRef}
              onChange={(e) => setShowEmptyRef(e.target.checked)}
            />{' '}
            Visa kurva för tomt fordon
          </label>
        )}
      </div>

      {!current.baseAllowed && current.baseProblems.length > 0 && (
        <div className={compact ? 'ps-meta' : 'notice err small'} style={{ marginBottom: 6 }}>
          Nuvarande lastfall ligger redan över/utanför gräns ({current.baseProblems.slice(0, 2).join(' · ')}) – tilläggskapaciteten är 0 kg tills överlasten åtgärdats.
        </div>
      )}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`Lastdiagram för ${vehicle.registration}: max tilläggslast längs flaket`}
        style={{ display: 'block', background: bg, borderRadius: 6, border: `1px solid ${grid}`, touchAction: 'none' }}
        onPointerMove={
          compact
            ? undefined
            : (e) => {
                if (current.points.length === 0) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
                const u = ((svgX - padL) / plotW) * L;
                if (u < -0.2 || u > L + 0.2) {
                  setHoverIdx(null);
                  return;
                }
                let bestI = 0;
                let bestD = Infinity;
                for (let i = 0; i < current.points.length; i++) {
                  const d = Math.abs(current.points[i]!.u - u);
                  if (d < bestD) {
                    bestD = d;
                    bestI = i;
                  }
                }
                setHoverIdx(bestI);
              }
        }
        onPointerLeave={compact ? undefined : () => setHoverIdx(null)}
      >
        {/* Horisontellt rutnät + Y-axel (ton) */}
        {yTicks.map((ton) => {
          const y = toY(ton * 1000);
          return (
            <g key={ton}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke={grid} strokeWidth={1} />
              <text x={padL - 5} y={y + 3.5} textAnchor="end" fontSize={9.5} fill={muted}>
                {ton} t
              </text>
            </g>
          );
        })}

        {/* Vertikala X-markeringar (meter från framstam) */}
        {xTicks.map((u) => {
          const x = toX(u);
          return (
            <g key={u}>
              <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke={grid} strokeWidth={0.7} strokeDasharray="2 3" />
              <text x={x} y={padT + plotH + 12} textAnchor="middle" fontSize={9} fill={muted}>
                {u} m
              </text>
            </g>
          );
        })}

        {/* Axelmarkeringar under golvlinjen */}
        {vehicle.axles.map((ax) => {
          const uAx = ax.position_mm / 1000 - frontM;
          if (uAx < -0.3 || uAx > L + 0.3) return null;
          const x = toX(uAx);
          const lifted = options.lifted.includes(ax.id);
          return (
            <g key={ax.id} opacity={lifted ? 0.4 : 0.9}>
              <polygon
                points={`${x},${padT + plotH + 15} ${x - 3.5},${padT + plotH + 21} ${x + 3.5},${padT + plotH + 21}`}
                fill={ax.coupling ? '#eab308' : ax.driven ? '#38bdf8' : muted}
              />
              <text x={x} y={padT + plotH + 30} textAnchor="middle" fontSize={8.5} fontWeight={700} fill={fg}>
                {ax.id}
              </text>
            </g>
          );
        })}

        {/* Streckad referenskurva för tomt fordon */}
        {emptyRef && emptyRef.points.length > 1 && (
          <polyline
            fill="none"
            stroke={muted}
            strokeWidth={1.5}
            strokeDasharray="4 3"
            opacity={0.7}
            points={emptyRef.points.map((p) => `${toX(p.u).toFixed(1)},${toY(p.kg).toFixed(1)}`).join(' ')}
          />
        )}

        {/* Färgkodad kapacitetskurva (yta + linje) */}
        {current.baseAllowed &&
          segments.map((seg, i) => {
            if (seg.points.length < 2) return null;
            const linePts = seg.points.map((p) => `${toX(p.u).toFixed(1)},${toY(p.kg).toFixed(1)}`).join(' ');
            const firstX = toX(seg.points[0]!.u).toFixed(1);
            const lastX = toX(seg.points[seg.points.length - 1]!.u).toFixed(1);
            const baseY = (padT + plotH).toFixed(1);
            return (
              <g key={i}>
                <polygon
                  points={`${firstX},${baseY} ${linePts} ${lastX},${baseY}`}
                  fill={seg.color}
                  opacity={compact ? 0.16 : 0.22}
                />
                <polyline fill="none" stroke={seg.color} strokeWidth={2.2} strokeLinejoin="round" points={linePts} />
              </g>
            );
          })}

        {/* Termovägg */}
        {thermoWall?.enabled && (
          <g>
            <line
              x1={toX(thermoWall.u_m)}
              y1={padT}
              x2={toX(thermoWall.u_m)}
              y2={padT + plotH}
              stroke="#38bdf8"
              strokeWidth={1.8}
              strokeDasharray="4 3"
            />
            <text x={toX(thermoWall.u_m)} y={padT - 3} textAnchor="middle" fontSize={8.5} fill="#38bdf8" fontWeight={700}>
              Vägg
            </text>
          </g>
        )}

        {/* Nuvarande last-TP */}
        {cogU !== null && cogU >= 0 && cogU <= L && (
          <g>
            <line
              x1={toX(cogU)}
              y1={padT}
              x2={toX(cogU)}
              y2={padT + plotH}
              stroke="#f97316"
              strokeWidth={1.5}
              strokeDasharray="3 2"
            />
            <circle cx={toX(cogU)} cy={padT + 5} r={3.5} fill="#f97316" />
            <text x={toX(cogU) + 5} y={padT + 8} fontSize={8.5} fontWeight={700} fill="#f97316">
              TP
            </text>
          </g>
        )}

        {/* Bästa plats (toppunkt) */}
        {current.best && current.best.kg > 0 && (
          <circle
            cx={toX(current.best.u)}
            cy={toY(current.best.kg)}
            r={3.5}
            fill={compact ? '#0f172a' : '#f8fafc'}
            stroke="#22c55e"
            strokeWidth={1.6}
          />
        )}

        {/* Interaktiv hovringsmarkör */}
        {activePt && (
          <g>
            <line
              x1={toX(activePt.u)}
              y1={padT}
              x2={toX(activePt.u)}
              y2={padT + plotH}
              stroke={fg}
              strokeWidth={1}
              strokeDasharray="2 2"
            />
            <circle
              cx={toX(activePt.u)}
              cy={toY(activePt.kg)}
              r={4.2}
              fill={limitCategory(activePt.limitedBy?.id).color}
              stroke="#ffffff"
              strokeWidth={1.4}
            />
          </g>
        )}
      </svg>

      {/* Live-avläsning eller sammanfattning av toppkapacitet */}
      <div className="small num" style={{ marginTop: 4, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
        {activePt ? (
          <span>
            Vid <strong>u = {nf2(activePt.u)} m</strong>: max <strong>{kgs(activePt.kg)}</strong>
            {activePt.limitedBy ? ` · begränsas av ${activePt.limitedBy.label}` : ''}
          </span>
        ) : current.best && current.best.kg > 0 ? (
          <span>
            Bästa punkt: <strong>u = {nf1(current.best.u)} m</strong> → max{' '}
            <strong>{kgs(current.best.kg)}</strong>
            {current.best.limitedBy ? ` (${current.best.limitedBy.label})` : ''}
          </span>
        ) : (
          <span className="muted">Ingen kvarvarande tilläggskapacitet inom kända gränser.</span>
        )}
      </div>

      {/* Färgförklaring */}
      {legendMap.size > 0 && (
        <div className="row small muted" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
          {[...legendMap.values()].map((item) => (
            <span key={item.label} className="row" style={{ gap: 4, alignItems: 'center' }}>
              <i style={{ width: 9, height: 9, borderRadius: 2, background: item.color, display: 'inline-block' }} />
              {item.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
