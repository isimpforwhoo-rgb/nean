/*
 * NEAN — togetherness: firefly jars (roadmap Phase 3).
 *
 * One shared firefly jar per mutual-follow pair. When both friends are online
 * (presence knows who has Nean open), a little jar appears in the corner with
 * a tappable firefly. Tapping sends a pending tap to the server; when both
 * people tap within 60 seconds the jar gains +1 firefly. At 20 the jar glows —
 * on both profiles.
 *
 * Server rules live in pass5.sql (`tap_firefly` RPC + `firefly_jars` /
 * `firefly_taps` tables). Everything here is presentation: the widget is
 * visible whenever an online mutual friend exists; the firefly drift rides the
 * `ambience` effects group (and is static in calm mode / reduced motion).
 */
import { getSupabase } from './supabase.js';
import { state, on } from './state.js';
import { icon } from './icons.js';
import { toast } from './ui.js';
import { esc, debounce, profileName } from './utils.js';
import { getPrefs, fxEnabled } from './prefs.js';
import { celebrateConfetti } from './celebrate.js';

const MAX_JARS = 3;
const TAP_WINDOW_MS = 60000;

let inited = false;
let layer = null;
let available = true;
let mutuals = []; // [{ id, username, display_name, avatar_url }]
let jars = []; // firefly_jars rows visible to me
let onlinePartners = [];
const partnerTappedAt = new Map(); // partnerId -> ms when their pending tap arrived
const myWaitingUntil = new Map(); // partnerId -> ms
const glowToasted = new Set(); // partnerIds already celebrated for reaching 20
let ticker = 0;
let seq = 0;
let unsubs = [];

function driftOn() {
  return fxEnabled(getPrefs(), 'ambience');
}

function meId() {
  return state.me ? state.me.id : null;
}

function jarFor(partnerId) {
  const me = meId();
  if (!me) return null;
  return jars.find((j) => (j.user_a === me && j.user_b === partnerId) || (j.user_b === me && j.user_a === partnerId)) || null;
}

function pairWith(me, partnerId) {
  return me < partnerId ? { a: me, b: partnerId } : { a: partnerId, b: me };
}

function ensureLayer() {
  if (layer && layer.isConnected) return layer;
  layer = document.createElement('div');
  layer.className = 'firefly-jar-layer';
  layer.dataset.fireflyLayer = '';
  layer.addEventListener('click', onClick);
  document.body.appendChild(layer);
  return layer;
}

function stateFor(partnerId, jar) {
  const count = jar ? Number(jar.count) || 0 : 0;
  const full = count >= 20;
  const now = Date.now();
  const theirTap = partnerTappedAt.get(partnerId) || 0;
  const ready = !full && theirTap > 0 && now - theirTap <= TAP_WINDOW_MS;
  const waiting = !full && !ready && (myWaitingUntil.get(partnerId) || 0) > now;
  return { count, full, ready, waiting };
}

function statusText(st) {
  if (st.full) return 'The jar is glowing!';
  if (st.ready) return 'Tap now — they tapped too!';
  if (st.waiting) return 'Waiting for them to tap…';
  return 'Tap together within 60 seconds.';
}

function jarHtml(p, jar) {
  const st = stateFor(p.id, jar);
  const name = esc(profileName(p));
  const cls = ['firefly-jar', st.full ? 'is-full' : '', st.waiting ? 'is-waiting' : '', st.ready ? 'is-ready' : '', driftOn() ? '' : 'is-static']
    .filter(Boolean).join(' ');
  return `<div class="${cls}" data-firefly-jar data-partner="${esc(p.id)}" data-jar-id="${esc(jar ? jar.id : '')}" data-count="${st.count}" role="group" aria-label="Firefly jar with ${name} — ${st.count} of 20 fireflies">
    <span class="firefly-jar-art" aria-hidden="true">
      <span class="firefly-jar-lid"></span>
      <span class="firefly-jar-glass">
        <i class="firefly-jar-fly f1"></i><i class="firefly-jar-fly f2"></i><i class="firefly-jar-fly f3"></i>
        <i class="firefly-jar-glow"></i>
      </span>
    </span>
    <span class="firefly-jar-body">
      <span class="firefly-jar-title">${icon('sparkles', 13)} Firefly jar · ${name}</span>
      <span class="firefly-jar-count"><b data-firefly-count>${st.count} / 20</b><span class="firefly-jar-status" data-firefly-status>${esc(statusText(st))}</span></span>
    </span>
    <button class="btn btn-primary btn-sm firefly-jar-tap" type="button" data-firefly-tap ${st.full ? 'disabled' : ''}>${icon('sparkles', 14)} ${st.full ? 'Glowing' : st.ready ? 'Tap now!' : 'Tap firefly'}</button>
  </div>`;
}

