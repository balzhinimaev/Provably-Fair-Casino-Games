import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const accountPattern = /^[A-Za-z0-9_-]{1,128}$/

export function openLedger(databasePath, { startingBalance = 0n } = {}) {
  closeSync(openSync(databasePath, 'a', 0o600))
  const database = new DatabaseSync(databasePath)
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS balances (
      account_id TEXT PRIMARY KEY,
      balance INTEGER NOT NULL CHECK (balance >= 0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('credit', 'debit')),
      amount INTEGER NOT NULL CHECK (amount > 0),
      balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS deposits (
      tx_key TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      lt TEXT NOT NULL,
      hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS withdrawals (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL,
      destination TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK (amount > 0),
      status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
      ton_hash TEXT,
      error TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
  `)

  const selectBalance = database.prepare('SELECT balance FROM balances WHERE account_id = ?')
  const upsertBalance = database.prepare(`
    INSERT INTO balances (account_id, balance) VALUES (?, ?)
    ON CONFLICT (account_id) DO UPDATE SET balance = excluded.balance
  `)
  const insertEntry = database.prepare(`
    INSERT INTO ledger_entries (id, account_id, kind, amount, balance_after, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const selectEntry = database.prepare('SELECT id, kind, amount, balance_after FROM ledger_entries WHERE id = ?')
  const insertDeposit = database.prepare(`
    INSERT INTO deposits (tx_key, account_id, amount, lt, hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  const selectDeposit = database.prepare('SELECT tx_key FROM deposits WHERE tx_key = ?')
  const selectDepositSummary = database.prepare(`
    SELECT CAST(COALESCE(SUM(amount), 0) AS TEXT) AS total, COUNT(*) AS count
    FROM deposits WHERE account_id = ?
  `)
  const insertWithdraw = database.prepare(`
    INSERT INTO withdrawals (id, account_id, destination, amount, status, ton_hash, error, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  const updateWithdraw = database.prepare(`
    UPDATE withdrawals SET status = ?, ton_hash = ?, error = ?, updated_at = ? WHERE id = ?
  `)
  const selectWithdraw = database.prepare('SELECT * FROM withdrawals WHERE id = ?')

  function ensureAccount(accountId) {
    if (typeof accountId !== 'string' || !accountPattern.test(accountId)) {
      throw new Error('Invalid account identifier')
    }
  }

  function readBalance(accountId) {
    const row = selectBalance.get(accountId)
    if (row) return BigInt(row.balance)
    upsertBalance.run(accountId, startingBalance.toString())
    return startingBalance
  }

  function apply(id, accountId, kind, amount) {
    ensureAccount(accountId)
    if (typeof id !== 'string' || id.length < 1 || id.length > 200) throw new Error('Invalid ledger id')
    if (typeof amount !== 'bigint' || amount <= 0n) throw new Error('Invalid amount')

    database.exec('BEGIN IMMEDIATE')
    try {
      const existing = selectEntry.get(id)
      if (existing) {
        database.exec('COMMIT')
        return {
          duplicate: true,
          ok: existing.kind === kind && BigInt(existing.amount) === amount,
          balance: BigInt(existing.balance_after),
        }
      }

      const current = readBalance(accountId)
      let next
      if (kind === 'credit') {
        next = current + amount
      } else if (kind === 'debit') {
        if (current < amount) {
          database.exec('COMMIT')
          return { duplicate: false, ok: false, balance: current }
        }
        next = current - amount
      } else {
        throw new Error('Invalid ledger kind')
      }

      upsertBalance.run(accountId, next.toString())
      insertEntry.run(id, accountId, kind, amount.toString(), next.toString(), Date.now())
      database.exec('COMMIT')
      return { duplicate: false, ok: true, balance: next }
    } catch (error) {
      try { database.exec('ROLLBACK') } catch { /* already closed / no txn */ }
      throw error
    }
  }

  return {
    balance(accountId) {
      ensureAccount(accountId)
      return readBalance(accountId)
    },

    credit(accountId, amount, id) {
      return apply(id, accountId, 'credit', amount)
    },

    debit(accountId, amount, id) {
      return apply(id, accountId, 'debit', amount)
    },

    depositSummary(accountId) {
      ensureAccount(accountId)
      const row = selectDepositSummary.get(accountId)
      return { total: BigInt(row.total), count: Number(row.count) }
    },

    recordDeposit(txKey, accountId, amount, lt, hash) {
      ensureAccount(accountId)
      if (selectDeposit.get(txKey)) return { duplicate: true }
      const credited = apply(`deposit:${txKey}`, accountId, 'credit', amount)
      if (!credited.ok) throw new Error('Failed to credit deposit')
      insertDeposit.run(txKey, accountId, amount.toString(), String(lt), hash, Date.now())
      return { duplicate: false, balance: credited.balance }
    },

    beginWithdraw(id, accountId, destination, amount) {
      ensureAccount(accountId)
      const existing = selectWithdraw.get(id)
      if (existing) {
        return {
          duplicate: true,
          status: existing.status,
          tonHash: existing.ton_hash,
          error: existing.error,
          balance: readBalance(accountId),
        }
      }
      const debited = apply(`withdraw:${id}`, accountId, 'debit', amount)
      if (!debited.ok) return { duplicate: false, status: 'rejected', balance: debited.balance }
      const now = Date.now()
      insertWithdraw.run(id, accountId, destination, amount.toString(), 'pending', null, null, now, now)
      return { duplicate: false, status: 'pending', balance: debited.balance }
    },

    finishWithdraw(id, { status, tonHash = null, error = null }) {
      updateWithdraw.run(status, tonHash, error, Date.now(), id)
      return selectWithdraw.get(id)
    },

    refundWithdraw(id, accountId, amount) {
      apply(`withdraw-refund:${id}`, accountId, 'credit', amount)
      return this.finishWithdraw(id, { status: 'failed', error: 'broadcast failed; balance refunded' })
    },

    close() {
      database.close()
    },
  }
}
