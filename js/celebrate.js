/*
 * NEAN — celebrations & stickers (Phase 4, the "celebrate" effect group).
 *
 *   - Profile-complete confetti: once per account (flagged in profiles.settings)
 *     when you have an avatar, display name, bio and at least one post.
 *   - Post star: every 45–120 s a small pixel star falls along the outer edge of
 *     a visible post card, behind the card. One at a time, never blocks clicks.
 *   - Peelable stickers: decorative pixel stickers in the page gutters. Click
 *     one to peel it off; it curls back a little later.
 *   - Mushrooms: pixel mushrooms in the corner. They glow on hover and hop with
 *     a sparkle when clicked.
 *   - Sidebar flower: sits above your profile chip. Petals open when the rail
 *     expands (hover) and a click cycles the bloom and releases a butterfly.
 *
 * Everything here is decorative, respects Settings → Effects → Celebrations &
 * stickers (plus OS reduce-motion), pauses in hidden tabs and is hidden when
 * signed out.
 */
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';
import { getSupabase } from './supabase.js';
import { toast } from './ui.js';
import { butterfly } from './icons.js';
import { emit } from './state.js';
import { playSfx } from './sfx.js';

const CONFETTI_COLORS = ['#B58AD9', '#7C3AED', '#F6EBDD', '#C49A6C', '#E87FA8', '#F2C94C', '#9B6BD6'];
const STICKER_RETURN_MIN = 14000;
const STICKER_RETURN_MAX = 28000;
const STAR_MIN = 45000;
const STAR_MAX = 120000;

let inited = false;
let live = false;

let confettiLayer = null;
let confettiTimer = 0;
let starLayer = null;
let starTimer = 0;
let starEl = null;
let stickerLayer = null;
let mushLayer = null;
let sidebarObserver = null;
let flowerEl = null;
let bloomStage = 0;
let mushroomHops = 0;
let resizeTimer = 0;
// Secret code "mushroom ring": the corner mushrooms flash an order once, then
// you tap them back in that order to grow a fairy circle.
const ring = { active: false, flashing: false, sequence: [], step: 0, done: 0, timers: [], autoTimer: 0, fairyTimer: 0 };

