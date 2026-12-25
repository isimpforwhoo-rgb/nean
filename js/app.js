import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon, brandMark } from './icons.js';
import { avatarHtml, toast, closeAllLayers, hasOpenLayer } from './ui.js';
import { esc, sleep, debounce, profileName, profileHandle } from './utils.js';
import { renderAuth, renderSplash, showResetPassword, setAuthHandlers } from './auth.js';
import { openComposer } from './composer.js';
import { renderFeed } from './feed.js';
import { renderExplore } from './explore.js';
import { renderChats } from './chats.js';
import { renderChat } from './chat.js';
import { renderNotifications } from './notifications.js';
import { renderProfile } from './profile.js';
import { renderSettings, renderSaved, renderPostView } from './settings.js';
import { registerServiceWorker, showLocalNotification, hasPushSubscription } from './push.js';
import { initTheme, toggleTheme, refreshThemeButtons } from './theme.js';
import { initButterflies, flutterBurst } from './butterflies.js';
import { initCursorFx } from './cursorfx.js';
import { initPageFx, pageTransition, scrollReveal } from './pagefx.js';
import { initAmbience, setAmbienceLive, triggerAmbientEvent, spinClockNow, clockSnapshot } from './ambience.js';
import { initWeather, setWeatherLive, weatherSnapshot, setWeatherNow, weatherAt, isRainingNow } from './weather.js';
import { initCharacters, setCharactersLive, spawnCharacterNow, simulateIdle, wakeCharacters, characterSnapshot, clearCharactersNow, advanceCharactersNow } from './characters.js';
import { initAvatarFx, setAvatarLive, triggerVisitor, visitorSnapshot } from './avatarfx.js';
import { initMicroFx, setMicroLive, triggerEnvelope, flipSaveButton, bounceFollowButton } from './microfx.js';
import {
  initCelebrate, setCelebrateLive, celebrateConfetti, maybeCelebrateProfile, spawnPostStar,
  peelSticker, returnStickersNow, clickFlower, hopMushroom, celebrateSnapshot, stickerSnapshot,
  mushroomSnapshot, flashMushroomRing, flowerSnapshot
} from './celebrate.js';
import { syncPrefsFromAccount, applyPrefs } from './prefs.js';
import { initMessenger, stopMessenger } from './messenger.js';
import { initSecrets, stopSecrets, secretSnapshot, claimGesture, SECRET_CODES } from './secrets.js';
import { initTogether, stopTogether, fireflySnapshot } from './together.js';
import { petSnapshot } from './pets.js';
import { scrapbookSnapshot } from './scrapbook.js';
import { sfxSnapshot } from './sfx.js';

/* ------------------------------------------------------------------ */
/* Module state                                                        */
/* ------------------------------------------------------------------ */
let started = false;
let starting = false;
let startedFor = null;
let authBound = false;
let recovery = false;
let appUnsubs = [];
let channel = null;
let routeSeq = 0;
let currentCleanup = null;
let heartbeatTimer = null;
let lastNonCreateHash = '#/home';
let lastRouteKey = '';
let refreshBadgesSoon = () => {};
let previewMode = false;

const REALTIME_TABLES = [
  'profiles', 'follows', 'blocks', 'posts', 'post_media', 'post_likes', 'comments', 'comment_likes',
  'saved_posts', 'conversations', 'conversation_members', 'messages', 'message_reactions', 'notifications',
  'push_subscriptions', 'stories', 'story_highlights', 'highlight_items',
  'collection_unlocks', 'capsule_contents',
  'flower_species', 'garden_pots', 'garden_waterings', 'garden_seed_claims',
  'birthday_candles', 'close_garden_friends', 'butterfly_notes',
  'firefly_jars', 'firefly_taps',
  'pets', 'pet_treats', 'scrapbook_items', 'scrapbook_stickers'
];
const unlockAnnounced = new Set();

