import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { telegramAuth } from './telegram.mjs'

const operatorUrl = process.env.OPERATOR_URL ?? 'http://operator:9090'
const demoPlayerId = process.env.DEMO_PLAYER_ID ?? '42'
const operator = process.env.OPERATOR_IDENTITY ?? 'demo-operator'
const tokenFile = process.env.TELEGRAM_BOT_TOKEN_FILE
const botToken = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : ''
const telegram = botToken ? telegramAuth(botToken) : null

async function login(request, response) {
  if (!telegram) return response.writeHead(503).end()
  if (request.headers.origin !== `https://${request.headers.host}`) return response.writeHead(403).end()

  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 8192) return response.writeHead(413).end()
    chunks.push(chunk)
  }

  const launch = telegram.verifyLaunch(Buffer.concat(chunks).toString('utf8'))
  if (!launch) return response.writeHead(401).end()
  if (!launch.fresh) {
    const existingPlayer = telegram.playerFromCookie(request.headers.cookie)
    return response.writeHead(existingPlayer === launch.playerId ? 204 : 401).end()
  }
  response.writeHead(204, { 'Set-Cookie': telegram.issueCookie(launch.playerId) }).end()
}

createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  response.setHeader('X-Content-Type-Options', 'nosniff')

  try {
    if (request.method === 'POST' && request.url === '/telegram/session') {
      await login(request, response)
      return
    }

    const cookiePlayer = telegram?.playerFromCookie(request.headers.cookie)
    if (request.method === 'GET' && request.url === '/telegram/session') {
      if (!cookiePlayer) return response.writeHead(401).end()
      return response.writeHead(204, { 'X-Demo-Player-Id': cookiePlayer }).end()
    }

    if (request.method !== 'GET' || request.url !== '/demo/session.js') return response.writeHead(404).end()

    // Nginx supplies the verified player from its auth subrequest. If HTTP Basic
    // short-circuited that check, still prefer a valid Telegram cookie.
    const telegramPlayer = request.headers['x-demo-player-id'] || cookiePlayer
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
      (telegramPlayer ? 'import("/telegram/webapp.js");\n' : ''),
    )
  } catch (error) {
    console.error('Unable to serve demo session:', error.message)
    response.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('Demo operator unavailable')
  }
}).listen(8081, '0.0.0.0')
