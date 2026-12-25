import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, demoBadge, emptyState, spinner, toast, showModal, showSheet } from './ui.js';
import { esc, fmtCount, fmtDateTime, richText, profileName, fmtDate, debounce, extFor, copyText, absoluteUrl, normalizeMime, fmtBytes } from './utils.js';
import { filterCss, postMediaSrc, LIMITS, publicUrl } from './media.js';
import { POST_SELECT, decoratePosts, openReportDialog, blockUser, capsuleDelayMs } from './posts.js';
import { openComposer } from './composer.js';
import { mountProfileStories } from './stories.js';
import { bounceFollowButton } from './microfx.js';
import { maybeCelebrateProfile } from './celebrate.js';
import { openCollectionBook } from './collection.js';
import { birthdaySelectsHtml, readBirthday } from './birthday.js';
import { openConnections } from './connections.js';
import { mountGarden } from './garden.js';
import { openNoteComposer } from './messenger.js';
import { mountWishes } from './wishes.js';
import { loadFireflyGlow } from './together.js';

const USERNAME_RE = /^[a-z0-9_.]{3,24}$/;

function followButtonHtml(relation) {
  if (relation?.status === 'accepted') {
    return `<button class="btn btn-outline btn-follow following" type="button" data-follow>${icon('check', 17)} Following</button>`;
  }
  if (relation?.status === 'pending') {
    return `<button class="btn btn-outline btn-follow requested" type="button" data-follow>${icon('clock', 17)} Requested</button>`;
  }
  return `<button class="btn btn-primary btn-follow" type="button" data-follow>${icon('plus', 17)} Follow</button>`;
}

function gridItemHtml(post) {
  if (post.is_sealed) {
    return `<button class="grid-item grid-capsule" type="button" data-open-post="${esc(post.id)}" data-post-id="${esc(post.id)}" aria-label="Open sealed capsule">
      <span class="grid-capsule-art">${icon('lock', 22)}</span>
      <span class="grid-capsule-label">Sealed<br><small>${esc(fmtDateTime(post.sealed_until))}</small></span>
      <span class="grid-flag">${post.is_demo ? demoBadge('Demo') : ''}</span>
    </button>`;
  }
  const media = post.media || [];
  const first = media[0];
  const src = first ? postMediaSrc(first) : '';
  let thumb = '';
  if (src) {
    thumb = first.kind === 'video'
      ? `<video src="${esc(src)}" muted playsinline preload="metadata" style="filter:${filterCss(first.filter)}"></video>`
      : `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" style="filter:${filterCss(first.filter)}" />`;
  }
  return `<button class="grid-item" type="button" data-open-post="${esc(post.id)}" data-post-id="${esc(post.id)}" aria-label="Open post">
    ${thumb}
    <span class="grid-flag">${post.is_demo ? demoBadge('Demo') : ''}${first && first.kind === 'video' ? `<span class="grid-kind">${icon('video', 11)}</span>` : ''}</span>
    ${media.length > 1 ? `<span class="grid-multi">${icon('image', 12)}</span>` : ''}
    <span class="grid-overlay">
      <span>${butterfly(13)} <b data-grid-likes>${fmtCount(post.likes_count)}</b></span>
      <span>${icon('chat', 13)} ${fmtCount(post.comments_count)}</span>
    </span>
  </button>`;
}

