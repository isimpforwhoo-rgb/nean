/*
 * NEAN — appearance preferences.
 * Stored locally (instant, no flash) and mirrored to profiles.settings for signed-in users.
 *
 * Structure:
 *   { butterflies, animations, fontScale, palette, fx: { cursor, transitions, ... } }
 *
 * Add a knob: add a default here + a row in settings.js.
 * Add a theme: add to PALETTES + tokens in nean.css ([data-palette="…"]).
 */
const KEY = 'nean.settings';

export const FX_GROUPS = [
  { id: 'cursor', label: 'Cursor & clicks', sub: 'Butterfly cursor, idle companion and click flowers' },
  { id: 'transitions', label: 'Page transitions', sub: 'Slides, butterfly sweeps, star wand and scroll reveal' },
  { id: 'ambience', label: 'Background ambience', sub: 'Clouds, drifting hearts, fireflies, sky and pixel clock' },
  { id: 'events', label: 'Ambient events', sub: 'Falling hearts and stars, and a star that morphs into hearts and flowers' },
  { id: 'characters', label: 'Characters', sub: 'Cat, bunny, frog and ghost wandering the ground line' },
  { id: 'avatars', label: 'Avatar butterfly', sub: 'A butterfly on your profile picture, visitors on posts' },
  { id: 'micro', label: 'Interface details', sub: 'Typing butterflies, envelope, save flip, follow bounce, loader' },
  { id: 'celebrate', label: 'Celebrations & stickers', sub: 'Confetti, stars, peelable stickers, mushrooms, sidebar flower' },
  { id: 'weather', label: 'Weather & seasons', sub: 'Rain, snow and drifting petals in the sky, matched to your local season' }
];

export const FX_DEFAULTS_DESKTOP = {
  cursor: true, transitions: true, ambience: true, events: true,
  characters: true, avatars: true, micro: true, celebrate: true, weather: true
};

export const FX_DEFAULTS_PHONE = {
  cursor: true, transitions: true, ambience: true, events: false,
  characters: false, avatars: true, micro: true, celebrate: true, weather: false
};

export const PALETTES = [
  { id: 'classic', label: 'Classic', sub: 'Purple & brown', colors: ['#4B2067', '#B58AD9', '#C49A6C'] },
  { id: 'moonlit', label: 'Moonlit', sub: 'Cool violet nights', colors: ['#2B1B4A', '#9C8BE0', '#C9A27A'] },
  { id: 'cocoa', label: 'Cocoa', sub: 'Chocolate & plum', colors: ['#5A2A2A', '#B58AD9', '#C08A6A'] }
];

export const FONT_SCALES = [
  { id: 'small', label: 'Small', value: 0.92 },
  { id: 'normal', label: 'Normal', value: 1 },
  { id: 'large', label: 'Large', value: 1.12 }
];

export function prefersReducedMotion() {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function isCoarsePointer() {
  return typeof matchMedia === 'function' && (matchMedia('(hover: none), (pointer: coarse)').matches || window.innerWidth < 720);
}

export function defaultFx() {
  return { ...(isCoarsePointer() ? FX_DEFAULTS_PHONE : FX_DEFAULTS_DESKTOP) };
}

function normalizeFx(raw) {
  const base = defaultFx();
  if (raw && typeof raw === 'object') {
    for (const g of FX_GROUPS) {
      if (typeof raw[g.id] === 'boolean') base[g.id] = raw[g.id];
    }
  }
  return base;
}

export function getPrefs() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
    return {
      butterflies: Number.isFinite(Number(raw.butterflies)) ? Math.max(0, Math.min(30, Number(raw.butterflies))) : 14,
      animations: raw.animations !== false,
      fontScale: FONT_SCALES.some((f) => f.value === Number(raw.fontScale)) ? Number(raw.fontScale) : 1,
      palette: PALETTES.some((p) => p.id === raw.palette) ? raw.palette : 'classic',
      clockRealtime: raw.clockRealtime === true,
      fx: normalizeFx(raw.fx)
    };
  } catch {
    return { butterflies: 14, animations: true, fontScale: 1, palette: 'classic', clockRealtime: false, fx: defaultFx() };
  }
}

/** True when a group should actually run (master switch + OS reduce-motion respected). */
export function fxEnabled(prefs, id) {
  if (prefersReducedMotion()) return false;
  if (prefs.animations === false) return false;
  return prefs.fx && prefs.fx[id] !== false;
}

export function reduceLocked() {
  return prefersReducedMotion();
}

export function applyPrefs(prefs = getPrefs()) {
  document.documentElement.style.setProperty('--fs-scale', String(prefs.fontScale || 1));
  document.documentElement.dataset.palette = prefs.palette || 'classic';
  const calm = prefs.animations === false || prefersReducedMotion();
  document.body.classList.toggle('no-anim', calm);
  for (const g of FX_GROUPS) {
    document.body.classList.toggle('fx-off-' + g.id, !fxEnabled(prefs, g.id));
  }
  try { window.dispatchEvent(new CustomEvent('nean:prefs', { detail: prefs })); } catch { /* ignore */ }
  return prefs;
}

export function savePrefs(patch) {
  const next = { ...getPrefs(), ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* ignore */ }
  return applyPrefs(next);
}

/** Merge settings stored on the account into local prefs and apply them. */
export function syncPrefsFromAccount(profile) {
  const remote = profile && profile.settings && typeof profile.settings === 'object' ? profile.settings : null;
  const hasRemote = remote && (
    Number.isFinite(Number(remote.butterflies)) ||
    typeof remote.animations === 'boolean' ||
    Number.isFinite(Number(remote.fontScale)) ||
    PALETTES.some((p) => p.id === remote.palette) ||
    typeof remote.clockRealtime === 'boolean' ||
    (remote.fx && typeof remote.fx === 'object')
  );
  if (hasRemote) {
    const merged = { ...getPrefs() };
    if (Number.isFinite(Number(remote.butterflies))) merged.butterflies = Math.max(0, Math.min(30, Number(remote.butterflies)));
    if (typeof remote.animations === 'boolean') merged.animations = remote.animations;
    if (FONT_SCALES.some((f) => f.value === Number(remote.fontScale))) merged.fontScale = Number(remote.fontScale);
    if (PALETTES.some((p) => p.id === remote.palette)) merged.palette = remote.palette;
    if (typeof remote.clockRealtime === 'boolean') merged.clockRealtime = remote.clockRealtime;
    if (remote.fx && typeof remote.fx === 'object') merged.fx = normalizeFx({ ...merged.fx, ...remote.fx });
    try { localStorage.setItem(KEY, JSON.stringify(merged)); } catch { /* ignore */ }
    return applyPrefs(merged);
  }
  return applyPrefs();
}

/** Save a pref locally and mirror it to the signed-in account (best effort). */
export async function updatePrefs(sb, me, patch) {
  const next = savePrefs(patch);
  if (sb && me && me.id && me.id !== 'preview') {
    try {
      const remote = { ...(me.settings && typeof me.settings === 'object' ? me.settings : {}), ...patch };
      me.settings = remote;
      await sb.from('profiles').update({ settings: remote }).eq('id', me.id);
    } catch (err) {
      console.warn('[prefs] account sync failed', err);
    }
  }
  return next;
}
