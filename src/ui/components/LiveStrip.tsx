import type { Analysis } from '../../analysis';
import { worst, type Check, type CheckStatus } from '../../regulations/evaluate';
import { statusColor } from './format';

interface Cell {
  key: string;
  label: string;
  value: number | null;
  limit: number | null;
  /** true om den tekniska gränsen är lägst (styrande) */
  technical?: boolean;
  status: CheckStatus;
  note?: string;
}

/** Styrande gräns = lägsta kända av juridisk och teknisk. Status = sämsta av de två (okänd teknisk gräns ignoreras). */
function governing(legal: Check | undefined, tech: Check | undefined): { limit: number | null; technical: boolean; status: CheckStatus } {
  const t = tech && tech.limit !== null ? tech : undefined;
  const status = worst(legal?.status ?? 'indeterminate', t?.status ?? 'ok');
  if (t && (legal?.limit === null || legal?.limit === undefined || t.limit! < legal.limit)) return { limit: t.limit, technical: true, status };
  return { limit: legal?.limit ?? null, technical: false, status };
}

const t2 = (kg: number) => (kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const t1 = (kg: number) => (kg / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 2 });

const SHORT: Record<CheckStatus, string> = { ok: 'OK', near: 'Nära gräns', over: 'Överlast', indeterminate: 'Obestämd' };

/** Kompakt, alltid synlig rad med axeltryck, boggitryck och bruttovikt mot gräns. */
export function LiveStrip({ analysis }: { analysis: Analysis }) {
  const ev = analysis.evaluation;
  const ck = (id: string) => ev?.checks.find((c) => c.id === id);
  const cells: Cell[] = [];
  for (const a of analysis.axles) {
    if (a.lifted) {
      cells.push({ key: a.id, label: a.id, value: null, limit: null, status: 'ok', note: 'lyft' });
      continue;
    }
    const gv = governing(ck(`legal.axle.${a.id}`), ck(`tech.axle.${a.id}`));
    cells.push({ key: a.id, label: a.id, value: a.load, ...gv });
  }
  for (const g of ev?.checks.filter((c) => c.id.startsWith('legal.group.')) ?? []) {
    const gv = governing(g, ck(`tech.group.${g.id.slice('legal.group.'.length)}`));
    cells.push({ key: g.id, label: 'Boggi', value: g.value.nominal, ...gv });
  }
  const gross: Check[] = ev?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
  if (gross.length) {
    const known = gross.filter((c) => c.limit !== null);
    const st = known.reduce<CheckStatus>((s, c) => worst(s, c.status), gross.some((c) => c.category === 'legal' && c.limit === null) ? 'indeterminate' : 'ok');
    const minC = known.reduce<Check | null>((m, c) => (!m || c.limit! < m.limit! ? c : m), null);
    cells.push({ key: 'gross', label: 'Brutto', value: analysis.gross.nominal, limit: minC?.limit ?? null, technical: minC?.category === 'technical', status: st });
  }
  const legalOverall = ev?.legal ?? 'indeterminate';
  const techOver = (ev?.checks ?? []).some((c) => c.category === 'technical' && c.limit !== null && c.status === 'over');
  const overall: CheckStatus = techOver ? 'over' : legalOverall;
  return (
    <div className="strip" role="status" aria-live="polite" aria-label="Axeltryck och bruttovikt">
      {cells.map((c) => {
        const frac = c.value !== null && c.limit ? Math.min(1.1, c.value / c.limit) : 0;
        return (
          <div key={c.key} className="cell" style={{ borderColor: c.note ? undefined : statusColor(c.status) }}>
            <div className="cl">{c.label}</div>
            <div className="cv num" style={{ color: c.note ? undefined : statusColor(c.status) }}>
              {c.note ?? (c.value !== null ? `${t2(c.value)} t` : '–')}
            </div>
            <div className="cbar" aria-hidden>
              <span style={{ width: `${(frac / 1.1) * 100}%`, background: statusColor(c.status) }} />
              <i style={{ left: `${(1 / 1.1) * 100}%` }} />
            </div>
            <div className="cs num">{c.limit ? `av ${t1(c.limit)} t${c.technical ? ' (tekn.)' : ''}` : c.note ? '' : 'gräns okänd'}</div>
          </div>
        );
      })}
      <div className={`cell overall st-${overall}`}>
        <div className="cl">{techOver ? 'Status' : 'Juridiskt'}</div>
        <div className="cv">{techOver ? 'Teknisk överlast' : SHORT[overall]}</div>
      </div>
    </div>
  );
}
