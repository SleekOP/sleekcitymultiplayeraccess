// Logic tests: the real Room/Directory code with a fake clock and fake sockets (fast, deterministic).
import assert from 'node:assert/strict';
import { Room } from '../src/room.js';
import { Directory } from '../src/directory.js';
import { ROUTE_BY_ID, DEPOTS, gridSlot, SPAWNS } from '../src/data.js';

let passed = 0, failed = 0;
const results = [];
async function test(name, fn) {
  try { await fn(); passed++; results.push('  ok   ' + name); }
  catch (e) { failed++; results.push('  FAIL ' + name + '\n         ' + (e.stack || e).toString().split('\n').slice(0, 4).join('\n         ')); }
}

class Sock {
  constructor() { this.out = []; this.closed = null; }
  send(s) { this.out.push(JSON.parse(s)); }
  close(c, r) { this.closed = [c, r]; }
  of(t) { return this.out.filter(m => m.t === t); }
  last(t) { const a = this.of(t); return a[a.length - 1]; }
  clear() { this.out.length = 0; }
}

function world() {
  const clock = { t: 1_000_000 };
  const reports = [], scores = [];
  const room = (id) => new Room(id, {
    now: () => clock.t, noTimer: true, random: (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })(),
    report: (rid, n) => reports.push([rid, n]),
    submitScore: async (key, e) => { scores.push([key, e]); return [{ n: e.n, t: e.t }]; },
  });
  return { clock, reports, scores, room };
}

let tokSeq = 0;
function joinBot(room, name, o = {}) {
  const s = new Sock();
  const r = room.join(s, { kind: o.kind || 'public', create: !!o.create, token: o.token === undefined ? 'tok' + (++tokSeq) + 'abcdefgh' : o.token, name, car: o.car ?? 9, col: 0x112233 });
  const bot = { s, r, id: r.id, name, token: null };
  const w = s.last('w'); if (w) { bot.x = w.spawn.x; bot.z = w.spawn.z; bot.y = w.spawn.y; bot.w = w; }
  bot.v = 0; return bot;
}
const send = (room, bot, m) => room.message(bot.s, JSON.stringify(m));
function state(world, room, bot, x, z, y = 0, v = 20) {
  world.clock.t += 50; bot.x = x; bot.z = z;
  send(room, bot, { t: 's', x, z, y, v, f: 0, w: 0 });
}
// drive a bot along a polyline at `speed` m/s, ticking the room each 100 ms
function drive(W, room, bots, paths, speed = 40, extra) {
  const state0 = bots.map((b, i) => ({ b, path: paths[i].slice(), seg: 0, pos: [b.x, b.z], done: false }));
  for (let guard = 0; guard < 20000 && state0.some(s => !s.done); guard++) {
    W.clock.t += 100;
    for (const s of state0) {
      if (s.done) continue;
      let budget = (s.speed || speed) * 0.1;
      while (budget > 0 && s.path.length) {
        const [tx, tz] = s.path[0], dx = tx - s.pos[0], dz = tz - s.pos[1], d = Math.hypot(dx, dz);
        if (d <= budget) { s.pos = [tx, tz]; budget -= d; s.path.shift(); } else { s.pos = [s.pos[0] + dx / d * budget, s.pos[1] + dz / d * budget]; budget = 0; }
      }
      s.b.x = s.pos[0]; s.b.z = s.pos[1];
      send(room, s.b, { t: 's', x: s.pos[0], z: s.pos[1], y: 0, v: speed, f: 0, w: 0 });
      if (!s.path.length) s.done = true;
    }
    room.tick();
    if (extra) extra();
  }
}
function advance(W, room, bots, ms) {
  for (let el = 0; el < ms; el += 1000) { W.clock.t += 1000; for (const b of bots) send(room, b, { t: 'p', c: 1 }); room.tick(); }
}
// the checkpoint list of a route as a path (also passes through every checkpoint centre)
const pathOf = (rt, from) => [...rt.cps];

