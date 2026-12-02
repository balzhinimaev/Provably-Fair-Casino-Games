package game.penalty

import kotlinx.serialization.Serializable
import model.Round
import model.RoundTable
import org.jetbrains.exposed.dao.LongEntity
import org.jetbrains.exposed.dao.LongEntityClass
import org.jetbrains.exposed.dao.id.EntityID
import org.jetbrains.exposed.dao.id.LongIdTable
import util.Identity

object PenaltyGameTable : LongIdTable("penalty_games") {
    val round = reference("round_id", RoundTable).uniqueIndex()
    val reference = uuid("reference").uniqueIndex()
    val stake = long("stake")
    val paytableVersion = integer("paytable_version").default(PenaltyRules.LEGACY_PAYTABLE)
    val phase = enumerationByName("phase", 16, PenaltyGame.Phase::class)
    val shots = varchar("shots", PenaltyRules.MAX_GOALS).default("")
    val serverSeed = varchar("server_seed", 64)
    val clientSeed = varchar("client_seed", 64)
    val tonSeed = varchar("ton_seed", 128)
}

class PenaltyGame(id: EntityID<Long>) : LongEntity(id) {
    companion object : LongEntityClass<PenaltyGame>(PenaltyGameTable) {
        val GAME = Identity("pepe")
    }

    enum class Phase { FUNDING, ACTIVE, LOST, PAYOUT, CANCELLED }

    var round by Round referencedOn PenaltyGameTable.round
    var reference by PenaltyGameTable.reference
    var stake by PenaltyGameTable.stake
    var paytableVersion by PenaltyGameTable.paytableVersion
    var phase by PenaltyGameTable.phase
    var shots by PenaltyGameTable.shots
    var serverSeed by PenaltyGameTable.serverSeed
    var clientSeed by PenaltyGameTable.clientSeed
    var tonSeed by PenaltyGameTable.tonSeed

    val goals: Int get() = shots.length - if (phase == Phase.LOST) 1 else 0
}

@Serializable
enum class Side(val letter: Char) {
    LEFT('L'), RIGHT('R');

    companion object {
        fun of(letter: Char) = if (letter == 'L') LEFT else RIGHT
    }
}
