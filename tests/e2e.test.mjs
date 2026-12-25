#!/usr/bin/env node
/*
 * NEAN — end-to-end browser tests (mock Supabase client, real UI).
 *
 * Rewritten after the old suite turned out to never await its tests: it ran
 * all 25 concurrently, reported a false "25 passed", then crashed. It also
 * depended on demo data that an earlier test deleted, and on selectors/flows
 * that no longer exist.
 *
 * Every flow below runs sequentially, awaits the DOM/DB it asserts, and can
 * run headless (fake media devices are enabled for the voice-note test).
 */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import zlib from 'node:zlib';
import fs from 'node:fs';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const PORT = Number(process.env.PORT) || 5199;
const BASE = `http://127.0.0.1:${PORT}/`;
const BRAVE = process.env.BRAVE_PATH || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const outDir = 'C:\\Users\\lucky\\AppData\\Local\\Temp\\opencode\\papillon-tools\\shots';
fs.mkdirSync(outDir, { recursive: true });

const FRIEND = 'f0000000-0000-4000-8000-000000000001';
const BLOCKED = 'b0000000-0000-4000-8000-000000000002';
const CAPTION = 'Hello from the e2e suite';
const EMAIL = 'ava@example.com';
const PASSWORD = 'secret123';

/* ---------- a real 4×4 PNG uploaded through the composer ---------- */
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
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}
const PNG = makePng(4, 4);

/* ---------- helpers ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, timeout = 10000, interval = 70) {
  const start = Date.now();
  let last = null;
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { last = e; }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}${last ? ' (' + last.message + ')' : ''}`);
}
async function waitToast(contains, timeout = 8000) {
  return until(async () => {
    const texts = await page.locator('#toasts .toast-msg').allTextContents();
    return texts.find((t) => t.includes(contains)) || null;
  }, `toast "${contains}"`, timeout);
}

/* ---------- server + browser ---------- */
const server = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore'
});
await sleep(800);

const errors = [];
let browser = null;
let ctx = null;
let page = null;
let passed = 0;
let failed = 0;
const failures = [];
const queue = [];
function test(name, fn) { queue.push({ name, fn }); }

let ME = null;
let CONV_ID = null;
let POST_ID = null;

async function go(hash, waitSel) {
  const cur = await page.evaluate(() => location.hash);
  if (cur === hash) await page.reload({ waitUntil: 'domcontentloaded' });
  else await page.evaluate((h) => { location.hash = h; }, hash);
  if (waitSel) await page.waitForSelector(waitSel, { state: 'visible', timeout: 15000 });
  await page.waitForTimeout(180);
}
/* ================================================================== */
/* 1–2: auth + demo banner                                             */
/* ================================================================== */
test('signup with valid data lands on Home', async () => {
  await page.waitForSelector('.auth-tab[data-mode="signup"]', { state: 'visible', timeout: 15000 });
  await page.click('.auth-tab[data-mode="signup"]');
  await page.fill('#su-name', 'Ava Stone');
  await page.fill('#su-username', 'ava.stone');
  await page.selectOption('#su-bday-month', '3');
  await page.selectOption('#su-bday-day', '14');
  await page.fill('#au-email', EMAIL);
  await page.fill('#au-password', PASSWORD);
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash.includes('#/home') && !!document.querySelector('[data-quick-compose]'), null, { timeout: 15000 });
  await page.waitForTimeout(500);
  ME = await page.evaluate(() => window.__papillonMock.me());
  if (!ME) throw new Error('Expected a signed-in mock user');
  // Add one real chat-able account (demo people can't be chatted with) and a blocked account.
  await page.evaluate(({ FRIEND, BLOCKED }) => {
    const m = window.__papillonMock;
    m.insertRow('profiles', { id: FRIEND, auth_user_id: FRIEND, username: 'riley.friend', display_name: 'Riley Friend', bio: 'E2E friend', is_private: false, avatar_url: '' });
    m.insertRow('profiles', { id: BLOCKED, auth_user_id: BLOCKED, username: 'blocked.user', display_name: 'Blocked User', bio: '', is_private: false, avatar_url: '' });
    m.insertRow('blocks', { blocker_id: m.me(), blocked_id: BLOCKED });
  }, { FRIEND, BLOCKED });
});

test('demo banner is present after auth', async () => {
  const banner = page.locator('[data-demo-banner]');
  await banner.waitFor({ state: 'visible', timeout: 8000 });
  const hidden = await banner.getAttribute('hidden');
  if (hidden !== null) throw new Error('Expected demo banner to be visible');
  const text = await banner.innerText();
  if (!/Sample content/i.test(text)) throw new Error('Demo banner text missing: ' + text);
});