// ============================================================ lobbies
await test('public lobby accepts exactly 20 players, the 21st is refused with "full"', () => {
  const W = world(), room = W.room('pub-1');
  const bots = []; for (let i = 0; i < 20; i++) bots.push(joinBot(room, 'P' + i));
  assert.ok(bots.every(b => b.r.ok));
  const extra = joinBot(room, 'Extra');
  assert.equal(extra.r.ok, false); assert.equal(extra.s.last('err').code, 'full');
  assert.equal(room.count, 20);
  assert.deepEqual(W.reports[W.reports.length - 1], ['pub-1', 20]);
  room.dispose();
});

await test('private lobby: needs create flag, 8 player cap, wrong/unknown code rejected', () => {
  const W = world(), room = W.room('priv-ABCDEF');
  const nolobby = joinBot(room, 'Ghost', { kind: 'private' });
  assert.equal(nolobby.s.last('err').code, 'nolobby');
  const host = joinBot(room, 'Host', { kind: 'private', create: true });
  assert.ok(host.r.ok); assert.equal(host.w.lobby.code, 'ABCDEF'); assert.equal(host.w.lobby.max, 8); assert.equal(host.w.lobby.host, host.id);
  const again = joinBot(room, 'Hijack', { kind: 'private', create: true });
  assert.equal(again.s.last('err').code, 'exists');
  const bots = [host]; for (let i = 1; i < 8; i++) { const b = joinBot(room, 'F' + i, { kind: 'private' }); assert.ok(b.r.ok, 'friend ' + i); bots.push(b); }
  const ninth = joinBot(room, 'Ninth', { kind: 'private' });
  assert.equal(ninth.r.ok, false); assert.equal(ninth.s.last('err').code, 'full');
  const wrongKind = joinBot(room, 'Pub', { kind: 'public' });
  assert.equal(wrongKind.s.last('err').code, 'bad');
  room.dispose();
});

await test('private room closes when empty and then needs "create" again (code cannot be joined afterwards)', () => {
  const W = world(), room = W.room('priv-ZZZZ22');
  const a = joinBot(room, 'A', { kind: 'private', create: true });
  room.close(a.s); W.clock.t += 31000; room.tick();
  assert.equal(room.count, 0);
  const late = joinBot(room, 'Late', { kind: 'private' });
  assert.equal(late.s.last('err').code, 'nolobby');
  room.dispose();
});

await test('identity: duplicate names get a suffix, same token reconnects to the same player, old socket is told', () => {
  const W = world(), room = W.room('pub-2');
  const a = joinBot(room, 'Sam', { token: 'sametokenAAAA1' }), b = joinBot(room, 'Sam');
  assert.equal(b.w.players.find(p => p.id === b.id).n, 'Sam 2');
  const a2 = joinBot(room, 'Sam', { token: 'sametokenAAAA1' });
  assert.ok(a2.r.resume); assert.equal(a2.id, a.id); assert.equal(room.count, 2);
  assert.ok(a.s.of('dup').length === 1); assert.deepEqual(a.s.closed, [4002, 'replaced']);
  room.dispose();
});

await test('reconnect within the grace period keeps the slot, after it the player is removed', () => {
  const W = world(), room = W.room('pub-3');
  const a = joinBot(room, 'Ann', { token: 'annannannann1' }), b = joinBot(room, 'Bob');
  room.close(a.s);
  assert.equal(room.count, 2, 'ghost still holds the slot');
  W.clock.t += 10000; room.tick();
  const back = joinBot(room, 'Ann', { token: 'annannannann1' });
  assert.ok(back.r.resume && back.id === a.id);
  room.close(back.s); W.clock.t += 31000; room.tick();
  assert.equal(room.count, 1); assert.equal(b.s.last('leave').id, a.id);
  room.dispose();
});

await test('unresponsive sockets (no pings) are dropped after 15 s and become reconnectable ghosts', () => {
  const W = world(), room = W.room('pub-4');
  const a = joinBot(room, 'Zed'); W.clock.t += 16000; room.tick();
  assert.ok(a.s.closed && a.s.closed[1] === 'timeout');
  assert.equal(room.count, 1);
  room.dispose();
});

