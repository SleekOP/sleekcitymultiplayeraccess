# Sleek City Online

Your Sleek City game with free global multiplayer added. **Your original game is untouched**: this is a separate
folder. The untouched original is kept in `client/original-index.html`, and `public/index.html` is the original plus the
multiplayer layer (built by `tools/build-client.mjs`).

## Try it in 1 minute (no account, no install besides Node.js)

```
node dev-server.js
```
Open http://localhost:8787 in **two browser tabs** (each tab is its own player). Press **Play Online** (or the
**Online** tab) -> **Find Public Lobby**. Friends on your Wi-Fi can use `http://<your-computer-ip>:8787`.

To play with people anywhere in the world you deploy once to Cloudflare's free plan: see **DEPLOY.md** (about 5 minutes,
no credit card).

## New start screen and phone support

- Cinematic start screen: live night-city background (skyline, wet road, traffic with headlights; your chosen car colour drives by), big **Play Online / Free Roam / Pickup Mode** buttons, name + wallet chips. The animation pauses while you play and uses less detail on phones (30 fps, no blur effects).
- Phones: the menu now works in **portrait** (bottom navigation bar, large touch buttons); driving still needs **landscape**, the game asks you to rotate when you start. Landscape phones get a compact layout. The installed web app (PWA) is no longer locked to landscape so the menu can show in portrait.
- Online on phones: fewer / closer other cars are drawn to keep the frame rate up (7 nearest within about 190 m, desktop 18 within 280 m).

## What you get

| Feature | How it works |
|---|---|
| Public lobbies, max **20** | "Find Public Lobby" puts you in the fullest lobby that still has room; when it is full a new one is opened. The menu lists lobbies and their player counts. |
| Private lobbies, max **8** | "Create Private Lobby" gives a 6-character room code + invite link. Only people with the code can join; private lobbies never appear in the public list. |
| Live players | Names above cars, player list (key **L** for the mini list, **T** panel), smooth interpolated movement, leave button, reconnect within 30 s keeps your identity. |
| Checkpoint challenges | 3 routes (easy / medium / hard). Start from the **T** panel, 3-2-1-GO, glowing gates, distance + countdown timer, results screen, lobby + global top-10 times. |
| Races (up to 8) | 4 routes (circuits with laps + a sprint). Create / join in the **T** panel, host starts, shared server countdown, starting grid, live position (1st, 2nd ...), lap counter, finish line, results for everyone, 3 s false-start penalty. |
| Delivery missions | 6 cyan **DELIVERY JOBS** rings in the city. Drive in slowly, pick Easy / Medium / Hard, collect the cargo (yellow beam), deliver (green beam) before the timer ends. Pay depends on distance, difficulty, speed and a no-crash bonus (credited to your wallet). |
| Free roam | Always available. Activities are optional, leave any time. |

Controls added: **T** lobby / activities panel, **L** mini player list, 🌐 button (top bar, for phones), 🌐 Leave lobby in the pause menu.

## Server-side validation (what is and is not protected)

The server decides every result: checkpoint order, lap counting, finish order, times (server clock), delivery pick-up /
drop-off, rewards and the no-crash bonus. A modified browser cannot simply send "I finished in 5 s". The server also
rejects teleports and impossible speeds (per-car top speed + boost), out-of-bounds positions, and rolls the player back.
**It does not simulate physics**, so a determined cheater who sends plausible-looking positions (for example driving
through buildings at your car's max speed) cannot be fully excluded. This is a fun/friends game protection level, not
competitive-esports anti-cheat.

## Project layout

```
public/index.html       the game (original + multiplayer)  <- this is what players load
client/mp.js, mp.css    multiplayer client source (edit these, then run: node tools/build-client.mjs)
client/original-index.html   your untouched original game
src/worker.js           Cloudflare Worker + Durable Objects (RoomDO, DirectoryDO)
src/room.js             all lobby/race/challenge/delivery logic (the authoritative server)
src/directory.js        public lobby directory + global leaderboards
src/data.js             routes, depots, spawns, limits (tune the game here)
dev-server.js           zero-dependency local test server (same Room/Directory code)
test/                   logic.test.js, net.test.js (npm test), browser.test.mjs (dev only)
wrangler.jsonc          Cloudflare deploy config (free plan compatible)
```
Tune routes / reward values / depots in `src/data.js` and `src/room.js`: the client receives them from the server.

## Tests

`npm test` runs 26 logic tests and 6 real-WebSocket tests. See DEPLOY.md section "What was tested".
