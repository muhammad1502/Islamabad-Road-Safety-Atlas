import { getJSON, onFilters, filterQuery, activeFilterCount, filters, fmt, escapeHTML, reducedMotion } from './api.js';
import { icon } from './icons.js';
import { handoff, heartSVG, toast, hydrateIcons } from './ui.js';
import { TABLES, ENDPOINTS } from './content.js';
import { focusSegment } from './map.js';

const $ = (id) => document.getElementById(id);

/* ---- ranking of risky sections, with a watchlist ---- */

const WATCH_KEY = 'watched-segments';
let watched = new Set();
try {
  watched = new Set(JSON.parse(localStorage.getItem(WATCH_KEY) || '[]'));
} catch {}
const announceWatch = () => window.dispatchEvent(new CustomEvent('watchlist', { detail: [...watched] }));

function skeletonRows(n) {
  return Array.from({ length: n }, () => '<li class="rank-row skeleton-row" aria-hidden="true"><span class="sk sk-num"></span><div><span class="sk sk-title"></span><span class="sk sk-meta"></span></div><span class="sk sk-score"></span></li>').join('');
}

async function loadRanking() {
  const list = $('ranking');
  list.classList.add('is-skeleton');
  list.innerHTML = skeletonRows(6);
  list.setAttribute('aria-busy', 'true');
  let rows;
  try {
    rows = await getJSON('/api/segments/top?limit=10');
  } catch (err) {
    list.innerHTML = `<li class="rank-row"><p class="rank-meta">${escapeHTML(err.message)}</p></li>`;
    return;
  }
  const top = Math.max(...rows.map((r) => r.nearby_score), 1);
  handoff(
    list,
    rows
      .map(
        (r, i) => `<li class="rank-row">
      <span class="rank-num">${i + 1}</span>
      <div>
        <p class="rank-name">${escapeHTML(r.road_name)}${r.near ? `<span class="rank-near">, near ${escapeHTML(r.near)}</span>` : ''}</p>
        <p class="rank-meta">${r.crashes} crash${r.crashes === 1 ? '' : 'es'} on this ${Math.round(r.length_m)} m section, ${r.fatalities} killed. ${r.crossings_nearby ? `${r.crossings_nearby} crossing${r.crossings_nearby === 1 ? '' : 's'} within 60 m.` : 'No mapped crossing within 60 m.'}</p>
        <div class="rank-bar" aria-hidden="true"><i style="transform:scaleX(${(r.nearby_score / top).toFixed(3)})"></i></div>
      </div>
      <div class="rank-score"><strong>${r.score}</strong><span>score, ${r.nearby_score} within 500 m</span></div>
      <div class="button-row">
        <button class="icon-button heart-button" type="button" aria-pressed="${watched.has(r.id)}" data-watch="${r.id}" aria-label="Watch ${escapeHTML(r.road_name)} section ${i + 1}">${heartSVG(r.id)}</button>
        <button class="text-button" type="button" data-focus="${i}">${icon('map', 15)}Show on map<span class="visually-hidden">: ${escapeHTML(r.road_name)}</span></button>
      </div>
    </li>`,
      )
      .join(''),
  );
  list.removeAttribute('aria-busy');
  list.onclick = (e) => {
    const f = e.target.closest('[data-focus]');
    if (f) {
      $('map').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
      focusSegment(rows[Number(f.dataset.focus)]);
    }
    const w = e.target.closest('[data-watch]');
    if (w) {
      const id = Number(w.dataset.watch);
      const on = !watched.has(id);
      on ? watched.add(id) : watched.delete(id);
      w.setAttribute('aria-pressed', String(on));
      try {
        localStorage.setItem(WATCH_KEY, JSON.stringify([...watched]));
      } catch {}
      announceWatch();
      toast(on ? 'Section added to your watchlist and outlined on the map' : 'Section removed from your watchlist');
    }
  };
  announceWatch();
}

/* ---- charts ---- */

const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function bars(rows, key = 'key') {
  if (!rows.length) return '<p class="empty">No crashes match the filters.</p>';
  const max = Math.max(...rows.map((r) => r.crashes), 1);
  return `<div class="bars" role="list">${rows
    .map(
      (r) => `<div class="bar-row" role="listitem">
      <span class="bar-label" title="${escapeHTML(r[key])}">${escapeHTML(r[key])}</span>
      <span class="bar-track"><span class="bar-fill" style="transform:scaleX(${(r.crashes / max).toFixed(3)})"></span></span>
      <span class="bar-value">${r.crashes}</span></div>`,
    )
    .join('')}</div>`;
}

