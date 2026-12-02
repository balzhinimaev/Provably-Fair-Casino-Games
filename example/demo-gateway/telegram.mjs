import { createHmac, timingSafeEqual } from 'node:crypto'

const cookieName = '__Host-fair-casino'
const launchLifetime = 5 * 60
const sessionLifetime = 12 * 60 * 60
const playerPattern = /^tg-[a-f0-9]{32}$/

function hmac(key, value) {
  return createHmac('sha256', key).update(value).digest()
}

function matchesHash(hash, expected) {
  return typeof hash === 'string' && /^[a-f0-9]{64}$/i.test(hash) &&
    timingSafeEqual(Buffer.from(hash, 'hex'), expected)
}

export function telegramAuth(botToken) {
  const initKey = hmac('WebAppData', botToken)
  const sessionKey = hmac(botToken, 'Fair Casino Telegram session v1')
  const playerKey = hmac(botToken, 'Fair Casino Telegram player v1')

  function playerIdOf(telegramId) {
    if (!Number.isSafeInteger(telegramId) || telegramId < 1) return null
    return `tg-${hmac(playerKey, String(telegramId)).toString('hex').slice(0, 32)}`
  }

  return {
    playerIdOf,

    verifyLaunch(initData, now = Math.floor(Date.now() / 1000)) {
      if (typeof initData !== 'string') return null
      const entries = Array.from(new URLSearchParams(initData))
      if (entries.some(([key, value]) => !/^[a-z][a-z0-9_]*$/i.test(key) || /[\r\n]/.test(value))) return null
      const params = new Map(entries)
      if (entries.length !== params.size) return null

      const hash = params.get('hash')
      params.delete('hash')
      const check = Array.from(params.keys()).sort().map(key => `${key}=${params.get(key)}`).join('\n')
      if (!matchesHash(hash, hmac(initKey, check))) return null

      const authDate = params.get('auth_date')
      if (!/^\d+$/.test(authDate) || !Number.isSafeInteger(Number(authDate)) || Number(authDate) > now + 30) return null

      try {
        const user = JSON.parse(params.get('user'))
        if (!Number.isSafeInteger(user?.id) || user.id < 1) return null
        const playerId = playerIdOf(user.id)
        if (!playerId) return null
        const username = typeof user.username === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(user.username)
          ? user.username
          : null
        const firstName = typeof user.first_name === 'string' ? user.first_name.slice(0, 64) : null
        const startRaw = params.get('start_param')
        const startParam = typeof startRaw === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(startRaw) ? startRaw : null
        return {
          playerId,
          fresh: now - Number(authDate) <= launchLifetime,
          telegramId: user.id,
          username,
          firstName,
          startParam,
        }
      } catch {
        return null
      }
    },

    issueCookie(playerId, now = Math.floor(Date.now() / 1000)) {
      const session = `${playerId}.${now + sessionLifetime}`
      const signature = hmac(sessionKey, session).toString('hex')
      return `${cookieName}=${session}.${signature}; Max-Age=${sessionLifetime}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`
    },

    playerFromCookie(header, now = Math.floor(Date.now() / 1000)) {
      const cookies = (header ?? '').split(';').map(cookie => cookie.trim())
      const session = cookies.find(cookie => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
      if (!session) return null
      const [playerId, expires, signature, extra] = session.split('.')
      if (extra !== undefined || !playerPattern.test(playerId) || !/^\d+$/.test(expires) || Number(expires) <= now) return null
      return matchesHash(signature, hmac(sessionKey, `${playerId}.${expires}`)) ? playerId : null
    },
  }
}
