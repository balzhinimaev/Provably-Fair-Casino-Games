import { createCipheriv, createHmac, randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { mnemonicNew, mnemonicToPrivateKey } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton/dist/wallets/v5r1/WalletContractV5R1.js'

export function openTestnetWalletStore(databasePath, encryptionKey) {
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
    throw new Error('The testnet encryption key must contain exactly 32 bytes')
  }

  closeSync(openSync(databasePath, 'a', 0o600))
  const database = new DatabaseSync(databasePath)
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS key_metadata (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        fingerprint TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS testnet_wallets (
        account_id TEXT PRIMARY KEY,
        address TEXT NOT NULL UNIQUE,
        nonce BLOB NOT NULL CHECK (length(nonce) = 12),
        ciphertext BLOB NOT NULL,
        tag BLOB NOT NULL CHECK (length(tag) = 16)
      ) STRICT;
    `)
    const fingerprint = createHmac('sha256', encryptionKey).update('fair-casino/testnet-wallet-store/v1').digest('hex')
    database.prepare('INSERT INTO key_metadata VALUES (1, ?) ON CONFLICT (id) DO NOTHING').run(fingerprint)
    if (database.prepare('SELECT fingerprint FROM key_metadata WHERE id = 1').get().fingerprint !== fingerprint) {
      throw new Error('The encryption key does not match this testnet wallet database')
    }
  } catch (error) {
    database.close()
    throw error
  }

  const select = database.prepare('SELECT address FROM testnet_wallets WHERE account_id = ?')
  const insert = database.prepare(`
    INSERT INTO testnet_wallets (account_id, address, nonce, ciphertext, tag)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (account_id) DO NOTHING
  `)

  return {
    async provision(accountId) {
      if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(accountId)) {
        throw new Error('Invalid account identifier')
      }
      const existing = select.get(accountId)
      if (existing) return existing.address

      const words = await mnemonicNew(24)
      const keys = await mnemonicToPrivateKey(words)
      keys.secretKey.fill(0)

      const wallet = WalletContractV5R1.create({ publicKey: keys.publicKey, walletId: { networkGlobalId: -3 } })
      const address = wallet.address.toString({ bounceable: false, testOnly: true })
      const phrase = Buffer.from(words.join(' '), 'utf8')
      words.fill('')
      try {
        const nonce = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce)
        cipher.setAAD(Buffer.from(JSON.stringify(['ton-testnet:v5r1:v1', accountId, address])))
        const ciphertext = Buffer.concat([cipher.update(phrase), cipher.final()])
        insert.run(accountId, address, nonce, ciphertext, cipher.getAuthTag())
        return select.get(accountId).address
      } finally {
        phrase.fill(0)
      }
    },
    close() {
      database.close()
    },
  }
}
