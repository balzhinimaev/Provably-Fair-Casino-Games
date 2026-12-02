package util

/** Fiat or crypto currency code (USD, EUR, TON, USDT, BTC, ...). */
@JvmInline
value class Currency(val value: String) {
    init {
        require(value.matches(Regex("^[A-Z]{3,10}$"))) { "Invalid currency: $value" }
    }

    companion object {
        val TON = Currency("TON")
        val XTR = Currency("XTR")

        /** TON by default; Telegram Stars when the client sends XTR. */
        fun ofClient(raw: String?): Currency =
            if (raw?.equals("XTR", ignoreCase = true) == true) XTR else TON
    }
}