/* ================================================================== */
/* 3: create post (real PNG upload, filter, caption)                   */
/* ================================================================== */
test('create post with photo upload, filter and caption', async () => {
  await page.click('[data-quick-compose]');
  await page.waitForSelector('[data-composer-media]', { state: 'visible' });
  await page.setInputFiles('[data-file-input]', { name: 'e2e.png', mimeType: 'image/png', buffer: PNG });
  await page.waitForSelector('[data-tile]', { state: 'visible', timeout: 10000 });
  await page.click('[data-filter="lavender"]');
  await page.waitForSelector('.filter-chip.active[data-filter="lavender"]');
  await page.fill('[data-caption]', CAPTION);
  await page.click('[data-share]');
  await page.waitForSelector('.composer-modal', { state: 'detached', timeout: 20000 });
  await waitToast('Posted!');
  await page.waitForSelector(`.post-card:has-text("${CAPTION}")`, { state: 'visible', timeout: 15000 });
  const saved = await page.evaluate(() => {
    const m = window.__papillonMock; const me = m.me(); const t = m.tables();
    const post = t.posts.find((p) => p.caption === 'Hello from the e2e suite' && p.author_id === me);
    return { post, media: post ? t.post_media.filter((x) => x.post_id === post.id) : [] };
  });
  if (!saved.post) throw new Error('Post row not inserted');
  POST_ID = saved.post.id;
  if (saved.media.length !== 1) throw new Error(`Expected 1 post_media row, got ${saved.media.length}`);
  if (saved.media[0].filter !== 'lavender') throw new Error('Expected lavender filter, got ' + saved.media[0].filter);
  if (saved.media[0].kind !== 'image') throw new Error('Expected image media, got ' + saved.media[0].kind);
  if (saved.media[0].width !== 4 || saved.media[0].height !== 4) throw new Error('Image dimensions not recorded: ' + saved.media[0].width + 'x' + saved.media[0].height);
});

/* ================================================================== */
/* 4: like / unlike with optimistic count                              */
/* ================================================================== */
test('like post then unlike it and see the count update', async () => {
  const card = page.locator('.post-card', { hasText: CAPTION }).first();
  await card.locator('[data-act="like"]').click();
  await until(async () => (await card.locator('[data-like-count]').innerText()).trim() === '1', 'like count 1');
  if ((await card.locator('[data-act="like"]').getAttribute('aria-pressed')) !== 'true') throw new Error('Like button should be pressed');
  const likedRow = await until(() => page.evaluate((id) => window.__papillonMock.tables().post_likes.some((l) => l.post_id === id), POST_ID), 'post_likes row inserted');
  if (!likedRow) throw new Error('post_likes row not inserted');
  await card.locator('[data-act="like"]').click();
  await until(async () => (await card.locator('[data-like-count]').innerText()).trim() === '0', 'like count 0');
  if ((await card.locator('[data-act="like"]').getAttribute('aria-pressed')) !== 'false') throw new Error('Like button should be unpressed');
});

