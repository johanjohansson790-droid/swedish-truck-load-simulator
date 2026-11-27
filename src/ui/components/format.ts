import type { CheckStatus } from '../../regulations/evaluate';
import type { ProvenanceStatus } from '../../vehicles/types';

export const statusColor = (s: CheckStatus): string =>
  ({ ok: '#3fb950', near: '#d29922', over: '#f85149', indeterminate: '#a371f7' })[s];

export const statusText: Record<CheckStatus, string> = {
  ok: 'Inom gräns',
  near: 'Nära gräns',
  over: 'Överskriden',
  indeterminate: 'Kan inte fastställas',
};

export const provText: Record<ProvenanceStatus, string> = {
  verified: 'Verifierad',
  measured: 'Uppmätt',
  calculated: 'Beräknad',
  preliminary: 'Preliminär',
  estimated: 'Uppskattad',
  unknown: 'Okänd',
};

export const kgs = (v: number | null | undefined, d = 0): string =>
  v === null || v === undefined || !Number.isFinite(v)
    ? '–'
    : `${v.toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d })} kg`;

export const tons = (v: number | null | undefined, d = 2): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '–' : `${(v / 1000).toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d })} t`;

export const mms = (v: number | null | undefined): string =>
  v === null || v === undefined || !Number.isFinite(v) ? '–' : `${Math.round(v).toLocaleString('sv-SE')} mm`;

export const pct = (v: number, d = 1): string => `${(v * 100).toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d })} %`;
