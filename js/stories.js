/*
 * NEAN — stories: 24h photo/video stories (followers-only), full-screen viewer,
 * private archive and profile highlights.
 */
import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon } from './icons.js';
import { avatarHtml, toast, showModal, promptDialog, confirmDialog } from './ui.js';
import { esc, timeAgo, profileName, debounce } from './utils.js';
import { uploadToBucket, removeFromBucket, signedUrlFor, cachedSigned } from './media.js';

const BUCKET = 'stories';
export const STORY_SELECT = '*, author:profiles!stories_author_id_fkey(id, username, display_name, avatar_url, is_demo)';
const SEEN_KEY = 'nean.seenStories';
const MAX_VIDEO_MS = 15000;
const MAX_BYTES = 20 * 1024 * 1024;

function uid() {
  try { return crypto.randomUUID(); } catch { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }); }
}

function extFor(blob) {
  const t = String(blob.type || '').toLowerCase();
  if (t.includes('png')) return 'png';
  if (t.includes('webp')) return 'webp';
  if (t.includes('gif')) return 'gif';
  if (t.includes('webm')) return 'webm';
  if (t.includes('quicktime')) return 'mov';
  if (t.includes('video')) return 'mp4';
  return 'jpg';
}

async function mediaUrl(path) {
  if (!path) return '';
  try {
    const hit = cachedSigned(BUCKET, path);
    if (hit) return hit;
    return await signedUrlFor(BUCKET, path);
  } catch (err) {
    console.warn('[stories] signed url failed', err);
    return '';
  }
}

function loadSeen() {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); }
}
function markSeen(ids) {
  try {
    const seen = loadSeen();
    ids.forEach((id) => seen.add(id));
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-400)));
  } catch { /* ignore */ }
}

function videoDurationMs(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.onloadedmetadata = () => {
      const ms = Number.isFinite(v.duration) ? Math.round(v.duration * 1000) : 0;
      URL.revokeObjectURL(url);
      resolve(ms);
    };
    v.onerror = () => { URL.revokeObjectURL(url); resolve(0); };
    v.src = url;
  });
}

function downscaleImage(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const max = 1440;
      if (img.width <= max && img.height <= max && file.size <= 2.5 * 1024 * 1024) { resolve(file); return; }
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((blob) => resolve(blob || file), 'image/jpeg', 0.88);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });
}

/* ------------------------------------------------------------------ */
/* Story composer                                                      */
/* ------------------------------------------------------------------ */
const AUDIENCE_KEY = 'nean.storyAudience';

function savedAudience() {
  try { return localStorage.getItem(AUDIENCE_KEY) === 'close' ? 'close' : 'followers'; } catch { return 'followers'; }
}
function saveAudience(v) {
  try { localStorage.setItem(AUDIENCE_KEY, v === 'close' ? 'close' : 'followers'); } catch { /* ignore */ }
}

