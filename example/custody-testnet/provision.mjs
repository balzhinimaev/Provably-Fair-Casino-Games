import { readFileSync } from 'node:fs'
import { openTestnetWalletStore } from './wallet-store.mjs'

const [accountId, ...extra] = process.argv.slice(2)
const { TON_TESTNET_WALLET_DB, TON_TESTNET_WALLET_KEY_FILE } = process.env

if (!accountId || extra.length || !TON_TESTNET_WALLET_DB || !TON_TESTNET_WALLET_KEY_FILE) {
  console.error('Set TON_TESTNET_WALLET_DB and TON_TESTNET_WALLET_KEY_FILE, then run node provision.mjs <account-id>')
  process.exitCode = 2
} else {
  let key
  let store
  try {
    key = readFileSync(TON_TESTNET_WALLET_KEY_FILE)
    store = openTestnetWalletStore(TON_TESTNET_WALLET_DB, key)
    const address = await store.provision(accountId)
    console.log(JSON.stringify({ network: 'testnet', address }))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  } finally {
    store?.close()
    key?.fill(0)
  }
}
