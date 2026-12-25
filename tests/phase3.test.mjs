#!/usr/bin/env node
/*
 * NEAN — Phase 3 UI tests (Garden + Close garden + Butterfly messenger).
 * Runs against the in-memory mock client (tests/mock-client.js) in one browser
 * context, switching between three accounts in the same mock world:
 *   • tester   — garden owner
 *   • fern     — accepted follower, friend, close-garden member
 *   • stranger — signed-up account with no relationship to tester (later follows)
 * Covers: 3 pots for latest posts, watering once per day, follower/stranger
 * permissions, bloom → flower unlock → freed pot → next post, never-duplicate
 * flower types, Collection Flowers tab, midnight moonflower, dawn seed,
 * birthday candles, close-garden friend list, close-audience stories and
 * visibility, butterfly note composer (200 chars, 30/day), live fly-in,
 * Activity fallback + read receipt, and chat menu entry points.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const PORT = Number(process.env.PHASE3_PORT) || 5204;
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
  // Re-setting the same hash is a no-op in the browser; bounce through home so
  // route-driven pages remount with fresh data (e.g. after moving the mock clock).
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
// Swap the mock session to another account and reload into the app as them.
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
const mockNow = (page, iso) => page.evaluate((v) => window.__papillonMock.setNow(v), iso);
const clearNow = (page) => page.evaluate(() => window.__papillonMock.clearNow());
const profileOf = async (page, id) => (await TABLES(page)).profiles.find((p) => p.id === id);

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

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
const STRANGER = { name: 'Sam Stranger', username: 'sam.stranger', email: 'sam@example.com' };

async function gardenPots(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-garden] .garden-pot')].map((el) => ({
    id: el.dataset.potId,
    flower: el.dataset.flower,
    stage: Number(el.dataset.stage),
    waters: Number(el.dataset.waters),
    label: el.querySelector('[data-stage-label]')?.textContent || '',
    watersLabel: el.querySelector('[data-waters-label]')?.textContent || '',
    progress: el.querySelector('.garden-progress span')?.style.width || '',
    name: el.querySelector('.garden-flower-name')?.textContent || '',
    button: el.querySelector('[data-water-pot]') ? {
      disabled: !!el.querySelector('[data-water-pot]').disabled,
      text: el.querySelector('[data-water-pot]').textContent.trim()
    } : null,
    locked: el.querySelector('.garden-locked')?.textContent || null
  })));
}

try {
  const app = await openApp(browser);
  const p = app.page;
  C.ctx = app.ctx; C.p = p;
  errorBuckets.push({ name: 'main', errors: app.errors });

  /* ================================================================== */
  /* Setup: three accounts in one mock world                            */
  /* ================================================================== */
  await signup(p, TESTER);
  C.tester = await mockMe(p);
  await signOut(p);
  await signup(p, FERN);
  C.fern = await mockMe(p);
  await signOut(p);
  await signup(p, STRANGER);
  C.stranger = await mockMe(p);
  // Fern ↔ tester are accepted followers + friends; stranger has no relation to tester yet.
  await p.evaluate(({ tester, fern }) => {
    const m = window.__papillonMock;
    m.insertRow('follows', { follower_id: fern, following_id: tester, status: 'accepted' });
    m.insertRow('follows', { follower_id: tester, following_id: fern, status: 'accepted' });
  }, { tester: C.tester, fern: C.fern });
  await switchTo(p, C.tester);
  assert.equal(await mockMe(p), C.tester);
  // Three backdated posts so each gets a pot, newest first.
  const nowMs = Date.now();
  C.posts = await p.evaluate(({ tester, nowMs }) => {
    const m = window.__papillonMock;
    const out = [];
    for (let i = 3; i >= 1; i--) {
      const row = m.insertRow('posts', { author_id: tester, caption: 'Garden post ' + i, created_at: new Date(nowMs - i * 86400000).toISOString() });
      out.push(row.id);
    }
    return out; // [p1 (oldest) … p3 (newest)]
  }, { tester: C.tester, nowMs });
  await clearNow(p);

  /* ================================================================== */
  await run('garden: three pots grow the latest three posts, newest first, with unowned flower types', async () => {
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForFunction(() => document.querySelectorAll('[data-garden] .garden-pot').length === 3);
    const pots = await gardenPots(p);
    assert.equal(pots.length, 3);
    assert.deepEqual(new Set(pots.map((x) => x.flower)), new Set(['black_rose', 'purple_tulip', 'brown_rose']), 'newest three posts pick the first three unowned flower types');
    for (const pot of pots) {
      assert.equal(pot.waters, 0);
      assert.equal(pot.stage, 0);
      assert.equal(pot.label, 'Seed');
      assert.equal(pot.progress, '0%');
      assert.ok(pot.button && !pot.button.disabled && /Water/.test(pot.button.text), 'owner can water every fresh pot');
    }
    const count = await p.locator('[data-garden-count]').textContent();
    assert.ok(/0 \/ 5/.test(count), 'garden count starts at 0 / 5: ' + count);
    const potsTable = (await TABLES(p)).garden_pots.filter((g) => g.owner_id === C.tester);
    assert.equal(potsTable.length, 3);
    const byPost = Object.fromEntries(potsTable.map((g) => [g.post_id, g.flower_key]));
    assert.equal(byPost[C.posts[2]], 'black_rose', 'newest post → first flower');
    assert.equal(byPost[C.posts[1]], 'purple_tulip');
    assert.equal(byPost[C.posts[0]], 'brown_rose');
    C.potByFlower = Object.fromEntries(potsTable.map((g) => [g.flower_key, g.id]));
    return { flowers: pots.map((x) => x.flower) };
  });

  /* ================================================================== */
  await run('watering: increments growth, advances the stage, and locks after one water per day', async () => {
    const potId = C.potByFlower.black_rose;
    await p.click(`[data-water-pot="${potId}"]`);
    await waitToast(p, 'Watered — 1 of 10');
    await p.waitForFunction((id) => document.querySelector(`[data-pot-id="${id}"]`)?.dataset.waters === '1', potId);
    const pot = (await gardenPots(p)).find((x) => x.flower === 'black_rose');
    assert.equal(pot.waters, 1);
    assert.equal(pot.stage, 1, '1 water → sprout');
    assert.equal(pot.label, 'Sprout');
    assert.equal(pot.progress, '10%');
    assert.ok(/1 \/ 10 waters/.test(pot.watersLabel));
    assert.ok(pot.button && pot.button.disabled && /Watered today/.test(pot.button.text), 'water button locks for the day');
    const second = await p.evaluate((id) => window.__papillonMock.rpc('water_pot', { p_pot: id }), potId);
    assert.equal(second.error, null);
    assert.equal(second.data.ok, false);
    assert.equal(second.data.error, 'already_watered');
    const potRow = (await TABLES(p)).garden_pots.find((g) => g.id === potId);
    assert.equal(potRow.waters, 1, 'duplicate water did not change the count');
    const w = (await TABLES(p)).garden_waterings.filter((x) => x.pot_id === potId && x.user_id === C.tester);
    assert.equal(w.length, 1);
    return { waters: potRow.waters, stage: pot.stage };
  });

  /* ================================================================== */
  await run('permissions: an accepted follower can water and notifies the owner; a stranger sees the garden but cannot water', async () => {
    await switchTo(p, C.fern);
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForFunction(() => document.querySelectorAll('[data-garden] .garden-pot').length === 3);
    let pots = await gardenPots(p);
    const black = pots.find((x) => x.flower === 'black_rose');
    assert.ok(black.button && !black.button.disabled, 'follower can water a pot they have not watered today');
    assert.ok(pots.find((x) => x.flower === 'purple_tulip').button, 'follower sees water buttons on all growing pots');
    await p.click(`[data-water-pot="${C.potByFlower.black_rose}"]`);
    await waitToast(p, 'Watered — 2 of 10');
    await p.waitForFunction((id) => document.querySelector(`[data-pot-id="${id}"]`)?.dataset.waters === '2', C.potByFlower.black_rose);
    let t = await TABLES(p);
    const blackRow = t.garden_pots.find((g) => g.id === C.potByFlower.black_rose);
    assert.equal(blackRow.waters, 2);
    const waterNotif = t.notifications.find((n) => n.user_id === C.tester && n.type === 'water' && n.actor_id === C.fern);
    assert.ok(waterNotif, 'owner gets a water notification');
    assert.ok(/watered your/i.test(waterNotif.body));
    assert.equal(waterNotif.post_id, C.posts[2]);

    // Stranger (not following tester): garden is public, but watering is not offered or accepted.
    await switchTo(p, C.stranger);
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForFunction(() => document.querySelectorAll('[data-garden] .garden-pot').length === 3);
    pots = await gardenPots(p);
    assert.equal(pots.length, 3, 'garden is visible to profiles that can view the profile');
    assert.ok(pots.every((x) => x.button === null), 'stranger gets no water buttons');
    assert.ok(pots.every((x) => /Followers can water/.test(x.locked || '')), 'stranger sees the followers-only hint');
    const denied = await p.evaluate((id) => window.__papillonMock.rpc('water_pot', { p_pot: id }), C.potByFlower.brown_rose);
    assert.equal(denied.data.ok, false);
    assert.equal(denied.data.error, 'not_allowed');
    const still = (await TABLES(p)).garden_pots.find((g) => g.id === C.potByFlower.brown_rose);
    assert.equal(still.waters, 0);
    return { followerWatered: 2, strangerBlocked: true };
  });

  /* ================================================================== */
  await run('bloom: 10th water unlocks the flower, empties the pot, and the next post plants a new unowned flower', async () => {
    await switchTo(p, C.tester);
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForFunction(() => document.querySelectorAll('[data-garden] .garden-pot').length === 3);
    const purpleId = C.potByFlower.purple_tulip;
    await p.evaluate((id) => window.__papillonMock.updateRowById('garden_pots', id, { waters: 9 }), purpleId);
    await p.waitForFunction((id) => document.querySelector(`[data-pot-id="${id}"]`)?.dataset.waters === '9', purpleId);
    let pot9 = (await gardenPots(p)).find((x) => x.flower === 'purple_tulip');
    assert.equal(pot9.stage, 3, '9 waters → bloom stage');
    assert.equal(pot9.label, 'Bloom');
    await p.click(`[data-water-pot="${purpleId}"]`);
    const blToast = await waitToast(p, 'bloomed');
    assert.ok(/Purple tulip/i.test(blToast), 'bloom toast names the flower: ' + blToast);
    await p.waitForFunction(() => document.querySelectorAll('[data-garden] .garden-pot').length === 2);
    const count = await p.locator('[data-garden-count]').textContent();
    assert.ok(/1 \/ 5/.test(count), 'count shows one flower grown: ' + count);
    let t = await TABLES(p);
    const bloomed = t.garden_pots.find((g) => g.id === purpleId);
    assert.ok(bloomed.bloomed_at, 'pot is marked bloomed');
    assert.equal(bloomed.waters, 10);
    assert.ok(t.collection_unlocks.some((u) => u.user_id === C.tester && u.item_kind === 'flower' && u.item_key === 'purple_tulip'), 'purple tulip is granted to the owner');

    // Flower unlock is announced through realtime (toast from app.announceUnlock) and shows in Collection.
    const unlockToast = await waitToast(p, 'New flower unlocked: Purple tulip');
    assert.ok(unlockToast);

    // The freed pot takes the next post, planted with a flower the owner does not own yet.
    const fourth = await p.evaluate(({ tester }) => window.__papillonMock.insertRow('posts', { author_id: tester, caption: 'Garden post 4' }), { tester: C.tester });
    await p.waitForFunction(() => document.querySelectorAll('[data-garden] .garden-pot').length === 3);
    const pots = await gardenPots(p);
    assert.equal(pots.length, 3);
    const newest = pots.find((x) => x.flower === 'pink_tulip');
    assert.ok(newest, 'freed pot planted pink_tulip (next unowned, unused type): ' + JSON.stringify(pots.map((x) => x.flower)));
    assert.deepEqual(new Set(pots.map((x) => x.flower)), new Set(['black_rose', 'brown_rose', 'pink_tulip']), 'no duplicates, purple tulip not replanted');
    assert.equal(newest.waters, 0);
    t = await TABLES(p);
    const fourthPot = t.garden_pots.find((g) => g.post_id === fourth.id);
    assert.equal(fourthPot.flower_key, 'pink_tulip');
    assert.ok(!fourthPot.bloomed_at);

    // Collection book: Flowers tab shows the unlocked flower, Butterflies tab is untouched.
    await p.click('[data-open-collection]');
    await p.waitForSelector('[data-collection-book] .collection-card', { state: 'visible' });
    assert.equal(await p.locator('[data-collection-book] .collection-card').count(), 16, 'butterflies tab still lists 16 species');
    await p.click('[data-collection-tab="flowers"]');
    await p.waitForSelector('[data-flower="purple_tulip"]');
    const flowers = await p.evaluate(() => [...document.querySelectorAll('[data-collection-book] .collection-card')].map((el) => ({
      key: el.dataset.flower,
      owned: el.dataset.owned === 'true',
      swatches: el.querySelectorAll('.collection-swatch i').length
    })));
    assert.equal(flowers.length, 5, 'five seeded flowers');
    assert.deepEqual(flowers.filter((f) => f.owned).map((f) => f.key), ['purple_tulip']);
    assert.ok(flowers.every((f) => f.swatches === 3), 'each flower shows its three palette dots');
    assert.ok(/1 of 5 grown/.test(await p.locator('[data-collection-count]').textContent()));
    assert.equal(await p.locator('[data-collection-form]').count(), 0, 'secret-code form is butterfly-only');
    assert.ok(await p.locator('[data-collection-book] .flower-card.is-owned svg.garden-flower-svg').count() === 1, 'owned flower renders its art');
    await p.click('[data-collection-close]');
    await p.waitForFunction(() => !document.querySelector('[data-collection-book]'));
    C.newestPot = fourthPot.id;
    return { bloomed: 'purple_tulip', next: 'pink_tulip', unlocked: true };
  });

  /* ================================================================== */
  await run('midnight moonflower (00–03) grants Midnightwing; dawn seed (06–10) advances a flower one full stage, once per day', async () => {
    await p.evaluate((id) => window.__papillonMock.updateRowById('profiles', id, { timezone: 'UTC' }), C.tester);
    await mockNow(p, '2026-06-15T01:30:00Z');
    await go(p, '#/home', '[data-quick-compose]');
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForSelector('[data-garden-moon]', { state: 'visible' });
    assert.equal(await p.locator('[data-garden-seed]').count(), 0, 'no dawn seed at 01:30');
    await p.click('[data-claim-moonflower]');
    await waitToast(p, 'Midnightwing unlocked');
    let t = await TABLES(p);
    assert.ok(t.collection_unlocks.some((u) => u.user_id === C.tester && u.item_kind === 'butterfly' && u.item_key === 'midnight_bloom'), 'midnight_bloom butterfly granted');
    await p.waitForFunction(() => document.querySelector('[data-claim-moonflower]')?.disabled === true);
    assert.ok(/Picked/.test(await p.locator('[data-claim-moonflower]').textContent()));
    // grant_collection_unlock only returns true when it inserts something new, so a repeat pick is a no-op.
    const nightAgain = await p.evaluate(() => window.__papillonMock.rpc('claim_midnight_bloom'));
    assert.equal(nightAgain.data, false, 'repeat pick does not grant twice');
    t = await TABLES(p);
    assert.equal(t.collection_unlocks.filter((u) => u.user_id === C.tester && u.item_kind === 'butterfly' && u.item_key === 'midnight_bloom').length, 1, 'exactly one midnight_bloom unlock row');

    // 07:00 local: early-bird seed appears and bumps the lowest-waters flower a whole stage.
    await mockNow(p, '2026-06-15T07:00:00Z');
    await go(p, '#/home', '[data-quick-compose]');
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForSelector('[data-garden-seed]', { state: 'visible' });
    assert.equal(await p.locator('[data-garden-moon]').count(), 0, 'no moonflower at 07:00');
    const before = Object.fromEntries((await TABLES(p)).garden_pots.filter((g) => g.owner_id === C.tester && !g.bloomed_at).map((g) => [g.id, g.waters]));
    await p.click('[data-claim-seed]');
    const seedToast = await waitToast(p, 'dawn seed');
    assert.ok(/nudged|bloom/i.test(seedToast));
    await p.waitForFunction(() => !document.querySelector('[data-garden-seed]'));
    t = await TABLES(p);
    const claimed = t.garden_seed_claims.find((c) => c.user_id === C.tester && c.claim_day === '2026-06-15');
    assert.ok(claimed, 'dawn seed claim recorded for the local day');
    const after = Object.fromEntries(t.garden_pots.filter((g) => g.owner_id === C.tester && Object.prototype.hasOwnProperty.call(before, g.id)).map((g) => [g.id, g.waters]));
    const changed = Object.keys(before).filter((id) => after[id] !== before[id]);
    assert.equal(changed.length, 1, 'exactly one growing flower is nudged');
    const oldW = before[changed[0]], newW = after[changed[0]];
    const expected = oldW < 1 ? 1 : oldW < 3 ? 3 : oldW < 6 ? 6 : 10;
    assert.equal(newW, expected, `seed jumps a whole stage (${oldW} → ${expected})`);
    assert.equal(changed[0], C.potByFlower.brown_rose, 'lowest-waters, earliest-planted flower gets the seed');
    const again = await p.evaluate(() => window.__papillonMock.rpc('claim_early_seed'));
    assert.equal(again.data.ok, false);
    assert.equal(again.data.error, 'already_claimed');
    // Outside the window, the server refuses.
    await mockNow(p, '2026-06-15T12:00:00Z');
    const noon = await p.evaluate(() => window.__papillonMock.rpc('claim_early_seed'));
    assert.equal(noon.data.error, 'outside_window');
    const noonMoon = await p.evaluate(() => window.__papillonMock.rpc('claim_midnight_bloom'));
    assert.equal(noonMoon.data, false, 'moonflower only 00:00–03:00 local');
    return { oldW, newW, midnight: 'midnight_bloom' };
  });

  /* ================================================================== */
  await run('birthday: accepted followers drop one candle a year on the owner’s birthday; owner sees the cake and Activity notices', async () => {
    await clearNow(p);
    await p.evaluate((id) => window.__papillonMock.updateRowById('profiles', id, { birthday_month: 6, birthday_day: 15, timezone: 'UTC' }), C.tester);

    await switchTo(p, C.fern);
    await mockNow(p, '2026-06-15T12:00:00Z');
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForSelector('[data-garden-birthday] [data-drop-candle]', { state: 'visible' });
    assert.ok(/Garden Tester’s birthday/.test(await p.locator('[data-garden-birthday]').textContent()));
    await p.click('[data-drop-candle]');
    await waitToast(p, 'candle is glowing');
    await p.waitForFunction(() => !document.querySelector('[data-drop-candle]'));
    assert.ok(/You dropped a candle this year/.test(await p.locator('[data-garden-birthday]').textContent()));
    let t = await TABLES(p);
    const candle = t.birthday_candles.find((c) => c.owner_id === C.tester && c.giver_id === C.fern);
    assert.ok(candle && candle.year === 2026, 'candle row for this local year');
    const cNotif = t.notifications.find((n) => n.user_id === C.tester && n.type === 'candle' && n.actor_id === C.fern);
    assert.ok(cNotif && /dropped a birthday candle/i.test(cNotif.body), 'owner gets a candle notification');
    const again = await p.evaluate((owner) => window.__papillonMock.rpc('drop_birthday_candle', { p_owner: owner }), C.tester);
    assert.equal(again.data.ok, false);
    assert.equal(again.data.error, 'already');

    // Stranger (not a follower): sees it is the owner's birthday, but cannot drop a candle.
    await switchTo(p, C.stranger);
    await mockNow(p, '2026-06-15T12:00:00Z');
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForSelector('[data-garden-birthday]', { state: 'visible' });
    assert.equal(await p.locator('[data-drop-candle]').count(), 0);
    assert.ok(/Only accepted followers can drop a candle/.test(await p.locator('[data-garden-birthday]').textContent()));
    const denied = await p.evaluate((owner) => window.__papillonMock.rpc('drop_birthday_candle', { p_owner: owner }), C.tester);
    assert.equal(denied.data.ok, false);
    assert.equal(denied.data.error, 'not_allowed');

    // Owner: Happy birthday, the cake has the candle, self-candles are rejected, and not on other days.
    await switchTo(p, C.tester);
    await mockNow(p, '2026-06-15T12:00:00Z');
    await go(p, '#/u/' + TESTER.username, '[data-garden] .garden-pot');
    await p.waitForSelector('[data-garden-birthday]', { state: 'visible' });
    const cakeText = await p.locator('[data-garden-birthday]').textContent();
    assert.ok(/Happy birthday!/.test(cakeText), 'owner sees the birthday greeting');
    assert.ok(/1 candle is glowing/.test(cakeText), 'owner sees the candle count: ' + cakeText);
    assert.equal(await p.locator('[data-drop-candle]').count(), 0, 'owner cannot drop a candle on their own cake');
    const self = await p.evaluate((owner) => window.__papillonMock.rpc('drop_birthday_candle', { p_owner: owner }), C.tester);
    assert.equal(self.data.error, 'self');

    // Activity: water + candle notices open the right places.
    await go(p, '#/notifications', '[data-notif-list] .notif-item');
    const items = await p.locator('[data-notif-list] .notif-item').allTextContents();
    assert.ok(items.some((x) => /watered your/i.test(x)), 'owner Activity has the water notice');
    assert.ok(items.some((x) => /dropped a birthday candle/i.test(x)), 'owner Activity has the candle notice');
    const candleItem = p.locator('[data-notif-list] .notif-item', { hasText: 'dropped a birthday candle' }).first();
    await candleItem.click();
    await until(async () => (await p.evaluate(() => location.hash)) === '#/u/' + TESTER.username, 'candle notice opens owner profile');
    await p.waitForSelector('[data-garden] .garden-pot', { timeout: 10000 });
    await go(p, '#/notifications', '[data-notif-list] .notif-item');
    const waterItem = p.locator('[data-notif-list] .notif-item', { hasText: 'watered your' }).first();
    await waterItem.click();
    await until(async () => (await p.evaluate(() => location.hash)) === '#/post/' + C.posts[2], 'water notice opens the watered post');
  });

  /* ================================================================== */
  await run('close garden: Settings → Privacy lists accepted followers and saves toggles', async () => {
    await clearNow(p);
    await switchTo(p, C.tester);
    await go(p, '#/settings', '[data-close-garden-list] .close-garden-row');
    const rowIds = await p.evaluate(() => [...document.querySelectorAll('[data-close-garden-row]')].map((el) => el.dataset.closeGardenRow));
    assert.ok(rowIds.includes(C.fern), 'accepted follower Fern is listed');
    assert.ok(!rowIds.includes(C.stranger), 'a non-follower is not listed');
    const sw = `[data-close-garden-toggle="${C.fern}"]`;
    assert.equal(await p.locator(sw).getAttribute('aria-checked'), 'false');
    await p.click(sw);
    await waitToast(p, 'Added to your close garden');
    await p.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-checked') === 'true', sw);
    let rows = (await TABLES(p)).close_garden_friends.filter((r) => r.owner_id === C.tester);
    assert.deepEqual(rows.map((r) => r.friend_id), [C.fern]);
    await p.click(sw);
    await waitToast(p, 'Removed from your close garden');
    await p.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-checked') === 'false', sw);
    rows = (await TABLES(p)).close_garden_friends.filter((r) => r.owner_id === C.tester);
    assert.equal(rows.length, 0);
    // The server rejects adding someone who is not an accepted follower.
    const bad = await p.evaluate(({ me, other }) => window.__papillonMock.rpcAs(me, 'send_butterfly_note', { p_recipient: other, p_body: 'x' }), { me: C.tester, other: C.stranger });
    assert.equal(bad.data.error, 'not_friends', 'tester and stranger are not friends yet');
    return { listed: rowIds.length };
  });

  /* ================================================================== */
  await run('story composer: empty close garden is blocked with a Settings link; with a friend it posts a Close garden story and badges it', async () => {
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector('[data-add-story]', { state: 'visible' });
    await p.click('[data-add-story]');
    await p.waitForSelector('[data-story-composer], [data-post-story]', { state: 'visible' });
    assert.equal(await p.locator('[data-story-audience="followers"]').getAttribute('aria-pressed'), 'true', 'followers is the default audience');
    await p.click('[data-story-audience="close"]');
    assert.equal(await p.locator('[data-story-audience="close"]').getAttribute('aria-pressed'), 'true');
    const hint = await p.locator('[data-story-audience-hint]').textContent();
    assert.ok(/empty/i.test(hint), 'empty close garden hint: ' + hint);
    assert.equal(await p.locator('[data-close-garden-settings]').count(), 1, 'link to Settings → Privacy is offered');
    await p.setInputFiles('[data-story-file]', { name: 'close.png', mimeType: 'image/png', buffer: TINY_PNG });
    await p.waitForFunction(() => !document.querySelector('[data-post-story]').disabled);
    await p.click('[data-post-story]');
    const errText = await until(async () => {
      const t = await p.locator('.story-composer .auth-error.show').textContent().catch(() => '');
      return /close garden list is empty/i.test(t) ? t : null;
    }, 'empty close garden error');
    assert.ok(errText);
    assert.equal((await TABLES(p)).stories.filter((s) => s.author_id === C.tester).length, 0, 'nothing was posted');
    await p.click('.story-composer [data-close]');
    await p.waitForFunction(() => !document.querySelector('.story-composer'));

    // Add Fern to the close garden.
    await go(p, '#/settings', '[data-close-garden-list] .close-garden-row');
    await p.click(`[data-close-garden-toggle="${C.fern}"]`);
    await p.waitForFunction((sel) => document.querySelector(sel)?.getAttribute('aria-checked') === 'true', `[data-close-garden-toggle="${C.fern}"]`);

    // Compose again — the close audience choice is remembered.
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector('[data-add-story]', { state: 'visible' });
    await p.click('[data-add-story]');
    await p.waitForSelector('[data-post-story]', { state: 'visible' });
    assert.equal(await p.locator('[data-story-audience="close"]').getAttribute('aria-pressed'), 'true', 'close garden choice is remembered');
    await until(async () => /1 person in your close garden/.test(await p.locator('[data-story-audience-hint]').textContent()), 'close garden hint names the friend');
    await p.setInputFiles('[data-story-file]', { name: 'close.png', mimeType: 'image/png', buffer: TINY_PNG });
    await p.waitForFunction(() => !document.querySelector('[data-post-story]').disabled);
    await p.click('[data-post-story]');
    await waitToast(p, 'Close garden story shared');
    await p.waitForFunction(() => !document.querySelector('.story-composer'));
    const closeStory = await until(async () => {
      const rows = (await TABLES(p)).stories.filter((s) => s.author_id === C.tester);
      return rows.length === 1 ? rows[0] : null;
    }, 'close story saved');
    assert.equal(closeStory.audience, 'close');
    C.closeStory = closeStory.id;

    // Home bar shows "Your story"; the archive + viewer carry the Close garden badge.
    await p.waitForSelector('[data-my-story]', { state: 'visible' });
    await go(p, '#/u/' + TESTER.username, '[data-profile-stories] .archive-item');
    await p.waitForSelector('[data-profile-stories] .archive-item [data-close-audience]', { state: 'visible' });
    const meta = await p.locator('[data-profile-stories] .archive-item').first().textContent();
    assert.ok(/Close garden/.test(meta), 'archive meta marks the story as Close garden: ' + meta);
    await p.click('[data-open-archive]');
    await p.waitForSelector('.story-viewer [data-close-audience]', { state: 'visible' });
    assert.ok(/Close garden/.test(await p.locator('.story-viewer [data-close-audience]').textContent()));
    await p.click('.story-close');
    await p.waitForFunction(() => !document.querySelector('.story-viewer'));
    return { audience: closeStory.audience };
  });

  /* ================================================================== */
  await run('audience visibility: a close story reaches only close-garden friends; a followers story reaches every follower', async () => {
    // Fern (in the close garden) sees the close story.
    await switchTo(p, C.fern);
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector(`[data-open-author="${C.tester}"]`, { state: 'visible' });
    // Stranger still does not follow tester → no story from tester at all.
    await switchTo(p, C.stranger);
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector('.stories-row');
    await sleep(500);
    assert.equal(await p.locator(`[data-open-author="${C.tester}"]`).count(), 0, 'non-followers never see the close story');

    // Tester posts a normal followers story via the composer's Followers toggle.
    await switchTo(p, C.tester);
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector('[data-add-story]', { state: 'visible' });
    await p.click('[data-add-story]');
    await p.waitForSelector('[data-post-story]', { state: 'visible' });
    await p.click('[data-story-audience="followers"]');
    await p.setInputFiles('[data-story-file]', { name: 'open.png', mimeType: 'image/png', buffer: TINY_PNG });
    await p.waitForFunction(() => !document.querySelector('[data-post-story]').disabled);
    await p.click('[data-post-story]');
    await waitToast(p, 'Story shared — live for 24 hours');
    const openStory = await until(async () => {
      const rows = (await TABLES(p)).stories.filter((s) => s.author_id === C.tester);
      const s = rows.find((x) => x.audience === 'followers');
      return s || null;
    }, 'followers story saved');
    C.openStory = openStory.id;

    // Stranger now follows tester (accepted) → sees the followers story, never the close one.
    await p.evaluate(({ stranger, tester }) => {
      window.__papillonMock.insertRow('follows', { follower_id: stranger, following_id: tester, status: 'accepted' });
    }, { stranger: C.stranger, tester: C.tester });

    await switchTo(p, C.stranger);
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector(`[data-open-author="${C.tester}"]`, { state: 'visible' });
    await p.click(`[data-open-author="${C.tester}"]`);
    await p.waitForSelector('.story-viewer [data-bar]', { state: 'visible' });
    assert.equal(await p.locator('.story-viewer [data-bar]').count(), 1, 'stranger gets only the followers story');
    assert.equal(await p.locator('.story-viewer [data-close-audience]').count(), 0, 'no Close garden badge for a story hidden from them');
    await p.click('.story-close');
    await p.waitForFunction(() => !document.querySelector('.story-viewer'));

    // Fern (close member + follower) gets both, with the Close garden badge on the close one.
    await switchTo(p, C.fern);
    await go(p, '#/home', '[data-quick-compose]');
    await p.waitForSelector(`[data-open-author="${C.tester}"]`, { state: 'visible' });
    await p.click(`[data-open-author="${C.tester}"]`);
    await p.waitForSelector('.story-viewer [data-bar]', { state: 'visible' });
    assert.equal(await p.locator('.story-viewer [data-bar]').count(), 2, 'close friend sees the close + followers stories');
    await p.waitForSelector('.story-viewer [data-close-audience]', { state: 'visible' });
    await p.click('.story-close');
    await p.waitForFunction(() => !document.querySelector('.story-viewer'));
    return { strangerStories: 1, closeFriendStories: 2 };
  });

  /* ================================================================== */
  await run('butterfly note composer: profile menu entry, 200-char counter/limit, sends a note + Activity notification', async () => {
    await clearNow(p);
    await switchTo(p, C.tester);
    await go(p, '#/u/' + FERN.username, '[data-profile-more]');
    await p.click('[data-profile-more]');
    await p.waitForSelector('[data-pm="note"]', { state: 'visible' });
    const menuText = await p.locator('[data-pm="note"]').textContent();
    assert.ok(/Send a butterfly note/.test(menuText));
    await p.click('[data-pm="note"]');
    await p.waitForSelector('[data-note-composer]', { state: 'visible' });
    assert.equal(await p.locator('[data-note-body]').getAttribute('maxlength'), '200');
    assert.equal((await p.locator('[data-note-count]').textContent()).trim(), '0 / 200');
    await p.fill('[data-note-body]', 'Hello Fern');
    assert.equal((await p.locator('[data-note-count]').textContent()).trim(), '10 / 200');
    // Programmatic over-long value (bypasses maxlength) → client rejects with a clear error.
    await p.evaluate(() => {
      const el = document.querySelector('[data-note-body]');
      el.value = 'a'.repeat(201);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    assert.equal((await p.locator('[data-note-count]').textContent()).trim(), '201 / 200');
    assert.ok(await p.locator('[data-note-count]').evaluate((el) => el.classList.contains('is-full')));
    await p.click('[data-note-send]');
    const overErr = await until(async () => {
      const t = await p.locator('[data-note-error]').textContent();
      return /at most 200 characters/i.test(t) ? t : null;
    }, 'over-long note error');
    assert.ok(overErr);
    assert.equal((await TABLES(p)).butterfly_notes.length, 0, 'over-long note was not sent');
    const body = 'A little butterfly just for you — hope today is gentle. 🦋';
    await p.fill('[data-note-body]', body);
    assert.equal((await p.locator('[data-note-count]').textContent()).trim(), `${body.length} / 200`);
    await p.click('[data-note-send]');
    await waitToast(p, 'Your butterfly is on its way');
    await p.waitForFunction(() => !document.querySelector('[data-note-composer]'));
    const sent = await until(async () => {
      const t = await TABLES(p);
      return t.butterfly_notes.find((n) => n.sender_id === C.tester && n.recipient_id === C.fern) || null;
    }, 'note row saved');
    assert.equal(sent.body, body);
    assert.equal(sent.read_at, null);
    let t = await TABLES(p);
    const n = t.notifications.find((x) => x.user_id === C.fern && x.type === 'note' && x.note_id === sent.id);
    assert.ok(n, 'recipient gets a note notification pointing at the note');
    assert.ok(/butterfly note/i.test(n.body));
    assert.equal(n.actor_id, C.tester);

    // Non-friends get no entry in the profile menu. Stranger followed tester earlier; remove that.
    await p.evaluate(({ a, b }) => {
      window.__papillonMock.removeRow('follows', (f) => (f.follower_id === a && f.following_id === b) || (f.follower_id === b && f.following_id === a));
    }, { a: C.stranger, b: C.tester });
    await go(p, '#/u/' + STRANGER.username, '[data-profile-more]');
    await p.click('[data-profile-more]');
    await p.waitForSelector('[data-pm="copy"]', { state: 'visible' });
    assert.equal(await p.locator('[data-pm="note"]').count(), 0, 'no butterfly note entry for a non-friend');
    assert.equal(await p.evaluate(() => window.__papillonMock.rpc('send_butterfly_note', { p_recipient: 'x', p_body: 'hi' })).then((r) => r.data.error), 'not_found');
    const notFriends = await p.evaluate((other) => window.__papillonMock.rpc('send_butterfly_note', { p_recipient: other, p_body: 'hi' }), C.stranger);
    assert.equal(notFriends.data.error, 'not_friends');
    assert.equal(notFriends.data.ok, false);
    C.firstNote = { id: sent.id, body };
    return { sent: true };
  });

  /* ================================================================== */
  await run('live butterfly: an incoming note flies across the recipient’s screen, tapping it opens the note and marks it read', async () => {
    await switchTo(p, C.fern);
    await go(p, '#/home', '[data-quick-compose]');
    const liveBody = 'A live butterfly for you';
    const res = await p.evaluate(({ sender, recipient, body }) => window.__papillonMock.rpcAs(sender, 'send_butterfly_note', { p_recipient: recipient, p_body: body }), { sender: C.tester, recipient: C.fern, body: liveBody });
    assert.equal(res.data.ok, true);
    const noteId = res.data.id;
    C.liveNote = { id: noteId, body: liveBody };
    await p.waitForSelector('.note-fly', { state: 'attached' });
    const fly = await p.evaluate(() => {
      const el = document.querySelector('.note-fly');
      return { id: el?.dataset.noteId, label: el?.querySelector('.note-fly-label')?.textContent, hasButterfly: !!el?.querySelector('.note-fly-butterfly .butterfly') };
    });
    assert.equal(fly.id, noteId);
    assert.ok(/Garden Tester/.test(fly.label || ''), 'fly-in label names the sender: ' + fly.label);
    assert.ok(fly.hasButterfly, 'fly-in uses the pixel butterfly');
    // The butterfly keeps flying across the viewport, so tap it the way a finger would: directly.
    await p.evaluate(() => document.querySelector('.note-fly').click());
    await p.waitForSelector('[data-note-viewer]', { state: 'visible' });
    assert.equal((await p.locator('[data-note-viewer] [data-note-body]').textContent()).trim(), liveBody);
    assert.ok(/Garden Tester/.test(await p.locator('[data-note-viewer]').textContent()));
    await p.waitForFunction(() => !document.querySelector('.note-fly'));
    const read = await until(async () => {
      const t = await TABLES(p);
      const note = t.butterfly_notes.find((x) => x.id === noteId);
      const notif = t.notifications.find((x) => x.note_id === noteId);
      return note?.read_at && notif?.read ? { note, notif } : null;
    }, 'note read receipt + notification read');
    assert.ok(read.note.read_at);
    await p.click('[data-note-close]');
    await p.waitForFunction(() => !document.querySelector('[data-note-viewer]'));
    return { flyIn: true, read: true };
  });

  /* ================================================================== */
  await run('Activity fallback: every note is listed; opening it shows the note and marks it read', async () => {
    await go(p, '#/notifications', '[data-notif-list] .notif-item');
    const items = await p.locator('[data-notif-list] .notif-item').allTextContents();
    assert.ok(items.some((x) => /butterfly note/i.test(x)), 'first note appears in Activity');
    const glyphs = await p.locator('[data-notif-list] .notif-item .notif-type .butterfly').count();
    assert.ok(glyphs >= 2, 'note rows wear the butterfly glyph — got ' + glyphs + ' glyphs across ' + JSON.stringify(items.map((x) => x.slice(0, 46))));
    assert.ok(items.filter((x) => /butterfly note/i.test(x)).length >= 2, 'both notes are listed in Activity');
    const first = p.locator('[data-notif-list] .notif-item', { hasText: 'hope today is gentle' }).first();
    await first.waitFor({ state: 'visible', timeout: 8000 });
    await first.click();
    await p.waitForSelector('[data-note-viewer]', { state: 'visible' });
    assert.equal((await p.locator('[data-note-viewer] [data-note-body]').textContent()).trim(), C.firstNote.body);
    const read = await until(async () => {
      const t = await TABLES(p);
      const note = t.butterfly_notes.find((x) => x.id === C.firstNote.id);
      const notif = t.notifications.find((x) => x.note_id === C.firstNote.id);
      return note?.read_at && notif?.read ? { note, notif } : null;
    }, 'first note marked read from Activity');
    assert.ok(read.note.read_at);
    await p.click('[data-note-close]');
    await p.waitForFunction(() => !document.querySelector('[data-note-viewer]'));
    return { fromActivity: true };
  });

  /* ================================================================== */
  await run('note cap: 30 notes per local day, then the composer shows the friendly limit message', async () => {
    await switchTo(p, C.tester);
    await p.evaluate((id) => window.__papillonMock.updateRowById('profiles', id, { timezone: 'UTC' }), C.tester);
    await mockNow(p, '2026-06-16T12:00:00Z');
    let last = null;
    for (let i = 1; i <= 30; i++) {
      const r = await p.evaluate(({ sender, recipient, n }) => window.__papillonMock.rpcAs(sender, 'send_butterfly_note', { p_recipient: recipient, p_body: 'Daily note number ' + n }), { sender: C.tester, recipient: C.fern, n: i });
      assert.equal(r.data.ok, true, 'note ' + i + ' allowed: ' + JSON.stringify(r.data));
      last = r.data;
    }
    assert.equal(last.remaining, 0, '30th note uses the last butterfly of the day');
    const blocked = await p.evaluate(({ sender, recipient }) => window.__papillonMock.rpcAs(sender, 'send_butterfly_note', { p_recipient: recipient, p_body: 'One too many' }), { sender: C.tester, recipient: C.fern });
    assert.equal(blocked.data.ok, false);
    assert.equal(blocked.data.error, 'limit');
    // UI: same message in the composer, modal stays open.
    await go(p, '#/u/' + FERN.username, '[data-profile-more]');
    await p.click('[data-profile-more]');
    await p.waitForSelector('[data-pm="note"]', { state: 'visible' });
    await p.click('[data-pm="note"]');
    await p.waitForSelector('[data-note-composer]', { state: 'visible' });
    await p.fill('[data-note-body]', 'One too many');
    await p.click('[data-note-send]');
    const limitErr = await until(async () => {
      const t = await p.locator('[data-note-error]').textContent();
      return /30 butterfly notes today/i.test(t) ? t : null;
    }, 'limit message in composer');
    assert.ok(limitErr);
    assert.ok(await p.locator('[data-note-composer]').isVisible(), 'composer stays open so the note is not lost');
    await p.click('[data-note-cancel]');
    await clearNow(p);
    return { sent: 30, limit: true };
  });

  /* ================================================================== */
  await run('chat menu: direct chats with friends offer “Send a butterfly note”; non-friends do not', async () => {
    const convFern = await p.evaluate((other) => window.__papillonMock.rpc('get_or_create_direct_conversation', { p_other: other }), C.fern);
    assert.equal(convFern.error, null);
    const fernConvId = convFern.data;
    await go(p, `#/chat/${fernConvId}`, '[data-chat-more]');
    await p.click('[data-chat-more]');
    await p.waitForSelector('[data-cm="note"]', { state: 'visible' });
    assert.ok(/Send a butterfly note/.test(await p.locator('[data-cm="note"]').textContent()));
    await p.click('[data-cm="note"]');
    await p.waitForSelector('[data-note-composer]', { state: 'visible' });
    assert.ok(/Fern Friend/.test(await p.locator('[data-note-composer]').textContent()), 'composer is addressed to the chat partner');
    await p.click('[data-note-cancel]');
    await p.waitForFunction(() => !document.querySelector('[data-note-composer]'));

    // Stranger no longer follows tester → they are not friends either way.
    await p.evaluate(({ a, b }) => {
      window.__papillonMock.removeRow('follows', (f) => (f.follower_id === a && f.following_id === b) || (f.follower_id === b && f.following_id === a));
    }, { a: C.stranger, b: C.tester });
    const convStranger = await p.evaluate((other) => window.__papillonMock.rpc('get_or_create_direct_conversation', { p_other: other }), C.stranger);
    assert.equal(convStranger.error, null);
    await go(p, `#/chat/${convStranger.data}`, '[data-chat-more]');
    await p.click('[data-chat-more]');
    await p.waitForSelector('[data-cm="report"]', { state: 'visible' });
    await sleep(600);
    assert.equal(await p.locator('[data-cm="note"]').count(), 0, 'no butterfly note option for a non-friend chat');
    const refused = await p.evaluate((other) => window.__papillonMock.rpc('send_butterfly_note', { p_recipient: other, p_body: 'hello?' }), C.stranger);
    assert.equal(refused.data.ok, false);
    assert.equal(refused.data.error, 'not_friends');
    return { friend: true, nonFriend: false };
  });

  /* ================================================================== */
  await run('no page errors or console errors across all Phase 3 scenarios', async () => {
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
