import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon } from './icons.js';
import { avatarHtml, demoBadge, emptyState, spinner, toast, showSheet, conversationDisplay, conversationAvatarHtml } from './ui.js';
import { esc, timeAgo, debounce, profileName } from './utils.js';

export const CONVERSATION_SELECT = '*, members:conversation_members(user_id, role, joined_at, last_read_at, pinned_at, profile:profiles!conversation_members_user_fkey(id, username, display_name, avatar_url, is_demo, last_seen_at, auth_user_id))';
// Fallback used only if supabase/pass2.sql has not been applied yet (no pinned_at column).
const CONVERSATION_SELECT_LEGACY = CONVERSATION_SELECT.replace('last_read_at, pinned_at,', 'last_read_at,');

export async function renderChats(view) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let convs = [];
  let unread = new Map();
  let seq = 0;

  view.innerHTML = `
    <div class="page-head">
      <div><h1 class="page-title">Chats</h1><div class="page-sub">Real-time messages, groups and voice notes.</div></div>
      <button class="btn btn-primary btn-sm" type="button" data-new-chat>${icon('plus', 16)} New chat</button>
    </div>
    <div class="chat-tip">${icon('mic', 18)}<span><b>Tip:</b> hold the mic button to record a voice note — slide left to cancel, or lock it for hands-free recording.</span></div>
    <div class="chat-list" data-chat-list><div class="loading-block">${spinner('Loading chats…')}</div></div>`;

  const listEl = view.querySelector('[data-chat-list]');
  const newBtn = view.querySelector('[data-new-chat]');

  function pinnedAtOf(conv) {
    const m = (conv.members || []).find((x) => x.user_id === me.id);
    return m?.pinned_at || null;
  }

  function sortConvs() {
    convs.sort((a, b) => {
      const pa = pinnedAtOf(a);
      const pb = pinnedAtOf(b);
      if (pa && pb) return new Date(pb) - new Date(pa);
      if (pa) return -1;
      if (pb) return 1;
      return new Date(b.updated_at || b.created_at || 0) - new Date(a.updated_at || a.created_at || 0);
    });
  }

  function renderList() {
    if (!convs.length) {
      listEl.innerHTML = emptyState('chat', 'No chats yet', 'Start a conversation with a friend — send photos, voice notes or share posts. You can make group chats too.', `<button class="btn btn-primary" type="button" data-empty-new>${icon('plus', 18)} Start a chat</button>`);
      listEl.querySelector('[data-empty-new]')?.addEventListener('click', openNew);
      return;
    }
    listEl.innerHTML = convs.map((conv) => {
      const d = conversationDisplay(conv, me.id);
      const count = unread.get(conv.id) || 0;
      const pinned = !!pinnedAtOf(conv);
      const previewRaw = conv.last_message_preview || '';
      const mineLast = conv.last_message_sender_id === me.id;
      let preview = previewRaw || (d.isGroup ? 'No messages yet — say hi 👋' : 'Say hi 👋');
      if (previewRaw && mineLast) preview = `You: ${previewRaw}`;
      const time = conv.last_message_at || conv.updated_at || conv.created_at;
      return `<div class="chat-row-wrap ${pinned ? 'pinned' : ''}">
        <a class="chat-row ${count > 0 ? 'unread' : ''}" href="#/chat/${esc(conv.id)}" data-conv-id="${esc(conv.id)}">
          ${conversationAvatarHtml(conv, me.id, 52, { showPresence: !d.isGroup, online: state.online })}
          <span class="chat-row-main">
            <span class="chat-row-top">
              <span class="chat-row-name">${pinned ? `<span class="chat-pin-mark" aria-label="Pinned">${icon('pin', 13)}</span>` : ''}${esc(d.title)} ${conv.is_demo ? demoBadge() : ''}</span>
              <span class="chat-row-time">${esc(timeAgo(time))}</span>
            </span>
            <span class="chat-row-bottom">
              <span class="chat-row-preview">${esc(preview)}</span>
              ${count > 0 ? `<span class="unread-pill" aria-label="${count} unread">${count > 99 ? '99+' : count}</span>` : ''}
            </span>
          </span>
        </a>
        <button class="chat-pin-btn ${pinned ? 'pinned' : ''}" type="button" data-pin-conv="${esc(conv.id)}" aria-pressed="${pinned}" aria-label="${pinned ? `Unpin ${esc(d.title)}` : `Pin ${esc(d.title)} to top`}" title="${pinned ? 'Unpin' : 'Pin to top'}">${icon('pin', 15)}</button>
      </div>`;
    }).join('');
  }

  async function onListClick(e) {
    if (!(e.target instanceof Element)) return;
    const pinBtn = e.target.closest('[data-pin-conv]');
    if (!pinBtn) return;
    e.preventDefault();
    e.stopPropagation();
    if (pinBtn.dataset.busy === '1') return;
    const conv = convs.find((c) => c.id === pinBtn.dataset.pinConv);
    if (!conv) return;
    const wasPinned = !!pinnedAtOf(conv);
    const nextValue = wasPinned ? null : new Date().toISOString();
    pinBtn.dataset.busy = '1';
    try {
      const { error } = await sb
        .from('conversation_members')
        .update({ pinned_at: nextValue })
        .eq('conversation_id', conv.id)
        .eq('user_id', me.id);
      if (error) throw error;
      const member = (conv.members || []).find((x) => x.user_id === me.id);
      if (member) member.pinned_at = nextValue;
      sortConvs();
      renderList();
      toast(wasPinned ? 'Unpinned' : 'Pinned to top', 'success', 1500);
    } catch (err) {
      console.warn('[chats] pin failed', err);
      pinBtn.dataset.busy = '';
      toast(err?.message || 'Could not pin that chat. Try again.', 'error', 2800);
    }
  }
  listEl.addEventListener('click', onListClick);

  async function load() {
    const mySeq = ++seq;
    try {
      const [convRes, unreadRes] = await Promise.all([
        (async () => {
          let res = await sb.from('conversations').select(CONVERSATION_SELECT).order('updated_at', { ascending: false }).limit(80);
          if (res.error && /pinned_at/i.test(res.error.message || '')) {
            res = await sb.from('conversations').select(CONVERSATION_SELECT_LEGACY).order('updated_at', { ascending: false }).limit(80);
          }
          return res;
        })(),
        sb.rpc('get_unread_counts')
      ]);
      if (convRes.error) throw convRes.error;
      if (mySeq !== seq) return;
      convs = convRes.data || [];
      sortConvs();
      const nextUnread = new Map();
      if (!unreadRes.error && Array.isArray(unreadRes.data)) {
        for (const row of unreadRes.data) nextUnread.set(row.conversation_id, Number(row.unread) || 0);
      }
      unread = nextUnread;
      renderList();
      const total = [...unread.values()].reduce((a, b) => a + b, 0);
      if (state.unreadMsgs !== total) {
        state.unreadMsgs = total;
        emit('messages:changed');
      }
    } catch (err) {
      console.warn('[chats] load failed', err);
      if (mySeq !== seq) return;
      listEl.innerHTML = emptyState('wifiOff', 'Could not load chats', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-chats>${icon('refresh', 18)} Try again</button>`);
      listEl.querySelector('[data-retry-chats]')?.addEventListener('click', () => load());
    }
  }

  function openNew() {
    openNewChatSheet({
      onCreated: (convId) => {
        location.hash = `#/chat/${convId}`;
      }
    });
  }

  newBtn.addEventListener('click', openNew);

  const reloadSoon = debounce(() => load(), 260);
  unsubs.push(
    on('rt:messages', () => reloadSoon()),
    on('rt:conversations', () => reloadSoon()),
    on('rt:conversation_members', () => reloadSoon()),
    on('rt:profiles', () => reloadSoon()),
    on('presence:changed', () => renderList()),
    on('demo:changed', () => reloadSoon())
  );

  view._cleanup = () => {
    unsubs.forEach((u) => u());
    newBtn.removeEventListener('click', openNew);
    listEl.removeEventListener('click', onListClick);
  };

  await load();
}

