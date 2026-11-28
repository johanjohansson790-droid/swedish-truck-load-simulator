import { useRef, useState } from 'react';
import type { Analysis } from '../../analysis';
import { canPlace, clampToSpace, snapCm } from '../../cargo/collision';
import { cargoSpaceOf } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';

interface Props {
  vehicle: VehicleProfile;
  items: CargoItem[];
  selectedId: string | null;
  analysis: Analysis;
  onSelect: (id: string | null) => void;
  onPreview: (id: string, u: number, v: number) => void;
  /** Placera (och vid behov lasta) kollit på flaket */
  onCommit: (id: string, u: number, v: number) => void;
  /** Lossa kollit till lastkajen */
  onUnload: (id: string) => void;
  onCancel: () => void;
  /** Dubbeltryck på ett kolli: rotera 90° */
  onRotate: (id: string) => void;
  showCog: boolean;
}

/** Magnet mot väggar och grannar: större för finger (12 cm ≈ 8 px på iPad) än för mus (4 cm). */
const snapFor = (pointerType: string) => (pointerType === 'touch' ? 0.12 : pointerType === 'pen' ? 0.06 : 0.04);
const DOUBLE_TAP_MS = 320;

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

interface Drag {
  id: string;
  fromDock: boolean;
  /** Greppunkt relativt kollits övre vänstra hörn (skärm, mm) */
  dx: number;
  dy: number;
  /** Kollits övre vänstra hörn följer pekaren */
  gx: number;
  gy: number;
  overDock: boolean;
  overFloor: boolean;
  valid: boolean;
  moved: boolean;
  u: number | null;
  v: number | null;
  snap: number;
}

const fillFor = (i: CargoItem, sel: boolean) => (sel ? '#f0b45a' : i.kind === 'colli' || i.kind === 'custom' ? '#8a78b0' : '#c08a4a');

/**
 * Lastplan ovanifrån med lastkaj. Enhet i SVG: mm. Fram = vänster i bild, vänster sida (förarsida) = nederkant.
 * Kollin dras mellan kajen (olastade) och flaket. Hela ytan fångar pekaren under en dragning.
 */
