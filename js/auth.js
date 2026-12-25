import { getSupabase, resetSupabase, isTestClient } from './supabase.js';
import { getConfig, saveConfig, isConfigured } from './config.js';
import { icon, brandMark, butterfly } from './icons.js';
import { esc, sleep } from './utils.js';
import { toast } from './ui.js';
import { birthdaySelectsHtml, readBirthday, deviceTimezone } from './birthday.js';

const USERNAME_RE = /^[a-z0-9_.]{3,24}$/;

let handlers = { onSignedIn: null, onPreview: null };

export function setAuthHandlers(h) {
  if (h && typeof h.onSignedIn === 'function') handlers.onSignedIn = h.onSignedIn;
  if (h && typeof h.onPreview === 'function') handlers.onPreview = h.onPreview;
}

function authErrorMessage(err) {
  const msg = String(err?.message || err || 'Something went wrong').toLowerCase();
  if (msg.includes('invalid login credentials')) return 'Email or password is incorrect.';
  if (msg.includes('email not confirmed')) return 'Please confirm your email first — check your inbox for the link.';
  if (msg.includes('user already registered') || msg.includes('already been registered')) return 'That email already has an account. Try signing in instead.';
  if (msg.includes('password should be at least')) return 'Password must be at least 6 characters.';
  if (msg.includes('unable to validate email') || msg.includes('invalid email')) return 'That email address doesn’t look right.';
  if (msg.includes('rate limit') || msg.includes('too many')) return 'Too many attempts — please wait a minute and try again.';
  if (msg.includes('signups not allowed') || msg.includes('signup is disabled')) return 'New sign-ups are currently disabled on this project.';
  if (msg.includes('failed to fetch') || msg.includes('networkerror') || msg.includes('load failed')) return 'Could not reach the server. Check your connection and the project URL.';
  return err?.message || 'Something went wrong. Please try again.';
}

/* ------------------------------------------------------------------ */
/* Setup screen (no Supabase project configured yet)                   */
/* ------------------------------------------------------------------ */
function setupHtml() {
  const cfg = getConfig();
  return `
  <div class="auth-wrap">
    ${heroHtml()}
    <section class="auth-panel">
      <div class="auth-card">
        <h2>Connect your project</h2>
        <p class="auth-lead">Nean needs a free Supabase project for accounts, posts, chats and media. Paste your project credentials below — they stay in this browser.</p>
        <ol class="setup-steps">
          <li>Create a project at <a href="https://supabase.com/dashboard" target="_blank" rel="noopener">supabase.com/dashboard</a>.</li>
          <li>Open <b>SQL Editor</b> and run the whole <code>supabase/schema.sql</code> file from this app’s folder.</li>
          <li>In <b>Project Settings → API</b>, copy the <b>Project URL</b> and the <b>anon / publishable key</b>.</li>
          <li>Paste them here and you’re in. 🦋</li>
        </ol>
        <form id="setup-form" class="auth-form" novalidate>
          <div class="auth-error" id="setup-error" role="alert"></div>
          <div class="field">
            <label class="field-label" for="setup-url">Project URL</label>
            <input class="input" id="setup-url" name="url" type="url" inputmode="url" autocomplete="url" placeholder="https://your-project.supabase.co" value="${esc(cfg.url)}" required />
          </div>
          <div class="field">
            <label class="field-label" for="setup-key">Anon / publishable key</label>
            <input class="input" id="setup-key" name="key" type="text" autocomplete="off" spellcheck="false" placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6..." value="${esc(cfg.key)}" required />
            <p class="field-hint">This key is designed to be public — the database’s security rules protect everyone’s data.</p>
          </div>
          <div class="field">
            <label class="field-label" for="setup-vapid">Web Push public key <span class="muted">(optional)</span></label>
            <input class="input" id="setup-vapid" name="vapid" type="text" autocomplete="off" spellcheck="false" placeholder="Only needed for background notifications" value="${esc(cfg.vapid)}" />
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit">${icon('sparkles', 18)} Save &amp; continue</button>
        </form>
        <p class="auth-foot">Prefer to ship pre-configured? Put the same values in <code>config.js</code> and this screen won’t appear.</p>
        <p class="auth-foot"><button class="text-btn" type="button" id="preview-btn">Preview the design — no account needed</button></p>
      </div>
    </section>
  </div>`;
}

