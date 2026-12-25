/*
 * NEAN — butterfly messenger (Phase 2).
 *
 * A standalone note (text only, ≤ 200 characters) from a friend. When it
 * arrives while Nean is open, a pixel butterfly flies across the recipient's
 * screen; tapping it opens the note. Every note also lands in Activity, so
 * nothing is lost if the fly-in is off, the tab is hidden, or the recipient
 * is away. Sending is capped at 30 notes per local day by the server.
 */
import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, toast, showModal } from './ui.js';
import { esc, timeAgo, profileName } from './utils.js';
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';

const MAX_LEN = 200;
let inited = false;
let unsub = null;
const flying = new Set();

function microOn() {
  if (prefersReducedMotion()) return false;
  return fxEnabled(getPrefs(), 'micro');
}

function senderLabel(profile) {
  if (!profile) return 'A friend';
  return profileName(profile);
}

/* ------------------------------------------------------------------ */
/* Composer                                                            */
/* ------------------------------------------------------------------ */
export function openNoteComposer({ recipient, onSent } = {}) {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me || !recipient) return null;
  let busy = false;

  const modal = showModal(
    `<form class="dialog-body note-composer" data-note-composer novalidate>
       <div class="note-composer-head">
         <span class="note-composer-icon" aria-hidden="true">${butterfly(30)}</span>
         <div>
           <h3 class="dialog-title">Send a butterfly note</h3>
           <p class="dialog-text">A little note for ${esc(senderLabel(recipient))} — your butterfly will find them in Nean.</p>
         </div>
       </div>
       <div class="field">
         <label class="field-label" for="note-body">Your note</label>
         <textarea class="textarea note-textarea" id="note-body" data-note-body rows="4" maxlength="${MAX_LEN}" placeholder="Write something kind…" aria-describedby="note-count"></textarea>
         <div class="note-counter-row">
           <span class="field-hint">Text only · up to ${MAX_LEN} characters</span>
           <span class="note-counter" id="note-count" data-note-count>0 / ${MAX_LEN}</span>
         </div>
       </div>
       <div class="field-error" data-note-error role="alert"></div>
       <div class="dialog-actions">
         <button class="btn btn-ghost" type="button" data-note-cancel>Cancel</button>
         <button class="btn btn-primary" type="submit" data-note-send>${icon('send', 16)} Send butterfly</button>
       </div>
     </form>`,
    { className: 'modal-sm note-modal' }
  );
  const el = modal.el;
  const bodyEl = el.querySelector('[data-note-body]');
  const countEl = el.querySelector('[data-note-count]');
  const errEl = el.querySelector('[data-note-error]');
  const sendBtn = el.querySelector('[data-note-send]');
  const setErr = (m) => { errEl.textContent = m || ''; errEl.classList.toggle('show', !!m); };
  const syncCount = () => {
    const n = String(bodyEl.value || '').length;
    if (countEl) {
      countEl.textContent = `${n} / ${MAX_LEN}`;
      countEl.classList.toggle('is-near', n >= 180 && n < MAX_LEN);
      countEl.classList.toggle('is-full', n >= MAX_LEN);
    }
  };
  bodyEl.addEventListener('input', () => { syncCount(); if (errEl.textContent) setErr(''); });
  el.querySelector('[data-note-cancel]').onclick = () => modal.close();
  syncCount();
  setTimeout(() => { try { bodyEl.focus(); } catch { /* ignore */ } }, 30);

  el.querySelector('[data-note-composer]').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (busy) return;
    const body = String(bodyEl.value || '').trim();
    if (!body) { setErr('Write a little note first.'); bodyEl.focus(); return; }
    if (body.length > MAX_LEN) { setErr(`Butterfly notes can be at most ${MAX_LEN} characters.`); return; }
    busy = true;
    sendBtn.disabled = true;
    sendBtn.innerHTML = 'Sending…';
    setErr('');
    try {
      const { data, error } = await sb.rpc('send_butterfly_note', { p_recipient: recipient.id, p_body: body });
      if (error) throw error;
      if (!data || data.ok !== true) {
        setErr(data?.message || 'Could not send that butterfly note. Try again.');
        busy = false;
        sendBtn.disabled = false;
        sendBtn.innerHTML = `${icon('send', 16)} Send butterfly`;
        return;
      }
      modal.close();
      toast(data.message || 'Your butterfly is on its way!', 'success', 2600);
      emit('notes:sent', { id: data.id, recipient_id: recipient.id, remaining: data.remaining });
      onSent?.(data);
    } catch (err) {
      console.warn('[messenger] send failed', err);
      const missing = err?.code === 'PGRST202' || /send_butterfly_note|does not exist|schema cache/i.test(String(err?.message || ''));
      setErr(missing ? 'Butterfly notes aren’t switched on yet — run supabase/pass4.sql.' : (err?.message || 'Could not send that butterfly note. Try again.'));
      busy = false;
      sendBtn.disabled = false;
      sendBtn.innerHTML = `${icon('send', 16)} Send butterfly`;
    }
  });
  return modal;
}

