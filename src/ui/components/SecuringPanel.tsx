/**
 * Lastsäkringspanel (TSFS 2017:25 / EN 12195-1 / EN 12642) med:
 *  - Hel-ekipage bandöversikt när släp eller HCT-tåg är kopplat
 *  - Lastsäkrings-jämförare ("Så kan du minska antalet band") med 1-klicks "Använd" i fritt läge
 */
import { useMemo } from 'react';
import type { Space } from '../../cargo/collision';
import { THERMO_WALL_MODEL } from '../../cargo/thermoWall';
import type { CargoItem } from '../../cargo/types';
import { LASHING, type LashingPlan } from '../../physics/lashing';
import { rollingChecks } from '../../physics/rolling';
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
import { compareSecuringOptions } from '../../physics/securingAdvisor';
import type { UnitSecuringSummary } from '../../report';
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

export interface SecuringPanelProps {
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
  /** Lastade kollin för rullande gods-kontroller (TSFS 2017:25 8 §) & jämförare */
  items?: CargoItem[];
  /** Aktivt lastutrymme för lastsäkrings-jämföraren */
  space?: Space;
  /** Valfri mellanvägg/bomplan för lastsäkrings-jämföraren */
  dividerSpan?: { u0: number; u1: number } | null;
  dividerCapacity_daN?: number | null;
  deckHeight_m?: number | null;
  /** Hel-ekipage sammanställning av lastsäkring över samtliga lastbara enheter (Bil + Släp / HCT) */
  trainSecuringUnits?: readonly UnitSecuringSummary[];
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
  space,
  dividerSpan = null,
  dividerCapacity_daN = null,
  deckHeight_m = null,
  trainSecuringUnits,
}: SecuringPanelProps) {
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

  const comparisons = useMemo(() => {
    if (dis || !space || total === 0) return [];
    return compareSecuringOptions({
      items,
      space,
      settings,
      payload_kg: payload,
      dividerSpan,
      dividerCapacity_daN,
      deckHeight_m,
    });
  }, [dis, space, total, items, settings, payload, dividerSpan, dividerCapacity_daN, deckHeight_m]);

  // Hel-ekipage sammanfattning (visas när det finns minst 2 lastbara enheter eller en annan enhet än aktiv)
  const trainSummary = useMemo(() => {
    if (!trainSecuringUnits || trainSecuringUnits.length === 0) return null;
    let totalBands = 0;
    let anyInfeasible = false;
    let anyWallOver = false;
    let anyRollingBad = false;
    const parts = trainSecuringUnits.map((u) => {
      if (!u.lashing.feasible) anyInfeasible = true;
      else if (Number.isFinite(u.lashing.total)) totalBands += u.lashing.total;
      if (DIRS.some((d) => u.securing.walls[d].ok === false)) anyWallOver = true;
      if (rollingChecks(u.items).some((rc) => rc.ok === false)) anyRollingBad = true;
      const bTxt = !u.lashing.feasible ? 'ej genomförbar' : `${Number.isFinite(u.lashing.total) ? u.lashing.total : '∞'} band`;
      return `${u.label}: ${bTxt}`;
    });
    return { totalBands, anyInfeasible, anyWallOver, anyRollingBad, parts };
  }, [trainSecuringUnits]);

  return (
    <div className="phys">
      {trainSummary && (
        <div className={`notice small ${trainSummary.anyInfeasible || trainSummary.anyWallOver || trainSummary.anyRollingBad ? 'err' : 'info'}`}>
          <strong>
            Hela fordonståget:{' '}
            {trainSummary.anyInfeasible ? 'ej genomförbar på minst en enhet' : `${trainSummary.totalBands} band totalt`}
          </strong>
          <div className="small" style={{ marginTop: 2 }}>
            {trainSummary.parts.join(' · ')}
            {trainSummary.anyWallOver ? ' · Vägglast överskrids!' : ''}
            {trainSummary.anyRollingBad ? ' · Rullande gods saknar tillräcklig kloss (8 §)!' : ''}
          </div>
        </div>
      )}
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
        <div className="small muted">Inget lastat på denna enhet.</div>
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

          {!dis && comparisons.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <h3>Så kan du minska antalet band</h3>
              <div className="table-scroll">
                <table className="checks phys-table">
                  <thead>
                    <tr>
                      <td>Alternativ</td>
                      <td className="r">Band</td>
                      <td className="r">Åtgärd</td>
                    </tr>
                  </thead>
                  <tbody>
                    {comparisons.map((opt) => (
                      <tr key={opt.id}>
                        <td>
                          <strong>{opt.label}</strong>
                          {opt.needsCertificate && <span className="small muted"> (kräver intyg)</span>}
                          <div className="small muted">{opt.detail}</div>
                        </td>
                        <td className="r num">
                          <strong>{opt.bands}</strong>
                          {opt.deltaBands < 0 && (
                            <div className="small" style={{ color: '#3fb950' }}>
                              −{Math.abs(opt.deltaBands)} band
                            </div>
                          )}
                        </td>
                        <td className="r">
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => onSettings(opt.patch)}
                            aria-label={`Använd ${opt.label}`}
                          >
                            Använd
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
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
