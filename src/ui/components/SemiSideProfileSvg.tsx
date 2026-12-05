/**
 * Skalriktig 2D-sidoprofil i SVG för egna påhängsvagnar / semitrailers och link-trailers
 * (3-axlig 13,6 m semi, 2-axlig kort/city-semi samt 3-axlig B-dubbel link).
 *
 * Fungerar på både ett live-formulärutkast (`CustomSemiDraft`) och en sparad `CustomSemiProfile`.
 * Okända höjdmått (`boxHeight_mm === null`) märks uttryckligen med "(ej angivet)".
 */
import type { CustomSemiDraft } from '../../vehicles/semiBuilder';

export type SemiDrawingSpec = Pick<
  CustomSemiDraft,
  | 'template'
  | 'registration'
  | 'boxLength_mm'
  | 'boxWidth_mm'
  | 'boxHeight_mm'
  | 'floorHeight_mm'
  | 'cargoHeight_mm'
  | 'frontOverhangFromHitch_mm'
  | 'hitchToAxle_mm'
  | 'axleSpread_mm'
  | 'hitchToRearCoupling_mm'
  | 'liftableFirstAxle'
  | 'steeredLastAxleUpTo30kmh'
>;

const fmtMm = (mm: number) => `${Math.round(mm).toLocaleString('sv-SE')} mm`;