export function openStoryComposer({ onPosted } = {}) {
  const sb = getSupabase();
  const me = state.me;
  let file = null;
  let kind = 'image';
  let durationMs = 0;
  let objectUrl = '';
  let busy = false;
  let audience = savedAudience();
  let closeCount = 0;
  let closeKnown = false;

  const modal = showModal(
    `<div class="dialog-body story-composer">
      <h3 class="dialog-title">New story</h3>
      <p class="field-hint">Photo or video (up to 15 seconds, 20 MB), live for 24 hours.</p>
      <div class="story-audience" role="group" aria-label="Who can see this story">
        <button class="seg-tab ${audience === 'followers' ? 'active' : ''}" type="button" data-story-audience="followers" aria-pressed="${audience === 'followers'}">${icon('users', 15)} Followers</button>
        <button class="seg-tab ${audience === 'close' ? 'active' : ''}" type="button" data-story-audience="close" aria-pressed="${audience === 'close'}">${icon('lock', 15)} Close garden</button>
      </div>
      <p class="field-hint story-audience-hint" data-story-audience-hint></p>
      <label class="story-pick" data-pick-label>
        <input type="file" accept="image/*,video/*" data-story-file hidden />
        <span class="story-pick-text" data-pick-text>${icon('image', 22)} Choose a photo or video</span>
        <span class="story-preview" data-story-preview hidden></span>
      </label>
      <input class="input" type="text" maxlength="300" placeholder="Add a caption… (optional)" data-story-caption aria-label="Story caption" />
      <div class="auth-error" data-story-error role="alert"></div>
      <div class="dialog-actions">
        <button class="btn btn-ghost" type="button" data-close>Cancel</button>
        <button class="btn btn-primary" type="button" data-post-story disabled>${icon('send', 16)} Share story</button>
      </div>
    </div>`,
    { className: 'modal-sm story-modal', onClose: () => { if (objectUrl) URL.revokeObjectURL(objectUrl); } }
  );
  const el = modal.el;
  const fileInput = el.querySelector('[data-story-file]');
  const previewEl = el.querySelector('[data-story-preview]');
  const textEl = el.querySelector('[data-pick-text]');
  const captionEl = el.querySelector('[data-story-caption]');
  const errorEl = el.querySelector('[data-story-error]');
  const postBtn = el.querySelector('[data-post-story]');
  const audBtns = [...el.querySelectorAll('[data-story-audience]')];
  const audHint = el.querySelector('[data-story-audience-hint]');
  el.querySelector('[data-close]').onclick = () => modal.close();

  const showError = (m) => { errorEl.textContent = m; errorEl.classList.add('show'); };

  function paintAudienceHint() {
    if (!audHint) return;
    if (audience === 'followers') {
      audHint.innerHTML = 'Visible to your followers for 24 hours.';
      return;
    }
    if (!closeKnown) {
      audHint.innerHTML = 'Visible only to you and the friends in your close garden for 24 hours.';
      return;
    }
    if (closeCount > 0) {
      audHint.innerHTML = `Visible only to you and the ${closeCount} ${closeCount === 1 ? 'person' : 'people'} in your close garden for 24 hours.`;
      return;
    }
    audHint.innerHTML = `Your close garden list is empty, so nobody could see this story yet. <button class="link-btn" type="button" data-close-garden-settings>Choose close friends in Settings → Privacy</button>`;
  }

  function setAudience(next, { persist = true } = {}) {
    audience = next === 'close' ? 'close' : 'followers';
    if (persist) saveAudience(audience);
    audBtns.forEach((b) => {
      const on = b.dataset.storyAudience === audience;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    errorEl.classList.remove('show');
    paintAudienceHint();
  }

  audBtns.forEach((b) => b.addEventListener('click', () => setAudience(b.dataset.storyAudience)));
  el.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-close-garden-settings]')) {
      modal.close();
      try { location.hash = '#/settings'; } catch { /* ignore */ }
    }
  });
  paintAudienceHint();
  (async () => {
    try {
      const { count, error } = await sb.from('close_garden_friends').select('friend_id', { count: 'exact' }).eq('owner_id', me.id);
      if (error) throw error;
      const { data: rows } = await sb.from('close_garden_friends').select('friend_id').eq('owner_id', me.id);
      closeCount = Number.isFinite(Number(count)) ? Number(count) : (rows || []).length;
    } catch (err) {
      // pass4 not applied yet — close audience simply has nobody on the list.
      closeCount = 0;
    }
    closeKnown = true;
    if (!modal.el?.isConnected) return;
    paintAudienceHint();
  })();

  fileInput.addEventListener('change', async () => {
    errorEl.classList.remove('show');
    const f = fileInput.files && fileInput.files[0];
    if (!f) return;
    const isImage = f.type.startsWith('image/');
    const isVideo = f.type.startsWith('video/');
    if (!isImage && !isVideo) { showError('Pick a photo or a video.'); fileInput.value = ''; return; }
    if (f.size > MAX_BYTES) { showError('That file is larger than 20 MB.'); fileInput.value = ''; return; }
    let ms = 0;
    if (isVideo) {
      ms = await videoDurationMs(f);
      if (ms > MAX_VIDEO_MS + 400) { showError('Videos must be 15 seconds or shorter.'); fileInput.value = ''; return; }
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = URL.createObjectURL(f);
    file = f; kind = isVideo ? 'video' : 'image'; durationMs = ms || 0;
    textEl.hidden = true;
    previewEl.hidden = false;
    previewEl.innerHTML = isVideo
      ? `<video src="${objectUrl}" muted playsinline preload="metadata"></video>`
      : `<img src="${objectUrl}" alt="Story preview" />`;
    postBtn.disabled = false;
  });

  postBtn.addEventListener('click', async () => {
    if (!file || busy) return;
    if (audience === 'close') {
      // Double-check the list at posting time so an empty close garden cannot post by accident.
      try {
        const { data: rows, error } = await sb.from('close_garden_friends').select('friend_id').eq('owner_id', me.id);
        if (error) throw error;
        closeCount = (rows || []).length;
        closeKnown = true;
      } catch {
        closeCount = 0;
        closeKnown = true;
      }
      if (closeCount === 0) {
        paintAudienceHint();
        showError('Your close garden list is empty — add close friends in Settings → Privacy, or switch to Followers.');
        return;
      }
    }
    busy = true;
    postBtn.disabled = true;
    postBtn.innerHTML = 'Sharing…';
    let path = '';
    const chosenAudience = audience;
    try {
      const blob = kind === 'image' ? await downscaleImage(file) : file;
      path = `${me.id}/${uid()}.${extFor(blob)}`;
      await uploadToBucket(BUCKET, path, blob);
      const id = uid();
      const { error } = await sb.from('stories').insert({
        id,
        author_id: me.id,
        kind,
        media_path: path,
        media_mime: blob.type || file.type,
        caption: captionEl.value.trim().slice(0, 300),
        duration_ms: kind === 'video' ? (durationMs || null) : null,
        audience: chosenAudience
      });
      if (error) throw error;
      modal.close();
      toast(chosenAudience === 'close' ? 'Close garden story shared — only your chosen friends can see it 🦋' : 'Story shared — live for 24 hours 🦋', 'success', 2600);
      emit('stories:changed');
      onPosted?.();
    } catch (err) {
      console.warn('[stories] post failed', err);
      if (path) removeFromBucket(BUCKET, [path]).catch(() => {});
      showError(err?.message || 'Could not share your story. Try again.');
      postBtn.disabled = false;
      postBtn.innerHTML = `${icon('send', 16)} Share story`;
      busy = false;
    }
  });

  modal.overlay?.addEventListener('nean:closed', () => { if (objectUrl) URL.revokeObjectURL(objectUrl); });
}

