<h1 align="center">Provably Fair Casino Games</h1>

<p align="center">
  Self-hosted provably fair casino games - Mines, Crash, Plinko, Lottery and more - verifiable on the TON blockchain.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg"></a>
  <img alt="Kotlin on JVM 21" src="https://img.shields.io/badge/Kotlin-JVM%2021-7F52FF?logo=kotlin&logoColor=white">
  <a href="https://github.com/nekzabirov/Provably-Fair-Casino-Games/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/nekzabirov/Provably-Fair-Casino-Games/actions/workflows/ci.yml/badge.svg"></a>
</p>

---

## Why

Most casino games are black boxes: the player has to trust that the house did not pick
the outcome after seeing the bet. This project is a complete game provider you can run
yourself, where every round can be checked. Each outcome is derived from a server seed
that is committed before play, a public TON blockchain block hash that nobody controls,
and - in single-player games - a seed chosen by the player. After the round the server
seed is revealed and anyone can recompute the result.

It plugs into an existing casino (an "operator") the way third-party game providers do:
the operator registers player sessions over REST and implements one webhook for player
info and money movement. The engine never holds balances.

## Features

- **Seven games**, each with a web client:
  Mines, Lucky Cups (three-cup shell game), TeleFly (crash), Plinko, PvP jackpot wheel,
  Lottery 6/49, and Pepe Penalties.
- **Provably fair** by construction: HMAC-SHA256 over a committed server seed, a TON
  masterchain block hash and the player's seed; every client ships an in-app verifier.
- **Operator integration** through a small REST API (`X-Operator` / `X-Secret-Key`) and
  a single webhook (`/player`, `/balance`, `/round/open`, `/round/close`, `/debit`,
  `/credit`).
- **Real-time play** over WebSockets, including always-on shared rounds (crash, PvP
  wheel) broadcast to every connected player.
- **Safe money flow**: every debit and credit is recorded before the webhook call and
  carries a stable `transactionId`, so retries can be deduplicated by the operator.
- **Multi-operator**: any number of brands on one engine; the lottery pot is shared
  across all of them.
- **Self-contained**: Kotlin + Ktor, PostgreSQL, Redis, one `docker compose up`.

## Architecture

```mermaid
flowchart LR
    subgraph PB ["Player browser"]
        C["Game web client<br/>catalog/game"]
    end
    subgraph OP ["Operator"]
        OB["Operator backend"]
        WH["Webhook<br/>/player /balance /round/* /debit /credit"]
    end
    subgraph EN ["Engine - Kotlin/Ktor :8080"]
        API["REST /api/v1"]
        WS["WebSockets /ws/*"]
        G["Game services<br/>mines, shell, telefly, plinko, pvp, lottery"]
        PF["ProvablyFair"]
    end
    PG[("PostgreSQL")]
    R[("Redis")]
    TON["TON HTTP API<br/>toncenter"]

    OB -- "POST /api/v1/session" --> API
    C -- "auth / bet / cashout" --> WS
    C -- "lottery REST" --> API
    WS --> G
    G --> PF
    PF -- "latest block hash" --> TON
    G -- "money + rounds" --> WH
    API --> PG
    G --> PG
    API -- "session cache" --> R
```

The operator mints a session token and registers it with `POST /api/v1/session`; the
engine asks the operator's `/player` webhook who the token belongs to. The player's
browser opens a game client with that token and plays over a WebSocket. Every stake and
payout is executed by the operator through the webhook; the engine keeps a ledger of
rounds and transactions in PostgreSQL. More in the
[Architecture](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki/Architecture) wiki page.

## Quick start

Requirements: Docker with Compose, and internet access from the engine container (it
reads TON block hashes from `https://toncenter.com/api/v2` by default).

```bash
git clone https://github.com/nekzabirov/Provably-Fair-Casino-Games.git
cd Provably-Fair-Casino-Games
docker compose up --build
```

This builds and starts PostgreSQL, Redis, the engine (`:8080`), the example operator
(`:9090`, an in-memory wallet) and the six web clients. A one-shot `brand-seed` service
registers the demo operator (`demo-operator` / `demo-secret`).

Create a session for player `42` through the example operator:

```bash
curl -X POST http://localhost:9090/session/42
# {"token":"...","expireAt":"..."}
```

Open a game with that token:

