import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon, butterfly } from './icons.js';
import {
  avatarHtml, demoBadge, emptyState, spinner, toast, showSheet, confirmDialog, promptDialog,
  openLightbox, burstFromEl, REACTION_EMOJIS, conversationDisplay, conversationAvatarHtml
} from './ui.js';
import {
  esc, uid, timeAgo, fmtTime, fmtDayLabel, fmtDuration, fmtCount, richText, isEmojiOnly, profileName, profileHandle,
  debounce, throttle, normalizeMime, extFor, fmtBytes, readVideoDuration, clamp, copyText
} from './utils.js';
import {
  chatMediaSrc, warmMessagesMedia, uploadToBucket, removeFromBucket, seedSigned, postMediaSrc, filterCss, LIMITS
} from './media.js';
import { cachePosts, openReportDialog } from './posts.js';
import { createVoiceRecorder, voiceBubbleHtml, bindVoiceBubbles, extForAudioMime } from './voicenote.js';
import { openNoteComposer } from './messenger.js';
import { getPrefs, fxEnabled, prefersReducedMotion } from './prefs.js';
import { isRainingNow } from './weather.js';
import { initChatPets } from './pets.js';
import { openScrapbook } from './scrapbook.js';

export const MSG_SELECT = '*, sender:profiles!messages_sender_fkey(id, username, display_name, avatar_url, is_demo, last_seen_at), shared_post:shared_post_id(id, author_id, caption, created_at, likes_count, comments_count, author:profiles!posts_author_fkey(id, username, display_name, avatar_url, is_demo), media:post_media(*)), reactions:message_reactions(message_id, user_id, emoji)';
export const CONV_SELECT = '*, members:conversation_members(user_id, role, joined_at, last_read_at, profile:profiles!conversation_members_user_fkey(id, username, display_name, avatar_url, is_demo, is_private, last_seen_at, auth_user_id))';

const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const VIDEO_MIMES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/ogg'];

function mediaKindOf(file) {
  const mime = normalizeMime(file.type);
  if (IMAGE_MIMES.includes(mime)) return 'image';
  if (VIDEO_MIMES.includes(mime)) return 'video';
  const ext = extFor(file);
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mov', 'ogv'].includes(ext)) return 'video';
  return null;
}

function msgSummary(m) {
  if (!m) return 'Message unavailable';
  if (m.deleted_at) return 'Unsent message';
  if (m.kind === 'text') return String(m.body || '').slice(0, 140);
  if (m.kind === 'image') return '📷 Photo';
  if (m.kind === 'video') return '🎬 Video';
  if (m.kind === 'voice') return '🎤 Voice note';
  if (m.kind === 'post') return '🔗 Shared a post';
  return 'Message';
}

function senderName(m) {
  if (m.sender) return profileName(m.sender);
  return m.sender_id === state.me?.id ? profileName(state.me) : 'Unavailable user';
}

export async function renderChat(view, convId) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let closed = false;
  let conv = null;
  let messages = [];
  let byId = new Map();
  let replyTo = null;
  let typingMap = new Map(); // userId -> { name, timer }
  let pendingNew = 0;
  let markReadTimer = null;
  let lastTypingSent = 0;
  let stickOnNextRender = true;
  let initialised = false;
  let petsCtl = null;
  // Togetherness (roadmap Phase 3): DM umbrella in the rain + group campfire.
  let umbrellaAt = 0;
  let umbrellaSentAt = 0;
  let renderedIds = new Set(); // ids already on screen (so only new bubbles slide up)
