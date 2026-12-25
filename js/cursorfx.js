/*
 * NEAN — butterfly cursor, idle companion, click flowers,
 * plus the cursor-following glow / tilt / butterfly trail.
 *
 * Groups: Settings → Appearance → Cursor & clicks.
 * - Custom cursor is drawn on a canvas (your reference's two-frame flap, self-hosted).
 * - After 5 s without pointer movement a companion butterfly flies in and rests beside it.
 * - Every click blooms a small pixel flower.
 * - Native cursor is hidden only for fine pointers; text inputs keep the text caret.
 * - Touch, reduce-motion and the group toggle all disable it cleanly.
 */
import { getPrefs, fxEnabled } from './prefs.js';

const SEL = 'a, button, [role="button"], summary, label, .post-card, .card, .auth-card, .side-link, .tab-item, .icon-btn, .btn, .auth-tab, .chip, .story-ring, input, textarea, select';
const TILT_SEL = '.post-card, .card, .auth-card, .btn, .auth-tab';
const COLORS = ['#B58AD9', '#8E5BB5', '#C49A6C', '#D9A441', '#7A4A9C'];

const TRAIL = [
  'X.X.X',
  'XXXXX',
  '.XXX.',
  '..X..'
];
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
const FLOWER = [
  '.X.X.',
  'XXXXX',
  '.XXX.',
  'XXXXX',
  '.X.X.'
];

const CURSOR_SCALE = 2;
const CURSOR_W = 28;
const CURSOR_H = 22;
const CURSOR_OX = 3;
const CURSOR_OY = 3;

let canvas = null;
let ctx = null;
let particles = [];
let raf = 0;
let lastSpawn = 0;
let current = null;
let inited = false;

let cursorOn = false;
let clicksOn = false;
let pointerFxOn = false;

let cursorEl = null;
let cursorCtx = null;
let cursorDpr = 1;
let cursorVisible = false;
let cursorHot = false;
let cursorPressed = false;
let pointer = { x: -9999, y: -9999 };
let lastMove = 0;
let idleTimer = 0;

let companionEl = null;
let companionCtx = null;
let companion = { state: 'away', x: 0, y: 0, tx: 0, ty: 0, alpha: 0, born: 0, seed: 0 };
let companionRaf = 0;

let clickLayer = null;
let clickCtx = null;
let clickDpr = 1;
let flowers = [];
let flowerRaf = 0;

function prefersReduced() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function finePointer() {
  return typeof matchMedia === 'function' && matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function colors() {
  const css = getComputedStyle(document.documentElement);
  return {
    wing: (css.getPropertyValue('--accent') || '#B58AD9').trim() || '#B58AD9',
    body: (css.getPropertyValue('--primary') || '#4B2067').trim() || '#4B2067',
    edge: (css.getPropertyValue('--px-edge') || '#3B2418').trim() || '#3B2418',
    petal: (css.getPropertyValue('--accent') || '#B58AD9').trim() || '#B58AD9',
    center: (css.getPropertyValue('--gold') || '#C49A6C').trim() || '#C49A6C'
  };
}

function drawPattern(c, pattern, x, y, px, color, alpha = 1) {
  c.globalAlpha = alpha;
  c.fillStyle = color;
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let r = 0; r < pattern.length; r++) {
    const row = pattern[r];
    for (let k = 0; k < row.length; k++) {
      if (row[k] === 'X') c.fillRect(ox + k * px, oy + r * px, px, px);
    }
  }
  c.globalAlpha = 1;
}

/* ------------------------------------------------------------------ */
/* Butterfly cursor                                                    */
/* ------------------------------------------------------------------ */
function makeCursorCanvas(cls, w, h) {
  const el = document.createElement('canvas');
  el.className = cls;
  el.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.width = Math.floor(w * dpr);
  el.height = Math.floor(h * dpr);
  el.style.width = w + 'px';
  el.style.height = h + 'px';
  document.body.appendChild(el);
  const c = el.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { el, c, dpr };
}

