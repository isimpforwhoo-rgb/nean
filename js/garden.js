/*
 * NEAN — pixel garden (Phase 2).
 *
 * Every profile grows up to three flowers in pots, one for each of its latest
 * posts. The owner and accepted followers can water each pot once per local
 * day. At 10 waters the flower blooms, unlocks its type in the owner's
 * Collection book, and the pot is freed for the next post.
 *
 * Own-garden extras: a moonflower between 00:00–03:00 local (grants the
 * Midnightwing butterfly) and a dawn seed between 06:00–10:00 local (advances
 * one growing flower by a whole stage). On the owner's birthday, accepted
 * followers can drop a candle on the cake.
 */
import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon } from './icons.js';
import { toast, spinner } from './ui.js';
import { esc, debounce, profileName } from './utils.js';
import { celebrateConfetti } from './celebrate.js';

const SAFE_COLOR = /^#[0-9a-fA-F]{3,8}$/;
const STAGE_LABELS = ['Seed', 'Sprout', 'Bud', 'Bloom', 'Full bloom'];

function safePalette(palette) {
  const arr = Array.isArray(palette) ? palette : [];
  return [0, 1, 2].map((i) => (SAFE_COLOR.test(String(arr[i] || '')) ? arr[i] : ['#B58AD9', '#F2C9DC', '#8FBF7A'][i]));
}

/** Pixel-ish flower art that follows the flower's own palette and growth stage. */
export function flowerSvg(palette, stage = 0, size = 64) {
  const [f1, f2, f3] = safePalette(palette);
  const s = Math.max(0, Math.min(4, Number(stage) || 0));
  const style = `--f1:${esc(f1)};--f2:${esc(f2)};--f3:${esc(f3)}`;
  const stem = `<path d="M32 58 C32 48 32 40 32 31" fill="none" stroke="var(--f3)" stroke-width="3.2" stroke-linecap="round"/>`;
  const leaves = `<path d="M32 49 C24 46 20 42 19 38 C25 38 30 42 32 47 Z" fill="var(--f3)"/><path d="M32 45 C40 42 44 38 45 34 C39 34 34 38 32 43 Z" fill="var(--f3)" opacity=".85"/>`;
  let art = '';
  if (s === 0) {
    art = `<ellipse cx="32" cy="55" rx="5.5" ry="4" fill="var(--f1)"/><ellipse cx="30.5" cy="53.8" rx="2" ry="1.3" fill="var(--f2)" opacity=".8"/>`;
  } else if (s === 1) {
    art = `${stem}<path d="M32 48 C25 45 22 41 21 37 C27 37 31 41 32 46 Z" fill="var(--f3)"/><path d="M32 44 C39 41 42 37 43 33 C37 33 33 37 32 42 Z" fill="var(--f3)" opacity=".85"/>`;
  } else if (s === 2) {
    art = `${stem}${leaves}<path d="M32 31 C25 27 25 18 32 14 C39 18 39 27 32 31 Z" fill="var(--f1)"/><path d="M32 29 C28 26 28 20 32 17 C36 20 36 26 32 29 Z" fill="var(--f2)" opacity=".9"/>`;
  } else {
    const petals = s === 4 ? 6 : 5;
    const r = s === 4 ? 10.5 : 9;
    const cy = s === 4 ? 25 : 27;
    const petalDots = Array.from({ length: petals }, (_, i) => {
      const a = (Math.PI * 2 * i) / petals - Math.PI / 2;
      const cx = 32 + Math.cos(a) * r;
      const yy = cy + Math.sin(a) * r;
      return `<circle cx="${cx.toFixed(1)}" cy="${yy.toFixed(1)}" r="${s === 4 ? 7.2 : 6.4}" fill="var(--f1)"/><circle cx="${(cx - 1.2).toFixed(1)}" cy="${(yy - 1.2).toFixed(1)}" r="${s === 4 ? 2.6 : 2.2}" fill="var(--f2)" opacity=".85"/>`;
    }).join('');
    const sparkles = s === 4
      ? `<path d="M12 14 l1.6 3.4 3.4 1.6 -3.4 1.6 -1.6 3.4 -1.6 -3.4 -3.4 -1.6 3.4 -1.6 Z" fill="var(--f2)"/><path d="M52 10 l1.2 2.6 2.6 1.2 -2.6 1.2 -1.2 2.6 -1.2 -2.6 -2.6 -1.2 2.6 -1.2 Z" fill="var(--f2)"/>`
      : '';
    art = `${stem}${leaves}${petalDots}<circle cx="32" cy="${cy}" r="${s === 4 ? 5 : 4.2}" fill="var(--f2)"/><circle cx="32" cy="${cy}" r="${s === 4 ? 2.2 : 1.8}" fill="var(--f1)"/>${sparkles}`;
  }
  return `<svg class="garden-flower-svg" viewBox="0 0 64 64" width="${size}" height="${size}" style="${style}" aria-hidden="true" focusable="false">${art}</svg>`;
}

