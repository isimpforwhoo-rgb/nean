import { getSupabase } from './supabase.js';
import { state, on } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, demoBadge, emptyState, spinner, toast } from './ui.js';
import { esc, debounce, fmtCount, profileName, profileHandle } from './utils.js';
import { filterCss, postMediaSrc } from './media.js';
import { POST_SELECT, decoratePosts, applyRealtimePostRow, removePostEverywhere } from './posts.js';

function personRowHtml(p, relStatus) {
  let btn;
  if (relStatus === 'accepted') btn = `<button class="btn btn-outline btn-sm btn-follow following" type="button" data-follow-user="${esc(p.id)}">Following</button>`;
  else if (relStatus === 'pending') btn = `<button class="btn btn-outline btn-sm btn-follow requested" type="button" data-follow-user="${esc(p.id)}">Requested</button>`;
  else btn = `<button class="btn btn-primary btn-sm btn-follow" type="button" data-follow-user="${esc(p.id)}">${icon('plus', 15)} Follow</button>`;
  return `<div class="user-row clickable" data-open-user="${esc(p.username)}" role="link" tabindex="0">
    ${avatarHtml(p, 46)}
    <span class="user-row-text">
      <span class="user-row-name">${esc(profileName(p))} ${p.is_demo ? demoBadge() : ''}</span>
      <span class="user-row-sub">${esc(profileHandle(p))}${p.is_private ? ' · Private' : ''}${p.followers_count ? ` · ${fmtCount(p.followers_count)} followers` : ''}</span>
    </span>
    ${btn}
  </div>`;
}

function gridItemHtml(post) {
  const first = (post.media || [])[0];
  const src = first ? postMediaSrc(first) : '';
  const thumb = src
    ? (first.kind === 'video'
      ? `<video src="${esc(src)}" muted playsinline preload="metadata" style="filter:${filterCss(first.filter)}"></video>`
      : `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" style="filter:${filterCss(first.filter)}" />`)
    : '';
  return `<button class="grid-item" type="button" data-open-post="${esc(post.id)}" data-post-id="${esc(post.id)}" aria-label="Open post">
    ${thumb}
    <span class="grid-flag">${post.is_demo ? demoBadge('Demo') : ''}${first && first.kind === 'video' ? `<span class="grid-kind">${icon('video', 11)}</span>` : ''}</span>
    ${(post.media || []).length > 1 ? `<span class="grid-multi">${icon('image', 12)}</span>` : ''}
    <span class="grid-overlay"><span>${butterfly(13)} <b data-grid-likes>${fmtCount(post.likes_count)}</b></span><span>${icon('chat', 13)} ${fmtCount(post.comments_count)}</span></span>
  </button>`;
}

function gridHtml(posts) {
  if (!posts.length) return '';
  return `<div class="post-grid explore-grid">${posts.map(gridItemHtml).join('')}</div>`;
}

