/**
 * Modal för Fraktsedel- & orderimport (CSV / semikolon-CSV / direkt Excel-inklistring) samt CSV-export.
 * Låter användaren förhandsgranska rad för rad och antingen ställa godset på kajen, lasta på aktiv
 * enhet eller fördela automatiskt över hela ekipaget (Bil + Släp / HCT S1 + S2).
 */
import { useMemo, useRef, useState } from 'react';
import {
  exportCargoItemsToCsv,
  parseOrderCsvText,
  SAMPLE_ORDERS,
  type ParsedOrderResult,
} from '../../cargo/orderImport';
import type { CargoItem } from '../../cargo/types';
import {
  optimizeTrainSplit,
  type TrainOptimizeInput,
  type TrainSplitPlan,
} from '../../optimizer/trainOptimizer';
import { kgs, statusText } from './format';

export interface OrderImportModalProps {
  activeUnitLabel: string;
  /** Samtliga kollin som ska exporteras vid klick på "Exportera lastlista (.csv)" */
  exportEntries: Array<{ item: CargoItem; unitTag?: string }>;
  /** Tillgängliga lastbara enheter för direkt import enligt CSV-kolumnen "Enhet" */
  availableUnits?: Array<{ id: string; label: string }>;
  /** Om ≥ 2 lastbara enheter är kopplade (ekipage / HCT): indata för direkt hel-ekipagefördelning */
  trainInput?: TrainOptimizeInput | null;
  onImportToDock: (items: CargoItem[], replace: boolean) => void;
  onImportAndLoadActive: (items: CargoItem[], replace: boolean) => void;
  onImportByUnitHints?: (byUnit: Record<string, CargoItem[]>, replace: boolean) => void;
  onApplyTrainSplit?: (plan: TrainSplitPlan) => void;
  onClose: () => void;
}

const DELIM_LABEL: Record<ParsedOrderResult['delimiter'], string> = {
  '\t': 'Tabb (Excel)',
  ';': 'Semikolon (;)',
  ',': 'Komma (,)',
};

function resolveUnitHintId(hint: string | undefined, available: readonly { id: string; label: string }[]): string | null {
  if (!hint) return null;
  const norm = hint.trim().toLowerCase();
  if (!norm) return null;
  const aliasMap: Record<string, string> = {
    bil: 'truck',
    dragbil: 'truck',
    lastbil: 'truck',
    truck: 'truck',
    'kaj a': 'truck',
    slap: 'trailer',
    'släp': 'trailer',
    trailer: 'trailer',
    'kaj b': 'trailer',
    s1: 'S1',
    l1: 'L1',
    s2: 'S2',
  };
  const mapped = aliasMap[norm] ?? hint.trim();
  const exact = available.find((u) => u.id.toLowerCase() === mapped.toLowerCase());
  if (exact) return exact.id;
  const byLabel = available.find((u) => u.label.toLowerCase().includes(norm));
  return byLabel ? byLabel.id : null;
}

