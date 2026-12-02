import { closeSync, openSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const accountPattern = /^[A-Za-z0-9_-]{1,128}$/
const usernamePattern = /^[A-Za-z0-9_]{1,32}$/

export function openProfiles(databasePath) {
  closeSync(openSync(databasePath, 'a', 0o600))
  const database = new DatabaseSync(databasePath)
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS telegram_profiles (
      account_id TEXT PRIMARY KEY,
      telegram_id INTEGER NOT NULL UNIQUE,
      username TEXT,
      first_name TEXT,
      updated_at INTEGER NOT NULL
    ) STRICT;
  `)

  const upsert = database.prepare(`
    INSERT INTO telegram_profiles (account_id, telegram_id, username, first_name, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (account_id) DO UPDATE SET
      telegram_id = excluded.telegram_id,
      username = excluded.username,
      first_name = excluded.first_name,
      updated_at = excluded.updated_at
  `)
  const byAccount = database.prepare(`
    SELECT account_id, telegram_id, username, first_name
    FROM telegram_profiles
    WHERE account_id = ?
  `)

  return {
    save(accountId, { telegramId, username = null, firstName = null }) {
      if (typeof accountId !== 'string' || !accountPattern.test(accountId)) {
        throw new Error('Invalid account identifier')
      }
      if (!Number.isSafeInteger(telegramId) || telegramId < 1) {
        throw new Error('Invalid telegram id')
      }
      const name = typeof firstName === 'string' ? firstName.slice(0, 64) : null
      const nick = typeof username === 'string' && usernamePattern.test(username) ? username : null
      upsert.run(accountId, telegramId, nick, name, Date.now())
      return { accountId, telegramId, username: nick, firstName: name }
    },

    get(accountId) {
      if (typeof accountId !== 'string' || !accountPattern.test(accountId)) return null
      const row = byAccount.get(accountId)
      if (!row) return null
      return {
        accountId: row.account_id,
        telegramId: row.telegram_id,
        username: row.username,
        firstName: row.first_name,
      }
    },

    close() {
      database.close()
    },
  }
}
