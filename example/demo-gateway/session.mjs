import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createCodeJackpot } from './codejackpot.mjs'
import { openMinesAdminStore } from './mines-admin-store.mjs'
import { formatMinesFieldHtml, normalizeUsername, parseIdList, parseMinesFieldNotice, parseUsernameList, playerLabel } from './mines-field.mjs'
import {
  REFERRAL_MAX_REWARD,
  REFERRAL_MIN_DEPOSIT,
  REFERRAL_RATE_BPS,
  REFERRAL_WELCOME,
  openReferralStore,
  rewardForDeposit,
} from './referral.mjs'
import { telegramAuth } from './telegram.mjs'

const operatorUrl = process.env.OPERATOR_URL ?? 'http://operator:9090'
const custodyUrl = process.env.CUSTODY_URL ?? ''
const custodySecret = process.env.CUSTODY_SECRET ?? process.env.OPERATOR_SECRET ?? 'demo-secret'
const demoPlayerId = process.env.DEMO_PLAYER_ID ?? '42'
const operator = process.env.OPERATOR_IDENTITY ?? 'demo-operator'
const tokenFile = process.env.TELEGRAM_BOT_TOKEN_FILE
const botToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : ''
const telegram = botToken ? telegramAuth(botToken) : null
const referrals = telegram
  ? openReferralStore(process.env.REFERRAL_STORE ?? '/var/lib/fair-casino-session/referrals.sqlite', { codeSecret: botToken })
  : null
const adminPlayerIds = parseIdList(process.env.MINES_ADMIN_PLAYER_IDS)
const adminUsernames = parseUsernameList(process.env.MINES_ADMIN_TELEGRAM_USERNAMES ?? 'frntdev')
const adminChats = parseIdList(process.env.MINES_ADMIN_TELEGRAM_CHAT_IDS)
const minesNotifySecret = process.env.MINES_ADMIN_NOTIFY_SECRET ?? process.env.OPERATOR_SECRET ?? 'demo-secret'
const adminStore = openMinesAdminStore(
  process.env.MINES_ADMIN_STORE ?? '/var/lib/fair-casino-session/mines-admin.sqlite',
)
for (const chatId of adminStore.chats()) adminChats.add(chatId)
for (const chatId of adminChats) adminStore.addChat(chatId)

const ADMIN_HELP = [
  '<b>Админ Mines</b>',
  '/on — включить уведомления',
  '/off — выключить',
  '/test — проверить доставку',
  '/last — последнее поле',
  '/field игрок — поле игрока (@ник или id)',
].join('\n')
const codeJackpot = loadCodeJackpotConfig(
  process.env.CODEJACKPOT_DEMO_CONFIG_FILE ?? process.env.CODEJACKPOT_SANDBOX_CONFIG_FILE,
)

function loadCodeJackpotConfig(path) {
  if (!path) return null
  try {
    const text = readFileSync(path, 'utf8').trim()
    if (!text) return null
    const { appId, secret } = JSON.parse(text)
    return createCodeJackpot({ appId, secret })
  } catch {
    console.error('Invalid CodeJackpot demo config')
    return null
  }
}