export function OrderImportModal({
  activeUnitLabel,
  exportEntries,
  availableUnits,
  trainInput,
  onImportToDock,
  onImportAndLoadActive,
  onImportByUnitHints,
  onApplyTrainSplit,
  onClose,
}: OrderImportModalProps) {
  const [text, setText] = useState<string>(SAMPLE_ORDERS[0]!.csv);
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [splitPreview, setSplitPreview] = useState<{ plan: TrainSplitPlan; message: string } | null>(null);
  const [splitErr, setSplitErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => parseOrderCsvText(text), [text]);
  const canImport = parsed.items.length > 0;
  const canAutoSplit = Boolean(trainInput && onApplyTrainSplit && canImport);
  const hasAnyUnitHints = Object.keys(parsed.unitHints).length > 0;

  const unitHintSplit = useMemo(() => {
    if (!hasAnyUnitHints || !availableUnits || availableUnits.length < 2) return null;
    const byUnit: Record<string, CargoItem[]> = {};
    for (const u of availableUnits) byUnit[u.id] = [];
    let matchedCount = 0;
    const fallbackId = availableUnits[0]!.id;
    for (const item of parsed.items) {
      const target = resolveUnitHintId(parsed.unitHints[item.id], availableUnits);
      if (target) {
        byUnit[target]!.push(item);
        matchedCount++;
      } else {
        byUnit[fallbackId]!.push(item);
      }
    }
    const usedUnits = Object.values(byUnit).filter((list) => list.length > 0).length;
    if (matchedCount === 0 || usedUnits < 1) return null;
    return { byUnit, matchedCount };
  }, [hasAnyUnitHints, availableUnits, parsed]);

  const handleExportCsv = () => {
    const csv = exportCargoItemsToCsv(exportEntries);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `lastlista_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePreviewSplit = () => {
    if (!trainInput || !canImport) return;
    setSplitErr(null);
    const res = optimizeTrainSplit({
      ...trainInput,
      includeDockItems: !replaceExisting,
      incomingItems: parsed.items,
      replaceExisting,
    });
    if (res.plans.length === 0) {
      setSplitPreview(null);
      setSplitErr(res.message);
      return;
    }
    setSplitPreview({ plan: res.plans[0]!, message: res.message });
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="panel">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
          <div>
            <h2 style={{ margin: 0 }}>Importera fraktsedel / orderlista (CSV &amp; Excel)</h2>
            <p className="small muted" style={{ margin: '4px 0 0' }}>
              Klistra in direkt från Excel (tabbavgränsad), svensk CSV (<code>;</code>) eller standard-CSV (<code>,</code>).
              Kolumner som stöds: <code>Namn</code>, <code>Typ</code>, <code>Antal</code>, <code>Vikt (kg)</code> (eller{' '}
              <code>Totalvikt</code>), <code>Längd/Bredd/Höjd (mm)</code>, <code>Stopp</code>, <code>Stapelbar</code>,{' '}
              <code>Tempzon</code>, <code>Enhet</code>.
            </p>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button type="button" className="btn small" onClick={() => fileRef.current?.click()}>
              Läs .csv / .txt-fil…
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tsv,.txt,text/csv,text/plain"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setText(await f.text());
                setSplitPreview(null);
                setSplitErr(null);
              }}
            />
            <button
              type="button"
              className="btn small"
              disabled={exportEntries.length === 0}
              onClick={handleExportCsv}
              title="Exportera nuvarande kollin som svensk semikolon-CSV för Excel"
            >
              Exportera lastlista (.csv)
            </button>
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
          <span className="small muted">Exempelordrar:</span>
          {SAMPLE_ORDERS.map((s) => (
            <button
              key={s.id}
              type="button"
              className="btn small"
              title={s.description}
              onClick={() => {
                setText(s.csv);
                setSplitPreview(null);
                setSplitErr(null);
              }}
            >
              {s.title}
            </button>
          ))}
          <button
            type="button"
            className="btn ghost small"
            onClick={() => {
              setText('');
              setSplitPreview(null);
              setSplitErr(null);
            }}
          >
            Rensa
          </button>
        </div>

        <textarea
          className="order-csv-input"
          aria-label="Fraktsedel eller orderlista (CSV/Excel)"
          rows={7}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSplitPreview(null);
            setSplitErr(null);
          }}
          placeholder="Namn;Typ;Antal;Vikt (kg);Stopp;Enhet&#10;Frysvaror ICA;EUR;6;720;1;truck"
        />

        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <div className="small num">
            Tolkade: <strong>{parsed.totalCount}</strong> kollin · <strong>{kgs(parsed.totalMass_kg)}</strong> · ca{' '}
            <strong>{parsed.estimatedLdm.toFixed(1).replace('.', ',')} ldm</strong>{' '}
            <span className="muted">({DELIM_LABEL[parsed.delimiter]})</span>
          </div>
          <label className="check">
            <input
              type="checkbox"
              checked={replaceExisting}
              onChange={(e) => {
                setReplaceExisting(e.target.checked);
                setSplitPreview(null);
              }}
            />{' '}
            Ersätt befintligt olåst gods (annars lägg till)
          </label>
        </div>

        {parsed.warnings.map((w, i) => (
          <div key={i} className="notice" style={{ marginTop: 6 }}>
            {w}
          </div>
        ))}
        {parsed.errors.map((err, i) => (
          <div key={i} className="notice err" role="alert" style={{ marginTop: 6 }}>
            {err}
          </div>
        ))}
      </div>

      {parsed.rows.length > 0 && (
        <div className="panel" style={{ maxHeight: 230, overflow: 'auto' }}>
          <table className="order-preview-table">
            <thead>
              <tr>
                <th>Rad</th>
                <th>Namn</th>
                <th>Typ</th>
                <th>Antal</th>
                <th>Vikt/st</th>
                <th>Stopp</th>
                {hasAnyUnitHints && <th>Enhet</th>}
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {parsed.rows.map((r) => (
                <tr key={r.lineNumber} className={r.status === 'error' ? 'row-err' : r.status === 'warning' ? 'row-warn' : ''}>
                  <td className="num muted">{r.lineNumber}</td>
                  <td>{r.name}</td>
                  <td className="num">{r.kind}</td>
                  <td className="num">{r.count}</td>
                  <td className="num">{r.count > 0 ? kgs(r.unitMass_kg) : '–'}</td>
                  <td className="num">{r.stop ?? '–'}</td>
                  {hasAnyUnitHints && <td className="num">{r.unitHint ?? '–'}</td>}
                  <td className="small">
                    {r.status === 'ok' ? (
                      <span className="chip ok">OK</span>
                    ) : r.status === 'warning' ? (
                      <span className="chip near" title={r.messages.join(' ')}>
                        {r.messages[0]}
                      </span>
                    ) : (
                      <span className="chip over" title={r.messages.join(' ')}>
                        {r.messages[0]}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {splitErr && (
        <div className="notice err" role="alert">
          {splitErr}
        </div>
      )}

      {splitPreview && (
        <div className="panel" style={{ background: 'var(--panel-2)' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong>Förhandsvisning – {splitPreview.plan.title}</strong>
            <span className={`chip ${splitPreview.plan.summary.legalStatus}`}>
              {statusText[splitPreview.plan.summary.legalStatus]}
            </span>
          </div>
          <div className="small muted" style={{ marginTop: 4 }}>
            {splitPreview.plan.description}
          </div>
          <div className="small num" style={{ marginTop: 4 }}>
            Tågbruttovikt <strong>{kgs(splitPreview.plan.summary.trainGross_kg)}</strong>
            {splitPreview.plan.summary.trainGrossLimit_kg !== null
              ? ` / max ${kgs(splitPreview.plan.summary.trainGrossLimit_kg)}`
              : ''}
            {splitPreview.plan.summary.couplingLabel ? ` · ${splitPreview.plan.summary.couplingLabel}` : ''}
          </div>
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                onApplyTrainSplit?.(splitPreview.plan);
                onClose();
              }}
            >
              Tillämpa fördelningen på hela ekipaget
            </button>
          </div>
        </div>
      )}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn"
          disabled={!canImport}
          onClick={() => {
            onImportToDock(parsed.items, replaceExisting);
            onClose();
          }}
        >
          Ställ på kajen ({activeUnitLabel})
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={!canImport}
          onClick={() => {
            onImportAndLoadActive(parsed.items, replaceExisting);
            onClose();
          }}
        >
          Lasta på {activeUnitLabel}
        </button>
        {unitHintSplit && onImportByUnitHints && (
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onImportByUnitHints(unitHintSplit.byUnit, replaceExisting);
              onClose();
            }}
            title={`Importera och lasta kollin direkt till respektive enhet enligt CSV-kolumnen "Enhet" (${unitHintSplit.matchedCount} matchade kollin)`}
          >
            Importera enligt Enhet-kolumnen
          </button>
        )}
        {canAutoSplit && (
          <button
            type="button"
            className="btn primary"
            onClick={handlePreviewSplit}
            title="Kör hel-ekipagefördelaren på de importerade kollina med full fysik- och regelkontroll"
          >
            ★ Fördela över hela ekipaget
          </button>
        )}
      </div>
    </div>
  );
}
