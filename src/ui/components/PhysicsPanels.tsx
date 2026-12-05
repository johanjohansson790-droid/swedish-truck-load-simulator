import { useState } from 'react';
import { analyze, analyzeWithCouplingLoad, type Analysis } from '../../analysis';
import type { RoadClass } from '../../cargo/scenario';
import { THERMO_WALL_MODEL } from '../../cargo/thermoWall';
import type { CargoItem } from '../../cargo/types';
import { FRAME_TORSION_MODEL, type Rollover, type TorsionalRollover, type WheelLoad } from '../../physics/stability';
import {
  barrierLabel,
  BLOCKING_MAX_FREE,
  formFitCapacity,
  FRICTION_TABLE,
  frictionOption,
  SECURING_REQ,
  stackedFormFitCapacity,
  WALL_SOURCE,
  type BodyStrength,
  type Dir,
  type SecuringResult,
} from '../../physics/securing';
import { LASHING, type LashingPlan } from '../../physics/lashing';
import {
  ROAD,
  ROAD_DEFAULTS,
  ROAD_NOTE,
  type AuxBrakeHold,
  type CruiseEnergyBudget,
  type CurveLimit,
  type DownhillThermal,
  type RoadSurface,
  type RoadWearEsal,
  type StoppingDistance,
  type TractionComparison,
  type UphillSpeed,
} from '../../physics/road';
import { EU_TURNING_CIRCLE, type EuTurningCheck, type TurningScrub } from '../../physics/turning';
import { CHASSIS_MODEL, type HandlingMetrics } from '../../physics/inertia';
import { TRAILER_PNEUMATIC_MODEL, type BrakeCompatibilityResult } from '../../physics/pneumatics';
import { SLOSH_MODEL, type SloshSummary } from '../../physics/slosh';
import { SUSPENSION_MODEL, type SuspensionSummary } from '../../physics/suspension';
import { TRAILER_MODEL, type TrailerAnalytics, type TrailerSpec } from '../../physics/trailer';
import { BLOWOUT_MODEL, HYDROPLANING_MODEL, type BlowoutAnalysisSummary, type HydroplaningSummary, type SplitMuSummary } from '../../physics/tyres';
import { WIND_MODEL, type CrosswindSummary } from '../../physics/wind';
import { G } from '../../physics/units';
import { evaluateCombination, type AxleGroupKind, type TrailerKind } from '../../regulations/combination';
import { trainOverloadFee } from '../../game/weighing';
import { rollingChecks } from '../../physics/rolling';
import { HCT_PRESETS } from '../../physics/multiArticulation';
import type { EkipageAnalysis, HctCombinationAnalysis } from '../../trailerUnit';
import type { VehicleProfile } from '../../vehicles/types';
import { kgs } from './format';
import { Icon } from './Icon';

const DIR_NAME: Record<Dir, string> = { forward: 'Framåt', backward: 'Bakåt', left: 'Vänster', right: 'Höger' };
const DIR_SHORT: Record<Dir | 'tipping', string> = { forward: 'fram', backward: 'bak', left: 'sida', right: 'sida', tipping: 'tipp' };
const DIR_REQ: Record<Dir, number> = { forward: SECURING_REQ.forward, backward: SECURING_REQ.backward, left: SECURING_REQ.sideways, right: SECURING_REQ.sideways };
const WALL_NAME: Record<Dir, string> = { forward: 'framstam', backward: 'bakdörrar', left: 'vänster sida', right: 'höger sida' };
const nf = (x: number, d = 2) => x.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d });
const int = (x: number) => Math.round(x).toLocaleString('sv-SE');
const daN = (n: number) => `${int(n / 10)} daN`;
const DIRS: Dir[] = ['forward', 'backward', 'left', 'right'];

export interface SecuringSettings {
  frictionId: string;
  body: BodyStrength;
  stf: number;
  /** Märkt LC [daN] på överfallssurrning för avsnitt 6.2.6 (null/utelämnad = okänd → konservativt c_y = 0,6 med STF) */
  topLc?: number | null;
  deformable: boolean;
  lashOn: boolean;
  /** Spärrbalk direkt bakom sista raden */
  bar: boolean;
  barCount: number;
  /** Märkt kapacitet per balk [daN], null = okänd */
  barLc: number | null;
  /** Grimma framåt (EN 12195-1 ekv. 35) i samverkan med överfallssurrning (6.2.4) */
  loop: boolean;
  /** Grimmans LC [daN] enligt etiketten */
  loopLc: number;
  /** Diagonalsurrning (direktsurrning EN 12195-1: 4 symmetriska diagonalband per kryss, fungerar även vid μ = 0) */
  direct?: boolean;
  /** Diagonalsurrningens LC [daN] enligt etiketten */
  directLc?: number;
  /** Märkt LC [daN] på skåpets surrningspunkter i golvet (TSFS 2017:25 15 § / EN 12640), null/utelämnad = okänd */
  anchorLc?: number | null;
}

