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
import { openLedger } from './ledger.mjs'
import { openMainnetWalletStore } from './wallet-store.mjs'

test('provisions one recoverable mainnet wallet per account', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fair-casino-custody-mainnet-'))
  const databasePath = join(dir, 'wallets.sqlite')
  const key = randomBytes(32)
  try {
    const store = openMainnetWalletStore(databasePath, key)
    let address
    try {
      const [first, retried] = await Promise.all([store.provision('tg-abc'), store.provision('tg-abc')])
      assert.equal(retried, first)
      assert.equal(Address.parseFriendly(first).isTestOnly, false)
      address = first
      await store.withSecretKey('tg-abc', async ({ wallet }) => {
        assert.ok(wallet.address.equals(Address.parse(address)))
      })
    } finally {
      store.close()
    }

    assert.throws(() => openMainnetWalletStore(databasePath, randomBytes(32)), /does not match/)

    const database = new DatabaseSync(databasePath, { readOnly: true })
    let row
    try {
      row = database.prepare('SELECT * FROM mainnet_wallets WHERE account_id = ?').get('tg-abc')
    } finally {
      database.close()
    }

    const decipher = createDecipheriv('aes-256-gcm', key, row.nonce)
    decipher.setAuthTag(row.tag)
    decipher.setAAD(Buffer.from(JSON.stringify(['ton-mainnet:v5r1:v1', 'tg-abc', address])))
    const phrase = Buffer.concat([decipher.update(row.ciphertext), decipher.final()])
    try {
      const words = phrase.toString('utf8').split(' ')
      assert.equal(words.length, 24)
      assert.equal(await mnemonicValidate(words), true)
      const { publicKey, secretKey } = await mnemonicToPrivateKey(words)
      secretKey.fill(0)
      words.fill('')
      const wallet = WalletContractV5R1.create({ publicKey, walletId: { networkGlobalId: -239 } })
      assert.ok(wallet.address.equals(Address.parse(address)))
    } finally {
      phrase.fill(0)
    }
  } finally {
    key.fill(0)
    await rm(dir, { recursive: true, force: true })
  }
})

test('ledger credits deposits once and supports withdraw debit/refund', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fair-casino-ledger-'))
  const ledger = openLedger(join(dir, 'ledger.sqlite'), { startingBalance: 0n })
  try {
    const first = ledger.recordDeposit('h:1', 'tg-one', 5_000_000_000n, '1', 'h')
    assert.equal(first.duplicate, false)
    assert.equal(ledger.balance('tg-one'), 5_000_000_000n)
    assert.equal(ledger.recordDeposit('h:1', 'tg-one', 5_000_000_000n, '1', 'h').duplicate, true)

    const gameDebit = ledger.debit('tg-one', 1_000_000_000n, 'tx-1')
    assert.equal(gameDebit.ok, true)
    assert.equal(ledger.balance('tg-one'), 4_000_000_000n)

    const withdraw = ledger.beginWithdraw('w1', 'tg-one', 'UQAxxxxxxxx', 2_000_000_000n)
    assert.equal(withdraw.status, 'pending')
    assert.equal(ledger.balance('tg-one'), 2_000_000_000n)
    ledger.refundWithdraw('w1', 'tg-one', 2_000_000_000n)
    assert.equal(ledger.balance('tg-one'), 4_000_000_000n)
  } finally {
    ledger.close()
    await rm(dir, { recursive: true, force: true })
  }
})