async function announceUnlock(key, kind = 'butterfly') {
  if (!key || !state.me) return;
  const tag = `${state.me.id}:${kind}:${key}`;
  if (unlockAnnounced.has(tag)) return;
  unlockAnnounced.add(tag);
  const sb = getSupabase();
  let name = '';
  let isFlower = kind === 'flower';
  try {
    const { data } = await sb.from('butterfly_species').select('name').eq('key', key).maybeSingle();
    name = data?.name || '';
  } catch { /* ignore */ }
  if (!name) {
    try {
      const { data } = await sb.from('flower_species').select('name').eq('key', key).maybeSingle();
      if (data?.name) { name = data.name; isFlower = true; }
    } catch { /* ignore */ }
  }
  if (isFlower) {
    toast(name ? `New flower unlocked: ${name} 🌸 Open your Collection book.` : 'New flower unlocked! Open your Collection book 🌸', 'success', 4200);
  } else {
    toast(name ? `New butterfly unlocked: ${name} 🦋 Open your Collection book.` : 'New butterfly unlocked! Open your Collection book 🦋', 'success', 4200);
  }
  emit('collection:changed', { key, kind: isFlower ? 'flower' : 'butterfly' });
}

/* ------------------------------------------------------------------ */
/* Shell                                                               */
/* ------------------------------------------------------------------ */
function badgeHtml(kind) {
  const count = kind === 'notifs' ? state.unreadNotifs : state.unreadMsgs;
  if (!count) return `<span class="nav-count" data-badge="${kind}" hidden></span>`;
  return `<span class="nav-count" data-badge="${kind}">${count > 99 ? '99+' : count}</span>`;
}

function renderShell() {
  const me = state.me;
  const sidebar = document.getElementById('sidebar');
  const topbar = document.getElementById('topbar');
  const tabbar = document.getElementById('tabbar');
  const profileHref = `#/u/${encodeURIComponent(me.username)}`;

  sidebar.innerHTML = `
    <a class="brand" href="#/home" aria-label="Nean home">
      ${brandMark(36)}<span class="brand-name">Ne<em>a</em>n</span>
    </a>
    <nav class="side-nav" aria-label="Sections">
      <a class="side-link" href="#/home" data-nav="home" title="Home">${icon('home', 23)}<span>Home</span></a>
      <a class="side-link" href="#/explore" data-nav="explore" title="Explore">${icon('compass', 23)}<span>Explore</span></a>
      <a class="side-link" href="#/notifications" data-nav="notifications" title="Notifications">${icon('bell', 23)}<span>Notifications</span>${badgeHtml('notifs')}</a>
      <a class="side-link" href="#/chats" data-nav="chats" title="Messages">${icon('chat', 23)}<span>Messages</span>${badgeHtml('msgs')}</a>
      <a class="side-link" href="#/saved" data-nav="saved" title="Saved">${icon('bookmark', 23)}<span>Saved</span></a>
      <a class="side-link" href="${profileHref}" data-nav="profile" title="Profile">${icon('user', 23)}<span>Profile</span></a>
      <button class="side-link side-create" type="button" data-create title="New post">${icon('plus', 22)}<span>New post</span></button>
    </nav>
    <div class="side-spacer"></div>
    <div class="nean-weather side-weather" data-nean-weather hidden></div>
    <div class="nean-clock side-clock" data-nean-clock hidden></div>
    <button class="side-link theme-toggle" type="button" data-theme-toggle></button>
    <a class="side-me" href="${profileHref}">
      <span class="side-me-avatar">${avatarHtml(me, 40)}</span>
      <span class="side-me-text">
        <div class="side-me-name">${esc(profileName(me))}</div>
        <div class="side-me-handle">${esc(profileHandle(me))}</div>
      </span>
    </a>`;

  topbar.innerHTML = `
    <button class="icon-btn menu-btn" type="button" data-menu-toggle aria-label="Open menu" title="Menu">${icon('menu', 22)}</button>
    <a class="brand" href="#/home">${brandMark(30)}<span class="brand-name">Ne<em>a</em>n</span></a>
    <div class="topbar-actions">
      <div class="nean-weather top-weather" data-nean-weather hidden></div>
      <div class="nean-clock top-clock" data-nean-clock hidden></div>
      <button class="icon-btn theme-toggle" type="button" data-theme-toggle aria-label="Toggle theme" title="Toggle theme"></button>
      <a class="icon-btn" href="#/explore" aria-label="Explore and search" title="Explore">${icon('compass', 23)}</a>
      <a class="icon-btn" href="#/notifications" aria-label="Notifications" title="Notifications">${icon('bell', 23)}${badgeHtml('notifs')}</a>
      <a class="icon-btn" href="#/chats" aria-label="Messages" title="Messages">${icon('chat', 23)}${badgeHtml('msgs')}</a>
    </div>`;

  tabbar.innerHTML = `
    <a class="tab-item" href="#/home" data-nav="home">${icon('home', 24)}<span>Home</span></a>
    <a class="tab-item" href="#/explore" data-nav="explore">${icon('compass', 24)}<span>Explore</span></a>
    <button class="tab-item tab-create" type="button" data-create aria-label="Create a post" title="Create a post"><span class="tab-plus">${icon('plus', 25)}</span></button>
    <a class="tab-item" href="#/chats" data-nav="chats">${icon('chat', 24)}<span>Chats</span>${badgeHtml('msgs')}</a>
    <a class="tab-item" href="${profileHref}" data-nav="profile">${icon('user', 24)}<span>Profile</span></a>`;

  refreshThemeButtons();
}