export async function renderExplore(view) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let tab = 'discover';
  let query = '';
  let allPosts = [];
  let people = [];
  let searchPeople = [];
  let searchPosts = [];
  let searching = false;
  let followMap = new Map();
  let seq = 0;

  view.innerHTML = `
    <div class="page-head">
      <div><h1 class="page-title">Explore</h1><div class="page-sub">Find people and moments to fill your feed.</div></div>
    </div>
    <div class="explore-search input-affix">
      ${icon('search', 19)}
      <input class="input" type="search" data-explore-search placeholder="Search people or captions…" aria-label="Search people or captions" autocomplete="off" enterkeyhint="search" />
    </div>
    <div class="seg-tabs" data-explore-tabs role="tablist">
      <button class="seg-tab active" type="button" data-tab="discover" role="tab" aria-selected="true">${icon('compass', 17)} Discover</button>
      <button class="seg-tab" type="button" data-tab="people" role="tab" aria-selected="false">${icon('users', 17)} People</button>
    </div>
    <div data-explore-body><div class="loading-block">${spinner('Finding lovely things…')}</div></div>`;

  const bodyEl = view.querySelector('[data-explore-body]');
  const tabsEl = view.querySelector('[data-explore-tabs]');
  const searchEl = view.querySelector('[data-explore-search]');

  const suggestions = () => people.filter((p) => p.id !== me.id && !followMap.has(p.id));
  const allPeople = () => people.filter((p) => p.id !== me.id);

  function renderBody() {
    if (query) {
      if (searching) {
        bodyEl.innerHTML = `<div class="loading-block">${spinner('Searching…')}</div>`;
        return;
      }
      const peopleHtml = searchPeople.length
        ? `<div class="section-title">People</div><div class="card people-card">${searchPeople.map((p) => personRowHtml(p, followMap.get(p.id))).join('')}</div>`
        : '';
      const postsHtml = searchPosts.length ? `<div class="section-title">Posts</div>${gridHtml(searchPosts)}` : '';
      if (!peopleHtml && !postsHtml) {
        bodyEl.innerHTML = emptyState('search', 'No matches', `Nothing found for “${query}”. Try a different name or keyword.`);
        return;
      }
      bodyEl.innerHTML = peopleHtml + postsHtml;
      return;
    }
    if (tab === 'discover') {
      if (!allPosts.length) {
        bodyEl.innerHTML = emptyState('compass', 'Nothing here yet', 'When people share photos and videos, they’ll show up here.', `<a class="btn btn-primary" href="#/home">Back to feed</a>`);
        return;
      }
      bodyEl.innerHTML = `<div class="section-title">Fresh moments</div>${gridHtml(allPosts)}`;
      return;
    }
    const sugg = suggestions();
    const list = sugg.length ? sugg : allPeople();
    if (!list.length) {
      bodyEl.innerHTML = emptyState('users', 'No one new right now', 'You’re following everyone here already. Check back soon!');
      return;
    }
    bodyEl.innerHTML = `<div class="section-title">${sugg.length ? 'Suggested for you' : 'People on Nean'}</div>
      <div class="card people-card">${list.map((p) => personRowHtml(p, followMap.get(p.id))).join('')}</div>`;
  }

  async function loadAll() {
    const mySeq = ++seq;
    try {
      const [postsRes, followsRes, profilesRes] = await Promise.all([
        sb.from('posts').select(POST_SELECT).order('created_at', { ascending: false }).limit(60),
        sb.from('follows').select('following_id, status').eq('follower_id', me.id),
        sb.from('profiles').select('*').order('followers_count', { ascending: false }).limit(80)
      ]);
      if (postsRes.error) throw postsRes.error;
      if (followsRes.error) throw followsRes.error;
      if (profilesRes.error) throw profilesRes.error;
      if (mySeq !== seq) return;
      followMap = new Map((followsRes.data || []).map((r) => [r.following_id, r.status]));
      people = profilesRes.data || [];
      allPosts = await decoratePosts(postsRes.data || []);
      if (mySeq !== seq) return;
      renderBody();
    } catch (err) {
      console.warn('[explore] load failed', err);
      if (mySeq !== seq) return;
      bodyEl.innerHTML = emptyState('wifiOff', 'Could not load Explore', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-explore>${icon('refresh', 18)} Try again</button>`);
      bodyEl.querySelector('[data-retry-explore]')?.addEventListener('click', () => loadAll());
    }
  }

  const runSearch = debounce(async () => {
    const q = query;
    if (!q) {
      searching = false;
      renderBody();
      return;
    }
    const mySeq = ++seq;
    searching = true;
    renderBody();
    try {
      const safe = q.replace(/[%_,()]/g, ' ').trim();
      const [peopleRes, postsRes] = await Promise.all([
        sb.from('profiles').select('*').or(`username.ilike.%${safe}%,display_name.ilike.%${safe}%`).limit(30),
        sb.from('posts').select(POST_SELECT).ilike('caption', `%${safe}%`).order('created_at', { ascending: false }).limit(40)
      ]);
      if (peopleRes.error) throw peopleRes.error;
      if (postsRes.error) throw postsRes.error;
      if (mySeq !== seq) return;
      searchPeople = (peopleRes.data || []).filter((p) => p.id !== me.id);
      searchPosts = await decoratePosts(postsRes.data || []);
      if (mySeq !== seq) return;
      searching = false;
      renderBody();
    } catch (err) {
      console.warn('[explore] search failed', err);
      if (mySeq !== seq) return;
      searching = false;
      bodyEl.innerHTML = emptyState('wifiOff', 'Search failed', 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-search>Try again</button>`);
      bodyEl.querySelector('[data-retry-search]')?.addEventListener('click', () => runSearch());
    }
  }, 260);

  searchEl.addEventListener('input', () => {
    query = searchEl.value.trim();
    tabsEl.hidden = !!query;
    runSearch();
  });

  tabsEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    tab = btn.dataset.tab;
    tabsEl.querySelectorAll('.seg-tab').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    renderBody();
  });

  function setFollowButton(btn, status) {
    btn.classList.remove('following', 'requested', 'btn-primary', 'btn-outline');
    if (status === 'accepted') {
      btn.classList.add('btn-outline', 'following');
      btn.textContent = 'Following';
    } else if (status === 'pending') {
      btn.classList.add('btn-outline', 'requested');
      btn.textContent = 'Requested';
    } else {
      btn.classList.add('btn-primary');
      btn.innerHTML = `${icon('plus', 15)} Follow`;
    }
  }

  async function toggleFollow(btn, userId) {
    const person = [...people, ...searchPeople].find((p) => p.id === userId);
    if (!person) return;
    const cur = followMap.get(userId);
    btn.disabled = true;
    try {
      if (cur) {
        const { error } = await sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', userId);
        if (error) throw error;
        followMap.delete(userId);
        setFollowButton(btn, null);
      } else {
        const status = person.is_private ? 'pending' : 'accepted';
        const { error } = await sb.from('follows').insert({ follower_id: me.id, following_id: userId, status });
        if (error && error.code !== '23505') throw error;
        followMap.set(userId, status);
        setFollowButton(btn, status);
        toast(status === 'accepted' ? `You’re now following @${person.username}` : `Follow request sent to @${person.username}`, 'success', 1900);
      }
    } catch (err) {
      console.warn('[explore] follow failed', err);
      toast('Could not update follow. Please try again.', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function onClick(e) {
    const followBtn = e.target.closest('[data-follow-user]');
    if (followBtn) {
      toggleFollow(followBtn, followBtn.dataset.followUser);
      return;
    }
    const userRow = e.target.closest('[data-open-user]');
    if (userRow) {
      location.hash = `#/u/${encodeURIComponent(userRow.dataset.openUser)}`;
      return;
    }
    const postBtn = e.target.closest('[data-open-post]');
    if (postBtn) location.hash = `#/post/${postBtn.dataset.openPost}`;
  }

  function onKeydown(e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const row = e.target.closest('[data-open-user]');
    if (row && e.target === row) {
      e.preventDefault();
      location.hash = `#/u/${encodeURIComponent(row.dataset.openUser)}`;
    }
  }

  view.addEventListener('click', onClick);
  view.addEventListener('keydown', onKeydown);
  view._cleanup = () => {
    unsubs.forEach((u) => u());
    view.removeEventListener('click', onClick);
    view.removeEventListener('keydown', onKeydown);
  };

  const reloadSoon = debounce(() => loadAll(), 300);
  const refreshSearchSoon = debounce(() => {
    if (query) runSearch();
    else loadAll();
  }, 300);

  unsubs.push(
    on('rt:posts', (p) => {
      if (!p) return;
      if (p.eventType === 'UPDATE' && p.new) {
        const post = [...allPosts, ...searchPosts].find((x) => x.id === p.new.id);
        if (post) {
          applyRealtimePostRow(p.new);
          bodyEl.querySelectorAll(`[data-post-id="${p.new.id}"]`).forEach((el) => {
            el.outerHTML = gridItemHtml(post);
          });
        }
      } else if (p.eventType === 'DELETE' && p.old) {
        removePostEverywhere(p.old.id);
        allPosts = allPosts.filter((x) => x.id !== p.old.id);
        searchPosts = searchPosts.filter((x) => x.id !== p.old.id);
        renderBody();
      } else if (p.eventType === 'INSERT') {
        reloadSoon();
      }
    }),
    on('rt:post_media', () => reloadSoon()),
    on('rt:follows', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (!row) return;
      if (row.follower_id === me.id) {
        if (p.eventType === 'DELETE') followMap.delete(row.following_id);
        else followMap.set(row.following_id, row.status);
        bodyEl.querySelectorAll(`[data-follow-user="${row.following_id}"]`).forEach((btn) => setFollowButton(btn, followMap.get(row.following_id) || null));
      } else if (row.following_id === me.id) {
        const person = [...people, ...searchPeople].find((x) => x.id === row.follower_id);
        if (person) person.followers_count = Math.max(0, (person.followers_count || 0) + (p.eventType === 'DELETE' ? -1 : 1));
      }
    }),
    on('rt:profiles', () => refreshSearchSoon()),
    on('demo:changed', () => refreshSearchSoon())
  );

  await loadAll();
}
