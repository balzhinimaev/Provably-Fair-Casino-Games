import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { normalizeUsername } from './mines-field.mjs'

export function openMinesAdminStore(databasePath) {
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 })
  closeSync(openSync(databasePath, 'a', 0o600))
  const database = new DatabaseSync(databasePath)
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS mines_admin_chats (
      chat_id TEXT PRIMARY KEY,
      muted INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mines_admin_notices (
      player_id TEXT PRIMARY KEY,
      username TEXT,
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS mines_admin_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;
  `)

  const upsertChat = database.prepare(`
    INSERT INTO mines_admin_chats (chat_id, muted, updated_at)
    VALUES (?, 0, ?)
    ON CONFLICT (chat_id) DO UPDATE SET updated_at = excluded.updated_at
  `)
  const updateMuted = database.prepare('UPDATE mines_admin_chats SET muted = ?, updated_at = ? WHERE chat_id = ?')
  const mutedOf = database.prepare('SELECT muted FROM mines_admin_chats WHERE chat_id = ?')
  const listChats = database.prepare('SELECT chat_id, muted FROM mines_admin_chats')
  const upsertNotice = database.prepare(`
    INSERT INTO mines_admin_notices (player_id, username, payload, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (player_id) DO UPDATE SET
      username = excluded.username,
      payload = excluded.payload,
      updated_at = excluded.updated_at
  `)
  const lastNotice = database.prepare(`
    SELECT payload FROM mines_admin_notices ORDER BY updated_at DESC, player_id DESC LIMIT 1
  `)
  const noticeByPlayer = database.prepare('SELECT payload FROM mines_admin_notices WHERE player_id = ?')
  const listNotices = database.prepare('SELECT player_id, username, payload FROM mines_admin_notices')
  const setMeta = database.prepare(`
    INSERT INTO mines_admin_meta (key, value) VALUES (?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value
  `)
  const getMeta = database.prepare('SELECT value FROM mines_admin_meta WHERE key = ?')

  function readNotice(row) {
    if (!row?.payload) return null
    try {
      return JSON.parse(row.payload)
    } catch {
      return null
    }
  }

  return {
    addChat(chatId) {
      upsertChat.run(String(chatId), Date.now())
    },

    setMuted(chatId, muted) {
      upsertChat.run(String(chatId), Date.now())
      updateMuted.run(muted ? 1 : 0, Date.now(), String(chatId))
    },

    isMuted(chatId) {
      return mutedOf.get(String(chatId))?.muted === 1
    },

    chats() {
      return listChats.all().map(row => String(row.chat_id))
    },

    saveNotice(notice) {
      const now = Date.now()
      upsertNotice.run(notice.playerId, notice.username ?? '', JSON.stringify(notice), now)
      setMeta.run('last_player_id', notice.playerId)
    },

    lastNotice() {
      const lastId = getMeta.get('last_player_id')?.value
      if (lastId) {
        const row = noticeByPlayer.get(lastId)
        const notice = readNotice(row)
        if (notice) return notice
      }
      return readNotice(lastNotice.get())
    },

    findNotice(query) {
      const raw = String(query ?? '').trim()
      if (!raw) return this.lastNotice()
      const byId = readNotice(noticeByPlayer.get(raw))
      if (byId) return byId
      const nick = normalizeUsername(raw)
      const needle = (nick ?? raw.replace(/^@/, '')).toLowerCase()
      for (const row of listNotices.all()) {
        const notice = readNotice(row)
        if (!notice) continue
        const username = normalizeUsername(notice.username)
          ?? String(notice.username ?? '').replace(/^@/, '').toLowerCase()
        const display = String(notice.displayName ?? '').replace(/^@/, '').toLowerCase()
        if (username === needle || display === needle || String(row.player_id).toLowerCase() === needle) {
          return notice
        }
      }
      return null
    },

    close() {
      database.close()
    },
  }
}
