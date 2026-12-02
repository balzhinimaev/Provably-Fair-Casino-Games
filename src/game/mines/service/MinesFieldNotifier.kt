package game.mines.service

import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.http.ContentType
import io.ktor.http.contentType
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import org.slf4j.LoggerFactory
import util.Env
import kotlin.time.Duration.Companion.seconds

/** Fire-and-forget copy of a Mines round event to the demo Telegram bot. */
class MinesFieldNotifier(private val client: HttpClient) {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun send(notice: MinesFieldNotice) {
        val url = Env.minesAdminNotifyUrl ?: return
        scope.launch {
            try {
                withTimeout(5.seconds) {
                    client.post(url) {
                        Env.minesAdminNotifySecret?.let { header("X-Secret-Key", it) }
                        contentType(ContentType.Application.Json)
                        setBody(notice)
                    }
                }
            } catch (e: Exception) {
                log.warn("mines admin notify failed: {}", e.message)
            }
        }
    }

    private companion object {
        val log = LoggerFactory.getLogger(MinesFieldNotifier::class.java)
    }
}
