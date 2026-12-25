/*
 * NEAN — avatar butterflies (in-app only).
 *
 * 1. Resident butterfly: sits on your own profile picture (sidebar "you" chip
 *    and your profile header). It glows while Profile is the active section,
 *    and glows brighter when you hover the picture.
 * 2. Visitors: every 30–90 s a butterfly flies in to rest on someone else's
 *    avatar or post for 6–10 s, then flutters away. It never blocks clicks and
 *    leaves early if the pointer comes close.
 *
 * Controlled by Settings → Effects → Avatar butterfly.
 */
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';

const OPEN = [
  '..X.....X..',
  '.XXX...XXX.',
  'XXXXXXXXXXX',
  'XXXXX.XXXXX',
  '.XXXX.XXXXX',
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
const FLAP_SEQ = [0, 1, 2, 1];
const VISIT_MIN = 30000;
const VISIT_MAX = 90000;
const SIT_MIN = 6000;
const SIT_MAX = 10000;
const NEAR_PX = 58;

let inited = false;
let live = false;
let enabled = false;
let layer = null;
let observer = null;
let injectTimer = 0;
let residentTimer = 0;
let residentTick = 0;
let visitor = null;
let visitorRaf = 0;
let visitorTimer = 0;
let pointer = { x: -9999, y: -9999, valid: false };

function rand(min, max) { return min + Math.random() * (max - min); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }
function nowMs() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
function easeInOut(k) { return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; }

function canAvatars() {
  return inited && live && enabled && !prefersReducedMotion();
}

function colors() {
  const cs = getComputedStyle(document.documentElement);
  const dark = document.documentElement.dataset.theme === 'dark';
  const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  return {
    wing: v('--accent', '#B58AD9'),
    body: v('--primary', '#4B2067'),
    gold: v('--gold', '#C49A6C'),
    dark
  };
}

function drawButterfly(ctx, px, frame, col) {
  const pat = frame === 0 ? OPEN : frame === 1 ? HALF : CLOSED;
  ctx.clearRect(0, 0, 11 * px, 8 * px);
  ctx.fillStyle = col.wing;
  for (let r = 0; r < pat.length; r++) {
    const row = pat[r];
    for (let k = 0; k < row.length; k++) {
      if (row[k] === 'X') ctx.fillRect(k * px, r * px, px, px);
    }
  }
  // body + gold head
  ctx.fillStyle = col.body;
  ctx.fillRect(5 * px, 2 * px, px, 5 * px);
  ctx.fillStyle = col.gold;
  ctx.fillRect(5 * px, 2 * px, px, px);
}

/* ------------------------------------------------------------------ */
/* Resident butterfly on your own profile picture                      */
/* ------------------------------------------------------------------ */
function makeBfly(px, cls) {
  const wrap = document.createElement('span');
  wrap.className = `fx-avatar-bfly ${cls}`;
  wrap.dataset.bfly = 'resident';
  wrap.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-avatar-art';
  canvas.width = 11 * px;
  canvas.height = 8 * px;
  canvas.style.width = `${11 * px}px`;
  canvas.style.height = `${8 * px}px`;
  wrap.appendChild(canvas);
  return { wrap, canvas };
}

function drawResident(canvas, frame) {
  const px = Math.max(1, Math.round(canvas.width / 11));
  const ctx = canvas.getContext('2d');
  if (ctx) drawButterfly(ctx, px, FLAP_SEQ[frame % FLAP_SEQ.length], colors());
}

function bindHost(host) {
  if (host.dataset.fxBflyBound === '1') return;
  host.dataset.fxBflyBound = '1';
  host.addEventListener('pointerenter', () => {
    host.classList.add('fx-host-hover');
    const b = host.querySelector('.fx-avatar-bfly');
    if (b) b.classList.add('is-hover');
  });
  host.addEventListener('pointerleave', () => {
    host.classList.remove('fx-host-hover');
    const b = host.querySelector('.fx-avatar-bfly');
    if (b) b.classList.remove('is-hover');
  });
}

function updateActive() {
  const navActive = Boolean(document.querySelector('[data-nav="profile"].active'));
  document.querySelectorAll('.fx-avatar-bfly').forEach((b) => {
    const host = b.parentElement;
    const ownProfile = Boolean(host && host.hasAttribute('data-own-avatar'));
    const sidebar = Boolean(host && host.closest('.side-me'));
    const active = ownProfile || (sidebar && navActive);
    b.classList.toggle('is-active', active);
    if (host) host.classList.toggle('fx-host-active', active);
  });
}

function startResidentTimer() {
  if (residentTimer || !canAvatars() || document.hidden) return;
  const paint = () => {
    document.querySelectorAll('.fx-avatar-bfly .fx-avatar-art').forEach((c) => drawResident(c, residentTick));
  };
  paint();
  residentTimer = setInterval(() => {
    if (!canAvatars() || document.hidden) return;
    if (!document.querySelector('.fx-avatar-bfly')) { stopResidentTimer(); return; }
    residentTick += 1;
    paint();
  }, 170);
}

function stopResidentTimer() {
  if (residentTimer) clearInterval(residentTimer);
  residentTimer = 0;
}

function removeResidents() {
  stopResidentTimer();
  document.querySelectorAll('.fx-avatar-bfly[data-bfly="resident"]').forEach((el) => el.remove());
  document.querySelectorAll('.fx-host-hover').forEach((el) => el.classList.remove('fx-host-hover'));
}

function injectResidents() {
  if (!canAvatars()) return;
  // Sidebar "you" chip (wrapped in .side-me-avatar so the butterfly sits on the picture).
  const sideHost = document.querySelector('.side-me .side-me-avatar') || document.querySelector('.side-me');
  if (sideHost) {
    sideHost.classList.add('fx-avatar-host');
    if (!sideHost.querySelector('.fx-avatar-bfly')) {
      const made = makeBfly(2, 'is-sm');
      sideHost.appendChild(made.wrap);
      bindHost(sideHost);
      drawResident(made.canvas, residentTick);
    }
  }
  // Own profile header.
  document.querySelectorAll('[data-own-avatar]').forEach((ring) => {
    ring.classList.add('fx-avatar-host');
    if (!ring.querySelector('.fx-avatar-bfly')) {
      const made = makeBfly(3, 'is-lg');
      ring.appendChild(made.wrap);
      bindHost(ring);
      drawResident(made.canvas, residentTick);
    }
  });
  startResidentTimer();
  updateActive();
}

function scheduleInject(delay = 60) {
  clearTimeout(injectTimer);
  injectTimer = setTimeout(() => {
    injectTimer = 0;
    if (canAvatars()) injectResidents();
  }, delay);
}

/* ------------------------------------------------------------------ */
/* Visitor butterflies                                                 */
/* ------------------------------------------------------------------ */
function ensureLayer() {
  if (layer) return;
  layer = document.createElement('div');
  layer.className = 'fx-visitors';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);
}

