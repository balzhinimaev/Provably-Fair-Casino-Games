package operator

import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.runBlocking

/** Player wallets + sessions. When custody is configured, playable balances live there. */
object Wallets {

    private val balances = ConcurrentHashMap<String, Long>()
    private val sessions = ConcurrentHashMap<String, String>() // sessionToken -> playerId
    private val custody: CustodyClient? = Config.custodyUrl?.let { CustodyClient(it, Config.secret) }

    fun openSession(playerId: String): String {
        val token = java.util.UUID.randomUUID().toString().replace("-", "").uppercase()
        sessions[token] = playerId
        return token
    }

    fun playerOf(sessionToken: String): String =
        sessions[sessionToken] ?: error("unknown session token")

    fun username(playerId: String): String {
        val remote = custody
        if (remote != null) {
            val nick = runBlocking { remote.username(playerId) }
            if (!nick.isNullOrBlank()) return nick
        }
        return "player-$playerId"
    }

    fun balance(playerId: String, currency: String = "TON"): Long {
        val remote = custody
        if (remote != null) return runBlocking { remote.balance(playerId, currency) }
        return balances.getOrPut(ledgerKey(playerId, currency)) { startBalance(currency) }
    }

    fun debit(playerId: String, amount: Long, transactionId: Long, currency: String = "TON"): Boolean {
        val remote = custody
        if (remote != null) {
            return runBlocking { remote.debit(playerId, amount, "engine:$transactionId", currency) }
        }
        var accepted = false
        balances.compute(ledgerKey(playerId, currency)) { _, current ->
            val balance = current ?: startBalance(currency)
            if (balance >= amount) {
                accepted = true
                balance - amount
            } else {
                balance
            }
        }
        return accepted
    }

    fun credit(playerId: String, amount: Long, transactionId: Long, currency: String = "TON") {
        val remote = custody
        if (remote != null) {
            runBlocking { remote.credit(playerId, amount, "engine:$transactionId", currency) }
            return
        }
        balances.compute(ledgerKey(playerId, currency)) { _, current ->
            (current ?: startBalance(currency)) + amount
        }
    }

    private fun ledgerKey(playerId: String, currency: String) =
        if (currency.equals("XTR", ignoreCase = true)) "$playerId:XTR" else playerId

    private fun startBalance(currency: String) =
        if (currency.equals("XTR", ignoreCase = true)) 0L else Config.startingBalance
}