/* ------------------------------------------------------------------ */
/* Pixel art helpers                                                   */
/* ------------------------------------------------------------------ */
function pixelSvg(rows, pal, cls = '', scale = 2) {
  const cols = Math.max(...rows.map((r) => r.length));
  let rects = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = pal[row[x]];
      if (c) rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/>`;
    }
  });
  return `<svg class="${cls}" viewBox="0 0 ${cols} ${rows.length}" width="${cols * scale}" height="${rows.length * scale}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

const STICKER_ART = {
  heart: {
    scale: 2,
    pal: { o: '#F6EBDD', '#': '#E87FA8', '+': '#FFD1E3' },
    rows: [
      '...oo..oo...',
      '..o##oo##o..',
      '.o##+##+##o.',
      '.o########o.',
      '..o######o..',
      '...o####o...',
      '....o##o....',
      '.....oo.....'
    ]
  },
  star: {
    scale: 2,
    pal: { o: '#F6EBDD', '#': '#F2C94C', '+': '#FBE7A1' },
    rows: [
      '....o....',
      '...o#o...',
      '...o#o...',
      'ooo+#+ooo',
      'o##+#+##o',
      '.o#####o.',
      '..o###o..',
      '.o##o##o.',
      '.oo...oo.'
    ]
  },
  flower: {
    scale: 2,
    pal: { o: '#F6EBDD', '#': '#E87FA8', '+': '#F2C94C' },
    rows: [
      '...ooo...',
      '..o###o..',
      '.oo#+#oo.',
      'o##+#+##o',
      'o#+++++#o',
      'o##+#+##o',
      '.oo#+#oo.',
      '..o###o..',
      '...ooo...'
    ]
  }
};

const STICKER_SLOTS = [
  { key: 'l1', kind: 'heart', side: 'left', y: 0.3 },
  { key: 'l2', kind: 'flower', side: 'left', y: 0.64 },
  { key: 'r1', kind: 'star', side: 'right', y: 0.44 }
];

const MUSHROOM_ART = {
  pal: { o: '#3B2418', '#': '#9B6BD6', '+': '#F6EBDD', s: '#C49A6C' },
  rows: [
    '....oooo....',
    '..oo####oo..',
    '.o##+##+##o.',
    'o###+##+###o',
    'o##########o',
    'o#+######+#o',
    '.oooooooooo.',
    '....osso....',
    '....osso....',
    '....osso....',
    '...oossoo...',
    '...oooooo...'
  ]
};

const FLOWER_ART = {
  pal: { o: '#3B2418', '#': '#E87FA8', '+': '#F2C94C', s: '#7BA05B', l: '#5E8C4A' },
  rows: [
    '.....ooo.....',
    '....o###o....',
    '...o##+##o...',
    '..o##+++##o..',
    '..o#+++++#o..',
    '..o##+++##o..',
    '...o##+##o...',
    '....o###o....',
    '.....oso.....',
    '.....oso.....',
    '.....oso.....',
    '..llloso.....',
    '.lllloso.....',
    '..lllosolll..',
    '.....osoll...',
    '.....oso.....',
    '.....oso.....',
    '....oosoo....',
    '....ooooo....'
  ]
};

function flowerSvg() {
  const { rows, pal } = FLOWER_ART;
  const cols = Math.max(...rows.map((r) => r.length));
  const part = (from, to) => {
    let out = '';
    for (let y = from; y < to; y++) {
      const row = rows[y] || '';
      for (let x = 0; x < row.length; x++) {
        const c = pal[row[x]];
        if (c) out += `<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/>`;
      }
    }
    return out;
  };
  return `<svg class="fx-flower-svg" viewBox="0 0 ${cols} ${rows.length}" width="${cols * 2.2}" height="${rows.length * 2.2}" shape-rendering="crispEdges" aria-hidden="true">
    <g class="fx-flower-stem">${part(8, rows.length)}</g>
    <g class="fx-flower-petals">${part(0, 8)}</g>
  </svg>`;
}

/* ------------------------------------------------------------------ */
/* Gating                                                              */
/* ------------------------------------------------------------------ */
function celebrateOn() {
  return !prefersReducedMotion() && fxEnabled(getPrefs(), 'celebrate');
}

function canRun() {
  return inited && live && !document.hidden && celebrateOn();
}

function rand(a, b) {
  return a + Math.random() * (b - a);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/* ------------------------------------------------------------------ */
/* Confetti                                                            */
/* ------------------------------------------------------------------ */
export function celebrateConfetti({ count = 70 } = {}) {
  if (!inited || !celebrateOn()) return false;
  if (!confettiLayer || !confettiLayer.isConnected) {
    confettiLayer = document.createElement('div');
    confettiLayer.className = 'fx-confetti';
    confettiLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(confettiLayer);
  }
  const n = Math.max(1, Math.min(160, Math.round(Number(count) || 70)));
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    p.className = 'fx-confetti-bit';
    const r = Math.random();
    if (r < 0.2) p.classList.add('is-bfly');
    else if (r < 0.6) p.classList.add('is-bar');
    p.style.left = `${rand(6, 94)}vw`;
    p.style.setProperty('--dx', `${rand(-110, 110)}px`);
    p.style.setProperty('--rot', `${rand(-540, 540)}deg`);
    p.style.setProperty('--dur', `${rand(1500, 2800)}ms`);
    p.style.setProperty('--delay', `${rand(0, 420)}ms`);
    p.style.background = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)];
    confettiLayer.appendChild(p);
  }
  clearTimeout(confettiTimer);
  confettiTimer = setTimeout(() => {
    if (confettiLayer) confettiLayer.innerHTML = '';
  }, 3800);
  return true;
}

/**
 * Fire the one-time "profile complete" celebration. Complete means: avatar,
 * display name, bio and at least one post. The flag lives in
 * profiles.settings.profileCelebrated so it only happens once per account.
 */
