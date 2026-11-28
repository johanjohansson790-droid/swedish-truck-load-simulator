import { useRef, useState } from 'react';
import type { Analysis } from '../../analysis';
import { canPlace, clampToSpace, snapCm } from '../../cargo/collision';
import { cargoSpaceOf } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor } from './format';

interface Props {
  vehicle: VehicleProfile;
  items: CargoItem[];
  selectedId: string | null;
  analysis: Analysis;
  onSelect: (id: string | null) => void;
  onPreview: (id: string, u: number, v: number) => void;
  onCommit: (id: string, u: number, v: number) => void;
  onCancel: () => void;
}

const SNAP_M = 0.03;

/**
 * Gemensam längsgeometri [mm] för vyer som ska linjera med vyn ovanifrån (samma viewBox i x).
 * x0/w: viewBox-start och -bredd; cabFront: hyttens framkant (schematisk); rearEnd: fordonets bakkant.
 */
export function planX(vehicle: VehicleProfile) {
  const cs = vehicle.cargoSpace;
  const rearEnd = Math.max(cs.front_mm + cs.length_mm, (vehicle.axles.at(-1)?.position_mm ?? 0) + (vehicle.rearOverhang_mm ?? 0));
  const cabFront = -1450;
  return { x0: cabFront - 250, w: rearEnd - cabFront + 600, rearEnd, cabFront };
}

