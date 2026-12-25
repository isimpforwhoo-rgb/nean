/*
 * NEAN — pixel butterflies & flowers drifting behind the UI.
 * Canvas layer: pointer-repelled butterflies, scroll flutter, reduced-motion aware.
 */
import { timeScale } from './timewarp.js';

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

const LIGHT_COLORS = ['#B58AD9', '#4B2067', '#C49A6C', '#8E5BB5', '#D9A441', '#7A4A9C'];
const DARK_COLORS = ['#D6B6F0', '#B58AD9', '#E0B36A', '#C49A6C', '#9C6FC6', '#F6EBDD'];
const FLOWER_COLORS = ['#B58AD9', '#C49A6C', '#E8C9A0', '#8E5BB5'];
const FLOWER_CENTERS = ['#C49A6C', '#D9A441', '#4B2067'];

let canvas = null;
let ctx = null;
let butterflies = [];
let flowers = [];
let pointer = { x: -9999, y: -9999 };
let raf = 0;
let last = 0;
let running = false;
let reduced = false;
let scrollBoost = 0;
let burst = 0;
let W = 0;
let H = 0;
let count = 14;

function isReduced() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function colors() {
  return document.documentElement.dataset.theme === 'dark' ? DARK_COLORS : LIGHT_COLORS;
}

