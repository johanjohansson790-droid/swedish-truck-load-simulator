/**
 * Textrapport för ett lastscenario: sammanställer beräknade axeltryck, osäkerhetsband, regelutvärdering,
 * lossningsförlopp och lastsäkringsplan (TSFS 2017:25 / EN 12195-1) i läsbar svensk form.
 *
 * Alla okända gränser redovisas uttryckligen som "kan inte fastställas". Rapporten är ett planeringsunderlag
 * och ersätter aldrig vägning eller kontroll av märkning och intyg.
 */
import type { Analysis } from './analysis';
import { deckUtilization } from './cargo/ldm';
import { cargoSpaceOf, type RoadClass } from './cargo/scenario';
import type { CargoItem } from './cargo/types';
import type { LashingPlan } from './physics/lashing';
import { HCT_PRESETS } from './physics/multiArticulation';
import { rollingChecks } from './physics/rolling';
import { barrierLabel, DIRS, type Dir, type SecuringResult } from './physics/securing';
import { worst, type CheckStatus } from './regulations/evaluate';
import type { EkipageAnalysis, HctCombinationAnalysis } from './trailerUnit';
import type { TrainUnloadPlan } from './trainUnloading';
import type { UnloadPlan } from './unloading';
import type { VehicleProfile } from './vehicles/types';

const STATUS_SV: Record<CheckStatus, string> = {
  ok: 'Inom gräns',
  near: 'Nära gräns',
  over: 'ÖVERSKRIDEN',
  indeterminate: 'Kan inte fastställas',
};

const DIR_SV: Record<Dir, string> = {
  forward: 'Framåt',
  backward: 'Bakåt',
  left: 'Vänster',
  right: 'Höger',
};

const kg = (x: number) => `${Math.round(x).toLocaleString('sv-SE')} kg`;
const daN = (n: number) => `${Math.round(n / 10).toLocaleString('sv-SE')} daN`;

function formatCargoItemLine(it: CargoItem): string {
  const wedgeNote =
    it.cradleAngle_deg && it.cradleAngle_deg > 0
      ? `, stålvagga ${it.cradleAngle_deg}°`
      : it.wedgeHeight_mm === null
        ? ', klosshöjd okänd'
        : it.wedgeHeight_mm && it.wedgeHeight_mm > 0
          ? `, kloss ${it.wedgeHeight_mm} mm`
          : '';
  return `${it.name} (${it.kind}${it.rotated ? ', roterad' : ''}${wedgeNote}): ${kg(it.mass)}, u=${Math.round(it.u * 100)} cm, v=${Math.round(it.v * 100)} cm${
    it.stop !== null ? `, stopp ${it.stop}` : ''
  }`;
}

export interface UnitSecuringSummary {
  unitId: string;
  label: string;
  securing: SecuringResult;
  lashing: LashingPlan;
  unload?: UnloadPlan | null;
  items: CargoItem[];
}

export interface LoadReportInput {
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
  /** Eventuell diagonalsurrnings-LC [daN] när direktsurrning valts */
  directLc_daN?: number | null;
  needsFrictionCertificate: boolean;
  unload: UnloadPlan | null;
  /** Kopplat hel-ekipage lossningsförlopp (Bil + Släp / HCT) */
  trainUnload?: TrainUnloadPlan | null;
  /** Eventuell ekipagelastning (dragbil + lastbart typsläp vid Kajport B) */
  ekipage?: EkipageAnalysis | null;
  trailerItems?: CargoItem[];
  /** Lastsäkring & lossningsförlopp för tillkopplat släp (Kajport B) */
  trailerSecuring?: UnitSecuringSummary | null;
  /** Eventuellt vändskive-/HCT-ekipage (semitrailer, nordisk, B-dubbel, 34,5 m A-dubbel) */
  hctAnalysis?: HctCombinationAnalysis | null;
  hctUnitItems?: Record<string, CargoItem[]>;
  /** Lastsäkring & lossningsförlopp per lastbar HCT-enhet (S1, L1, S2) */
  hctUnitSecurings?: readonly UnitSecuringSummary[];
}