/* ------------------------------------------------------------------ */
/* Highlights helper                                                   */
/* ------------------------------------------------------------------ */
export async function saveToHighlight(story) {
  const sb = getSupabase();
  const me = state.me;
  const title = await promptDialog({
    title: 'Add to highlight',
    label: 'Highlight name',
    placeholder: 'e.g. Summer 🦋',
    confirmText: 'Save highlight',
    maxlength: 40
  });
  if (!title) return false;
  try {
    const { data: existing, error: exErr } = await sb.from('story_highlights').select('id, title').eq('owner_id', me.id);
    if (exErr) throw exErr;
    const match = (existing || []).find((h) => h.title.toLowerCase() === title.toLowerCase());
    let highlightId = match?.id;
    if (!highlightId) {
      highlightId = uid();
      const { error } = await sb.from('story_highlights').insert({ id: highlightId, owner_id: me.id, title: title.slice(0, 40), cover_story_id: story.id });
      if (error) throw error;
    }
    const { error: itemErr } = await sb.from('highlight_items').insert({ highlight_id: highlightId, story_id: story.id });
    if (itemErr && itemErr.code !== '23505') throw itemErr;
    toast(`Saved to “${title}”`, 'success', 2000);
    emit('stories:changed');
    return true;
  } catch (err) {
    console.warn('[stories] highlight failed', err);
    toast(err?.message || 'Could not save to highlight.', 'error', 3200);
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Full-screen story viewer                                            */
/* ------------------------------------------------------------------ */
export function openStoryViewer(stories, startIndex = 0, opts = {}) {
  if (!stories || !stories.length) return;
  const sb = getSupabase();
  const me = state.me;
  let index = Math.max(0, Math.min(stories.length - 1, startIndex));
  let elapsed = 0;
  let lastTs = 0;
  let paused = false;
  let closed = false;
  let raf = 0;
  let activeVideo = null;

  const overlay = document.createElement('div');
  overlay.className = 'story-viewer';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', opts.highlightTitle ? `Highlight ${opts.highlightTitle}` : 'Stories');
  overlay.innerHTML = `
    <div class="story-stage">
      <div class="story-progress">${stories.map((_, i) => `<span class="story-progress-bar"><i data-bar="${i}"></i></span>`).join('')}</div>
      <div class="story-top">
        <div class="story-author" data-author></div>
        <button class="icon-btn story-close" type="button" data-close aria-label="Close stories">${icon('x', 22)}</button>
      </div>
      ${opts.highlightTitle ? `<div class="story-highlight-tag">${icon('star', 13)} ${esc(opts.highlightTitle)}</div>` : ''}
      <div class="story-media" data-media></div>
      <div class="story-caption" data-caption></div>
      <div class="story-foot" data-foot></div>
      <button class="story-nav prev" type="button" data-prev aria-label="Previous story"></button>
      <button class="story-nav next" type="button" data-next aria-label="Next story"></button>
    </div>`;
  document.body.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add('open'));

  const stage = overlay.querySelector('.story-stage');
  const mediaEl = overlay.querySelector('[data-media]');
  const captionEl = overlay.querySelector('[data-caption]');
  const footEl = overlay.querySelector('[data-foot]');
  const authorEl = overlay.querySelector('[data-author]');

  function paintRing(pct) {
    const c = overlay.querySelector('[data-story-ring]');
    if (c) c.style.strokeDashoffset = String(100 - Math.max(0, Math.min(1, Number(pct) || 0)) * 100);
  }

  function ringHtml() {
    return `<svg class="story-ring-prog" viewBox="0 0 50 50" aria-hidden="true">
      <circle class="srp-track" cx="25" cy="25" r="22.5"/>
      <circle class="srp-fill" data-story-ring cx="25" cy="25" r="22.5" pathLength="100"/>
    </svg>`;
  }

  function durationFor(s) {
    if (s.kind === 'video') return Math.max(2000, Math.min(60000, s.duration_ms || 15000));
    return 5000;
  }

  function paintBars() {
    overlay.querySelectorAll('[data-bar]').forEach((bar, i) => {
      if (i < index) bar.style.width = '100%';
      else if (i > index) bar.style.width = '0%';
      else bar.style.width = '0%';
    });
  }

  async function show(i) {
    if (closed) return;
    index = i;
    elapsed = 0;
    lastTs = 0;
    const s = stories[index];
    if (!s) { close(); return; }
    paintBars();
    const author = s.author || opts.author || {};
    const name = author.username ? profileName(author) : 'Story';
    authorEl.innerHTML = `<span class="story-author-ring">${ringHtml()}${avatarHtml(author, 38)}</span><div class="story-author-text"><div class="story-author-name">${esc(name)}</div><div class="story-time">${esc(timeAgo(s.created_at))}${s.audience === 'close' ? ` <span class="close-chip" data-close-audience>${icon('lock', 11)} Close garden</span>` : ''}</div></div>`;
    paintRing(0);
    captionEl.textContent = s.caption || '';
    captionEl.hidden = !s.caption;
    mediaEl.innerHTML = '<div class="story-loading">Loading…</div>';
    footEl.innerHTML = '';
    activeVideo = null;

    const url = await mediaUrl(s.media_path);
    if (closed || index !== i) return;
    if (!url) {
      mediaEl.innerHTML = '<div class="story-loading">This story media is unavailable.</div>';
      return;
    }
    if (s.kind === 'video') {
      mediaEl.innerHTML = `<video class="story-vid" src="${esc(url)}" playsinline preload="auto"></video>`;
      const v = mediaEl.querySelector('video');
      activeVideo = v;
      v.muted = false;
      const start = () => { v.play().catch(() => { v.muted = true; v.play().catch(() => {}); }); };
      if (paused) v.pause(); else start();
      v.addEventListener('ended', () => { if (!closed) go(index + 1); });
      footEl.innerHTML = `<button class="story-chip" type="button" data-mute>${icon('volume', 15)} <span>Sound</span></button>`;
    } else {
      mediaEl.innerHTML = `<img class="story-img" src="${esc(url)}" alt="Story by ${esc(name)}" />`;
    }

    if (s.author_id === me.id) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'story-chip';
      addBtn.dataset.highlightStory = '1';
      addBtn.innerHTML = `${icon('star', 15)} Highlight`;
      addBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        paused = true;
        if (activeVideo) activeVideo.pause();
        await saveToHighlight(s);
        paused = false;
        if (activeVideo && !closed) activeVideo.play().catch(() => {});
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'story-chip danger';
      delBtn.innerHTML = `${icon('trash', 15)} Delete`;
      delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        paused = true;
        if (activeVideo) activeVideo.pause();
        const yes = await confirmDialog({ title: 'Delete this story?', message: 'It will be removed from your archive and any highlights.', confirmText: 'Delete', danger: true });
        if (!yes) { paused = false; return; }
        try {
          const { error } = await sb.from('stories').delete().eq('id', s.id);
          if (error) throw error;
          removeFromBucket(BUCKET, [s.media_path]).catch(() => {});
          stories.splice(index, 1);
          emit('stories:changed');
          if (!stories.length) { close(); return; }
          if (index >= stories.length) index = stories.length - 1;
          paused = false;
          show(index);
        } catch (err) {
          console.warn('[stories] delete failed', err);
          toast('Could not delete that story.', 'error', 2800);
          paused = false;
        }
      });
      footEl.prepend(addBtn);
      footEl.appendChild(delBtn);
    }
  }

  function go(i) {
    if (closed) return;
    if (i < 0) { elapsed = 0; return; }
    if (i >= stories.length) { close(); return; }
    elapsed = 0;
    show(i);
  }

  function setPaused(next) {
    paused = next;
    if (activeVideo) {
      if (paused) activeVideo.pause();
      else activeVideo.play().catch(() => {});
    }
  }

  function loop(ts) {
    if (closed) return;
    if (!lastTs) lastTs = ts;
    const dt = ts - lastTs;
    lastTs = ts;
    if (!paused && !document.hidden) {
      elapsed += dt;
      const dur = durationFor(stories[index]);
      const bar = overlay.querySelector(`[data-bar="${index}"]`);
      if (bar) bar.style.width = `${Math.min(100, (elapsed / dur) * 100)}%`;
      paintRing(elapsed / dur);
      if (elapsed >= dur) { go(index + 1); if (closed) return; }
    }
    raf = requestAnimationFrame(loop);
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowRight') go(index + 1);
    else if (e.key === 'ArrowLeft') go(index - 1);
    else if (e.key === ' ') { e.preventDefault(); setPaused(!paused); }
  }

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('keydown', onKey);
    if (activeVideo) { try { activeVideo.pause(); } catch { /* ignore */ } }
    overlay.classList.remove('open');
    setTimeout(() => overlay.remove(), 180);
  }

  let holdStart = 0;
  overlay.addEventListener('click', (e) => {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-close]')) { close(); return; }
    if (e.target.closest('[data-prev]')) { go(index - 1); return; }
    if (e.target.closest('[data-next]')) { go(index + 1); return; }
    if (e.target.closest('[data-mute]')) {
      if (activeVideo) {
        activeVideo.muted = !activeVideo.muted;
        e.target.closest('[data-mute]').classList.toggle('muted', activeVideo.muted);
      }
      return;
    }
    if (e.target.closest('[data-highlight-story], [data-foot]')) return;
    // a long press was a "hold to pause", not a tap
    if (holdStart && performance.now() - holdStart > 350) { holdStart = 0; return; }
    holdStart = 0;
    if (!e.target.closest('.story-stage')) { close(); return; }
    // tap zones: left third → previous, right → next, middle → pause toggle
    const rect = stage.getBoundingClientRect();
    const x = e.clientX - rect.left;
    if (x < rect.width * 0.3) go(index - 1);
    else if (x > rect.width * 0.7) go(index + 1);
    else setPaused(!paused);
  });

  // press-and-hold to pause
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target instanceof Element && e.target.closest('button')) return;
    holdStart = performance.now();
    setPaused(true);
  });
  overlay.addEventListener('pointerup', () => { if (paused) setPaused(false); });
  overlay.addEventListener('pointercancel', () => { if (paused) setPaused(false); });

  document.addEventListener('keydown', onKey);
  markSeen(stories.map((s) => s.id));
  show(index);
  raf = requestAnimationFrame(loop);
}