function rand(min, max) { return min + Math.random() * (max - min); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function makeButterfly(i) {
  const big = i % 5 === 0;
  const px = big ? 4 : (i % 3 === 0 ? 3 : 2);
  return {
    x: rand(40, Math.max(60, W - 40)),
    y: rand(40, Math.max(60, H - 40)),
    px,
    vx: rand(-14, 14),
    vy: rand(-9, 9),
    ax: rand(8, 22),
    ay: rand(6, 16),
    seed: rand(0, 100),
    phase: rand(0, Math.PI * 2),
    flap: rand(5, 9),
    color: pick(colors()),
    alpha: rand(0.55, 0.9)
  };
}

function layout() {
  W = window.innerWidth;
  H = window.innerHeight;
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  butterflies = Array.from({ length: count }, (_, i) => makeButterfly(i));

  // Flowers hug the screen edges so they never sit on top of the reading column.
  const n = W < 700 ? 6 : 13;
  flowers = Array.from({ length: n }, (_, i) => {
    const side = i % 3;
    let x;
    let y;
    if (side === 0) { x = rand(14, Math.min(110, W * 0.12)); y = rand(60, H - 40); }
    else if (side === 1) { x = rand(Math.max(W - 110, W * 0.88), W - 14); y = rand(60, H - 40); }
    else { x = rand(60, Math.max(80, W - 60)); y = i % 2 ? rand(12, 56) : rand(H - 70, H - 24); }
    return {
      x, y,
      px: i % 4 === 0 ? 3 : 2,
      color: pick(FLOWER_COLORS),
      center: pick(FLOWER_CENTERS),
      seed: rand(0, 100),
      alpha: rand(0.55, 0.85)
    };
  });
}

function drawSprite(pattern, x, y, px, color, alpha) {
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  const ox = Math.round(x);
  const oy = Math.round(y);
  for (let r = 0; r < pattern.length; r++) {
    const row = pattern[r];
    for (let c = 0; c < row.length; c++) {
      if (row[c] === 'X') ctx.fillRect(ox + c * px, oy + r * px, px, px);
    }
  }
  ctx.globalAlpha = 1;
}

function drawFlower(f, t) {
  const sway = reduced ? 0 : Math.sin(t * 0.9 + f.seed) * 1.8;
  const x = f.x + sway;
  const y = f.y;
  const px = f.px;
  // little stem + leaves in tan
  ctx.globalAlpha = f.alpha * 0.8;
  ctx.fillStyle = '#8A6F5C';
  ctx.fillRect(Math.round(x) + px * 2, Math.round(y) + px * 5, px, px * 4);
  ctx.fillRect(Math.round(x) + px, Math.round(y) + px * 6, px, px);
  ctx.fillRect(Math.round(x) + px * 3, Math.round(y) + px * 7, px, px);
  ctx.globalAlpha = 1;
  drawSprite(FLOWER, x, y, px, f.color, f.alpha);
  // flower center
  ctx.globalAlpha = f.alpha;
  ctx.fillStyle = f.center;
  ctx.fillRect(Math.round(x) + px * 2, Math.round(y) + px * 2, px, px);
  ctx.globalAlpha = 1;
}

function drawButterfly(b, t) {
  const flap = Math.sin(b.phase);
  const pattern = flap > 0.25 ? OPEN : (flap < -0.25 ? CLOSED : HALF);
  const w = 11 * b.px;
  const h = 8 * b.px;
  drawSprite(pattern, b.x - w / 2, b.y - h / 2, b.px, b.color, b.alpha);
}

let timeOffset = 0;

function step(now) {
  if (!running) return;
  const raw = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
  last = now;
  const k = timeScale();
  timeOffset += raw * (k - 1);
  const t = now / 1000 + timeOffset;
  const dt = raw * k;

  ctx.clearRect(0, 0, W, H);

  if (scrollBoost > 0.001) scrollBoost *= 0.94;
  if (burst > 0.001) burst *= 0.955;

  for (const b of butterflies) {
    // gentle wandering
    b.x += (b.vx + Math.sin(t * 0.6 + b.seed) * b.ax) * dt;
    b.y += (b.vy + Math.cos(t * 0.5 + b.seed * 1.3) * b.ay) * dt;

    // pointer: flutter away when the cursor comes close
    const dx = b.x - pointer.x;
    const dy = b.y - pointer.y;
    const d2 = dx * dx + dy * dy;
    let excited = 0;
    if (d2 < 150 * 150 && d2 > 0.01) {
      const d = Math.sqrt(d2);
      const force = (1 - d / 150) * 120;
      b.x += (dx / d) * force * dt;
      b.y += (dy / d) * force * dt;
      excited = 1 - d / 150;
    }

    // scroll flutter: lift and scatter briefly
    if (scrollBoost > 0.02) {
      b.y -= scrollBoost * 46 * dt;
      b.x += Math.sin(b.seed + t * 3) * scrollBoost * 30 * dt;
    }
    if (burst > 0.02) {
      b.y -= burst * 120 * dt;
      b.x += Math.sin(b.seed * 2 + t * 6) * burst * 90 * dt;
      excited = Math.max(excited, burst);
    }

    b.phase += dt * (b.flap + excited * 10 + scrollBoost * 8 + burst * 14);

    // wrap around the edges
    const m = 40;
    if (b.x < -m) b.x = W + m;
    if (b.x > W + m) b.x = -m;
    if (b.y < -m) b.y = H + m;
    if (b.y > H + m) b.y = -m;
  }

  // draw flowers first (behind butterflies)
  for (const f of flowers) drawFlower(f, t);
  for (const b of butterflies) drawButterfly(b, t);

  raf = requestAnimationFrame(step);
}

function drawStatic() {
  if (!ctx) return;
  ctx.clearRect(0, 0, W, H);
  for (const f of flowers) drawFlower(f, 0);
  for (const b of butterflies) drawButterfly(b, 0);
}

function start() {
  if (running || reduced || !ctx) return;
  running = true;
  last = 0;
  raf = requestAnimationFrame(step);
}

function stop() {
  running = false;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

export function setButterflyCount(n) {
  count = Math.max(0, Math.min(40, Number(n) || 0));
  if (canvas) layout();
  if (!running && ctx) drawStatic();
}

/** One-off flutter ripple, e.g. on page transitions. */
export function flutterBurst() {
  burst = 1;
  scrollBoost = Math.max(scrollBoost, 0.5);
}

export function initButterflies() {
  if (canvas) return;
  reduced = isReduced();
  canvas = document.createElement('canvas');
  canvas.className = 'fx-bg';
  canvas.id = 'fx-bg';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  ctx = canvas.getContext('2d');
  if (!ctx) return;

  try {
    const raw = localStorage.getItem('nean.settings');
    if (raw) {
      const s = JSON.parse(raw);
      if (typeof s.butterflies === 'number') count = Math.max(0, Math.min(40, s.butterflies));
      if (s.animations === false) reduced = true;
    }
  } catch { /* ignore */ }

  layout();

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layout();
      if (reduced) drawStatic();
    }, 150);
  });

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    pointer.x = e.clientX;
    pointer.y = e.clientY;
  }, { passive: true });
  window.addEventListener('pointerleave', () => { pointer.x = -9999; pointer.y = -9999; });

  window.addEventListener('scroll', () => {
    scrollBoost = Math.min(1, scrollBoost + 0.22);
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (!reduced) start();
  });

  window.addEventListener('nean:theme', () => {
    const c = colors();
    butterflies.forEach((b, i) => { b.color = c[i % c.length]; });
    if (!running) drawStatic();
  });

  window.addEventListener('nean:reduced-motion', () => {
    reduced = isReduced();
    if (reduced) { stop(); drawStatic(); }
    else start();
  });

  window.addEventListener('nean:prefs', (e) => {
    const p = (e && e.detail) || {};
    if (Number.isFinite(Number(p.butterflies))) setButterflyCount(p.butterflies);
    reduced = isReduced() || p.animations === false;
    if (reduced) { stop(); drawStatic(); }
    else start();
  });

  if (reduced) drawStatic();
  else start();
}