function heroHtml() {
  return `
  <aside class="auth-hero">
    <div class="auth-hero-butterflies" aria-hidden="true">
      <span class="ab">${butterfly(44)}</span><span class="ab">${butterfly(70)}</span><span class="ab">${butterfly(34)}</span>
    </div>
    <div class="auth-hero-inner">
      <div class="brand">${brandMark(46)}<span class="brand-name">Nean <em>🦋</em></span></div>
      <h1>Share moments.<br />Spread butterfly likes.</h1>
      <p>Photos, short videos and real-time chats with the people you love — voice notes, reactions and all.</p>
      <div class="auth-features">
        <span class="auth-feature">${icon('image', 15)} Photos &amp; short videos</span>
        <span class="auth-feature">${butterfly(15)} Butterfly likes</span>
        <span class="auth-feature">${icon('chat', 15)} Real-time DMs &amp; groups</span>
        <span class="auth-feature">${icon('mic', 15)} Voice notes</span>
        <span class="auth-feature">${icon('lock', 15)} Private accounts</span>
      </div>
    </div>
  </aside>`;
}

/* ------------------------------------------------------------------ */
/* Auth screen                                                         */
/* ------------------------------------------------------------------ */
function authHtml(mode = 'login') {
  const isLogin = mode === 'login';
  return `
  <div class="auth-wrap">
    ${heroHtml()}
    <section class="auth-panel">
      <div class="auth-card" id="auth-card">
        <h2 id="auth-title">${isLogin ? 'Welcome back' : 'Join Nean'}</h2>
        <p class="auth-lead" id="auth-lead">${isLogin ? 'Sign in to see what your people have been sharing.' : 'Create your account — it takes about ten seconds.'}</p>
        <div class="auth-tabs" role="tablist">
          <button class="auth-tab ${isLogin ? 'active' : ''}" data-mode="login" role="tab" aria-selected="${isLogin}" type="button">Sign in</button>
          <button class="auth-tab ${!isLogin ? 'active' : ''}" data-mode="signup" role="tab" aria-selected="${!isLogin}" type="button">Create account</button>
        </div>
        <div class="auth-error" id="auth-error" role="alert"></div>
        <div class="auth-notice" id="auth-notice" role="status"></div>
        <form class="auth-form" id="auth-form" novalidate>
          ${isLogin ? '' : `
          <div class="field">
            <label class="field-label" for="su-name">Display name</label>
            <input class="input" id="su-name" name="display_name" type="text" maxlength="60" autocomplete="name" placeholder="Mia Luna" required />
          </div>
          <div class="field">
            <label class="field-label" for="su-username">Username</label>
            <input class="input" id="su-username" name="username" type="text" maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="mia.luna" required />
            <p class="field-hint">3–24 characters: lowercase letters, numbers, dots or underscores.</p>
          </div>
          <div class="field">
            <label class="field-label">Birthday <span class="muted">(optional)</span></label>
            <div class="birthday-selects">${birthdaySelectsHtml('su-bday', '', '')}</div>
            <p class="field-hint">Month and day only — for local-time surprises and birthday unlocks. Never shown on your profile.</p>
          </div>`}
          <div class="field">
            <label class="field-label" for="au-email">Email</label>
            <input class="input" id="au-email" name="email" type="email" autocomplete="email" inputmode="email" placeholder="you@example.com" required />
          </div>
          <div class="field">
            <label class="field-label" for="au-password">Password</label>
            <input class="input" id="au-password" name="password" type="password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" minlength="6" placeholder="${isLogin ? 'Your password' : 'At least 6 characters'}" required />
          </div>
          ${isLogin ? `<div class="auth-meta"><button class="text-btn" type="button" id="forgot-btn">Forgot password?</button></div>` : ''}
          <button class="btn btn-primary btn-lg btn-block" type="submit" id="auth-submit">${isLogin ? 'Sign in' : 'Create account'} ${isLogin ? '' : '🦋'}</button>
        </form>
        <p class="auth-foot">By continuing you agree to be kind and respectful to other people here.</p>
        ${isTestClient() ? '' : `<p class="auth-foot"><button class="text-btn muted" type="button" id="reconfigure-btn">Use a different Supabase project</button></p>`}
        <p class="auth-foot"><button class="text-btn" type="button" id="preview-btn">Preview the design — no account needed</button></p>
      </div>
    </section>
  </div>`;
}

