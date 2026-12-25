import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const OUT = 'C:\\Users\\lucky\\AppData\\Local\\Temp\\opencode\\papillon-tools\\shots';
const PORT = Number(process.env.PORT) || 5201;
const server = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: 'ignore'
});
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch({ executablePath: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 } });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await page.addInitScript({ path: path.join(ROOT, 'tests', 'mock-client.js') });
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);
// mock client starts signed out: create an account through the real form
await page.click('.auth-tab[data-mode="signup"]');
await page.fill('#su-name', 'Ava Stone');
await page.fill('#su-username', 'ava.stone');
await page.fill('#au-email', 'ava@example.com');
await page.fill('#au-password', 'secret123');
await page.click('#auth-submit');
await page.waitForTimeout(2200);

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) { pass++; console.log('PASS ' + msg); } else { fail++; console.log('FAIL ' + msg); } };

ok(await page.locator('#shell').isVisible(), 'signed-in shell visible with mock client');
ok(await page.locator('html.nean-cursor-on').count() === 1, 'custom butterfly cursor enabled on desktop');

await page.mouse.move(600, 420);
await page.waitForTimeout(150);
ok(await page.locator('.nean-cursor.on').count() === 1, 'cursor butterfly is visible on pointer move');

// hover a clickable (sidebar link)
const link = await page.locator('.side-link[data-nav="explore"]').boundingBox();
await page.mouse.move(link.x + link.width / 2, link.y + link.height / 2);
await page.waitForTimeout(200);
ok(await page.locator('.nean-cursor.hot').count() === 1, 'cursor glows over clickables');

// click flower (empty corner, not a post)
await page.mouse.click(760, 50); // empty topbar space (sidebar footer now holds the flower/theme controls)
await page.waitForTimeout(180);
const flowerPixels = await page.evaluate(() => {
  const c = document.querySelector('.fx-clicks');
  if (!c) return -1;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return n;
});
ok(flowerPixels > 20, 'click blooms a pixel flower (pixels=' + flowerPixels + ')');
await page.screenshot({ path: path.join(OUT, 'nean-phase1-click.png') });

// companion after 5s idle
await page.waitForTimeout(5400);
ok(await page.locator('.nean-companion.on').count() === 1, 'companion butterfly arrives after 5s idle');
await page.mouse.move(650, 450);
await page.waitForTimeout(1600);
ok(await page.locator('.nean-companion.on').count() === 0, 'companion flutters away when cursor moves');

// transitions: home -> chats
await page.evaluate(() => { location.hash = '#/home'; });
await page.waitForTimeout(900);
await page.evaluate(() => { location.hash = '#/chats'; });
await page.waitForTimeout(120);
const cls1 = await page.evaluate(() => document.getElementById('view').className);
ok(/page-enter-right/.test(cls1), 'home → messages slides in from the right (' + cls1 + ')');
const sweepPixels = await page.evaluate(() => {
  const c = document.querySelector('.fx-page');
  if (!c) return -1;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return n;
});
ok(sweepPixels > 20, 'butterflies sweep across during transition (pixels=' + sweepPixels + ')');
await page.screenshot({ path: path.join(OUT, 'nean-phase1-sweep.png') });
await page.waitForTimeout(900);
await page.evaluate(() => { location.hash = '#/home'; });
await page.waitForTimeout(120);
const cls2 = await page.evaluate(() => document.getElementById('view').className);
ok(/page-enter-left/.test(cls2), 'messages → home slides in from the left (' + cls2 + ')');
await page.waitForTimeout(900);

// settings: appearance, theme picker, fx groups
await page.evaluate(() => { location.hash = '#/settings'; });
await page.waitForTimeout(900);
ok(await page.locator('.theme-picker [data-pref-palette]').count() === 3, 'three theme choices in Settings');
ok(await page.locator('[data-fx]').count() === 9, 'nine effect-group toggles in Settings');
await page.locator('[data-pref-palette="cocoa"]').click();
await page.waitForTimeout(300);
ok(await page.evaluate(() => document.documentElement.dataset.palette) === 'cocoa', 'theme picker applies Cocoa palette');
await page.locator('[data-pref-palette="moonlit"]').click();
await page.waitForTimeout(300);
ok(await page.evaluate(() => document.documentElement.dataset.palette) === 'moonlit', 'theme picker applies Moonlit palette');
await page.screenshot({ path: path.join(OUT, 'nean-phase1-settings.png'), fullPage: false });

// fx toggle persists
const transSw = page.locator('[data-fx="transitions"]');
await transSw.click();
await page.waitForTimeout(300);
const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('nean.settings') || '{}'));
ok(stored.fx && stored.fx.transitions === false, 'effect group toggle saved to localStorage');
ok(await page.evaluate(() => document.body.classList.contains('fx-off-transitions')), 'body gets fx-off-transitions class');
await page.locator('[data-fx="transitions"]').click();
await page.waitForTimeout(300);
ok(await page.evaluate(() => document.body.classList.contains('fx-off-transitions')) === false, 'effect group can be turned back on');

// loader butterfly
const loader = await page.evaluate(() => {
  const el = document.createElement('span');
  el.className = 'spinner';
  document.getElementById('view').appendChild(el);
  const cs = getComputedStyle(el);
  const r = { bg: cs.backgroundImage.slice(0, 30), anim: cs.animationName };
  el.remove();
  return r;
});
ok(/data:image\/svg/.test(loader.bg) && loader.anim === 'loader-flap', 'loading spinner is a flapping pixel butterfly (' + JSON.stringify(loader) + ')');

// ---- Phase 2: ambience + events ----
ok(await page.locator('.fx-sky.on').count() === 1, 'sky tint layer is active in-app');
const skyTop = await page.evaluate(() => getComputedStyle(document.querySelector('.fx-sky')).getPropertyValue('--sky-top').trim());
const skyRgb = (skyTop.match(/\d+/g) || []).map(Number);
ok(/^rgb/.test(skyTop) && skyRgb[0] > 120, 'sky tint matches the scene time (morning, not night): ' + skyTop);
ok(await page.locator('.fx-ambience.on').count() === 1, 'ambience canvas is active in-app');
await page.waitForTimeout(700);
const ambPixels = await page.evaluate(() => {
  const c = document.querySelector('.fx-ambience');
  if (!c) return -1;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return n;
});
ok(ambPixels > 200, 'clouds / hearts / fireflies are drawn (pixels=' + ambPixels + ')');
const clockInfo = await page.evaluate(() => {
  const els = [...document.querySelectorAll('[data-nean-clock]')].filter((e) => !e.hidden);
  return { count: els.length, text: els.map((e) => e.textContent.trim()).join(' | ') };
});
ok(clockInfo.count >= 1 && /\d{1,2}[:.]\d{2}/.test(clockInfo.text), 'pixel clock is visible with a time (' + clockInfo.text + ')');