async function readBody(request, limit = 8192) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) {
      const error = new Error('body too large')
      error.status = 413
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function login(request, response) {
  if (!telegram) return response.writeHead(503).end()
  if (request.headers.origin !== `https://${request.headers.host}`) return response.writeHead(403).end()

  const launch = telegram.verifyLaunch(await readBody(request))
  if (!launch) return response.writeHead(401).end()
  if (!launch.fresh) {
    const existingPlayer = telegram.playerFromCookie(request.headers.cookie)
    if (existingPlayer !== launch.playerId) return response.writeHead(401).end()
    await saveTelegramProfile(launch).catch(error => {
      console.error('Unable to save Telegram profile:', error.message)
    })
    rememberAdminChat(launch.playerId, launch.telegramId, launch.username)
    await rememberReferral(launch, 5)
    return response.writeHead(204).end()
  }

  if (custodyUrl) {
    try {
      await custodyFetch(`/wallet/${encodeURIComponent(launch.playerId)}`, { method: 'POST' })
      await saveTelegramProfile(launch)
    } catch (error) {
      console.error('Unable to provision custodial wallet:', error.message)
      return response.writeHead(502).end()
    }
  }

  rememberAdminChat(launch.playerId, launch.telegramId, launch.username)
  await rememberReferral(launch, 5)
  response.writeHead(204, { 'Set-Cookie': telegram.issueCookie(launch.playerId) }).end()
}

function isMinesAdmin(playerId, username) {
  if (playerId && adminPlayerIds.has(playerId)) return true
  const nick = normalizeUsername(username)
  return nick != null && adminUsernames.has(nick)
}

function rememberAdminChat(playerId, telegramId, username) {
  if (!Number.isSafeInteger(telegramId) || telegramId < 1) return false
  if (!isMinesAdmin(playerId, username)) return false
  const chatId = String(telegramId)
  const isNew = !adminChats.has(chatId)
  adminChats.add(chatId)
  adminStore.addChat(chatId)
  return isNew
}

async function sendTelegramMessage(chatId, html) {
  if (!botToken) return
  const upstream = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: html,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10_000),
  })
  const data = await upstream.json().catch(() => ({}))
  if (!data.ok) throw new Error(data.description || `telegram HTTP ${upstream.status}`)
}

async function withDisplayName(notice) {
  if (custodyUrl) {
    try {
      const { response, json } = await custodyFetch(`/profile/${encodeURIComponent(notice.playerId)}`)
      if (response.ok && json?.username) return { ...notice, displayName: `@${json.username}` }
      if (response.ok && json?.firstName) return { ...notice, displayName: json.firstName }
    } catch {
      // Fall through to the engine username.
    }
  }
  return { ...notice, displayName: playerLabel(notice) }
}

async function receiveMinesField(request, response) {
  if (request.headers['x-secret-key'] !== minesNotifySecret) return response.writeHead(401).end()
  let body
  try {
    body = JSON.parse(await readBody(request) || '{}')
  } catch {
    return response.writeHead(400).end()
  }
  const parsed = parseMinesFieldNotice(body)
  if (!parsed) return response.writeHead(400).end()
  const notice = await withDisplayName(parsed)
  adminStore.saveNotice(notice)
  if (!botToken || adminChats.size === 0) return response.writeHead(204).end()
  const html = formatMinesFieldHtml(notice)
  await Promise.all([...adminChats].map(chatId => {
    if (adminStore.isMuted(chatId)) return null
    return sendTelegramMessage(chatId, html).catch(error => {
      console.error(`Mines field notify to ${chatId} failed:`, error.message)
    })
  }))
  return response.writeHead(204).end()
}

async function sendStoredField(chatId, notice) {
  if (!notice) {
    await sendTelegramMessage(chatId, 'Нет активного или недавнего поля.')
    return
  }
  await sendTelegramMessage(chatId, formatMinesFieldHtml(notice))
}

async function handleAdminMessage(message) {
  const telegramId = message.from?.id
  const chatId = message.chat?.id
  const playerId = telegram?.playerIdOf(telegramId)
  if (!playerId || !isMinesAdmin(playerId, message.from?.username)) return
  const isNew = rememberAdminChat(playerId, chatId, message.from?.username)
  const text = typeof message.text === 'string' ? message.text.trim() : ''
  const [raw = '/start', ...args] = text.split(/\s+/)
  const command = raw.replace(/@\w+$/, '').toLowerCase()
  if (command === '/start' || command === '/help' || (isNew && !text.startsWith('/'))) {
    await sendTelegramMessage(chatId, ADMIN_HELP)
    return
  }
  if (command === '/on') {
    adminStore.setMuted(String(chatId), false)
    await sendTelegramMessage(chatId, 'Уведомления включены.')
    return
  }
  if (command === '/off') {
    adminStore.setMuted(String(chatId), true)
    await sendTelegramMessage(chatId, 'Уведомления выключены. /on — включить, /last — последнее поле.')
    return
  }
  if (command === '/test') {
    await sendTelegramMessage(chatId, formatMinesFieldHtml({
      event: 'start',
      playerId: 'test',
      username: 'frntdev',
      displayName: '@frntdev',
      currency: 'TON',
      mineCount: 3,
      stake: 100_000_000,
      payout: 0,
      mines: [0, 7, 24],
      opened: [],
      hit: null,
    }))
    return
  }
  if (command === '/last') {
    await sendStoredField(chatId, adminStore.lastNotice())
    return
  }
  if (command === '/field') {
    await sendStoredField(chatId, adminStore.findNotice(args.join(' ')))
  }
}

