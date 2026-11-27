import type { Analysis } from '../../analysis';
import { worst, type Check, type CheckStatus } from '../../regulations/evaluate';
import { statusColor } from './format';

interface Cell {
  key: string;
  label: string;
  value: number | null;
  limit: number | null;
  status: CheckStatus;
  note?: string;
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
    const legal = ck(`legal.axle.${a.id}`);
    const tech = ck(`tech.axle.${a.id}`);
    // Teknisk överlast visas; okänd teknisk gräns färgar inte cellen (syns i statusfältet).
    const status = worst(legal?.status ?? 'indeterminate', tech?.status === 'over' ? 'over' : 'ok');
    cells.push({ key: a.id, label: a.id, value: a.load, limit: legal?.limit ?? null, status });
  }
  for (const g of ev?.checks.filter((c) => c.id.startsWith('legal.group.')) ?? [])
    cells.push({ key: g.id, label: 'Boggi', value: g.value.nominal, limit: g.limit, status: g.status });
  const gross: Check[] = ev?.checks.filter((c) => c.category !== 'advisory' && c.id.includes('gross')) ?? [];
  if (gross.length) {
    const limits = gross.map((c) => c.limit).filter((x): x is number => x !== null);
    const st = gross.reduce<CheckStatus>((s, c) => worst(s, c.category === 'technical' && c.status !== 'over' ? 'ok' : c.status), 'ok');
    cells.push({ key: 'gross', label: 'Brutto', value: analysis.gross.nominal, limit: limits.length ? Math.min(...limits) : null, status: st });
  }
  const overall = ev?.legal ?? 'indeterminate';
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
            <div className="cs num">{c.limit ? `av ${t1(c.limit)} t` : c.note ? '' : 'gräns okänd'}</div>
          </div>
        );
      })}
      <div className={`cell overall st-${overall}`}>
        <div className="cl">Juridiskt</div>
        <div className="cv">{SHORT[overall]}</div>
      </div>
    </div>
  );
}
