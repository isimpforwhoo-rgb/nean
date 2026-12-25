/* Headless smoke test for the pass-one theme (no Supabase needed). */
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';

const ROOT = 'C:\\Users\\lucky\\OneDrive\\Documents\\papa';
const BRAVE = process.env.BRAVE_PATH || 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe';
const outDir = 'C:\\Users\\lucky\\AppData\\Local\\Temp\\opencode\\papillon-tools\\shots';
fs.mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({ executablePath: BRAVE, headless: true });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 850 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

const results = [];
const ok = (name, cond) => { results.push(`${cond ? 'PASS' : 'FAIL'} ${name}`); if (!cond) process.exitCode = 1; };

await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(900);

ok('setup screen shows preview button', await page.locator('#preview-btn').count() === 1);
ok('background canvas exists', await page.locator('canvas.fx-bg').count() === 1);
await page.screenshot({ path: path.join(outDir, 'nean-auth-light.png') });

await page.click('#preview-btn');
await page.waitForTimeout(700);
ok('preview shell visible', await page.locator('#shell').isVisible());
ok('brand says NEAN', (await page.locator('#sidebar .brand-name').innerText()).replace(/\s+/g, '').toUpperCase() === 'NEAN');
ok('trail canvas exists', await page.locator('canvas.fx-trail').count() === 1);

const collapsed = await page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().width);
ok('sidebar starts collapsed (~76px)', collapsed < 100);

await page.locator('#sidebar').hover();
await page.waitForTimeout(450);
const expanded = await page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().width);
ok('sidebar expands on hover (~248px)', expanded > 220);
await page.screenshot({ path: path.join(outDir, 'nean-preview-light.png') });

const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
await page.locator('#sidebar [data-theme-toggle]').click();
await page.waitForTimeout(350);
const themeAfter = await page.evaluate(() => document.documentElement.dataset.theme);
ok('theme toggle flips theme', themeBefore !== themeAfter);
ok('saved theme persists in localStorage', await page.evaluate(() => localStorage.getItem('nean.theme') === document.documentElement.dataset.theme));
await page.screenshot({ path: path.join(outDir, 'nean-preview-dark.png') });

await page.mouse.move(900, 500);
await page.waitForTimeout(450);
const recollapsed = await page.locator('#sidebar').evaluate((el) => el.getBoundingClientRect().width);
ok('sidebar collapses when mouse leaves', recollapsed < 100);

// hover glow / tilt on a clickable
const btn = page.locator('.preview-actions .btn-primary');
const box = await btn.boundingBox();
if (box) {
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
  await page.waitForTimeout(120);
}
ok('hover glow class applied', await btn.evaluate((el) => el.classList.contains('fx-glow')));

await page.click('[data-exit-preview]');
await page.waitForTimeout(400);
ok('exit preview returns to setup screen', await page.locator('#preview-btn').isVisible());

// reset theme so the user starts on light/system default
await page.evaluate(() => localStorage.removeItem('nean.theme'));

console.log(results.join('\n'));
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'No console/page errors.');
await browser.close();
