/*
 * NEAN — weather & seasons (in-app sky layer, z-index 0, behind all content).
 *
 * Weather is deterministic and shared: the whole app looks at the same 30-minute
 * UTC slot, hashes it into a precipitation roll, and picks rain / snow / petals
 * from the viewer's real local season (month):
 *
 *   winter (Dec–Feb)  → snow or clear
 *   spring (Mar–May)  → petals, light rain or clear
 *   summer (Jun–Aug)  → rain, petals or clear
 *   autumn (Sep–Nov)  → petals, rain or clear
 *
 * The 12-minute pixel-clock sky cycle is untouched; this module only draws the
 * precipitation layer on top of the sky and below #shell. It is part of the
 * `weather` effects group: off with reduce-motion / master switch / group
 * toggle, paused in hidden tabs, lighter on phones, never interactive.
 */
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';
import { icon } from './icons.js';

const SLOT_MS = 30 * 60 * 1000;
const TICK_MS = 20000;

export const WEATHER_KINDS = ['clear', 'rain', 'snow', 'petals'];

export const WEATHER_META = {
  clear: { label: 'Clear', icon: 'sun' },
  rain: { label: 'Rain', icon: 'rain' },
  snow: { label: 'Snow', icon: 'snow' },
  petals: { label: 'Petals', icon: 'petal' }
};

export const SEASON_META = {
  winter: { label: 'Winter' },
  spring: { label: 'Spring' },
  summer: { label: 'Summer' },
  autumn: { label: 'Autumn' }
};

/* Deterministic roll table per season: [upper bound (exclusive) on roll 0..99, kind]. */
const ROLL_TABLE = {
  winter: [[60, 'snow'], [100, 'clear']],
  spring: [[56, 'petals'], [78, 'rain'], [100, 'clear']],
  summer: [[42, 'rain'], [62, 'petals'], [100, 'clear']],
  autumn: [[46, 'petals'], [68, 'rain'], [100, 'clear']]
};

/** Season of a 0-based local month index (Date#getMonth). */
export function seasonForMonth(month) {
  const m = ((Number(month) || 0) % 12 + 12) % 12;
  if (m === 11 || m <= 1) return 'winter';
  if (m <= 4) return 'spring';
  if (m <= 7) return 'summer';
  return 'autumn';
}

/** FNV-1a 32-bit hash with a small avalanche mix. */
function hash32(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995);
  h ^= h >>> 15;
  return h >>> 0;
}

/**
 * Pure, deterministic weather for a moment in time.
 * Uses the UTC 30-minute slot (shared by everyone) and the viewer's local month
 * (season). `now` may be a Date, epoch ms or ISO string; defaults to now.
 */
export function weatherAt(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const ms = Number.isFinite(d.getTime()) ? d.getTime() : Date.now();
  const slot = Math.floor(ms / SLOT_MS);
  const h = hash32('nean-weather:v1:' + slot);
  const season = seasonForMonth(d.getMonth());
  const roll = h % 100;
  let kind = 'clear';
  for (const [upto, k] of ROLL_TABLE[season]) {
    if (roll < upto) { kind = k; break; }
  }
  const intensity = kind === 'clear' ? 0 : Math.round((0.55 + (((h >>> 8) % 46) / 100)) * 100) / 100;
  return {
    kind,
    season,
    intensity,
    slot,
    seed: h >>> 16,
    label: WEATHER_META[kind].label,
    seasonLabel: SEASON_META[season].label
  };
}

/* ------------------------------------------------------------------ */
/* Runtime                                                             */
/* ------------------------------------------------------------------ */
let canvas = null;
let ctx = null;
let W = 0;
let H = 0;
let raf = 0;
let lastT = 0;
let ticker = 0;
let resizeTimer = 0;
let inited = false;
let live = false;
let enabled = false;
let on = false;
let forced = null; // null = natural weather; otherwise 'clear' | 'rain' | 'snow' | 'petals'
let cur = null; // { kind, season, intensity, seed, source }
let particles = [];
let builtKey = '';
let frames = 0;
let pal = null;

function rand(min, max) { return min + Math.random() * (max - min); }