/** Lastsäkring enligt TSFS 2017:25 med surrning enligt EN 12195-1. */
export function SecuringPanel({
  result,
  plan,
  settings,
  onSettings,
  show3d,
  onShow3d,
  onBrakeTest,
  onCurveTest,
  busy,
  payload,
  eurSlots = 18,
  locked = null,
  lashed = new Set<string>(),
  items = [],
}: {
  result: SecuringResult;
  plan: LashingPlan;
  settings: SecuringSettings;
  onSettings: (patch: Partial<SecuringSettings>) => void;
  show3d: boolean;
  onShow3d: (v: boolean) => void;
  onBrakeTest: () => void;
  onCurveTest: () => void;
  busy: boolean;
  payload: number | null;
  /** Antal EUR-pallplatser som ryms i ett lager på golvet (för avsnitt 6.3) */
  eurSlots?: number;
  /** Uppdragets förutsättningar (inställningarna är då låsta) */
  locked?: string | null;
  /** Kollin som säkras av monterade band */
  lashed?: Set<string>;
  /** Lastade kollin för rullande gods-kontroller (TSFS 2017:25 8 §) */
  items?: CargoItem[];
}) {
  const dis = !!locked;
  const wallName = (d: Dir) => (d === 'backward' && result.bar ? 'spärrbalken' : WALL_NAME[d]);
  const total = result.items.length;
  const fr = frictionOption(settings.frictionId);
  const formFit = formFitCapacity(settings.body, payload, result.mu, eurSlots, 1);
  const stackedFit = stackedFormFitCapacity(settings.body, payload, result.mu, result.mu, eurSlots);
  const groups = [...new Set(FRICTION_TABLE.map((f) => f.group))];
  const unsecured = result.items.filter((r) => DIRS.some((d) => r.status[d] === 'needs') || DIRS.some((d) => r.tips[d]));
  const worst = unsecured.filter((r) => !lashed.has(r.id));
  const lashedCount = unsecured.length - worst.length;
  const wallIssues = DIRS.filter((d) => result.walls[d].ok !== true);
  const barrierBad = result.barriers.filter((b) => b.ok === false);
  const barrierUnknown = result.barriers.filter((b) => b.ok === null);
  const anyWallBad = wallIssues.some((d) => result.walls[d].ok === false) || barrierBad.length > 0;
  const anyWallUnknown = wallIssues.some((d) => result.walls[d].ok === null);
  return (
    <div className="phys">
      <div className="phys-lead small">
        Lastsäkringen ska klara <strong>0,8 × lastens vikt framåt</strong> och <strong>0,5 bakåt och i sidled</strong> (TSFS 2017:25 7 §), och 0,6 i
        sidled om lasten kan tippa (8 §, allmänt råd).
      </div>
      <div className="phys-grid">
        <label className="field">
          <span>Friktion lastbärare–golv (bilaga 1)</span>
          <select value={settings.frictionId} disabled={dis} onChange={(e) => onSettings({ frictionId: e.target.value })} aria-label="Friktionsfaktor">
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {FRICTION_TABLE.filter((f) => f.group === g).map((f) => (
                  <option key={f.id} value={f.id}>
                    μ {nf(f.mu)} – {f.label}
                    {f.needsCertificate ? ' (kräver intyg)' : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Karossens hållfasthet (EN 12642)</span>
          <select value={settings.body} disabled={dis} onChange={(e) => onSettings({ body: e.target.value as BodyStrength })} aria-label="Karossens hållfasthet">
            <option value="unknown">Okänd – ej styrkt</option>
            <option value="L">Kod L (märkt/certifikat)</option>
            <option value="XL">Kod XL (märkt/certifikat)</option>
          </select>
        </label>
      </div>
      {locked && <div className="notice info small">{locked}</div>}
      {!locked && (
        <div className="phys-grid">
          <label className="check">
            <input type="checkbox" checked={settings.bar} onChange={(e) => onSettings({ bar: e.target.checked })} /> Spärrbalk bakom sista raden
          </label>
          {settings.bar && (
            <>
              <label className="field">
                <span>Antal balkar</span>
                <select value={settings.barCount} onChange={(e) => onSettings({ barCount: Number(e.target.value) })} aria-label="Antal spärrbalkar">
                  {[1, 2, 3].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Märkt kapacitet per balk (daN)</span>
                <input
                  type="number"
                  min={0}
                  step={50}
                  placeholder="okänd"
                  value={settings.barLc ?? ''}
                  onChange={(e) => onSettings({ barLc: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })}
                  aria-label="Märkt kapacitet per spärrbalk"
                />
              </label>
            </>
          )}
        </div>
      )}
      {fr.needsCertificate && (
        <div className="notice small">
          μ = {nf(fr.mu)} kräver intyg, till exempel från friktionsprov. Utan intyg gäller 0,20. Ytorna ska vara rena och fria från olja, fett,
          frost, is och snö.
        </div>
      )}
      <div className="small muted">
        <strong>Formsluten last utan surrning (riktlinjerna 6.3, {eurSlots} EUR-platser):</strong>{' '}
        {formFit === null
          ? 'kan inte fastställas (välj EN 12642-klass).'
          : !Number.isFinite(formFit.maxTotal_kg)
            ? 'friktionen räcker ensam i alla riktningar.'
            : `1 lager: högst ${kgs(formFit.maxTotal_kg)} (${int(Math.floor(formFit.maxPallet_kg))} kg/pall, ${
                formFit.governing === 'forward' ? 'framstam' : formFit.governing === 'backward' ? 'bakre vägg' : 'sidoväggar'
              })${
                stackedFit && Number.isFinite(stackedFit.maxPallet_kg)
                  ? ` · 2 lager staplat: högst ${int(Math.floor(stackedFit.maxPallet_kg))} kg/pall (${
                      stackedFit.limitedBy === 'upperLayer' ? 'övre lagret styr' : 'hela stapeln styr'
                    })`
                  : ''
              }.`}
      </div>
      {total === 0 ? (
        <div className="small muted">Inget lastat.</div>
      ) : (
        <>
          <div className="table-scroll">
          <table className="checks phys-table">
            <thead>
              <tr>
                <td>Riktning</td>
                <td className="r">Krav</td>
                <td className="r" title={`Förstängt, högst ${nf(BLOCKING_MAX_FREE * 100, 0)} cm fritt sammanlagt (16 §)`}>
                  Först.
                </td>
                <td className="r" title="Hålls av friktionen mot golvet">
                  Frik.
                </td>
                <td className="r">Kräver</td>
                <td className="r">Vägglast</td>
              </tr>
            </thead>
            <tbody>
              {DIRS.map((d) => {
                const blocked = result.items.filter((r) => r.status[d] === 'blocked' || r.status[d] === 'wedged').length;
                const fric = result.items.filter((r) => r.status[d] === 'friction').length;
                const needs = result.needs[d];
                const w = result.walls[d];
                return (
                  <tr key={d} className={needs || w.ok === false ? 'over' : ''}>
                    <td>{DIR_NAME[d]}</td>
                    <td className="r num">{nf(DIR_REQ[d], 1)} g</td>
                    <td className="r num">{blocked}</td>
                    <td className="r num">{fric}</td>
                    <td className="r num">
                      <strong>{needs}</strong>
                    </td>
                    <td className="r num" title={`Mot ${wallName(d)}: ${kgs(w.mass)} förstängt`}>
                      {w.load_N <= 0 ? (
                        '–'
                      ) : (
                        <>
                          {daN(w.load_N)}
                          <div className={`small ${w.ok === false ? '' : 'muted'}`}>
                            {w.capacity_N === null ? 'hållfasthet okänd' : `${w.ok ? '✓' : '✗'} av ${daN(w.capacity_N)}`}
                          </div>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          {result.barriers.length > 0 && (
            <div className="table-scroll">
              <table className="checks phys-table">
                <thead>
                  <tr>
                    <td>Förstängt mot</td>
                    <td className="r">Förstängt</td>
                    <td className="r">Last</td>
                  </tr>
                </thead>
                <tbody>
                  {result.barriers.map((b) => (
                    <tr key={`${b.kind}-${b.dir}`} className={b.ok === false ? 'over' : ''}>
                      <td>{barrierLabel(b)}</td>
                      <td className="r num">{kgs(b.mass)}</td>
                      <td className="r num">
                        {b.load_N <= 0 ? (
                          '–'
                        ) : (
                          <>
                            {daN(b.load_N)}
                            <div className={`small ${b.ok === false ? '' : 'muted'}`}>
                              {b.capacity_N === null
                                ? 'andel okänd'
                                : `${b.ok === false ? '✗' : b.ok === null ? '?' : '✓'} av ${daN(b.capacity_N)}${b.capacityEstimated ? ' (uppskattat)' : ''}`}
                            </div>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {worst.length > 0 ? (
            <div className="notice small">
              <strong>
                {worst.length} av {total} kollin
              </strong>{' '}
              behöver surrning, spärrbalk eller fyllnad i minst en riktning
              {result.tipping ? `, varav ${result.tipping} med tipprisk` : ''}. Exempel:{' '}
              {worst
                .slice(0, 4)
                .map((r) => `${r.name} (${DIRS.filter((d) => r.status[d] === 'needs' || r.tips[d]).map((d) => DIR_NAME[d].toLowerCase()).join(', ')})`)
                .join('; ')}
              .
            </div>
          ) : (
            <div className="notice info small">
              {lashedCount
                ? `Alla kollin är säkrade: förstängda, hålls av friktionen eller surrade (${lashedCount} kollin surrade enligt planen).`
                : 'Alla kollin är förstängda eller hålls av friktionen i alla riktningar.'}
            </div>
          )}
          {(wallIssues.length > 0 || barrierBad.length > 0 || barrierUnknown.length > 0) && (
            <div className={`notice small ${anyWallBad ? 'err' : ''}`}>
              {anyWallBad && (
                <>
                  <strong>Väggen klarar inte kraften:</strong>{' '}
                  {[
                    ...wallIssues
                      .filter((d) => result.walls[d].ok === false)
                      .map((d) => `${wallName(d)} ${daN(result.walls[d].load_N)} av ${daN(result.walls[d].capacity_N!)}`),
                    ...barrierBad.map(
                      (b) => `${barrierLabel(b)} ${daN(b.load_N)} av ${daN(b.capacity_N!)}${b.capacityEstimated ? ' (uppskattat typvärde)' : ''}`,
                    ),
                  ].join(', ')}
                  . Minska lasten mot väggen eller komplettera med surrning.{' '}
                </>
              )}
              {barrierUnknown.some((b) => b.kind === 'divider') && (
                <>
                  <strong>Kan inte fastställas:</strong> mellanväggens kapacitet{' '}
                  {daN(THERMO_WALL_MODEL.blockingCapacity_daN * 10)} är ett uppskattat typvärde, inte en märkt uppgift. Kraften{' '}
                  {barrierUnknown
                    .filter((b) => b.kind === 'divider')
                    .map((b) => daN(b.load_N))
                    .join(' resp. ')}{' '}
                  ligger under typvärdet men kan inte godkännas utan väggens märkning – ange märkt låskapacitet (daN) under Status → 2-zons Mellanvägg.{' '}
                </>
              )}
              {barrierUnknown.some((b) => b.kind === 'deck') && (
                <>
                  <strong>Kan inte fastställas:</strong> gods på Plan 2 får bara räkna med väggens övre del (riktlinjerna
                  avsnitt 6.3), och den andelen kräver känd invändig höjd och karossklass.{' '}
                </>
              )}
              {anyWallUnknown && (
                <>
                  <strong>Kan inte fastställas:</strong> hållfastheten är okänd, så kraften mot{' '}
                  {wallIssues
                    .filter((d) => result.walls[d].ok === null)
                    .map((d) => wallName(d))
                    .join(', ')}{' '}
                  kan inte jämföras med något provkrav.{' '}
                  {wallIssues.some((d) => result.walls[d].ok === null && wallName(d) !== 'spärrbalken') && 'Välj EN 12642-klass om karossen är märkt eller har certifikat. '}
                  {result.bar && result.walls.backward.ok === null && 'Ange spärrbalkens märkta kapacitet. '}
                </>
              )}
              Fordonsdelar som används vid lastsäkringen ska klara påfrestningarna (15 §).
            </div>
          )}
          {(() => {
            const rChecks = rollingChecks(items);
            if (!rChecks.length) return null;
            return (
              <div style={{ marginTop: 8 }}>
                <h3>Rullande cylindriskt gods (TSFS 2017:25 8 §)</h3>
                <div className="small muted" style={{ marginBottom: 4 }}>
                  Glidfriktion (även gummimatta μ = 0,6) hindrar inte rullning – liggande rullar, stålcoils och trummor kräver klossning (h) eller stålvagga (θ).
                </div>
                <table className="checks phys-table">
                  <thead>
                    <tr>
                      <td>Kolli</td>
                      <td className="r">Tröskel</td>
                      <td className="r">Krav</td>
                      <td className="r">Status</td>
                    </tr>
                  </thead>
                  <tbody>
                    {rChecks.map((rc) => (
                      <tr key={rc.id} className={rc.ok === false ? 'over' : ''}>
                        <td>{rc.name}</td>
                        <td className="r num">{rc.threshold_g === null ? 'okänd' : `${nf(rc.threshold_g, 2)} g`}</td>
                        <td className="r num">{nf(rc.required_g, 1)} g (≥ {rc.minWedge_mm} mm)</td>
                        <td className="r num">
                          {rc.ok === null ? 'kan ej fastställas' : rc.ok ? '✓ klossat' : '✗ rullar'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}

          <h3>Överfallssurrning</h3>
          <div className="phys-grid">
            <label className="field">
              <span>Förspänning STF (enligt etiketten)</span>
              <select value={settings.stf} disabled={dis} onChange={(e) => onSettings({ stf: Number(e.target.value) })} aria-label="STF">
                {[250, 300, 350, 400, 450, 500].map((s) => (
                  <option key={s} value={s}>
                    {s} daN
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Bandets LC (för tippning 6.2.6)</span>
              <select
                value={settings.topLc ?? ''}
                disabled={dis}
                onChange={(e) => onSettings({ topLc: e.target.value === '' ? null : Number(e.target.value) })}
                aria-label="Överfallsband LC"
              >
                <option value="">Okänd (c_y 0,6 med STF)</option>
                {[1600, 2000, 2500].map((v) => (
                  <option key={v} value={v}>
                    {v.toLocaleString('sv-SE')} daN
                  </option>
                ))}
              </select>
            </label>
            <label className="check">
              <input type="checkbox" checked={settings.deformable} disabled={dis} onChange={(e) => onSettings({ deformable: e.target.checked })} /> Deformerbart gods (F
              <sub>T</sub> × 0,5)
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.loop}
                disabled={dis || !!settings.direct}
                onChange={(e) => onSettings({ loop: e.target.checked })}
              />{' '}
              Grimma framåt
            </label>
            {settings.loop && !settings.direct && (
              <label className="field">
                <span>Grimmans LC (etiketten)</span>
                <select value={settings.loopLc} disabled={dis} onChange={(e) => onSettings({ loopLc: Number(e.target.value) })} aria-label="Grimmans LC">
                  {[1600, 2000, 2500].map((v) => (
                    <option key={v} value={v}>
                      {v.toLocaleString('sv-SE')} daN
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="check">
              <input
                type="checkbox"
                checked={!!settings.direct}
                disabled={dis}
                onChange={(e) => onSettings({ direct: e.target.checked, ...(e.target.checked ? { loop: false } : {}) })}
              />{' '}
              Diagonalsurrning (direkt EN 12195-1)
            </label>
            {settings.direct && (
              <label className="field">
                <span>Diagonalbandets LC (etiketten)</span>
                <select
                  value={settings.directLc ?? 2000}
                  disabled={dis}
                  onChange={(e) => onSettings({ directLc: Number(e.target.value) })}
                  aria-label="Diagonalbandets LC"
                >
                  {[1600, 2000, 2500, 4000].map((v) => (
                    <option key={v} value={v}>
                      {v.toLocaleString('sv-SE')} daN
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              <span>Surrningspunkt LC i golvet (15 §)</span>
              <select
                value={settings.anchorLc ?? ''}
                disabled={dis}
                onChange={(e) => onSettings({ anchorLc: e.target.value === '' ? null : Number(e.target.value) })}
                aria-label="Surrningspunkt LC"
              >
                <option value="">Okänd (kontrollera i skåpet)</option>
                {[800, 1000, 2000, 4000].map((v) => (
                  <option key={v} value={v}>
                    {v.toLocaleString('sv-SE')} daN
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!plan.feasible ? (
            <div className="notice err small">Med μ = 0 ger överfallssurrning ingen friktion. Använd förstängning eller direktsurrning.</div>
          ) : plan.total === 0 ? (
            <div className="notice info small">Inga band behövs: allt gods är förstängt eller hålls av friktionen.</div>
          ) : (
            <>
              <table className="checks phys-table">
                <thead>
                  <tr>
                    <td>Rad</td>
                    <td className="r">Massa</td>
                    <td className="r">Vinkel α</td>
                    <td className="r">Fram</td>
                    <td className="r">Sida</td>
                    <td className="r">Bak</td>
                    <td className="r">Band</td>
                  </tr>
                </thead>
                <tbody>
                  {plan.rows
                    .filter((r) => r.total > 0)
                    .map((r) => (
                      <tr key={r.index} className={r.governing === 'forward' && r.total >= 3 && !(r.directSets > 0) ? 'over' : ''}>
                        <td>{r.index}</td>
                        <td className="r num">{kgs(r.mass)}</td>
                        <td className="r num">
                          {int(((r.directAlpha ?? r.alpha) * 180) / Math.PI)}°
                          {r.directBeta !== null && <div className="small muted">β {int((r.directBeta * 180) / Math.PI)}°</div>}
                        </td>
                        <td className="r num" title={r.loopAlpha !== null ? `Grimma: α ${int((r.loopAlpha * 180) / Math.PI)}°, β ${int(((r.loopBeta ?? 0) * 180) / Math.PI)}°` : undefined}>
                          {r.directSets > 0
                            ? `${r.directSets} kryss`
                            : settings.loop
                              ? r.loops
                                ? `${r.loops} grimma`
                                : '–'
                              : r.sliding.forward || '–'}
                        </td>
                        <td className="r num">{r.directSets > 0 ? 'direkt' : Math.max(r.sliding.left, r.sliding.right, r.tipping) || '–'}</td>
                        <td className="r num">{r.directSets > 0 ? 'direkt' : r.sliding.backward || '–'}</td>
                        <td className="r num">
                          <strong>{Number.isFinite(r.total) ? r.total : '∞'}</strong>
                          {r.governing && <div className="small muted">{DIR_SHORT[r.governing]}</div>}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <div className="small">
                Totalt <strong>{Number.isFinite(plan.total) ? plan.total : '∞'} band</strong>
                {settings.direct
                  ? ` (${plan.rows.reduce((s, r) => s + r.directSets, 0)} diagonalsurrningskryss à 4 band, LC ${settings.directLc ?? 2000} daN)`
                  : ` med STF ${settings.stf} daN${settings.deformable ? ' (halverad förspänning)' : ''}`}{' '}
                och μ {nf(plan.mu)}.
              </div>
              <div className={`small ${plan.anchorCheck.ok === false ? 'over' : 'muted'}`}>
                <strong>Surrningspunkter (15 §):</strong> kraft {daN(plan.anchorCheck.demand_N)} per punkt ·{' '}
                {plan.anchorCheck.capacity_N === null
                  ? 'hållfasthet okänd (kan inte fastställas – se märkning enligt EN 12640)'
                  : plan.anchorCheck.ok
                    ? `✓ av ${daN(plan.anchorCheck.capacity_N)}${
                        plan.anchorCheck.loopCappedByAnchor
                          ? ' (grimman takad av fästpunktens LC)'
                          : plan.anchorCheck.directCappedByAnchor
                            ? ' (diagonalsurrningen takad av fästpunktens LC)'
                            : ''
                      }`
                    : `✗ överskrider märkt ${daN(plan.anchorCheck.capacity_N)}`}
                .
              </div>
              {plan.forwardHeavy > 0 && (
                <div className="notice small">
                  Överfallssurrning är ineffektiv framåt (c 0,8, f<sub>s</sub> 1,25). {plan.forwardHeavy === 1 ? 'En rad kräver' : `${plan.forwardHeavy} rader kräver`} många
                  band – förstäng mot framstammen eller med spärrbalk i stället, eller surra med grimma.
                </div>
              )}
              {!locked && (
                <label className="check">
                  <input type="checkbox" checked={settings.lashOn} onChange={(e) => onSettings({ lashOn: e.target.checked })} /> Banden är monterade enligt planen
                </label>
              )}
            </>
          )}
          <div className="row">
            <button className="btn" onClick={onBrakeTest} disabled={busy}>
              <Icon name="brake" /> Provbromsa 0,8 g
            </button>
            <button className="btn" onClick={onCurveTest} disabled={busy}>
              <Icon name="curve" /> Provsväng 0,5 g
            </button>
            <label className="check">
              <input type="checkbox" checked={show3d} onChange={(e) => onShow3d(e.target.checked)} /> Visa i 3D <kbd>L</kbd>
            </label>
          </div>
        </>
      )}
      <div className="small muted">
        Förstängning räknas genom en kontaktkedja till väggen med högst 15 cm fritt utrymme sammanlagt (16 §). En spärrbalk förstänger bakåt; dess
        kapacitet ska tas från balkens märkning – appen har inga typvärden. Bakdörrarna räknas som avgränsning om de
        är konstruerade för det (16 §, allmänt råd). Väggarnas provkrav enligt EN 12642 ({WALL_SOURCE}); nyttolast P{' '}
        {payload ? kgs(payload) : 'okänd'}. Banden räknas med ekv. 10 och 16 ur EN 12195-1, med surrningspunkter antagna vid golvkanten. Typisk STF är{' '}
        {LASHING.typicalStf_daN[0]}–{LASHING.typicalStf_daN[1]} daN. Provbromsning och provsväng är illustrationer.
      </div>
    </div>
  );
}

/** Fordonsdynamik: tyngdpunkt, väglag, startförmåga, stoppsträcka, kurvgränser och axeltryck vid inbromsning. */
export function DynamicsPanel({
  analysis,
  rollover,
  braking,
  road,
  onRoad,
  traction,
  curves,
  stopping,
  cargoAy,
  cargoAx = null,
  slope,
  onSlope,
  curveBraking,
  combined,
  vehicleDyn,
  onDynAdj,
}: {
  analysis: Analysis;
  rollover: Rollover | null;
  braking: { decel: number; analysis: Analysis }[];
  road: RoadSurface;
  onRoad: (r: RoadSurface) => void;
  traction: TractionComparison | null;
  curves: CurveLimit[];
  stopping: StoppingDistance[];
  slope: number;
  onSlope: (v: number) => void;
  curveBraking: { speed: number; radius: number; r: { ay: number; ax: number; share: number } | null }[];
  combined: { decel: number; ay: number; wheels: WheelLoad[]; min: WheelLoad | null } | null;
  onDynAdj: (p: { rpm?: number | null; rollG?: number | null }) => void;
  vehicleDyn: {
    retard_kW: number | null;
    auxBrake: string | null;
    power_kW: number | null;
    curve: { rpm: number; kW: number }[] | null;
    rpm: number | null;
    rollEst: {
      lifted: boolean;
      range: { g: number; min: number; max: number };
      chosen: number;
      firstWheel: number | null;
      roll_deg: number | null;
      note: string;
    } | null;
    hold: { slopePct: number; r: AuxBrakeHold | null }[];
    thermal: { slopePct: number; speed_kmh: number; distance_km: number; r: DownhillThermal }[];
    uphill: { slopePct: number; r: UphillSpeed | null }[];
    rollRigid: number | null;
    rollWith: number | null;
    rollTorsion: TorsionalRollover;
    brake: { decel: number; axle: string } | null;
    roadMu: number;
    turning: EuTurningCheck | null;
    scrub: TurningScrub | null;
    energy: CruiseEnergyBudget | null;
    wear: RoadWearEsal;
    wearLifted: RoadWearEsal | null;
    handling: HandlingMetrics;
    handlingLifted: HandlingMetrics | null;
    slosh: SloshSummary;
    trailers: TrailerAnalytics[];
    crosswind: CrosswindSummary | null;
    tyres: {
      id: string;
      twin: boolean;
      lifted: boolean;
      deflection_mm: number;
      contactLength_mm: number;
      meanPressure_kPa: number;
    }[];
    splitMu: SplitMuSummary | null;
    blowout: BlowoutAnalysisSummary | null;
    hydroplaning: HydroplaningSummary;
    suspension: SuspensionSummary;
    brakeCompat: {
      spec: TrailerSpec;
      ebs: BrakeCompatibilityResult | null;
      delayed: BrakeCompatibilityResult | null;
    }[];
  };
  cargoAy: { ay: number; reason: 'slide' | 'tip'; id: string } | null;
  cargoAx?: { ax: number; reason: 'slide' | 'tip'; id: string } | null;
}) {
  const g = (a: number | null) => (a === null ? '–' : `${nf(a, 1)} m/s² (${nf(a / G, 2)} g)`);
  const pct = (x: number | null) => (x === null ? 'kan inte fastställas' : `${nf(x, 1)} %`);
  const lim = (l: 'grip' | 'wheelLift' | null) => (l === 'wheelLift' ? ' · en axel avlastas helt' : l === null ? ' · över 84 %' : '');
  const LIMIT_NAME = { skid: 'sladd', rollover: 'tippning', cargo: 'godset' } as const;
  return (
    <div className="phys">
      <div className="kpis">
        <div className="kpi">
          <div className="l">Tyngdpunktens höjd</div>
          <div className="v num">{rollover?.cogHeight != null ? `${nf(rollover.cogHeight, 2)} m` : '–'}</div>
        </div>
        <div className="kpi">
          <div className="l">Lastens tyngdpunkt</div>
          <div className="v num">{analysis.cargoCog ? `${nf(analysis.cargoCog.z / 1000, 2)} m` : '–'}</div>
        </div>
      </div>

      <h3>Väglag</h3>
      <div className="seg" role="radiogroup" aria-label="Väglag">
        {(Object.keys(ROAD) as RoadSurface[]).map((r) => (
          <button key={r} role="radio" aria-checked={road === r} className={`btn ${road === r ? 'sel' : ''}`} onClick={() => onRoad(r)}>
            {ROAD[r].label}
          </button>
        ))}
      </div>
      <div className="small muted">
        μ ≈ {nf(ROAD[road].mu)} – {ROAD_NOTE}
      </div>

      <h3>Start i uppförsbacke</h3>
      {traction ? (
        <table className="checks phys-table">
          <tbody>
            <tr>
              <td>{analysis.axles.some((x) => x.lifted) ? `Nu (${analysis.axles.filter((x) => x.lifted).map((x) => x.id).join(', ')} uppe)` : 'Alla axlar nere'}</td>
              <td className="r num">{pct(traction.normal.maxGradePct)}</td>
              <td className="r small muted">
                drivaxel {nf(traction.normal.driveShare * 100, 0)} %{traction.normal.maxGradePct !== null ? lim(traction.normal.limitedBy) : ''}
              </td>
            </tr>
            {traction.tagLifted && (
              <tr className={traction.tagLifted.legal === 'over' ? 'over' : ''}>
                <td>{traction.tagLifted.axle} upplyft (dragkraftshjälp)</td>
                <td className="r num">{pct(traction.tagLifted.maxGradePct)}</td>
                <td className="r small muted">
                  drivaxel {nf(traction.tagLifted.driveShare * 100, 0)} %{traction.tagLifted.maxGradePct !== null ? lim(traction.tagLifted.limitedBy) : ''}
                  {traction.tagLifted.legal === 'over' ? ' · överlast' : ''}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      ) : (
        <div className="small muted">–</div>
      )}
      <div className="small muted">
        Största lutning där drivhjulens grepp räcker för att starta, med lastöverföringen i backen ur fysikmotorn. Effekten antas räcka.
      </div>

      <h3>Stoppsträcka</h3>
      <div className="seg" role="radiogroup" aria-label="Lutning">
        {[
          [-8, '8 % uppför'],
          [0, 'Plan väg'],
          [6, '6 % nedför'],
          [10, '10 % nedför'],
        ].map(([v, l]) => (
          <button key={v} role="radio" aria-checked={slope === v} className={`btn ${slope === v ? 'sel' : ''}`} onClick={() => onSlope(v as number)}>
            {l}
          </button>
        ))}
      </div>
      <table className="checks phys-table">
        <thead>
          <tr>
            <td>Fart</td>
            <td className="r">Reaktion</td>
            <td className="r">Bromsning</td>
            <td className="r">Totalt</td>
          </tr>
        </thead>
        <tbody>
          {stopping.map((s) => (
            <tr key={s.speed_kmh} className={Number.isFinite(s.total_m) ? '' : 'over'}>
              <td className="num">{s.speed_kmh} km/h</td>
              <td className="r num">{int(s.reaction_m)} m</td>
              <td className="r num">{Number.isFinite(s.braking_m) ? `${int(s.braking_m)} m` : 'stannar inte'}</td>
              <td className="r num">
                <strong>{Number.isFinite(s.total_m) ? `${int(s.total_m)} m` : '∞'}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">
        Reaktionstid {nf(ROAD_DEFAULTS.reaction_s, 1)} s (uppskattad). Retardation g·(μ·cos θ ∓ sin θ) med ideala bromsar – verklig sträcka är
        längre. I nedförsbacke där sin θ ≥ μ·cos θ kan bilen inte stanna på greppet.
      </div>

      <h3>Fordonsdata</h3>
      {(vehicleDyn.curve || vehicleDyn.rollEst) && (
        <div className="dyn-adj">
          {vehicleDyn.curve && (
            <label className="field">
              <span>
                {vehicleDyn.auxBrake ?? 'Motorbroms'}: varvtal (uppskattat)
              </span>
              <select value={vehicleDyn.rpm ?? ''} onChange={(e) => onDynAdj({ rpm: Number(e.target.value) })} aria-label="Motorbromsens varvtal">
                {vehicleDyn.curve.map((p) => (
                  <option key={p.rpm} value={p.rpm}>
                    {p.rpm.toLocaleString('sv-SE')} varv – {p.kW} kW
                  </option>
                ))}
              </select>
            </label>
          )}
          {vehicleDyn.rollEst && (
            <label className="field">
              <span>
                Tippgräns att räkna med, stödaxel {vehicleDyn.rollEst.lifted ? 'lyft' : 'nere'}: <strong>{nf(vehicleDyn.rollEst.chosen, 2)} g</strong> (spann{' '}
                {nf(vehicleDyn.rollEst.range.min, 2)}–{nf(vehicleDyn.rollEst.range.max, 2)}, grundvärde {nf(vehicleDyn.rollEst.range.g, 2)})
              </span>
              <input
                type="range"
                min={vehicleDyn.rollEst.range.min}
                max={vehicleDyn.rollEst.range.max}
                step={0.01}
                value={vehicleDyn.rollEst.chosen}
                onChange={(e) => onDynAdj({ rollG: Number(e.target.value) })}
                aria-label="Tippgräns att räkna med"
              />
              <button className="btn ghost small" onClick={() => onDynAdj({ rollG: null })}>
                Grundvärde
              </button>
            </label>
          )}
        </div>
      )}
      {vehicleDyn.retard_kW === null ? (
        <div className="small">Motorbroms i nedförsbacke: kan inte fastställas (effekten saknas).</div>
      ) : (
        <>
          <table className="checks phys-table">
            <thead>
              <tr>
                <td>
                  {vehicleDyn.auxBrake ?? 'Motorbroms'} {vehicleDyn.retard_kW} kW håller
                </td>
                {vehicleDyn.hold.map((h) => (
                  <td key={h.slopePct} className="r">
                    {h.slopePct} %
                  </td>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="small muted">utan färdbroms</td>
                {vehicleDyn.hold.map((h) => (
                  <td
                    key={h.slopePct}
                    className={`r num ${h.r?.gripLimited ? 'over' : ''}`}
                    title={h.r?.gripLimited ? 'Drivaxelns grepp räcker inte i nedförsbacken' : undefined}
                  >
                    {h.r === null
                      ? '?'
                      : h.r.gripLimited
                        ? 'grepp'
                        : h.r.speed_kmh === Infinity || (h.r.speed_kmh ?? 0) > 90
                          ? '> 90'
                          : int(h.r.speed_kmh!)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
          {vehicleDyn.hold.some((h) => h.r?.gripLimited) && (
            <div className="small muted">
              <strong>grepp:</strong> hjälpbromsen verkar bara på drivaxeln (som avlastas framåt i nedförsbacke) och överstiger här väglagets drivgrepp.
            </div>
          )}
          {vehicleDyn.thermal.length > 0 && (
            <table className="checks phys-table">
              <thead>
                <tr>
                  <td>Bromsvärme (6 km)</td>
                  <td className="r">Behov</td>
                  <td className="r">Färdbroms</td>
                  <td className="r">Energi</td>
                </tr>
              </thead>
              <tbody>
                {vehicleDyn.thermal.map((th) => (
                  <tr key={`${th.slopePct}-${th.speed_kmh}`} className={(th.r.serviceBrake_kW ?? 0) > 50 ? 'over' : ''}>
                    <td className="num">
                      {th.slopePct} %, {th.speed_kmh} km/h
                    </td>
                    <td className="r num">{int(th.r.required_kW)} kW</td>
                    <td className="r num">
                      {th.r.serviceBrake_kW === null ? '?' : th.r.serviceBrake_kW < 1 ? '0 kW' : `${int(th.r.serviceBrake_kW)} kW`}
                    </td>
                    <td className="r num">
                      {th.r.serviceEnergy_MJ === null ? '?' : th.r.serviceEnergy_MJ < 0.05 ? '0 MJ' : `${nf(th.r.serviceEnergy_MJ, 1)} MJ`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {vehicleDyn.uphill.every((u) => u.r === null) ? (
        <div className="small">Jämviktsfart i uppförsbacke: kan inte fastställas (motoreffekt eller yttermått saknas).</div>
      ) : (
        <table className="checks phys-table">
          <thead>
            <tr>
              <td>Uppförsbacke ({vehicleDyn.power_kW ?? '–'} kW)</td>
              {vehicleDyn.uphill.map((u) => (
                <td key={u.slopePct} className="r">
                  {u.slopePct} %
                </td>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td className="small muted">jämviktsfart</td>
              {vehicleDyn.uphill.map((u) => (
                <td key={u.slopePct} className={`r num ${u.r && u.r.speed_kmh <= 0 ? 'over' : ''}`}>
                  {u.r === null ? (
                    '?'
                  ) : u.r.speed_kmh <= 0 ? (
                    u.r.limitedBy === 'wheelLift' ? 'lyft' : 'grepp'
                  ) : (
                    <>
                      {int(u.r.speed_kmh)}
                      <div className="small muted">
                        {u.r.limitedBy === 'limiter' ? 'spärr' : u.r.limitedBy === 'grip' ? 'grepp' : 'effekt'}
                      </div>
                    </>
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      )}
      <table className="checks phys-table">
        <tbody>
          {vehicleDyn.rollEst && (
            <tr className={vehicleDyn.rollEst.lifted ? 'over' : ''}>
              <td>Tippgräns, extern beräkning</td>
              <td className="r">
                {nf(vehicleDyn.rollEst.range.g, 2)} g ({nf(vehicleDyn.rollEst.range.min, 2)}–{nf(vehicleDyn.rollEst.range.max, 2)})
                {vehicleDyn.rollEst.firstWheel != null && <div className="small">första hjulet lyfter ≈ {nf(vehicleDyn.rollEst.firstWheel, 2)} g</div>}
                {vehicleDyn.rollEst.roll_deg != null && <div className="small">krängning {nf(vehicleDyn.rollEst.roll_deg, 1)}° i grundfallet</div>}
              </td>
            </tr>
          )}
          <tr>
            <td>Tippgräns med krängning</td>
            <td className="r num">{vehicleDyn.rollWith === null ? 'kan inte fastställas' : `${nf(vehicleDyn.rollWith / G, 2)} g (stel: ${nf((vehicleDyn.rollRigid ?? 0) / G, 2)} g)`}</td>
          </tr>
          <tr>
            <td>Bromsning utan ABS, μ {nf(vehicleDyn.roadMu)}</td>
            <td className="r num">
              {vehicleDyn.brake === null
                ? 'kan inte fastställas'
                : `${nf(Math.min(vehicleDyn.brake.decel, 99) / G, 2)} g innan ${vehicleDyn.brake.axle} låser`}
            </td>
          </tr>
        </tbody>
      </table>
      <div className="small muted">
        {vehicleDyn.rollEst && (
          <>
            {vehicleDyn.rollEst.note} Kurvgränserna räknar med den lägsta av den valda tippgränsen och appens stela gräns.{' '}
          </>
        )}
        Uppgifterna ändras under Fordon (Verktyg → Fordon) och är overifierade tills de stämts av mot registreringsbevis del 1 eller tillverkarens
        utrustningslista.
        Motorbromsen: P = m·g·(sin θ − C_rr·cos θ)·v utan luftmotstånd (en nedre gräns). Krängning: a_y/g = (T/2)/(h + (h − h_r)·R_φ). Bromsning: axel i
        låser när s_i·m·a &gt; μ·g·N_i(a).
      </div>

      <h3>Inbromsning i kurva (friktionscirkeln)</h3>
      <table className="checks phys-table">
        <thead>
          <tr>
            <td>Kurva</td>
            <td className="r">Sidoacc.</td>
            <td className="r">Kvar för broms</td>
          </tr>
        </thead>
        <tbody>
          {curveBraking.map((c) => (
            <tr key={`${c.speed}-${c.radius}`} className={c.r ? '' : 'over'}>
              <td className="num">
                {c.speed} km/h, R {c.radius} m
              </td>
              <td className="r num">{nf(((c.speed / 3.6) ** 2 / c.radius) / G, 2)} g</td>
              <td className="r num">{c.r ? `${nf(c.r.ax / G, 2)} g (${int(c.r.share * 100)} %)` : 'sladd'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">Däcken ger högst μ·g sammanlagt: kurvan tar a_y = v²/R och resten, √((μg)² − a_y²), finns kvar för inbromsning.</div>

      {combined && (
        <>
          <h3>Broms {nf(combined.decel / G, 2)} g i kurva {nf(combined.ay / G, 2)} g – hjullaster</h3>
          <table className="checks phys-table">
            <thead>
              <tr>
                <td>Axel</td>
                <td className="r">Vänster</td>
                <td className="r">Höger</td>
              </tr>
            </thead>
            <tbody>
              {[...new Set(combined.wheels.map((w) => w.axle))].map((ax) => (
                <tr key={ax}>
                  <td>{ax}</td>
                  {(['left', 'right'] as const).map((sd) => {
                    const w = combined.wheels.find((x) => x.axle === ax && x.side === sd)!;
                    return (
                      <td key={sd} className={`r num ${w.kg < 0 ? 'over' : ''}`}>
                        {w.kg < 0 ? 'lyfter' : kgs(w.kg)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="small muted">
            Högerkurva och inbromsning samtidigt (kvasistatiskt, stel kropp). Lättast belastat: {combined.min ? `${combined.min.axle} ${combined.min.side === 'left' ? 'vänster' : 'höger'}` : '–'}. Fallen påverkar
            varandra: sidolasten fördelas efter axlarnas vertikala last, som ändras vid inbromsning.
          </div>
        </>
      )}

      <h3>Högsta fart i kurva</h3>
      <table className="checks phys-table">
        <thead>
          <tr>
            <td>Radie</td>
            <td className="r">Sladd</td>
            <td className="r">Tippning</td>
            <td className="r">Godset</td>
            <td className="r">Gräns</td>
          </tr>
        </thead>
        <tbody>
          {curves.map((c) => (
            <tr key={c.radius} className={c.limitedBy === 'cargo' ? 'over' : ''}>
              <td className="num">{c.radius} m</td>
              <td className="r num">{int(c.skid_kmh)}</td>
              <td className="r num">{c.rollover_kmh === null ? '–' : int(c.rollover_kmh)}</td>
              <td className="r num">{c.cargo_kmh === null ? '–' : int(c.cargo_kmh)}</td>
              <td className="r num">
                <strong>{c.limit_kmh === null ? '?' : `${int(c.limit_kmh)} km/h`}</strong>
                {c.limitedBy && <div className="small muted">{LIMIT_NAME[c.limitedBy]}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">
        v = √(a·R). Tippning: stel kropp, en övre gräns.{' '}
        {cargoAy
          ? `Godset i sidled: osäkrat gods ${cargoAy.reason === 'slide' ? 'glider' : 'tippar'} vid ${nf(cargoAy.ay / G, 2)} g.`
          : 'Godset i sidled: allt är förstängt eller surrat.'}{' '}
        {cargoAx && `Framåt vid inbromsning: osäkrat gods ${cargoAx.reason === 'slide' ? 'glider' : 'tippar'} vid ${nf(cargoAx.ax / G, 2)} g. `}
        Skyltad hastighet gäller alltid.
      </div>

      <h3>Tippgräns i kurva (stel kropp)</h3>
      <table className="checks phys-table">
        <tbody>
          <tr>
            <td>Vänsterkurva</td>
            <td className="r num">{g(rollover?.leftTurn ?? null)}</td>
            <td className="r small muted">{rollover?.leftAxle ? `${rollover.leftAxle} lyfter först` : ''}</td>
          </tr>
          <tr>
            <td>Högerkurva</td>
            <td className="r num">{g(rollover?.rightTurn ?? null)}</td>
            <td className="r small muted">{rollover?.rightAxle ? `${rollover.rightAxle} lyfter först` : ''}</td>
          </tr>
          {vehicleDyn.rollTorsion.leftTurn !== null && vehicleDyn.rollTorsion.rightTurn !== null && (
            <tr>
              <td>Med ramvridning &amp; fjädring (uppsk.)</td>
              <td className="r num">
                {g(Math.min(vehicleDyn.rollTorsion.leftTurn, vehicleDyn.rollTorsion.rightTurn))}
              </td>
              <td className="r small muted">
                {vehicleDyn.rollTorsion.reductionPct !== null ? `−${nf(vehicleDyn.rollTorsion.reductionPct, 0)} % · ` : ''}
                ramvridn. {nf(vehicleDyn.rollTorsion.twistAtLift_deg ?? 0, 1)}°
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="small muted">
        Sidoacceleration då första hjulsidan avlastas helt, ur fysikmotorns hjullaster. Fjädring, däck och ramens vridning gör den verkliga tippgränsen{' '}
        <strong>lägre</strong> – raden <em>Med ramvridning &amp; fjädring</em> visar {FRAME_TORSION_MODEL.source.toLowerCase()}.
      </div>

      <h3>Tröghet, krängningspendel &amp; köregenskaper (4-DOF)</h3>
      {(() => {
        const h = vehicleDyn.handling;
        const hl = vehicleDyn.handlingLifted;
        const m = h.mass;
        const cargoIxxPct = m.ixx_kgm2 > 0 ? Math.round((m.cargoIxx_kgm2 / m.ixx_kgm2) * 100) : 0;
        const cargoIzzPct = m.izz_kgm2 > 0 ? Math.round((m.cargoIzz_kgm2 / m.izz_kgm2) * 100) : 0;
        const kappaNote =
          m.gyrationRatio < 0.95 ? 'koncentrerad mittlast' : m.gyrationRatio > 1.1 ? 'utspridd hantellast (trög gir)' : 'balanserad längdspridning';
        const steadyRollG =
          vehicleDyn.rollEst?.chosen ??
          (vehicleDyn.rollWith != null ? vehicleDyn.rollWith / G : vehicleDyn.rollRigid != null ? vehicleDyn.rollRigid / G : null);
        const mooseG = steadyRollG !== null ? steadyRollG / h.doubleLaneOvershoot : null;
        return (
          <>
            <table className="checks phys-table">
              <tbody>
                <tr>
                  <td>Girtröghet I_zz · polaritetskvot κ_z</td>
                  <td className="r num">
                    <strong>{Math.round(m.izz_kgm2 / 1000).toLocaleString('sv-SE')} t·m²</strong> · κ {nf(m.gyrationRatio, 2)}
                    <div className="small muted">
                      lasten står för {cargoIzzPct} % · {kappaNote}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td>Krängningströghet I_xx (kring krängaxeln)</td>
                  <td className="r num">
                    <strong>{nf(m.ixx_kgm2 / 1000, 1)} t·m²</strong>
                    <div className="small muted">lasten står för {cargoIxxPct} % (hävarm h_s {nf(m.rollArm_m, 2)} m)</div>
                  </td>
                </tr>
                <tr>
                  <td>Krängningspendel (egenfrekvens · dämpning)</td>
                  <td className="r num">
                    <strong>
                      {nf(h.rollFreq_Hz, 2)} Hz · ζ {nf(h.rollDampingRatio, 2)}
                    </strong>
                    <div className="small muted">
                      krängning {nf(h.rollGradient_degPerG, 1)} °/g · älgtest-översläng ×{nf(h.doubleLaneOvershoot, 2)}
                    </div>
                  </td>
                </tr>
                {mooseG !== null && (
                  <tr className={mooseG < 0.32 ? 'over' : ''}>
                    <td>Dynamisk undanmanövergräns (älgtest)</td>
                    <td className="r num">
                      <strong>≈ {nf(mooseG, 2)} g</strong>
                      <div className="small muted">stadig kurva {nf(steadyRollG!, 2)} g ÷ översläng {nf(h.doubleLaneOvershoot, 2)}</div>
                    </td>
                  </tr>
                )}
                <tr className={Math.abs(h.staticRoll_deg) > 0.6 ? 'over' : ''}>
                  <td>Statisk snedlutning (sidoförskjutning y_G)</td>
                  <td className="r num">
                    <strong>
                      {Math.abs(h.staticRoll_deg) < 0.05
                        ? '0,0° (centrerad)'
                        : `${nf(Math.abs(h.staticRoll_deg), 2)}° åt ${h.staticRoll_deg > 0 ? 'vänster' : 'höger'}`}
                    </strong>
                    <div className="small muted">y_G = {Math.round(m.cog.y * 1000).toLocaleString('sv-SE')} mm</div>
                  </td>
                </tr>
                <tr className={h.understeerGradient_degPerG < 0 ? 'over' : ''}>
                  <td>Styrbalans (understyrningsgradient K_us)</td>
                  <td className="r num">
                    <strong>
                      {h.understeerGradient_degPerG >= 0 ? '+' : '−'}
                      {nf(Math.abs(h.understeerGradient_degPerG), 2)} °/g
                    </strong>
                    <div className="small muted">{h.balanceLabel}</div>
                  </td>
                </tr>
                {hl && (
                  <tr className={hl.understeerGradient_degPerG < 0 ? 'over' : ''}>
                    <td>Med stödaxeln upplyft (jämförelse)</td>
                    <td className="r num">
                      K_us {hl.understeerGradient_degPerG >= 0 ? '+' : '−'}
                      {nf(Math.abs(hl.understeerGradient_degPerG), 2)} °/g · {nf(hl.rollGradient_degPerG, 1)} °/g
                      <div className="small muted">
                        {hl.balanceLabel} · f_φ {nf(hl.rollFreq_Hz, 2)} Hz
                      </div>
                    </td>
                  </tr>
                )}
                <tr className={(vehicleDyn.crosswind?.rollPenalty22_g ?? 0) >= 0.08 ? 'over' : ''}>
                  <td>
                    Sidvindskänslighet
                    {vehicleDyn.crosswind ? ` (80 km/h · ${nf(vehicleDyn.crosswind.sideArea_m2, 0)} m² skåp)` : ''}
                  </td>
                  <td className="r num">
                    {vehicleDyn.crosswind === null ? (
                      'kan inte fastställas (yttermått eller spårvidd saknas)'
                    ) : (
                      <>
                        <strong>
                          {nf(vehicleDyn.crosswind.force15_kN, 1)} / {nf(vehicleDyn.crosswind.force22_kN, 1)} kN
                        </strong>{' '}
                        <span className="small muted">(15 / 22 m/s)</span>
                        <div className="small muted">
                          minskar tippmarginal i läkurva med ≈ {nf(vehicleDyn.crosswind.rollPenalty22_g, 2)} g · gir{' '}
                          {vehicleDyn.crosswind.yawMomentPer15_kNm >= 0 ? '+' : '−'}
                          {nf(Math.abs(vehicleDyn.crosswind.yawMomentPer15_kNm), 1)} kNm
                        </div>
                      </>
                    )}
                  </td>
                </tr>
                {vehicleDyn.slosh.tankCount > 0 && (
                  <tr className="over">
                    <td>Vätskeskvalp &amp; fri-yta-effekt (IBC)</td>
                    <td className="r num">
                      <strong>
                        {int(vehicleDyn.slosh.totalSloshMassY_kg)} kg skvalpmassa · f_1{' '}
                        {nf(vehicleDyn.slosh.lowestFreqY_Hz ?? 0, 2)} Hz
                      </strong>
                      <div className="small muted">
                        {vehicleDyn.slosh.tankCount} delvis fylld{vehicleDyn.slosh.tankCount > 1 ? 'a' : ''} tank
                        {vehicleDyn.slosh.tankCount > 1 ? 'ar' : ''} ({int(vehicleDyn.slosh.totalLiquid_kg)} kg vätska) · virtuell TP-höjning +
                        {nf(vehicleDyn.slosh.virtualCogRise_m * 100, 1)} cm
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            {vehicleDyn.slosh.tankCount > 0 && (
              <div className="notice small">
                <strong>Skvalprisk ({SLOSH_MODEL.source}):</strong> En delvis fylld tank utan skvalpskott svänger i ~
                {nf(vehicleDyn.slosh.lowestFreqY_Hz ?? 0, 2)} Hz (nära karossens krängningsfrekvens {nf(h.rollFreq_Hz, 2)} Hz) och skickar en
                fördröjd väggkraft vid undanmanöver. Fyll över 98 % eller sänk farten rejält i älgtestet (P)!
              </div>
            )}
            <div className="small muted">
              {CHASSIS_MODEL.source}; {WIND_MODEL.source.toLowerCase()}. Samma 4-DOF-modell driver provkörningen (P) inklusive älgtest, slalom, backficka B2, Split-μ-isbroms, gupp, tryckluftsbroms, stormbyar, vätskeskvalp och tvåvägs lastförskjutning.
            </div>

            <h3>Däckfjädring, vattenplaning (6 mm) &amp; Split-μ (uppsk.)</h3>
            <table className="checks phys-table">
              <thead>
                <tr>
                  <td>Axel</td>
                  <td className="r">δ_z / L_c</td>
                  <td className="r">Kontakttryck</td>
                  <td className="r">Vattenplan. 12 / 2 mm</td>
                </tr>
              </thead>
              <tbody>
                {vehicleDyn.tyres.map((ty) => {
                  const hy = vehicleDyn.hydroplaning.axles.find((hRow) => hRow.id === ty.id);
                  const wornLow = hy?.criticalWorn_kmh != null && hy.criticalWorn_kmh < 85;
                  return (
                    <tr key={ty.id} className={wornLow ? 'over' : ''}>
                      <td>
                        {ty.id} <span className="small muted">({ty.twin ? 'tvilling' : 'enkel'})</span>
                      </td>
                      <td className="r num">
                        {ty.lifted ? 'lyft' : `${nf(ty.deflection_mm, 0)} / ${nf(ty.contactLength_mm, 0)} mm`}
                      </td>
                      <td className="r num">{ty.lifted ? '–' : `${int(ty.meanPressure_kPa)} kPa`}</td>
                      <td className="r num">
                        {ty.lifted
                          ? '–'
                          : hy?.criticalNew_kmh == null || hy?.criticalWorn_kmh == null
                            ? 'kan inte fastställas'
                            : `${int(hy.criticalNew_kmh)} / ${int(hy.criticalWorn_kmh)} km/h`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <table className="checks phys-table">
              <tbody>
                <tr>
                  <td>Split-μ nödbroms (μ 0,8 asfalt / 0,1 is)</td>
                  <td className="r num">
                    {vehicleDyn.splitMu === null ? (
                      'kan inte fastställas'
                    ) : (
                      <>
                        <strong>{nf(vehicleDyn.splitMu.brakingYawMoment_kNm, 1)} kNm</strong> girmoment
                        <div className="small muted">
                          kräver ≈ {nf(vehicleDyn.splitMu.countersteerRequired_deg, 1)}° motstyrning utan EBS GMA
                        </div>
                      </>
                    )}
                  </td>
                </tr>
                <tr>
                  <td>Start i backe på Split-μ (μ 0,8 / 0,1)</td>
                  <td className="r num">
                    {vehicleDyn.splitMu === null ? (
                      'kan inte fastställas'
                    ) : (
                      <>
                        Öppen <strong>{nf(vehicleDyn.splitMu.startGradeOpenDiff_pct, 1)} %</strong> · Diffspärr{' '}
                        <strong>{nf(vehicleDyn.splitMu.startGradeDiffLock_pct, 1)} %</strong>
                        <div className="small muted">
                          ASR bromsdiff ≈ {nf(vehicleDyn.splitMu.startGradeAsr_pct, 1)} % (tangent G låser diffspärren ≤ 30 km/h)
                        </div>
                      </>
                    )}
                  </td>
                </tr>
              </tbody>
            </table>
            <div className="small muted">
              Uppskattade radialdäcksstyvheter (980 / 1 720 kN/m; Gillespie / ETRTO) och {HYDROPLANING_MODEL.source}. Lätt belastade axlar eller slitna 2 mm däck vattenplanar långt tidigare – testa 6 mm vattenbassängen i provkörningen (P)!
            </div>

            <h3>Däckpunktering – enkelhjul fram vs. dubbelmontage bak</h3>
            {vehicleDyn.blowout === null ? (
              <div className="small muted">Kan inte fastställas (spårvidd eller axellast saknas i fordonsprofilen).</div>
            ) : (
              <>
                <div className="table-scroll">
                <table className="checks phys-table">
                  <thead>
                    <tr>
                      <td>Punkterat hjul</td>
                      <td className="r">Sidodrag ΔF_x</td>
                      <td className="r">Girmoment M_z</td>
                      <td className="r">Motstyrn. / Sänkn.</td>
                    </tr>
                  </thead>
                  <tbody>
                    {[vehicleDyn.blowout.front, vehicleDyn.blowout.drive].map((row) => (
                      <tr key={row.label} className={!row.twin && row.yawMoment_kNm >= 8 ? 'over' : ''}>
                        <td>
                          {row.label}
                          <div className="small muted">hjulsida {int(row.wheelLoad_kg)} kg</div>
                        </td>
                        <td className="r num">
                          <strong>{nf(row.dragForce_kN, 1)} kN</strong>
                        </td>
                        <td className="r num">
                          <strong>{nf(row.yawMoment_kNm, 1)} kNm</strong>
                        </td>
                        <td className="r num">
                          ≈ {nf(row.countersteer_deg, 1)}° · −{Math.round(row.wheelDrop_mm)} mm
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                <div className="small muted">
                  {BLOWOUT_MODEL.source}. Enkelhjul fram ger kraftigt sidodrag mot diket (undvik panikbromsning som ökar framaxellasten!) – testa <em>Punkteringsprov 70 km/h</em> eller <em>Däck: Punka</em> live i provkörningen (P)!
                </div>
              </>
            )}

            <h3>Vertikal fjädring &amp; ISO 8608 dynamiskt vägslitage (80 km/h)</h3>
            <div className="table-scroll">
            <table className="checks phys-table">
              <thead>
                <tr>
                  <td>Axel</td>
                  <td className="r">f_s / f_u</td>
                  <td className="r">DLC väg B / C</td>
                  <td className="r">Vägslitage B / C</td>
                </tr>
              </thead>
              <tbody>
                {vehicleDyn.suspension.axles.map((ax) => (
                  <tr key={ax.id} className={!ax.lifted && ax.wearFactorC >= 1.25 ? 'over' : ''}>
                    <td>
                      {ax.id}{' '}
                      <span className="small muted">({ax.role === 'front' ? 'parabelblad' : 'luftfjäder'})</span>
                    </td>
                    <td className="r num">
                      {ax.lifted ? 'lyft' : `${nf(ax.bodyFreq_Hz, 2)} / ${nf(ax.wheelHopFreq_Hz, 1)} Hz`}
                    </td>
                    <td className="r num">
                      {ax.lifted ? '–' : `${nf(ax.dlcB, 2)} / ${nf(ax.dlcC, 2)}`}
                    </td>
                    <td className="r num">
                      {ax.lifted ? '–' : `×${nf(ax.wearFactorB, 2)} / ×${nf(ax.wearFactorC, 2)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <div className="small muted">
              {SUSPENSION_MODEL.source}. Eisenmann / OECD DIVINE dynamisk slitageförstärkning D_dyn = 1 + 6·DLC² + 3·DLC⁴ (viktat snitt klass B ×{nf(vehicleDyn.suspension.meanWearFactorB, 2)}, tjälskadad klass C ×{nf(vehicleDyn.suspension.meanWearFactorC, 2)}). Byt mellan Väg A / B / C live i provkörningen (P)!
            </div>

            {vehicleDyn.trailers.length > 0 && (
              <>
                <h3>Ledat ekipage – typsläp (inskärning, RWA &amp; bromssynk R13)</h3>
                <table className="checks phys-table">
                  <thead>
                    <tr>
                      <td>Typsläp</td>
                      <td className="r">Tågvikt</td>
                      <td className="r">Inskärn. R16</td>
                      <td className="r">RWA 60 / 80</td>
                    </tr>
                  </thead>
                  <tbody>
                    {vehicleDyn.trailers.map((tr) => (
                      <tr key={tr.spec.id} className={tr.rwa80 >= 1.5 ? 'over' : ''}>
                        <td>
                          {tr.spec.short}
                          <div className="small muted">f_φ {nf(tr.rollFreq_Hz, 2)} Hz · R25 {nf(tr.offTrackingR25_m * 100, 0)} cm</div>
                        </td>
                        <td className="r num">{nf(tr.combinationMass_kg / 1000, 1)} t</td>
                        <td className="r num">{nf(tr.offTrackingR16_m * 100, 0)} cm</td>
                        <td className="r num">
                          <strong>
                            ×{nf(tr.rwa60, 2)} / ×{nf(tr.rwa80, 2)}
                          </strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {vehicleDyn.brakeCompat.length > 0 && (
                  <table className="checks phys-table">
                    <thead>
                      <tr>
                        <td>Bromssynk (p_m 4,5 bar)</td>
                        <td className="r">EBS (sträck)</td>
                        <td className="r">Fördröjd ventil</td>
                      </tr>
                    </thead>
                    <tbody>
                      {vehicleDyn.brakeCompat.map((bc) => (
                        <tr key={bc.spec.id} className={bc.delayed?.status === 'push' ? 'over' : ''}>
                          <td>{bc.spec.short}</td>
                          <td className="r num">
                            {bc.ebs
                              ? `${bc.ebs.drawbarTension_kN >= 0 ? '+' : '−'}${nf(Math.abs(bc.ebs.drawbarTension_kN), 1)} kN`
                              : 'kan inte fastställas'}
                          </td>
                          <td className="r num">
                            {bc.delayed
                              ? `${bc.delayed.drawbarTension_kN >= 0 ? '+' : '−'}${nf(Math.abs(bc.delayed.drawbarTension_kN), 1)} kN${bc.delayed.status === 'push' ? ' (skjuter)' : ''}`
                              : 'kan inte fastställas'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div className="small muted">
                  {TRAILER_MODEL.source}. {TRAILER_PNEUMATIC_MODEL.source}. Prova både <em>Släp EBS</em> och <em>Släp fördröjd</em> i provkörningen (P)!
                </div>
              </>
            )}
          </>
        );
      })()}
      <h3>Axeltryck vid inbromsning</h3>
      <table className="checks phys-table">
        <thead>
          <tr>
            <td>Retardation</td>
            {analysis.axles
              .filter((a) => !a.lifted)
              .map((a) => (
                <td key={a.id} className="r">
                  {a.id}
                </td>
              ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Stillastående</td>
            {analysis.axles
              .filter((a) => !a.lifted)
              .map((a) => (
                <td key={a.id} className="r num">
                  {kgs(a.load)}
                </td>
              ))}
          </tr>
          {braking.map((b) => (
            <tr key={b.decel}>
              <td className="num">
                {nf(b.decel, 1)} m/s² ({nf(b.decel / G, 1)} g)
              </td>
              {b.analysis.axles
                .filter((a) => !a.lifted)
                .map((a) => {
                  const d = a.load - (analysis.axles.find((x) => x.id === a.id)?.load ?? 0);
                  return (
                    <td key={a.id} className="r num">
                      {kgs(a.load)}
                      <div className="small muted">{`${d >= 0 ? '+' : '−'}${Math.abs(Math.round(d)).toLocaleString('sv-SE')}`}</div>
                    </td>
                  );
                })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted">Lastöverföring framåt (kvasistatiskt). Lagens axeltrycksgränser gäller stillastående last.</div>

      <h3>Vändcirkel, svepbredd och boggiskrubb</h3>
      {vehicleDyn.turning === null ? (
        <div className="small">Vändcirkel och svepbredd: kan inte fastställas (yttermått eller styrbarhet saknas).</div>
      ) : (
        <>
          <table className="checks phys-table">
            <tbody>
              <tr className={vehicleDyn.turning.passesCorridor ? '' : 'over'}>
                <td>EU-vändcirkel (yttre {nf(EU_TURNING_CIRCLE.outerRadius_m, 2)} m)</td>
                <td className="r num">
                  inre {nf(vehicleDyn.turning.innerRadius_m, 2)} m{' '}
                  <span className="small muted">(krav ≥ {nf(EU_TURNING_CIRCLE.minInnerRadius_m, 2)} m)</span>
                </td>
              </tr>
              <tr>
                <td>Korridorbredd / bakutsväng</td>
                <td className="r num">
                  {nf(vehicleDyn.turning.sweptWidth_m, 2)} m · utsväng {nf(vehicleDyn.turning.tailSwing_m * 100, 0)} cm
                </td>
              </tr>
              <tr>
                <td>Styrutslag fram (mitt / inre hjul)</td>
                <td className="r num">
                  {nf((vehicleDyn.turning.centerSteerRad * 180) / Math.PI, 1)}° /{' '}
                  {vehicleDyn.turning.innerWheelRad === null ? 'okänd' : `${nf((vehicleDyn.turning.innerWheelRad * 180) / Math.PI, 1)}°`}
                </td>
              </tr>
              <tr>
                <td>Boggiskrubb i tvär sväng (μ {nf(vehicleDyn.roadMu)})</td>
                <td className={`r num ${vehicleDyn.scrub && vehicleDyn.scrub.steerUsageRatio >= 0.8 ? 'over' : ''}`}>
                  {vehicleDyn.scrub === null
                    ? 'kan inte fastställas'
                    : vehicleDyn.scrub.unsteeredRearCount <= 1
                      ? '0 kNm (gemensamt vridcentrum)'
                      : `${nf(vehicleDyn.scrub.scrubMoment_Nm / 1000, 1)} kNm (${int(vehicleDyn.scrub.steerUsageRatio * 100)} % av styraxelgreppet)`}
                </td>
              </tr>
            </tbody>
          </table>
          <div className="small muted">
            Kinematisk geometri ur registrets axelavstånd, längd, bredd och bakre överhäng ({EU_TURNING_CIRCLE.source}). Medstyrande stödaxel eliminerar
            boggiskrubb kring drivaxeln.
          </div>
        </>
      )}

      <h3>Transportenergi på hjulen (80 km/h) &amp; vägslitage</h3>
      {vehicleDyn.energy === null ? (
        <div className="small">Transportenergi: kan inte fastställas (yttermått saknas för luftmotstånd).</div>
      ) : (
        <table className="checks phys-table">
          <tbody>
            <tr>
              <td>Rullmotstånd / luftmotstånd (plan väg)</td>
              <td className="r num">
                {nf(vehicleDyn.energy.rollingForce_N / 1000, 2)} / {nf(vehicleDyn.energy.aeroForce_N / 1000, 2)} kN
                {vehicleDyn.energy.aeroShare !== null && <span className="small muted"> ({int(vehicleDyn.energy.aeroShare * 100)} % luft)</span>}
              </td>
            </tr>
            <tr>
              <td>Effekt på hjulen / motorn (80 km/h)</td>
              <td className="r num">
                {int(vehicleDyn.energy.wheelPower_kW)} / {int(vehicleDyn.energy.enginePower_kW)} kW
                {vehicleDyn.energy.engineLoadShare !== null && <span className="small muted"> ({int(vehicleDyn.energy.engineLoadShare * 100)} %)</span>}
              </td>
            </tr>
            <tr>
              <td>Mekaniskt arbete per mil (10 km)</td>
              <td className="r num">
                {nf(vehicleDyn.energy.wheelEnergy_MJPer10km, 1)} MJ ({nf(vehicleDyn.energy.wheelEnergy_kWhPer10km, 2)} kWh)
              </td>
            </tr>
            <tr>
              <td>Relativt vägslitage Σ(N/10 t)⁴</td>
              <td className="r num">
                {nf(vehicleDyn.wear.totalEsal, 2)} ESAL
                {vehicleDyn.wearLifted && (
                  <span className="small muted"> (med stödaxel lyft: {nf(vehicleDyn.wearLifted.totalEsal, 2)})</span>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      )}
      <div className="small muted">
        Uppskattade C_rr {nf(0.007, 3)}, C_d {nf(ROAD_DEFAULTS.cd, 1)} och η {nf(0.9, 1)}; ingen motorspecifik bränsleförbrukning antas. Vägslitaget
        följer AASHO:s fjärdepotensregel (illustrativ, ingår inte i laglighetsbedömningen).
      </div>
    </div>
  );
}

const TRAILER_PRESETS: Record<string, { label: string; kind: TrailerKind; frontGroupKind: AxleGroupKind; positions: number[] }> = {
  'full-3': { label: '3-axlig släpvagn (enkel + boggi)', kind: 'full_trailer', frontGroupKind: 'single', positions: [0, 5.4, 6.75] },
  'full-4': { label: '4-axlig släpvagn (boggi + boggi)', kind: 'full_trailer', frontGroupKind: 'bogie', positions: [0, 1.35, 6.75, 8.1] },
  'full-5': { label: '5-axlig släpvagn (boggi + trippel)', kind: 'full_trailer', frontGroupKind: 'bogie', positions: [0, 1.35, 6.75, 8.1, 9.45] },
  'cart-2': { label: '2-axlig släpkärra (boggi)', kind: 'center_axle_trailer', frontGroupKind: 'bogie', positions: [0, 1.35] },
  'cart-3': { label: '3-axlig släpkärra (trippel)', kind: 'center_axle_trailer', frontGroupKind: 'triple', positions: [0, 1.35, 2.7] },
};

/** Fordonståg & koppling (TrF 4 kap. 13 § och UNECE R55 D/Dc/V). Stöder både live-ekipage (Kajport B) och fri kalkyl. */
export function CombinationPanel({
  vehicle,
  analysis,
  items,
  roadClass,
  lifted,
  ekipage = null,
  hctAnalysis = null,
}: {
  vehicle: VehicleProfile;
  analysis: Analysis;
  items: CargoItem[];
  roadClass: RoadClass;
  lifted: string[];
  ekipage?: EkipageAnalysis | null;
  hctAnalysis?: HctCombinationAnalysis | null;
}) {
  const [enabled, setEnabled] = useState(false);
  const [presetKey, setPresetKey] = useState('full-4');
  const [grossKg, setGrossKg] = useState(32000);
  const [spacingM, setSpacingM] = useState(4.2);
  const [vertKg, setVertKg] = useState(500);
  const [bodyLenM, setBodyLenM] = useState(7.4);
  const [drawbarLenM, setDrawbarLenM] = useState(5.6);
  const [couplingPosStr, setCouplingPosStr] = useState('');

  const preset = TRAILER_PRESETS[presetKey] ?? TRAILER_PRESETS['full-4']!;
  const isCart = preset.kind === 'center_axle_trailer';
  const customCouplingM = couplingPosStr.trim() === '' ? null : Number(couplingPosStr);
  // Om ett centralaxelsläp redan är kopplat vid Kajport B innehåller `analysis` redan dess stödlast S – utgå från ren solobil i vad-händer-om-kalkylatorn så stödlast aldrig dubbelräknas!
  const soloTruckAnalysis =
    enabled && ekipage && Math.abs(ekipage.couplingLoad_kg) > 0.5
      ? analyze(vehicle, items, { roadClass, lifted, samples: 0 })
      : analysis;
  const couplingTransfer =
    enabled && isCart && vertKg > 0
      ? analyzeWithCouplingLoad(vehicle, items, { roadClass, lifted }, vertKg, customCouplingM)
      : null;

  const effectiveAnalysis = couplingTransfer ? couplingTransfer.coupled : soloTruckAnalysis;
  const truckLoads = Object.fromEntries(effectiveAnalysis.axles.map((a) => [a.id, a.load]));
  const res = enabled
    ? evaluateCombination({
        vehicle,
        roadClass,
        lifted,
        truckAxleLoads_kg: truckLoads,
        truckGross_kg: soloTruckAnalysis.gross.nominal,
        trailer: {
          kind: preset.kind,
          gross_kg: Math.max(0, grossKg),
          couplingAxleSpacing_m: Math.max(0.5, spacingM),
          axlePositions_m: preset.positions,
          frontGroupKind: preset.frontGroupKind,
          verticalLoad_kg: isCart ? Math.max(0, vertKg) : null,
          bodyLength_m: isCart ? Math.max(0, bodyLenM) : null,
          drawbarLength_m: isCart ? Math.max(0, drawbarLenM) : null,
        },
      })
    : null;

  const fmtVal = (v: number, unit: 'kg' | 'kN' | 'm') =>
    unit === 'kg' ? kgs(v) : unit === 'kN' ? `${nf(v, 1)} kN` : `${nf(v, 2)} m`;
  const badge = (s: 'ok' | 'near' | 'over' | 'indeterminate') =>
    s === 'ok' ? '✔' : s === 'near' ? '!' : s === 'over' ? '✖' : '?';

  return (
    <div className="phys" style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
      <h3>Fordonståg, vändskiva &amp; HCT (4 kap. 13, 17–17 f §§ · TSFS 2025:17)</h3>
      {hctAnalysis && (
        <div className="notice info small" style={{ marginBottom: 8 }}>
          <strong>
            Aktivt vändskive-/HCT-ekipage ({HCT_PRESETS[hctAnalysis.presetId].label} ·{' '}
            {!hctAnalysis.hasCustomSemis
              ? 'antagna typfordon'
              : hctAnalysis.allUnitsCustom
                ? `egen påhängsvagn: ${Object.values(hctAnalysis.customSemiRegs).filter(Boolean).join(' + ')}`
                : 'egen påhängsvagn + antagna typenheter'}
            ):
          </strong>{' '}
          Totallängd <strong>{nf(hctAnalysis.totalLength_m, 2)} m</strong> · Lastlängd {nf(hctAnalysis.cargoLength_m, 2)} m · Samlad tågvikt{' '}
          <strong>{kgs(hctAnalysis.multiCombination.trainGross_kg)}</strong> · Vändskivelast U ={' '}
          <strong>{kgs(hctAnalysis.cascade.tractorCouplingLoad_kg)}</strong>
          {hctAnalysis.multiCombination.requiredFifthWheelD_kN != null && (
            <> · D-krav (R55): <strong>{nf(hctAnalysis.multiCombination.requiredFifthWheelD_kN, 1)} kN</strong></>
          )}
          {' '}· Dragbilens vändcirkel (TrF 4 kap. 17 § 10):{' '}
          <strong>inre R = {nf(hctAnalysis.sweptPath.motorVehicleInnerRadius_m, 2)} m</strong> (
          {hctAnalysis.sweptPath.motorVehiclePassesTrf17_10 ? '✔ ≥ 5,3 m' : '✖ < 5,3 m'}) · Tågets svepbredd (informativt, 12,5 m):{' '}
          <strong>{nf(hctAnalysis.sweptPath.sweptWidth_m, 2)} m</strong> (inre R = {nf(hctAnalysis.sweptPath.innerRadius_m, 2)} m).
          <table className="checks phys-table" style={{ marginTop: 6 }}>
            <thead>
              <tr>
                <td>Enhet (kingpin-kaskad)</td>
                <td className="r">Egen vikt</td>
                <td className="r">Framåt (U)</td>
                <td className="r">Axelgrupp</td>
              </tr>
            </thead>
            <tbody>
              {hctAnalysis.cascade.units.map((u) => (
                <tr key={u.unitId}>
                  <td>{u.label}</td>
                  <td className="r num">{kgs(u.ownGross_kg)}</td>
                  <td className="r num">{kgs(u.transferredForward_kg)}</td>
                  <td className="r num">{kgs(u.axleGroupLoad_kg)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="checks phys-table" style={{ marginTop: 6 }}>
            <thead>
              <tr>
                <td>HCT- &amp; fordonskontroll</td>
                <td className="r">Värde</td>
                <td className="r">Gräns</td>
                <td className="r">Status</td>
              </tr>
            </thead>
            <tbody>
              {hctAnalysis.multiCombination.checks.map((c) => (
                <tr key={c.id} className={c.status === 'over' ? 'over' : ''} title={c.source}>
                  <td>{c.label}</td>
                  <td className="r num">{fmtVal(c.value, c.unit)}</td>
                  <td className="r num">{c.limit === null ? 'okänd' : fmtVal(c.limit, c.unit)}</td>
                  <td className="r num">{badge(c.status)}</td>
                </tr>
              ))}
              {hctAnalysis.hct.checks.map((c) => (
                <tr key={c.id} className={c.status === 'over' ? 'over' : ''} title={`${c.message} (${c.source})`}>
                  <td>
                    {c.label}
                    {c.message && <div className="small muted">{c.message}</div>}
                  </td>
                  <td className="r num">
                    {c.value === null
                      ? 'okänd'
                      : c.unit === 'm'
                        ? `${nf(c.value, 2)} m`
                        : c.unit === 'kg'
                          ? kgs(c.value)
                          : `${Math.round(c.value)} ${c.unit}`}
                  </td>
                  <td className="r num">
                    {c.limit === null
                      ? 'okänd'
                      : c.unit === 'm'
                        ? `${nf(c.limit, 2)} m`
                        : c.unit === 'kg'
                          ? kgs(c.limit)
                          : `${Math.round(c.limit)} ${c.unit}`}
                  </td>
                  <td className="r num">{badge(c.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {hctAnalysis.trainFee.total > 0 && (
            <div style={{ marginTop: 6 }}>
              Överlastavgift fordonståg (lag 1972:435 4 §): <strong>{hctAnalysis.trainFee.total.toLocaleString('sv-SE')} kr</strong>.
            </div>
          )}
        </div>
      )}
      {ekipage && (
        <div className="notice info small" style={{ marginBottom: 8 }}>
          <strong>
            {ekipage.isCustomTrailer
              ? `Aktivt ekipage (Kajport B · egen släpprofil ${ekipage.trailerProfile.registration}):`
              : 'Aktivt ekipage (Kajport B · antaget typsläp, ej registrerat fordon):'}
          </strong>{' '}
          {ekipage.trailerProfile.make} {ekipage.trailerProfile.model} · Släpbrutto {kgs(ekipage.trailerAnalysis.gross.nominal)} · Stödlast S ={' '}
          {kgs(ekipage.couplingLoad_kg)} · Samlad tågvikt <strong>{kgs(ekipage.combination.trainGross_kg)}</strong> ·{' '}
          {nf(ekipage.totalLdm.floorLdm, 2)} / {nf(ekipage.totalLdm.deckLdm, 2)} LDM.
          <table className="checks phys-table" style={{ marginTop: 6 }}>
            <thead>
              <tr>
                <td>Fordonstågskontroll</td>
                <td className="r">Värde</td>
                <td className="r">Gräns</td>
                <td className="r">Status</td>
              </tr>
            </thead>
            <tbody>
              {ekipage.combination.checks.map((c) => (
                <tr key={c.id} className={c.status === 'over' ? 'over' : ''}>
                  <td>{c.label}</td>
                  <td className="r num">{fmtVal(c.value, c.unit)}</td>
                  <td className="r num">{c.limit === null ? 'okänd' : fmtVal(c.limit, c.unit)}</td>
                  <td className="r num">{badge(c.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {ekipage.trainFee.total > 0 && (
            <div style={{ marginTop: 6 }}>
              Överlastavgift fordonståg (lag 1972:435 4 §): <strong>{ekipage.trainFee.total.toLocaleString('sv-SE')} kr</strong> (
              {ekipage.trainFee.basis === 'train' ? 'tågberäkning' : 'summa per fordon'}).
            </div>
          )}
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Pröva tillkopplat släp (egna inmatade uppgifter)
      </label>
      {!enabled ? (
        <div className="small muted">
          Inget släp valt. Släpets vikt och axelavstånd saknas för {vehicle.registration} – bocka i rutan för att pröva ett valfritt släp mot TrF 4 kap. 13 § och kopplingens D/Dc-värde.
        </div>
      ) : (
        <>
          <div className="phys-grid">
            <label className="field">
              <span>Släptyp (exempelgeometri)</span>
              <select value={presetKey} onChange={(e) => setPresetKey(e.target.value)} aria-label="Släptyp">
                {Object.entries(TRAILER_PRESETS).map(([k, p]) => (
                  <option key={k} value={k}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Släpets bruttovikt (kg)</span>
              <input type="number" min={0} step={500} value={grossKg} onChange={(e) => setGrossKg(Number(e.target.value) || 0)} aria-label="Släpets bruttovikt" />
            </label>
            <label className="field">
              <span>Kopplingsavstånd sista–första axel (m)</span>
              <input type="number" min={1} max={10} step={0.1} value={spacingM} onChange={(e) => setSpacingM(Number(e.target.value) || 1)} aria-label="Kopplingsavstånd" />
            </label>
            {isCart && (
              <>
                <label className="field">
                  <span>Vertikal stödlast S (kg)</span>
                  <input type="number" min={0} step={50} value={vertKg} onChange={(e) => setVertKg(Number(e.target.value) || 0)} aria-label="Stödlast S" />
                </label>
                <label className="field">
                  <span>Kärrans skåplängd X (m, R55 V)</span>
                  <input type="number" min={1} max={15} step={0.1} value={bodyLenM} onChange={(e) => setBodyLenM(Number(e.target.value) || 0)} aria-label="Kärrans skåplängd X" />
                </label>
                <label className="field">
                  <span>Dragstångslängd L (m, R55 V)</span>
                  <input type="number" min={1} max={15} step={0.1} value={drawbarLenM} onChange={(e) => setDrawbarLenM(Number(e.target.value) || 0)} aria-label="Dragstångslängd L" />
                </label>
                <label className="field">
                  <span>Dragkrok bakom A1 (m, för axellast)</span>
                  <input
                    type="number"
                    min={1}
                    max={15}
                    step={0.05}
                    placeholder={vehicle.coupling?.position_mm != null ? nf(vehicle.coupling.position_mm / 1000, 2) : 'okänd i profilen'}
                    value={couplingPosStr}
                    onChange={(e) => setCouplingPosStr(e.target.value)}
                    aria-label="Dragkrokens läge bakom A1"
                  />
                </label>
              </>
            )}
          </div>
          {isCart && vertKg > 0 && (
            couplingTransfer ? (
              <div className={`notice small ${couplingTransfer.coupled.evaluation?.legal === 'over' || couplingTransfer.coupled.evaluation?.technical === 'over' || couplingTransfer.steerShare < 0.2 ? 'err' : 'info'}`}>
                <strong>Stödlast S ({kgs(vertKg)} vid {nf(couplingTransfer.couplingX_m, 2)} m):</strong>{' '}
                {couplingTransfer.coupled.axles
                  .filter((a) => !a.lifted)
                  .map((a) => {
                    const d = couplingTransfer.deltaAxles_kg[a.id] ?? 0;
                    return `${a.id} ${kgs(a.load)} (${d >= 0 ? '+' : '−'}${kgs(Math.abs(d))})`;
                  })
                  .join(', ')}{' '}
                · styraxelandel {nf(couplingTransfer.steerShare * 100, 1)} %.
              </div>
            ) : (
              <div className="notice small">
                <strong>Stödlastens hävstångseffekt:</strong> kan inte fastställas eftersom dragkrokens läge saknas i profilen – ange avstånd bakom A1 ovan för att räkna om dragbilens axeltryck.
              </div>
            )
          )}
          {res && (
            <>
              <div className="small">
                Tågvikt <strong>{kgs(res.trainGross_kg)}</strong> · axelavstånd <strong>{nf(res.totalWheelbase_m, 2)} m</strong> · krav{' '}
                <strong>
                  {res.couplingMetric} = {nf(res.requiredCoupling_kN, 1)} kN
                </strong>
              </div>
              <div className="table-scroll">
              <table className="checks phys-table">
                <thead>
                  <tr>
                    <td>Kontroll</td>
                    <td className="r">Värde</td>
                    <td className="r">Gräns</td>
                    <td className="r">Status</td>
                  </tr>
                </thead>
                <tbody>
                  {res.checks.map((c) => (
                    <tr key={c.id} className={c.status === 'over' ? 'over' : ''} title={`${c.message} (${c.source})`}>
                      <td>
                        {c.label}
                        {c.message && <div className="small muted">{c.message}</div>}
                      </td>
                      <td className="r num">{fmtVal(c.value, c.unit)}</td>
                      <td className="r num">{c.limit === null ? 'okänd' : fmtVal(c.limit, c.unit)}</td>
                      <td className="r num">{badge(c.status)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              {(() => {
                const trainGrossCheck = res.checks.find((c) => c.id === 'comb.legal.gross');
                const trainTechCheck = res.checks.find((c) => c.id === 'comb.tech.train');
                const trainLim =
                  trainGrossCheck?.limit != null && trainTechCheck?.limit != null
                    ? Math.min(trainGrossCheck.limit, trainTechCheck.limit)
                    : (trainGrossCheck?.limit ?? trainTechCheck?.limit ?? null);
                const trainOverKg = trainLim != null ? Math.max(0, res.trainGross_kg - trainLim) : 0;
                const truckGrossChecks = effectiveAnalysis.evaluation?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross') && c.limit !== null) ?? [];
                const truckLim = truckGrossChecks.length ? Math.min(...truckGrossChecks.map((c) => c.limit!)) : null;
                const truckOverKg = truckLim != null ? Math.max(0, effectiveAnalysis.gross.nominal - truckLim) : 0;
                const trLegalCheck = res.checks.find((c) => c.id === 'comb.legal.trailerGross');
                const trTechCheck = res.checks.find((c) => c.id === 'comb.tech.trailer');
                const trLim =
                  trLegalCheck?.limit != null && trTechCheck?.limit != null
                    ? Math.min(trLegalCheck.limit, trTechCheck.limit)
                    : (trLegalCheck?.limit ?? trTechCheck?.limit ?? null);
                const trailerOverKg = trLim != null ? Math.max(0, Math.max(0, grossKg) - trLim) : 0;
                if (trainOverKg <= 0 && truckOverKg <= 0 && trailerOverKg <= 0) return null;
                const trAxles = preset.positions.length;
                const fee4 = trainOverloadFee({
                  trainOverKg,
                  totalTrainAxles: vehicle.axles.length + trAxles,
                  truckOverKg,
                  truckAxles: vehicle.axles.length,
                  trailerOverKg,
                  trailerAxles: trAxles,
                });
                return (
                  <div className="weigh-fee">
                    <div className="fee-total">
                      Överlastavgift fordonståg (4 §):{' '}
                      <strong>{fee4.total.toLocaleString('sv-SE')} kr</strong>
                    </div>
                    <div className="small muted">
                      {fee4.total === 0
                        ? 'Överlasten ligger inom lagens avdrag (500 kg per axel i bruttoviktsberäkningen), men fortsatt färd är ändå otillåten.'
                        : fee4.basis === 'train'
                          ? `Tågberäkning (${vehicle.axles.length + trAxles} axlar, +${kgs(trainOverKg)}): ${fee4.trainBased.toLocaleString('sv-SE')} kr (summa per fordon: ${fee4.perVehicleSum.toLocaleString('sv-SE')} kr).`
                          : `Summa per fordon högre (4 § 2 st.): dragbil ${fee4.truckFee.toLocaleString('sv-SE')} kr + släp ${fee4.trailerFee.toLocaleString('sv-SE')} kr = ${fee4.perVehicleSum.toLocaleString('sv-SE')} kr (tågberäkning: ${fee4.trainBased.toLocaleString('sv-SE')} kr).`}
                    </div>
                    <div className="small muted">Källa: {fee4.source}. Böter kan tillkomma.</div>
                  </div>
                );
              })()}
              <div className="small muted">
                Släpets axlar antas bära lika vikt om inget annat mäts. Juridisk kontroll enligt TrF 4 kap. 13 § (första och andra stycket) samt
                bilaga 1–4; D/Dc enligt UNECE R55.
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