export async function renderProfile(view, username) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let target = null;
  let relation = null; // me → target
  let incoming = null; // target → me
  let posts = [];
  let postsLoaded = false;
  let busy = false;
  let loadSeq = 0;
  let capsuleTimer = 0;

  function scheduleCapsules() {
    clearTimeout(capsuleTimer);
    capsuleTimer = 0;
    const delays = posts.map((p) => capsuleDelayMs(p)).filter((ms) => ms != null);
    if (!delays.length) return;
    const wait = Math.min(Math.max(Math.min(...delays) + 120, 320), 2147483000);
    capsuleTimer = setTimeout(() => {
      capsuleTimer = 0;
      if (cleaned) return;
      refreshPosts();
    }, wait);
  }

  view.innerHTML = `<div class="loading-block">${spinner('Loading profile…')}</div>`;

  function canViewContent() {
    return !!target && (!target.is_private || target.id === me.id || relation?.status === 'accepted');
  }

  function relationPillHtml() {
    if (!target || target.id === me.id) return '';
    const iFollow = relation?.status === 'accepted';
    const theyFollow = incoming?.status === 'accepted';
    if (iFollow && theyFollow) return `<span class="rel-pill rel-mutual" data-relation-pill="mutual" title="You follow each other">Mutual</span>`;
    if (theyFollow) return `<span class="rel-pill rel-follows_you" data-relation-pill="follows_you" title="This account follows you">Follows you</span>`;
    if (relation?.status === 'pending') return `<span class="rel-pill rel-pending" data-relation-pill="pending" title="Your follow request is waiting">Requested</span>`;
    return '';
  }

  function headerHtml() {
    const isMe = target.id === me.id;
    const name = profileName(target);
    return `<div class="profile-card">
      <div class="profile-top">
        <div class="profile-avatar-ring"${isMe ? ' data-own-avatar' : ''}>${avatarHtml(target, 92)}</div>
        <div class="profile-id">
          <div class="profile-name">${esc(name)} ${target.is_demo ? demoBadge() : ''}</div>
          <div class="profile-handle">@${esc(target.username)}${relationPillHtml() ? ` ${relationPillHtml()}` : ''}</div>
          ${target.is_private ? `<div class="profile-meta">${icon('lock', 14)} Private account</div>` : ''}
        </div>
      </div>
      ${target.bio ? `<div class="profile-bio">${richText(target.bio)}</div>` : ''}
      <div class="profile-stats">
        <div class="profile-stat"><b>${fmtCount(postsLoaded ? posts.length : target.posts_count)}</b><span>Posts</span></div>
        <button class="profile-stat profile-stat-btn" type="button" data-open-connections="followers" aria-label="View followers of @${esc(target.username)}" title="See who follows @${esc(target.username)}"><b data-followers-count>${fmtCount(target.followers_count)}</b><span>Followers</span></button>
        <button class="profile-stat profile-stat-btn" type="button" data-open-connections="following" aria-label="View accounts @${esc(target.username)} follows" title="See who @${esc(target.username)} follows"><b data-following-count>${fmtCount(target.following_count)}</b><span>Following</span></button>
      </div>
      <div class="profile-actions">
        ${isMe
          ? `<button class="btn btn-outline" type="button" data-edit-profile>${icon('edit', 17)} Edit profile</button>
             <button class="btn btn-outline" type="button" data-open-collection>${butterfly(17)} Collection</button>
             <a class="btn btn-soft" href="#/settings">${icon('sliders', 17)} Settings</a>`
          : `${followButtonHtml(relation)}
             ${target.auth_user_id ? `<button class="btn btn-soft" type="button" data-message>${icon('send', 17)} Message</button>` : ''}
             <button class="icon-btn" type="button" data-profile-more aria-label="More options">${icon('more', 22)}</button>`}
      </div>
      <div class="profile-meta">
        ${icon('clock', 14)} Joined ${esc(fmtDate(target.created_at))}
        ${target.is_demo ? `<span>·</span><span>Demo profile — sample content</span>` : ''}
      </div>
    </div>`;
  }

  function contentHtml() {
    if (!canViewContent()) {
      return `<div class="card empty profile-locked">
        <div class="empty-ic">${icon('lock', 32)}</div>
        <h3>This account is private</h3>
        <p>Follow @${esc(target.username)} to see their photos and videos.${relation?.status === 'pending' ? ' Your request is waiting for approval.' : ''}</p>
        ${relation?.status === 'pending' ? '' : `<div class="empty-action"><button class="btn btn-primary" type="button" data-follow>${icon('plus', 17)} Follow</button></div>`}
      </div>`;
    }
    if (!postsLoaded) {
      return `<div class="post-grid">${'<div class="skeleton grid-item" style="border-radius:12px"></div>'.repeat(6)}</div>`;
    }
    if (!posts.length) {
      return emptyState(
        'camera',
        target.id === me.id ? 'Share your first moment' : 'No posts yet',
        target.id === me.id ? 'Photos and short videos you post will show up here.' : `When @${target.username} posts, you’ll see it here.`,
        target.id === me.id ? `<button class="btn btn-primary" type="button" data-share-first>${icon('plus', 17)} Share a moment</button>` : ''
      );
    }
    return `<div class="post-grid">${posts.map(gridItemHtml).join('')}</div>`;
  }

  let storiesCleanup = null;
  function mountStories() {
    if (storiesCleanup) { try { storiesCleanup(); } catch { /* ignore */ } storiesCleanup = null; }
    const host = view.querySelector('[data-profile-stories]');
    if (!host || !target) return;
    storiesCleanup = mountProfileStories(host, { owner: target, isMe: target.id === me.id, canView: canViewContent() });
  }

  let gardenCleanup = null;
  function mountGardenCard() {
    if (gardenCleanup) { try { gardenCleanup(); } catch { /* ignore */ } gardenCleanup = null; }
    const host = view.querySelector('[data-profile-garden]');
    if (!host || !target) return;
    if (!canViewContent()) { host.innerHTML = ''; return; }
    gardenCleanup = mountGarden(host, {
      owner: target,
      isMe: target.id === me.id,
      onChanged: () => { reloadSoon(); }
    });
  }

  /* Star-wish capsule (own profile only) + glowing firefly jars. */
  let wishesCleanup = null;
  let glowEntries = [];
  let glowSeq = 0;
  function mountWishesCard() {
    if (wishesCleanup) { try { wishesCleanup(); } catch { /* ignore */ } wishesCleanup = null; }
    const host = view.querySelector('[data-profile-wishes]');
    if (!host || !target) return;
    wishesCleanup = mountWishes(host, { isMe: target.id === me.id });
  }

  function paintGlow() {
    if (!target) return;
    const meta = view.querySelector('.profile-card .profile-meta');
    if (!meta) return;
    const old = meta.querySelector('[data-firefly-glow]');
    const hit = glowEntries.find((g) => target.id === me.id || g.id === target.id);
    if (!hit) { if (old) old.remove(); return; }
    const partnerName = hit.partner ? profileName(hit.partner) : 'a friend';
    const label = `Firefly jar glowing with ${partnerName}`;
    if (old) { old.textContent = label; return; }
    const span = document.createElement('span');
    span.className = 'firefly-glow-pill';
    span.dataset.fireflyGlow = '';
    span.title = 'You filled a firefly jar together (20 fireflies)';
    span.textContent = label;
    meta.appendChild(span);
  }

  async function refreshGlow() {
    if (!target) return;
    const mySeq = ++glowSeq;
    const forId = target.id;
    const entries = await loadFireflyGlow();
    if (cleaned || !target || target.id !== forId || mySeq !== glowSeq) return;
    glowEntries = entries;
    paintGlow();
  }

  function renderAll() {
    view.innerHTML = `<div data-profile-root>${headerHtml()}<div data-profile-stories></div><div data-profile-garden></div><div data-profile-wishes></div><div data-profile-content>${contentHtml()}</div></div>`;
    mountStories();
    mountGardenCard();
    mountWishesCard();
    refreshGlow();
  }

  function updateHeader() {
    const root = view.querySelector('[data-profile-root]');
    if (!root) return;
    root.querySelector('.profile-card').outerHTML = headerHtml();
    paintGlow();
  }

  function updateContent() {
    const c = view.querySelector('[data-profile-content]');
    if (c) c.innerHTML = contentHtml();
  }

  function bounceFollow() {
    const btn = view.querySelector('.btn-follow');
    if (btn) bounceFollowButton(btn);
  }

  function maybeCelebrate() {
    if (target && target.id === me.id && postsLoaded) maybeCelebrateProfile(state.me, posts.length);
  }

  async function loadPosts() {
    const seq = ++loadSeq;
    if (!canViewContent()) {
      posts = [];
      postsLoaded = false;
      return;
    }
    try {
      const { data, error } = await sb.from('posts').select(POST_SELECT).eq('author_id', target.id).order('created_at', { ascending: false }).limit(60);
      if (error) throw error;
      if (seq !== loadSeq) return;
      posts = await decoratePosts(data || []);
      postsLoaded = true;
      if (seq === loadSeq) {
        updateContent();
        scheduleCapsules();
      }
    } catch (err) {
      console.warn('[profile] posts failed', err);
      if (seq !== loadSeq) return;
      posts = [];
      postsLoaded = true;
    }
  }

  async function refreshPosts() {
    await loadPosts();
    updateContent();
    updateHeader();
    maybeCelebrate();
  }

  async function syncFollowState() {
    try {
      const [{ data: fresh }, { data: rel }, { data: inc }] = await Promise.all([
        sb.from('profiles').select('*').eq('id', target.id).maybeSingle(),
        sb.from('follows').select('status').eq('follower_id', me.id).eq('following_id', target.id).maybeSingle(),
        sb.from('follows').select('status').eq('follower_id', target.id).eq('following_id', me.id).maybeSingle()
      ]);
      if (!fresh) {
        // Blocked or deleted — leave the page.
        toast('That profile is no longer available.', 'info');
        location.hash = '#/home';
        return;
      }
      const prevAccepted = relation?.status === 'accepted';
      const prevStatus = relation?.status || null;
      const couldView = canViewContent();
      Object.assign(target, fresh);
      relation = rel || null;
      incoming = inc || null;
      updateHeader();
      if (canViewContent() !== couldView) mountStories();
      if (canViewContent() !== couldView || (relation?.status || null) !== prevStatus) mountGardenCard();
      if (canViewContent() && (!postsLoaded || (relation?.status === 'accepted' && !prevAccepted))) {
        await refreshPosts();
      } else if (!canViewContent()) {
        updateContent();
      }
    } catch (err) {
      console.warn('[profile] sync failed', err);
    }
  }

  async function toggleFollow() {
    if (busy || target.id === me.id) return;
    busy = true;
    const wasAccepted = relation?.status === 'accepted';
    const wasPending = relation?.status === 'pending';
    try {
      if (wasAccepted || wasPending) {
        const { error } = await sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', target.id);
        if (error) throw error;
        relation = null;
        if (wasAccepted) target.followers_count = Math.max(0, (Number(target.followers_count) || 0) - 1);
        updateHeader();
        bounceFollow();
        mountStories();
        mountGardenCard();
        if (wasAccepted && target.is_private) updateContent();
        toast(wasAccepted ? `Unfollowed @${target.username}` : 'Follow request cancelled', 'info', 1900);
      } else {
        const status = target.is_private ? 'pending' : 'accepted';
        const { error } = await sb.from('follows').insert({ follower_id: me.id, following_id: target.id, status });
        if (error && error.code !== '23505') throw error;
        relation = { status };
        if (status === 'accepted') {
          target.followers_count = (Number(target.followers_count) || 0) + 1;
          toast(`You’re now following @${target.username}`, 'success', 1900);
        } else {
          toast(`Follow request sent to @${target.username}`, 'success', 2200);
        }
        updateHeader();
        bounceFollow();
        mountStories();
        mountGardenCard();
        if (status === 'accepted' && !postsLoaded) await refreshPosts();
        else if (status === 'accepted' && target.is_private) updateContent();
      }
    } catch (err) {
      console.warn('[profile] follow failed', err);
      toast('Could not update follow. Please try again.', 'error');
    } finally {
      busy = false;
    }
  }

  async function startMessage() {
    try {
      const { data, error } = await sb.rpc('get_or_create_direct_conversation', { p_other: target.id });
      if (error) throw error;
      if (!data) throw new Error('Could not open the chat');
      location.hash = `#/chat/${data}`;
    } catch (err) {
      console.warn('[profile] message failed', err);
      toast(err?.message || 'Could not start that chat.', 'error');
    }
  }

  function openMoreMenu() {
    const canNote = !!target.auth_user_id && !target.is_demo && (relation?.status === 'accepted' || incoming?.status === 'accepted');
    showSheet(
      `<div class="sheet-handle"></div>
       <div class="sheet-list" style="padding-top:4px">
         ${canNote ? `<button class="sheet-action" type="button" data-pm="note">${butterfly(21)}<span>Send a butterfly note</span></button>` : ''}
         <button class="sheet-action" type="button" data-pm="copy">${icon('link', 21)}<span>Copy profile link</span></button>
         <button class="sheet-action" type="button" data-pm="report">${icon('flag', 21)}<span>Report @${esc(target.username)}</span></button>
         ${target.is_demo ? '' : `<button class="sheet-action danger" type="button" data-pm="block">${icon('block', 21)}<span>Block @${esc(target.username)}</span></button>`}
       </div>`,
      {
        onMount: ({ el, close }) => {
          el.addEventListener('click', async (e) => {
            const btn = e.target.closest('[data-pm]');
            if (!btn) return;
            const action = btn.dataset.pm;
            close();
            if (action === 'note') {
              openNoteComposer({ recipient: target });
            } else if (action === 'copy') {
              const ok = await copyText(absoluteUrl(`/u/${target.username}`));
              toast(ok ? 'Profile link copied' : 'Could not copy the link', ok ? 'success' : 'error');
            } else if (action === 'report') {
              openReportDialog('user', target.id, `@${target.username}`);
            } else if (action === 'block') {
              const done = await blockUser(target);
              if (done) {
                emit('feed:refresh');
                location.hash = '#/home';
              }
            }
          });
        }
      }
    );
  }

  const onClick = (e) => {
    if (e.target.closest('[data-follow]')) {
      toggleFollow();
      return;
    }
    if (e.target.closest('[data-message]')) {
      startMessage();
      return;
    }
    if (e.target.closest('[data-profile-more]')) {
      openMoreMenu();
      return;
    }
    if (e.target.closest('[data-share-first]')) {
      openComposer();
      return;
    }
    if (e.target.closest('[data-open-collection]')) {
      openCollectionBook();
      return;
    }
    const connBtn = e.target.closest('[data-open-connections]');
    if (connBtn) {
      if (!target) return;
      openConnections(target, {
        initialTab: connBtn.dataset.openConnections,
        onChange: () => { reloadSoon(); }
      });
      return;
    }
    if (e.target.closest('[data-edit-profile]')) {
      openEditProfile(() => {
        if (target.id === me.id) {
          target = { ...state.me };
          renderAll();
        }
      });
      return;
    }
    const gridBtn = e.target.closest('[data-open-post]');
    if (gridBtn) {
      location.hash = `#/post/${gridBtn.dataset.openPost}`;
    }
  };
  view.addEventListener('click', onClick);

  const reloadSoon = debounce(async () => {
    if (!target) return;
    if (target.id === me.id) {
      // Keep my own header in sync with profile edits.
      target = { ...state.me };
    }
    await syncFollowState();
    if (canViewContent()) await refreshPosts();
  }, 280);

  const profileUnsub = on('me:changed', () => {
    if (target && target.id === me.id) {
      target = { ...state.me };
      updateHeader();
      maybeCelebrate();
    }
  });

  unsubs.push(
    profileUnsub,
    on('rt:follows', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row || !target) return;
      if (row.following_id === target.id || row.follower_id === target.id) reloadSoon();
    }),
    on('rt:blocks', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row || !target) return;
      if (row.blocker_id === me.id || row.blocked_id === me.id || row.blocker_id === target.id || row.blocked_id === target.id) reloadSoon();
    }),
    on('rt:posts', (p) => {
      if (!target || !canViewContent()) return;
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (row && row.author_id === target.id) reloadSoon();
    }),
    on('rt:post_likes', (p) => {
      if (!target || !canViewContent()) return;
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (row && posts.some((x) => x.id === row.post_id)) reloadSoon();
    }),
    on('rt:firefly_jars', () => { refreshGlow(); }),
    on('demo:changed', () => reloadSoon())
  );

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(capsuleTimer);
    unsubs.forEach((u) => u());
    if (storiesCleanup) { try { storiesCleanup(); } catch { /* ignore */ } storiesCleanup = null; }
    if (gardenCleanup) { try { gardenCleanup(); } catch { /* ignore */ } gardenCleanup = null; }
    if (wishesCleanup) { try { wishesCleanup(); } catch { /* ignore */ } wishesCleanup = null; }
    view.removeEventListener('click', onClick);
  };
  view._cleanup = cleanup;

  // Initial load
  try {
    const { data, error } = await sb.from('profiles').select('*').eq('username', String(username || '').toLowerCase()).maybeSingle();
    if (error) throw error;
    if (!data) {
      view.innerHTML = emptyState('user', 'User not found', 'This account doesn’t exist or isn’t available to you.', `<a class="btn btn-primary" href="#/explore">${icon('compass', 18)} Explore people</a>`);
      return;
    }
    target = data;
    const [{ data: rel }, { data: inc }] = await Promise.all([
      sb.from('follows').select('status').eq('follower_id', me.id).eq('following_id', target.id).maybeSingle(),
      sb.from('follows').select('status').eq('follower_id', target.id).eq('following_id', me.id).maybeSingle()
    ]);
    relation = rel || null;
    incoming = inc || null;
    renderAll();
    if (canViewContent()) {
      await loadPosts();
      if (view.querySelector('[data-profile-root]')) {
        updateContent();
        updateHeader();
        maybeCelebrate();
      }
    }
  } catch (err) {
    console.warn('[profile] load failed', err);
    view.innerHTML = emptyState('wifiOff', 'Could not load this profile', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-profile>${icon('refresh', 18)} Try again</button>`);
    view.querySelector('[data-retry-profile]')?.addEventListener('click', () => {
      cleanup();
      renderProfile(view, username);
    });
  }
}

/* ------------------------------------------------------------------ */
/* Edit profile modal                                                  */
/* ------------------------------------------------------------------ */
export function openEditProfile(onSaved) {
  const sb = getSupabase();
  const me = state.me;
  let avatarFile = null;
  let previewUrl = avatarSrcOf(me);

  function avatarSrcOf(p) {
    if (!p?.avatar_url) return '';
    return p.avatar_url.startsWith('demo:') ? '' : p.avatar_url;
  }

  const previewHtml = () => {
    const p = { ...me, avatar_url: previewUrl || null };
    return avatarHtml(p, 84);
  };

  showModal(
    `<form class="dialog-body" data-edit-profile-form novalidate>
       <h3 class="dialog-title">Edit profile</h3>
       <div class="avatar-picker">
         <span data-avatar-preview>${previewHtml()}</span>
         <div class="avatar-picker-actions">
           <button class="btn btn-outline btn-sm" type="button" data-pick-avatar>${icon('camera', 16)} Change photo</button>
           <span class="field-hint">JPG, PNG, WebP or GIF · up to ${fmtBytes(LIMITS.avatar)}</span>
         </div>
         <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-avatar-input hidden />
       </div>
       <div class="field">
         <label class="field-label" for="ep-name">Display name</label>
         <input class="input" id="ep-name" type="text" maxlength="60" value="${esc(me.display_name || '')}" required />
       </div>
       <div class="field">
         <label class="field-label" for="ep-username">Username</label>
         <input class="input" id="ep-username" type="text" maxlength="24" autocapitalize="none" spellcheck="false" value="${esc(me.username || '')}" required />
         <p class="field-hint">3–24 characters: lowercase letters, numbers, dots or underscores.</p>
       </div>
       <div class="field">
         <label class="field-label" for="ep-bio">Bio</label>
         <textarea class="textarea" id="ep-bio" rows="3" maxlength="200" placeholder="Tell people a little about yourself">${esc(me.bio || '')}</textarea>
       </div>
       <div class="field">
         <label class="field-label">Birthday <span class="muted">(optional)</span></label>
         <div class="birthday-selects">${birthdaySelectsHtml('ep-bday', me.birthday_month || '', me.birthday_day || '')}</div>
         <p class="field-hint">Month and day only — used for local-time surprises and birthday unlocks. Never shown on your profile. Leave both empty to remove it.</p>
       </div>
       <div class="field-row" style="padding:10px 12px;border-radius:14px;background:var(--surface-2);margin-bottom:6px">
         <div>
           <div class="bold small">${icon('lock', 14)} Private account</div>
           <div class="field-hint">Only approved followers can see your posts and videos.</div>
         </div>
         <button class="switch" type="button" role="switch" aria-checked="${!!me.is_private}" aria-label="Private account" data-private-switch></button>
       </div>
       <div class="field-error" data-edit-error role="alert"></div>
       <div class="dialog-actions">
         <button class="btn btn-ghost" type="button" data-cancel>Cancel</button>
         <button class="btn btn-primary" type="submit" data-save>Save profile</button>
       </div>
     </form>`,
    {
      className: 'modal-lg',
      onClose: () => {
        if (avatarFile && previewUrl && previewUrl.startsWith('blob:')) URL.revokeObjectURL(previewUrl);
      },
      onMount: ({ el, close }) => {
        const errEl = el.querySelector('[data-edit-error]');
        const input = el.querySelector('[data-avatar-input]');
        const privSwitch = el.querySelector('[data-private-switch]');
        const setErr = (m) => {
          errEl.textContent = m || '';
        };
        el.querySelector('[data-cancel]').onclick = () => close();
        privSwitch.addEventListener('click', () => {
          const next = privSwitch.getAttribute('aria-checked') !== 'true';
          privSwitch.setAttribute('aria-checked', String(next));
        });
        el.querySelector('[data-pick-avatar]').onclick = () => input.click();
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          input.value = '';
          if (!file) return;
          setErr('');
          const mime = normalizeMime(file.type);
          if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) {
            setErr('Please choose a JPG, PNG, WebP or GIF image.');
            return;
          }
          if (file.size > LIMITS.avatar) {
            setErr(`That image is ${fmtBytes(file.size)} — profile photos need to be under ${fmtBytes(LIMITS.avatar)}.`);
            return;
          }
          avatarFile = file;
          previewUrl = URL.createObjectURL(file);
          el.querySelector('[data-avatar-preview]').innerHTML = previewHtml();
        });

        el.querySelector('[data-edit-profile-form]').addEventListener('submit', async (e) => {
          e.preventDefault();
          setErr('');
          const displayName = el.querySelector('#ep-name').value.trim();
          const username = el.querySelector('#ep-username').value.trim().toLowerCase();
          const bio = el.querySelector('#ep-bio').value.trim().slice(0, 200);
          const isPrivate = privSwitch.getAttribute('aria-checked') === 'true';
          const bday = readBirthday(el.querySelector('#ep-bday-month')?.value, el.querySelector('#ep-bday-day')?.value);
          if (!displayName) return setErr('Add a display name.');
          if (!USERNAME_RE.test(username)) return setErr('Usernames need 3–24 characters: lowercase letters, numbers, dots or underscores only.');
          if (bday.error) return setErr(bday.error);
          const saveBtn = el.querySelector('[data-save]');
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';
          try {
            let avatarUrl = me.avatar_url;
            if (avatarFile) {
              const path = `${me.id}/avatar-${Date.now()}.${extFor(avatarFile)}`;
              const { error: upErr } = await sb.storage.from('avatars').upload(path, avatarFile, {
                contentType: normalizeMime(avatarFile.type) || 'image/jpeg',
                upsert: true,
                cacheControl: '3600'
              });
              if (upErr) throw upErr;
              avatarUrl = publicUrl('avatars', path);
            }
            const patch = {
              username,
              display_name: displayName,
              bio,
              avatar_url: avatarUrl,
              is_private: isPrivate,
              birthday_month: bday.month,
              birthday_day: bday.day,
              birthday_asked: true,
              updated_at: new Date().toISOString()
            };
            const { data: updated, error } = await sb.from('profiles').update(patch).eq('id', me.id).select('*').maybeSingle();
            if (error) {
              if (error.code === '23505') throw new Error('That username is already taken — try another one.');
              if (error.code === '23514') throw new Error('Usernames need 3–24 characters: lowercase letters, numbers, dots or underscores only.');
              throw error;
            }
            const oldAvatar = me.avatar_url;
            Object.assign(state.me, patch, updated || {});
            emit('me:changed');
            close();
            toast('Profile updated', 'success');
            if (oldAvatar && oldAvatar !== avatarUrl && oldAvatar.includes(`/storage/v1/object/public/avatars/${me.id}/`)) {
              const oldPath = oldAvatar.split(`/object/public/avatars/`)[1];
              if (oldPath) sb.storage.from('avatars').remove([oldPath]).catch(() => {});
            }
            if (onSaved) onSaved();
          } catch (err2) {
            console.warn('[profile] save failed', err2);
            setErr(err2?.message || 'Could not save your profile. Please try again.');
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save profile';
          }
        });
      }
    }
  );
}