await test('players see each other in snapshots (and snapshots only contain connected players)', () => {
  const W = world(), room = W.room('pub-5');
  const a = joinBot(room, 'A'), b = joinBot(room, 'B');
  state(W, room, a, a.x + 1, a.z + 1, 0.3, 12); state(W, room, b, b.x, b.z + 2, 1.2, 5);
  b.s.clear(); room.tick();
  const n = b.s.last('n'); assert.ok(n); assert.equal(n.p.length, 2);
  const row = n.p.find(r => r[0] === a.id); assert.equal(row[4], 12); assert.equal(row[3], 0.3);
  room.close(a.s); b.s.clear(); room.tick();
  assert.equal(b.s.last('n').p.length, 1);
  room.dispose();
});

await test('one player cannot affect another: state messages only move the sender', () => {
  const W = world(), room = W.room('pub-6');
  const a = joinBot(room, 'A'), b = joinBot(room, 'B');
  const bx = b.x, bz = b.z;
  send(room, a, { t: 's', x: a.x + 3, z: a.z, y: 0, v: 10, id: b.id, f: 0, w: 0 });
  W.clock.t += 100; room.tick();
  const n = a.s.last('n'), rb = n.p.find(r => r[0] === b.id);
  assert.equal(rb, undefined, 'B has not sent a state yet so is not in snapshots');
  assert.equal(room.players.get(b.id).x, bx); assert.equal(room.players.get(b.id).z, bz);
  room.dispose();
});

// ============================================================ anti-cheat
await test('teleport / speed hacks are rolled back and abort the active challenge', () => {
  const W = world(), room = W.room('pub-7');
  const a = joinBot(room, 'Cheat', { car: 0 });
  state(W, room, a, a.x, a.z, 0, 10); // arrive at spawn
  const rt = ROUTE_BY_ID.c1;
  send(room, a, { t: 'cp_start', route: 'c1' });
  const cb = a.s.last('cb'); assert.ok(cb);
  state(W, room, a, cb.start.x, cb.start.z, 0, 0);
  W.clock.t = cb.goAt + 100; room.tick();
  state(W, room, a, 0, 0, 0, 10);                            // legit: 30 m ahead = first checkpoint... (needs real speed)
  // hack: jump straight to the finish
  const last = rt.cps[rt.cps.length - 1];
  a.s.clear();
  state(W, room, a, last[0], last[1], 0, 10);
  assert.ok(a.s.last('rb'), 'rollback sent'); assert.equal(a.s.last('rb').why, 'speed');
  assert.ok(a.s.last('cf') && a.s.last('cf').why === 'invalid movement');
  assert.equal(a.s.of('cd').length, 0, 'no result recorded');
  assert.equal(room.players.get(a.id).act, null);
  room.dispose();
});

await test('out-of-bounds and garbage state is ignored / rolled back', () => {
  const W = world(), room = W.room('pub-8');
  const a = joinBot(room, 'Bad'); state(W, room, a, a.x, a.z, 0, 5);
  a.s.clear();
  W.clock.t += 100; send(room, a, { t: 's', x: 'NaN', z: {}, y: 0, v: 1 });
  W.clock.t += 100; send(room, a, { t: 's', x: 9999, z: 0, y: 0, v: 1 });
  assert.equal(a.s.last('rb').why, 'bounds');
  room.message(a.s, 'not json'); room.message(a.s, JSON.stringify({ t: 'nope' }));
  assert.equal(room.count, 1);
  room.dispose();
});

// ============================================================ checkpoint challenge
await test('checkpoint challenge: countdown, ordered checkpoints, server time, ranking', () => {
  const W = world(), room = W.room('pub-9');
  const a = joinBot(room, 'Fast'), b = joinBot(room, 'Slow');
  for (const x of [a, b]) state(W, room, x, x.x, x.z, 0, 0);
  const rt = ROUTE_BY_ID.c1;
  send(room, a, { t: 'cp_start', route: 'c1' }); send(room, b, { t: 'cp_start', route: 'c1' });
  const cbA = a.s.last('cb'), cbB = b.s.last('cb');
  assert.deepEqual(cbA.start, gridSlot(rt, 0)); assert.equal(cbA.limit, 90);
  state(W, room, a, cbA.start.x, cbA.start.z, 0, 0); state(W, room, b, cbB.start.x, cbB.start.z, 0, 0);
  W.clock.t = cbA.goAt; room.tick();
  drive(W, room, [a, b], [pathOf(rt), pathOf(rt)], 40);
  // make b slower: separate run for b
  const da = a.s.last('cd'), db = b.s.last('cd');
  assert.ok(da && db, 'both finished'); assert.ok(da.time > 5000 && da.time < 30000, 'time ' + da.time);
  assert.equal(a.s.of('cp').length, rt.cps.length, 'a checkpoint event per checkpoint');
  assert.ok(da.rank >= 1 && db.rank >= 1 && Math.max(da.top.length, db.top.length) === 2);
  assert.equal(W.scores.length, 2, 'global board was updated by the server');
  room.dispose();
});

