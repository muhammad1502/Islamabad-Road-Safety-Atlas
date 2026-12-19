import { getJSON, postJSON, filters, setFilters, onFilters, filterQuery, activeFilterCount, fmt, escapeHTML, formatDate, metres, reducedMotion } from './api.js';
import { ICONS, icon } from './icons.js';
import { pillGlide, holdToConfirm, withProgress, toast, hydrateIcons } from './ui.js';

const maplibregl = window.maplibregl;
maplibregl.setWorkerUrl('/vendor/maplibre/maplibre-gl-csp-worker.js');

const ICT_BOUNDS = [[72.8176, 33.4848], [73.3749, 33.8033]];
const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};
const SATELLITE = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    esri: {
      type: 'raster',
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      tileSize: 256,
      maxzoom: 19,
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
  },
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#1b1931' } }, { id: 'esri', type: 'raster', source: 'esri' }],
};

const INFRA = [
  ['Traffic signal', 'signal'], ['Pedestrian crossing', 'crossing'], ['Footbridge', 'footbridge'], ['Speed camera', 'camera'],
  ['Traffic calming', 'calming'], ['Street lamp', 'lamp'], ['Bus stop', 'bus'], ['Roundabout', 'roundabout'],
];
const FACILITIES = [['Hospital', 'hospital'], ['Police', 'police'], ['Fire station', 'fire']];
const SEVERITY_ORDER = ['Fatal', 'Injury', 'Unknown'];
const RISK_ORDER = ['Very high', 'High', 'Elevated', 'Recorded'];

const visible = {
  crashes: true, heatmap: false, hotspots: true, segments: true, blackspots: false, zones: true, boundary: true,
  infra: new Set(['Footbridge', 'Pedestrian crossing', 'Traffic signal']), facilities: new Set(),
};
const cache = {};
let map;
let basemap = 'streets';
let theme = 'light';
let popup;
let lastTab = 'layers';
let activeTool = null;
let toolState = {};
let watched = [];

const $ = (id) => document.getElementById(id);
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function palette() {
  return {
    r1: css('--ramp-1'), r2: css('--ramp-2'), r3: css('--ramp-3'), r4: css('--ramp-4'),
    text: css('--text'), bg: css('--bg'), panel: css('--panel-bg'), accent: css('--accent'), navy: '#1b1931', blush: '#e9bcb9',
  };
}
const severityColor = (c) => ['match', ['get', 'severity'], 'Fatal', c.r4, 'Injury', c.r3, c.r2];
const riskColor = (c) => ['match', ['get', 'risk_level'], 'Very high', c.r4, 'High', c.r3, 'Elevated', c.r2, c.r1];

/* ---- icons drawn into the map as images ---- */

async function iconImage(name, fill, stroke) {
  const size = 56;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = stroke;
  ctx.globalAlpha = 0.9;
  ctx.stroke();
  ctx.globalAlpha = 1;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  ctx.drawImage(img, 13, 13, 30, 30);
  return ctx.getImageData(0, 0, size, size);
}

let images = {};
async function buildImages() {
  const dark = theme === 'dark' || basemap === 'satellite';
  const fill = dark ? '#e9bcb9' : '#1b1931';
  const stroke = dark ? '#1b1931' : '#fdfaf9';
  const out = {};
  for (const [, name] of [...INFRA, ...FACILITIES]) out[`i-${name}`] = await iconImage(name, fill, stroke);
  out['i-alert'] = await iconImage('alert', '#ed9e59', '#1b1931');
  images = out;
}
function addImages() {
  for (const [id, data] of Object.entries(images)) {
    if (map.hasImage(id)) map.updateImage(id, data);
    else map.addImage(id, data, { pixelRatio: 2 });
  }
}

/* ---- data ---- */

const empty = { type: 'FeatureCollection', features: [] };
async function loadStatic() {
  const [boundary, zones, segments, hotspots, infra, facilities, blackspots] = await Promise.all([
    getJSON('/api/study-area'), getJSON('/api/zones'), getJSON('/api/segments'), getJSON('/api/hotspots'),
    getJSON('/api/infrastructure'), getJSON('/api/facilities'), getJSON('/api/blackspots'),
  ]);
  Object.assign(cache, { boundary, zones, segments, hotspots, infra, facilities, blackspots });
}

let crashSeq = 0;
async function loadCrashes() {
  const seq = ++crashSeq;
  $('explorer').classList.add('is-loading');
  try {
    const data = await getJSON(`/api/crashes${filterQuery()}`);
    if (seq !== crashSeq) return;
    cache.crashes = data;
    map?.getSource('crashes')?.setData(data);
    updateSubtitle();
  } catch (err) {
    toast(err.message);
  } finally {
    if (seq === crashSeq) $('explorer').classList.remove('is-loading');
  }
}

function updateSubtitle() {
  const f = cache.crashes?.features || [];
  const deaths = f.reduce((n, x) => n + (x.properties.fatalities || 0), 0);
  const n = activeFilterCount();
  $('panel-sub').innerHTML = `<strong>${fmt.format(f.length)}</strong> crashes, <strong>${fmt.format(deaths)}</strong> deaths${n ? `, ${n} filter${n > 1 ? 's' : ''} on` : ''}`;
}

/* ---- layers ---- */

function firstSymbolLayer() {
  return map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
}

