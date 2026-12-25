/*
 * NEAN — page transitions and scroll reveal.
 * - Home ↔ Messages: slide + fade with pixel butterflies sweeping across.
 * - Every other route: quick fade, one butterfly flying offscreen, star-wand sparkles.
 * - Sections fade in as they scroll into view (once).
 * All of it is skipped when Settings → Page transitions is off or reduce-motion is set.
 */
import { getPrefs, fxEnabled } from './prefs.js';

const OPEN = [
  '..X.....X..',
  '.XXX...XXX.',
  'XXXXXXXXXXX',
  'XXXXX.XXXXX',
  '.XXXX.XXXX.',
  '..XXXXXXX..',
  '...XX.XX...',
  '....X.X....'
];
const HALF = [
  '...........',
  '.XX.....XX.',
  '.XXXX.XXXX.',
  '.XXXXXXXXX.',
  '..XXXXXXX..',
  '...XX.XX...',
  '....X.X....',
  '...........'
];
const CLOSED = [
  '...........',
  '..X.....X..',
  '..XX...XX..',
  '..XXX.XXX..',
  '...XXXXX...',
  '....XXX....',
  '.....X.....',
  '...........'
];
const STAR = [
  '..X..',
  '.XXX.',
  'XXXXX',
  '.XXX.',
  '..X..'
];

const REVEAL_SEL = '.post-card, .card, .settings-group, .profile-head, .chat-row-wrap, .story-ring, .highlight-card, .archive-item';

let layer = null;
let ctx = null;
let bits = [];
let raf = 0;
let W = 0;
let H = 0;

let revealObserver = null;
let mutationObserver = null;
let revealTimer = 0;
let revealView = null;

function colors() {
  const css = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme === 'dark';
  return {
    wing: (css.getPropertyValue('--accent') || '#B58AD9').trim() || '#B58AD9',
    body: (css.getPropertyValue('--primary') || '#4B2067').trim() || '#4B2067',
    gold: (css.getPropertyValue('--gold') || '#C49A6C').trim() || '#C49A6C',
    cream: dark ? '#F6EBDD' : '#FFF9F1',
    dark
  };
}

function layout() {
  if (!layer) return;
  W = window.innerWidth;
  H = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  layer.width = Math.floor(W * dpr);
  layer.height = Math.floor(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function drawPattern(pattern, x, y, px, color, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let r = 0; r < pattern.length; r++) {
    const row = pattern[r];
    for (let k = 0; k < row.length; k++) {
      if (row[k] === 'X') ctx.fillRect(ox + k * px, oy + r * px, px, px);
    }
  }
  ctx.globalAlpha = 1;
}

function addButterfly(x, y, vx, vy, px, life = 900) {
  const c = colors();
  bits.push({
    kind: 'bfly',
    x, y, vx, vy, px,
    color: Math.random() < 0.5 ? c.wing : c.gold,
    phase: Math.random() * 6,
    life: 0,
    max: life
  });
}

function addStar(x, y, vx, vy, size, life = 800) {
  const c = colors();
  bits.push({
    kind: 'star',
    x, y, vx, vy,
    px: size,
    color: Math.random() < 0.65 ? c.gold : c.cream,
    life: 0,
    max: life,
    spin: Math.random() * 6
  });
}

function sweep(dir) {
  const c = colors();
  const n = W < 700 ? 4 : 7;
  const startX = dir === 'right' ? -40 : W + 40;
  const vx = dir === 'right' ? 260 + Math.random() * 140 : -(260 + Math.random() * 140);
  for (let i = 0; i < n; i++) {
    addButterfly(
      startX + (Math.random() - 0.5) * 120,
      H * (0.12 + Math.random() * 0.74),
      vx * (0.8 + Math.random() * 0.5),
      (Math.random() - 0.5) * 40,
      Math.random() < 0.3 ? 3 : 2,
      1100 + Math.random() * 300
    );
  }
  // a few trailing sparkles
  for (let i = 0; i < 8; i++) {
    addStar(startX + (Math.random() - 0.5) * 160, H * (0.15 + Math.random() * 0.7), vx * 0.6, (Math.random() - 0.5) * 60, 1, 700);
  }
  void c;
}

function wandAndExit() {
  // butterfly leaves the page
  addButterfly(W * 0.5, H * 0.52, -170, -230, 3, 1000);
  addButterfly(W * 0.5 + 14, H * 0.52 + 10, -120, -190, 2, 900);
  // wand sprinkles stars near the top-right
  const wx = W * (W < 700 ? 0.82 : 0.8);
  const wy = H * 0.18;
  for (let i = 0; i < 16; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 40 + Math.random() * 150;
    addStar(wx, wy, Math.cos(a) * sp, Math.sin(a) * sp - 30, Math.random() < 0.25 ? 2 : 1, 650 + Math.random() * 350);
  }
}

function step(now) {
  raf = 0;
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  const dt = 0.016;
  const c = colors();
  bits = bits.filter((b) => (b.life += 16) < b.max);
  for (const b of bits) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const k = 1 - b.life / b.max;
    const alpha = Math.max(0, Math.min(1, k * 1.6)) * 0.9;
    if (b.kind === 'bfly') {
      b.phase += dt * 15;
      const flap = Math.sin(b.phase);
      const pattern = flap > 0.25 ? OPEN : (flap < -0.25 ? CLOSED : HALF);
      drawPattern(pattern, b.x, b.y, b.px, b.color, alpha);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = c.body;
      ctx.fillRect(Math.round(b.x) + 5 * b.px, Math.round(b.y) + 2 * b.px, b.px, b.px * 5);
      ctx.globalAlpha = 1;
    } else {
      const tw = 0.7 + Math.abs(Math.sin(b.life / 90 + b.spin)) * 0.3;
      drawPattern(STAR, b.x, b.y, b.px, b.color, alpha * tw);
    }
  }
  if (bits.length) raf = requestAnimationFrame(step);
  else ctx.clearRect(0, 0, W, H);
}