/* ================================================================== */
/* 5: comments, reply, comment like                                    */
/* ================================================================== */
test('add comment, like it, and reply to it', async () => {
  const card = page.locator('.post-card', { hasText: CAPTION }).first();
  await card.locator('[data-act="comment"]').click();
  await page.waitForSelector('.comments-sheet [data-comment-input]', { state: 'visible' });
  await page.fill('.comments-sheet [data-comment-input]', 'Nice post from e2e');
  await page.waitForFunction(() => !document.querySelector('.comments-sheet [data-send]')?.disabled);
  await page.click('.comments-sheet [data-send]');
  await page.waitForFunction(() => [...document.querySelectorAll('.comments-sheet .comment-text')].some((el) => el.textContent.includes('Nice post from e2e')), null, { timeout: 8000 });
  // The DOM shows an optimistic comment; wait for the row to be persisted before moving on.
  await until(() => page.evaluate(({ id, body }) => window.__papillonMock.tables().comments.some((c) => c.post_id === id && c.body === body), { id: POST_ID, body: 'Nice post from e2e' }), 'comment row persisted');

  const item = page.locator('.comments-sheet .comment-item', { hasText: 'Nice post from e2e' }).first();
  await item.locator('[data-c-like]').click();
  await until(async () => (await item.locator('[data-c-like]').getAttribute('class') || '').includes('liked'), 'comment like active');
  const parentId = await until(() => page.evaluate((id) => {
    const t = window.__papillonMock.tables();
    const c = t.comments.find((x) => x.post_id === id && x.body === 'Nice post from e2e');
    return c && t.comment_likes.some((l) => l.comment_id === c.id) ? c.id : null;
  }, POST_ID), 'comment like row persisted');
  // Let the realtime-driven comment reload settle before interacting with the row again.
  await page.waitForTimeout(450);

  await item.locator('[data-c-reply]').click();
  await page.waitForSelector('.comments-sheet [data-replying]:not([hidden])', { state: 'visible', timeout: 4000 });
  await page.fill('.comments-sheet [data-comment-input]', 'Replying to my own comment e2e');
  await page.waitForFunction(() => !document.querySelector('.comments-sheet [data-send]')?.disabled);
  await page.click('.comments-sheet [data-send]');
  await page.waitForFunction(() => [...document.querySelectorAll('.comments-sheet .comment-text')].some((el) => el.textContent.includes('Replying to my own comment e2e')), null, { timeout: 8000 });
  await until(() => page.evaluate(({ id, parentId }) => window.__papillonMock.tables().comments.some((c) => c.post_id === id && c.body === 'Replying to my own comment e2e' && c.parent_id === parentId), { id: POST_ID, parentId }), 'reply row persisted');

  const rows = await page.evaluate((id) => {
    const t = window.__papillonMock.tables();
    const comments = t.comments.filter((c) => c.post_id === id && !c.is_demo);
    const parent = comments.find((c) => c.body === 'Nice post from e2e');
    const reply = comments.find((c) => c.body === 'Replying to my own comment e2e');
    return { parent, reply, like: parent ? t.comment_likes.some((l) => l.comment_id === parent.id) : false };
  }, POST_ID);
  if (!rows.parent || !rows.reply) throw new Error('Comment rows missing: ' + JSON.stringify(rows));
  if (rows.reply.parent_id !== rows.parent.id) throw new Error('Reply was not linked to its parent comment');
  if (!rows.like) throw new Error('Comment like row missing');
  await page.click('.comments-sheet [data-close]');
  await page.waitForSelector('.comments-sheet', { state: 'detached', timeout: 4000 });
});

/* ================================================================== */
/* 6: save post + saved feed                                           */
/* ================================================================== */
test('save post and view it in the saved feed', async () => {
  const card = page.locator('.post-card', { hasText: CAPTION }).first();
  await card.locator('[data-act="save"]').click();
  await until(async () => (await card.locator('[data-act="save"]').getAttribute('aria-pressed')) === 'true', 'save button pressed');
  await go('#/saved', '.post-card');
  await page.waitForFunction((text) => [...document.querySelectorAll('.post-card')].some((el) => el.textContent.includes(text)), CAPTION, { timeout: 8000 });
  const saved = await until(() => page.evaluate((id) => window.__papillonMock.tables().saved_posts.some((s) => s.post_id === id), POST_ID), 'saved_posts row persisted');
  if (!saved) throw new Error('saved_posts row missing');
});

/* ================================================================== */
/* 7: follow / unfollow from Explore people                            */
/* ================================================================== */
test('follow then unfollow a user from Explore people', async () => {
  await go('#/explore', '[data-explore-tabs]');
  await page.click('[data-tab="people"]');
  const btn = page.locator(`[data-follow-user="${FRIEND}"]`);
  await btn.waitFor({ state: 'visible', timeout: 8000 });
  await btn.click();
  await until(async () => (await btn.getAttribute('class') || '').includes('following'), 'friend followed');
  const following = await until(() => page.evaluate(({ id, me }) => window.__papillonMock.tables().follows.some((f) => f.follower_id === me && f.following_id === id), { id: FRIEND, me: ME }), 'follows row inserted');
  if (!following) throw new Error('follows row missing after follow');
  // The People tab lists unfollowed suggestions first, so find the friend via search to unfollow.
  await page.waitForFunction(() => !document.querySelector('#toasts .toast'), null, { timeout: 8000 });
  await page.fill('[data-explore-search]', 'riley');
  await page.waitForFunction((id) => {
    const btn = document.querySelector(`[data-follow-user="${id}"]`);
    return !!btn && /following/i.test(btn.textContent || '');
  }, FRIEND, { timeout: 8000 });
  const searched = page.locator(`[data-follow-user="${FRIEND}"]`);
  await searched.click();
  await until(async () => {
    const btn = page.locator(`[data-follow-user="${FRIEND}"]`);
    if (!(await btn.count())) return true;
    const cls = await btn.getAttribute('class') || '';
    return !cls.includes('following') && !cls.includes('requested');
  }, 'friend unfollowed');
  const gone = await page.evaluate(({ id, me }) => !window.__papillonMock.tables().follows.some((f) => f.follower_id === me && f.following_id === id), { id: FRIEND, me: ME });
  if (!gone) throw new Error('follows row still present after unfollow');
});