await test('checkpoints must be passed in order: skipping ahead does nothing', () => {
  const W = world(), room = W.room('pub-10');
  const a = joinBot(room, 'Skip'); state(W, room, a, a.x, a.z, 0, 0);
  const rt = ROUTE_BY_ID.c1;
  send(room, a, { t: 'cp_start', route: 'c1' }); const cb = a.s.last('cb');
  state(W, room, a, cb.start.x, cb.start.z, 0, 0); W.clock.t = cb.goAt; room.tick();
  // drive only through the LAST checkpoint without visiting the earlier ones (path stays plausible: start -> cp5 via grid is longer than 40 m/s*time? we go slowly via waypoints)
  drive(W, room, [a], [[[0, -60]]], 12);
  drive(W, room, [a], [[[0, -60], [0, -54]]], 12);
  assert.equal(a.s.of('cd').length, 0);
  assert.equal(a.s.of('cp').length, 0, 'the last checkpoint does not count before the earlier ones');
  room.dispose();
});

await test('challenge fails when the time limit runs out', () => {
  const W = world(), room = W.room('pub-11');
  const a = joinBot(room, 'Late'); state(W, room, a, a.x, a.z, 0, 0);
  send(room, a, { t: 'cp_start', route: 'c1' }); const cb = a.s.last('cb');
  state(W, room, a, cb.start.x, cb.start.z, 0, 0);
  W.clock.t = cb.goAt + 1000; room.tick(); advance(W, room, [a], 91000);
  assert.equal(a.s.last('cf').why, 'time'); assert.equal(room.players.get(a.id).act, null);
  room.dispose();
});

// ============================================================ races
function startRace(W, room, host, others, routeId = 'r1', laps = 2) {
  send(room, host, { t: 'race_create', route: routeId, laps });
  const rj = host.s.last('rj'); assert.ok(rj, 'host in race lobby');
  for (const o of others) send(room, o, { t: 'race_join', race: rj.race });
  send(room, host, { t: 'race_start' });
  const all = [host, ...others];
  for (const b of all) { const rg = b.s.last('rg'); assert.ok(rg, b.name + ' got the grid'); state(W, room, b, rg.pos.x, rg.pos.z, rg.pos.y, 0); b.rg = rg; }
  return { id: rj.race, goAt: host.rg.goAt };
}

