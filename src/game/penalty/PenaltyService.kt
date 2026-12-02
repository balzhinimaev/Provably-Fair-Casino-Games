package game.penalty

import exception.OperatorRejectedException
import game.penalty.PenaltyGame.Phase
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import model.Player
import model.RoundTable
import org.jetbrains.exposed.sql.SortOrder
import org.jetbrains.exposed.sql.and
import service.PlayerService
import service.ProvablyFair
import service.RoundService
import util.Amount
import util.Currency
import util.runTransactionCatching
import java.util.UUID

@Serializable
data class PenaltyState(
    val type: String = "state",
    val currency: String,
    val balance: Long,
    val stakes: List<Long>,
    val firstMultiplier: Long,
    val round: PenaltyRound? = null
)

@Serializable
data class PenaltyRound(
    val reference: String,
    val status: String,
    val stake: Long,
    val goals: Int,
    val multiplier: Long,
    val nextMultiplier: Long?,
    val payout: Long,
    val shots: List<PenaltyShot>,
    val commitment: String,
    val clientSeed: String,
    val tonSeed: String,
    val serverSeed: String? = null
)

@Serializable
data class PenaltyShot(val side: Side, val keeper: Side)

class PenaltyService(
    private val players: PlayerService,
    private val rounds: RoundService,
    private val fair: ProvablyFair
) {
    private val locks = Array(128) { Mutex() }

    suspend fun state(player: Player, token: String, currency: Currency): PenaltyState =
        locked(player) {
            active(player, currency)?.let { finishPending(it, player, token) }
            snapshot(player, token, currency)
        }

    suspend fun start(player: Player, token: String, currency: Currency, seed: String, stake: Long): PenaltyState =
        locked(player) {
            require(stake in PenaltyRules.stakes(currency)) { "Выберите доступную ставку." }
            val existing = active(player, currency)
            if (existing != null) {
                finishPending(existing, player, token)
                return@locked snapshot(player, token, currency)
            }
            val tonSeed = runTransactionCatching {
                require(players.findBalance(player, token, currency).getOrThrow().value >= stake) {
                    "Недостаточно средств."
                }
                fair.getTonSeed()
            }.getOrThrow()
            val round = rounds.open(player, token, PenaltyGame.GAME, currency).getOrThrow()
            val id = runTransactionCatching {
                RoundTable.select(RoundTable.id).where { RoundTable.id eq round.id }.forUpdate().single()
                val game = PenaltyGame.find { PenaltyGameTable.round eq round.id }.firstOrNull() ?: PenaltyGame.new {
                    this.round = round
                    reference = UUID.randomUUID()
                    this.stake = stake
                    paytableVersion = PenaltyRules.CURRENT_PAYTABLE
                    phase = Phase.FUNDING
                    serverSeed = fair.generateServerSeed()
                    clientSeed = seed
                    this.tonSeed = tonSeed
                }
                game.id.value
            }.getOrThrow()
            finishPending(id, player, token)
            snapshot(player, token, currency)
        }

    suspend fun shot(player: Player, token: String, currency: Currency, reference: UUID, index: Int, side: Side): PenaltyState =
        locked(player) {
            val id = change(player, currency, reference, index) { game ->
                val keeper = keeper(game, game.shots.length)
                game.shots += side.letter
                if (side == keeper) game.phase = Phase.LOST
                else if (game.shots.length == PenaltyRules.MAX_GOALS) game.phase = Phase.PAYOUT
            }
            finishPending(id, player, token)
            snapshot(player, token, currency)
        }

    suspend fun cashout(player: Player, token: String, currency: Currency, reference: UUID, index: Int): PenaltyState =
        locked(player) {
            val id = change(player, currency, reference, index) { game ->
                require(game.goals > 0) { "Сначала забейте гол." }
                game.phase = Phase.PAYOUT
            }
            finishPending(id, player, token)
            snapshot(player, token, currency)
        }

    private suspend fun change(
        player: Player, currency: Currency, reference: UUID, index: Int, update: (PenaltyGame) -> Unit
    ): Long = runTransactionCatching {
        val id = PenaltyGameTable.select(PenaltyGameTable.id)
            .where { PenaltyGameTable.reference eq reference }.forUpdate().firstOrNull()?.get(PenaltyGameTable.id)
        val game = id?.let { PenaltyGame.findById(it) }
        require(game != null && game.round.player.id == player.id && game.round.currency == currency) {
            "Раунд недоступен."
        }
        // Replays only read the saved outcome; an old action cannot change a later shot.
        if (game.round.closedAt == null && game.phase == Phase.ACTIVE && game.shots.length == index) update(game)
        game.id.value
    }.getOrThrow()

    private suspend fun active(player: Player, currency: Currency): Long? = runTransactionCatching {
        val round = rounds.findActiveRound(player, PenaltyGame.GAME, currency) ?: return@runTransactionCatching null
        PenaltyGame.find { PenaltyGameTable.round eq round.id }.firstOrNull()?.id?.value
    }.getOrThrow()

    private suspend fun finishPending(id: Long, player: Player, token: String) {
        val pending = runTransactionCatching {
            val game = PenaltyGame[id]
            if (game.round.closedAt != null) return@runTransactionCatching null
            Settlement(game.round.id.value, game.stake, game.goals, game.phase, game.paytableVersion)
        }.getOrThrow() ?: return
        when (pending.phase) {
            Phase.FUNDING -> {
                try {
                    rounds.debitOnce(pending.round, player, token, Amount(pending.stake)).getOrThrow()
                } catch (e: OperatorRejectedException) {
                    if (e.status != 402) throw e
                    setFundingPhase(id, Phase.CANCELLED)
                    rounds.close(pending.round, player, token).getOrThrow()
                    throw IllegalArgumentException("Недостаточно средств.")
                }
                setFundingPhase(id, Phase.ACTIVE)
            }
            Phase.PAYOUT -> {
                val payout = Amount(PenaltyRules.payout(pending.stake, pending.goals, pending.paytable))
                rounds.credit(pending.round, player, token, payout).getOrThrow()
                rounds.close(pending.round, player, token).getOrThrow()
            }
            Phase.LOST, Phase.CANCELLED -> rounds.close(pending.round, player, token).getOrThrow()
            Phase.ACTIVE -> Unit
        }
    }

    private suspend fun setFundingPhase(id: Long, phase: Phase) = runTransactionCatching {
        PenaltyGameTable.select(PenaltyGameTable.id).where { PenaltyGameTable.id eq id }.forUpdate().single()
        val game = PenaltyGame[id]
        if (game.phase == Phase.FUNDING) game.phase = phase
    }.getOrThrow()

    private suspend fun snapshot(player: Player, token: String, currency: Currency): PenaltyState =
        runTransactionCatching {
            val game = PenaltyGame.wrapRows((PenaltyGameTable innerJoin RoundTable).select(PenaltyGameTable.columns)
                .where {
                    (RoundTable.player eq player.id) and (RoundTable.currency eq currency.value) and
                        (PenaltyGameTable.phase neq Phase.CANCELLED)
                }
                .orderBy(RoundTable.id to SortOrder.DESC).limit(1)).firstOrNull()
            val balance = players.findBalance(player, token, currency).getOrThrow()
            PenaltyState(
                currency = currency.value,
                balance = balance.value,
                stakes = PenaltyRules.stakes(currency),
                firstMultiplier = PenaltyRules.multiplier(1, PenaltyRules.CURRENT_PAYTABLE),
                round = game?.let { view(it) }
            )
        }.getOrThrow()

    private fun view(game: PenaltyGame): PenaltyRound {
        val closed = game.round.closedAt != null
        val status = when (game.phase) {
            Phase.PAYOUT -> if (closed) "PAID" else "PAYOUT"
            else -> game.phase.name
        }
        return PenaltyRound(
            reference = game.reference.toString(),
            status = status,
            stake = game.stake,
            goals = game.goals,
            multiplier = PenaltyRules.multiplier(game.goals, game.paytableVersion),
            nextMultiplier = if (game.phase == Phase.ACTIVE) {
                PenaltyRules.multiplier(game.goals + 1, game.paytableVersion)
            } else null,
            payout = if (game.goals > 0 && game.phase != Phase.LOST) {
                PenaltyRules.payout(game.stake, game.goals, game.paytableVersion)
            } else 0,
            shots = game.shots.mapIndexed { index, side -> PenaltyShot(Side.of(side), keeper(game, index)) },
            commitment = fair.hashServerSeed(game.serverSeed),
            clientSeed = game.clientSeed,
            tonSeed = game.tonSeed,
            serverSeed = if (closed) game.serverSeed else null
        )
    }

    private fun keeper(game: PenaltyGame, index: Int): Side = PenaltyRules.keeper(
        fair.computeHash(game.serverSeed, game.clientSeed, game.tonSeed, "${game.reference}:${index + 1}")
    )

    private suspend fun <T> locked(player: Player, action: suspend () -> T): T =
        locks[(player.id.value % locks.size).toInt()].withLock { action() }

    private data class Settlement(val round: Long, val stake: Long, val goals: Int, val phase: Phase, val paytable: Int)
}
