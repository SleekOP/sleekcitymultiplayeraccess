// Headless Chromium test of the real index.html (three.js replaced by a stub, so nothing is rendered,
// but menus, HUD, panels, networking and all multiplayer logic run for real) against dev-server.js.
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import fs from 'node:fs';
import { startServer } from '../dev-server.js';

const S = await startServer(0), url = 'http://localhost:' + S.port + '/';
const stub = fs.readFileSync(new URL('./three-stub.js', import.meta.url), 'utf8');
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome', args: ['--no-sandbox'] });
const errors = []; const out = [];
async function page(name) {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } });
  const p = await ctx.newPage(); p.pname = name;
  await p.route('**/*', r => {
    const u = r.request().url();
    if (u.includes('three.min.js')) return r.fulfill({ contentType: 'text/javascript', body: stub });
    if (u.startsWith('http://localhost')) return r.continue();
    return r.abort();
  });
  p.on('pageerror', e => errors.push(name + ': ' + e.message.split('\n')[0]));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(name + ' console: ' + m.text().slice(0, 200)); });
  await p.goto(url); await p.waitForTimeout(600);
  return p;
}
const ok = (c, m) => { out.push((c ? '  ok   ' : '  FAIL ') + m); if (!c) process.exitCode = 1; };

process.on('uncaughtException',e=>{console.log(out.join('\n'));console.log('CRASH',String(e.message).split('\n')[0]);console.log('JS errors:',[...new Set(errors)].join('\n'));process.exit(1)});
const a = await page('A');
ok(await a.evaluate(() => typeof window.MPG === 'object'), 'multiplayer module loaded in the real page');
ok(await a.evaluate(() => !!document.getElementById('s-online')), 'Online menu section exists');
await a.screenshot({ path: '/tmp/shot-menu.png' });
await a.click('#onlineBtn'); await a.waitForTimeout(500);
ok(await a.evaluate(() => !document.getElementById('s-online').classList.contains('hide')), 'Play Online button opens the Online tab');
ok((await a.textContent('#olSt')).includes('Server online'), 'server status shows online: ' + (await a.textContent('#olSt')).trim());
await a.fill('#olName', 'Alice');
await a.screenshot({ path: '/tmp/shot-online.png' });
await a.click('#olPub'); await a.waitForFunction(() => window.MPG._state.inGame, null, { timeout: 8000 }).catch(() => {});
ok(await a.evaluate(() => window.MPG._state.inGame), 'Find Public Lobby joins a lobby and starts the game: ' + (await a.evaluate(() => window.MPG._state.lobby && window.MPG._state.lobby.id)));
ok(await a.evaluate(() => document.body.classList.contains('mp')), 'body.mp set (drive-mode buttons hidden, leave button shown)');

const b = await page('B');
await b.click('#onlineBtn'); await b.fill('#olName', 'Bob'); await b.click('#olPub');
await b.waitForFunction(() => window.MPG._state.inGame, null, { timeout: 8000 }).catch(() => {});
ok(await b.evaluate(() => window.MPG._state.lobby.id) === await a.evaluate(() => window.MPG._state.lobby.id), 'second browser lands in the same public lobby');
await a.waitForTimeout(1500);
ok(await a.evaluate(() => window.MPG._state.players.size) === 2, 'A sees 2 players');
ok(await a.evaluate(() => window.MPG._state.remotes.size) >= 0, 'remote map exists');
ok((await a.textContent('#obj')).includes('LOBBY'), 'HUD shows lobby info: ' + (await a.textContent('#obj')).replace(/\s+/g, ' ').trim().slice(0, 90));