function drawCursor(now = performance.now()) {
  if (!cursorCtx) return;
  cursorCtx.clearRect(0, 0, CURSOR_W, CURSOR_H);
  const palette = colors();
  const speed = cursorPressed ? 1 : 0.55;
  const flap = Math.sin(now / (cursorHot ? 70 : 105) * speed);
  const pattern = flap > 0.25 ? OPEN : (flap < -0.25 ? CLOSED : HALF);
  // soft pixel shadow so the sprite reads on cream and dark backgrounds
  drawPattern(cursorCtx, pattern, CURSOR_OX + 1, CURSOR_OY + 1, CURSOR_SCALE, palette.edge, 0.28);
  drawPattern(cursorCtx, pattern, CURSOR_OX, CURSOR_OY, CURSOR_SCALE, palette.wing, 0.96);
  // body column
  cursorCtx.fillStyle = palette.body;
  cursorCtx.fillRect(CURSOR_OX + 5 * CURSOR_SCALE, CURSOR_OY + 2 * CURSOR_SCALE, CURSOR_SCALE, CURSOR_SCALE * 5);
}

function placeCursor() {
  if (!cursorEl || !cursorVisible) return;
  const x = pointer.x - (CURSOR_OX + 5.5 * CURSOR_SCALE);
  const y = pointer.y - (CURSOR_OY + 4 * CURSOR_SCALE);
  cursorEl.style.transform = `translate3d(${x}px, ${y}px, 0)`;
}

function showCursor(on) {
  if (!cursorEl) return;
  cursorVisible = on;
  cursorEl.classList.toggle('on', on);
  if (on) {
    placeCursor();
    drawCursor();
  }
}

function updateHot(target) {
  const next = !!(target && target !== document.documentElement && target !== document.body);
  if (next === cursorHot) return;
  cursorHot = next;
  cursorEl?.classList.toggle('hot', next);
  if (cursorVisible) drawCursor();
}

/* ------------------------------------------------------------------ */
/* Companion butterfly                                                 */
/* ------------------------------------------------------------------ */
function companionAnchor() {
  const pad = 18;
  const x = Math.max(pad, Math.min(window.innerWidth - pad, pointer.x + 22));
  const y = Math.max(pad, Math.min(window.innerHeight - pad, pointer.y + 18));
  return { x, y };
}

function startCompanion() {
  if (!cursorOn || !cursorEl || document.hidden) return;
  if (companion.state === 'in' || companion.state === 'rest') return;
  const a = companionAnchor();
  companion.state = 'in';
  companion.alpha = 0;
  companion.born = performance.now();
  companion.seed = Math.random() * 100;
  // fly in from a random edge
  const edge = Math.floor(Math.random() * 4);
  companion.x = edge === 0 ? -30 : edge === 1 ? window.innerWidth + 30 : a.x + (Math.random() - 0.5) * 200;
  companion.y = edge === 2 ? -30 : edge === 3 ? window.innerHeight + 30 : a.y + (Math.random() - 0.5) * 160;
  companion.tx = a.x;
  companion.ty = a.y;
  companionEl?.classList.add('on');
  if (!companionRaf) companionRaf = requestAnimationFrame(stepCompanion);
}

function dismissCompanion() {
  if (companion.state === 'away' || companion.state === 'out') return;
  companion.state = 'out';
  companion.born = performance.now();
  companion.tx = pointer.x + (Math.random() < 0.5 ? -160 : 160);
  companion.ty = pointer.y - 120 - Math.random() * 80;
}

