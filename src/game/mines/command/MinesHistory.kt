package game.mines.command

import game.mines.model.MinesGame
import game.mines.model.MinesGameTable
import game.mines.network.Connection
import kotlinx.serialization.Serializable
import model.RoundTable
import model.Transaction
import model.TransactionTable
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.and
import org.jetbrains.exposed.sql.SqlExpressionBuilder.eq
import org.jetbrains.exposed.sql.SqlExpressionBuilder.inList
import util.runTransactionCatching

@Serializable
class MinesHistory

@Serializable
private data class HistoryFrame(val type: String = "history", val rounds: List<HistoryRound>)

@Serializable
private data class HistoryRound(
    val closedAt: String,
    val mines: Int,
    val gems: Int,
    val stake: Long,
    val payout: Long,
    val cashedOut: Boolean
)

suspend fun sendMinesHistory(connection: Connection) {
    val player = connection.requirePlayer()
    val currency = connection.requireCurrency()
    val rounds = runTransactionCatching {
        val played = (RoundTable innerJoin MinesGameTable)
            .select(RoundTable.id, RoundTable.closedAt, MinesGameTable.mineCount, MinesGameTable.opened, MinesGameTable.placeAmount)
            .where {
                (RoundTable.player eq player.id) and (RoundTable.game eq MinesGame.GAME.value) and
                    (RoundTable.currency eq currency.value) and RoundTable.closedAt.isNotNull()
            }
            .orderBy(RoundTable.closedAt to SortOrder.DESC, RoundTable.id to SortOrder.DESC)
            .limit(30)
            .toList()
        if (played.isEmpty()) return@runTransactionCatching emptyList()

        val payouts = TransactionTable
            .select(TransactionTable.round, TransactionTable.amount)
            .where {
                (TransactionTable.round inList played.map { it[RoundTable.id] }) and
                    (TransactionTable.type eq Transaction.Type.CREDIT) and
                    (TransactionTable.status eq Transaction.Status.CONFIRMED)
            }
            .associate { it[TransactionTable.round] to it[TransactionTable.amount] }

        played.map { row ->
            val payout = payouts[row[RoundTable.id]]
            val opened = row[MinesGameTable.opened]
            HistoryRound(
                closedAt = requireNotNull(row[RoundTable.closedAt]).toString(),
                mines = row[MinesGameTable.mineCount],
                gems = if (opened.isBlank()) 0 else opened.count { it == ',' } + 1,
                stake = row[MinesGameTable.placeAmount],
                payout = payout ?: 0,
                cashedOut = payout != null
            )
        }
    }.getOrThrow()
    connection.send(HistoryFrame(rounds = rounds))
}
