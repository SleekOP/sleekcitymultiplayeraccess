# Deploying Sleek City Online for free

Everything runs on **Cloudflare's free plan**: no credit card is asked when you sign up, and on the free plan Cloudflare
does **not** switch you to paid usage by itself. When a daily free limit is used up, requests start failing until the
limit resets (00:00 UTC) instead of charging you. Not unlimited, see "Limits" below.

## One-time deploy (the game and the multiplayer server together)

1. Create a free account at https://dash.cloudflare.com/sign-up (email + password).
2. Install Node.js 20 or newer from https://nodejs.org .
3. In this folder run:
   ```
   npx wrangler@latest login
   npx wrangler@latest deploy
   ```
   (`login` opens your browser once. On the first deploy Wrangler asks you to pick a free `*.workers.dev` name.)
4. It prints your address, for example `https://sleek-city-online.yourname.workers.dev`. **Open it: that is the game.**
   Send that link to friends, everyone who opens it can use *Play Online*.

Update later by running `npx wrangler@latest deploy` again. If you change `client/mp.js`, run
`node tools/build-client.mjs` first.

### Optional: keep the game on Netlify / GitHub Pages
Deploy the Worker as above, then either
- open your game once with `?server=https://sleek-city-online.yourname.workers.dev` at the end of the URL (it is remembered), or
- paste the address into *Online tab -> Server address (advanced)*, or
- set `MP_SERVER_DEFAULT` at the top of `client/mp.js` and run `node tools/build-client.mjs`.
Invite links created in the game include the server address automatically.

### Optional: protect your free quota
In `wrangler.jsonc` set `ALLOWED_ORIGINS` to your game's address(es), e.g. `"https://sleek-city-online.yourname.workers.dev"`.
Other websites can then no longer open WebSocket connections to your server.

## Creating lobbies and inviting friends

- **Public:** Online tab -> *Find Public Lobby* (or pick one from *Open public lobbies*). Max 20 per lobby, new lobbies open automatically.
- **Private:** Online tab -> *Create Private Lobby*. Press **T** in game -> *Copy invite link* or *Copy code*.
  Friends open the link (code is pre-filled, press *Join*) or type the 6-letter code under *Join With Room Code*. Max 8.
  The creator is the host: only the host creates and starts races in a private lobby, and can kick players.
  A private room disappears when everybody has left (the code stops working).
- **Activities:** press **T** -> *Challenges / Races / Deliveries*.

## Free services used and their limits

Limits are Cloudflare's published free-plan values at the time of writing (Dec 2026). They can change, check
https://developers.cloudflare.com/durable-objects/platform/pricing/ and https://developers.cloudflare.com/workers/platform/limits/ .

| Service | What for | Free limit that matters |
|---|---|---|
| Workers (free) | routes `/api/*` and WebSocket upgrades | 100,000 requests/day. Opening the game files (static assets) is free and not counted. A WebSocket counts once when it connects. |
| Durable Objects (free, SQLite-backed) | one object per lobby + one lobby directory/leaderboard | 100,000 requests/day, 13,000 GB-s duration/day (a lobby is billed as 128 MB, roughly 28 hours of "lobby is running" per day in total), 5 GB storage. **Incoming** WebSocket messages count 20:1 toward requests, outgoing messages are free. |

What that means for players (estimates, not guarantees): your car sends 6-10 updates/second while moving and 1/second when
standing still, so one player costs roughly 1,000-1,500 "requests" per hour. The free daily budget therefore covers
**roughly 60-100 player-hours of driving per day** (for example 20 friends for 3-5 hours), shared across all lobbies.
If a day's quota is used up, joining/updates fail until 00:00 UTC, then it works again. You are not billed automatically.
If you outgrow that you can choose to upgrade to Cloudflare's paid plan yourself; the game does not require it.

## What was tested (in this build environment)

Automated and passing (`npm test`): 26 server-logic tests with fake clock and sockets + 6 tests over real WebSocket
connections to `dev-server.js` (which runs exactly the same Room/Directory code as the Worker):
2 players in a public lobby seeing each other move, public lobby fills to 20 and the 21st player is placed in lobby 2,
a full lobby refuses forced joins, private lobby create / join by code / 8-player cap / wrong code / never listed publicly,
reconnect with the same identity (and the old connection replaced), reconnect grace period and removal after 30 s,
unresponsive-socket cleanup, duplicate names, teleport / speed / out-of-bounds rejection (and activity abort),
ordered checkpoints, time limits, race grid + synced countdown + false start + finish order + DNF + identical results for
all, max 8 racers, host-only rules, host migration + kick/ban, deliveries (offers, pick-up, drop-off, rewards, no-crash
bonus, crash inference, timeout, offer ownership), leaderboards, directory fill/overflow/reservations.
Also a headless-browser run of the real `index.html` (`test/browser.test.mjs`, with a stand-in for three.js because the
CDN is unreachable here): menus, Play Online flow, joining, HUD, panels, race creation/join/start with identical GO time,
private lobby by code and by invite link, result / job / reward screens.

**Not tested here (needs your live test):**
- Real 3D rendering, driving feel and frame rate with other cars on screen (three.js could not be loaded in this environment).
- The Cloudflare glue in `src/worker.js` (WebSocketPair, Durable Object routing) could not be run without a Cloudflare account / internet. It is small and follows Cloudflare's documented API, but the **first deploy is the first real test**. Do the checklist below.
- Players in different countries / real internet latency, phones and touch screens, audio cues.

Live test checklist after deploying: open the link on two devices -> both *Find Public Lobby* -> you should see each other;
create a private lobby on one and join by code on the other; run *Downtown Dash*; create + start a race; take a delivery job.
If *Online* says "Cannot reach the multiplayer server", the page was not loaded from the Worker address and the server address is wrong.

## Known limitations

- Traffic, pedestrians and traffic lights are local to each player (they are the original single-player AI); only players are synchronised.
- Player cars are ghosts (no collisions between players) on purpose: nobody can block, ram or grief a race.
- The city is now generated from a fixed seed so everybody sees the same buildings (before, it was random on every load).
- Everyone can drive any car in free roam (as in the original); the server only limits speed per car.
- Lobby leaderboards live as long as the lobby has players; the global top-10 per route is stored (by display name, not by account).
- Anti-cheat is server-side validation, not server-side physics (see README).
- Free-plan quota, see above. There is no text chat.
