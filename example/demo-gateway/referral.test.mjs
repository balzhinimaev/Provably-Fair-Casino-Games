import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  REFERRAL_MAX_REWARD,
  REFERRAL_MIN_DEPOSIT,
  REFERRAL_WELCOME,
  normalizeReferralCode,
  openReferralStore,
  referralCodeFor,
  rewardForDeposit,
} from './referral.mjs'

const secret = 'referral-test-secret'
const alice = `tg-${'a'.repeat(32)}`
const bob = `tg-${'b'.repeat(32)}`
const cara = `tg-${'c'.repeat(32)}`

function store() {
  const dir = mkdtempSync(join(tmpdir(), 'fair-referral-'))
  const referrals = openReferralStore(join(dir, 'referrals.sqlite'), { codeSecret: secret })
  return {
    referrals,
    close() {
      referrals.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('reward is a capped share of an on-chain deposit', () => {
  assert.deepEqual(rewardForDeposit(REFERRAL_MIN_DEPOSIT - 1n), {
    qualified: false,
    referrerReward: 0n,
    welcome: 0n,
  })
  assert.deepEqual(rewardForDeposit(REFERRAL_MIN_DEPOSIT), {
    qualified: true,
    referrerReward: 100_000_000n,
    welcome: REFERRAL_WELCOME,
  })
  assert.equal(rewardForDeposit(100_000_000_000n).referrerReward, REFERRAL_MAX_REWARD)
  assert.equal(rewardForDeposit(3_500_000_000n).referrerReward, 350_000_000n)
  assert.equal(rewardForDeposit(1).qualified, false)
})

test('codes are stable, public and unambiguous', () => {
  const code = referralCodeFor(alice, secret)
  assert.equal(code, referralCodeFor(alice, secret))
  assert.equal(normalizeReferralCode(`ref_${code.toLowerCase()}`), code)
  assert.equal(normalizeReferralCode('short'), null)
  assert.notEqual(referralCodeFor(alice, secret), referralCodeFor(bob, secret))
})

test('a player keeps the first referrer and cannot refer in a loop', () => {
  const fixture = store()
  try {
    const aliceCode = fixture.referrals.codeFor(alice)
    const bobCode = fixture.referrals.codeFor(bob)
    assert.equal(fixture.referrals.codeFor(alice), aliceCode)
    assert.deepEqual(fixture.referrals.attribute(alice, aliceCode), { ok: false, reason: 'self' })
    assert.deepEqual(fixture.referrals.attribute(bob, 'ZZZZZZZZ'), { ok: false, reason: 'unknown code' })
    assert.deepEqual(fixture.referrals.attribute(bob, aliceCode.toLowerCase()), {
      ok: true,
      duplicate: false,
      referrerId: alice,
    })
    assert.deepEqual(fixture.referrals.attribute(bob, bobCode), {
      ok: true,
      duplicate: true,
      referrerId: alice,
    })
    assert.deepEqual(fixture.referrals.attribute(alice, bobCode), { ok: false, reason: 'cycle' })
    assert.equal(fixture.referrals.attribute(cara, `ref_${aliceCode}`).referrerId, alice)

    fixture.referrals.noteDeposit(bob, 400_000_000n)
    const waiting = fixture.referrals.summary(alice)
    assert.equal(waiting.invited, 2)
    assert.equal(waiting.qualified, 0)
    assert.equal(waiting.earned, 0n)
    assert.equal(waiting.friends.length, 2)
    assert.equal(waiting.friends.find(friend => friend.referredId === bob).depositTotal, 400_000_000n)

    assert.equal(fixture.referrals.markRewarded(bob, {
      depositTotal: REFERRAL_MIN_DEPOSIT,
      referrerReward: 100_000_000n,
      welcome: REFERRAL_WELCOME,
    }), true)
    assert.equal(fixture.referrals.markRewarded(bob, {
      depositTotal: REFERRAL_MIN_DEPOSIT,
      referrerReward: 100_000_000n,
      welcome: REFERRAL_WELCOME,
    }), false)
    const paid = fixture.referrals.summary(alice)
    assert.equal(paid.qualified, 1)
    assert.equal(paid.earned, 100_000_000n)
    assert.deepEqual(fixture.referrals.unsettledFor(alice).map(row => row.referredId), [cara])
    assert.deepEqual(fixture.referrals.unsettledFor(bob), [])
  } finally {
    fixture.close()
  }
})