// realtime toggle
await page.locator('[data-pref-realtime]').click();
await page.waitForTimeout(400);
const rt = await page.evaluate(() => {
  const el = [...document.querySelectorAll('[data-nean-clock]')].find((e) => !e.hidden);
  return { checked: document.querySelector('[data-pref-realtime]')?.getAttribute('aria-checked'), title: el?.title || '' };
});
ok(rt.checked === 'true' && /real time/i.test(rt.title), 'Follow real time toggle updates the clock (' + rt.title + ')');
await page.locator('[data-pref-realtime]').click();
await page.waitForTimeout(300);

// events: falling burst, morphing star (the tiny nean.exe windows were removed on request)
ok(await page.evaluate(() => window.__papillon.fx.event('fall')) === true, 'falling hearts/stars burst can start');
ok(await page.evaluate(() => window.__papillon.fx.event('morph')) === true, 'morphing star event can start');
await page.waitForTimeout(500);
ok(await page.evaluate(() => window.__papillon.fx.event('window')) === false, 'the tiny nean.exe window event no longer exists');
ok(await page.locator('.fx-win, .fx-windows').count() === 0, 'no pixel windows are created in the DOM');

// ambience group off hides sky, canvas and clock
await page.locator('[data-fx="ambience"]').click();
await page.waitForTimeout(400);
const ambOff = await page.evaluate(() => ({
  sky: document.querySelector('.fx-sky')?.classList.contains('on'),
  canvas: document.querySelector('.fx-ambience')?.classList.contains('on'),
  clock: [...document.querySelectorAll('[data-nean-clock]')].every((e) => e.hidden)
}));
ok(ambOff.sky === false && ambOff.canvas === false && ambOff.clock === true, 'ambience toggle hides sky, canvas and clock ' + JSON.stringify(ambOff));
await page.locator('[data-fx="ambience"]').click();
await page.waitForTimeout(400);
ok(await page.locator('.fx-sky.on').count() === 1, 'ambience can be turned back on');

