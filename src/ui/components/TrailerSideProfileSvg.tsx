/**
 * Skalriktig 2D-sidoprofil i SVG för egna släpprofiler (2-axlig centralaxelkärra,
 * 4-axligt 2+2 fullsläp och 5-axligt 2+3 BK4-fullsläp).
 *
 * Fungerar på både ett live-formulärutkast (`CustomTrailerDraft`) och en sparad `CustomTrailerProfile`.
 * Okända höjdmått (`boxHeight_mm === null`) märks uttryckligen med "(ej angivet)".
 */
import type { CustomTrailerDraft } from '../../vehicles/trailerBuilder';

export type TrailerDrawingSpec = Pick<
  CustomTrailerDraft,
  | 'template'
  | 'registration'
  | 'drawbarLength_mm'
  | 'hitchToAxle_mm'
  | 'dollyHitchToAxle_mm'
  | 'turntableToRearAxle_mm'
  | 'bogieSpread_mm'
  | 'boxLength_mm'
  | 'boxHeight_mm'
  | 'floorHeight_mm'
  | 'cargoHeight_mm'
>;

const fmtMm = (mm: number) => `${Math.round(mm).toLocaleString('sv-SE')} mm`;

export function TrailerSideProfileSvg({
  spec,
  compact = false,
}: {
  spec: TrailerDrawingSpec;
  compact?: boolean;
}) {
  const isFull = spec.template !== 'center_axle_2';
  const isTriple = spec.template === 'full_trailer_5';

  const drawbar = Number.isFinite(spec.drawbarLength_mm) && spec.drawbarLength_mm >= 500 ? spec.drawbarLength_mm : 1850;
  const boxLen = Number.isFinite(spec.boxLength_mm) && spec.boxLength_mm >= 2000 ? spec.boxLength_mm : isFull ? 13600 : 7800;
  const totalLen = drawbar + boxLen;
  const spread = Number.isFinite(spec.bogieSpread_mm) && spec.bogieSpread_mm >= 900 ? spec.bogieSpread_mm : 1360;

  const heightKnown = spec.boxHeight_mm != null && Number.isFinite(spec.boxHeight_mm) && spec.boxHeight_mm > 0;
  const totalH = heightKnown ? spec.boxHeight_mm! : 4150;
  const floorKnown = spec.floorHeight_mm != null && Number.isFinite(spec.floorHeight_mm) && spec.floorHeight_mm > 0;
  const floorH = floorKnown ? spec.floorHeight_mm! : 1220;
  const cargoH =
    spec.cargoHeight_mm != null && Number.isFinite(spec.cargoHeight_mm) && spec.cargoHeight_mm > 0
      ? Math.min(spec.cargoHeight_mm, Math.max(800, totalH - floorH - 80))
      : null;

  // Samla axlar (x_mm räknat bakåt från dragöglan K = 0)
  const axles: { id: string; x_mm: number; group: 'bogie' | 'dolly' | 'rear' }[] = [];
  let ld = 0;
  let lw = 0;
  let centerAxleX = 0;

  if (isFull) {
    ld =
      spec.dollyHitchToAxle_mm != null && Number.isFinite(spec.dollyHitchToAxle_mm) && spec.dollyHitchToAxle_mm >= 1200
        ? spec.dollyHitchToAxle_mm
        : 3150;
    lw =
      spec.turntableToRearAxle_mm != null && Number.isFinite(spec.turntableToRearAxle_mm) && spec.turntableToRearAxle_mm >= 2500
        ? spec.turntableToRearAxle_mm
        : isTriple
          ? 7400
          : 6500;
    axles.push(
      { id: 'D1', x_mm: ld - spread / 2, group: 'dolly' },
      { id: 'D2', x_mm: ld + spread / 2, group: 'dolly' },
    );
    const rearC = ld + lw;
    if (isTriple) {
      axles.push(
        { id: 'B1', x_mm: rearC - spread, group: 'rear' },
        { id: 'B2', x_mm: rearC, group: 'rear' },
        { id: 'B3', x_mm: rearC + spread, group: 'rear' },
      );
    } else {
      axles.push(
        { id: 'B1', x_mm: rearC - spread / 2, group: 'rear' },
        { id: 'B2', x_mm: rearC + spread / 2, group: 'rear' },
      );
    }
  } else {
    centerAxleX =
      Number.isFinite(spec.hitchToAxle_mm) && spec.hitchToAxle_mm >= 1500
        ? spec.hitchToAxle_mm
        : drawbar + boxLen * 0.54;
    axles.push(
      { id: 'T1', x_mm: centerAxleX - spread / 2, group: 'bogie' },
      { id: 'T2', x_mm: centerAxleX + spread / 2, group: 'bogie' },
    );
  }

  const maxX = Math.max(totalLen, ...axles.map((a) => a.x_mm + 520));

  const W = 680;
  const H = compact ? 186 : 226;
  const padL = 42;
  const padR = 112;
  const padT = 28;
  const padB = compact ? 44 : 56;

  const scale = Math.min((W - padL - padR) / Math.max(6500, maxX), (H - padT - padB) / Math.max(3600, totalH));
  const groundY = H - padB;
  const xPx = (mmFromK: number) => padL + mmFromK * scale;
  const yPx = (mmAboveGround: number) => groundY - mmAboveGround * scale;

  const kX = xPx(0);
  const hitchY = yPx(820);
  const boxX0 = xPx(drawbar);
  const boxX1 = xPx(totalLen);
  const boxTopY = yPx(totalH);
  const floorY = yPx(floorH);
  const frameY = yPx(Math.max(760, floorH - 220));
  const wheelR = Math.max(7, 495 * scale);
  const regLabel = (spec.registration || 'SLÄP').trim().toUpperCase();

  return (
    <div className="avm-svg-wrap" style={compact ? { marginTop: 4 } : { margin: '8px 0 4px' }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="avm-svg"
        role="img"
        aria-label={`2D sidoprofil med mått för släp ${regLabel}`}
      >
        {/* Marklinje */}
        <line x1={padL - 16} y1={groundY} x2={W - padR + 24} y2={groundY} stroke="rgba(148,163,184,0.35)" strokeWidth="1.2" />

        {/* Dragstång från kopplingsögla K till chassi/dolly */}
        <line
          x1={kX + 5}
          y1={hitchY}
          x2={isFull ? xPx(Math.max(drawbar, ld - spread / 2)) : boxX0 + 8}
          y2={frameY + 3}
          stroke="#94a3b8"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Gul kopplingsögla K */}
        <circle cx={kX} cy={hitchY} r={5} fill="none" stroke="#fbbf24" strokeWidth="2.2" />
        <circle cx={kX} cy={hitchY} r={1.6} fill="#fbbf24" />
        <text x={kX} y={hitchY - 10} textAnchor="middle" fontSize="9.5" fill="#fbbf24" fontWeight="600">
          K
        </text>

        {/* Chassiram under skåpet */}
        <rect
          x={boxX0}
          y={frameY}
          width={Math.max(30, boxX1 - boxX0)}
          height={Math.max(5, 200 * scale)}
          rx="2"
          fill="#233042"
          stroke="#475569"
          strokeWidth="1"
        />

        {/* Dolly-vändkransmarkering på 4-/5-axligt fullsläp */}
        {isFull && (
          <g>
            <rect
              x={xPx(ld) - 18}
              y={frameY - 5}
              width={36}
              height={5}
              rx="1.5"
              fill="rgba(245,158,11,0.45)"
              stroke="#f59e0b"
              strokeWidth="1"
            />
            <text x={xPx(ld)} y={frameY - 8} textAnchor="middle" fontSize="8.5" fill="#fbbf24">
              Vändkrans
            </text>
          </g>
        )}

        {/* Skåp / påbyggnad */}
        <rect
          x={boxX0}
          y={boxTopY}
          width={Math.max(30, boxX1 - boxX0)}
          height={Math.max(14, floorY - boxTopY)}
          rx="2.5"
          fill="rgba(56,189,248,0.12)"
          stroke="#58a6ff"
          strokeWidth="1.4"
        />
        {/* Golvlinje */}
        <line x1={boxX0} y1={floorY} x2={boxX1} y2={floorY} stroke="#79c0ff" strokeWidth="1.3" strokeDasharray="4 2" />
        {/* Invändig höjdmarkering om angiven */}
        {cargoH != null && (
          <line
            x1={boxX0 + 6}
            y1={yPx(floorH + cargoH)}
            x2={boxX1 - 6}
            y2={yPx(floorH + cargoH)}
            stroke="rgba(63,185,80,0.45)"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {/* Skåpetikett i mitten */}
        <text
          x={(boxX0 + boxX1) / 2}
          y={(boxTopY + floorY) / 2 - 3}
          textAnchor="middle"
          fontSize={compact ? '10.5' : '11.5'}
          fill="#e2e8f0"
          fontWeight="600"
        >
          {regLabel} · Skåp {fmtMm(boxLen)}
        </text>
        <text
          x={(boxX0 + boxX1) / 2}
          y={(boxTopY + floorY) / 2 + 12}
          textAnchor="middle"
          fontSize="9"
          fill="#94a3b8"
        >
          {isTriple ? '5-axligt 2+3 BK4-fullsläp' : isFull ? '4-axligt 2+2 fullsläp' : '2-axlig centralaxelkärra'}
          {cargoH != null ? ` · innerhöjd ${fmtMm(cargoH)}` : ''}
        </text>

        {/* Hjul och axlar */}
        {axles.map((a) => {
          const cx = xPx(a.x_mm);
          const cy = groundY - wheelR;
          const rimR = wheelR * 0.48;
          return (
            <g key={a.id}>
              <circle cx={cx} cy={cy} r={wheelR} fill="#0f172a" stroke="#94a3b8" strokeWidth="1.5" />
              <circle cx={cx} cy={cy} r={rimR} fill="#1e293b" stroke="#cbd5e1" strokeWidth="1" />
              <circle cx={cx} cy={cy} r={1.8} fill="#94a3b8" />
              <text x={cx} y={groundY + 13} textAnchor="middle" fontSize="9.5" fill="#cbd5e1" fontWeight="600">
                {a.id}
              </text>
            </g>
          );
        })}

        {/* Övre totallängdsmåttkedja */}
        <g stroke="rgba(148,163,184,0.55)" strokeWidth="0.9">
          <line x1={kX} y1={boxTopY - 12} x2={boxX1} y2={boxTopY - 12} />
          <line x1={kX} y1={boxTopY - 16} x2={kX} y2={boxTopY - 8} />
          <line x1={boxX1} y1={boxTopY - 16} x2={boxX1} y2={boxTopY - 8} />
        </g>
        <text x={(kX + boxX1) / 2} y={boxTopY - 16} textAnchor="middle" fontSize="9.5" fill="#cbd5e1">
          Totallängd {fmtMm(totalLen)} (dragstång {fmtMm(drawbar)})
        </text>

        {/* Höger höjdmåttkedja */}
        <g stroke="rgba(148,163,184,0.55)" strokeWidth="0.9">
          <line x1={boxX1 + 12} y1={boxTopY} x2={boxX1 + 12} y2={groundY} />
          <line x1={boxX1 + 8} y1={boxTopY} x2={boxX1 + 16} y2={boxTopY} />
          <line x1={boxX1 + 8} y1={groundY} x2={boxX1 + 16} y2={groundY} />
        </g>
        <text x={boxX1 + 18} y={(boxTopY + groundY) / 2 + 3} textAnchor="start" fontSize="9" fill={heightKnown ? '#cbd5e1' : '#94a3b8'}>
          {heightKnown ? fmtMm(totalH) : `~${fmtMm(totalH)}`}
        </text>
        {!heightKnown && (
          <text x={boxX1 + 18} y={(boxTopY + groundY) / 2 + 14} textAnchor="start" fontSize="8" fill="#94a3b8">
            (ej angivet)
          </text>
        )}

        {/* Nedre axelavståndskedja */}
        {!compact && (
          <g>
            {isFull ? (
              <>
                <line x1={kX} y1={groundY + 26} x2={xPx(ld)} y2={groundY + 26} stroke="#58a6ff" strokeWidth="1" />
                <text x={(kX + xPx(ld)) / 2} y={groundY + 38} textAnchor="middle" fontSize="9" fill="#79c0ff">
                  L_d {fmtMm(ld)}
                </text>
                <line x1={xPx(ld)} y1={groundY + 26} x2={xPx(ld + lw)} y2={groundY + 26} stroke="#3fb950" strokeWidth="1" />
                <text x={(xPx(ld) + xPx(ld + lw)) / 2} y={groundY + 38} textAnchor="middle" fontSize="9" fill="#3fb950">
                  L_w {fmtMm(lw)} · spridning {fmtMm(spread)}
                </text>
              </>
            ) : (
              <>
                <line x1={kX} y1={groundY + 26} x2={xPx(centerAxleX)} y2={groundY + 26} stroke="#58a6ff" strokeWidth="1" />
                <text x={(kX + xPx(centerAxleX)) / 2} y={groundY + 38} textAnchor="middle" fontSize="9" fill="#79c0ff">
                  K → boggi {fmtMm(centerAxleX)} · spridning {fmtMm(spread)}
                </text>
              </>
            )}
          </g>
        )}
      </svg>
    </div>
  );
}