/* ------------------------------------------------------------------ */
/* Design preview (no account, no data)                               */
/* ------------------------------------------------------------------ */
function renderPreviewPage() {
  const view = document.getElementById('view');
  if (!view) return;
  updateActiveNav('home');
  view.classList.remove('page-enter');
  void view.offsetWidth;
  view.classList.add('page-enter');
  view.innerHTML = `
    <div class="preview-note">
      <span>Design preview — no account, no data.</span>
      <button class="btn btn-sm btn-outline" type="button" data-exit-preview>Back to sign in</button>
    </div>
    <h1 class="preview-title">NEAN</h1>
    <p class="preview-sub">A look at the pixel-butterfly theme. Everything below is a static sample, not real posts or users.</p>
    <div class="card preview-sample-post" style="margin-top:14px">
      <div class="preview-sample-head">
        <div class="preview-avatar">N</div>
        <div>
          <b style="font-family:var(--font-display);font-size:1.15rem">Sample card heading</b>
          <div class="page-sub">Pixelify Sans heading · VT323 metadata</div>
        </div>
      </div>
      <p style="margin:0 0 10px">Body copy stays in Plus Jakarta Sans so messages and posts are easy to read. Cards use small stepped corners and hard pixel shadows instead of soft glassy gradients.</p>
      <div class="preview-actions">
        <button class="btn btn-primary" type="button">Primary action</button>
        <button class="btn btn-outline" type="button">Outline</button>
        <button class="btn btn-ghost" type="button">Ghost</button>
      </div>
    </div>
    <div class="preview-grid">
      <div class="card" style="padding:16px">
        <h3>Palette</h3>
        <div class="preview-swatches">
          <span class="preview-swatch" style="background:#4B2067" title="Deep purple #4B2067"></span>
          <span class="preview-swatch" style="background:#B58AD9" title="Lavender #B58AD9"></span>
          <span class="preview-swatch" style="background:#3B2418" title="Dark brown #3B2418"></span>
          <span class="preview-swatch" style="background:#C49A6C" title="Warm tan #C49A6C"></span>
          <span class="preview-swatch" style="background:#F6EBDD" title="Cream #F6EBDD"></span>
        </div>
        <p class="page-sub">Use the moon/sun button to flip between the cream light theme and the brown dark theme.</p>
      </div>
      <div class="card" style="padding:16px">
        <h3>Fonts</h3>
        <div class="preview-type-row"><span style="font-family:var(--font-display);font-size:1.3rem">Pixelify Sans</span><small>headings &amp; logo</small></div>
        <div class="preview-type-row"><span style="font-family:var(--font-pixel);font-size:0.8rem">SILKSCREEN</span><small>buttons, labels, nav</small></div>
        <div class="preview-type-row"><span style="font-family:var(--font-deco);font-size:0.7rem">PRESS START 2P</span><small>big decorative moments</small></div>
        <div class="preview-type-row"><span style="font-family:var(--font-mono);font-size:1.15rem">VT323 12:45</span><small>timestamps &amp; metadata</small></div>
        <div class="preview-type-row"><span>Plus Jakarta Sans</span><small>body &amp; messages</small></div>
      </div>
    </div>
    <div class="card" style="padding:16px">
      <h3>Empty state sample</h3>
      <div class="empty" style="padding:14px 6px">
        <div class="empty-ic">${icon('sparkles', 30)}</div>
        <h3>Nothing here yet</h3>
        <p>Empty-state titles use Press Start 2P.</p>
      </div>
    </div>`;
}

function startPreview() {
  if (started || previewMode) return;
  previewMode = true;
  started = true;
  startedFor = 'preview';
  state.me = { id: 'preview', username: 'preview', display_name: 'Design preview', avatar_url: null };
  document.getElementById('auth-root').hidden = true;
  document.getElementById('shell').hidden = false;
  document.body.classList.add('preview-mode');
  renderShell();
  updateNavBadges();
  renderPreviewPage();
  try { flutterBurst(); } catch { /* ignore */ }
}

