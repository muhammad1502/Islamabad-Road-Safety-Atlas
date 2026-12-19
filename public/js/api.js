// Thin wrapper over the REST API, plus the filter state shared by the map,
// the charts and the lists.

export async function getJSON(path, options = {}) {
  const res = await fetch(path, { headers: { Accept: 'application/json' }, ...options });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `The server answered ${res.status}.`);
  return body;
}

export function postJSON(path, data) {
  return getJSON(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(data) });
}

const listeners = new Set();
export const filters = { severity: [], from: '', to: '', road: '', collision: '', zone: '', q: '', bbox: '' };

export function setFilters(patch) {
  Object.assign(filters, patch);
  listeners.forEach((fn) => fn(filters));
}

export function onFilters(fn) {
  listeners.add(fn);
}

export function filterQuery(extra = {}) {
  const params = new URLSearchParams();
  const all = { ...filters, ...extra };
  for (const [key, value] of Object.entries(all)) {
    const v = Array.isArray(value) ? value.join(',') : value;
    if (v !== '' && v != null) params.set(key, v);
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export function activeFilterCount() {
  return ['from', 'to', 'road', 'collision', 'zone', 'q', 'bbox'].filter((k) => filters[k]).length + (filters.severity.length ? 1 : 0);
}

export const fmt = new Intl.NumberFormat('en-GB');
export const escapeHTML = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d || 1));
  return date.toLocaleDateString('en-GB', d ? { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' } : { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function metres(m) {
  if (m == null) return '';
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : `${Math.round(m)} m`;
}

export const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
