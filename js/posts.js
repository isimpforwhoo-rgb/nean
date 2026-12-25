import { getSupabase } from './supabase.js';
import { state, on } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, demoBadge, toast, showSheet, showModal, confirmDialog, openLightbox, burstFromEl, emptyState, spinner } from './ui.js';
import { esc, uid, timeAgo, fmtCount, fmtDateTime, richText, profileName, profileHandle, absoluteUrl, copyText, debounce, clamp } from './utils.js';
import { FILTERS, filterCss, warmPostsMedia, postMediaSrc, removeFromBucket } from './media.js';
import { flipSaveButton } from './microfx.js';

export const POST_SELECT = '*, author:profiles!posts_author_fkey(id, username, display_name, avatar_url, is_demo), media:post_media(*)';

const postCache = new Map();
const likeBusy = new Set();

export function getCachedPost(id) {
  return postCache.get(id) || null;
}

export function cachePosts(posts) {
  for (const p of posts || []) {
    if (!p) continue;
    p.media = (p.media || []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    postCache.set(p.id, p);
  }
}

/* ------------------------------------------------------------------ */
/* Data helpers                                                        */
/* ------------------------------------------------------------------ */
/** True when a sealed post's open date has arrived. */
export function isCapsuleDue(post, now = Date.now()) {
  if (!post || !post.is_sealed || !post.sealed_until) return false;
  const t = new Date(post.sealed_until).getTime();
  return Number.isFinite(t) && t <= now;
}

/** Milliseconds until a sealed post opens (null when not sealed). */
export function capsuleDelayMs(post, now = Date.now()) {
  if (!post || !post.is_sealed || !post.sealed_until) return null;
  const t = new Date(post.sealed_until).getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, t - now);
}

async function openCapsuleNow(postId) {
  const sb = getSupabase();
  try {
    const { data, error } = await sb.rpc('open_capsule', { p_subject_kind: 'post', p_subject_id: postId });
    if (error) {
      console.warn('[posts] open_capsule failed', error);
      return false;
    }
    return data === true;
  } catch (err) {
    console.warn('[posts] open_capsule failed', err);
    return false;
  }
}

async function refreshUnsealedPost(post) {
  const sb = getSupabase();
  try {
    const { data, error } = await sb.from('posts').select(POST_SELECT).eq('id', post.id).maybeSingle();
    if (error || !data) {
      if (!error && data === null) Object.assign(post, { is_sealed: false, sealed_until: null });
      return;
    }
    const liked = post.liked;
    const saved = post.saved;
    Object.assign(post, data, { liked, saved });
    post.media = (post.media || []).slice().sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    postCache.set(post.id, post);
    await warmPostsMedia([post]);
    refreshPostCardDom(post);
  } catch (err) {
    console.warn('[posts] capsule refresh failed', err);
  }
}

export async function decoratePosts(posts) {
  if (!posts || !posts.length) return posts || [];
  const sb = getSupabase();
  const me = state.me?.id;
  // Sealed capsules whose open date has passed open automatically on load.
  try {
    const due = posts.filter((p) => isCapsuleDue(p));
    if (due.length) {
      const opened = await Promise.all(due.map((p) => openCapsuleNow(p.id)));
      await Promise.all(due.map(async (p, i) => {
        if (!opened[i]) return;
        const { data, error } = await sb.from('posts').select(POST_SELECT).eq('id', p.id).maybeSingle();
        if (!error && data) Object.assign(p, data);
      }));
    }
  } catch (err) {
    console.warn('[posts] capsule open on load failed', err);
  }
  const ids = posts.map((p) => p.id);
  cachePosts(posts);
  await warmPostsMedia(posts);
  if (!me) return posts;
  try {
    const [{ data: likes }, { data: saves }] = await Promise.all([
      sb.from('post_likes').select('post_id').eq('user_id', me).in('post_id', ids),
      sb.from('saved_posts').select('post_id').eq('user_id', me).in('post_id', ids)
    ]);
    const likedSet = new Set((likes || []).map((r) => r.post_id));
    const savedSet = new Set((saves || []).map((r) => r.post_id));
    for (const p of posts) {
      p.liked = likedSet.has(p.id);
      p.saved = savedSet.has(p.id);
    }
  } catch (err) {
    console.warn('[posts] decorate failed', err);
  }
  return posts;
}

