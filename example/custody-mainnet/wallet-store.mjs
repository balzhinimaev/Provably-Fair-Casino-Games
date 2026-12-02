import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto'
import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { mnemonicNew, mnemonicToPrivateKey } from '@ton/crypto'
import { WalletContractV5R1 } from '@ton/ton/dist/wallets/v5r1/WalletContractV5R1.js'

const NETWORK_GLOBAL_ID = -239
const AAD_PREFIX = 'ton-mainnet:v5r1:v1'
const accountPattern = /^[A-Za-z0-9_-]{1,128}$/

function openDatabase(databasePath, encryptionKey) {
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
    throw new Error('The mainnet encryption key must contain exactly 32 bytes')
  }

  closeSync(openSync(databasePath, 'a', 0o600))
  const database = new DatabaseSync(databasePath)
  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS key_metadata (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        fingerprint TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS mainnet_wallets (
        account_id TEXT PRIMARY KEY,
        address TEXT NOT NULL UNIQUE,
        nonce BLOB NOT NULL CHECK (length(nonce) = 12),
        ciphertext BLOB NOT NULL,
        tag BLOB NOT NULL CHECK (length(tag) = 16)
      ) STRICT;
    `)
    const fingerprint = createHmac('sha256', encryptionKey).update('fair-casino/mainnet-wallet-store/v1').digest('hex')
    database.prepare('INSERT INTO key_metadata VALUES (1, ?) ON CONFLICT (id) DO NOTHING').run(fingerprint)
    if (database.prepare('SELECT fingerprint FROM key_metadata WHERE id = 1').get().fingerprint !== fingerprint) {
      throw new Error('The encryption key does not match this mainnet wallet database')
    }
  } catch (error) {
    database.close()
    throw error
  }
  return database
}

function decryptPhrase(encryptionKey, accountId, address, nonce, ciphertext, tag) {
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey, nonce)
  decipher.setAuthTag(tag)
  decipher.setAAD(Buffer.from(JSON.stringify([AAD_PREFIX, accountId, address])))
  return Buffer.concat([decipher.update(ciphertext), decipher.final()])
}

export function openMainnetWalletStore(databasePath, encryptionKey) {
  const database = openDatabase(databasePath, encryptionKey)
  const select = database.prepare('SELECT address FROM mainnet_wallets WHERE account_id = ?')
  const selectRow = database.prepare(
    'SELECT account_id, address, nonce, ciphertext, tag FROM mainnet_wallets WHERE account_id = ?',
  )
  const listAddresses = database.prepare('SELECT account_id, address FROM mainnet_wallets')
  const insert = database.prepare(`
    INSERT INTO mainnet_wallets (account_id, address, nonce, ciphertext, tag)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (account_id) DO NOTHING
  `)

  return {
    async provision(accountId) {
      if (typeof accountId !== 'string' || !accountPattern.test(accountId)) {
        throw new Error('Invalid account identifier')
      }
      const existing = select.get(accountId)
      if (existing) return existing.address

      const words = await mnemonicNew(24)
      const keys = await mnemonicToPrivateKey(words)
      keys.secretKey.fill(0)

      const wallet = WalletContractV5R1.create({
        publicKey: keys.publicKey,
        walletId: { networkGlobalId: NETWORK_GLOBAL_ID },
      })
      const address = wallet.address.toString({ bounceable: false, testOnly: false })
      const phrase = Buffer.from(words.join(' '), 'utf8')
      words.fill('')
      try {
        const nonce = randomBytes(12)
        const cipher = createCipheriv('aes-256-gcm', encryptionKey, nonce)
        cipher.setAAD(Buffer.from(JSON.stringify([AAD_PREFIX, accountId, address])))
        const ciphertext = Buffer.concat([cipher.update(phrase), cipher.final()])
        insert.run(accountId, address, nonce, ciphertext, cipher.getAuthTag())
        return select.get(accountId).address
      } finally {
        phrase.fill(0)
      }
    },

    addressOf(accountId) {
      if (typeof accountId !== 'string' || !accountPattern.test(accountId)) {
        throw new Error('Invalid account identifier')
      }
      return select.get(accountId)?.address ?? null
    },

    listAccounts() {
      return listAddresses.all()
    },

    /** Decrypts the mnemonic, runs [fn], then zeroes sensitive buffers. */
    async withSecretKey(accountId, fn) {
      if (typeof accountId !== 'string' || !accountPattern.test(accountId)) {
        throw new Error('Invalid account identifier')
      }
      const row = selectRow.get(accountId)
      if (!row) throw new Error('Unknown custodial wallet')

      const phrase = decryptPhrase(encryptionKey, row.account_id, row.address, row.nonce, row.ciphertext, row.tag)
      let words
      let secretKey
      try {
        words = phrase.toString('utf8').split(' ')
        const keys = await mnemonicToPrivateKey(words)
        secretKey = keys.secretKey
        const wallet = WalletContractV5R1.create({
          publicKey: keys.publicKey,
          walletId: { networkGlobalId: NETWORK_GLOBAL_ID },
        })
        return await fn({ wallet, secretKey, address: row.address })
      } finally {
        phrase.fill(0)
        if (words) words.fill('')
        if (secretKey) secretKey.fill(0)
      }
    },

    close() {
      database.close()
    },
  }
}
