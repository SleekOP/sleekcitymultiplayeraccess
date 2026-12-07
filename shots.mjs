import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import { startServer } from '../dev-server.js';
const S = await startServer(0), url = 'http://localhost:' + S.port + '/';
const stub = fs.readFileSync(new URL('./three-stub.js', import.meta.url), 'utf8');
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', args: ['--no-sandbox'] });
const sizes = { desktop: { viewport: { width: 1280, height: 720 } }, phoneP: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, phoneL: { viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
const errs = [];
for (const [n, o] of Object.entries(sizes)) {
  const ctx = await b.newContext(o); const p = await ctx.newPage();
  await p.route('**/*', r => { const u = r.request().url(); if (u.includes('three.min.js')) return r.fulfill({ contentType: 'text/javascript', body: stub }); if (u.startsWith('http://localhost')) return r.continue(); return r.abort(); });
  p.on('pageerror', e => errs.push(n + ': ' + e.message.split('\n')[0]));
  await p.goto(url); await p.waitForTimeout(2500);
  await p.screenshot({ path: `/tmp/s-${n}-play.png` });
  await p.evaluate(() => tab(6)); await p.waitForTimeout(500); await p.screenshot({ path: `/tmp/s-${n}-online.png` });
  await p.evaluate(() => tab(4)); await p.waitForTimeout(300); await p.screenshot({ path: `/tmp/s-${n}-about.png` });
  await p.evaluate(() => tab(6)); await p.click('#olPub'); await p.waitForFunction(() => window.MPG._state.inGame, null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(600);
  await p.screenshot({ path: `/tmp/s-${n}-game.png` });
  await p.evaluate(() => document.getElementById('bMp').click()); await p.waitForTimeout(400); await p.screenshot({ path: `/tmp/s-${n}-panel.png` });
  await ctx.close();
}
console.log('errors:', errs.length ? errs.join('\n') : 'none');
await b.close(); S.close();
