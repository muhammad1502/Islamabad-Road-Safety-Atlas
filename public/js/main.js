import { icon } from './icons.js';
import { getJSON, escapeHTML, reducedMotion } from './api.js';
import { hydrateIcons, magnetic, velocityTilt, settleOnScroll, countUp, toast, mark } from './ui.js';
import { DETAILS } from './content.js';
import { initMap, flyToSearchResult, showLayer } from './map.js';
import { initSections } from './sections.js';

hydrateIcons();

/* Theme: follows the system until the visitor picks one, then remembers it. */
const root = document.documentElement;
const themeButton = document.getElementById('theme-toggle');
const themeListeners = new Set();
export const onTheme = (fn) => themeListeners.add(fn);
export const currentTheme = () => root.dataset.theme || 'light';

function applyTheme(theme, store) {
  root.classList.add('theme-fading');
  root.dataset.theme = theme;
  root.style.backgroundColor = '';
  document.querySelector('meta[name="theme-color"]').setAttribute('content', theme === 'dark' ? '#121022' : '#fdfaf9');
  themeButton.innerHTML = icon(theme === 'dark' ? 'sun' : 'moon');
  themeButton.setAttribute('aria-label', theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  if (store) {
    try {
      localStorage.setItem('theme-mode', theme);
    } catch {}
  }
  window.setTimeout(() => root.classList.remove('theme-fading'), 600);
  themeListeners.forEach((fn) => fn(theme));
}
applyTheme(currentTheme(), false);
themeButton.addEventListener('click', () => applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true));
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
  let stored = null;
  try {
    stored = localStorage.getItem('theme-mode');
  } catch {}
  if (!stored) applyTheme(e.matches ? 'dark' : 'light', false);
});

/* Nav: phone menu, current section, brand link. */
const header = document.getElementById('globalnav');
const menuButton = document.getElementById('menu-button');
const navLinks = [...document.querySelectorAll('#nav-links a')];
function setMenu(open) {
  header.classList.toggle('nav-open', open);
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Menu');
  menuButton.innerHTML = icon(open ? 'close' : 'menu');
}
menuButton.addEventListener('click', () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true'));
navLinks.forEach((a) => a.addEventListener('click', () => setMenu(false)));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && header.classList.contains('nav-open')) {
    setMenu(false);
    menuButton.focus();
  }
});
document.getElementById('brand-link').addEventListener('click', (e) => {
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  history.replaceState(null, '', location.pathname);
  document.getElementById('main').focus({ preventScroll: true });
});

const sections = navLinks.map((a) => document.querySelector(a.getAttribute('href')));
function updateCurrent() {
  const line = window.innerHeight * 0.35;
  let current = null;
  sections.forEach((s, i) => {
    if (s.getBoundingClientRect().top <= line) current = i;
  });
  navLinks.forEach((a, i) => (i === current ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
}

/* Back to top with a reading-progress ring. */
const backToTop = document.getElementById('back-to-top');
const ring = backToTop.querySelector('circle');
function onScroll() {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  const show = window.scrollY > window.innerHeight * 0.8;
  backToTop.classList.toggle('is-visible', show);
  backToTop.tabIndex = show ? 0 : -1;
  ring.style.strokeDashoffset = String(1 - Math.min(1, window.scrollY / Math.max(max, 1)));
  updateCurrent();
}
window.addEventListener('scroll', () => requestAnimationFrame(onScroll), { passive: true });
onScroll();
backToTop.addEventListener('click', () => {
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  document.getElementById('main').focus({ preventScroll: true });
});

/* Details modal: a bottom sheet on phones, with swipe to dismiss. */
const modal = document.getElementById('details-modal');
const modalBody = document.getElementById('modal-body');
let opener = null;
export function openDetails(key) {
  const d = DETAILS[key];
  if (!d) return;
  opener = document.activeElement;
  modalBody.innerHTML = `
    ${d.eyebrow ? `<p class="card-eyebrow">${escapeHTML(d.eyebrow)}</p>` : ''}
    <h2 id="modal-title">${escapeHTML(d.title)}</h2>
    ${d.sections
      .map(
        (s) => `<div class="modal-section"><h3>${escapeHTML(s.label)}</h3>${
          s.list ? `<ul>${s.list.map((li) => `<li>${li}</li>`).join('')}</ul>` : s.paragraphs.map((p) => `<p>${p}</p>`).join('')
        }</div>`,
      )
      .join('')}`;
  modal.showModal();
  root.classList.add('modal-open');
}
modal.addEventListener('close', () => {
  root.classList.remove('modal-open');
  modal.style.transform = '';
  opener?.focus?.();
});
document.getElementById('modal-close').addEventListener('click', () => modal.close());
modal.addEventListener('click', (e) => {
  if (e.target === modal) modal.close();
});
let drag = null;
modal.addEventListener('pointerdown', (e) => {
  if (window.innerWidth > 734 || modal.scrollTop > 0) return;
  drag = { y: e.clientY, t: e.timeStamp };
});
modal.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = Math.max(0, e.clientY - drag.y);
  modal.style.transform = `translateY(${dy}px)`;
});
modal.addEventListener('pointerup', (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.y;
  const speed = dy / Math.max(e.timeStamp - drag.t, 1);
  drag = null;
  if (dy > 110 || speed > 0.6) modal.close();
  else modal.style.transform = '';
});
document.addEventListener('click', (e) => {
  const d = e.target.closest('[data-details]');
  if (d) openDetails(d.dataset.details);
  const l = e.target.closest('[data-show-layer]');
  if (l) {
    showLayer(l.dataset.showLayer);
    document.getElementById('map').scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'center' });
  }
});