function addOverlays() {
  tintBasemap();
  const c = palette();
  const below = firstSymbolLayer();
  const src = (id, data) => !map.getSource(id) && map.addSource(id, { type: 'geojson', data: data || empty });
  src('boundary', cache.boundary);
  src('zones', cache.zones);
  src('hotspots', cache.hotspots);
  src('segments', cache.segments);
  src('infra', cache.infra);
  src('facilities', cache.facilities);
  src('blackspots', cache.blackspots);
  src('crashes', cache.crashes);
  src('query', toolState.queryShape || empty);
  src('query-points', toolState.queryPoints || empty);
  addImages();

  const add = (layer, before) => !map.getLayer(layer.id) && map.addLayer(layer, before);
  add({ id: 'zones-line', type: 'line', source: 'zones', paint: { 'line-color': c.text, 'line-opacity': 0.35, 'line-width': 1, 'line-dasharray': [3, 2] } }, below);
  add({ id: 'boundary-line', type: 'line', source: 'boundary', paint: { 'line-color': c.r3, 'line-width': 2, 'line-opacity': 0.8 } }, below);
  add({
    id: 'hotspots-fill', type: 'fill', source: 'hotspots',
    paint: {
      'fill-color': ['step', ['coalesce', ['get', 'gi_z'], 0], 'rgba(0,0,0,0)', 1.65, c.r1, 1.96, c.r2, 2.58, c.r3],
      // Hexagons fade as you zoom in so the streets under them stay readable.
      'fill-opacity': ['interpolate', ['linear'], ['zoom'], 11, ['step', ['coalesce', ['get', 'gi_z'], 0], 0, 1.65, 0.38, 1.96, 0.45, 2.58, 0.52], 15, ['step', ['coalesce', ['get', 'gi_z'], 0], 0, 1.65, 0.12, 1.96, 0.15, 2.58, 0.18]],
    },
  }, below);
  add({ id: 'hotspots-line', type: 'line', source: 'hotspots', filter: ['>=', ['coalesce', ['get', 'gi_z'], 0], 1.65], paint: { 'line-color': c.r3, 'line-width': 0.8, 'line-opacity': 0.6 } }, below);
  add({ id: 'query-fill', type: 'fill', source: 'query', filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': c.accent, 'fill-opacity': 0.12 } }, below);
  add({ id: 'query-line', type: 'line', source: 'query', paint: { 'line-color': c.accent, 'line-width': 2, 'line-dasharray': [2, 1.5] } }, below);
  add({
    id: 'segments-casing', type: 'line', source: 'segments', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': c.bg, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 12], 'line-opacity': 0.9 },
  }, below);
  add({
    id: 'segments-line', type: 'line', source: 'segments', layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': riskColor(c), 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.5, 15, 8] },
  }, below);
  add({
    id: 'segments-watched', type: 'line', source: 'segments', filter: ['in', ['get', 'id'], ['literal', watched]],
    layout: { 'line-cap': 'round' }, paint: { 'line-color': c.accent, 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 7, 15, 16], 'line-opacity': 0.35 },
  }, 'segments-casing');
  add({
    id: 'crashes-heat', type: 'heatmap', source: 'crashes', maxzoom: 16,
    paint: {
      'heatmap-weight': ['match', ['get', 'severity'], 'Fatal', 1, 'Injury', 0.4, 0.15],
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 9, 1, 15, 2.5],
      'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 9, 18, 13, 36, 16, 60],
      // Eased ramp: extra stops so the colour change follows the density smoothly.
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(0,0,0,0)', 0.08, 'rgba(233,188,185,0.25)', 0.2, c.r1, 0.38, c.r2, 0.6, c.r3, 0.85, c.r4, 1, c.r4],
      'heatmap-opacity': 0.8,
    },
  });
  add({ id: 'infra-symbol', type: 'symbol', source: 'infra', minzoom: 11, layout: { 'icon-image': ['concat', 'i-', ['match', ['get', 'kind'], ...INFRA.flat(), 'signal']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.55, 16, 0.95], 'icon-allow-overlap': true } });
  add({ id: 'facilities-symbol', type: 'symbol', source: 'facilities', layout: { 'icon-image': ['concat', 'i-', ['match', ['get', 'kind'], ...FACILITIES.flat(), 'hospital']], 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 1], 'icon-allow-overlap': true } });
  add({ id: 'blackspots-symbol', type: 'symbol', source: 'blackspots', layout: { 'icon-image': 'i-alert', 'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.7, 16, 1.05], 'icon-allow-overlap': true } });
  add({
    id: 'crashes-circle', type: 'circle', source: 'crashes',
    paint: {
      'circle-color': severityColor(c),
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['+', 3.5, ['*', 0.8, ['coalesce', ['get', 'fatalities'], 0]]], 15, ['+', 8, ['*', 1.6, ['coalesce', ['get', 'fatalities'], 0]]]],
      'circle-stroke-color': c.bg, 'circle-stroke-width': 1.5, 'circle-opacity': 0.92,
    },
  });
  add({ id: 'query-points', type: 'circle', source: 'query-points', paint: { 'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': c.accent, 'circle-stroke-width': 2.5 } });
  add({ id: 'crashes-selected', type: 'circle', source: 'crashes', filter: ['==', ['get', 'id'], -1], paint: { 'circle-radius': 16, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-color': c.text, 'circle-stroke-width': 2.5 } });
  applyVisibility();
}

function recolor() {
  if (!map?.getLayer('crashes-circle')) return;
  const c = palette();
  map.setPaintProperty('crashes-circle', 'circle-color', severityColor(c));
  map.setPaintProperty('crashes-circle', 'circle-stroke-color', c.bg);
  map.setPaintProperty('segments-line', 'line-color', riskColor(c));
  map.setPaintProperty('segments-casing', 'line-color', c.bg);
  map.setPaintProperty('zones-line', 'line-color', c.text);
  map.setPaintProperty('boundary-line', 'line-color', c.r3);
  map.setPaintProperty('hotspots-fill', 'fill-color', ['step', ['coalesce', ['get', 'gi_z'], 0], 'rgba(0,0,0,0)', 1.65, c.r1, 1.96, c.r2, 2.58, c.r3]);
  map.setPaintProperty('hotspots-line', 'line-color', c.r3);
  map.setPaintProperty('query-fill', 'fill-color', c.accent);
  map.setPaintProperty('query-line', 'line-color', c.accent);
  map.setPaintProperty('query-points', 'circle-stroke-color', c.accent);
  map.setPaintProperty('segments-watched', 'line-color', c.accent);
  map.setPaintProperty('crashes-selected', 'circle-stroke-color', c.text);
  map.setPaintProperty('crashes-heat', 'heatmap-color', ['interpolate', ['linear'], ['heatmap-density'],
    0, 'rgba(0,0,0,0)', 0.08, 'rgba(233,188,185,0.25)', 0.2, c.r1, 0.38, c.r2, 0.6, c.r3, 0.85, c.r4, 1, c.r4]);
  renderLegend();
}

const LAYER_GROUPS = {
  crashes: ['crashes-circle', 'crashes-selected'], heatmap: ['crashes-heat'], hotspots: ['hotspots-fill', 'hotspots-line'],
  segments: ['segments-casing', 'segments-line', 'segments-watched'], blackspots: ['blackspots-symbol'], zones: ['zones-line'], boundary: ['boundary-line'],
};
function applyVisibility() {
  if (!map?.getLayer('crashes-circle')) return;
  for (const [key, ids] of Object.entries(LAYER_GROUPS)) {
    ids.forEach((id) => map.setLayoutProperty(id, 'visibility', visible[key] ? 'visible' : 'none'));
  }
  map.setFilter('infra-symbol', ['in', ['get', 'kind'], ['literal', [...visible.infra]]]);
  map.setLayoutProperty('infra-symbol', 'visibility', visible.infra.size ? 'visible' : 'none');
  map.setFilter('facilities-symbol', ['in', ['get', 'kind'], ['literal', [...visible.facilities]]]);
  map.setLayoutProperty('facilities-symbol', 'visibility', visible.facilities.size ? 'visible' : 'none');
  renderLegend();
}

/* ---- basemap and theme ---- */

function styleFor() {
  return basemap === 'satellite' ? SATELLITE : STYLES[theme];
}
// Tint the basemap towards the project palette, so the map sits in the same hues as the page.
const TINT = {
  light: { background: '#fbf7f6', water: '#e2dbe6', park: '#eee8e3', landuse_park: '#eee8e3', landcover_wood: '#eee8e3' },
  dark: { background: '#12102a', water: '#1d1a3a', landuse_residential: '#16142e', landuse_park: '#1a1834', landcover_wood: '#1a1834', building: '#151329' },
};
function tintBasemap() {
  if (basemap !== 'streets') return;
  for (const [id, color] of Object.entries(TINT[theme])) {
    const layer = map.getLayer(id);
    if (layer) map.setPaintProperty(id, layer.type === 'background' ? 'background-color' : 'fill-color', color);
  }
}
async function setBasemap() {
  await buildImages();
  map.setStyle(styleFor(), { diff: false });
  map.once('style.load', addOverlays);
}

/* ---- popups and selection ---- */

function badge(level) {
  const cls = level.toLowerCase().replace(/\s+/g, '-');
  return `<span class="badge badge-${['Fatal', 'Injury', 'Unknown'].includes(level) ? level : cls}">${escapeHTML(level)}</span>`;
}
function people(p) {
  const parts = [];
  if (p.fatalities != null) parts.push(`${p.fatalities} killed`);
  if (p.injuries != null) parts.push(`${p.injuries} injured`);
  return parts.join(', ') || 'Casualties not reported';
}

function crashPopup(p) {
  return `<p class="popup-title">${escapeHTML(p.landmark || p.location)}</p>
    <p class="popup-meta">${formatDate(p.date)}${p.road ? `, ${escapeHTML(p.road)}` : ''}</p>
    <div class="popup-row">${badge(p.severity)}<span class="popup-meta">${people(p)}</span></div>
    <div class="popup-actions"><button class="text-button" type="button" data-crash="${p.id}">See distances and source</button></div>`;
}

const POPUPS = {
  'crashes-circle': crashPopup,
  'segments-line': (p) => `<p class="popup-title">${escapeHTML(p.road)}</p>
    <p class="popup-meta">${Math.round(p.length_m)} m section, ${escapeHTML(p.road_class)} road</p>
    <div class="popup-row">${badge(p.risk_level)}<span class="popup-meta">Score ${p.score}, ${p.crashes} crash${p.crashes === 1 ? '' : 'es'}, ${p.fatalities} killed</span></div>
    <p class="popup-meta">Within 60 m: ${p.crossings_nearby} crossing${p.crossings_nearby === 1 ? '' : 's'} or footbridges, ${p.signals_nearby} signal${p.signals_nearby === 1 ? '' : 's'}</p>`,
  'hotspots-fill': (p) => `<p class="popup-title">${p.confidence ? `Hot spot, ${p.confidence} confidence` : 'Hexagon'}</p>
    <p class="popup-meta">Gi* z-score ${p.gi_z ?? 'n/a'}. ${p.crashes} crash${p.crashes === 1 ? '' : 'es'} inside, severity score ${p.score}.</p>`,
  'infra-symbol': (p) => `<p class="popup-title">${escapeHTML(p.name || p.kind)}</p>
    <p class="popup-meta">${escapeHTML(p.kind)}${p.detail ? `, ${escapeHTML(p.detail)}` : ''}</p>
    <div class="popup-actions"><a class="text-button" href="${p.osm}" target="_blank" rel="noopener noreferrer">View on OpenStreetMap<span class="visually-hidden">, opens in a new tab</span></a></div>`,
  'facilities-symbol': (p) => `<p class="popup-title">${escapeHTML(p.name)}</p><p class="popup-meta">${escapeHTML(p.kind)}${p.emergency ? ', emergency department' : ''}</p>`,
  'blackspots-symbol': (p) => `<p class="popup-title">${escapeHTML(p.name)}</p>
    <p class="popup-meta">${escapeHTML(p.reason || '')}</p>
    <div class="popup-actions"><a class="text-button" href="${escapeHTML(p.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(p.source_name)}${p.source_date ? `, ${escapeHTML(p.source_date)}` : ''}<span class="visually-hidden">, opens in a new tab</span></a></div>`,
};
const CLICKABLE = ['crashes-circle', 'blackspots-symbol', 'facilities-symbol', 'infra-symbol', 'segments-line', 'hotspots-fill'];

function onMapClick(e) {
  if (activeTool === 'distance') return runNearby(e.lngLat);
  if (activeTool === 'area') return addVertex(e.lngLat);
  const layers = CLICKABLE.filter((id) => map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== 'none');
  const hit = map.queryRenderedFeatures(e.point, { layers })[0];
  if (!hit) return;
  popup?.remove();
  popup = new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false }).setLngLat(hit.geometry.type === 'Point' ? hit.geometry.coordinates : e.lngLat)
    .setHTML(POPUPS[hit.layer.id](hit.properties)).addTo(map);
  if (hit.layer.id === 'crashes-circle') map.setFilter('crashes-selected', ['==', ['get', 'id'], hit.properties.id]);
}

/* ---- results panel ---- */

function showResult(html) {
  const view = $('view-result');
  document.querySelectorAll('.panel-body[role="tabpanel"]').forEach((p) => (p.hidden = true));
  view.innerHTML = html;
  view.hidden = false;
  hydrateIcons(view);
  view.scrollTop = 0;
  view.querySelector('[data-back]')?.addEventListener('click', closeResult);
  view.focus({ preventScroll: true });
}
function closeResult() {
  $('view-result').hidden = true;
  selectTab(lastTab, false);
}

function crashList(features, extraKey) {
  if (!features.length) return '<p class="empty">No reported crash matches.</p>';
  return `<ul class="result-list">${features
    .slice(0, 60)
    .map(({ properties: p }) => `<li><button class="result-item" type="button" data-crash="${p.id}" data-lng="${p.lng ?? ''}">
      <span class="swatch" data-sev="${p.severity}"></span>
      <span><span class="result-title">${escapeHTML(p.landmark || p.location)}</span>
      <span class="result-meta">${formatDate(p.date)}, ${people(p)}</span></span>
      <span class="result-side">${extraKey && p[extraKey] != null ? metres(p[extraKey]) : escapeHTML(p.severity)}</span></button></li>`)
    .join('')}</ul>`;
}

async function showCrash(id) {
  const f = await getJSON(`/api/crashes/${id}`);
  const p = f.properties;
  map.setFilter('crashes-selected', ['==', ['get', 'id'], p.id]);
  map.flyTo({ center: f.geometry.coordinates, zoom: Math.max(map.getZoom(), 14), duration: reducedMotion() ? 0 : 900 });
  const near = (x, label) => (x?.metres != null ? `<div><dt>${label}</dt><dd>${metres(x.metres)}</dd></div>` : '');
  showResult(`
    <div class="result-head"><p class="panel-title">${escapeHTML(p.landmark || p.location)}</p>
      <button class="icon-button" type="button" data-back aria-label="Back to the panel" data-icon="close"></button></div>
    <p class="panel-sub">${formatDate(p.date)}${p.road ? `, ${escapeHTML(p.road)}` : ''}${p.zone ? `, ${escapeHTML(p.zone)}` : ''}</p>
    <div class="popup-row">${badge(p.severity)}</div>
    <dl class="kv">
      <div><dt>Killed</dt><dd>${p.fatalities ?? 'n/a'}</dd></div>
      <div><dt>Injured</dt><dd>${p.injuries ?? 'n/a'}</dd></div>
      ${near(p.nearest_hospital, 'Nearest hospital')}
      ${near(p.nearest_crossing, 'Nearest crossing')}
      ${near(p.nearest_signal, 'Nearest signal')}
      ${p.segment ? `<div><dt>Road section</dt><dd>${escapeHTML(p.segment.risk_level)}</dd></div>` : ''}
    </dl>
    ${p.headline ? `<blockquote class="quote">“${escapeHTML(p.headline)}”</blockquote>` : ''}
    <dl class="detail-rows">
      <div><dt>Reported as</dt><dd>${escapeHTML(p.location)}</dd></div>
      ${p.collision_type ? `<div><dt>Type</dt><dd>${escapeHTML(p.collision_type)}${p.collision_detail ? `, ${escapeHTML(p.collision_detail)}` : ''}</dd></div>` : ''}
      ${p.vehicles ? `<div><dt>Vehicles</dt><dd>${escapeHTML(p.vehicles)}</dd></div>` : ''}
      ${p.nearest_hospital?.name ? `<div><dt>Hospital</dt><dd>${escapeHTML(p.nearest_hospital.name)}</dd></div>` : ''}
      <div><dt>Placed by</dt><dd>${escapeHTML(p.placement)}</dd></div>
      <div><dt>Source</dt><dd><a href="${escapeHTML(p.source_url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(p.source_name)}<span class="visually-hidden">, opens in a new tab</span></a></dd></div>
    </dl>
    ${sqlBlock(`SELECT name, ST_Distance(f.geom::geography, c.geom::geography)
FROM emergency_facilities f
WHERE kind = 'Hospital'
ORDER BY f.geom <-> c.geom
LIMIT 1;`)}`);
}

/* ---- tools: the spatial queries ---- */

const TOOLS = [
  { id: 'distance', icon: 'distance', name: 'Within a distance', desc: 'Click the map to see crashes, safety features and hospitals around that point.', sql: 'ST_DWithin + ST_Distance' },
  { id: 'area', icon: 'area', name: 'Inside an area', desc: 'Draw a shape to count what falls inside it.', sql: 'ST_Intersects' },
  { id: 'zone', icon: 'map', name: 'By CDA zone', desc: 'Pick a planning zone to filter everything to it.', sql: 'ST_Intersects' },
  { id: 'corridor', icon: 'corridor', name: 'Along a road', desc: 'Buffer a road and find the crashes inside the corridor.', sql: 'ST_Buffer + ST_Intersects' },
  { id: 'gaps', icon: 'gaps', name: 'Crossing gaps', desc: 'Pedestrian crashes far from any crossing or footbridge.', sql: 'ST_Distance' },
];

const SQL = {
  distance: `SELECT c.*,
  ST_Distance(c.geom::geography, :point::geography) AS metres
FROM crashes c
WHERE ST_DWithin(c.geom::geography, :point::geography, :radius)
ORDER BY metres;`,
  area: `SELECT c.*
FROM crashes c
WHERE ST_Intersects(c.geom, ST_GeomFromGeoJSON(:polygon));`,
  zone: `SELECT c.*
FROM crashes c
JOIN zones z ON ST_Intersects(z.geom, c.geom)
WHERE z.id = :zone;`,
  corridor: `WITH corridor AS (
  SELECT ST_Buffer(ST_Union(geom)::geography, :width) AS g
  FROM roads WHERE name = :road)
SELECT c.* FROM crashes c, corridor
WHERE ST_Intersects(c.geom::geography, corridor.g);`,
  gaps: `SELECT c.*, (
  SELECT ST_Distance(i.geom::geography, c.geom::geography)
  FROM safety_infrastructure i
  WHERE i.kind IN ('Pedestrian crossing', 'Footbridge')
  ORDER BY i.geom <-> c.geom LIMIT 1) AS nearest_m
FROM crashes c
WHERE c.collision_type ILIKE '%pedestrian%';`,
};

function highlightSQL(sql) {
  return escapeHTML(sql)
    .replace(/\b(SELECT|FROM|WHERE|JOIN|ON|ORDER BY|LIMIT|WITH|AS|AND|IN|ILIKE)\b/g, '<span class="kw">$1</span>')
    .replace(/\b(ST_\w+)/g, '<span class="fn">$1</span>');
}
function sqlBlock(sql) {
  return `<details class="sql-block"><summary>${icon('code', 15)}Show the SQL</summary><pre class="sql"><code>${highlightSQL(sql)}</code></pre></details>`;
}

function circle(lng, lat, radius) {
  const pts = [];
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2;
    pts.push([lng + (Math.cos(a) * radius) / kx, lat + (Math.sin(a) * radius) / 110540]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} };
}

function setQuery(shape, points) {
  toolState.queryShape = shape ? { type: 'FeatureCollection', features: [].concat(shape) } : empty;
  toolState.queryPoints = points || empty;
  map.getSource('query')?.setData(toolState.queryShape);
  map.getSource('query-points')?.setData(toolState.queryPoints);
}

function status(text) {
  const el = $('map-status');
  el.hidden = !text;
  el.textContent = text || '';
}

function renderTools() {
  $('tool-list').innerHTML = TOOLS.map(
    (t) => `<button class="tool" type="button" aria-pressed="false" data-tool="${t.id}">
      <span class="tool-icon">${icon(t.icon, 20)}</span>
      <span><span class="tool-name">${t.name}</span><span class="tool-desc">${t.desc}</span><span class="tool-sql">${t.sql}</span></span></button>`,
  ).join('');
  $('tool-list').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tool]');
    if (b) setTool(activeTool === b.dataset.tool ? null : b.dataset.tool);
  });
}

