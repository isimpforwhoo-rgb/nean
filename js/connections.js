/*
 * NEAN — followers / following / mutual followers.
 *
 * Opened from the Followers and Following stats on any profile. One modal with
 * three tabs:
 *   • Followers  — accepted followers of this profile
 *   • Following  — accepted accounts this profile follows
 *   • Mutual     — accounts that both follow this profile and are followed back
 *                  by it (for your own profile: your mutual follows)
 *
 * Every row also shows how that person relates to YOU — "Mutual" (you follow
 * each other), "Follows you", or "Following" — plus a Follow / Follow back /
 * Following (or Requested for private accounts) button.
 *
 * Reads only what the existing RLS already exposes: accepted `follows` rows and
 * non-blocked `profiles` (blocked profiles are filtered out server-side and the
 * embed comes back null, so those rows are dropped).
 */
import { getSupabase } from './supabase.js';
import { state } from './state.js';
import { icon } from './icons.js';
import { avatarHtml, demoBadge, spinner, toast, showModal } from './ui.js';
import { esc, profileName, profileHandle } from './utils.js';

export const CONNECTION_TABS = [
  { id: 'followers', label: 'Followers' },
  { id: 'following', label: 'Following' },
  { id: 'mutual', label: 'Mutual' }
];

const CARD_COLS = 'id, username, display_name, avatar_url, is_demo, is_private';

/* Pure helpers (also exercised by the tests). */
export function classifyRelation(userId, meId, iFollow, followsMe) {
  if (userId === meId) return 'self';
  if (iFollow && followsMe) return 'mutual';
  if (followsMe) return 'follows_you';
  if (iFollow) return 'following';
  return 'none';
}

export function relationLabel(badge) {
  switch (badge) {
    case 'self': return 'You';
    case 'mutual': return 'Mutual';
    case 'follows_you': return 'Follows you';
    case 'following': return 'Following';
    default: return '';
  }
}