export async function fetchPost(id) {
  const sb = getSupabase();
  const { data, error } = await sb.from('posts').select(POST_SELECT).eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  await decoratePosts([data]);
  return data;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */
function likesLabel(n, liked) {
  const count = Number(n) || 0;
  if (count <= 0) return 'Be the first to spread a 🦋';
  if (liked) return count === 1 ? 'You liked this' : `You and ${count - 1} other${count - 1 === 1 ? '' : 's'} liked this`;
  return `${count} ${count === 1 ? 'person likes' : 'people like'} this`;
}

function renderMediaHtml(post) {
  const media = post.media || [];
  if (!media.length) return '';
  const multi = media.length > 1;
  const slides = media.map((m, i) => {
    const src = postMediaSrc(m);
    const filter = filterCss(m.filter);
    let inner;
    if (!src) {
      inner = `<div class="media-unavailable" style="padding:48px 16px;color:#cbd5e1;font-size:.86rem;text-align:center">${m.kind === 'video' ? 'Video' : 'Photo'} unavailable</div>`;
    } else if (m.kind === 'video') {
      inner = `<video src="${esc(src)}" controls playsinline preload="metadata" style="filter:${filter}"></video>`;
    } else {
      inner = `<div class="filter-layer" style="filter:${filter}"><img class="media-open" src="${esc(src)}" alt="${esc((post.caption || 'Shared photo').slice(0, 120))}" loading="lazy" decoding="async" draggable="false" /></div>`;
    }
    const badges = [
      m.kind === 'video' ? `<span class="media-badge">${icon('video', 13)} Video</span>` : ''
    ].join('');
    return `<div class="media-slide ${multi ? '' : 'single'}" data-index="${i}">${inner}${badges}</div>`;
  }).join('');

  const controls = multi
    ? `<button class="media-nav prev" type="button" data-media-nav="-1" aria-label="Previous media">${icon('back', 18)}</button>
       <button class="media-nav next" type="button" data-media-nav="1" aria-label="Next media">${icon('forward', 18)}</button>
       <div class="media-dots" data-media-dots>${media.map((_, i) => `<span class="${i === 0 ? 'active' : ''}"></span>`).join('')}</div>
       <span class="media-badge" data-media-pos>1/${media.length}</span>`
    : '';
  return `<div class="post-media"><div class="media-track" data-media-track>${slides}</div>${controls}</div>`;
}

function renderCocoonHtml(post) {
  const mine = state.me && post.author_id === state.me.id;
  const when = fmtDateTime(post.sealed_until);
  return `<div class="post-cocoon" role="img" aria-label="Sealed time capsule, opens ${esc(when)}">
    <div class="cocoon-art" aria-hidden="true">
      <span class="cocoon-thread"></span>
      <span class="cocoon-bfly">${butterfly(40)}</span>
      <span class="cocoon-lock">${icon('lock', 14)}</span>
    </div>
    <div class="cocoon-copy">
      <strong>${mine ? 'Your sealed time capsule' : 'A sealed time capsule'}</strong>
      <span class="cocoon-when">Opens ${esc(when)}</span>
      <small>${mine ? 'Its caption and photos stay wrapped up until the open date, then appear automatically.' : 'Its photos and caption stay hidden until the open date.'}</small>
    </div>
  </div>`;
}

export function postCardHtml(post, opts = {}) {
  const author = post.author || null;
  const name = profileName(author);
  const media = post.media || [];
  const sealed = !!post.is_sealed;
  const golden = !!post.golden_hour && !sealed;
  const liked = !!post.liked;
  const saved = !!post.saved;
  const caption = String(post.caption || '');
  const longCaption = caption.length > 220;
  const likes = Number(post.likes_count) || 0;
  const comments = Number(post.comments_count) || 0;
  const head = author
    ? `<a class="post-head-link" href="#/u/${esc(author.username)}">
         ${avatarHtml(author, 40)}
         <span class="post-head-text">
           <span class="post-head-name">${esc(name)} ${author.is_demo ? demoBadge() : ''}</span>
           <span class="post-head-sub">${author.username ? '@' + esc(author.username) : ''}${author.username ? '<span class="dot-sep">·</span>' : ''}${esc(timeAgo(post.created_at))}</span>
         </span>
       </a>`
    : `<div class="post-head-link">${avatarHtml(null, 40)}<span class="post-head-text"><span class="post-head-name">Unavailable user</span></span></div>`;

  return `<article class="post-card ${sealed ? 'is-capsule' : ''}${golden ? ' is-golden' : ''}" data-post-id="${esc(post.id)}" data-liked="${liked}" data-saved="${saved}" data-golden="${golden}"${sealed ? ' data-sealed="true"' : ''}>
    ${golden ? `<span class="post-golden-frame" data-golden-frame aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>` : ''}
    <header class="post-head">
      ${head}
      <button class="icon-btn sm" type="button" data-act="more" aria-label="More options">${icon('more', 20)}</button>
    </header>
    ${sealed ? renderCocoonHtml(post) : renderMediaHtml(post)}
    <div class="post-actions">
      <button class="act-btn act-like ${liked ? 'liked' : ''}" type="button" data-act="like" aria-pressed="${liked}" aria-label="Like post">${butterfly(24)}<span data-like-count>${fmtCount(likes)}</span></button>
      <button class="act-btn" type="button" data-act="comment" aria-label="Open comments">${icon('chat', 24)}<span data-comment-count>${fmtCount(comments)}</span></button>
      <button class="act-btn" type="button" data-act="share" aria-label="Share post">${icon('share', 24)}</button>
      <span class="act-spacer"></span>
      <button class="act-btn act-save ${saved ? 'liked' : ''}" type="button" data-act="save" aria-pressed="${saved}" aria-label="Save post">${icon('bookmark', 24)}</button>
    </div>
    <div class="post-body">
      <div class="post-likes">${butterfly(15)}<span data-likes-label>${esc(likesLabel(likes, liked))}</span></div>
      ${caption ? `<div class="post-caption ${longCaption ? 'clamped' : ''}">
        ${author ? `<a class="caption-author" href="#/u/${esc(author.username)}">${esc(author.username)}</a>` : ''}
        <span class="caption-text">${richText(caption)}</span>
        ${longCaption ? `<button class="text-btn see-more" type="button" data-act="see-more">more</button>` : ''}
      </div>` : ''}
      ${comments > 0 ? `<button class="post-comments-link" type="button" data-act="comments-link">View ${comments === 1 ? '1 comment' : `all ${fmtCount(comments)} comments`}</button>` : ''}
      <div class="post-foot">
        <span class="post-time" title="${esc(new Date(post.created_at).toLocaleString())}">${esc(timeAgo(post.created_at))}${post.updated_at && new Date(post.updated_at).getTime() - new Date(post.created_at).getTime() > 5000 ? ' · edited' : ''}</span>
        ${golden ? `<span class="golden-hour-chip" data-golden-chip title="Posted within 45 minutes of your local sunset">${icon('sun', 12)} Golden hour</span>` : ''}
        ${post.is_demo ? demoBadge('Demo post') : ''}
      </div>
    </div>
  </article>`;
}

/** Re-render every card for a post currently in the DOM from the cache. */
export function refreshPostCardDom(post) {
  if (!post) return;
  document.querySelectorAll(`.post-card[data-post-id="${post.id}"]`).forEach((el) => {
    el.outerHTML = postCardHtml(post);
  });
}

/** Apply new state (liked/saved/counters/caption) to cache + every visible card. */
export function applyPostState(post, patch = {}) {
  Object.assign(post, patch);
  postCache.set(post.id, post);
  const likes = Number(post.likes_count) || 0;
  const comments = Number(post.comments_count) || 0;
  document.querySelectorAll(`[data-post-id="${post.id}"]`).forEach((card) => {
    card.dataset.liked = String(!!post.liked);
    card.dataset.saved = String(!!post.saved);
    const likeBtn = card.querySelector('.act-like');
    if (likeBtn) {
      likeBtn.classList.toggle('liked', !!post.liked);
      likeBtn.setAttribute('aria-pressed', String(!!post.liked));
      const c = likeBtn.querySelector('[data-like-count]');
      if (c) c.textContent = fmtCount(likes);
    }
    const label = card.querySelector('[data-likes-label]');
    if (label) label.textContent = likesLabel(likes, !!post.liked);
    const saveBtn = card.querySelector('.act-save');
    if (saveBtn) {
      saveBtn.classList.toggle('liked', !!post.saved);
      saveBtn.setAttribute('aria-pressed', String(!!post.saved));
    }
    const cc = card.querySelector('[data-comment-count]');
    if (cc) cc.textContent = fmtCount(comments);
    const link = card.querySelector('.post-comments-link');
    if (link) {
      if (comments > 0) {
        link.hidden = false;
        link.textContent = comments === 1 ? 'View 1 comment' : `View all ${fmtCount(comments)} comments`;
      } else {
        link.hidden = true;
      }
    }
    const gridCount = card.querySelector('[data-grid-likes]');
    if (gridCount) gridCount.textContent = fmtCount(likes);
  });
}

export function applyRealtimePostRow(row) {
  const post = postCache.get(row.id);
  if (!post) return;
  // Sealed capsule opened → refetch the revealed caption + media.
  if (post.is_sealed && row.is_sealed === false) {
    refreshUnsealedPost(post);
    return;
  }
  const patch = {};
  for (const k of ['likes_count', 'comments_count', 'caption', 'updated_at', 'created_at']) {
    if (row[k] !== undefined) patch[k] = row[k];
  }
  applyPostState(post, patch);
}

export function removePostEverywhere(postId) {
  postCache.delete(postId);
  document.querySelectorAll(`[data-post-id="${postId}"]`).forEach((el) => el.remove());
}

/* ------------------------------------------------------------------ */
/* Likes / saves                                                       */
/* ------------------------------------------------------------------ */
export async function toggleLike(postId) {
  const post = postCache.get(postId);
  if (!post || likeBusy.has(postId)) return;
  likeBusy.add(postId);
  const sb = getSupabase();
  const me = state.me.id;
  const wasLiked = !!post.liked;
  const nextLiked = !wasLiked;
  applyPostState(post, { liked: nextLiked, likes_count: Math.max(0, (Number(post.likes_count) || 0) + (nextLiked ? 1 : -1)) });
  try {
    if (wasLiked) {
      const { error } = await sb.from('post_likes').delete().eq('post_id', postId).eq('user_id', me);
      if (error) throw error;
    } else {
      const { error } = await sb.from('post_likes').insert({ post_id: postId, user_id: me });
      if (error && error.code !== '23505') throw error;
    }
  } catch (err) {
    console.warn('[posts] like failed', err);
    applyPostState(post, { liked: wasLiked, likes_count: Math.max(0, (Number(post.likes_count) || 0) + (wasLiked ? 1 : -1)) });
    toast('Could not update your like. Check your connection and try again.', 'error');
  } finally {
    likeBusy.delete(postId);
  }
}

export async function toggleSave(postId, btn) {
  const post = postCache.get(postId);
  if (!post) return;
  const sb = getSupabase();
  const me = state.me.id;
  const wasSaved = !!post.saved;
  applyPostState(post, { saved: !wasSaved });
  const saveBtn = btn || document.querySelector(`.post-card[data-post-id="${CSS.escape(postId)}"] .act-save`);
  flipSaveButton(saveBtn);
  try {
    if (wasSaved) {
      const { error } = await sb.from('saved_posts').delete().eq('post_id', postId).eq('user_id', me);
      if (error) throw error;
      toast('Removed from saved', 'info', 1800);
    } else {
      const { error } = await sb.from('saved_posts').insert({ post_id: postId, user_id: me });
      if (error && error.code !== '23505') throw error;
      if (btn) burstFromEl(btn, { count: 6 });
      toast('Saved to your collection', 'success', 1800);
    }
  } catch (err) {
    console.warn('[posts] save failed', err);
    applyPostState(post, { saved: wasSaved });
    toast('Could not save that post. Try again.', 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Delete / edit                                                       */
/* ------------------------------------------------------------------ */
export async function deletePost(postId, ctx = {}) {
  const post = postCache.get(postId);
  if (!post) return;
  const ok = await confirmDialog({
    title: 'Delete this post?',
    message: 'The photo or video, its likes and comments will be removed for everyone. This can’t be undone.',
    confirmText: 'Delete',
    danger: true
  });
  if (!ok) return;
  try {
    const sb = getSupabase();
    const { error } = await sb.from('posts').delete().eq('id', postId).eq('author_id', state.me.id);
    if (error) throw error;
    removeFromBucket('posts', (post.media || []).map((m) => m.storage_path).filter(Boolean));
    removePostEverywhere(postId);
    toast('Post deleted', 'success');
    if (ctx.onPostDeleted) ctx.onPostDeleted(postId);
    else if (ctx.onPostChanged) ctx.onPostChanged(postId);
  } catch (err) {
    console.warn('[posts] delete failed', err);
    toast('Could not delete the post. Please try again.', 'error');
  }
}

export function openEditPost(postId, ctx = {}) {
  const post = postCache.get(postId);
  if (!post) return;
  const media = post.media || [];
  const mediaRows = media.map((m) => {
    const src = postMediaSrc(m);
    return `<div class="edit-media-row" data-media-id="${esc(m.id)}">
      <div class="edit-thumb">${src ? (m.kind === 'video' ? `<video src="${esc(src)}" muted playsinline preload="metadata"></video>` : `<img src="${esc(src)}" alt="" style="filter:${filterCss(m.filter)}" />`) : ''}</div>
      <div class="grow">
        <div class="bold small">${m.kind === 'video' ? 'Video' : 'Photo'} ${media.length > 1 ? '' : ''}</div>
        <select data-edit-filter aria-label="Filter">${FILTERS.map((f) => `<option value="${f.id}" ${f.id === m.filter ? 'selected' : ''}>${esc(f.name)} filter</option>`).join('')}</select>
      </div>
    </div>`;
  }).join('');

  showModal(
    `<form class="dialog-body" data-edit-form novalidate>
      <h3 class="dialog-title">Edit post</h3>
      <div class="field">
        <label class="field-label" for="edit-caption">Caption</label>
        <textarea class="textarea" id="edit-caption" data-edit-caption maxlength="2200" rows="4" placeholder="Write a caption…">${esc(post.caption || '')}</textarea>
      </div>
      ${mediaRows ? `<div class="composer-section-label" style="margin-top:6px">Filters</div>${mediaRows}` : ''}
      <div class="dialog-actions">
        <button class="btn btn-ghost" type="button" data-cancel>Cancel</button>
        <button class="btn btn-primary" type="submit" data-save>Save changes</button>
      </div>
    </form>`,
    {
      className: 'modal-lg',
      onMount: ({ el, close }) => {
        el.querySelector('[data-cancel]').onclick = () => close();
        el.querySelector('[data-edit-form]').addEventListener('submit', async (e) => {
          e.preventDefault();
          const sb = getSupabase();
          const caption = el.querySelector('[data-edit-caption]').value.trim().slice(0, 2200);
          const saveBtn = el.querySelector('[data-save]');
          saveBtn.disabled = true;
          saveBtn.textContent = 'Saving…';
          try {
            const now = new Date().toISOString();
            const { error } = await sb.from('posts').update({ caption, updated_at: now }).eq('id', postId).eq('author_id', state.me.id);
            if (error) throw error;
            for (const row of el.querySelectorAll('.edit-media-row')) {
              const m = media.find((x) => x.id === row.dataset.mediaId);
              const filter = row.querySelector('[data-edit-filter]').value;
              if (m && filter !== m.filter) {
                const { error: e2 } = await sb.from('post_media').update({ filter }).eq('id', m.id);
                if (e2) throw e2;
                m.filter = filter;
              }
            }
            applyPostState(post, { caption, updated_at: now });
            refreshPostCardDom(post);
            close();
            toast('Post updated', 'success');
            if (ctx.onPostChanged) ctx.onPostChanged(postId);
          } catch (err) {
            console.warn('[posts] edit failed', err);
            toast('Could not save your changes. Try again.', 'error');
            saveBtn.disabled = false;
            saveBtn.textContent = 'Save changes';
          }
        });
      }
    }
  );
}

/* ------------------------------------------------------------------ */
/* Report + block                                                      */
/* ------------------------------------------------------------------ */
const REPORT_REASONS = [
  'Spam or misleading',
  'Harassment or bullying',
  'Nudity or sexual content',
  'Hate speech',
  'Violence or dangerous content',
  'Scam or fraud',
  'Something else'
];

export function openReportDialog(targetType, targetId, label = '') {
  showModal(
    `<form class="dialog-body" data-report-form novalidate>
      <h3 class="dialog-title">Report ${esc(label || targetType)}</h3>
      <p class="dialog-text">Tell us what’s wrong. Reports are private — the other person won’t know who sent it.</p>
      <div class="report-reasons" role="radiogroup" aria-label="Reason">
        ${REPORT_REASONS.map((r, i) => `<label class="report-reason"><input type="radio" name="reason" value="${esc(r)}" ${i === 0 ? 'checked' : ''} /><span>${esc(r)}</span></label>`).join('')}
      </div>
      <div class="field" style="margin-top:12px">
        <label class="field-label" for="report-details">More details <span class="muted">(optional)</span></label>
        <textarea class="textarea" id="report-details" data-report-details rows="3" maxlength="1000" placeholder="Anything else we should know?"></textarea>
      </div>
      <div class="dialog-actions">
        <button class="btn btn-ghost" type="button" data-cancel>Cancel</button>
        <button class="btn btn-primary" type="submit">Submit report</button>
      </div>
    </form>`,
    {
      onMount: ({ el, close }) => {
        el.querySelector('[data-cancel]').onclick = () => close();
        el.querySelector('[data-report-form]').addEventListener('submit', async (e) => {
          e.preventDefault();
          const reason = el.querySelector('input[name="reason"]:checked')?.value || REPORT_REASONS[0];
          const details = el.querySelector('[data-report-details]').value.trim().slice(0, 1000);
          try {
            const { error } = await getSupabase().from('reports').insert({
              reporter_id: state.me.id,
              target_type: targetType,
              target_id: targetId,
              reason,
              details
            });
            if (error) throw error;
            close();
            toast('Thanks — our team will review this report.', 'success');
          } catch (err) {
            console.warn('[posts] report failed', err);
            toast('Could not send the report. Please try again.', 'error');
          }
        });
      }
    }
  );
}

export async function blockUser(profile) {
  if (!profile || profile.id === state.me.id) return false;
  const ok = await confirmDialog({
    title: `Block @${profile.username}?`,
    message: 'They won’t be able to find your profile, see your posts or message you — and you won’t see them either. You can unblock them later in Settings.',
    confirmText: 'Block',
    danger: true
  });
  if (!ok) return false;
  try {
    const { error } = await getSupabase().from('blocks').insert({ blocker_id: state.me.id, blocked_id: profile.id });
    if (error && error.code !== '23505') throw error;
    toast(`@${profile.username} has been blocked`, 'success');
    return true;
  } catch (err) {
    console.warn('[posts] block failed', err);
    toast('Could not block that account. Please try again.', 'error');
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Share sheet (send post to chats)                                    */
/* ------------------------------------------------------------------ */
export async function openShareSheet(postId) {
  const sb = getSupabase();
  const me = state.me;
  let conversations = [];
  try {
    const { data, error } = await sb
      .from('conversations')
      .select('*, members:conversation_members(user_id, role, joined_at, profile:profiles!conversation_members_user_fkey(id, username, display_name, avatar_url, is_demo))')
      .order('updated_at', { ascending: false })
      .limit(60);
    if (error) throw error;
    conversations = data || [];
  } catch (err) {
    console.warn('[posts] share list failed', err);
  }

  const { conversationDisplay, conversationAvatarHtml } = await import('./ui.js');
  const rows = conversations.map((conv) => {
    const d = conversationDisplay(conv, me.id);
    return `<button class="user-row clickable" type="button" data-share-conv="${esc(conv.id)}" style="width:100%;border:0;background:none;text-align:left">
      ${conversationAvatarHtml(conv, me.id, 44)}
      <span class="user-row-text"><span class="user-row-name">${esc(d.title)} ${conv.is_demo ? demoBadge() : ''}</span><span class="user-row-sub">${d.isGroup ? d.handle : esc(d.handle || 'Direct message')}</span></span>
      <span class="btn btn-soft btn-sm">Send</span>
    </button>`;
  }).join('');

  showSheet(
    `<div class="sheet-head"><span class="sheet-title">Share to a chat</span><button class="icon-btn sm" type="button" data-close>${icon('x', 20)}</button></div>
     <p class="share-note">Pick a conversation and the post appears there instantly.</p>
     <div class="sheet-scroll" style="max-height:46dvh">
       ${rows || `<div style="padding:6px 8px 14px">${emptyState('chat', 'No chats yet', 'Start a conversation first, then share posts into it.', `<button class="btn btn-primary btn-sm" type="button" data-new-chat>${icon('plus', 16)} New chat</button>`)}</div>`}
     </div>
     <div class="sheet-list" style="padding-top:6px">
       <button class="sheet-action" type="button" data-copy-link>${icon('link', 21)}<span>Copy link to post</span></button>
     </div>`,
    {
      onMount: ({ el, close }) => {
        el.querySelector('[data-close]').onclick = () => close();
        el.querySelector('[data-copy-link]').onclick = async () => {
          const ok = await copyText(absoluteUrl(`/post/${postId}`));
          toast(ok ? 'Link copied' : 'Could not copy the link', ok ? 'success' : 'error');
          close();
        };
        el.querySelector('[data-new-chat]')?.addEventListener('click', async () => {
          close();
          const mod = await import('./chats.js');
          mod.openNewChatSheet({ onCreated: (convId) => sendPostToConversation(convId, postId, closeNoop) });
        });
        el.addEventListener('click', async (e) => {
          const row = e.target.closest('[data-share-conv]');
          if (!row) return;
          const convId = row.dataset.shareConv;
          const conv = conversations.find((c) => c.id === convId);
          row.disabled = true;
          try {
            await sendPostToConversation(convId, postId);
            const d = conversationDisplay(conv, me.id);
            close();
            toast(`Shared to ${d.title}`, 'success');
          } catch (err) {
            console.warn('[posts] share failed', err);
            row.disabled = false;
            toast('Could not share that post. Please try again.', 'error');
          }
        });
      }
    }
  );
  function closeNoop() {}
}

export async function sendPostToConversation(convId, postId) {
  const { error } = await getSupabase().from('messages').insert({
    id: uid(),
    conversation_id: convId,
    sender_id: state.me.id,
    kind: 'post',
    body: '',
    shared_post_id: postId
  });
  if (error) throw error;
}

/* ------------------------------------------------------------------ */
/* Post "more" menu                                                    */
/* ------------------------------------------------------------------ */
export function openPostMenu(postId, ctx = {}) {
  const post = postCache.get(postId);
  if (!post) return;
  const mine = post.author_id === state.me.id;
  const author = post.author;
  showSheet(
    `<div class="sheet-handle"></div>
     <div class="sheet-list" style="padding-top:4px">
       ${mine
         ? `<button class="sheet-action" type="button" data-menu="edit">${icon('edit', 21)}<span>Edit caption &amp; filters</span></button>
            <button class="sheet-action danger" type="button" data-menu="delete">${icon('trash', 21)}<span>Delete post</span></button>`
         : `<button class="sheet-action" type="button" data-menu="report">${icon('flag', 21)}<span>Report post</span></button>
            ${author && !author.is_demo ? `<button class="sheet-action danger" type="button" data-menu="block">${icon('block', 21)}<span>Block @${esc(author.username)}</span></button>` : ''}`}
       <button class="sheet-action" type="button" data-menu="share">${icon('share', 21)}<span>Share to a chat</span></button>
       <button class="sheet-action" type="button" data-menu="copy">${icon('link', 21)}<span>Copy link to post</span></button>
     </div>`,
    {
      onMount: ({ el, close }) => {
        el.addEventListener('click', async (e) => {
          const btn = e.target.closest('[data-menu]');
          if (!btn) return;
          const action = btn.dataset.menu;
          close();
          if (action === 'edit') openEditPost(postId, ctx);
          else if (action === 'delete') deletePost(postId, ctx);
          else if (action === 'report') openReportDialog('post', postId, 'post');
          else if (action === 'block' && author) {
            const done = await blockUser(author);
            if (done && ctx.onPostChanged) ctx.onPostChanged(postId);
          } else if (action === 'share') openShareSheet(postId);
          else if (action === 'copy') {
            const ok = await copyText(absoluteUrl(`/post/${postId}`));
            toast(ok ? 'Link copied' : 'Could not copy the link', ok ? 'success' : 'error');
          }
        });
      }
    }
  );
}

/* ------------------------------------------------------------------ */
/* Comments                                                            */
/* ------------------------------------------------------------------ */
export function openComments(postId, ctx = {}) {
  const sb = getSupabase();
  const me = state.me;
  const post = postCache.get(postId);
  let comments = [];
  let myLikes = new Set();
  let replyTo = null;
  let expanded = new Set();
  let closed = false;
  const unsubs = [];

  const sheet = showSheet(
    `<div class="comments-sheet">
       <div class="comments-head">
         <span class="comments-title" data-comments-title>Comments</span>
         <button class="icon-btn sm" type="button" data-close aria-label="Close comments">${icon('x', 20)}</button>
       </div>
       <div class="comments-scroll" data-comments-scroll><div class="loading-block">${spinner('Loading comments…')}</div></div>
       <div class="comments-foot">
         <div class="replying-bar" data-replying hidden></div>
         <form class="comment-form" data-comment-form novalidate>
           ${avatarHtml(me, 36)}
           <textarea class="textarea" data-comment-input rows="1" maxlength="1000" placeholder="Add a comment…" aria-label="Add a comment" enterkeyhint="send"></textarea>
           <button class="send-btn" type="submit" data-send disabled aria-label="Post comment">${icon('send', 18)}</button>
         </form>
       </div>
     </div>`,
    {
      className: 'sheet-comments',
      onClose: () => {
        closed = true;
        unsubs.forEach((u) => u());
      },
      onMount: ({ el, close }) => {
        el.querySelector('[data-close]').onclick = () => close();
        const scrollEl = el.querySelector('[data-comments-scroll]');
        const input = el.querySelector('[data-comment-input]');
        const sendBtn = el.querySelector('[data-send]');
        const replyBar = el.querySelector('[data-replying]');

        const refreshSend = () => {
          sendBtn.disabled = !input.value.trim();
          input.style.height = 'auto';
          input.style.height = Math.min(120, Math.max(42, input.scrollHeight)) + 'px';
        };
        input.addEventListener('input', refreshSend);
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            if (input.value.trim()) el.querySelector('[data-comment-form]').requestSubmit();
          }
        });

        const setReply = (comment) => {
          replyTo = comment;
          if (!comment) {
            replyBar.hidden = true;
            replyBar.innerHTML = '';
            input.placeholder = 'Add a comment…';
            return;
          }
          const author = comment.author;
          replyBar.hidden = false;
          replyBar.innerHTML = `<span class="grow">Replying to <b>${esc(author ? '@' + author.username : 'Unavailable user')}</b> · ${esc(String(comment.body || '').slice(0, 80))}</span><button class="icon-btn sm" type="button" data-cancel-reply aria-label="Cancel reply">${icon('x', 16)}</button>`;
          replyBar.querySelector('[data-cancel-reply]').onclick = () => setReply(null);
          input.placeholder = `Reply to ${author ? '@' + author.username : 'comment'}…`;
          input.focus();
        };

        const updateTitle = () => {
          const total = comments.length;
          el.querySelector('[data-comments-title]').textContent = total ? `Comments (${total})` : 'Comments';
        };

        const commentHtml = (c, isReply = false) => {
          const author = c.author;
          const liked = myLikes.has(c.id);
          const mineC = c.author_id === me.id;
          const replyCount = comments.filter((x) => x.parent_id === c.id).length;
          return `<div class="comment-item" data-comment-id="${esc(c.id)}">
            ${author ? `<a href="#/u/${esc(author.username)}" data-close-on-nav>${avatarHtml(author, isReply ? 28 : 36)}</a>` : avatarHtml(null, isReply ? 28 : 36)}
            <div class="comment-main">
              <div class="comment-bubble">
                ${author ? `<a class="comment-author" href="#/u/${esc(author.username)}" data-close-on-nav>${esc(author.username)}</a>` : `<span class="comment-author">Unavailable user</span>`}${author && author.is_demo ? demoBadge() : ''}
                <span class="comment-text">${richText(c.body)}</span>
              </div>
              <div class="comment-meta">
                <span>${esc(timeAgo(c.created_at))}</span>
                <button class="comment-like ${liked ? 'liked' : ''}" type="button" data-c-like="${esc(c.id)}" aria-pressed="${liked}" aria-label="Like comment">${butterfly(13)}<span>${(Number(c.likes_count) || 0) > 0 ? fmtCount(c.likes_count) : 'Like'}</span></button>
                ${isReply ? '' : `<button type="button" data-c-reply="${esc(c.id)}">Reply</button>`}
                ${mineC ? `<button type="button" class="comment-del" data-c-delete="${esc(c.id)}">Delete</button>` : ''}
              </div>
              ${isReply ? '' : renderReplies(c, replyCount)}
            </div>
          </div>`;
        };

        const renderReplies = (parent, count) => {
          if (!count) return '';
          const replies = comments.filter((x) => x.parent_id === parent.id);
          const open = expanded.has(parent.id) || replies.length <= 2;
          const shown = open ? replies : replies.slice(0, 2);
          const hiddenCount = replies.length - shown.length;
          return `<div class="comment-replies" data-replies-for="${esc(parent.id)}">
            ${shown.map((r) => commentHtml(r, true)).join('')}
            ${hiddenCount > 0 ? `<button class="comment-replies-toggle" type="button" data-c-expand="${esc(parent.id)}">View ${hiddenCount} more ${hiddenCount === 1 ? 'reply' : 'replies'}</button>` : ''}
            ${open && replies.length > 2 ? `<button class="comment-replies-toggle" type="button" data-c-collapse="${esc(parent.id)}">Hide replies</button>` : ''}
          </div>`;
        };

        const render = () => {
          if (closed) return;
          updateTitle();
          if (!comments.length) {
            scrollEl.innerHTML = `<div class="comments-empty">${butterfly(34)}<div style="margin-top:8px">No comments yet — start the conversation.</div></div>`;
            return;
          }
          const tops = comments.filter((c) => !c.parent_id).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
          const orphans = comments.filter((c) => c.parent_id && !comments.some((p) => p.id === c.parent_id));
          scrollEl.innerHTML = [...tops, ...orphans].map((c) => commentHtml(c)).join('');
        };

        const reload = async () => {
          try {
            const { data: rows, error } = await sb
              .from('comments')
              .select('*, author:profiles!comments_author_fkey(id, username, display_name, avatar_url, is_demo)')
              .eq('post_id', postId)
              .order('created_at', { ascending: true });
            if (error) throw error;
            comments = rows || [];
            const ids = comments.map((c) => c.id);
            myLikes = new Set();
            if (ids.length) {
              const { data: likes } = await sb.from('comment_likes').select('comment_id').eq('user_id', me.id).in('comment_id', ids);
              myLikes = new Set((likes || []).map((r) => r.comment_id));
            }
            render();
            if (post && Number(post.comments_count) !== comments.length) {
              applyPostState(post, { comments_count: comments.length });
            }
          } catch (err) {
            console.warn('[comments] load failed', err);
            if (!closed) scrollEl.innerHTML = `<div class="comments-empty">Could not load comments. ${`<button class="text-btn" type="button" data-retry>Try again</button>`}</div>`;
          }
        };
        const reloadSoon = debounce(reload, 220);

        scrollEl.addEventListener('click', async (e) => {
          const retry = e.target.closest('[data-retry]');
          if (retry) return reload();
          const likeBtn = e.target.closest('[data-c-like]');
          if (likeBtn) {
            const cid = likeBtn.dataset.cLike;
            const c = comments.find((x) => x.id === cid);
            if (!c) return;
            const liked = myLikes.has(cid);
            if (liked) {
              myLikes.delete(cid);
              c.likes_count = Math.max(0, (Number(c.likes_count) || 0) - 1);
              try {
                const { error } = await sb.from('comment_likes').delete().eq('comment_id', cid).eq('user_id', me.id);
                if (error) throw error;
              } catch (err) {
                myLikes.add(cid);
                c.likes_count += 1;
                toast('Could not update that like.', 'error');
              }
            } else {
              myLikes.add(cid);
              c.likes_count = (Number(c.likes_count) || 0) + 1;
              burstFromEl(likeBtn, { count: 5 });
              try {
                const { error } = await sb.from('comment_likes').insert({ comment_id: cid, user_id: me.id });
                if (error && error.code !== '23505') throw error;
              } catch (err) {
                myLikes.delete(cid);
                c.likes_count = Math.max(0, c.likes_count - 1);
                toast('Could not update that like.', 'error');
              }
            }
            render();
            return;
          }
          const replyBtn = e.target.closest('[data-c-reply]');
          if (replyBtn) {
            const c = comments.find((x) => x.id === replyBtn.dataset.cReply);
            if (c) setReply(c);
            return;
          }
          const delBtn = e.target.closest('[data-c-delete]');
          if (delBtn) {
            const cid = delBtn.dataset.cDelete;
            const c = comments.find((x) => x.id === cid);
            if (!c) return;
            const ok = await confirmDialog({ title: 'Delete this comment?', message: c.parent_id ? '' : 'Replies to it will be removed too.', confirmText: 'Delete', danger: true });
            if (!ok) return;
            try {
              const { error } = await sb.from('comments').delete().eq('id', cid).eq('author_id', me.id);
              if (error) throw error;
              const removedIds = new Set([cid, ...comments.filter((x) => x.parent_id === cid).map((x) => x.id)]);
              comments = comments.filter((x) => !removedIds.has(x.id));
              if (replyTo && removedIds.has(replyTo.id)) setReply(null);
              if (post) applyPostState(post, { comments_count: Math.max(0, comments.length) });
              render();
              toast('Comment deleted', 'success', 1600);
            } catch (err) {
              console.warn('[comments] delete failed', err);
              toast('Could not delete that comment.', 'error');
            }
            return;
          }
          const expandBtn = e.target.closest('[data-c-expand]');
          if (expandBtn) {
            expanded.add(expandBtn.dataset.cExpand);
            render();
            return;
          }
          const collapseBtn = e.target.closest('[data-c-collapse]');
          if (collapseBtn) {
            expanded.delete(collapseBtn.dataset.cCollapse);
            render();
          }
        });

        // Close the sheet when a profile link inside it is followed.
        scrollEl.addEventListener('click', (e) => {
          if (e.target.closest('[data-close-on-nav]')) close();
        });

        el.querySelector('[data-comment-form]').addEventListener('submit', async (e) => {
          e.preventDefault();
          const body = input.value.trim();
          if (!body) return;
          const parent = replyTo;
          input.value = '';
          refreshSend();
          setReply(null);
          const optimistic = {
            id: uid(),
            post_id: postId,
            author_id: me.id,
            parent_id: parent ? parent.id : null,
            body: body.slice(0, 1000),
            likes_count: 0,
            created_at: new Date().toISOString(),
            author: { id: me.id, username: me.username, display_name: me.display_name, avatar_url: me.avatar_url, is_demo: false },
            _pending: true
          };
          comments.push(optimistic);
          if (parent) expanded.add(parent.id);
          if (post) applyPostState(post, { comments_count: comments.length });
          render();
          scrollEl.scrollTop = scrollEl.scrollHeight;
          try {
            const { error } = await sb.from('comments').insert({ id: optimistic.id, post_id: postId, author_id: me.id, parent_id: optimistic.parent_id, body: optimistic.body });
            if (error) throw error;
            optimistic._pending = false;
          } catch (err) {
            console.warn('[comments] send failed', err);
            comments = comments.filter((x) => x !== optimistic);
            if (post) applyPostState(post, { comments_count: comments.length });
            render();
            toast('Could not post your comment. Please try again.', 'error');
          }
        });

        // Live updates while the sheet is open.
        unsubs.push(
          on('rt:comments', (p) => {
            const row = p?.eventType === 'DELETE' ? p.old : p.new;
            if (!row || row.post_id === postId) reloadSoon();
          }),
          on('rt:comment_likes', () => reloadSoon())
        );

        reload();
        setTimeout(() => {
          if (!closed) input.focus({ preventScroll: true });
        }, 250);
      }
    }
  );
  return sheet;
}

/* ------------------------------------------------------------------ */
/* Binding click/scroll behaviour on a container of post cards         */
/* ------------------------------------------------------------------ */
export function bindPostInteractions(root, ctx = {}) {
  let clickTimer = null;
  let pendingOpen = null;

  root.addEventListener('click', (e) => {
    const card = e.target.closest('.post-card');
    if (!card) return;
    const postId = card.dataset.postId;
    const post = postCache.get(postId);

    const actEl = e.target.closest('[data-act]');
    if (actEl) {
      const act = actEl.dataset.act;
      if (act === 'like') {
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; pendingOpen = null; }
        if (post) toggleLike(postId).then(() => {});
        if (post && post.liked) burstFromEl(actEl, { count: 8 });
        return;
      }
      if (act === 'comment' || act === 'comments-link') {
        if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; pendingOpen = null; }
        openComments(postId, ctx);
        return;
      }
      if (act === 'share') {
        openShareSheet(postId);
        return;
      }
      if (act === 'save') {
        toggleSave(postId, actEl);
        return;
      }
      if (act === 'more') {
        openPostMenu(postId, ctx);
        return;
      }
      if (act === 'see-more') {
        const cap = actEl.closest('.post-caption');
        if (cap) {
          cap.classList.remove('clamped');
          actEl.remove();
        }
        return;
      }
    }

    const nav = e.target.closest('[data-media-nav]');
    if (nav) {
      const track = card.querySelector('[data-media-track]');
      const slides = track ? [...track.querySelectorAll('.media-slide')] : [];
      const cur = track ? Math.round(track.scrollLeft / Math.max(1, track.clientWidth)) : 0;
      const next = clamp(cur + Number(nav.dataset.mediaNav), 0, slides.length - 1);
      slides[next]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      if (track) track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
      return;
    }

    const img = e.target.closest('.media-open');
    if (img) {
      // Single click/tap opens the lightbox; a second click within 260ms is a
      // double-tap like instead.
      const cardEl = img.closest('.post-card');
      pendingOpen = { src: img.getAttribute('src'), postId, card: cardEl };
      if (clickTimer) clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        clickTimer = null;
        const p = pendingOpen;
        pendingOpen = null;
        if (p) openLightbox(p.src, 'image');
      }, 260);
      return;
    }
  });

  root.addEventListener('dblclick', (e) => {
    const img = e.target.closest('.media-open');
    if (!img) return;
    e.preventDefault();
    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
    pendingOpen = null;
    const card = img.closest('.post-card');
    const postId = card?.dataset.postId;
    const post = postCache.get(postId);
    if (!post) return;
    if (!post.liked) {
      toggleLike(postId).then(() => {});
      const likeBtn = card.querySelector('.act-like');
      burstFromEl(likeBtn || img, { count: 12, big: true });
    } else {
      const likeBtn = card.querySelector('.act-like');
      if (likeBtn) burstFromEl(likeBtn, { count: 5 });
    }
  });

  // Track scroll position for carousels.
  root.addEventListener(
    'scroll',
    (e) => {
      const track = e.target.closest?.('[data-media-track]');
      if (!track) return;
      const card = track.closest('.post-card');
      if (!card) return;
      const slides = [...track.querySelectorAll('.media-slide')];
      const idx = clamp(Math.round(track.scrollLeft / Math.max(1, track.clientWidth)), 0, slides.length - 1);
      card.querySelectorAll('[data-media-dots] span').forEach((d, i) => d.classList.toggle('active', i === idx));
      const pos = card.querySelector('[data-media-pos]');
      if (pos) pos.textContent = `${idx + 1}/${slides.length}`;
    },
    true
  );
}
