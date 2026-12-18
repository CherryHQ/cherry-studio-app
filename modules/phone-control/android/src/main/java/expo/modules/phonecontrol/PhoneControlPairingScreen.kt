package expo.modules.phonecontrol

internal data class PairingScreenReading(val code: String?, val port: Int?)

internal object PhoneControlPairingScreen {
  private val CODE = Regex("""\d{6}""")
  private val IPV4_PORT = Regex("""(?<![\w.:])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3}):(\d{1,5})(?![\w.:])""")
  private val IPV6_PORT = Regex("""\[[0-9A-Fa-f]*:[0-9A-Fa-f:.]*(?:%[\w.]+)?]:(\d{1,5})(?![\w.:])""")

  fun read(texts: List<String>): PairingScreenReading {
    val codes = texts.mapNotNull { text ->
      text.filterNot(Char::isWhitespace).takeIf { CODE.matches(it) }
    }.toSet()
    val ports = texts.flatMap(::extractPorts).toSet()
    return PairingScreenReading(codes.singleOrNull(), ports.singleOrNull())
  }

  fun selectAttempt(
    windows: List<List<String>>,
    hasDiscoveredPort: Boolean,
    triedCodes: Set<String>,
  ): Pair<String, Int?>? {
    for (texts in windows) {
      val reading = read(texts)
      val code = reading.code ?: continue
      if (code in triedCodes) continue
      if (reading.port != null || hasDiscoveredPort) {
        return code to reading.port
      }
    }
    return null
  }

  private fun extractPorts(text: String): List<Int> {
    val ipv4 = IPV4_PORT.findAll(text)
      .filter { match -> (1..4).all { (match.groupValues[it].toIntOrNull() ?: 256) <= 255 } }
      .map { it.groupValues[5] }
    val ipv6 = IPV6_PORT.findAll(text).map { it.groupValues[1] }
    return (ipv4 + ipv6).mapNotNull { raw ->
      raw.toIntOrNull()?.takeIf { it in 1..65535 }
    }.toList()
  }
}
