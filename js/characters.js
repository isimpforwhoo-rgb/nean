/*
 * NEAN — little ground characters (in-app only).
 *
 * A cat walks, a bunny hops and a frog bounces in from the left edge, cross
 * the whole screen width and exit past the right edge. A ghost waves from a
 * random spot and fades away. They stay on a ground line just above the
 * bottom edge (above the background, below cards and never over the tab
 * bar). At most 2 are on screen; one tries to arrive every 12–18 s.
 *
 * After 30 s without any input, characters look around for a moment and then
 * fall asleep (Zzz). They stay put while asleep and wake as soon as the user
 * moves, taps, types or scrolls.
 *
 * Controlled by Settings → Effects → Characters (off by default on phones).
 *
 * Secret gestures (roadmap Phase 3, all riding the `characters` group):
 *   frog  — tap it three times in a row → frog choir (two friends hop in + croak synth)
 *   bunny — tap it three times within a second → big hop, then it hops away
 *   cat   — gently click the sleeping cat → stretch + purr, it wakes up
 * Effects can be played again and again; `js/secrets.js` turns each completed
 * gesture into a one-time butterfly unlock.
 */
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';
import { emit } from './state.js';
import { playSfx } from './sfx.js';
import { timeScale } from './timewarp.js';

const PX = 4;
const IDLE_MS = 30000;
const LOOK_MS = 2200;
const SPAWN_MIN = 12000;
const SPAWN_MAX = 18000;
const STAY_MIN = 6000;
const STAY_MAX = 12000;
const MAX_CHARS = 2;
const FROG_TAP_GAP_MS = 1500;
const BUNNY_TAP_WINDOW_MS = 1000;
const BUNNY_TAPS = 3;
const CHOIR_MS = 2600;
const BIG_HOP_MS = 650;

/* ------------------------------------------------------------------ */
/* Pixel sprites ('.' = transparent)                                   */
/* ------------------------------------------------------------------ */
const CAT_A = [
  '..#..........#....',
  '.#a#........#a#...',
  '.#aa#......#aa#...',
  '.#aaa######aaa#...',
  '.#aaaaaaaaaaaa#...',
  '.#aaeaaaaaaeaa#...',
  '.#aarwaaaawraa#...',
  '..#aawwwwwwaa#..##',
  '..#aawwwwwwaa#.#a#',
  '...#aawwwwaa#..#a#',
  '...#aaaaaaaa#.#a#.',
  '...#aa#..#aa#.#a#.',
  '...#aa#..#aa#.#a#.',
  '...#ab#..#ba#.#a#.',
  '...##.....##..##..'
];
const CAT_B = [
  '..#..........#....',
  '.#a#........#a#...',
  '.#aa#......#aa#...',
  '.#aaa######aaa#...',
  '.#aaaaaaaaaaaa#...',
  '.#aaeaaaaaaeaa#...',
  '.#aarwaaaawraa#...',
  '..#aawwwwwwaa#..##',
  '..#aawwwwwwaa#.#a#',
  '...#aawwwwaa#..#a#',
  '...#aaaaaaaa#.#a#.',
  '...#aa#..#aa#.#a#.',
  '...#aa#..#aa#.#a#.',
  '..#ab#....#ba#.#a#',
  '..##........##.##.'
];
const CAT_SLEEP = [
  '..................',
  '..................',
  '..................',
  '..................',
  '..................',
  '....#......#......',
  '...#a#....#a#.....',
  '...#aa####aa#.....',
  '..#aaaaaaaaaa#....',
  '..#aacaaaaaca#..##',
  '..#aarwaawraa#.#a#',
  '..#aawwwwwwaa##a#.',
  '..#aawwwwwwaa#a#..',
  '..#aaaaaaaaaa#a#..',
  '..############.#..'
];