/* ------------------------------------------------------------------ */
/* New chat sheet: 1:1 or group                                        */
/* ------------------------------------------------------------------ */
export async function openNewChatSheet({ onCreated } = {}) {
  const sb = getSupabase();
  const me = state.me;
  let mode = 'direct';
  let people = [];
  let selected = new Map();
  let query = '';
  let busy = false;

  const sheet = showSheet(
    `<div class="sheet-head"><span class="sheet-title">New chat</span><button class="icon-btn sm" type="button" data-close aria-label="Close">${icon('x', 20)}</button></div>
     <div class="sheet-body" style="padding-bottom:6px">
       <div class="seg-tabs" data-mode-tabs>
         <button class="seg-tab active" type="button" data-mode="direct">${icon('send', 16)} Direct</button>
         <button class="seg-tab" type="button" data-mode="group">${icon('users', 16)} Group</button>
       </div>
       <div class="field" data-group-title hidden style="margin-bottom:10px">
         <label class="field-label" for="group-title">Group name</label>
         <input class="input" id="group-title" data-group-title-input type="text" maxlength="80" placeholder="e.g. Weekend crew 🦋" />
       </div>
       <div class="selected-chips" data-selected hidden></div>
       <div class="input-affix new-chat-search">${icon('search', 19)}<input class="input" data-people-search type="search" placeholder="Search people…" aria-label="Search people" autocomplete="off" /></div>
     </div>
     <div class="sheet-scroll" data-people-list><div class="loading-block">${spinner('Loading people…')}</div></div>
     <div class="sheet-body" data-group-foot hidden style="padding-top:10px">
       <button class="btn btn-primary btn-block" type="button" data-create-group disabled>${icon('users', 18)} Create group</button>
     </div>`,
    { className: 'new-chat-sheet' }
  );

  const el = sheet.el;
  const listEl = el.querySelector('[data-people-list]');
  const searchEl = el.querySelector('[data-people-search]');
  const tabsEl = el.querySelector('[data-mode-tabs]');
  const titleWrap = el.querySelector('[data-group-title]');
  const titleInput = el.querySelector('[data-group-title-input]');
  const selectedEl = el.querySelector('[data-selected]');
  const groupFoot = el.querySelector('[data-group-foot]');
  const createBtn = el.querySelector('[data-create-group]');
  el.querySelector('[data-close]').onclick = () => sheet.close();

  function filtered() {
    const q = query.toLowerCase();
    if (!q) return people;
    return people.filter((p) => (p.username || '').includes(q) || (p.display_name || '').toLowerCase().includes(q));
  }

  function renderPeople() {
    const list = filtered();
    if (!list.length) {
      listEl.innerHTML = `<div class="comments-empty">${people.length ? 'No one matches that search.' : 'No other accounts yet. Invite a friend to join Nean first!'}</div>`;
      return;
    }
    listEl.innerHTML = list.map((p) => {
      const isSel = selected.has(p.id);
      return `<div class="user-row clickable" data-pick-user="${esc(p.id)}" role="button" tabindex="0" aria-pressed="${isSel}">
        ${avatarHtml(p, 44)}
        <div class="user-row-text">
          <div class="user-row-name">${esc(profileName(p))} ${p.is_demo ? demoBadge() : ''}</div>
          <div class="user-row-sub">@${esc(p.username)}</div>
        </div>
        ${mode === 'group' ? `<span class="icon-btn sm" aria-hidden="true" style="color:${isSel ? 'var(--primary)' : 'var(--text-3)'}">${icon(isSel ? 'checkCircle' : 'plus', 22)}</span>` : `<span class="btn btn-soft btn-sm">Chat</span>`}
      </div>`;
    }).join('');
  }

  function renderSelected() {
    if (mode !== 'group' || !selected.size) {
      selectedEl.hidden = true;
      selectedEl.innerHTML = '';
    } else {
      selectedEl.hidden = false;
      selectedEl.innerHTML = [...selected.values()].map((p) => `<span class="selected-chip">${esc(profileName(p))}<button type="button" data-unselect="${esc(p.id)}" aria-label="Remove ${esc(p.username)}">${icon('x', 14)}</button></span>`).join('');
    }
    createBtn.disabled = busy || selected.size === 0;
    createBtn.innerHTML = selected.size ? `${icon('users', 18)} Create group (${selected.size})` : `${icon('users', 18)} Create group`;
  }

  function renderMode() {
    tabsEl.querySelectorAll('[data-mode]').forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    titleWrap.hidden = mode !== 'group';
    groupFoot.hidden = mode !== 'group';
    renderSelected();
    renderPeople();
  }

  async function pickUser(userId) {
    const person = people.find((p) => p.id === userId);
    if (!person || busy) return;
    if (mode === 'group') {
      if (selected.has(userId)) selected.delete(userId);
      else selected.set(userId, person);
      renderSelected();
      renderPeople();
      return;
    }
    busy = true;
    try {
      const { data, error } = await sb.rpc('get_or_create_direct_conversation', { p_other: userId });
      if (error) throw error;
      if (!data) throw new Error('Could not open the chat');
      sheet.close();
      if (onCreated) onCreated(data);
    } catch (err) {
      console.warn('[chats] open direct failed', err);
      toast(err?.message || 'Could not start that chat.', 'error');
    } finally {
      busy = false;
    }
  }

  async function createGroup() {
    if (busy || !selected.size) return;
    busy = true;
    renderSelected();
    try {
      const title = titleInput.value.trim().slice(0, 80) || 'New group';
      const { data, error } = await sb.rpc('create_group_conversation', { p_title: title, p_member_ids: [...selected.keys()] });
      if (error) throw error;
      if (!data) throw new Error('Could not create the group');
      sheet.close();
      toast('Group created 🦋', 'success', 1800);
      if (onCreated) onCreated(data);
    } catch (err) {
      console.warn('[chats] create group failed', err);
      toast(err?.message || 'Could not create that group.', 'error');
      busy = false;
      renderSelected();
    }
  }

  el.addEventListener('click', (e) => {
    const modeBtn = e.target.closest('[data-mode]');
    if (modeBtn) {
      mode = modeBtn.dataset.mode;
      renderMode();
      return;
    }
    const unsel = e.target.closest('[data-unselect]');
    if (unsel) {
      selected.delete(unsel.dataset.unselect);
      renderSelected();
      renderPeople();
      return;
    }
    const pick = e.target.closest('[data-pick-user]');
    if (pick) {
      pickUser(pick.dataset.pickUser);
      return;
    }
    if (e.target.closest('[data-create-group]')) createGroup();
  });

  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const pick = e.target.closest('[data-pick-user]');
    if (pick && e.target === pick) {
      e.preventDefault();
      pickUser(pick.dataset.pickUser);
    }
  });

  searchEl.addEventListener('input', () => {
    query = searchEl.value.trim();
    renderPeople();
  });

  renderMode();
  try {
    const { data, error } = await sb.from('profiles').select('id, username, display_name, avatar_url, is_demo, is_private, auth_user_id').neq('id', me.id).order('display_name', { ascending: true }).limit(200);
    if (error) throw error;
    // Only accounts that can actually chat (real registered users).
    people = (data || []).filter((p) => p.auth_user_id);
    renderPeople();
  } catch (err) {
    console.warn('[chats] people load failed', err);
    listEl.innerHTML = `<div class="comments-empty">Could not load people. Close this sheet and try again.</div>`;
  }
}