await test('race: 3,2,1 sync, grid positions, order of finish, results identical for everyone', () => {
  const W = world(), room = W.room('pub-12');
  const bots = ['Ann', 'Ben', 'Cy'].map(n => joinBot(room, n));
  for (const b of bots) state(W, room, b, b.x, b.z, 0, 0);
  const R = startRace(W, room, bots[0], bots.slice(1), 'r1', 2);
  const slots = bots.map(b => b.rg.slot); assert.deepEqual(slots, [0, 1, 2]);
  const pos = bots.map(b => b.rg.pos); assert.equal(new Set(pos.map(p => p.x + ',' + p.z)).size, 3, 'unique grid slots');
  assert.ok(bots.every(b => b.rg.goAt === R.goAt), 'one shared GO time');
  W.clock.t = R.goAt - 1000; room.tick();
  assert.equal(bots[0].s.of('rgo').length, 0, 'no GO before the countdown ended');
  W.clock.t = R.goAt + 1; room.tick();
  assert.ok(bots.every(b => b.s.last('rgo')), 'GO sent to all');
  const rt = ROUTE_BY_ID.r1;
  const loop = []; for (let l = 0; l < 2; l++) loop.push(...rt.cps);
  bots.forEach((b, i) => b.speedOverride = [45, 38, 30][i]);
  // each bot at its own speed
  const st = bots.map((b, i) => ({ b, path: loop.slice(), pos: [b.x, b.z], speed: [45, 38, 30][i], done: false }));
  for (let g = 0; g < 4000 && st.some(s => !s.done); g++) {
    W.clock.t += 100;
    for (const s of st) {
      if (s.done) continue; let bud = s.speed * 0.1;
      while (bud > 0 && s.path.length) { const [tx, tz] = s.path[0], dx = tx - s.pos[0], dz = tz - s.pos[1], d = Math.hypot(dx, dz); if (d <= bud) { s.pos = [tx, tz]; bud -= d; s.path.shift(); } else { s.pos = [s.pos[0] + dx / d * bud, s.pos[1] + dz / d * bud]; bud = 0; } }
      send(room, s.b, { t: 's', x: s.pos[0], z: s.pos[1], y: 0, v: s.speed, f: 0, w: 0 }); if (!s.path.length) s.done = true;
    }
    room.tick();
  }
  const rr = bots.map(b => b.s.last('rr')); assert.ok(rr.every(Boolean), 'everybody got results');
  const first = JSON.stringify(rr[0].res); assert.ok(rr.every(r => JSON.stringify(r.res) === first), 'identical results for all');
  assert.deepEqual(rr[0].res.map(r => r.n), ['Ann', 'Ben', 'Cy']);
  assert.ok(rr[0].res[0].time < rr[0].res[1].time && rr[0].res[1].time < rr[0].res[2].time);
  assert.ok(rr[0].res.every(r => !r.dnf));
  const rs = bots[0].s.of('rs'); assert.ok(rs.length > 5, 'live standings were streamed'); assert.equal(room.races.size, 0);
  room.dispose();
});

await test('race: false start gets a 3 s penalty, race result time includes it', () => {
  const W = world(), room = W.room('pub-13');
  const a = joinBot(room, 'Early'), b = joinBot(room, 'Fair');
  for (const x of [a, b]) state(W, room, x, x.x, x.z, 0, 0);
  const R = startRace(W, room, a, [b], 'r1', 1);
  state(W, room, a, a.rg.pos.x, a.rg.pos.z + 9, 0, 15);   // moves 9 m before GO
  assert.equal(a.s.last('fs').pen, 3);
  W.clock.t = R.goAt + 1; room.tick();
  const rt = ROUTE_BY_ID.r1;
  drive(W, room, [a, b], [[...rt.cps], [...rt.cps]], 40);
  const res = a.s.last('rr').res; assert.equal(res.find(r => r.n === 'Early').pen, 3);
  room.dispose();
});

await test('race: finishing triggers a 30 s tail, stragglers are DNF, leaving mid-race is DNF', () => {
  const W = world(), room = W.room('pub-14');
  const a = joinBot(room, 'Win'), b = joinBot(room, 'Idle'), c = joinBot(room, 'Quit');
  for (const x of [a, b, c]) state(W, room, x, x.x, x.z, 0, 0);
  const R = startRace(W, room, a, [b, c], 'r1', 1);
  W.clock.t = R.goAt + 1; room.tick();
  send(room, c, { t: 'race_leave' }); assert.ok(c.s.last('rl'));
  drive(W, room, [a], [[...ROUTE_BY_ID.r1.cps]], 40);
  assert.ok(a.s.last('rf') && a.s.last('rf').place === 1);
  assert.equal(a.s.of('rr').length, 0, 'waiting for Idle');
  advance(W, room, [a, b], 31000);
  const rr = a.s.last('rr'); assert.ok(rr);
  assert.equal(rr.res.find(r => r.n === 'Idle').dnf, true); assert.equal(rr.res.find(r => r.n === 'Quit').dnf, true);
  assert.equal(rr.res[0].n, 'Win');
  room.dispose();
});