function columns(years, bySeverity) {
  if (!years.length) return '<p class="empty">No crashes match the filters.</p>';
  const max = Math.max(...years.map((y) => y.crashes), 1);
  const colors = { Fatal: css('--ramp-4'), Injury: css('--ramp-3'), Unknown: css('--ramp-2') };
  return `<div class="columns" role="list">${years
    .map((y) => {
      const parts = bySeverity[y.key] || {};
      return `<div class="column" role="listitem" aria-label="${y.key}: ${y.crashes} crashes, ${y.fatalities} killed">
        <span class="column-value">${y.crashes}</span>
        <span class="column-stack" style="height:${((y.crashes / max) * 170).toFixed(0)}px">${['Fatal', 'Injury', 'Unknown']
          .filter((s) => parts[s])
          .map((s) => `<i style="flex:${parts[s]};background:${colors[s]}"></i>`)
          .join('')}</span>
        <span class="column-label">${y.key}</span></div>`;
    })
    .join('')}</div>
    <div class="chart-legend"><span><span class="swatch" data-sev="Fatal"></span>Fatal</span><span><span class="swatch" data-sev="Injury"></span>Injury</span></div>`;
}

async function loadCharts() {
  const ids = ['chart-year', 'chart-road', 'chart-collision', 'chart-vehicle', 'chart-zone'];
  ids.forEach((id) => $(id).classList.add('loading'));
  try {
    const [s, crashes] = await Promise.all([getJSON(`/api/summary${filterQuery()}`), getJSON(`/api/crashes${filterQuery()}`)]);
    const bySeverity = {};
    crashes.features.forEach(({ properties: p }) => {
      bySeverity[p.year] ??= {};
      bySeverity[p.year][p.severity] = (bySeverity[p.year][p.severity] || 0) + 1;
    });
    $('chart-year').innerHTML = columns(s.by_year, bySeverity);
    $('chart-road').innerHTML = bars(s.by_road.slice(0, 8));
    $('chart-collision').innerHTML = bars(s.by_collision);
    $('chart-vehicle').innerHTML = bars(s.by_vehicle.map((v) => ({ ...v, key: v.key === 'suv' ? 'SUV' : v.key[0].toUpperCase() + v.key.slice(1) })));
    $('chart-zone').innerHTML = bars(s.by_zone.map((z) => ({ ...z, key: `${z.key} (${z.area_km2} km²)` })));
    const n = activeFilterCount();
    $('chart-filter-note').textContent = n
      ? `Showing ${s.totals.crashes} crashes with ${n} filter${n > 1 ? 's' : ''} from the map applied.`
      : `Showing all ${s.totals.crashes} crashes, ${s.totals.fatalities} killed and ${s.totals.injuries} injured.`;
  } catch (err) {
    $('chart-filter-note').textContent = err.message;
  } finally {
    ids.forEach((id) => $(id).classList.remove('loading'));
  }
}

async function loadAnnual() {
  const rows = await getJSON('/api/annual');
  const max = Math.max(...rows.map((r) => r.accidents));
  const card = document.createElement('article');
  card.className = 'card chart-card wide';
  card.innerHTML = `<h3 class="card-title">Police-registered accidents in the territory</h3>
    <p class="chart-sub">Pakistan Bureau of Statistics, fiscal years. Not mapped: no locations are published.</p>
    <div class="chart"><div class="columns" role="list">${rows
      .map(
        (r) => `<div class="column" role="listitem" aria-label="${r.fiscal_year}: ${r.accidents} accidents, ${r.killed} killed">
        <span class="column-value">${r.accidents}</span>
        <span class="column-stack" style="height:${((r.accidents / max) * 170).toFixed(0)}px"><i style="flex:${r.fatal_accidents};background:var(--ramp-4)"></i><i style="flex:${r.nonfatal_accidents};background:var(--ramp-2)"></i></span>
        <span class="column-label">${r.fiscal_year}</span></div>`,
      )
      .join('')}</div>
    <div class="chart-legend"><span><span class="swatch swatch-r4"></span>Fatal accidents</span><span><span class="swatch swatch-r2"></span>Non-fatal</span></div></div>`;
  $('charts').append(card);
}

/* ---- data tables and endpoints ---- */

async function loadTables() {
  const counts = await getJSON('/api/tables').catch(() => ({}));
  $('table-list').innerHTML = TABLES.map(
    ([name, desc, key]) => `<div class="table-row"><code class="table-name">${name}</code><span class="table-desc">${desc}</span><span class="table-count">${counts[key] != null ? fmt.format(counts[key]) : ''}</span></div>`,
  ).join('');
}

function renderEndpoints() {
  $('endpoint-list').innerHTML = ENDPOINTS.map(
    ([method, path, desc, example]) => `<li class="endpoint"><span class="method">${method}</span>
      <div><code>${escapeHTML(path)}</code><p>${desc}</p></div>
      ${example ? `<a class="text-button" href="${example}" target="_blank" rel="noopener noreferrer">Try it<span class="visually-hidden">: ${escapeHTML(path)}, opens in a new tab</span></a>` : '<span class="text-button" aria-hidden="true"></span>'}</li>`,
  ).join('');
}

export function initSections() {
  renderEndpoints();
  loadRanking();
  loadCharts().then(() => loadAnnual().catch(() => {}));
  loadTables();
  let t = 0;
  onFilters(() => {
    window.clearTimeout(t);
    t = window.setTimeout(loadCharts, 300);
  });
}
