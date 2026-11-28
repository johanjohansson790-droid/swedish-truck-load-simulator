import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { CapacityPoint, CapacityResult, LimitRef } from '../../capacity';
import type { VehicleProfile } from '../../vehicles/types';
import { planX } from './TopView';

/** Seriefärg: referenspalettens blå för mörk yta (validerad mot panelytan #121820). */
const SERIES = '#338ced';

const kg = (n: number) => Math.round(n).toLocaleString('sv-SE');
const cm = (u: number) => Math.round(u * 100).toLocaleString('sv-SE');
const m1 = (u: number) => u.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const limitText = (r: LimitRef | null) =>
  r ? `${r.label}${r.limit !== null ? ` · ${(r.limit / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 2 })} t` : ''}` : 'ingen känd gräns';

/** Avrunda uppåt till ett "snyggt" tal (1, 2, 2,5, 5 · 10^n). */
function niceCeil(v: number): number {
  if (v <= 0) return 500;
  const p = 10 ** Math.floor(Math.log10(v));
  const r = v / p;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * p;
}

interface Zone {
  from: number;
  to: number;
  ref: LimitRef | null;
}

function zonesOf(points: CapacityPoint[]): Zone[] {
  const zones: Zone[] = [];
  points.forEach((p, i) => {
    const prev = points[i - 1];
    const edge = prev ? (prev.u + p.u) / 2 : p.u;
    const last = zones[zones.length - 1];
    if (last && (last.ref?.id ?? null) === (p.limitedBy?.id ?? null)) last.to = p.u;
    else {
      if (last) last.to = edge;
      zones.push({ from: edge, to: p.u, ref: p.limitedBy });
    }
  });
  return zones;
}

/**
 * Ledig lastkapacitet längs flaket. Linjerad med vyn ovanifrån (samma x-skala).
 * Enda serien: kg som ryms vid varje position; zoner märks med begränsande gräns.
 */
