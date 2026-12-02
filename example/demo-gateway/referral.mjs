import { createHmac } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

// Keep the Russian copy in example/demo-gateway/index.html aligned with these amounts.
export const REFERRAL_MIN_DEPOSIT = 1_000_000_000n
export const REFERRAL_RATE_BPS = 1000n
export const REFERRAL_MAX_REWARD = 5_000_000_000n
export const REFERRAL_WELCOME = 100_000_000n

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const playerPattern = /^tg-[a-f0-9]{32}$/
const codePattern = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/

export function rewardForDeposit(total) {
  if (typeof total !== 'bigint' || total < REFERRAL_MIN_DEPOSIT) {
    return { qualified: false, referrerReward: 0n, welcome: 0n }
  }
  let referrerReward = (total * REFERRAL_RATE_BPS) / 10_000n
  if (referrerReward > REFERRAL_MAX_REWARD) referrerReward = REFERRAL_MAX_REWARD
  return { qualified: true, referrerReward, welcome: REFERRAL_WELCOME }
}

export function normalizeReferralCode(value) {
  if (typeof value !== 'string') return null
  const code = value.trim().toUpperCase().replace(/^REF_/, '')
  return codePattern.test(code) ? code : null
}

export function referralCodeFor(playerId, secret, attempt = 0) {
  const digest = createHmac('sha256', secret).update(`referral:${playerId}:${attempt}`).digest()
  let code = ''
  for (let index = 0; index < 8; index += 1) code += CODE_ALPHABET[digest[index] % CODE_ALPHABET.length]
  return code
}

function asBig(value) {
  if (typeof value === 'bigint') return value
  if (value == null) return 0n
  return BigInt(value)
}