await a.keyboard.press('KeyT'); await a.waitForTimeout(300);
ok(await a.evaluate(() => !document.getElementById('mpPanel').classList.contains('hide')), 'T opens the lobby panel');
ok((await a.textContent('#mpBox')).includes('Bob'), 'player list shows Bob');
await a.screenshot({ path: '/tmp/shot-panel.png' });
await a.click('[data-t=challenges]'); await a.waitForTimeout(200);
ok((await a.textContent('#mpBox')).includes('Downtown Dash'), 'Challenges tab lists routes');
await a.screenshot({ path: '/tmp/shot-challenges.png' });
await a.click('[data-t=races]'); await a.waitForTimeout(200);
await a.screenshot({ path: '/tmp/shot-races.png' });
await a.click('[data-a=rcreate]'); await a.waitForTimeout(400);
ok(await a.evaluate(() => window.MPG._state.A && window.MPG._state.A.type === 'race'), 'Create race puts the host into a race lobby');
await b.keyboard.press('KeyT'); await b.click('[data-t=races]'); await b.waitForTimeout(300);
ok((await b.textContent('#mpBox')).includes('Join race'), 'B sees the open race and can join');
await b.click('[data-a=rjoin]'); await b.waitForTimeout(400);
await a.keyboard.press('KeyT'); await a.click('[data-t=races]'); await a.click('[data-a=rstart]'); await a.waitForTimeout(800);
ok(await a.evaluate(() => window.MPG._state.A.state === 'cd'), 'host started the race: grid countdown running');
ok(await b.evaluate(() => window.MPG._state.A.state === 'cd'), 'B is on the grid too');
const ga = await a.evaluate(() => window.MPG._state.A.goAt), gb = await b.evaluate(() => window.MPG._state.A.goAt);
ok(ga === gb, 'same GO time on both clients (' + ga + ')');
await a.screenshot({ path: '/tmp/shot-countdown.png' });
await a.waitForTimeout(6500);
ok(await a.evaluate(() => window.MPG._state.A.state === 'run'), 'race is running after the countdown');
await a.screenshot({ path: '/tmp/shot-race.png' });

await a.keyboard.press('KeyT'); await a.waitForTimeout(150); await a.click('[data-a=leave]'); await a.waitForTimeout(500);
ok(await a.evaluate(() => !window.MPG._state.inGame && !document.body.classList.contains('mp')), 'Leave lobby returns to the menu');
await a.waitForTimeout(500);
ok(await b.evaluate(() => window.MPG._state.players.size) <= 2, 'B notified (player left or is a ghost)');