/* ------------------------------------------------------------------ */
/* Viewer                                                              */
/* ------------------------------------------------------------------ */
export async function openNoteViewer(note, opts = {}) {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me || !note) return null;
  let sender = note.sender || null;
  if (!sender && note.sender_id) {
    try {
      const { data } = await sb.from('profiles').select('id, username, display_name, avatar_url, is_demo').eq('id', note.sender_id).maybeSingle();
      sender = data || null;
    } catch { /* ignore */ }
  }
  const isRecipient = note.recipient_id === me.id;
  const name = senderLabel(sender);
  const handle = sender?.username ? `@${sender.username}` : '';
  const when = note.created_at ? timeAgo(note.created_at) : '';

  const modal = showModal(
    `<div class="dialog-body note-viewer" data-note-viewer data-note-id="${esc(note.id || '')}">
       <div class="note-viewer-head">
         <span class="note-viewer-icon" aria-hidden="true">${butterfly(34)}</span>
         <div class="note-viewer-title">
           <h3 class="dialog-title">A butterfly note</h3>
           <p class="dialog-text">${isRecipient ? `${esc(name)} sent this little butterfly to you.` : `A note from ${esc(name)}.`}</p>
         </div>
         <button class="icon-btn sm" type="button" data-note-close aria-label="Close">${icon('x', 20)}</button>
       </div>
       <div class="note-viewer-sender">
         ${avatarHtml(sender, 44)}
         <div class="grow">
           <div class="note-viewer-name">${esc(name)} ${sender?.is_demo ? '<span class="demo-badge">Demo</span>' : ''}</div>
           <div class="note-viewer-meta">${handle ? esc(handle) + ' · ' : ''}${esc(when)}</div>
         </div>
       </div>
       <blockquote class="note-viewer-body" data-note-body>${esc(note.body || '')}</blockquote>
       <div class="dialog-actions">
         ${sender?.username ? `<a class="btn btn-soft" href="#/u/${esc(sender.username)}" data-note-profile>${icon('user', 16)} View profile</a>` : ''}
         <button class="btn btn-primary" type="button" data-note-close>Close</button>
       </div>
     </div>`,
    { className: 'modal-sm note-modal' }
  );
  modal.el.querySelectorAll('[data-note-close]').forEach((b) => { b.onclick = () => modal.close(); });

  if (isRecipient) {
    try {
      if (!note.read_at) {
        const { data } = await sb.rpc('read_butterfly_note', { p_note: note.id });
        if (data === true) note.read_at = new Date().toISOString();
      }
      const q = sb.from('notifications').update({ read: true }).eq('user_id', me.id).eq('note_id', note.id).eq('read', false);
      await Promise.resolve(q).catch(() => {});
    } catch (err) {
      console.warn('[messenger] read receipt failed', err);
    }
    emit('notes:read', { id: note.id });
  }
  return modal;
}

/* ------------------------------------------------------------------ */
/* Live fly-in                                                         */
/* ------------------------------------------------------------------ */
export async function showIncomingNote(note) {
  if (!note || !note.id) return null;
  const me = state.me;
  if (!me || note.recipient_id !== me.id || note.sender_id === me.id) return null;
  emit('notes:incoming', { id: note.id });
  if (!microOn() || document.hidden) return null;
  const sb = getSupabase();
  let sender = note.sender || null;
  if (!sender) {
    try {
      const { data } = await sb.from('profiles').select('id, username, display_name, avatar_url, is_demo').eq('id', note.sender_id).maybeSingle();
      sender = data || null;
    } catch { /* ignore */ }
  }
  const name = senderLabel(sender);
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'note-fly';
  el.dataset.noteId = note.id;
  el.setAttribute('aria-label', `Butterfly note from ${name} — open`);
  el.innerHTML = `<span class="note-fly-butterfly" aria-hidden="true">${butterfly(40)}</span><span class="note-fly-label">${esc(name)} sent a butterfly note</span>`;
  document.body.appendChild(el);
  flying.add(el);
  requestAnimationFrame(() => el.classList.add('is-flying'));
  const cleanup = () => {
    flying.delete(el);
    try { el.remove(); } catch { /* ignore */ }
  };
  el.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    cleanup();
    openNoteViewer(note);
  });
  setTimeout(cleanup, 7200);
  return el;
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */
export function initMessenger() {
  if (inited) return;
  inited = true;
  unsub = on('rt:butterfly_notes', (p) => {
    if (!p || p.eventType !== 'INSERT' || !p.new) return;
    const me = state.me;
    if (!me || p.new.recipient_id !== me.id || p.new.sender_id === me.id) return;
    showIncomingNote(p.new);
  });
}

export function stopMessenger() {
  if (unsub) { try { unsub(); } catch { /* ignore */ } unsub = null; }
  inited = false;
  for (const el of [...flying]) {
    flying.delete(el);
    try { el.remove(); } catch { /* ignore */ }
  }
}