/** Skalenlig vy ovanifrån. Enhet i SVG: mm. Fram = vänster i bild, vänster sida (förarsida) = nederkant. */
export function TopView({ vehicle, items, selectedId, analysis, onSelect, onPreview, onCommit, onCancel }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; valid: boolean } | null>(null);
  const cs = vehicle.cargoSpace;
  const W = cs.width_mm;
  const front = cs.front_mm;
  const { x0, w: vbW, rearEnd, cabFront } = planX(vehicle);
  const vb = { x: x0, y: -W / 2 - 900, w: vbW, h: W + 1700 };
  const space = cargoSpaceOf(vehicle);

  const toSvg = (e: React.PointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };

  // Magnetfästning mot väggar och andra kollins kanter (3 cm)
  const magnet = (it: CargoItem, u: number, v: number) => {
    const f = footprint({ ...it, u, v });
    const lu = f.u1 - f.u0;
    const lv = f.v1 - f.v0;
    const us = [0, space.length - lu];
    const vs = [0, space.width - lv];
    for (const o of items) {
      if (o.id === it.id || !o.loaded) continue;
      const g = footprint(o);
      us.push(g.u1, g.u0 - lu, g.u0);
      vs.push(g.v1, g.v0 - lv, g.v0);
    }
    const best = (val: number, cands: number[]) => {
      let b = val;
      let d = SNAP_M;
      for (const c of cands) if (Math.abs(c - val) < d) (d = Math.abs(c - val)), (b = c);
      return b;
    };
    return { u: best(u, us), v: best(v, vs) };
  };

  const posFromPointer = (it: CargoItem, e: React.PointerEvent, dx: number, dy: number) => {
    const p = toSvg(e);
    const f = footprint(it);
    const lv = f.v1 - f.v0;
    const leftEdgeX = p.x - dx; // mm
    const topY = p.y - dy; // mm (skärm)
    let u = (leftEdgeX - front) / 1000;
    let v = (W / 2 - topY) / 1000 - lv;
    ({ u, v } = clampToSpace(it, snapCm(u), snapCm(v), space));
    ({ u, v } = magnet(it, u, v));
    return { u: snapCm(u), v: snapCm(v) };
  };

  return (
    <div className="svgwrap">
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        width="100%"
        role="img"
        aria-label="Lastbilen ovanifrån"
        onPointerDown={(e) => {
          if (e.target === svgRef.current) onSelect(null);
        }}
      >
        {/* Skala: metermarkeringar från framaxeln */}
        {Array.from({ length: Math.floor(rearEnd / 1000) + 2 }, (_, k) => k - 1).map((m) => (
          <g key={m}>
            <line x1={m * 1000} x2={m * 1000} y1={-W / 2 - 700} y2={-W / 2 - 600} stroke="#4b5a6b" strokeWidth={12} />
            <text x={m * 1000} y={-W / 2 - 740} fill="#8b98a8" fontSize={150} textAnchor="middle">
              {m} m
            </text>
          </g>
        ))}
        <line x1={-1000} x2={(Math.floor(rearEnd / 1000) + 1) * 1000} y1={-W / 2 - 650} y2={-W / 2 - 650} stroke="#4b5a6b" strokeWidth={8} />
        {/* Hytt (schematisk) och chassi */}
        <rect x={cabFront} y={-1250} width={-cabFront + front - 120} height={2500} rx={160} fill="#1d2733" stroke="#3a4a5d" strokeWidth={16} />
        <text x={(cabFront + front) / 2} y={0} fill="#5d6d80" fontSize={170} textAnchor="middle" dominantBaseline="middle">
          hytt (schematisk)
        </text>
        {/* Axlar och hjul */}
        {vehicle.axles.map((a) => {
          const res = analysis.axles.find((x) => x.id === a.id);
          const lifted = res?.lifted;
          const tw = a.trackWidth_mm ?? 2000;
          const twin = a.twinTyres;
          return (
            <g key={a.id} opacity={lifted ? 0.35 : 1}>
              <line x1={a.position_mm} x2={a.position_mm} y1={-tw / 2 - 200} y2={tw / 2 + 200} stroke="#6e7d8f" strokeWidth={30} strokeDasharray={lifted ? '60 40' : undefined} />
              {[-1, 1].map((s) => (
                <rect key={s} x={a.position_mm - 500} y={s * (tw / 2) - (twin ? 280 : 160)} width={1000} height={twin ? 560 : 320} rx={60} fill="#0e1318" stroke="#3a4a5d" strokeWidth={14} />
              ))}
              <text x={a.position_mm} y={W / 2 + 560} fill="#c9d4df" fontSize={170} textAnchor="middle">
                {a.id}
              </text>
              <text x={a.position_mm} y={W / 2 + 760} fill="#8b98a8" fontSize={130} textAnchor="middle">
                {a.position_mm} mm
              </text>
            </g>
          );
        })}
        {/* Lastutrymme */}
        <rect x={front} y={-W / 2} width={cs.length_mm} height={W} fill="#141c25" stroke="#58a6ff" strokeWidth={16} />
        <text x={front + 40} y={-W / 2 - 60} fill="#58a6ff" fontSize={130}>
          Lastutrymme {cs.length_mm} × {cs.width_mm} mm (framstam {front} mm bakom framaxeln)
        </text>
        <text x={front + cs.length_mm - 40} y={W / 2 + 180} fill="#8b98a8" fontSize={120} textAnchor="end">
          vänster (förarsida)
        </text>
        <text x={front + cs.length_mm - 40} y={-W / 2 - 200} fill="#8b98a8" fontSize={120} textAnchor="end">
          höger
        </text>
        {/* Gods */}
        {items
          .filter((i) => i.loaded)
          .map((i) => {
            const f = footprint(i);
            const x = front + f.u0 * 1000;
            const y = W / 2 - f.v1 * 1000;
            const w = (f.u1 - f.u0) * 1000;
            const h = (f.v1 - f.v0) * 1000;
            const sel = i.id === selectedId;
            const bad = drag?.id === i.id && !drag.valid;
            const collides = analysis.placement.some((p) => p.itemId === i.id || p.otherId === i.id);
            return (
              <g
                key={i.id}
                style={{ cursor: i.fixed ? 'not-allowed' : 'grab' }}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onSelect(i.id);
                  if (i.fixed) return;
                  const p = toSvg(e);
                  (e.currentTarget as Element).setPointerCapture(e.pointerId);
                  setDrag({ id: i.id, dx: p.x - x, dy: p.y - y, valid: true });
                }}
                onPointerMove={(e) => {
                  if (!drag || drag.id !== i.id) return;
                  const { u, v } = posFromPointer(i, e, drag.dx, drag.dy);
                  const valid = canPlace(i, u, v, items, space);
                  if (valid !== drag.valid) setDrag({ ...drag, valid });
                  onPreview(i.id, u, v);
                }}
                onPointerUp={(e) => {
                  if (!drag || drag.id !== i.id) return;
                  const { u, v } = posFromPointer(i, e, drag.dx, drag.dy);
                  if (canPlace(i, u, v, items, space)) onCommit(i.id, u, v);
                  else onCancel();
                  setDrag(null);
                }}
                onPointerCancel={() => {
                  setDrag(null);
                  onCancel();
                }}
              >
                <rect
                  x={x + 8}
                  y={y + 8}
                  width={w - 16}
                  height={h - 16}
                  rx={30}
                  fill={sel ? '#f0b45a' : i.kind === 'colli' || i.kind === 'custom' ? '#7a6a9a' : '#c08a4a'}
                  fillOpacity={0.85}
                  stroke={bad || collides ? '#f85149' : sel ? '#fff' : '#5a3f1f'}
                  strokeWidth={bad || collides ? 40 : sel ? 26 : 14}
                />
                {!i.rotated && i.kind === 'EUR' && (
                  <g stroke="#5a3f1f" strokeWidth={10} opacity={0.6}>
                    <line x1={x + 40} x2={x + w - 40} y1={y + h / 2} y2={y + h / 2} />
                  </g>
                )}
                {i.stop !== null && (
                  <g pointerEvents="none">
                    <circle cx={x + 120} cy={y + 120} r={85} fill="#0b0f14" fillOpacity={0.85} />
                    <text x={x + 120} y={y + 165} fill="#e6edf3" fontSize={120} fontWeight={700} textAnchor="middle">
                      {i.stop}
                    </text>
                  </g>
                )}
                <text x={x + w / 2} y={y + h / 2 - 30} fill="#1b130a" fontSize={Math.min(170, w / 4)} fontWeight={700} textAnchor="middle" pointerEvents="none">
                  {i.name.replace(/^Pall /, 'P')}
                </text>
                <text x={x + w / 2} y={y + h / 2 + 150} fill="#1b130a" fontSize={Math.min(150, w / 5)} textAnchor="middle" pointerEvents="none">
                  {Math.round(i.mass)} kg
                </text>
              </g>
            );
          })}
        {/* Axelpositioner ovanpå godset */}
        {vehicle.axles.map((a) => (
          <line key={`ax-${a.id}`} x1={a.position_mm} x2={a.position_mm} y1={-W / 2 - 120} y2={W / 2 + 120} stroke="#e6edf3" strokeOpacity={0.55} strokeWidth={14} strokeDasharray="80 60" pointerEvents="none" />
        ))}
        {/* Positionsvisning under dragning (ovanför kollit, där fingret/handen inte skymmer) */}
        {drag &&
          (() => {
            const it = items.find((i) => i.id === drag.id);
            if (!it) return null;
            const f = footprint(it);
            const cx = front + ((f.u0 + f.u1) / 2) * 1000;
            const top = W / 2 - f.v1 * 1000;
            const label = drag.valid
              ? `${Math.round(f.u0 * 100)} cm från framstam · ${Math.round(f.v0 * 100)} cm från vänster`
              : 'Kollision – släpp för att ångra';
            const tw = label.length * 78;
            const lx = Math.min(Math.max(cx, vb.x + tw / 2 + 20), vb.x + vb.w - tw / 2 - 20);
            const ly = Math.max(top - 260, vb.y + 40);
            return (
              <g pointerEvents="none">
                <rect x={lx - tw / 2} y={ly} width={tw} height={200} rx={50} fill={drag.valid ? '#0b0f14' : '#5a1714'} stroke={drag.valid ? '#58a6ff' : '#f85149'} strokeWidth={14} opacity={0.95} />
                <text x={lx} y={ly + 138} fill="#e6edf3" fontSize={130} textAnchor="middle" fontWeight={600}>
                  {label}
                </text>
              </g>
            );
          })()}
        {/* Tyngdpunkter */}
        {analysis.cargoCog && (
          <g pointerEvents="none">
            <circle cx={analysis.cargoCog.x} cy={analysis.cargoCog.y} r={90} fill="none" stroke="#f0b45a" strokeWidth={22} />
            <line x1={analysis.cargoCog.x - 160} x2={analysis.cargoCog.x + 160} y1={analysis.cargoCog.y} y2={analysis.cargoCog.y} stroke="#f0b45a" strokeWidth={18} />
            <line y1={analysis.cargoCog.y - 160} y2={analysis.cargoCog.y + 160} x1={analysis.cargoCog.x} x2={analysis.cargoCog.x} stroke="#f0b45a" strokeWidth={18} />
          </g>
        )}
        {analysis.cog && (
          <g pointerEvents="none">
            <circle cx={analysis.cog.x} cy={analysis.cog.y} r={110} fill="#58a6ff" fillOpacity={0.35} stroke="#58a6ff" strokeWidth={22} />
            <text x={analysis.cog.x} y={-W / 2 - 330} fill="#58a6ff" fontSize={130} textAnchor="middle">
              TP {Math.round(analysis.cog.x)} mm
            </text>
          </g>
        )}
        {analysis.bogieEffectiveX !== null && (
          <g pointerEvents="none">
            <path
              d={`M ${analysis.bogieEffectiveX} ${W / 2 + 900} l -90 -150 l 180 0 z`}
              fill={statusColor(analysis.evaluation?.checks.find((c) => c.id === 'legal.group.bogie')?.status ?? 'ok')}
            />
          </g>
        )}
      </svg>
      <div className="row small muted" style={{ marginTop: 4 }}>
        <span>
          <span style={{ color: '#f0b45a' }}>⊕</span> lastens tyngdpunkt
        </span>
        <span>
          <span style={{ color: '#58a6ff' }}>●</span> hela fordonets tyngdpunkt
        </span>
        <span>▲ boggins effektiva belastningscentrum</span>
        <span>Dra pallar med finger/mus · 1 cm raster · magnet 3 cm</span>
      </div>
    </div>
  );
}
