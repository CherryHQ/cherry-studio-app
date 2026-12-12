package expo.modules.phonecontrol

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runInterruptible
import java.io.DataInputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.SocketChannel
import java.util.concurrent.TimeUnit

internal object LocalAdbPortProbe {
  private const val TIMEOUT_MS = 300

  // Wireless debugging is available only on releases where app access to /proc/net is restricted.
  suspend fun findConnectPort(excluded: Set<Int>): Int? = runInterruptible(Dispatchers.IO) {
    publishedPort()?.takeIf { it !in excluded && offersAdbTls(it) }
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
        process.inputStream.bufferedReader().use { it.readLine()?.trim()?.toIntOrNull() }?.takeIf { it in 1..65535 }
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