function findTargets() {
  const W = window.innerWidth;
  const H = window.innerHeight;
  return [...document.querySelectorAll('.avatar')].filter((el) => {
    if (el.closest('.side-me') || el.closest('[data-own-avatar]')) return false;
    if (el.closest('.fx-avatar-bfly')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 28 || r.height < 28) return false;
    if (r.bottom < 8 || r.top > H - 8 || r.right < 8 || r.left > W - 8) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    return true;
  });
}

function drawVisitor(v, now, fast, col) {
  const speed = fast ? 95 : 230;
  const idx = Math.floor((now - v.born) / speed) % FLAP_SEQ.length;
  if (idx === v.frame) return;
  v.frame = idx;
  drawButterfly(v.ctx, 3, FLAP_SEQ[idx], col);
}

function scheduleVisitor(delay) {
  clearTimeout(visitorTimer);
  visitorTimer = 0;
  if (!canAvatars()) return;
  visitorTimer = setTimeout(() => {
    visitorTimer = 0;
    if (!canAvatars()) return;
    if (document.hidden) { scheduleVisitor(8000); return; }
    if (visitor) return;
    if (!triggerVisitor()) scheduleVisitor(9000);
  }, delay ?? rand(VISIT_MIN, VISIT_MAX));
}

/** Debug/test hook: send a visitor butterfly to an avatar/post right now. */
export function triggerVisitor() {
  if (!canAvatars() || visitor || document.hidden) return false;
  ensureLayer();
  const targets = findTargets();
  if (!targets.length) return false;
  const target = pick(targets);
  const rect = target.getBoundingClientRect();
  const tx = rect.right - 6;
  const ty = rect.top - 2;
  const W = window.innerWidth;
  const H = window.innerHeight;

  // Fly in from the nearest side edge along a curved path.
  const fromLeft = tx < W * 0.5;
  const sx = fromLeft ? -44 : W + 44;
  const sy = Math.max(24, Math.min(H - 24, ty + rand(-70, 70)));
  const mx = (sx + tx) / 2;
  const my = (sy + ty) / 2;
  const dx = tx - sx;
  const dy = ty - sy;
  const len = Math.hypot(dx, dy) || 1;
  const bend = rand(50, 130) * (Math.random() < 0.5 ? -1 : 1);
  const cx = mx + (-dy / len) * bend;
  const cy = my + (dx / len) * bend - 24;

  const el = document.createElement('div');
  el.className = 'fx-visitor';
  el.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  canvas.className = 'fx-visitor-art';
  canvas.width = 33;
  canvas.height = 24;
  canvas.style.width = '33px';
  canvas.style.height = '24px';
  el.appendChild(canvas);
  layer.appendChild(el);

  const v = {
    el, canvas, ctx: canvas.getContext('2d'), target,
    sx, sy, cx, cy, tx, ty, x: sx, y: sy,
    born: nowMs(), seed: rand(0, 10), frame: -1, lastT: 0,
    phase: 'fly', sitUntil: 0, awayAt: 0, vx: 0, vy: 0
  };
  visitor = v;
  el.style.transform = `translate3d(${(v.x - 16).toFixed(1)}px, ${(v.y - 12).toFixed(1)}px, 0)`;
  drawVisitor(v, v.born, true, colors());
  ensureVisitorLoop();
  return true;
}