async function saveTelegramProfile(launch) {
  if (!custodyUrl) return
  const { response } = await custodyFetch(`/profile/${encodeURIComponent(launch.playerId)}`, {
    method: 'POST',
    body: JSON.stringify({
      telegramId: launch.telegramId,
      username: launch.username,
      firstName: launch.firstName,
    }),
  })
  if (!response.ok) throw new Error(`profile HTTP ${response.status}`)
}

async function custodyFetch(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${custodyUrl}${path}`, {
    method,
    headers: {
      'X-Secret-Key': custodySecret,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body,
    signal: AbortSignal.timeout(20_000),
  })
  const text = await response.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = { error: text }
  }
  return { response, json }
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

let cachedRubPerTon = null
let cachedRubAt = 0

async function tonRubRate() {
  if (cachedRubPerTon != null && Date.now() - cachedRubAt < 60_000) return cachedRubPerTon
  try {
    const upstream = await fetch('https://tonapi.io/v2/rates?tokens=ton&currencies=rub', {
      signal: AbortSignal.timeout(4000),
    })
    if (!upstream.ok) return cachedRubPerTon
    const data = await upstream.json()
    const price = data?.rates?.TON?.prices?.RUB ?? data?.rates?.ton?.prices?.RUB
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
      cachedRubPerTon = price
      cachedRubAt = Date.now()
    }
  } catch (error) {
    console.error('Unable to fetch TON/RUB rate:', error.message)
  }
  return cachedRubPerTon
}

let botUsernamePromise = null

function ensureBotUsername() {
  if (!botToken) return Promise.resolve(null)
  if (!botUsernamePromise) {
    botUsernamePromise = fetch(`https://api.telegram.org/bot${botToken}/getMe`, {
      signal: AbortSignal.timeout(8000),
    }).then(async upstream => {
      const data = await upstream.json().catch(() => ({}))
      const username = data.result?.username
      if (!data.ok || typeof username !== 'string' || !/^[A-Za-z0-9_]{5,32}$/.test(username)) {
        throw new Error('bot username unavailable')
      }
      return username
    }).catch(error => {
      botUsernamePromise = null
      console.error('Unable to resolve bot username:', error.message)
      return null
    })
  }
  return botUsernamePromise
}

async function rememberReferral(launch, limit) {
  if (!referrals) return
  try {
    if (launch.startParam) referrals.attribute(launch.playerId, launch.startParam)
    await settleReferrals(launch.playerId, limit)
  } catch (error) {
    console.error('referral update failed:', error.message)
  }
}

async function settleReferrals(playerId, limit) {
  if (!referrals || !custodyUrl) return
  for (const row of referrals.unsettledFor(playerId, limit)) {
    try {
      const { response, json } = await custodyFetch(`/ledger/${encodeURIComponent(row.referredId)}/deposits`)
      if (!response.ok || json?.total == null) continue
      const total = BigInt(json.total)
      referrals.noteDeposit(row.referredId, total)
      const reward = rewardForDeposit(total)
      if (!reward.qualified) continue
      const referrer = await custodyFetch(`/ledger/${encodeURIComponent(row.referrerId)}/credit`, {
        method: 'POST',
        body: JSON.stringify({ amount: reward.referrerReward.toString(), id: `referral:${row.referredId}` }),
      })
      if (!referrer.response.ok) continue
      const welcome = await custodyFetch(`/ledger/${encodeURIComponent(row.referredId)}/credit`, {
        method: 'POST',
        body: JSON.stringify({ amount: reward.welcome.toString(), id: `referral-welcome:${row.referredId}` }),
      })
      if (!welcome.response.ok) continue
      referrals.markRewarded(row.referredId, {
        depositTotal: total,
        referrerReward: reward.referrerReward,
        welcome: reward.welcome,
      })
    } catch (error) {
      console.error('referral settle failed:', error.message)
    }
  }
}