function potHtml(pot, isMe) {
  const stage = Math.max(0, Math.min(4, Number(pot.stage) || 0));
  const waters = Math.max(0, Math.min(10, Number(pot.waters) || 0));
  const pct = Math.round((waters / 10) * 100);
  const canWater = !!pot.can_water;
  const watered = !!pot.watered_today;
  const btnLabel = watered ? 'Watered today' : 'Water';
  return `<article class="garden-pot" data-pot-id="${esc(pot.id)}" data-flower="${esc(pot.flower_key || '')}" data-stage="${stage}" data-waters="${waters}">
    <div class="garden-pot-art">${flowerSvg(pot.palette, stage, 68)}</div>
    <div class="garden-pot-body">
      <div class="garden-flower-name">${esc(pot.flower_name || 'Mystery flower')}</div>
      <div class="garden-stage-label" data-stage-label>${esc(STAGE_LABELS[stage])}</div>
      <div class="garden-progress" role="progressbar" aria-label="${esc(pot.flower_name || 'Flower')} growth" aria-valuemin="0" aria-valuemax="10" aria-valuenow="${waters}"><span style="width:${pct}%"></span></div>
      <div class="garden-waters" data-waters-label>${waters} / 10 waters</div>
    </div>
    ${canWater
      ? `<button class="btn btn-soft btn-sm garden-water-btn" type="button" data-water-pot="${esc(pot.id)}" ${watered ? 'disabled' : ''}>${icon(watered ? 'check' : 'petal', 15)} ${btnLabel}</button>`
      : `<span class="garden-locked">${isMe ? '' : 'Followers can water'}</span>`}
  </article>`;
}

function extrasHtml(data, isMe) {
  const out = [];
  if (data.moonflower) {
    out.push(`<div class="garden-extra garden-moon" data-garden-moon>
      <span class="garden-extra-art">${icon('moon', 22)}</span>
      <span class="garden-extra-text"><b>Moonflower</b><small>${data.midnight_owned ? 'Picked — Midnightwing is already in your collection.' : 'A moonflower is glowing in your garden tonight.'}</small></span>
      <button class="btn btn-primary btn-sm" type="button" data-claim-moonflower ${data.midnight_owned ? 'disabled' : ''}>${data.midnight_owned ? 'Picked' : 'Pick moonflower'}</button>
    </div>`);
  }
  if (data.seed_available) {
    out.push(`<div class="garden-extra garden-seed" data-garden-seed>
      <span class="garden-extra-art">${icon('sun', 22)}</span>
      <span class="garden-extra-text"><b>Dawn seed</b><small>The early bird dropped a seed. Tap it to nudge one growing flower a whole stage.</small></span>
      <button class="btn btn-primary btn-sm" type="button" data-claim-seed>Plant seed</button>
    </div>`);
  }
  const b = data.birthday || {};
  if (b.is_today) {
    const count = Number(b.candles) || 0;
    let action = '';
    if (b.can_drop) action = `<button class="btn btn-primary btn-sm" type="button" data-drop-candle>${icon('sparkles', 15)} Drop a candle</button>`;
    else if (!isMe && b.dropped) action = `<span class="garden-candle-note">You dropped a candle this year 🕯️</span>`;
    else if (!isMe) action = `<span class="garden-candle-note">Only accepted followers can drop a candle.</span>`;
    out.push(`<div class="garden-extra garden-birthday" data-garden-birthday>
      <span class="garden-extra-art garden-cake" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="garden-extra-text"><b>${isMe ? 'Happy birthday!' : `${esc(profileName(data._owner || {}))}’s birthday`}</b><small>${count ? `${count} ${count === 1 ? 'candle is' : 'candles are'} glowing on the cake.` : 'The cake is waiting for its first candle.'}</small></span>
      ${action}
    </div>`);
  }
  return out.join('');
}

