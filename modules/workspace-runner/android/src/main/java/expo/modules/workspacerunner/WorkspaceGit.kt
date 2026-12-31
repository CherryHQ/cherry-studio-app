package expo.modules.workspacerunner

import java.io.Closeable
import java.io.IOException
import java.io.InterruptedIOException
import java.nio.ByteBuffer
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.Response
import okio.Buffer
import okio.BufferedSink
import okio.Pipe
import org.json.JSONObject

// The app supplies the complete request head. The engine exchanges only binary body blocks
// through handle -1. The stream is closed before another request can use that handle.
internal class WorkspaceGit(url: String, headers: Map<String, String>, length: Long) : Closeable {
  private val upload = Pipe(65536)
  private val response = CompletableFuture<Response>()
  private var failure: Int? = null
  private var finished = false
  private val call: Call

  init {
    val request = Request.Builder().url(url)
    headers.forEach { (name, value) -> request.header(name, value) }
    headers["Content-Type"]?.let { type ->
      request.post(object : RequestBody() {
        override fun contentType() = type.toMediaType()
        override fun contentLength() = length
        override fun isOneShot() = true
        override fun writeTo(sink: BufferedSink) {
          upload.source.use { sink.writeAll(it) }
        }
      })
    }
    val target = request.build()
    require(target.url.isHttps && target.url.host == "github.com" && target.url.port == 443)
    upload.sink.timeout().timeout(120, TimeUnit.SECONDS)
    upload.source.timeout().timeout(120, TimeUnit.SECONDS)
    call = client.newCall(target)
  }

  fun start() {
    call.enqueue(object : Callback {
      override fun onFailure(call: Call, e: IOException) {
        response.completeExceptionally(e)
        upload.cancel()
      }
      override fun onResponse(call: Call, response: Response) {
        if (!this@WorkspaceGit.response.complete(response)) response.close()
      }
    })
  }

  fun send(bytes: ByteBuffer): Boolean {
    try {
      val block = Buffer()
      block.write(bytes)
      upload.sink.write(block, block.size)
      return true
    } catch (e: IOException) {
      failure = reason(e)
      return false
    }
  }

  // No body is exposed until Cherry checks the upstream status, media type and grant.
  fun head(): String {
    var type = ""
    val status = try {
      if (!finished) {
        finished = true
        upload.sink.close()
      }
      val result = response.get()
      type = result.header("Content-Type").orEmpty()
      if (result.isSuccessful) failure ?: result.code else result.code
    } catch (e: ExecutionException) {
      reason(e.cause)
    } catch (e: IOException) {
      reason(e)
    }
    return JSONObject().put("status", status).put("type", type).toString()
  }

  // A clean EOF and a transport failure must never be interchangeable.
  fun receive(target: ByteBuffer): Int = try {
    response.get().body!!.source().read(target)
  } catch (e: IOException) {
    failure = reason(e)
    0
  }

  override fun close() {
    call.cancel()
    upload.cancel()
    if (!response.completeExceptionally(IOException("Closed"))) {
      if (!response.isCompletedExceptionally) response.getNow(null)?.close()
    }
  }

  companion object {
    private fun reason(e: Throwable?) = if (e is InterruptedIOException) -1 else 0

    private val client = OkHttpClient.Builder()
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      .connectTimeout(30, TimeUnit.SECONDS)
      .readTimeout(120, TimeUnit.SECONDS)
      .writeTimeout(120, TimeUnit.SECONDS)
      .build()
  }
}
