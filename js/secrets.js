/*
 * NEAN — secret gesture codes (roadmap Phase 3).
 *
 * Six little gestures hidden around Nean unlock one butterfly each:
 *
 *   frog_choir    (characters)  tap the frog three times in a row
 *   bunny_hop     (characters)  tap a bunny three times within a second
 *   cat_nap       (characters)  gently wake the sleeping cat
 *   mushroom_ring (celebrate)   tap the mushrooms back in the order they flash
 *   time_travel   (ambience)    give the pixel clock a spin
 *   star_wish     (events)      catch the morphing star before it changes → write a wish
 *
 * The effects live in the modules that own each effect group and are repeatable
 * (play as often as you like). They report a completed gesture on the event bus
 * (`secret:gesture`); this module records it and asks the server to grant the
 * matching butterfly once via `claim_secret_code` (pass3.sql). Gesture codes are
 * client-observed and honestly labelled as such: the server can only dedupe the
 * unlock, it cannot prove the gesture happened.
 */
import { getSupabase } from './supabase.js';
import { state, on } from './state.js';
import { openWishDialog } from './wishes.js';

export const SECRET_CODES = [
  { key: 'frog_choir', name: 'Choirwing', group: 'characters', how: 'Tap the frog three times in a row.' },
  { key: 'bunny_hop', name: 'Hopwing', group: 'characters', how: 'Tap a bunny three times quickly. It hops away.' },
  { key: 'cat_nap', name: 'Dozewing', group: 'characters', how: 'Gently wake the sleeping cat.' },
  { key: 'mushroom_ring', name: 'Ringwing', group: 'celebrate', how: 'Tap the mushrooms back in the order they flash.' },
  { key: 'time_travel', name: 'Clockwing', group: 'ambience', how: 'Scroll, or drag left and right, over the pixel clock. Spin forward or back.' },
  { key: 'star_wish', name: 'Wishwing', group: 'events', how: 'Catch the morphing star before it changes.' }
];

const byCode = {};
for (const c of SECRET_CODES) byCode[c.key] = { gestures: 0, claimed: false, at: 0 };

let inited = false;
let unsubs = [];
const pending = new Set();

/** Debug/test snapshot: how often each gesture completed in this session. */
export function secretSnapshot() {
  const out = {};
  for (const c of SECRET_CODES) out[c.key] = { ...byCode[c.key] };
  return out;
}

/** Ask the server to grant the butterfly for a completed gesture (once per account). */
export async function claimGesture(code) {
  if (!byCode[code] || !state.me) return false;
  const sb = getSupabase();
  if (!sb) return false;
  if (pending.has(code)) return false;
  pending.add(code);
  try {
    const { data, error } = await sb.rpc('claim_secret_code', { p_code: code });
    if (error) throw error;
    if (data === true) {
      byCode[code].claimed = true;
      return true;
    }
    return false;
  } catch (err) {
    // pass3 not installed yet, or offline: the effect still played, just no unlock.
    console.warn('[secrets] claim failed', code, err && err.message ? err.message : err);
    return false;
  } finally {
    pending.delete(code);
  }
}

function onGesture(payload) {
  const code = payload && payload.code;
  const slot = byCode[code];
  if (!slot) return;
  slot.gestures += 1;
  slot.at = Date.now();
  claimGesture(code);
}

/** Catching the morphing star opens the wish dialog right away. */
function onStarCaught() {
  try { openWishDialog(); } catch (err) { console.warn('[secrets] wish dialog failed', err); }
}

export function initSecrets() {
  if (inited) return;
  inited = true;
  unsubs = [
    on('secret:gesture', onGesture),
    on('star:caught', onStarCaught)
  ];
}

export function stopSecrets() {
  unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
  unsubs = [];
  inited = false;
  pending.clear();
  for (const c of SECRET_CODES) {
    byCode[c.key].gestures = 0;
    byCode[c.key].claimed = false;
    byCode[c.key].at = 0;
  }
}