function stepCompanion(now) {
  companionRaf = 0;
  if (!companionCtx) return;
  const c = companionCtx;
  c.clearRect(0, 0, CURSOR_W, CURSOR_H);
  const palette = colors();

  if (companion.state === 'away') {
    companionEl?.classList.remove('on');
    return;
  }

  const ease = companion.state === 'out' ? 0.055 : 0.07;
  companion.x += (companion.tx - companion.x) * ease;
  companion.y += (companion.ty - companion.y) * ease;
  const t = now / 1000;
  const wobbleX = companion.state === 'rest' ? Math.sin(t * 1.4 + companion.seed) * 2 : Math.sin(t * 5 + companion.seed) * 3;
  const wobbleY = companion.state === 'rest' ? Math.cos(t * 1.1 + companion.seed) * 1.5 : Math.cos(t * 4 + companion.seed) * 2;

  if (companion.state === 'in') {
    companion.alpha = Math.min(1, companion.alpha + 0.05);
    if (Math.hypot(companion.tx - companion.x, companion.ty - companion.y) < 6) {
      companion.state = 'rest';
      companion.born = now;
    }
  } else if (companion.state === 'rest') {
    companion.alpha = Math.min(1, companion.alpha + 0.06);
    const a = companionAnchor();
    companion.tx = a.x;
    companion.ty = a.y;
  } else if (companion.state === 'out') {
    companion.alpha = Math.max(0, companion.alpha - 0.045);
    if (companion.alpha <= 0.02 || now - companion.born > 1400) {
      companion.state = 'away';
      companionEl?.classList.remove('on');
      c.clearRect(0, 0, CURSOR_W, CURSOR_H);
      return;
    }
  }

  const flap = Math.sin(t * (companion.state === 'rest' ? 6 : 16) + companion.seed);
  const pattern = flap > 0.25 ? OPEN : (flap < -0.25 ? CLOSED : HALF);
  drawPattern(c, pattern, CURSOR_OX + 1, CURSOR_OY + 1, CURSOR_SCALE, palette.edge, 0.22 * companion.alpha);
  drawPattern(c, pattern, CURSOR_OX, CURSOR_OY, CURSOR_SCALE, palette.petal, 0.92 * companion.alpha);
  c.fillStyle = palette.body;
  c.globalAlpha = companion.alpha;
  c.fillRect(CURSOR_OX + 5 * CURSOR_SCALE, CURSOR_OY + 2 * CURSOR_SCALE, CURSOR_SCALE, CURSOR_SCALE * 5);
  c.globalAlpha = 1;

  companionEl.style.transform = `translate3d(${Math.round(companion.x - (CURSOR_OX + 5.5 * CURSOR_SCALE) + wobbleX)}px, ${Math.round(companion.y - (CURSOR_OY + 4 * CURSOR_SCALE) + wobbleY)}px, 0)`;
  companionRaf = requestAnimationFrame(stepCompanion);
}

function scheduleIdleCompanion() {
  clearTimeout(idleTimer);
  if (!cursorOn) return;
  idleTimer = setTimeout(() => {
    if (!cursorOn || document.hidden) return;
    if (performance.now() - lastMove >= 4800) startCompanion();
  }, 5000);
}

/* ------------------------------------------------------------------ */
/* Click flowers                                                       */
/* ------------------------------------------------------------------ */
function ensureClickLayer() {
  if (clickLayer) return;
  const made = makeCursorCanvas('fx-clicks', window.innerWidth, window.innerHeight);
  clickLayer = made.el;
  clickCtx = made.c;
  clickDpr = made.dpr;
  clickLayer.width = Math.floor(window.innerWidth * clickDpr);
  clickLayer.height = Math.floor(window.innerHeight * clickDpr);
  clickCtx.setTransform(clickDpr, 0, 0, clickDpr, 0, 0);
}

function spawnFlower(x, y) {
  if (!clicksOn) return;
  ensureClickLayer();
  if (flowers.length >= 8) flowers.shift();
  flowers.push({
    x,
    y: y + 6,
    born: performance.now(),
    life: 1050 + Math.random() * 250,
    size: Math.random() < 0.4 ? 3 : 2,
    petal: Math.random() < 0.5 ? 'petal' : 'body',
    seed: Math.random() * 10
  });
  if (!flowerRaf) flowerRaf = requestAnimationFrame(stepFlowers);
}

