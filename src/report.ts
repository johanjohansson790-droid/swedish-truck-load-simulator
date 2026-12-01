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
import { rollingChecks } from './physics/rolling';
import { barrierLabel, DIRS, type Dir, type SecuringResult } from './physics/securing';
import type { CheckStatus } from './regulations/evaluate';
import type { EkipageAnalysis } from './trailerUnit';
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
  /** Eventuell ekipagelastning (dragbil + lastbart typsläp vid Kajport B) */
  ekipage?: EkipageAnalysis | null;
  trailerItems?: CargoItem[];
}

export function formatLoadReport(inp: LoadReportInput): string {
  const { vehicle: v, analysis: a, securing: sec, lashing: plan } = inp;
  const loaded = inp.items.filter((i) => i.loaded);
  const util = deckUtilization(inp.items, cargoSpaceOf(v), v.weights.payloadMax_kg);
  const fmt2 = (x: number) => x.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines: string[] = [];

  lines.push(`BERÄKNINGSUNDERLAG – LASTSIMULATOR v${inp.version}`);
  lines.push('OBS: Hjälpmedel för lastplanering. Ersätter inte vägning, registreringsbevis eller lastsäkringsintyg.');
  lines.push('='.repeat(78));
  lines.push(`Scenario:       ${inp.scenarioName}`);
  lines.push(`Fordon:         ${v.registration} – ${v.make} ${v.model} (${v.axleConfiguration})`);
  lines.push(`Bärighetsklass: ${inp.roadClass}${inp.lifted.length ? ` · Upplyfta axlar: ${inp.lifted.join(', ')}` : ' · Alla axlar nedsänkta'}`);
  lines.push(`Lastat gods:    ${loaded.length} kollin, summa ${kg(a.payload)} · Bruttovikt ${kg(a.gross.nominal)} (95 %-band ${kg(a.gross.low)}–${kg(a.gross.high)})`);
  lines.push(
    `Utnyttjande:    ${fmt2(util.floorLdm)} / ${fmt2(util.deckLdm)} LDM (längd ${fmt2(util.occupiedLength_m)} m, ${util.eurEquivalents.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} / ${util.eurSlots} EUR-platser, golvyta ${Math.round(util.floorShare * 100)} %)`,
  );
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

  if (inp.unload) {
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

  lines.push('3. LASTSÄKRING (TSFS 2017:25 / EN 12195-1 / EN 12642)');
  lines.push(
    `  Friktion μ = ${sec.mu.toLocaleString('sv-SE')}${inp.needsFrictionCertificate ? ' (KRÄVER INTYG enligt bilaga 1)' : ' (utan intyg)'} · Karossklass: ${
      sec.body === 'unknown' ? 'okänd (kan inte fastställas)' : `EN 12642 kod ${sec.body}`
    }`,
  );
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
  lines.push('');

  lines.push('4. PLACERADE KOLLIN – DRAGBIL (cm från framstam / vänster innervägg)');
  if (loaded.length === 0) {
    lines.push('  (inga kollin lastade)');
  } else {
    for (const it of [...loaded].sort((x, y) => x.u - y.u || x.v - y.v)) {
      const wedgeNote =
        it.cradleAngle_deg && it.cradleAngle_deg > 0
          ? `, stålvagga ${it.cradleAngle_deg}°`
          : it.wedgeHeight_mm === null
            ? ', klosshöjd okänd'
            : it.wedgeHeight_mm && it.wedgeHeight_mm > 0
              ? `, kloss ${it.wedgeHeight_mm} mm`
              : '';
      lines.push(
        `  - ${it.name} (${it.kind}${it.rotated ? ', roterad' : ''}${wedgeNote}): ${kg(it.mass)}, u=${Math.round(it.u * 100)} cm, v=${Math.round(it.v * 100)} cm${
          it.stop !== null ? `, stopp ${it.stop}` : ''
        }`,
      );
    }
  }

  if (inp.ekipage) {
    const ek = inp.ekipage;
    const trLoaded = (inp.trailerItems ?? []).filter((i) => i.loaded);
    lines.push('');
    lines.push('5. EKIPAGE & TILLKOPPLAT TYPSLÄP (ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON)');
    lines.push(`  Typsläp:        ${ek.trailerProfile.make} ${ek.trailerProfile.model} (${ek.trailerProfile.axleConfiguration})`);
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
    if (trLoaded.length > 0) {
      lines.push('  Placerade kollin på släpet:');
      for (const it of [...trLoaded].sort((x, y) => x.u - y.u || x.v - y.v)) {
        lines.push(`    - ${it.name} (${it.kind}): ${kg(it.mass)}, u=${Math.round(it.u * 100)} cm, v=${Math.round(it.v * 100)} cm`);
      }
    }
  }

  return lines.join('\n');
}