/** Small deterministic PRNG so the same slot draws the same-looking sky. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readPalette() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme === 'dark';
  const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  return {
    dark,
    accent: v('--accent', '#B58AD9'),
    primary: v('--primary', '#4B2067'),
    gold: v('--gold', '#C49A6C'),
    rain: dark ? 'rgba(196,176,245,0.92)' : '#7C63B8',
    snow: dark ? '#F6F1FF' : '#A493E2',
    petalA: dark ? '#EAB9DF' : '#E58FB0',
    petalB: dark ? '#D8C2F5' : '#B58AD9',
    petalC: dark ? '#E9C79B' : '#C49A6C',
    petalD: dark ? '#F4D8E6' : '#F3C6D8'
  };
}

function naturalInfo(now = new Date()) {
  return weatherAt(now);
}

function activeInfo(now = new Date()) {
  const nat = naturalInfo(now);
  if (forced === null) return { ...nat, source: 'natural' };
  const kind = forced;
  return {
    kind,
    season: nat.season,
    intensity: kind === 'clear' ? 0 : 0.9,
    seed: nat.seed,
    slot: nat.slot,
    source: 'forced'
  };
}

/* ------------------------------------------------------------------ */
/* Sprites                                                             */
/* ------------------------------------------------------------------ */
const FLAKES = [
  ['.X.', 'XXX', '.X.'],
  ['X.X', '.X.', 'X.X'],
  ['.X.', '.X.', 'XXX'],
  ['XX.', '.XX']
];
const PETALS = [
  ['.XX.', 'XXXX', '.XX.', '..X.'],
  ['XX..', 'XXX.', '.XXX', '..XX'],
  ['.XX.', '.XX.', 'XX..', 'X...'],
  ['..XX', '.XXX', 'XXXX', '.XX.']
];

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
/* Particles                                                           */
/* ------------------------------------------------------------------ */
function particleCount(kind, intensity) {
  const phone = W < 720;
  const base = kind === 'rain' ? (phone ? 34 : 72) : kind === 'snow' ? (phone ? 22 : 48) : (phone ? 12 : 26);
  return Math.max(4, Math.round(base * Math.max(0.45, intensity || 0.6)));
}

function rebuild() {
  const kind = cur?.kind || 'clear';
  const intensity = cur?.intensity || 0;
  builtKey = `${kind}|${cur?.season || ''}|${intensity}|${W}x${H}`;
  frames = 0;
  particles = [];
  if (kind === 'clear' || !W || !H) return;
  const rng = mulberry32(((cur?.seed || 1) ^ 0x9e3779b9) + kind.length * 7919);
  const n = particleCount(kind, intensity);
  for (let i = 0; i < n; i++) {
    if (kind === 'rain') {
      const len = 8 + Math.floor(rng() * 9);
      particles.push({
        x: rng() * (W + 160) - 60,
        y: rng() * (H + 40) - 60,
        len,
        w: rng() < 0.35 ? 2 : 1,
        vy: 520 + rng() * 320,
        vx: -150 - rng() * 90,
        alpha: 0.32 + rng() * 0.38
      });
    } else if (kind === 'snow') {
      particles.push({
        x: rng() * W,
        y: rng() * H,
        px: rng() < 0.4 ? 2 : 3,
        shape: Math.floor(rng() * FLAKES.length),
        vy: 26 + rng() * 42,
        drift: -8 + rng() * 16,
        sway: 14 + rng() * 34,
        freq: 0.5 + rng() * 0.9,
        phase: rng() * Math.PI * 2,
        alpha: 0.5 + rng() * 0.4,
        twinkle: rng() * Math.PI * 2
      });
    } else {
      const colors = ['petalA', 'petalB', 'petalC', 'petalD'];
      particles.push({
        x: rng() * W,
        y: rng() * H,
        px: rng() < 0.45 ? 2 : 3,
        color: colors[Math.floor(rng() * colors.length)],
        vy: 30 + rng() * 40,
        drift: -18 + rng() * 36,
        sway: 18 + rng() * 38,
        freq: 0.6 + rng() * 1.1,
        phase: rng() * Math.PI * 2,
        spin: 2.2 + rng() * 3.2,
        alpha: 0.55 + rng() * 0.35
      });
    }
  }
}