/* Command palette (Ctrl K or Cmd K): sections, theme, and live search of the database. */
const palette = document.getElementById('palette');
const paletteInput = document.getElementById('palette-input');
const paletteList = document.getElementById('palette-list');
const isApple = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const shortcut = isApple ? '⌘K' : 'Ctrl K';
document.querySelector('[data-shortcut]').textContent = shortcut;
// The name starts with the visible label, so voice control users can say what they see.
document.getElementById('palette-open').setAttribute('aria-label', `${isApple ? 'Command K' : 'Ctrl K'}, search and quick actions`);
const staticActions = () => [
  ...navLinks.map((a) => ({ label: a.textContent.trim(), hint: 'Section', run: () => document.querySelector(a.getAttribute('href')).scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth' }) })),
  { label: currentTheme() === 'dark' ? 'Switch to light mode' : 'Switch to dark mode', hint: 'Theme', run: () => themeButton.click() },
  { label: 'Download the presentation', hint: 'PowerPoint', run: () => (location.href = '/presentation/Islamabad-Road-Safety-Atlas.pptx') },
  { label: 'Copy the link to this page', hint: 'Share', run: () => navigator.clipboard.writeText(location.origin + location.pathname).then(() => toast('Link copied')) },
];
let options = [];
let active = 0;
let searchSeq = 0;
function renderPalette(term = '') {
  paletteList.innerHTML = options.length
    ? options
        .map(
          (o, i) => `<div class="palette-option" role="option" id="po-${i}" aria-selected="${i === active}">
            ${mark(o.label, term, escapeHTML)}<small>${escapeHTML(o.hint)}</small></div>`,
        )
        .join('')
    : '<p class="empty">Nothing matches. Try a road, a sector or a chowk.</p>';
  paletteInput.setAttribute('aria-activedescendant', options.length ? `po-${active}` : '');
}
async function updatePalette() {
  const term = paletteInput.value.trim();
  const local = staticActions().filter((o) => o.label.toLowerCase().includes(term.toLowerCase()));
  options = local;
  active = 0;
  renderPalette(term);
  if (term.length < 2) return;
  const seq = ++searchSeq;
  const results = await getJSON(`/api/search?q=${encodeURIComponent(term)}`).catch(() => []);
  if (seq !== searchSeq) return;
  options = [...local, ...results.map((r) => ({ label: r.label, hint: r.kind === 'Crash' ? `Crash, ${r.detail}` : r.kind, run: () => flyToSearchResult(r) }))];
  renderPalette(term);
}
function openPalette() {
  if (palette.open) return;
  opener = document.activeElement;
  paletteInput.value = '';
  updatePalette();
  palette.showModal();
  paletteInput.focus();
}
function runOption(i) {
  const o = options[i];
  if (!o) return;
  palette.close();
  o.run();
}
document.getElementById('palette-open').addEventListener('click', openPalette);
paletteInput.addEventListener('input', updatePalette);
paletteInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % Math.max(options.length, 1);
    renderPalette(paletteInput.value.trim());
    document.getElementById(`po-${active}`)?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    runOption(active);
  }
});
paletteList.addEventListener('click', (e) => {
  const o = e.target.closest('.palette-option');
  if (o) runOption(Number(o.id.slice(3)));
});
palette.addEventListener('click', (e) => {
  if (e.target === palette) palette.close();
});
palette.addEventListener('close', () => opener?.focus?.());
window.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    palette.open ? palette.close() : openPalette();
  }
});

/* Hero facts are read from the live database. */
getJSON('/api/health')
  .then((h) => {
    const set = (k, v) => document.querySelectorAll(`[data-stat="${k}"]`).forEach((el) => countUp(el, v));
    set('crashes', h.crashes);
    set('fatalities', h.fatalities);
    set('segments', h.segments);
    set('infrastructure', h.infrastructure);
  })
  .catch(() => {});

magnetic([...document.querySelectorAll('.hero .button')]);
velocityTilt([...document.querySelectorAll('.card-grid > .card')]);
settleOnScroll();
initMap({ onTheme, currentTheme });
initSections();
