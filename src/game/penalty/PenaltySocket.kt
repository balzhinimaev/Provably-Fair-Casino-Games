package game.penalty

import game.mines.network.CommandBus
import game.mines.network.Connection
import io.ktor.server.application.Application
import io.ktor.server.routing.routing
import io.ktor.server.websocket.webSocket
import io.ktor.websocket.Frame
import io.ktor.websocket.readText
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import org.koin.ktor.ext.inject
import service.PlayerService
import service.ProvablyFair
import util.Currency
import java.util.UUID

@Serializable private data class Auth(val token: String, val operator: String, val currency: String? = null, val clientSeed: String = "")
@Serializable private data class Start(val amount: Long)
@Serializable private data class Shot(val reference: String, val index: Int, val side: Side)
@Serializable private data class Cashout(val reference: String, val index: Int)
@Serializable private class Status

fun Application.penaltySocket() {
    val json by inject<Json>()
    val players by inject<PlayerService>()
    val fair by inject<ProvablyFair>()
    val penalty by inject<PenaltyService>()

    val bus = CommandBus(json).apply {
        register<Auth>("auth") { connection, command ->
            require(command.currency == null || command.currency in listOf("TON", "XTR")) { "Валюта недоступна." }
            val player = players.findByToken(command.token, command.operator).getOrThrow()
            connection.authenticate(player, Currency.ofClient(command.currency), command.token, fair.sanitizeClientSeed(command.clientSeed))
            connection.send(penalty.state(player, command.token, connection.requireCurrency()))
        }
        register<Status>("status") { c, _ -> c.send(penalty.state(c.requirePlayer(), c.requireToken(), c.requireCurrency())) }
        register<Start>("start") { c, cmd ->
            c.send(penalty.start(c.requirePlayer(), c.requireToken(), c.requireCurrency(), c.requireClientSeed(), cmd.amount))
        }
        register<Shot>("shot") { c, cmd ->
            c.send(penalty.shot(c.requirePlayer(), c.requireToken(), c.requireCurrency(), UUID.fromString(cmd.reference), cmd.index, cmd.side))
        }
        register<Cashout>("cashout") { c, cmd ->
            c.send(penalty.cashout(c.requirePlayer(), c.requireToken(), c.requireCurrency(), UUID.fromString(cmd.reference), cmd.index))
        }
    }

    routing {
        webSocket("/ws/pepe") {
            val connection = Connection(this, json)
            for (frame in incoming) if (frame is Frame.Text) bus.dispatch(connection, frame.readText())
        }
    }
}