async function friendName(playerId) {
  if (!custodyUrl) return 'Друг'
  try {
    const { response, json } = await custodyFetch(`/profile/${encodeURIComponent(playerId)}`)
    if (!response.ok) return 'Друг'
    if (typeof json?.username === 'string' && json.username) return `@${json.username}`
    if (typeof json?.firstName === 'string' && json.firstName.trim()) return json.firstName.trim().slice(0, 64)
  } catch {
    // A missing profile still leaves the friend visible.
  }
  return 'Друг'
}

async function telegramReferral(response, cookiePlayer) {
  if (!cookiePlayer) return response.writeHead(401).end()
  if (!referrals) return sendJson(response, 503, { error: 'referral unavailable' })
  const code = referrals.codeFor(cookiePlayer)
  await settleReferrals(cookiePlayer, 20)
  const summary = referrals.summary(cookiePlayer)
  const [username, friends] = await Promise.all([
    ensureBotUsername(),
    Promise.all(summary.friends.map(async friend => ({
      name: await friendName(friend.referredId),
      createdAt: friend.createdAt,
      status: friend.rewardedAt ? 'rewarded' : 'waiting',
      deposit: friend.depositTotal.toString(),
      reward: friend.referrerReward.toString(),
    }))),
  ])
  return sendJson(response, 200, {
    code,
    link: username ? `https://t.me/${username}?startapp=${code}` : null,
    invited: summary.invited,
    qualified: summary.qualified,
    earned: summary.earned.toString(),
    minDeposit: REFERRAL_MIN_DEPOSIT.toString(),
    welcome: REFERRAL_WELCOME.toString(),
    ratePercent: Number(REFERRAL_RATE_BPS / 100n),
    maxReward: REFERRAL_MAX_REWARD.toString(),
    friends,
  })
}

async function telegramWallet(request, response, cookiePlayer) {
  if (!cookiePlayer) return response.writeHead(401).end()
  if (!custodyUrl) return sendJson(response, 503, { error: 'custody unavailable' })

  if (request.method === 'GET') {
    const [{ response: upstream, json }, rubPerTon] = await Promise.all([
      custodyFetch(`/wallet/${encodeURIComponent(cookiePlayer)}`),
      tonRubRate(),
    ])
    const body = json && typeof json === 'object' ? { ...json, rubPerTon } : json
    return sendJson(response, upstream.status, body)
  }

  if (request.method === 'POST' && request.url === '/telegram/withdraw') {
    const raw = await readBody(request)
    let body
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      return sendJson(response, 400, { error: 'invalid json' })
    }
    const { response: upstream, json } = await custodyFetch('/withdraw', {
      method: 'POST',
      body: JSON.stringify({
        accountId: cookiePlayer,
        destination: body.destination,
        amount: body.amount,
        id: body.id,
      }),
    })
    return sendJson(response, upstream.status, json)
  }

  return response.writeHead(404).end()
}

createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  response.setHeader('X-Content-Type-Options', 'nosniff')

  try {
    if (request.method === 'POST' && request.url === '/mines/field') {
      await receiveMinesField(request, response)
      return
    }

    if (request.method === 'POST' && request.url === '/telegram/session') {
      await login(request, response)
      return
    }

    const cookiePlayer = telegram?.playerFromCookie(request.headers.cookie)
    if (request.method === 'GET' && request.url === '/telegram/session') {
      if (!cookiePlayer) return response.writeHead(401).end()
      return response.writeHead(204, { 'X-Demo-Player-Id': cookiePlayer }).end()
    }

    if (request.method === 'GET' && request.url === '/telegram/codejackpot/games') {
      if (!cookiePlayer) return response.writeHead(401).end()
      if (!codeJackpot) return response.writeHead(404).end()
      try {
        return sendJson(response, 200, { games: await codeJackpot.games() })
      } catch (error) {
        console.error('CodeJackpot catalogue failed', error.providerCode ?? error.name)
        return sendJson(response, error.status ?? 502, { error: 'CodeJackpot is unavailable' })
      }
    }

    if (request.method === 'POST' && request.url === '/telegram/codejackpot/launch') {
      if (!cookiePlayer) return response.writeHead(401).end()
      if (request.headers.origin !== `https://${request.headers.host}`) return response.writeHead(403).end()
      if (!codeJackpot) return response.writeHead(404).end()
      let body
      try {
        body = JSON.parse(await readBody(request))
      } catch (error) {
        return sendJson(response, error.status ?? 400, { error: 'Invalid launch request' })
      }
      if (typeof body?.gameId !== 'string' || !body.gameId || body.gameId.length > 128) {
        return sendJson(response, 400, { error: 'Invalid game ID' })
      }
      try {
        const url = await codeJackpot.launch({ player: cookiePlayer, gameId: body.gameId, platform: body.platform })
        return sendJson(response, 200, { url })
      } catch (error) {
        if (error.status !== 404) console.error('CodeJackpot launch failed', error.providerCode ?? error.name)
        return sendJson(response, error.status ?? 502, { error: 'Unable to launch CodeJackpot game' })
      }
    }

    if (request.method === 'GET' && request.url === '/telegram/referral') {
      await telegramReferral(response, cookiePlayer)
      return
    }

    if (
      (request.method === 'GET' && request.url === '/telegram/wallet') ||
      (request.method === 'POST' && request.url === '/telegram/withdraw')
    ) {
      await telegramWallet(request, response, cookiePlayer)
      return
    }

    if (request.method === 'POST' && request.url === '/telegram/stars-invoice') {
      await createStarsInvoice(request, response, cookiePlayer)
      return
    }

    if (request.method !== 'GET' || request.url !== '/demo/session.js') return response.writeHead(404).end()

    // Nginx supplies the verified player from its auth subrequest. If HTTP Basic
    // short-circuited that check, still prefer a valid Telegram cookie.
    const telegramPlayer = request.headers['x-demo-player-id'] || cookiePlayer
    const playCurrency = currencyFromCookie(request.headers.cookie)
    const playerId = encodeURIComponent(telegramPlayer || demoPlayerId)
    const session = await fetch(`${operatorUrl}/session/${playerId}`, {
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    })
    if (!session.ok) throw new Error(`Operator HTTP ${session.status}`)

    const { token } = await session.json()
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]+$/.test(token)) {
      throw new Error('Invalid operator session token')
    }

    response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' })
    response.end(
      `document.documentElement.dataset.demoSessionToken = ${JSON.stringify(token)};\n` +
      `document.documentElement.dataset.demoOperator = ${JSON.stringify(operator)};\n` +
      `document.documentElement.dataset.demoCurrency = ${JSON.stringify(playCurrency)};\n` +
      (telegramPlayer ? 'import("/telegram/webapp.js?v=referral-1");\n' : ''),
    )
  } catch (error) {
    console.error('Unable to serve demo session:', error.message)
    const status = error.status ?? 502
    if (request.url?.startsWith('/telegram/')) {
      return sendJson(response, status, { error: error.message || 'unavailable' })
    }
    response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('Demo operator unavailable')
  }
}).listen(8081, '0.0.0.0', () => {
  if (codeJackpot) {
    const warmCodeJackpotCatalog = () => codeJackpot.warmCatalog().catch(error => {
      console.error('CodeJackpot catalogue refresh failed', error.providerCode ?? error.name)
    })
    warmCodeJackpotCatalog()
    setInterval(warmCodeJackpotCatalog, 4 * 60 * 1000).unref()
  }
  pollTelegramPayments().catch(error => console.error('Stars poll failed:', error.message))
  resolveAdminUsernames().catch(error => console.error('Mines admin lookup failed:', error.message))
})

