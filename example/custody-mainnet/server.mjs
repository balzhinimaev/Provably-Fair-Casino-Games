import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { openLedger } from './ledger.mjs'
import { openProfiles } from './profiles.mjs'
import { createTonClient, fetchIncomingTransactions, MIN_WITHDRAW, parseMainnetAddress, sendFromWallet } from './ton-client.mjs'
import { openMainnetWalletStore } from './wallet-store.mjs'
import { startDepositWatcher } from './watcher.mjs'

const port = Number(process.env.CUSTODY_PORT ?? 8091)
const secret = process.env.CUSTODY_SECRET ?? process.env.OPERATOR_SECRET ?? 'demo-secret'
const walletDb = process.env.TON_MAINNET_WALLET_DB ?? '/var/lib/fair-casino/mainnet-wallets.sqlite'
const ledgerDb = process.env.TON_MAINNET_LEDGER_DB ?? '/var/lib/fair-casino/mainnet-ledger.sqlite'
const profileDb = process.env.TON_MAINNET_PROFILE_DB ?? '/var/lib/fair-casino/telegram-profiles.sqlite'
const keyFile = process.env.TON_MAINNET_WALLET_KEY_FILE
const tonEndpoint = process.env.TON_API_URL ?? 'https://toncenter.com/api/v2/jsonRPC'
const tonApiKey = process.env.TON_API_KEY ?? ''
const pollMs = Number(process.env.TON_DEPOSIT_POLL_MS ?? 20_000)
const startingBalance = BigInt(process.env.OPERATOR_START_BALANCE ?? '0')

if (!keyFile) {
  console.error('TON_MAINNET_WALLET_KEY_FILE is required')
  process.exit(1)
}

const encryptionKey = readFileSync(keyFile)
const store = openMainnetWalletStore(walletDb, encryptionKey)
const ledger = openLedger(ledgerDb, { startingBalance })
const profiles = openProfiles(profileDb)
const ton = createTonClient({ endpoint: tonEndpoint, apiKey: tonApiKey || undefined })

const watcher = startDepositWatcher({
  store,
  ledger,
  intervalMs: pollMs,
  fetchIncoming: address => fetchIncomingTransactions(ton, address),
  log: {
    info: message => console.log(message),
    error: message => console.error(message),
  },
})

function authorized(request) {
  return request.headers['x-secret-key'] === secret
}

async function readJson(request, limit = 8192) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error('body too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw Object.assign(new Error('invalid json'), { status: 400 })
  }
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body, (_, value) => (typeof value === 'bigint' ? value.toString() : value))
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  response.end(payload)
}

