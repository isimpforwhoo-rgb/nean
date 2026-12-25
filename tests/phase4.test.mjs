#!/usr/bin/env node
/*
 * NEAN — Phase 4 UI tests (roadmap Phase 3: secrets & togetherness).
 * Runs against the in-memory mock client in one browser context with two
 * accounts in the same mock world: tester (the signed-in user) and fern
 * (mutual friend). Covers:
 *   • The 6 secret codes: frog choir (triple-tap), bunny hop (double-tap +
 *     swipe up), cat nap (gently wake the sleeping cat), mushroom ring (tap
 *     the flashed order), time travel (spin the pixel clock) and star wish
 *     (catch the morphing star → wish capsule). Each effect is repeatable,
 *     unlocks its butterfly once, plays a tiny synth sound and respects its
 *     existing FX group.
 *   • Star-wish capsules: sealed until their date (default one week), own
 *     profile capsule, open reveals the body.
 *   • Golden-hour sparkle frame: server-set flag → golden frame + chip on
 *     golden-hour posts, none on other posts; clients can't forge it.
 *   • Firefly jar: tappable fireflies for an online mutual friend, two taps
 *     within 60 s fill it, 20 makes it glow on both profiles.
 *   • Umbrella: rain + both open the same DM → umbrella over both avatars;
 *     clear weather or weather group off → no umbrella.
 *   • Campfire: group chat with 3+ active members shows a campfire that
 *     grows with each extra online member (rides the ambience group).
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const PORT = Number(process.env.PHASE4_PORT) || 5205;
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
  const cur = await page.evaluate(() => location.hash);
  if (cur === hash && hash !== '#/home') {
    await page.evaluate(() => { location.hash = '#/home'; });
    await sleep(160);
  }
  await page.evaluate((h) => { location.hash = h; }, hash);
  if (readySelector) await page.waitForSelector(readySelector, { state: 'visible', timeout: 10000 });
  else await sleep(300);
}
async function openApp(browser, contextOpts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 }, ...contextOpts });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const loc = (m.location && m.location()) || {};
    errors.push('console: ' + m.text() + (loc.url ? ' @ ' + loc.url : ''));
  });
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
  await page.waitForSelector('.side-nav', { state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => !!window.__papillon?.state?.me, null, { timeout: 10000 });
  if (!(await page.evaluate(() => location.hash === '#/home'))) await go(page, '#/home', '[data-quick-compose]');
  await page.waitForTimeout(400);
}
async function signOut(page) {
  await go(page, '#/settings', '[data-signout]');
  await page.click('[data-signout]');
  await page.waitForSelector('.auth-tab[data-mode="signup"]', { state: 'visible', timeout: 10000 });
}
async function switchTo(page, idOrEmail) {
  const ok = await page.evaluate((k) => window.__papillonMock.switchUser(k), idOrEmail);
  assert.ok(ok, 'mock account exists for ' + idOrEmail);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.side-nav', { state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => !!window.__papillon?.state?.me, null, { timeout: 10000 });
  await sleep(250);
}
const TABLES = (page) => page.evaluate(() => window.__papillonMock.tables());
const mockMe = (page) => page.evaluate(() => window.__papillonMock.me());
const fx = (page, expr) => page.evaluate((code) => {
  const f = window.__papillon.fx;
  // eslint-disable-next-line no-new-func
  return new Function('fx', 'return (' + code + ')')(f);
}, expr);
async function setFx(page, id, on) {
  await page.evaluate(async ({ id, on }) => {
    const prefs = await import('/js/prefs.js');
    const cur = prefs.getPrefs();
    prefs.savePrefs({ fx: { ...cur.fx, [id]: on } });
  }, { id, on });
  await sleep(120);
}
async function unlockCount(page, key) {
  const me = await mockMe(page);
  const rows = (await TABLES(page)).collection_unlocks;
  return rows.filter((u) => u.user_id === me && u.item_kind === 'butterfly' && u.item_key === key).length;
}
const secretSnap = (page) => page.evaluate(() => window.__papillon.fx.secrets.snapshot());
const sfxKinds = (page) => page.evaluate(() => window.__papillon.fx.sfx().kinds);

async function spawnChar(page, kind) {
  await page.evaluate((k) => { const f = window.__papillon.fx; f.clearCharacters(); return f.spawnCharacter(k); }, kind);
  await page.waitForSelector(`.fx-char-${kind}`, { state: 'attached' });
  await sleep(60);
}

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
const TESTER = { name: 'Garden Tester', username: 'garden.tester', email: 'garden@example.com' };
const FERN = { name: 'Fern Friend', username: 'fern.friend', email: 'fern@example.com' };
const SAM = { name: 'Sam Stranger', username: 'sam.stranger', email: 'sam@example.com' };
const RIO = { name: 'Rio River', username: 'rio.river', email: 'rio@example.com' };

try {
  const app = await openApp(browser);
  const p = app.page;
  C.ctx = app.ctx; C.p = p;
  errorBuckets.push({ name: 'main', errors: app.errors });

  /* ================================================================== */
  /* Setup: two accounts, mutual friends                               */
  /* ================================================================== */
  await signup(p, TESTER);
  C.tester = await mockMe(p);
  await signOut(p);
  await signup(p, FERN);
  C.fern = await mockMe(p);
  // Two more real accounts for the group-chat campfire (demo profiles cannot join groups).
  await signOut(p);
  await signup(p, SAM);
  C.sam = await mockMe(p);
  await signOut(p);
  await signup(p, RIO);
  C.rio = await mockMe(p);
  await p.evaluate(({ tester, fern }) => {
    const m = window.__papillonMock;
    m.insertRow('follows', { follower_id: fern, following_id: tester, status: 'accepted' });
    m.insertRow('follows', { follower_id: tester, following_id: fern, status: 'accepted' });
    m.updateRowById('profiles', tester, { timezone: 'UTC' });
  }, { tester: C.tester, fern: C.fern });
  await switchTo(p, C.tester);
  assert.equal(await mockMe(p), C.tester);
  await go(p, '#/home', '[data-quick-compose]');

  /* ================================================================== */
  await run('secret codes: six gesture codes mapped to their existing FX groups, with debug hooks', async () => {
    const info = await p.evaluate(async () => {
      const s = await import('/js/secrets.js');
      const fxObj = window.__papillon.fx;
      return {
        codes: s.SECRET_CODES.map((c) => ({ key: c.key, group: c.group, name: c.name })),
        snap: fxObj.secrets.snapshot(),
        helpers: { mushroomRing: typeof fxObj.mushroomRing, spinClock: typeof fxObj.spinClock, clock: typeof fxObj.clock, sfx: typeof fxObj.sfx, fireflies: typeof fxObj.fireflies }
      };
    });
    assert.deepEqual(info.codes.map((c) => c.key).sort(), ['bunny_hop', 'cat_nap', 'frog_choir', 'mushroom_ring', 'star_wish', 'time_travel']);
    const by = Object.fromEntries(info.codes.map((c) => [c.key, c]));
    assert.equal(by.frog_choir.group, 'characters');
    assert.equal(by.bunny_hop.group, 'characters');
    assert.equal(by.cat_nap.group, 'characters');
    assert.equal(by.mushroom_ring.group, 'celebrate');
    assert.equal(by.time_travel.group, 'ambience');
    assert.equal(by.star_wish.group, 'events');
    assert.equal(by.frog_choir.name, 'Choirwing');
    assert.equal(by.bunny_hop.name, 'Hopwing');
    assert.equal(by.cat_nap.name, 'Dozewing');
    assert.equal(by.mushroom_ring.name, 'Ringwing');
    assert.equal(by.time_travel.name, 'Clockwing');
    assert.equal(by.star_wish.name, 'Wishwing');
    for (const c of info.codes) {
      assert.equal(info.snap[c.key].gestures, 0, c.key + ' starts with no gestures');
      assert.equal(info.snap[c.key].claimed, false);
    }
    assert.ok(info.helpers.mushroomRing === 'function' && info.helpers.spinClock === 'function' && info.helpers.clock === 'function' && info.helpers.sfx === 'function' && info.helpers.fireflies === 'function');
    return { codes: info.codes.length };
  });

  /* ================================================================== */
  await run('frog choir: triple-tap the frog → choir + croak, unlocks Choirwing once; effect repeats', async () => {
    assert.equal(await unlockCount(p, 'frog_choir'), 0);
    await spawnChar(p, 'frog');
    await p.evaluate(() => { const el = document.querySelector('.fx-char-frog'); el.click(); el.click(); el.click(); });
    await waitToast(p, 'New butterfly unlocked: Choirwing');
    let snap = await secretSnap(p);
    assert.equal(snap.frog_choir.gestures, 1);
    assert.equal(snap.frog_choir.claimed, true);
    assert.equal(await unlockCount(p, 'frog_choir'), 1, 'Choirwing granted exactly once');
    const row = (await TABLES(p)).collection_unlocks.find((u) => u.item_key === 'frog_choir');
    assert.equal(row.item_kind, 'butterfly');
    assert.equal(row.source, 'code:frog_choir');
    assert.ok(await p.locator('.fx-char-frog.is-choir').count() >= 1, 'frog choir effect is on screen');
    assert.ok((await fx(p, 'fx.characters().filter((c) => c.kind === "frog").length')) >= 3, 'two extra frogs join the choir');
    assert.ok((await sfxKinds(p)).croak >= 1, 'croak synth played');
    // Only two quick taps do nothing.
    await spawnChar(p, 'frog');
    await p.evaluate(() => { const el = document.querySelector('.fx-char-frog'); el.click(); el.click(); });
    await sleep(250);
    snap = await secretSnap(p);
    assert.equal(snap.frog_choir.gestures, 1, 'two taps are not enough');
    // The effect can be played again, but the unlock never duplicates.
    await p.waitForFunction(() => document.querySelector('.fx-char-frog') && !document.querySelector('.fx-char-frog.is-choir'));
    await p.evaluate(() => { const el = document.querySelector('.fx-char-frog'); el.click(); el.click(); el.click(); });
    await until(async () => (await secretSnap(p)).frog_choir.gestures === 2, 'second frog choir');
    assert.equal(await unlockCount(p, 'frog_choir'), 1, 'no duplicate unlock');
    await fx(p, 'fx.clearCharacters()');
    return { choir: true, repeats: true };
  });

  /* ================================================================== */
  await run('bunny hop: double-tap then swipe up → big hop + synth, unlocks Hopwing', async () => {
    await spawnChar(p, 'bunny');
    await p.evaluate(() => {
      const el = document.querySelector('.fx-char-bunny');
      el.click();
      el.click();
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height * 0.6;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7, clientX: x, clientY: y }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7, clientX: x, clientY: y - 44 }));
    });
    await waitToast(p, 'New butterfly unlocked: Hopwing');
    const snap = await secretSnap(p);
    assert.equal(snap.bunny_hop.gestures, 1);
    assert.equal(await unlockCount(p, 'bunny_hop'), 1);
    assert.ok(await p.locator('.fx-char-bunny.is-big-hop').count() >= 1, 'bunny performs a big hop');
    assert.ok((await sfxKinds(p)).hop >= 1, 'hop synth played');
    // A single tap + swipe is not the code.
    await p.waitForFunction(() => !document.querySelector('.fx-char-bunny.is-big-hop'));
    await p.evaluate(() => {
      const el = document.querySelector('.fx-char-bunny');
      el.click();
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height * 0.6;
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 8, clientX: x, clientY: y }));
      el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 8, clientX: x, clientY: y - 44 }));
    });
    await sleep(300);
    assert.equal((await secretSnap(p)).bunny_hop.gestures, 1, 'single tap + swipe does nothing');
    // A double-tap without the swipe does nothing either.
    await p.evaluate(() => { const el = document.querySelector('.fx-char-bunny'); el.click(); el.click(); });
    await sleep(300);
    assert.equal((await secretSnap(p)).bunny_hop.gestures, 1, 'double-tap without swipe does nothing');
    await fx(p, 'fx.clearCharacters()');
    return { hop: true };
  });

  /* ================================================================== */
  await run('cat nap: gently waking the sleeping cat → stretch + purr, unlocks Dozewing', async () => {
    await p.evaluate(() => { const f = window.__papillon.fx; f.clearCharacters(); f.idle(); f.spawnCharacter('cat'); });
    await p.waitForSelector('.fx-char-cat', { state: 'attached' });
    await p.evaluate(() => window.__papillon.fx.advanceCharacters(4200));
    const before = await fx(p, 'fx.characters()');
    assert.equal(before.find((c) => c.kind === 'cat')?.state, 'sleeping', 'cat falls asleep while idle');
    await p.evaluate(() => document.querySelector('.fx-char-cat').click());
    await waitToast(p, 'New butterfly unlocked: Dozewing');
    const snap = await secretSnap(p);
    assert.equal(snap.cat_nap.gestures, 1);
    assert.equal(await unlockCount(p, 'cat_nap'), 1);
    await until(async () => {
      const c = (await fx(p, 'fx.characters()')).find((x) => x.kind === 'cat');
      return c && c.state !== 'sleeping' ? c : null;
    }, 'cat wakes up');
    assert.ok((await sfxKinds(p)).purr >= 1, 'purr synth played');
    await p.evaluate(() => window.__papillon.fx.clearCharacters());
    return { nap: true };
  });

  /* ================================================================== */
  await run('mushroom ring: mushrooms flash a random order; tapping it back grows a fairy circle and unlocks Ringwing', async () => {
    const seq1 = await p.evaluate(() => window.__papillon.fx.mushroomRing());
    assert.ok(Array.isArray(seq1) && seq1.length === 3, 'a three-flash sequence is shown: ' + JSON.stringify(seq1));
    assert.ok(seq1.every((i) => i === 0 || i === 1));
    assert.ok(seq1[0] === seq1[2] && seq1[1] !== seq1[0], 'mushrooms alternate: ' + JSON.stringify(seq1));
    // Wrong order → resets, no unlock.
    const wrong = seq1[0] === 0 ? 1 : 0;
    await p.evaluate((i) => document.querySelectorAll('.fx-mushroom')[i].click(), wrong);
    let snap = await secretSnap(p);
    assert.equal(snap.mushroom_ring.gestures, 0, 'wrong tap does not count');
    assert.equal(await p.locator('.fx-mushroom.is-flash, .fx-mushrooms.is-ring-armed').count(), 0);
    // Right order → fairy circle + chime.
    const seq2 = await p.evaluate(() => window.__papillon.fx.mushroomRing());
    await p.evaluate((seq) => { const btns = document.querySelectorAll('.fx-mushroom'); for (const i of seq) btns[i].click(); }, seq2);
    await waitToast(p, 'New butterfly unlocked: Ringwing');
    snap = await secretSnap(p);
    assert.equal(snap.mushroom_ring.gestures, 1);
    assert.equal(await unlockCount(p, 'mushroom_ring'), 1);
    assert.ok(await p.locator('.fx-mushroom-ring, .fx-mushrooms.is-fairy-circle').count() >= 1, 'fairy circle effect appears');
    const ms = await p.evaluate(() => window.__papillon.fx.celebrate.mushroomSnapshot());
    assert.ok(ms.ring && ms.ring.done >= 1, 'snapshot records the finished ring');
    assert.ok((await sfxKinds(p)).chime >= 1, 'mushroom chime played');
    // A finished ring cannot be tapped again by accident; normal boops still work.
    const hopsBefore = ms.hops;
    await p.evaluate(() => document.querySelectorAll('.fx-mushroom')[0].click());
    const ms2 = await p.evaluate(() => window.__papillon.fx.celebrate.mushroomSnapshot());
    assert.ok(ms2.hops > hopsBefore, 'booping a mushroom still hops it');
    return { seq: seq2 };
  });

  /* ================================================================== */
  await run('time travel: spinning the pixel clock fast-forwards the sky preview and unlocks Clockwing', async () => {
    const clockText = () => p.evaluate(() => document.querySelector('.sidebar [data-nean-clock] .clock-time')?.textContent || '');
    const before = await p.evaluate(() => window.__papillon.fx.clock());
    const textBefore = await clockText();
    assert.ok(textBefore.length >= 4, 'pixel clock is showing a time');
    const info = await p.evaluate(() => window.__papillon.fx.spinClock(3));
    assert.ok(info.boost > before.boost, 'spinning advances the sky preview (' + before.boost + ' → ' + info.boost + ')');
    assert.ok(info.spins > before.spins, 'spin counted');
    await waitToast(p, 'New butterfly unlocked: Clockwing');
    const snap = await secretSnap(p);
    assert.equal(snap.time_travel.gestures, 1);
    assert.equal(await unlockCount(p, 'time_travel'), 1);
    assert.ok(await p.locator('.nean-clock.is-spinning').count() >= 1, 'clock spins');
    const textAfter = await until(async () => { const t = await clockText(); return t !== textBefore ? t : null; }, 'clock text changes');
    assert.notEqual(textAfter, textBefore);
    // Wheel over the pixel clock also gives it a spin.
    const spinBeforeWheel = await p.evaluate(() => window.__papillon.fx.clock());
    await p.evaluate(() => {
      const el = document.querySelector('.sidebar [data-nean-clock]');
      el.dispatchEvent(new WheelEvent('wheel', { deltaY: 240, bubbles: true, cancelable: true }));
    });
    await until(async () => (await p.evaluate(() => window.__papillon.fx.clock())).spins > spinBeforeWheel.spins, 'wheel spins the clock');
    await until(async () => (await secretSnap(p)).time_travel.gestures >= 2, 'spinning again repeats the gesture');
    assert.equal(await unlockCount(p, 'time_travel'), 1, 'still one Clockwing');
    return { before: before.boost, after: (await p.evaluate(() => window.__papillon.fx.clock())).boost };
  });

  /* ================================================================== */
  await run('star wish: catching the morphing star unlocks Wishwing and opens the wish dialog; the wish capsule stays sealed until its date', async () => {
    await p.evaluate(() => window.__papillon.fx.event('morph'));
    await p.waitForSelector('.fx-morph-star', { state: 'visible' });
    await p.evaluate(() => document.querySelector('.fx-morph-star').click());
    await p.waitForSelector('[data-wish-dialog]', { state: 'visible' });
    await waitToast(p, 'New butterfly unlocked: Wishwing');
    let snap = await secretSnap(p);
    assert.equal(snap.star_wish.gestures, 1);
    assert.equal(await unlockCount(p, 'star_wish'), 1);
    assert.ok(await p.locator('.fx-morph-star').count() === 0, 'caught star disappears');
    assert.ok((await sfxKinds(p)).twinkle >= 1, 'twinkle synth played');

    // Dialog: 300-char counter + limit, default date one week ahead.
    assert.equal(await p.locator('[data-wish-body]').getAttribute('maxlength'), '300');
    assert.equal((await p.locator('[data-wish-count]').textContent()).trim(), '0 / 300');
    const defaultDays = await p.evaluate(() => {
      const v = document.querySelector('[data-wish-when]')?.value || '';
      const t = new Date(v).getTime();
      return Number.isFinite(t) ? (t - Date.now()) / 86400000 : null;
    });
    assert.ok(defaultDays != null && Math.abs(defaultDays - 7) < 0.2, 'default open date is one week ahead (' + defaultDays + ' days)');
    await p.evaluate(() => {
      const el = document.querySelector('[data-wish-body]');
      el.value = 'w'.repeat(301);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal((await p.locator('[data-wish-count]').textContent()).trim(), '301 / 300');
    await p.click('[data-wish-save]');
    await until(async () => {
      const t = await p.locator('[data-wish-error]').textContent().catch(() => '');
      return /300/.test(t) ? t : null;
    }, 'over-long wish error');
    assert.equal((await TABLES(p)).wishes.length, 0, 'no wish was saved');
    const body = 'I wish for slow sunsets and gentle mornings.';
    await p.fill('[data-wish-body]', body);
    await p.click('[data-wish-save]');
    await waitToast(p, 'wish is sealed');
    await p.waitForFunction(() => !document.querySelector('[data-wish-dialog]'));
    const wish = await until(async () => (await TABLES(p)).wishes[0] || null, 'wish row saved');
    assert.equal(wish.user_id, C.tester);
    assert.equal(wish.body, body);
    assert.equal(wish.opened_at, null);
    const aheadDays = (new Date(wish.opens_at).getTime() - new Date(wish.created_at).getTime()) / 86400000;
    assert.ok(Math.abs(aheadDays - 7) < 0.05, 'wish opens in ~7 days (' + aheadDays.toFixed(2) + ')');
    // A wish can't be inserted directly from the client (RPC only).
    const direct = await p.evaluate(() => window.__papillonMock.rpc('make_wish', { p_body: '   ', p_opens_at: new Date(Date.now() + 3600000).toISOString() }));
    assert.equal(direct.data.ok, false);
    assert.equal(direct.data.error, 'empty');

    // Own profile: sealed wish capsule (no body in the DOM).
    await go(p, '#/u/' + TESTER.username, '[data-wish-capsule]');
    await p.waitForSelector('[data-wish-capsule][data-wish-state="sealed"]', { state: 'visible' });
    const sealedText = await p.locator('[data-wish-capsule]').textContent();
    assert.ok(/Sealed wish/i.test(sealedText), 'capsule says it is sealed: ' + sealedText);
    assert.ok(!sealedText.includes(body), 'sealed capsule never shows the wish text');
    assert.equal(await p.locator('[data-wish-open]').count(), 0, 'cannot open a sealed wish');

    // Time passes: opens_at is now in the past → ready to open, still hidden until opened.
    await p.evaluate((id) => window.__papillonMock.updateRowById('wishes', id, { opens_at: new Date(Date.now() - 60000).toISOString() }), wish.id);
    await go(p, '#/home', '[data-quick-compose]');
    await go(p, '#/u/' + TESTER.username, '[data-wish-capsule]');
    await p.waitForSelector('[data-wish-capsule][data-wish-state="ready"]', { state: 'visible' });
    const readyText = await p.locator('[data-wish-capsule]').textContent();
    assert.ok(!readyText.includes(body), 'ready capsule still hides the body before opening');
    await p.click('[data-wish-open]');
    await p.waitForSelector('[data-wish-viewer]', { state: 'visible' });
    assert.ok((await p.locator('[data-wish-viewer]').textContent()).includes(body), 'opening the wish reveals it');
    const opened = await until(async () => (await TABLES(p)).wishes.find((w) => w.id === wish.id && w.opened_at) || null, 'opened_at recorded');
    assert.ok(opened.opened_at);
    await p.click('[data-wish-viewer] [data-wish-close]');
    await p.waitForFunction(() => !document.querySelector('[data-wish-viewer]'));
    await p.waitForSelector('[data-wish-capsule][data-wish-state="opened"]', { state: 'visible' });
    assert.ok((await p.locator('[data-wish-capsule]').textContent()).includes(body), 'opened capsule shows the wish');
    // Wishes stay private: another account has no wish capsule on tester's profile.
    await switchTo(p, C.fern);
    await go(p, '#/u/' + TESTER.username, '[data-garden]');
    await sleep(500);
    assert.equal(await p.locator('[data-wish-capsule]').count(), 0, 'wishes are private to their owner');
    await switchTo(p, C.tester);
    await go(p, '#/home', '[data-quick-compose]');
    return { wish: 'sealed then opened' };
  });

  /* ================================================================== */
  await run('golden hour: server-flagged golden-hour posts get a sparkle frame + chip; other posts do not', async () => {
    const info = await p.evaluate(() => {
      const m = window.__papillonMock;
      const me = m.me();
      // 19:00 UTC on 15 June is inside the mock's UTC golden window (sunset 19:20 ± 45 min).
      m.setNow('2026-06-15T19:00:00Z');
      const gold = m.insertRow('posts', { author_id: me, caption: 'Golden hour glow' });
      m.setNow('2026-06-15T12:00:00Z');
      const plain = m.insertRow('posts', { author_id: me, caption: 'Plain midday' });
      const forged = m.insertRow('posts', { author_id: me, caption: 'Forged frame?', golden_hour: true });
      m.clearNow();
      return { gold, plain, forged };
    });
    assert.equal(info.gold.golden_hour, true, 'mock trigger flags a golden-hour post');
    assert.equal(info.plain.golden_hour, false);
    assert.equal(info.forged.golden_hour, false, 'a client-supplied flag is ignored by the trigger');
    C.goldPost = info.gold.id;
    C.plainPost = info.plain.id;

    await go(p, '#/post/' + info.gold.id, '.post-card');
    await p.waitForSelector('.post-card[data-post-id="' + info.gold.id + '"][data-golden="true"].is-golden', { state: 'visible' });
    assert.equal(await p.locator('.post-card[data-post-id="' + info.gold.id + '"] [data-golden-frame]').count(), 1, 'golden frame is rendered');
    const chip = await p.locator('.post-card[data-post-id="' + info.gold.id + '"] [data-golden-chip]').textContent();
    assert.ok(/Golden hour/i.test(chip), 'golden hour chip: ' + chip);
    await go(p, '#/post/' + info.plain.id, '.post-card');
    await p.waitForSelector('.post-card[data-post-id="' + info.plain.id + '"][data-golden="false"]', { state: 'visible' });
    assert.equal(await p.locator('.post-card[data-post-id="' + info.plain.id + '"] [data-golden-frame]').count(), 0, 'plain posts have no golden frame');
    assert.equal(await p.locator('.post-card[data-post-id="' + info.plain.id + '"] [data-golden-chip]').count(), 0);
    // The frame survives calm mode as a static golden border (sparkle motion off).
    await go(p, '#/post/' + info.gold.id, '.post-card');
    const calm = await p.evaluate(() => {
      document.body.classList.add('no-anim');
      const frame = document.querySelector('.post-card.is-golden [data-golden-frame]');
      const anim = frame ? getComputedStyle(frame.querySelector('i') || frame).animationName : 'missing';
      document.body.classList.remove('no-anim');
      return anim;
    });
    assert.equal(calm, 'none', 'sparkle animation is off in calm mode');
    await go(p, '#/home', '[data-quick-compose]');
    return { golden: info.gold.id.slice(0, 8) };
  });

  /* ================================================================== */
  await run('FX groups: secret-code effects respect their existing effect groups', async () => {
    // Ambient events off → no morphing star hit target.
    await setFx(p, 'events', false);
    assert.equal(await p.evaluate(() => window.__papillon.fx.event('morph')), false);
    assert.equal(await p.locator('.fx-morph-star').count(), 0);
    await setFx(p, 'events', true);
    assert.equal(await p.evaluate(() => window.__papillon.fx.event('morph')), true);
    await p.waitForSelector('.fx-morph-star', { state: 'attached' });
    await setFx(p, 'events', false);
    await p.waitForFunction(() => !document.querySelector('.fx-morph-star'));
    await setFx(p, 'events', true);

    // Celebrations off → mushrooms layer off and no ring game.
    await setFx(p, 'celebrate', false);
    await p.waitForFunction(() => !document.querySelector('.fx-mushrooms.on'));
    assert.equal(await p.evaluate(() => window.__papillon.fx.mushroomRing()), null);
    await setFx(p, 'celebrate', true);
    await p.waitForSelector('.fx-mushrooms.on', { state: 'attached' });
    assert.ok(Array.isArray(await p.evaluate(() => window.__papillon.fx.mushroomRing())));

    // Characters off → no walking characters (so no character codes).
    await setFx(p, 'characters', false);
    await p.waitForFunction(() => !document.querySelector('.fx-char'));
    assert.equal(await p.evaluate(() => window.__papillon.fx.spawnCharacter('cat')), null);
    await setFx(p, 'characters', true);

    // Ambience off → clock is hidden and cannot be spun.
    await setFx(p, 'ambience', false);
    await p.waitForFunction(() => [...document.querySelectorAll('[data-nean-clock]')].every((el) => el.hidden));
    const spinsOff = await p.evaluate(() => window.__papillon.fx.spinClock(1));
    assert.equal(spinsOff, null, 'clock cannot spin without ambience');
    await setFx(p, 'ambience', true);
    await p.waitForFunction(() => [...document.querySelectorAll('[data-nean-clock]')].some((el) => !el.hidden));
    return { gated: true };
  });

  /* ================================================================== */
  await run('firefly jar: online mutual friend → tappable fireflies; two taps within 60 s fill it; 20 glows on both profiles', async () => {
    await go(p, '#/home', '[data-quick-compose]');
    const nowIso = () => new Date().toISOString();
    await p.evaluate(({ tester, fern, now }) => {
      const m = window.__papillonMock;
      m.updateRowById('profiles', tester, { last_seen_at: now });
      m.updateRowById('profiles', fern, { last_seen_at: now });
      m.injectPresence(fern, true);
    }, { tester: C.tester, fern: C.fern, now: nowIso() });
    const jarSel = `.firefly-jar[data-partner="${C.fern}"]`;
    await p.waitForSelector(jarSel, { state: 'visible', timeout: 8000 });
    assert.equal(await p.locator(`${jarSel} [data-firefly-count]`).textContent(), '0 / 20');

    // Non-mutual friend is rejected by the server.
    const demo = (await TABLES(p)).profiles.find((x) => x.is_demo);
    const notMutual = await p.evaluate((other) => window.__papillonMock.rpc('tap_firefly', { p_other: other }), demo.id);
    assert.equal(notMutual.data.ok, false);
    assert.equal(notMutual.data.error, 'not_mutual');

    // Tester taps → waits.
    await p.click(`${jarSel} [data-firefly-tap]`);
    await waitToast(p, 'waiting');
    await p.waitForSelector(`${jarSel}.is-waiting`, { state: 'visible' });
    let t = await TABLES(p);
    const jarRow = t.firefly_jars.find((j) => [j.user_a, j.user_b].includes(C.tester) && [j.user_a, j.user_b].includes(C.fern));
    assert.ok(jarRow, 'jar created for the pair');
    assert.equal(jarRow.count, 0);

    // Fern taps within 60 s → +1, tester's widget updates live.
    await p.evaluate(({ me, now }) => window.__papillonMock.updateRowById('profiles', me, { last_seen_at: now }), { me: C.tester, now: nowIso() });
    const m1 = await p.evaluate(({ fern, tester }) => window.__papillonMock.rpcAs(fern, 'tap_firefly', { p_other: tester }), { fern: C.fern, tester: C.tester });
    assert.equal(m1.data.ok, true);
    assert.equal(m1.data.matched, true);
    assert.equal(m1.data.count, 1);
    await p.waitForFunction((sel) => document.querySelector(sel)?.dataset.count === '1', jarSel);
    assert.equal(await p.locator(`${jarSel} [data-firefly-count]`).textContent(), '1 / 20');

    // Fast-forward to 19, then one more paired tap fills the jar.
    await p.evaluate(({ id }) => window.__papillonMock.updateRowById('firefly_jars', id, { count: 19 }), { id: jarRow.id });
    await p.waitForFunction((sel) => document.querySelector(sel)?.dataset.count === '19', jarSel);
    await p.click(`${jarSel} [data-firefly-tap]`);
    await sleep(200);
    await p.evaluate(({ me, now }) => window.__papillonMock.updateRowById('profiles', me, { last_seen_at: now }), { me: C.tester, now: nowIso() });
    const m2 = await p.evaluate(({ fern, tester }) => window.__papillonMock.rpcAs(fern, 'tap_firefly', { p_other: tester }), { fern: C.fern, tester: C.tester });
    assert.equal(m2.data.matched, true);
    assert.equal(m2.data.count, 20);
    assert.equal(m2.data.full, true);
    await waitToast(p, 'glowing');
    await p.waitForSelector(`${jarSel}.is-full`, { state: 'visible' });
    assert.equal(await p.locator(`${jarSel} [data-firefly-count]`).textContent(), '20 / 20');

    // Glow appears on both profiles (and not on unrelated ones).
    await go(p, '#/u/' + TESTER.username, '[data-garden]');
    await p.waitForSelector('[data-firefly-glow]', { state: 'visible' });
    assert.ok(/Fern Friend/.test(await p.locator('[data-firefly-glow]').textContent()), 'own profile names the glowing partner');
    await go(p, '#/u/' + FERN.username, '[data-garden]');
    await p.waitForSelector('[data-firefly-glow]', { state: 'visible' });
    assert.ok(/Firefly jar glowing/i.test(await p.locator('[data-firefly-glow]').textContent()));

    // Partner goes offline → the jar widget goes away.
    await p.evaluate((fern) => window.__papillonMock.injectPresence(fern, false), C.fern);
    await p.waitForFunction((sel) => !document.querySelector(sel), jarSel);
    await go(p, '#/home', '[data-quick-compose]');
    return { count: 20, glow: true };
  });

  /* ================================================================== */
  await run('umbrella: rain + both people in the same DM → umbrella covers both avatars; clear or weather off → none', async () => {
    const conv = await p.evaluate((other) => window.__papillonMock.rpc('get_or_create_direct_conversation', { p_other: other }), C.fern);
    assert.equal(conv.error, null);
    C.convId = conv.data;
    await p.evaluate(() => window.__papillon.fx.weather.set('rain'));
    const wsnap = await fx(p, 'fx.weather.snapshot()');
    assert.equal(wsnap.kind, 'rain');
    assert.equal(wsnap.on, true, 'rain layer is running');
    await go(p, `#/chat/${C.convId}`, '[data-chat-more]');
    await sleep(250);
    assert.equal(await p.locator('[data-umbrella]').count(), 0, 'no umbrella until the other person opens the chat too');
    assert.equal(await p.locator('[data-campfire]').count(), 0, 'direct chats never show a campfire');

    // The other person opens the same chat → their broadcast arrives.
    await p.evaluate(({ convId, fern }) => window.__papillonMock.injectBroadcast('umbrella', { conversation_id: convId, user_id: fern }), { convId: C.convId, fern: C.fern });
    await p.waitForSelector('[data-chat-header] [data-umbrella]', { state: 'visible' });
    const ub = await p.evaluate(() => {
      const el = document.querySelector('[data-chat-header] [data-umbrella]');
      return { avatars: el.querySelectorAll('.avatar').length, text: el.textContent || '', cls: el.className };
    });
    assert.equal(ub.avatars, 2, 'umbrella covers both avatars');
    assert.ok(/umbrella/i.test(ub.cls));

    // Weather clears → umbrella folds away.
    await p.evaluate(() => window.__papillon.fx.weather.set('clear'));
    await p.waitForFunction(() => !document.querySelector('[data-umbrella]'));
    // Raining again + the other person's ping → back; switching the weather group off removes it.
    await p.evaluate(() => window.__papillon.fx.weather.set('rain'));
    await p.evaluate(({ convId, fern }) => window.__papillonMock.injectBroadcast('umbrella', { conversation_id: convId, user_id: fern }), { convId: C.convId, fern: C.fern });
    await p.waitForSelector('[data-umbrella]', { state: 'visible' });
    await setFx(p, 'weather', false);
    await p.waitForFunction(() => !document.querySelector('[data-umbrella]'));
    await setFx(p, 'weather', true);
    await p.evaluate(() => window.__papillon.fx.weather.set('auto'));
    await go(p, '#/home', '[data-quick-compose]');
    return { avatars: 2 };
  });

  /* ================================================================== */
  await run('campfire: a group chat with 3+ active members shows a campfire that grows with each extra online friend', async () => {
    const g = await p.evaluate(({ members }) => window.__papillonMock.rpc('create_group_conversation', { p_title: 'Camp', p_member_ids: members }), { members: [C.fern, C.sam, C.rio] });
    assert.equal(g.error, null);
    C.groupId = g.data;
    // Make sure only tester is online at first.
    await p.evaluate(({ fern, sam, rio }) => {
      const m = window.__papillonMock;
      for (const id of [fern, sam, rio]) m.injectPresence(id, false);
    }, { fern: C.fern, sam: C.sam, rio: C.rio });
    await go(p, `#/chat/${C.groupId}`, '[data-chat-more]');
    await sleep(300);
    assert.equal(await p.locator('[data-campfire]').count(), 0, 'no campfire with only 1 active member');
    // 2 active → still no campfire.
    await p.evaluate((fern) => window.__papillonMock.injectPresence(fern, true), C.fern);
    await until(async () => (await fx(p, 'window.__papillon.state.online.size')) >= 2, 'fern online');
    assert.equal(await p.locator('[data-campfire]').count(), 0, '2 active members is not enough');
    // 3 active → campfire appears.
    await p.evaluate((id) => window.__papillonMock.injectPresence(id, true), C.sam);
    await p.waitForSelector('[data-campfire]', { state: 'visible' });
    let cf = await p.evaluate(() => {
      const el = document.querySelector('[data-campfire]');
      return { active: el.dataset.active, cls: el.className, flames: el.querySelectorAll('.campfire-flame').length, text: el.textContent };
    });
    assert.equal(cf.active, '3');
    assert.ok(/campfire-3/.test(cf.cls), 'campfire-3 size class');
    assert.ok(cf.flames >= 1, 'pixel flame present');
    // 4 active → the fire grows.
    await p.evaluate((id) => window.__papillonMock.injectPresence(id, true), C.rio);
    await p.waitForFunction(() => document.querySelector('[data-campfire]')?.dataset.active === '4');
    cf = await p.evaluate(() => {
      const el = document.querySelector('[data-campfire]');
      return { active: el.dataset.active, cls: el.className, text: el.textContent };
    });
    assert.ok(/campfire-4/.test(cf.cls), 'campfire-4 size class');
    assert.ok(/4/.test(cf.text), 'label shows how many are gathered: ' + cf.text);
    // Someone leaves → shrinks back.
    await p.evaluate((fern) => window.__papillonMock.injectPresence(fern, false), C.fern);
    await p.waitForFunction(() => document.querySelector('[data-campfire]')?.dataset.active === '3');
    assert.ok(/campfire-3/.test(await p.locator('[data-campfire]').getAttribute('class')));
    // Ambience group off → no campfire.
    await setFx(p, 'ambience', false);
    await p.waitForFunction(() => !document.querySelector('[data-campfire]'));
    await setFx(p, 'ambience', true);
    await p.waitForSelector('[data-campfire]', { state: 'visible' });
    await p.evaluate((ids) => { for (const id of ids) window.__papillonMock.injectPresence(id, false); }, [C.sam, C.rio]);
    await p.waitForFunction(() => !document.querySelector('[data-campfire]'));
    await go(p, '#/home', '[data-quick-compose]');
    return { grownTo: 4 };
  });

  /* ================================================================== */
  await run('no page errors or console errors across all Phase 4 scenarios', async () => {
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