export async function maybeCelebrateProfile(me, postCount) {
  if (!me || !me.id || me.id === 'preview') return false;
  if (!inited || !celebrateOn()) return false;
  const settings = me.settings && typeof me.settings === 'object' ? me.settings : {};
  if (settings.profileCelebrated) return false;
  const complete = Boolean(
    me.avatar_url &&
    String(me.display_name || '').trim() &&
    String(me.bio || '').trim() &&
    Number(postCount) >= 1
  );
  if (!complete) return false;

  const next = { ...settings, profileCelebrated: true };
  me.settings = next;
  try {
    const sb = getSupabase();
    if (sb) await sb.from('profiles').update({ settings: next }).eq('id', me.id);
  } catch (err) {
    console.warn('[celebrate] could not persist profile flag', err);
  }
  celebrateConfetti({ count: 84 });
  toast('Your profile is complete — looking lovely! 🦋', 'success', 3200);
  return true;
}

/* ------------------------------------------------------------------ */
/* Post star                                                           */
/* ------------------------------------------------------------------ */
function scheduleStar(delay) {
  clearTimeout(starTimer);
  starTimer = setTimeout(() => {
    starTimer = 0;
    if (!canRun()) return;
    if (!starEl) spawnPostStar();
    if (canRun()) scheduleStar(rand(STAR_MIN, STAR_MAX));
  }, delay ?? rand(STAR_MIN, STAR_MAX));
}

/** Drop one star along the outer edge of a visible post card. */
export function spawnPostStar() {
  if (!canRun() || starEl || !starLayer) return false;
  const cards = [...document.querySelectorAll('.post-card')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 120 && r.height > 140 && r.top < window.innerHeight - 120 && r.bottom > 140;
  });
  if (!cards.length) return false;
  const card = cards[Math.floor(Math.random() * cards.length)];
  const r = card.getBoundingClientRect();
  const side = Math.random() < 0.5 ? 'left' : 'right';
  const el = document.createElement('span');
  el.className = 'fx-post-star';
  el.dataset.side = side;
  el.setAttribute('aria-hidden', 'true');
  const top = Math.max(70, r.top + 18);
  const fall = Math.max(90, Math.min(window.innerHeight - top - 16, r.height - 36));
  el.style.left = `${side === 'left' ? r.left - 7 : r.right - 7}px`;
  el.style.top = `${top}px`;
  el.style.setProperty('--fall', `${fall}px`);
  starLayer.appendChild(el);
  starEl = el;
  const done = () => {
    if (starEl === el) starEl = null;
    el.remove();
  };
  el.addEventListener('animationend', done, { once: true });
  setTimeout(done, 4200);
  return true;
}

/* ------------------------------------------------------------------ */
/* Peelable stickers                                                   */
/* ------------------------------------------------------------------ */
function stickerFits() {
  if (window.innerWidth < 980) return false;
  const view = document.getElementById('view');
  if (!view) return false;
  const vr = view.getBoundingClientRect();
  if (vr.width < 320) return false;
  return vr.left >= 136 && (window.innerWidth - vr.right) >= 48;
}

function layoutStickers() {
  if (!stickerLayer) return;
  const fit = stickerFits() && canRun();
  stickerLayer.classList.toggle('on', fit);
  if (!fit) return;
  const view = document.getElementById('view');
  const vr = view.getBoundingClientRect();
  const H = window.innerHeight;
  for (const slot of STICKER_SLOTS) {
    if (!slot.el) continue;
    const x = slot.side === 'left' ? vr.left - 46 : vr.right + 14;
    const y = clamp(H * slot.y, 72, H - 96);
    slot.el.style.left = `${Math.round(x)}px`;
    slot.el.style.top = `${Math.round(y)}px`;
  }
}

function createStickerEl(slot) {
  const art = STICKER_ART[slot.kind];
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fx-sticker';
  btn.dataset.sticker = slot.kind;
  btn.dataset.slot = slot.key;
  btn.title = 'Peel me';
  btn.setAttribute('aria-label', `Peel the ${slot.kind} sticker`);
  btn.innerHTML = pixelSvg(art.rows, art.pal, 'fx-sticker-art', art.scale);
  return btn;
}

function restoreSticker(slot) {
  if (!stickerLayer || !canRun()) return false;
  clearTimeout(slot.timer);
  slot.timer = 0;
  if (slot.el && slot.el.isConnected) { slot.present = true; return false; }
  const el = createStickerEl(slot);
  el.classList.add('is-returning');
  stickerLayer.appendChild(el);
  slot.el = el;
  slot.present = true;
  setTimeout(() => el.classList.remove('is-returning'), 700);
  layoutStickers();
  return true;
}

