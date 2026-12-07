// Network tests: real WebSocket connections (Node's built-in WebSocket client) against dev-server.js,
// which runs the same Room/Directory code as the Cloudflare Worker.
import assert from 'node:assert/strict';
import { startServer } from '../dev-server.js';

let passed = 0, failed = 0; const out = [];
async function test(name, fn) { try { await fn(); passed++; out.push('  ok   ' + name); } catch (e) { failed++; out.push('  FAIL ' + name + '\n         ' + String(e.stack || e).split('\n').slice(0, 3).join('\n         ')); } }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const S = await startServer(0);
const base = 'ws://localhost:' + S.port, http = 'http://localhost:' + S.port;
let n = 0;
function client(path, q = {}) {
  const params = new URLSearchParams({ token: 'nettoken' + (++n) + 'xxxxxxxx', name: 'N' + n, car: 9, col: 123, ...q });
  const ws = new WebSocket(base + path + (path.includes('?') ? '&' : '?') + params);
  const c = { ws, msgs: [], closed: null, token: params.get('token') };
  ws.onmessage = (e) => c.msgs.push(JSON.parse(e.data));
  ws.onclose = (e) => { c.closed = [e.code, e.reason]; };
  c.send = (o) => ws.send(JSON.stringify(o));
  c.of = (t) => c.msgs.filter(m => m.t === t);
  c.last = (t) => c.of(t).pop();
  c.wait = async (t, ms = 3000) => { const s = Date.now(); while (Date.now() - s < ms) { const m = c.last(t); if (m) return m; await sleep(15); } throw new Error('timeout waiting for ' + t); };
  c.waitClose = async (ms = 3000) => { const s = Date.now(); while (Date.now() - s < ms) { if (c.closed) return c.closed; await sleep(15); } throw new Error('socket did not close'); };
  return c;
}
const openAll = (cs) => Promise.all(cs.map(c => c.wait('w').catch(() => c.wait('err'))));

await test('HTTP: game is served, /api/create returns a 6 char room code, /api/lobbies works', async () => {
  const html = await (await fetch(http + '/')).text(); assert.ok(html.includes('SLEEK CITY'));
  const { code } = await (await fetch(http + '/api/create')).json(); assert.match(code, /^[A-HJ-NP-Z2-9]{6}$/);
  const { lobbies } = await (await fetch(http + '/api/lobbies')).json(); assert.ok(Array.isArray(lobbies));
});

await test('public lobbies: 20 fit in lobby 1, player 21 is placed in lobby 2, lobby list shows counts', async () => {
  const cs = []; for (let i = 0; i < 20; i++) { cs.push(client('/ws/public', { name: 'Bulk' + i })); await sleep(8); }
  const ws = await openAll(cs);
  const ids = new Set(ws.map(w => w.lobby.id)); const first = ws[0].lobby.id;
  assert.equal(ids.size, 1, 'all in one lobby: ' + [...ids]);
  const c21 = client('/ws/public'); const w21 = await c21.wait('w');
  assert.notEqual(w21.lobby.id, first, '21st player got another lobby');
  await sleep(100);
  const { lobbies } = await (await fetch(http + '/api/lobbies')).json();
  const l1 = lobbies.find(l => l.id === first); assert.equal(l1.count, 20); assert.equal(l1.max, 20);
  assert.ok(lobbies.find(l => l.id === w21.lobby.id).count >= 1);
  // forcing the full lobby by name: refused with "full"
  const forced = client('/ws/public?room=' + first); const e = await forced.wait('err'); assert.equal(e.code, 'full');
  cs.forEach(c => c.ws.close()); c21.ws.close(); await sleep(100);
});

await test('two players join the same public lobby and see each other move in real time', async () => {
  const a = client('/ws/public'), b = client('/ws/public');
  const [wa, wb] = await openAll([a, b]);
  assert.equal(wa.lobby.id, wb.lobby.id); assert.ok(wb.players.length >= 2);
  await a.wait('join').catch(() => {}); 
  a.send({ t: 's', x: wa.spawn.x, z: wa.spawn.z, y: 0, v: 0, f: 0, w: 0 }); b.send({ t: 's', x: wb.spawn.x, z: wb.spawn.z, y: 0, v: 0, f: 0, w: 0 });
  await sleep(200);
  for (let i = 1; i <= 10; i++) { a.send({ t: 's', x: wa.spawn.x + i * 1.5, z: wa.spawn.z, y: 1.57, v: 15, f: 1, w: 0.2 }); await sleep(60); }
  await sleep(250);
  const snap = b.last('n'); assert.ok(snap, 'b receives snapshots');
  const row = snap.p.find(r => r[0] === wa.you); assert.ok(row, 'b sees a'); assert.ok(row[1] > wa.spawn.x + 10, 'a moved ' + row[1]);
  assert.equal(row[5], 1); assert.equal(row[3], 1.57);
  a.send({ t: 'p', c: 42 }); const q = await a.wait('q'); assert.equal(q.c, 42); assert.ok(Math.abs(q.s - Date.now()) < 2000);
  a.ws.close(); b.ws.close();
});

