/*
 * NEAN — background ambience + ambient events (in-app only).
 *
 * Ambience group:  slow pixel clouds, drifting hearts, dusk/night fireflies,
 *                  a gentle morning→evening sky tint and a pixel clock.
 * Events group:    occasional bursts of falling hearts/stars and a star that slowly
 *                  morphs into a heart or flower.
 *
 * Everything lives behind the content (z-index 0).
 * Paused when the tab is hidden, off for reduce-motion / master switch / group toggle.
 *
 * Secret gestures (roadmap Phase 3):
 *   time_travel (ambience) — spin the pixel clock (mouse wheel / trackpad, or drag
 *                            it left/right) to fast-forward or rewind the sky and
 *                            the ambient life with it. Real-time unlocks always use
 *                            the real clock.
 *   star_wish   (events)   — catch the morphing star before it changes: a
 *                            tappable hit target sits on the star; tapping it
 *                            stops the morph, unlocks Wishwing and opens the
 *                            wish dialog (js/wishes.js).
 */
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';
import { icon } from './icons.js';
import { emit } from './state.js';
import { playSfx } from './sfx.js';
import { kickTimeWarp, timeScale } from './timewarp.js';

const CYCLE_MS = 12 * 60 * 1000; // 12-minute full day
const SKY_KEY = 'nean.sky.origin';

const CLOUD = [
  '.....XXXXX......',
  '...XXXXXXXXX....',
  '..XXXXXXXXXXXX..',
  '.XXXXXXXXXXXXXX.',
  'XXXXXXXXXXXXXXXX',
  '.XXXXXXXXXXXXXX.'
];
const HEART = [
  '.X.X.',
  'XXXXX',
  'XXXXX',
  '.XXX.',
  '..X..'
];
const STAR = [
  '..X..',
  '.XXX.',
  'XXXXX',
  '.XXX.',
  '..X..'
];
const FLOWER = [
  '.X.X.',
  'XXXXX',
  '.XXX.',
  'XXXXX',
  '.X.X.'
];
const SKY_KEYS = [
  { m: 0, top: '#0f0a24', bot: '#221638', glow: '#4a3270' },
  { m: 5, top: '#4a2a63', bot: '#d18c7e', glow: '#f6c58f' },
  { m: 8, top: '#b58ad9', bot: '#f6d9b8', glow: '#fff1d6' },
  { m: 12, top: '#c9b3ef', bot: '#f6ebdd', glow: '#ffffff' },
  { m: 16, top: '#d2a7c8', bot: '#f2c9a0', glow: '#ffe0b0' },
  { m: 19, top: '#4b2067', bot: '#c97a5a', glow: '#f2a65a' },
  { m: 21, top: '#1b1132', bot: '#2e1d3a', glow: '#5a3a8a' },
  { m: 24, top: '#0f0a24', bot: '#221638', glow: '#4a3270' }
];

let skyEl = null;
let canvas = null;
let ctx = null;
let W = 0;
let H = 0;
let raf = 0;
let lastT = 0;
let clockTimer = 0;
let eventTimer = 0;

let live = false;
let ambienceOn = false;
let eventsOn = false;
let realtime = false;
let inited = false;

let clouds = [];
let hearts = [];
let fireflies = [];
let fallers = [];
let fallBurst = null;
let morph = null;
let pal = null;
let morphEl = null;
let skyBoost = 0; // extra scene minutes from the time-travel clock spin (for fun only)
let spins = 0;
let wheelAcc = 0;
let wheelResetTimer = 0;

function rand(min, max) { return min + Math.random() * (max - min); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme === 'dark';
  const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  return {
    dark,
    accent: v('--accent', '#B58AD9'),
    primary: v('--primary', '#4B2067'),
    gold: v('--gold', '#C49A6C'),
    cream: v('--bg-2', '#FFF9F1'),
    cloud: dark ? 'rgba(214,196,240,0.22)' : 'rgba(255,255,255,0.78)',
    cloudShade: dark ? 'rgba(160,130,200,0.16)' : 'rgba(196,154,108,0.20)',
    heart: dark ? '#D6B6F0' : '#B58AD9',
    heart2: '#C49A6C',
    firefly: '#F2D27A',
    star: dark ? '#F6EBDD' : '#C49A6C'
  };
}