/* ================================================================== */
/* 8: profile pages                                                    */
/* ================================================================== */
test('profile page shows Follow for others and management actions for your own', async () => {
  await go('#/u/riley.friend', '[data-follow]');
  await page.waitForSelector('[data-follow]', { state: 'visible', timeout: 8000 });
  const other = ((await page.locator('[data-follow]').textContent()) || '').trim();
  if (!/^Follow$/i.test(other)) throw new Error('Expected Follow button on another user profile, got: ' + other);
  await go('#/u/ava.stone', '[data-edit-profile]');
  await page.waitForSelector('[data-open-collection]', { state: 'visible', timeout: 8000 });
  if (await page.locator('[data-follow]').count()) throw new Error('Own profile should not show a Follow button');
});

/* ================================================================== */
/* 9: notifications                                                    */
/* ================================================================== */
test('notifications page lists activity and marks all read', async () => {
  await go('#/notifications', '[data-notif-list] .notif-item');
  const unread = await page.locator('.notif-item.unread').count();
  if (unread < 1) throw new Error('Expected seeded demo notifications to be unread');
  await page.waitForFunction(() => !document.querySelector('[data-mark-all]')?.disabled);
  await page.click('[data-mark-all]');
  await until(async () => (await page.locator('.notif-item.unread').count()) === 0, 'all notifications read');
  let dbUnread = null;
  try {
    dbUnread = await until(() => page.evaluate(() => {
      const m = window.__papillonMock; const me = m.me();
      return m.tables().notifications.filter((n) => n.user_id === me && !n.read).length === 0 ? true : null;
    }), 'notifications marked read in DB');
  } catch (e) {
    const left = await page.evaluate(() => {
      const m = window.__papillonMock; const me = m.me();
      return m.tables().notifications.filter((n) => n.user_id === me && !n.read).map((n) => ({ id: n.id, body: n.body, type: n.type, at: n.created_at }));
    });
    throw new Error(e.message + ' ' + JSON.stringify(left));
  }
  if (dbUnread !== true) throw new Error('Expected 0 unread notifications in DB');
});

/* ================================================================== */
/* 10: new direct chat                                                 */
/* ================================================================== */
test('start a direct chat with another user', async () => {
  await go('#/chats', '[data-new-chat]');
  await page.click('[data-new-chat]');
  await page.waitForSelector('[data-people-search]', { state: 'visible', timeout: 8000 });
  await page.fill('[data-people-search]', 'riley');
  const pick = page.locator(`[data-pick-user="${FRIEND}"]`);
  await pick.waitFor({ state: 'visible', timeout: 8000 });
  await pick.click();
  await page.waitForFunction(() => location.hash.startsWith('#/chat/') && !!document.querySelector('[data-chat-msgs]'), null, { timeout: 10000 });
  await page.waitForSelector('[data-chat-input]', { state: 'visible' });
  CONV_ID = await page.evaluate(() => location.hash.split('/').pop());
  const members = await page.evaluate((id) => window.__papillonMock.tables().conversation_members.filter((m) => m.conversation_id === id).map((m) => m.user_id), CONV_ID);
  if (!members.includes(ME) || !members.includes(FRIEND) || members.length !== 2) throw new Error('Unexpected direct-chat members: ' + JSON.stringify(members));

  // The new conversation appears in the chat list as well.
  await go('#/chats', '.chat-row');
  await page.waitForFunction(() => [...document.querySelectorAll('.chat-row')].some((r) => r.textContent.includes('Riley Friend')), null, { timeout: 8000 });
});