function startAway(v, now, fromPointer) {
  if (v.phase === 'away') return;
  v.phase = 'away';
  v.awayAt = now;
  let ax;
  let ay;
  if (fromPointer) {
    ax = v.x - fromPointer.x;
    ay = v.y - fromPointer.y;
  } else {
    ax = v.x < window.innerWidth / 2 ? -1 : 1;
    ay = -1.2;
  }
  const len = Math.hypot(ax, ay) || 1;
  const speed = fromPointer ? 500 : 400;
  v.vx = (ax / len) * speed;
  v.vy = (ay / len) * speed - 70;
}

function finishVisitor(scheduleNext = true) {
  if (visitorRaf) cancelAnimationFrame(visitorRaf);
  visitorRaf = 0;
  if (visitor) {
    try { visitor.el.remove(); } catch { /* ignore */ }
    visitor = null;
  }
  if (scheduleNext && canAvatars() && !document.hidden) scheduleVisitor();
}

function visitorTick(now) {
  visitorRaf = 0;
  if (!visitor) return;
  if (!canAvatars() || document.hidden) { finishVisitor(false); return; }
  const v = visitor;
  const col = colors();
  const dt = Math.min(0.05, v.lastT ? (now - v.lastT) / 1000 : 0.016);
  v.lastT = now;

  if (v.phase === 'fly') {
    const k = clamp01((now - v.born) / 1300);
    const e = easeInOut(k);
    const inv = 1 - e;
    v.x = inv * inv * v.sx + 2 * inv * e * v.cx + e * e * v.tx;
    v.y = inv * inv * v.sy + 2 * inv * e * v.cy + e * e * v.ty;
    drawVisitor(v, now, true, col);
    if (k >= 1) {
      v.phase = 'sit';
      v.sitUntil = now + rand(SIT_MIN, SIT_MAX);
    }
  } else if (v.phase === 'sit') {
    const r = v.target && v.target.isConnected ? v.target.getBoundingClientRect() : null;
    const H = window.innerHeight;
    const W = window.innerWidth;
    if (!r || r.bottom < 4 || r.top > H - 4 || r.right < 4 || r.left > W - 4) {
      startAway(v, now, null);
    } else {
      v.tx = r.right - 6;
      v.ty = r.top - 2;
      v.x = v.tx + Math.sin(now / 900 + v.seed) * 1.2;
      v.y = v.ty + Math.sin(now / 520 + v.seed) * 1.6;
      drawVisitor(v, now, false, col);
      if (pointer.valid) {
        const dx = pointer.x - v.x;
        const dy = pointer.y - v.y;
        if (dx * dx + dy * dy < NEAR_PX * NEAR_PX) startAway(v, now, pointer);
      }
      if (v.phase === 'sit' && now >= v.sitUntil) startAway(v, now, null);
    }
  } else if (v.phase === 'away') {
    const k = clamp01((now - v.awayAt) / 1200);
    v.x += v.vx * dt;
    v.y += v.vy * dt;
    v.vy -= 50 * dt;
    v.el.style.opacity = String(Math.max(0, 1 - k));
    drawVisitor(v, now, true, col);
    if (k >= 1) { finishVisitor(); return; }
  }

  v.el.style.transform = `translate3d(${(v.x - 16).toFixed(1)}px, ${(v.y - 12).toFixed(1)}px, 0)`;
  visitorRaf = requestAnimationFrame(visitorTick);
}

