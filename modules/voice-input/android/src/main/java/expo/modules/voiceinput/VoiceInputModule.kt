package expo.modules.voiceinput

import android.Manifest
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import kotlinx.coroutines.plus
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.UUID
import kotlin.math.sqrt

private const val SAMPLE_RATE = 16000
private const val MAX_SAMPLES = SAMPLE_RATE * 30

class PlaybackRequest : Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var subtitle: String = ""
  @Field var channelName: String = ""
  @Field var playLabel: String = ""
  @Field var pauseLabel: String = ""
  @Field var stopLabel: String = ""
  @Field var deepLinkUrl: String? = null
}

internal class DuplexAudioOptions : Record {
  @Field var id: String = ""
  @Field var mode: String = "playback"
  @Field var playbackSampleRate: Int? = null
  @Field var route: String? = null
}

class VoiceInputModule : Module() {
  private var playbackId: String? = null
  private val lock = Any()
  private var transcription: SystemAudioTranscription? = null
  @Volatile private var capture: VoiceCapture? = null
  @Volatile private var duplexAudio: DuplexAudioEngine? = null
  @Volatile private var backgrounded = false

  override fun definition() = ModuleDefinition {
    Name("VoiceInput")
    Events("finished", "level", "playbackCommand", "duplexPcm", "duplexEvent")

    AsyncFunction("beginPlayback") { request: PlaybackRequest, promise: Promise ->
      require(request.id.isNotEmpty()) { "Playback id is required" }
      SpeechPlaybackService.begin(
        context = requireNotNull(appContext.reactContext),
        id = request.id,
        title = request.title,
        subtitle = request.subtitle,
        channelName = request.channelName,
        playLabel = request.playLabel,
        pauseLabel = request.pauseLabel,
        stopLabel = request.stopLabel,
        deepLinkUrl = request.deepLinkUrl,
        ready = promise,
        onCommand = { action ->
          sendEvent("playbackCommand", mapOf("id" to request.id, "action" to action))
        },
      )
      playbackId = request.id
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("requestPlaybackFocus") { id: String ->
      SpeechPlaybackService.requestFocus(id)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("updatePlaybackState") { id: String, state: String ->
      SpeechPlaybackService.updateState(id, state)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("endPlayback") { id: String, promise: Promise ->
      SpeechPlaybackService.end(id, promise)
      if (playbackId == id) playbackId = null
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startDuplexAudio") { options: DuplexAudioOptions ->
      synchronized(lock) {
        check(capture == null && duplexAudio == null) { "Voice input is busy" }
        val next = DuplexAudioEngine(
          options.id, options.mode, options.playbackSampleRate ?: 24000, requireNotNull(appContext.reactContext),
        ) { event, body -> sendEvent(event, body) }
        try {
          next.start(options.route)
        } catch (error: Exception) {
          runCatching { next.stop() }.onFailure { error.addSuppressed(it) }
          throw error
        }
        duplexAudio = next
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("writePlaybackPcm") { id: String, generation: Int, pcmBase64: String ->
      duplexAudio?.takeIf { it.id == id }?.writePlayback(generation, pcmBase64)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("flushPlayback") { id: String ->
      val audio = checkNotNull(duplexAudio?.takeIf { it.id == id }) { "Duplex audio session is inactive" }
      audio.flushPlayback()
    }.runOnQueue(Queues.MAIN)

    Function("getPlaybackProgress") { id: String, generation: Int ->
      duplexAudio?.takeIf { it.id == id }?.playbackProgress(generation)
        ?: mapOf("playedFrames" to 0.0, "pendingFrames" to 0.0)
    }

    AsyncFunction("setPlaybackGain") { id: String, gain: Double ->
      duplexAudio?.takeIf { it.id == id }?.setGain(gain.toFloat())
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setAudioRoute") { id: String, route: String ->
      duplexAudio?.takeIf { it.id == id }?.setRoute(route)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setCaptureMuted") { id: String, muted: Boolean ->
      duplexAudio?.takeIf { it.id == id }?.setMuted(muted)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopDuplexAudio") { id: String ->
      stopDuplexAudio(id)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("modelDirectory") {
      val context = requireNotNull(appContext.reactContext)
      val directory = File(context.noBackupFilesDir, "VoiceModels")
      check(directory.isDirectory || directory.mkdirs()) { "Model storage unavailable" }
      Uri.fromFile(directory).toString() + "/"
    }

    AsyncFunction("decodeAudioChunk") { uri: String, start: Double, duration: Double ->
      AudioFileDecoder.decode(requireNotNull(appContext.reactContext).cacheDir, uri, start, duration)
    }

    AsyncFunction("systemTranscriptionStatus") { language: String, promise: Promise ->
      val context = requireNotNull(appContext.reactContext)
      if (Build.VERSION.SDK_INT < 33 || !SystemAudioTranscription.available(context)) {
        promise.resolve("unsupported")
      } else {
        SystemAudioTranscription.status(context, language) { promise.resolve(it) }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("transcribeAudioChunk") { id: String, uri: String, language: String, promise: Promise ->
      val context = requireNotNull(appContext.reactContext)
      if (Build.VERSION.SDK_INT < 33 || !SystemAudioTranscription.available(context)) {
        promise.resolve(mapOf("error" to "unsupported"))
      } else if (transcription != null) {
        promise.resolve(mapOf("error" to "busy"))
      } else {
        val next = SystemAudioTranscription(id, context) { result ->
          transcription = null
          promise.resolve(result)
        }
        transcription = next
        next.start(uri, language)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("cancelTranscription") { id: String ->
      if (transcription?.id == id) transcription?.cancel()
    }.runOnQueue(Queues.MAIN)

    // The three JS commands are ordered even when a stop must wait for a WAV header.
    val captureQueue = appContext.backgroundCoroutineScope + Dispatchers.IO.limitedParallelism(1)
    AsyncFunction("start") { id: String ->
      val context = requireNotNull(appContext.reactContext)
      val directory = File(context.cacheDir, "VoiceInput")
      val next = VoiceCapture(id, File(directory, "${UUID.randomUUID()}.wav")) { event, body ->
        if (event == "finished") synchronized(lock) {
          if (capture?.id == id) capture = null
        }
        sendEvent(event, body)
      }
      synchronized(lock) {
        check(capture == null && duplexAudio == null) { "Voice capture is busy" }
        capture = next
      }
      try {
        check(!backgrounded) { "Voice capture was interrupted" }
        check(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
          "Microphone permission required"
        }
        check(directory.isDirectory || directory.mkdirs()) { "Recording storage unavailable" }
        directory.listFiles()?.forEach { it.delete() }
        next.start()
      } catch (error: Exception) {
        capture = null
        next.cancel()
        throw error
      }
    }.runOnQueue(captureQueue)

    AsyncFunction("stop") { id: String ->
      capture?.takeIf { it.id == id }?.stop()
    }.runOnQueue(captureQueue)
    AsyncFunction("cancel") { id: String ->
      capture?.takeIf { it.id == id }?.cancel()
    }.runOnQueue(captureQueue)
    OnActivityEntersForeground { backgrounded = false }
    OnActivityEntersBackground {
      backgrounded = true
      capture?.interrupt()
    }
    OnDestroy {
      backgrounded = true
      capture?.interrupt(cancel = true)
      Handler(Looper.getMainLooper()).post {
        runCatching { stopDuplexAudio() }.onFailure { Log.w("VoiceInput", "Duplex audio cleanup failed", it) }
        playbackId?.let { SpeechPlaybackService.end(it) }
        transcription?.cancel()
      }
    }
  }

  private fun stopDuplexAudio(id: String? = null) = synchronized(lock) {
    val audio = duplexAudio ?: return@synchronized
    if (id != null && audio.id != id) return@synchronized
    try {
      audio.stop()
    } finally {
      duplexAudio = null
    }
  }
}

/** Streams PCM to disk on one worker. Stop joins that writer before the WAV can be consumed. */
private class VoiceCapture(
  val id: String,
  private val file: File,
  private val emit: (String, Map<String, Any>) -> Unit
) {
  @Volatile private var running = true
  @Volatile private var cancelled = false
  @Volatile private var interrupted = false
  @Volatile private var recorder: AudioRecord? = null
  private var worker: Thread? = null

  fun start() {
    check(running) { "Voice capture was interrupted" }
    val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    check(minimum > 0) { "PCM recording is unavailable" }
    val audio = AudioRecord(
      MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, 6400)
    )
    recorder = audio
    check(audio.state == AudioRecord.STATE_INITIALIZED) { "PCM recorder initialization failed" }
    check(running) { "Voice capture was interrupted" }
    audio.startRecording()
    check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Microphone did not start" }
    worker = Thread({ record(audio) }, "CherryVoiceInput").also { it.start() }
  }

  private fun record(audio: AudioRecord) {
    var failure: String? = null
    var samplesWritten = 0
    try {
      RandomAccessFile(file, "rw").use { output ->
        output.setLength(0)
        output.write(ByteArray(44))
        val samples = ShortArray(1600)
        val bytes = ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        var lastLevel = 0L
        while (running && samplesWritten < MAX_SAMPLES) {
          val count = audio.read(samples, 0, minOf(samples.size, MAX_SAMPLES - samplesWritten))
          if (!running) break
          check(count > 0) { "Microphone read failed" }
          bytes.clear()
          var power = 0.0
          for (index in 0 until count) {
            bytes.putShort(samples[index])
            val value = samples[index].toDouble() / 32768.0
            power += value * value
          }
          output.write(bytes.array(), 0, count * 2)
          samplesWritten += count
          if (SystemClock.elapsedRealtime() - lastLevel >= 100) {
            lastLevel = SystemClock.elapsedRealtime()
            emit("level", mapOf("id" to id, "value" to sqrt(power / count)))
          }
        }
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray()).putInt(36 + samplesWritten * 2)
        header.put("WAVEfmt ".toByteArray()).putInt(16).putShort(1).putShort(1)
        header.putInt(SAMPLE_RATE).putInt(SAMPLE_RATE * 2).putShort(2).putShort(16)
        header.put("data".toByteArray()).putInt(samplesWritten * 2)
        output.seek(0)
        output.write(header.array())
      }
    } catch (_: Exception) {
      failure = "recording-failed"
    } finally {
      running = false
      stopRecorder(release = true)
      if (cancelled || interrupted || failure != null || samplesWritten == 0) {
        file.delete()
        emit("finished", mapOf("id" to id, "error" to (if (cancelled) "cancelled" else if (interrupted) "interrupted" else failure ?: "no-speech")))
      } else {
        emit("finished", mapOf("id" to id, "uri" to Uri.fromFile(file).toString()))
      }
    }
  }

  fun stop() {
    running = false
    stopRecorder()
    worker?.join()
  }

  // Activity callbacks must not wait for AudioRecord, the file writer, or its finished event.
  // Module destruction also cancels the Expo scope, so the unblock must survive that scope.
  fun interrupt(cancel: Boolean = false) {
    if (cancel) cancelled = true else interrupted = true
    running = false
    Dispatchers.IO.asExecutor().execute { stopRecorder() }
  }

  @Synchronized
  private fun stopRecorder(release: Boolean = false) {
    val audio = recorder ?: return
    runCatching { audio.stop() }
    if (release) {
      audio.release()
      recorder = null
    }
  }

  fun cancel() {
    cancelled = true
    stop()
    if (worker == null) stopRecorder(release = true)
    file.delete()
  }
}