/* ================================================================== */
/* 11: send text message                                               */
/* ================================================================== */
test('send a text message with optimistic UI and see it echoed back', async () => {
  await go('#/chats', '.chat-row');
  await page.locator('.chat-row', { hasText: 'Riley Friend' }).first().click();
  await page.waitForSelector('[data-chat-msgs]', { state: 'visible' });
  await page.waitForSelector('[data-chat-input]', { state: 'visible' });
  await page.fill('[data-chat-input]', 'Hello from e2e chat');
  await page.click('[data-send]');
  await page.waitForSelector('.msg-row.own:has-text("Hello from e2e chat")', { state: 'visible', timeout: 8000 });
  const last = page.locator('.msg-row.own').filter({ hasText: 'Hello from e2e chat' }).last();
  if (!(await last.locator('.bubble-text').innerText()).includes('Hello from e2e chat')) throw new Error('Own bubble does not contain the sent text');
  const inputVal = await page.inputValue('[data-chat-input]');
  if (inputVal !== '') throw new Error('Composer was not cleared after sending');
  const count = await page.evaluate((id) => window.__papillonMock.tables().messages.filter((m) => m.conversation_id === id && m.kind === 'text' && m.body === 'Hello from e2e chat').length, CONV_ID);
  if (count !== 1) throw new Error('Expected 1 text message row, got ' + count);
});

/* ================================================================== */
/* 12: typing indicator                                                */
/* ================================================================== */
test('typing indicator appears while the other person is typing', async () => {
  await page.evaluate(({ convId, friendId }) => window.__papillonMock.injectTyping(convId, friendId, 'Riley Friend'), { convId: CONV_ID, friendId: FRIEND });
  await until(async () => /typing/.test(await page.locator('[data-chat-sub]').innerText()), 'typing indicator', 4000);
  await until(async () => !/typing/.test(await page.locator('[data-chat-sub]').innerText()), 'typing indicator clears', 8000);
});

/* ================================================================== */
/* 13: presence                                                        */
/* ================================================================== */
test('presence online / offline updates the chat header', async () => {
  await page.evaluate((id) => window.__papillonMock.injectPresence(id, true), FRIEND);
  await until(async () => /Online/.test(await page.locator('[data-chat-sub]').innerText()), 'friend shown online', 5000);
  await page.evaluate((id) => window.__papillonMock.injectPresence(id, false), FRIEND);
  await until(async () => !/Online/.test(await page.locator('[data-chat-sub]').innerText()), 'friend shown offline', 5000);
});

