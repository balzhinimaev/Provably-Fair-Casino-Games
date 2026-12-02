import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openMinesAdminStore } from './mines-admin-store.mjs'

test('persists admin chats, mute flags and the latest field', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mines-admin-'))
  const path = join(dir, 'store.sqlite')
  try {
    const first = openMinesAdminStore(path)
    first.addChat('11')
    first.setMuted('11', true)
    first.saveNotice({
      event: 'start',
      playerId: 'tg-abc',
      username: 'anna',
      displayName: '@anna',
      currency: 'TON',
      mineCount: 3,
      stake: 1,
      payout: 0,
      mines: [1, 2, 3],
      opened: [],
      hit: null,
    })
    first.saveNotice({
      event: 'gem',
      playerId: '42',
      username: 'player-42',
      currency: 'TON',
      mineCount: 5,
      stake: 2,
      payout: 0,
      mines: [0, 1, 2, 3, 4],
      opened: [8],
      hit: null,
    })
    first.close()

    const second = openMinesAdminStore(path)
    assert.deepEqual(second.chats(), ['11'])
    assert.equal(second.isMuted('11'), true)
    assert.equal(second.lastNotice().playerId, '42')
    assert.equal(second.findNotice('@anna').playerId, 'tg-abc')
    assert.equal(second.findNotice('anna').playerId, 'tg-abc')
    assert.equal(second.findNotice('42').playerId, '42')
    second.setMuted('11', false)
    assert.equal(second.isMuted('11'), false)
    second.close()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