async function handle(request, response) {
  const url = new URL(request.url, 'http://custody.local')
  if (!authorized(request) && url.pathname !== '/health') {
    return sendJson(response, 401, { error: 'unauthorized' })
  }

  if (request.method === 'GET' && url.pathname === '/health') {
    return sendJson(response, 200, { ok: true, network: 'mainnet' })
  }

  const walletMatch = url.pathname.match(/^\/wallet\/([A-Za-z0-9_-]{1,128})$/)
  if (request.method === 'POST' && walletMatch) {
    const accountId = walletMatch[1]
    const address = await store.provision(accountId)
    const balance = ledger.balance(accountId)
    const stars = ledger.balance(`${accountId}__xtr`)
    return sendJson(response, 200, {
      network: 'mainnet',
      accountId,
      address,
      balance: balance.toString(),
      stars: stars.toString(),
    })
  }

  if (request.method === 'GET' && walletMatch) {
    const accountId = walletMatch[1]
    let address = store.addressOf(accountId)
    if (!address) address = await store.provision(accountId)
    const balance = ledger.balance(accountId)
    const stars = ledger.balance(`${accountId}__xtr`)
    return sendJson(response, 200, {
      network: 'mainnet',
      accountId,
      address,
      balance: balance.toString(),
      stars: stars.toString(),
    })
  }

  const balanceMatch = url.pathname.match(/^\/ledger\/([A-Za-z0-9_-]{1,128})\/balance$/)
  if (request.method === 'GET' && balanceMatch) {
    return sendJson(response, 200, { balance: ledger.balance(balanceMatch[1]).toString() })
  }

  const depositsMatch = url.pathname.match(/^\/ledger\/([A-Za-z0-9_-]{1,128})\/deposits$/)
  if (request.method === 'GET' && depositsMatch) {
    const summary = ledger.depositSummary(depositsMatch[1])
    return sendJson(response, 200, { total: summary.total.toString(), count: summary.count })
  }

  const debitMatch = url.pathname.match(/^\/ledger\/([A-Za-z0-9_-]{1,128})\/debit$/)
  if (request.method === 'POST' && debitMatch) {
    const body = await readJson(request)
    const amount = BigInt(body.amount)
    const id = String(body.id ?? '')
    const result = ledger.debit(debitMatch[1], amount, id)
    if (!result.ok) return sendJson(response, 402, { error: 'insufficient funds', balance: result.balance.toString() })
    return sendJson(response, 200, { balance: result.balance.toString(), duplicate: result.duplicate })
  }

  const creditMatch = url.pathname.match(/^\/ledger\/([A-Za-z0-9_-]{1,128})\/credit$/)
  if (request.method === 'POST' && creditMatch) {
    const body = await readJson(request)
    const amount = BigInt(body.amount)
    const id = String(body.id ?? '')
    const result = ledger.credit(creditMatch[1], amount, id)
    if (!result.ok) return sendJson(response, 409, { error: 'ledger conflict' })
    return sendJson(response, 200, { balance: result.balance.toString(), duplicate: result.duplicate })
  }

  if (request.method === 'POST' && url.pathname === '/withdraw') {
    const body = await readJson(request)
    const accountId = String(body.accountId ?? '')
    const destination = String(body.destination ?? '')
    const amount = BigInt(body.amount)
    const id = String(body.id || randomUUID())
    if (!parseMainnetAddress(destination)) return sendJson(response, 400, { error: 'invalid destination' })
    if (amount < MIN_WITHDRAW) return sendJson(response, 400, { error: 'amount below minimum' })

    // Ensure deposit wallet exists (and house wallet for payouts when needed).
    await store.provision(accountId)

    const started = ledger.beginWithdraw(id, accountId, destination, amount)
    if (started.status === 'rejected') {
      return sendJson(response, 402, { error: 'insufficient funds', balance: started.balance.toString() })
    }
    if (started.duplicate && started.status !== 'pending') {
      return sendJson(response, 200, {
        id,
        status: started.status,
        tonHash: started.tonHash,
        balance: started.balance.toString(),
      })
    }

    try {
      // Prefer sending from the player's custodial wallet (their deposits live there).
      // If that wallet cannot cover amount+gas, fall back to the house hot wallet.
      let sent
      try {
        sent = await sendFromWallet(ton, store, accountId, destination, amount)
      } catch (playerError) {
        await store.provision('__house__')
        try {
          sent = await sendFromWallet(ton, store, '__house__', destination, amount)
        } catch {
          throw playerError
        }
      }
      ledger.finishWithdraw(id, { status: 'sent', tonHash: `seqno:${sent.seqno}:${sent.from}` })
      return sendJson(response, 200, {
        id,
        status: 'sent',
        from: sent.from,
        seqno: sent.seqno,
        balance: ledger.balance(accountId).toString(),
      })
    } catch (error) {
      ledger.refundWithdraw(id, accountId, amount)
      return sendJson(response, 502, { error: error.message, id, status: 'failed' })
    }
  }

  const profileMatch = url.pathname.match(/^\/profile\/([A-Za-z0-9_-]{1,128})$/)
  if (request.method === 'GET' && profileMatch) {
    const profile = profiles.get(profileMatch[1])
    if (!profile) return sendJson(response, 404, { error: 'not found' })
    return sendJson(response, 200, profile)
  }

  if (request.method === 'POST' && profileMatch) {
    const body = await readJson(request)
    const saved = profiles.save(profileMatch[1], {
      telegramId: Number(body.telegramId),
      username: body.username ?? null,
      firstName: body.firstName ?? null,
    })
    return sendJson(response, 200, saved)
  }

  if (request.method === 'GET' && url.pathname === '/house') {
    const address = await store.provision('__house__')
    return sendJson(response, 200, { network: 'mainnet', address, role: 'withdraw-hot-wallet' })
  }

  return sendJson(response, 404, { error: 'not found' })
}

const server = createServer((request, response) => {
  handle(request, response).catch(error => {
    const status = error.status ?? 500
    console.error(error)
    sendJson(response, status, { error: error.message || 'internal error' })
  })
})

server.listen(port, '0.0.0.0', () => {
  console.log(`custody-mainnet listening on ${port}`)
})

function shutdown() {
  watcher.stop()
  store.close()
  ledger.close()
  profiles.close()
  server.close(() => process.exit(0))
}

process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