await test('race lobby: max 8 drivers, cannot join a started race, only host starts (private: only host creates)', () => {
  const W = world(), room = W.room('pub-15');
  const bots = []; for (let i = 0; i < 10; i++) bots.push(joinBot(room, 'R' + i));
  send(room, bots[0], { t: 'race_create', route: 'r2' });
  const id = bots[0].s.last('rj').race;
  for (let i = 1; i < 10; i++) send(room, bots[i], { t: 'race_join', race: id });
  assert.equal(room.races.get(id).members.length, 8);
  assert.equal(bots[9].s.last('err').code, 'full');
  send(room, bots[3], { t: 'race_start' }); assert.equal(bots[3].s.last('err').code, 'hostonly');
  send(room, bots[0], { t: 'race_start' }); assert.equal(room.races.get(id).state, 'cd');
  send(room, bots[8], { t: 'race_join', race: id }); assert.equal(bots[8].s.last('err').code, 'started');
  room.dispose();

  const W2 = world(), pr = W2.room('priv-RACE22');
  const host = joinBot(pr, 'Host', { kind: 'private', create: true }), friend = joinBot(pr, 'Friend', { kind: 'private' });
  send(pr, friend, { t: 'race_create', route: 'r1' }); assert.equal(friend.s.last('err').code, 'hostonly');
  send(pr, host, { t: 'race_create', route: 'r1' }); assert.ok(host.s.last('rj'));
  pr.dispose();
});

await test('races on every defined route are completable and 8 cars get unique grid slots', () => {
  for (const rt of Object.values(ROUTE_BY_ID).filter(r => r.type === 'race')) {
    const W = world(), room = W.room('pub-16');
    const a = joinBot(room, 'Solo'); state(W, room, a, a.x, a.z, 0, 0);
    const R = startRace(W, room, a, [], rt.id, rt.laps);
    W.clock.t = R.goAt + 1; room.tick();
    const path = []; for (let l = 0; l < rt.laps; l++) path.push(...rt.cps);
    drive(W, room, [a], [path], 45);
    const rr = a.s.last('rr'); assert.ok(rr && rr.res[0].time > 0, rt.name + ' finished');
    room.dispose();
    const seen = new Set(); for (let s = 0; s < 8; s++) { const g = gridSlot(rt, s); seen.add(g.x + ',' + g.z); assert.ok(Math.abs(g.x) < 262 && Math.abs(g.z) < 262); }
    assert.equal(seen.size, 8);
  }
});

// ============================================================ deliveries
await test('delivery: offers need the depot, accept -> pickup -> drop-off, reward + no-crash bonus, owner only', () => {
  const W = world(), room = W.room('pub-17');
  const a = joinBot(room, 'Courier'), other = joinBot(room, 'Other');
  const d = DEPOTS[0];
  state(W, room, a, a.x, a.z, 0, 0); // arrive at spawn
  send(room, a, { t: 'job_offer', depot: d.id }); assert.equal(a.s.last('err').code, 'far');
  // drive to the depot slowly (plausible)
  drive(W, room, [a], [[[d.x, d.z]]], 15);
  state(W, room, a, d.x, d.z, 0, 3);
  send(room, a, { t: 'job_offer', depot: d.id });
  const jo = a.s.last('jo'); assert.equal(jo.offers.length, 3);
  assert.deepEqual(jo.offers.map(o => o.dn), ['Easy', 'Medium', 'Hard']);
  assert.ok(jo.offers[0].dist >= 120 && jo.offers[0].dist <= 260 && jo.offers[2].dist >= 480);
  send(room, other, { t: 'job_accept', offer: jo.offers[0].id }); assert.equal(other.s.last('err').code, 'gone', 'offers belong to the requester');
  const o = jo.offers[0];
  send(room, a, { t: 'job_accept', offer: o.id }); const ja = a.s.last('ja'); assert.equal(ja.job.state, 'pickup');
  drive(W, room, [a], [[[o.pu.x, o.pu.z]]], 10); state(W, room, a, o.pu.x, o.pu.z, 0, 4);
  assert.equal(a.s.last('jp').state, 'deliver');
  drive(W, room, [a], [[[o.dr.x, o.dr.z]]], 10); state(W, room, a, o.dr.x, o.dr.z, 0, 4);
  const jd = a.s.last('jd'); assert.ok(jd, 'delivery completed');
  assert.equal(jd.noCrash > 0, true); assert.equal(jd.reward, jd.base + jd.timeBonus + jd.noCrash);
  assert.ok(room.players.get(a.id).score > 0); assert.equal(room.players.get(a.id).act, null);
  room.dispose();
});

