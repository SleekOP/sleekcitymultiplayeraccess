/* ===================== Sleek City Online (multiplayer layer) =====================
   Runs after the original game script and talks to it through its global variables
   (me0, yaw, vel, K, G, paused, startGame, endGame, ...). The original gameplay code only
   received a few tiny hook calls (window.MPG.*), see tools/build-client.mjs. */
(function () {
'use strict';
// If the game is hosted somewhere else than the multiplayer Worker (GitHub Pages, Netlify ...), put the
// Worker address here once, e.g. 'https://sleek-city-online.yourname.workers.dev'.
// Empty = same address the game was loaded from (Worker serves both) or http://localhost:8787 for file://.
const MP_SERVER_DEFAULT = '';
const RENDER_DELAY = 170;                    // ms, remote cars are drawn this far in the past (smooth interpolation)
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (ms, d = 1) => { ms = Math.max(0, ms); const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(d); };
const ord = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const stars = n => '\u2605'.repeat(n) + '\u2606'.repeat(3 - n);
const COL = { cp: 0x19e6d4, race: 0xff2bd6, finish: 0xffd23f, pick: 0xffb703, drop: 0x5cff8a, depot: 0x19e6d4 };

const M = {
  ws: null, st: 'off', want: null, roomId: null, you: 0, lobby: null, players: new Map(), hostId: 0, data: null,
  races: [], boards: {}, gb: {}, off: 0, rtts: [], rtt: 0, remotes: new Map(), inGame: false, intent: false,
  sentAt: 0, lastCi: -1, lastCol: -1, tab: 'players', panel: false, A: null, mk: null, depotMk: [], lastAsk: 0,
  rec: null, jobOpen: false, resOpen: false, cnt: '', goUntil: 0, sel: { route: 'r1', laps: 3 }, pingT: null, tries: 0, showList: !IS_T,
  listT: 0, createTries: 0, menuListAt: 0,
};
const snow = () => Date.now() + M.off;
const route = id => M.data && M.data.routes.find(r => r.id === id);
const lobbyShort = () => !M.lobby ? '' : M.lobby.kind === 'private' ? 'PRIVATE ' + M.lobby.code : 'LOBBY ' + M.lobby.id.replace('pub-', '#');

// ------------------------------------------------------------------ server address / identity
function serverBase() {
  let o = null;
  try { o = new URLSearchParams(location.search).get('server'); if (o) localStorage.setItem('sleekMpServer', o); else o = localStorage.getItem('sleekMpServer'); } catch (e) { /* */ }
  o = o || MP_SERVER_DEFAULT;
  if (!o) o = location.protocol === 'file:' ? 'http://localhost:8787' : location.origin;
  if (!/^(https?|wss?):\/\//.test(o)) o = 'https://' + o;
  return o.replace(/\/+$/, '');
}
const httpBase = () => serverBase().replace(/^ws/, 'http');
const wsBase = () => serverBase().replace(/^http/, 'ws');
function tok() {
  let t = null; try { t = sessionStorage.getItem('sleekMpTok'); } catch (e) { /* */ }
  if (!t) {
    t = ''; const a = new Uint8Array(12); (window.crypto || { getRandomValues: x => x.forEach((_, i) => x[i] = Math.random() * 256) }).getRandomValues(a);
    a.forEach(b => { t += b.toString(16).padStart(2, '0'); });
    try { sessionStorage.setItem('sleekMpTok', t); } catch (e) { /* */ }
  }
  return t;
}
const send = o => { if (M.ws && M.ws.readyState === 1) { try { M.ws.send(JSON.stringify(o)); } catch (e) { /* */ } } };

// ------------------------------------------------------------------ pause helpers (reuse the game's own `paused` flag)
const pauseOn = () => { paused = true; K.u = K.d = K.l = K.r = 0; try { hornOff(); } catch (e) { /* */ } };
const pauseOff = () => { if (!pauseO && !rotP && $('shop').classList.contains('hide') && !M.panel && !M.resOpen && !M.jobOpen) paused = false; };

// ------------------------------------------------------------------ connection
function setStatus(t, bad) { const e = $('olSt'); if (e) { e.textContent = t; e.style.color = bad ? '#ff8a94' : ''; } }
function setBusy(b) { ['olPub', 'olCreate', 'olJoin'].forEach(i => { const e = $(i); if (e) e.disabled = !!b; }); }

function connect(kind, o) {
  o = o || {}; M.intent = false; M.fatal = false; M.want = Object.assign({ kind }, o); M.st = 'connecting';
  if (M.ws) { try { M.ws.onclose = null; M.ws.onmessage = null; M.ws.close(); } catch (e) { /* */ } }
  setBusy(true); if (!M.inGame) setStatus('Connecting to ' + serverBase().replace(/^https?:\/\//, '') + ' ...');
  const qs = new URLSearchParams({ token: tok(), name: P.name || 'Player', car: CI, col: P.car });
  let path;
  if (kind === 'public') { path = '/ws/public'; if (o.room) qs.set('room', o.room); if (o.exclude && o.exclude.length) qs.set('exclude', o.exclude.join(',')); }
  else { path = '/ws/private/' + o.code; if (o.create) qs.set('create', '1'); }
  let ws; try { ws = new WebSocket(wsBase() + path + '?' + qs); } catch (e) { return connFail('Could not open a connection (' + e.message + ')'); }
  M.ws = ws; const mine = ws;
  clearTimeout(M.ct); M.ct = setTimeout(() => { if (M.ws === mine && M.st === 'connecting') { try { mine.close(); } catch (e) { /* */ } } }, 12000);
  ws.onmessage = e => { if (M.ws !== mine) return; let m; try { m = JSON.parse(e.data); } catch (x) { return; } onMsg(m); };
  ws.onclose = () => { if (M.ws !== mine) return; onClose(); };
  ws.onerror = () => {};
}

function onClose() {
  clearTimeout(M.ct); setBusy(false);
  if (M.intent || M.fatal) { M.fatal = false; return; }
  if (M.inGame) { if (!M.rec) M.rec = { n: 0 }; tryReconnect(); return; }
  connFail('Could not reach the game server. Check your connection and the server address (see DEPLOY.md).');
}
function connFail(msg) { M.st = 'off'; setBusy(false); if (M.inGame) leaveToMenu(msg); else setStatus(msg, true); }

function tryReconnect() {
  if (M.intent || !M.inGame) return;
  M.rec.n++;
  if (M.rec.n > 10) { leaveToMenu('Lost the connection to the lobby.'); return; }
  showNet('Connection lost. Reconnecting (' + M.rec.n + ')...');
  const w = M.want;
  setTimeout(() => { if (M.intent || !M.inGame) return; connect(w.kind, w.kind === 'public' ? { room: M.roomId } : { code: w.code }); }, Math.min(1000 * M.rec.n, 4000));
}
function showNet(t) { const e = $('mpNet'); if (!e) return; if (t) { e.textContent = t; e.classList.remove('hide'); } else e.classList.add('hide'); }

function handleFatal(m) {
  M.fatal = true; setBusy(false);
  const w = M.want || {};
  if (M.inGame) { leaveToMenu(m.code === 'banned' ? 'You were removed from this lobby.' : 'Could not rejoin the lobby (' + m.code + ').'); return; }
  if (m.code === 'full') {
    if (w.kind === 'public' && !w.room && M.tries < 6) { M.tries++; connect('public', { exclude: [...(w.exclude || []), m.room] }); return; }
    setStatus(w.kind === 'private' ? 'That private lobby is full (8 players).' : 'That lobby is full (20 players). Try "Find Public Lobby".', true);
  } else if (m.code === 'nolobby') setStatus('No private lobby with that code. Check the code, or the lobby may have closed.', true);
  else if (m.code === 'exists' && w.create && M.createTries < 4) { M.createTries++; createPrivate(); return; }
  else if (m.code === 'banned') setStatus('The host removed you from that lobby.', true);
  else setStatus('Could not join (' + m.code + ').', true);
}

async function createPrivate() {
  setBusy(true); setStatus('Creating a private lobby ...');
  try {
    const r = await fetch(httpBase() + '/api/create', { cache: 'no-store' }); const j = await r.json();
    connect('private', { code: j.code, create: true });
  } catch (e) { setBusy(false); setStatus('Could not reach the game server (' + serverBase() + ').', true); }
}
function joinPublic(room) { M.tries = 0; connect('public', room ? { room } : {}); }
function joinPrivate(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) { setStatus('Room codes have 6 letters/numbers (no 0, O, 1, I).', true); return; }
  connect('private', { code });
}

// ------------------------------------------------------------------ incoming messages
function onMsg(m) {
  switch (m.t) {
    case 'w': return onWelcome(m);
    case 'n': return onSnap(m);
    case 'q': return onPong(m);
    case 'err': if (!m.msg) return handleFatal(m); toast(m.msg, 2800); return;
    case 'join': M.players.set(m.p.id, m.p); toast(m.p.n + ' joined', 1800); return dirty();
    case 'leave': { const p = M.players.get(m.id); M.players.delete(m.id); dropRemote(m.id); if (p) toast(p.n + (m.why === 'kicked' ? ' was removed' : ' left'), 1800); return dirty(); }
    case 'pl': { const old = M.players.get(m.p.id); M.players.set(m.p.id, m.p); const r = M.remotes.get(m.p.id); if (r && (r.ci !== m.p.c || r.col !== m.p.k)) { dropRemote(m.p.id); } else if (r && old && old.n !== m.p.n) { /* rename not supported mid-session */ } return dirty(); }
    case 'host': M.hostId = m.id; if (M.lobby) M.lobby.host = m.id; { const p = M.players.get(m.id); if (p) toast((m.id === M.you ? 'You are' : p.n + ' is') + ' now the lobby host', 2500); } return dirty();
    case 'races': M.races = m.list; return dirty();
    case 'rb': toast('Position corrected by the server', 1500); tp({ x: m.x, z: m.z, y: m.y }); return;
    case 'kicked': leaveToMenu('The host removed you from the lobby.'); return;
    case 'dup': M.fatal = true; leaveToMenu('This player is now connected from another tab or device.'); return;
    case 'gb': M.gb[m.key] = m.top; return dirty(true);
    // challenge
    case 'cb': return onCB(m);
    case 'cp': if (M.A && M.A.type === 'cp') { M.A.idx = m.idx; cpSound(); setMarkers(); } return;
    case 'cd': return onCD(m);
    case 'cf': return onCF(m);
    // races
    case 'rj': M.A = { type: 'race', id: m.race, route: m.route, laps: m.laps, host: m.host, state: 'open', members: [], lap: 1, idx: 0, order: [], pos: 1 }; closePanel(); setMarkers(); toast('Race lobby joined. The host starts the race.', 2800); return dirty();
    case 'rm': if (M.A && M.A.type === 'race' && M.A.id === m.race) { M.A.members = m.members; if (m.host) M.A.host = m.host; } return dirty();
    case 'rg': return onRG(m);
    case 'rgo': if (M.A && M.A.type === 'race') { M.A.state = 'run'; M.A.goAt = Math.min(M.A.goAt, snow()); } return;
    case 'rs': return onRS(m);
    case 'rf': toast((m.id === M.you ? 'You finished ' + ord(m.place) + '!  ' + fmt(m.time, 2) : m.n + ' finished ' + ord(m.place)) + (m.pb && m.id === M.you ? '  \u2605 new best' : ''), 3200); if (m.id === M.you) { sfx.drop(); if (M.A) M.A.fin = m.time; } return;
    case 'rr': return onRR(m);
    case 'rl': if (M.A && M.A.type === 'race') { M.A = null; setMarkers(); } return dirty();
    case 'fs': toast('False start! +' + m.pen + ' s penalty', 2600); return;
    // jobs
    case 'jo': return onJO(m);
    case 'ja': M.A = { type: 'job', job: m.job, state: 'pickup' }; closeJob(); setMarkers(); toast('Job accepted: pick up the cargo at the yellow beam', 3500); return;
    case 'jp': if (M.A && M.A.type === 'job') { if (m.state === 'deliver') { M.A.job.state = 'deliver'; M.A.job.goAt = m.goAt; sfx.pick(); toast('Cargo loaded! Deliver it before the timer runs out', 3000); setMarkers(); } if (m.crashes !== undefined) M.A.job.crashes = m.crashes; } return;
    case 'jd': return onJD(m);
    case 'jf': if (M.A && M.A.type === 'job') { M.A = null; setMarkers(); toast(m.why === 'time' ? 'Delivery failed: out of time' : m.why === 'cancelled' ? 'Job cancelled' : 'Job ended: ' + m.why, 3200); } return;
  }
}

function onWelcome(m) {
  clearTimeout(M.ct); setBusy(false); M.st = 'in'; M.rec = null; M.fatal = false; showNet(null); M.createTries = 0;
  M.you = m.you; M.lobby = m.lobby; M.hostId = m.lobby.host; M.data = m.data; M.roomId = m.lobby.id;
  M.players = new Map(m.players.map(p => [p.id, p])); M.races = m.races || []; M.boards = m.boards || {};
  M.off = m.s - Date.now(); M.rtts = [];
  if (M.want && M.want.kind === 'private') M.want.code = m.lobby.code; M.want.create = false;
  if (!M.inGame) enterGame(m);
  else if (!m.resume) { toast('Rejoined ' + lobbyShort(), 2000); }
  else toast('Reconnected', 1500);
  M.sentAt = 0; M.lastCi = CI; M.lastCol = P.car;
  send({ t: 'p', c: performance.now() }); setTimeout(() => send({ t: 'p', c: performance.now() }), 300); setTimeout(() => send({ t: 'p', c: performance.now() }), 800);
  clearInterval(M.pingT); M.pingT = setInterval(() => send({ t: 'p', c: performance.now() }), 4000);
  if (m.act) restoreAct(m.act);
  dirty();
}

function restoreAct(a) {
  if (a.type === 'cp') { M.A = { type: 'cp', route: a.route, idx: a.idx, state: a.state, goAt: a.goAt, limit: a.limit }; }
  else if (a.type === 'job') M.A = { type: 'job', job: a.job, state: a.job.state };
  else if (a.type === 'race') M.A = { type: 'race', id: a.race, route: a.route, state: a.state, goAt: a.goAt, laps: 1, members: [], lap: 1, idx: 0, order: [], pos: 1 };
  setMarkers();
}

function enterGame(m) {
  document.body.classList.add('mp');
  startGame(true); G.mp = 1;
  tp(m.spawn);
  buildMarkers(); M.inGame = true; buildDepots();
  $('mpList').classList.toggle('hide', !M.showList);
  toast('Joined ' + lobbyShort() + ' \u00b7 ' + M.players.size + '/' + M.lobby.max + ' players \u00b7 press T for activities', 4800);
}

function tp(g) {
  me0.position.set(g.x, .06, g.z); yaw = g.y || 0; me0.rotation.y = yaw; vel.x = vel.z = 0; cy = yaw; yrS = 0; st = 0; vfS = 0; thS = 0; brS = 0;
  K.u = K.d = K.l = K.r = K.b = K.h = 0;
  cam.position.set(g.x - Math.sin(yaw) * 9, 3.6, g.z - Math.cos(yaw) * 9);
}

function leaveToMenu(msg) {
  M.intent = true; try { if (M.ws) M.ws.close(); } catch (e) { /* */ } M.ws = null; M.st = 'off';
  teardown();
  if (G) endGame(true);
  tab(6); if (msg) { toast(msg, 4000); setStatus(msg, true); }
}
function leaveLobby() { leaveToMenu('You left the lobby.'); setStatus('You left the lobby.'); }

function teardown() {
  clearInterval(M.pingT); clearTimeout(M.ct); showNet(null);
  for (const id of [...M.remotes.keys()]) dropRemote(id);
  M.A = null; setMarkers(); destroyDepots();
  M.inGame = false; M.rec = null; M.players = new Map(); M.races = [];
  M.panel = false; M.jobOpen = false; M.resOpen = false;
  ['mpPanel', 'mpJob', 'mpRes', 'mpBig'].forEach(i => { const e = $(i); if (e) e.classList.add('hide'); });
  document.body.classList.remove('mp'); pauseOff();
}
function onEnd() { if (M.inGame || M.ws) { M.intent = true; try { if (M.ws) M.ws.close(); } catch (e) { /* */ } M.ws = null; M.st = 'off'; teardown(); } }

// ------------------------------------------------------------------ clock sync
function onPong(m) {
  const rtt = performance.now() - m.c; if (!(rtt >= 0 && rtt < 5000)) return;
  M.rtt = M.rtt ? M.rtt * .6 + rtt * .4 : rtt;
  M.rtts.push({ rtt, off: m.s + rtt / 2 - Date.now() }); if (M.rtts.length > 8) M.rtts.shift();
  M.off = M.rtts.reduce((a, b) => (b.rtt < a.rtt ? b : a)).off;
}

// ------------------------------------------------------------------ remote players
function nameSprite(text, col) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
  x.fillStyle = 'rgba(7,11,26,.8)'; rr(x, 2, 8, 252, 48, 22); x.fill(); x.strokeStyle = hex(col); x.lineWidth = 3; x.stroke();
  x.fillStyle = '#fff'; let fs = 30; x.font = '700 ' + fs + 'px Rajdhani,Arial,sans-serif'; while (x.measureText(text).width > 215 && fs > 14) { fs -= 2; x.font = '700 ' + fs + 'px Rajdhani,Arial,sans-serif'; }
  x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 128, 33);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false, fog: false }));
  s.scale.set(6, 1.5, 1); return s;
}
function mkRemote(p) {
  const ci = p.c >= 0 && p.c < CARS.length ? p.c : 0;
  const car = makeCar(CARS[ci], p.k, false), spr = nameSprite(p.n, p.k); sc.add(spr);
  return { id: p.id, ci, col: p.k, car, spr, buf: [], name: p.n, pos: null, seen: performance.now() };
}
function dropRemote(id) { const r = M.remotes.get(id); if (!r) return; try { sc.remove(r.car.g); sc.remove(r.spr); if (r.spr.material.map) r.spr.material.map.dispose(); r.spr.material.dispose(); } catch (e) { /* */ } M.remotes.delete(id); }