/** Intersection of two profile lists (by id), keeping the first list's order. */
export function mutualPeople(followers, following) {
  const set = new Set((following || []).map((p) => p && p.id).filter(Boolean));
  const seen = new Set();
  const out = [];
  for (const p of followers || []) {
    if (p && p.id && set.has(p.id) && !seen.has(p.id)) {
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

function hintFor(tab, target) {
  const at = '@' + esc(target.username);
  if (tab === 'followers') return `People who follow ${at}.`;
  if (tab === 'following') return `People ${at} follows.`;
  return `People who follow ${at} and are followed back — mutual followers.`;
}

/**
 * Open the connections modal for a profile.
 * @param {object} target  profile row (id, username, display_name, avatar_url, is_private)
 * @param {object} [opts]  { initialTab, onChange }
 */
export function openConnections(target, opts = {}) {
  const sb = getSupabase();
  const me = state.me;
  let tab = CONNECTION_TABS.some((t) => t.id === opts.initialTab) ? opts.initialTab : 'followers';
  let closed = false;
  let loadSeq = 0;
  let loaded = false;

  let followers = []; // accepted followers of target (profiles)
  let following = []; // accepted accounts target follows (profiles)
  let mutuals = [];
  let viewerFollowing = new Set(); // ids I follow (accepted)
  let viewerFollowers = new Set(); // ids who follow me (accepted)
  const viewerPending = new Set(); // ids with my outgoing pending request
  const busy = new Set();

  const listEl = () => document.querySelector('[data-conn-list]');
  const tabsEl = () => document.querySelector('.conn-tabs');

  function badgeFor(person) {
    return classifyRelation(person.id, me.id, viewerFollowing.has(person.id), viewerFollowers.has(person.id));
  }

  function rowHtml(person) {
    const badge = badgeFor(person);
    const label = relationLabel(badge);
    const isSelf = badge === 'self';
    const iFollow = viewerFollowing.has(person.id);
    const pending = viewerPending.has(person.id);
    const action = iFollow
      ? `<button class="btn btn-outline btn-sm following" type="button" data-conn-follow="${esc(person.id)}">${icon('check', 14)} Following</button>`
      : pending
        ? `<button class="btn btn-outline btn-sm requested" type="button" data-conn-follow="${esc(person.id)}">${icon('clock', 14)} Requested</button>`
        : `<button class="btn btn-primary btn-sm" type="button" data-conn-follow="${esc(person.id)}">${badge === 'follows_you' ? `${icon('plus', 14)} Follow back` : `${icon('plus', 14)} Follow`}</button>`;
    return `<div class="conn-row" data-conn-user="${esc(person.id)}" data-badge="${badge}">
      <a class="conn-avatar" href="#/u/${encodeURIComponent(person.username)}" aria-label="${esc(profileName(person))}">${avatarHtml(person, 44)}</a>
      <div class="grow conn-id">
        <a class="conn-name" href="#/u/${encodeURIComponent(person.username)}">${esc(profileName(person))} ${person.is_demo ? demoBadge('Demo') : ''}</a>
        <div class="conn-handle">${esc(profileHandle(person))}</div>
      </div>
      ${label ? `<span class="rel-pill rel-${badge}" data-relation-badge="${badge}">${label}</span>` : ''}
      ${isSelf ? '' : action}
    </div>`;
  }

  function listFor(tabId) {
    if (tabId === 'followers') return followers;
    if (tabId === 'following') return following;
    return mutuals;
  }

  function renderTabs() {
    const el = tabsEl();
    if (!el) return;
    const counts = { followers: followers.length, following: following.length, mutual: mutuals.length };
    el.querySelectorAll('[data-conn-tab]').forEach((b) => {
      const active = b.dataset.connTab === tab;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
      const c = b.querySelector('[data-conn-count]');
      if (c) c.textContent = loaded ? String(counts[b.dataset.connTab] ?? 0) : '';
    });
    const hint = document.querySelector('[data-conn-hint]');
    if (hint) hint.textContent = hintFor(tab, target);
  }

  function renderList() {
    const el = listEl();
    if (!el) return;
    renderTabs();
    if (!loaded) {
      el.innerHTML = `<div class="loading-block">${spinner('Loading people…')}</div>`;
      return;
    }
    const people = listFor(tab);
    if (!people.length) {
      const empty = tab === 'followers'
        ? [`No followers yet`, `When someone follows @${target.username}, they’ll show up here.`]
        : tab === 'following'
          ? [`Not following anyone yet`, `Accounts @${target.username} follows will show up here.`]
          : [`No mutual followers yet`, `People who follow @${target.username} and are followed back will show up here.`];
      el.innerHTML = `<div class="conn-empty"><div class="conn-empty-ic">${icon('users', 28)}</div><div class="bold">${esc(empty[0])}</div><p class="page-sub">${esc(empty[1])}</p></div>`;
      return;
    }
    el.innerHTML = people.map(rowHtml).join('');
  }

  async function load() {
    const seq = ++loadSeq;
    try {
      const [fRes, gRes, outRes, inRes] = await Promise.all([
        sb.from('follows')
          .select(`created_at, follower:profiles!follows_follower_fkey(${CARD_COLS})`)
          .eq('following_id', target.id).eq('status', 'accepted')
          .order('created_at', { ascending: false }).limit(200),
        sb.from('follows')
          .select(`created_at, following:profiles!follows_following_fkey(${CARD_COLS})`)
          .eq('follower_id', target.id).eq('status', 'accepted')
          .order('created_at', { ascending: false }).limit(200),
        sb.from('follows').select('following_id, status').eq('follower_id', me.id),
        sb.from('follows').select('follower_id, status').eq('following_id', me.id)
      ]);
      if (seq !== loadSeq || closed) return;
      if (fRes.error) throw fRes.error;
      if (gRes.error) throw gRes.error;
      if (outRes.error) throw outRes.error;
      if (inRes.error) throw inRes.error;

      const dedupe = (rows, key) => {
        const seen = new Set();
        const out = [];
        for (const r of rows || []) {
          const p = r && r[key];
          if (!p || !p.id || seen.has(p.id)) continue;
          seen.add(p.id);
          out.push(p);
        }
        return out;
      };
      followers = dedupe(fRes.data, 'follower');
      following = dedupe(gRes.data, 'following');
      mutuals = mutualPeople(followers, following);

      viewerFollowing = new Set();
      viewerPending.clear();
      for (const r of outRes.data || []) {
        if (!r || !r.following_id) continue;
        if (r.status === 'accepted') viewerFollowing.add(r.following_id);
        else if (r.status === 'pending') viewerPending.add(r.following_id);
      }
      viewerFollowers = new Set();
      for (const r of inRes.data || []) {
        if (r && r.follower_id && r.status === 'accepted') viewerFollowers.add(r.follower_id);
      }
      // The target's own accepted follows already tell us our own row when viewing ourselves.
      loaded = true;
      renderList();
    } catch (err) {
      console.warn('[connections] load failed', err);
      if (seq !== loadSeq || closed) return;
      loaded = true;
      followers = []; following = []; mutuals = [];
      renderTabs();
      const el = listEl();
      if (el) el.innerHTML = `<div class="conn-empty"><div class="conn-empty-ic">${icon('wifiOff', 28)}</div><div class="bold">Could not load people</div><p class="page-sub">${esc(err?.message || 'Check your connection and try again.')}</p></div>`;
    }
  }

  function personById(id) {
    return followers.find((p) => p.id === id) || following.find((p) => p.id === id) || null;
  }

  async function toggleFollow(person, btn) {
    if (!person || person.id === me.id || busy.has(person.id)) return;
    busy.add(person.id);
    if (btn) btn.disabled = true;
    const wasFollowing = viewerFollowing.has(person.id);
    const wasPending = viewerPending.has(person.id);
    try {
      if (wasFollowing || wasPending) {
        const { error } = await sb.from('follows').delete().eq('follower_id', me.id).eq('following_id', person.id);
        if (error) throw error;
        viewerFollowing.delete(person.id);
        viewerPending.delete(person.id);
        toast(wasFollowing ? `Unfollowed @${person.username}` : 'Follow request cancelled', 'info', 1800);
      } else {
        const status = person.is_private ? 'pending' : 'accepted';
        const { error } = await sb.from('follows').insert({ follower_id: me.id, following_id: person.id, status });
        if (error && error.code !== '23505') throw error;
        if (status === 'accepted') {
          viewerFollowing.add(person.id);
          toast(`You’re now following @${person.username}`, 'success', 1800);
        } else {
          viewerPending.add(person.id);
          toast(`Follow request sent to @${person.username}`, 'success', 2100);
        }
      }
      if (!closed) renderList();
      if (typeof opts.onChange === 'function') {
        try { opts.onChange({ person, following: viewerFollowing.has(person.id) }); } catch { /* ignore */ }
      }
    } catch (err) {
      console.warn('[connections] follow change failed', err);
      toast('Could not update follow. Please try again.', 'error');
      if (btn) btn.disabled = false;
    } finally {
      busy.delete(person.id);
    }
  }

  showModal(
    `<div class="dialog-body conn-dialog">
       <div class="conn-head">
         <div class="grow">
           <h3 class="dialog-title">@${esc(target.username)}</h3>
           <p class="page-sub conn-sub">Followers, following and mutual followers</p>
         </div>
         <button class="icon-btn" type="button" data-conn-close aria-label="Close">${icon('x', 20)}</button>
       </div>
       <div class="conn-tabs" role="tablist" aria-label="Connections">
         ${CONNECTION_TABS.map((t) => `<button class="conn-tab${t.id === tab ? ' active' : ''}" type="button" role="tab" aria-selected="${t.id === tab}" data-conn-tab="${t.id}">${t.label}<span class="conn-count" data-conn-count>${''}</span></button>`).join('')}
       </div>
       <p class="conn-hint" data-conn-hint></p>
       <div class="conn-list" data-conn-list>${`<div class="loading-block">${spinner('Loading people…')}</div>`}</div>
     </div>`,
    {
      className: 'conn-modal',
      onClose: () => { closed = true; },
      onMount: ({ el, close }) => {
        el.addEventListener('click', (e) => {
          if (e.target.closest('[data-conn-close]')) { close(); return; }
          const tabBtn = e.target.closest('[data-conn-tab]');
          if (tabBtn) {
            if (tabBtn.dataset.connTab === tab) return;
            tab = tabBtn.dataset.connTab;
            renderList();
            return;
          }
          const followBtn = e.target.closest('[data-conn-follow]');
          if (followBtn) {
            const id = followBtn.dataset.connFollow;
            toggleFollow(personById(id), followBtn);
          }
        });
        // Captured now: the triggers below query document-wide while the modal is mounted.
        renderTabs();
        load();
      }
    }
  );
}
