package operator

import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.engine.cio.CIO
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.client.request.get
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.http.ContentType
import io.ktor.http.HttpStatusCode
import io.ktor.http.contentType
import io.ktor.serialization.kotlinx.json.json
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Talks to example/custody-mainnet for durable playable balances. */
class CustodyClient(private val baseUrl: String, private val secret: String) {

    private val client = HttpClient(CIO) {
        install(ContentNegotiation) { json(Json { ignoreUnknownKeys = true }) }
    }

    suspend fun balance(playerId: String, currency: String = "TON"): Long {
        val account = ledgerAccount(playerId, currency)
        val response: HttpResponse = client.get("$baseUrl/ledger/$account/balance") {
            header("X-Secret-Key", secret)
        }
        if (response.status != HttpStatusCode.OK) error("custody balance HTTP ${response.status}")
        return response.body<BalanceBody>().balance.toLong()
    }

    suspend fun debit(playerId: String, amount: Long, id: String, currency: String = "TON"): Boolean {
        val account = ledgerAccount(playerId, currency)
        val response: HttpResponse = client.post("$baseUrl/ledger/$account/debit") {
            header("X-Secret-Key", secret)
            contentType(ContentType.Application.Json)
            setBody(LedgerMutation(amount = amount.toString(), id = id))
        }
        return when (response.status) {
            HttpStatusCode.OK -> true
            HttpStatusCode.PaymentRequired -> false
            else -> error("custody debit HTTP ${response.status}")
        }
    }

    suspend fun username(playerId: String): String? {
        return try {
            val response: HttpResponse = client.get("$baseUrl/profile/$playerId") {
                header("X-Secret-Key", secret)
            }
            if (response.status != HttpStatusCode.OK) return null
            response.body<ProfileBody>().username?.takeIf { it.isNotBlank() }
        } catch (_: Exception) {
            null
        }
    }

    suspend fun credit(playerId: String, amount: Long, id: String, currency: String = "TON") {
        val account = ledgerAccount(playerId, currency)
        val response: HttpResponse = client.post("$baseUrl/ledger/$account/credit") {
            header("X-Secret-Key", secret)
            contentType(ContentType.Application.Json)
            setBody(LedgerMutation(amount = amount.toString(), id = id))
        }
        if (response.status != HttpStatusCode.OK) error("custody credit HTTP ${response.status}")
    }

    private fun ledgerAccount(playerId: String, currency: String) =
        if (currency.equals("XTR", ignoreCase = true)) "${playerId}__xtr" else playerId

    @Serializable
    private data class BalanceBody(val balance: String)

    @Serializable
    private data class LedgerMutation(val amount: String, val id: String)

    @Serializable
    private data class ProfileBody(val username: String? = null)
}
