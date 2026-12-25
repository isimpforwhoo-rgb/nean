import { getSupabase } from './supabase.js';
import { state, on, emit } from './state.js';
import { icon, butterfly } from './icons.js';
import { avatarHtml, demoBadge, emptyState, spinner, toast } from './ui.js';
import { esc, debounce, profileName, profileHandle, fmtDate } from './utils.js';
import {
  POST_SELECT, decoratePosts, postCardHtml, bindPostInteractions, applyRealtimePostRow, removePostEverywhere, getCachedPost, fetchPost, capsuleDelayMs
} from './posts.js';
import { openEditProfile } from './profile.js';
import { removeDemoData } from './demo.js';
import { pushSupported, notificationPermission, enablePush, disablePush, hasPushSubscription } from './push.js';
import { signOut } from './auth.js';
import { getPrefs, FONT_SCALES, FX_GROUPS, PALETTES, updatePrefs, savePrefs, fxEnabled, reduceLocked } from './prefs.js';
import { getTheme, toggleTheme } from './theme.js';

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */
export async function renderSettings(view) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let blocked = [];
  let followers = [];
  let closeFriends = new Set();
  let closeAvailable = true;
  let pushOn = false;
  let pushBusy = false;
  let cleaned = false;

  const email = state.session?.user?.email || '';
  const supports = pushSupported();
  const permission = notificationPermission();

  function pushSubText() {
    if (!supports) return 'Push notifications aren’t supported in this browser. You’ll still see in-app notifications.';
    if (!pushOn) {
      return permission === 'denied'
        ? 'Notifications are blocked for this site in your browser settings. Allow them there, then turn this on.'
        : 'Get notified about new messages, likes, comments and follows — even when Nean is closed (on supported browsers).';
    }
    return 'Push notifications are on for this device. 🦋';
  }

  function blockedHtml() {
    if (!blocked.length) return `<div class="settings-row" style="color:var(--text-3);font-size:.84rem">You haven’t blocked anyone.</div>`;
    return blocked.map((b) => {
      const p = b.profile;
      return `<div class="blocked-row" data-blocked-id="${esc(b.blocked_id)}">
        ${avatarHtml(p, 36)}
        <div class="settings-text">
          <div class="settings-title">${esc(p ? profileName(p) : 'Unavailable user')} ${p?.is_demo ? demoBadge() : ''}</div>
          <div class="settings-sub">${p ? '@' + esc(p.username) : 'Blocked account'}</div>
        </div>
        <button class="btn btn-outline btn-sm" type="button" data-unblock="${esc(b.blocked_id)}">Unblock</button>
      </div>`;
    }).join('');
  }

  function closeGardenHtml() {
    if (!closeAvailable) {
      return `<div class="settings-row" style="color:var(--text-3);font-size:.84rem">Close garden isn’t switched on yet — run <code>supabase/pass4.sql</code> in your Supabase project’s SQL Editor, then reload.</div>`;
    }
    if (!followers.length) {
      return `<div class="settings-row" style="color:var(--text-3);font-size:.84rem">When someone follows you and you accept, they’ll show up here.</div>`;
    }
    return followers.map((p) => {
      const on = closeFriends.has(p.id);
      return `<div class="close-garden-row" data-close-garden-row="${esc(p.id)}">
        ${avatarHtml(p, 36)}
        <div class="settings-text">
          <div class="settings-title">${esc(profileName(p))} ${p.is_demo ? demoBadge() : ''}</div>
          <div class="settings-sub">@${esc(p.username)}</div>
        </div>
        <button class="switch" type="button" role="switch" aria-checked="${on}" aria-label="Let ${esc(profileName(p))} see close garden stories" data-close-garden-toggle="${esc(p.id)}"></button>
      </div>`;
    }).join('');
  }

  function render() {
    if (cleaned) return;
    const m = state.me;
    const prefs = getPrefs();
    const dark = getTheme() === 'dark';
    const locked = reduceLocked();
    const masterOff = prefs.animations === false;
    view.innerHTML = `
      <div class="page-head">
        <div><h1 class="page-title">Settings</h1><div class="page-sub">Your account, privacy and notifications.</div></div>
      </div>

      <div class="settings-group">
        <div class="settings-row">
          ${avatarHtml(m, 54)}
          <div class="settings-text">
            <div class="settings-title">${esc(profileName(m))}</div>
            <div class="settings-sub">${esc(profileHandle(m))}${email ? `<br />${esc(email)}` : ''}</div>
          </div>
          <button class="btn btn-soft btn-sm" type="button" data-edit-profile>${icon('edit', 15)} Edit</button>
        </div>
        <a class="settings-row" href="#/u/${esc(m.username)}">
          <span class="settings-ic">${icon('user', 20)}</span>
          <span class="settings-text"><span class="settings-title">View my profile</span><span class="settings-sub">See how others see you.</span></span>
          <span class="chev">${icon('forward', 18)}</span>
        </a>
        <a class="settings-row" href="#/saved">
          <span class="settings-ic">${icon('bookmark', 20)}</span>
          <span class="settings-text"><span class="settings-title">Saved posts</span><span class="settings-sub">Everything you’ve tucked away.</span></span>
          <span class="chev">${icon('forward', 18)}</span>
        </a>
      </div>

      <div class="section-title">Appearance</div>
      <div class="settings-group">
        <div class="settings-row settings-row-theme">
          <span class="settings-ic">${icon('palette', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Theme</span>
            <span class="settings-sub">Pick a colour palette — works with light and dark mode.</span>
          </span>
          <div class="theme-picker" role="group" aria-label="Theme">
            ${PALETTES.map((p) => `<button class="theme-pick ${prefs.palette === p.id ? 'active' : ''}" type="button" data-pref-palette="${p.id}" aria-pressed="${prefs.palette === p.id}" title="${esc(p.sub)}"><span class="theme-pick-dots">${p.colors.map((c) => `<i style="background:${c}"></i>`).join('')}</span><span>${esc(p.label)}</span></button>`).join('')}
          </div>
        </div>
        <div class="settings-row">
          <span class="settings-ic">${icon(dark ? 'moon' : 'sun', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Dark mode</span>
            <span class="settings-sub">Switch between the cream daylight palette and the deep-purple night palette.</span>
          </span>
          <button class="switch" type="button" role="switch" aria-checked="${dark}" aria-label="Dark mode" data-pref-theme></button>
        </div>
        <div class="settings-row">
          <span class="settings-ic">${butterfly(20)}</span>
          <span class="settings-text">
            <span class="settings-title">Background butterflies</span>
            <span class="settings-sub">How many pixel butterflies drift behind the app. 0 turns them off.</span>
          </span>
          <span class="pref-range">
            <input type="range" min="0" max="30" step="1" value="${prefs.butterflies}" data-pref-butterflies aria-label="Number of background butterflies" />
            <b data-pref-butterflies-val>${prefs.butterflies}</b>
          </span>
        </div>
        <div class="settings-row">
          <span class="settings-ic">${icon('clock', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Pixel clock: follow real time</span>
            <span class="settings-sub">Off: the sky runs a gentle 12-minute day. On: the sky tint and clock follow your local time.</span>
          </span>
          <button class="switch" type="button" role="switch" aria-checked="${prefs.clockRealtime === true}" aria-label="Pixel clock follows real time" data-pref-realtime></button>
        </div>
        <div class="settings-row">
          <span class="settings-ic">${icon('edit', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Text size</span>
            <span class="settings-sub">Scales the whole interface.</span>
          </span>
          <div class="seg-tabs pref-font-tabs" role="group" aria-label="Text size">
            ${FONT_SCALES.map((f) => `<button class="seg-tab ${prefs.fontScale === f.value ? 'active' : ''}" type="button" data-pref-font="${f.value}" aria-pressed="${prefs.fontScale === f.value}">${esc(f.label)}</button>`).join('')}
          </div>
        </div>
      </div>
      <p class="settings-note">${icon('palette', 14)} Appearance is saved to your account and follows you to other devices.</p>

      <div class="section-title">Effects</div>
      <div class="settings-group fx-groups">
        <div class="settings-row">
          <span class="settings-ic">${icon('sparkles', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Animations &amp; effects</span>
            <span class="settings-sub">Master switch. Off = calm static mode; your group choices below are remembered.</span>
          </span>
          <button class="switch" type="button" role="switch" aria-checked="${!masterOff && !locked}" aria-label="Animations and effects" data-pref-anim ${locked ? 'disabled' : ''}></button>
        </div>
        ${FX_GROUPS.map((g) => {
          const on = fxEnabled(prefs, g.id);
          const disabled = locked || masterOff;
          return `<div class="settings-row fx-row ${on ? '' : 'is-off'}">
            <span class="settings-text">
              <span class="settings-title">${esc(g.label)}</span>
              <span class="settings-sub">${esc(g.sub)}</span>
            </span>
            <button class="switch" type="button" role="switch" aria-checked="${on}" aria-label="${esc(g.label)}" data-fx="${g.id}" ${disabled ? 'disabled' : ''}></button>
          </div>`;
        }).join('')}
        ${locked ? `<div class="settings-row"><span class="settings-text"><span class="settings-sub">Your device asks for reduced motion, so effects are paused and these switches are locked.</span></span></div>` : ''}
      </div>
      <p class="settings-note">${icon('info', 14)} The nine groups cover every animated extra: cursor, transitions, ambience, ambient events, characters, avatar butterfly, interface details, celebrations and weather. Turn any group off to keep the app calm.</p>

      <div class="section-title">Privacy &amp; safety</div>
      <div class="settings-group">
        <div class="settings-row">
          <span class="settings-ic">${icon('lock', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Private account</span>
            <span class="settings-sub">Only approved followers can see your posts and videos. New followers need your approval.</span>
          </span>
          <button class="switch" type="button" role="switch" aria-checked="${!!m.is_private}" aria-label="Private account" data-private-switch></button>
        </div>
        <div class="settings-row" style="align-items:flex-start">
          <span class="settings-ic ok">${icon('shield', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Blocked accounts</span>
            <span class="settings-sub">Blocked people can’t find you, see your posts or message you — and you won’t see them.</span>
          </span>
        </div>
        <div data-blocked-list>${blockedHtml()}</div>
        <div class="settings-row" style="align-items:flex-start">
          <span class="settings-ic">${icon('petal', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Close garden</span>
            <span class="settings-sub">Choose which accepted followers can see stories you mark as <b>Close garden</b>. Everyone else only sees your normal stories and posts.</span>
          </span>
        </div>
        <div data-close-garden-list>${closeGardenHtml()}</div>
      </div>
      <p class="settings-note">${icon('info', 14)} To report a post, comment, message or person, open it and choose <b>Report</b>. Reports are private and reviewed by the Nean team.</p>

      <div class="section-title">Notifications</div>
      <div class="settings-group">
        <div class="settings-row">
          <span class="settings-ic ${pushOn ? 'ok' : ''}">${icon('bell', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">Push notifications</span>
            <span class="settings-sub" data-push-sub>${esc(pushSubText())}</span>
          </span>
          <button class="btn ${pushOn ? 'btn-outline' : 'btn-primary'} btn-sm" type="button" data-push-toggle ${supports ? '' : 'disabled'}>${pushBusy ? '…' : pushOn ? 'Turn off' : 'Turn on'}</button>
        </div>
        <div class="settings-row" style="align-items:flex-start">
          <span class="settings-ic">${icon('chat', 20)}</span>
          <span class="settings-text">
            <span class="settings-title">In-app activity</span>
            <span class="settings-sub">Likes, comments, follows and messages always appear in Activity while Nean is open.</span>
          </span>
        </div>
      </div>

      <div class="section-title">Sample content</div>
      <div class="settings-group">
        <div class="settings-row">
          <span class="settings-ic">${butterfly(20)}</span>
          <span class="settings-text">
            <span class="settings-title">Demo data</span>
            <span class="settings-sub">${state.demoPresent ? 'Sample people, posts, comments and the demo group chat are visible and clearly marked “Demo”.' : 'Demo content has been removed from this workspace.'}</span>
          </span>
          <button class="btn btn-outline btn-sm" type="button" data-remove-demo ${state.demoPresent ? '' : 'disabled'}>${state.demoPresent ? 'Remove' : 'Removed'}</button>
        </div>
      </div>

      <div class="section-title">Session</div>
      <div class="settings-group">
        <button class="settings-row danger" type="button" data-signout>
          <span class="settings-ic warn">${icon('logout', 20)}</span>
          <span class="settings-text"><span class="settings-title">Sign out</span><span class="settings-sub">You’ll need to sign in again on this device.</span></span>
        </button>
      </div>
      <p class="settings-note" style="text-align:center">Nean 🦋 · Made for sharing little moments.<br />Account created ${esc(fmtDate(m.created_at))}</p>`;
  }

  async function loadBlocked() {
    try {
      const { data, error } = await sb
        .from('blocks')
        .select('blocked_id, created_at, profile:profiles!blocks_blocked_fkey(id, username, display_name, avatar_url, is_demo)')
        .eq('blocker_id', me.id)
        .order('created_at', { ascending: false });
      if (error) throw error;
      blocked = data || [];
    } catch (err) {
      console.warn('[settings] blocked load failed', err);
      blocked = [];
    }
    const host = view.querySelector('[data-blocked-list]');
    if (host) host.innerHTML = blockedHtml();
  }

  function paintCloseGarden() {
    const host = view.querySelector('[data-close-garden-list]');
    if (host) host.innerHTML = closeGardenHtml();
  }

  async function loadCloseGarden() {
    try {
      const [{ data: frows, error: ferr }, { data: crows, error: cerr }] = await Promise.all([
        sb.from('follows')
          .select('created_at, follower:profiles!follows_follower_fkey(id, username, display_name, avatar_url, is_demo)')
          .eq('following_id', me.id).eq('status', 'accepted').order('created_at', { ascending: false }).limit(300),
        sb.from('close_garden_friends').select('friend_id').eq('owner_id', me.id)
      ]);
      if (ferr) throw ferr;
      followers = [];
      const seen = new Set();
      for (const r of frows || []) {
        const p = r && r.follower;
        if (!p || !p.id || seen.has(p.id)) continue;
        seen.add(p.id);
        followers.push(p);
      }
      if (cerr) {
        console.warn('[settings] close garden load failed', cerr);
        closeAvailable = false;
        closeFriends = new Set();
      } else {
        closeAvailable = true;
        closeFriends = new Set((crows || []).map((r) => r.friend_id));
      }
    } catch (err) {
      console.warn('[settings] close garden load failed', err);
      followers = [];
      closeFriends = new Set();
    }
    if (!cleaned) paintCloseGarden();
  }

  const syncButterflies = debounce((n) => { updatePrefs(sb, me, { butterflies: n }); }, 350);

  function onInput(e) {
    if (!(e.target instanceof Element)) return;
    const range = e.target.closest('[data-pref-butterflies]');
    if (!range) return;
    const n = Math.max(0, Math.min(30, Number(range.value) || 0));
    const label = view.querySelector('[data-pref-butterflies-val]');
    if (label) label.textContent = String(n);
    savePrefs({ butterflies: n });
    syncButterflies(n);
  }
  view.addEventListener('input', onInput);

  async function onClick(e) {
    const palBtn = e.target.closest('[data-pref-palette]');
    if (palBtn) {
      const id = palBtn.dataset.prefPalette;
      if (PALETTES.some((p) => p.id === id)) {
        await updatePrefs(sb, me, { palette: id });
        render();
      }
      return;
    }
    const fxSw = e.target.closest('[data-fx]');
    if (fxSw) {
      if (reduceLocked() || getPrefs().animations === false) return;
      const id = fxSw.dataset.fx;
      const nextFx = { ...getPrefs().fx, [id]: fxSw.getAttribute('aria-checked') !== 'true' };
      await updatePrefs(sb, me, { fx: nextFx });
      render();
      return;
    }
    const themeSw = e.target.closest('[data-pref-theme]');
    if (themeSw) {
      toggleTheme();
      render();
      return;
    }
    const animSw = e.target.closest('[data-pref-anim]');
    if (animSw) {
      const next = animSw.getAttribute('aria-checked') !== 'true';
      animSw.setAttribute('aria-checked', String(next));
      await updatePrefs(sb, me, { animations: next });
      toast(next ? 'Animations on' : 'Calm mode on — animations off', 'info', 1800);
      return;
    }
    const realtimeSw = e.target.closest('[data-pref-realtime]');
    if (realtimeSw) {
      const next = realtimeSw.getAttribute('aria-checked') !== 'true';
      realtimeSw.setAttribute('aria-checked', String(next));
      await updatePrefs(sb, me, { clockRealtime: next });
      toast(next ? 'Sky and clock now follow real time' : 'Sky runs a 12-minute day', 'info', 2000);
      return;
    }
    const fontBtn = e.target.closest('[data-pref-font]');
    if (fontBtn) {
      await updatePrefs(sb, me, { fontScale: Number(fontBtn.dataset.prefFont) });
      render();
      return;
    }
    const editBtn = e.target.closest('[data-edit-profile]');
    if (editBtn) {
      openEditProfile(() => render());
      return;
    }
    const priv = e.target.closest('[data-private-switch]');
    if (priv) {
      const next = priv.getAttribute('aria-checked') !== 'true';
      priv.setAttribute('aria-checked', String(next));
      try {
        const now = new Date().toISOString();
        const { error } = await sb.from('profiles').update({ is_private: next, updated_at: now }).eq('id', me.id);
        if (error) throw error;
        state.me.is_private = next;
        emit('me:changed');
        toast(next ? 'Your account is now private' : 'Your account is now public', 'success', 2000);
      } catch (err) {
        console.warn('[settings] privacy failed', err);
        priv.setAttribute('aria-checked', String(!next));
        toast('Could not update your privacy setting. Try again.', 'error');
      }
      return;
    }
    const closeSw = e.target.closest('[data-close-garden-toggle]');
    if (closeSw) {
      const id = closeSw.dataset.closeGardenToggle;
      const next = closeSw.getAttribute('aria-checked') !== 'true';
      closeSw.disabled = true;
      try {
        if (next) {
          const { error } = await sb.from('close_garden_friends').insert({ owner_id: me.id, friend_id: id });
          if (error) throw error;
          closeFriends.add(id);
        } else {
          const { error } = await sb.from('close_garden_friends').delete().eq('owner_id', me.id).eq('friend_id', id);
          if (error) throw error;
          closeFriends.delete(id);
        }
        emit('close-garden:changed');
        toast(next ? 'Added to your close garden' : 'Removed from your close garden', 'success', 1800);
      } catch (err) {
        console.warn('[settings] close garden toggle failed', err);
        const missing = err?.code === 'PGRST205' || err?.code === '42P01' || /close_garden_friends|does not exist|schema cache/i.test(String(err?.message || ''));
        toast(missing ? 'Close garden isn’t switched on yet — run supabase/pass4.sql.' : 'Could not update your close garden. Try again.', 'error', 3200);
      }
      if (!cleaned) paintCloseGarden();
      return;
    }
    const unblock = e.target.closest('[data-unblock]');
    if (unblock) {
      const id = unblock.dataset.unblock;
      unblock.disabled = true;
      try {
        const { error } = await sb.from('blocks').delete().eq('blocker_id', me.id).eq('blocked_id', id);
        if (error) throw error;
        blocked = blocked.filter((b) => b.blocked_id !== id);
        const host = view.querySelector('[data-blocked-list]');
        if (host) host.innerHTML = blockedHtml();
        toast('Account unblocked', 'success', 1800);
        emit('feed:refresh');
      } catch (err) {
        console.warn('[settings] unblock failed', err);
        unblock.disabled = false;
        toast('Could not unblock that account. Try again.', 'error');
      }
      return;
    }
    const pushBtn = e.target.closest('[data-push-toggle]');
    if (pushBtn) {
      if (pushBusy) return;
      pushBusy = true;
      render();
      try {
        if (pushOn) {
          const res = await disablePush();
          if (!res.ok) toast(res.reason || 'Could not turn off push notifications.', 'error');
          else toast('Push notifications turned off', 'info', 2000);
          pushOn = false;
        } else {
          const res = await enablePush();
          if (res.ok) {
            pushOn = true;
            toast('Push notifications are on 🦋', 'success', 2200);
          } else {
            toast(res.reason || 'Could not turn on push notifications.', 'error', 4200);
          }
        }
      } finally {
        pushBusy = false;
        render();
      }
      return;
    }
    if (e.target.closest('[data-remove-demo]')) {
      const done = await removeDemoData();
      if (done) render();
      return;
    }
    if (e.target.closest('[data-signout]')) {
      try {
        await signOut();
      } finally {
        emit('auth:signedout');
      }
    }
  }

  view.addEventListener('click', onClick);

  unsubs.push(
    on('rt:blocks', () => loadBlocked()),
    on('rt:close_garden_friends', () => loadCloseGarden()),
    on('rt:follows', () => loadCloseGarden()),
    on('demo:changed', () => render()),
    on('me:changed', () => render())
  );

  view._cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    unsubs.forEach((u) => u());
    view.removeEventListener('click', onClick);
    view.removeEventListener('input', onInput);
  };

  render();
  loadBlocked();
  loadCloseGarden();
  if (supports) {
    hasPushSubscription().then((on) => {
      if (cleaned) return;
      if (on !== pushOn) {
        pushOn = on;
        state.pushActive = on;
        render();
      }
    });
  }
}