export const CapacityChart = memo(function CapacityChart({ vehicle, cap, selectedU }: { vehicle: VehicleProfile; cap: CapacityResult; selectedU: number | null }) {
  const { x0, w } = planX(vehicle);
  const front = vehicle.cargoSpace.front_mm;
  const L = vehicle.cargoSpace.length_mm / 1000;
  const plotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = plotRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((e) => setWidth(e[0]!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pts = cap.points;
  const zones = useMemo(() => zonesOf(pts), [pts]);
  const ymax = useMemo(() => niceCeil(Math.max(1, ...pts.map((p) => p.kg)) * 1.1), [pts]);
  const pctX = (u: number) => ((front + u * 1000 - x0) / w) * 100;
  const svgX = (u: number) => front + u * 1000;
  const Y = (v: number) => 100 - (v / ymax) * 100;

  if (!cap.baseAllowed)
    return (
      <div className="notice err" style={{ marginTop: 8 }}>
        Ingen ledig lastkapacitet – lastfallet är redan otillåtet: {cap.baseProblems.join(', ')}. Se åtgärdsförslaget under Status.
      </div>
    );
  if (!pts.length) return null;

  const nearest = (u: number) => pts.reduce((bi, p, i) => (Math.abs(p.u - u) < Math.abs(pts[bi]!.u - u) ? i : bi), 0);
  const pick = (clientX: number) => {
    const r = plotRef.current!.getBoundingClientRect();
    const u = (x0 + ((clientX - r.left) / r.width) * w - front) / 1000;
    if (u < -0.4 || u > L + 0.4) return setHover(null);
    setHover(nearest(u));
  };

  const linePts = pts.map((p) => `${svgX(p.u)},${Y(p.kg)}`).join(' ');
  const area = `M ${svgX(pts[0]!.u)},100 L ${linePts.replace(/ /g, ' L ')} L ${svgX(pts.at(-1)!.u)},100 Z`;
  const ticks = [0, ymax / 2, ymax];
  const h = hover !== null ? pts[hover]! : null;
  const sel = selectedU !== null ? pts[nearest(selectedU)]! : null;
  const best = cap.best!;
  const bestRun = pts.filter((p) => p.kg >= best.kg - 1);
  const worst = pts.reduce((a, p) => (p.kg < a.kg ? p : a), pts[0]!);
  const tableRows = pts.filter((p, i) => Math.round(p.u * 100) % 50 === 0 || i === pts.length - 1);
  const where = (u: number) => (u <= 1e-9 ? 'vid framstammen' : Math.abs(u - L) < 1e-9 ? 'vid bakkanten' : `vid ${m1(u)} m från framstam`);
  const flat = best.kg - worst.kg <= 1;
  const readout = (p: CapacityPoint) => `+${kg(p.kg)} kg vid ${cm(p.u)} cm från framstam – begränsas av ${limitText(p.limitedBy)}`;

  return (
    <div className="cap">
      <div className="cap-title">
        <span>Ledig lastkapacitet längs flaket</span>
        <span className="muted small">kg som ryms till, med tyngdpunkten på positionen</span>
      </div>
      <div
        className="cap-chart"
        tabIndex={0}
        role="group"
        aria-label="Ledig lastkapacitet längs flaket. Piltangenter flyttar avläsningen."
        onPointerDown={(e) => pick(e.clientX)}
        onPointerMove={(e) => (e.pointerType === 'mouse' || e.buttons ? pick(e.clientX) : undefined)}
        onPointerLeave={(e) => (e.pointerType === 'mouse' ? setHover(null) : undefined)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault();
            const d = e.key === 'ArrowRight' ? 1 : -1;
            setHover((i) => Math.min(pts.length - 1, Math.max(0, (i ?? (d > 0 ? -1 : pts.length)) + d)));
          } else if (e.key === 'Escape') setHover(null);
        }}
      >
        <div className="cap-zones" aria-hidden>
          {zones.map((z) => {
            const label = limitText(z.ref);
            const px = ((z.to - z.from) * 1000 * width) / w;
            if (px < label.length * 6.4 + 12) return null;
            return (
              <span key={`${z.from}-${z.ref?.id}`} style={{ left: `${pctX(z.from)}%`, width: `${pctX(z.to) - pctX(z.from)}%` }}>
                {label}
              </span>
            );
          })}
        </div>
        <div className="cap-plot" ref={plotRef}>
          <svg viewBox={`${x0} 0 ${w} 100`} preserveAspectRatio="none" aria-hidden>
            {ticks.map((t) => (
              <line key={t} x1={svgX(0)} x2={svgX(L)} y1={Y(t)} y2={Y(t)} stroke="var(--grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            {zones.slice(1).map((z) => (
              <line key={`d${z.from}`} x1={svgX(z.from)} x2={svgX(z.from)} y1={0} y2={100} stroke="var(--axis)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
            ))}
            <path d={area} fill={SERIES} fillOpacity={0.12} />
            <polyline points={linePts} fill="none" stroke={SERIES} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            {sel && <line x1={svgX(sel.u)} x2={svgX(sel.u)} y1={0} y2={100} stroke="var(--cargo-sel)" strokeWidth={2} vectorEffect="non-scaling-stroke" />}
            {h && <line x1={svgX(h.u)} x2={svgX(h.u)} y1={0} y2={100} stroke="var(--text)" strokeOpacity={0.6} strokeWidth={1} vectorEffect="non-scaling-stroke" />}
          </svg>
          {ticks.map((t) => (
            <span key={t} className="cap-tick num" style={{ top: `${Y(t)}%`, right: `${100 - pctX(0) + 1}%` }}>
              {kg(t)} kg
            </span>
          ))}
          {sel && (
            <span className={`cap-sel ${pctX(sel.u) > 55 ? 'left' : ''}`} style={{ left: `${pctX(sel.u)}%` }}>
              Vald pall kan bli +{kg(sel.kg)} kg tyngre
            </span>
          )}
          {h && (
            <>
              <span className="cap-dot" style={{ left: `${pctX(h.u)}%`, top: `${Y(h.kg)}%` }} />
              <div className={`cap-tip ${pctX(h.u) > 60 ? 'left' : ''}`} style={{ left: `${pctX(h.u)}%` }}>
                <strong className="num">+{kg(h.kg)} kg</strong>
                <span>{cm(h.u)} cm från framstam</span>
                <span className="muted">begränsas av {limitText(h.limitedBy)}</span>
              </div>
            </>
          )}
        </div>
        <div className="cap-x small muted" aria-hidden>
          <span style={{ left: `${pctX(0)}%` }}>framstam</span>
          <span style={{ left: `${pctX(L)}%`, transform: 'translateX(-100%)' }}>bakkant</span>
        </div>
        <div className="sr-only" aria-live="polite">
          {h ? readout(h) : ''}
        </div>
      </div>
      <div className="small cap-summary">
        {flat ? (
          <>
            Överallt: <strong className="num">+{kg(worst.kg)} kg</strong>, begränsat av {limitText(worst.limitedBy)}.
          </>
        ) : (
          <>
            Mest: <strong className="num">+{kg(best.kg)} kg</strong>{' '}
            {bestRun.length > 1 ? `mellan ${m1(bestRun[0]!.u)} och ${m1(bestRun.at(-1)!.u)} m från framstam` : where(best.u)} ({limitText(best.limitedBy)}).
            Minst: <strong className="num">+{kg(worst.kg)} kg</strong> {where(worst.u)} ({limitText(worst.limitedBy)}).
          </>
        )}
      </div>
      <div className="small muted">
        Nominella värden för en last mitt i bredd. Om golvytan är ledig syns i vyn ovanför.
        {cap.ignored.length > 0 && ' Tekniskt tillåtna axeltryck saknas och ingår inte – ange dem under Fordon.'}
      </div>
      <details className="cap-table">
        <summary className="small">Visa som tabell</summary>
        <div className="table-scroll">
          <table className="checks">
            <thead>
              <tr className="small muted">
                <td>Från framstam</td>
                <td className="r">Ledig kapacitet</td>
                <td>Begränsas av</td>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((p) => (
                <tr key={p.u}>
                  <td className="num">{m1(p.u)} m</td>
                  <td className="r num">+{kg(p.kg)} kg</td>
                  <td>{limitText(p.limitedBy)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
});
