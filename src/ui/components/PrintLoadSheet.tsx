import type { Analysis } from '../../analysis';
import type { DoubleDeckConfig } from '../../cargo/doubleDeck';
import { deckUtilization } from '../../cargo/ldm';
import { cargoSpaceOf, type RoadClass } from '../../cargo/scenario';
import { TEMP_ZONES, type ThermoWallConfig } from '../../cargo/thermoWall';
import { footprint, isCylinderKind, type CargoItem } from '../../cargo/types';
import type { LashingPlan } from '../../physics/lashing';
import { HCT_PRESETS } from '../../physics/multiArticulation';
import { itemRollThreshold, rollDirection, rollingChecks } from '../../physics/rolling';
import { barrierLabel, DIRS, type Dir, type SecuringResult } from '../../physics/securing';
import { kgToN } from '../../physics/units';
import { worst, type CheckStatus } from '../../regulations/evaluate';
import type { EkipageAnalysis, HctCombinationAnalysis } from '../../trailerUnit';
import type { UnitSecuringSummary } from '../../report';
import type { TrainUnloadPlan } from '../../trainUnloading';
import type { UnloadPlan } from '../../unloading';
import type { VehicleProfile } from '../../vehicles/types';
import { LoadCapacityChart } from './LoadCapacityChart';

export interface PrintLoadSheetProps {
  version: string;
  scenarioName: string;
  vehicle: VehicleProfile;
  roadClass: RoadClass;
  lifted: string[];
  items: CargoItem[];
  analysis: Analysis;
  securing: SecuringResult;
  lashing: LashingPlan;
  stf_daN: number;
  directLc_daN?: number | null;
  needsFrictionCertificate: boolean;
  unload: UnloadPlan | null;
  /** Kopplat hel-ekipage lossningsförlopp (Bil + Släp / HCT) */
  trainUnload?: TrainUnloadPlan | null;
  ekipage?: EkipageAnalysis | null;
  trailerItems?: CargoItem[];
  /** Lastsäkring & lossningsförlopp för tillkopplat släp (Kajport B) */
  trailerSecuring?: UnitSecuringSummary | null;
  /** Eventuellt vändskive-/HCT-ekipage (semitrailer, nordisk, B-dubbel, 34,5 m A-dubbel) */
  hctAnalysis?: HctCombinationAnalysis | null;
  hctUnitItems?: Record<string, CargoItem[]>;
  /** Lastsäkring & lossningsförlopp per lastbar HCT-enhet (S1, L1, S2) */
  hctUnitSecurings?: readonly UnitSecuringSummary[];
  /** Varning om flyttade axlar i Chassi- & axellabbet (experimentläge, ej registervärden) */
  chassisNote?: string | null;
  doubleDeck?: DoubleDeckConfig;
  thermoWall?: ThermoWallConfig;
  trailerDoubleDeck?: DoubleDeckConfig;
  trailerThermoWall?: ThermoWallConfig;
  onClose: () => void;
}

const STATUS_SV: Record<CheckStatus, string> = {
  ok: 'Inom gräns',
  near: 'Nära gräns',
  over: 'ÖVERSKRIDEN',
  indeterminate: 'Kan inte fastställas',
};

const DIR_SV: Record<Dir, string> = {
  forward: 'Framåt (0,8 g)',
  backward: 'Bakåt (0,5 g)',
  left: 'Vänster (0,5 g)',
  right: 'Höger (0,5 g)',
};

const STOP_PALETTE = ['#2563eb', '#16a34a', '#d97706', '#9333ea', '#db2777', '#0891b2'];

