# Web Clients

Each game has its own single-page client in `catalog/<directory>`. They are independent
npm projects (Vue 3, TypeScript, Vite) with their own `package.json` and lockfile.

Игровые клиенты используют русский интерфейс. Сообщения сервера
переводятся при отображении. Имена полей, команд и состояний в протоколе
сохраняют исходный формат.

The Telegram gateway serves Pepe Penalties from `example/demo-gateway/penalty/`.
It uses the same session bootstrap as the other games and connects to `/ws/pepe`.
The client plays the shot animation after receiving the server's outcome and
can verify the whole series after the server reveals its seed.

| Directory | Game | Rendering | Engine endpoint | Dev port | Compose port |
|---|---|---|---|---|---|
| `catalog/mines` | Mines | Pixi.js | `/ws/mines` | 5173 | 8082 |
| `catalog/lucky` | Lucky Cups | Three.js | `/ws/shell` | 5174 | 8083 |
| `catalog/telefly` | TeleFly | Pixi.js | `/ws/telefly` | 5175 | 8084 |
| `catalog/plinko` | Plinko | Pixi.js | `/ws/plinko` | 5176 | 8085 |
| `catalog/pvp` | PvP wheel | Pixi.js | `/ws/pvp` (+ `/api/v1/avatar`) | 5177 | 8086 |
| `catalog/lottery` | Lottery 6/49 | DOM/CSS | `/api/v1/lottery/*` (REST) | 5174 | 8087 |

`lucky` and `lottery` both default to dev port 5174; run them one at a time or pass
`--port`.

TeleFly renders a business jet whose pitch follows the climb, including while
the camera tracks the aircraft. Cashout flybys face their direction of travel.
Reduced-motion mode omits idle drift and exhaust particles.

Mines places round controls beside the board on desktop and below it on phones.
Its graphite palette uses a gold accent for a new round and green for cashing
out. Revealed gems and mines have distinct colors and sprites.
The board header shows gem progress, the current multiplier, and the projected
multiplier for a safe pick when it can be calculated. The mine-count dialog
offers common mine counts and shows the first-pick multiplier and the chance of
a safe first pick. The board shows what the player can do at each stage of the
round. Keyboard players can use the arrow keys to focus a tile and Enter or Space
to reveal it. Administrator sessions overlay mines and safe cells on the live
board and ignore taps on mines. The balance, stake, and cash-out displays use the icon for the active
TON or Telegram Stars account. The History button under the field opens the last
30 completed rounds for that player and currency, newest first. The table keeps
stake, payout, and net result in separate columns, with the date, mines, and gems
under the outcome. A summary above the table shows the total net for the list.

Mines, Lucky Cups, TeleFly, Plinko, and PvP accept typed stakes while the stake
controls are available. Enter or leaving the field confirms a valid amount.
TON accepts one decimal place with a comma or a period. Telegram Stars, where
supported, accept whole numbers. The currency minimum still applies, and the
bet button stays disabled while the amount is invalid.

## Typical layout

```
catalog/<game>/
  index.html           splash screen painted before the bundle loads
  vite.config.ts       dev server port and proxy of /ws/<game> and /api/v1 to localhost:8080
  public/              static assets (fonts, images, sounds)
  src/
    main.ts, App.vue   entry; App checks the currency and shows the game or an error
    config.ts          launch parameters, engine URL, deposit request to the host page
    net/               WebSocket (or REST) client and protocol types
    composables/       game state (useMines, useShell, ...)
    components/        Vue UI: HUD, controls, overlays, provably fair modal, help
    game/              rendering scene (Pixi.js / Three.js) where the game has one
    fairness.ts        in-browser verifier (Web Crypto) mirroring the engine math
    sound.ts           Web Audio effects
    styles/tokens.css  design tokens
```

## Launch parameters

The operator opens a client with query parameters:

| Parameter | Required | Meaning |
|---|---|---|
| `sessionToken` | yes | token registered with `POST /api/v1/session` |
| `operator` | yes | brand identity |
| `currency` | no | defaults to `TON`; Mines also accepts `XTR` for Telegram Stars |
| `depositUrl` | no | passed back to the parent window in the deposit request |

When a bet cannot be covered, the client calls
`window.parent.postMessage({type: "openDeposit", currency, url: depositUrl}, "*")` so a
host page embedding it in an iframe can open its own deposit flow. Opened standalone, this
does nothing.

## Engine URL

Clients talk to the engine on their own origin: `ws(s)://<page host>/ws/<game>` and
`/api/v1/...`. Something must route those paths to the engine:

