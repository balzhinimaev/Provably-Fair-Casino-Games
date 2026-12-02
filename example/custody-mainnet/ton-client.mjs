import { Address, internal, SendMode, toNano } from '@ton/ton'
import { TonClient } from '@ton/ton'

const GAS_RESERVE = toNano('0.05')
const MIN_WITHDRAW = toNano('0.05')

export function createTonClient({ endpoint, apiKey }) {
  const parameters = { endpoint }
  if (apiKey) parameters.apiKey = apiKey
  return new TonClient(parameters)
}

export function parseMainnetAddress(value) {
  if (typeof value !== 'string' || value.length < 10 || value.length > 128) return null
  try {
    const parsed = Address.parseFriendly(value)
    if (parsed.isTestOnly) return null
    return parsed.address
  } catch {
    try {
      return Address.parse(value)
    } catch {
      return null
    }
  }
}

export async function fetchIncomingTransactions(client, address, { limit = 20 } = {}) {
  const transactions = await client.getTransactions(Address.parse(address), { limit })
  const inbound = []
  for (const tx of transactions) {
    const lt = tx.lt?.toString?.() ?? String(tx.lt)
    const hash = tx.hash()?.toString('hex')
    if (!hash) continue
    const message = tx.inMessage
    if (!message || message.info?.type !== 'internal') continue
    const value = message.info.value?.coins
    if (typeof value !== 'bigint' || value <= 0n) continue
    // Skip bounced messages.
    if (message.info.bounced) continue
    inbound.push({
      lt,
      hash,
      amount: value,
      from: message.info.src?.toString?.({ bounceable: false, testOnly: false }) ?? null,
    })
  }
  return inbound
}

export async function sendFromWallet(client, store, accountId, destination, amount) {
  if (amount < MIN_WITHDRAW) throw new Error('Amount below minimum withdrawal')
  const dest = parseMainnetAddress(destination)
  if (!dest) throw new Error('Invalid destination address')

  return store.withSecretKey(accountId, async ({ wallet, secretKey }) => {
    const opened = client.open(wallet)
    const balance = await opened.getBalance()
    if (balance < amount + GAS_RESERVE) {
      throw new Error('Custodial wallet has insufficient on-chain balance')
    }
    const seqno = await opened.getSeqno()
    await opened.sendTransfer({
      seqno,
      secretKey,
      sendMode: SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS,
      messages: [
        internal({
          to: dest,
          value: amount,
          bounce: false,
        }),
      ],
    })
    return { seqno, from: wallet.address.toString({ bounceable: false, testOnly: false }) }
  })
}

export { GAS_RESERVE, MIN_WITHDRAW, toNano }