const kg = (x: number) => `${Math.round(x).toLocaleString('sv-SE')} kg`;
const t2 = (x: number) => `${(x / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} t`;
const nf = (x: number, d = 2) => x.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Skalbar 2D SVG ovanifrån-ritning av ett lastutrymme med måttskala, kollin, rullande klossar och tyngdpunkt. */
function DeckPlanSvg({
  title,
  vehicle,
  items,
  analysis,
  thermoWall,
  levelFilter = 'all',
}: {
  title: string;
  vehicle: VehicleProfile;
  items: CargoItem[];
  analysis: Analysis;
  thermoWall?: ThermoWallConfig;
  levelFilter?: 'all' | 'lower' | 'upper';
}) {
  const space = cargoSpaceOf(vehicle);
  const loaded = items.filter((i) => {
    if (!i.loaded) return false;
    if (levelFilter === 'lower') return i.w < 0.05;
    if (levelFilter === 'upper') return i.w >= 0.05;
    return true;
  });
  const csX0 = vehicle.cargoSpace.front_mm / 1000;
  const realAxles = vehicle.axles.filter((a) => !a.coupling);
  const minAxU = Math.min(0, ...realAxles.map((a) => a.position_mm / 1000 - csX0));
  const maxAxU = Math.max(space.length, ...realAxles.map((a) => a.position_mm / 1000 - csX0));
  const totalSpanM = Math.max(2, maxAxU - minAxU);
  const padL = 56;
  const padR = 36;
  const padT = 30;
  const padB = 42;
  const viewW = 760;
  const drawW = viewW - padL - padR;
  const scale = Math.min(drawW / totalSpanM, 74);
  const spanPx = totalSpanM * scale;
  const startX = padL + (drawW - spanPx) / 2;
  const ox = startX - minAxU * scale;
  const deckW = space.length * scale;
  const deckH = space.width * scale;
  const viewH = Math.ceil(padT + deckH + padB);
  const oy = padT;

  const ticks: number[] = [];
  for (let m = 0; m <= Math.floor(space.length + 1e-6); m++) ticks.push(m);
  if (space.length - (ticks.at(-1) ?? 0) > 0.35) ticks.push(Number(space.length.toFixed(2)));

  return (
    <div className="ps-svg-wrap">
      <div className="ps-svg-title">
        <strong>{title}</strong>
        <span>
          Lastutrymme {nf(space.length, 2)} × {nf(space.width, 2)} m{space.height != null ? ` × ${nf(space.height, 2)} m` : ''} · {loaded.length} kollin
        </span>
      </div>
      <svg viewBox={`0 0 ${viewW} ${viewH}`} className="ps-svg" role="img" aria-label={title}>
        {/* Flakets ytterram */}
        <rect x={ox} y={oy} width={deckW} height={deckH} fill="#f8fafc" stroke="#1e293b" strokeWidth={2} />
        {/* Framstam (tjock linje till vänster) */}
        <line x1={ox} y1={oy} x2={ox} y2={oy + deckH} stroke="#0f172a" strokeWidth={5} />
        <text x={ox - 6} y={oy + deckH / 2} textAnchor="end" fontSize={10} fontWeight={700} fill="#334155">
          FRAM
        </text>
        <text x={ox + deckW + 5} y={oy + deckH / 2} textAnchor="start" fontSize={10} fontWeight={600} fill="#64748b">
          BAK
        </text>
        <text x={ox + 4} y={oy - 6} fontSize={9} fill="#64748b">
          Vänster vägg (v = 0)
        </text>

        {/* Rutnät & meterskala */}
        {ticks.map((m) => {
          const x = ox + m * scale;
          return (
            <g key={m}>
              <line x1={x} y1={oy} x2={x} y2={oy + deckH} stroke="#cbd5e1" strokeWidth={0.7} strokeDasharray="3 3" />
              <line x1={x} y1={oy + deckH} x2={x} y2={oy + deckH + 5} stroke="#475569" strokeWidth={1} />
              <text x={x} y={oy + deckH + 16} textAnchor="middle" fontSize={9} fill="#475569">
                {m} m
              </text>
            </g>
          );
        })}

        {/* Chassilinje framför framstammen om framaxeln A1 sitter framför skåpet */}
        {minAxU < -0.02 && (
          <rect
            x={startX}
            y={oy + deckH * 0.24}
            width={Math.max(0, ox - startX)}
            height={deckH * 0.52}
            fill="#f1f5f9"
            stroke="#94a3b8"
            strokeWidth={1}
            strokeDasharray="3 2"
          />
        )}

        {/* Axellägen under chassit och flaket (inkl. A1 framför framstammen!) */}
        {analysis.axles.map((ax) => {
          const vp = vehicle.axles.find((a) => a.id === ax.id);
          if (!vp || vp.coupling) return null;
          const axU = vp.position_mm / 1000 - csX0;
          const x = ox + axU * scale;
          if (x < 12 || x > viewW - 12) return null;
          return (
            <g key={ax.id}>
              <line x1={x} y1={oy - 4} x2={x} y2={oy + deckH + 4} stroke="#0ea5e9" strokeWidth={1.2} strokeDasharray="4 2" opacity={0.8} />
              <text x={x} y={oy + deckH + 30} textAnchor="middle" fontSize={9.5} fontWeight={700} fill={ax.lifted ? '#94a3b8' : '#0369a1'}>
                {ax.id}: {ax.lifted ? 'lyft' : t2(ax.load)}
              </text>
            </g>
          );
        })}

        {/* Lastade kollin */}
        {loaded.map((it) => {
          const f = footprint(it);
          const x = ox + f.u0 * scale;
          const y = oy + f.v0 * scale;
          const w = (f.u1 - f.u0) * scale;
          const h = (f.v1 - f.v0) * scale;
          const cyl = isCylinderKind(it.kind);
          const stopCol = it.stop !== null ? STOP_PALETTE[(it.stop - 1) % STOP_PALETTE.length]! : null;
          const fill =
            it.kind === 'IBC'
              ? '#dbeafe'
              : it.kind === 'COIL'
                ? '#e2e8f0'
                : cyl
                  ? '#fef3c7'
                  : it.w > 0.01
                    ? '#ede9fe'
                    : '#f1f5f9';
          const rollDir = rollDirection(it);
          const reqG = rollDir === 'longitudinal' ? 0.8 : 0.5;
          const rollThr = itemRollThreshold(it);
          const wedgeOk = rollDir === 'none' || (rollThr !== null && rollThr >= reqG - 1e-9);
          const wedgeUnk = rollDir !== 'none' && rollThr === null;
          return (
            <g key={it.id}>
              {it.kind === 'ROLL_ST' ? (
                <ellipse
                  cx={x + w / 2}
                  cy={y + h / 2}
                  rx={Math.max(4, w / 2 - 1)}
                  ry={Math.max(4, h / 2 - 1)}
                  fill={fill}
                  stroke={stopCol ?? '#334155'}
                  strokeWidth={stopCol ? 2 : 1.2}
                />
              ) : (
                <rect
                  x={x + 0.5}
                  y={y + 0.5}
                  width={Math.max(2, w - 1)}
                  height={Math.max(2, h - 1)}
                  rx={cyl ? 6 : 2}
                  fill={fill}
                  stroke={stopCol ?? '#334155'}
                  strokeWidth={stopCol ? 2 : 1.2}
                />
              )}
              {cyl && it.kind !== 'ROLL_ST' && (
                <line
                  x1={rollDir === 'lateral' ? x + 2 : x + w / 2}
                  y1={rollDir === 'lateral' ? y + h / 2 : y + 2}
                  x2={rollDir === 'lateral' ? x + w - 2 : x + w / 2}
                  y2={rollDir === 'lateral' ? y + h / 2 : y + h - 2}
                  stroke={wedgeOk ? '#15803d' : wedgeUnk ? '#b45309' : '#dc2626'}
                  strokeWidth={1.5}
                  strokeDasharray="2 2"
                />
              )}
              {w >= 26 && h >= 18 && (
                <>
                  <text x={x + w / 2} y={y + h / 2 - 2} textAnchor="middle" fontSize={Math.min(10, h * 0.28)} fontWeight={700} fill="#0f172a">
                    {it.name.slice(0, 11)}
                  </text>
                  <text x={x + w / 2} y={y + h / 2 + 9} textAnchor="middle" fontSize={Math.min(9, h * 0.25)} fill="#334155">
                    {Math.round(it.mass)} kg{it.stop !== null ? ` · S${it.stop}` : ''}
                  </text>
                </>
              )}
            </g>
          );
        })}

        {/* 2-zons flyttbar isolerad mellanvägg */}
        {thermoWall?.enabled && (() => {
          const wx = ox + thermoWall.u_m * scale;
          const frontMeta = TEMP_ZONES[thermoWall.frontZone];
          const rearMeta = TEMP_ZONES[thermoWall.rearZone];
          return (
            <g>
              <line x1={wx} y1={oy} x2={wx} y2={oy + deckH} stroke="#0284c7" strokeWidth={3.5} />
              <text x={ox + (thermoWall.u_m * scale) / 2} y={oy + 12} textAnchor="middle" fontSize={9} fontWeight={700} fill="#0369a1">
                {frontMeta.label}
              </text>
              <text
                x={wx + ((space.length - thermoWall.u_m) * scale) / 2}
                y={oy + 12}
                textAnchor="middle"
                fontSize={9}
                fontWeight={700}
                fill="#0369a1"
              >
                {rearMeta.label}
              </text>
            </g>
          );
        })()}

        {/* Lastens tyngdpunkt (TP) */}
        {analysis.cog && loaded.length > 0 && (() => {
          const cx = ox + (analysis.cog.x / 1000 - csX0) * scale;
          const cy = oy + (space.width / 2 - analysis.cog.y / 1000) * scale;
          if (cx < ox - 20 || cx > ox + deckW + 20) return null;
          return (
            <g>
              <circle cx={cx} cy={cy} r={6} fill="#f59e0b" stroke="#0f172a" strokeWidth={1.5} />
              <line x1={cx - 10} y1={cy} x2={cx + 10} y2={cy} stroke="#0f172a" strokeWidth={1.2} />
              <line x1={cx} y1={cy - 10} x2={cx} y2={cy + 10} stroke="#0f172a" strokeWidth={1.2} />
              <text
                x={cx + 9}
                y={cy - 10}
                fontSize={9}
                fontWeight={800}
                fill="#92400e"
                stroke="#ffffff"
                strokeWidth={3}
                paintOrder="stroke"
              >
                TP
              </text>
            </g>
          );
        })()}
      </svg>
    </div>
  );
}

