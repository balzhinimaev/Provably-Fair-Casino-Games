# Deployment

## What you deploy

| Component | Image / artifact | Needs |
|---|---|---|
| Engine | root `Dockerfile` (builds with Gradle, runs `/app/bin/ton-game` on a JRE 21) | PostgreSQL, Redis, outbound HTTPS to the TON API, the operators' webhooks |
| Web clients | `catalog/<game>/Dockerfile` (builds with Node 22, serves with nginx) | a route from `/ws/` and `/api/` on the client origin to the engine |
| Example operator | `example/operator/Dockerfile` | for testing only; replace it with your own backend |

`./gradlew installDist` produces a plain distribution in `build/install/ton-game`
(`bin/ton-game` plus `lib/`), if you prefer to run without Docker. The engine needs a
Java 21 runtime.

## Run exactly one engine instance

TeleFly, PvP and the lottery are driven by loops inside the engine process, and their live
round state (bets, pot, multiplier) is held in memory. Two engine replicas would run two
independent rounds of each shared game and two competing lottery loops. Run a single
replica; restart it with a rolling "stop then start" strategy, not "start then stop".

On restart, TeleFly and PvP reconcile rounds left open by the previous process and the
lottery resumes its persisted draw.

## Database

- PostgreSQL (16 is used in development). Point `DB_URL`, `DB_USER`, `DB_PASSWORD` at it.
- The engine creates all tables at startup (`SchemaUtils.create`) and applies a few
  idempotent `ALTER ... IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` statements; there is
  no separate migration step. The database user therefore needs DDL rights.
- Back it up like any ledger: `transactions` and `rounds` are the audit trail of every
  webhook money movement.
- Operators are added with SQL (`INSERT INTO brands ...`), see
  [Operator Integration](Operator-Integration).

## Redis

Only used as a cache of session lookups (`session:<token>`, expiring with the session).
It can be restarted or flushed at any time; lookups fall back to PostgreSQL.

## Network and proxies

- The engine listens on `SERVER_PORT` (8080) on all interfaces, plain HTTP. Terminate TLS
  in front of it.
- WebSockets: forward the `Upgrade`/`Connection` headers and keep idle timeouts above
  60 s. The engine pings every 25 s and closes peers that stay silent for 60 s.
- Serve each web client so that `/ws/` and `/api/` on its origin reach the engine (the
  client images do this with `ENGINE_URL`), or build the clients with an absolute
  `VITE_WS_URL` / `VITE_API_BASE`.
- Expose `/api/v1/games` and `/api/v1/session` only to operator backends if you can; they
  are authenticated with the brand secret either way.
- The engine must reach the TON API (`TON_API_URL`, default `https://toncenter.com/api/v2`).
  If it cannot, new rounds cannot be seeded and fail; shared games reuse the last good
  seed for a while. For heavy traffic consider your own TON API endpoint, since public
  endpoints rate-limit anonymous clients.

## Health and logs

There is no dedicated health endpoint; use a TCP check on the engine port (an HTTP request
to `/api/v1/games` without credentials returns `401` once the server is up).

Logs are JSON lines on stdout (`ts`, `level`, `logger`, `msg`, `stack`, `service`, `env`).
Set `LOG_LEVEL` for verbosity and `OPERATOR` for the `env` field. A rejected or failed operator webhook
surfaces as the error `Operator rejected <path> (<status>)`.

## Configuration

Every setting is an environment variable; see [Configuration](Configuration). The defaults
are development values: always set `DB_PASSWORD` and the brand secrets for production.

## Docker Compose

`docker-compose.yml` is a development stack (fixed passwords, published database ports,
demo brand). Use it as a starting point, not as a production deployment.

## Demo browser login

The optional gateway serves a responsive, searchable game catalog and all six clients on a single HTTPS port
with a browser username and password prompt. It creates a session for the shared
demo player when a game opens. The session token is delivered via a same-origin
script, and the game continues to use it for its WebSocket or REST authentication.

Create an nginx-readable htpasswd file, then supply its absolute path as
`DEMO_AUTH_FILE`. Set `DEMO_TLS_VOLUME` to the name of the Docker volume containing
the TLS files, and `DEMO_TLS_CERT_NAME` to the certificate directory name under
`live/` in that volume. The directory needs `fullchain.pem` and `privkey.pem`. Set
`DEMO_BIND` to the desired host interface (default `127.0.0.1`) and `DEMO_PORT` to
the host port (default `8090`). `DEMO_PLAYER_ID` defaults to `42`.