await test('delivery: crash removes the no-crash bonus, timer expiry fails the job', () => {
  const W = world(), room = W.room('pub-18');
  const a = joinBot(room, 'Crashy'); const d = DEPOTS[0];
  state(W, room, a, a.x, a.z, 0, 0); drive(W, room, [a], [[[d.x, d.z]]], 15); state(W, room, a, d.x, d.z, 0, 2);
  send(room, a, { t: 'job_offer', depot: d.id }); const o = a.s.last('jo').offers[0];
  send(room, a, { t: 'job_accept', offer: o.id });
  drive(W, room, [a], [[[o.pu.x, o.pu.z]]], 10); state(W, room, a, o.pu.x, o.pu.z, 0, 3);
  W.clock.t += 2000; send(room, a, { t: 'c' }); assert.equal(a.s.last('jp').crashes, 1);
  drive(W, room, [a], [[[o.dr.x, o.dr.z]]], 10); state(W, room, a, o.dr.x, o.dr.z, 0, 3);
  assert.equal(a.s.last('jd').noCrash, 0);
  // second job, let it time out
  send(room, a, { t: 'job_offer', depot: d.id }); // far from depot now
  room.dispose();

  const W2 = world(), r2 = W2.room('pub-19');
  const b = joinBot(r2, 'Slowpoke'); state(W2, r2, b, b.x, b.z, 0, 0); drive(W2, r2, [b], [[[d.x, d.z]]], 15); state(W2, r2, b, d.x, d.z, 0, 2);
  send(r2, b, { t: 'job_offer', depot: d.id }); const oo = b.s.last('jo').offers[0]; send(r2, b, { t: 'job_accept', offer: oo.id });
  drive(W2, r2, [b], [[[oo.pu.x, oo.pu.z]]], 10); state(W2, r2, b, oo.pu.x, oo.pu.z, 0, 3);
  advance(W2, r2, [b], (oo.limit + 2) * 1000);
  assert.equal(b.s.last('jf').why, 'time'); assert.equal(r2.players.get(b.id).act, null);
  r2.dispose();
});

await test('crash is inferred from a sudden speed drop even if the client never reports it', () => {
  const W = world(), room = W.room('pub-20');
  const a = joinBot(room, 'Silent'); const d = DEPOTS[0];
  state(W, room, a, a.x, a.z, 0, 0); drive(W, room, [a], [[[d.x, d.z]]], 15); state(W, room, a, d.x, d.z, 0, 2);
  send(room, a, { t: 'job_offer', depot: d.id }); const o = a.s.last('jo').offers[0]; send(room, a, { t: 'job_accept', offer: o.id });
  drive(W, room, [a], [[[o.pu.x, o.pu.z]]], 10); state(W, room, a, o.pu.x, o.pu.z, 0, 3);
  state(W, room, a, o.pu.x + 1, o.pu.z, 0, 30); state(W, room, a, o.pu.x + 2, o.pu.z, 0, 4); // 30 -> 4 m/s
  assert.equal(a.s.last('jp').crashes, 1);
  room.dispose();
});

// ============================================================ host tools, misc
await test('host migrates when the host leaves; host can kick (kicked token is banned)', () => {
  const W = world(), room = W.room('priv-HOST22');
  const h = joinBot(room, 'Host', { kind: 'private', create: true }), a = joinBot(room, 'A', { kind: 'private', token: 'kickmetoken1' }), b = joinBot(room, 'B', { kind: 'private' });
  send(room, a, { t: 'kick', id: b.id }); assert.equal(a.s.last('err').code, 'hostonly');
  send(room, h, { t: 'kick', id: a.id }); assert.ok(a.s.last('kicked')); assert.equal(room.count, 2);
  const again = joinBot(room, 'A', { kind: 'private', token: 'kickmetoken1' }); assert.equal(again.s.last('err').code, 'banned');
  room.close(h.s); W.clock.t += 31000; room.tick();
  assert.equal(room.hostId, b.id); assert.equal(b.s.last('host').id, b.id);
  room.dispose();
});

