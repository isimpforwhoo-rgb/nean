#!/usr/bin/env node
/*
 * NEAN — Phase 1 UI tests.
 * Covers: signup birthday + timezone, Home birthday prompt (inline, save/skip),
 * Edit Profile birthday, Butterfly Collection book (claim codes, live unlocks,
 * missing-migration message), Weather FX toggle, sealed time capsules
 * (composer → cocoon → auto-open on load and on its timer), and the cat /
 * bunny / frog crossing the screen left → right (ghost unchanged).
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { FX_GROUPS, FX_DEFAULTS_DESKTOP, FX_DEFAULTS_PHONE } from '../js/prefs.js';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const PORT = Number(process.env.PHASE1_PORT) || 5202;
const BRAVE = process.env.BRAVE_PATH || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const CAPTION = 'Secret summer memory 42';

/* ---------- A valid 4×4 PNG made on the fly (no fixture files) ---------- */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function makePng(w = 4, h = 4) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const o = row + 1 + x * 4;
      raw[o] = 181; raw[o + 1] = 138; raw[o + 2] = 217; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
const PNG = makePng(4, 4);

/* ---------- Small helpers ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeout = 8000) {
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
function pad2(n) { return String(n).padStart(2, '0'); }
function localInput(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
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
async function openApp(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.addInitScript({ path: path.join(ROOT, 'tests', 'mock-client.js') });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-tab[data-mode="signup"]', { state: 'visible', timeout: 15000 });
  return { ctx, page, errors };
}
async function signup(page, { name, username, email, month, day }) {
  await page.click('.auth-tab[data-mode="signup"]');
  await page.fill('#su-name', name);
  await page.fill('#su-username', username);
  if (month != null) await page.selectOption('#su-bday-month', String(month));
  if (day != null) await page.selectOption('#su-bday-day', String(day));
  await page.fill('#au-email', email);
  await page.fill('#au-password', 'secret123');
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash.includes('#/home') && !!document.querySelector('[data-quick-compose]'), null, { timeout: 15000 });
  await page.waitForTimeout(500);
}
const dbProfile = (page) => page.evaluate(() => {
  const m = window.__papillonMock;
  const id = m.me();
  return { id, profile: m.tables().profiles.find((p) => p.id === id) };
});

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
  await run('registry: nine FX groups, weather on for desktop and off for phones', async () => {
    assert.equal(FX_GROUPS.length, 9);
    assert.equal(FX_GROUPS.at(-1).id, 'weather');
    assert.equal(FX_DEFAULTS_DESKTOP.weather, true);
    assert.equal(FX_DEFAULTS_PHONE.weather, false);
    return { last: FX_GROUPS.at(-1).id };
  });

  /* ================================================================== */
  /* Context 1 — signed up WITH birthday                                */
  /* ================================================================== */
  const app1 = await openApp(browser);
  const p1 = app1.page;
  C.ctx1 = app1.ctx; C.p1 = p1;
  errorBuckets.push({ name: 'ctx1', errors: app1.errors });

  await run('signup asks birthday month + day and stores them with the device timezone', async () => {
    await p1.click('.auth-tab[data-mode="signup"]');
    assert.equal(await p1.locator('#su-bday-month option').count(), 13, 'placeholder + 12 months');
    assert.equal(await p1.locator('#su-bday-day option').count(), 32, 'placeholder + 31 days');
    await signup(p1, { name: 'Ava Stone', username: 'ava.stone', email: 'ava@example.com', month: 3, day: 14 });
    const { id, profile } = await dbProfile(p1);
    C.meId = id; C.username = profile.username;
    assert.equal(profile.birthday_month, 3);
    assert.equal(profile.birthday_day, 14);
    assert.equal(profile.birthday_asked, true);
    assert.ok(profile.timezone && profile.timezone.length > 0, 'timezone stored at signup');
    assert.equal(await p1.locator('[data-birthday-prompt]').count(), 0, 'no prompt when birthday supplied');
    return { username: profile.username, timezone: profile.timezone };
  });

  await run('birthday helper validates month/day pairs and returns a device timezone', async () => {
    const res = await p1.evaluate(async () => {
      const b = await import('/js/birthday.js');
      return {
        empty: b.readBirthday('', ''),
        onlyMonth: b.readBirthday('4', ''),
        onlyDay: b.readBirthday('', '10'),
        feb29: b.readBirthday('2', '29'),
        feb30: b.readBirthday('2', '30'),
        apr31: b.readBirthday('4', '31'),
        ok: b.readBirthday('7', '4'),
        badMonth: b.readBirthday('13', '1'),
        badZero: b.readBirthday('0', '0'),
        tz: b.deviceTimezone(),
        months: b.BIRTHDAY_MONTHS
      };
    });
    assert.deepEqual(res.empty, { month: null, day: null });
    assert.ok(res.onlyMonth.error && res.onlyDay.error);
    assert.deepEqual(res.feb29, { month: 2, day: 29 }, 'Feb 29 is a valid month/day birthday');
    assert.ok(res.feb30.error && res.apr31.error && res.badMonth.error && res.badZero.error);
    assert.deepEqual(res.ok, { month: 7, day: 4 });
    assert.deepEqual(res.months, ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
    assert.ok(/^[A-Za-z_]+\/[A-Za-z_+-]+$/.test(res.tz) || res.tz === 'UTC' || res.tz.includes('/'), 'timezone looks like IANA or UTC: ' + res.tz);
    return { tz: res.tz };
  });

  await run('Settings has nine effect groups; Weather & seasons toggles and persists', async () => {
    await go(p1, '#/settings', '[data-fx]');
    assert.equal(await p1.locator('[data-fx]').count(), 9);
    let weather = p1.locator('[data-fx="weather"]');
    assert.equal(await weather.getAttribute('aria-checked'), 'true', 'weather default on desktop');
    assert.equal(await weather.isEnabled(), true);
    assert.equal(await p1.locator('.settings-note', { hasText: 'nine groups' }).count(), 1);
    await weather.click();
    await p1.waitForFunction(() => document.querySelector('[data-fx="weather"]')?.getAttribute('aria-checked') === 'false');
    let stored = await p1.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('nean.settings') || '{}');
      return { weather: s.fx && s.fx.weather, cls: document.body.classList.contains('fx-off-weather') };
    });
    assert.equal(stored.weather, false);
    assert.equal(stored.cls, true);
    weather = p1.locator('[data-fx="weather"]');
    await weather.click();
    await p1.waitForFunction(() => document.querySelector('[data-fx="weather"]')?.getAttribute('aria-checked') === 'true');
    stored = await p1.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('nean.settings') || '{}');
      return { weather: s.fx && s.fx.weather, cls: document.body.classList.contains('fx-off-weather') };
    });
    assert.equal(stored.weather, true);
    assert.equal(stored.cls, false);
    return { groups: 9 };
  });

  await run('Collection book shows 16 species, claims codes, rejects bad/duplicate codes, updates live', async () => {
    await go(p1, '#/u/' + C.username, '[data-open-collection]');
    const base = await p1.evaluate(() => {
      const m = window.__papillonMock; const me = m.me();
      return m.tables().collection_unlocks.filter((u) => u.user_id === me && u.item_kind === 'butterfly').map((u) => u.item_key);
    });
    await p1.click('[data-open-collection]');
    await p1.waitForSelector('[data-collection-book]', { state: 'visible' });
    await p1.waitForFunction(() => document.querySelectorAll('[data-collection-book] .collection-card').length === 16);
    const initial = await p1.evaluate(() => ({
      cards: [...document.querySelectorAll('.collection-card')].map((el) => ({
        key: el.dataset.species,
        owned: el.dataset.owned === 'true',
        cls: el.className,
        swatches: el.querySelectorAll('.collection-swatch i').length,
        rarity: el.querySelector('.collection-rarity')?.textContent || '',
        kind: el.querySelector('.collection-kind')?.textContent || '',
        hint: el.querySelector('.collection-hint')?.textContent || ''
      })),
      progress: document.querySelector('[data-collection-count]')?.textContent || '',
      note: document.querySelector('.collection-book .settings-note')?.textContent || ''
    }));
    assert.equal(initial.cards.length, 16);
    const owned0 = initial.cards.filter((c) => c.owned).length;
    assert.equal(owned0, base.length, 'UI ownership matches the database');
    assert.equal(initial.progress, `${owned0} of 16 discovered`);
    assert.match(initial.note, /voice notes/i);
    for (const c of initial.cards) {
      assert.equal(c.swatches, 3, 'every card shows 3 palette swatches');
      assert.ok(c.rarity.trim() && c.kind.trim() && c.hint.trim(), 'card has rarity, kind and hint');
    }
    const frog0 = initial.cards.find((c) => c.key === 'frog_choir');
    assert.equal(frog0.owned, false);
    assert.match(frog0.hint, /frog/i);

    // Claim a real secret code (case-insensitive in the UI).
    await p1.fill('[data-collection-code]', 'FROG_CHOIR');
    await p1.click('[data-collection-form] button[type="submit"]');
    await p1.waitForFunction(() => document.querySelector('.collection-card[data-species="frog_choir"]')?.dataset.owned === 'true');
    const claimed = await p1.evaluate(() => ({
      progress: document.querySelector('[data-collection-count]')?.textContent || '',
      msg: document.querySelector('[data-collection-msg]')?.textContent || '',
      cls: document.querySelector('.collection-card[data-species="frog_choir"]')?.className || '',
      owned: document.querySelectorAll('.collection-card.is-owned').length
    }));
    assert.equal(claimed.owned, owned0 + 1);
    assert.equal(claimed.progress, `${owned0 + 1} of 16 discovered`);
    assert.match(claimed.msg, /Choirwing unlocked!/);
    assert.match(claimed.cls, /is-owned/);
    await waitToast(p1, 'Choirwing joined your collection');
    const unlockRow = await p1.evaluate(() => {
      const m = window.__papillonMock; const me = m.me();
      return m.tables().collection_unlocks.find((u) => u.user_id === me && u.item_key === 'frog_choir');
    });
    assert.equal(unlockRow.item_kind, 'butterfly');
    assert.equal(unlockRow.source, 'code:frog_choir');

    // Unknown code.
    await p1.fill('[data-collection-code]', 'nope_wrong');
    await p1.click('[data-collection-form] button[type="submit"]');
    await p1.waitForFunction(() => (document.querySelector('[data-collection-msg]')?.textContent || '').includes('unlock a new butterfly'));

    // Duplicate code.
    await p1.fill('[data-collection-code]', 'frog_choir');
    await p1.click('[data-collection-form] button[type="submit"]');
    await p1.waitForFunction(() => (document.querySelector('[data-collection-msg]')?.textContent || '').includes('already in your collection'));

    // Live unlock from another context (realtime INSERT): toast + book refresh.
    const beforeLive = await p1.locator('.collection-card.is-owned').count();
    await p1.evaluate(() => {
      const m = window.__papillonMock;
      m.insertRow('collection_unlocks', { user_id: m.me(), item_kind: 'butterfly', item_key: 'bunny_hop', source: 'test:live' });
    });
    await p1.waitForFunction(() => document.querySelector('.collection-card[data-species="bunny_hop"]')?.dataset.owned === 'true');
    assert.equal(await p1.locator('[data-collection-count]').textContent(), `${beforeLive + 1} of 16 discovered`);
    assert.equal(
      await waitToast(p1, 'New butterfly unlocked: Hopwing'),
      'New butterfly unlocked: Hopwing 🦋 Open your Collection book.'
    );

    await p1.click('[data-collection-close]');
    await p1.waitForFunction(() => !document.querySelector('[data-collection-book]'));

    // Friendly message when pass3.sql has not been pasted yet.
    await p1.evaluate(() => {
      const c = window.__PAPILLON_TEST_CLIENT__;
      window.__origFrom = c.from;
      c.from = function (t) {
        if (t === 'butterfly_species') {
          return {
            select() { return this; },
            order() { return Promise.resolve({ data: null, error: { message: 'relation "public.butterfly_species" does not exist', code: '42P01' } }); }
          };
        }
        return window.__origFrom.call(this, t);
      };
    });
    await p1.click('[data-open-collection]');
    await p1.waitForFunction(() => (document.querySelector('[data-collection-book] .empty h3')?.textContent || '').includes('switched on yet'));
    const errText = await p1.evaluate(() => document.querySelector('[data-collection-book] .empty')?.innerText || '');
    assert.match(errText, /supabase\/pass3\.sql/);
    await p1.evaluate(() => {
      const c = window.__PAPILLON_TEST_CLIENT__;
      if (window.__origFrom) { c.from = window.__origFrom; delete window.__origFrom; }
    });
    await p1.click('[data-collection-close]');
    await p1.waitForFunction(() => !document.querySelector('[data-collection-book]'));
    return { cards: 16, startedOwned: owned0 };
  });

  await run('composer seals a post as a time capsule and renders only a cocoon', async () => {
    await go(p1, '#/home', '[data-quick-compose]');
    await p1.waitForTimeout(350);
    await p1.click('[data-quick-compose]');
    await p1.waitForSelector('[data-composer-media]', { state: 'visible' });
    await p1.setInputFiles('[data-file-input]', { name: 'capsule.png', mimeType: 'image/png', buffer: PNG });
    await p1.waitForSelector('[data-tile]', { state: 'visible' });
    assert.equal(await p1.locator('[data-caption]').isVisible(), true);
    await p1.fill('[data-caption]', CAPTION);

    assert.equal(await p1.locator('[data-seal-switch]').getAttribute('aria-checked'), 'false');
    await p1.click('[data-seal-switch]');
    assert.equal(await p1.locator('[data-seal-switch]').getAttribute('aria-checked'), 'true');
    assert.equal(await p1.locator('[data-seal-when]').isVisible(), true);

    const sealedOwnedCount = () => p1.evaluate(() => {
      const m = window.__papillonMock; const me = m.me();
      return m.tables().posts.filter((x) => x.author_id === me && x.is_sealed).length;
    });
    assert.equal(await sealedOwnedCount(), 0);

    // Empty open date is rejected.
    await p1.click('[data-share]');
    await waitToast(p1, 'Pick the date and time your capsule should open.');
    assert.equal(await p1.locator('[data-composer-media]').isVisible(), true, 'composer stays open');
    await p1.waitForTimeout(150);
    assert.equal(await sealedOwnedCount(), 0);

    // Past open date is rejected.
    await p1.fill('[data-seal-until]', '2020-01-01T10:00');
    await p1.click('[data-share]');
    await waitToast(p1, 'Pick a future date and time for the capsule to open.');
    await p1.waitForTimeout(150);
    assert.equal(await sealedOwnedCount(), 0);

    // Future open date publishes the capsule.
    const when = new Date(Date.now() + 2 * 86400000);
    when.setSeconds(0, 0);
    const whenIso = when.toISOString();
    C.openAt = when.getTime(); C.openAtIso = whenIso;
    await p1.fill('[data-seal-until]', localInput(when));
    await p1.click('[data-share]');
    await p1.waitForSelector('.composer-modal', { state: 'detached', timeout: 15000 });

    const saved = await until(async () => p1.evaluate(() => {
      const m = window.__papillonMock; const me = m.me(); const t = m.tables();
      const post = t.posts.find((x) => x.author_id === me && x.is_sealed);
      if (!post) return null;
      const cap = t.capsule_contents.find((c) => c.post_id === post.id);
      if (!cap) return null;
      return {
        post,
        cap,
        postMedia: t.post_media.filter((pm) => pm.post_id === post.id),
        storage: Object.keys(m.db().storage.posts || {})
      };
    }), 'sealed post and capsule rows', 12000);

    assert.equal(saved.post.caption, '', 'sealed post row stores an empty caption');
    assert.equal(saved.post.is_sealed, true);
    assert.equal(saved.post.sealed_until, whenIso);
    assert.equal(saved.postMedia.length, 0, 'no post_media rows before the open date');
    assert.equal(saved.cap.subject_kind, 'post');
    assert.equal(saved.cap.post_id, saved.post.id);
    assert.equal(saved.cap.body, CAPTION);
    assert.equal(saved.cap.sealed_until, whenIso);
    assert.equal(saved.cap.created_by, C.meId);
    assert.equal(saved.cap.opened_at, null);
    assert.ok(Array.isArray(saved.cap.media) && saved.cap.media.length === 1, 'one media item in the capsule');
    const cm = saved.cap.media[0];
    assert.equal(cm.kind, 'image');
    assert.equal(cm.position, 0);
    assert.equal(cm.filter, 'none');
    assert.equal(cm.width, 4);
    assert.equal(cm.height, 4);
    assert.ok(String(cm.path).startsWith(`${C.meId}/${saved.post.id}/`), 'uploaded under the author + post id');
    assert.ok(saved.storage.includes(cm.path), 'file exists in the posts storage bucket');
    C.sealedPostId = saved.post.id;
    C.mediaPath = cm.path;
    await waitToast(p1, 'Sealed! Your capsule opens');

    // Feed: cocoon only, caption/media nowhere in the DOM.
    await p1.waitForSelector(`.post-card[data-post-id="${C.sealedPostId}"]`, { state: 'visible' });
    const feed = await p1.evaluate((id) => {
      const card = document.querySelector(`.post-card[data-post-id="${id}"]`);
      return {
        sealed: card?.dataset.sealed,
        cls: card?.className || '',
        cocoon: !!card?.querySelector('.post-cocoon'),
        when: card?.querySelector('.cocoon-when')?.textContent || '',
        caption: !!card?.querySelector('.post-caption'),
        media: card?.querySelectorAll('.post-media').length || 0,
        cardText: card?.innerText || '',
        bodyText: document.body.innerText || ''
      };
    }, C.sealedPostId);
    assert.equal(feed.sealed, 'true');
    assert.match(feed.cls, /is-capsule/);
    assert.equal(feed.cocoon, true);
    assert.match(feed.when.trim(), /^Opens /);
    assert.equal(feed.caption, false);
    assert.equal(feed.media, 0);
    assert.ok(!feed.cardText.includes(CAPTION), 'caption hidden in the feed card');
    assert.ok(!feed.bodyText.includes(CAPTION), 'caption hidden everywhere in the DOM');

    // Own profile grid: a sealed capsule tile with no photo and no caption.
    await go(p1, '#/u/' + C.username, '[data-profile-root]');
    await p1.waitForSelector(`.grid-capsule[data-post-id="${C.sealedPostId}"]`, { state: 'visible' });
    const grid = await p1.evaluate((id) => {
      const el = document.querySelector(`.grid-item[data-post-id="${id}"]`);
      return {
        cls: el?.className || '',
        text: el?.innerText || '',
        imgs: el?.querySelectorAll('img').length || 0,
        pageText: document.body.innerText || ''
      };
    }, C.sealedPostId);
    assert.match(grid.cls, /grid-capsule/);
    assert.match(grid.text, /sealed/i);
    assert.equal(grid.imgs, 0);
    assert.ok(!grid.pageText.includes(CAPTION));

    // Sealed post detail is a cocoon too.
    await p1.click(`.grid-capsule[data-post-id="${C.sealedPostId}"]`);
    await p1.waitForSelector(`[data-single-post] .post-card[data-post-id="${C.sealedPostId}"]`, { state: 'visible' });
    const single = await p1.evaluate((id) => {
      const host = document.querySelector('[data-single-post]');
      const card = host?.querySelector('.post-card');
      return {
        sealed: card?.dataset.sealed,
        cls: card?.className || '',
        cocoon: !!card?.querySelector('.post-cocoon'),
        caption: !!card?.querySelector('.post-caption'),
        text: host?.innerText || ''
      };
    }, C.sealedPostId);
    assert.equal(single.sealed, 'true');
    assert.match(single.cls, /is-capsule/);
    assert.equal(single.cocoon, true);
    assert.equal(single.caption, false);
    assert.ok(!single.text.includes(CAPTION));
    return { postId: C.sealedPostId, mediaPath: C.mediaPath };
  });

  await run('a capsule whose open date has passed opens automatically when the feed loads', async () => {
    assert.equal(await p1.evaluate((id) => window.__papillonMock.makeCapsuleDue(id), C.sealedPostId), true);
    // Leave and re-enter Home so the feed loads the now-due capsule.
    await go(p1, '#/settings', '[data-fx]');
    await go(p1, '#/home', '[data-quick-compose]');
    await p1.waitForFunction(({ id, text }) => {
      const card = document.querySelector(`.post-card[data-post-id="${id}"]`);
      return !!card && card.dataset.sealed !== 'true' && (card.querySelector('.post-caption')?.textContent || '').includes(text);
    }, { id: C.sealedPostId, text: CAPTION }, { timeout: 12000 });

    const opened = await p1.evaluate((id) => {
      const m = window.__papillonMock; const t = m.tables();
      return {
        post: t.posts.find((x) => x.id === id),
        cap: t.capsule_contents.find((c) => c.post_id === id),
        media: t.post_media.filter((pm) => pm.post_id === id)
      };
    }, C.sealedPostId);
    assert.equal(opened.post.is_sealed, false);
    assert.equal(opened.post.caption, CAPTION);
    assert.equal(opened.post.sealed_until, null);
    assert.ok(opened.cap.opened_at, 'capsule_contents.opened_at set');
    assert.equal(opened.media.length, 1, 'capsule media materialised into post_media');
    assert.equal(opened.media[0].storage_path, C.mediaPath);
    assert.equal(opened.media[0].kind, 'image');
    assert.equal(opened.media[0].filter, 'none');
    assert.equal(opened.media[0].width, 4);
    assert.equal(opened.media[0].height, 4);

    const ui = await p1.evaluate((id) => {
      const card = document.querySelector(`.post-card[data-post-id="${id}"]`);
      return {
        sealed: card?.dataset.sealed ?? 'missing',
        cls: card?.className || '',
        cocoon: !!card?.querySelector('.post-cocoon'),
        caption: card?.querySelector('.post-caption')?.textContent || '',
        mediaImgs: card?.querySelectorAll('.post-media img').length || 0,
        bodyText: document.body.innerText || ''
      };
    }, C.sealedPostId);
    assert.notEqual(ui.sealed, 'true');
    assert.ok(!/is-capsule/.test(ui.cls));
    assert.equal(ui.cocoon, false);
    assert.ok(ui.caption.includes(CAPTION));
    assert.ok(ui.mediaImgs >= 1, 'photo is visible after opening');
    assert.ok(ui.bodyText.includes(CAPTION));
    return { opened: true };
  });

  await run('a capsule opens on its scheduled timer without navigating or reloading', async () => {
    const delayMs = 6000;
    const iso = new Date(Date.now() + delayMs).toISOString();
    const made = await p1.evaluate(({ iso }) => {
      const m = window.__papillonMock; const me = m.me();
      const post = m.insertRow('posts', { author_id: me, caption: '', is_sealed: true, sealed_until: iso });
      const cap = m.insertRow('capsule_contents', {
        subject_kind: 'post', post_id: post.id, body: 'Timer capsule opens itself',
        media: [{ path: 'timer/photo.png', kind: 'image', position: 0, filter: 'none', width: 4, height: 4 }],
        sealed_until: iso, created_by: me
      });
      return { post, cap };
    }, { iso });
    C.timerPostId = made.post.id;

    await p1.reload({ waitUntil: 'domcontentloaded' });
    await p1.waitForSelector(`.post-card[data-post-id="${made.post.id}"]`, { state: 'visible', timeout: 10000 });
    const startState = await p1.evaluate((id) => {
      const card = document.querySelector(`.post-card[data-post-id="${id}"]`);
      return { sealed: card?.dataset.sealed, cocoon: !!card?.querySelector('.post-cocoon'), bodyText: document.body.innerText || '' };
    }, made.post.id);
    assert.equal(startState.sealed, 'true', 'capsule is sealed right after reload');
    assert.equal(startState.cocoon, true);
    assert.ok(!startState.bodyText.includes('Timer capsule opens itself'));

    await p1.waitForFunction((id) => {
      const card = document.querySelector(`.post-card[data-post-id="${id}"]`);
      return !!card && card.dataset.sealed !== 'true' && (card.querySelector('.post-caption')?.textContent || '').includes('Timer capsule opens itself');
    }, made.post.id, { timeout: 15000 });

    const done = await p1.evaluate((id) => {
      const m = window.__papillonMock; const t = m.tables();
      const card = document.querySelector(`.post-card[data-post-id="${id}"]`);
      return {
        post: t.posts.find((x) => x.id === id),
        cap: t.capsule_contents.find((c) => c.post_id === id),
        media: t.post_media.filter((pm) => pm.post_id === id),
        caption: card?.querySelector('.post-caption')?.textContent || ''
      };
    }, made.post.id);
    assert.equal(done.post.is_sealed, false);
    assert.equal(done.post.caption, 'Timer capsule opens itself');
    assert.ok(done.cap.opened_at);
    assert.equal(done.media.length, 1);
    assert.equal(done.media[0].storage_path, 'timer/photo.png');
    assert.ok(done.caption.includes('Timer capsule opens itself'));
    return { openedOnTimer: true };
  });

  await run('cat, bunny and frog enter off-screen left, cross the full width and exit right', async () => {
    const W = 1366;
    const specs = {
      cat: { speed: [70, 92], corner: null },
      bunny: { speed: [62, 82], corner: null },
      frog: { speed: [56, 74], corner: 'left' }
    };
    const data = await p1.evaluate(() => {
      const fx = window.__papillon.fx;
      const out = {};
      for (const kind of ['cat', 'bunny', 'frog']) {
        fx.clearCharacters();
        fx.wake();
        const spawned = fx.spawnCharacter(kind);
        const initial = fx.characters().slice();
        const trace = [];
        let t = 0;
        while (fx.characters().length && t < 40000) {
          fx.advanceCharacters(50);
          t += 50;
          const c = fx.characters()[0];
          trace.push(c ? { t, x: c.x, w: c.w, state: c.state, dir: c.dir, speed: c.speed, bottom: c.bottom, corner: c.corner } : { t, gone: true });
        }
        out[kind] = { spawned, initial, trace, remaining: fx.characters().slice() };
      }
      fx.clearCharacters();
      return out;
    });

    const summary = {};
    for (const kind of ['cat', 'bunny', 'frog']) {
      const d = data[kind];
      const spec = specs[kind];
      assert.equal(d.spawned, kind, `${kind} spawned`);
      assert.equal(d.initial.length, 1);
      const start = d.initial[0];
      assert.equal(start.kind, kind);
      assert.equal(start.dir, 1, `${kind} faces/walks right`);
      assert.ok(start.x < 0, `${kind} starts left of the viewport (x=${start.x})`);
      assert.ok(start.x + start.w <= 0, `${kind} is fully off-screen left at spawn (x+w=${start.x + start.w})`);
      assert.ok(start.x >= -(start.w + 30), `${kind} spawns just off the left edge (x=${start.x}, w=${start.w})`);
      assert.ok(start.speed >= spec.speed[0] && start.speed <= spec.speed[1], `${kind} speed ${start.speed} within ${spec.speed.join('–')}`);
      assert.equal(start.bottom, 4, `${kind} stands on the bottom ground line`);
      assert.equal(start.corner, spec.corner, `${kind} corner flag`);
      assert.equal(start.state, 'active');

      const pts = d.trace.filter((pt) => !pt.gone);
      assert.ok(pts.length > 10, `${kind} has a trace`);
      for (let i = 0; i < pts.length; i++) {
        assert.equal(pts[i].dir, 1, `${kind} keeps walking right`);
        assert.equal(pts[i].speed, start.speed, `${kind} keeps constant speed`);
        assert.equal(pts[i].state, 'active', `${kind} stays awake while crossing`);
        assert.equal(pts[i].bottom, 4, `${kind} stays on the ground line`);
        if (i > 0) assert.ok(pts[i].x >= pts[i - 1].x, `${kind} never walks backwards (${pts[i - 1].x} → ${pts[i].x})`);
      }
      const last = pts.at(-1);
      assert.ok(pts.some((pt) => pt.x > 100 && pt.x < W - 200), `${kind} is visibly on screen mid-walk`);
      assert.ok(last.x + last.w > W, `${kind} reaches past the right edge before leaving (last x=${last.x}, w=${last.w})`);
      assert.ok(last.x > W - 40, `${kind} exits at the right edge (last x=${last.x})`);
      assert.ok(d.trace.at(-1).gone === true, `${kind} eventually leaves the screen`);
      assert.equal(d.remaining.length, 0);
      const tGone = d.trace.at(-1).t;
      const minT = ((W + start.w + 24) / (start.speed + 0.5)) * 1000 - 80;
      const maxT = ((W + start.w + 24) / (start.speed - 0.5)) * 1000 + 80;
      assert.ok(tGone >= minT && tGone <= maxT, `${kind} crossing takes ${tGone}ms, expected ${Math.round(minT)}–${Math.round(maxT)}ms`);
      summary[kind] = { startX: start.x, w: start.w, speed: start.speed, ms: tGone, lastX: last.x };
    }
    return summary;
  });

  await run('ghost keeps its original float-inside-the-screen behaviour', async () => {
    const W = 1366;
    const g = await p1.evaluate(() => {
      const fx = window.__papillon.fx;
      fx.clearCharacters();
      fx.wake();
      const spawned = fx.spawnCharacter('ghost');
      const init = fx.characters()[0];
      fx.advanceCharacters(1000);
      const after = fx.characters()[0] || null;
      fx.clearCharacters();
      return { spawned, init, after };
    });
    assert.equal(g.spawned, 'ghost');
    assert.equal(g.init.kind, 'ghost');
    assert.ok(g.init.x >= 20, `ghost spawns inside the screen (x=${g.init.x})`);
    assert.ok(g.init.x + g.init.w <= W - 20, `ghost spawns inside the right edge (x+w=${g.init.x + g.init.w})`);
    assert.ok(g.init.dir === 1 || g.init.dir === -1, 'ghost keeps its random facing');
    assert.equal(g.init.state, 'active');
    assert.ok(g.after && g.after.kind === 'ghost', 'ghost is still hovering after 1s');
    assert.equal(g.after.x, g.init.x, 'ghost floats in place rather than walking across');
    return { x: g.init.x, dir: g.init.dir };
  });

  await app1.ctx.close();

  /* ================================================================== */
  /* Context 2 — existing user without birthday; save + edit + clear    */
  /* ================================================================== */
  const app2 = await openApp(browser);
  const p2 = app2.page;
  errorBuckets.push({ name: 'ctx2', errors: app2.errors });
  await signup(p2, { name: 'Noa Day', username: 'noa.day', email: 'noa@example.com' });
  const me2 = await dbProfile(p2);
  const USERNAME2 = me2.profile.username;
  const ME2 = me2.id;

  await run('Home shows the birthday prompt inline (no overlay), validates dates, and saves', async () => {
    const prompt = p2.locator('[data-birthday-prompt]');
    await prompt.waitFor({ state: 'visible' });
    assert.equal(await p2.locator('.overlay.open').count(), 0, 'prompt is not a modal');
    assert.equal(await p2.locator('[data-birthday-host] [data-birthday-prompt]').count(), 1, 'prompt lives in its inline Home host');
    const hit = await p2.evaluate(() => {
      const btn = document.querySelector('[data-quick-compose]');
      const r = btn.getBoundingClientRect();
      const el = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !!el && (btn === el || btn.contains(el));
    });
    assert.equal(hit, true, 'compose button is not covered by the birthday prompt');

    const before = (await dbProfile(p2)).profile;
    assert.equal(before.birthday_asked, false);
    assert.equal(before.birthday_month, null);
    assert.equal(before.birthday_day, null);
    assert.ok(before.timezone, 'timezone is captured at signup');

    // Invalid calendar day stays on the prompt with an inline error.
    await p2.selectOption('#bp-month', '2');
    await p2.selectOption('#bp-day', '31');
    await p2.click('[data-birthday-form] button[type="submit"]');
    await p2.waitForFunction(() => {
      const e = document.querySelector('[data-birthday-error]');
      return !!e && e.classList.contains('show') && /exist/i.test(e.textContent || '');
    });
    assert.equal(await p2.locator('[data-birthday-prompt]').count(), 1);
    const stillBefore = (await dbProfile(p2)).profile;
    assert.equal(stillBefore.birthday_asked, false);
    assert.equal(stillBefore.birthday_month, null);

    // Valid date saves to the profile.
    await p2.selectOption('#bp-month', '12');
    await p2.selectOption('#bp-day', '25');
    await p2.click('[data-birthday-form] button[type="submit"]');
    await p2.waitForFunction(() => !document.querySelector('[data-birthday-prompt]'));
    await waitToast(p2, 'Birthday saved — December 25');
    const saved = await until(async () => {
      const r = await dbProfile(p2);
      return r.profile.birthday_month === 12 && r.profile.birthday_asked ? r : null;
    }, 'birthday saved in profile');
    assert.equal(saved.profile.birthday_day, 25);
    assert.ok(saved.profile.timezone);
    const tz = await p2.evaluate(async () => (await import('/js/birthday.js')).deviceTimezone());
    assert.equal(saved.profile.timezone, tz);

    await p2.reload({ waitUntil: 'domcontentloaded' });
    await p2.waitForSelector('[data-quick-compose]', { state: 'visible' });
    await p2.waitForTimeout(400);
    assert.equal(await p2.locator('[data-birthday-prompt]').count(), 0, 'prompt does not come back after reload');
    return { saved: 'December 25' };
  });

  await run('existing users without an answer get asked on their next visit', async () => {
    await p2.evaluate((id) => {
      const m = window.__papillonMock;
      m.updateRowById('profiles', id, { birthday_asked: false, birthday_month: null, birthday_day: null });
    }, ME2);
    await p2.reload({ waitUntil: 'domcontentloaded' });
    await p2.waitForSelector('[data-quick-compose]', { state: 'visible' });
    await p2.locator('[data-birthday-prompt]').waitFor({ state: 'visible', timeout: 8000 });
    const prof = (await dbProfile(p2)).profile;
    assert.equal(prof.birthday_asked, false);
    assert.equal(prof.birthday_month, null);
    return { prompted: true };
  });

  await run('Edit Profile sets and clears the birthday; clearing never re-prompts', async () => {
    await go(p2, '#/u/' + USERNAME2, '[data-edit-profile]');
    await p2.click('[data-edit-profile]');
    await p2.waitForSelector('[data-edit-profile-form]', { state: 'visible' });
    assert.equal(await p2.locator('#ep-bday-month').inputValue(), '');
    assert.equal(await p2.locator('#ep-bday-day').inputValue(), '');
    await p2.selectOption('#ep-bday-month', '7');
    await p2.selectOption('#ep-bday-day', '4');
    await p2.click('[data-edit-profile-form] [data-save]');
    await p2.waitForFunction(() => !document.querySelector('[data-edit-profile-form]'));
    await waitToast(p2, 'Profile updated');
    const set = await until(async () => {
      const r = await dbProfile(p2);
      return r.profile.birthday_month === 7 ? r : null;
    }, 'birthday saved from Edit Profile');
    assert.equal(set.profile.birthday_day, 4);
    assert.equal(set.profile.birthday_asked, true);

    await go(p2, '#/home', '[data-quick-compose]');
    await p2.waitForTimeout(300);
    assert.equal(await p2.locator('[data-birthday-prompt]').count(), 0, 'no prompt after saving in Edit Profile');

    // Clear the birthday from Edit Profile.
    await go(p2, '#/u/' + USERNAME2, '[data-edit-profile]');
    await p2.click('[data-edit-profile]');
    await p2.waitForSelector('[data-edit-profile-form]', { state: 'visible' });
    assert.equal(await p2.locator('#ep-bday-month').inputValue(), '7');
    assert.equal(await p2.locator('#ep-bday-day').inputValue(), '4');
    await p2.selectOption('#ep-bday-month', '');
    await p2.selectOption('#ep-bday-day', '');
    await p2.click('[data-edit-profile-form] [data-save]');
    await p2.waitForFunction(() => !document.querySelector('[data-edit-profile-form]'));
    await waitToast(p2, 'Profile updated');
    const cleared = await until(async () => {
      const r = await dbProfile(p2);
      return r.profile.birthday_month === null && r.profile.birthday_day === null ? r : null;
    }, 'birthday cleared in profile');
    assert.equal(cleared.profile.birthday_asked, true);
    await p2.reload({ waitUntil: 'domcontentloaded' });
    await p2.waitForSelector('[data-edit-profile]', { state: 'visible' });
    await go(p2, '#/home', '[data-quick-compose]');
    await p2.waitForTimeout(400);
    assert.equal(await p2.locator('[data-birthday-prompt]').count(), 0, 'cleared birthday does not re-prompt');
    return { set: [7, 4], cleared: true };
  });
  await app2.ctx.close();

  /* ================================================================== */
  /* Context 3 — skip the birthday prompt                               */
  /* ================================================================== */
  const app3 = await openApp(browser);
  const p3 = app3.page;
  errorBuckets.push({ name: 'ctx3', errors: app3.errors });
  await signup(p3, { name: 'Sky Moss', username: 'sky.moss', email: 'sky@example.com' });

  await run('“Not now” dismisses the birthday prompt for good (still asks only once)', async () => {
    await p3.locator('[data-birthday-prompt]').waitFor({ state: 'visible' });
    await p3.click('[data-birthday-skip]');
    await p3.waitForFunction(() => !document.querySelector('[data-birthday-prompt]'));
    await waitToast(p3, 'No problem');
    const prof = await until(async () => {
      const r = await dbProfile(p3);
      return r.profile.birthday_asked ? r : null;
    }, 'birthday_asked saved after skip');
    assert.equal(prof.profile.birthday_month, null);
    assert.equal(prof.profile.birthday_day, null);
    assert.ok(prof.profile.timezone, 'timezone still captured on skip');
    await p3.reload({ waitUntil: 'domcontentloaded' });
    await p3.waitForSelector('[data-quick-compose]', { state: 'visible' });
    await p3.waitForTimeout(400);
    assert.equal(await p3.locator('[data-birthday-prompt]').count(), 0, 'prompt stays gone after reload');
    return { skipped: true };
  });
  await app3.ctx.close();

  /* ================================================================== */
  await run('no page errors or console errors across all Phase 1 scenarios', async () => {
    const errs = errorBuckets.flatMap((b) => b.errors.map((e) => b.name + ': ' + e));
    assert.deepEqual(errs, []);
    return { buckets: errorBuckets.length };
  });
} catch (err) {
  console.log('HARNESS ERROR', (err && err.stack) || err);
  fail++;
}

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log('Failures:\n' + failures.map((f) => '  - ' + f).join('\n'));
try { await browser.close(); } catch { /* ignore */ }
try { server.kill(); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
