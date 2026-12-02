import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { openLedger } from './ledger.mjs'

test('deposit summary counts on-chain deposits and ignores bonus credits', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fair-ledger-'))
  const ledger = openLedger(join(dir, 'ledger.sqlite'))
  try {
    const account = 'tg-' + 'a'.repeat(32)
    assert.deepEqual(ledger.depositSummary(account), { total: 0n, count: 0 })
    ledger.recordDeposit('hash:1', account, 400_000_000n, '1', 'hash')
    ledger.recordDeposit('hash:1', account, 400_000_000n, '1', 'hash')
    ledger.recordDeposit('hash:2', account, 700_000_000n, '2', 'hash2')
    ledger.credit(account, 100_000_000n, 'referral-welcome:test')
    assert.deepEqual(ledger.depositSummary(account), { total: 1_100_000_000n, count: 2 })
    assert.equal(ledger.balance(account), 1_200_000_000n)
  } finally {
    ledger.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