function ensureLayer() {
  if (layer) return;
  layer = document.createElement('canvas');
  layer.className = 'fx-page';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
  ctx = layer.getContext('2d');
  layout();
}

function run() {
  if (!raf) raf = requestAnimationFrame(step);
}

/* ------------------------------------------------------------------ */
/* Route transition                                                    */
/* ------------------------------------------------------------------ */
export function pageTransition(from, to, view) {
  if (!view) return;
  const enabled = fxEnabled(getPrefs(), 'transitions');
  view.classList.remove('page-enter', 'page-enter-left', 'page-enter-right');
  void view.offsetWidth;
  view.classList.add('page-enter');
  if (!enabled) return;

  ensureLayer();
  const messagePair = (from === 'home' && (to === 'chats' || to === 'chat')) ||
    ((from === 'chats' || from === 'chat') && to === 'home');
  if (messagePair) {
    const toHome = to === 'home';
    view.classList.add(toHome ? 'page-enter-left' : 'page-enter-right');
    sweep(toHome ? 'right' : 'left');
  } else {
    wandAndExit();
  }
  run();
}

/* ------------------------------------------------------------------ */
/* Scroll reveal                                                       */
/* ------------------------------------------------------------------ */
function reveal(el) {
  if (!el || el.classList.contains('reveal-in')) return;
  el.classList.add('reveal-in');
  try { revealObserver?.unobserve(el); } catch { /* ignore */ }
}

function collect(view) {
  if (!view) return;
  let els;
  try { els = view.querySelectorAll(REVEAL_SEL); } catch { return; }
  let n = 0;
  for (const el of els) {
    if (n++ > 160) break;
    if (el.classList.contains('reveal') || el.classList.contains('reveal-in')) continue;
    if (el.closest('.story-viewer, .overlay, .modal, .sheet, .nean-update')) continue;
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.94) continue; // already on screen: leave alone
    el.classList.add('reveal');
    try { revealObserver?.observe(el); } catch { /* ignore */ }
  }
}

function watchAdded(node) {
  if (!node || node.nodeType !== 1) return;
  if (node.matches?.(REVEAL_SEL)) {
    const rect = node.getBoundingClientRect();
    if (rect.top >= window.innerHeight * 0.94 && !node.classList.contains('reveal-in')) {
      node.classList.add('reveal');
      try { revealObserver?.observe(node); } catch { /* ignore */ }
    }
  }
  let els;
  try { els = node.querySelectorAll?.(REVEAL_SEL) || []; } catch { return; }
  for (const el of els) watchAdded(el);
}

export function scrollReveal(view) {
  cleanupReveal();
  if (!view) return;
  revealView = view;
  if (!fxEnabled(getPrefs(), 'transitions') || typeof IntersectionObserver !== 'function') return;
  revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) reveal(entry.target);
    }
  }, { threshold: 0.06, rootMargin: '0px 0px -6% 0px' });

  collect(view);
  // content that renders a tick later (async lists) also gets revealed
  mutationObserver = new MutationObserver((records) => {
    for (const rec of records) {
      for (const node of rec.addedNodes) watchAdded(node);
    }
  });
  try { mutationObserver.observe(view, { childList: true, subtree: true }); } catch { /* ignore */ }

  // safety net: never leave content hidden if the observer misses
  clearTimeout(revealTimer);
  revealTimer = setTimeout(() => {
    try { view.querySelectorAll('.reveal').forEach(reveal); } catch { /* ignore */ }
  }, 1800);
}

export function cleanupReveal() {
  clearTimeout(revealTimer);
  try { revealObserver?.disconnect(); } catch { /* ignore */ }
  try { mutationObserver?.disconnect(); } catch { /* ignore */ }
  revealObserver = null;
  mutationObserver = null;
  if (revealView) {
    try {
      revealView.querySelectorAll('.reveal').forEach((el) => el.classList.remove('reveal', 'reveal-in'));
    } catch { /* ignore */ }
  }
  revealView = null;
}

export function initPageFx() {
  if (layer) return;
  ensureLayer();
  window.addEventListener('resize', layout);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      bits = [];
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (ctx) ctx.clearRect(0, 0, W, H);
    }
  });
  window.addEventListener('nean:prefs', () => {
    if (!fxEnabled(getPrefs(), 'transitions')) {
      bits = [];
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (ctx) ctx.clearRect(0, 0, W, H);
      cleanupReveal();
    }
  });
}
