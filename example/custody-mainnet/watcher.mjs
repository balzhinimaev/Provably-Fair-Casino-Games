const DEFAULT_INTERVAL_MS = 20_000
const MIN_CREDIT = 10_000_000n // 0.01 TON

export function startDepositWatcher({
  store,
  ledger,
  fetchIncoming,
  intervalMs = DEFAULT_INTERVAL_MS,
  minCredit = MIN_CREDIT,
  log = console,
}) {
  let stopped = false
  let running = false

  async function tick() {
    if (stopped || running) return
    running = true
    try {
      const accounts = store.listAccounts().filter(row => !row.account_id.startsWith('__'))
      for (const { account_id: accountId, address } of accounts) {
        let inbound
        try {
          inbound = await fetchIncoming(address)
        } catch (error) {
          log.error?.(`deposit poll failed for ${accountId}: ${error.message}`)
          continue
        }
        for (const tx of inbound) {
          if (tx.amount < minCredit) continue
          const txKey = `${tx.hash}:${tx.lt}`
          try {
            const result = ledger.recordDeposit(txKey, accountId, tx.amount, tx.lt, tx.hash)
            if (!result.duplicate) {
              log.info?.(`credited ${tx.amount} nanotons to ${accountId} from ${tx.hash}`)
            }
          } catch (error) {
            log.error?.(`deposit credit failed for ${txKey}: ${error.message}`)
          }
        }
      }
    } finally {
      running = false
    }
  }

  const timer = setInterval(() => {
    tick().catch(error => log.error?.(`deposit watcher crashed: ${error.message}`))
  }, intervalMs)
  timer.unref?.()
  tick().catch(error => log.error?.(`deposit watcher initial tick failed: ${error.message}`))

  return {
    stop() {
      stopped = true
      clearInterval(timer)
    },
  }
}
