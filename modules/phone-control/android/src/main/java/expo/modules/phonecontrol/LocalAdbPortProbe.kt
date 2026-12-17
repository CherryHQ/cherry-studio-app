package expo.modules.phonecontrol

import android.annotation.SuppressLint
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.SystemClock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.Socket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.SelectionKey
import java.nio.channels.Selector
import java.nio.channels.SocketChannel
import java.util.TreeSet
import java.util.concurrent.TimeUnit

internal data class AdbEndpoint(val host: String, val port: Int)

internal object LocalAdbPortProbe {
  private const val LOOPBACK = "127.0.0.1"
  private const val TIMEOUT_MS = 300
  private const val PORT_BATCH_SIZE = 1_024
  private const val SCAN_CONCURRENCY = 200
  private const val CONNECT_TIMEOUT_MS = 150L
  private const val SELECT_TIMEOUT_MS = 20L
  private const val PORT_RANGE_FILE = "/proc/sys/net/ipv4/ip_local_port_range"
  private val FALLBACK_RANGE = 30_000..65_535

  suspend fun findConnectEndpoint(context: Context, excluded: Set<AdbEndpoint>): AdbEndpoint? = runInterruptible(Dispatchers.IO) {
    val port = publishedPort() ?: return@runInterruptible null
    for (host in localHosts(context)) {
      val endpoint = AdbEndpoint(host, port)
      if (endpoint in excluded) continue
      val address = ownAddress(host) ?: continue
      if (offersAdbTls(address, port)) return@runInterruptible endpoint
    }
    null
  }

  suspend fun scanLocalConnectEndpoints(
    context: Context,
    excluded: Set<AdbEndpoint>,
    budgetMs: Long = 8_000L,
  ): List<AdbEndpoint> = withContext(Dispatchers.IO) {
    val ctx = currentCoroutineContext()
    val deadline = SystemClock.elapsedRealtime() + budgetMs
    val ports = readEphemeralRange()
    val found = linkedSetOf<AdbEndpoint>()
    for (host in localHosts(context)) {
      val address = ownAddress(host) ?: continue
      val excludedPorts = excluded.asSequence().filter { it.host == host }.map { it.port }.toSet()
      var first = ports.first
      while (first <= ports.last && ctx.isActive) {
        val left = deadline - SystemClock.elapsedRealtime()
        if (left <= 0L) return@withContext found.toList()
        val last = (first.toLong() + PORT_BATCH_SIZE - 1).coerceAtMost(ports.last.toLong()).toInt()
        val openPorts = sweep(address, first..last, excludedPorts, SystemClock.elapsedRealtime() + left) { ctx.isActive }
        for (port in openPorts) {
          if (SystemClock.elapsedRealtime() >= deadline || !ctx.isActive) return@withContext found.toList()
          if (offersAdbTls(address, port)) found += AdbEndpoint(host, port)
        }
        if (found.isNotEmpty()) return@withContext found.toList()
        if (last == ports.last) break
        first = last + 1
      }
    }
    found.toList()
  }

  @SuppressLint("PrivateApi")
  private fun publishedPort(): Int? {
    val reflected = runCatching {
      Class.forName("android.os.SystemProperties")
        .getMethod("get", String::class.java)
        .invoke(null, "service.adb.tls.port") as? String
    }.getOrNull()?.trim()?.toIntOrNull()?.takeIf { it in 1..65535 }
    if (reflected != null) return reflected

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

  private fun readEphemeralRange(): IntRange {
    val text = runCatching { File(PORT_RANGE_FILE).readText() }.getOrNull() ?: return FALLBACK_RANGE
    val nums = text.trim().split(Regex("\\s+")).mapNotNull { it.toIntOrNull() }
    if (nums.size != 2) return FALLBACK_RANGE
    val (lo, hi) = nums
    return if (lo in 1024..65535 && hi in lo..65535) lo..hi else FALLBACK_RANGE
  }

  @Suppress("DEPRECATION")
  fun localHosts(context: Context): List<String> {
    val wifiHosts = runCatching {
      val cm = context.getSystemService(ConnectivityManager::class.java) ?: return@runCatching emptyList()
      cm.allNetworks
        .filter { cm.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true }
        .flatMap { cm.getLinkProperties(it)?.linkAddresses.orEmpty() }
        .mapNotNull { (it.address as? Inet4Address)?.hostAddress }
    }.getOrDefault(emptyList())
    return (listOf(LOOPBACK) + wifiHosts).distinct()
  }

  private fun ownAddress(host: String): InetAddress? {
    val parsed = runCatching { InetAddress.getByName(host) }.getOrNull() ?: return null
    if (parsed.isLoopbackAddress) return parsed
    val isLocal = runCatching {
      NetworkInterface.getNetworkInterfaces()?.toList().orEmpty()
        .any { nic -> nic.inetAddresses.toList().any { it == parsed } }
    }.getOrDefault(false)
    return parsed.takeIf { isLocal }
  }

  private fun sweep(
    address: InetAddress,
    ports: IntRange,
    skip: Set<Int>,
    deadline: Long,
    active: () -> Boolean,
  ): List<Int> {
    val open = TreeSet<Int>()
    val next = ports.iterator()
    Selector.open().use { selector ->
      val startedAt = HashMap<SelectionKey, Long>()
      try {
        while ((next.hasNext() || startedAt.isNotEmpty()) && SystemClock.elapsedRealtime() < deadline && active()) {
          while (next.hasNext() && startedAt.size < SCAN_CONCURRENCY) {
            val port = next.nextInt()
            if (port in skip) continue
            val ch = SocketChannel.open()
            try {
              ch.configureBlocking(false)
              if (ch.connect(InetSocketAddress(address, port))) {
                if (!selfConnected(ch.socket(), port)) open += port
                ch.close()
              } else {
                startedAt[ch.register(selector, SelectionKey.OP_CONNECT, port)] = SystemClock.elapsedRealtime()
              }
            } catch (_: IOException) {
              runCatching { ch.close() }
            } catch (_: SecurityException) {
              runCatching { ch.close() }
            }
          }
          selector.select(SELECT_TIMEOUT_MS)
          val selected = selector.selectedKeys().iterator()
          while (selected.hasNext()) {
            val key = selected.next()
            selected.remove()
            val ch = key.channel() as SocketChannel
            val port = key.attachment() as Int
            val ok = runCatching { ch.finishConnect() }.getOrDefault(false)
            if (ok && !selfConnected(ch.socket(), port)) open += port
            startedAt.remove(key)
            key.cancel()
            runCatching { ch.close() }
          }
          val now = SystemClock.elapsedRealtime()
          val expired = startedAt.filterValues { now - it > CONNECT_TIMEOUT_MS }.keys.toList()
          for (key in expired) {
            startedAt.remove(key)
            key.cancel()
            runCatching { key.channel().close() }
          }
        }
      } finally {
        for (key in startedAt.keys) {
          key.cancel()
          runCatching { key.channel().close() }
        }
      }
    }
    return open.toList()
  }

  private fun selfConnected(socket: Socket, port: Int): Boolean =
    socket.localPort == port && socket.localAddress == socket.inetAddress

  private fun offersAdbTls(address: InetAddress, port: Int): Boolean = try {
    SocketChannel.open().use { channel ->
      val socket = channel.socket()
      socket.soTimeout = TIMEOUT_MS
      socket.connect(InetSocketAddress(address, port), TIMEOUT_MS)
      if (selfConnected(socket, port)) return false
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