function setTool(id) {
  activeTool = id;
  popup?.remove();
  toolState = { queryShape: empty, queryPoints: empty };
  setQuery(null, null);
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === id)));
  map.getCanvas().style.cursor = id === 'distance' || id === 'area' ? 'crosshair' : '';
  id === 'area' ? map.doubleClickZoom.disable() : map.doubleClickZoom.enable();
  const o = $('tool-options');
  status('');
  if (!id) {
    o.innerHTML = '';
    return;
  }
  const opts = {
    distance: `<p class="hint">Click anywhere on the map. Everything within the radius is read from PostGIS.</p>
      <div class="field"><label for="t-radius">Radius <span class="range-value" id="t-radius-out">500 m</span></label>
      <input class="range" id="t-radius" type="range" min="100" max="3000" step="50" value="500"></div>`,
    area: `<p class="hint">Click the map to add corners, then finish. Double-click also finishes.</p>
      <div class="button-group button-pair"><button class="button button-secondary" type="button" id="t-undo" data-icon-lead="reset">Undo corner</button>
      <button class="button" type="button" id="t-finish" data-icon-lead="area" disabled>Find inside<span class="progress" aria-hidden="true"></span></button></div>`,
    zone: `<div class="field"><label for="t-zone">CDA zone</label><select class="select" id="t-zone"><option value="">Choose a zone</option>${(cache.zones?.features || [])
      .map((f) => `<option value="${f.properties.id}">${escapeHTML(f.properties.name)} (${f.properties.crashes} crashes, ${f.properties.area_km2} km²)</option>`).join('')}</select></div>`,
    corridor: `<div class="field"><label for="t-road">Road</label><select class="select" id="t-road"><option value="">Choose a road</option>${(cache.roads || [])
      .map((r) => `<option>${escapeHTML(r.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="t-width">Corridor width each side <span class="range-value" id="t-width-out">150 m</span></label>
      <input class="range" id="t-width" type="range" min="50" max="500" step="25" value="150"></div>
      <button class="button button-block" type="button" id="t-run-corridor" data-icon-lead="corridor">Find crashes<span class="progress" aria-hidden="true"></span></button>`,
    gaps: `<div class="field"><label for="t-gap">At least this far from a crossing <span class="range-value" id="t-gap-out">200 m</span></label>
      <input class="range" id="t-gap" type="range" min="50" max="1500" step="50" value="200"></div>
      <button class="button button-block" type="button" id="t-run-gaps" data-icon-lead="gaps">Find gaps<span class="progress" aria-hidden="true"></span></button>`,
  }[id];
  o.innerHTML = `<div class="tool-options">${opts}${sqlBlock(SQL[id])}</div>`;
  hydrateIcons(o);
  const range = (inputId, outId, after) => {
    const input = $(inputId);
    input?.addEventListener('input', () => {
      $(outId).textContent = `${input.value} m`;
      after?.();
    });
  };
  if (id === 'distance') {
    status('Click the map to place the centre');
    range('t-radius', 't-radius-out', () => toolState.center && runNearby(toolState.center, true));
  }
  if (id === 'area') {
    status('Click to add corners');
    toolState.vertices = [];
    $('t-undo').addEventListener('click', () => {
      toolState.vertices.pop();
      drawArea();
    });
    $('t-finish').addEventListener('click', runWithin);
  }
  if (id === 'zone') {
    $('t-zone').value = filters.zone;
    $('t-zone').addEventListener('change', (e) => {
      const zid = e.target.value;
      $('f-zone').value = zid;
      setFilters({ zone: zid });
      const f = cache.zones.features.find((z) => String(z.properties.id) === zid);
      if (f) fitGeometry(f.geometry);
    });
  }
  if (id === 'corridor') {
    range('t-width', 't-width-out');
    $('t-run-corridor').addEventListener('click', runCorridor);
  }
  if (id === 'gaps') {
    range('t-gap', 't-gap-out');
    $('t-run-gaps').addEventListener('click', runGaps);
  }
}

async function runNearby(lngLat, quiet) {
  toolState.center = lngLat;
  const radius = Number($('t-radius')?.value || 500);
  setQuery(circle(lngLat.lng, lngLat.lat, radius), null);
  status('');
  try {
    const data = await getJSON(`/api/nearby${filterQuery({ lat: lngLat.lat.toFixed(6), lng: lngLat.lng.toFixed(6), radius, bbox: '' })}`);
    setQuery(circle(lngLat.lng, lngLat.lat, radius), data);
    const q = data.query;
    const deaths = data.features.reduce((n, f) => n + (f.properties.fatalities || 0), 0);
    if (!quiet) map.fitBounds(bboxOf(toolState.queryShape.features[0].geometry), { padding: 60, maxZoom: 15, duration: reducedMotion() ? 0 : 700 });
    showResult(`
      <div class="result-head"><p class="panel-title">Within ${metres(radius)}</p>
        <button class="icon-button" type="button" data-back aria-label="Back to the tools" data-icon="close"></button></div>
      <p class="panel-sub">${q.inside_study_area ? 'Inside' : 'Outside'} Islamabad Capital Territory. Drag the radius in Tools to change it.</p>
      <dl class="kv">
        <div><dt>Crashes</dt><dd>${data.features.length}</dd></div>
        <div><dt>Killed</dt><dd>${deaths}</dd></div>
        ${q.nearest_hospitals[0] ? `<div><dt>Nearest hospital</dt><dd>${metres(q.nearest_hospitals[0].metres)}</dd></div>` : ''}
        <div><dt>Risky sections</dt><dd>${q.risky_segments.length}</dd></div>
      </dl>
      <p class="group-label stack-top">Safety features in the circle</p>
      <ul class="chips">${q.infrastructure.length ? q.infrastructure.map((i) => `<li class="chip">${i.count} ${escapeHTML(i.kind.toLowerCase())}${i.count === 1 ? '' : 's'}</li>`).join('') : '<li class="hint">None mapped in OpenStreetMap.</li>'}</ul>
      <p class="group-label stack-top">Nearest hospitals (ST_Distance)</p>
      <ul class="result-list">${q.nearest_hospitals.map((h) => `<li class="result-item"><span class="swatch" data-kind="hospital"></span><span class="result-title">${escapeHTML(h.name)}</span><span class="result-side">${metres(h.metres)}</span></li>`).join('')}</ul>
      <p class="group-label stack-top">Crashes, nearest first</p>
      ${crashList(data.features, 'distance_m')}
      ${sqlBlock(SQL.distance)}`);
  } catch (err) {
    toast(err.message);
  }
}

function drawArea() {
  const v = toolState.vertices;
  const features = v.map((p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: {} }));
  if (v.length >= 2) features.push({ type: 'Feature', geometry: v.length >= 3 ? { type: 'Polygon', coordinates: [[...v, v[0]]] } : { type: 'LineString', coordinates: v }, properties: {} });
  setQuery(features.filter((f) => f.geometry.type !== 'Point'), { type: 'FeatureCollection', features });
  const finish = $('t-finish');
  if (finish) finish.disabled = v.length < 3;
  status(v.length < 3 ? `Click to add corners (${v.length} of at least 3)` : 'Finish to run the query');
}
function addVertex(lngLat) {
  toolState.vertices.push([+lngLat.lng.toFixed(6), +lngLat.lat.toFixed(6)]);
  drawArea();
}

async function runWithin() {
  const v = toolState.vertices;
  if (!v || v.length < 3) return;
  const polygon = { type: 'Polygon', coordinates: [[...v, v[0]]] };
  try {
    const data = await withProgress($('t-finish'), () => postJSON(`/api/within${filterQuery({ bbox: '' })}`, { geometry: polygon }));
    status('');
    setQuery({ type: 'Feature', geometry: polygon, properties: {} }, data);
    const q = data.query;
    const deaths = data.features.reduce((n, f) => n + (f.properties.fatalities || 0), 0);
    showResult(`
      <div class="result-head"><p class="panel-title">Inside the area</p>
        <button class="icon-button" type="button" data-back aria-label="Back to the tools" data-icon="close"></button></div>
      <p class="panel-sub">${q.area_km2} km², ${q.road_km} km of main road</p>
      <dl class="kv">
        <div><dt>Crashes</dt><dd>${data.features.length}</dd></div>
        <div><dt>Killed</dt><dd>${deaths}</dd></div>
        <div><dt>Risky sections</dt><dd>${q.risky_segments}</dd></div>
        <div><dt>Risky road</dt><dd>${q.risky_length_km} <small>km</small></dd></div>
      </dl>
      <p class="group-label stack-top">Safety features inside</p>
      <ul class="chips">${q.infrastructure.length ? q.infrastructure.map((i) => `<li class="chip">${i.count} ${escapeHTML(i.kind.toLowerCase())}${i.count === 1 ? '' : 's'}</li>`).join('') : '<li class="hint">None mapped in OpenStreetMap.</li>'}</ul>
      <p class="group-label stack-top">Crashes</p>
      ${crashList(data.features)}
      ${sqlBlock(SQL.area)}`);
  } catch (err) {
    toast(err.message);
  }
}

async function runCorridor() {
  const road = $('t-road').value;
  if (!road) return toast('Choose a road first');
  const width = $('t-width').value;
  try {
    const data = await withProgress($('t-run-corridor'), () => getJSON(`/api/corridor${filterQuery({ name: road, width, bbox: '' })}`));
    const q = data.query;
    setQuery({ type: 'Feature', geometry: q.buffer, properties: {} }, data);
    fitGeometry(q.buffer);
    showResult(`
      <div class="result-head"><p class="panel-title">${escapeHTML(road)}</p>
        <button class="icon-button" type="button" data-back aria-label="Back to the tools" data-icon="close"></button></div>
      <p class="panel-sub">${q.length_km} km of road, buffered ${q.width_m} m each side</p>
      <dl class="kv">
        <div><dt>Crashes in corridor</dt><dd>${q.crashes}</dd></div>
        <div><dt>Fatal</dt><dd>${q.fatal_crashes}</dd></div>
        <div><dt>Per 10 km</dt><dd>${q.crashes_per_10km}</dd></div>
        <div><dt>Corridor length</dt><dd>${q.length_km} <small>km</small></dd></div>
      </dl>
      ${crashList(data.features)}
      ${sqlBlock(SQL.corridor)}`);
  } catch (err) {
    toast(err.message);
  }
}

async function runGaps() {
  const min = $('t-gap').value;
  try {
    const data = await withProgress($('t-run-gaps'), () => getJSON(`/api/gaps${filterQuery({ min_distance: min, bbox: '' })}`));
    setQuery(null, data);
    if (data.features.length) fitPoints(data.features);
    showResult(`
      <div class="result-head"><p class="panel-title">Crossing gaps</p>
        <button class="icon-button" type="button" data-back aria-label="Back to the tools" data-icon="close"></button></div>
      <p class="panel-sub"><strong>${data.features.length}</strong> of ${data.query.pedestrian_crashes} pedestrian crashes happened more than ${metres(Number(min))} from a mapped crossing or footbridge.</p>
      ${crashList(data.features, 'nearest_crossing_m')}
      ${sqlBlock(SQL.gaps)}`);
  } catch (err) {
    toast(err.message);
  }
}

/* ---- geometry helpers ---- */

function bboxOf(geometry) {
  const flat = JSON.stringify(geometry.coordinates).match(/-?\d+\.?\d*/g).map(Number);
  let w = 180, s = 90, e = -180, n = -90;
  for (let i = 0; i < flat.length; i += 2) {
    w = Math.min(w, flat[i]); e = Math.max(e, flat[i]);
    s = Math.min(s, flat[i + 1]); n = Math.max(n, flat[i + 1]);
  }
  return [[w, s], [e, n]];
}
function fitGeometry(geometry) {
  map.fitBounds(bboxOf(geometry), { padding: 48, maxZoom: 15, duration: reducedMotion() ? 0 : 800 });
}
function fitPoints(features) {
  fitGeometry({ coordinates: features.map((f) => f.geometry.coordinates) });
}

export function flyToSearchResult(r) {
  document.getElementById('map').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
  if (r.bounds) map.fitBounds([[r.bounds[0], r.bounds[1]], [r.bounds[2], r.bounds[3]]], { padding: 60, maxZoom: 16, duration: reducedMotion() ? 0 : 900 });
  else {
    map.flyTo({ center: [r.lng, r.lat], zoom: 15.5, duration: reducedMotion() ? 0 : 900 });
    const el = document.createElement('div');
    el.className = 'pulse';
    const marker = new maplibregl.Marker({ element: el }).setLngLat([r.lng, r.lat]).addTo(map);
    window.setTimeout(() => marker.remove(), 4000);
  }
}

export function showLayer(key) {
  visible[key] = true;
  const input = document.querySelector(`[data-layer="${key}"]`);
  if (input) input.checked = true;
  applyVisibility();
}

export function focusSegment(seg) {
  map.fitBounds([[seg.bounds[0], seg.bounds[1]], [seg.bounds[2], seg.bounds[3]]], { padding: 120, maxZoom: 16, duration: reducedMotion() ? 0 : 900 });
  popup?.remove();
  popup = new maplibregl.Popup({ maxWidth: '300px', focusAfterOpen: false }).setLngLat([seg.lng, seg.lat])
    .setHTML(POPUPS['segments-line']({ ...seg, road: seg.road_name })).addTo(map);
}

/* ---- panel: tabs, layers, filters, legend ---- */

function selectTab(name, focus = true) {
  lastTab = name;
  $('view-result').hidden = true;
  document.querySelectorAll('[role="tab"]').forEach((t) => {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(t.getAttribute('aria-controls')).hidden = !on;
    if (on && focus) t.focus();
  });
  glideTabs?.();
}
let glideTabs;

function layerRow(key, label, swatch, count, checked) {
  return `<label class="toggle-row"><span class="swatch-wrap">${swatch}</span><span class="label">${label}</span>${count != null ? `<span class="count">${fmt.format(count)}</span>` : ''}
    <input class="switch" type="checkbox" data-layer="${key}" ${checked ? 'checked' : ''}></label>`;
}
function renderLayerList() {
  const count = (fc, kind) => fc?.features.filter((f) => f.properties.kind === kind).length ?? 0;
  const hot = cache.hotspots?.features.filter((f) => (f.properties.gi_z ?? 0) >= 1.96).length;
  const risky = cache.segments?.features.length;
  $('layer-list').outerHTML = `
    <div class="group" id="layer-list">
      <p class="group-label">Crashes and risk</p>
      ${layerRow('crashes', 'Reported crashes', '<span class="swatch" data-sev="Fatal"></span>', cache.crashes?.features.length, visible.crashes)}
      ${layerRow('heatmap', 'Crash density', '<span class="swatch swatch-heat"></span>', null, visible.heatmap)}
      ${layerRow('hotspots', 'Hot spots (Gi*, 95%)', '<span class="swatch swatch-hex"></span>', hot, visible.hotspots)}
      ${layerRow('segments', 'Risky road sections', '<span class="swatch swatch-line"></span>', risky, visible.segments)}
      ${layerRow('blackspots', 'Named black spots', `<span class="swatch-icon swatch-alert">${icon('alert', 14)}</span>`, cache.blackspots?.features.length, visible.blackspots)}
    </div>
    <div class="group">
      <p class="group-label">Safety infrastructure</p>
      ${INFRA.map(([kind, ic]) => layerRow(`infra:${kind}`, kind, `<span class="swatch-icon">${icon(ic, 14)}</span>`, count(cache.infra, kind), visible.infra.has(kind))).join('')}
    </div>
    <div class="group">
      <p class="group-label">Emergency services</p>
      ${FACILITIES.map(([kind, ic]) => layerRow(`fac:${kind}`, kind === 'Police' ? 'Police stations' : `${kind}s`, `<span class="swatch-icon">${icon(ic, 14)}</span>`, count(cache.facilities, kind), visible.facilities.has(kind))).join('')}
    </div>
    <div class="group">
      <p class="group-label">Boundaries</p>
      ${layerRow('zones', 'CDA zones', '<span class="swatch swatch-dash"></span>', cache.zones?.features.length, visible.zones)}
      ${layerRow('boundary', 'Territory boundary', '<span class="swatch swatch-line swatch-boundary"></span>', null, visible.boundary)}
    </div>`;
}

function onLayerToggle(e) {
  const input = e.target.closest('[data-layer]');
  if (!input) return;
  const key = input.dataset.layer;
  if (key.startsWith('infra:')) visible.infra[input.checked ? 'add' : 'delete'](key.slice(6));
  else if (key.startsWith('fac:')) visible.facilities[input.checked ? 'add' : 'delete'](key.slice(4));
  else visible[key] = input.checked;
  applyVisibility();
}

function renderLegend() {
  const c = palette();
  const blocks = [];
  if (visible.crashes) {
    blocks.push(`<div class="legend-block"><p class="legend-title">Crash severity</p>${SEVERITY_ORDER.slice(0, 2)
      .map((s) => `<p class="legend-row"><span class="swatch" style="background:${s === 'Fatal' ? c.r4 : c.r3}"></span>${s}</p>`).join('')}<p class="legend-row">Larger dot, more deaths</p></div>`);
  }
  if (visible.segments) {
    blocks.push(`<div class="legend-block"><p class="legend-title">Road section risk</p>${RISK_ORDER.filter((r) => r !== 'Elevated')
      .map((r) => `<p class="legend-row"><span class="swatch swatch-line" style="background:${{ 'Very high': c.r4, High: c.r3, Recorded: c.r1 }[r]}"></span>${r}</p>`).join('')}</div>`);
  }
  if (visible.hotspots || visible.heatmap) {
    blocks.push(`<div class="legend-block"><p class="legend-title">${visible.hotspots ? 'Hot spot confidence' : 'Crash density'}</p>
      <div class="legend-ramp" style="background:linear-gradient(90deg, ${c.r1}, ${c.r2} 40%, ${c.r3} 72%, ${c.r4})"></div>
      <p class="legend-ends"><span>${visible.hotspots ? '90%' : 'Low'}</span><span>${visible.hotspots ? '99%' : 'High'}</span></p></div>`);
  }
  const legend = $('legend');
  // On small screens the legend starts folded so it does not cover the map.
  const open = legend.dataset.open ?? String(!window.matchMedia('(max-width: 834px)').matches);
  legend.innerHTML = blocks.length
    ? `<details ${open === 'true' ? 'open' : ''}><summary>${icon('layers', 15)}Legend</summary><div class="legend-body">${blocks.join('')}</div></details>`
    : '';
  legend.querySelector('details')?.addEventListener('toggle', (e) => (legend.dataset.open = String(e.target.open)));
}

async function initFilters() {
  const opts = await getJSON('/api/options');
  cache.options = opts;
  const years = [];
  for (let y = opts.years[0]; y <= opts.years[1]; y++) years.push(y);
  $('f-from').innerHTML = `<option value="">Earliest</option>${years.map((y) => `<option>${y}</option>`).join('')}`;
  $('f-to').innerHTML = `<option value="">Latest</option>${years.map((y) => `<option>${y}</option>`).join('')}`;
  $('f-road').insertAdjacentHTML('beforeend', opts.roads.map((r) => `<option>${escapeHTML(r)}</option>`).join(''));
  $('f-collision').insertAdjacentHTML('beforeend', opts.collisions.map((r) => `<option>${escapeHTML(r)}</option>`).join(''));
  $('f-zone').insertAdjacentHTML('beforeend', opts.zones.map((z) => `<option value="${z.id}">${escapeHTML(z.name)}</option>`).join(''));
  $('severity-chips').innerHTML = opts.severities
    .map((s) => `<button class="chip" type="button" aria-pressed="false" data-sev-chip="${s}"><span class="swatch" data-sev="${s}"></span>${s}</button>`).join('');
  $('severity-chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sev-chip]');
    if (!b) return;
    b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    setFilters({ severity: [...document.querySelectorAll('[data-sev-chip][aria-pressed="true"]')].map((x) => x.dataset.sevChip) });
  });
  const bind = (id, key) => $(id).addEventListener('change', (e) => setFilters({ [key]: e.target.value }));
  bind('f-from', 'from');
  bind('f-to', 'to');
  bind('f-road', 'road');
  bind('f-collision', 'collision');
  bind('f-zone', 'zone');
  let t = 0;
  $('f-q').addEventListener('input', (e) => {
    window.clearTimeout(t);
    t = window.setTimeout(() => setFilters({ q: e.target.value.trim() }), 250);
  });
  $('f-bbox').addEventListener('change', (e) => setFilters({ bbox: e.target.checked ? currentBbox() : '' }));
  holdToConfirm($('f-reset'), () => {
    ['f-from', 'f-to', 'f-road', 'f-collision', 'f-zone', 'f-q'].forEach((id) => ($(id).value = ''));
    $('f-bbox').checked = false;
    document.querySelectorAll('[data-sev-chip]').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    setFilters({ severity: [], from: '', to: '', road: '', collision: '', zone: '', q: '', bbox: '' });
    toast('Filters cleared');
  });
}

function currentBbox() {
  const b = map.getBounds();
  return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()].map((v) => v.toFixed(5)).join(',');
}

/* ---- map search ---- */

function initSearch() {
  const input = $('map-search-input');
  const list = $('map-search-results');
  let results = [];
  let active = -1;
  let seq = 0;
  const close = () => {
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const render = (term) => {
    list.innerHTML = results.length
      ? results.map((r, i) => `<button type="button" role="option" id="sr-${i}" aria-selected="${i === active}" tabindex="-1">
          <span>${escapeHTML(r.label)}<br><small>${escapeHTML(r.kind === 'Crash' ? r.detail : r.detail ? `${r.kind}, ${r.detail}` : r.kind)}</small></span>${icon('arrow-right', 15)}</button>`).join('')
      : `<p class="empty">Nothing found for “${escapeHTML(term)}”</p>`;
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (active >= 0) input.setAttribute('aria-activedescendant', `sr-${active}`);
  };
  const pick = (i) => {
    const r = results[i];
    if (!r) return;
    input.value = r.label;
    close();
    flyToSearchResult(r);
  };
  let t = 0;
  input.addEventListener('input', () => {
    window.clearTimeout(t);
    const term = input.value.trim();
    if (term.length < 2) return close();
    t = window.setTimeout(async () => {
      const mine = ++seq;
      const found = await getJSON(`/api/search?q=${encodeURIComponent(term)}`).catch(() => []);
      if (mine !== seq) return;
      results = found;
      active = found.length ? 0 : -1;
      render(term);
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % Math.max(results.length, 1);
      render(input.value.trim());
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape') close();
  });
  list.addEventListener('mousedown', (e) => e.preventDefault());
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[role="option"]');
    if (b) pick(Number(b.id.slice(3)));
  });
  input.addEventListener('blur', () => window.setTimeout(close, 120));
}

/* ---- start ---- */

export async function initMap({ onTheme, currentTheme }) {
  theme = currentTheme();
  renderTools();
  initSearch();
  glideTabs = pillGlide(document.querySelector('.segmented'), '[aria-selected="true"]');
  const glideBase = pillGlide(document.querySelector('.basemap-switch'), '[aria-pressed="true"]');
  document.querySelector('.segmented').addEventListener('click', (e) => {
    const t = e.target.closest('[role="tab"]');
    if (t) selectTab(t.dataset.tab);
  });
  document.querySelector('.segmented').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = ['layers', 'filters', 'tools'];
    const i = tabs.indexOf(lastTab);
    selectTab(tabs[(i + (e.key === 'ArrowRight' ? 1 : 2)) % 3]);
  });
  document.querySelector('.panel').addEventListener('change', onLayerToggle);
  document.querySelector('.panel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crash]');
    if (b) showCrash(b.dataset.crash).catch((err) => toast(err.message));
  });
  document.getElementById('map-canvas').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crash]');
    if (b) showCrash(b.dataset.crash).catch((err) => toast(err.message));
  });

  const touch = window.matchMedia('(pointer: coarse)').matches;
  await buildImages();
  map = new maplibregl.Map({
    container: 'map-canvas',
    style: STYLES[theme],
    bounds: ICT_BOUNDS,
    fitBoundsOptions: { padding: 24 },
    maxBounds: [[72.4, 33.25], [73.8, 34.05]],
    attributionControl: { compact: true },
    cooperativeGestures: touch,
  });
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'bottom-right');
  map.addControl(new maplibregl.FullscreenControl({ container: document.getElementById('explorer') }), 'bottom-right');
  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
  map.on('styleimagemissing', () => addImages());
  map.on('click', onMapClick);
  map.on('dblclick', (e) => {
    if (activeTool === 'area' && toolState.vertices?.length >= 3) {
      e.preventDefault();
      runWithin();
    }
  });
  map.on('moveend', () => {
    if (filters.bbox) setFilters({ bbox: currentBbox() });
  });
  for (const id of CLICKABLE) {
    map.on('mouseenter', id, () => !activeTool && (map.getCanvas().style.cursor = 'pointer'));
    map.on('mouseleave', id, () => !activeTool && (map.getCanvas().style.cursor = ''));
  }

  document.querySelector('.basemap-switch').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-basemap]');
    if (!b || b.dataset.basemap === basemap) return;
    basemap = b.dataset.basemap;
    document.querySelectorAll('[data-basemap]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    glideBase();
    await setBasemap();
  });
  onTheme(async (t) => {
    theme = t;
    if (basemap === 'streets') await setBasemap();
    else {
      await buildImages();
      addImages();
      recolor();
    }
  });
  window.addEventListener('watchlist', (e) => {
    watched = e.detail;
    if (map.getLayer('segments-watched')) map.setFilter('segments-watched', ['in', ['get', 'id'], ['literal', watched]]);
  });

  try {
    const [, , roads] = await Promise.all([loadStatic(), loadCrashes(), getJSON('/api/roads'), initFilters()]);
    cache.roads = roads;
  } catch (err) {
    $('panel-sub').textContent = 'The database could not be reached. Please reload the page.';
    toast(err.message);
    return;
  }
  renderLayerList();
  if (map.isStyleLoaded()) addOverlays();
  else map.once('load', addOverlays);
  onFilters(() => {
    loadCrashes();
    renderLegend();
  });
}