/* ================================================================== */
/* 14: voice note — record, send, speed, playback                      */
/* ================================================================== */
test('voice note: record, send, cycle speed and play', async () => {
  if (!CONV_ID) throw new Error('No direct chat to test voice notes in');
  await page.waitForSelector('[data-chat-msgs]', { state: 'visible' });
  await page.waitForSelector('[data-mic]', { state: 'visible' });
  const box = await page.locator('[data-mic]').boundingBox();
  if (!box) throw new Error('Mic button has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForSelector('[data-rec-bar]:not(.locked)', { state: 'visible', timeout: 9000 });
  await page.waitForTimeout(1000);
  await page.mouse.up();
  await page.waitForSelector('[data-vp-send]', { state: 'visible', timeout: 9000 });
  await page.click('[data-vp-send]');
  await page.waitForSelector('.msg-row.own[data-msg-kind="voice"]', { state: 'visible', timeout: 15000 });

  const voice = await page.evaluate((id) => {
    const t = window.__papillonMock.tables();
    const row = t.messages.filter((m) => m.conversation_id === id && m.kind === 'voice').pop();
    return row ? { id: row.id, duration_ms: row.duration_ms, waveform: Array.isArray(row.waveform) ? row.waveform.length : 0, path: row.media_path } : null;
  }, CONV_ID);
  if (!voice) throw new Error('Voice message row missing');
  if (!(voice.duration_ms > 0)) throw new Error('Voice duration not set: ' + voice.duration_ms);
  if (!voice.waveform) throw new Error('Voice waveform not stored');
  if (!voice.path) throw new Error('Voice media path not stored');

  const bubble = page.locator(`.msg-row[data-msg-row="${voice.id}"] .voice-msg`);
  const speed = bubble.locator('[data-voice-speed]');
  const seq = [await speed.innerText()];
  for (let i = 0; i < 3; i++) { await speed.click(); seq.push(await speed.innerText()); }
  if (seq.join(',') !== '1x,1.5x,2x,1x') throw new Error('Unexpected speed cycle: ' + seq.join(','));

  await bubble.locator('[data-voice-play]').click();
  await until(async () => (await bubble.locator('[data-voice-play]').getAttribute('aria-label')) === 'Pause voice note', 'voice playback starts', 5000);
});

/* ================================================================== */
/* 15: reactions                                                       */
/* ================================================================== */
test('add a butterfly reaction from the message menu', async () => {
  await page.fill('[data-chat-input]', 'React to this e2e');
  await page.click('[data-send]');
  await page.waitForSelector('.msg-row.own:has-text("React to this e2e")', { state: 'visible', timeout: 8000 });
  const row = page.locator('.msg-row.own', { hasText: 'React to this e2e' }).last();
  const rowId = await row.getAttribute('data-msg-row');
  await row.locator('[data-msg-tools]').click();
  await page.waitForSelector('[data-sheet-react="🦋"]', { state: 'visible', timeout: 5000 });
  await page.click('[data-sheet-react="🦋"]');
  await page.waitForSelector(`.msg-row[data-msg-row="${rowId}"] [data-react-toggle="🦋"]`, { state: 'visible', timeout: 6000 });
  const chip = page.locator(`.msg-row[data-msg-row="${rowId}"] [data-react-toggle="🦋"]`);
  await until(async () => (await chip.getAttribute('class') || '').includes('mine'), 'reaction chip mine');
  const reaction = await until(() => page.evaluate((mid) => {
    const m = window.__papillonMock; const me = m.me();
    return m.tables().message_reactions.find((r) => r.message_id === mid && r.user_id === me && r.emoji === '🦋') || null;
  }, rowId), 'message_reactions row persisted');
  if (!reaction || reaction.emoji !== '🦋') throw new Error('message_reactions row missing: ' + JSON.stringify(reaction));
});

/* ================================================================== */
/* 16: reply + unsend                                                  */
/* ================================================================== */
test('reply to a message and then unsend the reply', async () => {
  await page.fill('[data-chat-input]', 'Original e2e message');
  await page.click('[data-send]');
  await page.waitForSelector('.msg-row.own:has-text("Original e2e message")', { state: 'visible', timeout: 8000 });
  const orig = page.locator('.msg-row.own', { hasText: 'Original e2e message' }).last();
  await orig.locator('[data-msg-tools]').click();
  await page.waitForSelector('[data-msg-act="reply"]', { state: 'visible', timeout: 5000 });
  await page.click('[data-msg-act="reply"]');
  await page.waitForSelector('[data-reply-preview]:not([hidden])', { state: 'visible', timeout: 5000 });
  await page.fill('[data-chat-input]', 'Reply to original e2e');
  await page.click('[data-send]');
  await page.waitForSelector('.msg-row.own:has-text("Reply to original e2e")', { state: 'visible', timeout: 8000 });
  const reply = page.locator('.msg-row.own', { hasText: 'Reply to original e2e' }).last();
  const quote = await reply.locator('.bubble-reply').innerText();
  if (!quote.includes('Original e2e message')) throw new Error('Reply quote missing original text: ' + quote);
  const replyId = await reply.getAttribute('data-msg-row');

  await reply.locator('[data-msg-tools]').click();
  await page.waitForSelector('[data-msg-act="unsend"]', { state: 'visible', timeout: 5000 });
  await page.click('[data-msg-act="unsend"]');
  await page.waitForSelector('[data-act="ok"]', { state: 'visible', timeout: 5000 });
  await page.click('[data-act="ok"]');
  await until(async () => {
    const text = await page.locator(`.msg-row[data-msg-row="${replyId}"] .bubble-text`).innerText().catch(() => '');
    return text.includes('You unsent a message');
  }, 'message shown as unsent');
  const deleted = await page.evaluate((mid) => {
    const m = window.__papillonMock.tables().messages.find((x) => x.id === mid);
    return m ? { deleted_at: m.deleted_at, body: m.body } : null;
  }, replyId);
  if (!deleted || !deleted.deleted_at || deleted.body !== '') throw new Error('Unsend not persisted: ' + JSON.stringify(deleted));
});

/* ================================================================== */
/* 17: seen receipts                                                   */
/* ================================================================== */
test('a sent message shows delivered and then seen once the friend reads it', async () => {
  const row = page.locator('.msg-row.own', { hasText: 'Original e2e message' }).last();
  const rowId = await row.getAttribute('data-msg-row');
  await page.waitForSelector(`.msg-row[data-msg-row="${rowId}"] [data-sent]`, { state: 'attached', timeout: 6000 });
  await page.evaluate(({ convId, friendId }) => {
    window.__papillonMock.markRead(convId, friendId, new Date(Date.now() + 60000));
  }, { convId: CONV_ID, friendId: FRIEND });
  await page.waitForSelector(`.msg-row[data-msg-row="${rowId}"] [data-seen]`, { state: 'attached', timeout: 8000 });
});

/* ================================================================== */
/* 18: settings — private account toggle                               */
/* ================================================================== */
test('settings private account toggle persists both ways', async () => {
  await go('#/settings', '[data-private-switch]');
  const sw = page.locator('[data-private-switch]');
  const initial = await sw.getAttribute('aria-checked');
  const next = initial === 'true' ? 'false' : 'true';
  await sw.click();
  await until(async () => (await sw.getAttribute('aria-checked')) === next, 'private switch toggled');
  const stored = await page.evaluate(({ meId, want }) => {
    const p = window.__papillonMock.tables().profiles.find((x) => x.id === meId);
    return !!p && String(!!p.is_private) === want;
  }, { meId: ME, want: next });
  if (!stored) throw new Error('is_private not saved as ' + next);
  await sw.click();
  await until(async () => (await sw.getAttribute('aria-checked')) === initial, 'private switch restored');
});

/* ================================================================== */
/* 19: settings — blocked list unblock                                 */
/* ================================================================== */
test('settings shows a blocked account and Unblock removes it', async () => {
  await page.waitForSelector(`[data-unblock="${BLOCKED}"]`, { state: 'visible', timeout: 8000 });
  const btn = page.locator(`[data-unblock="${BLOCKED}"]`);
  await btn.click();
  await page.waitForSelector(`[data-unblock="${BLOCKED}"]`, { state: 'detached', timeout: 8000 });
  await waitToast('Account unblocked');
  await until(() => page.evaluate((id) => {
    const m = window.__papillonMock; const me = m.me();
    return m.tables().blocks.filter((b) => b.blocker_id === me && b.blocked_id === id).length === 0;
  }, BLOCKED), 'block row removed');
});

/* ================================================================== */
/* 20: post detail                                                     */
/* ================================================================== */
test('open a post detail view from a profile grid', async () => {
  await go('#/u/ava.stone', `.grid-item[data-post-id="${POST_ID}"]`);
  await page.click(`.grid-item[data-post-id="${POST_ID}"]`);
  await page.waitForFunction((id) => location.hash === `#/post/${id}`, POST_ID, { timeout: 8000 });
  await page.waitForSelector(`[data-single-post] .post-card[data-post-id="${POST_ID}"]`, { state: 'visible', timeout: 10000 });
  const text = await page.locator('[data-single-post] .post-card').innerText();
  if (!text.includes(CAPTION)) throw new Error('Post detail is missing the caption');
});

/* ================================================================== */
/* 21: share to a chat                                                 */
/* ================================================================== */
test('share a post to a chat via the share sheet', async () => {
  await go('#/home', '[data-feed] .post-card');
  const card = page.locator('.post-card', { hasText: CAPTION }).first();
  await card.locator('[data-act="share"]').click();
  await page.waitForSelector('[data-share-conv]', { state: 'visible', timeout: 8000 });
  const rows = await page.locator('[data-share-conv]').count();
  if (rows < 2) throw new Error('Expected demo group and direct chat in share sheet, got ' + rows);
  const row = page.locator('[data-share-conv]', { hasText: 'Riley Friend' }).first();
  await row.click();
  await page.waitForSelector('[data-share-conv]', { state: 'detached', timeout: 8000 });
  await waitToast('Shared to Riley Friend');
  const shared = await page.evaluate(({ convId, postId }) => {
    const m = window.__papillonMock; const me = m.me();
    return m.tables().messages.find((x) => x.conversation_id === convId && x.shared_post_id === postId && x.sender_id === me && x.kind === 'post');
  }, { convId: CONV_ID, postId: POST_ID });
  if (!shared) throw new Error('Shared-post message row missing');

  // The shared card renders inside the chat and opens the post again.
  await go(`#/chat/${CONV_ID}`, '[data-chat-msgs]');
  await page.waitForSelector('[data-open-shared-post]', { state: 'visible', timeout: 8000 });
  const sharedText = await page.locator('[data-open-shared-post]').first().innerText();
  if (!sharedText.includes(CAPTION)) throw new Error('Shared card missing caption preview: ' + sharedText);
});

/* ================================================================== */
/* 22: edit profile                                                    */
/* ================================================================== */
test('edit profile name, username and bio from Settings', async () => {
  await go('#/settings', '[data-edit-profile]');
  await page.click('[data-edit-profile]');
  await page.waitForSelector('[data-edit-profile-form]', { state: 'visible', timeout: 5000 });
  await page.fill('#ep-name', 'Ava Updated');
  await page.fill('#ep-username', 'ava.updated');
  await page.fill('#ep-bio', 'Updated bio for testing');
  await page.click('[data-edit-profile-form] [data-save]');
  await page.waitForSelector('[data-edit-profile-form]', { state: 'detached', timeout: 10000 });
  await waitToast('Profile updated');
  const prof = await page.evaluate((id) => window.__papillonMock.tables().profiles.find((p) => p.id === id), ME);
  if (prof.display_name !== 'Ava Updated' || prof.username !== 'ava.updated' || prof.bio !== 'Updated bio for testing') {
    throw new Error('Profile changes not saved: ' + JSON.stringify({ n: prof.display_name, u: prof.username, b: prof.bio }));
  }
  await page.waitForFunction(() => document.querySelector('#view')?.textContent.includes('Ava Updated'), null, { timeout: 6000 });
  await go('#/u/ava.updated', '[data-edit-profile]');
});

/* ================================================================== */
/* 23: remove demo data (last, because it deletes the sample content)  */
/* ================================================================== */
test('remove demo data via the Home banner and keep my own content', async () => {
  await go('#/home', '[data-demo-banner]:not([hidden])');
  await page.click('[data-remove-demo]');
  await page.waitForSelector('[data-act="ok"]', { state: 'visible', timeout: 5000 });
  await page.click('[data-act="ok"]');
  await until(async () => (await page.locator('[data-demo-banner]').getAttribute('hidden')) !== null, 'demo banner hidden', 10000);
  await waitToast('Demo content removed');
  const after = await page.evaluate((id) => {
    const t = window.__papillonMock.tables();
    return {
      demoPosts: t.posts.filter((p) => p.is_demo).length,
      demoProfiles: t.profiles.filter((p) => p.is_demo).length,
      ownPost: !!t.posts.find((p) => p.id === id)
    };
  }, POST_ID);
  if (after.demoPosts !== 0 || after.demoProfiles !== 0) throw new Error('Demo rows still present: ' + JSON.stringify(after));
  if (!after.ownPost) throw new Error('Own post was removed with demo data');
  await page.waitForSelector(`.post-card:has-text("${CAPTION}")`, { state: 'visible', timeout: 10000 });
  await until(async () => (await page.locator('.post-card').count()) === 1, 'only own post left in feed');
});

/* ================================================================== */
/* 24: sign out                                                        */
/* ================================================================== */
test('sign out from settings returns to the auth screen', async () => {
  await go('#/settings', '[data-signout]');
  await page.click('[data-signout]');
  await page.waitForSelector('.auth-tab[data-mode="login"]', { state: 'visible', timeout: 10000 });
  await page.waitForFunction(() => window.__papillonMock.me() === null, null, { timeout: 8000 });
});

/* ================================================================== */
/* Run                                                                 */
/* ================================================================== */
try {
  browser = await chromium.launch({
    executablePath: BRAVE,
    headless: true,
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });
  ctx = await browser.newContext({ viewport: { width: 430, height: 900 } });
  try { await ctx.grantPermissions(['microphone'], { origin: `http://127.0.0.1:${PORT}` }); } catch { /* fake UI flag already grants it */ }
  page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const text = m.text();
      if (!/stories|\.gt is not a function/.test(text)) errors.push('console.error: ' + text);
    }
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.addInitScript({ path: path.join(ROOT, 'tests', 'mock-client.js') });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });

  // Stop wasting 30s per failure while debugging: 15s per action is plenty here.
  page.setDefaultTimeout(15000);

  for (const { name, fn } of queue) {
    try {
      await fn();
      passed++;
      console.log(`✓ ${name}`);
    } catch (e) {
      failed++;
      failures.push(`${name} — ${e.message}`);
      console.log(`✗ ${name} — ${e.message.split('\n')[0]}`);
      if (process.env.E2E_VERBOSE) console.log((e.stack || '').split('\n').slice(1, 5).join('\n'));
    }
  }
} finally {
  try { if (browser && browser.isConnected()) await browser.close(); } catch { /* ignore */ }
  try { server.kill(); } catch { /* ignore */ }
}

const realErrors = errors.filter((e) => !/stories/.test(e));
if (realErrors.length) {
  console.log('\nPage/console errors:');
  for (const e of realErrors) console.log('  - ' + e);
}
console.log(`\n${passed} passed, ${failed} failed out of ${passed + failed} tests`);
if (failures.length > 0) {
  console.log('\nFailures:');
  for (const f of failures) console.log('  - ' + f);
}
process.exit(failed > 0 || realErrors.length > 0 ? 1 : 0);