function onSnap(m) {
  const now = performance.now();
  for (const row of m.p) {
    const id = row[0]; if (id === M.you) continue;
    let r = M.remotes.get(id);
    if (!r) { const pl = M.players.get(id); if (!pl) continue; r = mkRemote(pl); M.remotes.set(id, r); }
    r.seen = now;
    const t = m.s - (row[7] || 0), b = r.buf, last = b[b.length - 1];
    if (last && last.t >= t) continue;
    b.push({ t, x: row[1], z: row[2], y: row[3], v: row[4], f: row[5], w: row[6] });
    if (b.length > 24) b.shift();
  }
}
function sampleRemote(r, rt) {
  const b = r.buf, n = b.length; if (!n) return null;
  const e = b[n - 1];
  if (rt >= e.t) { const dt = Math.min(rt - e.t, 250) / 1000; return { x: e.x + Math.sin(e.y) * e.v * dt, z: e.z + Math.cos(e.y) * e.v * dt, y: e.y }; }
  for (let i = n - 1; i > 0; i--) {
    const a = b[i - 1], c = b[i];
    if (a.t <= rt) { const k = (rt - a.t) / Math.max(1, c.t - a.t); let dy = c.y - a.y; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); return { x: a.x + (c.x - a.x) * k, z: a.z + (c.z - a.z) * k, y: a.y + dy * k }; }
  }
  return { x: b[0].x, z: b[0].z, y: b[0].y };
}
const MAX_VIS = IS_PH ? 7 : 18, CULL2 = (IS_PH ? 190 : 280) * (IS_PH ? 190 : 280);   // phones draw fewer / closer remote cars
function updateRemotes() {
  const rt = snow() - RENDER_DELAY, now = performance.now(), cp0 = cam.position, cand = [];
  for (const r of M.remotes.values()) {
    const s = sampleRemote(r, rt); if (!s) continue;
    r.pos = s;
    const dx = s.x - cp0.x, dz = s.z - cp0.z, d2 = dx * dx + dz * dz;
    if (now - r.seen > 3000 || d2 > CULL2) { r.car.g.visible = r.spr.visible = false; continue; }
    cand.push([d2, r, s]);
  }
  if (cand.length > MAX_VIS) cand.sort((a, b) => a[0] - b[0]);
  cand.forEach(([d2, r, s], i) => {
    const vis = i < MAX_VIS; r.car.g.visible = r.spr.visible = vis; if (!vis) return;
    const y = gH(s.x, s.z);
    r.car.g.position.set(s.x, y, s.z); r.car.g.rotation.y = s.y; r.spr.position.set(s.x, y + 2.9, s.z);
    const k = Math.min(1, Math.sqrt(d2) / 60); r.spr.scale.set(6 * (1 + k * .4), 1.5 * (1 + k * .4), 1);
  });
}

