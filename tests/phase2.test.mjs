#!/usr/bin/env node
/*
 * NEAN — Phase 2 UI tests.
 * Covers:
 *   • Weather visuals: deterministic shared weather by UTC slot + local season,
 *     actual canvas rain/snow/petal drawing, the Weather settings toggle,
 *     hidden-tab pause, phone defaults (lighter/off) and reduce-motion lock.
 *   • Followers / Following / Mutual followers: clickable profile stats, the
 *     connections modal tabs, per-row relationship badges ("Mutual",
 *     "Follows you", "Following", "You"), follow / follow-back / unfollow from
 *     the list, private-account follow requests, header relation pills, and
 *     empty states.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const PORT = Number(process.env.PHASE2_PORT) || 5203;
const BRAVE = process.env.BRAVE_PATH || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';

/* ---------- Small helpers ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeout = 9000) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(60);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? ' (' + lastErr.message + ')' : ''}`);
}
async function waitToast(page, contains, timeout = 8000) {
  return until(async () => {
    const texts = await page.locator('#toasts .toast-msg').allTextContents();
    return texts.find((t) => t.includes(contains)) || null;
  }, `toast containing "${contains}"`, timeout);
}
async function go(page, hash, readySelector) {
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (readySelector) await page.waitForSelector(readySelector, { state: 'visible', timeout: 10000 });
  else await sleep(300);
}
async function openApp(browser, contextOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 }, ...contextOpts });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript({ path: path.join(ROOT, 'tests', 'mock-client.js') });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-tab[data-mode="signup"]', { state: 'visible', timeout: 15000 });
  return { ctx, page, errors };
}
async function signup(page, { name, username, email }) {
  await page.click('.auth-tab[data-mode="signup"]');
  await page.fill('#su-name', name);
  await page.fill('#su-username', username);
  await page.fill('#au-email', email);
  await page.fill('#au-password', 'secret123');
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash.includes('#/home') && !!document.querySelector('[data-quick-compose]'), null, { timeout: 15000 });
  await page.waitForTimeout(500);
}
const wsnap = (page) => page.evaluate(() => window.__papillon.fx.weather.snapshot());

/* ---------- Server + browser ---------- */
const server = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore'
});
await sleep(800);
const browser = await chromium.launch({ executablePath: BRAVE, headless: true });

let pass = 0, fail = 0;
const failures = [];
const errorBuckets = [];
async function run(name, fn) {
  try {
    const info = await fn();
    pass++;
    console.log('PASS ' + name + (info ? ' ' + JSON.stringify(info) : ''));
  } catch (e) {
    fail++;
    failures.push(name);
    console.log('FAIL ' + name + ' — ' + (e && e.message ? e.message : e));
    if (e && e.stack) console.log(e.stack.split('\n').slice(1, 5).join('\n'));
  }
}

const C = {};

