import { getSupabase } from './supabase.js';
import { state, on } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, emptyState } from './ui.js';
import { debounce } from './utils.js';
import { POST_SELECT, decoratePosts, postCardHtml, bindPostInteractions, applyPostState, applyRealtimePostRow, removePostEverywhere, getCachedPost, capsuleDelayMs } from './posts.js';
import { openComposer } from './composer.js';
import { demoBannerHtml, bindDemoBanner } from './demo.js';
import { renderStoriesBar } from './stories.js';
import { mountBirthdayPrompt } from './birthday.js';

const FEED_LIMIT = 50;

export async function renderFeed(view) {
  const me = state.me;
  const unsubs = [];

  view.innerHTML = `
    <div class="stories-bar" data-stories-bar></div>
    <div class="quick-compose">
      ${avatarHtml(me, 42)}
      <button class="quick-compose-btn" type="button" data-quick-compose>Share a moment…</button>
      <button class="icon-btn" type="button" data-quick-photo aria-label="Add a photo or video" title="Add a photo or video">${icon('image', 23)}</button>
    </div>
    <div data-birthday-host></div>
    <div class="demo-banner" data-demo-banner ${state.demoPresent ? '' : 'hidden'}></div>
    <div class="feed" data-feed>
      <div class="skeleton sk-post"></div>
      <div class="skeleton sk-post" style="height: 340px"></div>
    </div>`;

  const feedEl = view.querySelector('[data-feed]');
  const bannerEl = view.querySelector('[data-demo-banner]');
  const unmountBirthday = mountBirthdayPrompt(view.querySelector('[data-birthday-host]'));
  let loadSeq = 0;
  let capsuleTimer = 0;

  function scheduleCapsules(posts) {
    clearTimeout(capsuleTimer);
    capsuleTimer = 0;
    const delays = (posts || []).map((p) => capsuleDelayMs(p)).filter((ms) => ms != null);
    if (!delays.length) return;
    const wait = Math.min(Math.max(Math.min(...delays) + 120, 320), 2147483000);
    capsuleTimer = setTimeout(() => {
      capsuleTimer = 0;
      reload();
    }, wait);
  }

  function updateBanner() {
    bannerEl.hidden = !state.demoPresent;
    bannerEl.innerHTML = state.demoPresent ? demoBannerHtml() : '';
  }
  updateBanner();
  bindDemoBanner(view);

  view.querySelectorAll('[data-quick-compose], [data-quick-photo]').forEach((btn) => {
    btn.addEventListener('click', () => openComposer());
  });

  bindPostInteractions(feedEl, {
    onPostChanged: () => reload(),
    onPostDeleted: () => {
      if (!feedEl.querySelector('.post-card')) renderEmpty();
    }
  });

  function renderEmpty() {
    feedEl.innerHTML = emptyState(
      'camera',
      'Your feed is quiet… for now',
      'Follow people from Explore or share your first moment to fill this space with butterflies.',
      `<button class="btn btn-primary" type="button" data-empty-compose>${icon('plus', 18)} Share your first post</button>`
    );
    feedEl.querySelector('[data-empty-compose]')?.addEventListener('click', () => openComposer());
  }

  async function reload() {
    const seq = ++loadSeq;
    try {
      const sb = getSupabase();
      const { data, error } = await sb
        .from('posts')
        .select(POST_SELECT)
        .order('created_at', { ascending: false })
        .limit(FEED_LIMIT);
      if (error) throw error;
      if (seq !== loadSeq) return;
      const posts = await decoratePosts(data || []);
      if (seq !== loadSeq) return;
      if (!posts.length) {
        scheduleCapsules([]);
        renderEmpty();
        return;
      }
      feedEl.innerHTML = posts.map((p) => postCardHtml(p)).join('') +
        `<div class="feed-end">${butterfly(26)}<span>You’re all caught up — go spread some butterflies.</span></div>`;
      scheduleCapsules(posts);
    } catch (err) {
      console.warn('[feed] load failed', err);
      if (seq !== loadSeq) return;
      scheduleCapsules([]);
      feedEl.innerHTML = emptyState('wifiOff', 'Could not load your feed', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-feed>${icon('refresh', 18)} Try again</button>`);
      feedEl.querySelector('[data-retry-feed]')?.addEventListener('click', () => reload());
    }
  }

  const reloadSoon = debounce(reload, 260);

  unsubs.push(
    on('feed:refresh', () => reloadSoon()),
    on('demo:changed', () => {
      updateBanner();
      reloadSoon();
    }),
    on('rt:posts', (p) => {
      if (!p) return;
      if (p.eventType === 'UPDATE' && p.new) {
        applyRealtimePostRow(p.new);
      } else if (p.eventType === 'DELETE' && p.old) {
        removePostEverywhere(p.old.id);
        if (!feedEl.querySelector('.post-card')) renderEmpty();
      } else if (p.eventType === 'INSERT' && p.new && p.new.author_id !== state.me.id) {
        reloadSoon();
      }
    }),
    on('rt:post_media', () => reloadSoon()),
    on('rt:post_likes', (p) => {
      if (!p) return;
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      if (!row || row.user_id !== state.me.id) return;
      const post = getCachedPost(row.post_id);
      if (!post) return;
      const liked = p.eventType === 'INSERT';
      if (post.liked !== liked) applyPostState(post, { liked });
    }),
    on('rt:blocks', () => reloadSoon())
  );

  view._cleanup = () => {
    clearTimeout(capsuleTimer);
    unsubs.forEach((u) => u());
    cleanupStories?.();
    unmountBirthday?.();
  };
  const cleanupStories = renderStoriesBar(view.querySelector('[data-stories-bar]'), { onChange: () => reloadSoon() });
  await reload();
}
