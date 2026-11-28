package game.mines.model

import model.Player
import org.jetbrains.exposed.sql.VarCharColumnType
import org.jetbrains.exposed.sql.IntegerColumnType
import org.jetbrains.exposed.sql.statements.StatementType
import org.jetbrains.exposed.sql.transactions.TransactionManager
import util.Env

/** A single-use, administrator-prepared field for the configured demo player. */
data class MinesDemoPreview(
    val nonce: Long,
    val serverSeed: String,
    val clientSeed: String,
    val tonSeed: String
) {
    companion object {
        fun consume(player: Player, mineCount: Int): MinesDemoPreview? {
            val playerId = Env.minesDemoPreviewPlayerId ?: return null
            if (player.externalId != playerId || player.brand.identity.value != "demo-operator") return null

            return TransactionManager.current().exec(
                """
                DELETE FROM mines_demo_previews
                WHERE player_id = ? AND mine_count = ? AND expires_at > now()
                RETURNING nonce, server_seed, client_seed, ton_seed
                """.trimIndent(),
                args = listOf(VarCharColumnType(128) to playerId, IntegerColumnType() to mineCount),
                explicitStatementType = StatementType.SELECT
            ) { row ->
                if (row.next()) MinesDemoPreview(row.getLong(1), row.getString(2), row.getString(3), row.getString(4))
                else null
            }
        }
    }
}