function resetHtml() {
  return `
  <div class="auth-wrap">
    ${heroHtml()}
    <section class="auth-panel">
      <div class="auth-card">
        <h2>Choose a new password</h2>
        <p class="auth-lead">You’re signed in through your recovery link. Pick a new password to finish.</p>
        <div class="auth-error" id="auth-error" role="alert"></div>
        <form class="auth-form" id="reset-form" novalidate>
          <div class="field">
            <label class="field-label" for="rp-password">New password</label>
            <input class="input" id="rp-password" name="password" type="password" autocomplete="new-password" minlength="6" placeholder="At least 6 characters" required />
          </div>
          <div class="field">
            <label class="field-label" for="rp-password2">Confirm new password</label>
            <input class="input" id="rp-password2" name="password2" type="password" autocomplete="new-password" minlength="6" placeholder="Same password again" required />
          </div>
          <button class="btn btn-primary btn-lg btn-block" type="submit">Save password &amp; continue</button>
        </form>
      </div>
    </section>
  </div>`;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */
export function renderAuth({ onSignedIn } = {}) {
  setAuthHandlers({ onSignedIn });
  const root = document.getElementById('auth-root');
  if (!root) return;
  root.hidden = false;
  document.getElementById('shell').hidden = true;
  document.body.classList.remove('in-chat');

  const sb = getSupabase();
  if (!sb) {
    root.innerHTML = setupHtml();
    bindSetup(root);
    root.querySelector('#preview-btn')?.addEventListener('click', () => handlers.onPreview?.());
    return;
  }
  showMode('login');
}

function showMode(mode) {
  const root = document.getElementById('auth-root');
  root.innerHTML = authHtml(mode);
  root.querySelector('#preview-btn')?.addEventListener('click', () => handlers.onPreview?.());
  const sb = getSupabase();
  let errorEl = root.querySelector('#auth-error');
  let noticeEl = root.querySelector('#auth-notice');
  const showError = (m) => {
    errorEl.textContent = m;
    errorEl.classList.add('show');
    noticeEl.classList.remove('show');
  };
  const showNotice = (m) => {
    noticeEl.innerHTML = m;
    noticeEl.classList.add('show');
    errorEl.classList.remove('show');
  };

  root.querySelectorAll('.auth-tab').forEach((tab) => {
    tab.addEventListener('click', () => showMode(tab.dataset.mode));
  });

  root.querySelector('#reconfigure-btn')?.addEventListener('click', () => {
    root.innerHTML = setupHtml();
    bindSetup(root);
  });

  root.querySelector('#forgot-btn')?.addEventListener('click', async () => {
    const email = root.querySelector('#au-email').value.trim();
    if (!email) {
      showError('Enter your email above first, then tap “Forgot password?” again.');
      root.querySelector('#au-email').focus();
      return;
    }
    try {
      const redirectTo = `${location.origin}${location.pathname}`;
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw error;
      showNotice(`Password reset link sent to <b>${esc(email)}</b>. Open it on this device to choose a new password.`);
    } catch (err) {
      showError(authErrorMessage(err));
    }
  });

  const form = root.querySelector('#auth-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.classList.remove('show');
    noticeEl.classList.remove('show');
    const submit = root.querySelector('#auth-submit');
    const data = new FormData(form);
    const email = String(data.get('email') || '').trim();
    const password = String(data.get('password') || '');

    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return showError('Enter a valid email address.');
    if (!password) return showError('Enter your password.');
    if (mode === 'signup') {
      const displayName = String(data.get('display_name') || '').trim();
      const username = String(data.get('username') || '').trim().toLowerCase();
      if (!displayName) return showError('Add a display name so friends recognise you.');
      if (!USERNAME_RE.test(username)) return showError('Usernames need 3–24 characters: lowercase letters, numbers, dots or underscores only.');
      if (password.length < 6) return showError('Password must be at least 6 characters.');
      const bday = readBirthday(data.get('birthday_month'), data.get('birthday_day'));
      if (bday.error) return showError(bday.error);
      const meta = { username, display_name: displayName, timezone: deviceTimezone() };
      if (bday.month != null) { meta.birthday_month = bday.month; meta.birthday_day = bday.day; }
      submit.disabled = true;
      submit.innerHTML = 'Creating account…';
      try {
        const { data: res, error } = await sb.auth.signUp({
          email,
          password,
          options: {
            data: meta,
            emailRedirectTo: `${location.origin}${location.pathname}`
          }
        });
        if (error) throw error;
        if (res && res.session) {
          if (handlers.onSignedIn) handlers.onSignedIn(res.session);
          return;
        }
        showNotice(`Almost there! We sent a confirmation link to <b>${esc(email)}</b>. Open it, then sign in here.`);
        form.reset();
      } catch (err) {
        showError(authErrorMessage(err));
      } finally {
        submit.disabled = false;
        submit.innerHTML = 'Create account 🦋';
      }
      return;
    }

    // login
    submit.disabled = true;
    submit.innerHTML = 'Signing in…';
    try {
      const { data: res, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      if (handlers.onSignedIn && res?.session) handlers.onSignedIn(res.session);
    } catch (err) {
      showError(authErrorMessage(err));
    } finally {
      submit.disabled = false;
      submit.innerHTML = 'Sign in';
    }
  });
}

function bindSetup(root) {
  const form = root.querySelector('#setup-form');
  const errorEl = root.querySelector('#setup-error');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    errorEl.classList.remove('show');
    const data = new FormData(form);
    const url = String(data.get('url') || '').trim().replace(/\/+$/, '');
    const key = String(data.get('key') || '').trim();
    const vapid = String(data.get('vapid') || '').trim();
    const fail = (m) => {
      errorEl.textContent = m;
      errorEl.classList.add('show');
    };
    if (!/^https?:\/\//i.test(url)) return fail('Project URL should start with https:// (for example https://abcd.supabase.co).');
    if (key.length < 20) return fail('That doesn’t look like a Supabase anon key. Copy the full value from Project Settings → API.');
    saveConfig({ url, key, vapid });
    resetSupabase();
    location.reload();
  });
}