function render() {
  if (!inited || !layer) return;
  const online = state.online || new Set();
  const me = meId();
  onlinePartners = mutuals.filter((p) => p && p.id !== me && online.has(p.id)).slice(0, MAX_JARS);
  if (!available || !onlinePartners.length) {
    layer.innerHTML = '';
    layer.classList.remove('has-jars');
    return;
  }
  layer.classList.add('has-jars');
  layer.innerHTML = onlinePartners.map((p) => jarHtml(p, jarFor(p.id))).join('');
}

async function loadData() {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me) return;
  const mySeq = ++seq;
  try {
    const [outRes, inRes, jarRes] = await Promise.all([
      sb.from('follows').select('following_id').eq('follower_id', me.id).eq('status', 'accepted'),
      sb.from('follows').select('follower_id').eq('following_id', me.id).eq('status', 'accepted'),
      sb.from('firefly_jars').select('*')
    ]);
    if (mySeq !== seq) return;
    const out = new Set((outRes.data || []).map((r) => r.following_id));
    const ids = [...new Set((inRes.data || []).map((r) => r.follower_id))].filter((id) => id && id !== me.id && out.has(id));
    if (jarRes.error) {
      const missing = jarRes.error.code === 'PGRST205' || /firefly_jars|does not exist|schema cache/i.test(String(jarRes.error.message || ''));
      available = !missing;
      jars = [];
    } else {
      available = true;
      jars = jarRes.data || [];
    }
    if (ids.length) {
      const { data: profs } = await sb.from('profiles').select('id, username, display_name, avatar_url, is_demo').in('id', ids);
      if (mySeq !== seq) return;
      mutuals = (profs || []).filter((p) => p && !p.is_demo);
    } else {
      mutuals = [];
    }
    render();
  } catch (err) {
    console.warn('[together] load failed', err);
    mutuals = [];
    render();
  }
}

const reloadSoon = debounce(() => { loadData(); }, 280);

function toastGlow(partnerId) {
  if (glowToasted.has(partnerId)) return;
  glowToasted.add(partnerId);
  toast('Your firefly jar is glowing! ✨', 'success', 3200);
  try { celebrateConfetti({ count: 40 }); } catch { /* ignore */ }
}

function onJarChange(p) {
  const me = meId();
  if (!me) return;
  const row = p?.eventType === 'DELETE' ? p.old : p.new;
  if (!row || (row.user_a !== me && row.user_b !== me)) return;
  if (p.eventType === 'INSERT') {
    if (!jars.some((j) => j.id === row.id)) jars.push(row);
  } else if (p.eventType === 'UPDATE') {
    const i = jars.findIndex((j) => j.id === row.id);
    const old = i >= 0 ? jars[i] : null;
    if (i >= 0) jars[i] = row; else jars.push(row);
    const partnerId = row.user_a === me ? row.user_b : row.user_a;
    if ((Number(old?.count) || 0) < 20 && Number(row.count) >= 20) toastGlow(partnerId);
  } else if (p.eventType === 'DELETE') {
    jars = jars.filter((j) => j.id !== row.id);
  }
  render();
}

function onTapChange(p) {
  const me = meId();
  const row = p?.eventType === 'DELETE' ? p.old : p.new;
  if (!row || !me || row.user_id === me) return;
  if (p.eventType === 'DELETE') return;
  const jar = jars.find((j) => j.id === row.jar_id);
  if (!jar || (jar.user_a !== me && jar.user_b !== me)) return;
  if (Number(jar.count) >= 20) return;
  const partnerId = jar.user_a === me ? jar.user_b : jar.user_a;
  partnerTappedAt.set(partnerId, Date.now());
  render();
}

async function tapFirefly(partnerId) {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me || !partnerId) return;
  if (!state.online || !state.online.has(partnerId)) {
    toast('They need to be online at the same time as you.', 'info', 2400);
    return;
  }
  if (layer) {
    const btn = layer.querySelector(`.firefly-jar[data-partner="${partnerId}"] [data-firefly-tap]`);
    if (btn) btn.disabled = true;
  }
  try {
    const { data, error } = await sb.rpc('tap_firefly', { p_other: partnerId });
    if (error) throw error;
    if (!data || data.ok !== true) {
      toast(data?.message || 'Could not tap that firefly right now.', 'info', 2800);
    } else if (data.matched) {
      myWaitingUntil.delete(partnerId);
      partnerTappedAt.delete(partnerId);
      if (data.full) {
        toastGlow(partnerId);
      } else {
        toast(data.message || 'Fireflies danced together — +1', 'success', 2600);
        try { celebrateConfetti({ count: 26 }); } catch { /* ignore */ }
      }
    } else if (data.full) {
      toast(data.message || 'The firefly jar is already glowing.', 'info', 2400);
    } else {
      myWaitingUntil.set(partnerId, Date.now() + TAP_WINDOW_MS);
      toast(data.message || 'Your firefly is waiting — tap together within 60 seconds.', 'info', 2600);
    }
    await loadData();
  } catch (err) {
    console.warn('[together] tap failed', err);
    const missing = err?.code === 'PGRST202' || /tap_firefly|does not exist|schema cache/i.test(String(err?.message || ''));
    toast(missing ? 'Firefly jars aren’t switched on yet — run supabase/pass5.sql.' : 'Could not tap that firefly right now.', 'error', 3200);
    render();
  }
}