- `npm run dev` - the Vite dev server proxies them to `localhost:8080`.
- Docker (`catalog/<game>/Dockerfile`) - nginx serves the bundle and proxies `/ws/` and
  `/api/` to `ENGINE_URL` (default `http://engine:8080`).
- Your own reverse proxy in production.

Build-time overrides: `VITE_WS_URL` (socket games), `VITE_API_BASE` (lottery),
`VITE_AVATAR_PROXY_URL` (pvp). See [Configuration](Configuration#web-clients-build-time).

## Build

```bash
cd catalog/mines
npm ci
npm run dev          # http://localhost:5173/?sessionToken=...&operator=...
npm run type-check   # vue-tsc
npm run build        # static bundle in dist/
```

## Music

Mines and TeleFly can loop a background track. The track is configured in
`src/music.ts` (`AMBIENT_URL`); this repository ships none, so it is `null` and the games
play only their synthesized effects. To add music, place a file you are licensed to use in
`public/music/` and set `AMBIENT_URL` to its path.

## Adding a game

Engine (`src/`):

1. Create `src/game/<name>/` with `model/` (an Exposed table + entity for per-round state,
   plus the state/frames sent to clients), `service/` (pure outcome math from the
   provably fair hash; a round engine if the game is shared), `command/` (one handler per
   WebSocket command, using `PlayerService`, `RoundService` and `ProvablyFair`), and
   `network/` (socket route, connection registry, command bus - copy an existing game).
2. Give the game an `Identity` constant (its `game` value on webhooks) and add it to
   `GameCatalog`.
3. Register the handlers and registry in `AppModule.kt`; add the socket route and the
   table to `SchemaUtils.create` in `Application.kt` (start the loop there for a shared
   game).
4. Settle money only through `RoundService` (`open`, `debit`, `credit`, `close`,
   `compensateDebit`) so the ledger and webhook guarantees hold.

Client (`catalog/<name>/`):

5. Copy the closest existing client, set the socket path in `src/config.ts` and
   `vite.config.ts`, pick a free dev port, implement `fairness.ts` to mirror the new math.
6. Add a `Dockerfile` and `nginx.conf.template` like the other clients, a service in
   `docker-compose.yml`, and the directory to the matrix in `.github/workflows/ci.yml`.

Docs: add the game to `README.md`, [Games](Games), [Provably Fair](Provably-Fair),
[API](API) and this page.

## Referral page

The Telegram lobby opens a referral page at `#referral`. The page, its share
link and the reward rules are described in
[Referral program](Deployment.md#referral-program).

## CodeJackpot catalogue visibility

The Telegram lobby currently hides the external CodeJackpot catalogue via
`SHOW_CODEJACKPOT = false` in `example/demo-gateway/webapp.js`. No catalogue request
is made by the lobby while hidden. Integration code, backend endpoints and credentials
remain intact. Set the switch to `true` and bump the webapp import version in
`example/demo-gateway/index.html` to show it again.

### Lobby dashboard redesign (2026-12-01)

The Telegram lobby now has a graphite/green dashboard with a visible balance and
funding shortcut, two featured games, illustrated game tiles, search/category filters,
and persistent bottom navigation (Home, Games, Wallet, Menu). The menu is a right-side
panel with the Telegram display name, current balance, game shortcuts and help.
Balance mirrors use the existing wallet renderer and follow TON/Stars account switching;
no balances are calculated separately. Telegram names are displayed with textContent.
The TON-only games remain hidden in Stars mode, and game links retain their currency.
The web demo hides account-only controls. Existing authentication, transaction handling,
referral rewards and game mechanics are unchanged. The versioned webapp module URL
prevents reuse of the previous UI script. No new runtime dependencies are introduced.

The responsive layout supports narrow mobile screens, keyboard focus, reduced motion,
and bottom safe-area insets. Bottom navigation restores the lobby when leaving wallet
or referral screens; the menu closes after selection and supports Escape.

Publication check (2026-12-02): the lottery REST client imports its shared Russian
error translator once, keeping the TypeScript build valid without changing error handling.

### Colorful home screen (2026-12-02)

The home screen uses an ink-blue canvas, violet Mines and rose TeleFly features,
and artwork-matched colors on each game card. The lime brand/deposit accent remains.
Mobile spacing is more compact and descriptive text has higher contrast. Existing
navigation, account switching, game routes, real balances and referral rules are
unchanged. Telegram header/background colors match the home canvas; the module URL
is versioned to avoid stale UI code.
