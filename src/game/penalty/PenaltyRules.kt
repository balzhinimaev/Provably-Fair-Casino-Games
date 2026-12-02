package game.penalty

import util.Currency

object PenaltyRules {
    const val MAX_GOALS = 8
    const val LEGACY_PAYTABLE = 1
    private const val SECOND_PAYTABLE = 2
    const val CURRENT_PAYTABLE = 3

    private val legacyMultipliers = longArrayOf(100, 185, 342, 633, 1171, 2167, 4009, 7417, 13721)
    private val secondMultipliers = longArrayOf(100, 170, 315, 600, 1171, 2167, 4009, 7417, 13721)
    private val currentMultipliers = longArrayOf(100, 155, 285, 550, 1171, 2167, 4009, 7417, 13721)

    fun stakes(currency: Currency): List<Long> =
        if (currency == Currency.XTR) listOf(10, 25, 50) else listOf(100_000_000, 250_000_000, 500_000_000)

    /** Multipliers are stored in hundredths, with a fixed paytable per round. */
    fun multiplier(goals: Int, paytable: Int): Long {
        require(goals in 0..MAX_GOALS)
        return when (paytable) {
            LEGACY_PAYTABLE -> legacyMultipliers[goals]
            SECOND_PAYTABLE -> secondMultipliers[goals]
            CURRENT_PAYTABLE -> currentMultipliers[goals]
            else -> error("Unknown penalty paytable: $paytable")
        }
    }

    fun payout(stake: Long, goals: Int, paytable: Int): Long = stake * multiplier(goals, paytable) / 100

    fun keeper(hash: String): Side =
        if (hash.first().digitToInt(16) % 2 == 0) Side.LEFT else Side.RIGHT
}