// theme dark toggle still works with palette
await page.locator('[data-pref-theme]').click();
await page.waitForTimeout(300);
ok(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark mode toggle works alongside palette');
await page.screenshot({ path: path.join(OUT, 'nean-phase1-settings-dark.png') });
await page.locator('[data-pref-theme]').click();
await page.waitForTimeout(200);

// ---- Phase 3: ground characters ----
await page.evaluate(() => { location.hash = '#/home'; });
await page.waitForTimeout(1100);

const groundInfo = await page.evaluate(() => {
  const g = document.querySelector('.fx-ground');
  const shell = document.getElementById('shell');
  return g ? { on: g.classList.contains('on'), z: getComputedStyle(g).zIndex, shellZ: getComputedStyle(shell).zIndex, pointer: getComputedStyle(g).pointerEvents } : null;
});
ok(groundInfo && groundInfo.on && groundInfo.z === '0' && Number(groundInfo.shellZ) > 0 && groundInfo.pointer === 'none', 'ground layer is active behind the app shell ' + JSON.stringify(groundInfo));
await page.evaluate(() => window.__papillon.fx.clearCharacters());
await page.waitForTimeout(120);

ok(await page.evaluate(() => window.__papillon.fx.spawnCharacter('frog')) === 'frog', 'frog enters walking from the left edge');
ok(await page.evaluate(() => window.__papillon.fx.spawnCharacter('ghost')) === 'ghost', 'ghost appears and waves');
await page.waitForTimeout(750);
ok(await page.locator('.fx-char').count() === 2, 'two characters on screen');
ok(await page.evaluate(() => window.__papillon.fx.spawnCharacter('cat')) === null, 'a third character is not spawned (max 2)');
const frogInfo = await page.evaluate(() => {
  const el = document.querySelector('.fx-char-frog');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const c = el.querySelector('canvas');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
  return { bottom: Math.round(r.bottom), vh: window.innerHeight, pixels: n, pointer: getComputedStyle(el).pointerEvents, corner: r.left < 80 || r.right > window.innerWidth - 80 };
});
// Since the secret codes, cats / bunnies / frogs are tappable (pointer-events: auto)
// while the ground layer itself stays click-through and ghosts stay non-interactive.
ok(frogInfo && frogInfo.pixels > 100 && Math.abs(frogInfo.bottom - (frogInfo.vh - 4)) <= 6 && frogInfo.corner && frogInfo.pointer === 'auto', 'frog starts at the left edge on the bottom ground line, drawn in pixels and tappable for its secret code ' + JSON.stringify(frogInfo));
await page.screenshot({ path: path.join(OUT, 'nean-phase3-characters.png') });
await page.evaluate(() => window.__papillon.fx.clearCharacters());
await page.waitForTimeout(140);
ok(await page.locator('.fx-char').count() === 0, 'characters clear');

ok(await page.evaluate(() => window.__papillon.fx.spawnCharacter('cat')) === 'cat', 'cat walks in');
ok(await page.evaluate(() => window.__papillon.fx.spawnCharacter('bunny')) === 'bunny', 'bunny hops in');
await page.waitForTimeout(3000);
const moving = await page.evaluate(() => [...document.querySelectorAll('.fx-char')].map((el) => ({ kind: el.dataset.kind, state: el.dataset.state })));
ok(moving.length === 2 && moving.some((m) => m.kind === 'cat') && moving.some((m) => m.kind === 'bunny'), 'cat and bunny are on screen ' + JSON.stringify(moving));
await page.evaluate(() => window.__papillon.fx.idle());
await page.waitForTimeout(350);
ok(await page.locator('.fx-char.is-looking').count() === 2, 'after 30s idle both characters look around');
const xBeforeSleep = await page.evaluate(() => document.querySelector('.fx-char-cat').style.transform);
await page.waitForTimeout(2700);
ok(await page.locator('.fx-char.is-sleeping').count() === 2, 'characters fall asleep after looking around');
const zzzInfo = await page.evaluate(() => {
  const z = document.querySelector('.fx-char.is-sleeping .fx-char-zzz');
  if (!z) return null;
  const i = z.querySelector('i');
  return { zOpacity: getComputedStyle(z).opacity, anim: getComputedStyle(i).animationName };
});
ok(zzzInfo && zzzInfo.zOpacity === '1' && zzzInfo.anim === 'zzz-float', 'sleeping characters show floating Zzz ' + JSON.stringify(zzzInfo));
const xAfterSleep = await page.evaluate(() => document.querySelector('.fx-char-cat').style.transform);
ok(xBeforeSleep === xAfterSleep, 'sleeping cat stays put');
await page.screenshot({ path: path.join(OUT, 'nean-phase3-sleep.png') });
await page.mouse.move(240, 640);
await page.waitForTimeout(450);
ok(await page.locator('.fx-char.is-sleeping, .fx-char.is-looking').count() === 0, 'any input wakes sleeping characters');
const xWoke = await page.evaluate(() => document.querySelector('.fx-char-cat').style.transform);
await page.waitForTimeout(700);
const xMoved = await page.evaluate(() => document.querySelector('.fx-char-cat').style.transform);
ok(xWoke !== xMoved, 'woken cat walks again (' + xWoke + ' → ' + xMoved + ')');
await page.evaluate(() => window.__papillon.fx.clearCharacters());
await page.waitForTimeout(140);

// ---- Phase 3: avatar butterflies ----
ok(await page.locator('.side-me .fx-avatar-bfly').count() === 1, 'resident butterfly sits on your sidebar profile picture');
ok(await page.locator('.fx-avatar-bfly.is-active').count() === 0, 'resident butterfly is calm on Home');
const sideAvatar = await page.locator('.side-me .side-me-avatar').boundingBox();
await page.mouse.move(sideAvatar.x + sideAvatar.width / 2, sideAvatar.y + sideAvatar.height / 2);
await page.waitForTimeout(250);
ok(await page.locator('.side-me .fx-avatar-bfly.is-hover').count() === 1, 'hovering your profile picture makes the butterfly glow brighter');
await page.mouse.move(700, 420);
await page.waitForTimeout(220);
ok(await page.locator('.fx-avatar-bfly.is-hover').count() === 0, 'hover glow fades when pointer leaves');

await page.evaluate(() => { location.hash = '#/profile'; });
await page.waitForTimeout(1500);
const profileBfly = await page.evaluate(() => {
  const ring = document.querySelector('[data-own-avatar]');
  const b = ring?.querySelector('.fx-avatar-bfly');
  const sb = document.querySelector('.side-me .fx-avatar-bfly');
  return {
    ring: Boolean(ring), bfly: Boolean(b),
    activeRing: Boolean(b?.classList.contains('is-active')),
    activeSide: Boolean(sb?.classList.contains('is-active')),
    hostActive: Boolean(ring?.classList.contains('fx-host-active'))
  };
});
ok(profileBfly.ring && profileBfly.bfly && profileBfly.activeRing && profileBfly.activeSide && profileBfly.hostActive, 'profile picture gets a glowing resident butterfly when Profile is selected ' + JSON.stringify(profileBfly));
const ringBox = await page.locator('[data-own-avatar]').boundingBox();
await page.mouse.move(ringBox.x + ringBox.width / 2, ringBox.y + ringBox.height / 2);
await page.waitForTimeout(280);
ok(await page.locator('[data-own-avatar] .fx-avatar-bfly.is-hover').count() === 1, 'resident butterfly glows brighter when hovering the profile picture');
await page.screenshot({ path: path.join(OUT, 'nean-phase3-profile.png') });
await page.mouse.move(1000, 520);
await page.waitForTimeout(220);

await page.evaluate(() => { location.hash = '#/home'; });
await page.waitForTimeout(1300);
await page.mouse.move(6, 6);
await page.waitForTimeout(160);
const visitorStarted = await page.evaluate(() => window.__papillon.fx.visitor());
ok(visitorStarted === true, 'a visitor butterfly can be sent to an avatar or post');
await page.waitForTimeout(1700);
const vInfo = await page.evaluate(() => {
  const el = document.querySelector('.fx-visitor');
  const info = window.__papillon.fx.visitorInfo();
  const c = el?.querySelector('canvas');
  let pixels = 0;
  if (c) {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) pixels++;
  }
  return {
    info, pixels,
    pe: el ? getComputedStyle(el).pointerEvents : null,
    layerPe: getComputedStyle(document.querySelector('.fx-visitors')).pointerEvents,
    count: document.querySelectorAll('.fx-visitor').length
  };
});
ok(vInfo.count === 1 && vInfo.info?.phase === 'sit' && vInfo.pixels > 40 && vInfo.pe === 'none' && vInfo.layerPe === 'none', 'visitor lands on an avatar/post without blocking clicks ' + JSON.stringify(vInfo));
await page.screenshot({ path: path.join(OUT, 'nean-phase3-visitor.png') });
const vBox = await page.locator('.fx-visitor').boundingBox();
await page.mouse.move(vBox.x + vBox.width / 2, vBox.y + vBox.height / 2);
await page.waitForTimeout(300);
const away = await page.evaluate(() => window.__papillon.fx.visitorInfo());
ok(away && away.phase === 'away', 'visitor flies away when the pointer comes near ' + JSON.stringify(away));
await page.waitForTimeout(1400);
ok(await page.locator('.fx-visitor').count() === 0, 'visitor leaves the screen');

// ---- Phase 3: effect group toggles ----
await page.evaluate(() => { location.hash = '#/settings'; });
await page.waitForTimeout(1000);
await page.locator('[data-fx="characters"]').click();
await page.waitForTimeout(450);
const charOff = await page.evaluate(() => ({
  ground: document.querySelector('.fx-ground')?.classList.contains('on'),
  chars: document.querySelectorAll('.fx-char').length,
  cls: document.body.classList.contains('fx-off-characters')
}));
ok(charOff.ground === false && charOff.chars === 0 && charOff.cls, 'Characters toggle hides the ground layer ' + JSON.stringify(charOff));
await page.locator('[data-fx="characters"]').click();
await page.waitForTimeout(400);
ok(await page.locator('.fx-ground.on').count() === 1, 'Characters toggle turns the ground layer back on');
await page.locator('[data-fx="avatars"]').click();
await page.waitForTimeout(450);
const avOff = await page.evaluate(() => ({
  bfly: document.querySelectorAll('.fx-avatar-bfly').length,
  layer: document.querySelector('.fx-visitors')?.classList.contains('on'),
  cls: document.body.classList.contains('fx-off-avatars')
}));
ok(avOff.bfly === 0 && avOff.layer === false && avOff.cls, 'Avatar butterfly toggle removes resident butterflies and visitors ' + JSON.stringify(avOff));
await page.locator('[data-fx="avatars"]').click();
await page.waitForTimeout(650);
ok(await page.locator('.side-me .fx-avatar-bfly').count() === 1, 'Avatar butterfly toggle brings the resident butterfly back');

