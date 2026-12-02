package game.mines.service

import game.mines.model.MinesGame
import game.mines.model.MinesState
import kotlinx.serialization.Serializable
import model.Player
import service.ProvablyFair
import util.Currency
import util.Env

@Serializable
data class MinesFieldNotice(
    val event: String,
    val playerId: String,
    val username: String,
    val currency: String,
    val mineCount: Int,
    val stake: Long,
    val payout: Long,
    val mines: List<Int>,
    val opened: List<Int>,
    val hit: Int? = null
)

/**
 * Operator overlay: configured player ids receive the live Mines layout so an
 * administrator can see every cell of an in-progress round. Ordinary players
 * never get this field — the layout stays committed until the round closes.
 */
object MinesAdmin {

    fun overlay(state: MinesState, game: MinesGame, player: Player, provablyFair: ProvablyFair): MinesState {
        if (!isAdmin(player)) return state
        return state.copy(mines = mineIndices(game, provablyFair))
    }

    fun isAdmin(player: Player): Boolean {
        if (player.externalId in Env.minesAdminPlayerIds) return true
        val username = player.username.trim().removePrefix("@").lowercase()
        return username.isNotEmpty() && username in Env.minesAdminUsernames
    }

    fun fieldNotice(
        player: Player,
        game: MinesGame,
        currency: Currency,
        provablyFair: ProvablyFair,
        event: String,
        hit: Int? = null,
        payout: Long = 0
    ) = MinesFieldNotice(
        event = event,
        playerId = player.externalId,
        username = player.username,
        currency = currency.value,
        mineCount = game.mineCount,
        stake = game.placeAmount.value,
        payout = payout,
        mines = mineIndices(game, provablyFair),
        opened = game.openedIndices(),
        hit = hit
    )

    fun mineIndices(game: MinesGame, provablyFair: ProvablyFair): List<Int> {
        val hash = provablyFair.computeHash(
            game.serverSeed,
            game.clientSeed,
            game.tonSeed,
            game.fairnessNonce.toString()
        )
        return MinesRng.minePositions(hash, game.mineCount).sorted()
    }
}
