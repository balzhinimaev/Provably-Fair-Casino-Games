import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { telegramAuth } from './telegram.mjs'

const token = '123456:testing'
const auth = telegramAuth(token)
const now = 1_800_000_000
const playerId = auth.verifyLaunch(launch(now), now).playerId

function launch(authDate, user = { id: 4503599627370495, first_name: 'Анна + 李' }, extra = {}) {
  const fields = {
    auth_date: String(authDate),
    query_id: 'test',
    signature: 'telegram-third-party-signature',
    user: JSON.stringify(user),
    ...extra,
  }
  const check = Object.keys(fields).sort().map(key => `${key}=${fields[key]}`).join('\n')
  const key = createHmac('sha256', 'WebAppData').update(token).digest()
  const hash = createHmac('sha256', key).update(check).digest('hex')
  return new URLSearchParams({ ...fields, hash }).toString()
}

test('verifies Telegram fields and handles launch age', () => {
  assert.match(playerId, /^tg-[a-f0-9]{32}$/)
  assert.equal(auth.playerIdOf(4503599627370495), playerId)
  assert.equal(auth.playerIdOf(0), null)
  assert.notEqual(auth.verifyLaunch(launch(now, { id: 42 }), now).playerId, playerId)
  assert.deepEqual(auth.verifyLaunch(launch(now - 300), now), {
    playerId,
    fresh: true,
    telegramId: 4503599627370495,
    username: null,
    firstName: 'Анна + 李',
    startParam: null,
  })
  assert.deepEqual(auth.verifyLaunch(launch(now - 301), now), {
    playerId,
    fresh: false,
    telegramId: 4503599627370495,
    username: null,
    firstName: 'Анна + 李',
    startParam: null,
  })
  assert.equal(
    auth.verifyLaunch(launch(now, { id: 42 }, { start_param: 'ref_AB23CD45' }), now).startParam,
    'ref_AB23CD45',
  )
  assert.equal(auth.verifyLaunch(launch(now, { id: 42 }, { start_param: 'bad code' }), now).startParam, null)
  assert.equal(
    auth.verifyLaunch(launch(now, { id: 42, username: 'alice_user', first_name: 'S' }), now).username,
    'alice_user',
  )
  assert.equal(auth.verifyLaunch(launch(now + 31), now), null)
  assert.equal(auth.verifyLaunch(launch(now, { id: '42' }), now), null)
})

test('rejects altered data, duplicate fields and the wrong bot token', () => {
  const data = launch(now)
  assert.equal(auth.verifyLaunch(data.replace('4503599627370495', '42'), now), null)
  assert.equal(auth.verifyLaunch(`${data}&user=%7B%22id%22%3A42%7D`, now), null)
  assert.equal(telegramAuth('different-token').verifyLaunch(data, now), null)
})

test('browser session expires and cannot switch player identities', () => {
  const issued = auth.issueCookie(playerId, now)
  const [cookie] = issued.split(';')
  assert.match(issued, /; Path=\/; HttpOnly; Secure; SameSite=None; Partitioned$/)
  assert.equal(auth.playerFromCookie(`other=value; ${cookie}`, now), playerId)
  assert.equal(auth.playerFromCookie(cookie.replace(playerId, `tg-${'a'.repeat(32)}`), now), null)
  assert.equal(auth.playerFromCookie(cookie, now + 12 * 60 * 60), null)
})
