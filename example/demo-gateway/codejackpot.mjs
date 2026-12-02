import { createHmac } from 'node:crypto'

const gamesUrl = 'https://api.codejackpot.online/v1/games'
const launchUrl = 'https://launch-ops.codejackpot.online/api/v1/game/launch'
const catalogTtl = 5 * 60 * 1000

function httpsUrl(value) {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

function providerError(code) {
  const error = new Error('CodeJackpot is unavailable')
  error.status = code === 1029 ? 429 : 502
  if (Number.isInteger(code)) error.providerCode = code
  return error
}

export function createCodeJackpot({ appId, secret, request = fetch, now = Date.now }) {
  if (typeof appId !== 'string' || !appId.trim() || appId.endsWith('.streamer') ||
      typeof secret !== 'string' || !secret.trim()) {
    throw new Error('CodeJackpot requires a standard or sandbox AppID and secret')
  }

  async function signedRequest(url, method, body) {
    const ts = String(Math.floor(now() / 1000))
    const path = decodeURIComponent(new URL(url).pathname)
    const sign = createHmac('sha256', secret).update([appId, ts, method, path].join('|')).digest('hex')
    const result = await request(url, {
      method,
      headers: {
        AppID: appId,
        Ts: ts,
        Sign: sign,
        ...(body && { 'Content-Type': 'application/json' }),
      },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    })
    const data = await result.json().catch(() => null)
    if (!result.ok) throw providerError(result.status === 429 ? 1029 : data?.code)
    return data
  }

  let catalog
  let catalogExpires = 0
  let pendingCatalog

  async function fetchCatalog() {
    const response = await signedRequest(gamesUrl, 'GET')
    if (!Array.isArray(response)) throw providerError(response?.code)

    const games = new Map()
    for (const game of response) {
      if (!game || game.enabled !== true || game.provider === 'pplive') continue
      if (typeof game.gameId !== 'string' || !game.gameId || game.gameId.length > 128 ||
          typeof game.name !== 'string' || !game.name.trim()) continue
      const image = httpsUrl(game.image)
      games.set(game.gameId, {
        id: game.gameId,
        name: game.name.slice(0, 160),
        provider: typeof game.providerName === 'string' ? game.providerName.slice(0, 80) : '',
        ...(image && { image }),
      })
    }
    catalog = games
    catalogExpires = now() + catalogTtl
    return catalog
  }

  function refreshCatalog() {
    pendingCatalog ??= fetchCatalog().finally(() => { pendingCatalog = undefined })
    return pendingCatalog
  }

  async function enabledGames() {
    if (catalog && now() < catalogExpires) return catalog
    return refreshCatalog()
  }

  return {
    async warmCatalog() {
      await refreshCatalog()
    },
    async games() {
      return [...(await enabledGames()).values()]
    },
    async launch({ player, gameId, platform }) {
      if (!(await enabledGames()).has(gameId)) {
        throw Object.assign(new Error('Game is not available'), { status: 404 })
      }
      // Derive a provider-specific ID without disclosing the Telegram or wallet ID.
      const userId = createHmac('sha256', secret).update(`fair-casino-demo|${player}`).digest('hex').slice(0, 32)
      const result = await signedRequest(launchUrl, 'POST', {
        UserID: userId,
        GameID: gameId,
        Language: 'ru',
        Platform: platform === 'desktop' ? 'desktop' : 'mobile',
        Mode: 'demo',
      })
      const url = httpsUrl(result?.data?.Url)
      if (result?.code !== 0 || !url) throw providerError(result?.code)
      return url
    },
  }
}