function gardenHtml(data, owner, isMe) {
  const pots = Array.isArray(data.pots) ? data.pots : [];
  const total = Number(data.flowers_total) || 0;
  const owned = Number(data.flowers_owned) || 0;
  const name = profileName(owner || {});
  const title = isMe ? 'Your garden' : `${esc(name)}’s garden`;
  const sub = isMe
    ? 'Your latest posts grow here. Water daily — friends can help. Full bloom unlocks a flower for your Collection.'
    : `Water ${esc(name)}’s flowers once a day. Full bloom unlocks a flower for their Collection.`;
  const potsHtml = pots.length
    ? pots.map((p) => potHtml(p, isMe)).join('')
    : `<div class="garden-empty">${icon('petal', 26)}<p>${isMe ? 'Share a post to plant your first flower.' : 'No flowers are growing here right now.'}</p></div>`;
  const extras = extrasHtml({ ...data, _owner: owner }, isMe);
  return `<section class="garden-card card" data-garden data-garden-owner="${esc(data.owner_id || owner?.id || '')}" data-garden-owner-self="${isMe}">
    <div class="garden-head">
      <div class="garden-head-text">
        <h3 class="garden-title">${icon('petal', 19)} ${title}</h3>
        <p class="garden-sub">${sub}</p>
      </div>
      <span class="garden-count" data-garden-count>${owned} / ${total} flowers grown</span>
    </div>
    <div class="garden-pots" data-garden-pots>${potsHtml}</div>
    ${extras ? `<div class="garden-extras" data-garden-extras>${extras}</div>` : ''}
  </section>`;
}

function unavailableHtml(message) {
  return `<section class="garden-card card garden-unavailable" data-garden-unavailable>
    <div class="empty" style="padding:16px 8px">
      <div class="empty-ic">${icon('info', 28)}</div>
      <h3>Garden isn’t switched on yet</h3>
      <p>${esc(message || 'Run supabase/pass4.sql in your Supabase project’s SQL Editor (after schema.sql, pass2.sql and pass3.sql), then reload.')}</p>
    </div>
  </section>`;
}

/**
 * Mount the Garden card into `host` for a profile.
 * Returns a cleanup function.
 */