/* ------------------------------------------------------------------ */
/* Home stories bar                                                    */
/* ------------------------------------------------------------------ */
export function renderStoriesBar(container, { onChange } = {}) {
  const sb = getSupabase();
  const me = state.me;
  let disposed = false;
  let groups = [];
  let mine = [];
  const unsubs = [];

  async function load() {
    try {
      const nowIso = new Date().toISOString();
      const [mineRes, followRes] = await Promise.all([
        sb.from('stories').select(STORY_SELECT).eq('author_id', me.id).gt('expires_at', nowIso).order('created_at', { ascending: true }),
        sb.from('follows').select('following_id').eq('follower_id', me.id).eq('status', 'accepted')
      ]);
      if (mineRes.error) throw mineRes.error;
      mine = mineRes.data || [];
      const ids = (followRes.data || []).map((f) => f.following_id);
      let others = [];
      if (ids.length) {
        const res = await sb.from('stories').select(STORY_SELECT).in('author_id', ids).gt('expires_at', nowIso).order('created_at', { ascending: true });
        if (res.error) throw res.error;
        others = res.data || [];
      }
      if (disposed) return;
      const map = new Map();
      for (const s of others) {
        if (!map.has(s.author_id)) map.set(s.author_id, { author: s.author, stories: [] });
        map.get(s.author_id).stories.push(s);
      }
      groups = [...map.values()].sort((a, b) => new Date(b.stories[b.stories.length - 1].created_at) - new Date(a.stories[a.stories.length - 1].created_at));
      render();
    } catch (err) {
      console.warn('[stories] bar load failed', err);
      if (!disposed) container.innerHTML = '';
    }
  }

  function render() {
    const seen = loadSeen();
    const myRing = mine.length
      ? `<button class="story-bubble" type="button" data-my-story aria-label="Open your story">
           <span class="story-ring ${mine.some((s) => !seen.has(s.id)) ? 'unseen' : ''}">${avatarHtml(me, 58)}</span>
           <span class="story-name">Your story</span>
         </button>`
      : `<span class="story-bubble story-empty" aria-hidden="true"><span class="story-ring">${avatarHtml(me, 58)}</span><span class="story-name">Your story</span></span>`;
    const othersHtml = groups.map((g) => {
      const unseen = g.stories.some((s) => !seen.has(s.id));
      return `<button class="story-bubble" type="button" data-open-author="${esc(g.author.id)}" aria-label="Open ${esc(profileName(g.author))}’s story">
        <span class="story-ring ${unseen ? 'unseen' : ''}">${avatarHtml(g.author, 58)}</span>
        <span class="story-name">${esc(profileName(g.author))}</span>
      </button>`;
    }).join('');
    container.innerHTML = `<div class="stories-row">
      <div class="story-mine-wrap">
        ${myRing}
        <button class="story-add-btn" type="button" data-add-story aria-label="Add to your story" title="Add to your story">${icon('plus', 14)}</button>
      </div>
      ${othersHtml}
    </div>`;
  }

  function onClick(e) {
    if (!(e.target instanceof Element)) return;
    if (e.target.closest('[data-add-story]')) {
      e.preventDefault();
      openStoryComposer({ onPosted: () => { load(); onChange?.(); } });
      return;
    }
    if (e.target.closest('[data-my-story]')) {
      if (mine.length) openStoryViewer(mine.slice(), 0, { author: mine[0].author || me });
      return;
    }
    const open = e.target.closest('[data-open-author]');
    if (open) {
      const g = groups.find((x) => x.author.id === open.dataset.openAuthor);
      if (g) openStoryViewer(g.stories.slice(), 0, { author: g.author });
    }
  }
  container.addEventListener('click', onClick);

  const loadSoon = debounce(load, 300);
  unsubs.push(
    on('rt:stories', () => loadSoon()),
    on('stories:changed', () => loadSoon())
  );

  load();

  return () => {
    disposed = true;
    container.removeEventListener('click', onClick);
    unsubs.forEach((u) => u());
  };
}