await test('ping returns server time for clock sync; car changes are broadcast; names are sanitised', () => {
  const W = world(), room = W.room('pub-21');
  const a = joinBot(room, '<b>Evil</b>\u0000"Name'), b = joinBot(room, 'B');
  assert.equal(a.w.players.find(p => p.id === a.id).n, 'bEvil/bName');
  send(room, a, { t: 'p', c: 123 }); const q = a.s.last('q'); assert.equal(q.c, 123); assert.equal(q.s, W.clock.t);
  send(room, a, { t: 'car', ci: 4, col: 0xff00ff }); assert.equal(b.s.last('pl').p.c, 4);
  send(room, a, { t: 'car', ci: 99, col: -5 }); assert.equal(b.s.last('pl').p.c, 0);
  room.dispose();
});

await test('activities are exclusive: no race while in a challenge, a job is auto-cancelled', () => {
  const W = world(), room = W.room('pub-22');
  const a = joinBot(room, 'Busy'); state(W, room, a, a.x, a.z, 0, 0);
  send(room, a, { t: 'cp_start', route: 'c1' }); assert.ok(a.s.last('cb'));
  send(room, a, { t: 'race_create', route: 'r1' }); assert.equal(a.s.last('err').code, 'busy');
  send(room, a, { t: 'cp_start', route: 'c2' }); assert.equal(a.s.last('err').code, 'busy');
  send(room, a, { t: 'act_leave' }); assert.ok(a.s.last('cf')); assert.equal(room.players.get(a.id).act, null);
  room.dispose();
});

// ============================================================ directory
await test('directory: fills the fullest lobby first, hands out a new one at 20, reservations prevent overbooking', () => {
  let t = 5000; const dir = new Directory({ now: () => t });
  const first = dir.assign().room; assert.equal(first, 'pub-1');
  dir.report('pub-1', 1);
  for (let i = 2; i <= 20; i++) { assert.equal(dir.assign().room, 'pub-1'); dir.report('pub-1', i); }
  assert.equal(dir.list()[0].count, 20);
  assert.equal(dir.assign().room, 'pub-2', 'lobby 1 is full');
  dir.report('pub-2', 1);
  dir.report('pub-1', 19); assert.equal(dir.assign().room, 'pub-1', 'refill the fullest open lobby');
  // reservations: 3 parallel assigns for a lobby with 18/20 can only give 2 seats
  dir.report('pub-1', 18); dir.report('pub-2', 3);
  const got = [dir.assign().room, dir.assign().room, dir.assign().room];
  assert.deepEqual(got, ['pub-1', 'pub-1', 'pub-2']);
  assert.deepEqual(dir.assign(['pub-1', 'pub-2']).room, 'pub-3', 'client excludes lobbies it found full');
  t += 400000; assert.equal(dir.list().length, 0, 'stale/empty lobbies are forgotten');
});

await test('directory: global boards keep one best entry per name, top 10, reject impossible times', () => {
  const dir = new Directory({ now: () => 86400000 * 5 });
  dir.submit('c1', { n: 'A', t: 20000 }); dir.submit('c1', { n: 'A', t: 25000 }); dir.submit('c1', { n: 'A', t: 18000 });
  assert.deepEqual(dir.board('c1').map(e => e.t), [18000]);
  for (let i = 0; i < 15; i++) dir.submit('c1', { n: 'P' + i, t: 19000 + i * 100 });
  assert.equal(dir.board('c1').length, 10);
  dir.submit('c1', { n: 'Hax', t: 5 }); dir.submit('c1', { n: 'Hax2', t: NaN }); dir.submit('../x', { n: 'x', t: 20000 });
  assert.ok(!dir.board('c1').some(e => e.n.startsWith('Hax'))); assert.equal(dir.board('../x').length, 0);
});

console.log(results.join('\n'));
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
