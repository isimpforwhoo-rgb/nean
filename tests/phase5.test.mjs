#!/usr/bin/env node
/*
 * NEAN — Phase 5 UI tests (roadmap Phase 4: pets & scrapbooks).
 * Runs against the in-memory mock client in one browser context with three
 * accounts: tester, fern (DM partner / mutual friend) and sam (group member,
 * not a DM partner).
 * Covers:
 *   • Chat pets: adopt up to 2 (cat / dog / butterfly) from the DM pet panel,
 *     stages at 60 / 180 food, moods (playful → hungry → sleepy; butterflies
 *     never get hungry), birthday party hat, both people's pets in the DM,
 *     food from messages (+1, cap 20/day) and post likes (+1, cap 30/day) to
 *     the hungriest pet, fresh counters on a new local day, friend treats
 *     (once per pet per day) + play animation.
 *   • Pet playdate: available only when both have a pet and the other person
 *     is online; leaves a 🐾 message both can see; refusals for groups,
 *     missing pets, offline partners and blocked pairs.
 *   • Group scrapbook: opened from the group header; photo upload to
 *     chat-media; preset stickers; freehand doodle tool; drag to move (saved);
 *     peel by dragging off the page or the × button; live sync via realtime;
 *     author/admin-only move & peel, plain members cannot touch others' items.
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const PORT = Number(process.env.PHASE5_PORT) || 5206;
const BRAVE = process.env.BRAVE_PATH || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lK3Q6wAAAABJRU5ErkJggg==', 'base64');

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
  // Chat routes hide the sidebar (body.in-chat), so wait for the shell + profile instead.
  await page.waitForFunction(() => !!window.__papillon?.state?.me && !document.getElementById('shell')?.hidden, null, { timeout: 15000 });
  await sleep(250);
}
const TABLES = (page) => page.evaluate(() => window.__papillonMock.tables());
const mockMe = (page) => page.evaluate(() => window.__papillonMock.me());
const petsSnap = (page) => page.evaluate(() => window.__papillon.fx.pets());
const scrapSnap = (page) => page.evaluate(() => window.__papillon.fx.scrapbook());
const fx = (page, expr) => page.evaluate((code) => {
  const f = window.__papillon.fx;
  // eslint-disable-next-line no-new-func
  return new Function('fx', 'return (' + code + ')')(f);
}, expr);
async function openDm(page, convId) {
  await go(page, `#/chat/${convId}`, '[data-chat-more]');
  await page.waitForSelector('[data-pet-dock]', { state: 'visible', timeout: 10000 });
  await sleep(150);
}
async function openPetPanel(page) {
  await page.click('[data-pet-open]');
  await page.waitForSelector('[data-pet-panel]', { state: 'visible', timeout: 8000 });
  await sleep(150);
}
async function closePanel(page) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-pet-panel]'), null, { timeout: 5000 });
}
async function dragBy(page, selector, dx, dy) {
  const box = await page.locator(selector).boundingBox();
  assert.ok(box, 'element to drag exists: ' + selector);
  const sx = box.x + box.width / 2, sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx * 0.5, sy + dy * 0.5, { steps: 5 });
  await page.mouse.move(sx + dx, sy + dy, { steps: 5 });
  await page.mouse.up();
}
async function dragAway(page, selector, stageSelector) {
  const box = await page.locator(selector).boundingBox();
  const stage = await page.locator(stageSelector).boundingBox();
  assert.ok(box && stage, 'drag-away elements exist');
  const sx = box.x + box.width / 2, sy = box.y + box.height / 2;
  const tx = stage.x - 45, ty = stage.y + 30;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move((sx + tx) / 2, (sy + ty) / 2, { steps: 6 });
  await page.mouse.move(tx, ty, { steps: 6 });
  await page.mouse.up();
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
const TESTER = { name: 'Pip Tester', username: 'pip.tester', email: 'pip@example.com' };
const FERN = { name: 'Fern Friend', username: 'fern.friend', email: 'fern@example.com' };
const SAM = { name: 'Sam Stranger', username: 'sam.stranger', email: 'sam@example.com' };
const DAY_MS = 86400000;

try {
  const app = await openApp(browser);
  const p = app.page;
  C.ctx = app.ctx; C.p = p;
  errorBuckets.push({ name: 'main', errors: app.errors });

  /* ================================================================== */
  /* Setup: three accounts, tester ↔ fern mutual friends + DM + group   */
  /* ================================================================== */
  await signup(p, TESTER);
  C.tester = await mockMe(p);
  await signOut(p);
  await signup(p, FERN);
  C.fern = await mockMe(p);
  await signOut(p);
  await signup(p, SAM);
  C.sam = await mockMe(p);
  await p.evaluate(({ tester, fern, sam }) => {
    const m = window.__papillonMock;
    m.insertRow('follows', { follower_id: fern, following_id: tester, status: 'accepted' });
    m.insertRow('follows', { follower_id: tester, following_id: fern, status: 'accepted' });
    for (const id of [tester, fern, sam]) m.updateRowById('profiles', id, { timezone: 'UTC' });
  }, { tester: C.tester, fern: C.fern, sam: C.sam });
  await switchTo(p, C.tester);
  const dmRes = await p.evaluate((other) => window.__papillonMock.rpc('get_or_create_direct_conversation', { p_other: other }), C.fern);
  assert.equal(dmRes.error, null);
  C.dmId = dmRes.data;
  const grpRes = await p.evaluate(({ members }) => window.__papillonMock.rpc('create_group_conversation', { p_title: 'Craft Club', p_member_ids: members }), { members: [C.fern, C.sam] });
  assert.equal(grpRes.error, null);
  C.groupId = grpRes.data;
  await go(p, '#/home', '[data-quick-compose]');

  /* ================================================================== */
  await run('pet dock + adoption: empty DM offers "Adopt a pet"; adopt cat + dog (max 2); sprites render', async () => {
    await openDm(p, C.dmId);
    assert.equal(await p.locator('[data-pet-id]').count(), 0, 'no pets exist yet');
    assert.equal(await p.locator('[data-pet-adopt-chip]').isVisible(), true, 'empty DM shows the adopt chip');
    assert.ok(/Adopt a pet/i.test(await p.locator('[data-pet-adopt-chip]').textContent()));
    await openPetPanel(p);
    const kinds = await p.locator('[data-pet-adopt-kind]').evaluateAll((els) => els.map((e) => e.dataset.petAdoptKind));
    assert.deepEqual(kinds.sort(), ['butterfly', 'cat', 'dog']);
    assert.ok(/kitten/i.test(await p.locator('[data-pet-adopt-kind="cat"]').textContent()));

    // Adopt a cat.
    await p.click('[data-pet-adopt-kind="cat"]');
    await until(async () => (await TABLES(p)).pets.length === 1, 'cat adopted');
    let t = await TABLES(p);
    C.catId = t.pets[0].id;
    assert.equal(t.pets[0].owner_id, C.tester);
    assert.equal(t.pets[0].kind, 'cat');
    assert.equal(t.pets[0].food, 0);
    await until(async () => (await p.locator(`.pet-card[data-pet-id="${C.catId}"]`).count()) === 1, 'cat card in panel');
    assert.ok(/Kitten/i.test(await p.locator(`.pet-card[data-pet-id="${C.catId}"]`).textContent()));

    // Adopt a dog (second and last slot).
    await p.click('[data-pet-adopt-kind="dog"]');
    await until(async () => (await TABLES(p)).pets.length === 2, 'dog adopted');
    t = await TABLES(p);
    C.dogId = t.pets.find((x) => x.kind === 'dog').id;
    await until(async () => (await p.locator('.pet-card').count()) === 2, 'both pet cards in panel');
    assert.equal(await p.locator('[data-pet-adopt-kind]').count(), 0, 'no adoption slots left with 2 pets');
    assert.equal(await p.locator('.pet-card').count(), 2);
    assert.ok(/2 pets/i.test(await p.locator('[data-pet-panel]').textContent()), 'panel explains the 2-pet limit');

    // Server-side rules.
    const third = await p.evaluate(() => window.__papillonMock.rpc('adopt_pet', { p_kind: 'butterfly' }));
    assert.equal(third.data.ok, false);
    assert.equal(third.data.error, 'limit');
    const bad = await p.evaluate(() => window.__papillonMock.rpc('adopt_pet', { p_kind: 'dragon' }));
    assert.equal(bad.data.ok, false);
    assert.equal(bad.data.error, 'bad_kind');

    await closePanel(p);
    // Dock shows two smooth sprites, both playful and stage 0.
    await until(async () => (await p.locator('[data-pet-dock] [data-pet-id]').count()) === 2, 'two pet sprites in the dock');
    const sprites = await p.evaluate(() => [...document.querySelectorAll('[data-pet-dock] [data-pet-id]')].map((el) => ({
      id: el.dataset.petId, kind: el.dataset.petKind, stage: el.dataset.petStage, mood: el.dataset.petMood,
      owner: el.dataset.petOwner, svg: !!el.querySelector('svg.pet-sprite'), shapes: el.querySelectorAll('svg.pet-sprite path, svg.pet-sprite circle, svg.pet-sprite ellipse, svg.pet-sprite polygon').length
    })));
    const catSprite = sprites.find((s) => s.kind === 'cat');
    const dogSprite = sprites.find((s) => s.kind === 'dog');
    assert.ok(catSprite && dogSprite, 'cat and dog sprites render');
    assert.equal(catSprite.stage, '0');
    assert.equal(dogSprite.stage, '0');
    assert.equal(catSprite.mood, 'playful');
    assert.equal(catSprite.owner, C.tester);
    assert.ok(catSprite.svg && dogSprite.svg, 'sprites are smooth SVGs');
    assert.ok(catSprite.shapes >= 5 && dogSprite.shapes >= 5, 'sprites are detailed (' + catSprite.shapes + '/' + dogSprite.shapes + ' shapes)');
    assert.equal(await p.locator('[data-pet-adopt-chip]').count(), 0, 'adopt chip is gone once both slots are full');
    return { pets: 2 };
  });

  /* ================================================================== */
  await run('both sides: partner adoption arrives live in the DM; group chats have no pets and show the scrapbook button', async () => {
    const adopted = await p.evaluate((fern) => window.__papillonMock.rpcAs(fern, 'adopt_pet', { p_kind: 'butterfly' }), C.fern);
    assert.equal(adopted.data.ok, true);
    C.butterflyId = adopted.data.id;
    await until(async () => (await p.locator(`[data-pet-dock] [data-pet-owner="${C.fern}"]`).count()) === 1, 'partner pet arrives live');
    await until(async () => (await p.locator('[data-pet-dock] [data-pet-id]').count()) === 3, 'three sprites in the DM');
    const bf = p.locator(`[data-pet-dock] [data-pet-id="${C.butterflyId}"]`);
    assert.equal(await bf.getAttribute('data-pet-kind'), 'butterfly');
    assert.equal(await bf.getAttribute('data-pet-owner'), C.fern);
    assert.equal(await bf.getAttribute('data-pet-stage'), '0');
    const side = await p.evaluate(({ tester, fern }) => {
      const dock = document.querySelector('[data-pet-dock]');
      const mine = dock.querySelectorAll(`[data-pet-owner="${tester}"]`).length;
      const theirs = dock.querySelectorAll(`[data-pet-owner="${fern}"]`).length;
      return { mine, theirs };
    }, { tester: C.tester, fern: C.fern });
    assert.equal(side.mine, 2);
    assert.equal(side.theirs, 1);

    // Group chat: no pet dock, but a scrapbook button in the header.
    await go(p, `#/chat/${C.groupId}`, '[data-chat-more]');
    await sleep(350);
    assert.equal(await p.locator('[data-pet-dock]').count(), 0, 'group chats show no pet dock');
    assert.equal(await p.locator('[data-pet-id]').count(), 0);
    assert.equal(await p.locator('[data-group-scrapbook]').isVisible(), true, 'group header has the scrapbook button');
    await go(p, `#/chat/${C.dmId}`, '[data-chat-more]');
    await p.waitForSelector('[data-pet-dock]', { state: 'visible' });
    assert.equal(await p.locator('[data-group-scrapbook]').count(), 0, 'direct chats have no scrapbook button');
    return { sprites: 3 };
  });

  /* ================================================================== */
  await run('stages, moods & birthday hat: 60 / 180 food grows pets; hunger → sleepy; butterflies never sleepy', async () => {
    const now = '2026-06-15T12:00:00.000Z';
    C.catId = (await TABLES(p)).pets.find((x) => x.kind === 'cat').id;
    C.dogId = (await TABLES(p)).pets.find((x) => x.kind === 'dog').id;
    // Cat reaches 180 food; butterfly reaches 180 food.
    await p.evaluate(({ catId, butterflyId, now }) => {
      const m = window.__papillonMock;
      m.updateRowById('pets', catId, { food: 60, last_fed_at: now });
      m.updateRowById('pets', butterflyId, { food: 60, last_fed_at: now });
    }, { catId: C.catId, butterflyId: C.butterflyId, now });
    C.now = now;
    const r1 = await p.evaluate(({ dm }) => window.__papillonMock.rpc('get_pet_panel', { p_conversation: dm }), { dm: C.dmId });
    assert.equal(r1.data.ok, true);
    assert.equal(r1.data.pets.find((x) => x.id === C.catId).stage, 1);
    assert.equal(r1.data.pets.find((x) => x.id === C.catId).stage_name, 'Bigger kitten');
    assert.equal(r1.data.pets.find((x) => x.id === C.butterflyId).stage_name, 'Cocoon');

    // Freeze the mock clock at a fixed day; make it tester's birthday; set hunger states.
    await p.evaluate(({ now, tester, catId, dogId, butterflyId, butterflyOwner }) => {
      const m = window.__papillonMock;
      m.setNow(now);
      m.updateRowById('profiles', tester, { birthday_month: 6, birthday_day: 15 });
      m.updateRowById('pets', catId, { food: 180, last_fed_at: new Date(Date.parse(now) - 30 * 3600000).toISOString() });
      m.updateRowById('pets', dogId, { food: 60, last_fed_at: new Date(Date.parse(now) - 5 * 3600000).toISOString() });
      m.updateRowById('pets', butterflyId, { food: 180, last_fed_at: new Date(Date.parse(now) - 60 * 3600000).toISOString() });
      void butterflyOwner;
    }, { now, tester: C.tester, catId: C.catId, dogId: C.dogId, butterflyId: C.butterflyId, butterflyOwner: C.fern });
    C.catId = (await TABLES(p)).pets.find((x) => x.kind === 'cat').id;
    let panel = (await p.evaluate(({ dm }) => window.__papillonMock.rpc('get_pet_panel', { p_conversation: dm }), { dm: C.dmId })).data;
    let cat = panel.pets.find((x) => x.id === C.catId);
    let dog = panel.pets.find((x) => x.id === C.dogId);
    let bf = panel.pets.find((x) => x.id === C.butterflyId);
    assert.equal(cat.stage, 2);
    assert.equal(cat.stage_name, 'Cat');
    assert.equal(cat.mood, 'hungry');
    assert.equal(cat.hunger, 1);
    assert.equal(cat.party_hat, true, 'tester pet wears a party hat on tester birthday');
    assert.equal(dog.stage, 1);
    assert.equal(dog.stage_name, 'Bigger puppy');
    assert.equal(dog.mood, 'playful');
    assert.equal(dog.party_hat, true);
    assert.equal(bf.stage, 2);
    assert.equal(bf.stage_name, 'Butterfly');
    assert.equal(bf.has_hunger, false);
    assert.equal(bf.hunger, null);
    assert.ok(bf.mood !== 'hungry' && bf.mood !== 'sleepy', 'butterflies never get hungry or sleepy (' + bf.mood + ')');
    assert.equal(bf.party_hat, false);

    // 50 h without food → sleepy (never dies).
    await p.evaluate(({ catId, now }) => {
      window.__papillonMock.updateRowById('pets', catId, { last_fed_at: new Date(Date.parse(now) - 50 * 3600000).toISOString() });
    }, { catId: C.catId, now });
    panel = (await p.evaluate(({ dm }) => window.__papillonMock.rpc('get_pet_panel', { p_conversation: dm }), { dm: C.dmId })).data;
    cat = panel.pets.find((x) => x.id === C.catId);
    assert.equal(cat.mood, 'sleepy');
    assert.equal(cat.hunger, 2);

    // Ask the dock to refresh so it renders the frozen-clock state (mockNow lives in this page).
    await p.evaluate(() => window.__papillon.emit('rt:pets', { eventType: 'UPDATE', new: {} }));
    await p.waitForFunction(({ catId, bfId, tester }) => {
      const c = document.querySelector(`[data-pet-dock] [data-pet-id="${catId}"]`);
      const b = document.querySelector(`[data-pet-dock] [data-pet-id="${bfId}"]`);
      if (!c || !b) return false;
      return c.dataset.petStage === '2' && c.dataset.petMood === 'sleepy'
        && document.querySelector(`[data-pet-dock] [data-pet-owner="${tester}"] .pet-hat`) && b.dataset.petStage === '2'
        && b.dataset.petMood !== 'sleepy' && b.dataset.petMood !== 'hungry';
    }, { catId: C.catId, bfId: C.butterflyId, tester: C.tester }, { timeout: 8000 });
    assert.ok(await p.locator(`[data-pet-dock] [data-pet-id="${C.catId}"] .pet-zzz`).count() >= 1, 'sleepy pet shows Zzz');
    assert.ok(await p.locator(`[data-pet-dock] [data-pet-id="${C.catId}"] .pet-hat`).count() === 1, 'party hat is on the sprite');
    assert.equal(await p.locator(`[data-pet-dock] [data-pet-id="${C.butterflyId}"] .pet-zzz`).count(), 0, 'butterfly has no Zzz');

    // Panel shows stage names + moods.
    await openPetPanel(p);
    const cardText = await p.locator(`.pet-card[data-pet-id="${C.catId}"]`).textContent();
    assert.ok(/Cat/.test(cardText) && /Sleepy/i.test(cardText), 'panel card shows Cat + Sleepy: ' + cardText.replace(/\s+/g, ' ').slice(0, 120));
    assert.ok(/Butterfly/.test(await p.locator(`.pet-card[data-pet-id="${C.butterflyId}"]`).textContent()));
    assert.equal(await p.locator(`.pet-card[data-pet-id="${C.butterflyId}"] .pet-hunger`).count(), 0, 'butterfly card has no hunger meter');
    await closePanel(p);
    await p.evaluate(() => window.__papillonMock.clearNow());
    return { cat: 'sleepy', dog: 'Bigger puppy', butterfly: 'Butterfly' };
  });

  /* ================================================================== */
  await run('food: messages & likes feed the hungriest pet, cap 20/day + 30/day, new day resets', async () => {
    const nowIso = new Date().toISOString();
    await p.evaluate(({ tester, catId, dogId, now }) => {
      const m = window.__papillonMock;
      m.updateRowById('pets', catId, { food: 10, last_fed_at: now, adopted_at: new Date(Date.parse(now) - 2 * 86400000).toISOString() });
      m.updateRowById('pets', dogId, { food: 5, last_fed_at: now, adopted_at: new Date(Date.parse(now) - 86400000).toISOString() });
      m.removeRow('pet_food_days', (r) => r.user_id === tester);
    }, { tester: C.tester, catId: C.catId, dogId: C.dogId, now: nowIso });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-pet-dock]', { state: 'visible', timeout: 15000 });
    await sleep(250);

    // Two real UI messages → both feed the hungriest pet (dog 5 → 6 → 7).
    const send = async (text) => {
      await p.fill('[data-chat-input]', text);
      await p.press('[data-chat-input]', 'Enter');
    };
    await send('first pet snack');
    await until(async () => (await TABLES(p)).pets.find((x) => x.id === C.dogId).food === 6, 'first message feeds dog');
    await send('second pet snack');
    await until(async () => (await TABLES(p)).pets.find((x) => x.id === C.dogId).food === 7, 'second message feeds dog');
    let t = await TABLES(p);
    assert.equal(t.pets.find((x) => x.id === C.catId).food, 10, 'cat untouched while dog is hungriest');
    assert.equal(t.messages.filter((m) => m.sender_id === C.tester && /pet snack/.test(m.body || '')).length, 2);

    // 18 more messages (total 20) → the pets balance evenly; 2 more hit the daily cap.
    await p.evaluate(({ dm, tester }) => {
      const m = window.__papillonMock;
      for (let i = 3; i <= 22; i++) m.insertRow('messages', { conversation_id: dm, sender_id: tester, kind: 'text', body: 'snack ' + i });
    }, { dm: C.dmId, tester: C.tester });
    await until(async () => {
      const rows = (await TABLES(p)).pet_food_days.filter((r) => r.user_id === C.tester && r.source === 'message');
      return rows.length === 1 && rows[0].amount === 20;
    }, 'message food counter reaches 20/20');
    t = await TABLES(p);
    assert.equal(t.pets.find((x) => x.id === C.catId).food, 18, 'cat 10 → 18');
    assert.equal(t.pets.find((x) => x.id === C.dogId).food, 17, 'dog 5 → 17');
    await p.evaluate(({ dm, tester }) => {
      const m = window.__papillonMock;
      for (let i = 23; i <= 24; i++) m.insertRow('messages', { conversation_id: dm, sender_id: tester, kind: 'text', body: 'snack ' + i });
    }, { dm: C.dmId, tester: C.tester });
    t = await TABLES(p);
    assert.equal(t.pets.find((x) => x.id === C.catId).food, 18, '21st+ message gives no food');
    assert.equal(t.pets.find((x) => x.id === C.dogId).food, 17);
    assert.equal(t.pet_food_days.find((r) => r.user_id === C.tester && r.source === 'message').amount, 20);

    // Panel shows the live daily counters.
    await openPetPanel(p);
    assert.ok(/20\s*\/\s*20/.test(await p.locator('[data-pet-food-messages]').textContent()), 'panel shows messages 20 / 20');
    await closePanel(p);

    // Likes: cat 0 / dog 100 → 30 likes feed the cat; 31st + 32nd are capped.
    await p.evaluate(({ tester, catId, dogId, fern }) => {
      const m = window.__papillonMock;
      m.updateRowById('pets', catId, { food: 0 });
      m.updateRowById('pets', dogId, { food: 100 });
      for (let i = 1; i <= 32; i++) {
        const post = m.insertRow('posts', { author_id: fern, caption: 'like target ' + i });
        m.insertRow('post_likes', { post_id: post.id, user_id: tester });
      }
    }, { tester: C.tester, catId: C.catId, dogId: C.dogId, fern: C.fern });
    t = await TABLES(p);
    assert.equal(t.pets.find((x) => x.id === C.catId).food, 30, '30 likes feed the cat +1 each');
    assert.equal(t.pets.find((x) => x.id === C.dogId).food, 100, 'dog untouched');
    assert.equal(t.pet_food_days.find((r) => r.user_id === C.tester && r.source === 'like').amount, 30, 'like counter capped at 30');
    await openPetPanel(p);
    assert.ok(/30\s*\/\s*30/.test(await p.locator('[data-pet-food-likes]').textContent()), 'panel shows likes 30 / 30');
    await closePanel(p);

    // A new local day gives fresh counters (and messages feed again).
    const tomorrow = new Date(Date.now() + DAY_MS).toISOString();
    await p.evaluate(({ when, dm, tester }) => {
      const m = window.__papillonMock;
      m.setNow(when);
      m.insertRow('messages', { conversation_id: dm, sender_id: tester, kind: 'text', body: 'a brand new day' });
    }, { when: tomorrow, dm: C.dmId, tester: C.tester });
    t = await TABLES(p);
    const msgRows = t.pet_food_days.filter((r) => r.user_id === C.tester && r.source === 'message').sort((a, b) => a.food_day.localeCompare(b.food_day));
    assert.equal(msgRows.length, 2, 'two local days have counters');
    assert.equal(msgRows[1].amount, 1, 'new day starts at 1/20');
    assert.equal(t.pets.find((x) => x.id === C.catId).food, 31, 'the new-day message feeds the hungriest pet again');
    await p.evaluate(() => window.__papillonMock.clearNow());

    // Demo messages never feed pets.
    const before = (await TABLES(p)).pets.find((x) => x.id === C.catId).food;
    await p.evaluate(({ dm, tester }) => {
      window.__papillonMock.insertRow('messages', { conversation_id: dm, sender_id: tester, kind: 'text', body: 'demo snack', is_demo: true });
    }, { dm: C.dmId, tester: C.tester });
    assert.equal((await TABLES(p)).pets.find((x) => x.id === C.catId).food, before, 'demo messages never feed');
    return { messages: 20, likes: 30 };
  });

  /* ================================================================== */
  await run('treats & play: friend can treat once per pet per day, button locks, play animates; own/stranger refused', async () => {
    const nowIso = new Date().toISOString();
    await p.evaluate(({ butterflyId, now }) => window.__papillonMock.updateRowById('pets', butterflyId, { food: 0, last_fed_at: now }), { butterflyId: C.butterflyId, now: nowIso });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-pet-dock]', { state: 'visible', timeout: 15000 });
    await sleep(250);
    await openPetPanel(p);
    const bfCard = `.pet-card[data-pet-id="${C.butterflyId}"]`;
    const ownCard = `.pet-card[data-pet-id="${C.catId}"]`;
    assert.equal(await p.locator(`${ownCard} [data-pet-treat]`).count(), 0, 'own pets have no treat button');
    assert.equal(await p.locator(`${bfCard} [data-pet-treat]`).isEnabled(), true, 'partner pet can be treated');
    await p.click(`${bfCard} [data-pet-treat]`);
    await waitToast(p, 'Treat shared');
    await until(async () => (await TABLES(p)).pets.find((x) => x.id === C.butterflyId).food === 1, 'treat adds +1 food');
    let t = await TABLES(p);
    const treatRows = t.pet_treats.filter((r) => r.pet_id === C.butterflyId && r.giver_id === C.tester);
    assert.equal(treatRows.length, 1, 'one treat row recorded');
    await until(async () => await p.locator(`${bfCard} [data-pet-treat]`).isDisabled().catch(() => false), 'treat button locks');
    assert.ok(/Treated today/i.test(await p.locator(`${bfCard} [data-pet-treat]`).textContent()));
    let snap = await petsSnap(p);
    assert.ok(snap.treats >= 1, 'snapshot counts the treat');
    const again = await p.evaluate((id) => window.__papillonMock.rpc('treat_pet', { p_pet: id }), C.butterflyId);
    assert.equal(again.data.ok, false);
    assert.equal(again.data.error, 'already_treated');
    const self = await p.evaluate((id) => window.__papillonMock.rpc('treat_pet', { p_pet: id }), C.catId);
    assert.equal(self.data.ok, false);
    assert.equal(self.data.error, 'self');
    const stranger = await p.evaluate(({ sam, id }) => window.__papillonMock.rpcAs(sam, 'treat_pet', { p_pet: id }), { sam: C.sam, id: C.butterflyId });
    assert.equal(stranger.data.ok, false);
    assert.equal(stranger.data.error, 'not_allowed');

    // Play animation.
    const playsBefore = (await petsSnap(p)).plays;
    await p.click(`${bfCard} [data-pet-play]`);
    await until(async () => (await petsSnap(p)).plays > playsBefore, 'play counted');
    assert.ok(await p.locator(`${bfCard}.is-playing, ${bfCard} .is-playing`).count() >= 1, 'pet card/sprite plays an animation');
    await sleep(1000);

    // Next local day: the treat button refreshes.
    await closePanel(p);
    const tomorrow = new Date(Date.now() + DAY_MS).toISOString();
    await p.evaluate((when) => window.__papillonMock.setNow(when), tomorrow);
    await p.evaluate(() => window.__papillon.emit('rt:pets', { eventType: 'UPDATE', new: {} }));
    await sleep(300);
    await openPetPanel(p);
    await until(async () => await p.locator(`${bfCard} [data-pet-treat]`).isEnabled(), 'treat button enabled again tomorrow');
    assert.equal(await p.locator(`${bfCard} [data-pet-treat]`).isEnabled(), true, 'treat available again tomorrow');
    await p.click(`${bfCard} [data-pet-treat]`);
    await until(async () => (await TABLES(p)).pets.find((x) => x.id === C.butterflyId).food === 2, 'second treat adds food');
    assert.equal((await TABLES(p)).pet_treats.filter((r) => r.pet_id === C.butterflyId && r.giver_id === C.tester).length, 2, 'one treat row per day');
    await closePanel(p);
    await p.evaluate(() => window.__papillonMock.clearNow());
    return { food: 2, treats: 2 };
  });

  /* ================================================================== */
  await run('playdate: only when both have pets + partner online; leaves a 🐾 message; refusals + no cap', async () => {
    const nowIso = new Date().toISOString();
    await p.evaluate(({ fern, tester, now }) => {
      const m = window.__papillonMock;
      m.updateRowById('profiles', fern, { last_seen_at: null });
      m.updateRowById('profiles', tester, { last_seen_at: now });
      m.injectPresence(fern, false);
    }, { fern: C.fern, tester: C.tester, now: nowIso });
    await p.reload({ waitUntil: 'domcontentloaded' });
    await p.waitForSelector('[data-pet-dock]', { state: 'visible', timeout: 15000 });
    await sleep(350);
    assert.equal(await p.locator('[data-pet-playdate]').count(), 1, 'playdate button exists when both have pets');
    assert.equal(await p.locator('[data-pet-playdate]').isDisabled(), true, 'offline partner → playdate disabled');
    const offline = await p.evaluate((dm) => window.__papillonMock.rpc('pet_playdate', { p_conversation: dm }), C.dmId);
    assert.equal(offline.data.ok, false);
    assert.equal(offline.data.error, 'not_online');

    // Partner comes online (heartbeat + presence) → button enables.
    await p.evaluate(({ fern, now }) => {
      const m = window.__papillonMock;
      m.updateRowById('profiles', fern, { last_seen_at: now });
      m.injectPresence(fern, true);
    }, { fern: C.fern, now: nowIso });
    await until(async () => (await fx(p, 'window.__papillon.state.online.has(' + JSON.stringify(C.fern) + ')')), 'fern online in presence');
    await until(async () => await p.locator('[data-pet-playdate]').isEnabled(), 'playdate button enabled');
    const before = (await TABLES(p)).messages.filter((m) => /🐾/.test(m.body || '')).length;
    await p.click('[data-pet-playdate]');
    await until(async () => (await TABLES(p)).messages.filter((m) => /🐾/.test(m.body || '')).length === before + 1, 'paw message inserted');
    const paw = (await TABLES(p)).messages.find((m) => /🐾/.test(m.body || ''));
    assert.ok(/Pet playdate/i.test(paw.body), 'paw message text: ' + paw.body);
    assert.equal(paw.conversation_id, C.dmId);
    assert.equal(paw.sender_id, C.tester);
    assert.ok(await p.locator('[data-pet-playdate-anim]').count() >= 1, 'playdate animation appears');
    await p.waitForFunction(() => (document.querySelector('[data-chat-msgs]')?.textContent || '').includes('🐾 Pet playdate'), null, { timeout: 8000 });
    await until(async () => (await petsSnap(p)).playdates >= 1, 'snapshot counts the playdate');

    // Refusals: group, no pets, blocked; and no cap.
    const inGroup = await p.evaluate((g) => window.__papillonMock.rpc('pet_playdate', { p_conversation: g }), C.groupId);
    assert.equal(inGroup.data.ok, false);
    assert.equal(inGroup.data.error, 'not_direct');
    const dmSam = await p.evaluate((sam) => window.__papillonMock.rpc('get_or_create_direct_conversation', { p_other: sam }), C.sam);
    const noPets = await p.evaluate((dm) => window.__papillonMock.rpc('pet_playdate', { p_conversation: dm }), dmSam.data);
    assert.equal(noPets.data.ok, false);
    assert.equal(noPets.data.error, 'no_pets');
    const two = await p.evaluate((dm) => window.__papillonMock.rpc('pet_playdate', { p_conversation: dm }), C.dmId);
    assert.equal(two.data.ok, true, 'playdates have no cap');
    assert.notEqual(two.data.message_id, paw.id);
    await p.evaluate(({ fern, tester }) => window.__papillonMock.insertRow('blocks', { blocker_id: fern, blocked_id: tester }), { fern: C.fern, tester: C.tester });
    const blocked = await p.evaluate((dm) => window.__papillonMock.rpc('pet_playdate', { p_conversation: dm }), C.dmId);
    assert.equal(blocked.data.ok, false);
    assert.equal(blocked.data.error, 'blocked');
    await p.evaluate(({ fern, tester }) => window.__papillonMock.removeRow('blocks', (r) => r.blocker_id === fern && r.blocked_id === tester), { fern: C.fern, tester: C.tester });

    // Fern's side of the DM: sees the same paw message and all 3 pets (2 tester + 1 fern).
    await switchTo(p, C.fern);
    await openDm(p, C.dmId);
    assert.ok(await p.locator('[data-chat-msgs]').textContent().then((s) => /🐾 Pet playdate/.test(s)), 'fern sees the paw message');
    await until(async () => (await p.locator('[data-pet-dock] [data-pet-id]').count()) === 3, 'fern sees both sides\u2019 pets');
    assert.equal(await p.locator(`[data-pet-dock] [data-pet-owner="${C.tester}"]`).count(), 2);
    assert.equal(await p.locator(`[data-pet-dock] [data-pet-owner="${C.fern}"]`).count(), 1);
    await switchTo(p, C.tester);
    return { playdate: true };
  });

  /* ================================================================== */
  await run('scrapbook: group header opens it; add photo + stickers; drag to move; peel by drag-away and ×; realtime', async () => {
    await go(p, `#/chat/${C.groupId}`, '[data-chat-more]');
    await p.click('[data-group-scrapbook]');
    await p.waitForSelector('[data-scrapbook]', { state: 'visible', timeout: 8000 });
    await until(async () => (await p.locator('[data-sb-empty]').isVisible().catch(() => false)), 'empty scrapbook state');
    assert.equal(await p.locator('[data-sb-sticker]').count(), 8, 'eight preset stickers in the tray');
    assert.ok(/No memories/i.test(await p.locator('[data-sb-empty]').textContent()));

    // Photo upload to chat-media.
    await p.setInputFiles('[data-sb-photo-input]', { name: 'memory.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await until(async () => (await p.locator('[data-sb-photo-grid] img').count()) === 1, 'photo appears in the grid');
    let t = await TABLES(p);
    const photo = t.scrapbook_items.find((x) => x.kind === 'photo');
    C.photoId = photo.id;
    assert.equal(photo.conversation_id, C.groupId);
    assert.equal(photo.author_id, C.tester);
    assert.ok(photo.media_path.startsWith(`${C.groupId}/${C.tester}/`), 'photo stored under the group folder');
    const db = await p.evaluate(() => window.__papillonMock.db());
    assert.ok(db.storage['chat-media'][photo.media_path], 'photo uploaded to the chat-media bucket');
    assert.equal(await p.locator('[data-sb-empty]').isVisible().catch(() => false), false, 'empty state gone');

    // Stickers.
    await p.click('[data-sb-sticker="heart"]');
    await until(async () => (await TABLES(p)).scrapbook_items.filter((x) => x.kind === 'sticker').length === 1, 'heart sticker added');
    await p.click('[data-sb-sticker="star"]');
    await until(async () => (await TABLES(p)).scrapbook_items.filter((x) => x.kind === 'sticker').length === 2, 'star sticker added');
    t = await TABLES(p);
    const heart = t.scrapbook_items.find((x) => x.sticker_key === 'heart');
    const star = t.scrapbook_items.find((x) => x.sticker_key === 'star');
    C.heartId = heart.id;
    assert.equal(await p.locator('.sb-deco[data-sb-kind="sticker"]').count(), 2);
    assert.equal((await scrapSnap(p)).lastAction.type, 'add-sticker');

    // Drag the heart inside the page → new coordinates saved.
    await dragBy(p, `[data-sb-item="${heart.id}"]`, 70, 45);
    await until(async () => {
      const row = (await TABLES(p)).scrapbook_items.find((x) => x.id === heart.id);
      return row.x !== 50 || row.y !== 50;
    }, 'heart moved in the database');
    t = await TABLES(p);
    const heartMoved = t.scrapbook_items.find((x) => x.id === heart.id);
    assert.ok(Math.abs(heartMoved.x - 50) > 3 && Math.abs(heartMoved.y - 50) > 3, 'coordinates changed (' + heartMoved.x.toFixed(1) + ', ' + heartMoved.y.toFixed(1) + ')');
    const style = await p.locator(`[data-sb-item="${heart.id}"]`).evaluate((el) => ({ left: el.style.left, top: el.style.top }));
    assert.ok(style.left && style.top, 'decorations are absolutely positioned by percentage');
    assert.equal((await scrapSnap(p)).lastAction.type, 'move');

    // Peel the star by dragging it off the page.
    await dragAway(p, `[data-sb-item="${star.id}"]`, '[data-sb-stage]');
    await until(async () => !(await TABLES(p)).scrapbook_items.some((x) => x.id === star.id), 'star peeled by dragging away');
    await p.waitForFunction((id) => !document.querySelector(`[data-sb-item="${id}"]`), star.id);
    assert.equal((await scrapSnap(p)).lastAction.type, 'peel');
    await waitToast(p, 'Peeled');

    // Realtime: fern adds a sticker → it appears live in tester's open scrapbook.
    const live = await p.evaluate(({ group, fern }) => window.__papillonMock.insertRow('scrapbook_items', {
      conversation_id: group, author_id: fern, kind: 'sticker', sticker_key: 'paw', x: 25, y: 25
    }), { group: C.groupId, fern: C.fern });
    await p.waitForSelector(`[data-sb-item="${live.id}"]`, { state: 'visible', timeout: 8000 });
    assert.equal(await p.locator(`[data-sb-item="${live.id}"]`).getAttribute('data-sticker'), 'paw');

    // Admin (tester) can peel fern's sticker with the × button.
    await p.click(`[data-sb-item="${live.id}"] [data-sb-peel]`);
    await until(async () => !(await TABLES(p)).scrapbook_items.some((x) => x.id === live.id), 'admin peeled fern sticker');
    await p.waitForFunction((id) => !document.querySelector(`[data-sb-item="${id}"]`), live.id);

    // Admin can also move someone else's decoration.
    const fernStar = await p.evaluate(({ group, fern }) => window.__papillonMock.insertRow('scrapbook_items', {
      conversation_id: group, author_id: fern, kind: 'sticker', sticker_key: 'moon', x: 50, y: 50
    }), { group: C.groupId, fern: C.fern });
    await p.waitForSelector(`[data-sb-item="${fernStar.id}"]`, { state: 'visible', timeout: 8000 });
    await dragBy(p, `[data-sb-item="${fernStar.id}"]`, -60, 30);
    await until(async () => {
      const row = (await TABLES(p)).scrapbook_items.find((x) => x.id === fernStar.id);
      return row && (row.x !== 50 || row.y !== 50);
    }, 'admin moved fern decoration');
    await p.click(`[data-sb-item="${fernStar.id}"] [data-sb-peel]`);
    await until(async () => !(await TABLES(p)).scrapbook_items.some((x) => x.id === fernStar.id), 'admin peeled moon');
    await p.click('[data-sb-close]');
    await p.waitForFunction(() => !document.querySelector('[data-scrapbook]'), null, { timeout: 5000 });
    return { photo: true, stickers: true };
  });

  /* ================================================================== */
  await run('scrapbook doodle tool: draw with a theme colour, save as PNG in chat-media, drag & peel', async () => {
    await go(p, `#/chat/${C.groupId}`, '[data-chat-more]');
    await p.click('[data-group-scrapbook]');
    await p.waitForSelector('[data-scrapbook]', { state: 'visible', timeout: 8000 });
    await p.click('[data-sb-doodle-open]');
    await p.waitForSelector('[data-sb-doodle]', { state: 'visible', timeout: 5000 });
    // Saving an empty canvas is refused.
    const before = (await TABLES(p)).scrapbook_items.filter((x) => x.kind === 'doodle').length;
    await p.click('[data-sb-doodle-save]');
    await until(async () => (await p.locator('[data-sb-doodle-error]').textContent().catch(() => '')).length > 0, 'blank doodle error');
    assert.ok(/draw something/i.test(await p.locator('[data-sb-doodle-error]').textContent()));
    assert.equal((await TABLES(p)).scrapbook_items.filter((x) => x.kind === 'doodle').length, before, 'blank doodle not saved');

    // Pick a colour and draw with the mouse.
    await p.locator('[data-sb-color]').nth(1).click();
    assert.equal(await p.locator('[data-sb-color]').nth(1).getAttribute('aria-pressed'), 'true');
    const canvas = await p.locator('[data-sb-canvas]').boundingBox();
    assert.ok(canvas, 'doodle canvas visible');
    await p.mouse.move(canvas.x + 24, canvas.y + 24);
    await p.mouse.down();
    await p.mouse.move(canvas.x + 90, canvas.y + 70, { steps: 6 });
    await p.mouse.move(canvas.x + 150, canvas.y + 40, { steps: 6 });
    await p.mouse.up();
    await p.click('[data-sb-doodle-save]');
    await until(async () => (await TABLES(p)).scrapbook_items.filter((x) => x.kind === 'doodle').length === before + 1, 'doodle row saved');
    let t = await TABLES(p);
    const doodle = t.scrapbook_items.find((x) => x.kind === 'doodle');
    C.doodleId = doodle.id;
    assert.equal(doodle.author_id, C.tester);
    assert.ok(doodle.media_path.startsWith(`${C.groupId}/${C.tester}/`) && doodle.media_path.endsWith('.png'), 'doodle stored as PNG under the group folder: ' + doodle.media_path);
    const db = await p.evaluate(() => window.__papillonMock.db());
    assert.ok(db.storage['chat-media'][doodle.media_path], 'doodle uploaded to chat-media');
    assert.ok(/^data:image\/png/.test(db.storage['chat-media'][doodle.media_path].dataUrl), 'doodle bytes are a PNG');
    await p.waitForSelector(`[data-sb-item="${doodle.id}"] img`, { state: 'visible', timeout: 6000 });
    assert.equal(await p.locator('[data-sb-doodle]').isVisible().catch(() => false), false, 'doodle editor closes after saving');
    assert.equal((await scrapSnap(p)).lastAction.type, 'add-doodle');

    // Drag inside → saved.
    const d0 = { x: doodle.x, y: doodle.y };
    await dragBy(p, `[data-sb-item="${doodle.id}"]`, 55, -35);
    await until(async () => {
      const row = (await TABLES(p)).scrapbook_items.find((x) => x.id === doodle.id);
      return row.x !== d0.x || row.y !== d0.y;
    }, 'doodle moved');
    // Drag off the page → peeled; its PNG is removed from chat-media.
    await dragAway(p, `[data-sb-item="${doodle.id}"]`, '[data-sb-stage]');
    await until(async () => !(await TABLES(p)).scrapbook_items.some((x) => x.id === doodle.id), 'doodle peeled');
    const db2 = await p.evaluate(() => window.__papillonMock.db());
    assert.equal(db2.storage['chat-media'][doodle.media_path], undefined, 'peeled doodle media removed from chat-media');
    await p.click('[data-sb-close]');
    await p.waitForFunction(() => !document.querySelector('[data-scrapbook]'), null, { timeout: 5000 });
    return { doodle: doodle.media_path };
  });

  /* ================================================================== */
  await run('scrapbook permissions: plain member Fern adds & peels only her own; RLS blocks touching tester items; DM has none', async () => {
    await switchTo(p, C.fern);
    await go(p, `#/chat/${C.groupId}`, '[data-chat-more]');
    await p.click('[data-group-scrapbook]');
    await p.waitForSelector('[data-scrapbook]', { state: 'visible', timeout: 8000 });
    await p.waitForSelector(`[data-sb-item="${C.heartId}"]`, { state: 'visible', timeout: 6000 });
    assert.equal(await p.locator(`[data-sb-item="${C.heartId}"] [data-sb-peel]`).count(), 0, 'plain member sees no peel button on tester sticker');
    assert.equal(await p.locator(`[data-sb-photo-grid] img`).count(), 1, 'members see the group photo');
    assert.equal(await p.locator(`[data-sb-item="${C.heartId}"] [data-sb-peel]`).count(), 0);

    // Fern adds her own sticker and peels it.
    await p.click('[data-sb-sticker="flower"]');
    await until(async () => (await TABLES(p)).scrapbook_items.some((x) => x.sticker_key === 'flower' && x.author_id === C.fern), 'fern flower sticker added');
    const flower = (await TABLES(p)).scrapbook_items.find((x) => x.sticker_key === 'flower' && x.author_id === C.fern);
    assert.equal(await p.locator(`[data-sb-item="${flower.id}"] [data-sb-peel]`).count(), 1, 'fern can peel her own sticker');
    await p.click(`[data-sb-item="${flower.id}"] [data-sb-peel]`);
    await until(async () => !(await TABLES(p)).scrapbook_items.some((x) => x.id === flower.id), 'fern peeled her own sticker');

    // RLS as Fern: cannot move or delete tester's items, cannot add to a DM or break shape checks.
    const heartBeforeX = (await TABLES(p)).scrapbook_items.find((x) => x.id === C.heartId).x;
    const rls = await p.evaluate(async ({ testerHeart, dm, group, fern }) => {
      const sb = window.__papillonMock.client;
      const del = await sb.from('scrapbook_items').delete().eq('id', testerHeart).select('id');
      const upd = await sb.from('scrapbook_items').update({ x: 12 }).eq('id', testerHeart).select('id');
      const dmIns = await sb.from('scrapbook_items').insert({ conversation_id: dm, author_id: fern, kind: 'sticker', sticker_key: 'heart' });
      const badShape = await sb.from('scrapbook_items').insert({ conversation_id: group, author_id: fern, kind: 'photo', sticker_key: 'heart' });
      return { delErr: del.error && del.error.message, updated: Array.isArray(upd.data) ? upd.data.length : (upd.data ? 1 : 0), dmErr: dmIns.error && dmIns.error.message, badErr: badShape.error && badShape.error.message };
    }, { testerHeart: C.heartId, dm: C.dmId, group: C.groupId, fern: C.fern });
    assert.equal(rls.updated, 0, 'fern cannot update tester item through RLS');
    assert.ok(rls.dmErr && /row-level security/i.test(rls.dmErr), 'direct chats have no scrapbook (RLS): ' + rls.dmErr);
    assert.ok(rls.badErr && /check constraint/i.test(rls.badErr), 'shape check enforced: ' + rls.badErr);
    const t = await TABLES(p);
    assert.ok(t.scrapbook_items.some((x) => x.id === C.heartId), 'tester heart still exists');
    assert.equal(t.scrapbook_items.find((x) => x.id === C.heartId).x, heartBeforeX, 'tester heart position untouched');

    // Fern's DM: pet dock present, no scrapbook button.
    await p.click('[data-sb-close]');
    await p.waitForFunction(() => !document.querySelector('[data-scrapbook]'), null, { timeout: 5000 });
    await go(p, `#/chat/${C.dmId}`, '[data-chat-more]');
    await p.waitForSelector('[data-pet-dock]', { state: 'visible' });
    assert.equal(await p.locator('[data-group-scrapbook]').count(), 0, 'direct chat has no scrapbook button');
    return { fernPeelsOwn: true };
  });

  /* ================================================================== */
  await run('no page errors or console errors across all Phase 5 scenarios', async () => {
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