export function mountGarden(host, { owner, isMe = false, onChanged } = {}) {
  if (!host || !owner) return () => {};
  const sb = getSupabase();
  const me = state.me;
  let disposed = false;
  let seq = 0;
  let data = null;
  const unsubs = [];

  host.innerHTML = `<section class="garden-card card" data-garden><div class="loading-block">${spinner('Growing garden…')}</div></section>`;

  function render() {
    if (disposed || !data) return;
    host.innerHTML = gardenHtml(data, owner, isMe);
  }

  async function load() {
    if (disposed) return;
    const mySeq = ++seq;
    try {
      const { data: res, error } = await sb.rpc('get_garden', { p_owner: owner.id });
      if (error) throw error;
      if (disposed || mySeq !== seq) return;
      if (!res || res.ok === false) {
        if (res?.error === 'not_visible') { host.innerHTML = ''; return; }
        host.innerHTML = `<section class="garden-card card garden-unavailable" data-garden-unavailable><div class="empty" style="padding:16px 8px"><div class="empty-ic">${icon('lock', 28)}</div><h3>Garden unavailable</h3><p>${esc(res?.message || 'This garden cannot be opened right now.')}</p></div></section>`;
        return;
      }
      data = res;
      render();
    } catch (err) {
      if (disposed || mySeq !== seq) return;
      console.warn('[garden] load failed', err);
      const missing = err?.code === 'PGRST202' || /get_garden|does not exist|schema cache/i.test(String(err?.message || ''));
      host.innerHTML = missing
        ? unavailableHtml()
        : `<section class="garden-card card garden-unavailable" data-garden-unavailable><div class="empty" style="padding:16px 8px"><div class="empty-ic">${icon('wifiOff', 28)}</div><h3>Could not grow the garden</h3><p>${esc(err?.message || 'Check your connection and try again.')}</p><button class="btn btn-primary btn-sm" type="button" data-garden-retry>${icon('refresh', 15)} Try again</button></div></section>`;
    }
  }

  async function runAction(kind, btn) {
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    try {
      let result;
      if (kind === 'water') {
        const { data: res, error } = await sb.rpc('water_pot', { p_pot: btn.dataset.waterPot });
        if (error) throw error;
        result = res;
        if (!result?.ok) {
          toast(result?.message || 'Could not water that flower.', 'error', 2600);
          await load();
          return;
        }
        toast(result.message || 'Watered!', 'success', 2600);
        if (result.bloomed) { try { celebrateConfetti({ count: 46 }); } catch { /* ignore */ } }
        if (result.unlocked) emit('collection:changed', { key: result.flower_key, kind: 'flower' });
      } else if (kind === 'seed') {
        const { data: res, error } = await sb.rpc('claim_early_seed');
        if (error) throw error;
        result = res;
        if (!result?.ok) {
          toast(result?.message || 'The dawn seed is not available right now.', 'info', 2800);
          await load();
          return;
        }
        toast(result.message || 'The dawn seed nudged a flower.', 'success', 3200);
        if (result.bloomed) { try { celebrateConfetti({ count: 46 }); } catch { /* ignore */ } }
        if (result.unlocked) emit('collection:changed', { key: result.flower_key, kind: 'flower' });
      } else if (kind === 'moon') {
        const { data: res, error } = await sb.rpc('claim_midnight_bloom');
        if (error) throw error;
        if (res === true) {
          toast('Midnightwing unlocked! Open your Collection book 🦋', 'success', 4200);
          emit('collection:changed', { key: 'midnight_bloom' });
        } else {
          toast('The moonflower has already been picked.', 'info', 2200);
        }
      } else if (kind === 'candle') {
        const { data: res, error } = await sb.rpc('drop_birthday_candle', { p_owner: owner.id });
        if (error) throw error;
        result = res;
        if (!result?.ok) {
          toast(result?.message || 'Could not drop a candle right now.', 'error', 2800);
          await load();
          return;
        }
        toast(result.message || 'A candle is glowing on the birthday cake.', 'success', 2600);
      }
      onChanged?.();
      await load();
    } catch (err) {
      console.warn('[garden] action failed', err);
      const missing = err?.code === 'PGRST202' || /does not exist|schema cache/i.test(String(err?.message || ''));
      toast(missing ? 'The garden isn’t switched on yet — run supabase/pass4.sql.' : (err?.message || 'Could not do that right now. Please try again.'), 'error', 3600);
      await load();
    }
  }

  function onClick(e) {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-garden-retry]')) { load(); return; }
    const water = e.target.closest('[data-water-pot]');
    if (water) { runAction('water', water); return; }
    const seed = e.target.closest('[data-claim-seed]');
    if (seed) { runAction('seed', seed); return; }
    const moon = e.target.closest('[data-claim-moonflower]');
    if (moon) { runAction('moon', moon); return; }
    const candle = e.target.closest('[data-drop-candle]');
    if (candle) { runAction('candle', candle); return; }
  }
  host.addEventListener('click', onClick);

  const reloadSoon = debounce(() => { load(); }, 240);
  const rowOf = (p) => (p?.eventType === 'DELETE' ? p.old : p.new);
  unsubs.push(
    on('rt:garden_pots', (p) => { const r = rowOf(p); if (r && r.owner_id === owner.id) reloadSoon(); }),
    on('rt:garden_waterings', () => reloadSoon()),
    on('rt:birthday_candles', (p) => { const r = rowOf(p); if (r && r.owner_id === owner.id) reloadSoon(); }),
    on('rt:collection_unlocks', (p) => { const r = rowOf(p); if (r && r.user_id === owner.id) reloadSoon(); }),
    on('rt:posts', (p) => { const r = rowOf(p); if (r && r.author_id === owner.id) reloadSoon(); }),
    on('rt:follows', (p) => {
      const r = rowOf(p);
      if (r && (r.following_id === owner.id || r.follower_id === owner.id)) reloadSoon();
    }),
    on('rt:blocks', (p) => {
      const r = rowOf(p);
      if (r && [r.blocker_id, r.blocked_id].some((id) => id === owner.id || id === me?.id)) reloadSoon();
    }),
    on('demo:changed', () => reloadSoon())
  );

  load();

  return () => {
    disposed = true;
    host.removeEventListener('click', onClick);
    unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
  };
}