Append `-f example/demo-gateway/compose.yml` after the base file and any local
override files in the existing Compose command. Build the updated game images and
start the stack. In a shared deployment, keep the operator, engine, datastores
and individual game ports private. Open the HTTPS URL for the name on the
certificate and enter the htpasswd credentials. After certificate renewal,
reload the gateway with `docker compose exec -T demo-gateway nginx -s reload`,
using the same Compose files and project name.

The lobby HTML and its WebP artwork are mounted from `example/demo-gateway/`.
Recreate the gateway to apply changes to its mounts or nginx configuration.

### Demo host scripts

`example/demo-gateway/fair-casino` starts the demo stack and prints local game links.
Use `fair-casino tunnel <game>` under SSH to keep the connection open or `fair-casino
rebuild` to rebuild the containers. The bundled `compose.local.yml` binds the engine,
operator and game clients to loopback and leaves PostgreSQL and Redis on the Docker network.

`example/demo-gateway/fair-casino-web start` starts the HTTPS gateway. The same script
supports `status`, `reload-tls`, and `stop`. Set `FAIR_CASINO_ENV_FILE` to the path of
the private Compose environment file containing the HTTPS gateway settings above.
The default path is `fair-casino/compose.env` under `${XDG_CONFIG_HOME:-$HOME/.config}`.
Both scripts use the `provably-fair` Compose project by default. Set `FAIR_CASINO_PROJECT`
to use a different project name.

## Telegram Mini App

1. Set `DEMO_TELEGRAM_TOKEN_FILE` in the gateway's Compose environment to the
   absolute path of a private file containing the bot token. Set its permissions to `0600`.
2. Start or recreate `demo-session` and `demo-gateway` using the Compose files above.
3. In BotFather's menu button settings, set the Mini App URL to the public HTTPS
   gateway URL with `/telegram/` appended. Open it using the menu button in the bot's chat.
   [Telegram menu buttons](https://core.telegram.org/bots/webapps#launching-mini-apps-from-the-menu-button)

Download the bot's profile PNG from the public gateway path `/botavatar`.
The gateway serves it from `example/demo-gateway/lobby/botavatar.png`.

The gateway checks the signature and accepts a new login within five minutes
of Telegram issuing `initData`. It sets a 12-hour HTTP-only session cookie.
The gateway derives a separate operator identity from the verified Telegram account
and bot token. This keeps raw Telegram account IDs out of game usernames and gives
each player an individual virtual demo balance. Rotating the bot token changes
these identities. The example operator stores balances in memory.

Forward the original host and port if placing another reverse proxy in front of the
gateway. The login endpoint checks that the browser's `Origin` matches that public host.

## TON testnet wallet provisioning

The offline example in `example/custody-testnet` generates a TON Wallet V5R1 address and
stores its 24-word recovery phrase in SQLite with AES-256-GCM encryption. It returns
the same public address when called again with the same test account ID. It returns no
recovery phrase. It is separate from Telegram, the game operator, and payment processing.

Run it with synthetic account IDs and disposable storage under Node.js 24 or later.

```bash
cd example/custody-testnet
npm ci
testnet_dir=$(mktemp -d)
umask 077
openssl rand -out "$testnet_dir/encryption-key" 32
export TON_TESTNET_WALLET_KEY_FILE="$testnet_dir/encryption-key"
export TON_TESTNET_WALLET_DB="$testnet_dir/wallets.sqlite"
node provision.mjs test-account-1
npm test
```

The local key file is for testnet. Custody of real funds calls for an isolated
signing service, production key management and tested recovery, and a durable
operator ledger with deposit and withdrawal reconciliation.

## Inspect a demo Mines round

On the Docker host, run this from the repository root with Node.js 22.18 or later:

```bash
node example/demo-gateway/mines-admin.mjs 42
```

Replace `42` with the demo player's ID if `DEMO_PLAYER_ID` is configured. Pass any
Compose options such as `-p` or `-f` after the player ID to select the running stack.
The command reads a snapshot of the active demo rounds with no opened cells and draws
each 5×5 board in the terminal. `*` marks a mine and `.` marks a safe cell. Access is
through Docker on the host. The command is intended for demo diagnostics.

To prepare a field before a demo round starts, set the engine's
`MINES_DEMO_PREVIEW_PLAYER_ID` to the gateway's demo player ID and restart the
engine. Then run this on the Docker host:

```bash
node example/demo-gateway/mines-admin.mjs --prepare 17
```

Choose the same number of mines when starting the next round. A prepared field
expires after ten minutes and is consumed once by the configured player's next
successful start with the matching mine count. Running the preparation command
again replaces the pending field. The prepared round uses demo-specific seed values
and discloses them through the existing fairness panel after completion.