/* ------------------------------------------------------------------ */
/* Canvas layout + sprites                                             */
/* ------------------------------------------------------------------ */
function layout() {
  if (!canvas) return;
  W = window.innerWidth;
  H = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  seedAmbient();
}

function seedAmbient() {
  const cloudCount = W < 700 ? 2 : (W < 1100 ? 3 : 5);
  clouds = Array.from({ length: cloudCount }, (_, i) => ({
    x: rand(-60, W),
    y: rand(24, Math.max(80, H * 0.46)),
    px: i % 3 === 0 ? 4 : (W < 700 ? 2 : 3),
    speed: rand(2.5, 6.5) * (i % 2 ? 1 : -1) * (W < 700 ? 0.6 : 1),
    alpha: rand(0.45, 0.8),
    seed: rand(0, 10)
  }));

  const heartCount = W < 700 ? 1 : 3;
  hearts = Array.from({ length: heartCount }, (_, i) => ({
    x: rand(20, Math.max(40, W - 20)),
    y: rand(0, H),
    vy: rand(5, 11),
    px: i === 0 ? 3 : 2,
    alpha: rand(0.26, 0.44),
    seed: rand(0, 10),
    color: i % 2 ? 'heart' : 'heart2'
  }));

  const flyCount = W < 700 ? 3 : 6;
  fireflies = Array.from({ length: flyCount }, () => ({
    x: rand(20, Math.max(40, W - 20)),
    y: rand(H * 0.3, H - 30),
    vx: rand(-7, 7),
    vy: rand(-5, 5),
    px: Math.random() < 0.4 ? 2 : 1.5,
    seed: rand(0, 10),
    alpha: rand(0.6, 1)
  }));
}