/* ------------------------------------------------------------------ */
/* Saved posts                                                         */
/* ------------------------------------------------------------------ */
export async function renderSaved(view) {
  const sb = getSupabase();
  const me = state.me;
  const unsubs = [];
  let seq = 0;

  view.innerHTML = `
    <div class="page-head">
      <div><h1 class="page-title">Saved</h1><div class="page-sub">Posts you’ve tucked away to revisit.</div></div>
    </div>
    <div class="feed" data-saved-feed>
      <div class="skeleton sk-post"></div>
      <div class="skeleton sk-post" style="height: 280px"></div>
    </div>`;

  const feedEl = view.querySelector('[data-saved-feed]');

  bindPostInteractions(feedEl, {
    onPostChanged: () => reload(),
    onPostDeleted: () => reload()
  });

  async function reload() {
    const mySeq = ++seq;
    try {
      const { data, error } = await sb
        .from('saved_posts')
        .select('created_at, post:posts!saved_posts_post_fkey(*, author:profiles!posts_author_fkey(id, username, display_name, avatar_url, is_demo), media:post_media(*))')
        .eq('user_id', me.id)
        .order('created_at', { ascending: false })
        .limit(80);
      if (error) throw error;
      if (mySeq !== seq) return;
      const posts = (data || []).map((row) => row.post).filter(Boolean);
      await decoratePosts(posts);
      if (mySeq !== seq) return;
      for (const p of posts) p.saved = true;
      if (!posts.length) {
        feedEl.innerHTML = emptyState('bookmark', 'Nothing saved yet', 'Tap the bookmark on any post to keep it here for later.', `<a class="btn btn-primary" href="#/home">${icon('home', 18)} Browse your feed</a>`);
        return;
      }
      feedEl.innerHTML = posts.map((p) => postCardHtml(p)).join('');
    } catch (err) {
      console.warn('[saved] load failed', err);
      if (mySeq !== seq) return;
      feedEl.innerHTML = emptyState('wifiOff', 'Could not load saved posts', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-saved>${icon('refresh', 18)} Try again</button>`);
      feedEl.querySelector('[data-retry-saved]')?.addEventListener('click', () => reload());
    }
  }

  const reloadSoon = debounce(reload, 260);
  unsubs.push(
    on('rt:saved_posts', () => reloadSoon()),
    on('rt:posts', (p) => {
      if (!p) return;
      if (p.eventType === 'UPDATE' && p.new) {
        applyRealtimePostRow(p.new);
      } else if (p.eventType === 'DELETE' && p.old) {
        removePostEverywhere(p.old.id);
        reloadSoon();
      }
    }),
    on('demo:changed', () => reloadSoon())
  );

  view._cleanup = () => unsubs.forEach((u) => u());
  await reload();
}

/* ------------------------------------------------------------------ */
/* Single post permalink                                               */
/* ------------------------------------------------------------------ */
export async function renderPostView(view, postId) {
  const unsubs = [];
  let post = null;
  let seq = 0;
  let deleted = false;
  let capsuleTimer = 0;

  function scheduleCapsule() {
    clearTimeout(capsuleTimer);
    capsuleTimer = 0;
    const delay = capsuleDelayMs(post);
    if (delay == null) return;
    const wait = Math.min(Math.max(delay + 120, 320), 2147483000);
    capsuleTimer = setTimeout(() => {
      capsuleTimer = 0;
      if (post && post.id === postId) reload();
    }, wait);
  }

  view.innerHTML = `
    <div class="single-post">
      <div class="page-head" style="margin-bottom:10px">
        <a class="btn btn-soft btn-sm" href="#/home">${icon('back', 16)} Back</a>
        <span class="page-sub" style="margin:0">Post</span>
      </div>
      <div data-single-post><div class="skeleton sk-post"></div></div>
    </div>`;
  const host = view.querySelector('[data-single-post]');

  bindPostInteractions(host, {
    onPostChanged: () => reload(),
    onPostDeleted: () => {
      deleted = true;
      renderMissing('This post was deleted', 'The moment you’re looking for is no longer here.');
    }
  });

  function renderMissing(title, text) {
    host.innerHTML = emptyState('camera', title, text, `<a class="btn btn-primary" href="#/home">${icon('home', 18)} Back to feed</a>`);
  }

  async function reload() {
    const mySeq = ++seq;
    try {
      const data = await fetchPost(postId);
      if (mySeq !== seq) return;
      if (!data) {
        post = null;
        renderMissing('Post not available', 'It may have been deleted, or you need to follow its author to see it.');
        return;
      }
      post = data;
      host.innerHTML = postCardHtml(post);
      scheduleCapsule();
    } catch (err) {
      console.warn('[post] load failed', err);
      if (mySeq !== seq) return;
      host.innerHTML = emptyState('wifiOff', 'Could not load this post', err?.message || 'Check your connection and try again.', `<button class="btn btn-primary" type="button" data-retry-post>${icon('refresh', 18)} Try again</button>`);
      host.querySelector('[data-retry-post]')?.addEventListener('click', () => reload());
    }
  }

  const reloadSoon = debounce(reload, 260);
  unsubs.push(
    on('rt:posts', (p) => {
      if (!p) return;
      const row = p.eventType === 'DELETE' ? p.old : p.new;
      if (!row || row.id !== postId) return;
      if (p.eventType === 'DELETE') {
        removePostEverywhere(postId);
        renderMissing('This post was deleted', 'The moment you’re looking for is no longer here.');
        return;
      }
      if (p.eventType === 'UPDATE') {
        applyRealtimePostRow(p.new);
        const cached = getCachedPost(postId);
        if (cached) post = cached;
        else reloadSoon();
      } else if (p.eventType === 'INSERT') {
        reloadSoon();
      }
    }),
    on('rt:post_media', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (row && row.post_id === postId) reloadSoon();
    }),
    on('rt:post_likes', (p) => {
      const row = p?.eventType === 'DELETE' ? p.old : p.new;
      if (row && row.post_id === postId) reloadSoon();
    }),
    on('rt:blocks', () => reloadSoon())
  );

  view._cleanup = () => {
    clearTimeout(capsuleTimer);
    unsubs.forEach((u) => u());
  };
  await reload();
  void deleted;
  void POST_SELECT;
}