function ensureVisitorLoop() {
  if (visitorRaf || !visitor) return;
  visitor.lastT = 0;
  visitorRaf = requestAnimationFrame(visitorTick);
}

/* ------------------------------------------------------------------ */
/* Sync + init                                                         */
/* ------------------------------------------------------------------ */
function sync() {
  const next = live && fxEnabled(getPrefs(), 'avatars') && !prefersReducedMotion();
  const changed = next !== enabled;
  enabled = next;
  if (layer) layer.classList.toggle('on', enabled);
  if (!enabled) {
    clearTimeout(visitorTimer);
    visitorTimer = 0;
    finishVisitor(false);
    removeResidents();
    return;
  }
  if (!live) return;
  injectResidents();
  if ((changed || !visitorTimer) && !visitor) scheduleVisitor();
}

/** Called by app.js when the signed-in shell opens/closes. */
export function setAvatarLive(on) {
  const next = Boolean(on);
  if (next === live) return;
  live = next;
  if (!live) {
    clearTimeout(visitorTimer);
    visitorTimer = 0;
    finishVisitor(false);
    removeResidents();
  }
  sync();
}

/** Debug/test snapshot of the current visitor. */
export function visitorSnapshot() {
  if (!visitor) return null;
  return {
    phase: visitor.phase,
    x: Math.round(visitor.x),
    y: Math.round(visitor.y),
    target: visitor.target ? `${visitor.target.tagName.toLowerCase()}.${visitor.target.className}` : null
  };
}

export function initAvatarFx() {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  ensureLayer();

  window.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.valid = true;
  }, { passive: true });
  window.addEventListener('pointerdown', (e) => {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.valid = true;
  }, { passive: true });
  window.addEventListener('blur', () => { pointer.valid = false; });

  window.addEventListener('nean:prefs', sync);
  window.addEventListener('nean:route', () => {
    updateActive();
    scheduleInject(40);
  });

  // Re-inject after route renders / header refreshes (profile header is replaced in place).
  const root = document.getElementById('shell') || document.body;
  observer = new MutationObserver(() => {
    if (canAvatars()) scheduleInject(70);
  });
  observer.observe(root, { childList: true, subtree: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (visitorRaf) cancelAnimationFrame(visitorRaf);
      visitorRaf = 0;
      clearTimeout(visitorTimer);
      visitorTimer = 0;
      stopResidentTimer();
    } else if (canAvatars()) {
      injectResidents();
      if (visitor) ensureVisitorLoop();
      else if (!visitorTimer) scheduleVisitor();
    }
  });

  window.addEventListener('resize', () => {
    if (canAvatars()) updateActive();
  });

  sync();
}