function stepFlowers(now) {
  flowerRaf = 0;
  if (!clickCtx) return;
  clickCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  const palette = colors();
  flowers = flowers.filter((f) => now - f.born < f.life);
  for (const f of flowers) {
    const k = (now - f.born) / f.life;
    const grow = Math.min(1, k / 0.16);
    const fade = k > 0.62 ? 1 - (k - 0.62) / 0.38 : 1;
    const alpha = Math.max(0, Math.min(1, fade)) * 0.95;
    const px = Math.max(1, Math.round(f.size * grow));
    const sway = Math.sin((now / 320) + f.seed) * 2;
    const cx = f.x + sway;
    const cy = f.y - 10 * k;
    // stem
    clickCtx.globalAlpha = alpha * 0.55;
    clickCtx.fillStyle = '#8A6F5C';
    clickCtx.fillRect(Math.round(cx) + px * 2, Math.round(cy) + px * 5, px, px * 3);
    clickCtx.globalAlpha = 1;
    drawPattern(clickCtx, FLOWER, cx, cy, px, palette[f.petal], alpha);
    clickCtx.globalAlpha = alpha;
    clickCtx.fillStyle = palette.center;
    clickCtx.fillRect(Math.round(cx) + px * 2, Math.round(cy) + px * 2, px, px);
    clickCtx.globalAlpha = 1;
  }
  if (flowers.length) flowerRaf = requestAnimationFrame(stepFlowers);
  else clickCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
}

