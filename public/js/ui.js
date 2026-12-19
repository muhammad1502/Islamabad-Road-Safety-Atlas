// Small interaction helpers shared across the page.
import { icon } from './icons.js';
import { reducedMotion } from './api.js';

const finePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;

/** Fills every [data-icon] with its icon and puts [data-icon-lead] icons before the label. */
export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    if (!el.firstElementChild) el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon));
  });
  root.querySelectorAll('[data-icon-lead]').forEach((el) => {
    if (!el.querySelector(':scope > .icon')) el.insertAdjacentHTML('afterbegin', icon(el.dataset.iconLead));
  });
}

/** A pill that glides under the selected option of a segmented control. */
export function pillGlide(group, selectedSelector) {
  const pill = document.createElement('span');
  pill.className = 'glider';
  pill.setAttribute('aria-hidden', 'true');
  group.prepend(pill);
  group.classList.add('has-glider');
  const place = (animate = true) => {
    const target = group.querySelector(selectedSelector);
    if (!target) return;
    pill.style.transition = animate && !reducedMotion() ? '' : 'none';
    pill.style.width = `${target.offsetWidth}px`;
    pill.style.height = `${target.offsetHeight}px`;
    pill.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
  };
  place(false);
  new ResizeObserver(() => place(false)).observe(group);
  return place;
}

/** Hold to confirm: the action runs only after the button is held for `ms`. */
export function holdToConfirm(button, onConfirm, ms = 900) {
  let timer = 0;
  const start = (e) => {
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    if (e.type === 'keydown') {
      e.preventDefault();
      if (e.repeat) return;
    }
    button.style.setProperty('--hold', `${ms}ms`);
    button.classList.add('is-holding');
    timer = window.setTimeout(() => {
      button.classList.remove('is-holding');
      button.classList.add('is-done');
      window.setTimeout(() => button.classList.remove('is-done'), 900);
      onConfirm();
    }, ms);
  };
  const cancel = () => {
    window.clearTimeout(timer);
    button.classList.remove('is-holding');
  };
  button.addEventListener('pointerdown', start);
  button.addEventListener('keydown', start);
  ['pointerup', 'pointerleave', 'pointercancel', 'keyup', 'blur'].forEach((t) => button.addEventListener(t, cancel));
  button.addEventListener('click', (e) => e.preventDefault());
}

/** Button to progress: the button turns into a progress bar while `work` runs. */
export async function withProgress(button, work) {
  if (!button) return work();
  button.classList.add('is-working');
  button.setAttribute('aria-busy', 'true');
  button.disabled = true;
  try {
    const result = await work();
    button.classList.add('is-complete');
    window.setTimeout(() => button.classList.remove('is-complete'), 1100);
    return result;
  } finally {
    button.classList.remove('is-working');
    button.removeAttribute('aria-busy');
    button.disabled = false;
  }
}

/** Magnetic buttons: they lean a few pixels towards a nearby pointer. */
export function magnetic(elements, strength = 0.18, max = 6) {
  if (!finePointer() || reducedMotion()) return;
  elements.forEach((el) => {
    let t = [0, 0];
    // Measured from the resting position and capped, so a button never drifts into its neighbour.
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const cap = (v) => Math.max(-max, Math.min(max, v * strength));
      t = [cap(e.clientX - (r.left - t[0] + r.width / 2)), cap(e.clientY - (r.top - t[1] + r.height / 2))];
      el.style.translate = `${t[0].toFixed(1)}px ${t[1].toFixed(1)}px`;
    });
    el.addEventListener('pointerleave', () => {
      t = [0, 0];
      el.style.translate = '';
    });
  });
}

