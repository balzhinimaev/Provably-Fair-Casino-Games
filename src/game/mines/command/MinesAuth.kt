package game.mines.command

import game.mines.model.MinesGame
import game.mines.model.MinesState
import game.mines.network.Connection
import game.mines.network.ConnectionRegistry
import game.mines.service.MinesAdmin
import kotlinx.serialization.Serializable
import service.PlayerService
import service.ProvablyFair
import service.RoundService
import util.Currency
import util.runTransactionCatching

/**
 * auth — resolve player from (token, operator), store player + currency
 * (TON or XTR) + the player's provably-fair [clientSeed], register, return state.
 */
@Serializable
data class MinesAuth(
    val token: String,
    val operator: String,
    val currency: String? = null,
    val clientSeed: String = ""
)

class MinesAuthHandler(
    private val playerService: PlayerService,
    private val roundService: RoundService,
    private val provablyFair: ProvablyFair,
    private val registry: ConnectionRegistry
) {
    suspend fun handle(connection: Connection, command: MinesAuth) {
        val player = playerService.findByToken(command.token, command.operator).getOrThrow()
        val currency = Currency.ofClient(command.currency)
        val clientSeed = provablyFair.sanitizeClientSeed(command.clientSeed)
        registry.register(player.id.value, connection)
        connection.authenticate(player, currency, command.token, clientSeed)

        val state = runTransactionCatching {
            val balance = playerService.findBalance(player, command.token, currency).getOrThrow()
            val info = MinesState.PlayerInfo.from(player, balance)

            val game = roundService.findActiveRound(player, MinesGame.GAME, currency)?.let(MinesGame::forRound)
            if (game == null) {
                MinesState.wait(info, clientSeed)
            } else {
                MinesAdmin.overlay(MinesState.active(game, info), game, player, provablyFair)
            }
        }.getOrThrow()

        connection.send(state)
    }
}