const BUNNY_A = [
  '...#......#.....',
  '..#w#....#w#....',
  '..#p#....#p#....',
  '..#w#....#w#....',
  '..#w#....#w#....',
  '..##wwwwww##....',
  '.#wwwwwwwwww#...',
  '.#wwewwwwweww#..',
  '.#wwwwppwwww#...',
  '..#wwwwwwww#....',
  '..#wwwwwwww#....',
  '...#wwwwww#.....',
  '...#ww##ww#.....',
  '...#ww#.#ww#....',
  '...##...##......'
];
const BUNNY_TUCK = [
  '...#......#.....',
  '..#w#....#w#....',
  '..#p#....#p#....',
  '..#w#....#w#....',
  '..#w#....#w#....',
  '..##wwwwww##....',
  '.#wwwwwwwwww#...',
  '.#wwewwwwweww#..',
  '.#wwwwppwwww#...',
  '..#wwwwwwww#....',
  '..#wwwwwwww#....',
  '...#wwwwww#.....',
  '....#wwww#......',
  '....#w##w#......',
  '.....####.......'
];

const FROG_A = [
  '..##......##..',
  '.#ww#....#ww#.',
  '.#ew#....#we#.',
  '.#gg#....#gg#.',
  '..##gggggg##..',
  '.#gggggggggg#.',
  '.#gggggggggg#.',
  '.#gg#gggg#gg#.',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '...#gggggg#...',
  '....######....'
];
const FROG_BLINK = [
  '..##......##..',
  '.#ww#....#ww#.',
  '.####....####.',
  '.#gg#....#gg#.',
  '..##gggggg##..',
  '.#gggggggggg#.',
  '.#gggggggggg#.',
  '.#gg#gggg#gg#.',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '...#gggggg#...',
  '....######....'
];

const GHOST_A = [
  '....######....',
  '...#gggggg#...',
  '..#gggggggg#..',
  '..#ggeggegg#..',
  '..#gggggggg#..',
  '..#gggooggg#..',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '..#gg#gg#gg#..',
  '..#g#.#g#.#g#.'
];
const GHOST_B = [
  '....######....',
  '...#gggggg#...',
  '..#gggggggg#..',
  '..#ggeggegg#..',
  '..#gggggggg#g#',
  '..#gggooggg#g#',
  '..#gggggggg##.',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '..#gggggggg#..',
  '..#gg#gg#gg#..',
  '..#g#.#g#.#g#.'
];

function closedEyes(rows) {
  return rows.map((row) => row.replace(/e/g, 'c'));
}

const PALETTES = {
  cat: { '#': '#3B2418', a: '#C49A6C', b: '#9C7350', w: '#F6EBDD', e: '#2E1C12', c: '#8A6F5C', p: '#E6A3B5', r: '#E08D8D' },
  bunny: { '#': '#3B2418', a: '#FBF3E8', w: '#FBF3E8', b: '#E3D2BE', e: '#2E1C12', c: '#A98F78', p: '#E6A3B5', r: '#E08D8D' },
  frog: { '#': '#2F3B24', g: '#7FA36B', b: '#5C7F4D', w: '#FFF9F1', e: '#2E1C12', c: '#5C7F4D', o: '#2E1C12' },
  ghost: { '#': '#3B2418', g: '#EFE3F8', h: '#C9B0E6', e: '#2E1C12', c: '#8C7AA8', o: '#3B2418', r: '#E6A3B5' }
};

const KINDS = {
  cat: {
    w: 18, h: 15, palette: PALETTES.cat,
    frames: { walkA: CAT_A, walkB: CAT_B, stand: CAT_A, sleep: CAT_SLEEP }
  },
  bunny: {
    w: 16, h: 15, palette: PALETTES.bunny,
    frames: { stand: BUNNY_A, tuck: BUNNY_TUCK, sleep: closedEyes(BUNNY_A) }
  },
  frog: {
    w: 14, h: 12, palette: PALETTES.frog,
    frames: { front: FROG_A, blink: FROG_BLINK, sleep: FROG_BLINK }
  },
  ghost: {
    w: 14, h: 12, palette: PALETTES.ghost,
    frames: { a: GHOST_A, b: GHOST_B, sleep: closedEyes(GHOST_A) }
  }
};