/** Velocity tilt: cards tip slightly in the direction the pointer is moving, then settle. */
export function velocityTilt(cards) {
  if (!finePointer() || reducedMotion()) return;
  cards.forEach((card) => {
    let last = null;
    let frame = 0;
    let rx = 0;
    let ry = 0;
    const settle = () => {
      rx *= 0.86;
      ry *= 0.86;
      card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      frame = Math.abs(rx) + Math.abs(ry) > 0.02 ? requestAnimationFrame(settle) : 0;
      if (!frame) card.style.transform = '';
    };
    card.addEventListener('pointermove', (e) => {
      if (last) {
        const dt = Math.max(e.timeStamp - last.t, 8);
        const vx = (e.clientX - last.x) / dt;
        const vy = (e.clientY - last.y) / dt;
        ry = Math.max(-3, Math.min(3, ry + vx * 1.6));
        rx = Math.max(-3, Math.min(3, rx - vy * 1.6));
      }
      last = { x: e.clientX, y: e.clientY, t: e.timeStamp };
      if (!frame) frame = requestAnimationFrame(settle);
    });
    card.addEventListener('pointerleave', () => (last = null));
  });
}

/** Content waits a frame below its place and rises in as it scrolls into view. */
export function settleOnScroll() {
  if (reducedMotion() || !('IntersectionObserver' in window)) return;
  const items = [...document.querySelectorAll('[data-settle]')];
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.remove('is-pending');
          io.unobserve(entry.target);
        }
      });
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  items.forEach((el) => {
    // Only items below the first screen wait; anything already visible stays put.
    if (el.getBoundingClientRect().top > window.innerHeight) {
      el.classList.add('is-pending');
      io.observe(el);
    }
  });
}

/** Count up to the number in the element's text when it first comes into view. */
export function countUp(el, value) {
  const target = Number(value) || 0;
  if (reducedMotion() || !('IntersectionObserver' in window)) {
    el.textContent = target.toLocaleString('en-GB');
    return;
  }
  // Numbers already on screen at load keep the value baked into the HTML.
  if (el.getBoundingClientRect().top < window.innerHeight) {
    el.textContent = target.toLocaleString('en-GB');
    return;
  }
  const run = () => {
    const t0 = performance.now();
    const dur = 1200;
    const step = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(target * eased).toLocaleString('en-GB');
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  const io = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) {
      io.disconnect();
      run();
    }
  });
  io.observe(el);
}

let toastTimer = 0;
export function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('is-visible'), 2600);
}

/** Swap a skeleton for real content: the old group fades out and the new one fades in as one. */
export function handoff(container, html) {
  if (reducedMotion()) {
    container.innerHTML = html;
    container.classList.remove('is-skeleton');
    return;
  }
  container.classList.add('is-handing-off');
  window.setTimeout(() => {
    container.innerHTML = html;
    container.classList.remove('is-skeleton');
    hydrateIcons(container);
    requestAnimationFrame(() => container.classList.remove('is-handing-off'));
  }, 180);
}

/** Liquid heart: an SVG heart whose fill rises like liquid when switched on. */
export function heartSVG(id) {
  return `<svg class="liquid-heart" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
    <defs><clipPath id="heart-${id}"><path d="M12 20.5s-7.5-4.6-9.4-9.3C1.4 8 3.4 4.5 6.9 4.5c2 0 3.6 1.1 4.6 2.7h1c1-1.6 2.6-2.7 4.6-2.7 3.5 0 5.5 3.5 4.3 6.7-1.9 4.7-9.4 9.3-9.4 9.3Z"/></clipPath></defs>
    <g clip-path="url(#heart-${id})"><path class="liquid" d="M-6 14 Q 0 11 6 14 T 18 14 T 30 14 V 30 H -6 Z"/></g>
    <path class="outline" d="M12 20.5s-7.5-4.6-9.4-9.3C1.4 8 3.4 4.5 6.9 4.5c2 0 3.6 1.1 4.6 2.7h1c1-1.6 2.6-2.7 4.6-2.7 3.5 0 5.5 3.5 4.3 6.7-1.9 4.7-9.4 9.3-9.4 9.3Z"/>
  </svg>`;
}

/** Highlight the search term inside a label. */
export function mark(text, term, escape) {
  const safe = escape(text);
  if (!term) return safe;
  const i = text.toLowerCase().indexOf(term.toLowerCase());
  if (i < 0) return safe;
  return `${escape(text.slice(0, i))}<mark>${escape(text.slice(i, i + term.length))}</mark>${escape(text.slice(i + term.length))}`;
}