| Game         | URL                                                                              |
|--------------|----------------------------------------------------------------------------------|
| Mines        | `http://localhost:8082/?sessionToken=<token>&currency=TON&operator=demo-operator` |
| Lucky Cups   | `http://localhost:8083/?sessionToken=<token>&currency=TON&operator=demo-operator` |
| TeleFly      | `http://localhost:8084/?sessionToken=<token>&currency=TON&operator=demo-operator` |
| Plinko       | `http://localhost:8085/?sessionToken=<token>&currency=TON&operator=demo-operator` |
| PvP wheel    | `http://localhost:8086/?sessionToken=<token>&currency=TON&operator=demo-operator` |
| Lottery 6/49 | `http://localhost:8087/?sessionToken=<token>&currency=TON&operator=demo-operator` |

The demo player starts with 1000 TON. See
[Getting Started](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki/Getting-Started)
for running without Docker.

For a shared demo, the optional HTTPS gateway serves a searchable game lobby
and the games on one port. The lobby's slide-out menu links to game categories,
individual games, and help. In the Telegram Mini App, it also links to the wallet.
В TeleFly бизнес-джет плавно меняет угол набора высоты и оставляет голубой след.
Лобби, кошелёк и игры доступны на русском языке. «Пенальти с Пепе» в
мини-приложении Telegram использует выбранный счёт TON или звёзд. Каждый гол
увеличивает множитель. Выигрыш можно забрать после любого гола, а после
восьмого он зачисляется автоматически.
Первые три множителя в новых раундах — ×1,55, ×2,85 и ×5,50.
The browser prompts for a username and password, then each game obtains its session
from the demo operator automatically. See [browser login setup](docs/wiki/Deployment.md#demo-browser-login).
The gateway directory also provides [host scripts](docs/wiki/Deployment.md#demo-host-scripts)
for starting the stack, opening game sessions over SSH, and managing the HTTPS gateway.

In Mines, Lucky Cups, TeleFly, Plinko, and PvP, players can type into the stake
field or use the amount buttons. The field accepts a comma or a period for TON
and whole numbers for Telegram Stars where Stars are supported.

The Mines client shows gem progress and the current and projected multipliers above
the board, with round controls beside it on desktop and below it on phones.
The design uses graphite surfaces and a warm accent for starting a round.
Once a round starts, players can use the arrow keys to move between tiles and
Enter or Space to reveal a tile.
The History panel lists the last 30 finished Mines rounds for the signed-in
player and the selected currency, with aligned columns for stakes, payouts,
and net results.

The same gateway can open the lobby as a Telegram Mini App at `/telegram/`.
Для входа откройте лобби кнопкой меню в чате с ботом Telegram.
The gateway validates Telegram `initData` on the server and uses the verified
Telegram account for a per-player session shared across the games.
With [TON mainnet custody](docs/wiki/Deployment.md#ton-mainnet-custody) enabled,
each Telegram player gets a custodial deposit address, ledger balance, and withdraw
flow instead of the virtual demo balance.
See [Telegram Mini App setup](docs/wiki/Deployment.md#telegram-mini-app).

The Mini App lobby includes a referral page. A player shares
`https://t.me/<bot>?startapp=<code>`. The signed Telegram `start_param` binds
the new player once. After the friend's on-chain TON deposits reach 1 TON, the
referrer receives 10% of that total (capped at 5 TON) and the friend receives
0.1 TON, each paid once to the playable TON balance. Stars and bonus credits
do not qualify. See [Referral program](docs/wiki/Deployment.md#referral-program).

The Telegram lobby currently hides CodeJackpot (`SHOW_CODEJACKPOT = false` in
`example/demo-gateway/webapp.js`); its code and credentials are preserved.
When enabled, it shows CodeJackpot cover art and plays embedded demos with a
standard or sandbox credential. The gateway keeps the game catalogue warm and
serves it with gzip where supported. See [CodeJackpot demo setup](docs/wiki/Deployment.md#codejackpot-demos)
and [real-money integration requirements](docs/wiki/Deployment.md#codejackpot-real-money-integration).
The bot's profile image is available from the gateway at `/botavatar`.

An offline [TON testnet custody example](docs/wiki/Deployment.md#ton-testnet-wallet-provisioning)
provisions server-owned wallets for synthetic accounts and encrypts the recovery phrases.
The production-oriented [mainnet custody service](docs/wiki/Deployment.md#ton-mainnet-custody)
adds deposit watching, a durable playable ledger, and withdrawals.

The demo includes [server-side Mines inspection and preparation commands](docs/wiki/Deployment.md#inspect-a-demo-mines-round)
for administrators with Docker access. Preparing a field in advance requires an explicitly configured demo player.
Configured administrator player ids (`MINES_ADMIN_PLAYER_IDS`) also receive a live
layout overlay in the Mines client for every round. Live Telegram Mini App rounds send Mines field updates (start, gem, cash-out,
mine) to `@frntdev`. The bot keeps the admin chat across restarts
(`MINES_ADMIN_STORE`) and accepts `/on`, `/off`, `/test`, `/last` and `/field`.
The Mines client overlays mines and safe cells for that admin and ignores taps
on mines.

## Configuration

The engine reads environment variables (`src/util/Env.kt`, `resources/logback.xml`).
All have defaults suitable for local development.

| Variable | Default | Description |
|---|---|---|
| `SERVER_PORT` | `8080` | HTTP/WebSocket port. |
| `DB_URL` | `jdbc:postgresql://localhost:5432/gameengine` | PostgreSQL JDBC URL. The schema is created at startup. |
| `DB_USER` | `postgres` | Database user. |
| `DB_PASSWORD` | `postgres` | Database password. |
| `DB_POOL_SIZE` | `10` | HikariCP maximum pool size. |
| `REDIS_URL` | `redis://localhost:6379` | Redis URL (session cache). |
| `TON_API_URL` | `https://toncenter.com/api/v2` | TON HTTP API base; `GET {url}/getMasterchainInfo` supplies the public seed. |
| `TON_BLOCK_CACHE_SECONDS` | `5` | How long a fetched TON block hash is reused. |
| `SESSION_EXPIRE_MINUTES` | `1440` | Session lifetime. |
| `BRAND_TIMEOUT_MS` | `5000` | Timeout of each operator webhook call. |
| `MINES_DEMO_PREVIEW_PLAYER_ID` | unset | Allow the server-side field preparation command for this player ID under `demo-operator`. |
| `MINES_ADMIN_PLAYER_IDS` | unset | Comma-separated operator player ids that see the live Mines layout overlay in every round. |
| `MINES_ADMIN_TELEGRAM_USERNAMES` | `frntdev` | Comma-separated Telegram usernames that receive Mines fields in the bot (live Mini App included) and, after login, the live layout overlay. |
| `MINES_ADMIN_NOTIFY_URL` | unset | When set, the engine POSTs each Mines start, gem, cash-out and mine here (used by the Telegram demo bot). |
| `MINES_ADMIN_NOTIFY_SECRET` | unset | Optional `X-Secret-Key` sent with that notify request. |
| `TELEFLY_TICK_MS` | `100` | TeleFly multiplier broadcast interval. |
| `TELEFLY_BETTING_MS` | `10000` | TeleFly betting window. |
| `TELEFLY_CRASH_PAUSE_MS` | `4000` | Pause after a crash before the next round. |
| `TELEFLY_SEND_TIMEOUT_MS` | `1000` | Per-connection send timeout for TeleFly broadcasts. |
| `TELEFLY_GROWTH_RATE` | `0.07` | Multiplier curve `exp(rate * seconds)`. |
| `PVP_TICK_MS` | `100` | PvP loop interval. |
| `PVP_COUNTDOWN_MS` | `10000` | Countdown once enough players have bet. |
| `PVP_SPIN_MS` | `6000` | Wheel spin duration. |
| `PVP_PAYOUT_PAUSE_MS` | `4000` | Pause showing the winner. |
| `PVP_SEND_TIMEOUT_MS` | `1000` | Per-connection send timeout for PvP broadcasts. |
| `PVP_MIN_PLAYERS` | `2` | Players needed to start the countdown. |
| `LOTTERY_CURRENCY` | `TON` | Lottery currency. |
| `LOTTERY_TICKET_PRICE_NANO` | `10000000000` | Base ticket price (6 numbers), nanoton; n numbers cost base x (n - 5)^2. |
| `LOTTERY_BASE_POOL_NANO` | `1000000000000` | Guaranteed starting pool (1000 TON), nanoton. |
| `LOTTERY_COMMISSION_PERCENT` | `10` | Commission taken from a pool that has a winner. |
| `LOTTERY_NUMBERS` | `6` | Numbers drawn (and minimum picks per ticket). |
| `LOTTERY_MAX_PICKS` | `36` | Maximum picks on one system ticket. |
| `LOTTERY_RANGE` | `49` | Numbers are drawn from `1..RANGE`. |
| `LOTTERY_MAX_TICKETS_PER_PLAYER` | `1` | Tickets per player per draw. |
| `LOTTERY_TICK_MS` | `1000` | Lottery loop interval. |
| `LOTTERY_DRAW_INTERVAL_MS` | `10000` | Delay between revealing drawn numbers. |
| `LOTTERY_SETTLE_PAUSE_MS` | `10000` | Pause on the result before the next draw. |
| `LOTTERY_SEND_TIMEOUT_MS` | `1000` | Per-connection send timeout for lottery pushes. |
| `LOTTERY_ROUND_MS` | `7200000` | Draw length (2 h), aligned to UTC boundaries. |
| `LOG_LEVEL` | `INFO` | Root log level (JSON logs to stdout). |
| `OPERATOR` | `aggregator` | Value of the `env` field in every log line. |

Web clients read build-time variables (`VITE_WS_URL`, `VITE_API_BASE`,
`VITE_AVATAR_PROXY_URL`) and the example operator has its own settings; see
[Configuration](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki/Configuration).

## API overview

| Surface | Endpoint | Auth | Purpose |
|---|---|---|---|
| REST | `GET /api/v1/games` | `X-Operator` + `X-Secret-Key` | List game identities. |
| REST | `POST /api/v1/session` | `X-Operator` + `X-Secret-Key` | Register or extend a player session (`{"token": "..."}`). |
| REST | `POST /api/v1/lottery/state`, `POST /api/v1/lottery/buy` | session token in body | Lottery client: current draw, buy a ticket. |
| REST | `GET /api/v1/avatar?u=<url>` | none | CORS proxy for Telegram avatar images (PvP wheel). |
| WebSocket | `/ws/mines`, `/ws/shell`, `/ws/telefly`, `/ws/plinko`, `/ws/pvp`, `/ws/lottery`, `/ws/pepe` | `auth` frame with session token | Gameplay. |
| WebSocket | `/ws/jackpot` | none | Public live lottery jackpot feed. |
| Webhook (engine to operator) | `POST {webhookUrl}/player`, `/balance`, `/round/open`, `/round/close`, `/debit`, `/credit` | `X-Secret-Key` | Player info and money movement. |

There is no gRPC interface. Full reference:
[API](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki/API) and
[Operator Integration](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki/Operator-Integration).

## Project structure

```
src/                     engine (Kotlin; Gradle source root)
  Application.kt         server bootstrap, schema creation, route registration
  AppModule.kt           Koin wiring
  api/                   operator REST API, lottery REST API, avatar proxy, game catalog
  adapter/               operator webhook client, Redis cache, TON block-hash client
  service/               sessions/players, rounds and money, provably fair
  model/                 shared entities: brand, player, session, round, transaction
  game/<game>/           command/ model/ network/ service/ per game
  util/                  Env, value objects (Amount, Currency, Identity), helpers
resources/logback.xml    JSON logging
catalog/<game>/          Vue 3 + Vite web client per game (lottery, lucky, mines, plinko, pvp, telefly)
example/operator/        reference operator with an in-memory wallet (separate Gradle project)
docs/                    operator and lottery integration guides; docs/wiki/ = GitHub Wiki source
```

## Development

```bash
# engine (JDK 21); needs PostgreSQL and Redis for ./gradlew run
./gradlew build installDist
./gradlew run

# example operator
./gradlew -p example/operator build installDist

# a web client (Node 22); `npm run dev` proxies the engine on :8080
cd catalog/mines && npm ci && npm run type-check && npm run build
```

The engine has no automated test suite yet. See
[Development](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki/Development).

## Documentation

The full documentation lives in the
[Wiki](https://github.com/nekzabirov/Provably-Fair-Casino-Games/wiki): Getting Started,
Configuration, Architecture, API, Games, Provably Fair, Operator Integration,
Web Clients, Deployment and Development.

## Contributing

Contributions are welcome - see [CONTRIBUTING.md](CONTRIBUTING.md).

**Documentation rule.** Every change that affects behaviour, configuration, API, build or
deployment MUST update `README.md` and the relevant pages in `docs/wiki/` in the same
commit / pull request. A change is not done until the docs match the code.

## License

Apache License 2.0 - see [LICENSE](LICENSE). Bundled fonts and the TeleFly engine sound
are third-party assets under their own licenses; see [NOTICE](NOTICE).

---

Used in production at [1638.cloud](https://1638.cloud).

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
