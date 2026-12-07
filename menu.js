/* ===================== Sleek City: cinematic start screen =====================
   A light 2D-canvas scene behind the main menu: layered night skyline with parallax, wet road with
   reflections and live traffic with headlights. Pre-rendered layers + sprites, 30 fps on phones,
   paused while the game runs, the tab is hidden or the Garage preview is shown. */
(function () {
'use strict';
const cv = document.getElementById('bgc'), menu = document.getElementById('menu');
if (!cv || !menu) return;
const PH = matchMedia('(pointer:coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ctx = cv.getContext('2d', { alpha: false });
const FRAME_MS = PH ? 33 : 0;
const mul = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const rnd = (a, b) => a + Math.random() * (b - a);
const NEON = ['#19e6d4', '#ff2bd6', '#ffb703', '#7a5cff', '#ff5a5f', '#5cff8a', '#4dd2ff'];
const CARCOL = [0xe63946, 0xffb703, 0x19e6d4, 0x3a86ff, 0xb967ff, 0xff4d9d, 0xf1f1f1, 0x5cff8a, 0xff8a3d, 0x2b2f42];

let W = 0, H = 0, D = 1, portrait = false, horizon = 0, roadTop = 0, roadBot = 0, laneBase = [0, 0];
let sky, far, mid, props, road, vig, glowC, glowR, glowW, beam, streak;
let cars = [], hero = null, heroCol = -1, lastT = 0, lastDraw = 0, t = 0, speedK = 1, raf = 0, rsT = 0;

const mk = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(2, Math.ceil(w * D)); c.height = Math.max(2, Math.ceil(h * D)); const g = c.getContext('2d'); g.scale(D, D); c.g = g; c.lw = w; c.lh = h; return c; };
const hex2 = n => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const mix = (n, k) => { const [r, g, b] = hex2(n); const f = k < 0 ? 0 : 255, a = Math.abs(k); return 'rgb(' + Math.round(r + (f - r) * a) + ',' + Math.round(g + (f - g) * a) + ',' + Math.round(b + (f - b) * a) + ')'; };

function radial(r, rgba) { const c = mk(r * 2, r * 2), g = c.g.createRadialGradient(r, r, 0, r, r, r); g.addColorStop(0, rgba[0]); g.addColorStop(1, rgba[1]); c.g.fillStyle = g; c.g.fillRect(0, 0, r * 2, r * 2); return c; }

// ---------------------------------------------------------------- static layers
function buildSky() {
  sky = mk(W, H); const g = sky.g;
  const gr = g.createLinearGradient(0, 0, 0, horizon + 4);
  gr.addColorStop(0, '#04061a'); gr.addColorStop(.5, '#100c38'); gr.addColorStop(.82, '#3a1570'); gr.addColorStop(1, '#8a2a86');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  const hz = g.createRadialGradient(W * .72, horizon, 0, W * .72, horizon, Math.max(W, H) * .55);
  hz.addColorStop(0, 'rgba(255,90,170,.40)'); hz.addColorStop(1, 'rgba(255,90,170,0)'); g.fillStyle = hz; g.fillRect(0, 0, W, horizon + 4);
  const r = mul(11);
  for (let i = 0; i < (PH ? 50 : 110); i++) { g.globalAlpha = .15 + r() * .7; g.fillStyle = '#fff'; const s = .5 + r() * 1.1; g.fillRect(r() * W, r() * horizon * .75, s, s); }
  g.globalAlpha = 1;
  const mx = W * (portrait ? .78 : .84), my = horizon * (portrait ? .24 : .26), mr = Math.min(W, H) * (portrait ? .07 : .055);
  const mg = g.createRadialGradient(mx, my, mr * .6, mx, my, mr * 4.2); mg.addColorStop(0, 'rgba(190,170,255,.45)'); mg.addColorStop(1, 'rgba(190,170,255,0)');
  g.fillStyle = mg; g.fillRect(mx - mr * 5, my - mr * 5, mr * 10, mr * 10);
  g.fillStyle = '#e9e4ff'; g.beginPath(); g.arc(mx, my, mr, 0, 7); g.fill();
  g.fillStyle = 'rgba(120,100,190,.35)'; g.beginPath(); g.arc(mx - mr * .3, my - mr * .2, mr * .22, 0, 7); g.arc(mx + mr * .35, my + mr * .3, mr * .15, 0, 7); g.fill();
}

function building(g, b, off, o) {
  const x = b.x + off, y = o.h - b.bh, r = mul(b.seed);
  const gr = g.createLinearGradient(0, y, 0, o.h); gr.addColorStop(0, o.c1); gr.addColorStop(1, o.c2);
  g.fillStyle = gr; g.fillRect(x, y, b.w, b.bh);
  if (o.windows) {
    const cw = o.cell, chh = o.cell * 1.35;
    for (let yy = y + 8; yy < o.h - 6; yy += chh) for (let xx = x + 5; xx < x + b.w - cw; xx += cw * 1.7) {
      if (r() < o.lit) { g.globalAlpha = .35 + r() * .55; g.fillStyle = r() < .72 ? '#ffd98a' : (r() < .5 ? '#7ff3ff' : '#ff8fe8'); g.fillRect(xx, yy, cw, chh * .62); }
    }
    g.globalAlpha = 1;
  }
  if (o.neon && b.neon) { g.strokeStyle = b.neon; g.globalAlpha = .22; g.lineWidth = 5; g.strokeRect(x + 1, y + 1, b.w - 2, 4); g.globalAlpha = .95; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x, y + 1); g.lineTo(x + b.w, y + 1); g.stroke(); g.globalAlpha = 1; }
  if (b.ant) { g.strokeStyle = o.c1; g.lineWidth = 1.5; g.beginPath(); g.moveTo(x + b.w * .5, y); g.lineTo(x + b.w * .5, y - b.ant); g.stroke(); g.fillStyle = '#ff3b4d'; g.beginPath(); g.arc(x + b.w * .5, y - b.ant, 2, 0, 7); g.fill(); }
}
function skyline(tileW, o) {
  const c = mk(tileW, o.h), g = c.g, r = mul(o.seed); const list = [];
  let x = -r() * 30; while (x < tileW) { const w = o.minW + r() * (o.maxW - o.minW), bh = o.minH + r() * (o.maxH - o.minH); list.push({ x, w, bh, seed: Math.floor(r() * 1e9), neon: r() < .32 ? NEON[Math.floor(r() * NEON.length)] : null, ant: r() < .22 ? 12 + r() * 22 : 0 }); x += w + r() * o.gap; }
  for (const b of list) { building(g, b, 0, o); if (b.x + b.w > tileW) building(g, b, -tileW, o); }
  const hz = g.createLinearGradient(0, 0, 0, o.h); hz.addColorStop(0, 'rgba(110,40,140,0)'); hz.addColorStop(1, 'rgba(140,45,150,' + o.haze + ')'); g.fillStyle = hz; g.fillRect(0, 0, tileW, o.h);
  return c;
}
function buildProps(tileW) {
  const c = mk(tileW, 150), g = c.g, gap = Math.max(210, W * .2); const n = Math.ceil(tileW / gap);
  for (let i = 0; i < n; i++) {
    const x = i * gap + gap * .5, top = 24, base = 150;
    g.strokeStyle = '#0b0b24'; g.lineWidth = 4; g.beginPath(); g.moveTo(x, base); g.lineTo(x, top); g.quadraticCurveTo(x, top - 8, x + 20, top - 8); g.stroke();
    g.fillStyle = '#ffd98a'; g.fillRect(x + 14, top - 10, 14, 5);
    const gl = g.createRadialGradient(x + 22, top - 5, 0, x + 22, top - 5, 70); gl.addColorStop(0, 'rgba(255,214,140,.55)'); gl.addColorStop(1, 'rgba(255,214,140,0)');
    g.globalCompositeOperation = 'lighter'; g.fillStyle = gl; g.fillRect(x - 60, top - 80, 160, 160); g.globalCompositeOperation = 'source-over';
  }
  return c;
}
function buildRoad() {
  const rh = roadBot - roadTop; road = mk(W, rh + 2); const g = road.g;
  g.fillStyle = '#17153a'; g.fillRect(0, 0, W, rh * .08);
  const a = g.createLinearGradient(0, rh * .08, 0, rh); a.addColorStop(0, '#181640'); a.addColorStop(.35, '#0e0d29'); a.addColorStop(1, '#070716');
  g.fillStyle = a; g.fillRect(0, rh * .08, W, rh);
  g.fillStyle = '#19e6d4'; g.globalAlpha = .7; g.fillRect(0, rh * .08, W, 2); g.globalAlpha = .12; g.fillRect(0, rh * .08 + 2, W, 5); g.globalAlpha = 1;
  // wet sheen: soft coloured light pools
  g.globalCompositeOperation = 'lighter'; const r = mul(5);
  for (let i = 0; i < 7; i++) { const x = r() * W, y = rh * (.25 + r() * .7), rr = 60 + r() * 140; const gl = g.createRadialGradient(x, y, 0, x, y, rr); const c = i % 2 ? '255,43,214' : '25,230,212'; gl.addColorStop(0, 'rgba(' + c + ',.10)'); gl.addColorStop(1, 'rgba(' + c + ',0)'); g.fillStyle = gl; g.save(); g.translate(x, y); g.scale(1, .28); g.translate(-x, -y); g.fillRect(x - rr, y - rr, rr * 2, rr * 2); g.restore(); }
  g.globalCompositeOperation = 'source-over';
}

// ---------------------------------------------------------------- car sprites (side view, facing right)
const KINDS = {
  sport: [70, 92, 150, 64, 250, 64, 318, 86, 394, 100],
  sedan: [60, 84, 118, 54, 262, 54, 318, 80, 394, 98],
  hatch: [70, 80, 110, 54, 250, 54, 320, 82, 394, 98],
  suv: [40, 70, 70, 48, 290, 48, 340, 76, 396, 96],
  van: [30, 52, 40, 42, 310, 42, 350, 78, 396, 94],
};
const SPR = PH ? 1.5 : 2, spriteCache = new Map();
function carSprite(col, kind) {
  const key = col + kind; if (spriteCache.has(key)) return spriteCache.get(key);
  const c = document.createElement('canvas'); c.width = 420 * SPR; c.height = 150 * SPR; const g = c.getContext('2d'); g.scale(SPR, SPR);
  const [dx, dy, rrx, rry, rfx, rfy, hx, hy, nx, ny] = KINDS[kind], by = 118;
  g.fillStyle = 'rgba(0,0,0,.5)'; g.beginPath(); g.ellipse(210, 129, 190, 7, 0, 0, 7); g.fill();
  const body = () => { g.beginPath(); g.moveTo(22, by); g.lineTo(18, 100); g.quadraticCurveTo(20, dy + 4, dx, dy); g.bezierCurveTo(dx + (rrx - dx) * .35, dy, rrx - 22, rry + 2, rrx, rry); g.lineTo(rfx, rfy); g.bezierCurveTo(rfx + (hx - rfx) * .55, rfy, hx - 36, hy - 2, hx, hy); g.lineTo(nx - 6, ny - 4); g.quadraticCurveTo(nx + 6, ny, nx + 2, by - 10); g.lineTo(nx, by); g.closePath(); };
  body(); const bg = g.createLinearGradient(0, rry, 0, by); bg.addColorStop(0, mix(col, .28)); bg.addColorStop(.55, mix(col, 0)); bg.addColorStop(1, mix(col, -.5)); g.fillStyle = bg; g.fill();
  g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 1.5; g.stroke();
  g.fillStyle = 'rgba(0,0,0,.34)'; g.fillRect(40, by - 11, 350, 11);
  const belt = Math.max(dy, hy) + 5, wg = g.createLinearGradient(0, rry, 0, belt); wg.addColorStop(0, '#7fa7d8'); wg.addColorStop(.5, '#1b2a55'); wg.addColorStop(1, '#0b1030');
  g.beginPath(); g.moveTo(rrx - 28, belt); g.lineTo(rrx + 3, rry + 7); g.lineTo(rfx - 3, rfy + 7); g.lineTo(hx - 14, belt); g.closePath(); g.fillStyle = wg; g.fill();
  g.strokeStyle = 'rgba(8,10,30,.9)'; g.lineWidth = 3; g.beginPath(); g.moveTo((rrx + rfx) / 2, rry + 6); g.lineTo((rrx + rfx) / 2 + 2, belt); g.stroke();
  g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(rrx - 6, belt + 1); g.lineTo(nx - 20, belt + 1); g.stroke();
  for (const wx of [98, 322]) {
    g.fillStyle = '#05050c'; g.beginPath(); g.arc(wx, 106, 28, Math.PI, 0); g.lineTo(wx + 28, by + 2); g.lineTo(wx - 28, by + 2); g.closePath(); g.fill();
    g.fillStyle = '#0a0a12'; g.beginPath(); g.arc(wx, 106, 22, 0, 7); g.fill();
    const rg = g.createRadialGradient(wx - 3, 103, 1, wx, 106, 13); rg.addColorStop(0, '#f2f4ff'); rg.addColorStop(1, '#6a7094'); g.fillStyle = rg; g.beginPath(); g.arc(wx, 106, 12, 0, 7); g.fill();
    g.strokeStyle = '#2a2d45'; g.lineWidth = 2; for (let k = 0; k < 5; k++) { const a = k * Math.PI * 2 / 5 + .4; g.beginPath(); g.moveTo(wx, 106); g.lineTo(wx + Math.cos(a) * 11, 106 + Math.sin(a) * 11); g.stroke(); }
    g.fillStyle = '#121320'; g.beginPath(); g.arc(wx, 106, 3, 0, 7); g.fill();
  }
  g.fillStyle = '#fff6c8'; g.fillRect(nx - 12, ny - 1, 11, 6); g.fillStyle = '#ff2b3d'; g.fillRect(19, 94, 8, 6);
  const s = { c, w: 420, h: 150, front: nx, rear: 20, ly: ny + 2, gy: 128 }; spriteCache.set(key, s); if (spriteCache.size > 40) spriteCache.delete(spriteCache.keys().next().value); return s;
}

// ---------------------------------------------------------------- scene setup
function layout() {
  W = innerWidth; H = innerHeight; D = Math.min(devicePixelRatio || 1, PH ? 1.25 : 1.75);
  cv.width = Math.round(W * D); cv.height = Math.round(H * D);
  portrait = H > W * 1.05;
  if (portrait) { horizon = H * .30; roadTop = H * .30; roadBot = H * .45; } else { horizon = H * .58; roadTop = H * .58; roadBot = H; }
  const rh = roadBot - roadTop; laneBase = [roadTop + rh * (portrait ? .42 : .43), roadTop + rh * (portrait ? .86 : .88)];
  speedK = Math.max(.55, Math.min(1.4, W / 1280));
  buildSky();
  const farH = Math.max(80, horizon * (portrait ? .62 : .5)), midH = Math.max(100, horizon * (portrait ? .78 : .7));
  far = skyline(Math.max(W * 1.4, 900), { seed: 3, h: farH, minW: 22, maxW: 54, minH: farH * .35, maxH: farH * .95, gap: 6, c1: '#1c1050', c2: '#2a1466', windows: true, cell: 3, lit: .32, neon: false, haze: .5 });
  mid = skyline(Math.max(W * 1.6, 1100), { seed: 8, h: midH, minW: 34, maxW: 90, minH: midH * .3, maxH: midH * .98, gap: 10, c1: '#0e0a33', c2: '#190f46', windows: true, cell: 4, lit: .42, neon: true, haze: .3 });
  props = buildProps(Math.max(W * 1.6, 1100));
  buildRoad();
  vig = mk(W, H); const vg = vig.g.createRadialGradient(W / 2, H * .55, Math.min(W, H) * .35, W / 2, H * .55, Math.max(W, H) * .8); vg.addColorStop(0, 'rgba(2,3,12,0)'); vg.addColorStop(1, 'rgba(2,3,12,.55)'); vig.g.fillStyle = vg; vig.g.fillRect(0, 0, W, H);
  glowC = radial(60, ['rgba(255,244,200,.85)', 'rgba(255,244,200,0)']); glowR = radial(50, ['rgba(255,40,60,.8)', 'rgba(255,40,60,0)']);
  beam = mk(300, 110); const bg = beam.g.createLinearGradient(0, 0, 300, 0); bg.addColorStop(0, 'rgba(255,246,200,.5)'); bg.addColorStop(1, 'rgba(255,246,200,0)');
  beam.g.fillStyle = bg; beam.g.beginPath(); beam.g.moveTo(0, 48); beam.g.lineTo(300, 0); beam.g.lineTo(300, 110); beam.g.lineTo(0, 62); beam.g.closePath(); beam.g.fill();
  streak = mk(240, 6); const sg = streak.g.createLinearGradient(0, 0, 240, 0); sg.addColorStop(0, 'rgba(25,230,212,0)'); sg.addColorStop(.7, 'rgba(25,230,212,.5)'); sg.addColorStop(1, 'rgba(255,255,255,.9)'); streak.g.fillStyle = sg; streak.g.fillRect(0, 2, 240, 2);
  spawnAll();
}

function carW(lane) { const base = portrait ? W * (lane ? .52 : .34) : Math.min(W * (lane ? .27 : .17), lane ? 420 : 280); return base; }
function newCar(lane, x) {
  const kinds = Object.keys(KINDS), kind = kinds[Math.floor(Math.random() * kinds.length)], col = CARCOL[Math.floor(Math.random() * CARCOL.length)];
  const dir = lane ? 1 : -1, w = carW(lane) * rnd(.92, 1.08);
  const car = { lane, dir, w, x, v: (lane ? rnd(150, 250) : rnd(70, 120)) * speedK, spr: carSprite(col, kind), hero: false };
  car.x = freeX(car, x); return car;
}
function spawnAll() {
  cars = []; const nFar = PH ? 2 : 3, nNear = PH ? 2 : 3;
  for (let i = 0; i < nFar; i++) cars.push(newCar(0, (i + Math.random() * .6) * W / nFar));
  for (let i = 0; i < nNear; i++) cars.push(newCar(1, (i + Math.random() * .6) * W / nNear));
  heroCol = -1; hero = null; syncHero();
}
function syncHero() {
  const col = (typeof P !== 'undefined' && P.car) || 0xe63946; if (col === heroCol && hero) return; heroCol = col;
  const kind = 'sport', w = carW(1) * 1.05;
  if (!hero) { hero = { lane: 1, dir: 1, w, x: W * .52, v: 105 * speedK, spr: carSprite(col, kind), hero: true }; hero.x = freeX(hero, hero.x); cars.push(hero); }
  else hero.spr = carSprite(col, kind);
}

// ---------------------------------------------------------------- frame
function tile(img, off, y, speed, h) {
  const w = img.lw, o = ((off * speed) % w + w) % w;
  for (let x = -o; x < W; x += w) ctx.drawImage(img, 0, 0, img.width, img.height, x, y, w, h || img.lh);
}
function carDraw(c) {
  const s = c.spr, w = c.w, h = w * s.h / s.w, k = w / s.w, top = laneBase[c.lane] - s.gy * k, flip = c.dir < 0;
  const frontX = flip ? c.x + (s.w - s.front) * k : c.x + s.front * k, rearX = flip ? c.x + (s.w - s.rear) * k : c.x + s.rear * k, ly = top + s.ly * k;
  // reflection on the wet road
  ctx.save(); ctx.globalAlpha = .16; ctx.setTransform(D, 0, 0, -D, (flip ? c.x + w : c.x) * D, 2 * laneBase[c.lane] * D); if (flip) ctx.scale(-1, 1);
  ctx.drawImage(s.c, 0, 0, s.c.width, s.c.height, 0, top - 0, w, h); ctx.restore();
  ctx.save(); ctx.setTransform(D, 0, 0, D, 0, 0); ctx.translate(flip ? c.x + w : c.x, top); if (flip) ctx.scale(-1, 1); ctx.drawImage(s.c, 0, 0, s.c.width, s.c.height, 0, 0, w, h); ctx.restore();
  ctx.save(); ctx.setTransform(D, 0, 0, D, 0, 0); ctx.globalCompositeOperation = 'lighter';
  const bw = w * .85, bh = bw * .37; ctx.save(); ctx.translate(frontX, ly - bh * .5 + 2); if (c.dir < 0) { ctx.scale(-1, 1); } ctx.drawImage(beam, 0, 0, beam.width, beam.height, 0, 0, bw, bh); ctx.restore();
  const gw = w * .42; ctx.drawImage(glowC, 0, 0, glowC.width, glowC.height, frontX - gw / 2, ly - gw / 2, gw, gw);
  const rw = w * .26; ctx.drawImage(glowR, 0, 0, glowR.width, glowR.height, rearX - rw / 2, ly + 2 * k * 6 - rw / 2, rw, rw);
  ctx.restore();
}
function draw(dt) {
  t += dt;
  ctx.setTransform(D, 0, 0, D, 0, 0);
  ctx.drawImage(sky, 0, 0, sky.width, sky.height, 0, 0, W, H);
  tile(far, t, horizon - far.lh + 2, 5 * speedK);
  tile(mid, t, horizon - mid.lh + 2, 12 * speedK);
  ctx.drawImage(road, 0, 0, road.width, road.height, 0, roadTop, W, road.lh);
  if (roadBot < H - 1) { ctx.fillStyle = '#070716'; ctx.fillRect(0, roadBot + 1, W, H - roadBot); }
  const rh = roadBot - roadTop;
  tile(props, t, roadTop + rh * .08 - 150 + 4, 55 * speedK, 150);
  // far lane cars (behind the lane markings)
  for (const c of cars) if (c.lane === 0) carDraw(c);
  // lane markings
  ctx.setTransform(D, 0, 0, D, 0, 0); ctx.fillStyle = 'rgba(255,255,255,.28)'; const my = roadTop + rh * (portrait ? .64 : .66), dl = 44 * speedK, gp = 44 * speedK, off = (t * 170 * speedK) % (dl + gp);
  for (let x = -off; x < W; x += dl + gp) ctx.fillRect(x, my, dl, portrait ? 2 : 3);
  for (const c of cars) if (c.lane === 1) carDraw(c);
  // speed streaks in the foreground
  if (!PH) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; for (let i = 0; i < 3; i++) { const sp = 700 + i * 260, x = ((t * sp * speedK + i * 530) % (W + 600)) - 300, y = roadBot - rh * (.05 + i * .06) - 4; ctx.globalAlpha = .35; ctx.drawImage(streak, 0, 0, streak.width, streak.height, x, y, 240 * speedK, 6); } ctx.restore(); }
  ctx.drawImage(vig, 0, 0, vig.width, vig.height, 0, 0, W, H);
  // move cars
  for (const c of cars) {
    c.x += c.dir * c.v * dt;
    if (c.dir > 0 && c.x > W + 60) { if (c.hero) c.x = freeX(c, -c.w - rnd(40, 400)); else Object.assign(c, newCar(c.lane, freeX(c, -c.w - rnd(0, W * .7)))); }
    else if (c.dir < 0 && c.x < -c.w - 60) Object.assign(c, newCar(c.lane, freeX(c, W + rnd(0, W * .7))));
  }
}

