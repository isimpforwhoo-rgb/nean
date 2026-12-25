import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, demoBadge, emptyState, spinner, toast } from './ui.js';
import { esc, timeAgo, debounce, fmtCount } from './utils.js';
import { envelopeBadgeHtml } from './microfx.js';
import { openNoteViewer } from './messenger.js';

const TYPE_META = {
  like: { icon: 'butterfly', label: 'Like' },
  comment: { icon: 'chat', label: 'Comment' },
  reply: { icon: 'reply', label: 'Reply' },
  follow: { icon: 'user', label: 'Follow' },
  follow_request: { icon: 'lock', label: 'Follow request' },
  follow_accepted: { icon: 'check', label: 'Accepted' },
  message: { icon: 'send', label: 'Message' },
  water: { icon: 'petal', label: 'Garden' },
  note: { icon: 'butterfly', label: 'Butterfly note' },
  candle: { icon: 'sparkles', label: 'Birthday candle' }
};

function typeGlyph(type) {
  if (type === 'like' || type === 'note') return butterfly(11);
  const name = TYPE_META[type]?.icon || 'bell';
  return icon(name, 11);
}

export async function renderNotifications(view) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let notifications = [];
  let requests = [];
  let loaded = false;
  let seq = 0;

  view.innerHTML = `
    <div class="page-head">
      <div><h1 class="page-title">Activity</h1><div class="page-sub">Likes, comments, follows and messages.</div></div>
      <button class="btn btn-soft btn-sm" type="button" data-mark-all>${icon('check', 15)} Mark all read</button>
    </div>
    <div data-requests></div>
    <div class="notif-list" data-notif-list><div class="loading-block">${spinner('Loading activity…')}</div></div>`;

  const listEl = view.querySelector('[data-notif-list]');
  const requestsEl = view.querySelector('[data-requests]');
  const markAllBtn = view.querySelector('[data-mark-all]');

  function renderRequests() {
    if (!requests.length) {
      requestsEl.innerHTML = '';
      return;
    }
    requestsEl.innerHTML = `<div class="section-title">Follow requests (${requests.length})</div>
      <div class="card request-card">
        ${requests.map((r) => {
          const p = r.follower;
          return `<div class="request-row" data-request-row="${esc(r.follower_id)}">
            ${p ? `<a href="#/u/${esc(p.username)}">${avatarHtml(p, 44)}</a>` : avatarHtml(null, 44)}
            <div class="grow">
              <div class="user-row-name">${esc(p ? p.display_name || p.username : 'Unavailable user')} ${p?.is_demo ? demoBadge() : ''}</div>
              <div class="user-row-sub">${p ? '@' + esc(p.username) + ' wants to follow you' : 'Wants to follow you'}</div>
            </div>
            <button class="btn btn-primary btn-sm" type="button" data-req-accept="${esc(r.follower_id)}">Accept</button>
            <button class="btn btn-outline btn-sm" type="button" data-req-decline="${esc(r.follower_id)}">Decline</button>
          </div>`;
        }).join('')}
      </div>`;
  }

  function renderList() {
    markAllBtn.disabled = !notifications.some((n) => !n.read);
    if (!notifications.length) {
      listEl.innerHTML = emptyState('bell', 'No activity yet', 'When someone likes your post, comments, follows you or messages you, it shows up here.', `<a class="btn btn-primary" href="#/explore">${icon('compass', 18)} Find people to follow</a>`);
      return;
    }
    listEl.innerHTML = notifications.map((n) => {
      const actor = n.actor;
      const meta = TYPE_META[n.type] || { label: 'Activity' };
      const pendingReq = n.type === 'follow_request' && requests.find((r) => r.follower_id === n.actor_id);
      return `<div class="notif-item ${n.read ? '' : 'unread'}" data-notif-id="${esc(n.id)}" role="button" tabindex="0" aria-label="${esc(n.body || meta.label)}">
        <span class="notif-avatar">
          ${avatarHtml(actor, 46)}
          <span class="notif-type">${typeGlyph(n.type)}</span>
        </span>
        <span class="notif-text">
          <span>${esc(n.body || meta.label)}</span>
          ${actor?.is_demo || n.is_demo ? ` ${demoBadge()}` : ''}
          <span class="notif-time" style="display:block">${esc(timeAgo(n.created_at))}</span>
          ${pendingReq ? `<span class="notif-actions"><button class="btn btn-primary btn-sm" type="button" data-req-accept="${esc(n.actor_id)}">Accept</button><button class="btn btn-outline btn-sm" type="button" data-req-decline="${esc(n.actor_id)}">Decline</button></span>` : ''}
        </span>
        ${n.read ? '' : `<span class="notif-env-slot">${envelopeBadgeHtml()}</span><span class="notif-dot" aria-label="Unread"></span>`}
      </div>`;
    }).join('');
  }

  function syncUnreadState() {
    state.unreadNotifs = notifications.filter((n) => !n.read).length;
    emit('notifications:changed');
  }

  async function loadRequests() {
    try {
      const { data, error } = await sb
        .from('follows')
        .select('follower_id, created_at, follower:profiles!follows_follower_fkey(id, username, display_name, avatar_url, is_demo, is_private)')
        .eq('following_id', me.id)
        .eq('status', 'pending')
        .order('created_at', { ascending: false });
      if (error) throw error;
      requests = data || [];
      renderRequests();
    } catch (err) {
      console.warn('[notifications] requests failed', err);
    }
  }

  async function load() {
    const mySeq = ++seq;
    try {
      const { data, error } = await sb
        .from('notifications')
        .select('*, actor:profiles!notifications_actor_fkey(id, username, display_name, avatar_url, is_demo)')
        .eq('user_id', me.id)
        .order('created_at', { ascending: false })
        .limit(60);
      if (error) throw error;
      if (mySeq !== seq) return;
      notifications = data || [];
      loaded = true;
      renderList();
      if (!requestsEl.innerHTML) await loadRequests();
      syncUnreadState();
    } catch (err) {
      console.warn('[notifications] load failed', err);
      if (mySeq !== seq) return;
      listEl.innerHTML = emptyState('wifiOff', 'Could not load activity', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-notifs>${icon('refresh', 18)} Try again</button>`);
      listEl.querySelector('[data-retry-notifs]')?.addEventListener('click', () => load());
    }
  }

  async function markRead(n) {
    if (n.read) return;
    n.read = true;
    try {
      const { error } = await sb.from('notifications').update({ read: true }).eq('id', n.id).eq('user_id', me.id);
      if (error) throw error;
    } catch (err) {
      console.warn('[notifications] mark read failed', err);
    }
    renderList();
    syncUnreadState();
  }

  async function markAllRead() {
    if (!notifications.some((n) => !n.read)) return;
    const prev = notifications.map((n) => ({ id: n.id, read: n.read }));
    notifications.forEach((n) => { n.read = true; });
    renderList();
    syncUnreadState();
    try {
      const { error } = await sb.from('notifications').update({ read: true }).eq('user_id', me.id).eq('read', false);
      if (error) throw error;
      toast('All caught up ✨', 'success', 1600);
    } catch (err) {
      console.warn('[notifications] mark all failed', err);
      prev.forEach((p) => {
        const n = notifications.find((x) => x.id === p.id);
        if (n) n.read = p.read;
      });
      renderList();
      syncUnreadState();
      toast('Could not update notifications. Try again.', 'error');
    }
  }

  async function respondRequest(followerId, accept) {
    const btn = requestsEl.querySelector(`[data-req-accept="${followerId}"], [data-req-decline="${followerId}"]`);
    if (btn) btn.disabled = true;
    try {
      if (accept) {
        const { error } = await sb.from('follows').update({ status: 'accepted' }).eq('follower_id', followerId).eq('following_id', me.id).eq('status', 'pending');
        if (error) throw error;
        toast('Follow request accepted', 'success', 1800);
      } else {
        const { error } = await sb.from('follows').delete().eq('follower_id', followerId).eq('following_id', me.id);
        if (error) throw error;
        toast('Follow request declined', 'info', 1800);
      }
      requests = requests.filter((r) => r.follower_id !== followerId);
      renderRequests();
      renderList();
    } catch (err) {
      console.warn('[notifications] request failed', err);
      toast('Could not update that request. Try again.', 'error');
      await loadRequests();
    }
  }

  async function openButterflyNote(n) {
    try {
      const { data, error } = await sb
        .from('butterfly_notes')
        .select('*, sender:profiles!butterfly_notes_sender_id_fkey(id, username, display_name, avatar_url, is_demo)')
        .eq('id', n.note_id)
        .maybeSingle();
      if (error) throw error;
      if (!data) {
        toast('That butterfly note is no longer available.', 'info', 2400);
        return;
      }
      if (n.actor && !data.sender) data.sender = n.actor;
      await openNoteViewer(data);
    } catch (err) {
      console.warn('[notifications] note open failed', err);
      const missing = err?.code === 'PGRST205' || /butterfly_notes|does not exist|schema cache/i.test(String(err?.message || ''));
      toast(missing ? 'Butterfly notes aren’t switched on yet — run supabase/pass4.sql.' : 'Could not open that butterfly note. Try again.', 'error', 3200);
    }
  }

  function openNotification(n) {
    markRead(n);
    if (n.type === 'message' && n.conversation_id) {
      location.hash = `#/chat/${n.conversation_id}`;
    } else if (n.type === 'note' && n.note_id) {
      openButterflyNote(n);
    } else if (n.type === 'like' || n.type === 'comment' || n.type === 'reply') {
      if (n.post_id) location.hash = `#/post/${n.post_id}`;
    } else if (n.type === 'water') {
      if (n.post_id) location.hash = `#/post/${n.post_id}`;
      else if (n.actor && n.actor.username) location.hash = `#/u/${encodeURIComponent(n.actor.username)}`;
    } else if (n.type === 'candle') {
      if (me.username) location.hash = `#/u/${encodeURIComponent(me.username)}`;
    } else if (n.actor && n.actor.username) {
      location.hash = `#/u/${encodeURIComponent(n.actor.username)}`;
    }
  }

  function onListClick(e) {
    const accept = e.target.closest('[data-req-accept]');
    if (accept) {
      e.stopPropagation();
      respondRequest(accept.dataset.reqAccept, true);
      return;
    }
    const decline = e.target.closest('[data-req-decline]');
    if (decline) {
      e.stopPropagation();
      respondRequest(decline.dataset.reqDecline, false);
      return;
    }
    const item = e.target.closest('[data-notif-id]');
    if (!item) return;
    const n = notifications.find((x) => x.id === item.dataset.notifId);
    if (n) openNotification(n);
  }

  function onListKey(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const item = e.target.closest('[data-notif-id]');
    if (item && e.target === item) {
      e.preventDefault();
      const n = notifications.find((x) => x.id === item.dataset.notifId);
      if (n) openNotification(n);
    }
  }

  function onReqClick(e) {
    const accept = e.target.closest('[data-req-accept]');
    if (accept) {
      respondRequest(accept.dataset.reqAccept, true);
      return;
    }
    const decline = e.target.closest('[data-req-decline]');
    if (decline) respondRequest(decline.dataset.reqDecline, false);
  }

  listEl.addEventListener('click', onListClick);
  listEl.addEventListener('keydown', onListKey);
  requestsEl.addEventListener('click', onReqClick);
  markAllBtn.addEventListener('click', markAllRead);

  const reloadSoon = debounce(() => load(), 240);
  const reloadRequestsSoon = debounce(async () => {
    await loadRequests();
    renderList();
  }, 240);

  unsubs.push(
    on('rt:notifications', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row || row.user_id !== me.id) return;
      if (p.eventType === 'INSERT') {
        const incoming = p.new;
        if (!notifications.some((n) => n.id === incoming.id)) {
          notifications.unshift({ ...incoming, read: false, actor: null, _needsActor: true });
          renderList();
          // Fetch the actor + canonical row so the item renders richly.
          reloadSoon();
        }
      } else {
        reloadSoon();
      }
    }),
    on('rt:follows', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row) return;
      if (row.following_id === me.id) reloadRequestsSoon();
    }),
    on('demo:changed', () => {
      reloadRequestsSoon();
      reloadSoon();
    })
  );

  view._cleanup = () => {
    unsubs.forEach((u) => u());
    listEl.removeEventListener('click', onListClick);
    listEl.removeEventListener('keydown', onListKey);
    requestsEl.removeEventListener('click', onReqClick);
    markAllBtn.removeEventListener('click', markAllRead);
  };

  await Promise.all([load(), loadRequests()]);
  void loaded;
}