let freshMsgUntil = new Map(); // id -> timestamp until which its slide-up class is kept across re-renders

  state.activeChatId = convId;
  state.chatVisible = true;
  document.body.classList.add('in-chat');

  view.innerHTML = `<div class="chat-page" data-chat-page>
    <header class="chat-header" data-chat-header>
      <a class="icon-btn" href="#/chats" aria-label="Back to chats">${icon('back', 24)}</a>
      <div class="chat-header-link"><div class="chat-head-text"><div class="chat-title">Loading chat…</div><div class="chat-sub"></div></div></div>
    </header>
    <div class="chat-msgs" data-chat-msgs><div class="loading-block">${spinner('Opening chat…')}</div></div>
    <div class="chat-composer" data-chat-composer hidden>
      <div class="reply-preview" data-reply-preview hidden></div>
      <div class="chat-composer-inner" data-input-row>
        <button class="icon-btn" type="button" data-attach aria-label="Send a photo or video" title="Photo or video">${icon('image', 23)}</button>
        <div class="composer-input-wrap">
          <textarea class="chat-input" data-chat-input rows="1" maxlength="4000" placeholder="Message…" aria-label="Message" enterkeyhint="send" autocomplete="off"></textarea>
          <button class="icon-btn" type="button" data-emoji-btn aria-label="Add emoji" title="Emoji">${icon('smile', 22)}</button>
        </div>
        <button class="chat-send" type="button" data-send aria-label="Send message" hidden>${icon('send', 20)}</button>
        <button class="chat-mic" type="button" data-mic aria-label="Hold to record a voice note" title="Hold to record">${icon('mic', 21)}</button>
      </div>
      <div data-rec-host hidden></div>
      <input type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime,video/ogg" data-media-input hidden />
    </div>
  </div>`;

  const pageEl = view.querySelector('[data-chat-page]');
  const headerEl = view.querySelector('[data-chat-header]');
  const msgsEl = view.querySelector('[data-chat-msgs]');
  const composerEl = view.querySelector('[data-chat-composer]');
  const inputRow = view.querySelector('[data-input-row]');
  const inputEl = view.querySelector('[data-chat-input]');
  const sendBtn = view.querySelector('[data-send]');
  const micBtn = view.querySelector('[data-mic]');
  const attachBtn = view.querySelector('[data-attach]');
  const emojiBtn = view.querySelector('[data-emoji-btn]');
  const replyBar = view.querySelector('[data-reply-preview]');
  const recHost = view.querySelector('[data-rec-host]');
  const mediaInput = view.querySelector('[data-media-input]');

  let unbindVoice = bindVoiceBubbles(msgsEl);

  /* ---------------- helpers ---------------- */
  const isGroup = () => conv?.kind === 'group';
  const meProfile = () => ({
    id: me.id, username: me.username, display_name: me.display_name, avatar_url: me.avatar_url, is_demo: false
  });
  const otherMembers = () => (conv?.members || []).filter((mb) => mb.user_id !== me.id);
  const isNearBottom = () => msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 140;
  const scrollToBottom = (smooth = false) => {
    try { msgsEl.scrollTo({ top: msgsEl.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); } catch { msgsEl.scrollTop = msgsEl.scrollHeight; }
  };
  const reindex = () => { byId = new Map(messages.map((m) => [m.id, m])); };
  const findMsg = (id) => byId.get(id) || null;

  function insertSorted(m) {
    let lo = 0, hi = messages.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const x = messages[mid];
      if (x.created_at < m.created_at || (x.created_at === m.created_at && x.id < m.id)) lo = mid + 1;
      else hi = mid;
    }
    messages.splice(lo, 0, m);
    reindex();
  }

  /* ---------------- togetherness: umbrella + campfire ---------------- */
  function umbrellaActive() {
    return Boolean(conv && conv.kind === 'direct' && isRainingNow() && umbrellaAt > 0 && Date.now() - umbrellaAt <= 60000);
  }

  function umbrellaHtml(other) {
    return `<span class="chat-umbrella" data-umbrella><span class="chat-umbrella-canopy" aria-hidden="true"></span><span class="chat-umbrella-faces">${avatarHtml(meProfile(), 26)}${avatarHtml(other, 26)}</span></span>`;
  }

  function announceUmbrella(force = false) {
    if (!conv || conv.kind !== 'direct' || !isRainingNow()) return;
    const now = Date.now();
    if (!force && now - umbrellaSentAt < 8000) return;
    umbrellaSentAt = now;
    try { emit('umbrella:send', { conversation_id: convId, user_id: me.id }); } catch { /* ignore */ }
  }

  function updateUmbrella(force = false) {
    if (closed || !conv || conv.kind !== 'direct') return;
    if (!isRainingNow()) {
      if (umbrellaAt) { umbrellaAt = 0; updateHeader(); }
      return;
    }
    announceUmbrella(force);
  }

  function onUmbrella(payload) {
    if (closed || !payload || payload.conversation_id !== convId || payload.user_id === me.id) return;
    if (!conv || conv.kind !== 'direct' || !isRainingNow()) return;
    const was = umbrellaActive();
    umbrellaAt = Date.now();
    if (!was) toast('You both opened the chat in the rain — umbrella up! ☂', 'info', 2800);
    announceUmbrella();
    updateHeader();
  }

  function onWeatherEvent() {
    if (closed) return;
    updateUmbrella();
  }

  function onPrefsEvent() {
    if (closed) return;
    updateHeader();
    updateUmbrella();
  }

  function campfireOn() {
    if (prefersReducedMotion()) return false;
    return fxEnabled(getPrefs(), 'ambience');
  }

  function campfireCount() {
    if (!conv || conv.kind !== 'group') return 0;
    return (conv.members || []).filter((mb) => state.online && state.online.has(mb.user_id)).length;
  }

  function updateCampfire() {
    if (closed || !view.isConnected) return;
    const existing = view.querySelector('[data-campfire]');
    const count = campfireCount();
    if (!campfireOn() || count < 3) {
      if (existing) existing.remove();
      return;
    }
    let el = existing;
    if (!el) {
      el = document.createElement('div');
      el.className = 'chat-campfire';
      el.dataset.campfire = '';
      el.setAttribute('role', 'status');
      el.innerHTML = `<span class="campfire-art" aria-hidden="true"><i class="campfire-glow"></i><i class="campfire-log"></i><i class="campfire-flame f1"></i><i class="campfire-flame f2"></i><i class="campfire-flame f3"></i><i class="campfire-spark s1"></i><i class="campfire-spark s2"></i></span><span class="campfire-text"><b>Campfire</b><small data-campfire-label></small></span>`;
      const msgs = view.querySelector('[data-chat-msgs]');
      if (msgs && msgs.parentNode) msgs.parentNode.insertBefore(el, msgs);
      else pageEl.appendChild(el);
    }
    const tier = Math.min(6, count);
    el.className = `chat-campfire campfire-${tier}`;
    el.dataset.active = String(count);
    el.setAttribute('aria-label', `Campfire with ${count} friends online`);
    const label = el.querySelector('[data-campfire-label]');
    if (label) label.textContent = `${count} friends online · the fire grows as more join`;
  }

  /* ---------------- header ---------------- */
  function headerHtml() {
    if (!conv) {
      return `<a class="icon-btn" href="#/chats" aria-label="Back to chats">${icon('back', 24)}</a>
        <div class="chat-header-link"><div class="chat-head-text"><div class="chat-title">Chat</div><div class="chat-sub"></div></div></div>`;
    }
    const d = conversationDisplay(conv, me.id);
    const other = d.other;
    let sub = '';
    let subCls = 'chat-sub';
    const typers = [...typingMap.entries()].filter(([id]) => id !== me.id).map(([, t]) => t.name);
    if (typers.length) {
      const names = `${typers.slice(0, 2).map(esc).join(', ')} ${typers.length > 1 ? 'are' : 'is'} typing…`;
      sub = `<span class="chat-typing-bflies" aria-hidden="true">${butterfly(13)}${butterfly(13)}${butterfly(13)}</span>${names}`;
      subCls += ' typing';
    } else if (d.isGroup) {
      const onlineCount = (conv.members || []).filter((mb) => state.online.has(mb.user_id)).length;
      sub = `${conv.members?.length || 0} members${onlineCount ? ` · ${onlineCount} online` : ''}`;
    } else if (other) {
      if (state.online.has(other.id)) {
        sub = '<span class="sub-dot"></span>Online';
        subCls += ' online';
      } else if (other.last_seen_at) {
        sub = `Last seen ${esc(timeAgo(other.last_seen_at))}`;
      } else {
        sub = other.is_demo ? 'Demo profile' : 'Offline';
      }
    } else {
      sub = 'Unavailable user';
    }
    const avatar = !d.isGroup && other && umbrellaActive()
      ? umbrellaHtml(other)
      : conversationAvatarHtml(conv, me.id, 40);
    const text = `<div class="chat-head-text"><div class="chat-title">${esc(d.title)} ${conv.is_demo ? demoBadge() : ''}</div><div class="${subCls}" data-chat-sub>${sub}</div></div>`;
    const link = d.isGroup || !other
      ? `<button class="chat-header-link" type="button" data-group-info style="border:0;background:none;padding:0;text-align:left;cursor:pointer">${avatar}${text}</button>`
      : `<a class="chat-header-link" href="#/u/${esc(other.username)}">${avatar}${text}</a>`;
    return `<a class="icon-btn" href="#/chats" aria-label="Back to chats">${icon('back', 24)}</a>
      ${link}
      ${d.isGroup ? `<button class="icon-btn" type="button" data-group-scrapbook aria-label="Open scrapbook" title="Scrapbook">${icon('book', 22)}</button>` : ''}
      <button class="icon-btn" type="button" data-chat-more aria-label="Chat options">${icon('more', 22)}</button>`;
  }

  function updateHeader() {
    if (closed) return;
    headerEl.innerHTML = headerHtml();
    updateCampfire();
  }

  /* ---------------- message rendering ---------------- */
  function seenTickHtml(m) {
    const others = otherMembers();
    if (!others.length) return '';
    const ts = new Date(m.created_at).getTime();
    const seen = others.every((mb) => mb.last_read_at && new Date(mb.last_read_at).getTime() >= ts - 1500);
    if (seen) return `<span class="seen" title="Seen" data-seen>${icon('checkCircle', 14)}</span>`;
    return `<span class="sent" title="Sent" data-sent>${icon('check', 14)}</span>`;
  }

  function replyQuoteHtml(m) {
    if (!m.reply_to_id) return '';
    const target = findMsg(m.reply_to_id);
    if (!target) {
      return `<div class="bubble-reply" data-reply-missing><b>Reply</b><span>Original message unavailable</span></div>`;
    }
    const name = target.sender_id === me.id ? 'You' : senderName(target);
    return `<button class="bubble-reply" type="button" data-jump-msg="${esc(target.id)}"><b>${esc(name)}</b><span>${esc(msgSummary(target))}</span></button>`;
  }

  function sharedPostHtml(m) {
    const sp = m.shared_post;
    if (!sp) return `<div class="sp-missing">This post is no longer available</div>`;
    const author = sp.author || null;
    const first = (sp.media || [])[0];
    const src = first ? postMediaSrc(first) : '';
    const thumb = src
      ? (first.kind === 'video'
        ? `<video src="${esc(src)}" muted playsinline preload="metadata" style="filter:${filterCss(first.filter)}"></video>`
        : `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" style="filter:${filterCss(first.filter)}" />`)
      : '';
    return `<button class="sp-card" type="button" data-open-shared-post="${esc(sp.id)}" aria-label="Open shared post">
      <span class="sp-head">${avatarHtml(author, 24)}<span class="sp-name">${esc(author ? profileName(author) : 'Unavailable user')}</span></span>
      ${sp.caption ? `<span class="sp-caption">${esc(sp.caption)}</span>` : ''}
      ${thumb ? `<span class="sp-thumb" style="display:block">${thumb}</span>` : ''}
      <span class="sp-foot">${butterfly(13)} ${fmtCount(sp.likes_count)}<span>·</span>${icon('chat', 13)} ${fmtCount(sp.comments_count)}</span>
    </button>`;
  }

  function bubbleInnerHtml(m) {
    if (m.deleted_at) {
      return `<div class="bubble-text">${m.sender_id === me.id ? 'You unsent a message' : 'Message unsent'}</div>`;
    }
    const reply = replyQuoteHtml(m);
    if (m.kind === 'text') {
      const emojiOnly = isEmojiOnly(m.body);
      return `${reply}<div class="bubble-text ${emojiOnly ? 'emoji-only' : ''}">${richText(m.body || '')}</div>`;
    }
    if (m.kind === 'image' || m.kind === 'video') {
      const src = m._localUrl || chatMediaSrc(m);
      const media = !src
        ? `<div class="sp-missing" style="padding:22px 14px;font-size:.8rem">${m._pending ? 'Uploading…' : 'Media unavailable'}</div>`
        : m.kind === 'video'
          ? `<video src="${esc(src)}" controls playsinline preload="metadata"></video>`
          : `<img class="msg-media-open" src="${esc(src)}" alt="${esc(m.body || 'Shared photo')}" loading="lazy" decoding="async" />`;
      return `${reply}<div class="bubble-media">${media}</div>${m.body ? `<div class="bubble-caption">${richText(m.body)}</div>` : ''}`;
    }
    if (m.kind === 'voice') {
      return `${reply}<div class="bubble-media voice-media">${voiceBubbleHtml(m)}</div>`;
    }
    if (m.kind === 'post') {
      return `${reply}${sharedPostHtml(m)}${m.body ? `<div class="bubble-caption">${richText(m.body)}</div>` : ''}`;
    }
    return `${reply}<div class="bubble-text">${richText(m.body || '')}</div>`;
  }

  function reactionsHtml(m) {
    const list = m.reactions || [];
    if (!list.length || m.deleted_at) return '';
    const groups = new Map();
    for (const r of list) {
      if (!r || !r.emoji) continue;
      const g = groups.get(r.emoji) || { emoji: r.emoji, count: 0, mine: false };
      g.count += 1;
      if (r.user_id === me.id) g.mine = true;
      groups.set(r.emoji, g);
    }
    if (!groups.size) return '';
    return `<div class="reactions">${[...groups.values()].map((g) =>
      `<button class="reaction-chip ${g.mine ? 'mine' : ''}" type="button" data-react-toggle="${esc(g.emoji)}" data-msg-id="${esc(m.id)}" aria-pressed="${g.mine}" aria-label="React with ${esc(g.emoji)}"><span class="rc-emoji">${g.emoji}</span><span class="rc-count">${g.count}</span></button>`
    ).join('')}</div>`;
  }

  function messageHtml(m, first, isNew = false) {
    const own = m.sender_id === me.id;
    const deleted = !!m.deleted_at;
    const isMedia = !deleted && ['image', 'video', 'voice', 'post'].includes(m.kind);
    const cls = ['bubble'];
    if (deleted) cls.push('deleted');
    if (isMedia) cls.push('media-bubble');
    if (m._pending) cls.push('pending');
    if (m._failed) cls.push('failed');
    const sender = m.sender || (own ? meProfile() : null);
    const avatarSlot = own
      ? ''
      : `<span class="msg-avatar-slot">${first ? avatarHtml(sender, 28) : ''}</span>`;
    const senderLabel = !own && isGroup() && first
      ? `<div class="msg-sender">${esc(senderName(m))}${sender?.is_demo ? ' ' + demoBadge() : ''}</div>`
      : '';
    const tools = m._pending || m._failed
      ? ''
      : `<button class="msg-tools" type="button" data-msg-tools="${esc(m.id)}" aria-label="Message options">${icon('more', 16)}</button>`;
    const foot = `<div class="bubble-foot"><span>${esc(fmtTime(m.created_at))}</span>${m.edited_at && !deleted ? '<span class="edited">edited</span>' : ''}${m._pending ? '<span>· sending…</span>' : ''}${m._failed ? '<span>· tap to retry</span>' : ''}${own && !deleted && !m._pending ? seenTickHtml(m) : ''}</div>`;
    return `<div class="msg-row ${own ? 'own' : ''} ${first ? 'first' : ''}${isNew ? ' fx-msg-new' : ''}" data-msg-row="${esc(m.id)}" data-msg-kind="${esc(m.kind)}">
      ${avatarSlot}
      <div class="msg-col">
        ${senderLabel}
        <div class="msg-line">
          ${tools}
          <div class="${cls.join(' ')}" data-msg-bubble="${esc(m.id)}" ${m._failed ? 'data-retry-msg="' + esc(m.id) + '"' : ''}>
            ${bubbleInnerHtml(m)}
            ${foot}
          </div>
        </div>
        ${reactionsHtml(m)}
      </div>
    </div>`;
  }

  function introHtml() {
    if (!conv) return '';
    const d = conversationDisplay(conv, me.id);
    if (d.isGroup) {
      return `<div class="chat-intro">
        <div class="chat-intro-ic">${icon('users', 30)}</div>
        <h4>${esc(d.title)} ${conv.is_demo ? demoBadge() : ''}</h4>
        <p>You’re in this group with ${Math.max(0, (conv.members?.length || 1) - 1)} other${(conv.members?.length || 1) - 1 === 1 ? '' : 's'}. Only members can read these messages. Say hi 👋</p>
      </div>`;
    }
    const other = d.other;
    return `<div class="chat-intro">
      ${other ? `<div class="chat-intro-avatar">${conversationAvatarHtml(conv, me.id, 76)}</div>` : `<div class="chat-intro-ic">${icon('chat', 30)}</div>`}
      <h4>${esc(other ? profileName(other) : 'Unavailable user')} ${other?.is_demo ? demoBadge() : ''}</h4>
      <p>${other ? `This is the start of your conversation with ${esc(profileHandle(other) || profileName(other))}. Messages are private to the two of you.` : 'This conversation isn’t available right now.'}</p>
    </div>`;
  }

  function renderMessages({ stick = false } = {}) {
    if (closed || !conv) return;
    if (!messages.length) {
      msgsEl.innerHTML = introHtml();
      pendingNew = 0;
      renderedIds = new Set();
      freshMsgUntil.clear();
      return;
    }
    const keepTop = msgsEl.scrollTop;
    const wasNearBottom = isNearBottom();
    const firstPaint = renderedIds.size === 0;
    const nowMs = Date.now();
    for (const [id, until] of freshMsgUntil) if (until <= nowMs) freshMsgUntil.delete(id);
    const nextIds = new Set();
    let html = introHtml();
    let prev = null;
    for (const m of messages) {
      const day = fmtDayLabel(m.created_at);
      if (!prev || fmtDayLabel(prev.created_at) !== day) html += `<div class="chat-day">${esc(day)}</div>`;
      const first = !prev
        || prev.sender_id !== m.sender_id
        || new Date(m.created_at).getTime() - new Date(prev.created_at).getTime() > 5 * 60 * 1000
        || fmtDayLabel(prev.created_at) !== day;
      if (!firstPaint && !renderedIds.has(m.id)) freshMsgUntil.set(m.id, nowMs + 620);
      const isNew = !firstPaint && (!renderedIds.has(m.id) || freshMsgUntil.has(m.id));
      nextIds.add(m.id);
      html += messageHtml(m, first, isNew);
      prev = m;
    }
    renderedIds = nextIds;
    msgsEl.innerHTML = html;
    if (stick || stickOnNextRender || wasNearBottom) {
      scrollToBottom(false);
      pendingNew = 0;
    } else {
      msgsEl.scrollTop = keepTop;
    }
  }

  function showNewPill() {
    pendingNew += 1;
    let pill = pageEl.querySelector('.new-msg-pill');
    if (!pill) {
      pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'new-msg-pill';
      pill.dataset.newPill = '';
      pill.addEventListener('click', () => {
        scrollToBottom(true);
        pendingNew = 0;
        pill.remove();
        markReadSoon();
      });
      pageEl.appendChild(pill);
    }
    pill.innerHTML = `${icon('arrowUp', 15)} ${pendingNew === 1 ? 'New message' : `${pendingNew} new messages`}`;
  }
  function clearNewPill() {
    pendingNew = 0;
    pageEl.querySelector('.new-msg-pill')?.remove();
  }

  /* ---------------- read receipts ---------------- */
  function markReadLocal() {
    if (!conv) return;
    const now = new Date().toISOString();
    const row = (conv.members || []).find((mb) => mb.user_id === me.id);
    if (row) row.last_read_at = now;
  }

  async function markRead() {
    if (!conv || closed) return;
    markReadLocal();
    const now = new Date().toISOString();
    try {
      await sb.from('conversation_members').update({ last_read_at: now }).eq('conversation_id', convId).eq('user_id', me.id);
    } catch (err) {
      console.warn('[chat] mark read failed', err);
    }
    emit('chat:read', { conversationId: convId });
    emit('messages:changed');
  }

  function markReadSoon() {
    if (markReadTimer) clearTimeout(markReadTimer);
    markReadTimer = setTimeout(() => {
      markReadTimer = null;
      if (!closed && document.visibilityState !== 'hidden') markRead();
    }, 350);
  }

  /* ---------------- data loading ---------------- */
  async function fetchMessage(id) {
    try {
      const { data, error } = await sb.from('messages').select(MSG_SELECT).eq('id', id).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      await warmMessagesMedia([data]);
      if (data.shared_post) cachePosts([data.shared_post]);
      return data;
    } catch (err) {
      console.warn('[chat] fetch message failed', err);
      return null;
    }
  }

  async function loadConversation() {
    const { data, error } = await sb.from('conversations').select(CONV_SELECT).eq('id', convId).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function loadMessages() {
    const { data, error } = await sb
      .from('messages')
      .select(MSG_SELECT)
      .eq('conversation_id', convId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(300);
    if (error) throw error;
    const rows = data || [];
    await warmMessagesMedia(rows);
    const posts = rows.map((m) => m.shared_post).filter(Boolean);
    if (posts.length) cachePosts(posts);
    return rows;
  }

  function replaceMessage(canon) {
    const idx = messages.findIndex((m) => m.id === canon.id);
    if (idx >= 0) messages[idx] = canon;
    else insertSorted(canon);
    reindex();
  }

  /* ---------------- realtime ---------------- */
  function onMessageInsert(row) {
    if (closed) return;
    const existing = messages.find((m) => m.id === row.id);
    if (existing) {
      // Echo of our own optimistic send — pull the canonical row (server clock, embeds).
      if (existing._pending) {
        fetchMessage(row.id).then((canon) => {
          if (closed) return;
          if (canon) {
            replaceMessage(canon);
            // Any optimistic message replying to this one still resolves by id.
            renderMessages({ stick: isNearBottom() });
          } else {
            existing._pending = false;
            existing.created_at = row.created_at || existing.created_at;
            renderMessages();
          }
        });
      }
      return;
    }
    fetchMessage(row.id).then((canon) => {
      if (closed || !canon || messages.some((m) => m.id === canon.id)) return;
      insertSorted(canon);
      const fromOther = canon.sender_id !== me.id;
      if (fromOther && !isNearBottom()) {
        renderMessages();
        showNewPill();
      } else {
        renderMessages({ stick: true });
      }
      if (fromOther) {
        if (document.visibilityState === 'visible' && state.chatVisible) markReadSoon();
        if (!isGroup() && state.online) { /* noop */ }
      }
    });
  }

  function onMessageUpdate(row) {
    if (closed) return;
    if (!messages.some((m) => m.id === row.id)) return;
    fetchMessage(row.id).then((canon) => {
      if (closed || !canon) return;
      replaceMessage(canon);
      renderMessages();
    });
  }

  function onReactionEvent(p) {
    if (closed || !p) return;
    const row = p.eventType === 'DELETE' ? p.old : p.new;
    if (!row || !row.message_id) return;
    if (row.user_id === me.id) return; // optimistic state already applied
    const msg = messages.find((m) => m.id === row.message_id);
    if (!msg) return;
    msg.reactions = (msg.reactions || []).filter((r) => r.user_id !== row.user_id);
    if (p.eventType !== 'DELETE' && row.emoji) msg.reactions.push({ message_id: row.message_id, user_id: row.user_id, emoji: row.emoji });
    renderMessages();
  }

  /* ---------------- sending ---------------- */
  function newOptimistic(fields) {
    return {
      id: uid(),
      conversation_id: convId,
      sender_id: me.id,
      kind: 'text',
      body: '',
      created_at: new Date().toISOString(),
      edited_at: null,
      deleted_at: null,
      media_path: null,
      media_url: null,
      duration_ms: null,
      waveform: null,
      shared_post_id: null,
      reply_to_id: null,
      sender: meProfile(),
      shared_post: null,
      reactions: [],
      _pending: true,
      _failed: false,
      ...fields
    };
  }

  function refreshComposer() {
    const hasText = inputEl.value.trim().length > 0;
    sendBtn.hidden = !hasText;
    micBtn.hidden = hasText;
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(132, Math.max(24, inputEl.scrollHeight)) + 'px';
  }

  function setReplyTo(m) {
    replyTo = m || null;
    if (!replyTo) {
      replyBar.hidden = true;
      replyBar.innerHTML = '';
      return;
    }
    const name = replyTo.sender_id === me.id ? 'yourself' : (replyTo.sender ? '@' + replyTo.sender.username : 'Unavailable user');
    replyBar.hidden = false;
    replyBar.innerHTML = `<div class="reply-preview-text"><b>Replying to ${esc(name)}</b><span>${esc(msgSummary(replyTo))}</span></div>
      <button class="icon-btn sm" type="button" data-cancel-reply aria-label="Cancel reply">${icon('x', 18)}</button>`;
    replyBar.querySelector('[data-cancel-reply]').onclick = () => setReplyTo(null);
    inputEl.focus();
  }

  async function persistMessage(optimistic, row) {
    try {
      const { error } = await sb.from('messages').insert(row);
      if (error) throw error;
      optimistic._pending = false;
      optimistic._failed = false;
    } catch (err) {
      console.warn('[chat] send failed', err);
      optimistic._pending = false;
      optimistic._failed = true;
      toast('Message not sent. Tap it to try again.', 'error');
      if (optimistic.kind === 'voice' || optimistic.kind === 'image' || optimistic.kind === 'video') {
        if (optimistic.media_path) removeFromBucket('chat-media', [optimistic.media_path]);
      }
    }
    if (!closed) renderMessages();
  }

  function sendText() {
    if (!conv) return;
    const body = inputEl.value.trim().slice(0, 4000);
    if (!body) return;
    const parent = replyTo && !replyTo.deleted_at ? replyTo : null;
    const optimistic = newOptimistic({ kind: 'text', body, reply_to_id: parent ? parent.id : null });
    inputEl.value = '';
    refreshComposer();
    setReplyTo(null);
    messages.push(optimistic);
    reindex();
    renderMessages({ stick: true });
    markReadSoon();
    persistMessage(optimistic, {
      id: optimistic.id,
      conversation_id: convId,
      sender_id: me.id,
      kind: 'text',
      body,
      reply_to_id: optimistic.reply_to_id
    });
  }

  async function sendVoice(rec) {
    if (!conv) return;
    const id = uid();
    const ext = extForAudioMime(rec.mime);
    const path = `${convId}/${me.id}/${id}.${ext}`;
    const parent = replyTo && !replyTo.deleted_at ? replyTo : null;
    const optimistic = newOptimistic({
      id,
      kind: 'voice',
      media_path: path,
      media_mime: rec.mime,
      duration_ms: Math.round(rec.durationMs),
      waveform: rec.waveform,
      reply_to_id: parent ? parent.id : null,
      _localUrl: rec.url
    });
    seedSigned('chat-media', path, rec.url);
    setReplyTo(null);
    messages.push(optimistic);
    reindex();
    renderMessages({ stick: true });
    try {
      await uploadToBucket('chat-media', path, rec.blob);
    } catch (err) {
      console.warn('[chat] voice upload failed', err);
      optimistic._pending = false;
      optimistic._failed = true;
      renderMessages();
      toast('Could not upload your voice note. Check your connection and try again.', 'error');
      return;
    }
    await persistMessage(optimistic, {
      id,
      conversation_id: convId,
      sender_id: me.id,
      kind: 'voice',
      body: '',
      media_path: path,
      media_mime: rec.mime,
      duration_ms: Math.round(rec.durationMs),
      waveform: rec.waveform,
      reply_to_id: optimistic.reply_to_id
    });
  }

  async function handleMediaFiles(fileList) {
    if (!conv) return;
    const files = [...(fileList || [])].slice(0, 6);
    for (const file of files) {
      const kind = mediaKindOf(file);
      const mime = normalizeMime(file.type) || (kind === 'video' ? 'video/mp4' : 'image/jpeg');
      if (!kind) {
        toast(`${file.name || 'That file'} isn’t a supported photo or video.`, 'error', 3800);
        continue;
      }
      if (kind === 'image' && file.size > LIMITS.imageChat) {
        toast(`${file.name || 'That photo'} is ${fmtBytes(file.size)} — chat photos need to be under ${fmtBytes(LIMITS.imageChat)}.`, 'error', 4200);
        continue;
      }
      if (kind === 'video') {
        if (file.size > LIMITS.videoChat) {
          toast(`${file.name || 'That video'} is ${fmtBytes(file.size)} — chat videos need to be under ${fmtBytes(LIMITS.videoChat)}.`, 'error', 4200);
          continue;
        }
        const dur = await readVideoDuration(file);
        if (dur && dur > LIMITS.videoChatSec * 1000 + 500) {
          toast(`${file.name || 'That video'} is ${Math.round(dur / 1000)}s long — chat videos can be up to ${Math.round(LIMITS.videoChatSec / 60)} minutes.`, 'error', 4200);
          continue;
        }
      }
      const id = uid();
      const ext = extFor(file);
      const path = `${convId}/${me.id}/${id}.${ext}`;
      const localUrl = URL.createObjectURL(file);
      const parent = replyTo && !replyTo.deleted_at ? replyTo : null;
      const optimistic = newOptimistic({
        id,
        kind,
        media_path: path,
        media_mime: mime,
        reply_to_id: parent ? parent.id : null,
        _localUrl: localUrl
      });
      seedSigned('chat-media', path, localUrl);
      setReplyTo(null);
      messages.push(optimistic);
      reindex();
      renderMessages({ stick: true });
      try {
        await uploadToBucket('chat-media', path, file);
      } catch (err) {
        console.warn('[chat] media upload failed', err);
        optimistic._pending = false;
        optimistic._failed = true;
        renderMessages();
        toast('Could not upload that file. Check your connection and try again.', 'error');
        continue;
      }
      await persistMessage(optimistic, {
        id,
        conversation_id: convId,
        sender_id: me.id,
        kind,
        body: '',
        media_path: path,
        media_mime: mime,
        reply_to_id: optimistic.reply_to_id
      });
    }
  }

  function retryMessage(msgId) {
    const m = findMsg(msgId);
    if (!m || !m._failed) return;
    const parent = replyTo && !replyTo.deleted_at ? replyTo : null;
    m._failed = false;
    m._pending = true;
    m.reply_to_id = m.reply_to_id || (parent ? parent.id : null);
    renderMessages();
    if (m.kind === 'text') {
      persistMessage(m, { id: m.id, conversation_id: convId, sender_id: me.id, kind: 'text', body: m.body, reply_to_id: m.reply_to_id });
      return;
    }
    // Media retries need the original file; simplest is to ask the user to pick it again.
    m._pending = false;
    m._failed = true;
    renderMessages();
    toast('Please send that attachment again.', 'info');
  }

  /* ---------------- reactions ---------------- */
  async function toggleReaction(msgId, emoji) {
    const msg = findMsg(msgId);
    if (!msg || msg.deleted_at) return;
    const reactions = msg.reactions || (msg.reactions = []);
    const mine = reactions.find((r) => r.user_id === me.id);
    const prev = mine ? { ...mine } : null;
    let action;
    if (mine && mine.emoji === emoji) {
      msg.reactions = reactions.filter((r) => r.user_id !== me.id);
      action = 'delete';
    } else if (mine) {
      mine.emoji = emoji;
      action = 'update';
    } else {
      reactions.push({ message_id: msgId, user_id: me.id, emoji });
      action = 'insert';
    }
    renderMessages();
    if (action === 'insert') {
      const chip = msgsEl.querySelector(`[data-msg-id="${msgId}"][data-react-toggle="${CSS.escape(emoji)}"]`);
      if (chip) burstFromEl(chip, { count: 5 });
    }
    try {
      if (action === 'delete') {
        const { error } = await sb.from('message_reactions').delete().eq('message_id', msgId).eq('user_id', me.id);
        if (error) throw error;
      } else if (action === 'update') {
        const { error } = await sb.from('message_reactions').update({ emoji }).eq('message_id', msgId).eq('user_id', me.id);
        if (error) throw error;
      } else {
        const { error } = await sb.from('message_reactions').insert({ message_id: msgId, user_id: me.id, emoji });
        if (error && error.code !== '23505') throw error;
      }
    } catch (err) {
      console.warn('[chat] reaction failed', err);
      msg.reactions = (msg.reactions || []).filter((r) => r.user_id !== me.id);
      if (prev) msg.reactions.push(prev);
      renderMessages();
      toast('Could not update that reaction. Try again.', 'error');
    }
  }

  /* ---------------- message actions ---------------- */
  async function unsendMessage(msgId) {
    const m = findMsg(msgId);
    if (!m || m.sender_id !== me.id || m.deleted_at) return;
    const ok = await confirmDialog({
      title: 'Unsend this message?',
      message: 'It will be replaced with “Message unsent” for everyone in the chat.',
      confirmText: 'Unsend',
      danger: true
    });
    if (!ok) return;
    const prev = { ...m };
    const now = new Date().toISOString();
    const oldPath = m.media_path;
    Object.assign(m, { deleted_at: now, body: '', media_path: null, media_url: null, waveform: null });
    if (replyTo && replyTo.id === msgId) setReplyTo(null);
    renderMessages();
    try {
      const { error } = await sb.from('messages')
        .update({ deleted_at: now, body: '', media_path: null, media_url: null, waveform: null })
        .eq('id', msgId).eq('sender_id', me.id);
      if (error) throw error;
      if (oldPath) removeFromBucket('chat-media', [oldPath]);
    } catch (err) {
      console.warn('[chat] unsend failed', err);
      Object.assign(m, prev);
      renderMessages();
      toast('Could not unsend that message. Try again.', 'error');
    }
  }

  async function editMessage(msgId) {
    const m = findMsg(msgId);
    if (!m || m.sender_id !== me.id || m.deleted_at || m.kind !== 'text') return;
    const next = await promptDialog({
      title: 'Edit message',
      value: m.body || '',
      confirmText: 'Save',
      maxlength: 4000,
      multiline: true
    });
    if (next === null) return;
    const body = String(next).trim().slice(0, 4000);
    if (!body || body === m.body) return;
    const prev = { body: m.body, edited_at: m.edited_at };
    const now = new Date().toISOString();
    m.body = body;
    m.edited_at = now;
    renderMessages();
    try {
      const { error } = await sb.from('messages').update({ body, edited_at: now }).eq('id', msgId).eq('sender_id', me.id);
      if (error) throw error;
    } catch (err) {
      console.warn('[chat] edit failed', err);
      Object.assign(m, prev);
      renderMessages();
      toast('Could not edit that message. Try again.', 'error');
    }
  }

  function openMsgSheet(msgId) {
    const m = findMsg(msgId);
    if (!m || m._pending || m._failed) return;
    const own = m.sender_id === me.id;
    const deleted = !!m.deleted_at;
    const mineReaction = (m.reactions || []).find((r) => r.user_id === me.id)?.emoji || '';
    showSheet(
      `<div class="sheet-handle"></div>
       ${deleted ? '' : `<div class="msg-sheet-reactions" role="group" aria-label="React to message">${REACTION_EMOJIS.map((e) => `<button type="button" data-sheet-react="${esc(e)}" class="${mineReaction === e ? 'active' : ''}" aria-label="React with ${esc(e)}" aria-pressed="${mineReaction === e}">${e}</button>`).join('')}</div>`}
       ${!deleted && m.kind === 'text' && m.body ? `<div class="msg-sheet-quote">${esc(String(m.body).slice(0, 300))}</div>` : ''}
       <div class="sheet-list" style="padding-top:4px">
         ${deleted ? '' : `<button class="sheet-action" type="button" data-msg-act="reply">${icon('reply', 21)}<span>Reply</span></button>`}
         ${!deleted && m.kind === 'text' ? `<button class="sheet-action" type="button" data-msg-act="copy">${icon('copy', 21)}<span>Copy text</span></button>` : ''}
         ${!deleted && m.kind === 'post' ? `<button class="sheet-action" type="button" data-msg-act="open-post">${icon('forward', 21)}<span>Open shared post</span></button>` : ''}
         ${own && !deleted && m.kind === 'text' ? `<button class="sheet-action" type="button" data-msg-act="edit">${icon('edit', 21)}<span>Edit message</span></button>` : ''}
         ${own && !deleted ? `<button class="sheet-action danger" type="button" data-msg-act="unsend">${icon('trash', 21)}<span>Unsend message</span></button>` : ''}
         ${!own && !deleted ? `<button class="sheet-action danger" type="button" data-msg-act="report">${icon('flag', 21)}<span>Report message</span></button>` : ''}
       </div>`,
      {
        onMount: ({ el, close }) => {
          el.addEventListener('click', async (e) => {
            const react = e.target.closest('[data-sheet-react]');
            if (react) {
              const emoji = react.dataset.sheetReact;
              close();
              toggleReaction(msgId, emoji);
              return;
            }
            const actBtn = e.target.closest('[data-msg-act]');
            if (!actBtn) return;
            const act = actBtn.dataset.msgAct;
            close();
            if (act === 'reply') {
              setReplyTo(findMsg(msgId));
            } else if (act === 'copy') {
              const ok = await copyText(m.body || '');
              toast(ok ? 'Message copied' : 'Could not copy the message', ok ? 'success' : 'error', 1700);
            } else if (act === 'edit') {
              editMessage(msgId);
            } else if (act === 'unsend') {
              unsendMessage(msgId);
            } else if (act === 'report') {
              openReportDialog('message', msgId, 'message');
            } else if (act === 'open-post' && m.shared_post_id) {
              location.hash = `#/post/${m.shared_post_id}`;
            }
          });
        }
      }
    );
  }

  function jumpToMessage(msgId) {
    const el = msgsEl.querySelector(`[data-msg-row="${CSS.escape(msgId)}"]`);
    if (!el) {
      toast('That message isn’t loaded here.', 'info', 1800);
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('highlight');
    setTimeout(() => el.classList.remove('highlight'), 1500);
  }

  /* ---------------- chat menu / group info ---------------- */
  async function deleteOrLeaveChat() {
    const group = isGroup();
    const ok = await confirmDialog({
      title: group ? 'Leave this group?' : 'Delete this chat?',
      message: group
        ? 'You’ll stop receiving messages from this group. Other members keep the conversation.'
        : 'The conversation and all its messages will be removed for both of you. This can’t be undone.',
      confirmText: group ? 'Leave group' : 'Delete chat',
      danger: true
    });
    if (!ok) return;
    try {
      const { error } = await sb.rpc('leave_conversation', { p_conversation: convId });
      if (error) throw error;
      toast(group ? 'You left the group' : 'Chat deleted', 'success', 1800);
      emit('messages:changed');
      location.hash = '#/chats';
    } catch (err) {
      console.warn('[chat] leave failed', err);
      toast(err?.message || 'Could not do that right now. Please try again.', 'error');
    }
  }

  function openChatMenu() {
    const d = conversationDisplay(conv, me.id);
    const other = d.other;
    showSheet(
      `<div class="sheet-handle"></div>
       <div class="sheet-list" style="padding-top:4px">
         ${d.isGroup ? `<button class="sheet-action" type="button" data-cm="info">${icon('users', 21)}<span>Group info</span></button>` : ''}
         ${d.isGroup ? `<button class="sheet-action" type="button" data-cm="scrapbook">${icon('book', 21)}<span>Open scrapbook</span></button>` : ''}
         ${!d.isGroup && other?.username ? `<a class="sheet-action" href="#/u/${esc(other.username)}">${icon('user', 21)}<span>View profile</span></a>` : ''}
         <div data-cm-note-slot></div>
         ${!d.isGroup && other && !other.is_demo ? `<button class="sheet-action" type="button" data-cm="report">${icon('flag', 21)}<span>Report @${esc(other.username)}</span></button>` : ''}
         <button class="sheet-action danger" type="button" data-cm="${d.isGroup ? 'leave' : 'delete'}">${icon(d.isGroup ? 'logout' : 'trash', 21)}<span>${d.isGroup ? 'Leave group' : 'Delete chat'}</span></button>
       </div>`,
      {
        onMount: ({ el, close }) => {
          el.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-cm]');
            if (!btn) return;
            const act = btn.dataset.cm;
            close();
            if (act === 'info') openGroupInfo();
            else if (act === 'scrapbook') openScrapbook({ conversation: conv, me, sb });
            else if (act === 'note' && other) openNoteComposer({ recipient: other });
            else if (act === 'report' && other) openReportDialog('user', other.id, `@${other.username}`);
            else if (act === 'leave' || act === 'delete') deleteOrLeaveChat();
          });
          // Butterfly notes are for friends only (accepted follow in either direction).
          if (!d.isGroup && other && !other.is_demo && other.id) {
            Promise.all([
              sb.from('follows').select('follower_id, status').eq('follower_id', me.id).eq('following_id', other.id).maybeSingle(),
              sb.from('follows').select('follower_id, status').eq('follower_id', other.id).eq('following_id', me.id).maybeSingle()
            ]).then(([outRes, inRes]) => {
              const friends = outRes.data?.status === 'accepted' || inRes.data?.status === 'accepted';
              const slot = el.querySelector('[data-cm-note-slot]');
              if (friends && slot && slot.isConnected) {
                slot.innerHTML = `<button class="sheet-action" type="button" data-cm="note">${butterfly(21)}<span>Send a butterfly note</span></button>`;
              }
            }).catch((err) => { console.warn('[chat] note menu check failed', err); });
          }
        }
      }
    );
  }

  function openGroupInfo() {
    if (!conv) return;
    const members = conv.members || [];
    const adminCount = members.filter((mb) => mb.role === 'admin').length;
    const sheet = showSheet(
      `<div class="sheet-head"><span class="sheet-title">Group info</span><button class="icon-btn sm" type="button" data-close aria-label="Close">${icon('x', 20)}</button></div>
       <div class="group-info">
         <div class="group-info-head">
           <span class="chat-group-avatar" style="width:64px;height:64px;margin:0 auto 8px">${icon('users', 30)}</span>
           <div class="group-info-title" data-gi-title style="text-align:center;font-family:var(--font-display);font-weight:700;font-size:1.25rem">${esc(conv.title || 'Group chat')} ${conv.is_demo ? demoBadge() : ''}</div>
           <div style="text-align:center;margin:6px 0 14px"><button class="btn btn-soft btn-sm" type="button" data-gi-rename>${icon('edit', 15)} Rename</button></div>
         </div>
         <div class="composer-section-label"><span>${members.length} ${members.length === 1 ? 'member' : 'members'}</span></div>
         <div class="group-members">
           ${members.map((mb) => {
             const p = mb.profile;
             return `<div class="group-member" data-member-id="${esc(mb.user_id)}">
               ${avatarHtml(p, 40)}
               <div class="grow">
                 <div class="group-member-name">${esc(p ? profileName(p) : 'Unavailable user')}${mb.user_id === me.id ? ' <span class="muted">(you)</span>' : ''}${p?.is_demo ? ' ' + demoBadge() : ''}</div>
                 <div class="group-member-sub">${mb.role === 'admin' ? 'Admin' : 'Member'}${p?.username ? ` · @${esc(p.username)}` : ''}${state.online.has(mb.user_id) ? ' · Online' : ''}</div>
               </div>
               ${mb.role === 'admin' ? '<span class="role-badge">Admin</span>' : ''}
             </div>`;
           }).join('')}
         </div>
         <div class="row" style="gap:8px;flex-wrap:wrap">
           <button class="btn btn-soft btn-sm" type="button" data-gi-scrapbook>${icon('book', 16)} Open scrapbook</button>
           <button class="btn btn-outline btn-sm" type="button" data-gi-add>${icon('plus', 16)} Add people</button>
           <button class="btn btn-outline btn-sm" type="button" data-gi-leave style="color:var(--red);border-color:var(--red)">${icon('logout', 16)} Leave group</button>
         </div>
         ${adminCount > 1 ? `<p class="field-hint" style="margin-top:10px">Admins can rename the group and add people. If an admin leaves, another member takes over.</p>` : ''}
       </div>`,
      {
        onMount: ({ el, close }) => {
          el.querySelector('[data-close]').onclick = () => close();
          el.querySelector('[data-gi-rename]').onclick = async () => {
            const next = await promptDialog({ title: 'Rename group', value: conv.title || '', confirmText: 'Save', maxlength: 80 });
            if (!next) return;
            const title = String(next).trim().slice(0, 80);
            if (!title || title === conv.title) return;
            try {
              const now = new Date().toISOString();
              const { error } = await sb.from('conversations').update({ title, updated_at: now }).eq('id', convId);
              if (error) throw error;
              conv.title = title;
              const t = el.querySelector('[data-gi-title]');
              if (t) t.innerHTML = `${esc(title)} ${conv.is_demo ? demoBadge() : ''}`;
              updateHeader();
              toast('Group renamed', 'success', 1600);
            } catch (err) {
              console.warn('[chat] rename failed', err);
              toast('Could not rename the group. Only group members can change it.', 'error');
            }
          };
          el.querySelector('[data-gi-scrapbook]').onclick = () => {
            close();
            openScrapbook({ conversation: conv, me, sb });
          };
          el.querySelector('[data-gi-add]').onclick = () => {
            close();
            openAddMembers();
          };
          el.querySelector('[data-gi-leave]').onclick = () => {
            close();
            deleteOrLeaveChat();
          };
        }
      }
    );
    return sheet;
  }

  async function openAddMembers() {
    const existing = new Set((conv.members || []).map((mb) => mb.user_id));
    const selected = new Set();
    let people = [];
    const sheet = showSheet(
      `<div class="sheet-head"><span class="sheet-title">Add people</span><button class="icon-btn sm" type="button" data-close aria-label="Close">${icon('x', 20)}</button></div>
       <div class="sheet-body" style="padding-bottom:8px"><div class="selected-chips" data-sel hidden></div></div>
       <div class="sheet-scroll" data-list><div class="loading-block">${spinner('Loading people…')}</div></div>
       <div class="sheet-body" style="padding-top:10px"><button class="btn btn-primary btn-block" type="button" data-add-btn disabled>${icon('plus', 18)} Add to group</button></div>`,
      { className: 'new-chat-sheet' }
    );
    const el = sheet.el;
    const listEl = el.querySelector('[data-list]');
    const selEl = el.querySelector('[data-sel]');
    const addBtn = el.querySelector('[data-add-btn]');
    el.querySelector('[data-close]').onclick = () => sheet.close();

    const renderSel = () => {
      if (!selected.size) {
        selEl.hidden = true;
        selEl.innerHTML = '';
      } else {
        selEl.hidden = false;
        selEl.innerHTML = [...selected].map((id) => {
          const p = people.find((x) => x.id === id);
          return `<span class="selected-chip">${esc(p ? profileName(p) : 'Member')}<button type="button" data-unsel="${esc(id)}" aria-label="Remove">${icon('x', 14)}</button></span>`;
        }).join('');
      }
      addBtn.disabled = selected.size === 0;
      addBtn.innerHTML = selected.size ? `${icon('plus', 18)} Add ${selected.size} ${selected.size === 1 ? 'person' : 'people'}` : `${icon('plus', 18)} Add to group`;
    };
    const renderList = () => {
      if (!people.length) {
        listEl.innerHTML = '<div class="comments-empty">Everyone you can add is already here.</div>';
        return;
      }
      listEl.innerHTML = people.map((p) => {
        const on = selected.has(p.id);
        return `<div class="user-row clickable" data-add-user="${esc(p.id)}" role="button" tabindex="0" aria-pressed="${on}">
          ${avatarHtml(p, 44)}
          <div class="user-row-text"><div class="user-row-name">${esc(profileName(p))} ${p.is_demo ? demoBadge() : ''}</div><div class="user-row-sub">@${esc(p.username)}</div></div>
          <span class="icon-btn sm" aria-hidden="true" style="color:${on ? 'var(--primary)' : 'var(--text-3)'}">${icon(on ? 'checkCircle' : 'plus', 22)}</span>
        </div>`;
      }).join('');
    };
    el.addEventListener('click', (e) => {
      const unsel = e.target.closest('[data-unsel]');
      if (unsel) {
        selected.delete(unsel.dataset.unsel);
        renderSel();
        renderList();
        return;
      }
      const row = e.target.closest('[data-add-user]');
      if (row) {
        const id = row.dataset.addUser;
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
        renderSel();
        renderList();
      }
    });
    addBtn.onclick = async () => {
      if (!selected.size) return;
      addBtn.disabled = true;
      addBtn.textContent = 'Adding…';
      try {
        const { error } = await sb.rpc('add_group_members', { p_conversation: convId, p_member_ids: [...selected] });
        if (error) throw error;
        sheet.close();
        toast(selected.size === 1 ? 'Person added to the group' : 'People added to the group', 'success', 1800);
        await refreshConversation();
      } catch (err) {
        console.warn('[chat] add members failed', err);
        toast(err?.message || 'Could not add people. Try again.', 'error');
        renderSel();
      }
    };
    try {
      const { data, error } = await sb.from('profiles').select('id, username, display_name, avatar_url, is_demo, is_private, auth_user_id').neq('id', me.id).order('display_name', { ascending: true }).limit(200);
      if (error) throw error;
      people = (data || []).filter((p) => p.auth_user_id && !existing.has(p.id));
      renderList();
    } catch (err) {
      console.warn('[chat] add-members list failed', err);
      listEl.innerHTML = '<div class="comments-empty">Could not load people. Close this sheet and try again.</div>';
    }
  }

  async function refreshConversation() {
    try {
      const fresh = await loadConversation();
      if (!fresh) return;
      conv = fresh;
      updateHeader();
      renderMessages();
    } catch (err) {
      console.warn('[chat] refresh conversation failed', err);
    }
  }

  /* ---------------- typing ---------------- */
  function sendTypingSignal() {
    const now = Date.now();
    if (now - lastTypingSent < 1600) return;
    lastTypingSent = now;
    emit('typing:send', { conversation_id: convId, user_id: me.id, name: profileName(me) });
  }

  function onTyping(p) {
    if (!p || p.conversation_id !== convId || p.user_id === me.id) return;
    const prev = typingMap.get(p.user_id);
    if (prev?.timer) clearTimeout(prev.timer);
    const timer = setTimeout(() => {
      typingMap.delete(p.user_id);
      updateHeader();
    }, 3600);
    typingMap.set(p.user_id, { name: p.name || 'Someone', timer });
    updateHeader();
  }

  /* ---------------- voice recorder ---------------- */
  const recorder = createVoiceRecorder({
    micBtn,
    uiHost: recHost,
    inputRow,
    onRecorded: (rec) => { sendVoice(rec); },
    onError: (msg) => toast(msg, 'error', 4600)
  });

  /* ---------------- composer events ---------------- */
  inputEl.addEventListener('input', () => {
    refreshComposer();
    if (inputEl.value.trim()) sendTypingSignal();
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (inputEl.value.trim()) sendText();
    }
  });
  inputEl.addEventListener('focus', () => {
    if (window.matchMedia('(max-width: 899px)').matches) {
      setTimeout(() => { if (!closed) scrollToBottom(false); }, 320);
    }
  });
  sendBtn.addEventListener('click', () => sendText());
  emojiBtn.addEventListener('click', (e) => {
    e.preventDefault();
    // Lazy import avoids a hard dependency cycle at module-eval time.
    import('./ui.js').then(({ openEmojiPicker }) => {
      openEmojiPicker(emojiBtn, (emoji) => {
        const start = inputEl.selectionStart ?? inputEl.value.length;
        const end = inputEl.selectionEnd ?? inputEl.value.length;
        inputEl.value = (inputEl.value.slice(0, start) + emoji + inputEl.value.slice(end)).slice(0, 4000);
        inputEl.focus();
        inputEl.selectionStart = inputEl.selectionEnd = start + emoji.length;
        refreshComposer();
      });
    });
  });
  attachBtn.addEventListener('click', () => mediaInput.click());
  mediaInput.addEventListener('change', () => {
    const files = mediaInput.files;
    handleMediaFiles(files);
    mediaInput.value = '';
  });

  /* ---------------- delegated events on messages ---------------- */
  msgsEl.addEventListener('click', (e) => {
    const tools = e.target.closest('[data-msg-tools]');
    if (tools) {
      openMsgSheet(tools.dataset.msgTools);
      return;
    }
    const reactChip = e.target.closest('[data-react-toggle]');
    if (reactChip) {
      toggleReaction(reactChip.dataset.msgId, reactChip.dataset.reactToggle);
      return;
    }
    const jump = e.target.closest('[data-jump-msg]');
    if (jump) {
      jumpToMessage(jump.dataset.jumpMsg);
      return;
    }
    const sp = e.target.closest('[data-open-shared-post]');
    if (sp) {
      location.hash = `#/post/${sp.dataset.openSharedPost}`;
      return;
    }
    const mediaImg = e.target.closest('.msg-media-open');
    if (mediaImg) {
      openLightbox(mediaImg.getAttribute('src'), 'image');
      return;
    }
    const retry = e.target.closest('[data-retry-msg]');
    if (retry) {
      retryMessage(retry.dataset.retryMsg);
    }
  });

  msgsEl.addEventListener('scroll', throttle(() => {
    if (isNearBottom()) clearNewPill();
  }, 150), { passive: true });

  pageEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-chat-more]')) {
      openChatMenu();
      return;
    }
    if (e.target.closest('[data-group-scrapbook]')) {
      if (conv) openScrapbook({ conversation: conv, me, sb });
      return;
    }
    if (e.target.closest('[data-group-info]')) {
      openGroupInfo();
    }
  });

  const onVisibility = () => {
    if (document.visibilityState === 'visible' && !closed) {
      state.chatVisible = true;
      markReadSoon();
      scrollToBottom(false);
    } else {
      state.chatVisible = false;
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  /* ---------------- realtime subscriptions ---------------- */
  unsubs.push(
    on('rt:messages', (p) => {
      if (!p) return;
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      if (!row || row.conversation_id !== convId) return;
      if (p.eventType === 'INSERT') onMessageInsert(row);
      else if (p.eventType === 'UPDATE') onMessageUpdate(row);
      else if (p.eventType === 'DELETE') {
        messages = messages.filter((m) => m.id !== row.id);
        reindex();
        renderMessages();
      }
    }),
    on('rt:message_reactions', onReactionEvent),
    on('rt:conversation_members', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row || row.conversation_id !== convId) return;
      refreshConversation();
    }),
    on('rt:conversations', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row || row.id !== convId) return;
      if (p.eventType === 'DELETE') {
        toast('This chat is no longer available.', 'info');
        location.hash = '#/chats';
        return;
      }
      refreshConversation();
    }),
    on('rt:profiles', () => { refreshConversation(); }),
    on('rt:blocks', () => { refreshConversation(); }),
    on('rt:typing', onTyping),
    on('rt:umbrella', onUmbrella),
    on('presence:changed', () => {
      updateHeader();
      if (isGroup()) renderMessages();
    })
  );
  window.addEventListener('nean:weather', onWeatherEvent);
  window.addEventListener('nean:prefs', onPrefsEvent);

  /* ---------------- cleanup ---------------- */
  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (markReadTimer) clearTimeout(markReadTimer);
    unsubs.forEach((u) => u());
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('nean:weather', onWeatherEvent);
    window.removeEventListener('nean:prefs', onPrefsEvent);
    typingMap.forEach((t) => clearTimeout(t.timer));
    typingMap.clear();
    try { petsCtl?.destroy(); } catch { /* ignore */ }
    petsCtl = null;
    try { recorder.destroy(); } catch { /* ignore */ }
    try { unbindVoice(); } catch { /* ignore */ }
    document.body.classList.remove('in-chat');
    if (state.activeChatId === convId) {
      state.activeChatId = null;
      state.chatVisible = false;
    }
    emit('chat:closed', { conversationId: convId });
  };
  view._cleanup = cleanup;

  /* ---------------- boot ---------------- */
  try {
    const [freshConv, rows] = await Promise.all([loadConversation(), loadMessages()]);
    if (closed) return;
    if (!freshConv) {
      composerEl.hidden = true;
      headerEl.innerHTML = `<a class="icon-btn" href="#/chats" aria-label="Back to chats">${icon('back', 24)}</a>
        <div class="chat-header-link"><div class="chat-head-text"><div class="chat-title">Chat not found</div></div></div>`;
      msgsEl.innerHTML = emptyState('chat', 'This chat isn’t available', 'It may have been deleted, or you’re not a member of it anymore.', `<a class="btn btn-primary" href="#/chats">${icon('back', 18)} Back to chats</a>`);
      return;
    }
    conv = freshConv;
    messages = rows;
    reindex();
    initialised = true;
    composerEl.hidden = false;
    updateHeader();
    renderMessages({ stick: true });
    refreshComposer();
    markRead();
    updateUmbrella(true);
    try {
      petsCtl = initChatPets({
        sb, me, conv, pageEl, composerEl,
        onPlaydate: async (data) => {
          if (closed || !data?.message_id) return;
          const canon = await fetchMessage(data.message_id);
          if (closed || !canon) return;
          replaceMessage(canon);
          renderMessages({ stick: isNearBottom() });
        }
      });
    } catch (err) {
      console.warn('[pets] init failed', err);
    }
    emit('chat:opened', { conversationId: convId });
  } catch (err) {
    console.warn('[chat] load failed', err);
    if (closed) return;
    msgsEl.innerHTML = emptyState('wifiOff', 'Could not open this chat', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-chat>${icon('refresh', 18)} Try again</button>`);
    msgsEl.querySelector('[data-retry-chat]')?.addEventListener('click', () => {
      cleanup();
      renderChat(view, convId);
    });
    return;
  }

  void initialised;
  void fmtDuration;
  void clamp;
  void readVideoDuration;
  void conversationDisplay;
}