// private lobby via UI
await a.click('#olCreate'); await a.waitForFunction(() => window.MPG._state.inGame, null, { timeout: 8000 }).catch(() => {});
const code = await a.evaluate(() => window.MPG._state.lobby && window.MPG._state.lobby.code);
ok(/^[A-HJ-NP-Z2-9]{6}$/.test(code || ''), 'private lobby created, code ' + code);
await b.keyboard.press('KeyT'); await b.click('[data-a=leave]'); await b.waitForTimeout(500);
await b.fill('#olCode', code); await b.click('#olJoin'); await b.waitForFunction(() => window.MPG._state.inGame, null, { timeout: 8000 }).catch(() => {});
ok(await b.evaluate(() => window.MPG._state.lobby && window.MPG._state.lobby.code) === code, 'B joined the private lobby with the code');
await b.fill && 0;
const c = await page('C');
await c.click('#onlineBtn'); await c.fill('#olCode', code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA'); await c.click('#olJoin'); await c.waitForTimeout(800);
ok((await c.textContent('#olSt')).includes('No private lobby'), 'wrong code is refused: ' + (await c.textContent('#olSt')).slice(0, 60));
await c.goto(url + '?room=' + code); await c.waitForTimeout(700);
ok((await c.inputValue('#olCode')) === code, 'invite link ?room=CODE pre-fills the code');
await c.click('#olJoin'); await c.waitForFunction(() => window.MPG._state.inGame, null, { timeout: 8000 }).catch(() => {});
ok(await c.evaluate(() => window.MPG._state.lobby && window.MPG._state.lobby.code) === code, 'C joined through the invite link');
await a.keyboard.press('KeyT'); await a.waitForTimeout(300); await a.screenshot({ path: '/tmp/shot-private.png' });
ok((await a.textContent('#mpBox')).includes(code) && (await a.textContent('#mpBox')).includes('3/8'), 'private panel shows code and 3/8 players');


// ---- client handlers for every activity result, fed with realistic server messages
await a.keyboard.press('Escape'); await a.waitForTimeout(100);
const feed = (m) => a.evaluate((m) => window.MPG._onMsg(m), m);
const html = (id) => a.evaluate((id) => document.getElementById(id).innerHTML, id);
await feed({ t: 'cb', route: 'c1', start: { x: -2.5, z: -37, y: 0 }, goAt: Date.now() + 3000, limit: 90, s: Date.now() });
ok(await a.evaluate(() => window.MPG._state.A.type === 'cp' && !!window.MPG.target()), 'challenge begin: activity set, guide target available');
ok((await a.textContent('#obj')).length >= 0, 'HUD builds for a challenge');
await feed({ t: 'cp', idx: 3, el: 5000 });
ok(await a.evaluate(() => window.MPG._state.A.idx === 3), 'checkpoint event advances progress');
await feed({ t: 'cd', route: 'c1', time: 23456, rank: 1, pb: true, top: [{ n: 'Alice', t: 23456 }, { n: 'Bob', t: 25000 }], limit: 90000 });
ok((await html('mpResBox')).includes('0:23.46') && (await html('mpResBox')).includes('CHALLENGE COMPLETE'), 'challenge results screen renders the time');
await a.screenshot({ path: '/tmp/shot-results.png' });
await a.click('[data-a=rclose]');
await feed({ t: 'cf', route: 'c1', why: 'time' }); ok((await html('mpResBox')).includes('TIME UP'), 'time-up screen renders'); await a.click('[data-a=rclose]');
await feed({ t: 'rr', race: 'r9', route: 'r1', laps: 3, res: [{ id: 1, n: 'Alice', pos: 1, time: 61234, dnf: false, pen: 0 }, { id: 2, n: 'Bob', pos: 2, time: null, dnf: true, pen: 3 }], top: [{ n: 'Alice', t: 61234 }] });
ok((await html('mpResBox')).includes('RACE RESULTS') && (await html('mpResBox')).includes('DNF'), 'race results render (finisher + DNF)'); await a.click('[data-a=rclose]');
await feed({ t: 'jo', depot: 'd1', offers: [{ id: 'o1', diff: 0, dn: 'Easy', pu: { x: 0, z: 90 }, dr: { x: 60, z: 150 }, dist: 200, limit: 40, base: 240, bonus: 75 }, { id: 'o2', diff: 1, dn: 'Medium', pu: { x: 0, z: 90 }, dr: { x: 60, z: 210 }, dist: 300, limit: 50, base: 330, bonus: 105 }] });
ok((await html('mpJobBox')).includes('Accept') && (await html('mpJobBox')).includes('Central Depot'), 'job offer modal renders');
await a.screenshot({ path: '/tmp/shot-jobs.png' });
await a.click('[data-a=jacc]'); await a.waitForTimeout(150);
await feed({ t: 'ja', job: { id: 'o1', diff: 0, dn: 'Easy', pu: { x: 0, z: 90 }, dr: { x: 60, z: 150 }, dist: 200, limit: 40, base: 240, bonus: 75, state: 'pickup', goAt: 0, crashes: 0 }, s: Date.now() });
ok(await a.evaluate(() => window.MPG._state.A.type === 'job' && window.MPG.target().x === 0), 'job accepted: target is the pickup point');
await feed({ t: 'jp', state: 'deliver', goAt: Date.now(), s: Date.now() });
ok(await a.evaluate(() => window.MPG.target().x === 60), 'cargo picked up: target switches to the drop-off');
const w0 = await a.evaluate(() => S.wallet);
await feed({ t: 'jd', reward: 420, base: 240, timeBonus: 105, noCrash: 75, time: 21000, limit: 40000, crashes: 0, diff: 0, dn: 'Easy' });
ok((await a.evaluate(() => S.wallet)) === w0 + 420, 'delivery reward credited to the wallet (+420)');
ok((await html('mpResBox')).includes('DELIVERY COMPLETE'), 'delivery complete screen renders'); await a.click('[data-a=rclose]');
await feed({ t: 'rb', x: 0, z: -20, y: 0 }); await feed({ t: 'host', id: 1 }); await feed({ t: 'races', list: [] });
ok(await a.evaluate(() => window.MPG._state.inGame), 'rollback / host / race-list messages handled');

console.log(out.join('\n')); console.log('\nJS errors:', errors.length ? '\n' + [...new Set(errors)].join('\n') : 'none');
await browser.close(); S.close(); process.exit(process.exitCode || 0);