/* ------------------------------------------------------------------ */
/* Profile: highlights row + private archive                           */
/* ------------------------------------------------------------------ */
export function mountProfileStories(container, { owner, isMe, canView } = {}) {
  if (!container || !owner) return () => {};
  const sb = getSupabase();
  const me = state.me;
  let disposed = false;
  let highlights = [];
  let itemsByHighlight = new Map();
  let archive = [];
  const unsubs = [];

  async function load() {
    if (disposed) return;
    if (!canView) { container.innerHTML = ''; return; }
    try {
      const { data: hl, error: hlErr } = await sb.from('story_highlights').select('*').eq('owner_id', owner.id).order('created_at', { ascending: false });
      if (hlErr) throw hlErr;
      highlights = hl || [];
      itemsByHighlight = new Map();
      if (highlights.length) {
        const ids = highlights.map((h) => h.id);
        const { data: items, error: itErr } = await sb.from('highlight_items').select('highlight_id, story_id, added_at, story:stories!highlight_items_story_id_fkey(*, author:profiles!stories_author_id_fkey(id, username, display_name, avatar_url, is_demo))').in('highlight_id', ids).order('added_at', { ascending: true });
        if (itErr) throw itErr;
        for (const it of items || []) {
          if (!it.story) continue;
          if (!itemsByHighlight.has(it.highlight_id)) itemsByHighlight.set(it.highlight_id, []);
          itemsByHighlight.get(it.highlight_id).push(it.story);
        }
      }
      if (isMe) {
        const { data: arch, error: arErr } = await sb.from('stories').select(STORY_SELECT).eq('author_id', me.id).order('created_at', { ascending: false }).limit(24);
        if (arErr) throw arErr;
        archive = arch || [];
      }
      if (disposed) return;

      const coverUrls = await Promise.all(highlights.map(async (h) => {
        const first = itemsByHighlight.get(h.id)?.[0];
        const cover = h.cover_story_id ? (archive.find((s) => s.id === h.cover_story_id) || first) : first;
        return cover ? mediaUrl(cover.media_path) : '';
      }));
      const archiveUrls = await Promise.all(archive.map((s) => mediaUrl(s.media_path)));
      if (disposed) return;

      const now = Date.now();
      const hlHtml = highlights.length ? `<div class="highlights-row">
        ${highlights.map((h, i) => `<button class="highlight-bubble" type="button" data-open-highlight="${esc(h.id)}">
          <span class="story-ring highlight-ring">${coverUrls[i] ? `<img src="${esc(coverUrls[i])}" alt="" />` : icon('star', 22)}</span>
          <span class="story-name">${esc(h.title)}</span>
        </button>`).join('')}
      </div>` : '';

      const archiveHtml = isMe && archive.length ? `<div class="archive-block">
        <div class="archive-head"><h3 class="archive-title">Story archive</h3><span class="page-sub">Only you can see this — expired stories stay here.</span></div>
        <div class="archive-grid">
          ${archive.map((s, i) => {
            const expired = new Date(s.expires_at).getTime() <= now;
            const url = archiveUrls[i];
            const thumb = url
              ? (s.kind === 'video' ? `<video src="${esc(url)}" muted playsinline preload="metadata"></video>` : `<img src="${esc(url)}" alt="" />`)
              : '';
            return `<div class="archive-item" data-story-id="${esc(s.id)}">
              <button class="archive-thumb" type="button" data-open-archive="${esc(s.id)}" aria-label="Open story">${thumb}</button>
              <span class="archive-meta ${expired ? 'expired' : 'active'}">${expired ? 'Expired' : `Active · ${esc(timeAgo(s.created_at))}`}${s.audience === 'close' ? ` · <span class="close-chip" data-close-audience>Close garden</span>` : ''}</span>
              <div class="archive-actions">
                <button class="btn btn-soft btn-sm" type="button" data-add-highlight="${esc(s.id)}">${icon('star', 13)} Highlight</button>
                <button class="icon-btn sm" type="button" data-delete-archive="${esc(s.id)}" aria-label="Delete story">${icon('trash', 16)}</button>
              </div>
            </div>`;
          }).join('')}
        </div>
      </div>` : (isMe ? `<div class="archive-block"><div class="archive-head"><h3 class="archive-title">Story archive</h3><span class="page-sub">Your stories will be kept here after 24 hours — only you can see them.</span></div></div>` : '');

      container.innerHTML = hlHtml + archiveHtml;
    } catch (err) {
      console.warn('[stories] profile stories failed', err);
      if (!disposed) container.innerHTML = '';
    }
  }

  async function onClick(e) {
    if (!(e.target instanceof Element)) return;
    const hlBtn = e.target.closest('[data-open-highlight]');
    if (hlBtn) {
      const list = itemsByHighlight.get(hlBtn.dataset.openHighlight) || [];
      const h = highlights.find((x) => x.id === hlBtn.dataset.openHighlight);
      if (list.length) openStoryViewer(list.slice(), 0, { highlightTitle: h?.title || 'Highlight', author: owner });
      return;
    }
    const addBtn = e.target.closest('[data-add-highlight]');
    if (addBtn) {
      const story = archive.find((s) => s.id === addBtn.dataset.addHighlight);
      if (story) {
        addBtn.disabled = true;
        await saveToHighlight(story);
        if (!disposed) load();
      }
      return;
    }
    const delBtn = e.target.closest('[data-delete-archive]');
    if (delBtn) {
      const story = archive.find((s) => s.id === delBtn.dataset.deleteArchive);
      if (!story) return;
      const yes = await confirmDialog({ title: 'Delete this story?', message: 'It will be removed from your archive and any highlights.', confirmText: 'Delete', danger: true });
      if (!yes) return;
      try {
        const { error } = await sb.from('stories').delete().eq('id', story.id);
        if (error) throw error;
        removeFromBucket(BUCKET, [story.media_path]).catch(() => {});
        toast('Story deleted', 'info', 1800);
        emit('stories:changed');
        load();
      } catch (err) {
        console.warn('[stories] delete failed', err);
        toast('Could not delete that story.', 'error', 2800);
      }
      return;
    }
    const openArch = e.target.closest('[data-open-archive]');
    if (openArch) {
      const i = archive.findIndex((s) => s.id === openArch.dataset.openArchive);
      if (i >= 0) openStoryViewer(archive.slice(), i, { author: owner });
    }
  }
  container.addEventListener('click', onClick);

  const loadSoon = debounce(load, 300);
  unsubs.push(
    on('rt:stories', () => loadSoon()),
    on('rt:story_highlights', () => loadSoon()),
    on('rt:highlight_items', () => loadSoon()),
    on('stories:changed', () => loadSoon())
  );

  load();

  return () => {
    disposed = true;
    container.removeEventListener('click', onClick);
    unsubs.forEach((u) => u());
  };
}