function exitPreview() {
  previewMode = false;
  document.body.classList.remove('preview-mode', 'nav-open');
  stopApp();
  renderAuth({ onSignedIn: handleSignedIn });
}

export function updateNavBadges() {
  const set = (kind, count) => {
    document.querySelectorAll(`[data-badge="${kind}"]`).forEach((el) => {
      el.textContent = count > 99 ? '99+' : String(count);
      el.hidden = !count;
    });
  };
  set('notifs', state.unreadNotifs);
  set('msgs', state.unreadMsgs);
}

function updateActiveNav(key) {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    const active = Boolean(key) && el.dataset.nav === key;
    el.classList.toggle('active', active);
    if (active) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  });
}

/* ------------------------------------------------------------------ */
/* Auth + profile bootstrapping                                        */
/* ------------------------------------------------------------------ */
async function loadProfile(sb, user) {
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
      if (error) console.warn('[app] profile load attempt failed', error);
      if (data) return data;
    } catch (err) {
      console.warn('[app] profile load threw', err);
    }
    await sleep(300 * (attempt + 1));
  }
  return null;
}

function handleSignedIn(session) {
  if (!session || !session.user) return;
  recovery = false;
  if (previewMode) {
    previewMode = false;
    document.body.classList.remove('preview-mode', 'nav-open');
    stopApp();
  }
  if (started && startedFor === session.user.id) return;
  if (starting) return;
  startApp(session);
}

function handleSignedOut() {
  recovery = false;
  stopApp();
  renderAuth({ onSignedIn: handleSignedIn });
}

function bindAuthEvents(sb) {
  if (authBound) return;
  authBound = true;
  try {
    sb.auth.onAuthStateChange?.((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        recovery = true;
        showResetPassword();
        return;
      }
      if (event === 'SIGNED_OUT') {
        if (started || starting || recovery) handleSignedOut();
        return;
      }
      if (event === 'SIGNED_IN' || event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED') {
        if (session && session.user && !recovery) {
          if (event === 'TOKEN_REFRESHED') {
            state.session = session;
            return;
          }
          if (!started || startedFor !== session.user.id) handleSignedIn(session);
          else state.session = session;
        }
      }
    });
  } catch (err) {
    console.warn('[app] onAuthStateChange failed', err);
  }
}