function peelStickerEl(btn) {
  if (!btn || btn.classList.contains('is-peeling') || !canRun()) return false;
  const slot = STICKER_SLOTS.find((s) => s.key === btn.dataset.slot);
  if (!slot) return false;
  slot.present = false;
  btn.classList.add('is-peeling');
  btn.disabled = true;
  clearTimeout(slot.timer);
  slot.timer = setTimeout(() => {
    slot.timer = 0;
    if (slot.el === btn) slot.el = null;
    btn.remove();
    if (canRun()) restoreSticker(slot);
  }, rand(STICKER_RETURN_MIN, STICKER_RETURN_MAX));
  return true;
}

/** Debug/test hook: peel the first sticker that is still stuck on. */
export function peelSticker() {
  const btn = stickerLayer && stickerLayer.classList.contains('on')
    ? stickerLayer.querySelector('.fx-sticker:not(.is-peeling)')
    : null;
  if (!btn) return false;
  return peelStickerEl(btn);
}

/** Debug/test hook: bring back every peeled sticker right now. */
export function returnStickersNow() {
  let n = 0;
  for (const slot of STICKER_SLOTS) {
    if (slot.el && slot.el.isConnected && !slot.el.classList.contains('is-peeling')) continue;
    if (slot.el && slot.el.classList.contains('is-peeling')) {
      clearTimeout(slot.timer);
      slot.timer = 0;
      slot.el.remove();
      slot.el = null;
    }
    if (restoreSticker(slot)) n += 1;
  }
  return n;
}

export function stickerSnapshot() {
  return {
    on: Boolean(stickerLayer && stickerLayer.classList.contains('on')),
    total: STICKER_SLOTS.length,
    present: STICKER_SLOTS.filter((s) => s.present).length,
    peeling: stickerLayer ? stickerLayer.querySelectorAll('.fx-sticker.is-peeling').length : 0,
    kinds: STICKER_SLOTS.map((s) => s.kind)
  };
}

