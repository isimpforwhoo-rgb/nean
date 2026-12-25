/*
 * NEAN — star-wish capsules (roadmap Phase 3).
 *
 * Catching the morphing star (in the Ambient events group) lets you write a
 * wish and pick the date it opens (default: one week ahead). The wish is stored
 * sealed — the server never exposes its body until that date has passed and you
 * open it from the wish capsule on your own profile.
 *
 * All reads/writes go through the pass5.sql RPCs:
 *   make_wish(p_body, p_opens_at) · list_my_wishes() · open_wish(p_id)
 */
import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon } from './icons.js';
import { toast, showModal } from './ui.js';
import { esc } from './utils.js';

const MAX_LEN = 300;
const DEFAULT_DAYS = 7;

function pad2(n) { return String(n).padStart(2, '0'); }

function toLocalInput(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtWishDate(iso) {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return String(iso || '');
  }
}

function daysUntil(iso) {
  const ms = new Date(iso).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
}

/* ------------------------------------------------------------------ */
/* Composer                                                            */
/* ------------------------------------------------------------------ */
export function openWishDialog({ onSaved } = {}) {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me) return null;
  const def = new Date(Date.now() + DEFAULT_DAYS * 86400000);
  def.setSeconds(0, 0);
  const min = new Date(Date.now() + 10 * 60000);
  let busy = false;

  const modal = showModal(
    `<form class="dialog-body wish-dialog" data-wish-dialog novalidate>
       <div class="wish-dialog-head">
         <span class="wish-dialog-icon" aria-hidden="true">${icon('star', 26)}</span>
         <div>
           <h3 class="dialog-title">Make a wish</h3>
           <p class="dialog-text">You caught the morphing star! Write a wish — it stays sealed until the date you choose, then opens for you.</p>
         </div>
       </div>
       <div class="field">
         <label class="field-label" for="wish-body">Your wish</label>
         <textarea class="textarea wish-textarea" id="wish-body" data-wish-body rows="4" maxlength="${MAX_LEN}" placeholder="I wish…" aria-describedby="wish-count"></textarea>
         <div class="wish-counter-row">
           <span class="field-hint">Only you will ever read it · up to ${MAX_LEN} characters</span>
           <span class="wish-counter" id="wish-count" data-wish-count>0 / ${MAX_LEN}</span>
         </div>
       </div>
       <div class="field">
         <label class="field-label" for="wish-when">Open on</label>
         <input class="input" id="wish-when" type="datetime-local" data-wish-when value="${toLocalInput(def)}" min="${toLocalInput(min)}" />
         <p class="field-hint">Default: one week from today. Pick any future moment.</p>
       </div>
       <div class="auth-error" data-wish-error role="alert"></div>
       <div class="dialog-actions">
         <button class="btn btn-ghost" type="button" data-wish-cancel>Not now</button>
         <button class="btn btn-primary" type="submit" data-wish-save>${icon('star', 16)} Seal my wish</button>
       </div>
     </form>`,
    { className: 'modal-sm wish-modal' }
  );
  const el = modal.el;
  const bodyEl = el.querySelector('[data-wish-body]');
  const countEl = el.querySelector('[data-wish-count]');
  const whenEl = el.querySelector('[data-wish-when]');
  const errEl = el.querySelector('[data-wish-error]');
  const saveBtn = el.querySelector('[data-wish-save]');
  const setErr = (m) => { errEl.textContent = m || ''; errEl.classList.toggle('show', !!m); };
  const syncCount = () => {
    const n = String(bodyEl.value || '').length;
    if (!countEl) return;
    countEl.textContent = `${n} / ${MAX_LEN}`;
    countEl.classList.toggle('is-near', n >= 260 && n < MAX_LEN);
    countEl.classList.toggle('is-full', n >= MAX_LEN);
  };
  bodyEl.addEventListener('input', () => { syncCount(); if (errEl.textContent) setErr(''); });
  el.querySelector('[data-wish-cancel]').onclick = () => modal.close();
  syncCount();
  setTimeout(() => { try { bodyEl.focus(); } catch { /* ignore */ } }, 30);

  el.querySelector('[data-wish-dialog]').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const body = String(bodyEl.value || '').trim();
    if (!body) { setErr('Write a little wish first.'); bodyEl.focus(); return; }
    if (body.length > MAX_LEN) { setErr(`A wish can be at most ${MAX_LEN} characters.`); return; }
    const when = new Date(String(whenEl.value || ''));
    if (Number.isNaN(when.getTime())) { setErr('Pick a date for your wish to open.'); return; }
    if (when.getTime() <= Date.now() + 60000) { setErr('Your wish needs to open in the future.'); return; }
    busy = true;
    saveBtn.disabled = true;
    saveBtn.textContent = 'Sealing…';
    setErr('');
    try {
      const { data, error } = await sb.rpc('make_wish', { p_body: body, p_opens_at: when.toISOString() });
      if (error) throw error;
      if (!data || data.ok !== true) {
        setErr(data?.message || 'Could not seal that wish. Try again.');
        busy = false;
        saveBtn.disabled = false;
        saveBtn.textContent = 'Seal my wish';
        return;
      }
      modal.close();
      toast(`Your wish is sealed — it opens ${fmtWishDate(data.opens_at || when.toISOString())}.`, 'success', 3200);
      emit('wishes:changed', { id: data.id });
      onSaved?.(data);
    } catch (err) {
      console.warn('[wishes] save failed', err);
      const missing = err?.code === 'PGRST202' || /make_wish|does not exist|schema cache/i.test(String(err?.message || ''));
      setErr(missing ? 'Wish capsules aren’t switched on yet — run supabase/pass5.sql.' : (err?.message || 'Could not seal that wish. Try again.'));
      busy = false;
      saveBtn.disabled = false;
      saveBtn.textContent = 'Seal my wish';
    }
  });
  return modal;
}