// ------------------------------------------------------------------ world markers (checkpoints, depots, pickup/drop-off)
const dimRing = (col) => { const m = new THREE.Mesh(new THREE.TorusGeometry(5.6, .4, 8, 36), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: .95, depthWrite: false })); m.position.y = 5.8; m.visible = false; sc.add(m); return m; };
function buildMarkers() {
  if (M.mk) return;
  const mkOne = (h, op) => { const beam = mk2(COL.cp, h); beam.visible = false; beam.material.opacity = op; return { beam, ring: dimRing(COL.cp), op }; };
  M.mk = { a: mkOne(60, .38), b: mkOne(36, .2) };
}
function placeMarker(o, x, z, col, axisX) {
  o.beam.visible = o.ring.visible = true; o.beam.position.x = o.ring.position.x = x; o.beam.position.z = o.ring.position.z = z;
  o.beam.material.color.setHex(col); o.ring.material.color.setHex(col); o.ring.rotation.y = axisX ? Math.PI / 2 : 0;
}
function hideMarker(o) { o.beam.visible = o.ring.visible = false; }

function cpCol(rt, i) { return rt.type === 'race' ? (i === rt.cps.length - 1 ? COL.finish : COL.race) : (i === rt.cps.length - 1 ? COL.finish : COL.cp); }
function legAxis(rt, i) { const p = i > 0 ? rt.cps[i - 1] : (rt.circuit ? rt.cps[rt.cps.length - 1] : [rt.start.x, rt.start.z]), c = rt.cps[i]; return Math.abs(c[0] - p[0]) > Math.abs(c[1] - p[1]); }
function setMarkers() {
  if (!M.mk) return;
  const A = M.A; hideMarker(M.mk.a); hideMarker(M.mk.b);
  if (!A) return;
  if (A.type === 'cp' || (A.type === 'race' && (A.state === 'cd' || A.state === 'run'))) {
    const rt = route(A.route); if (!rt) return; const n = rt.cps.length, i = Math.min(A.idx, n - 1);
    placeMarker(M.mk.a, rt.cps[i][0], rt.cps[i][1], cpCol(rt, i), legAxis(rt, i));
    const j = i + 1; if (j < n) placeMarker(M.mk.b, rt.cps[j][0], rt.cps[j][1], cpCol(rt, j), legAxis(rt, j));
    else if (A.type === 'race' && rt.circuit && A.lap < A.laps) placeMarker(M.mk.b, rt.cps[0][0], rt.cps[0][1], cpCol(rt, 0), legAxis(rt, 0));
  } else if (A.type === 'job') {
    const j = A.job;
    if (j.state === 'pickup') { placeMarker(M.mk.a, j.pu.x, j.pu.z, COL.pick, false); placeMarker(M.mk.b, j.dr.x, j.dr.z, COL.drop, false); }
    else placeMarker(M.mk.a, j.dr.x, j.dr.z, COL.drop, false);
  }
}
function buildDepots() {
  destroyDepots();
  for (const d of M.data.depots) {
    const beam = mk2(COL.depot, 46); beam.position.x = d.x; beam.position.z = d.z; beam.material.opacity = .28;
    const ring = new THREE.Mesh(new THREE.RingGeometry(7, 8.2, 40), new THREE.MeshBasicMaterial({ color: COL.depot, transparent: true, opacity: .7, side: 2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8 }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(d.x, .09, d.z); sc.add(ring);
    const lab = label('DELIVERY JOBS', '#19e6d4', 256, 64); lab.scale.set(9, 2.25, 1); lab.position.set(d.x, 8.5, d.z); sc.add(lab);
    M.depotMk.push(beam, ring, lab);
  }
}
function destroyDepots() { for (const o of M.depotMk) sc.remove(o); M.depotMk = []; }

function target() {
  const A = M.A; if (!M.inGame || !A) return null;
  if (A.type === 'cp' || (A.type === 'race' && (A.state === 'cd' || A.state === 'run'))) {
    const rt = route(A.route); if (!rt) return null; const i = Math.min(A.idx, rt.cps.length - 1);
    return { x: rt.cps[i][0], z: rt.cps[i][1], c: cpCol(rt, i) };
  }
  if (A.type === 'job') { const j = A.job; return j.state === 'pickup' ? { x: j.pu.x, z: j.pu.z, c: COL.pick } : { x: j.dr.x, z: j.dr.z, c: COL.drop }; }
  return null;
}

// ------------------------------------------------------------------ activity events
function cpSound() { try { sfx.pick(); } catch (e) { /* */ } }
function onCB(m) {
  M.A = { type: 'cp', route: m.route, idx: 0, state: 'cd', goAt: m.goAt, limit: m.limit * 1000, grid: m.start };
  tp(m.start); closePanel(); closeRes(); setMarkers();
  toast(route(m.route).name + ': drive through the checkpoints in order', 3000);
}
function onRG(m) {
  const A = M.A; if (!A || A.type !== 'race') M.A = { type: 'race', members: [], lap: 1, idx: 0, order: [], pos: 1 };
  Object.assign(M.A, { id: m.race, route: m.route, laps: m.laps, state: 'cd', goAt: m.goAt, grid: m.pos, slot: m.slot, members: m.members, lap: 1, idx: 0, fin: null, order: [] });
  tp(m.pos); closePanel(); closeRes(); setMarkers();
  toast('Race starting from the grid. Lights out in a moment!', 3000);
}
function onRS(m) {
  const A = M.A; if (!A || A.type !== 'race' || A.id !== m.race) return;
  A.order = m.o; const i = m.o.findIndex(r => r[0] === M.you);
  if (i >= 0) { const prev = A.idx, prevLap = A.lap; A.pos = i + 1; A.lap = m.o[i][1]; A.idx = m.o[i][2]; if (A.idx !== prev || A.lap !== prevLap) { if (A.state === 'run') cpSound(); setMarkers(); } }
}
function nameOf(id) { const p = M.players.get(id); return p ? p.n : '?'; }

function onCD(m) {
  const rt = route(m.route); M.A = null; setMarkers(); sfx.drop(); flash('#2ecc71aa');
  fetchBoard(m.route);
  showRes('<h2>CHALLENGE COMPLETE</h2><div class="dnk" style="text-align:center">' + esc(rt.name).toUpperCase() + '</div>'
    + '<div class="mpbig">' + fmt(m.time, 2) + '</div>'
    + '<div style="text-align:center">' + (m.pb ? '<b style="color:var(--ac)">\u2605 Personal best in this lobby</b> &middot; ' : '') + 'Lobby rank <b>' + ord(m.rank) + '</b> of ' + m.top.length + '</div>'
    + boardHtml('Lobby best times', m.top, m.time) + '<div id="resGb">' + gbHtml(m.route) + '</div>'
    + '<div class="row2" style="margin-top:12px"><button class="go" data-a="rclose">Continue</button><button data-a="cp" data-r="' + m.route + '">Retry</button></div>');
}
function onCF(m) {
  if (M.A && M.A.type === 'cp') { M.A = null; setMarkers(); }
  if (m.why === 'quit') return;
  const msg = m.why === 'time' ? 'Time is up! You ran out of time.' : m.why === 'invalid movement' ? 'Challenge cancelled: the server rejected your movement (teleport / impossible speed).' : 'Challenge ended: ' + m.why;
  toast(msg, 4000);
  if (m.why === 'time') showRes('<h2>TIME UP</h2><p class="sub" style="text-align:center">' + esc(route(m.route).name) + ' &middot; you did not finish in time.</p><div class="row2"><button class="go" data-a="cp" data-r="' + m.route + '">Try again</button><button data-a="rclose">Close</button></div>');
}
function onRR(m) {
  const rt = route(m.route);
  if (M.A && M.A.type === 'race') { M.A = null; setMarkers(); }
  fetchBoard(m.route + ':' + m.laps);
  const myRow = m.res.find(r => r.id === M.you);
  if (myRow && !myRow.dnf) { sfx.drop(); }
  let h = '<h2>RACE RESULTS</h2><div class="dnk" style="text-align:center">' + esc(rt.name).toUpperCase() + (rt.circuit ? ' &middot; ' + m.laps + ' LAP' + (m.laps > 1 ? 'S' : '') : ' &middot; SPRINT') + '</div>';
  h += '<table style="margin-top:10px"><tr><th>#</th><th>Driver</th><th>Time</th></tr>' + m.res.map(r => '<tr' + (r.id === M.you ? ' style="background:#ffb70026;font-weight:800"' : '') + '><td>' + (r.dnf ? '-' : r.pos) + '</td><td>' + esc(r.n) + '</td><td>' + (r.dnf ? 'DNF' : fmt(r.time, 2)) + (r.pen ? ' <small>(+' + r.pen + 's penalty)</small>' : '') + '</td></tr>').join('') + '</table>';
  h += boardHtml('Lobby best times', m.top || [], myRow && myRow.time) + '<div id="resGb">' + gbHtml(m.route + ':' + m.laps) + '</div>';
  h += '<div class="row2" style="margin-top:12px"><button class="go" data-a="rclose">Back to free roam</button></div>';
  showRes(h);
}
function boardHtml(title, top, mine) {
  if (!top || !top.length) return '';
  return '<h3 style="margin-top:12px">' + title + '</h3><table>' + top.slice(0, 5).map((e, i) => '<tr' + (mine && e.t === mine ? ' style="color:var(--ac);font-weight:800"' : '') + '><td>' + (i + 1) + '</td><td>' + esc(e.n) + '</td><td>' + fmt(e.t, 2) + '</td></tr>').join('') + '</table>';
}
function gbHtml(key) { const t = M.gb[key]; return t && t.length ? boardHtml('Global top 5', t) : ''; }
async function fetchBoard(key) {
  try { const r = await fetch(httpBase() + '/api/board?key=' + encodeURIComponent(key), { cache: 'no-store' }); const j = await r.json(); M.gb[key] = j.top || []; dirty(true); } catch (e) { /* offline is fine */ }
}

function onJO(m) {
  if (!m.offers.length) { toast('You already have an active job', 2000); return; }
  M.jobOpen = true; pauseOn();
  const dep = M.data.depots.find(d => d.id === m.depot);
  $('mpJobBox').innerHTML = '<h2>\u{1F4E6} ' + esc(dep ? dep.n : 'Delivery') + '</h2><p class="sub" style="text-align:center">Pick a job. Collect the cargo at the yellow beam, then deliver it before the timer ends. Faster and crash-free pays more.</p>'
    + m.offers.map(o => '<div class="mpc"><h4>' + esc(o.dn) + ' &middot; ' + o.dist + ' m</h4><div class="m">Time limit <b>' + fmt(o.limit * 1000, 0) + '</b> &middot; Pay <b>$' + o.base + '</b> up to <b>$' + (o.base + Math.round(o.base * .5) + o.bonus) + '</b> (time bonus + $' + o.bonus + ' no-crash bonus)</div><button class="go" data-a="jacc" data-o="' + o.id + '">Accept</button></div>').join('')
    + '<div class="row2"><button data-a="jclose">Not now</button></div>';
  $('mpJob').classList.remove('hide');
}
function closeJob() { M.jobOpen = false; $('mpJob').classList.add('hide'); M.lastAsk = performance.now(); pauseOff(); }
function onJD(m) {
  const rewardFlash = () => { S.wallet += m.reward; saveS(); applyTime(); renderShop(); flash('#2ecc71aa'); sfx.drop(); };
  M.A = null; setMarkers(); rewardFlash();
  showRes('<h2>DELIVERY COMPLETE</h2><div class="dnk" style="text-align:center">' + esc(m.dn).toUpperCase() + ' JOB</div><div class="mpbig">+$' + m.reward + '</div>'
    + '<div id="dnStats" style="grid-template-columns:repeat(3,1fr)"><div><b>$' + m.base + '</b><span>Delivery</span></div><div><b>$' + m.timeBonus + '</b><span>Time bonus</span></div><div><b>' + (m.noCrash ? '$' + m.noCrash : '-') + '</b><span>' + (m.noCrash ? 'No-crash bonus' : m.crashes + ' crash' + (m.crashes > 1 ? 'es' : ''))
    + '</span></div></div><p class="sub" style="text-align:center">Delivered in ' + fmt(m.time, 1) + ' of ' + fmt(m.limit, 0) + '. Credits were added to your wallet.</p><div class="row2"><button class="go" data-a="rclose">Continue</button></div>');
}

// ------------------------------------------------------------------ overlays
function showRes(h) { $('mpResBox').innerHTML = h; $('mpRes').classList.remove('hide'); M.resOpen = true; pauseOn(); }
function closeRes() { M.resOpen = false; $('mpRes').classList.add('hide'); pauseOff(); }
function openPanel() { if (!M.inGame || M.resOpen || M.jobOpen) return; M.panel = true; pauseOn(); renderPanel(); $('mpPanel').classList.remove('hide'); if (M.tab === 'challenges' || M.tab === 'races') fetchGlobal(); }
function closePanel() { M.panel = false; $('mpPanel').classList.add('hide'); pauseOff(); }
let dirtyT = 0;
function dirty(quick) { if (!M.panel) return; clearTimeout(dirtyT); dirtyT = setTimeout(renderPanel, quick ? 30 : 150); }
let gAt = 0;
function fetchGlobal() { if (!M.data || performance.now() - gAt < 20000) return; gAt = performance.now(); M.data.routes.forEach(r => fetchBoard(r.type === 'race' ? r.id + ':' + r.laps : r.id)); }

function renderPanel() {
  if (!M.panel || !M.lobby) return;
  const L = M.lobby, amHost = M.hostId === M.you, A = M.A;
  const tabs = [['players', 'Players'], ['challenges', 'Challenges'], ['races', 'Races'], ['jobs', 'Deliveries']];
  let h = '<h2>\u{1F310} ' + (L.kind === 'private' ? 'PRIVATE LOBBY &middot; <span class="mpcode">' + esc(L.code) + '</span>' : 'PUBLIC LOBBY ' + esc(L.id.replace('pub-', '#'))) + '</h2>'
    + '<p class="sub" style="text-align:center;margin:0">' + M.players.size + '/' + L.max + ' players &middot; ' + (M.rtt ? Math.round(M.rtt) + ' ms' : '...') + (A ? ' &middot; <b style="color:var(--ac)">' + actName() + '</b>' : ' &middot; Free roam') + '</p>';
  h += '<div class="row2" style="margin:10px 0">' + (L.kind === 'private' ? '<button data-a="copyinv">Copy invite link</button><button data-a="copycode">Copy code</button>' : '') + '<button data-a="leave" style="border-color:#ff4d5e">Leave lobby</button></div>';
  h += '<div class="mptabs">' + tabs.map(t => '<button data-a="tab" data-t="' + t[0] + '"' + (M.tab === t[0] ? ' class="on"' : '') + '>' + t[1] + '</button>').join('') + '</div>';
  if (M.tab === 'players') h += playersHtml(amHost);
  else if (M.tab === 'challenges') h += challengesHtml();
  else if (M.tab === 'races') h += racesHtml(amHost);
  else h += jobsHtml();
  if (A) h += '<div class="row2" style="margin-top:10px"><button data-a="al">' + (A.type === 'race' ? 'Leave race' : A.type === 'job' ? 'Cancel delivery' : 'Quit challenge') + '</button></div>';
  h += '<div class="row2" style="margin-top:10px"><button class="go" data-a="pclose">Back to driving</button></div>';
  $('mpBox').innerHTML = h;
  const rs = $('mpRoute'); if (rs) { rs.value = M.sel.route; rs.onchange = () => { M.sel.route = rs.value; const r = route(rs.value); M.sel.laps = r.laps; renderPanel(); }; }
  const ls = $('mpLaps'); if (ls) { ls.value = M.sel.laps; ls.onchange = () => { M.sel.laps = +ls.value; }; }
}
function actName() {
  const A = M.A; if (!A) return '';
  if (A.type === 'cp') return 'Challenge: ' + route(A.route).name;
  if (A.type === 'race') return 'Race: ' + route(A.route).name;
  return 'Delivery job';
}
function playersHtml(amHost) {
  const list = [...M.players.values()].sort((a, b) => b.s - a.s || a.id - b.id);
  return '<div>' + list.map(p => '<div class="mprow"><i style="background:' + hex(p.k) + '"></i><b>' + esc(p.n) + '</b>' + (p.id === M.hostId ? ' <span title="Lobby host">\u{1F451}</span>' : '') + (p.id === M.you ? ' <small>(you)</small>' : '') + (p.a ? ' <small style="opacity:.6">reconnecting...</small>' : '') + '<span class="sp"></span><span>' + p.s + ' pts</span>'
    + (amHost && p.id !== M.you ? '<button style="padding:4px 8px" data-a="kick" data-id="' + p.id + '">Kick</button>' : '') + '</div>').join('') + '</div>'
    + '<p class="sub" style="font-size:14px">Points: challenges, race finishes and deliveries. Other cars are ghosts: you pass through each other so nobody can block or grief you.</p>';
}
function challengesHtml() {
  const busy = M.A && M.A.type !== 'job';
  return M.data.routes.filter(r => r.type === 'challenge').map(r => {
    const lb = (M.boards[r.id] || []).slice(0, 3), gb = (M.gb[r.id] || []).slice(0, 3);
    return '<div class="mpc"><h4>' + esc(r.name) + ' <span class="dif">' + stars(r.diff) + '</span></h4><div class="m">' + (r.lenM / 1000).toFixed(2) + ' km &middot; ' + r.cps.length + ' checkpoints &middot; limit ' + fmt(r.limit * 1000, 0) + '</div>'
      + (lb.length ? '<div class="m">Lobby: ' + lb.map((e, i) => (i + 1) + '. ' + esc(e.n) + ' ' + fmt(e.t, 2)).join(' &nbsp; ') + '</div>' : '')
      + (gb.length ? '<div class="m">Global: ' + gb.map((e, i) => (i + 1) + '. ' + esc(e.n) + ' ' + fmt(e.t, 2)).join(' &nbsp; ') + '</div>' : '')
      + '<button class="go" ' + (busy ? 'disabled ' : '') + 'data-a="cp" data-r="' + r.id + '">Start</button></div>';
  }).join('') + '<p class="sub" style="font-size:14px">You are placed on the start line, 3-2-1, then drive through every checkpoint in order. The server measures your time.</p>';
}
function racesHtml(amHost) {
  const A = M.A, L = M.lobby, inRace = A && A.type === 'race';
  let h = '';
  if (inRace) {
    const rt = route(A.route), rc = M.races.find(r => r.id === A.id), host = A.host === M.you || (L.kind === 'private' && amHost);
    h += '<div class="mpc"><h4>' + esc(rt.name) + (rt.circuit ? ' &middot; ' + A.laps + ' laps' : ' &middot; sprint') + '</h4><div class="m">Drivers (' + (A.members.length || (rc ? rc.n : 1)) + '/8): ' + (A.members.length ? A.members.map(m => esc(m.n)).join(', ') : 'you') + '</div>'
      + (A.state === 'open' ? (host ? '<button class="go" data-a="rstart">Start race</button>' : '<div class="m">Waiting for the host to start...</div>') : '<div class="m">Race in progress</div>') + '</div>';
  }
  const open = M.races.filter(r => r.state === 'open' && !(inRace && A.id === r.id));
  if (open.length) h += '<h3>Open races</h3>' + open.map(r => { const rt = route(r.route); return '<div class="mpc"><h4>' + esc(rt.name) + '</h4><div class="m">' + (rt.circuit ? r.laps + ' laps' : 'sprint') + ' &middot; host ' + esc(r.hn) + ' &middot; ' + r.n + '/8 drivers</div><button class="go" ' + (M.A ? 'disabled ' : '') + 'data-a="rjoin" data-race="' + r.id + '">Join race</button></div>'; }).join('');
  const canCreate = L.kind === 'public' || amHost;
  const routes = M.data.routes.filter(r => r.type === 'race'), cur = route(M.sel.route) && route(M.sel.route).type === 'race' ? route(M.sel.route) : routes[0];
  M.sel.route = cur.id;
  h += '<h3>Create a race</h3><div class="mpc">' + (canCreate ? '' : '<div class="m">Only the lobby host can create races in a private lobby. Join the host\'s race when it appears.</div>')
    + '<div class="row2"><select id="mpRoute" style="flex:2;padding:9px;border-radius:8px;background:#1d1745;color:#fff;border:1px solid #4b3d8f">' + routes.map(r => '<option value="' + r.id + '">' + esc(r.name) + ' ' + stars(r.diff) + ' (' + (r.lenM / 1000).toFixed(1) + ' km' + (r.circuit ? ' lap' : '') + ')</option>').join('') + '</select>'
    + (cur.circuit ? '<select id="mpLaps" style="flex:1;padding:9px;border-radius:8px;background:#1d1745;color:#fff;border:1px solid #4b3d8f">' + Array.from({ length: cur.maxLaps }, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + ' lap' + (i ? 's' : '') + '</option>').join('') + '</select>' : '') + '</div>'
    + '<button class="go" ' + (!canCreate || M.A ? 'disabled ' : '') + 'data-a="rcreate">Create race lobby (max 8)</button></div>'
    + '<p class="sub" style="font-size:14px">Everyone who joins is placed on the starting grid, then a shared 3-2-1-GO countdown starts. Finish order and times are decided by the server. Jumping the start costs 3 s.</p>';
  return h;
}
function jobsHtml() {
  const p = me0.position;
  let h = '<p class="sub">Drive slowly into a <b style="color:var(--cy)">cyan DELIVERY JOBS ring</b> to see jobs (easy, medium, hard). Collect the cargo, then deliver before the timer ends. Bonus for no crashes.</p>';
  if (M.A && M.A.type === 'job') { const j = M.A.job; h += '<div class="mpc"><h4>Active job &middot; ' + esc(j.dn) + '</h4><div class="m">' + (j.state === 'pickup' ? 'Pick up the cargo (yellow beam)' : 'Deliver to the green beam') + ' &middot; limit ' + fmt(j.limit * 1000, 0) + '</div></div>'; }
  h += M.data.depots.map(d => '<div class="mprow"><b>\u{1F4E6} ' + esc(d.n) + '</b><span class="sp"></span><span>' + Math.round(Math.hypot(d.x - p.x, d.z - p.z)) + ' m</span><button style="padding:4px 8px" data-a="wp" data-x="' + d.x + '" data-z="' + d.z + '">Waypoint</button></div>').join('');
  return h;
}

function panelClick(e) {
  const b = e.target.closest('[data-a]'); if (!b || b.disabled) return;
  const d = b.dataset, a = d.a;
  switch (a) {
    case 'tab': M.tab = d.t; renderPanel(); if (d.t === 'challenges' || d.t === 'races') fetchGlobal(); break;
    case 'pclose': closePanel(); break;
    case 'rclose': closeRes(); break;
    case 'leave': closePanel(); leaveLobby(); break;
    case 'cp': closeRes(); send({ t: 'cp_start', route: d.r }); break;
    case 'rcreate': send({ t: 'race_create', route: M.sel.route, laps: M.sel.laps }); break;
    case 'rjoin': send({ t: 'race_join', race: d.race }); break;
    case 'rstart': send({ t: 'race_start' }); closePanel(); break;
    case 'al': send({ t: 'act_leave' }); setTimeout(() => dirty(true), 200); break;
    case 'kick': send({ t: 'kick', id: +d.id }); break;
    case 'wp': closePanel(); setWP(+d.x, +d.z); break;
    case 'copyinv': copyText(inviteLink(), 'Invite link copied'); break;
    case 'copycode': copyText(M.lobby.code, 'Room code copied'); break;
    case 'jacc': send({ t: 'job_accept', offer: d.o }); break;
    case 'jclose': closeJob(); break;
  }
}
function inviteLink() {
  const L = M.lobby; let u = (location.protocol === 'file:' ? serverBase() + '/' : location.origin + location.pathname) + '?room=' + L.code;
  if (location.protocol !== 'file:' && serverBase() !== location.origin) u += '&server=' + encodeURIComponent(serverBase());
  return u;
}
function copyText(t, msg) {
  const done = () => toast(msg, 1800);
  try { navigator.clipboard.writeText(t).then(done).catch(() => prompt('Copy this:', t)); } catch (e) { prompt('Copy this:', t); }
}

// ------------------------------------------------------------------ per-frame hook (called at the start of every game frame)
function frame(dt) {
  if (!M.inGame) return;
  const t = snow(), A = M.A, pos = me0.position, now = performance.now();
  // frozen on the grid until GO
  if (A && A.goAt && t < A.goAt && ((A.type === 'cp' && A.state === 'cd') || (A.type === 'race' && A.state === 'cd')) && A.grid) {
    K.u = K.d = K.l = K.r = K.b = K.h = 0; vel.x = vel.z = 0; thS = 0; pos.x = A.grid.x; pos.z = A.grid.z; yaw = A.grid.y; me0.rotation.y = yaw; yrS = 0; st = 0;
  }
  if (A && A.type === 'cp' && A.state === 'cd' && t >= A.goAt) A.state = 'run';
  // big 3-2-1-GO text
  const cd = A && A.goAt && (A.state === 'cd') ? (A.goAt - t) / 1000 : null;
  let txt = '';
  if (cd !== null && cd > 0) txt = cd > 3 ? 'GET READY' : String(Math.ceil(cd));
  else if (A && A.goAt && t >= A.goAt && t - A.goAt < 900 && (A.type === 'cp' || A.type === 'race')) txt = 'GO!';
  if (txt !== M.cnt) {
    M.cnt = txt; const e = $('mpBig');
    if (txt) { e.textContent = txt; e.classList.remove('hide'); e.style.color = txt === 'GO!' ? '#5cff8a' : '#fff'; try { if (txt === 'GO!') tone(1320, .4, 'square', .16); else if (txt !== 'GET READY') tone(660, .14, 'square', .14); } catch (x) { /* */ } }
    else e.classList.add('hide');
  }
  // send my state
  if (M.ws && M.ws.readyState === 1) {
    const v = paused ? 0 : vfS, sp = Math.abs(v), iv = (sp > .4 || Math.abs(st) > .05) ? (sp > 6 ? 100 : 150) : 1000;
    if (now - M.sentAt >= iv) {
      M.sentAt = now;
      send({ t: 's', x: +pos.x.toFixed(2), z: +pos.z.toFixed(2), y: +yaw.toFixed(3), v: +v.toFixed(2), f: (HL ? 1 : 0) | ((K.d || K.h) ? 2 : 0), w: +st.toFixed(2) });
    }
    if (CI !== M.lastCi || P.car !== M.lastCol) { M.lastCi = CI; M.lastCol = P.car; send({ t: 'car', ci: CI, col: P.car }); }
  }
  // depot proximity -> job offers
  if (!A && !M.jobOpen && !M.panel && !M.resOpen && !paused && Math.abs(vfS) < 5 && now - M.lastAsk > 9000) {
    for (const d of M.data.depots) if (Math.hypot(pos.x - d.x, pos.z - d.z) < 12) { M.lastAsk = now; send({ t: 'job_offer', depot: d.id }); break; }
  }
  updateRemotes();
  // pulse the marker beams
  if (M.mk) { const p = .5 + .5 * Math.sin(now / 260); M.mk.a.beam.material.opacity = .28 + .16 * p; M.mk.b.beam.material.opacity = .14 + .06 * p; }
  M.listT -= dt; if (M.listT <= 0) { M.listT = 1; renderList(); }
}

function renderList() {
  if (!M.showList || !M.inGame) return;
  const L = [...M.players.values()].sort((a, b) => b.s - a.s || a.id - b.id), shown = L.slice(0, 6);
  $('mpList').innerHTML = shown.map(p => '<span style="color:' + hex(p.k) + '">\u25cf</span> ' + esc(p.n) + (p.id === M.hostId ? ' \u{1F451}' : '') + (p.a ? ' <small>(away)</small>' : '')).join('<br>') + (L.length > 6 ? '<br><small>+' + (L.length - 6) + ' more (T)</small>' : '');
}

// ------------------------------------------------------------------ HUD text and minimap
function hud() {
  const L = M.lobby, A = M.A, t = snow(), p = me0.position, rows = [];
  rows.push('\u{1F310} <b>' + lobbyShort() + '</b> &middot; ' + M.players.size + '/' + L.max + ' players' + (M.rtt ? ' &middot; ' + Math.round(M.rtt) + ' ms' : ''));
  if (!A) rows.push('Free roam &middot; <span style="opacity:.8">press T for activities</span>');
  else if (A.type === 'cp') {
    const rt = route(A.route), n = rt.cps.length, c = rt.cps[Math.min(A.idx, n - 1)], d = Math.round(Math.hypot(c[0] - p.x, c[1] - p.z));
    rows.push('<b>' + esc(rt.name) + '</b> &middot; checkpoint ' + Math.min(A.idx + 1, n) + '/' + n + ' &middot; ' + d + ' m');
    rows.push(t < A.goAt ? 'Get ready...' : '\u23F1 <b>' + fmt(A.limit - (t - A.goAt), 1) + '</b> left &middot; elapsed ' + fmt(t - A.goAt, 1));
  } else if (A.type === 'race') {
    const rt = route(A.route);
    if (A.state === 'open') rows.push('<b>Race lobby</b> &middot; ' + esc(rt.name) + ' &middot; ' + (A.members.length || 1) + '/8 drivers &middot; ' + (A.host === M.you ? 'press T to start' : 'waiting for host'));
    else {
      const n = rt.cps.length, c = rt.cps[Math.min(A.idx, n - 1)], d = Math.round(Math.hypot(c[0] - p.x, c[1] - p.z)), tot = A.order.length || A.members.length || 1;
      rows.push('<b>' + ord(A.pos || 1) + '</b> of ' + tot + ' &middot; ' + esc(rt.name) + (rt.circuit ? ' &middot; lap ' + Math.min(A.lap, A.laps) + '/' + A.laps : '') + ' &middot; ' + d + ' m to ' + (A.idx >= n - 1 ? 'finish' : 'gate'));
      rows.push(t < A.goAt ? 'Starting grid...' : (A.fin ? 'Finished ' + fmt(A.fin, 2) : '\u23F1 ' + fmt(t - A.goAt, 1)));
    }
  } else if (A.type === 'job') {
    const j = A.job, tg = j.state === 'pickup' ? j.pu : j.dr, d = Math.round(Math.hypot(tg.x - p.x, tg.z - p.z));
    rows.push('<b>' + esc(j.dn) + ' delivery</b> &middot; ' + (j.state === 'pickup' ? 'pick up cargo ' : 'deliver ') + d + ' m');
    if (j.state === 'deliver') rows.push('\u23F1 <b>' + fmt(j.limit * 1000 - (t - j.goAt), 1) + '</b> left' + (j.crashes ? ' &middot; ' + j.crashes + ' crash' + (j.crashes > 1 ? 'es' : '') : ' &middot; no crashes yet'));
    else rows.push('Time limit starts when you pick up the cargo');
  }
  return rows.join('<br>');
}

function mapHook(c, toS, u, big, edge, fs) {
  if (!M.inGame) return;
  const W = c.canvas.width, inside = (x, y, k) => Math.hypot(x - W / 2, y - W / 2) <= W / 2 - u * k;
  for (const d of M.data.depots) { const [x, y] = toS(d.x, d.z); if (!big && !inside(x, y, 1.5)) continue; mPoi(c, x, y, u * .85, '\u{1F4E6}'); if (big) mTag(c, x, y + u * 1.9, d.n, fs, '#19e6d4'); }
  for (const r of M.remotes.values()) {
    if (!r.pos) continue; const [x, y] = toS(r.pos.x, r.pos.z); if (!big && !inside(x, y, 1)) continue;
    c.save(); c.fillStyle = hex(r.col); c.strokeStyle = '#fff'; c.lineWidth = u * .18; c.beginPath(); c.arc(x, y, u * .62, 0, 7); c.fill(); c.stroke(); c.restore();
    if (big) mTag(c, x, y + u * 1.6, r.name, fs, hex(r.col));
  }
  const A = M.A;
  if (A) {
    const draw = (x0, z0, col, k, label) => { const hc = hex(col), [x, y, e] = edge(x0, z0, hc); if (!e) { mFlag(c, x, y, u * k, hc); if (big && label) mTag(c, x, y + u * 1.1, label, fs, hc); } };
    if (A.type === 'job') { const j = A.job; if (j.state === 'pickup') { draw(j.pu.x, j.pu.z, COL.pick, 1, 'PICKUP'); draw(j.dr.x, j.dr.z, COL.drop, .7, 'DROP-OFF'); } else draw(j.dr.x, j.dr.z, COL.drop, 1, 'DROP-OFF'); }
    else if ((A.type === 'cp' || (A.type === 'race' && A.state !== 'open')) && route(A.route)) {
      const rt = route(A.route), i = Math.min(A.idx, rt.cps.length - 1);
      draw(rt.cps[i][0], rt.cps[i][1], cpCol(rt, i), 1, i === rt.cps.length - 1 ? 'FINISH' : 'CP ' + (i + 1));
      if (i + 1 < rt.cps.length) draw(rt.cps[i + 1][0], rt.cps[i + 1][1], cpCol(rt, i + 1), .65, '');
    }
  }
}

// ------------------------------------------------------------------ main menu (Online tab)
async function refreshLobbies() {
  const box = $('olList'); if (!box) return; M.menuListAt = performance.now();
  try {
    const r = await fetch(httpBase() + '/api/lobbies', { cache: 'no-store' }); const j = await r.json();
    if (!M.inGame && $('olSt') && !$('olSt').dataset.sticky) setStatus('Server online \u2713  (' + serverBase().replace(/^https?:\/\//, '') + ')');
    box.innerHTML = j.lobbies.length ? j.lobbies.map(l => '<div class="mprow"><b>Public Lobby #' + l.n + '</b><span class="sp"></span><span>' + l.count + '/' + l.max + ' players</span><button style="padding:6px 12px" data-ol="' + l.id + '"' + (l.count >= l.max ? ' disabled' : '') + '>' + (l.count >= l.max ? 'Full' : 'Join') + '</button></div>').join('') : '<p class="sub">No public lobbies are running right now. Press <b>Find Public Lobby</b> to start one.</p>';
  } catch (e) { setStatus('Cannot reach the multiplayer server at ' + serverBase() + '. See DEPLOY.md (or run "node dev-server.js" for local testing).', true); box.innerHTML = ''; }
}
function menuOpen() {
  $('olName').value = P.name; refreshLobbies();
  const sv = $('olSrv'); if (sv) sv.value = serverBase();
}
function initMenu() {
  $('olName').oninput = e => { P.name = e.target.value.slice(0, 16) || 'Player'; save(); $('pname').value = e.target.value; };
  $('olPub').onclick = () => joinPublic();
  $('olCreate').onclick = () => { M.createTries = 0; createPrivate(); };
  $('olJoin').onclick = () => joinPrivate($('olCode').value);
  $('olCode').onkeydown = e => { if (e.key === 'Enter') joinPrivate($('olCode').value); e.stopPropagation(); };
  $('olRef').onclick = refreshLobbies;
  $('olList').onclick = e => { const b = e.target.closest('[data-ol]'); if (b && !b.disabled) joinPublic(b.dataset.ol); };
  $('onlineBtn').onclick = () => tab(6);
  $('olSrvSet').onclick = () => { const v = $('olSrv').value.trim(); try { if (v) localStorage.setItem('sleekMpServer', v); else localStorage.removeItem('sleekMpServer'); } catch (e) { /* */ } setStatus('Server address saved.'); refreshLobbies(); };
  $('mpPanel').addEventListener('click', panelClick); $('mpJob').addEventListener('click', panelClick); $('mpRes').addEventListener('click', panelClick);
  $('bMp').onclick = () => M.panel ? closePanel() : openPanel();
  $('pLeave').onclick = () => { closePause(); leaveLobby(); };
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.repeat || !M.inGame) return;
    if (e.code === 'KeyT') { M.panel ? closePanel() : openPanel(); e.preventDefault(); }
    else if (e.code === 'KeyL') { M.showList = !M.showList; $('mpList').classList.toggle('hide', !M.showList); renderList(); }
    else if (e.code === 'Escape' && (M.panel || M.jobOpen || M.resOpen)) { if (M.panel) closePanel(); else if (M.jobOpen) closeJob(); else closeRes(); e.stopImmediatePropagation(); }
  }, true);
  try {
    const q = new URLSearchParams(location.search), code = (q.get('room') || '').toUpperCase();
    if (/^[A-HJ-NP-Z2-9]{6}$/.test(code)) { $('olCode').value = code; tab(6); setStatus('Invite found: press "Join" to enter private lobby ' + code + '.'); $('olSt').dataset.sticky = 1; }
  } catch (e) { /* */ }
}

window.MPG = { frame, target, hud, on: () => M.inGame, crash: () => send({ t: 'c' }), onEnd, map: mapHook, menuOpen };
window.MPG._state = M; window.MPG._onMsg = onMsg; // handy for debugging in the browser console
initMenu();
})();