export function formatLoadReport(inp: LoadReportInput): string {
  const { vehicle: v, analysis: a, securing: sec, lashing: plan } = inp;
  const loaded = inp.items.filter((i) => i.loaded);
  const hct = inp.hctAnalysis ?? null;
  const isTractorWithHct = Boolean(hct && v.category === 'tractor');
  const util = deckUtilization(inp.items, cargoSpaceOf(v), v.weights.payloadMax_kg);
  const fmt2 = (x: number) => x.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt1 = (x: number) => x.toLocaleString('sv-SE', { maximumFractionDigits: 1 });
  const lines: string[] = [];

  lines.push(`BERÄKNINGSUNDERLAG – LASTSIMULATOR v${inp.version}`);
  lines.push('OBS: Hjälpmedel för lastplanering. Ersätter inte vägning, registreringsbevis eller lastsäkringsintyg.');
  lines.push('='.repeat(78));
  lines.push(`Scenario:       ${inp.scenarioName}`);
  lines.push(`Fordon:         ${v.registration} – ${v.make} ${v.model} (${v.axleConfiguration})`);
  lines.push(`Bärighetsklass: ${inp.roadClass}${inp.lifted.length ? ` · Upplyfta axlar: ${inp.lifted.join(', ')}` : ' · Alla axlar nedsänkta'}`);
  if (isTractorWithHct && hct) {
    const preset = HCT_PRESETS[hct.presetId];
    const hctLoaded = Object.values(inp.hctUnitItems ?? {}).flatMap((list) => list.filter((i) => i.loaded));
    const hctPayload = hctLoaded.reduce((s, i) => s + i.mass, 0);
    lines.push(
      `Ekipage:        ${preset.label} (totallängd ${fmt2(hct.totalLength_m)} m, samlad lastlängd ${fmt2(hct.cargoLength_m)} m)`,
    );
    lines.push(
      `Lastat gods:    ${hctLoaded.length} kollin i påhängsvagnar, summa ${kg(hctPayload)} · Samlad tågvikt ${kg(hct.multiCombination.trainGross_kg)} (dragbil ${kg(a.gross.nominal)} inkl. vändskivelast U = ${kg(hct.cascade.tractorCouplingLoad_kg)})`,
    );
    lines.push(
      `Utnyttjande:    ${fmt2(hct.totalLdm.floorLdm)} / ${fmt2(hct.totalLdm.deckLdm)} LDM (${fmt1(hct.totalLdm.eurEquivalents)} / ${hct.totalLdm.eurSlots} EUR-platser, golvyta ${Math.round(hct.totalLdm.floorShare * 100)} %)`,
    );
  } else {
    lines.push(`Lastat gods:    ${loaded.length} kollin, summa ${kg(a.payload)} · Bruttovikt ${kg(a.gross.nominal)} (95 %-band ${kg(a.gross.low)}–${kg(a.gross.high)})`);
    lines.push(
      `Utnyttjande:    ${fmt2(util.floorLdm)} / ${fmt2(util.deckLdm)} LDM (längd ${fmt2(util.occupiedLength_m)} m, ${util.eurEquivalents.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} / ${util.eurSlots} EUR-platser, golvyta ${Math.round(util.floorShare * 100)} %)`,
    );
  }
  if (a.overRisk !== null) {
    lines.push(`Risk vid vägning (osäkerhetsmodell): ${(a.overRisk * 100).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} %`);
  }
  lines.push('');

  lines.push('1. AXELTRYCK OCH VIKTKONTROLLER');
  for (const ax of a.axles) {
    if (ax.lifted) {
      lines.push(`  ${ax.id} (${ax.label}): UPPLYFT`);
    } else {
      lines.push(
        `  ${ax.id} (${ax.label}): ${kg(ax.load)} (tom ${kg(ax.tare)} + last ${kg(ax.cargo)}, band ${kg(ax.range.low)}–${kg(ax.range.high)})`,
      );
    }
  }
  if (a.evaluation) {
    lines.push(`  Juridisk status: ${STATUS_SV[a.evaluation.legal]} · Teknisk status: ${STATUS_SV[a.evaluation.technical]}`);
    for (const c of a.evaluation.checks) {
      if (c.category === 'advisory') continue;
      const limStr = c.limit === null ? 'kan inte fastställas' : kg(c.limit);
      lines.push(`  - [${STATUS_SV[c.status]}] ${c.label}: ${kg(c.value.nominal)} mot gräns ${limStr}`);
    }
  }
  lines.push('');

  if (inp.trainUnload && inp.trainUnload.steps.length > 0) {
    lines.push('2. LOSSNINGSFÖRLOPP – HELA FORDONSTÅGET');
    for (const st of inp.trainUnload.steps) {
      const axTxt = st.tractorAnalysis.axles
        .filter((x) => !x.lifted)
        .map((x) => `${x.id} ${kg(x.load)}`)
        .join(', ');
      const cTxt = st.couplingSymbol && st.couplingLoad_kg !== null ? ` · ${st.couplingSymbol} ${kg(st.couplingLoad_kg)}` : '';
      const dsTxt = ` · Drivandel ${fmt1(st.driveShareOfTrain * 100)} %`;
      lines.push(
        `  ${st.label} (${st.remainingTotal} kollin kvar): Dragbil ${axTxt}${cTxt}${dsTxt} · Tågvikt ${kg(st.trainGross_kg)} [${STATUS_SV[st.legal]}]`,
      );
    }
    for (const h of inp.trainUnload.orderHints) {
      lines.push(`  ! Lossningsordning: ${h}`);
    }
    for (const p of inp.trainUnload.problems) {
      lines.push(`  ! Varning ${p.label}: ${STATUS_SV[p.status]} (${p.checks.join(', ')})`);
    }
    lines.push('');
  } else if (inp.unload) {
    lines.push('2. LOSSNINGSFÖRLOPP');
    for (const st of inp.unload.steps) {
      const axTxt = st.analysis.axles
        .filter((x) => !x.lifted)
        .map((x) => `${x.id} ${kg(x.load)}`)
        .join(', ');
      const leg = st.analysis.evaluation?.legal ?? 'indeterminate';
      lines.push(`  ${st.label} (${st.remaining} kollin kvar): ${axTxt} · Brutto ${kg(st.analysis.gross.nominal)} [${STATUS_SV[leg]}]`);
    }
    if (inp.unload.problems.length > 0) {
      for (const p of inp.unload.problems) {
        lines.push(`  ! Varning ${p.label}: ${STATUS_SV[p.status]} (${p.checks.join(', ')})`);
      }
    }
    lines.push('');
  }

  const appendUnitSecuring = (u: UnitSecuringSummary, indent = '  ') => {
    const s = u.securing;
    const pl = u.lashing;
    const isDirect = pl.rows.some((r) => r.directSets > 0);
    const modeNote = isDirect
      ? `diagonalsurrning EN 12195-1${inp.directLc_daN ? `, LC ${inp.directLc_daN} daN` : ''}`
      : `STF ${inp.stf_daN} daN`;
    const bandTxt = !pl.feasible
      ? 'Ej genomförbar med överfallssurrning (μ = 0)'
      : pl.total === 0
        ? '0 spännband (förstängt/klossat/friktion)'
        : `${Number.isFinite(pl.total) ? pl.total : '∞'} spännband (${modeNote})`;
    lines.push(`${indent}Lastsäkring – ${u.label}: ${bandTxt}`);
    for (const d of DIRS) {
      const w = s.walls[d];
      if (s.needs[d] <= 0 && w.load_N <= 0) continue;
      const capTxt =
        w.load_N <= 0
          ? '0 daN'
          : w.capacity_N === null
            ? `${daN(w.load_N)} (okänd kap.)`
            : `${daN(w.load_N)} av ${daN(w.capacity_N)} (${w.ok ? 'klarar' : 'ÖVERSKRIDS'})`;
      lines.push(`${indent}  - ${DIR_SV[d]}: ${s.needs[d]} kollin · vägglast ${capTxt}`);
    }
    const urChecks = rollingChecks(u.items);
    for (const rc of urChecks) {
      const stTxt = rc.ok === null ? 'KAN INTE FASTSTÄLLAS' : rc.ok ? 'OK' : `OTILLRÄCKLIGT (krav ≥ ${rc.minWedge_mm} mm)`;
      lines.push(`${indent}  - Rullande 8 § ${rc.name}: ${stTxt}`);
    }
    if (u.unload && u.unload.steps.length > 0) {
      lines.push(`${indent}Lossningsförlopp – ${u.label}:`);
      for (const st of u.unload.steps) {
        const leg = st.analysis.evaluation?.legal ?? 'indeterminate';
        lines.push(`${indent}  - ${st.label} (${st.remaining} kollin kvar): Brutto ${kg(st.analysis.gross.nominal)} [${STATUS_SV[leg]}]`);
      }
    }
  };

  lines.push('3. LASTSÄKRING (TSFS 2017:25 / EN 12195-1 / EN 12642)');
  lines.push(
    `  Friktion μ = ${sec.mu.toLocaleString('sv-SE')}${inp.needsFrictionCertificate ? ' (KRÄVER INTYG enligt bilaga 1)' : ' (utan intyg)'} · Karossklass: ${
      sec.body === 'unknown' ? 'okänd (kan inte fastställas)' : `EN 12642 kod ${sec.body}`
    }`,
  );
  if (isTractorWithHct && inp.hctUnitSecurings && inp.hctUnitSecurings.length > 0) {
    const sumBands = inp.hctUnitSecurings.reduce(
      (acc, u) => acc + (u.lashing.feasible && Number.isFinite(u.lashing.total) ? u.lashing.total : 0),
      0,
    );
    const anyInfeasible = inp.hctUnitSecurings.some((u) => !u.lashing.feasible);
    const perUnitStr = inp.hctUnitSecurings
      .map((u) =>
        `${u.unitId}: ${!u.lashing.feasible ? 'ej genomförbar' : `${Number.isFinite(u.lashing.total) ? u.lashing.total : '∞'} band`}`,
      )
      .join(' · ');
    lines.push('  Dragbilen bär inget eget skåpgods – lastsäkringsplan redovisas per påhängsvagn nedan (avsnitt 5).');
    lines.push(
      `  Samlad surrningsplan (HCT): ${anyInfeasible ? 'Minst en enhet ej genomförbar med överfall (μ = 0)' : `Totalt ${sumBands} spännband`} (${perUnitStr}).`,
    );
  } else {
    for (const d of DIRS) {
      const w = sec.walls[d];
      const barNote = d === 'backward' && sec.bar ? ' (spärrbalk)' : '';
      const capTxt =
        w.load_N <= 0
          ? '0 daN'
          : w.capacity_N === null
            ? `${daN(w.load_N)} mot okänd hållfasthet (kan inte fastställas)`
            : `${daN(w.load_N)} av ${daN(w.capacity_N)} (${w.ok ? 'klarar' : 'ÖVERSKRIDS'})`;
      lines.push(`  - ${DIR_SV[d]}${barNote}: kräver säkring på ${sec.needs[d]} kollin · vägglast ${capTxt}`);
    }
    for (const b of sec.barriers) {
      const capTxt =
        b.load_N <= 0
          ? '0 daN'
          : b.capacity_N === null
            ? `${daN(b.load_N)} (kan inte fastställas)`
            : `${daN(b.load_N)} av ${daN(b.capacity_N)}${b.capacityEstimated ? ' uppskattat typvärde' : ''} (${
                b.ok === true ? 'klarar' : b.ok === false ? 'ÖVERSKRIDS' : 'kan inte fastställas'
              })`;
      lines.push(`  - Mot ${barrierLabel(b)}: ${capTxt}`);
    }
    if (!plan.feasible) {
      lines.push('  Surrningsplan: Ej genomförbar med överfallssurrning (μ = 0).');
    } else if (plan.total === 0) {
      lines.push('  Surrningsplan: 0 spännband behövs (allt förstängt eller hålls av friktionen).');
    } else {
      const isDirect = plan.rows.some((r) => r.directSets > 0);
      const modeNote = isDirect
        ? `diagonalsurrning EN 12195-1${inp.directLc_daN ? `, LC ${inp.directLc_daN} daN` : ''}`
        : `STF ${inp.stf_daN} daN`;
      lines.push(`  Surrningsplan: Totalt ${Number.isFinite(plan.total) ? plan.total : '∞'} spännband (${modeNote}):`);
      for (const r of plan.rows.filter((x) => x.total > 0)) {
        if (r.directSets > 0) {
          const aDeg = Math.round(((r.directAlpha ?? r.alpha) * 180) / Math.PI);
          const bDeg = Math.round(((r.directBeta ?? 0) * 180) / Math.PI);
          lines.push(`    Rad ${r.index} (${kg(r.mass)}, α ${aDeg}°, β ${bDeg}°): ${r.directSets} diagonalsurrningskryss (${r.total} band)`);
        } else {
          lines.push(
            `    Rad ${r.index} (${kg(r.mass)}, α ${Math.round((r.alpha * 180) / Math.PI)}°): ${r.total - r.loops} överfall + ${r.loops} grimma`,
          );
        }
      }
      const ac = plan.anchorCheck;
      const capReason = ac.loopCappedByAnchor
        ? ', grimma begränsad av fästpunkt'
        : ac.directCappedByAnchor
          ? ', diagonalsurrning begränsad av fästpunkt'
          : '';
      lines.push(
        `  Surrningspunkter (15 §): kraft per punkt ${daN(ac.demand_N)} · märkt kapacitet ${
          ac.capacity_N === null ? 'okänd – kan inte fastställas' : `${daN(ac.capacity_N)} (${ac.ok ? 'klarar' : 'ÖVERSKRIDS'}${capReason})`
        }`,
      );
    }
    const rChecks = rollingChecks(inp.items);
    if (rChecks.length > 0) {
      lines.push('  Rullande cylindriskt gods (TSFS 2017:25 8 § – klossning/vagga):');
      for (const rc of rChecks) {
        const thTxt = rc.threshold_g === null ? 'okänd (kan inte fastställas)' : `${rc.threshold_g.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} g`;
        const stTxt = rc.ok === null ? 'KAN INTE FASTSTÄLLAS' : rc.ok ? 'OK (klossat/vaggat)' : `OTILLRÄCKLIGT (krav ≥ ${rc.minWedge_mm} mm kloss)`;
        lines.push(`    - ${rc.name} (R=${Math.round(rc.radius_m * 1000)} mm): tröskel ${thTxt} mot krav ${rc.required_g.toLocaleString('sv-SE')} g → ${stTxt}`);
      }
    }
  }
  lines.push('');

  if (!isTractorWithHct || loaded.length > 0) {
    lines.push('4. PLACERADE KOLLIN – DRAGBIL (cm från framstam / vänster innervägg)');
    if (loaded.length === 0) {
      lines.push('  (inga kollin lastade)');
    } else {
      for (const it of [...loaded].sort((x, y) => x.u - y.u || x.v - y.v)) {
        lines.push(`  - ${formatCargoItemLine(it)}`);
      }
    }
  } else if (hct) {
    lines.push('4. DRAGBIL – VÄNDSKIVEKOPPLING');
    lines.push(
      `  Dragbilen bär inget eget skåpgods. Vertikal vändskivelast U = ${kg(hct.cascade.tractorCouplingLoad_kg)}${
        v.coupling?.position_mm != null ? ` vid ${v.coupling.position_mm.toLocaleString('sv-SE')} mm bakom A1` : ''
      }.`,
    );
  }

  if (inp.ekipage) {
    const ek = inp.ekipage;
    const trLoaded = (inp.trailerItems ?? []).filter((i) => i.loaded);
    lines.push('');
    lines.push(
      ek.isCustomTrailer
        ? `5. EKIPAGE & TILLKOPPLAT SLÄP – ${ek.trailerProfile.registration} (EGEN SLÄPPROFIL – SPARAD LOKALT)`
        : '5. EKIPAGE & TILLKOPPLAT TYPSLÄP (ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON)',
    );
    lines.push(
      ek.isCustomTrailer
        ? `  Släpfordon:     ${ek.trailerProfile.registration} – ${ek.trailerProfile.make} ${ek.trailerProfile.model} (${ek.trailerProfile.axleConfiguration})`
        : `  Typsläp:        ${ek.trailerProfile.make} ${ek.trailerProfile.model} (${ek.trailerProfile.axleConfiguration})`,
    );
    lines.push(
      `  Släpvikt:       ${trLoaded.length} kollin, last ${kg(ek.trailerAnalysis.payload)} · Bruttovikt ${kg(ek.trailerAnalysis.gross.nominal)} · Stödlast S = ${kg(ek.couplingLoad_kg)}${ek.couplingPosIsPremise ? ` (antagen koppling ${ek.couplingPos_m.toLocaleString('sv-SE')} m)` : ''}`,
    );
    lines.push(
      `  Ekipage LDM:    ${fmt2(ek.totalLdm.floorLdm)} / ${fmt2(ek.totalLdm.deckLdm)} LDM (${ek.totalLdm.eurEquivalents.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} / ${ek.totalLdm.eurSlots} EUR-platser)`,
    );
    for (const ax of ek.trailerAnalysis.axles) {
      lines.push(`  - ${ax.id} (${ax.label}): ${kg(ax.load)} (tom ${kg(ax.tare)} + last ${kg(ax.cargo)})`);
    }
    lines.push(
      `  Fordonståg (4 kap. 13 § / UNECE R55): Juridiskt ${STATUS_SV[ek.combination.legal]} · Tekniskt ${STATUS_SV[ek.combination.technical]} · Tågvikt ${kg(ek.combination.trainGross_kg)}`,
    );
    for (const c of ek.combination.checks) {
      const limStr = c.limit === null ? 'kan inte fastställas' : `${c.limit.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} ${c.unit}`;
      lines.push(`  - [${STATUS_SV[c.status]}] ${c.label}: ${c.value.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} ${c.unit} mot ${limStr}`);
    }
    if (ek.trainFee.total > 0) {
      lines.push(`  Överlastavgift fordonståg (lag 1972:435 4 §): ${ek.trainFee.total.toLocaleString('sv-SE')} kr (grund: ${ek.trainFee.basis === 'train' ? 'tågberäkning' : 'summa per fordon'})`);
    }
    if (inp.trailerSecuring) {
      appendUnitSecuring(inp.trailerSecuring, '  ');
    }
    if (trLoaded.length > 0) {
      lines.push('  Placerade kollin på släpet:');
      for (const it of [...trLoaded].sort((x, y) => x.u - y.u || x.v - y.v)) {
        lines.push(`    - ${formatCargoItemLine(it)}`);
      }
    }
  }

  if (hct) {
    const preset = HCT_PRESETS[hct.presetId];
    const combinedLegal = worst(hct.multiCombination.legal, hct.hct.status);
    const customRegList = Object.values(hct.customSemiRegs).filter((x): x is string => Boolean(x));
    const hctProvenanceTag = !hct.hasCustomSemis
      ? 'ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON'
      : hct.allUnitsCustom
        ? `${customRegList.join(' + ')} (EGEN PÅHÄNGSVAGN – SPARAD LOKALT)`
        : 'EGEN PÅHÄNGSVAGN + ANTAGNA TYPENHETER';
    lines.push('');
    lines.push(`5. HCT- & VÄNDSKIVEEKIPAGE (${hctProvenanceTag})`);
    lines.push(`  Ekipage:        ${preset.label}`);
    lines.push(
      `  Mått & LDM:     Totallängd ${fmt2(hct.totalLength_m)} m · Lastlängd ${fmt2(hct.cargoLength_m)} m · ${fmt2(hct.totalLdm.floorLdm)} / ${fmt2(hct.totalLdm.deckLdm)} LDM (${fmt1(hct.totalLdm.eurEquivalents)} / ${hct.totalLdm.eurSlots} EUR)`,
    );
    lines.push(
      `  Tågvikt & U:    Samlad tågvikt ${kg(hct.multiCombination.trainGross_kg)} · Vändskive-/kopplingslast på dragfordon U = ${kg(hct.cascade.tractorCouplingLoad_kg)}${
        hct.multiCombination.requiredFifthWheelD_kN !== null
          ? ` · Erforderligt D-värde (UNECE R55) ${fmt1(hct.multiCombination.requiredFifthWheelD_kN)} kN`
          : ''
      }`,
    );
    if (hct.cascade.hasNegativeCouplingLoad) {
      lines.push('  ! VARNING: Negativ (lyftande) vertikal kopplingslast upptäckt i kingpin-kaskaden!');
    }
    lines.push('  Enheter & kingpin-kaskad:');
    for (const u of hct.units) {
      const cas = hct.cascade.units.find((x) => x.unitId === u.spec.id);
      const uLoaded = (inp.hctUnitItems?.[u.spec.id] ?? []).filter((i) => i.loaded);
      const axTxt = cas
        ? cas.perAxleLoads_kg.map((load, idx) => `A${idx + 1} ${kg(load)}`).join(', ')
        : '';
      const payloadNote =
        u.spec.boxLength_m > 0
          ? `${uLoaded.length} kollin (${kg(uLoaded.reduce((s, i) => s + i.mass, 0))})`
          : 'kopplingsenhet (dolly)';
      const provTag = u.isCustom ? `[EGEN · ${u.registration}]` : '[antaget typfordon]';
      lines.push(
        `  - ${u.spec.id} ${u.spec.label} ${provTag}: ${payloadNote} · axelgrupp ${cas ? kg(cas.axleGroupLoad_kg) : '–'} (${axTxt})${
          cas && Math.abs(cas.receivedFromRear_kg) >= 1 ? ` · mottar U_bak ${kg(cas.receivedFromRear_kg)}` : ''
        } · överför U_fram ${cas ? kg(cas.transferredForward_kg) : '–'}`,
      );
    }
    lines.push(
      `  Regelkontroll:  Samlad juridisk status ${STATUS_SV[combinedLegal]} (4 kap. 13 § ${STATUS_SV[hct.multiCombination.legal]} · HCT/TSFS 2025:17 ${STATUS_SV[hct.hct.status]} · Tekniskt ${STATUS_SV[hct.multiCombination.technical]})`,
    );
    for (const c of hct.multiCombination.checks) {
      const limStr = c.limit === null ? 'kan inte fastställas' : `${fmt1(c.limit)} ${c.unit}`;
      lines.push(`  - [${STATUS_SV[c.status]}] ${c.label}: ${fmt1(c.value)} ${c.unit} mot ${limStr}`);
    }
    for (const c of hct.hct.checks) {
      const valStr = c.value === null ? 'okänt' : `${fmt1(c.value)}${c.unit ? ` ${c.unit}` : ''}`;
      const limStr = c.limit === null ? 'kan inte fastställas' : `${fmt1(c.limit)}${c.unit ? ` ${c.unit}` : ''}`;
      lines.push(`  - [${STATUS_SV[c.status]}] ${c.label}: ${valStr} mot ${limStr} (${c.source})`);
    }
    const sp = hct.sweptPath;
    lines.push(
      `  Vändcirkel:     Dragfordon TrF 4 kap. 17 § 10 (yttre ${fmt2(sp.outerRadius_m)} m / inre ${fmt2(sp.motorVehicleInnerRadius_m)} m ≥ 5,30 m): ${
        sp.motorVehiclePassesTrf17_10 ? 'OK' : 'ÖVERSKRIDS'
      } · Informativ tåg-inskärning ${fmt2(sp.offTracking_m)} m, svepbredd ${fmt2(sp.sweptWidth_m)} m`,
    );
    if (hct.trainFee.total > 0) {
      const basisTxt =
        hct.trainFee.governingBasis === 'axle'
          ? '2 § axel-/gruppöverlast'
          : hct.trainFee.governingBasis === 'train'
            ? '4 § 1 st. tågvikt'
            : '4 § 2 st. summa per fordon';
      lines.push(`  Överlastavgift fordonståg (lag 1972:435 2–5 §§): ${hct.trainFee.total.toLocaleString('sv-SE')} kr (styrande: ${basisTxt})`);
    }
    if (inp.hctUnitSecurings && inp.hctUnitSecurings.length > 0) {
      for (const us of inp.hctUnitSecurings) {
        appendUnitSecuring(us, '  ');
      }
    }
    for (const u of hct.units) {
      if (u.spec.boxLength_m <= 0) continue;
      const uLoaded = (inp.hctUnitItems?.[u.spec.id] ?? []).filter((i) => i.loaded);
      lines.push(`  Placerade kollin – ${u.spec.id} (${u.spec.label}):`);
      if (uLoaded.length === 0) {
        lines.push('    (inga kollin lastade)');
      } else {
        for (const it of [...uLoaded].sort((x, y) => x.u - y.u || x.v - y.v)) {
          lines.push(`    - ${formatCargoItemLine(it)}`);
        }
      }
    }
  }

  return lines.join('\n');
}