/* ------------------------------------------------------------------ */
/* Data helpers                                                        */
/* ------------------------------------------------------------------ */
export async function listMyWishes() {
  const sb = getSupabase();
  if (!sb || !state.me) return [];
  const { data, error } = await sb.rpc('list_my_wishes');
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

/** Open a due wish: reveals its body (server-checked) and shows it in a viewer. */
export async function openWishViewer(wish, { onOpened } = {}) {
  const sb = getSupabase();
  if (!sb || !state.me || !wish) return null;
  try {
    const { data, error } = await sb.rpc('open_wish', { p_id: wish.id });
    if (error) throw error;
    if (!data || data.ok !== true) {
      toast(data?.message || 'This wish cannot be opened yet.', 'info', 2600);
      return null;
    }
    const openedAt = data.opened_at || new Date().toISOString();
    const modal = showModal(
      `<div class="dialog-body wish-viewer" data-wish-viewer data-wish-id="${esc(wish.id)}">
         <div class="wish-viewer-head">
           <span class="wish-dialog-icon" aria-hidden="true">${icon('star', 26)}</span>
           <div class="wish-viewer-title">
             <h3 class="dialog-title">Your wish opened</h3>
             <p class="dialog-text">Sealed ${esc(fmtWishDate(wish.created_at))} · opened ${esc(fmtWishDate(openedAt))}</p>
           </div>
           <button class="icon-btn sm" type="button" data-wish-close aria-label="Close">${icon('x', 20)}</button>
         </div>
         <blockquote class="wish-viewer-body">${esc(data.body || '')}</blockquote>
         <div class="dialog-actions">
           <button class="btn btn-primary" type="button" data-wish-close>Keep it close</button>
         </div>
       </div>`,
      { className: 'modal-sm wish-modal' }
    );
    modal.el.querySelectorAll('[data-wish-close]').forEach((b) => { b.onclick = () => modal.close(); });
    emit('wishes:changed', { id: wish.id, opened: true });
    onOpened?.(data);
    return modal;
  } catch (err) {
    console.warn('[wishes] open failed', err);
    const missing = err?.code === 'PGRST202' || /open_wish|does not exist|schema cache/i.test(String(err?.message || ''));
    toast(missing ? 'Wish capsules aren’t switched on yet — run supabase/pass5.sql.' : (err?.message || 'Could not open that wish right now.'), 'error', 3200);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Own-profile wish capsule                                            */
/* ------------------------------------------------------------------ */
function capsuleHtml(wish, total) {
  const opens = fmtWishDate(wish.opens_at);
  const more = total > 1 ? `<span class="wish-more">${total - 1} more sealed ${total - 1 === 1 ? 'wish' : 'wishes'}</span>` : '';
  if (wish.opened && wish.body != null) {
    return `<section class="wish-capsule card is-opened" data-wish-capsule data-wish-state="opened" data-wish-id="${esc(wish.id)}">
      <div class="wish-capsule-head">
        <span class="wish-capsule-ic" aria-hidden="true">${icon('star', 20)}</span>
        <div class="wish-capsule-text"><b>Your wish</b><small>Opened ${esc(fmtWishDate(wish.opened_at || wish.opens_at))}</small></div>
        ${more}
      </div>
      <blockquote class="wish-capsule-body">${esc(wish.body)}</blockquote>
    </section>`;
  }
  if (wish.ready) {
    return `<section class="wish-capsule card is-ready" data-wish-capsule data-wish-state="ready" data-wish-id="${esc(wish.id)}">
      <div class="wish-capsule-head">
        <span class="wish-capsule-ic" aria-hidden="true">${icon('star', 20)}</span>
        <div class="wish-capsule-text"><b>Your wish is ready to open</b><small>It has been waiting since ${esc(opens)}.</small></div>
        ${more}
        <button class="btn btn-primary btn-sm" type="button" data-wish-open="${esc(wish.id)}">${icon('sparkles', 15)} Open your wish</button>
      </div>
    </section>`;
  }
  const left = daysUntil(wish.opens_at);
  return `<section class="wish-capsule card is-sealed" data-wish-capsule data-wish-state="sealed" data-wish-id="${esc(wish.id)}">
    <div class="wish-capsule-head">
      <span class="wish-capsule-ic" aria-hidden="true">${icon('star', 20)}</span>
      <div class="wish-capsule-text"><b>Sealed wish</b><small>Opens ${esc(opens)}${left > 0 ? ` · in ${left} ${left === 1 ? 'day' : 'days'}` : ''}</small></div>
      ${more}
    </div>
  </section>`;
}

function guideHtml() {
  return `<section class="wish-capsule wish-guide card" data-wish-guide>
    <div class="wish-capsule-head">
      <span class="wish-capsule-ic" aria-hidden="true">${icon('star', 20)}</span>
      <div class="wish-capsule-text"><b>How wishes work</b><small>No sealed wishes yet.</small></div>
    </div>
    <ol class="wish-guide-steps">
      <li>Watch for the morphing star that drifts in the background.</li>
      <li>Tap it before it changes into a heart or flower.</li>
      <li>Write your wish and pick the day it should open.</li>
      <li>It stays sealed on this profile until that day, then you can open it here.</li>
    </ol>
  </section>`;
}

/**
 * Mount the owner's wish capsule into `host` (own profile only).
 * Returns a cleanup function.
 */
export function mountWishes(host, { isMe = false } = {}) {
  if (!host) return () => {};
  if (!isMe) { host.innerHTML = ''; return () => {}; }
  const sb = getSupabase();
  let disposed = false;
  let seq = 0;
  let wishes = [];
  const unsubs = [];

  function paint() {
    if (disposed) return;
    const latest = wishes[0];
    host.innerHTML = latest ? capsuleHtml(latest, wishes.length) : guideHtml();
  }

  async function load() {
    if (disposed) return;
    if (!sb || !state.me) { host.innerHTML = ''; return; }
    const mySeq = ++seq;
    try {
      const list = await listMyWishes();
      if (disposed || mySeq !== seq) return;
      wishes = list;
      paint();
    } catch (err) {
      if (disposed || mySeq !== seq) return;
      // pass5 not installed yet (or offline): show the guide, no error noise.
      wishes = [];
      host.innerHTML = guideHtml();
    }
  }

  function onClick(e) {
    if (!(e.target instanceof Element)) return;
    const btn = e.target.closest('[data-wish-open]');
    if (!btn) return;
    const wish = wishes.find((w) => w.id === btn.dataset.wishOpen);
    if (!wish) return;
    btn.disabled = true;
    openWishViewer(wish, { onOpened: () => { if (!disposed) load(); } }).finally(() => {
      if (!disposed && btn.isConnected) btn.disabled = false;
    });
  }
  host.addEventListener('click', onClick);
  unsubs.push(on('wishes:changed', () => { load(); }));

  load();
  return () => {
    disposed = true;
    host.removeEventListener('click', onClick);
    unsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
  };
}