export function PrintLoadSheet(p: PrintLoadSheetProps) {
  const { vehicle: v, analysis: a, securing: sec, lashing: plan, ekipage } = p;
  const hct = p.hctAnalysis ?? null;
  const isTractorWithHct = Boolean(hct && v.category === 'tractor');
  const loaded = p.items.filter((i) => i.loaded);
  const hctLoaded = hct
    ? Object.values(p.hctUnitItems ?? {}).flatMap((list) => list.filter((i) => i.loaded))
    : [];
  const totalPayloadKg =
    loaded.reduce((s, i) => s + i.mass, 0) + hctLoaded.reduce((s, i) => s + i.mass, 0);
  const totalItemCount = loaded.length + hctLoaded.length;
  const hctCombinedLegal: CheckStatus = hct
    ? worst(hct.multiCombination.legal, hct.hct.status)
    : a.evaluation?.legal ?? 'indeterminate';
  const util = deckUtilization(p.items, cargoSpaceOf(v), v.weights.payloadMax_kg);
  const rChecks = rollingChecks(p.items);
  const dateStr = new Date().toLocaleDateString('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
  const timeStr = new Date().toLocaleTimeString('sv-SE', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="print-modal-backdrop" role="dialog" aria-modal="true" aria-label="Utskrivbart A4-lastblad">
      <div className="print-toolbar no-print">
        <div>
          <strong>Lastplan &amp; Lastsäkringsblad (A4)</strong>
          <span className="small muted" style={{ marginLeft: 10 }}>
            Förhandsgranskning – spara som PDF eller skriv ut
          </span>
        </div>
        <div className="row">
          <button className="btn primary" onClick={() => window.print()}>
            🖨 Skriv ut / Spara PDF
          </button>
          <button className="btn" onClick={p.onClose}>
            Stäng <kbd>Esc</kbd>
          </button>
        </div>
      </div>

      <article className="print-sheet">
        <header className="ps-header">
          <div>
            <h1>LASTPLAN &amp; LASTSÄKRINGSBLAD</h1>
            <div className="ps-sub">
              Scenario: <strong>{p.scenarioName}</strong> · Datum: {dateStr} {timeStr} · Lastsimulator v{p.version}
              {hct ? ` · ${HCT_PRESETS[hct.presetId].label}` : ''}
            </div>
          </div>
          <div className="ps-veh-box">
            <div>
              <strong>{v.registration}</strong> · {v.make} {v.model} ({v.axleConfiguration})
            </div>
            <div>
              Bärighetsklass: <strong>{p.roadClass}</strong> ·{' '}
              {p.lifted.length ? `Upplyft: ${p.lifted.join(', ')}` : 'Alla axlar nere'}
            </div>
          </div>
        </header>

        <div className="ps-disclaimer">
          <strong>OBS – Planeringsunderlag:</strong> Ersätter inte verklig vägning, registreringsbevis del 1 eller lastsäkringsintyg.
          Förare och transportör ansvarar alltid för tillåtna vikter och säker lastning.
        </div>
        {p.chassisNote && (
          <div className="ps-disclaimer" style={{ borderColor: '#d97706', background: '#fffbeb' }}>
            <strong>EXPERIMENTLÄGE – flyttade axlar:</strong> {p.chassisNote}
          </div>
        )}

        <section className="ps-kpis">
          {hct ? (
            <>
              <div>
                <span>Nyttolast (hela tåget)</span>
                <strong>{kg(totalPayloadKg)}</strong>
                <small>
                  {totalItemCount} kollin · Vändskiva U {kg(hct.cascade.tractorCouplingLoad_kg)}
                </small>
              </div>
              <div>
                <span>Samlad tågvikt</span>
                <strong>{t2(hct.multiCombination.trainGross_kg)}</strong>
                <small>Dragbil {t2(a.gross.nominal)} (inkl. U)</small>
              </div>
              <div>
                <span>Flakmeter (HCT)</span>
                <strong>
                  {nf(hct.totalLdm.floorLdm, 2)} / {nf(hct.totalLdm.deckLdm, 2)}
                </strong>
                <small>
                  {nf(hct.totalLdm.eurEquivalents, 1)} / {hct.totalLdm.eurSlots} EUR · {Math.round(hct.totalLdm.floorShare * 100)} % yta
                </small>
              </div>
              <div>
                <span>Ekipagelängd</span>
                <strong>{nf(hct.totalLength_m, 2)} m</strong>
                <small>Lastlängd {nf(hct.cargoLength_m, 2)} m</small>
              </div>
              <div>
                <span>HCT-status ({p.roadClass})</span>
                <strong className={`ps-st-${hctCombinedLegal}`}>{STATUS_SV[hctCombinedLegal]}</strong>
                <small>
                  4 kap. 13 §: {STATUS_SV[hct.multiCombination.legal]} · TSFS: {STATUS_SV[hct.hct.status]}
                </small>
              </div>
            </>
          ) : (
            <>
              <div>
                <span>Nyttolast (gods)</span>
                <strong>{kg(loaded.reduce((s, i) => s + i.mass, 0))}</strong>
                <small>
                  {loaded.length} kollin
                  {ekipage && Math.abs(ekipage.couplingLoad_kg) >= 1 ? ` · S ${kg(ekipage.couplingLoad_kg)}` : ''}
                </small>
              </div>
              <div>
                <span>Bruttovikt</span>
                <strong>{t2(a.gross.nominal)}</strong>
                <small>
                  95 %: {t2(a.gross.low)}–{t2(a.gross.high)}
                </small>
              </div>
              <div>
                <span>Flakmeter (LDM)</span>
                <strong>
                  {nf(util.floorLdm, 2)} / {nf(util.deckLdm, 2)}
                </strong>
                <small>
                  {nf(util.eurEquivalents, 1)} / {util.eurSlots} EUR · {Math.round(util.floorShare * 100)} % yta
                </small>
              </div>
              <div>
                <span>Volym</span>
                <strong>{nf(util.volume_m3, 1)} m³</strong>
                <small>{util.deckVolume_m3 != null ? `av ${nf(util.deckVolume_m3, 1)} m³` : 'takhöjd okänd'}</small>
              </div>
              <div>
                <span>Status ({p.roadClass})</span>
                <strong className={`ps-st-${a.evaluation?.legal ?? 'indeterminate'}`}>
                  {STATUS_SV[a.evaluation?.legal ?? 'indeterminate']}
                </strong>
                <small>Tekniskt: {STATUS_SV[a.evaluation?.technical ?? 'indeterminate']}</small>
              </div>
            </>
          )}
        </section>

        {isTractorWithHct && hct ? (
          <section className="ps-block">
            <h2>1. Dragbil &amp; Vändskivekoppling – {v.registration}</h2>
            <div className="ps-meta">
              <strong>
                {v.make} {v.model} ({v.axleConfiguration})
              </strong>{' '}
              · Vertikal vändskivelast <strong>U = {kg(hct.cascade.tractorCouplingLoad_kg)}</strong>
              {v.coupling?.position_mm != null
                ? ` · Vändskiveläge ${v.coupling.position_mm.toLocaleString('sv-SE')} mm bakom A1`
                : ''}{' '}
              · Axellaster:{' '}
              <strong>
                {a.axles
                  .filter((ax) => !ax.lifted)
                  .map((ax) => `${ax.id} ${t2(ax.load)}`)
                  .join(' · ')}
              </strong>{' '}
              · Brutto <strong>{t2(a.gross.nominal)}</strong>
            </div>
            {hct.cascade.hasNegativeCouplingLoad && (
              <div className="ps-disclaimer" style={{ borderColor: '#dc2626', background: '#fef2f2', marginTop: 6 }}>
                <strong>VARNING:</strong> Negativ (lyftande) vertikal kopplingslast upptäckt i kingpin-kaskaden!
              </div>
            )}
          </section>
        ) : p.doubleDeck?.enabled ? (
          <>
            <DeckPlanSvg
              title={`1a. Lastplan Plan 1 (Golv) – ${v.registration}`}
              vehicle={v}
              items={p.items}
              analysis={a}
              thermoWall={p.thermoWall}
              levelFilter="lower"
            />
            <DeckPlanSvg
              title={`1b. Lastplan Plan 2 (Bomplan ${nf(p.doubleDeck.deckHeight_m, 2)} m) – ${v.registration}`}
              vehicle={v}
              items={p.items}
              analysis={a}
              thermoWall={p.thermoWall}
              levelFilter="upper"
            />
          </>
        ) : (
          <DeckPlanSvg
            title={`1. Lastplan ovanifrån – ${v.registration}`}
            vehicle={v}
            items={p.items}
            analysis={a}
            thermoWall={p.thermoWall}
          />
        )}

        <div className="ps-two-col">
          <section className="ps-block">
            <h2>2. Axeltryck &amp; viktkontroller ({p.roadClass})</h2>
            <table className="ps-table">
              <thead>
                <tr>
                  <th>Kontroll</th>
                  <th className="r">Beräknat</th>
                  <th className="r">95 %-band</th>
                  <th className="r">Gräns</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {(a.evaluation?.checks ?? [])
                  .filter((c) => c.category !== 'advisory')
                  .map((c) => (
                    <tr key={c.id} className={c.status === 'over' ? 'ps-over' : ''}>
                      <td>{c.label}</td>
                      <td className="r num">{kg(c.value.nominal)}</td>
                      <td className="r num">
                        {Math.round(c.value.low).toLocaleString('sv-SE')}–{Math.round(c.value.high).toLocaleString('sv-SE')}
                      </td>
                      <td className="r num">{c.limit === null ? 'kan ej fastställas' : kg(c.limit)}</td>
                      <td>{STATUS_SV[c.status]}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!isTractorWithHct && v.cargoSpace.length_mm > 0 && (
              <LoadCapacityChart
                compact
                title={`Lastdiagram (${p.roadClass}) – max tilläggslast längs flaket`}
                vehicle={v}
                items={p.items}
                options={{
                  roadClass: p.roadClass,
                  lifted: p.lifted,
                  extraLoads: p.ekipage ? p.ekipage.couplingExtraLoads : undefined,
                  doubleDeck: p.doubleDeck,
                  thermoWall: p.thermoWall,
                }}
                cargoCog={a.cargoCog}
                thermoWall={p.thermoWall}
              />
            )}
          </section>

          <section className="ps-block">
            <h2>3. Lastsäkring (TSFS 2017:25 / EN 12195-1)</h2>
            <div className="ps-meta">
              Friktion <strong>μ = {nf(sec.mu, 2)}</strong>
              {p.needsFrictionCertificate ? ' (kräver intyg!)' : ' (utan intyg)'} · Kaross:{' '}
              <strong>{sec.body === 'unknown' ? 'Okänd (kan ej fastställas)' : `EN 12642 kod ${sec.body}`}</strong>
            </div>
            {isTractorWithHct && p.hctUnitSecurings && p.hctUnitSecurings.length > 0 ? (
              <>
                <div className="ps-meta" style={{ marginTop: 4 }}>
                  Dragbilen bär inget eget skåpgods – lastsäkring redovisas per påhängsvagn nedan (avsnitt 5):
                </div>
                <table className="ps-table" style={{ marginTop: 4 }}>
                  <thead>
                    <tr>
                      <th>Enhet</th>
                      <th className="r">Kollin</th>
                      <th className="r">Surrningsplan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.hctUnitSecurings.map((us) => {
                      const uLoadedCount = us.items.filter((i) => i.loaded).length;
                      const anyWallOver = DIRS.some((d) => us.securing.walls[d].ok === false);
                      return (
                        <tr key={us.unitId} className={!us.lashing.feasible || anyWallOver ? 'ps-over' : ''}>
                          <td>{us.label}</td>
                          <td className="r num">{uLoadedCount} st</td>
                          <td className="r num">
                            {!us.lashing.feasible
                              ? 'Ej genomförbar (μ = 0)'
                              : us.lashing.total === 0
                                ? '0 band (förstängt/friktion)'
                                : `${Number.isFinite(us.lashing.total) ? us.lashing.total : '∞'} spännband`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="ps-meta" style={{ marginTop: 6 }}>
                  <strong>Totalt hela HCT-tåget:</strong>{' '}
                  {p.hctUnitSecurings.some((u) => !u.lashing.feasible)
                    ? 'Minst en enhet ej genomförbar med överfallssurrning (μ = 0).'
                    : `${p.hctUnitSecurings.reduce(
                        (s, u) => s + (Number.isFinite(u.lashing.total) ? u.lashing.total : 0),
                        0,
                      )} spännband (${p.directLc_daN ? `diagonalsurrning LC ${p.directLc_daN} daN` : `STF ${p.stf_daN} daN`})`}
                </div>
              </>
            ) : (
              <>
                <table className="ps-table">
                  <thead>
                    <tr>
                      <th>Riktning</th>
                      <th className="r">Kräver</th>
                      <th className="r">Vägglast</th>
                    </tr>
                  </thead>
                  <tbody>
                    {DIRS.map((d) => {
                      const w = sec.walls[d];
                      return (
                        <tr key={d} className={sec.needs[d] > 0 || w.ok === false ? 'ps-over' : ''}>
                          <td>{DIR_SV[d]}</td>
                          <td className="r num">{sec.needs[d]} kollin</td>
                          <td className="r num">
                            {w.load_N <= 0
                              ? '0 daN'
                              : w.capacity_N === null
                                ? `${Math.round(w.load_N / 10)} daN (okänd kap.)`
                                : `${Math.round(w.load_N / 10)} / ${Math.round(w.capacity_N / 10)} daN`}
                          </td>
                        </tr>
                      );
                    })}
                    {sec.barriers.map((b) => (
                      <tr key={`${b.kind}-${b.dir}`} className={b.ok === false ? 'ps-over' : ''}>
                        <td>Mot {barrierLabel(b)}</td>
                        <td className="r num">–</td>
                        <td className="r num">
                          {b.load_N <= 0
                            ? '0 daN'
                            : b.capacity_N === null
                              ? `${Math.round(b.load_N / 10)} daN (kan inte fastställas)`
                              : `${Math.round(b.load_N / 10)} / ${Math.round(b.capacity_N / 10)} daN${b.capacityEstimated ? ' (uppskattat – kan inte fastställas)' : ''}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <div className="ps-meta" style={{ marginTop: 6 }}>
                  <strong>Surrningsplan:</strong>{' '}
                  {!plan.feasible
                    ? 'Ej genomförbar med överfallssurrning (μ = 0).'
                    : plan.total === 0
                      ? '0 spännband (allt förstängt, klossat eller hålls av friktion).'
                      : `${Number.isFinite(plan.total) ? plan.total : '∞'} spännband (${
                          p.directLc_daN ? `diagonalsurrning LC ${p.directLc_daN} daN` : `STF ${p.stf_daN} daN`
                        })`}
                </div>
                {rChecks.length > 0 && (
                  <div className="ps-meta" style={{ marginTop: 4 }}>
                    <strong>Rullande gods (8 §):</strong>{' '}
                    {rChecks
                      .map(
                        (rc) =>
                          `${rc.name}: ${
                            rc.ok === null
                              ? 'klosshöjd okänd (kan ej fastställas)'
                              : rc.ok
                                ? `OK (${nf(rc.threshold_g!, 2)} g)`
                                : `OTILLRÄCKLIGT (krav ≥ ${rc.minWedge_mm} mm)`
                          }`,
                      )
                      .join(' · ')}
                  </div>
                )}
              </>
            )}
          </section>
        </div>

        {p.trainUnload && p.trainUnload.steps.length > 0 ? (
          <section className="ps-block">
            <h2>4. Lossningsförlopp per stopp – hela fordonståget</h2>
            {p.trainUnload.orderHints.length > 0 && (
              <div className="ps-disclaimer" style={{ borderColor: '#dc2626', background: '#fef2f2', marginBottom: 6 }}>
                <strong>Lossningsordning:</strong> {p.trainUnload.orderHints.join(' ')}
              </div>
            )}
            <table className="ps-table">
              <thead>
                <tr>
                  <th>Steg</th>
                  <th className="r">Kollin kvar</th>
                  <th>Dragbil (axlar)</th>
                  <th className="r">{p.trainUnload.steps[0]?.couplingSymbol === 'U' ? 'Kingpin U' : 'Stödlast S'}</th>
                  <th className="r">Drivandel</th>
                  <th className="r">Tågvikt</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {p.trainUnload.steps.map((st) => (
                  <tr key={st.label} className={st.legal === 'over' || st.techOver || st.negativeCoupling ? 'ps-over' : ''}>
                    <td>{st.label}</td>
                    <td className="r num">{st.remainingTotal}</td>
                    <td className="num">
                      {st.tractorAnalysis.axles
                        .filter((x) => !x.lifted)
                        .map((x) => `${x.id} ${t2(x.load)}`)
                        .join(' · ')}
                    </td>
                    <td className="r num">{st.couplingLoad_kg === null ? '–' : kg(st.couplingLoad_kg)}</td>
                    <td className="r num">{nf(st.driveShareOfTrain * 100, 1)} %</td>
                    <td className="r num">{t2(st.trainGross_kg)}</td>
                    <td>{st.negativeCoupling ? 'Negativ S/U' : STATUS_SV[st.legal]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : p.unload && p.unload.steps.length > 0 ? (
          <section className="ps-block">
            <h2>4. Lossningsförlopp per stopp</h2>
            <table className="ps-table">
              <thead>
                <tr>
                  <th>Steg</th>
                  <th className="r">Kollin kvar</th>
                  <th>Axellaster</th>
                  <th className="r">Brutto</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {p.unload.steps.map((st) => {
                  const leg = st.analysis.evaluation?.legal ?? 'indeterminate';
                  return (
                    <tr key={st.label} className={leg === 'over' ? 'ps-over' : ''}>
                      <td>{st.label}</td>
                      <td className="r num">{st.remaining}</td>
                      <td className="num">
                        {st.analysis.axles
                          .filter((x) => !x.lifted)
                          .map((x) => `${x.id} ${t2(x.load)}`)
                          .join(' · ')}
                      </td>
                      <td className="r num">{t2(st.analysis.gross.nominal)}</td>
                      <td>{STATUS_SV[leg]}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        ) : null}

        {ekipage && (
          <section className="ps-block ps-ekipage">
            <h2>
              {ekipage.isCustomTrailer
                ? `5. Tillkopplat släp – ${ekipage.trailerProfile.registration} (EGEN SLÄPPROFIL – SPARAD LOKALT)`
                : '5. Tillkopplat släp & Fordonståg (ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON)'}
            </h2>
            <div className="ps-meta">
              <strong>
                {ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} · ` : ''}
                {ekipage.trailerProfile.make} {ekipage.trailerProfile.model}
              </strong>{' '}
              ({ekipage.trailerProfile.axleConfiguration}) · Släpbrutto <strong>{t2(ekipage.trailerAnalysis.gross.nominal)}</strong> · Stödlast{' '}
              <strong>S = {kg(ekipage.couplingLoad_kg)}</strong> · Samlad tågvikt{' '}
              <strong>{t2(ekipage.combination.trainGross_kg)}</strong> · Totalt{' '}
              <strong>
                {nf(ekipage.totalLdm.floorLdm, 2)} / {nf(ekipage.totalLdm.deckLdm, 2)} LDM
              </strong>{' '}
              ({nf(ekipage.totalLdm.eurEquivalents, 1)} / {ekipage.totalLdm.eurSlots} EUR)
            </div>
            {p.trailerDoubleDeck?.enabled ? (
              <>
                <DeckPlanSvg
                  title={`Lastplan släp Plan 1 (Golv, Kajport B) – ${ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} ${ekipage.trailerProfile.model}` : ekipage.trailerProfile.model}`}
                  vehicle={ekipage.trailerProfile}
                  items={p.trailerItems ?? []}
                  analysis={ekipage.trailerAnalysis}
                  thermoWall={p.trailerThermoWall}
                  levelFilter="lower"
                />
                <DeckPlanSvg
                  title={`Lastplan släp Plan 2 (Bomplan ${nf(p.trailerDoubleDeck.deckHeight_m, 2)} m) – ${ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} ${ekipage.trailerProfile.model}` : ekipage.trailerProfile.model}`}
                  vehicle={ekipage.trailerProfile}
                  items={p.trailerItems ?? []}
                  analysis={ekipage.trailerAnalysis}
                  thermoWall={p.trailerThermoWall}
                  levelFilter="upper"
                />
              </>
            ) : (
              <DeckPlanSvg
                title={`Lastplan släp (Kajport B) – ${ekipage.isCustomTrailer ? `${ekipage.trailerProfile.registration} ${ekipage.trailerProfile.model}` : ekipage.trailerProfile.model}`}
                vehicle={ekipage.trailerProfile}
                items={p.trailerItems ?? []}
                analysis={ekipage.trailerAnalysis}
                thermoWall={p.trailerThermoWall}
              />
            )}
            <LoadCapacityChart
              compact
              title={`Lastdiagram släp (${p.roadClass}) – max tilläggslast längs flaket`}
              vehicle={ekipage.trailerProfile}
              items={p.trailerItems ?? []}
              options={{
                roadClass: p.roadClass,
                lifted: [],
                doubleDeck: p.trailerDoubleDeck,
                thermoWall: p.trailerThermoWall,
                couplingBounds:
                  ekipage.trailerProfile.category === 'center_axle_trailer'
                    ? { minKg: 50, maxKg: v.coupling?.maxVertical_kg ?? null }
                    : undefined,
              }}
              cargoCog={ekipage.trailerAnalysis.cargoCog}
              thermoWall={p.trailerThermoWall}
            />
            <table className="ps-table">
              <thead>
                <tr>
                  <th>Fordonstågskontroll (4 kap. 13 § / UNECE R55)</th>
                  <th className="r">Värde</th>
                  <th className="r">Gräns</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {ekipage.combination.checks.map((c) => (
                  <tr key={c.id} className={c.status === 'over' ? 'ps-over' : ''}>
                    <td>{c.label}</td>
                    <td className="r num">
                      {nf(c.value, 1)} {c.unit}
                    </td>
                    <td className="r num">{c.limit === null ? 'kan ej fastställas' : `${nf(c.limit, 1)} ${c.unit}`}</td>
                    <td>{STATUS_SV[c.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {p.trailerSecuring && (() => {
              const us = p.trailerSecuring;
              const uRChecks = rollingChecks(us.items);
              return (
                <div className="ps-meta" style={{ marginTop: 6 }}>
                  <strong>Lastsäkring släp (TSFS 2017:25):</strong>{' '}
                  {!us.lashing.feasible
                    ? 'Ej genomförbar med överfallssurrning (μ = 0).'
                    : us.lashing.total === 0
                      ? '0 spännband (förstängt, klossat eller hålls av friktion).'
                      : `${Number.isFinite(us.lashing.total) ? us.lashing.total : '∞'} spännband (${
                          p.directLc_daN ? `diagonalsurrning LC ${p.directLc_daN} daN` : `STF ${p.stf_daN} daN`
                        })`}
                  {uRChecks.length > 0
                    ? ` · Rullande 8 §: ${uRChecks
                        .map((rc) => `${rc.name} (${rc.ok === null ? 'okänd kloss' : rc.ok ? 'OK' : `krav ≥ ${rc.minWedge_mm} mm`})`)
                        .join(', ')}`
                    : ''}
                </div>
              );
            })()}
          </section>
        )}

        {hct && (() => {
          const customRegs = Object.values(hct.customSemiRegs).filter((x): x is string => Boolean(x));
          const hctProvenanceTag = !hct.hasCustomSemis
            ? 'ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON'
            : hct.allUnitsCustom
              ? `${customRegs.join(' + ')} (EGEN PÅHÄNGSVAGN – SPARAD LOKALT)`
              : 'EGEN PÅHÄNGSVAGN + ANTAGNA TYPENHETER';
          return (
          <section className="ps-block ps-ekipage">
            <h2>5. HCT- &amp; Vändskiveekipage ({hctProvenanceTag})</h2>
            <div className="ps-meta">
              <strong>{HCT_PRESETS[hct.presetId].label}</strong> · Totallängd <strong>{nf(hct.totalLength_m, 2)} m</strong> · Samlad
              tågvikt <strong>{t2(hct.multiCombination.trainGross_kg)}</strong> · Vändskivelast{' '}
              <strong>U = {kg(hct.cascade.tractorCouplingLoad_kg)}</strong> · Totalt{' '}
              <strong>
                {nf(hct.totalLdm.floorLdm, 2)} / {nf(hct.totalLdm.deckLdm, 2)} LDM
              </strong>{' '}
              ({nf(hct.totalLdm.eurEquivalents, 1)} / {hct.totalLdm.eurSlots} EUR)
              {hct.multiCombination.requiredFifthWheelD_kN !== null
                ? ` · Erforderligt D-värde (UNECE R55) ${nf(hct.multiCombination.requiredFifthWheelD_kN, 1)} kN`
                : ''}
            </div>

            {hct.units.map((u, idx) => {
              if (u.spec.boxLength_m <= 0 || !u.profile || !u.analysis) return null;
              const uItems = p.hctUnitItems?.[u.spec.id] ?? [];
              const unitTag = u.isCustom ? `EGEN · ${u.registration}` : 'antaget typfordon';
              const uSec = p.hctUnitSecurings?.find((x) => x.unitId === u.spec.id) ?? null;
              const uRChecks = uSec ? rollingChecks(uSec.items) : [];
              const rearIn = hct.cascade.units[idx]?.receivedFromRear_kg ?? 0;
              const uExtraLoads =
                rearIn > 0 && u.spec.hitchToRearCoupling_m !== null
                  ? [{ id: '__rear_kingpin', forceN: kgToN(rearIn), x: u.spec.hitchToRearCoupling_m, y: 0, z: 1.22 }]
                  : undefined;
              const isDirectOnTractor = idx === 0 && v.category === 'tractor';
              return (
                <div key={u.spec.id}>
                  <DeckPlanSvg
                    title={`Lastplan ${u.spec.id} – ${u.spec.label} (${unitTag})`}
                    vehicle={u.profile}
                    items={uItems}
                    analysis={u.analysis}
                  />
                  <LoadCapacityChart
                    compact
                    title={`Lastdiagram ${u.spec.id} (${p.roadClass}) – max tilläggslast längs flaket`}
                    vehicle={u.profile}
                    items={uItems}
                    options={{
                      roadClass: p.roadClass,
                      lifted: [],
                      extraLoads: uExtraLoads,
                      couplingBounds: { minKg: 500, maxKg: isDirectOnTractor ? (v.coupling?.maxVertical_kg ?? null) : null },
                    }}
                    cargoCog={u.analysis.cargoCog}
                  />
                  {uSec && (
                    <div className="ps-meta" style={{ marginTop: 2, marginBottom: 6 }}>
                      <strong>Lastsäkring {u.spec.id}:</strong>{' '}
                      {!uSec.lashing.feasible
                        ? 'Ej genomförbar med överfall (μ = 0).'
                        : uSec.lashing.total === 0
                          ? '0 spännband (förstängt/friktion).'
                          : `${Number.isFinite(uSec.lashing.total) ? uSec.lashing.total : '∞'} spännband (${
                              p.directLc_daN ? `diagonalsurrning LC ${p.directLc_daN} daN` : `STF ${p.stf_daN} daN`
                            })`}
                      {uRChecks.length > 0
                        ? ` · Rullande 8 §: ${uRChecks
                            .map((rc) => `${rc.name} (${rc.ok === null ? 'okänd kloss' : rc.ok ? 'OK' : `krav ≥ ${rc.minWedge_mm} mm`})`)
                            .join(', ')}`
                        : ''}
                    </div>
                  )}
                </div>
              );
            })}

            <table className="ps-table" style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Enhet &amp; Kingpin-kaskad</th>
                  <th className="r">Egen bruttovikt</th>
                  <th className="r">Mottar bak</th>
                  <th className="r">Axelgrupp</th>
                  <th className="r">Överför U fram</th>
                </tr>
              </thead>
              <tbody>
                {hct.cascade.units.map((cu) => {
                  const uEntry = hct.units.find((x) => x.spec.id === cu.unitId);
                  return (
                    <tr key={cu.unitId} className={cu.transferredForward_kg < 0 ? 'ps-over' : ''}>
                      <td>
                        <strong>{cu.unitId}</strong> · {cu.label}{' '}
                        <span style={{ fontSize: 10, opacity: 0.78 }}>
                          ({uEntry?.isCustom ? `EGEN · ${uEntry.registration}` : 'antaget typfordon'})
                        </span>
                      </td>
                      <td className="r num">{t2(cu.ownGross_kg)}</td>
                      <td className="r num">{Math.abs(cu.receivedFromRear_kg) >= 1 ? kg(cu.receivedFromRear_kg) : '–'}</td>
                      <td className="r num">
                        {t2(cu.axleGroupLoad_kg)} ({cu.perAxleLoads_kg.map((x) => t2(x)).join(' / ')})
                      </td>
                      <td className="r num">{kg(cu.transferredForward_kg)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <table className="ps-table" style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Fordonstågs- &amp; HCT-kontroll (TrF 4 kap. 13/17 § · TSFS 2025:17 · UNECE R55)</th>
                  <th className="r">Värde</th>
                  <th className="r">Gräns</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {hct.multiCombination.checks.map((c) => (
                  <tr key={`mc-${c.id}`} className={c.status === 'over' ? 'ps-over' : ''}>
                    <td>{c.label}</td>
                    <td className="r num">
                      {nf(c.value, 1)} {c.unit}
                    </td>
                    <td className="r num">{c.limit === null ? 'kan ej fastställas' : `${nf(c.limit, 1)} ${c.unit}`}</td>
                    <td>{STATUS_SV[c.status]}</td>
                  </tr>
                ))}
                {hct.hct.checks.map((c) => (
                  <tr key={`hct-${c.id}`} className={c.status === 'over' ? 'ps-over' : ''}>
                    <td>
                      {c.label} <small>({c.source})</small>
                    </td>
                    <td className="r num">{c.value === null ? 'okänt' : `${nf(c.value, 1)}${c.unit ? ` ${c.unit}` : ''}`}</td>
                    <td className="r num">
                      {c.limit === null ? 'kan ej fastställas' : `${nf(c.limit, 1)}${c.unit ? ` ${c.unit}` : ''}`}
                    </td>
                    <td>{STATUS_SV[c.status]}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="ps-meta" style={{ marginTop: 6 }}>
              <strong>Vändcirkel (TrF 4 kap. 17 § 10):</strong> Dragfordon yttre {nf(hct.sweptPath.outerRadius_m, 2)} m / inre{' '}
              {nf(hct.sweptPath.motorVehicleInnerRadius_m, 2)} m ({hct.sweptPath.motorVehiclePassesTrf17_10 ? 'OK' : 'ÖVERSKRIDS'}) ·
              Informativ tåg-inskärning {nf(hct.sweptPath.offTracking_m, 2)} m, svepbredd {nf(hct.sweptPath.sweptWidth_m, 2)} m
              {hct.trainFee.total > 0
                ? ` · Beräknad överlastavgift (lag 1972:435 2–5 §§): ${hct.trainFee.total.toLocaleString('sv-SE')} kr`
                : ''}
            </div>
          </section>
          );
        })()}

        <footer className="ps-footer">
          <div>
            <span>Lastansvarig / Signatur:</span>
            <i />
          </div>
          <div>
            <span>Förare / Kontrollvägd:</span>
            <i />
          </div>
          <div>
            <span>Datum / Ort:</span>
            <i />
          </div>
        </footer>
      </article>
    </div>
  );
}
