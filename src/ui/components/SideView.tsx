import type { Analysis } from '../../analysis';
import { DEFAULT_FLOOR_HEIGHT_M } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor } from './format';

/** Teknisk sidovy (skalenlig i x och z). Fram = vänster. */
export function SideView({ vehicle, items, analysis }: { vehicle: VehicleProfile; items: CargoItem[]; analysis: Analysis }) {
  const cs = vehicle.cargoSpace;
  const floor = cs.floorHeight_mm ?? DEFAULT_FLOOR_HEIGHT_M * 1000;
  const rearEnd = Math.max(cs.front_mm + cs.length_mm, (vehicle.axles.at(-1)?.position_mm ?? 0) + (vehicle.rearOverhang_mm ?? 0));
  const maxH = Math.max(floor + 2700, ...items.filter((i) => i.loaded).map((i) => floor + (i.w + i.height) * 1000 + 300));
  const cabFront = -1450;
  const vb = { x: cabFront - 250, y: -maxH - 300, w: rearEnd - cabFront + 600, h: maxH + 1700 };
  const R = 520;
  const Y = (z: number) => -z;
  return (
    <div className="svgwrap">
      <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} width="100%" role="img" aria-label="Teknisk sidovy">
        <line x1={vb.x} x2={vb.x + vb.w} y1={0} y2={0} stroke="#4b5a6b" strokeWidth={14} />
        {/* Hytt */}
        <path
          d={`M ${cabFront} ${Y(700)} L ${cabFront} ${Y(3300)} Q ${cabFront} ${Y(3600)} ${cabFront + 300} ${Y(3600)} L ${cs.front_mm - 150} ${Y(3600)} L ${cs.front_mm - 150} ${Y(700)} Z`}
          fill="#1d2733"
          stroke="#3a4a5d"
          strokeWidth={16}
        />
        {/* Ram */}
        <rect x={cabFront + 200} y={Y(floor - 50)} width={rearEnd - cabFront - 200} height={300} fill="#2b3747" />
        {/* Flak/skåpgolv */}
        <rect x={cs.front_mm} y={Y(floor)} width={cs.length_mm} height={60} fill="#58a6ff" fillOpacity={0.6} />
        <text x={cs.front_mm + 30} y={Y(floor) + 200} fill="#8b98a8" fontSize={120}>
          golv {Math.round(floor)} mm {cs.floorHeight_mm === null ? '(antagen)' : ''}
        </text>
        {/* Gods */}
        {items
          .filter((i) => i.loaded)
          .map((i) => {
            const f = footprint(i);
            return (
              <rect
                key={i.id}
                x={cs.front_mm + f.u0 * 1000 + 6}
                y={Y(floor + (i.w + i.height) * 1000)}
                width={(f.u1 - f.u0) * 1000 - 12}
                height={i.height * 1000}
                fill="#c08a4a"
                fillOpacity={0.5}
                stroke="#5a3f1f"
                strokeWidth={12}
              />
            );
          })}
        {/* Axlar med hjul och lastpilar */}
        {vehicle.axles.map((a) => {
          const res = analysis.axles.find((x) => x.id === a.id);
          const st = analysis.evaluation?.checks.find((c) => c.id === `legal.axle.${a.id}`)?.status ?? 'ok';
          const lift = res?.lifted ? 220 : 0;
          return (
            <g key={a.id}>
              <circle cx={a.position_mm} cy={Y(R + lift)} r={R} fill="#0e1318" stroke="#5d6d80" strokeWidth={26} />
              <circle cx={a.position_mm} cy={Y(R + lift)} r={R * 0.45} fill="#2b3747" />
              {res && !res.lifted && (
                <g>
                  <line x1={a.position_mm} x2={a.position_mm} y1={260} y2={30} stroke={statusColor(st)} strokeWidth={40} />
                  <path d={`M ${a.position_mm} 10 l -90 140 l 180 0 z`} fill={statusColor(st)} />
                  <text x={a.position_mm} y={480} fill={statusColor(st)} fontSize={190} fontWeight={700} textAnchor="middle">
                    {(res.load / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} t
                  </text>
                </g>
              )}
              {res?.lifted && (
                <text x={a.position_mm} y={300} fill="#8b98a8" fontSize={150} textAnchor="middle">
                  lyft
                </text>
              )}
            </g>
          );
        })}
        {/* Axelavstånd */}
        {vehicle.axles.slice(1).map((a, k) => {
          const p = vehicle.axles[k]!;
          const yy = 800;
          return (
            <g key={a.id}>
              <line x1={p.position_mm} x2={a.position_mm} y1={yy} y2={yy} stroke="#8b98a8" strokeWidth={10} />
              <text x={(p.position_mm + a.position_mm) / 2} y={yy + 170} fill="#8b98a8" fontSize={130} textAnchor="middle">
                {a.position_mm - p.position_mm} mm
              </text>
            </g>
          );
        })}
        {/* Tyngdpunkter */}
        {analysis.cargoCog && (
          <g>
            <circle cx={analysis.cargoCog.x} cy={Y(analysis.cargoCog.z)} r={90} fill="none" stroke="#f0b45a" strokeWidth={22} />
            <line x1={analysis.cargoCog.x} x2={analysis.cargoCog.x} y1={Y(analysis.cargoCog.z)} y2={0} stroke="#f0b45a" strokeWidth={8} strokeDasharray="40 30" />
          </g>
        )}
        {analysis.cog && (
          <g>
            <circle cx={analysis.cog.x} cy={Y(analysis.cog.z)} r={110} fill="#58a6ff" fillOpacity={0.35} stroke="#58a6ff" strokeWidth={22} />
            <line x1={analysis.cog.x} x2={analysis.cog.x} y1={Y(analysis.cog.z)} y2={0} stroke="#58a6ff" strokeWidth={8} strokeDasharray="40 30" />
          </g>
        )}
      </svg>
      <div className="small muted">
        Höjder (golv, hytt, tyngdpunktshöjd för tomvikt) är schematiska/antagna och påverkar inte statiska axeltryck.
      </div>
    </div>
  );
}
