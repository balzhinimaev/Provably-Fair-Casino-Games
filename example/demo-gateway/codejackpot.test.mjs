import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { createCodeJackpot } from './codejackpot.mjs'

const appId = 'test-sandbox'
const secret = 'test-secret'
const now = () => 1_800_000_000_000
const image = 'https://assets.example.test/astro.webp'
const games = [
  { gameId: 'astro', name: 'Astros', providerName: 'Red Tiger', image, enabled: true },
  { gameId: 'unsafe-cover', name: 'Unsafe Cover', image: 'javascript:alert(1)', enabled: true },
  { gameId: 'disabled', name: 'Disabled', enabled: false },
  { gameId: 'table', name: 'Live Table', provider: 'pplive', enabled: true },
]

test('signs the catalogue and sandbox launch, and accepts only enabled demo games', async () => {
  const requests = []
  const client = createCodeJackpot({ appId, secret, now, async request(url, options) {
    requests.push({ url, ...options })
    if (options.method === 'GET') return Response.json(games)
    return Response.json({ code: 0, data: { Url: 'https://games.example.test/session' } })
  } })

  assert.deepEqual(await client.games(), [
    { id: 'astro', name: 'Astros', provider: 'Red Tiger', image },
    { id: 'unsafe-cover', name: 'Unsafe Cover', provider: '' },
  ])
  await assert.rejects(client.launch({ player: 'tg-player', gameId: 'table' }), { status: 404 })
  assert.equal(await client.launch({ player: 'tg-player', gameId: 'astro', platform: 'mobile' }),
    'https://games.example.test/session')
  assert.equal(requests.length, 2)

  const [catalogue, launch] = requests
  assert.equal(catalogue.url, 'https://api.codejackpot.online/v1/games')
  assert.equal(launch.url, 'https://launch-ops.codejackpot.online/api/v1/game/launch')
  for (const call of requests) {
    const path = new URL(call.url).pathname
    assert.equal(call.headers.AppID, appId)
    assert.equal(call.headers.Ts, '1800000000')
    assert.equal(call.headers.Sign, createHmac('sha256', secret)
      .update(`${appId}|1800000000|${call.method}|${path}`).digest('hex'))
  }
  const { UserID, ...payload } = JSON.parse(launch.body)
  assert.match(UserID, /^[a-f0-9]{32}$/)
  assert.deepEqual(payload, { GameID: 'astro', Language: 'ru', Platform: 'mobile', Mode: 'demo' })
})

test('uses demo mode with a standard credential', async () => {
  const client = createCodeJackpot({ appId: 'test', secret, now, async request(_url, options) {
    assert.equal(options.headers.AppID, 'test')
    if (options.method === 'GET') return Response.json(games)
    assert.equal(JSON.parse(options.body).Mode, 'demo')
    return Response.json({ code: 0, data: { Url: 'https://games.example.test/session' } })
  } })
  assert.equal(await client.launch({ player: 'tg-player', gameId: 'astro' }),
    'https://games.example.test/session')
})

test('refuses streamer credentials and unsafe launch URLs', async () => {
  assert.throws(() => createCodeJackpot({ appId: 'test.streamer', secret }), /requires a standard or sandbox AppID/)
  const client = createCodeJackpot({ appId, secret, now, async request(_url, { method }) {
    if (method === 'GET') return Response.json(games)
    return Response.json({ code: 0, data: { Url: 'javascript:alert(1)' } })
  } })
  await assert.rejects(client.launch({ player: 'tg-player', gameId: 'astro' }), { status: 502 })
})

test('reuses the warmed catalogue during a refresh and applies its updates afterwards', async () => {
  let clock = now()
  let catalogueRequests = 0
  const refreshResponse = Promise.withResolvers()
  const client = createCodeJackpot({ appId, secret, now: () => clock, async request(_url, { method }) {
    if (method === 'POST') return Response.json({ code: 0, data: { Url: 'https://games.example.test/session' } })
    catalogueRequests++
    return catalogueRequests === 1 ? Response.json(games) : refreshResponse.promise
  } })
  const launch = { player: 'tg-player', gameId: 'astro' }

  await client.warmCatalog()
  clock += 4 * 60_000
  const refresh = client.warmCatalog()
  const concurrentRefresh = client.warmCatalog()
  assert.equal(await client.launch(launch), 'https://games.example.test/session')
  assert.equal(catalogueRequests, 2)

  refreshResponse.resolve(Response.json([]))
  await Promise.all([refresh, concurrentRefresh])
  await assert.rejects(client.launch(launch), { status: 404 })
})

test('waits for a fresh catalogue once the fallback cache has expired', async () => {
  let clock = now()
  let catalogue = games
  const client = createCodeJackpot({ appId, secret, now: () => clock, async request(_url, { method }) {
    assert.equal(method, 'GET')
    return catalogue ? Response.json(catalogue) : Response.json({}, { status: 502 })
  } })
  const launch = { player: 'tg-player', gameId: 'astro' }

  await client.warmCatalog()
  catalogue = null
  clock += 4 * 60_000
  await assert.rejects(client.warmCatalog(), { status: 502 })
  assert.equal((await client.games()).length, 2)

  clock += 60_000
  await assert.rejects(client.launch(launch), { status: 502 })
  catalogue = []
  await assert.rejects(client.launch(launch), { status: 404 })
})
