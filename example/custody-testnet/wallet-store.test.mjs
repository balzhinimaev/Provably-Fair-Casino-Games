import assert from 'node:assert/strict'
import { createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { Address } from '@ton/core'
import { mnemonicToPrivateKey, mnemonicValidate } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton/dist/wallets/v5r1/WalletContractV5R1.js'
import { openTestnetWalletStore } from './wallet-store.mjs'

test('provisions one recoverable testnet wallet per account across retries and restarts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fair-casino-custody-testnet-'))
  const databasePath = join(dir, 'wallets.sqlite')
  const key = randomBytes(32)
  try {
    const firstStore = openTestnetWalletStore(databasePath, key)
    const secondStore = openTestnetWalletStore(databasePath, key)
    let address
    try {
      const [first, retried] = await Promise.all([firstStore.provision('player-one'), secondStore.provision('player-one')])
      assert.equal(retried, first)
      assert.notEqual(await firstStore.provision('player-two'), first)
      assert.equal(Address.parseFriendly(first).isTestOnly, true)
      address = first
    } finally {
      firstStore.close()
      secondStore.close()
    }

    assert.throws(() => openTestnetWalletStore(databasePath, randomBytes(32)), /does not match/)
    const reopened = openTestnetWalletStore(databasePath, key)
    try {
      assert.equal(await reopened.provision('player-one'), address)
    } finally {
      reopened.close()
    }

    const database = new DatabaseSync(databasePath, { readOnly: true })
    let row
    try {
      row = database.prepare('SELECT * FROM testnet_wallets WHERE account_id = ?').get('player-one')
    } finally {
      database.close()
    }

    const decipher = createDecipheriv('aes-256-gcm', key, row.nonce)
    decipher.setAuthTag(row.tag)
    decipher.setAAD(Buffer.from(JSON.stringify(['ton-testnet:v5r1:v1', 'player-one', address])))
    const phrase = Buffer.concat([decipher.update(row.ciphertext), decipher.final()])
    try {
      const words = phrase.toString('utf8').split(' ')
      assert.equal(words.length, 24)
      assert.equal(await mnemonicValidate(words), true)
      const { publicKey, secretKey } = await mnemonicToPrivateKey(words)
      secretKey.fill(0)
      words.fill('')
      const wallet = WalletContractV5R1.create({ publicKey, walletId: { networkGlobalId: -3 } })
      assert.ok(wallet.address.equals(Address.parse(address)))
    } finally {
      phrase.fill(0)
    }
  } finally {
    key.fill(0)
    await rm(dir, { recursive: true, force: true })
  }
})