async function resolveAdminUsernames() {
  for (const chatId of adminChats) adminStore.addChat(chatId)
  if (!botToken || adminUsernames.size === 0) return
  await Promise.all([...adminUsernames].map(async username => {
    const upstream = await fetch(
      `https://api.telegram.org/bot${botToken}/getChat?chat_id=${encodeURIComponent(`@${username}`)}`,
      { signal: AbortSignal.timeout(10_000) },
    )
    const data = await upstream.json().catch(() => ({}))
    const chatId = data.result?.id
    if (data.ok && Number.isSafeInteger(chatId) && chatId > 0) {
      adminChats.add(String(chatId))
      adminStore.addChat(chatId)
    }
  }))
}

function currencyFromCookie(header) {
  const raw = (header ?? '').split(';').map(part => part.trim()).find(part => part.startsWith('fair_casino_currency='))
  return raw?.slice('fair_casino_currency='.length) === 'XTR' ? 'XTR' : 'TON'
}

async function createStarsInvoice(request, response, cookiePlayer) {
  if (!cookiePlayer) return response.writeHead(401).end()
  if (!botToken) return sendJson(response, 503, { error: 'bot unavailable' })
  let body
  try {
    body = JSON.parse(await readBody(request) || '{}')
  } catch {
    return sendJson(response, 400, { error: 'invalid json' })
  }
  const amount = Number(body.amount)
  if (!Number.isInteger(amount) || amount < 1 || amount > 100000) {
    return sendJson(response, 400, { error: 'invalid amount' })
  }
  const payload = `xtr:${cookiePlayer}:${randomUUID()}`
  const upstream = await fetch(`https://api.telegram.org/bot${botToken}/createInvoiceLink`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Telegram Stars',
      description: `${amount} Stars`,
      payload,
      currency: 'XTR',
      prices: [{ label: 'Stars', amount }],
    }),
    signal: AbortSignal.timeout(10_000),
  })
  const data = await upstream.json().catch(() => ({}))
  if (!data.ok || typeof data.result !== 'string') {
    return sendJson(response, 502, { error: data.description || 'invoice failed' })
  }
  return sendJson(response, 200, { invoiceUrl: data.result, amount })
}

let telegramOffset = 0
async function pollTelegramPayments() {
  if (!botToken) return
  const allowed = encodeURIComponent(JSON.stringify(['pre_checkout_query', 'message']))
  while (true) {
    try {
      const upstream = await fetch(
        `https://api.telegram.org/bot${botToken}/getUpdates?timeout=25&offset=${telegramOffset}&allowed_updates=${allowed}`,
        { signal: AbortSignal.timeout(30_000) },
      )
      const data = await upstream.json()
      if (!data.ok) {
        await new Promise(resolve => setTimeout(resolve, 3000))
        continue
      }
      for (const update of data.result ?? []) {
        telegramOffset = update.update_id + 1
        const query = update.pre_checkout_query
        if (query) {
          await fetch(`https://api.telegram.org/bot${botToken}/answerPreCheckoutQuery`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pre_checkout_query_id: query.id, ok: true }),
          }).catch(error => console.error('pre-checkout failed:', error.message))
        }
        const payment = update.message?.successful_payment
        if (payment?.currency === 'XTR' && typeof payment.invoice_payload === 'string') {
          const [, playerId] = payment.invoice_payload.split(':')
          if (playerId) {
            const id = `stars:${payment.telegram_payment_charge_id}`
            const amount = BigInt(payment.total_amount)
            const { response: credited } = await custodyFetch(
              `/ledger/${encodeURIComponent(`${playerId}__xtr`)}/credit`,
              { method: 'POST', body: JSON.stringify({ amount: amount.toString(), id }) },
            )
            if (!credited.ok) console.error('Unable to credit Stars', credited.status)
          }
        }
        const message = update.message
        if (message && !message.successful_payment) {
          await handleAdminMessage(message).catch(error => {
            console.error('Mines admin command failed:', error.message)
          })
        }
      }
    } catch (error) {
      console.error('Stars poll error:', error.message)
      await new Promise(resolve => setTimeout(resolve, 3000))
    }
  }
}