export function TopView({ vehicle, items, selectedId, analysis, onSelect, onPreview, onCommit, onUnload, onCancel, onRotate, showCog }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const cs = vehicle.cargoSpace;
  const W = cs.width_mm;
  const L = cs.length_mm;
  const front = cs.front_mm;
  const { x0, w: vbW, rearEnd, cabFront } = planX(vehicle);
  const space = cargoSpaceOf(vehicle);

  // --- Lastkajens layout (olastade kollin, i rader under fordonet) ---
  const dockY = W / 2 + 1000;
  const dockItems = items.filter((i) => !i.loaded);
  const tiles: { item: CargoItem; x: number; y: number; w: number; h: number }[] = [];
  {
    let x = front;
    let y = dockY + 250;
    let rowH = 0;
    for (const it of dockItems) {
      const f = footprint({ ...it, u: 0, v: 0 });
      const w = (f.u1 - f.u0) * 1000;
      const h = (f.v1 - f.v0) * 1000;
      if (x + w > x0 + vbW - 150 && x > front) {
        x = front;
        y += rowH + 150;
        rowH = 0;
      }
      tiles.push({ item: it, x, y, w, h });
      x += w + 150;
      rowH = Math.max(rowH, h);
    }
  }
  const dockBottom = Math.max(dockY + 250 + 900, ...tiles.map((t) => t.y + t.h + 150));
  const vb = { x: x0, y: -W / 2 - 800, w: vbW, h: dockBottom + W / 2 + 800 };

  const toSvg = (e: React.PointerEvent) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM()!.inverse());
    return { x: p.x, y: p.y };
  };

  // Magnetfästning mot väggar och andra kollins kanter (3 cm)
  const magnet = (it: CargoItem, u: number, v: number, snap: number) => {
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
      let d = snap;
      for (const c of cands) if (Math.abs(c - val) < d) (d = Math.abs(c - val)), (b = c);
      return b;
    };
    return { u: best(u, us), v: best(v, vs) };
  };

  const startDrag = (e: React.PointerEvent, it: CargoItem, x: number, y: number, fromDock: boolean) => {
    e.stopPropagation();
    onSelect(it.id);
    // Dubbeltryck (på flaket) roterar kollit
    const now = performance.now();
    if (!fromDock && lastTap.current && lastTap.current.id === it.id && now - lastTap.current.t < DOUBLE_TAP_MS) {
      lastTap.current = null;
      if (!it.fixed) onRotate(it.id);
      return;
    }
    lastTap.current = { id: it.id, t: now };
    if (it.fixed) return;
    const p = toSvg(e);
    svgRef.current!.setPointerCapture(e.pointerId);
    setDrag({
      id: it.id,
      fromDock,
      dx: p.x - x,
      dy: p.y - y,
      gx: x,
      gy: y,
      overDock: fromDock,
      overFloor: !fromDock,
      valid: true,
      moved: false,
      u: null,
      v: null,
      snap: snapFor(e.pointerType),
    });
  };

  const onMove = (e: React.PointerEvent) => {
    if (!drag) return;
    lastTap.current = null;
    const it = items.find((i) => i.id === drag.id);
    if (!it) return;
    const p = toSvg(e);
    const gx = p.x - drag.dx;
    const gy = p.y - drag.dy;
    const f = footprint({ ...it, u: 0, v: 0 });
    const lu = f.u1 - f.u0;
    const lv = f.v1 - f.v0;
    const cx = gx + (lu * 1000) / 2;
    const cy = gy + (lv * 1000) / 2;
    const overDock = p.y > dockY - 100;
    const overFloor = !overDock && cx > front - 700 && cx < front + L + 700 && cy > -W / 2 - 700 && cy < W / 2 + 700;
    let u: number | null = null;
    let v: number | null = null;
    let valid = false;
    if (overFloor) {
      ({ u, v } = clampToSpace(it, snapCm((gx - front) / 1000), snapCm((W / 2 - gy) / 1000 - lv), space));
      ({ u, v } = magnet(it, u, v, drag.snap));
      u = snapCm(u);
      v = snapCm(v);
      valid = canPlace({ ...it, loaded: true }, u, v, items, space);
      onPreview(it.id, u, v);
    } else onCancel();
    setDrag({ ...drag, gx, gy, overDock, overFloor, valid, moved: true, u, v });
  };

  const onUp = () => {
    if (!drag) return;
    if (drag.moved) {
      if (drag.overDock) {
        if (!drag.fromDock) onUnload(drag.id);
        onCancel();
      } else if (drag.overFloor && drag.valid && drag.u !== null && drag.v !== null) onCommit(drag.id, drag.u, drag.v);
      else onCancel();
    } else onCancel();
    setDrag(null);
  };

  const pallet = (i: CargoItem, x: number, y: number, w: number, h: number, opts: { sel: boolean; bad: boolean; good?: boolean; dim?: boolean }) => (
    <>
      <rect
        x={x + 8}
        y={y + 8}
        width={w - 16}
        height={h - 16}
        rx={34}
        fill={fillFor(i, opts.sel)}
        fillOpacity={opts.dim ? 0.35 : 0.92}
        stroke={opts.bad ? '#f85149' : opts.good ? '#3fb950' : opts.sel ? '#fff' : '#5a3f1f'}
        strokeWidth={opts.bad || opts.good ? 40 : opts.sel ? 26 : 14}
      />
      {(i.kind === 'EUR' || i.kind === 'FIN' || i.kind === 'IND') && (
        <g stroke="#5a3f1f" strokeWidth={10} opacity={0.5} pointerEvents="none">
          {w >= h ? (
            <>
              <line x1={x + 40} x2={x + w - 40} y1={y + h * 0.2} y2={y + h * 0.2} />
              <line x1={x + 40} x2={x + w - 40} y1={y + h * 0.8} y2={y + h * 0.8} />
            </>
          ) : (
            <>
              <line y1={y + 40} y2={y + h - 40} x1={x + w * 0.2} x2={x + w * 0.2} />
              <line y1={y + 40} y2={y + h - 40} x1={x + w * 0.8} x2={x + w * 0.8} />
            </>
          )}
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
      <text x={x + w / 2} y={y + h / 2 - 20} fill="#1b130a" fontSize={Math.min(170, w / 4)} fontWeight={700} textAnchor="middle" pointerEvents="none">
        {i.name.replace(/^Pall /, 'P')}
      </text>
      <text x={x + w / 2} y={y + h / 2 + 150} fill="#1b130a" fontSize={Math.min(150, w / 5)} textAnchor="middle" pointerEvents="none">
        {Math.round(i.mass)} kg
      </text>
    </>
  );

  const dragged = drag ? items.find((i) => i.id === drag.id) : undefined;
  const ghostVisible = drag && dragged && drag.moved && !drag.overFloor;

  return (
    <div className="svgwrap">
      <svg
        ref={svgRef}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        width="100%"
        role="img"
        aria-label="Lastplan ovanifrån med lastkaj"
        onPointerDown={(e) => {
          if (e.target === svgRef.current) onSelect(null);
        }}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => {
          setDrag(null);
          onCancel();
        }}
      >
        {/* Skala från framaxeln */}
        {Array.from({ length: Math.floor(rearEnd / 1000) + 2 }, (_, k) => k - 1).map((m) => (
          <g key={m}>
            <line x1={m * 1000} x2={m * 1000} y1={-W / 2 - 600} y2={-W / 2 - 520} stroke="#3a4a5d" strokeWidth={12} />
            <text x={m * 1000} y={-W / 2 - 640} fill="#6f7d8e" fontSize={140} textAnchor="middle">
              {m} m
            </text>
          </g>
        ))}
        {/* Hytt */}
        <rect x={cabFront} y={-1250} width={-cabFront + front - 140} height={2500} rx={220} fill="#1b2430" stroke="#33445a" strokeWidth={16} />
        <rect x={cabFront + 120} y={-1080} width={420} height={2160} rx={120} fill="#22344a" opacity={0.7} />
        {/* Axlar och hjul */}
        {vehicle.axles.map((a) => {
          const res = analysis.axles.find((x) => x.id === a.id);
          const lifted = res?.lifted;
          const tw = a.trackWidth_mm ?? 2000;
          const twin = a.twinTyres;
          return (
            <g key={a.id} opacity={lifted ? 0.35 : 1}>
              <line x1={a.position_mm} x2={a.position_mm} y1={-tw / 2 - 200} y2={tw / 2 + 200} stroke="#56677a" strokeWidth={30} strokeDasharray={lifted ? '60 40' : undefined} />
              {[-1, 1].map((s) => (
                <rect key={s} x={a.position_mm - 500} y={s * (tw / 2) - (twin ? 280 : 160)} width={1000} height={twin ? 560 : 320} rx={70} fill="#0c1116" stroke="#33445a" strokeWidth={14} />
              ))}
              <text x={a.position_mm} y={W / 2 + 620} fill="#9fb0c2" fontSize={170} fontWeight={700} textAnchor="middle">
                {a.id}
              </text>
            </g>
          );
        })}
        {/* Flaket */}
        <rect x={front} y={-W / 2} width={L} height={W} fill="#121a23" stroke="#3d7fd6" strokeWidth={18} />
        {Array.from({ length: Math.floor(L / 1000) }, (_, k) => (
          <line key={k} x1={front + (k + 1) * 1000} x2={front + (k + 1) * 1000} y1={-W / 2} y2={W / 2} stroke="#1c2734" strokeWidth={10} />
        ))}
        <text x={front + L - 40} y={-W / 2 - 80} fill="#6f7d8e" fontSize={120} textAnchor="end">
          höger
        </text>
        <text x={front + L - 40} y={W / 2 + 190} fill="#6f7d8e" fontSize={120} textAnchor="end">
          vänster (förarsida)
        </text>
        {/* Gods på flaket */}
        {items
          .filter((i) => i.loaded)
          .map((i) => {
            const f = footprint(i);
            const x = front + f.u0 * 1000;
            const y = W / 2 - f.v1 * 1000;
            const w = (f.u1 - f.u0) * 1000;
            const h = (f.v1 - f.v0) * 1000;
            const isDrag = drag?.id === i.id;
            const bad = (isDrag && drag!.overFloor && !drag!.valid) || analysis.placement.some((p) => p.itemId === i.id || p.otherId === i.id);
            return (
              <g key={i.id} style={{ cursor: i.fixed ? 'not-allowed' : 'grab' }} onPointerDown={(e) => startDrag(e, i, x, y, false)}>
                {pallet(i, x, y, w, h, { sel: i.id === selectedId, bad, good: isDrag && drag!.moved && drag!.overFloor && drag!.valid, dim: isDrag && drag!.overDock })}
              </g>
            );
          })}
        {/* Axelpositioner ovanpå godset */}
        {vehicle.axles.map((a) => (
          <line key={`ax-${a.id}`} x1={a.position_mm} x2={a.position_mm} y1={-W / 2 - 120} y2={W / 2 + 120} stroke="#e6edf3" strokeOpacity={0.45} strokeWidth={14} strokeDasharray="80 60" pointerEvents="none" />
        ))}
        {/* Tyngdpunkter */}
        {showCog && analysis.cargoCog && (
          <g pointerEvents="none">
            <circle cx={analysis.cargoCog.x} cy={analysis.cargoCog.y} r={90} fill="none" stroke="#f0b45a" strokeWidth={22} />
            <line x1={analysis.cargoCog.x - 160} x2={analysis.cargoCog.x + 160} y1={analysis.cargoCog.y} y2={analysis.cargoCog.y} stroke="#f0b45a" strokeWidth={18} />
            <line y1={analysis.cargoCog.y - 160} y2={analysis.cargoCog.y + 160} x1={analysis.cargoCog.x} x2={analysis.cargoCog.x} stroke="#f0b45a" strokeWidth={18} />
          </g>
        )}
        {showCog && analysis.cog && (
          <circle cx={analysis.cog.x} cy={analysis.cog.y} r={110} fill="#58a6ff" fillOpacity={0.35} stroke="#58a6ff" strokeWidth={22} pointerEvents="none" />
        )}
        {/* Lastkaj */}
        <g>
          <rect
            x={x0 + 100}
            y={dockY}
            width={vbW - 200}
            height={dockBottom - dockY}
            rx={80}
            fill={drag && drag.overDock && !drag.fromDock ? '#1d2c1f' : '#0f151c'}
            stroke={drag && drag.overDock && !drag.fromDock ? '#3fb950' : '#263241'}
            strokeWidth={18}
            strokeDasharray="90 60"
          />
          <text x={x0 + 260} y={dockY + 170} fill="#8b98a8" fontSize={140} fontWeight={600}>
            LASTKAJ
          </text>
          <text x={x0 + 260} y={dockY + 330} fill="#6f7d8e" fontSize={115}>
            {drag && !drag.fromDock && drag.overDock ? 'släpp för att lossa' : dockItems.length ? 'dra upp på flaket' : 'tom'}
          </text>
          {tiles.map((t) => (
            <g key={t.item.id} style={{ cursor: 'grab' }} onPointerDown={(e) => startDrag(e, t.item, t.x, t.y, true)} opacity={drag?.id === t.item.id && drag.moved ? 0.25 : 1}>
              {pallet(t.item, t.x, t.y, t.w, t.h, { sel: t.item.id === selectedId, bad: false })}
            </g>
          ))}
        </g>
        {/* Spöke som följer pekaren när kollit inte är över flaket */}
        {ghostVisible &&
          (() => {
            const f = footprint({ ...dragged!, u: 0, v: 0 });
            return (
              <g pointerEvents="none" opacity={0.85}>
                {pallet(dragged!, drag!.gx, drag!.gy, (f.u1 - f.u0) * 1000, (f.v1 - f.v0) * 1000, { sel: true, bad: false })}
              </g>
            );
          })()}
        {/* Positionsvisning under dragning */}
        {drag &&
          drag.moved &&
          drag.overFloor &&
          dragged &&
          (() => {
            const f = footprint(dragged);
            const cx = front + ((f.u0 + f.u1) / 2) * 1000;
            const top = W / 2 - f.v1 * 1000;
            const label = drag.valid ? `${Math.round(f.u0 * 100)} cm från framstam · ${Math.round(f.v0 * 100)} cm från vänster` : 'Kollision – släpp för att ångra';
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
      </svg>
    </div>
  );
}