export function openReferralStore(databasePath, { codeSecret }) {
  if (typeof codeSecret !== 'string' || codeSecret.length < 8) throw new Error('referral secret is too short')
  mkdirSync(dirname(databasePath), { recursive: true, mode: 0o700 })
  closeSync(openSync(databasePath, 'a', 0o600))
  const database = new DatabaseSync(databasePath)
  database.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS referral_players (
      player_id TEXT PRIMARY KEY,
      code TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS referrals (
      referred_id TEXT PRIMARY KEY,
      referrer_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      rewarded_at INTEGER,
      deposit_total INTEGER,
      referrer_reward INTEGER,
      welcome_reward INTEGER
    ) STRICT;
    CREATE INDEX IF NOT EXISTS referrals_by_referrer ON referrals (referrer_id, created_at DESC);
  `)

  const selectPlayer = database.prepare('SELECT player_id, code FROM referral_players WHERE player_id = ?')
  const selectByCode = database.prepare('SELECT player_id, code FROM referral_players WHERE code = ?')
  const insertPlayer = database.prepare('INSERT INTO referral_players (player_id, code, created_at) VALUES (?, ?, ?)')
  const selectReferral = database.prepare(`
    SELECT referred_id, referrer_id, created_at, rewarded_at, deposit_total, referrer_reward, welcome_reward
    FROM referrals WHERE referred_id = ?
  `)
  const insertReferral = database.prepare('INSERT INTO referrals (referred_id, referrer_id, created_at) VALUES (?, ?, ?)')
  const noteDepositStmt = database.prepare(`
    UPDATE referrals SET deposit_total = ? WHERE referred_id = ? AND rewarded_at IS NULL
  `)
  const markRewardedStmt = database.prepare(`
    UPDATE referrals
    SET rewarded_at = ?, deposit_total = ?, referrer_reward = ?, welcome_reward = ?
    WHERE referred_id = ? AND rewarded_at IS NULL
  `)
  const selectTotals = database.prepare(`
    SELECT
      COUNT(*) AS invited,
      COALESCE(SUM(CASE WHEN rewarded_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS qualified,
      COALESCE(SUM(CASE WHEN referrer_reward IS NOT NULL THEN referrer_reward ELSE 0 END), 0) AS earned
    FROM referrals WHERE referrer_id = ?
  `)
  const selectFriends = database.prepare(`
    SELECT referred_id, created_at, rewarded_at, deposit_total, referrer_reward
    FROM referrals WHERE referrer_id = ?
    ORDER BY created_at DESC
    LIMIT 40
  `)
  const selectUnsettled = database.prepare(`
    SELECT referred_id, referrer_id
    FROM referrals
    WHERE rewarded_at IS NULL AND (referrer_id = ? OR referred_id = ?)
    LIMIT ?
  `)

  function assertPlayer(playerId) {
    if (typeof playerId !== 'string' || !playerPattern.test(playerId)) throw new Error('invalid player')
  }

  function mapFriend(row) {
    return {
      referredId: row.referred_id,
      createdAt: row.created_at,
      rewardedAt: row.rewarded_at,
      depositTotal: asBig(row.deposit_total),
      referrerReward: asBig(row.referrer_reward),
    }
  }

  return {
    codeFor(playerId) {
      assertPlayer(playerId)
      const existing = selectPlayer.get(playerId)
      if (existing) return existing.code
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const code = referralCodeFor(playerId, codeSecret, attempt)
        try {
          insertPlayer.run(playerId, code, Date.now())
          return code
        } catch (error) {
          const saved = selectPlayer.get(playerId)
          if (saved) return saved.code
          if (!String(error.message).includes('UNIQUE')) throw error
        }
      }
      throw new Error('referral code collision')
    },

    attribute(playerId, rawCode) {
      assertPlayer(playerId)
      const code = normalizeReferralCode(rawCode)
      if (!code) return { ok: false, reason: 'invalid code' }
      database.exec('BEGIN IMMEDIATE')
      try {
        const referrer = selectByCode.get(code)
        if (!referrer) {
          database.exec('COMMIT')
          return { ok: false, reason: 'unknown code' }
        }
        const existing = selectReferral.get(playerId)
        if (existing) {
          database.exec('COMMIT')
          return { ok: true, duplicate: true, referrerId: existing.referrer_id }
        }
        if (referrer.player_id === playerId) {
          database.exec('COMMIT')
          return { ok: false, reason: 'self' }
        }
        const reverse = selectReferral.get(referrer.player_id)
        if (reverse?.referrer_id === playerId) {
          database.exec('COMMIT')
          return { ok: false, reason: 'cycle' }
        }
        insertReferral.run(playerId, referrer.player_id, Date.now())
        database.exec('COMMIT')
        return { ok: true, duplicate: false, referrerId: referrer.player_id }
      } catch (error) {
        try { database.exec('ROLLBACK') } catch { /* transaction already closed */ }
        if (String(error.message).includes('UNIQUE')) {
          const existing = selectReferral.get(playerId)
          if (existing) return { ok: true, duplicate: true, referrerId: existing.referrer_id }
        }
        throw error
      }
    },

    noteDeposit(referredId, total) {
      assertPlayer(referredId)
      if (typeof total !== 'bigint' || total < 0n) throw new Error('invalid deposit')
      noteDepositStmt.run(total.toString(), referredId)
    },

    markRewarded(referredId, { depositTotal, referrerReward, welcome }) {
      assertPlayer(referredId)
      const result = markRewardedStmt.run(
        Date.now(),
        depositTotal.toString(),
        referrerReward.toString(),
        welcome.toString(),
        referredId,
      )
      return result.changes > 0
    },

    summary(playerId) {
      assertPlayer(playerId)
      const totals = selectTotals.get(playerId)
      return {
        invited: Number(totals.invited),
        qualified: Number(totals.qualified),
        earned: asBig(totals.earned),
        friends: selectFriends.all(playerId).map(mapFriend),
      }
    },

    unsettledFor(playerId, limit = 20) {
      assertPlayer(playerId)
      const size = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 40) : 20
      return selectUnsettled.all(playerId, playerId, size).map(row => ({
        referredId: row.referred_id,
        referrerId: row.referrer_id,
      }))
    },

    close() {
      database.close()
    },
  }
}