// ================= Phase 4: interface details + celebrations/stickers =================
const ids = await page.evaluate(() => {
  const M = window.__papillonMock;
  const meId = M.me();
  const profiles = M.tables().profiles || [];
  let buddy = profiles.find((p) => p.username === 'buddy.bee');
  if (!buddy) buddy = M.insertRow('profiles', { username: 'buddy.bee', display_name: 'Buddy Bee', bio: 'Pixel pal' });
  return { meId, buddyId: buddy.id };
});
const scaleOf = (t) => { if (t == null) return 1; const n = Number(t); if (Number.isFinite(n)) return n; const m = /matrix\(([^,]+)/.exec(String(t)); if (m) return Number(m[1]); const s = /scale\(([^,)]+)/.exec(String(t)); return s ? Number(s[1]) : 1; };

await page.evaluate(() => { location.hash = '#/home'; });
await page.waitForTimeout(1100);
await page.mouse.move(760, 430);
await page.waitForTimeout(200);

// ---- post star falling behind a post card ----
ok(await page.evaluate(() => window.__papillon.fx.celebrate.spawnPostStar()) === true, 'a star can fall along a post card');
await page.waitForTimeout(140);
const starInfo = await page.evaluate(() => {
  const el = document.querySelector('.fx-post-star');
  const layer = document.querySelector('.fx-stars');
  const card = document.querySelector('.post-card');
  if (!el || !card || !layer) return { el: !!el, card: !!card, layer: !!layer };
  const r = el.getBoundingClientRect();
  const c = card.getBoundingClientRect();
  return {
    side: el.dataset.side, sl: Math.round(r.left), st: Math.round(r.top), cl: Math.round(c.left), cr: Math.round(c.right), ct: Math.round(c.top),
    anim: getComputedStyle(el).animationName, pe: getComputedStyle(el).pointerEvents,
    layerZ: getComputedStyle(layer).zIndex, layerPe: getComputedStyle(layer).pointerEvents, on: layer.classList.contains('on')
  };
});
const starAtEdge = starInfo.side === 'left' ? Math.abs(starInfo.sl - (starInfo.cl - 7)) <= 12 : Math.abs(starInfo.sl - (starInfo.cr - 7)) <= 12;
ok(starInfo.el !== false && starAtEdge && starInfo.anim === 'post-star-fall' && starInfo.pe === 'none' && starInfo.layerZ === '0' && starInfo.layerPe === 'none' && starInfo.on, 'post star falls along the card outer edge behind the card without blocking clicks ' + JSON.stringify(starInfo));

// ---- peelable stickers in the gutters ----
const st0 = await page.evaluate(() => {
  const view = document.getElementById('view').getBoundingClientRect();
  const els = [...document.querySelectorAll('.fx-sticker')];
  return {
    snap: window.__papillon.fx.celebrate.stickerSnapshot(),
    count: els.length,
    items: els.map((e) => { const r = e.getBoundingClientRect(); return { slot: e.dataset.slot, kind: e.dataset.sticker, l: Math.round(r.left), r: Math.round(r.right), pe: getComputedStyle(e).pointerEvents, inside: r.left >= view.left - 1 && r.right <= view.right + 1 }; }),
    viewL: Math.round(view.left), viewR: Math.round(view.right)
  };
});
const stickerGutters = st0.items.length === 3 && st0.items.every((it) => it.pe === 'auto' && !it.inside);
ok(st0.snap.on && st0.snap.total === 3 && st0.snap.present === 3 && stickerGutters, 'three pixel stickers sit in the page gutters, clickable and outside content ' + JSON.stringify({ snap: st0.snap, items: st0.items }));
await page.screenshot({ path: path.join(OUT, 'nean-phase4-home.png') });
await page.locator('.fx-sticker[data-slot="l1"]').click();
await page.waitForTimeout(110);
const peel1 = await page.evaluate(() => {
  const el = document.querySelector('.fx-sticker.is-peeling');
  return { cls: el?.className || null, anim: el ? getComputedStyle(el).animationName : null, snap: window.__papillon.fx.celebrate.stickerSnapshot() };
});
ok(peel1.cls && peel1.anim === 'sticker-peel' && peel1.snap.present === 2 && peel1.snap.peeling === 1, 'clicking a sticker peels it off ' + JSON.stringify(peel1));
const stickerBack = await page.evaluate(() => {
  const n = window.__papillon.fx.celebrate.returnStickersNow();
  const el = document.querySelector('.fx-sticker.is-returning');
  return { n, anim: el ? getComputedStyle(el).animationName : null, snap: window.__papillon.fx.celebrate.stickerSnapshot(), count: document.querySelectorAll('.fx-sticker').length };
});
ok(stickerBack.n === 1 && stickerBack.count === 3 && stickerBack.snap.present === 3 && stickerBack.anim === 'sticker-return', 'peeled sticker curls back later ' + JSON.stringify(stickerBack));
await page.waitForTimeout(750);
await page.waitForTimeout(3200); // let the falling star finish

// ---- interactive mushrooms ----
await page.mouse.move(760, 430);
const mush0 = await page.evaluate(() => window.__papillon.fx.celebrate.mushroomSnapshot());
ok(mush0.on && mush0.count === 2 && mush0.hops === 0, 'two pixel mushrooms sit in the corner ' + JSON.stringify(mush0));
await page.locator('.fx-mushroom.m1').hover();
await page.waitForTimeout(320);
const mushGlow = await page.evaluate(() => { const b = document.querySelector('.fx-mushroom.m1'); const c = getComputedStyle(b); return { filter: c.filter, pe: c.pointerEvents }; });
ok(/drop-shadow/.test(mushGlow.filter) && mushGlow.filter !== 'none' && mushGlow.pe === 'auto', 'mushroom glows on hover ' + JSON.stringify(mushGlow));
await page.locator('.fx-mushroom.m1').click();
await page.waitForTimeout(100);
const mushHop = await page.evaluate(() => {
  const b = document.querySelector('.fx-mushroom.m1');
  const sp = b?.querySelector('.fx-sparks.is-on i');
  return { snap: window.__papillon.fx.celebrate.mushroomSnapshot(), anim: b ? getComputedStyle(b).animationName : null, sparkAnim: sp ? getComputedStyle(sp).animationName : null, clicks: b?.disabled };
});
ok(mushHop.snap.hops === 1 && mushHop.snap.hopping && mushHop.snap.sparks && mushHop.anim === 'mushroom-hop' && mushHop.sparkAnim === 'spark-out', 'clicking a mushroom makes it hop with a sparkle ' + JSON.stringify(mushHop));
await page.waitForTimeout(750);

// ---- sidebar flower ----
await page.mouse.move(760, 430);
await page.waitForTimeout(450);
const flBase = await page.evaluate(() => {
  const f = document.querySelector('.fx-flower');
  const p = f?.querySelector('.fx-flower-petals');
  return { present: !!f, bloom: f?.dataset.bloom, petals: p ? getComputedStyle(p).transform : null, sidebarW: Math.round(document.getElementById('sidebar').getBoundingClientRect().width), beforeMe: !!(f && f.nextElementSibling?.classList.contains('side-me')) };
});
ok(flBase.present && flBase.beforeMe && flBase.bloom === '0', 'sidebar flower sits above your profile chip ' + JSON.stringify(flBase));
const sbBox = await page.locator('#sidebar').boundingBox();
await page.mouse.move(sbBox.x + 30, 300);
await page.waitForTimeout(550);
const flHover = await page.evaluate(() => {
  const f = document.querySelector('.fx-flower');
  const p = f?.querySelector('.fx-flower-petals');
  return { petals: p ? getComputedStyle(p).transform : null, sidebarW: Math.round(document.getElementById('sidebar').getBoundingClientRect().width) };
});
ok(flHover.sidebarW > flBase.sidebarW + 50 && scaleOf(flHover.petals) > scaleOf(flBase.petals) + 0.1, 'sidebar flower petals bloom when the rail expands (' + scaleOf(flBase.petals) + ' → ' + scaleOf(flHover.petals) + ')');
await page.locator('.fx-flower').click();
await page.waitForTimeout(110);
const flClick = await page.evaluate(() => {
  const b = document.querySelector('.fx-flower-bfly');
  return { snap: window.__papillon.fx.celebrate.flowerSnapshot(), anim: b ? getComputedStyle(b).animationName : null };
});
ok(flClick.snap.bloom === 1 && flClick.snap.butterflies === 1 && flClick.snap.popping && flClick.anim === 'flower-bfly', 'clicking the flower cycles its bloom and releases a butterfly ' + JSON.stringify(flClick));
await page.screenshot({ path: path.join(OUT, 'nean-phase4-flower.png') });
const flCycle = await page.evaluate(() => {
  const fx = window.__papillon.fx.celebrate;
  fx.clickFlower(); const b2 = fx.flowerSnapshot().bloom;
  fx.clickFlower(); const b0 = fx.flowerSnapshot().bloom;
  return { b2, b0 };
});
ok(flCycle.b2 === 2 && flCycle.b0 === 0, 'flower bloom cycles back around ' + JSON.stringify(flCycle));
await page.mouse.move(760, 430);

// ---- Save bookmark flip ----
const saveBtn = page.locator('.post-card .act-save').first();
await saveBtn.click();
await page.waitForTimeout(90);
const flipInfo = await page.evaluate(() => {
  const b = document.querySelector('.post-card .act-save.fx-flip');
  return { on: !!b, anim: b ? getComputedStyle(b).animationName : null };
});
ok(flipInfo.on && flipInfo.anim === 'bookmark-flip', 'Save bookmark flips when toggled ' + JSON.stringify(flipInfo));
await page.waitForTimeout(750);

// ---- Follow button bounce + profile completion confetti ----
await page.evaluate(() => { location.hash = '#/u/buddy.bee'; });
await page.waitForTimeout(1200);
const followBtn = page.locator('.btn-follow').first();
await followBtn.click();
await page.waitForTimeout(90);
const bounceInfo = await page.evaluate(() => {
  const b = document.querySelector('.btn-follow.fx-bounce');
  return { on: !!b, anim: b ? getComputedStyle(b).animationName : null, text: document.querySelector('.btn-follow')?.textContent.trim() };
});
ok(bounceInfo.on && bounceInfo.anim === 'follow-bounce', 'Follow button bounces ' + JSON.stringify(bounceInfo));
await page.waitForTimeout(750);

await page.evaluate(() => {
  const M = window.__papillonMock;
  const meId = M.me();
  M.updateRowById('profiles', meId, { avatar_url: 'https://example.com/ava.png', display_name: 'Ava Stone', bio: 'Butterflies and pixels.' });
  M.insertRow('posts', { author_id: meId, caption: 'My first Nean post', location: '' });
});
await page.evaluate(async () => {
  const { state } = await import('/js/state.js');
  Object.assign(state.me, { avatar_url: 'https://example.com/ava.png', display_name: 'Ava Stone', bio: 'Butterflies and pixels.' });
});
await page.evaluate(() => { location.hash = '#/profile'; });
await page.waitForTimeout(1300);
const confetti = await page.evaluate(() => {
  const t = document.querySelector('.toast');
  const tr = t?.getBoundingClientRect();
  return {
    bits: document.querySelectorAll('.fx-confetti-bit').length,
    toast: [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' | '),
    toastTop: tr ? Math.round(tr.top) : null,
    toastVisible: t ? getComputedStyle(t).opacity === '1' && tr.top >= 0 && tr.top < 90 : false,
    stateFlag: window.__papillon.state.me.settings?.profileCelebrated,
    dbFlag: window.__papillonMock.tables().profiles.find((p) => p.id === window.__papillonMock.me())?.settings?.profileCelebrated
  };
});
ok(confetti.bits >= 20 && /profile is complete/i.test(confetti.toast) && confetti.toastVisible && confetti.stateFlag === true && confetti.dbFlag === true, 'completing your profile fires pixel confetti, shows the toast and saves the one-time flag ' + JSON.stringify(confetti));
await page.screenshot({ path: path.join(OUT, 'nean-phase4-profile.png') });
await page.waitForTimeout(3900);
ok(await page.evaluate(() => window.__papillon.fx.celebrate.maybeCelebrateProfile(window.__papillon.state.me, 1)) === false, 'profile-complete celebration does not fire a second time');
await page.evaluate(() => { location.hash = '#/home'; });
await page.waitForTimeout(800);
await page.evaluate(() => { location.hash = '#/profile'; });
await page.waitForTimeout(1100);
ok(await page.locator('.fx-confetti-bit').count() === 0, 'no confetti on later profile visits');

// ---- Explore search expands ----
await page.evaluate(() => { location.hash = '#/explore'; });
await page.waitForTimeout(1100);
await page.locator('[data-explore-search]').click();
await page.waitForTimeout(420);
const exSearch = await page.evaluate(() => {
  const box = document.querySelector('.explore-search');
  const c = getComputedStyle(box);
  return { cls: box.className, scale: c.scale, shadow: c.boxShadow, focused: document.activeElement?.hasAttribute('data-explore-search') };
});
ok(exSearch.focused && /is-expanded/.test(exSearch.cls) && scaleOf(exSearch.scale) > 1.02 && scaleOf(exSearch.scale) < 1.06 && exSearch.shadow !== 'none', 'Explore search bar expands on click ' + JSON.stringify(exSearch));
await page.evaluate(() => document.querySelector('[data-explore-search]').blur());
await page.waitForTimeout(360);
ok(await page.evaluate(() => !document.querySelector('.explore-search').classList.contains('is-expanded')), 'Explore search bar relaxes on blur');

// ---- New chat sheet springs open + people search expands ----
await page.evaluate(() => { location.hash = '#/chats'; });
await page.waitForTimeout(1100);
await page.locator('[data-new-chat]').first().click();
await page.waitForTimeout(140);
const sheetInfo = await page.evaluate(() => {
  const s = document.querySelector('.overlay.open .sheet');
  return { sheet: !!s, anim: s ? getComputedStyle(s).animationName : null };
});
ok(sheetInfo.sheet && sheetInfo.anim === 'sheet-spring', 'New chat sheet springs open ' + JSON.stringify(sheetInfo));
await page.locator('[data-people-search]').click();
await page.waitForTimeout(380);
const ncSearch = await page.evaluate(() => {
  const box = document.querySelector('.new-chat-search');
  const c = getComputedStyle(box);
  return { cls: box.className, scale: c.scale };
});
ok(/is-expanded/.test(ncSearch.cls) && scaleOf(ncSearch.scale) > 1.02 && scaleOf(ncSearch.scale) < 1.06, 'New chat people search expands on click ' + JSON.stringify(ncSearch));
await page.keyboard.press('Escape');
await page.waitForTimeout(350);
ok(await page.locator('.overlay.open .sheet').count() === 0, 'New chat sheet closes with Escape');

// ---- notification envelope over the bell + Activity row envelope ----
const notifRow = await page.evaluate(({ buddyId }) => {
  const M = window.__papillonMock;
  return M.insertRow('notifications', { user_id: M.me(), actor_id: buddyId, type: 'like', body: 'Buddy Bee liked your post' });
}, { buddyId: ids.buddyId });
await page.waitForTimeout(260);
const envInfo = await page.evaluate(() => {
  const env = document.querySelector('.fx-envelope');
  const layer = document.querySelector('.fx-envelope-layer');
  return {
    env: !!env, open: env?.classList.contains('is-open'),
    flapAnim: env ? getComputedStyle(env.querySelector('.fx-env-flap')).animationName : null,
    bellRing: !!document.querySelector('.fx-bell-ring'),
    layerPe: layer ? getComputedStyle(layer).pointerEvents : null,
    layerZ: layer ? getComputedStyle(layer).zIndex : null
  };
});
ok(envInfo.env && envInfo.open && envInfo.flapAnim === 'env-flap-open' && envInfo.bellRing && envInfo.layerPe === 'none', 'envelope opens over the bell when a notification arrives ' + JSON.stringify(envInfo));
await page.evaluate(() => { location.hash = '#/notifications'; });
await page.waitForTimeout(1100);
const notifInfo = await page.evaluate(() => {
  const row = document.querySelector('.notif-item.unread');
  const env = row?.querySelector('.notif-env');
  return {
    row: !!row, unread: row?.classList.contains('unread'), env: !!env,
    flapAnim: env ? getComputedStyle(env.querySelector('.ne-flap')).animationName : null,
    text: row?.textContent.replace(/\s+/g, ' ').trim().slice(0, 80)
  };
});
ok(notifInfo.row && notifInfo.unread && notifInfo.env && notifInfo.flapAnim === 'env-flap-open', 'unread Activity rows show an envelope with a lifting flap ' + JSON.stringify(notifInfo));
await page.screenshot({ path: path.join(OUT, 'nean-phase4-notifications.png') });

// ---- chat: typing butterflies, bubble slide-up ----
const chatInfo = await page.evaluate(({ buddyId }) => {
  const M = window.__papillonMock;
  const meId = M.me();
  const conv = M.insertRow('conversations', { kind: 'direct', created_by: meId });
  M.insertRow('conversation_members', { conversation_id: conv.id, user_id: meId, role: 'member' });
  M.insertRow('conversation_members', { conversation_id: conv.id, user_id: buddyId, role: 'member' });
  const msg = M.insertRow('messages', { conversation_id: conv.id, sender_id: buddyId, kind: 'text', body: 'Hey there' });
  return { convId: conv.id, msgId: msg.id };
}, { buddyId: ids.buddyId });
await page.evaluate((cid) => { location.hash = '#/chat/' + cid; }, chatInfo.convId);
await page.waitForTimeout(1300);
const initialRows = await page.evaluate(() => ({ newRows: document.querySelectorAll('.msg-row.fx-msg-new').length, rows: document.querySelectorAll('.msg-row').length }));
ok(initialRows.rows >= 1 && initialRows.newRows === 0, 'chat history loads without replaying old bubble animations ' + JSON.stringify(initialRows));
await page.evaluate(({ convId, buddyId }) => { window.__papillonMock.injectTyping(convId, buddyId, 'Buddy Bee'); }, { convId: chatInfo.convId, buddyId: ids.buddyId });
await page.waitForTimeout(260);
const typingInfo = await page.evaluate(() => {
  const wrap = document.querySelector('.chat-typing-bflies');
  const icons = wrap ? [...wrap.querySelectorAll('.ic')] : [];
  return {
    icons: icons.length, sub: document.querySelector('[data-chat-sub]')?.textContent.replace(/\s+/g, ' ').trim(),
    anim: icons[0] ? getComputedStyle(icons[0]).animationName : null,
    delay2: icons[1] ? getComputedStyle(icons[1]).animationDelay : null
  };
});
ok(typingInfo.icons === 3 && /Buddy Bee is typing/i.test(typingInfo.sub) && typingInfo.anim === 'typing-butterfly', 'three tiny butterflies flap while someone is typing, next to the header text ' + JSON.stringify(typingInfo));
await page.screenshot({ path: path.join(OUT, 'nean-phase4-chat-typing.png') });
await page.fill('[data-chat-input]', 'Hello Buddy');
await page.waitForTimeout(80);
await page.locator('[data-send]').click();
await page.waitForTimeout(120);
const sentInfo = await page.evaluate(() => {
  const row = [...document.querySelectorAll('.msg-row')].find((r) => r.textContent.includes('Hello Buddy'));
  const bubble = row?.querySelector('.bubble');
  return { row: !!row, newCls: row?.classList.contains('fx-msg-new'), anim: bubble ? getComputedStyle(bubble).animationName : null, rows: document.querySelectorAll('.msg-row').length };
});
ok(sentInfo.row && sentInfo.newCls && sentInfo.anim === 'bubble-slide-up' && sentInfo.rows >= 2, 'new chat bubbles slide up when sent ' + JSON.stringify(sentInfo));

// ---- story viewer circular progress ring ----
await page.evaluate(async () => {
  const m = await import('/js/stories.js');
  const { state } = await import('/js/state.js');
  const me = state.me;
  m.openStoryViewer([{ id: 'test-story-ring', author_id: me.id, kind: 'image', media_path: 'missing.png', caption: 'Ring test', created_at: new Date().toISOString(), author: me }], 0, { author: me });
});
await page.waitForTimeout(450);
const ring1 = await page.evaluate(() => {
  const ring = document.querySelector('.story-author-ring');
  const fill = ring?.querySelector('.srp-fill');
  return { ring: !!ring, avatar: !!ring?.querySelector('.avatar'), track: !!ring?.querySelector('.srp-track'), dasharray: fill ? fill.style.strokeDasharray : null, offset: fill ? parseFloat(getComputedStyle(fill).strokeDashoffset) : null, display: fill ? getComputedStyle(fill).display : null, anim: fill ? getComputedStyle(fill).transitionProperty : null };
});
await page.waitForTimeout(900);
const ring2 = await page.evaluate(() => {
  const fill = document.querySelector('.srp-fill');
  return { offset: fill ? parseFloat(getComputedStyle(fill).strokeDashoffset) : null };
});
ok(ring1.ring && ring1.avatar && ring1.track && ring1.offset > 0 && ring1.offset < 100 && ring2.offset < ring1.offset - 4 && /stroke-dashoffset/.test(ring1.anim || ''), 'story viewer draws a circular progress ring around the author avatar ' + JSON.stringify({ ring1, ring2 }));
await page.screenshot({ path: path.join(OUT, 'nean-phase4-story-ring.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(400);
ok(await page.locator('.story-viewer').count() === 0, 'story viewer closes with Escape');

// ---- settings icon rotation rule + group toggles ----
await page.evaluate(() => { location.hash = '#/settings'; });
await page.waitForTimeout(1000);
const iconRow = page.locator('.settings-row').filter({ has: page.locator('.settings-ic') }).first();
await iconRow.hover();
await page.waitForTimeout(300);
const iconRot = await page.evaluate(() => {
  const ic = document.querySelector('.settings-row:hover .settings-ic');
  if (!ic) return null;
  const t = getComputedStyle(ic).transform;
  const nums = (t.match(/-?[\d.]+/g) || []).map(Number);
  return { t, rotates: nums.length >= 2 && Math.abs(nums[1]) > 0.02 };
});
ok(iconRot && iconRot.rotates, 'settings icons rotate slightly on row hover ' + JSON.stringify(iconRot));

await page.locator('[data-fx="micro"]').click();
await page.waitForTimeout(420);
const microOff = await page.evaluate(() => ({ cls: document.body.classList.contains('fx-off-micro'), stored: JSON.parse(localStorage.getItem('nean.settings') || '{}').fx?.micro }));
ok(microOff.cls && microOff.stored === false && await page.locator('.fx-envelope-layer').count() === 0, 'Interface details toggle switches micro effects off ' + JSON.stringify(microOff));
await page.evaluate(() => { location.hash = '#/explore'; });
await page.waitForTimeout(1000);
await page.locator('[data-explore-search]').click();
await page.waitForTimeout(360);
const microOffSearch = await page.evaluate(() => { const b = document.querySelector('.explore-search'); return { cls: b.className, scale: getComputedStyle(b).scale }; });
ok(!/is-expanded/.test(microOffSearch.cls) && scaleOf(microOffSearch.scale) === 1, 'micro toggle disables search expansion ' + JSON.stringify(microOffSearch));
await page.evaluate(() => { location.hash = '#/settings'; });
await page.waitForTimeout(1000);
await page.locator('[data-fx="micro"]').click();
await page.waitForTimeout(420);
ok(await page.evaluate(() => !document.body.classList.contains('fx-off-micro')), 'Interface details toggle turns micro effects back on');

await page.locator('[data-fx="celebrate"]').click();
await page.waitForTimeout(480);
const celOff = await page.evaluate(() => {
  const fx = window.__papillon.fx.celebrate;
  return {
    cls: document.body.classList.contains('fx-off-celebrate'),
    snap: fx.celebrateSnapshot(),
    flower: document.querySelectorAll('.fx-flower').length,
    layersOn: document.querySelectorAll('.fx-stickers.on, .fx-mushrooms.on, .fx-stars.on').length,
    hooks: [fx.peelSticker(), fx.hopMushroom(0), fx.clickFlower(), fx.spawnPostStar(), fx.celebrateConfetti()]
  };
});
ok(celOff.cls && celOff.snap.on === false && celOff.snap.live === true && celOff.flower === 0 && celOff.layersOn === 0 && celOff.hooks.every((v) => v === false), 'Celebrations & stickers toggle hides stickers, mushrooms, flower and confetti ' + JSON.stringify(celOff));
await page.locator('[data-fx="celebrate"]').click();
await page.waitForTimeout(520);
const celOn = await page.evaluate(() => {
  const fx = window.__papillon.fx.celebrate;
  return { on: fx.celebrateSnapshot().on, snap: fx.stickerSnapshot(), flower: document.querySelectorAll('.fx-flower').length, layersOn: document.querySelectorAll('.fx-stickers.on, .fx-mushrooms.on, .fx-stars.on').length, stickers: document.querySelectorAll('.fx-sticker').length };
});
ok(celOn.on && celOn.snap.on && celOn.snap.present === 3 && celOn.flower === 1 && celOn.layersOn === 3 && celOn.stickers === 3, 'Celebrations & stickers toggle brings them back ' + JSON.stringify(celOn));

// ---- calm mode (master animation switch) ----
await page.locator('[data-pref-anim]').click();
await page.waitForTimeout(460);
const calm = await page.evaluate(() => {
  const fx = window.__papillon.fx.celebrate;
  const conf = document.createElement('i');
  return { noAnim: document.body.classList.contains('no-anim'), on: fx.celebrateSnapshot().on, flower: document.querySelectorAll('.fx-flower').length, confetti: fx.celebrateConfetti(), flowerShot: fx.clickFlower() };
});
ok(calm.noAnim && calm.on === false && calm.flower === 0 && calm.confetti === false && calm.flowerShot === false, 'calm mode turns all Phase 4 effects off ' + JSON.stringify(calm));
await page.locator('[data-pref-anim]').click();
await page.waitForTimeout(460);
const calmOff = await page.evaluate(() => ({ noAnim: document.body.classList.contains('no-anim'), on: window.__papillon.fx.celebrate.celebrateSnapshot().on, flower: document.querySelectorAll('.fx-flower').length }));
ok(!calmOff.noAnim && calmOff.on === true && calmOff.flower === 1, 'turning calm mode off restores Phase 4 effects ' + JSON.stringify(calmOff));

// ---- Phase 3: phone defaults ----
const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const pp = await pctx.newPage();
const perrs = [];
pp.on('pageerror', (e) => perrs.push('pageerror: ' + e.message));
pp.on('console', (m) => { if (m.type() === 'error') perrs.push('console: ' + m.text()); });
await pp.addInitScript({ path: path.join(ROOT, 'tests', 'mock-client.js') });
await pp.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'domcontentloaded' });
await pp.waitForTimeout(900);
await pp.click('.auth-tab[data-mode="signup"]');
await pp.fill('#su-name', 'Ava Stone');
await pp.fill('#su-username', 'ava.stone');
await pp.fill('#au-email', 'ava@example.com');
await pp.fill('#au-password', 'secret123');
await pp.click('#auth-submit');
await pp.waitForTimeout(2200);
const phone = await pp.evaluate(async () => {
  const m = await import('/js/prefs.js');
  const prefs = m.getPrefs();
  return {
    fx: prefs.fx,
    ground: document.querySelector('.fx-ground')?.classList.contains('on'),
    chars: document.querySelectorAll('.fx-char').length,
    resident: document.querySelectorAll('.side-me .fx-avatar-bfly').length,
    cursor: document.documentElement.classList.contains('nean-cursor-on'),
    tabbar: getComputedStyle(document.querySelector('.tabbar')).display
  };
});
ok(phone.fx.characters === false && phone.fx.events === false && phone.ground === false && phone.chars === 0, 'phones default to characters and ambient events off ' + JSON.stringify(phone.fx));
ok(phone.fx.avatars === true && phone.resident === 1 && phone.cursor === false && phone.tabbar === 'flex', 'phones keep the avatar butterfly but drop the custom cursor ' + JSON.stringify({ resident: phone.resident, cursor: phone.cursor }));
const phoneP4 = await pp.evaluate(() => {
  const st = document.querySelector('.fx-stickers');
  const mu = document.querySelector('.fx-mushrooms');
  return {
    micro: document.querySelector('.fx-ground') ? true : false,
    stickers: st ? getComputedStyle(st).display : 'missing',
    mush: mu ? getComputedStyle(mu).display : 'missing',
    flower: !!document.querySelector('.fx-flower')
  };
});
ok(phone.fx.micro === true && phone.fx.celebrate === true && phoneP4.stickers === 'none' && phoneP4.mush === 'none', 'phones keep interface details and celebrations but hide gutter stickers and mushrooms ' + JSON.stringify(phoneP4));
if (perrs.length) errs.push(...perrs.map((e) => 'phone: ' + e));
await pp.screenshot({ path: path.join(OUT, 'nean-phase3-phone.png') });
await pctx.close();

// ---- OS reduce-motion: all effect groups off + calm mode ----
const rctx = await browser.newContext({ viewport: { width: 1366, height: 850 }, reducedMotion: 'reduce' });
const rp = await rctx.newPage();
const rerrs = [];
rp.on('pageerror', (e) => rerrs.push('pageerror: ' + e.message));
rp.on('console', (m) => { if (m.type() === 'error') rerrs.push('console: ' + m.text()); });
await rp.addInitScript({ path: path.join(ROOT, 'tests', 'mock-client.js') });
await rp.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
await rp.waitForTimeout(900);
const reduced = await rp.evaluate(async () => {
  const m = await import('/js/prefs.js');
  const prefs = m.getPrefs();
  const ids = m.FX_GROUPS.map((g) => g.id);
  return {
    noAnim: document.body.classList.contains('no-anim'),
    locked: m.reduceLocked(),
    offCls: ids.every((id) => document.body.classList.contains('fx-off-' + id)),
    enabled: ids.filter((id) => m.fxEnabled(prefs, id))
  };
});
ok(reduced.noAnim && reduced.locked && reduced.offCls && reduced.enabled.length === 0, 'OS reduce-motion forces calm mode and switches every effect group off ' + JSON.stringify(reduced));
if (rerrs.length) errs.push(...rerrs.map((e) => 'reduce: ' + e));
await rctx.close();

console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'No console/page errors.');
console.log(`${pass} passed, ${fail} failed`);
await browser.close();
try { server.kill(); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
