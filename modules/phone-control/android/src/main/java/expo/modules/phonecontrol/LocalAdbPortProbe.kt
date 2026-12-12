package expo.modules.phonecontrol

import android.os.Process
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.runInterruptible
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.SocketChannel
import java.util.concurrent.TimeUnit

internal object LocalAdbPortProbe {
  private const val TIMEOUT_MS = 300
  private const val MAX_CANDIDATES = 32
  private val whitespace = Regex("\\s+")
  private val ephemeral = 32768..65535

  suspend fun findConnectPorts(excluded: Set<Int>): List<Int> {
    val candidates = runInterruptible(Dispatchers.IO) {
      buildSet {
        publishedPort()?.let { add(it) }
        for (table in listOf("/proc/net/tcp", "/proc/net/tcp6")) {
          try {
            File(table).useLines { lines ->
              for (line in lines.drop(1).take(4096)) {
                if (size >= MAX_CANDIDATES) break
                val fields = line.trim().split(whitespace, limit = 9)
                if (fields.size < 8 || fields[3] != "0A") continue
                val uid = fields[7].toIntOrNull()
                if (uid != Process.SHELL_UID && uid != 0) continue
                val port = fields[1].substringAfterLast(':').toIntOrNull(16) ?: continue
                if (port in ephemeral) add(port)
              }
            }
          } catch (_: IOException) {
            // Android may restrict these tables independently of the published ADB port.
          } catch (_: SecurityException) {
          }
        }
      } - excluded
    }
    val found = mutableListOf<Int>()
    // MAX_CANDIDATES and the per-socket timeouts bound the work without dropping a partial batch.
    for (batch in candidates.chunked(4)) {
      val results = coroutineScope {
        batch.map { port -> async { runInterruptible(Dispatchers.IO) { port.takeIf(::offersAdbTls) } } }.awaitAll()
      }
      found.addAll(results.filterNotNull())
    }
    return found
  }

  private fun publishedPort(): Int? {
    val process = try {
      ProcessBuilder("/system/bin/getprop", "service.adb.tls.port").start()
    } catch (_: IOException) {
      return null
    } catch (_: SecurityException) {
      return null
    }
    return try {
      if (!process.waitFor(200, TimeUnit.MILLISECONDS)) null else
        process.inputStream.bufferedReader().use { it.readLine()?.trim()?.toIntOrNull() }?.takeIf { it in ephemeral }
    } catch (_: IOException) {
      null
    } finally {
      process.destroyForcibly()
    }
  }

  // Negotiate only the ADB transport header. A listening socket alone does not identify wireless ADB.
  private fun offersAdbTls(port: Int): Boolean = try {
    SocketChannel.open().use { channel ->
      val socket = channel.socket()
      socket.soTimeout = TIMEOUT_MS
      socket.connect(InetSocketAddress("127.0.0.1", port), TIMEOUT_MS)
      val banner = "host::\u0000".toByteArray(Charsets.US_ASCII)
      val cnxn = 0x4e584e43
      val greeting = ByteBuffer.allocate(24 + banner.size).order(ByteOrder.LITTLE_ENDIAN)
        .putInt(cnxn).putInt(0x01000001).putInt(4096).putInt(banner.size)
        .putInt(banner.sumOf { it.toInt() }).putInt(cnxn.inv()).put(banner)
      socket.getOutputStream().write(greeting.array())
      val header = ByteArray(24)
      DataInputStream(socket.getInputStream()).readFully(header)
      val reply = ByteBuffer.wrap(header).order(ByteOrder.LITTLE_ENDIAN)
      val stls = 0x534c5453
      reply.getInt(0) == stls && reply.getInt(4) == 0x01000000 &&
        reply.getInt(12) == 0 && reply.getInt(20) == stls.inv()
    }
  } catch (_: IOException) {
    false
  } catch (_: SecurityException) {
    false
  }
}