/* ------------------------------------------------------------------ */
/* Trail                                                               */
/* ------------------------------------------------------------------ */
function resizeTrail() {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(window.innerWidth * dpr);
  canvas.height = Math.floor(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function spawn(x, y) {
  if (particles.length >= 26) particles.shift();
  particles.push({
    x: x + (Math.random() - 0.5) * 10,
    y: y + (Math.random() - 0.5) * 10,
    vx: (Math.random() - 0.5) * 26,
    vy: -12 - Math.random() * 22,
    life: 0,
    max: 520 + Math.random() * 380,
    px: Math.random() < 0.3 ? 2 : 1.5,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    seed: Math.random() * 6
  });
  if (!raf) {
    lastSpawn = performance.now();
    raf = requestAnimationFrame(tick);
  }
}

function tick() {
  raf = 0;
  if (!ctx) return;
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  const dt = 0.016;
  particles = particles.filter((p) => (p.life += 16) < p.max);
  for (const p of particles) {
    p.x += (p.vx + Math.sin(p.life / 120 + p.seed) * 18) * dt;
    p.y += p.vy * dt;
    const k = 1 - p.life / p.max;
    ctx.globalAlpha = Math.max(0, k) * 0.9;
    ctx.fillStyle = p.color;
    const ox = Math.round(p.x);
    const oy = Math.round(p.y);
    const px = p.px;
    for (let r = 0; r < TRAIL.length; r++) {
      const row = TRAIL[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === 'X') ctx.fillRect(ox + c * px, oy + r * px, px, px);
      }
    }
  }
  ctx.globalAlpha = 1;
  if (particles.length) raf = requestAnimationFrame(tick);
  else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
}

/* ------------------------------------------------------------------ */
/* Hover glow + tilt                                                   */
/* ------------------------------------------------------------------ */
function resetTilt(el) {
  if (!el) return;
  el.style.removeProperty('--tilt-x');
  el.style.removeProperty('--tilt-y');
}

function onMove(e) {
  if (e.pointerType === 'touch') return;
  pointer.x = e.clientX;
  pointer.y = e.clientY;
  lastMove = performance.now();

  if (cursorOn) {
    showCursor(true);
    placeCursor();
    drawCursor();
    if (companion.state === 'in' || companion.state === 'rest') dismissCompanion();
    scheduleIdleCompanion();
  }

  const target = e.target instanceof Element ? e.target.closest(SEL) : null;
  updateHot(target);
  if (!pointerFxOn) return;
  if (target !== current) {
    resetTilt(current);
    current = target;
  }
  if (!target || target.disabled) return;

  const rect = target.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const rx = e.clientX - rect.left;
  const ry = e.clientY - rect.top;
  target.style.setProperty('--mx', `${rx.toFixed(1)}px`);
  target.style.setProperty('--my', `${ry.toFixed(1)}px`);
  if (!target.classList.contains('fx-glow')) target.classList.add('fx-glow');

  if (target.matches(TILT_SEL)) {
    const nx = rx / rect.width - 0.5;
    const ny = ry / rect.height - 0.5;
    target.style.setProperty('--tilt-y', `${(nx * 6).toFixed(2)}deg`);
    target.style.setProperty('--tilt-x', `${(-ny * 5).toFixed(2)}deg`);
    if (!target.classList.contains('fx-tilt')) target.classList.add('fx-tilt');
  }

  const now = performance.now();
  if (now - lastSpawn > 60) {
    lastSpawn = now;
    spawn(e.clientX, e.clientY);
  }
}

function onLeave(e) {
  if (e.pointerType === 'touch') return;
  showCursor(false);
  updateHot(null);
  dismissCompanion();
  if (current) resetTilt(current);
  current = null;
}

function onDown(e) {
  if (e.pointerType === 'touch' && !clicksOn) return;
  spawnFlower(e.clientX, e.clientY);
  if (e.pointerType === 'touch') return;
  cursorPressed = true;
  if (cursorVisible) drawCursor();
  setTimeout(() => { cursorPressed = false; if (cursorVisible) drawCursor(); }, 120);
}

function onVisibility() {
  if (document.hidden) {
    showCursor(false);
    dismissCompanion();
    clearTrail();
  }
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */
function applyState() {
  const prefs = getPrefs();
  const on = fxEnabled(prefs, 'cursor');
  clicksOn = on;
  pointerFxOn = on && finePointer();
  const nextCursor = on && finePointer();

  if (nextCursor !== cursorOn) {
    cursorOn = nextCursor;
    document.documentElement.classList.toggle('nean-cursor-on', cursorOn);
    if (!cursorOn) {
      showCursor(false);
      dismissCompanion();
      updateHot(null);
    }
  }
  if (!cursorOn) {
    clearTimeout(idleTimer);
  } else {
    scheduleIdleCompanion();
  }
  if (!on) clearTrail();
}

function clearTrail() {
  particles = [];
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (current) { resetTilt(current); current = null; }
  if (ctx) ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
}

export function initCursorFx() {
  if (inited || typeof window === 'undefined') return;
  inited = true;

  canvas = document.createElement('canvas');
  canvas.className = 'fx-trail';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
  resizeTrail();

  if (finePointer()) {
    const made = makeCursorCanvas('nean-cursor', CURSOR_W, CURSOR_H);
    cursorEl = made.el;
    cursorCtx = made.c;
    cursorDpr = made.dpr;
    const comp = makeCursorCanvas('nean-cursor nean-companion', CURSOR_W, CURSOR_H);
    companionEl = comp.el;
    companionCtx = comp.c;
    companionEl.classList.remove('nean-cursor');
    companionEl.classList.add('nean-companion');
    drawCursor();
  }

  applyState();

  window.addEventListener('resize', () => {
    resizeTrail();
    if (clickLayer) {
      clickLayer.width = Math.floor(window.innerWidth * clickDpr);
      clickLayer.height = Math.floor(window.innerHeight * clickDpr);
      clickCtx.setTransform(clickDpr, 0, 0, clickDpr, 0, 0);
    }
    if (cursorVisible) placeCursor();
  });
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointerout', onLeave, { passive: true });
  window.addEventListener('blur', () => { showCursor(false); dismissCompanion(); });
  window.addEventListener('scroll', () => {
    if (current) resetTilt(current);
    current = null;
  }, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);

  if (typeof matchMedia === 'function') {
    const mq = matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = () => { applyState(); if (prefersReduced()) clearTrail(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else if (mq.addListener) mq.addListener(onChange);
  }

  window.addEventListener('nean:theme', () => { if (cursorVisible) drawCursor(); });
  window.addEventListener('nean:prefs', applyState);
}