/** Used by tests to make sure every sprite row is the right width. */
export function spriteProblems() {
  const problems = [];
  for (const [kind, def] of Object.entries(KINDS)) {
    for (const [name, rows] of Object.entries(def.frames)) {
      if (rows.length !== def.h) problems.push(`${kind}.${name}: ${rows.length} rows (want ${def.h})`);
      rows.forEach((row, i) => {
        if (row.length !== def.w) problems.push(`${kind}.${name}[${i}]: width ${row.length} (want ${def.w})`);
      });
    }
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/* Module state                                                        */
/* ------------------------------------------------------------------ */
let inited = false;
let live = false;
let enabled = false;
let ground = null;
let spawnTimer = 0;
let raf = 0;
let lastT = 0;
let chars = [];
let simOffset = 0;
let lastActivity = nowMs();
let lastKind = '';
let resizeTimer = 0;
let frogTaps = { count: 0, at: 0 };

function rawNow() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
function nowMs() {
  return rawNow() + simOffset;
}
function rand(min, max) { return min + Math.random() * (max - min); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function clamp01(v) { return Math.max(0, Math.min(1, v)); }

function canRun() {
  return inited && live && enabled && !prefersReducedMotion();
}

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */
function groundBottom() {
  // On phones the tab bar sits at the bottom; stand just above it so the
  // characters never overlap it. On desktop the ground is the bottom edge.
  if (window.innerWidth < 1024) {
    const tab = document.querySelector('.tabbar');
    if (tab) {
      const cs = getComputedStyle(tab);
      if (cs.display !== 'none') {
        const r = tab.getBoundingClientRect();
        if (r.height > 0) return Math.round(r.height + 6);
      }
    }
  }
  return 4;
}

/* ------------------------------------------------------------------ */
/* Character lifecycle                                                 */
/* ------------------------------------------------------------------ */
function drawSprite(c, frameName, flip) {
  const pat = c.def.frames[frameName] || Object.values(c.def.frames)[0];
  const pal = c.def.palette;
  const ctx = c.ctx;
  ctx.clearRect(0, 0, c.canvas.width, c.canvas.height);
  for (let r = 0; r < pat.length; r++) {
    const row = pat[r];
    for (let k = 0; k < row.length; k++) {
      const ch = row[k];
      if (ch === '.') continue;
      ctx.fillStyle = pal[ch] || '#000';
      ctx.fillRect(k * PX, r * PX, PX, PX);
    }
  }
  const wantFlip = Boolean(flip);
  if (c.flipped !== wantFlip) {
    c.canvas.classList.toggle('flip', wantFlip);
    c.flipped = wantFlip;
  }
}

function applyState(c) {
  if (c.lastState === c.state) return;
  c.lastState = c.state;
  c.el.dataset.state = c.state;
  c.el.classList.toggle('is-looking', c.state === 'looking');
  c.el.classList.toggle('is-sleeping', c.state === 'sleeping');
  c.el.classList.toggle('is-leaving', c.state === 'leaving');
}

function removeChar(c) {
  try { c.el.remove(); } catch { /* ignore */ }
}

function wakeOne(c, now) {
  if (c.state !== 'looking' && c.state !== 'sleeping') return;
  c.state = 'active';
  if (c.kind === 'ghost') {
    c.leaveAt = now + rand(STAY_MIN, STAY_MAX);
  } else {
    // Walkers keep heading right for the rest of the screen width.
    const W = window.innerWidth;
    const remaining = Math.max(0, W + c.w + 24 - c.x);
    c.leaveAt = now + Math.max(400, (remaining / c.speed) * 1000);
  }
  applyState(c);
  c.el.classList.remove('is-waking');
  void c.el.offsetWidth;
  c.el.classList.add('is-waking');
  setTimeout(() => {
    try { c.el.classList.remove('is-waking'); } catch { /* ignore */ }
  }, 650);
}

function noteActivity() {
  const now = nowMs();
  lastActivity = now;
  for (const c of chars) wakeOne(c, now);
  ensureLoop();
}

/** Debug/test hook: pretend the user has been idle for `ms` milliseconds. */
export function simulateIdle(ms = IDLE_MS + 600) {
  lastActivity = nowMs() - Math.max(0, Number(ms) || 0);
  ensureLoop();
  return true;
}

/** Debug/test hook: wake everyone immediately (same as any real input). */
export function wakeCharacters() {
  noteActivity();
  return chars.length;
}

function emitGesture(code) {
  try { emit('secret:gesture', { code }); } catch { /* ignore */ }
}

function spawnCharacter(forceKind, opts) {
  const extra = opts || {};
  if (!canRun() || (chars.length >= MAX_CHARS && !extra.choir)) return null;
  const now = nowMs();
  const kinds = Object.keys(KINDS);
  let kind = forceKind && KINDS[forceKind] ? forceKind : pick(kinds);
  if (!forceKind) {
    if (kind === lastKind) {
      const others = kinds.filter((k) => k !== lastKind);
      if (others.length) kind = pick(others);
    }
    if (chars.some((c) => c.kind === kind)) {
      const free = kinds.filter((k) => k !== kind && !chars.some((c) => c.kind === k));
      if (free.length) kind = pick(free);
    }
  }
  lastKind = kind;

  const def = KINDS[kind];
  const w = def.w * PX;
  const h = def.h * PX;
  const W = window.innerWidth;

  const el = document.createElement('div');
  el.className = `fx-char fx-char-${kind}`;
  el.dataset.kind = kind;
  el.dataset.state = 'active';
  el.setAttribute('aria-hidden', 'true');

  const canvas = document.createElement('canvas');
  canvas.className = 'fx-char-art';
  canvas.width = w;
  canvas.height = h;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  el.appendChild(canvas);

  const zzz = document.createElement('span');
  zzz.className = 'fx-char-zzz';
  zzz.innerHTML = '<i>z</i><i>z</i><i>Z</i>';
  el.appendChild(zzz);
  ground.appendChild(el);

  const c = {
    kind, def, el, canvas, ctx: canvas.getContext('2d'),
    w, h, x: 0, yOff: 0, dir: 1, speed: 40,
    born: now, seed: rand(0, 10),
    state: 'active', leaveAt: now + rand(STAY_MIN, STAY_MAX),
    leaveStart: 0, lookStart: 0, lookUntil: 0,
    choir: !!extra.choir, choirCoolUntil: 0, bunnyTaps: [], bigHopUntil: 0, vanishAt: 0, tapAt: 0,
    lastState: '', lastTransform: '', lastBottom: -1, flipped: null, alpha: 1
  };

  const idleAtSpawn = now - lastActivity >= IDLE_MS;

  if (kind === 'cat' || kind === 'bunny' || kind === 'frog') {
    // Enter from just off the left edge, move right the whole width and exit
    // past the right edge. When the user is already idle, arrive on screen so
    // the character can be seen looking around and dozing off.
    c.dir = 1;
    c.x = idleAtSpawn
      ? rand(24, Math.max(24, W - w - 24))
      : (-w - rand(2, 18)); // ≥2px buffer so the first animation tick never peeks on-screen
    c.speed = kind === 'cat' ? rand(70, 92) : kind === 'bunny' ? rand(62, 82) : rand(56, 74);
    c.leaveAt = now + ((W + w + 24) / c.speed) * 1000;
    if (kind === 'frog') c.corner = 'left';
  } else {
    c.x = rand(Math.min(60, W * 0.15), Math.max(w + 20, W - w - Math.min(60, W * 0.15)));
    c.dir = Math.random() < 0.5 ? 1 : -1;
    c.yOff = 14;
  }

  c.bottom = groundBottom();
  el.style.bottom = `${c.bottom}px`;

  if (c.choir) {
    // Extra frog joining a choir: appears beside the lead frog and leaves with the song.
    c.x = Math.max(4, Math.min(Math.max(4, W - w - 4), Number(extra.x) || 40));
    c.speed = 12;
    c.state = 'active';
    c.leaveAt = now + CHOIR_MS + 120;
    el.classList.add('is-choir');
  }

  // Cats, bunnies and frogs are tappable for their secret gestures.
  if (kind === 'frog' || kind === 'bunny' || kind === 'cat') {
    el.classList.add('fx-char-tappable');
    el.setAttribute('role', 'button');
    el.setAttribute('aria-hidden', 'false');
    el.setAttribute('aria-label', kind === 'frog' ? 'Frog — tap it three times in a row' : kind === 'bunny' ? 'Bunny — tap it three times quickly' : 'Cat — wake it gently');
    el.addEventListener('pointerdown', (e) => {
      // Keep a sleeping cat asleep until the click handler gently wakes it.
      if (c.kind === 'cat' && c.state === 'sleeping') { e.stopPropagation(); }
    });
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      onCharClick(c);
    });
  }

  // Already idle when arriving? Look around, then curl up until woken.
  if (idleAtSpawn && !c.choir) {
    c.state = 'looking';
    c.lookStart = now;
    c.lookUntil = now + LOOK_MS;
  }

  chars.push(c);
  applyState(c);
  updateChar(c, now, 0.016, W);
  ensureLoop();
  return kind;
}

/* ------------------------------------------------------------------ */
/* Secret gestures (characters group)                                  */
/* ------------------------------------------------------------------ */
function startFrogChoir(c, now) {
  c.choir = true;
  c.leaveAt = now + CHOIR_MS + 200;
  c.speed = 14;
  c.el.classList.add('is-choir');
  const center = c.x + c.w / 2;
  const W = window.innerWidth;
  for (const off of [-66, 66]) {
    const x = Math.max(6, Math.min(Math.max(6, W - c.w - 6), center + off - c.w / 2));
    spawnCharacter('frog', { choir: true, x });
  }
  playSfx('croak');
  emitGesture('frog_choir');
  ensureLoop();
}

function onCharClick(c) {
  if (!canRun() || !chars.includes(c)) return;
  const now = nowMs();
  if (c.kind === 'frog') {
    if (c.choir) return;
    if (now - frogTaps.at > FROG_TAP_GAP_MS) frogTaps.count = 0;
    frogTaps.count += 1;
    frogTaps.at = now;
    c.tapAt = now;
    if (frogTaps.count >= 3) {
      frogTaps = { count: 0, at: 0 };
      if (now >= c.choirCoolUntil) {
        c.choirCoolUntil = now + 4500;
        startFrogChoir(c, now);
      }
    }
    noteActivity();
  } else if (c.kind === 'bunny') {
    if (c.bigHopUntil) return;
    if (!c.bunnyTaps.length || now - c.bunnyTaps[0] > BUNNY_TAP_WINDOW_MS) c.bunnyTaps = [];
    c.bunnyTaps.push(now);
    if (c.bunnyTaps.length >= BUNNY_TAPS) {
      c.bunnyTaps = [];
      startBunnyHop(c, now);
    }
    noteActivity();
  } else if (c.kind === 'cat') {
    if (c.state === 'sleeping') {
      wakeOne(c, now);
      c.el.classList.add('is-purr');
      setTimeout(() => { try { c.el.classList.remove('is-purr'); } catch { /* ignore */ } }, 1300);
      playSfx('purr');
      emitGesture('cat_nap');
    } else {
      noteActivity();
    }
  }
}

function startBunnyHop(c, now) {
  c.bigHopUntil = now + BIG_HOP_MS;
  c.vanishAt = c.bigHopUntil;
  c.el.classList.remove('is-big-hop');
  void c.el.offsetWidth;
  c.el.classList.add('is-big-hop');
  playSfx('hop');
  emitGesture('bunny_hop');
  noteActivity();
}

/** Debug/test hook: spawn one character now ('cat' | 'bunny' | 'frog' | 'ghost'). */
export function spawnCharacterNow(kind) {
  return spawnCharacter(kind);
}

function updateChar(c, now, dt, W) {
  const idleFor = now - lastActivity;
  if (c.vanishAt && now >= c.vanishAt) return false;

  // ---- state transitions ----
  if (c.choir) {
    // A choir frog sings until its song is over, then hops away.
    if (now >= c.leaveAt) return false;
    c.state = 'active';
  } else if (c.state === 'active') {
    if (idleFor >= IDLE_MS) {
      c.state = 'looking';
      c.lookStart = now;
      c.lookUntil = now + LOOK_MS;
    } else if (now >= c.leaveAt) {
      c.state = 'leaving';
      c.leaveStart = now;
    }
  } else if (c.state === 'looking') {
    if (idleFor < IDLE_MS) wakeOne(c, now);
    else if (now >= c.lookUntil) c.state = 'sleeping';
  } else if (c.state === 'sleeping') {
    if (idleFor < IDLE_MS) wakeOne(c, now);
  }
  applyState(c);

  let frame = 'stand';
  let flip = c.dir < 0;
  let yOff = 0;
  let alpha = 1;

  if (c.kind === 'cat') {
    if (c.state === 'sleeping') {
      frame = 'sleep';
      yOff = 0;
      flip = c.dir < 0;
    } else if (c.state === 'looking') {
      frame = 'stand';
      const lookLeft = (now - c.lookStart) < LOOK_MS * 0.5;
      flip = c.dir > 0 ? lookLeft : !lookLeft;
    } else {
      const step = Math.floor((now + c.seed * 500) / 230) % 2;
      frame = step ? 'walkB' : 'walkA';
      yOff = step ? -1 : 0;
      c.x += c.speed * (c.state === 'leaving' ? 1.75 : 1) * dt;
      flip = dt < 0;
      if (c.state === 'leaving' && c.x > W + 8) return false;
      if (c.x < -c.w - 40) return false;
    }
  } else if (c.kind === 'bunny') {
    if (c.bigHopUntil && now < c.bigHopUntil) {
      // Secret code: three quick taps → one huge joyful hop, then it hops away.
      const k = Math.max(0, Math.min(1, 1 - (c.bigHopUntil - now) / BIG_HOP_MS));
      frame = 'tuck';
      yOff = -Math.round(Math.sin(k * Math.PI) * 58);
      flip = false;
      c.x += c.speed * 0.5 * dt;
    } else if (c.state === 'sleeping') {
      frame = 'sleep';
      yOff = Math.sin(now / 900 + c.seed) > 0.6 ? -1 : 0;
      flip = false;
    } else if (c.state === 'looking') {
      frame = 'stand';
      const lookLeft = (now - c.lookStart) < LOOK_MS * 0.5;
      flip = c.dir > 0 ? lookLeft : !lookLeft;
    } else {
      const speedMul = c.state === 'leaving' ? 1.55 : 1;
      c.x += c.speed * speedMul * dt;
      const hop = Math.sin(((now - c.born) / 560) * Math.PI * 2 * 1.2 + c.seed);
      const air = Math.max(0, hop);
      yOff = -Math.round(air * 16 / 2) * 2;
      frame = air > 0.22 ? 'tuck' : 'stand';
      flip = dt < 0;
      if (c.state === 'leaving' && c.x > W + 8) return false;
      if (c.x < -c.w - 40) return false;
    }
  } else if (c.kind === 'frog') {
    if (c.state === 'sleeping') {
      frame = 'sleep';
      yOff = Math.sin(now / 850 + c.seed) > 0.6 ? -1 : 0;
      flip = false;
    } else if (c.state === 'looking') {
      frame = 'front';
      const lookLeft = (now - c.lookStart) < LOOK_MS * 0.5;
      flip = lookLeft ? c.corner === 'left' : c.corner === 'right';
      yOff = Math.sin(now / 380 + c.seed) > 0.7 ? -2 : 0;
    } else {
      c.x += c.speed * (c.state === 'leaving' ? 1.6 : 1) * dt;
      const hop = Math.max(0, Math.sin(((now - c.born) / 260) + c.seed));
      yOff = -Math.round(hop * 5);
      const blinkCycle = ((now + c.seed * 1000) % 2600) / 2600;
      frame = blinkCycle > 0.94 ? 'blink' : 'front';
      flip = dt < 0;
      if (c.state === 'leaving' && c.x > W + 8) return false;
      if (c.x < -c.w - 40) return false;
    }
  } else {
    // ghost
    const baseBob = Math.sin(now / 450 + c.seed) * 5 - 8;
    if (c.state === 'sleeping') {
      frame = 'sleep';
      yOff = Math.sin(now / 750 + c.seed) * 1.4;
      flip = c.dir < 0;
      alpha = 1;
    } else if (c.state === 'looking') {
      frame = 'a';
      const lookLeft = (now - c.lookStart) < LOOK_MS * 0.5;
      flip = c.dir > 0 ? lookLeft : !lookLeft;
      yOff = baseBob * 0.7 - 2;
    } else if (c.state === 'leaving') {
      const k = (now - c.leaveStart) / 1300;
      frame = 'a';
      yOff = baseBob - 44 * clamp01(k);
      alpha = 1 - clamp01(k);
      flip = c.dir < 0;
      if (k >= 1) return false;
    } else {
      const wave = Math.floor((now + c.seed * 400) / 360) % 2;
      frame = wave ? 'b' : 'a';
      yOff = baseBob;
      alpha = Math.min(1, (now - c.born) / 380);
      flip = c.dir < 0;
    }
  }

  // ---- render ----
  drawSprite(c, frame, flip);
  const transform = `translate3d(${Math.round(c.x)}px, ${Math.round(yOff)}px, 0)`;
  if (transform !== c.lastTransform) {
    c.el.style.transform = transform;
    c.lastTransform = transform;
  }
  const nextAlpha = alpha < 0.995 ? Math.max(0, alpha) : 1;
  if (nextAlpha !== c.alpha) {
    c.el.style.opacity = nextAlpha >= 0.995 ? '' : nextAlpha.toFixed(2);
    c.alpha = nextAlpha;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Loop + spawning                                                     */
/* ------------------------------------------------------------------ */
function tick(now) {
  raf = 0;
  if (!canRun() || document.hidden) return;
  const t = now + simOffset;
  const dt = Math.min(0.05, lastT ? (t - lastT) / 1000 : 0.016) * timeScale();
  lastT = t;
  const W = window.innerWidth;
  for (let i = chars.length - 1; i >= 0; i--) {
    const c = chars[i];
    const alive = updateChar(c, t, dt, W);
    if (!alive) {
      removeChar(c);
      chars.splice(i, 1);
    }
  }
  if (chars.length) raf = requestAnimationFrame(tick);
  else lastT = 0;
}

function ensureLoop() {
  if (raf || !canRun() || document.hidden) return;
  lastT = 0;
  raf = requestAnimationFrame(tick);
}

function scheduleSpawn(delay) {
  clearTimeout(spawnTimer);
  spawnTimer = 0;
  if (!canRun()) return;
  spawnTimer = setTimeout(() => {
    spawnTimer = 0;
    if (!canRun()) return;
    if (document.hidden) { scheduleSpawn(8000); return; }
    if (chars.length < MAX_CHARS) spawnCharacter();
    scheduleSpawn();
  }, delay ?? rand(SPAWN_MIN, SPAWN_MAX));
}

function clearAll() {
  clearTimeout(spawnTimer);
  spawnTimer = 0;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  lastT = 0;
  for (const c of chars) removeChar(c);
  chars = [];
  frogTaps = { count: 0, at: 0 };
}

function sync() {
  const next = live && fxEnabled(getPrefs(), 'characters') && !prefersReducedMotion();
  const changed = next !== enabled;
  enabled = next;
  if (ground) ground.classList.toggle('on', enabled);
  if (!enabled) {
    clearAll();
    return;
  }
  if (changed || !spawnTimer) scheduleSpawn();
  ensureLoop();
}

/** Called by app.js when the signed-in shell opens/closes. */
export function setCharactersLive(on) {
  const next = Boolean(on);
  if (next === live) return;
  live = next;
  lastActivity = nowMs();
  sync();
}

/** Debug/test hook: remove every character on screen and restart the 12–18s spawn clock. */
export function clearCharactersNow() {
  for (const c of chars) removeChar(c);
  chars = [];
  frogTaps = { count: 0, at: 0 };
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  lastT = 0;
  clearTimeout(spawnTimer);
  spawnTimer = 0;
  if (canRun()) scheduleSpawn();
  return true;
}

/**
 * Debug/test hook: fast-forward the character simulation by `ms` milliseconds.
 * Keeps the idle timer where it was so walkers stay awake while crossing.
 */
export function advanceCharactersNow(ms = 1000) {
  const total = Math.max(0, Number(ms) || 0);
  if (!canRun() || !total) return characterSnapshot();
  const W = window.innerWidth;
  const base = nowMs();
  const step = 50;
  let elapsed = 0;
  while (elapsed < total && chars.length) {
    const chunk = Math.min(step, total - elapsed);
    elapsed += chunk;
    const t = base + elapsed;
    for (let i = chars.length - 1; i >= 0; i--) {
      const c = chars[i];
      const alive = updateChar(c, t, chunk / 1000, W);
      if (!alive) {
        removeChar(c);
        chars.splice(i, 1);
      }
    }
  }
  simOffset += total;
  lastActivity += total;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  lastT = 0;
  ensureLoop();
  return characterSnapshot();
}

/** Debug/test snapshot. */
export function characterSnapshot() {
  return chars.map((c) => ({
    kind: c.kind,
    state: c.state,
    x: Math.round(c.x),
    w: c.w,
    dir: c.dir,
    speed: Math.round(c.speed),
    corner: c.corner || null,
    bottom: c.bottom
  }));
}

export function initCharacters() {
  if (inited || typeof window === 'undefined') return;
  inited = true;
  lastActivity = nowMs();

  ground = document.createElement('div');
  ground.className = 'fx-ground';
  ground.setAttribute('aria-hidden', 'true');
  const amb = document.querySelector('.fx-ambience');
  if (amb && amb.parentNode) amb.insertAdjacentElement('afterend', ground);
  else {
    const fxBg = document.querySelector('.fx-bg');
    if (fxBg && fxBg.parentNode) fxBg.parentNode.insertBefore(ground, fxBg);
    else document.body.prepend(ground);
  }

  // Any real input wakes sleeping characters and resets the idle clock.
  const onInput = () => { noteActivity(); };
  window.addEventListener('pointermove', onInput, { passive: true });
  window.addEventListener('pointerdown', onInput, { passive: true });
  window.addEventListener('keydown', onInput, { passive: true });
  window.addEventListener('wheel', onInput, { passive: true });
  window.addEventListener('touchstart', onInput, { passive: true });
  window.addEventListener('scroll', onInput, { passive: true });

  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const bottom = groundBottom();
      const W = window.innerWidth;
      for (const c of chars) {
        c.bottom = bottom;
        c.el.style.bottom = `${bottom}px`;
        if (c.kind === 'ghost') {
          c.x = Math.max(4, Math.min(W - c.w - 4, c.x));
        }
      }
    }, 140);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      lastT = 0;
      clearTimeout(spawnTimer);
      spawnTimer = 0;
    } else {
      if (!canRun()) return;
      ensureLoop();
      if (!spawnTimer) scheduleSpawn();
    }
  });

  window.addEventListener('nean:prefs', sync);
  sync();
}
