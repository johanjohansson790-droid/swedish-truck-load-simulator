import type { Analysis } from '../../analysis';
import { DEFAULT_FLOOR_HEIGHT_M } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor } from './format';
import { hudItems, t1, t2 } from './limits';
import { planX } from './TopView';

/** Illustrativ sviktning [mm] vid 100 % av styrande gräns (överdriven för synlighet, inte en beräknad deformation). */
const SAG_AT_LIMIT = 90;

/**
 * Sidovy i spelstil, skalenlig i x och linjerad med vyn ovanifrån. Axeltrycken visas som HUD-skyltar
 * vid hjulen. Karossen sjunker illustrativt med lasten på fram- respektive bakaxlarna.
 */
export function SideView({ vehicle, items, analysis, showCog }: { vehicle: VehicleProfile; items: CargoItem[]; analysis: Analysis; showCog: boolean }) {
  const cs = vehicle.cargoSpace;
  const floor = cs.floorHeight_mm ?? DEFAULT_FLOOR_HEIGHT_M * 1000;
  const { x0, w: vbW, rearEnd, cabFront } = planX(vehicle);
  const boxTop = floor + 2600;
  const maxH = Math.max(boxTop + 200, ...items.filter((i) => i.loaded).map((i) => floor + (i.w + i.height) * 1000 + 300));
  const vb = { x: x0, y: -maxH - 1150, w: vbW, h: maxH + 1150 + 380 };
  const R = 520;
  const Y = (z: number) => -z;
  const hud = hudItems(analysis);

  // Illustrativ sviktning: fram efter A1, bak efter boggin (eller drivaxeln om stödaxeln är lyft)
  const frontItem = hud.find((h) => h.key === vehicle.axles[0]!.id);
  const rearItem = hud.find((h) => h.key.startsWith('legal.group.')) ?? hud.find((h) => h.key === vehicle.axles[1]?.id);
  const util = (h: typeof frontItem) => (h && h.value !== null && h.gov.limit ? Math.min(1.25, h.value / h.gov.limit) : 0);
  const sagF = util(frontItem) * SAG_AT_LIMIT;
  const sagR = util(rearItem) * SAG_AT_LIMIT;
  const xRear = vehicle.axles.at(-1)!.position_mm || 1;
  const k = (sagR - sagF) / xRear;
  const bodyTransform = `matrix(1, ${k}, 0, 1, 0, ${sagF})`;

  return (
    <div className="svgwrap">
      <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} width="100%" role="img" aria-label="Sidovy med axeltryck">
        <defs>
          <linearGradient id="cabGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2a3a4e" />
            <stop offset="1" stopColor="#18222e" />
          </linearGradient>
          <linearGradient id="boxGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#1c2836" />
            <stop offset="1" stopColor="#121a23" />
          </linearGradient>
        </defs>
        {/* Mark och skugga */}
        <ellipse cx={(cabFront + rearEnd) / 2} cy={40} rx={(rearEnd - cabFront) / 2 + 200} ry={110} fill="#000" opacity={0.35} />
        <line x1={vb.x} x2={vb.x + vb.w} y1={0} y2={0} stroke="#33445a" strokeWidth={16} />

        {/* Kaross (sviktar) */}
        <g className="body" style={{ transform: bodyTransform }}>
          {/* Hytt */}
          <path
            d={`M ${cabFront} ${Y(650)} L ${cabFront} ${Y(3200)} Q ${cabFront} ${Y(3650)} ${cabFront + 450} ${Y(3650)} L ${cs.front_mm - 170} ${Y(3650)} L ${cs.front_mm - 170} ${Y(650)} Z`}
            fill="url(#cabGrad)"
            stroke="#3a4d63"
            strokeWidth={18}
          />
          <path d={`M ${cabFront + 60} ${Y(1900)} L ${cabFront + 60} ${Y(3150)} Q ${cabFront + 60} ${Y(3450)} ${cabFront + 400} ${Y(3450)} L ${cabFront + 900} ${Y(3450)} L ${cabFront + 900} ${Y(1900)} Z`} fill="#2f4d6e" opacity={0.6} />
          {/* Ram */}
          <rect x={cabFront + 200} y={Y(floor - 60)} width={rearEnd - cabFront - 200} height={260} rx={40} fill="#26323f" />
          {/* Skåp */}
          <rect x={cs.front_mm - 60} y={Y(boxTop)} width={cs.length_mm + 120} height={boxTop - floor + 60} rx={50} fill="url(#boxGrad)" stroke="#2d3c4e" strokeWidth={18} />
          <rect x={cs.front_mm} y={Y(floor)} width={cs.length_mm} height={50} fill="#3d7fd6" opacity={0.7} />
          {/* Gods */}
          {items
            .filter((i) => i.loaded)
            .map((i) => {
              const f = footprint(i);
              return (
                <rect
                  key={i.id}
                  x={cs.front_mm + f.u0 * 1000 + 10}
                  y={Y(floor + (i.w + i.height) * 1000)}
                  width={(f.u1 - f.u0) * 1000 - 20}
                  height={i.height * 1000}
                  rx={24}
                  fill={i.kind === 'colli' || i.kind === 'custom' ? '#8a78b0' : '#c08a4a'}
                  fillOpacity={0.75}
                  stroke="#5a3f1f"
                  strokeWidth={12}
                />
              );
            })}
          {showCog && analysis.cog && (
            <g>
              <circle cx={analysis.cog.x} cy={Y(analysis.cog.z)} r={110} fill="#58a6ff" fillOpacity={0.35} stroke="#58a6ff" strokeWidth={22} />
              <line x1={analysis.cog.x} x2={analysis.cog.x} y1={Y(analysis.cog.z)} y2={0} stroke="#58a6ff" strokeWidth={10} strokeDasharray="40 30" />
            </g>
          )}
        </g>

        {/* Hjul och HUD-skyltar */}
        {vehicle.axles.map((a) => {
          const res = analysis.axles.find((x) => x.id === a.id);
          const item = hud.find((h) => h.key === a.id);
          const lifted = res?.lifted;
          const color = item && !lifted ? statusColor(item.gov.status) : '#6f7d8e';
          const lift = lifted ? 240 : 0;
          return (
            <g key={a.id}>
              <circle cx={a.position_mm} cy={Y(R + lift)} r={R} fill="#0b0f14" stroke="#4b5c70" strokeWidth={30} />
              <circle cx={a.position_mm} cy={Y(R + lift)} r={R * 0.48} fill="#26323f" stroke="#56677a" strokeWidth={16} />
              <circle cx={a.position_mm} cy={Y(R + lift)} r={R * 0.12} fill="#56677a" />
              {/* HUD-skylt ovanför hjulet */}
              <g transform={`translate(${a.position_mm}, ${Y(boxTop + 700)})`}>
                <rect x={-600} y={-360} width={1200} height={item?.gov.limit && !lifted ? 700 : 520} rx={100} fill="#0b0f14" stroke={color} strokeWidth={26} opacity={0.95} />
                <text x={0} y={-180} fill="#8b98a8" fontSize={130} fontWeight={700} textAnchor="middle" letterSpacing={20}>
                  {a.id}
                </text>
                <text x={0} y={60} fill={color} fontSize={230} fontWeight={800} textAnchor="middle">
                  {lifted ? 'LYFT' : item?.value !== null && item?.value !== undefined ? `${t2(item.value)} t` : '–'}
                </text>
                {!lifted && item?.gov.limit && (
                  <text x={0} y={250} fill="#8b98a8" fontSize={125} textAnchor="middle">
                    av {t1(item.gov.limit)} t{item.gov.technical ? ' tekn.' : ''}
                  </text>
                )}
              </g>
              {!lifted && <line x1={a.position_mm} x2={a.position_mm} y1={Y(boxTop + 340)} y2={Y(boxTop + 40)} stroke={color} strokeWidth={22} />}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