try {
  /* ================================================================== */
  /* Weather: pure model                                                */
  /* ================================================================== */
  const main = await openApp(browser);
  const p = main.page;
  C.ctx = main.ctx; C.p = p;
  errorBuckets.push({ name: 'main', errors: main.errors });

  await run('weather model: seasons by real local month, deterministic shared 30-minute slots', async () => {
    const res = await p.evaluate(async () => {
      const w = await import('/js/weather.js');
      const seasons = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((m) => w.seasonForMonth(m));
      const t = new Date('2026-03-10T12:10:00Z');
      const a = w.weatherAt(t);
      const b = w.weatherAt(t.getTime());
      const c = w.weatherAt('2026-03-10T12:10:00Z');
      const sameSlot = w.weatherAt('2026-03-10T12:29:59Z');
      const nextSlot = w.weatherAt('2026-03-10T12:30:00Z');
      // Scan a year of slots: every kind must occur, intensity must stay in range.
      const kinds = { clear: 0, rain: 0, snow: 0, petals: 0 };
      const seasonsSeen = {};
      let minI = 9, maxI = 0;
      for (let i = 0; i < 4400; i++) {
        const d = new Date(Date.UTC(2026, 0, 1) + i * 125 * 60000); // 2h05 steps → a full year of slots
        const x = w.weatherAt(d);
        kinds[x.kind] += 1;
        seasonsSeen[x.season] = (seasonsSeen[x.season] || 0) + 1;
        if (x.kind === 'clear') {
          if (x.intensity !== 0) throw new Error('clear weather must have zero intensity');
        } else {
          minI = Math.min(minI, x.intensity);
          maxI = Math.max(maxI, x.intensity);
        }
        if (x.kind === 'snow' && x.season !== 'winter') throw new Error('snow outside winter');
      }
      return { seasons, a, b, c, sameSlot, nextSlot, kinds, seasonsSeen, minI, maxI };
    });
    assert.deepEqual(res.seasons, ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter']);
    assert.deepEqual(res.a, res.b, 'Date and epoch ms give the same weather');
    assert.deepEqual(res.a, res.c, 'ISO string gives the same weather');
    assert.equal(res.a.slot, res.sameSlot.slot, 'same 30-minute slot → same slot id');
    assert.equal(res.nextSlot.slot, res.a.slot + 1, 'next 30-minute slot increments');
    assert.ok(res.a.label && res.a.seasonLabel);
    for (const k of ['clear', 'rain', 'snow', 'petals']) assert.ok(res.kinds[k] > 20, `kind ${k} occurs (${res.kinds[k]})`);
    assert.deepEqual(Object.keys(res.seasonsSeen).sort(), ['autumn', 'spring', 'summer', 'winter']);
    assert.ok(res.minI >= 0.55 && res.maxI <= 1.0, `precipitation intensity in 0.55–1.0 (${res.minI}–${res.maxI})`);
    return { kinds: res.kinds, seasons: res.seasonsSeen };
  });

  /* ================================================================== */
  /* Context 1 — desktop: weather layer + connections                   */
  /* ================================================================== */
  await run('signup: weather layer is live on desktop and matches the shared model', async () => {
    await signup(p, { name: 'Ava Stone', username: 'ava.stone', email: 'ava@example.com' });
    const { id } = await p.evaluate(() => ({ id: window.__papillonMock.me() }));
    C.me = id;
    const s = await wsnap(p);
    const nat = await p.evaluate(() => window.__papillon.fx.weather.at(Date.now()));
    assert.equal(s.live, true);
    assert.equal(s.enabled, true, 'weather group default on desktop');
    assert.equal(s.source, 'natural');
    assert.equal(s.season, nat.season);
    assert.ok(['clear', 'rain', 'snow', 'petals'].includes(s.kind));
    assert.equal(s.kind, nat.kind, 'runtime matches pure weatherAt for the same slot');
    assert.equal(await p.locator('canvas.fx-weather').count(), 1);
    assert.equal(await p.locator('[data-nean-weather]').count(), 2, 'sidebar + topbar chips');
    return { natural: s.kind, season: s.season };
  });

  await run('rain, snow and petals draw real particles on a background-only canvas', async () => {
    const counts = {};
    for (const kind of ['rain', 'snow', 'petals']) {
      const setOk = await p.evaluate((k) => window.__papillon.fx.weather.set(k), kind);
      assert.equal(setOk, true);
      await until(async () => (await wsnap(p)).frames > 3, `${kind} frames`);
      const s = await wsnap(p);
      assert.equal(s.kind, kind);
      assert.equal(s.source, 'forced');
      assert.equal(s.on, true);
      assert.equal(s.running, true);
      assert.equal(s.canvasShown, true);
      assert.ok(s.particles > 5, `${kind} spawned particles (${s.particles})`);
      assert.equal(s.chips, 2, 'sidebar + topbar weather chip shown');
      counts[kind] = s.particles;

      const dom = await p.evaluate(() => {
        const c = document.querySelector('canvas.fx-weather');
        const cs = getComputedStyle(c);
        const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        let lit = 0;
        for (let i = 3; i < data.length; i += 4 * 53) if (data[i] > 0) lit++;
        const chip = [...document.querySelectorAll('[data-nean-weather]')].find((e) => !e.hidden);
        const shell = document.getElementById('shell');
        return {
          cls: c.classList.contains('on'),
          datasetKind: c.dataset.kind,
          bodyCls: document.body.classList.contains('weather-on'),
          bodyWeather: document.body.dataset.weather,
          pe: cs.pointerEvents,
          z: cs.zIndex,
          lit,
          chipText: chip ? chip.textContent.replace(/\s+/g, ' ').trim() : '',
          chipKind: chip ? chip.dataset.kind : '',
          covered: shell.contains(document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2)),
          shellZ: getComputedStyle(shell).zIndex
        };
      });
      assert.equal(dom.cls, true);
      assert.equal(dom.datasetKind, kind);
      assert.equal(dom.bodyCls, true);
      assert.equal(dom.bodyWeather, kind);
      assert.equal(dom.pe, 'none', 'weather canvas never intercepts clicks');
      assert.equal(dom.z, '0');
      assert.equal(dom.shellZ, '1', 'content shell paints above the weather layer');
      assert.equal(dom.covered, true, 'content at the center of the screen still receives pointer events');
      assert.ok(dom.lit > 0, `${kind} actually painted pixels (sampled ${dom.lit})`);
      assert.equal(dom.chipKind, kind);
      const word = { rain: 'Rain', snow: 'Snow', petals: 'Petals' }[kind];
      assert.ok(dom.chipText.includes(word), `chip reads ${word} (${dom.chipText})`);
    }
    // Rain should be denser than petals on the same desktop viewport.
    assert.ok(counts.rain > counts.petals, `rain ${counts.rain} > petals ${counts.petals}`);
    return counts;
  });

  await run('Weather & seasons switch turns the live layer off and back on', async () => {
    await go(p, '#/settings', '[data-fx]');
    const sw = p.locator('[data-fx="weather"]');
    assert.equal(await sw.getAttribute('aria-checked'), 'true');
    await sw.click();
    await p.waitForFunction(() => document.querySelector('[data-fx="weather"]')?.getAttribute('aria-checked') === 'false');
    await until(async () => {
      const s = await wsnap(p);
      return s.enabled === false && s.on === false && s.running === false && s.particles === 0 && s.canvasShown === false;
    }, 'weather layer switched off');
    let s = await wsnap(p);
    assert.equal(s.chips, 0, 'weather chips hidden while the group is off');
    assert.equal(await p.evaluate(() => document.body.classList.contains('weather-on')), false);
    assert.equal(await p.locator('canvas.fx-weather.on').count(), 0);

    await sw.click();
    await p.waitForFunction(() => document.querySelector('[data-fx="weather"]')?.getAttribute('aria-checked') === 'true');
    await until(async () => {
      const x = await wsnap(p);
      return x.enabled === true && x.on === true && x.running === true && x.frames > 2;
    }, 'weather layer back on');
    s = await wsnap(p);
    assert.equal(s.kind, 'petals', 'forced override survives a prefs change');
    assert.equal(s.chips, 2);
    return { toggled: true };
  });

  await run('hidden tabs pause weather; visible tabs resume it', async () => {
    await p.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await sleep(250);
    const hidden = await wsnap(p);
    assert.equal(hidden.hidden, true);
    assert.equal(hidden.running, false, 'animation loop stops in a hidden tab');
    const framesAtHide = hidden.frames;
    await sleep(250);
    const still = await wsnap(p);
    assert.equal(still.frames, framesAtHide, 'no frames are drawn while hidden');

    await p.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await until(async () => {
      const s = await wsnap(p);
      return s.hidden === false && s.running === true && s.frames > framesAtHide + 1;
    }, 'weather resumes when visible');
    await p.evaluate(() => window.__papillon.fx.weather.set(null));
    const auto = await wsnap(p);
    assert.equal(auto.source, 'natural');
    assert.equal(auto.forced, null);
    return { paused: true, resumed: true };
  });

  await run('reduce-motion context keeps weather off and un-animated', async () => {
    const rm = await openApp(browser, { reducedMotion: 'reduce' });
    errorBuckets.push({ name: 'reduce', errors: rm.errors });
    const rp = rm.page;
    const before = await wsnap(rp);
    assert.equal(before.reduced, true);
    assert.equal(before.enabled, false, 'reduce-motion forces the weather group off');
    await rp.evaluate(() => window.__papillon.fx.weather.set('rain'));
    const after = await wsnap(rp);
    assert.equal(after.kind, 'rain');
    assert.equal(after.on, false);
    assert.equal(after.running, false);
    assert.equal(after.particles, 0);
    assert.equal(after.chips, 0);
    assert.equal(await rp.evaluate(() => document.body.classList.contains('no-anim')), true);
    const cssHidden = await rp.evaluate(() => getComputedStyle(document.querySelector('canvas.fx-weather')).display);
    assert.equal(cssHidden, 'none', 'CSS also hides the weather layer under reduce-motion');
    await rm.ctx.close();
    return { locked: true };
  });

  await run('phone context: weather defaults off, lighter particle count once enabled', async () => {
    const phone = await openApp(browser, { viewport: { width: 390, height: 844 }, hasTouch: true });
    errorBuckets.push({ name: 'phone', errors: phone.errors });
    const pp = phone.page;
    const defaults = await pp.evaluate(async () => {
      const prefs = await import('/js/prefs.js');
      return { weather: prefs.defaultFx().weather, coarse: prefs.isCoarsePointer() };
    });
    assert.equal(defaults.coarse, true);
    assert.equal(defaults.weather, false, 'phone defaults keep weather off');
    await signup(pp, { name: 'Pia Phone', username: 'pia.phone', email: 'pia@example.com' });
    await pp.evaluate(() => window.__papillon.fx.weather.set('rain'));
    let s = await wsnap(pp);
    assert.equal(s.enabled, false);
    assert.equal(s.on, false);
    assert.equal(s.particles, 0);
    assert.equal(s.chips, 0);

    await go(pp, '#/settings', '[data-fx]');
    const sw = pp.locator('[data-fx="weather"]');
    assert.equal(await sw.getAttribute('aria-checked'), 'false');
    await sw.click();
    await pp.waitForFunction(() => document.querySelector('[data-fx="weather"]')?.getAttribute('aria-checked') === 'true');
    await until(async () => {
      const x = await wsnap(pp);
      return x.enabled === true && x.on === true && x.frames > 2;
    }, 'phone weather layer running');
    s = await wsnap(pp);
    const desktopRain = 72 * 0.9; // forced intensity 0.9 on desktop
    assert.ok(s.particles > 5, `phone still gets particles (${s.particles})`);
    assert.ok(s.particles <= Math.round(34 * 0.9) + 1, `phone rain is lighter (${s.particles} ≤ ${Math.round(34 * 0.9) + 1})`);
    assert.ok(s.particles < desktopRain, 'phone count is below the desktop count');
    assert.ok(s.chips >= 1, 'phone shows the weather chip');
    await phone.ctx.close();
    return { phoneParticles: s.particles, desktopRain: Math.round(desktopRain) };
  });

  /* ================================================================== */
  /* Followers / Following / Mutual followers                            */
  /* ================================================================== */
  const IDS = {
    luna: 'a0000000-0000-4000-8000-000000000001',
    kai: 'a0000000-0000-4000-8000-000000000002',
    remy: 'a0000000-0000-4000-8000-000000000003',
    zed: 'a0000000-0000-4000-8000-000000000004',
    mia: 'd0000000-0000-4000-8000-000000000001',
    noah: 'd0000000-0000-4000-8000-000000000002',
    iris: 'd0000000-0000-4000-8000-000000000003',
    theo: 'd0000000-0000-4000-8000-000000000004'
  };
  C.IDS = IDS;

  await run('seed people + follow graph (mutual, one-way, private, empty)', async () => {
    const out = await p.evaluate(({ me, ids }) => {
      const m = window.__papillonMock;
      const add = (id, username, display_name, extra = {}) => m.insertRow('profiles', {
        id, username, display_name, bio: '', avatar_url: null, is_private: false, is_demo: false, ...extra
      });
      add(ids.luna, 'luna.park', 'Luna Park');
      add(ids.kai, 'kai.rivers', 'Kai Rivers');
      add(ids.remy, 'remy.fox', 'Remy Fox', { is_private: true });
      add(ids.zed, 'zed.quiet', 'Zed Quiet');
      const follow = (a, b, status = 'accepted') => m.insertRow('follows', { follower_id: a, following_id: b, status });
      follow(ids.luna, me);       // Luna follows me
      follow(me, ids.luna);       // I follow Luna            → mutual with me
      follow(me, ids.kai);        // I follow Kai, Kai doesn't follow me
      follow(ids.kai, ids.mia);   // Kai follows Mia
      follow(ids.mia, ids.kai);   // Mia follows Kai           → Kai is Mia's mutual
      follow(ids.remy, ids.luna); // private Remy follows Luna
      follow(ids.kai, ids.remy);  // Kai follows private Remy
      return {
        follows: m.tables().follows.filter((f) => f.follower_id === me || f.following_id === me).length,
        luna: m.tables().profiles.find((x) => x.id === ids.luna).followers_count,
        kaiFollowing: m.tables().profiles.find((x) => x.id === ids.kai).following_count
      };
    }, { me: C.me, ids: IDS });
    assert.equal(out.luna, 2, 'Luna has 2 followers (me + Remy)');
    assert.equal(out.kaiFollowing, 2, 'Kai follows 2 accounts (Mia + private Remy)');
    return out;
  });

  // Compute expectations straight from the mock tables.
  async function expected(username) {
    return p.evaluate((uname) => {
      const m = window.__papillonMock;
      const t = m.tables();
      const me = m.me();
      const prof = t.profiles.find((x) => x.username === uname);
      const acc = t.follows.filter((f) => f.status === 'accepted');
      const followers = [...new Set(acc.filter((f) => f.following_id === prof.id).map((f) => f.follower_id))];
      const following = [...new Set(acc.filter((f) => f.follower_id === prof.id).map((f) => f.following_id))];
      const mutual = followers.filter((id) => following.includes(id));
      const rel = {};
      for (const id of new Set([...followers, ...following])) {
        const iFollow = acc.some((f) => f.follower_id === me && f.following_id === id);
        const followsMe = acc.some((f) => f.follower_id === id && f.following_id === me);
        const pending = t.follows.some((f) => f.follower_id === me && f.following_id === id && f.status === 'pending');
        rel[id] = id === me ? 'self' : iFollow && followsMe ? 'mutual' : followsMe ? 'follows_you' : iFollow ? 'following' : 'none';
        if (pending) rel[id] = 'pending';
      }
      return { id: prof.id, followers, following, mutual, rel, me };
    }, username);
  }

  async function readRows() {
    return p.evaluate(() => [...document.querySelectorAll('.conn-modal [data-conn-list] [data-conn-user]')].map((el) => ({
      id: el.dataset.connUser,
      badge: el.dataset.badge,
      text: el.textContent.replace(/\s+/g, ' ').trim(),
      pill: el.querySelector('[data-relation-badge]')?.textContent.trim() || '',
      btn: el.querySelector('[data-conn-follow]')?.textContent.replace(/\s+/g, ' ').trim() || ''
    })));
  }
  async function goProfile(username) {
    await p.evaluate((u) => { location.hash = '#/u/' + u; }, username);
    await until(async () => {
      const handle = await p.evaluate(() => document.querySelector('.profile-handle')?.textContent || '');
      return handle.includes('@' + username) && await p.locator('.profile-actions').count() > 0;
    }, `profile @${username}`);
  }
  async function openConnectionsFor(username, stat) {
    await goProfile(username);
    await p.click(`[data-open-connections="${stat}"]`);
    await p.waitForSelector('.conn-modal', { state: 'visible', timeout: 8000 });
    await p.waitForSelector('.conn-modal [data-conn-list] .conn-row, .conn-modal [data-conn-list] .conn-empty', { state: 'visible', timeout: 8000 });
  }
  async function switchTab(tabId) {
    await p.click(`.conn-modal [data-conn-tab="${tabId}"]`);
    await p.waitForSelector('.conn-modal [data-conn-list] .conn-row, .conn-modal [data-conn-list] .conn-empty', { state: 'visible' });
  }
  async function closeConnections() {
    await p.click('.conn-modal [data-conn-close]');
    await p.waitForSelector('.conn-modal', { state: 'detached', timeout: 5000 });
  }
  function sorted(a) { return [...a].sort(); }

  await run('Luna (public, mutual with me): header pill + Followers / Following / Mutual tabs', async () => {
    const exp = await expected('luna.park');
    await goProfile('luna.park');
    assert.equal(await p.locator('[data-relation-pill="mutual"]').count(), 1, 'header shows the Mutual pill');
    assert.ok((await p.locator('[data-relation-pill="mutual"]').textContent()).includes('Mutual'));

    await openConnectionsFor('luna.park', 'followers');
    assert.equal(await p.locator('.conn-modal [data-conn-tab]').count(), 3, 'Followers, Following, Mutual tabs');
    assert.equal(await p.locator('.conn-modal [data-conn-tab="followers"]').getAttribute('aria-selected'), 'true');
    let rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.followers));
    const mine = rows.find((r) => r.id === exp.me);
    assert.equal(mine.badge, 'self');
    assert.ok(mine.pill.includes('You'));
    assert.equal(mine.btn, '', 'no Follow button on your own row');

    await switchTab('following');
    rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.following));
    assert.equal(rows.find((r) => r.id === exp.me).badge, 'self');

    await switchTab('mutual');
    rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.mutual));
    assert.ok((await p.locator('.conn-modal [data-conn-hint]').textContent()).includes('followed back'));
    const counts = await p.locator('.conn-modal [data-conn-count]').allTextContents();
    assert.deepEqual(counts, [String(exp.followers.length), String(exp.following.length), String(exp.mutual.length)]);
    await closeConnections();
    return { followers: exp.followers.length, following: exp.following.length, mutual: exp.mutual.length };
  });

  await run('Mia: “Follows you” pill, relationship badges per row, mutual followers list', async () => {
    const exp = await expected('demo.mia');
    await goProfile('demo.mia');
    assert.equal(await p.locator('[data-relation-pill="follows_you"]').count(), 1, 'Mia follows me, I do not follow Mia → Follows you');
    assert.equal(await p.locator('[data-relation-pill="mutual"]').count(), 0);

    await openConnectionsFor('demo.mia', 'followers');
    let rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.followers));
    const kaiRow = rows.find((r) => r.id === IDS.kai);
    assert.equal(kaiRow.badge, 'following', 'Kai: I follow Kai, Kai does not follow me');
    assert.ok(kaiRow.pill.includes('Following'));
    assert.ok(kaiRow.btn.includes('Following'));
    const theoRow = rows.find((r) => r.id === IDS.theo);
    assert.equal(theoRow.badge, 'none', 'Theo does not follow me and I do not follow Theo');
    assert.equal(theoRow.pill, '');
    assert.ok(theoRow.btn.includes('Follow'));
    const irisRow = rows.find((r) => r.id === IDS.iris);
    assert.equal(irisRow.badge, 'none');
    assert.ok(rows.find((r) => r.id === IDS.mia) === undefined, 'the profile owner is not in her own follower list');

    await switchTab('following');
    rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.following));
    assert.equal(rows.find((r) => r.id === IDS.kai).badge, 'following');
    const noahRow = rows.find((r) => r.id === IDS.noah);
    assert.ok(noahRow, 'Mia follows Noah (demo seed)');
    assert.equal(noahRow.badge, 'follows_you', 'Noah follows me (demo seed) and I do not follow Noah → Follows you');
    assert.ok(noahRow.pill.includes('Follows you'));
    assert.ok(noahRow.btn.includes('Follow back'));

    await switchTab('mutual');
    rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.mutual), 'mutual followers of Mia = people she follows back and who follow her');
    assert.ok(exp.mutual.includes(IDS.kai), 'Kai ↔ Mia is mutual');
    assert.ok(exp.mutual.includes(IDS.iris), 'Iris ↔ Mia is mutual (demo seed)');
    assert.ok(!exp.mutual.includes(C.me), 'Mia follows me but I do not follow Mia yet → not mutual');
    assert.ok(!exp.mutual.includes(IDS.noah), 'Mia follows Noah but Noah does not follow Mia back → not mutual');
    assert.ok(!exp.mutual.includes(IDS.theo), 'Theo follows Mia but Mia does not follow Theo back → not mutual');
    return { miaMutuals: exp.mutual.length };
  });

  await run('Follow / unfollow / follow back from the list updates rows, badges and counts', async () => {
    // Currently on Mia's Mutual tab. Go to Followers and follow Iris.
    await switchTab('followers');
    let rows = await readRows();
    let iris = rows.find((r) => r.id === IDS.iris);
    assert.ok(iris.btn.includes('Follow'));
    await p.click(`.conn-modal [data-conn-follow="${IDS.iris}"]`);
    await waitToast(p, 'now following @demo.iris');
    await until(async () => {
      const r = (await readRows()).find((x) => x.id === IDS.iris);
      return r && r.badge === 'following' && r.btn.includes('Following');
    }, 'Iris row shows Following');
    let exp = await expected('demo.mia');
    let row = (await readRows()).find((x) => x.id === IDS.iris);
    assert.equal(row.badge, exp.rel[IDS.iris]);
    assert.ok(await p.evaluate(({ me, iris }) => window.__papillonMock.tables().follows.some((f) => f.follower_id === me && f.following_id === iris && f.status === 'accepted'), { me: C.me, iris: IDS.iris }));

    // Unfollow Iris again from the same list.
    await p.click(`.conn-modal [data-conn-follow="${IDS.iris}"]`);
    await waitToast(p, 'Unfollowed @demo.iris');
    await until(async () => {
      const r = (await readRows()).find((x) => x.id === IDS.iris);
      return r && r.badge === 'none' && r.btn.includes('Follow');
    }, 'Iris row back to Follow');
    assert.equal(await p.evaluate(({ me, iris }) => window.__papillonMock.tables().follows.some((f) => f.follower_id === me && f.following_id === iris), { me: C.me, iris: IDS.iris }), false);

    // Follow Mia back from her profile header: Follow + "Follows you" → Mutual pill.
    await closeConnections();
    await p.click('.profile-actions [data-follow]');
    await waitToast(p, 'now following @demo.mia');
    await p.waitForSelector('[data-relation-pill="mutual"]', { state: 'visible', timeout: 5000 });
    assert.equal(await p.locator('[data-relation-pill="mutual"]').count(), 1, 'Follow + Follows you → Mutual');
    assert.equal(await p.locator('[data-relation-pill="follows_you"]').count(), 0);

    // And the modal reflects the new relationship: Mia's follower row for me is still "You"; on Iris's profile I now follow Mia so her mutual count grew.
    const expMia = await expected('demo.mia');
    await openConnectionsFor('demo.mia', 'followers');
    rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(expMia.followers));
    const mineRow = rows.find((r) => r.id === C.me);
    assert.ok(mineRow, 'I appear in Mia’s follower list');
    assert.equal(mineRow.badge, 'self');
    await closeConnections();
    return { followedBack: 'demo.mia' };
  });

  await run('own profile: Following + Mutual tabs list my mutuals with badges relative to me', async () => {
    const exp = await expected('ava.stone');
    await goProfile('ava.stone');
    assert.equal(await p.locator('[data-relation-pill]').count(), 0, 'no relation pill on my own profile');
    await openConnectionsFor('ava.stone', 'following');
    let rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.following));
    assert.ok(rows.every((r) => r.id !== C.me), 'my own row never appears in my following list');
    for (const r of rows) assert.equal(r.badge, exp.rel[r.id], `badge for ${r.id}`);
    const luna = rows.find((r) => r.id === IDS.luna);
    assert.equal(luna.badge, 'mutual');
    assert.ok(luna.pill.includes('Mutual') && luna.btn.includes('Following'));
    const kai = rows.find((r) => r.id === IDS.kai);
    assert.equal(kai.badge, 'following');
    assert.ok(kai.btn.includes('Following'));

    await switchTab('mutual');
    rows = await readRows();
    assert.deepEqual(sorted(rows.map((r) => r.id)), sorted(exp.mutual), 'my mutuals = I follow them and they follow me');
    assert.deepEqual(sorted(exp.mutual), sorted([IDS.luna, IDS.mia]));
    assert.ok(rows.every((r) => r.badge === 'mutual' && r.pill.includes('Mutual')));
    await closeConnections();
    return { myMutuals: exp.mutual.length };
  });

  await run('private account: Follow sends a request, cancel works, pending is excluded from followers', async () => {
    const expLuna = await expected('luna.park');
    assert.ok(expLuna.followers.includes(IDS.remy));
    await openConnectionsFor('luna.park', 'followers');
    await until(async () => (await readRows()).some((r) => r.id === IDS.remy), 'Remy row on Luna followers');
    let rows = await readRows();
    let remy = rows.find((r) => r.id === IDS.remy);
    assert.equal(remy.badge, 'none');
    assert.ok(remy.btn.includes('Follow'));
    assert.equal(await p.locator('.conn-modal [data-conn-follow]').count(), 1, 'only Remy has a Follow button; my own row has none');

    // Follow private Remy → pending request.
    await p.click(`.conn-modal [data-conn-follow="${IDS.remy}"]`);
    await waitToast(p, 'Follow request sent to @remy.fox');
    await until(async () => {
      const r = (await readRows()).find((x) => x.id === IDS.remy);
      return r && r.badge === 'none' && r.btn.includes('Requested');
    }, 'Remy row shows Requested');
    const pending = await p.evaluate(({ me, remy }) => window.__papillonMock.tables().follows.find((f) => f.follower_id === me && f.following_id === remy), { me: C.me, remy: IDS.remy });
    assert.equal(pending.status, 'pending', 'private follow is stored as pending');
    await closeConnections();

    // Remy's profile shows the pending pill; the pending request is not in Remy's followers list.
    await goProfile('remy.fox');
    assert.equal(await p.locator('[data-relation-pill="pending"]').count(), 1);
    await openConnectionsFor('remy.fox', 'followers');
    rows = await readRows();
    assert.deepEqual(rows.map((r) => r.id), [IDS.kai], 'only accepted followers are listed (Kai)');
    await closeConnections();

    // Cancel the request from Luna's followers list.
    await openConnectionsFor('luna.park', 'followers');
    await until(async () => (await readRows()).some((r) => r.id === IDS.remy), 'Remy row again');
    await p.click(`.conn-modal [data-conn-follow="${IDS.remy}"]`);
    await waitToast(p, 'Follow request cancelled');
    await until(async () => {
      const r = (await readRows()).find((x) => x.id === IDS.remy);
      return r && r.badge === 'none' && r.btn.includes('Follow');
    }, 'Remy row back to Follow');
    assert.equal(await p.evaluate(({ me, remy }) => window.__papillonMock.tables().follows.some((f) => f.follower_id === me && f.following_id === remy), { me: C.me, remy: IDS.remy }), false, 'cancelled request removed');
    await closeConnections();
    return { pendingThenCancelled: true };
  });

  await run('empty lists show friendly empty states', async () => {
    await openConnectionsFor('zed.quiet', 'followers');
    let txt = (await p.locator('.conn-modal [data-conn-list]').textContent()).replace(/\s+/g, ' ');
    assert.ok(txt.includes('No followers yet'));
    await switchTab('following');
    txt = (await p.locator('.conn-modal [data-conn-list]').textContent()).replace(/\s+/g, ' ');
    assert.ok(txt.includes('Not following anyone yet'));
    await switchTab('mutual');
    txt = (await p.locator('.conn-modal [data-conn-list]').textContent()).replace(/\s+/g, ' ');
    assert.ok(txt.includes('No mutual followers yet'));
    const counts = await p.locator('.conn-modal [data-conn-count]').allTextContents();
    assert.deepEqual(counts, ['0', '0', '0']);
    assert.equal(await p.locator('.conn-modal .conn-row').count(), 0);
    await closeConnections();
    return { empty: true };
  });

  await run('pure connection helpers: classifyRelation / relationLabel / mutualPeople', async () => {
    const res = await p.evaluate(async () => {
      const c = await import('/js/connections.js');
      return {
        cls: [
          c.classifyRelation('a', 'a', false, false),
          c.classifyRelation('a', 'me', true, true),
          c.classifyRelation('a', 'me', false, true),
          c.classifyRelation('a', 'me', true, false),
          c.classifyRelation('a', 'me', false, false)
        ],
        labels: ['self', 'mutual', 'follows_you', 'following', 'none'].map((b) => c.relationLabel(b)),
        mutual: c.mutualPeople([{ id: 'x' }, { id: 'y' }, { id: 'x' }, { id: 'z' }], [{ id: 'z' }, { id: 'y' }]).map((p2) => p2.id),
        tabs: c.CONNECTION_TABS.map((t) => t.id)
      };
    });
    assert.deepEqual(res.cls, ['self', 'mutual', 'follows_you', 'following', 'none']);
    assert.deepEqual(res.labels, ['You', 'Mutual', 'Follows you', 'Following', '']);
    assert.deepEqual(res.mutual, ['y', 'z']);
    assert.deepEqual(res.tabs, ['followers', 'following', 'mutual']);
    return res;
  });

  /* ================================================================== */
  await run('no page errors or console errors across all Phase 2 scenarios', async () => {
    const errs = errorBuckets.flatMap((b) => b.errors.map((e) => b.name + ': ' + e));
    assert.deepEqual(errs, []);
    return { buckets: errorBuckets.length };
  });

  await main.ctx.close();
} catch (err) {
  console.log('HARNESS ERROR', (err && err.stack) || err);
  fail++;
}

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log('Failures:\n' + failures.map((f) => '  - ' + f).join('\n'));
try { await browser.close(); } catch { /* ignore */ }
try { server.kill(); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