async function startApp(session) {
  if (starting) return;
  starting = true;
  const sb = getSupabase();
  try {
    const user = session.user;
    const profile = await loadProfile(sb, user);
    if (!profile) {
      toast('Could not load your profile. Make sure supabase/schema.sql has been installed on your project.', 'error', 5200);
      starting = false;
      stopApp();
      renderAuth({ onSignedIn: handleSignedIn });
      return;
    }
    state.session = session;
    state.me = profile;
    try { syncPrefsFromAccount(profile); } catch { /* ignore */ }

    // First login: seed clearly-marked demo content, then check what's present.
    try {
      if (!profile.demo_seeded) {
        const { error } = await sb.rpc('demo_seed');
        if (!error) {
          profile.demo_seeded = true;
          state.me.demo_seeded = true;
          Promise.resolve(sb.from('profiles').update({ demo_seeded: true }).eq('id', profile.id)).catch(() => {});
        } else {
          console.warn('[app] demo_seed failed', error);
        }
      }
      const { data: demoRows } = await sb.from('profiles').select('id').eq('is_demo', true).limit(1);
      state.demoPresent = Array.isArray(demoRows) && demoRows.length > 0;
    } catch (err) {
      console.warn('[app] demo check failed', err);
    }

    startedFor = user.id;
    started = true;

    document.getElementById('auth-root').hidden = true;
    const shell = document.getElementById('shell');
    shell.hidden = false;
    renderShell();
    updateNavBadges();
    try { setAmbienceLive(true); } catch { /* ignore */ }
    try { setWeatherLive(true); } catch { /* ignore */ }
    try { setCharactersLive(true); } catch { /* ignore */ }
    try { setAvatarLive(true); } catch { /* ignore */ }
    try { setMicroLive(true); } catch { /* ignore */ }
    try { setCelebrateLive(true); } catch { /* ignore */ }

    // App-level bus listeners (cleaned up in stopApp).
    const beat = () => {
      if (!state.me) return;
      try {
        Promise.resolve(sb.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', state.me.id)).catch(() => {});
      } catch { /* ignore */ }
    };
    refreshBadgesSoon = debounce(() => refreshBadges(), 260);
    appUnsubs.push(
      on('notifications:changed', () => { updateNavBadges(); refreshBadgesSoon(); }),
      on('messages:changed', () => { updateNavBadges(); refreshBadgesSoon(); }),
      on('chat:read', () => { refreshBadgesSoon(); }),
      on('chat:closed', () => { refreshBadgesSoon(); }),
      on('typing:send', (payload) => {
        if (!channel || !payload) return;
        try {
          Promise.resolve(channel.send({ type: 'broadcast', event: 'typing', payload })).catch(() => {});
        } catch { /* ignore */ }
      }),
      on('umbrella:send', (payload) => {
        if (!channel || !payload) return;
        try {
          Promise.resolve(channel.send({ type: 'broadcast', event: 'umbrella', payload })).catch(() => {});
        } catch { /* ignore */ }
      }),
      on('rt:notifications', (p) => {
        if (!p || p.eventType !== 'INSERT' || !p.new) return;
        const n = p.new;
        if (n.user_id !== state.me?.id || n.actor_id === state.me.id) return;
        const body = n.body || 'New activity on Nean';
        try { triggerEnvelope(); } catch { /* ignore */ }
        if (!/^#\/notifications/.test(location.hash || '')) toast(body, 'demo', 3400);
        if (document.visibilityState === 'hidden') showLocalNotification('Nean 🦋', body, { tag: 'papillon-notif' });
      })
    );

    setupRealtime();
    try { initMessenger(); } catch (err) { console.warn('[messenger] init failed', err); }
    try { initSecrets(); } catch (err) { console.warn('[secrets] init failed', err); }
    try { initTogether(); } catch (err) { console.warn('[together] init failed', err); }
    // Early-bird butterfly: the server checks the profile timezone and the
    // 06:00–10:00 local window, then grants the unlock once ever.
    try {
      Promise.resolve(sb.rpc('claim_early_bird')).then(({ data, error }) => {
        if (error) { console.warn('[app] claim_early_bird unavailable', error); return; }
        if (data === true) announceUnlock('early_bird');
      }).catch(() => {});
    } catch { /* ignore */ }
    beat();
    heartbeatTimer = setInterval(beat, 60000);
    registerServiceWorker();
    hasPushSubscription().then((on2) => { state.pushActive = on2; }).catch(() => {});

    if (!location.hash || location.hash === '#/' || location.hash === '#') {
      try { history.replaceState(null, '', `${location.pathname}${location.search}#/home`); } catch { location.hash = '#/home'; }
    }
    await handleRoute();
  } catch (err) {
    console.error('[app] start failed', err);
    toast('Something went wrong while starting Nean. Please try again.', 'error', 4200);
    starting = false;
    stopApp();
    renderAuth({ onSignedIn: handleSignedIn });
    return;
  }
  starting = false;
}

function stopApp() {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  if (currentCleanup) {
    try { currentCleanup(); } catch (err) { console.warn('[app] cleanup failed', err); }
    currentCleanup = null;
  }
  appUnsubs.forEach((u) => { try { u(); } catch { /* ignore */ } });
  appUnsubs = [];
  try { stopMessenger(); } catch { /* ignore */ }
  try { stopSecrets(); } catch { /* ignore */ }
  try { stopTogether(); } catch { /* ignore */ }
  refreshBadgesSoon = () => {};
  try { closeAllLayers(); } catch { /* ignore */ }
  if (channel) {
    try { channel.unsubscribe?.(); } catch { /* ignore */ }
    try { getSupabase()?.removeChannel?.(channel); } catch { /* ignore */ }
    channel = null;
  }
  document.body.classList.remove('in-chat', 'nav-open');
  try { setAmbienceLive(false); } catch { /* ignore */ }
  try { setWeatherLive(false); } catch { /* ignore */ }
  try { setCharactersLive(false); } catch { /* ignore */ }
  try { setAvatarLive(false); } catch { /* ignore */ }
  try { setMicroLive(false); } catch { /* ignore */ }
  try { setCelebrateLive(false); } catch { /* ignore */ }
  const shell = document.getElementById('shell');
  if (shell) shell.hidden = true;
  document.getElementById('auth-root').hidden = false;
  state.session = null;
  state.me = null;
  state.online = new Set();
  state.unreadNotifs = 0;
  state.unreadMsgs = 0;
  state.demoPresent = false;
  state.pushActive = false;
  state.activeChatId = null;
  state.chatVisible = true;
  started = false;
  startedFor = null;
  routeSeq += 1;
  unlockAnnounced.clear();
}

async function refreshBadges() {
  if (!started || !state.me) return;
  const sb = getSupabase();
  try {
    const [nRes, uRes] = await Promise.all([
      sb.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id', state.me.id).eq('read', false),
      sb.rpc('get_unread_counts')
    ]);
    if (nRes && typeof nRes.count === 'number') state.unreadNotifs = nRes.count;
    if (uRes && !uRes.error && Array.isArray(uRes.data)) {
      state.unreadMsgs = uRes.data.reduce((sum, row) => sum + (Number(row.unread) || 0), 0);
    }
  } catch (err) {
    console.warn('[app] badge refresh failed', err);
  }
  updateNavBadges();
}

/* ------------------------------------------------------------------ */
/* Realtime: one channel for tables + typing broadcast + presence      */
/* ------------------------------------------------------------------ */
function syncPresence(ch) {
  let pres = {};
  try { pres = ch?.presenceState?.() || {}; } catch { pres = {}; }
  const ids = new Set();
  if (state.me) ids.add(state.me.id);
  for (const key of Object.keys(pres)) {
    const entries = pres[key] || [];
    for (const entry of entries) {
      if (entry && entry.user_id) ids.add(entry.user_id);
    }
  }
  state.online = ids;
  emit('presence:changed');
}

function handleDbChange(table, payload) {
  if (!payload) return;
  const eventType = payload.eventType || payload.type || 'UPDATE';
  if (table === 'notifications') {
    emit('rt:notifications', payload);
    refreshBadgesSoon();
    return;
  }
  if (table === 'messages') {
    emit('rt:messages', payload);
    refreshBadgesSoon();
    return;
  }
  if (table === 'collection_unlocks') {
    if (eventType === 'INSERT' && payload.new && payload.new.user_id === state.me?.id) {
      announceUnlock(payload.new.item_key, payload.new.item_kind === 'flower' ? 'flower' : 'butterfly');
    }
    emit('rt:collection_unlocks', payload);
    return;
  }
  if (table === 'capsule_contents') {
    emit('rt:capsule_contents', payload);
    return;
  }
  if (table === 'butterfly_notes') {
    emit('rt:butterfly_notes', payload);
    return;
  }
  if (table === 'conversation_members') {
    emit('rt:conversation_members', payload);
    if (eventType === 'UPDATE' && payload.new && payload.new.user_id === state.me?.id) refreshBadgesSoon();
    return;
  }
  emit(`rt:${table}`, payload);
}

function setupRealtime() {
  const sb = getSupabase();
  const me = state.me;
  if (!sb || !me) return;
  if (channel) {
    try { sb.removeChannel?.(channel); } catch { /* ignore */ }
    channel = null;
  }
  let ch;
  try {
    ch = sb.channel('papillon:realtime', { config: { presence: { key: me.id } } });
  } catch (err) {
    console.warn('[app] realtime unavailable', err);
    return;
  }
  if (!ch || typeof ch.on !== 'function') return;
  for (const table of REALTIME_TABLES) {
    ch.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => handleDbChange(table, payload));
  }
  ch.on('broadcast', { event: 'typing' }, (msg) => {
    if (msg && msg.payload) emit('rt:typing', msg.payload);
  });
  ch.on('broadcast', { event: 'umbrella' }, (msg) => {
    if (msg && msg.payload) emit('rt:umbrella', msg.payload);
  });
  ch.on('presence', { event: 'sync' }, () => syncPresence(ch));
  try {
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        try {
          const p = ch.track({ user_id: me.id, online_at: new Date().toISOString() });
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch { /* ignore */ }
        syncPresence(ch);
      }
    });
  } catch (err) {
    console.warn('[app] realtime subscribe failed', err);
  }
  channel = ch;
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */
async function handleRoute() {
  if (!started) return;
  if (previewMode) { renderPreviewPage(); return; }
  const seq = ++routeSeq;
  let raw = String(location.hash || '').replace(/^#\/?/, '');
  const slash = raw.indexOf('/');
  let route = (slash === -1 ? raw : raw.slice(0, slash)).toLowerCase() || 'home';
  const param = slash === -1 ? '' : decodeURIComponent(raw.slice(slash + 1));
  const sb = getSupabase();

  if (route === 'create') {
    const back = lastNonCreateHash || '#/home';
    try { history.replaceState(null, '', `${location.pathname}${location.search}${back}`); } catch { location.hash = back; }
    await handleRoute();
    if (started) openComposer();
    return;
  }
  lastNonCreateHash = location.hash || '#/home';

  if (hasOpenLayer()) closeAllLayers();
  if (currentCleanup) {
    try { currentCleanup(); } catch (err) { console.warn('[app] view cleanup failed', err); }
    currentCleanup = null;
  }
  document.body.classList.remove('in-chat');

  let navKey = '';
  let runner = null;
  switch (route) {
    case 'home':
      navKey = 'home';
      runner = (v) => renderFeed(v);
      break;
    case 'explore':
      navKey = 'explore';
      runner = (v) => renderExplore(v);
      break;
    case 'chats':
      navKey = 'chats';
      runner = (v) => renderChats(v);
      break;
    case 'chat':
      navKey = 'chats';
      if (!param) {
        try { history.replaceState(null, '', `${location.pathname}${location.search}#/chats`); } catch { location.hash = '#/chats'; }
        route = 'chats';
        runner = (v) => renderChats(v);
      } else {
        runner = (v) => renderChat(v, param);
      }
      break;
    case 'notifications':
      navKey = 'notifications';
      runner = (v) => renderNotifications(v);
      break;
    case 'profile':
      navKey = 'profile';
      runner = (v) => renderProfile(v, state.me.username);
      break;
    case 'u':
      navKey = param.toLowerCase() === String(state.me.username).toLowerCase() ? 'profile' : '';
      runner = (v) => renderProfile(v, param);
      break;
    case 'saved':
      navKey = 'saved';
      runner = (v) => renderSaved(v);
      break;
    case 'settings':
      navKey = 'settings';
      runner = (v) => renderSettings(v);
      break;
    case 'post':
      runner = (v) => renderPostView(v, param);
      break;
    default:
      try { history.replaceState(null, '', `${location.pathname}${location.search}#/home`); } catch { location.hash = '#/home'; }
      route = 'home';
      navKey = 'home';
      runner = (v) => renderFeed(v);
  }

  updateActiveNav(navKey);
  try { window.dispatchEvent(new CustomEvent('nean:route', { detail: { route, navKey } })); } catch { /* ignore */ }

  // Swap in a fresh view element so stale async renders can't touch the new route.
  const oldView = document.getElementById('view');
  const view = oldView.cloneNode(false);
  oldView.replaceWith(view);
  const nextKey = route === 'chat' ? 'chats' : route;
  pageTransition(lastRouteKey, nextKey, view);
  lastRouteKey = nextKey;
  try { flutterBurst(); } catch { /* ignore */ }

  try {
    window.scrollTo(0, 0);
  } catch { /* ignore */ }

  try {
    await runner(view);
    if (seq !== routeSeq) {
      if (typeof view._cleanup === 'function') { try { view._cleanup(); } catch { /* ignore */ } }
      return;
    }
    currentCleanup = typeof view._cleanup === 'function' ? view._cleanup : null;
    try { scrollReveal(view); } catch { /* ignore */ }
    try { view.focus({ preventScroll: true }); } catch { /* ignore */ }
  } catch (err) {
    console.error('[app] route failed', err);
    if (seq === routeSeq) {
      view.innerHTML = `<div class="empty"><div class="empty-ic">${icon('info', 34)}</div><h3>Something went wrong</h3><p>${esc(err?.message || 'Please try again.')}</p><div class="empty-action"><a class="btn btn-primary" href="#/home">Back to feed</a></div></div>`;
    }
  }
  if (seq === routeSeq) refreshBadgesSoon();
  void sb;
}

/* ------------------------------------------------------------------ */
/* Global listeners (bound once)                                       */
/* ------------------------------------------------------------------ */
function bindGlobalListeners() {
  const shell = document.getElementById('shell');
  shell?.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    const themeBtn = e.target.closest('[data-theme-toggle]');
    if (themeBtn) {
      e.preventDefault();
      toggleTheme();
      return;
    }
    const menuBtn = e.target.closest('[data-menu-toggle]');
    if (menuBtn) {
      e.preventDefault();
      document.body.classList.toggle('nav-open');
      return;
    }
    if (e.target.closest('[data-exit-preview]')) {
      e.preventDefault();
      exitPreview();
      return;
    }
    const createBtn = e.target.closest('[data-create]');
    if (createBtn) {
      e.preventDefault();
      if (previewMode) { toast('Design preview only — sign in to post.', 'demo', 2600); return; }
      if (!hasOpenLayer()) openComposer();
      return;
    }
    if (e.target.closest('.sidebar a, .sidebar button')) document.body.classList.remove('nav-open');
  });

  window.addEventListener('hashchange', () => { handleRoute(); });

  document.addEventListener('visibilitychange', () => {
    document.body.classList.toggle('tab-hidden', document.hidden);
    if (!started || !state.me) return;
    if (document.visibilityState === 'visible') {
      refreshBadgesSoon();
      const sb = getSupabase();
      try {
        Promise.resolve(sb.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', state.me.id)).catch(() => {});
      } catch { /* ignore */ }
    } else {
      state.chatVisible = false;
      const sb = getSupabase();
      try {
        Promise.resolve(sb.from('profiles').update({ last_seen_at: new Date().toISOString() }).eq('id', state.me.id)).catch(() => {});
      } catch { /* ignore */ }
    }
  });

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener?.('message', (event) => {
      const data = event.data;
      if (!data || data.type !== 'papillon:navigate' || !data.url) return;
      try {
        const u = new URL(data.url, location.href);
        if (u.origin === location.origin) {
          if (u.hash) location.hash = u.hash;
          else location.reload();
        }
      } catch {
        location.href = data.url;
      }
    });
  }
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */
async function boot() {
  initTheme();
  try { applyPrefs(); } catch { /* ignore */ }
  initButterflies();
  initCursorFx();
  try { initPageFx(); } catch { /* ignore */ }
  try { initAmbience(); } catch (err) { console.warn('[ambience] init failed', err); }
  try { initWeather(); } catch (err) { console.warn('[weather] init failed', err); }
  try { initCharacters(); } catch (err) { console.warn('[characters] init failed', err); }
  try { initAvatarFx(); } catch (err) { console.warn('[avatarfx] init failed', err); }
  try { initCelebrate(); } catch (err) { console.warn('[celebrate] init failed', err); }
  try { initMicroFx(); } catch (err) { console.warn('[microfx] init failed', err); }
  const sb = getSupabase();
  setAuthHandlers({ onSignedIn: handleSignedIn, onPreview: startPreview });
  if (!sb) {
    renderAuth({ onSignedIn: handleSignedIn });
    return;
  }
  bindAuthEvents(sb);
  renderSplash();
  try {
    const { data } = await sb.auth.getSession();
    const session = data?.session || null;
    if (session && session.user) {
      await startApp(session);
    } else {
      renderAuth({ onSignedIn: handleSignedIn });
    }
  } catch (err) {
    console.warn('[app] boot failed', err);
    renderAuth({ onSignedIn: handleSignedIn });
  }
}