export function SemiSideProfileSvg({
  spec,
  compact = false,
}: {
  spec: SemiDrawingSpec;
  compact?: boolean;
}) {
  const axleCount = spec.template === 'semi_2ax_city' ? 2 : 3;
  const isLink = spec.template === 'link_3ax';

  const boxLen =
    Number.isFinite(spec.boxLength_mm) && spec.boxLength_mm >= 4000
      ? spec.boxLength_mm
      : isLink
        ? 7800
        : axleCount === 2
          ? 10500
          : 13550;
  const frontOv =
    Number.isFinite(spec.frontOverhangFromHitch_mm) && spec.frontOverhangFromHitch_mm >= 500
      ? spec.frontOverhangFromHitch_mm
      : 1550;
  const xB =
    Number.isFinite(spec.hitchToAxle_mm) && spec.hitchToAxle_mm >= 2500
      ? spec.hitchToAxle_mm
      : isLink
        ? 7050
        : axleCount === 2
          ? 6600
          : 7700;
  const spread =
    Number.isFinite(spec.axleSpread_mm) && spec.axleSpread_mm >= 900
      ? spec.axleSpread_mm
      : axleCount === 2
        ? 1810
        : 1310;
  const rearCouplingFromKp =
    spec.hitchToRearCoupling_mm != null && Number.isFinite(spec.hitchToRearCoupling_mm) && spec.hitchToRearCoupling_mm > 0
      ? spec.hitchToRearCoupling_mm
      : null;

  const heightKnown = spec.boxHeight_mm != null && Number.isFinite(spec.boxHeight_mm) && spec.boxHeight_mm > 0;
  const totalH = heightKnown ? spec.boxHeight_mm! : 4150;
  const floorKnown = spec.floorHeight_mm != null && Number.isFinite(spec.floorHeight_mm) && spec.floorHeight_mm > 0;
  const floorH = floorKnown ? spec.floorHeight_mm! : 1320;
  const cargoH =
    spec.cargoHeight_mm != null && Number.isFinite(spec.cargoHeight_mm) && spec.cargoHeight_mm > 0
      ? Math.min(spec.cargoHeight_mm, Math.max(800, totalH - floorH - 80))
      : null;

  // Koordinatsystem i mm från skåpets framkant (= 0); kingpin sitter vid x = frontOv
  const kpMm = frontOv;
  const halfSpan = ((axleCount - 1) * spread) / 2;
  const axles: { id: string; x_mm: number; fromKp_mm: number; liftable: boolean; steered: boolean }[] = [];
  for (let i = 0; i < axleCount; i++) {
    const fromKp = xB - halfSpan + i * spread;
    axles.push({
      id: `B${i + 1}`,
      x_mm: kpMm + fromKp,
      fromKp_mm: fromKp,
      liftable: i === 0 && spec.liftableFirstAxle === true,
      steered: i === axleCount - 1 && spec.steeredLastAxleUpTo30kmh === true,
    });
  }

  const rearCouplingMm = rearCouplingFromKp !== null ? kpMm + rearCouplingFromKp : null;
  const maxX = Math.max(boxLen, ...(rearCouplingMm !== null ? [rearCouplingMm + 500] : []), ...axles.map((a) => a.x_mm + 520));
  const kpToRearMm = Math.max(0, boxLen - frontOv);
  const kpToRearOver = kpToRearMm > 12000;

  const W = 680;
  const H = compact ? 188 : 228;
  const padL = 34;
  const padR = 114;
  const padT = 28;
  const padB = compact ? 46 : 58;

  const scale = Math.min((W - padL - padR) / Math.max(8500, maxX), (H - padT - padB) / Math.max(3600, totalH));
  const groundY = H - padB;
  const xPx = (mmFromFront: number) => padL + mmFromFront * scale;
  const yPx = (mmAboveGround: number) => groundY - mmAboveGround * scale;

  const boxX0 = xPx(0);
  const boxX1 = xPx(boxLen);
  const kpX = xPx(kpMm);
  const boxTopY = yPx(totalH);
  const floorY = yPx(floorH);
  const frameY = yPx(Math.max(820, floorH - 220));
  const wheelR = Math.max(7, 495 * scale);
  const regLabel = (spec.registration || 'SEMI').trim().toUpperCase();

  return (
    <div
      style={{
        background: 'rgba(15, 23, 42, 0.55)',
        border: '1px solid var(--line)',
        borderRadius: 8,
        padding: compact ? '6px 8px' : '8px 10px',
      }}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        aria-label={`Skalriktig 2D-sidoprofil för påhängsvagn ${regLabel}`}
        style={{ display: 'block', maxHeight: compact ? 190 : 230 }}
      >
        {/* Marklinje */}
        <line x1={padL - 12} y1={groundY} x2={W - padR + 18} y2={groundY} stroke="#475569" strokeWidth={1.4} />

        {/* Chassiram (inkl. ev. bakre link-ram bakom skåpet) */}
        <rect
          x={xPx(Math.max(200, kpMm - 600))}
          y={frameY}
          width={Math.max(24, xPx(Math.max(boxLen - 150, rearCouplingMm ? rearCouplingMm + 350 : 0)) - xPx(Math.max(200, kpMm - 600)))}
          height={Math.max(4, floorY - frameY)}
          fill="#334155"
          stroke="#64748b"
          strokeWidth={0.8}
        />

        {/* Stödben (mellan kingpin och första axel) */}
        <line
          x1={xPx(kpMm + 1650)}
          y1={frameY + 2}
          x2={xPx(kpMm + 1650)}
          y2={yPx(340)}
          stroke="#64748b"
          strokeWidth={2.2}
        />
        <line
          x1={xPx(kpMm + 1500)}
          y1={yPx(340)}
          x2={xPx(kpMm + 1800)}
          y2={yPx(340)}
          stroke="#94a3b8"
          strokeWidth={2.2}
        />

        {/* Skåp / lastutrymme */}
        <rect
          x={boxX0}
          y={boxTopY}
          width={Math.max(20, boxX1 - boxX0)}
          height={Math.max(12, floorY - boxTopY)}
          rx={2}
          fill={isLink ? 'rgba(56, 189, 248, 0.14)' : 'rgba(59, 130, 246, 0.14)'}
          stroke={isLink ? '#38bdf8' : '#60a5fa'}
          strokeWidth={1.4}
        />

        {/* Innerhöjdslinje om angiven */}
        {cargoH !== null && (
          <line
            x1={boxX0 + 4}
            y1={yPx(floorH + cargoH)}
            x2={boxX1 - 4}
            y2={yPx(floorH + cargoH)}
            stroke="#38bdf8"
            strokeWidth={0.9}
            strokeDasharray="4 3"
          />
        )}

        {/* Kingpin KP (gul tapp + vertikal centrumlinje) */}
        <line
          x1={kpX}
          y1={boxTopY - 4}
          x2={kpX}
          y2={groundY + 6}
          stroke="#f59e0b"
          strokeWidth={1}
          strokeDasharray="3 3"
          opacity={0.75}
        />
        <rect
          x={kpX - 4}
          y={frameY + 2}
          width={8}
          height={Math.max(6, yPx(1000) - frameY)}
          rx={1.5}
          fill="#f59e0b"
          stroke="#fef3c7"
          strokeWidth={0.8}
        />
        <text x={kpX} y={yPx(1000) + 12} textAnchor="middle" fill="#fbbf24" fontSize={9.5} fontWeight={700}>
          KP
        </text>

        {/* Bakre vändskiva (link_3ax) eller bakre bygelkoppling (A-dubbel S1) */}
        {rearCouplingMm !== null && (
          <g>
            <rect
              x={xPx(rearCouplingMm) - 9}
              y={frameY - 4}
              width={18}
              height={5}
              rx={1.5}
              fill="#f59e0b"
              stroke="#fef3c7"
              strokeWidth={0.8}
            />
            <text
              x={xPx(rearCouplingMm)}
              y={frameY - 8}
              textAnchor="middle"
              fill="#fbbf24"
              fontSize={8.5}
              fontWeight={700}
            >
              {isLink ? 'Vändskiva' : 'Koppling'}
            </text>
          </g>
        )}

        {/* Regnr & malltext inne i skåpet */}
        <text
          x={(boxX0 + boxX1) / 2}
          y={(boxTopY + floorY) / 2 - 2}
          textAnchor="middle"
          fill="#e2e8f0"
          fontSize={compact ? 11 : 12.5}
          fontWeight={700}
        >
          {regLabel}
        </text>
        <text
          x={(boxX0 + boxX1) / 2}
          y={(boxTopY + floorY) / 2 + 12}
          textAnchor="middle"
          fill="#94a3b8"
          fontSize={9.5}
        >
          {isLink ? '3-axl link-trailer (B-dubbel)' : axleCount === 2 ? '2-axl city-påhängsvagn' : '3-axl påhängsvagn'} ·{' '}
          {fmtMm(boxLen)}
        </text>

        {/* Axlar och hjul (B1..B3) */}
        {axles.map((a) => {
          const cx = xPx(a.x_mm);
          const cy = groundY - wheelR;
          return (
            <g key={a.id}>
              <circle
                cx={cx}
                cy={cy}
                r={wheelR}
                fill="#0f172a"
                stroke={a.steered ? '#38bdf8' : a.liftable ? '#f59e0b' : '#cbd5e1'}
                strokeWidth={2}
              />
              <circle cx={cx} cy={cy} r={wheelR * 0.44} fill="#64748b" />
              <text x={cx} y={groundY + 12} textAnchor="middle" fill="#cbd5e1" fontSize={9.5} fontWeight={600}>
                {a.id}
                {a.liftable ? '↑' : ''}
                {a.steered ? '↻' : ''}
              </text>
            </g>
          );
        })}

        {/* Övre måttkedja: total skåplängd */}
        <line x1={boxX0} y1={13} x2={boxX1} y2={13} stroke="#94a3b8" strokeWidth={1} />
        <line x1={boxX0} y1={8} x2={boxX0} y2={18} stroke="#94a3b8" strokeWidth={1} />
        <line x1={boxX1} y1={8} x2={boxX1} y2={18} stroke="#94a3b8" strokeWidth={1} />
        <text x={(boxX0 + boxX1) / 2} y={10} textAnchor="middle" fill="#e2e8f0" fontSize={9.5} fontWeight={600}>
          Skåplängd {fmtMm(boxLen)} (KP→fram {fmtMm(frontOv)})
        </text>

        {/* Nedre måttkedja: KP → B1 och KP → bakkant (≤ 12 000 mm) */}
        <g>
          <line x1={kpX} y1={groundY + 25} x2={boxX1} y2={groundY + 25} stroke={kpToRearOver ? '#ef4444' : '#38bdf8'} strokeWidth={1.1} />
          <line x1={kpX} y1={groundY + 21} x2={kpX} y2={groundY + 29} stroke={kpToRearOver ? '#ef4444' : '#38bdf8'} strokeWidth={1} />
          <line x1={boxX1} y1={groundY + 21} x2={boxX1} y2={groundY + 29} stroke={kpToRearOver ? '#ef4444' : '#38bdf8'} strokeWidth={1} />
          <text
            x={(kpX + boxX1) / 2}
            y={groundY + 37}
            textAnchor="middle"
            fill={kpToRearOver ? '#fca5a5' : '#7dd3fc'}
            fontSize={9}
            fontWeight={600}
          >
            KP→bak {fmtMm(kpToRearMm)} (gräns 12 000 mm) · KP→B1 {fmtMm(axles[0]!.fromKp_mm)} · axelavst. {fmtMm(spread)}
          </text>
        </g>

        {/* Höger höjdmått (ärligt märkt om ej angivet) */}
        <line x1={boxX1 + 10} y1={boxTopY} x2={boxX1 + 10} y2={groundY} stroke="#94a3b8" strokeWidth={1} />
        <line x1={boxX1 + 6} y1={boxTopY} x2={boxX1 + 14} y2={boxTopY} stroke="#94a3b8" strokeWidth={1} />
        <line x1={boxX1 + 6} y1={groundY} x2={boxX1 + 14} y2={groundY} stroke="#94a3b8" strokeWidth={1} />
        <text x={boxX1 + 16} y={(boxTopY + groundY) / 2 + 3} fill={heightKnown ? '#e2e8f0' : '#94a3b8'} fontSize={9}>
          {heightKnown ? fmtMm(totalH) : `~${fmtMm(totalH)}`}
        </text>
        {!heightKnown && (
          <text x={boxX1 + 16} y={(boxTopY + groundY) / 2 + 14} fill="#94a3b8" fontSize={8}>
            (ej angivet)
          </text>
        )}
      </svg>
    </div>
  );
}