function onClick(e) {
  if (!(e.target instanceof Element)) return;
  const btn = e.target.closest('[data-firefly-tap]');
  if (!btn || btn.disabled) return;
  const jarEl = btn.closest('[data-firefly-jar]');
  if (!jarEl) return;
  tapFirefly(jarEl.dataset.partner);
}

function tick() {
  if (!inited) return;
  const now = Date.now();
  let changed = false;
  for (const [id, until] of [...myWaitingUntil.entries()]) {
    if (until <= now) { myWaitingUntil.delete(id); changed = true; }
  }
  for (const [id, at] of [...partnerTappedAt.entries()]) {
    if (now - at > TAP_WINDOW_MS) { partnerTappedAt.delete(id); changed = true; }
  }
  const readyChanged = onlinePartners.some((p) => {
    const el = layer && layer.querySelector(`.firefly-jar[data-partner="${p.id}"]`);
    if (!el) return false;
    const st = stateFor(p.id, jarFor(p.id));
    return el.classList.contains('is-ready') !== st.ready || el.classList.contains('is-waiting') !== st.waiting;
  });
  if (changed || readyChanged) render();
}

/* ------------------------------------------------------------------ */
/* Profiles: firefly glow                                              */
/* ------------------------------------------------------------------ */
/**
 * Full (20/20) jars involving me, with the partner profile for each.
 * Returns [] when pass5 isn't installed or nothing is glowing yet.
 */
export async function loadFireflyGlow() {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me) return [];
  try {
    const { data, error } = await sb.from('firefly_jars').select('*');
    if (error) return [];
    const full = (data || []).filter((j) => Number(j.count) >= 20 && (j.user_a === me.id || j.user_b === me.id));
    if (!full.length) return [];
    const partnerIds = [...new Set(full.map((j) => (j.user_a === me.id ? j.user_b : j.user_a)))];
    const { data: profs } = await sb.from('profiles').select('id, username, display_name, avatar_url, is_demo').in('id', partnerIds);
    const byId = new Map((profs || []).map((p) => [p.id, p]));
    return partnerIds.map((id) => ({ id, partner: byId.get(id) || null }));
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */
export function initTogether() {
  if (inited) return;
  inited = true;
  ensureLayer();
  unsubs = [
    on('presence:changed', () => { render(); }),
    on('rt:firefly_jars', onJarChange),
    on('rt:firefly_taps', onTapChange),
    on('rt:follows', () => { reloadSoon(); }),
    on('rt:blocks', () => { reloadSoon(); }),
    on('rt:profiles', () => { /* names only — ignore heartbeat noise */ }),
    on('fireflies:refresh', () => { reloadSoon(); })
  ];
  if (!ticker) ticker = setInterval(tick, 1000);
  loadData();
}

export function stopTogether() {
  inited = false;
  unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
  unsubs = [];
  if (ticker) { clearInterval(ticker); ticker = 0; }
  if (layer) {
    layer.removeEventListener('click', onClick);
    try { layer.remove(); } catch { /* ignore */ }
    layer = null;
  }
  mutuals = [];
  jars = [];
  onlinePartners = [];
  partnerTappedAt.clear();
  myWaitingUntil.clear();
  glowToasted.clear();
  available = true;
  seq += 1;
}

/** Debug/test snapshot of the firefly jar widget. */
export function fireflySnapshot() {
  const me = meId();
  return {
    shown: Boolean(layer && layer.classList.contains('has-jars')),
    available,
    jars: jars.length,
    partners: onlinePartners.map((p) => {
      const jar = jarFor(p.id);
      const st = stateFor(p.id, jar);
      return { id: p.id, username: p.username, count: st.count, full: st.full, ready: st.ready, waiting: st.waiting, jarId: jar ? jar.id : null };
    }),
    me: me ? String(me).slice(0, 8) : null
  };
}