await test('private lobby: create with code, friend joins with code, 9th refused, wrong code refused, private never listed publicly', async () => {
  const { code } = await (await fetch(http + '/api/create')).json();
  const host = client('/ws/private/' + code + '?create=1'); const wh = await host.wait('w');
  assert.equal(wh.lobby.kind, 'private'); assert.equal(wh.lobby.code, code); assert.equal(wh.lobby.max, 8);
  const friends = []; for (let i = 0; i < 7; i++) { friends.push(client('/ws/private/' + code)); await sleep(8); }
  const wf = await openAll(friends); assert.ok(wf.every(w => w.t === 'w'));
  const ninth = client('/ws/private/' + code); assert.equal((await ninth.wait('err')).code, 'full');
  const wrong = client('/ws/private/' + (code[0] === 'A' ? 'B' : 'A') + code.slice(1)); assert.equal((await wrong.wait('err')).code, 'nolobby');
  const badFmt = client('/ws/private/zzz'); await badFmt.waitClose().catch(() => {}); 
  const { lobbies } = await (await fetch(http + '/api/lobbies')).json(); assert.ok(!JSON.stringify(lobbies).includes(code));
  host.ws.close(); friends.forEach(f => f.ws.close()); await sleep(100);
});

await test('reconnect: same token resumes the same identity, the old connection is replaced', async () => {
  const a = client('/ws/public', { token: 'reconnecttoken01' }), b = client('/ws/public');
  const [wa] = await openAll([a, b]);
  const lobby = wa.lobby.id;
  a.ws.close(); await sleep(150);
  const a2 = client('/ws/public?room=' + lobby, { token: 'reconnecttoken01' }); const w2 = await a2.wait('w');
  assert.equal(w2.resume, true); assert.equal(w2.you, wa.you);
  assert.equal(w2.players.filter(p => p.id === wa.you).length, 1, 'no duplicate player');
  const a3 = client('/ws/public?room=' + lobby, { token: 'reconnecttoken01' }); await a3.wait('w');
  await a2.wait('dup'); await a2.waitClose();
  a3.ws.close(); b.ws.close(); await sleep(50);
});

await test('end-to-end over sockets: a race with 2 players, synced countdown and identical results', async () => {
  const { code } = await (await fetch(http + '/api/create')).json();
  const a = client('/ws/private/' + code + '?create=1', { name: 'Hostie' }), b = client('/ws/private/' + code, { name: 'Guest' });
  const [wa, wb] = await openAll([a, b]);
  const park = (c, w) => c.send({ t: 's', x: w.spawn.x, z: w.spawn.z, y: 0, v: 0, f: 0, w: 0 });
  park(a, wa); park(b, wb); await sleep(120);
  a.send({ t: 'race_create', route: 'r1', laps: 1 }); const rj = await a.wait('rj');
  b.send({ t: 'race_join', race: rj.race }); await b.wait('rj'); await sleep(60);
  a.send({ t: 'race_start' });
  const ga = await a.wait('rg'), gb = await b.wait('rg');
  assert.equal(ga.goAt, gb.goAt); assert.notDeepEqual(ga.pos, gb.pos);
  a.send({ t: 's', x: ga.pos.x, z: ga.pos.z, y: 0, v: 0, f: 0, w: 0 }); b.send({ t: 's', x: gb.pos.x, z: gb.pos.z, y: 0, v: 0, f: 0, w: 0 });
  await a.wait('rgo', 8000); await b.wait('rgo', 3000);
  assert.ok(Math.abs(a.last('rgo').s - ga.goAt) < 400, 'GO arrives at the agreed server time');
  const cps = [[0, 0], [0, 60], [60, 60], [60, -60], [0, -60], [0, -14]];
  const run = async (c, g, speed) => { let p = [g.pos.x, g.pos.z]; for (const t of cps) { for (;;) { const dx = t[0] - p[0], dz = t[1] - p[1], d = Math.hypot(dx, dz); if (d < 0.5) break; const st = Math.min(d, speed * 0.1); p = [p[0] + dx / d * st, p[1] + dz / d * st]; c.send({ t: 's', x: p[0], z: p[1], y: 0, v: speed, f: 0, w: 0 }); await sleep(100); } } };
  await Promise.all([run(a, ga, 55), run(b, gb, 40)]);
  const ra = await a.wait('rr', 6000), rb = await b.wait('rr', 6000);
  assert.deepEqual(ra.res, rb.res); assert.deepEqual(ra.res.map(r => r.n), ['Hostie', 'Guest']); assert.ok(ra.res.every(r => !r.dnf && r.time > 3000));
  a.ws.close(); b.ws.close();
});

console.log(out.join('\n') + '\n\n' + passed + ' passed, ' + failed + ' failed');
S.close(); process.exit(failed ? 1 : 0);