// pick a spawn x that does not overlap another car in the same lane
function freeX(c, x) {
  for (let tries = 0; tries < 8; tries++) {
    const clash = cars.some(o => o !== c && o.lane === c.lane && x < o.x + o.w + 40 && x + c.w + 40 > o.x);
    if (!clash) return x;
    x += c.dir > 0 ? -(c.w + 80) : (c.w + 80);
  }
  return x;
}
function active() { return !document.hidden && !menu.classList.contains('hide') && !menu.classList.contains('peek'); }
function loop(now) {
  raf = requestAnimationFrame(loop);
  if (!active()) { lastT = 0; return; }
  if (FRAME_MS && now - lastDraw < FRAME_MS - 2) return;
  const dt = lastT ? Math.min(.05, (now - lastT) / 1000) : 0; lastT = now; lastDraw = now;
  if (!rsT || now - rsT > 1200) { rsT = now; syncHero(); }
  draw(dt);
}
function start() {
  layout();
  if (REDUCE) { draw(0); return; }
  cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
}
let rz = 0; const relayout = () => { clearTimeout(rz); rz = setTimeout(() => { layout(); if (REDUCE) draw(0); }, 160); };
addEventListener('resize', relayout); addEventListener('orientationchange', relayout);
start();

// ---------------------------------------------------------------- menu helpers (name / wallet chips, default crew)
const $ = id => document.getElementById(id);
function refresh() {
  try { $('chipName').textContent = P.name || 'Player'; $('chipWallet').textContent = '$' + (S.wallet || 0).toLocaleString(); } catch (e) { /* game not ready */ }
}
window.MenuUI = {
  refresh,
  tab(i) { menu.scrollTop = 0; refresh(); if (REDUCE) draw(0); },
};
try {
  if (typeof sel !== 'undefined' && sel.length === 0) [...$('frs').children].slice(0, 3).forEach(b => b.click());
  $('goBtn').addEventListener('click', () => { if (typeof sel !== 'undefined' && sel.length !== 3) { const d = $('setup'); if (d) d.open = true; } });
} catch (e) { /* ignore */ }
setInterval(() => { if (!menu.classList.contains('hide')) refresh(); }, 1500);
refresh();
})();
