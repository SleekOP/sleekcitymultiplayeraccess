#!/usr/bin/env node
// Builds public/index.html = the ORIGINAL Sleek City game (client/original-index.html) + the multiplayer layer.
// The original gameplay code is only touched in a handful of marked places (each replacement below must match
// exactly once, otherwise the build stops), everything else is added around it.
//   node tools/build-client.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let h = fs.readFileSync(path.join(root, 'client/original-index.html'), 'utf8');
const mpJs = fs.readFileSync(path.join(root, 'client/mp.js'), 'utf8');
const mpCss = fs.readFileSync(path.join(root, 'client/mp.css'), 'utf8');
const menuCss = fs.readFileSync(path.join(root, 'client/menu.css'), 'utf8');
const menuJs = fs.readFileSync(path.join(root, 'client/menu.js'), 'utf8');

function rep(label, from, to) {
  const n = h.split(from).length - 1;
  if (n !== 1) throw new Error('Patch "' + label + '": expected exactly 1 match, found ' + n);
  h = h.replace(from, () => to);
}

// 1. identical city for every player: the world is generated from a fixed seed (restored before traffic/pedestrians)
rep('seed', "<script>\nconst RADIO_URL=",
  "<script>\n/*MP:seed*/const _realRandom=Math.random;(function(){let a=0x51EE7C17;Math.random=function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}})();\nconst RADIO_URL=");
rep('unseed', "const traffic=[],tcol=", "Math.random=_realRandom;/*MP:world-built*/const traffic=[],tcol=");
// 2. per-frame hook (before physics, so grid freezes cannot be overridden by key presses)
rep('frame', "objA-=dt;adaptRes(rdt);", "objA-=dt;window.MPG&&MPG.frame(dt);adaptRes(rdt);");
// 3. activity target drives the existing glowing road guide + arrow
rep('guide', "const tg=WP||(nxt?(nxt.s?nxt.d:nxt):null);updateGuide(tg,WP?0x00e5ff:(nxt?nxt.c:0xffffff));",
  "const _mt=window.MPG&&MPG.target();const tg=WP||_mt||(nxt?(nxt.s?nxt.d:nxt):null);updateGuide(tg,WP?0x00e5ff:(_mt?_mt.c:(nxt?nxt.c:0xffffff)));");
// 4. objective pill text
rep('hud', "h+=G.free?'Free roam &middot; '+CD.n:", "h+=(window.MPG&&MPG.on())?MPG.hud():G.free?'Free roam &middot; '+CD.n:");
// 5. crash report
rep('crash', "G.lc=T;G.cr=(G.cr||0)+1;", "G.lc=T;G.cr=(G.cr||0)+1;window.MPG&&MPG.crash();");
// 6. leaving the game leaves the lobby
rep('end', "function endGame(q){if(!G)return;", "function endGame(q){if(!G)return;window.MPG&&MPG.onEnd();");
// 7. minimap: other players, depots, checkpoints
rep('map', "if(WP){const[x,y,e]=edge(WP.x,WP.z,'#00e5ff');if(!e)mFlag(c,x,y,u,'#00e5ff')}", "if(window.MPG)MPG.map(c,toS,u,big,edge,fs);\nif(WP){const[x,y,e]=edge(WP.x,WP.z,'#00e5ff');if(!e)mFlag(c,x,y,u,'#00e5ff')}");
// 8. menu: new "Online" tab (index 6)
rep('tabs1', "['Play','Garage','Profile','History','About','Credits'].forEach", "['Play','Garage','Profile','History','About','Credits','Online'].forEach");
rep('tabs2', "['play','car','prof','hist','about','cred'].forEach((k,j)=>", "['play','car','prof','hist','about','cred','online'].forEach((k,j)=>");
rep('tabs3', "if(i==3)drawHist();", "if(i==6&&window.MPG)MPG.menuOpen();window.MenuUI&&MenuUI.tab(i);if(i==3)drawHist();");
rep('about', "k(['Esc'],'Pause menu')", "k(['T'],'Online: lobby, players, activities')+k(['L'],'Online: show / hide mini player list')+k(['Esc'],'Pause menu')");
rep('title', "<title>Sleek City - Created by Sleek</title>", "<title>Sleek City Online - Created by Sleek</title>");

