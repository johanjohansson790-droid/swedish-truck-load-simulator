import { useEffect, useMemo, useRef, useState } from 'react';
import type { Analysis } from '../../analysis';
import type { DeckUtilization } from '../../cargo/ldm';
import type { CheckStatus } from '../../regulations/evaluate';
import { statusColor } from './format';
import { hudItems, overallStatus, t1, t2 } from './limits';

const SHORT: Record<CheckStatus, string> = { ok: 'OK', near: 'Nära gräns', over: 'Överlast', indeterminate: 'Obestämd' };
const RANK: Record<CheckStatus, number> = { ok: 0, near: 1, indeterminate: 2, over: 3 };

/** HUD: axeltryck, boggi, brutto och flakmeter (LDM) mot styrande gräns. Blinkar till när en status blir sämre eller bättre. */
export function LiveStrip({
  analysis,
  risk = null,
  utilization = null,
  ekipageInfo = null,
}: {
  analysis: Analysis;
  risk?: number | null;
  utilization?: DeckUtilization | null;
  ekipageInfo?: {
    unitLabel: string;
    trainGross_kg: number;
    couplingLoad_kg: number;
    couplingSymbol?: 'S' | 'U';
    totalLdm: DeckUtilization;
    status: CheckStatus;
  } | null;
}) {
  const cells = useMemo(() => hudItems(analysis), [analysis]);
  const { status: overall, techOver } = overallStatus(analysis.evaluation);
  const prev = useRef<Record<string, CheckStatus>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [flash, setFlash] = useState<Record<string, 'bad' | 'good'>>({});

  // Jämför med förra analysen; blinka celler vars status ändrats. (Timern hanteras via ref så att
  // omrenderingen som blinkningen själv orsakar inte avbryter den.)
  useEffect(() => {
    const now: Record<string, CheckStatus> = {};
    const changed: Record<string, 'bad' | 'good'> = {};
    for (const c of cells) {
      if (c.lifted) continue;
      now[c.key] = c.gov.status;
      const before = prev.current[c.key];
      if (before !== undefined && before !== c.gov.status) changed[c.key] = RANK[c.gov.status] > RANK[before] ? 'bad' : 'good';
    }
    const wasOver = prev.current.__overall === 'over';
    now.__overall = overall;
    prev.current = now;
    if (!Object.keys(changed).length) return;
    setFlash(changed);
    if (overall === 'over' && !wasOver && 'vibrate' in navigator) {
      try {
        navigator.vibrate(60);
      } catch {
        /* stöds inte överallt */
      }
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash({}), 700);
  }, [cells, overall]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <div className="strip" role="status" aria-live="polite" aria-label="Axeltryck och bruttovikt">
      {cells.map((c) => {
        const frac = c.value !== null && c.gov.limit ? Math.min(1.1, c.value / c.gov.limit) : 0;
        const color = statusColor(c.gov.status);
        return (
          <div key={c.key} className={`cell ${flash[c.key] ? `flash-${flash[c.key]}` : ''}`} style={{ borderColor: c.lifted ? undefined : color }}>
            <div className="cl">{c.label}</div>
            <div className="cv num" style={{ color: c.lifted ? undefined : color }}>
              {c.lifted ? 'lyft' : c.value !== null ? `${t2(c.value)} t` : '–'}
            </div>
            <div className="cbar" aria-hidden>
              <span style={{ width: `${(frac / 1.1) * 100}%`, background: color }} />
              <i style={{ left: `${(1 / 1.1) * 100}%` }} />
            </div>
            <div className="cs num">{c.gov.limit ? `av ${t1(c.gov.limit)} t${c.gov.technical ? ' (tekn.)' : ''}` : c.lifted ? '' : 'gräns okänd'}</div>
          </div>
        );
      })}
      {utilization && (
        <div
          className="cell ldm-cell"
          title={`Flakmeter (LDM) = golvyta / 2,40 m · ${utilization.eurEquivalents.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} av ${utilization.eurSlots} EUR-platser · volym ${utilization.volume_m3.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} m³`}
        >
          <div className="cl">Flakmeter</div>
          <div className="cv num">
            {utilization.floorLdm.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} LDM
          </div>
          <div className="cbar" aria-hidden>
            <span style={{ width: `${Math.min(100, utilization.floorShare * 100)}%`, background: '#58a6ff' }} />
          </div>
          <div className="cs num">
            av {utilization.deckLdm.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ·{' '}
            {utilization.eurEquivalents.toLocaleString('sv-SE', { maximumFractionDigits: 1 })}/{utilization.eurSlots} EUR
          </div>
        </div>
      )}
      {ekipageInfo && (() => {
        const sym = ekipageInfo.couplingSymbol ?? 'S';
        const symLabel = sym === 'U' ? 'Vändskivelast U' : 'Stödlast S';
        return (
          <div
            className="cell ekipage-cell"
            style={{ borderColor: statusColor(ekipageInfo.status) }}
            title={`Hela fordonståget: ${ekipageInfo.totalLdm.floorLdm.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} / ${ekipageInfo.totalLdm.deckLdm.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} LDM · ${symLabel} = ${Math.round(ekipageInfo.couplingLoad_kg)} kg`}
          >
            <div className="cl">Tågvikt ({ekipageInfo.unitLabel})</div>
            <div className="cv num" style={{ color: statusColor(ekipageInfo.status) }}>
              {t2(ekipageInfo.trainGross_kg)} t
            </div>
            <div className="cs num">
              {sym} {Math.round(ekipageInfo.couplingLoad_kg).toLocaleString('sv-SE')} kg ·{' '}
              {ekipageInfo.totalLdm.floorLdm.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} LDM
            </div>
          </div>
        );
      })()}
      <div className={`cell overall st-${overall}`}>
        <div className="cl">{techOver ? 'Status' : 'Juridiskt'}</div>
        <div className="cv">{techOver ? 'Teknisk överlast' : SHORT[overall]}</div>
        {risk !== null && overall !== 'over' && (
          <div className="cs num" title="Sannolikhet att vågen visar överlast (osäkerhet i fordonsdata och godsvikter)">
            risk vid vägning {(risk * 100).toLocaleString('sv-SE', { maximumFractionDigits: risk < 0.1 ? 1 : 0 })}{'\u00A0'}%
          </div>
        )}
      </div>
    </div>
  );
}