bindGlobalListeners();
boot();

// Small debug surface for the console (and e2e tests).
if (typeof window !== 'undefined') {
  window.__papillon = {
    state, emit,
    fx: {
      event: triggerAmbientEvent,
      weather: {
        snapshot: weatherSnapshot,
        set: setWeatherNow,
        at: (when) => weatherAt(when)
      },
      spawnCharacter: spawnCharacterNow,
      idle: simulateIdle,
      wake: wakeCharacters,
      characters: characterSnapshot,
      clearCharacters: clearCharactersNow,
      advanceCharacters: advanceCharactersNow,
      visitor: triggerVisitor,
      visitorInfo: visitorSnapshot,
      micro: {
        triggerEnvelope,
        flipSaveButton,
        bounceFollowButton,
        maybeCelebrateProfile
      },
      secrets: {
        snapshot: secretSnapshot,
        list: SECRET_CODES,
        claim: claimGesture
      },
      mushroomRing: flashMushroomRing,
      spinClock: spinClockNow,
      clock: clockSnapshot,
      sfx: sfxSnapshot,
      fireflies: fireflySnapshot,
      pets: petSnapshot,
      scrapbook: scrapbookSnapshot,
      raining: isRainingNow,
      celebrate: {
        celebrateConfetti,
        spawnPostStar,
        peelSticker,
        returnStickersNow,
        clickFlower,
        hopMushroom,
        maybeCelebrateProfile,
        celebrateSnapshot,
        stickerSnapshot,
        mushroomSnapshot,
        flowerSnapshot
      }
    }
  };
}