// 9. HTML
rep('menu-online', '<div class="sec hide" id="s-about"></div>', `<div class="sec hide" id="s-online"><h2>&#127760; PLAY ONLINE</h2>
<div class="sub" id="olSt">Checking server...</div>
<div class="card" style="margin:10px 0"><b>Your name</b><input type="text" id="olName" maxlength="16" style="margin-top:6px"><div class="sub" style="font-size:14px;margin-top:4px">Your car and colour come from the Garage tab. Every browser tab is its own player.</div></div>
<div class="olgrid">
<div class="card"><h3>PUBLIC LOBBY</h3><p class="sub">Up to 20 players from anywhere in the world. You are placed in a lobby that has room.</p><button class="go" id="olPub">Find Public Lobby</button></div>
<div class="card"><h3>PRIVATE LOBBY</h3><p class="sub">Up to 8 friends. You get a room code and an invite link, only people with it can join.</p><button class="go" id="olCreate" style="background:var(--ac);border-color:var(--ac)">Create Private Lobby</button></div>
<div class="card"><h3>JOIN WITH ROOM CODE</h3><p class="sub">Got a code from a friend?</p><input type="text" id="olCode" maxlength="6" placeholder="ABC234" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:4px;text-align:center;font-size:20px"><button class="go" id="olJoin" style="margin-top:8px">Join</button></div>
</div>
<div class="card"><h3>OPEN PUBLIC LOBBIES</h3><div id="olList"></div><button id="olRef" style="margin-top:8px">Refresh</button></div>
<details style="margin-top:12px"><summary class="sub">Server address (advanced)</summary><p class="sub" style="font-size:14px">Leave empty to use the server this page was loaded from.</p><input type="text" id="olSrv" placeholder="https://sleek-city-online.yourname.workers.dev"><button id="olSrvSet" style="margin-top:6px">Save</button></details>
</div>
<div class="sec hide" id="s-about"></div>`);
rep('hud-list', '<div class="pill" id="obj"></div>', '<div class="pill" id="obj"></div><div class="pill hide" id="mpList"></div>');
rep('top-btn', '<button id="bQuit">&#9776;</button>', '<button id="bMp">&#127760;</button><button id="bQuit">&#9776;</button>');
rep('pause-mode', '<div class="card"><b>Drive mode</b>', '<div class="card mpHide"><b>Drive mode</b>');
rep('pause-leave', '<div class="card"><button id="pMenu">', '<div class="card mpOnly"><button id="pLeave" style="border-color:#ff4d5e">&#127760; Leave lobby</button></div>\n<div class="card"><button id="pMenu">');
rep('overlays', '<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>',
  '<div id="mpNet" class="hide"></div><div id="mpBig" class="hide"></div>\n<div id="mpPanel" class="hide"><div class="pbox mpbox" id="mpBox"></div></div>\n<div id="mpJob" class="hide"><div class="pbox mpbox" id="mpJobBox"></div></div>\n<div id="mpRes" class="hide"><div class="pbox mpbox" id="mpResBox"></div></div>\n<script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script>');
rep('css', '</style></head>', mpCss + menuCss + '</style></head>');

// 10. cinematic start screen: live background canvas, header, hero buttons (all original element ids are kept)
rep('menu-head', '<div id="menu"><h1>SLEEK CITY</h1><div class="sub">Pick your crew, drive the city, drop them where they want to go.</div>\n<div class="tabs" id="tabs"></div>',
  '<div id="menu"><canvas id="bgc"></canvas><div id="bgShade"></div>\n<header id="mHead"><div class="logo"><h1>SLEEK CITY</h1><span class="badge">ONLINE</span></div><div class="mchips"><span id="chipName">Player</span><span id="chipWallet">$0</span></div></header>\n<div class="sub tag">Drive the city. Race your friends. Deliver anything.</div>\n<div class="tabs" id="tabs"></div>');
{
  const i = h.indexOf('<div class="sec" id="s-play">'), j = h.indexOf('<div class="sec hide" id="s-car">');
  if (i < 0 || j < i) throw new Error('play section not found');
  h = h.slice(0, i) + `<div class="sec" id="s-play">
<div class="heroSpacer"></div>
<div class="heroBtns">
<button class="hb online" id="onlineBtn"><i>&#127760;</i><span><b>PLAY ONLINE</b><small>Public &amp; private lobbies, up to 20 players</small></span></button>
<button class="hb free" id="freeBtn"><i>&#128663;</i><span><b>FREE ROAM</b><small>Cruise the whole city on your own</small></span></button>
<button class="hb pick" id="goBtn"><i>&#128101;</i><span><b>PICKUP MODE</b><small>Drive 3 friends home and earn cash</small></span></button>
</div>
<div class="sub" id="walletTxt"></div>
<details class="setup" id="setup"><summary>&#9881; Trip setup: crew, time of day, graphics</summary>
<b>Choose 3 friends (Pickup mode)</b><div class="fr" id="frs" style="margin:6px 0 10px"></div>
<b>Time of day</b> <button id="tDay">Day</button> <button id="tNight">Night</button>
<div style="margin-top:10px"><b>Graphics</b> <button id="gE">&#10024; Enhanced</button> <button id="gC">Classic</button></div></details>
<div class="helpRow"><button onclick="tab(4)">&#10067; How to play &amp; controls</button></div></div>
` + h.slice(j);
}
rep('script-menu', '</script></body></html>', '</script>\n<script>\n' + menuJs + '\n</script>\n<script>\n' + mpJs + '\n</script></body></html>');

fs.writeFileSync(path.join(root, 'public/index.html'), h);
console.log('public/index.html written (' + Math.round(h.length / 1024) + ' KB)');
