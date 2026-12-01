/**
 * Gemensam presentationslogik för gränser: styrande gräns (lägsta av juridisk och känd teknisk),
 * status och minsta marginal. Ingen fysik här – bara tolkning av regelverkets kontroller.
 */
import type { Analysis } from '../../analysis';
import { worst, type Check, type CheckStatus, type Evaluation } from '../../regulations/evaluate';

export interface Governing {
  limit: number | null;
  /** true om den tekniska gränsen är lägst (styrande) */
  technical: boolean;
  status: CheckStatus;
}

/** Styrande gräns = lägsta kända av juridisk och teknisk. Status = sämsta av de två (okänd teknisk gräns ignoreras). */
export function governing(legal: Check | undefined, tech: Check | undefined): Governing {
  const t = tech && tech.limit !== null ? tech : undefined;
  const status = worst(legal?.status ?? 'indeterminate', t?.status ?? 'ok');
  if (t && (legal?.limit === null || legal?.limit === undefined || t.limit! < legal.limit)) return { limit: t.limit, technical: true, status };
  return { limit: legal?.limit ?? null, technical: false, status };
}

export interface HudItem {
  key: string;
  label: string;
  value: number | null;
  lifted?: boolean;
  gov: Governing;
}

/** Axlar, boggi och brutto med styrande gräns – samma underlag för HUD-rad och sidovy. */
export function hudItems(a: Analysis): HudItem[] {
  const ev = a.evaluation;
  const ck = (id: string) => ev?.checks.find((c) => c.id === id);
  const out: HudItem[] = [];
  for (const ax of a.axles) {
    if (ax.lifted) {
      out.push({ key: ax.id, label: ax.id, value: null, lifted: true, gov: { limit: null, technical: false, status: 'ok' } });
      continue;
    }
    const legalAx = ck(`legal.axle.${ax.id}`);
    const techAx = ck(`tech.axle.${ax.id}`);
    // Stödpunkt i dragöglan (släpkärra) prövas inte som axel – visas utan gräns
    if (ev && !legalAx && !techAx) {
      out.push({ key: ax.id, label: ax.id, value: ax.load, gov: { limit: null, technical: false, status: 'ok' } });
      continue;
    }
    out.push({ key: ax.id, label: ax.id, value: ax.load, gov: governing(legalAx, techAx) });
  }
  for (const g of ev?.checks.filter((c) => c.id.startsWith('legal.group.') && c.category !== 'advisory') ?? []) {
    const gid = g.id.slice('legal.group.'.length).toLowerCase();
    const glbl = g.label.toLowerCase();
    const groupLabel =
      gid.includes('dolly') || glbl.includes('dolly')
        ? 'Dolly'
        : gid.includes('triple') || glbl.includes('trippel')
          ? 'Trippel'
          : 'Boggi';
    out.push({ key: g.id, label: groupLabel, value: g.value.nominal, gov: governing(g, ck(`tech.group.${g.id.slice('legal.group.'.length)}`)) });
  }
  const gross = ev?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
  if (gross.length) {
    const known = gross.filter((c) => c.limit !== null);
    const status = known.reduce<CheckStatus>((s, c) => worst(s, c.status), gross.some((c) => c.category === 'legal' && c.limit === null) ? 'indeterminate' : 'ok');
    const minC = known.reduce<Check | null>((m, c) => (!m || c.limit! < m.limit! ? c : m), null);
    out.push({ key: 'gross', label: 'Brutto', value: a.gross.nominal, gov: { limit: minC?.limit ?? null, technical: minC?.category === 'technical', status } });
  }
  return out;
}

/**
 * Samlad status: teknisk överlast (känd gräns) räknas som överlast. Annars juridisk status, men "nära gräns" även
 * om en KÄND teknisk gräns är nära (t.ex. registrets 9 000 kg på framaxeln) – annars kunde beskedet vara grönt trots
 * stor risk vid vägning. Okända tekniska gränser påverkar inte (de redovisas separat).
 */
export function overallStatus(ev: Evaluation | null): { status: CheckStatus; techOver: boolean } {
  if (!ev) return { status: 'indeterminate', techOver: false };
  const known = ev.checks.filter((c) => c.category === 'technical' && c.limit !== null);
  const techOver = known.some((c) => c.status === 'over');
  const techNear = known.some((c) => c.status === 'near');
  return { status: techOver ? 'over' : techNear ? worst(ev.legal, 'near') : ev.legal, techOver };
}

/** Minsta relativa marginal till någon känd gräns (juridisk eller teknisk), och vilken kontroll. */
export function tightest(ev: Evaluation | null): { margin: number; kg: number; check: Check } | null {
  let best: { margin: number; kg: number; check: Check } | null = null;
  for (const c of ev?.checks ?? []) {
    if (c.category === 'advisory' || c.isMinimum || c.limit === null || c.id === 'physics') continue;
    const kg = c.limit - c.value.nominal;
    const m = kg / c.limit;
    if (!best || m < best.margin) best = { margin: m, kg, check: c };
  }
  return best;
}

export const t2 = (kg: number) => (kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const t1 = (kg: number) => (kg / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 2 });
