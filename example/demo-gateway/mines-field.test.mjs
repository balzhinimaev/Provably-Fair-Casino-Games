import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatMinesField, parseIdList, parseMinesFieldNotice, parseUsernameList, playerLabel } from './mines-field.mjs'

const startNotice = {
  event: 'start',
  playerId: 'tg-abc',
  username: 'annaplayer',
  displayName: '@anna',
  currency: 'TON',
  mineCount: 3,
  stake: 100_000_000,
  payout: 0,
  mines: [0, 7, 24],
  opened: [],
  hit: null,
}

test('formats a 5x5 mines field for Telegram', () => {
  const text = formatMinesField(startNotice)
  assert.equal(
    text,
    [
      'Старт · 3 мин · 0,1 TON',
      'Игрок: @anna',
      '* мина  . безопасно  o кристалл  # удар',
      '',
      '* . . . .',
      '. . * . .',
      '. . . . .',
      '. . . . .',
      '. . . . *',
    ].join('\n'),
  )
})

test('marks opened gems and a hit mine', () => {
  const text = formatMinesField({
    ...startNotice,
    event: 'boom',
    opened: [1],
    hit: 0,
  })
  assert.match(text, /^Подрыв · 3 мин · 0,1 TON/)
  assert.match(text, /^# o \. \. \./m)
})

test('shows a cash-out payout', () => {
  const text = formatMinesField({
    ...startNotice,
    event: 'cashout',
    opened: [1, 2],
    payout: 200_000_000,
  })
  assert.match(text, /^Забрал · 3 мин · 0,1 TON → 0,2 TON/)
  assert.match(text, /^\* o o \. \./m)
})

test('prefers a Telegram display name', () => {
  assert.equal(playerLabel({ username: 'player-tg-abc', playerId: 'tg-abc' }), 'tg-abc')
  assert.equal(playerLabel({ username: 'annaplayer', playerId: 'tg-abc' }), '@annaplayer')
  assert.equal(playerLabel({ username: 'player-x', playerId: 'tg-abc', displayName: '@anna' }), '@anna')
})

test('rejects a malformed mines notice', () => {
  const valid = {
    playerId: '42',
    username: 'player-42',
    currency: 'TON',
    mineCount: 3,
    stake: 1,
    mines: [1, 2, 3],
  }
  const parsed = parseMinesFieldNotice(valid)
  assert.equal(parsed.event, 'start')
  assert.deepEqual(parsed.opened, [])
  assert.equal(parseMinesFieldNotice({ ...valid, mines: [1, 2] }), null)
  assert.equal(parseMinesFieldNotice({ ...valid, mines: [1, 1, 2] }), null)
  assert.equal(parseMinesFieldNotice({ ...valid, currency: 'USD' }), null)
  assert.equal(parseMinesFieldNotice({ ...valid, event: 'spin' }), null)
})

test('parses comma-separated admin ids', () => {
  assert.deepEqual([...parseIdList(' 42, tg-abc,, ')], ['42', 'tg-abc'])
})

test('parses Telegram admin usernames', () => {
  assert.deepEqual([...parseUsernameList(' @FrntDev, alice_user,, x ')], ['frntdev', 'alice_user'])
})