function drawPattern(c, pattern, x, y, px, color, alpha) {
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
/* Sky + clock                                                         */
/* ------------------------------------------------------------------ */
function skyOrigin() {
  let origin = 0;
  try { origin = Number(localStorage.getItem(SKY_KEY)) || 0; } catch { /* ignore */ }
  if (!origin) {
    origin = Date.now();
    try { localStorage.setItem(SKY_KEY, String(origin)); } catch { /* ignore */ }
  }
  return origin;
}

/** Minutes 0..1440 shown by the pixel clock / sky. */
export function sceneMinutes(now = Date.now()) {
  let base;
  if (realtime) {
    const d = new Date(now);
    base = d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  } else {
    const origin = skyOrigin();
    const elapsed = Math.max(0, now - origin);
    base = (8 * 60 + (elapsed / CYCLE_MS) * 1440) % 1440;
  }
  return (base + skyBoost) % 1440;
}

/** Debug/test snapshot of the pixel clock / time-travel boost. */
export function clockSnapshot() {
  return {
    minutes: Math.round(sceneMinutes()),
    boost: skyBoost,
    spins,
    spinning: Boolean(document.querySelector('.nean-clock.is-spinning'))
  };
}

/**
 * Secret code "time travel": spin the pixel clock to fast-forward the sky
 * preview by `notches` hours (60 scene minutes each). Cosmetic only — real
 * clock-based rewards (early bird, golden hour, full moon…) never use it.
 */
export function spinClockNow(notches = 1) {
  if (!inited || !live || !ambienceOn || prefersReducedMotion()) return null;
  const n = Math.max(-12, Math.min(12, Math.round(Number(notches) || 1))) || 1;
  skyBoost = (((skyBoost + n * 60) % 1440) + 1440) % 1440;
  spins += 1;
  document.querySelectorAll('[data-nean-clock]').forEach((el) => el.classList.add('is-spinning'));
  setTimeout(() => {
    document.querySelectorAll('[data-nean-clock]').forEach((el) => el.classList.remove('is-spinning'));
  }, 1400);
  kickTimeWarp(n);
  updateClockAndSky();
  playSfx('whoosh');
  try { emit('secret:gesture', { code: 'time_travel' }); } catch { /* ignore */ }
  return clockSnapshot();
}

function phaseInfo(min) {
  const h = min / 60;
  if (h >= 5 && h < 8) return { label: 'dawn', icon: 'sun' };
  if (h >= 8 && h < 12) return { label: 'morning', icon: 'sun' };
  if (h >= 12 && h < 15) return { label: 'noon', icon: 'sun' };
  if (h >= 15 && h < 18) return { label: 'afternoon', icon: 'sun' };
  if (h >= 18 && h < 21) return { label: 'dusk', icon: 'moon' };
  return { label: 'night', icon: 'moon' };
}

function nightFactor(min) {
  const h = min / 60;
  if (h >= 20 || h < 5) return 1;
  if (h >= 17 && h < 20) return (h - 17) / 3;
  if (h >= 5 && h < 8) return 1 - (h - 5) / 3;
  return 0;
}

function hexToRgb(hex) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function mixRgb(a, b, k) {
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * k)}, ${Math.round(a[1] + (b[1] - a[1]) * k)}, ${Math.round(a[2] + (b[2] - a[2]) * k)})`;
}
function skyAt(min) {
  const hour = min / 60; // minutes 0..1440 → hours 0..24
  let i = 0;
  while (i < SKY_KEYS.length - 1 && hour >= SKY_KEYS[i + 1].m) i++;
  const a = SKY_KEYS[i];
  const b = SKY_KEYS[Math.min(SKY_KEYS.length - 1, i + 1)];
  const span = Math.max(0.001, b.m - a.m);
  const k = Math.max(0, Math.min(1, (hour - a.m) / span));
  return {
    top: mixRgb(hexToRgb(a.top), hexToRgb(b.top), k),
    bot: mixRgb(hexToRgb(a.bot), hexToRgb(b.bot), k),
    glow: mixRgb(hexToRgb(a.glow), hexToRgb(b.glow), k)
  };
}

function formatClock(min) {
  const h = Math.floor(min / 60) % 24;
  const m = Math.floor(min % 60);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  try {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}

function updateClockAndSky() {
  const min = sceneMinutes();
  const info = phaseInfo(min);
  const time = formatClock(min);
  const dark = document.documentElement.dataset.theme === 'dark';

  if (skyEl) {
    const c = skyAt(min);
    skyEl.style.setProperty('--sky-top', c.top);
    skyEl.style.setProperty('--sky-bot', c.bot);
    skyEl.style.setProperty('--sky-glow', c.glow);
    const nf = nightFactor(min);
    skyEl.style.setProperty('--sky-alpha', String(Math.min(0.78, (dark ? 0.5 : 0.34) + nf * 0.14)));
  }

  document.querySelectorAll('[data-nean-clock]').forEach((el) => {
    el.hidden = !ambienceOn;
    el.title = `${info.label[0].toUpperCase() + info.label.slice(1)} · ${realtime ? 'real time' : '12-minute day'} — scroll, or drag left/right, to time travel`;
    el.innerHTML = `${icon(info.icon, 14)}<span class="clock-text"><span class="clock-time">${time}</span><span class="clock-phase">${info.label}</span></span>`;
  });
}

/* ------------------------------------------------------------------ */
/* Ambient events: falling hearts/stars, morphing star                */
/* ------------------------------------------------------------------ */
function gutterBounds() {
  const sidebar = W >= 1024 ? 76 : 0;
  const contentW = Math.min(720, W - sidebar);
  const colLeft = sidebar + Math.max(0, (W - sidebar - contentW) / 2);
  const colRight = colLeft + contentW;
  return {
    left: { min: sidebar + 8, max: colLeft - 14 },
    right: { min: colRight + 14, max: W - 8 },
    top: 72,
    bottom: H - 150
  };
}

function canEvents() {
  return live && eventsOn && !prefersReducedMotion();
}

function scheduleEvent(delay) {
  clearTimeout(eventTimer);
  eventTimer = 0;
  if (!canEvents()) return;
  eventTimer = setTimeout(runEvent, delay ?? rand(15000, 30000));
}

function runEvent() {
  eventTimer = 0;
  if (!canEvents() || document.hidden) { scheduleEvent(18000); return; }
  const kind = pick(['fall', 'morph']);
  if (kind === 'fall') {
    fallBurst = { until: performance.now() + 4800, next: 0 };
  } else {
    const pos = pickSpot();
    morph = { x: pos.x, y: pos.y, born: performance.now(), life: 8200, seed: rand(0, 10) };
  }
  scheduleEvent(rand(17000, 31000));
}

function pickSpot() {
  const b = gutterBounds();
  const leftW = b.left.max - b.left.min;
  const rightW = b.right.max - b.right.min;
  const useLeft = leftW > rightW;
  const g = useLeft ? b.left : b.right;
  const width = Math.max(0, g.max - g.min);
  if (width > 30) {
    return {
      x: useLeft ? g.min + Math.min(width, rand(10, 70)) : g.min + Math.max(0, width - rand(10, 70)),
      y: rand(b.top + 30, Math.max(b.top + 60, b.bottom - 20))
    };
  }
  // narrow screens: near the top corners, still behind content
  return { x: Math.random() < 0.5 ? rand(14, 46) : W - rand(46, 80), y: rand(90, Math.max(120, H * 0.35)) };
}

function spawnFaller() {
  const kind = Math.random() < 0.55 ? 'heart' : 'star';
  fallers.push({
    kind,
    x: rand(8, W - 8),
    y: -24,
    vy: rand(55, 120),
    vx: rand(-14, 14),
    px: Math.random() < 0.35 ? 3 : 2,
    seed: rand(0, 10),
    spin: rand(0, 6),
    color: kind === 'heart' ? (Math.random() < 0.5 ? pal.heart : pal.heart2) : pal.star
  });
}

/* ---------- Morphing star: tappable hit target for "star wish" ---------- */
function ensureMorphEl() {
  if (morphEl && morphEl.isConnected) return morphEl;
  morphEl = document.createElement('button');
  morphEl.type = 'button';
  morphEl.className = 'fx-morph-star';
  morphEl.dataset.morphStar = '';
  morphEl.setAttribute('aria-label', 'Catch the star and make a wish');
  morphEl.title = 'Catch the star!';
  morphEl.innerHTML = '<span class="fx-morph-glint" aria-hidden="true"></span>';
  morphEl.addEventListener('click', catchMorphStar);
  document.body.appendChild(morphEl);
  return morphEl;
}

function removeMorphEl() {
  if (!morphEl) return;
  try { morphEl.remove(); } catch { /* ignore */ }
  morphEl = null;
}

function catchMorphStar(e) {
  if (e) { e.preventDefault(); e.stopPropagation(); }
  if (!morph || !canEvents()) return;
  morph = null;
  removeMorphEl();
  playSfx('twinkle');
  try { emit('secret:gesture', { code: 'star_wish' }); } catch { /* ignore */ }
  try { emit('star:caught'); } catch { /* ignore */ }
}

function drawMorph(now) {
  if (!morph) { removeMorphEl(); return; }
  const elapsed = now - morph.born;
  if (elapsed >= morph.life) { morph = null; removeMorphEl(); return; }
  const fade = Math.min(1, elapsed / 500) * Math.min(1, (morph.life - elapsed) / 700);
  const seq = [STAR, HEART, FLOWER];
  const step = 1500;
  const idx = Math.floor(elapsed / step) % seq.length;
  const next = (idx + 1) % seq.length;
  const k = (elapsed % step) / step;
  const pulse = 1 + Math.sin(elapsed / 380) * 0.06;
  const px = 3;
  const x = morph.x + Math.sin(elapsed / 900 + morph.seed) * 4;
  const y = morph.y + Math.cos(elapsed / 1100 + morph.seed) * 3;
  const color = idx === 1 || next === 1 ? pal.heart : pal.gold;
  drawPattern(ctx, seq[idx], x, y, px * pulse, color, fade * (1 - k) * 0.85);
  drawPattern(ctx, seq[next], x, y, px * pulse, color, fade * k * 0.85);
  // Keep the tappable hit target sitting right on the star.
  const el = ensureMorphEl();
  if (el) {
    const size = 48;
    const cx = x + px * 2.5 + 1;
    const cy = y + px * 2.5 + 1;
    el.style.transform = `translate3d(${Math.round(cx - size / 2)}px, ${Math.round(cy - size / 2)}px, 0)`;
  }
}

/* Animation loop                                                      */
/* ------------------------------------------------------------------ */
let timeOffset = 0;

function step(now) {
  raf = 0;
  if (!ctx || !ambienceOn || !live || document.hidden || prefersReducedMotion()) return;
  const raw = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
  lastT = now;
  const k = timeScale();
  timeOffset += raw * (k - 1);
  const t = now / 1000 + timeOffset;
  const dt = raw * k;

  ctx.clearRect(0, 0, W, H);
  const min = sceneMinutes();
  const nf = nightFactor(min);

  // clouds (behind everything)
  for (const c of clouds) {
    c.x += c.speed * dt;
    const w = 16 * c.px;
    if (c.x > W + w) c.x = -w;
    if (c.x < -w) c.x = W + w;
    const drift = Math.sin(t * 0.25 + c.seed) * 2;
    drawPattern(ctx, CLOUD, c.x, c.y + drift, c.px, pal.cloud, c.alpha);
    ctx.globalAlpha = c.alpha * 0.5;
    ctx.fillStyle = pal.cloudShade;
    ctx.fillRect(Math.round(c.x) + 2 * c.px, Math.round(c.y + drift) + 5 * c.px, 13 * c.px, c.px);
    ctx.globalAlpha = 1;
  }

  // floating hearts
  for (const h of hearts) {
    h.y -= h.vy * dt;
    const x = h.x + Math.sin(t * 0.6 + h.seed) * 14;
    if (h.y < -24) {
      h.y = H + rand(10, 60);
      h.x = rand(20, Math.max(40, W - 20));
    } else if (h.y > H + 60) {
      h.y = -24;
      h.x = rand(20, Math.max(40, W - 20));
    }
    drawPattern(ctx, HEART, x, h.y, h.px, pal[h.color], h.alpha);
  }

  // fireflies at dusk / night
  if (nf > 0.02) {
    for (const f of fireflies) {
      f.x += (f.vx + Math.sin(t * 0.7 + f.seed) * 6) * dt;
      f.y += (f.vy + Math.cos(t * 0.5 + f.seed * 1.3) * 5) * dt;
      if (f.x < 10) f.x = W - 10;
      if (f.x > W - 10) f.x = 10;
      if (f.y < H * 0.2) f.y = H - 24;
      if (f.y > H - 16) f.y = H * 0.3;
      const glow = 0.25 + 0.75 * Math.max(0, Math.sin(t * 1.6 + f.seed));
      const a = f.alpha * glow * nf;
      ctx.globalAlpha = a * 0.28;
      ctx.fillStyle = pal.firefly;
      const s = f.px;
      ctx.fillRect(Math.round(f.x) - s * 2, Math.round(f.y) - s * 2, s * 5, s * 5);
      ctx.globalAlpha = a;
      ctx.fillRect(Math.round(f.x), Math.round(f.y), s, s);
      ctx.globalAlpha = 1;
    }
  }

  // falling burst
  if (fallBurst) {
    if (now >= fallBurst.until) {
      fallBurst = null;
    } else if (now >= fallBurst.next) {
      fallBurst.next = now + rand(110, 240);
      spawnFaller();
    }
  }
  fallers = fallers.filter((f) => f.y < H + 30 && f.y > -60);
  for (const f of fallers) {
    f.y += f.vy * dt;
    f.x += (f.vx + Math.sin(t * 1.2 + f.seed) * 18) * dt;
    const pat = f.kind === 'heart' ? HEART : STAR;
    const tw = f.kind === 'star' ? 0.65 + Math.abs(Math.sin(t * 3 + f.spin)) * 0.35 : 1;
    drawPattern(ctx, pat, f.x, f.y, f.px, f.color, 0.55 * tw);
  }

  // morphing star
  drawMorph(now);

  raf = requestAnimationFrame(step);
}

function startLoop() {
  if (raf) return;
  if (!live || !ambienceOn || document.hidden || prefersReducedMotion()) return;
  lastT = 0;
  raf = requestAnimationFrame(step);
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (ctx) ctx.clearRect(0, 0, W, H);
}

function startClock() {
  if (clockTimer) return;
  updateClockAndSky();
  clockTimer = setInterval(updateClockAndSky, 1000);
}
function stopClock() {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = 0;
}

/* ------------------------------------------------------------------ */
/* Sync with prefs / live state                                        */
/* ------------------------------------------------------------------ */
function sync() {
  const prefs = getPrefs();
  const nextAmb = fxEnabled(prefs, 'ambience');
  const nextEv = fxEnabled(prefs, 'events');
  const ambChanged = nextAmb !== ambienceOn;
  const evChanged = nextEv !== eventsOn;
  ambienceOn = nextAmb;
  eventsOn = nextEv;
  realtime = prefs.clockRealtime === true;

  if (skyEl) skyEl.classList.toggle('on', ambienceOn && live);
  if (canvas) canvas.classList.toggle('on', ambienceOn && live);

  if (ambienceOn && live) {
    startLoop();
    startClock();
  } else {
    stopLoop();
    stopClock();
  }
  updateClockAndSky();

  if (eventsOn && live) {
    if (evChanged || !eventTimer) scheduleEvent();
  } else {
    clearTimeout(eventTimer);
    eventTimer = 0;
    fallBurst = null;
    morph = null;
    fallers = [];
    removeMorphEl();
  }
  void ambChanged;
}

/** Debug/test hook: fire one ambient event now ('fall' | 'morph'). */
export function triggerAmbientEvent(kind) {
  if (!canEvents()) return false;
  if (kind === 'fall') {
    fallBurst = { until: performance.now() + 4800, next: 0 };
    return true;
  }
  if (kind === 'morph') {
    const pos = pickSpot();
    morph = { x: pos.x, y: pos.y, born: performance.now(), life: 8200, seed: rand(0, 10) };
    return true;
  }
  return false;
}

export function setAmbienceLive(on) {
  const next = Boolean(on);
  if (next === live) return;
  live = next;
  if (!live) {
    clearTimeout(eventTimer);
    eventTimer = 0;
    fallBurst = null;
    morph = null;
    fallers = [];
    removeMorphEl();
    skyBoost = 0;
    spins = 0;
    wheelAcc = 0;
  }
  sync();
}

/* Mouse wheel / trackpad scroll over the pixel clock gives it a spin. */
function onClockWheel(e) {
  const target = e.target instanceof Element ? e.target.closest('[data-nean-clock]') : null;
  if (!target) return;
  if (!inited || !live || !ambienceOn || prefersReducedMotion()) return;
  e.preventDefault();
  wheelAcc += (Number(e.deltaY) || 0) + (Number(e.deltaX) || 0);
  clearTimeout(wheelResetTimer);
  wheelResetTimer = setTimeout(() => { wheelAcc = 0; }, 700);
  if (Math.abs(wheelAcc) >= 100) {
    const notches = Math.max(1, Math.min(6, Math.abs(Math.round(wheelAcc / 100))));
    const sign = wheelAcc < 0 ? -1 : 1;
    wheelAcc = 0;
    spinClockNow(sign * notches);
  }
}

let clockDrag = null;

function onClockPointerDown(e) {
  if (e.button > 0 || !(e.target instanceof Element) || !e.target.closest('[data-nean-clock]')) return;
  clockDrag = { x: e.clientX, acc: 0 };
}

function onClockPointerMove(e) {
  if (!clockDrag) return;
  clockDrag.acc += e.clientX - clockDrag.x;
  clockDrag.x = e.clientX;
  while (Math.abs(clockDrag.acc) >= 24) {
    const step = clockDrag.acc > 0 ? 1 : -1;
    clockDrag.acc -= step * 24;
    spinClockNow(step);
  }
}

function endClockDrag() {
  clockDrag = null;
}

export function initAmbience() {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  pal = readPalette();

  skyEl = document.createElement('div');
  skyEl.className = 'fx-sky';
  skyEl.setAttribute('aria-hidden', 'true');

  canvas = document.createElement('canvas');
  canvas.className = 'fx-ambience';
  canvas.setAttribute('aria-hidden', 'true');

  const fxBg = document.querySelector('.fx-bg');
  const anchor = fxBg && fxBg.parentNode ? fxBg : document.body.firstChild;
  if (anchor && anchor.parentNode) {
    anchor.parentNode.insertBefore(skyEl, anchor);
    anchor.parentNode.insertBefore(canvas, anchor);
  } else {
    document.body.prepend(skyEl, canvas);
  }

  ctx = canvas.getContext('2d');
  W = window.innerWidth;
  H = window.innerHeight;
  layout();
  sync();

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layout();
    }, 150);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopLoop();
      stopClock();
      clearTimeout(eventTimer);
      eventTimer = 0;
    } else {
      sync();
    }
  });

  window.addEventListener('nean:theme', () => {
    pal = readPalette();
    updateClockAndSky();
  });
  window.addEventListener('nean:prefs', () => {
    pal = readPalette();
    sync();
  });
  document.addEventListener('wheel', onClockWheel, { passive: false });
  document.addEventListener('pointerdown', onClockPointerDown, { passive: true });
  document.addEventListener('pointermove', onClockPointerMove, { passive: true });
  document.addEventListener('pointerup', endClockDrag);
  document.addEventListener('pointercancel', endClockDrag);
}