function wrapParticle(p, dt, t) {
  if (cur.kind === 'rain') {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.y > H + 24) { p.y = -24 - Math.random() * 40; p.x = Math.random() * (W + 160); }
    if (p.x < -40) p.x = W + 30 + Math.random() * 30;
  } else if (cur.kind === 'snow') {
    p.x += (p.drift + Math.sin(t * p.freq + p.phase) * p.sway) * dt;
    p.y += p.vy * dt;
    if (p.y > H + 20) { p.y = -20; p.x = Math.random() * W; }
    if (p.x < -20) p.x = W + 12;
    if (p.x > W + 20) p.x = -12;
  } else {
    p.x += (p.drift + Math.sin(t * p.freq + p.phase) * p.sway) * dt;
    p.y += p.vy * dt;
    if (p.y > H + 20) { p.y = -20; p.x = Math.random() * W; }
    if (p.x < -30) p.x = W + 16;
    if (p.x > W + 30) p.x = -16;
  }
}

function drawParticles(t) {
  if (!cur || cur.kind === 'clear') return;
  if (cur.kind === 'rain') {
    ctx.fillStyle = pal.rain;
    for (const p of particles) {
      ctx.globalAlpha = p.alpha;
      const x = Math.round(p.x);
      const y = Math.round(p.y);
      ctx.fillRect(x, y, p.w, p.len);
      // little pixel step at the leading edge so the streak reads as motion
      ctx.globalAlpha = p.alpha * 0.55;
      ctx.fillRect(x - 2, y + p.len - 2, p.w + 1, 2);
    }
    ctx.globalAlpha = 1;
  } else if (cur.kind === 'snow') {
    for (const p of particles) {
      const tw = 0.7 + 0.3 * Math.sin(t * 2.2 + p.twinkle);
      drawPattern(ctx, FLAKES[p.shape], p.x, p.y, p.px, pal.snow, p.alpha * tw);
    }
  } else {
    for (const p of particles) {
      const idx = Math.abs(Math.floor((t * p.spin + p.phase) / 1.4)) % PETALS.length;
      // gentle flutter: shift to the mirrored petal shape as it turns over
      const pat = PETALS[idx];
      drawPattern(ctx, pat, p.x, p.y, p.px, pal[p.color], p.alpha);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Loop                                                                */
/* ------------------------------------------------------------------ */
function step(now) {
  raf = 0;
  if (!ctx || !on || !live || document.hidden || prefersReducedMotion()) return;
  const dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
  lastT = now;
  const t = now / 1000;
  ctx.clearRect(0, 0, W, H);
  for (const p of particles) wrapParticle(p, dt, t);
  drawParticles(t);
  frames += 1;
  raf = requestAnimationFrame(step);
}

function startLoop() {
  if (raf) return;
  if (!on || !live || document.hidden || prefersReducedMotion()) return;
  lastT = 0;
  raf = requestAnimationFrame(step);
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  if (ctx) ctx.clearRect(0, 0, W, H);
}

function layout() {
  if (!canvas) return;
  W = window.innerWidth;
  H = window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  builtKey = '';
}

/* ------------------------------------------------------------------ */
/* Chips (sidebar + topbar readout)                                    */
/* ------------------------------------------------------------------ */
function updateChips(info) {
  const show = Boolean(live && enabled && info && info.kind !== 'clear');
  const meta = WEATHER_META[info?.kind || 'clear'];
  const seasonLabel = SEASON_META[info?.season || 'winter'].label;
  document.querySelectorAll('[data-nean-weather]').forEach((el) => {
    el.hidden = !show;
    if (!show) return;
    el.dataset.kind = info.kind;
    el.dataset.season = info.season;
    el.title = `${meta.label} · ${seasonLabel} — live weather for your season`;
    el.innerHTML = `${icon(meta.icon, 14)}<span class="weather-text"><span class="weather-kind">${meta.label}</span><span class="weather-season">${seasonLabel}</span></span>`;
  });
}

/* ------------------------------------------------------------------ */
/* Sync                                                                */
/* ------------------------------------------------------------------ */
function sync() {
  if (!inited) return;
  const prefs = getPrefs();
  enabled = fxEnabled(prefs, 'weather');
  const info = activeInfo(new Date());
  cur = info;
  on = Boolean(enabled && live && !prefersReducedMotion() && info.kind !== 'clear');
  const key = `${info.kind}|${info.season}|${info.intensity}|${W}x${H}`;
  if (on && key !== builtKey) rebuild();

  if (canvas) {
    canvas.classList.toggle('on', on);
    canvas.dataset.kind = info.kind;
    canvas.dataset.season = info.season;
    canvas.dataset.source = info.source;
  }
  document.body.classList.toggle('weather-on', on);
  document.body.dataset.weather = info.kind;

  if (on) startLoop();
  else {
    stopLoop();
    particles = [];
    frames = 0;
    builtKey = '';
  }
  // Keep the 20 s re-evaluation alive while the layer is wanted (even in clear
  // weather) so the next slot's rain/snow/petals appears without a reload.
  if (enabled && live) startTicker();
  else stopTicker();
  updateChips(info);
  try { window.dispatchEvent(new CustomEvent('nean:weather', { detail: { kind: info.kind, on } })); } catch { /* ignore */ }
}

/**
 * True when it is raining right now in the live weather layer (Weather group
 * on, app running, not reduced motion). Used by the DM umbrella.
 */
export function isRainingNow() {
  return Boolean(inited && live && enabled && !prefersReducedMotion() && cur && cur.kind === 'rain' && on);
}

function startTicker() {
  if (ticker) return;
  ticker = setInterval(() => {
    if (!live) return;
    // Re-evaluate the natural slot (or the forced override) every 20 s.
    sync();
  }, TICK_MS);
}
function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = 0;
}

export function setWeatherLive(next) {
  const onNow = Boolean(next);
  if (onNow === live) return;
  live = onNow;
  if (!live) stopTicker();
  sync();
}

/** Debug/test hook: force a kind, or pass null/'auto' to return to natural weather. */
export function setWeatherNow(kind) {
  if (kind === null || kind === undefined || kind === 'auto') forced = null;
  else if (WEATHER_KINDS.includes(kind)) forced = kind;
  else return false;
  sync();
  return true;
}

/** Debug/test hook: what the weather layer is doing right now. */
export function weatherSnapshot() {
  const info = cur || activeInfo(new Date());
  return {
    kind: info.kind,
    season: info.season,
    intensity: info.intensity,
    label: WEATHER_META[info.kind].label,
    seasonLabel: SEASON_META[info.season].label,
    source: info.source,
    forced: forced || null,
    enabled,
    live,
    on,
    running: Boolean(raf),
    frames,
    particles: particles.length,
    canvasShown: Boolean(canvas && canvas.classList.contains('on')),
    reduced: prefersReducedMotion(),
    hidden: document.hidden,
    chips: [...document.querySelectorAll('[data-nean-weather]')].filter((el) => !el.hidden).length
  };
}

export function initWeather() {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  pal = readPalette();

  canvas = document.createElement('canvas');
  canvas.className = 'fx-weather';
  canvas.setAttribute('aria-hidden', 'true');
  const ambience = document.querySelector('.fx-ambience');
  if (ambience && ambience.parentNode) ambience.parentNode.insertBefore(canvas, ambience.nextSibling);
  else {
    const fxBg = document.querySelector('.fx-bg');
    const anchor = fxBg && fxBg.parentNode ? fxBg : document.body.firstChild;
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(canvas, anchor);
    else document.body.prepend(canvas);
  }

  ctx = canvas.getContext('2d');
  layout();
  sync();

  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      layout();
      sync();
    }, 150);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopLoop();
    } else {
      sync();
    }
  });

  window.addEventListener('nean:theme', () => {
    pal = readPalette();
    sync();
  });
  window.addEventListener('nean:prefs', () => {
    pal = readPalette();
    sync();
  });
}