/** Shows the "choose a new password" screen after a recovery link. */
export function showResetPassword() {
  const root = document.getElementById('auth-root');
  if (!root) return;
  root.hidden = false;
  document.getElementById('shell').hidden = true;
  root.innerHTML = resetHtml();
  const sb = getSupabase();
  const errorEl = root.querySelector('#auth-error');
  root.querySelector('#reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.classList.remove('show');
    const p1 = root.querySelector('#rp-password').value;
    const p2 = root.querySelector('#rp-password2').value;
    if (p1.length < 6) {
      errorEl.textContent = 'Password must be at least 6 characters.';
      errorEl.classList.add('show');
      return;
    }
    if (p1 !== p2) {
      errorEl.textContent = 'Those passwords don’t match.';
      errorEl.classList.add('show');
      return;
    }
    try {
      const { error } = await sb.auth.updateUser({ password: p1 });
      if (error) throw error;
      toast('Password updated. Welcome back!', 'success');
      const { data } = await sb.auth.getSession();
      if (data?.session && handlers.onSignedIn) handlers.onSignedIn(data.session);
    } catch (err) {
      errorEl.textContent = authErrorMessage(err);
      errorEl.classList.add('show');
    }
  });
}

/** Full-page loading splash used while the app boots. */
export function renderSplash() {
  const root = document.getElementById('auth-root');
  if (!root) return;
  root.hidden = false;
  document.getElementById('shell').hidden = true;
  root.innerHTML = `
    <div class="auth-wrap">
      ${heroHtml()}
      <section class="auth-panel">
        <div class="auth-card" style="text-align:center">
          <div class="spinner lg" style="margin: 6px auto 14px"></div>
          <h2>Waking the butterflies…</h2>
          <p class="auth-lead" style="margin-bottom:0">Loading your feed, chats and notifications.</p>
        </div>
      </section>
    </div>`;
}

export async function signOut() {
  const sb = getSupabase();
  try {
    await sleep(10);
    await sb.auth.signOut();
  } catch (err) {
    console.warn('[auth] signOut failed', err);
  }
}