/* ------------------------------------------------------------------ */
/* Mushrooms                                                           */
/* ------------------------------------------------------------------ */
function buildMushrooms() {
  if (!mushLayer || mushLayer.childElementCount) return;
  const art = pixelSvg(MUSHROOM_ART.rows, MUSHROOM_ART.pal, 'fx-mushroom-art', 2);
  const sparks = '<span class="fx-sparks" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  mushLayer.innerHTML = `
    <button type="button" class="fx-mushroom m1" data-mushroom="big" aria-label="Boop the mushroom" title="Boop!">${art}${sparks}</button>
    <button type="button" class="fx-mushroom m2" data-mushroom="small" aria-label="Boop the mushroom" title="Boop!">${art}${sparks}</button>`;
}

function clearRingTimers() {
  for (const t of ring.timers) clearTimeout(t);
  ring.timers = [];
}

/** Reset an in-progress ring attempt (also used when the layer turns off). */
function resetMushroomRing() {
  ring.active = false;
  ring.flashing = false;
  ring.sequence = [];
  ring.step = 0;
  clearRingTimers();
  if (mushLayer) {
    mushLayer.classList.remove('is-ring-armed');
    mushLayer.querySelectorAll('.fx-mushroom.is-flash').forEach((b) => b.classList.remove('is-flash'));
  }
  scheduleRingAuto();
}

function stopMushroomRing() {
  ring.active = false;
  ring.flashing = false;
  ring.sequence = [];
  ring.step = 0;
  clearRingTimers();
  clearTimeout(ring.autoTimer);
  ring.autoTimer = 0;
  clearTimeout(ring.fairyTimer);
  ring.fairyTimer = 0;
  if (mushLayer) {
    mushLayer.classList.remove('is-ring-armed', 'is-fairy-circle');
    mushLayer.querySelectorAll('.fx-mushroom.is-flash').forEach((b) => b.classList.remove('is-flash'));
    const circle = mushLayer.querySelector('.fx-mushroom-ring');
    if (circle) circle.remove();
  }
}

function scheduleRingAuto(delay) {
  clearTimeout(ring.autoTimer);
  ring.autoTimer = 0;
  if (!canRun() || !mushLayer || !mushLayer.classList.contains('on')) return;
  ring.autoTimer = setTimeout(() => {
    ring.autoTimer = 0;
    if (!canRun() || document.hidden || ring.active) { scheduleRingAuto(7000); return; }
    flashMushroomRing();
  }, delay ?? rand(18000, 30000));
}

/**
 * Start a mushroom-ring round now: the two corner mushrooms flash a random
 * three-flash order once. Returns the order (0 = big, 1 = small) so the UI and
 * tests know what to tap back.
 */
export function flashMushroomRing() {
  if (!canRun() || !mushLayer || !mushLayer.classList.contains('on')) return null;
  clearRingTimers();
  clearTimeout(ring.fairyTimer);
  const start = Math.random() < 0.5 ? 0 : 1;
  const sequence = [start, 1 - start, start];
  ring.active = true;
  ring.flashing = true;
  ring.sequence = sequence;
  ring.step = 0;
  const btns = [...mushLayer.querySelectorAll('.fx-mushroom')];
  mushLayer.classList.add('is-ring-armed');
  sequence.forEach((idx, i) => {
    const t = setTimeout(() => {
      if (!ring.active || ring.sequence !== sequence) return;
      const btn = btns[idx];
      if (!btn) return;
      btn.classList.add('is-flash');
      setTimeout(() => { try { btn.classList.remove('is-flash'); } catch { /* ignore */ } }, 400);
    }, i * 520);
    ring.timers.push(t);
  });
  const tEnd = setTimeout(() => { if (ring.sequence === sequence) ring.flashing = false; }, sequence.length * 520 + 140);
  ring.timers.push(tEnd);
  return sequence.slice();
}

function finishMushroomRing() {
  if (!ring.active) return;
  ring.active = false;
  ring.flashing = false;
  ring.sequence = [];
  ring.step = 0;
  ring.done += 1;
  clearRingTimers();
  if (mushLayer) {
    mushLayer.classList.remove('is-ring-armed');
    mushLayer.classList.add('is-fairy-circle');
    const old = mushLayer.querySelector('.fx-mushroom-ring');
    if (old) old.remove();
    const art = pixelSvg(MUSHROOM_ART.rows, MUSHROOM_ART.pal, 'fx-mushroom-ring-art', 1);
    const circle = document.createElement('div');
    circle.className = 'fx-mushroom-ring';
    circle.setAttribute('aria-hidden', 'true');
    circle.innerHTML = Array.from({ length: 6 }, (_, i) => {
      const a = (Math.PI * 2 * i) / 6;
      return `<i style="--mx:${Math.round(Math.cos(a) * 38)}px;--my:${Math.round(Math.sin(a) * 20)}px">${art}</i>`;
    }).join('');
    mushLayer.appendChild(circle);
    clearTimeout(ring.fairyTimer);
    ring.fairyTimer = setTimeout(() => {
      try { circle.remove(); } catch { /* ignore */ }
      try { if (mushLayer) mushLayer.classList.remove('is-fairy-circle'); } catch { /* ignore */ }
    }, 4200);
  }
  playSfx('chime');
  try { emit('secret:gesture', { code: 'mushroom_ring' }); } catch { /* ignore */ }
  scheduleRingAuto();
}

function hopMushroomEl(btn) {
  if (!btn || !canRun()) return false;
  // Ring game input: taps count while a round is active (before the boop).
  if (ring.active && mushLayer) {
    const idx = [...mushLayer.querySelectorAll('.fx-mushroom')].indexOf(btn);
    if (idx >= 0) {
      if (idx === ring.sequence[ring.step]) {
        ring.step += 1;
        btn.classList.add('is-ring-hit');
        setTimeout(() => { try { btn.classList.remove('is-ring-hit'); } catch { /* ignore */ } }, 420);
        if (ring.step >= ring.sequence.length) finishMushroomRing();
      } else {
        resetMushroomRing();
        btn.classList.add('is-ring-miss');
        setTimeout(() => { try { btn.classList.remove('is-ring-miss'); } catch { /* ignore */ } }, 420);
      }
    }
  }
  btn.classList.remove('is-hop');
  void btn.offsetWidth;
  btn.classList.add('is-hop');
  setTimeout(() => btn.classList.remove('is-hop'), 640);
  const sp = btn.querySelector('.fx-sparks');
  if (sp) {
    sp.classList.remove('is-on');
    void sp.offsetWidth;
    sp.classList.add('is-on');
    setTimeout(() => sp.classList.remove('is-on'), 700);
  }
  mushroomHops += 1;
  return true;
}

/** Debug/test hook: boop a mushroom (0 = big, 1 = small). */
export function hopMushroom(index = 0) {
  if (!mushLayer || !mushLayer.classList.contains('on')) return false;
  const btns = mushLayer.querySelectorAll('.fx-mushroom');
  return hopMushroomEl(btns[Math.max(0, Math.min(btns.length - 1, Number(index) || 0))]);
}

export function mushroomSnapshot() {
  return {
    on: Boolean(mushLayer && mushLayer.classList.contains('on')),
    count: mushLayer ? mushLayer.querySelectorAll('.fx-mushroom').length : 0,
    hops: mushroomHops,
    hopping: Boolean(mushLayer && mushLayer.querySelector('.fx-mushroom.is-hop')),
    sparks: Boolean(mushLayer && mushLayer.querySelector('.fx-mushroom .fx-sparks.is-on')),
    ring: {
      active: ring.active,
      flashing: ring.flashing,
      sequence: ring.sequence.slice(),
      step: ring.step,
      done: ring.done
    }
  };
}

/* ------------------------------------------------------------------ */
/* Sidebar flower                                                      */
/* ------------------------------------------------------------------ */
function mountFlower() {
  if (!canRun()) return;
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;
  const existing = sidebar.querySelector('.fx-flower');
  if (existing) { flowerEl = existing; return; }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'fx-flower';
  btn.dataset.sideFlower = '';
  btn.dataset.bloom = String(bloomStage);
  btn.title = 'Bloom!';
  btn.setAttribute('aria-label', 'Bloom the flower');
  btn.innerHTML = `<span class="fx-flower-art">${flowerSvg()}</span><span class="fx-flower-bflies" aria-hidden="true"></span>`;
  btn.addEventListener('click', () => bloomFlowerEl(btn));
  const me = sidebar.querySelector('.side-me');
  if (me && me.parentNode === sidebar) sidebar.insertBefore(btn, me);
  else sidebar.appendChild(btn);
  flowerEl = btn;
}

function bloomFlowerEl(btn) {
  if (!btn || !canRun()) return false;
  bloomStage = (bloomStage + 1) % 3;
  btn.dataset.bloom = String(bloomStage);
  btn.classList.remove('is-popping');
  void btn.offsetWidth;
  btn.classList.add('is-popping');
  setTimeout(() => btn.classList.remove('is-popping'), 560);
  const host = btn.querySelector('.fx-flower-bflies');
  if (host) {
    const b = document.createElement('span');
    b.className = 'fx-flower-bfly';
    b.innerHTML = butterfly(20);
    b.style.setProperty('--fx', `${rand(16, 64)}px`);
    b.style.setProperty('--fy', `${rand(-96, -62)}px`);
    b.style.setProperty('--fr', `${rand(-30, 34)}deg`);
    host.appendChild(b);
    setTimeout(() => b.remove(), 1600);
  }
  return true;
}

/** Debug/test hook: click the sidebar flower. */
export function clickFlower() {
  const btn = flowerEl && flowerEl.isConnected ? flowerEl : document.querySelector('.fx-flower');
  if (!btn) return false;
  return bloomFlowerEl(btn);
}

export function flowerSnapshot() {
  const btn = document.querySelector('.fx-flower');
  return {
    present: Boolean(btn),
    bloom: btn ? Number(btn.dataset.bloom || 0) : -1,
    popping: Boolean(btn && btn.classList.contains('is-popping')),
    butterflies: btn ? btn.querySelectorAll('.fx-flower-bfly').length : 0
  };
}

export function celebrateSnapshot() {
  return {
    live,
    on: canRun(),
    confetti: confettiLayer ? confettiLayer.childElementCount : 0,
    star: Boolean(starEl && starEl.isConnected),
    stickers: stickerSnapshot(),
    mushrooms: mushroomSnapshot(),
    flower: flowerSnapshot()
  };
}

/* ------------------------------------------------------------------ */
/* Layers + lifecycle                                                  */
/* ------------------------------------------------------------------ */
function ensureLayers() {
  if (!confettiLayer || !confettiLayer.isConnected) {
    confettiLayer = document.createElement('div');
    confettiLayer.className = 'fx-confetti';
    confettiLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(confettiLayer);
  }
  if (!starLayer || !starLayer.isConnected) {
    starLayer = document.createElement('div');
    starLayer.className = 'fx-stars';
    starLayer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(starLayer);
  }
  if (!stickerLayer || !stickerLayer.isConnected) {
    stickerLayer = document.createElement('div');
    stickerLayer.className = 'fx-stickers';
    stickerLayer.addEventListener('click', (e) => {
      const btn = e.target instanceof Element ? e.target.closest('.fx-sticker') : null;
      if (btn) peelStickerEl(btn);
    });
    document.body.appendChild(stickerLayer);
  }
  if (!mushLayer || !mushLayer.isConnected) {
    mushLayer = document.createElement('div');
    mushLayer.className = 'fx-mushrooms';
    mushLayer.addEventListener('click', (e) => {
      const btn = e.target instanceof Element ? e.target.closest('.fx-mushroom') : null;
      if (btn) hopMushroomEl(btn);
    });
    document.body.appendChild(mushLayer);
    buildMushrooms();
  }
}

function sync() {
  const on = canRun();
  if (on) {
    ensureLayers();
    if (starLayer) starLayer.classList.add('on');
    if (mushLayer) mushLayer.classList.add('on');
    mountFlower();
    for (const slot of STICKER_SLOTS) {
      if (!slot.present && !slot.el && !slot.timer) restoreSticker(slot);
    }
    layoutStickers();
    if (!starTimer && !starEl) scheduleStar();
    if (!ring.active && !ring.autoTimer) scheduleRingAuto();
  } else {
    stopMushroomRing();
    clearTimeout(starTimer);
    starTimer = 0;
    if (starEl) { starEl.remove(); starEl = null; }
    if (stickerLayer) stickerLayer.classList.remove('on');
    if (mushLayer) mushLayer.classList.remove('on');
    if (starLayer) starLayer.classList.remove('on');
    if (confettiLayer) confettiLayer.innerHTML = '';
    if (flowerEl) { flowerEl.remove(); flowerEl = null; }
  }
}

/** Called by app.js when the signed-in shell opens/closes. */
export function setCelebrateLive(on) {
  const next = Boolean(on);
  if (next === live) { sync(); return; }
  live = next;
  if (!live) {
    for (const slot of STICKER_SLOTS) {
      clearTimeout(slot.timer);
      slot.timer = 0;
      if (slot.el) { slot.el.remove(); slot.el = null; }
      slot.present = false;
    }
    if (stickerLayer) stickerLayer.remove();
    stickerLayer = null;
    if (mushLayer) mushLayer.remove();
    mushLayer = null;
    if (starLayer) starLayer.remove();
    starLayer = null;
    if (confettiLayer) confettiLayer.remove();
    confettiLayer = null;
    if (flowerEl) { flowerEl.remove(); flowerEl = null; }
  }
  sync();
}

export function initCelebrate() {
  if (inited || typeof window === 'undefined') return;
  inited = true;

  for (const slot of STICKER_SLOTS) {
    slot.el = null;
    slot.present = false;
    slot.timer = 0;
  }

  window.addEventListener('nean:prefs', sync);
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layoutStickers, 140);
  });
  window.addEventListener('nean:route', () => {
    if (canRun()) requestAnimationFrame(layoutStickers);
  });
  document.addEventListener('visibilitychange', sync);

  const sidebar = document.getElementById('sidebar');
  if (sidebar) {
    sidebarObserver = new MutationObserver(() => {
      if (canRun()) mountFlower();
    });
    sidebarObserver.observe(sidebar, { childList: true });
  }
  sync();
}
