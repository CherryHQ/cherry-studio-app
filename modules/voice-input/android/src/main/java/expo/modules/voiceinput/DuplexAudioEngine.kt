package expo.modules.voiceinput

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioRouting
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.util.Log
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.LinkedBlockingQueue
import kotlin.math.sqrt

private const val CAPTURE_SAMPLE_RATE = 16000
private const val CAPTURE_FRAME_SAMPLES = 640
private const val BYTES_PER_SAMPLE = 2
private const val PLAYBACK_HEAD_MASK = 0xffff_ffffL
private const val TAG = "DuplexAudioEngine"

/** The module owns start/stop and routing. Only the writer thread feeds the playback device. */
internal class DuplexAudioEngine(
  val id: String,
  mode: String,
  private val playbackSampleRate: Int,
  private val context: Context,
  private val emit: (String, Map<String, Any>) -> Unit,
) {
  private data class PlaybackChunk(val generation: Int, val bytes: ByteArray)

  private val duplex = mode == "duplex"
  private val audioManager = requireNotNull(context.getSystemService(AudioManager::class.java))
  private val handler = Handler(Looper.getMainLooper())
  private val playbackLock = Any()
  private val queue = LinkedBlockingQueue<PlaybackChunk>(256)
  private val routeListener = AudioRouting.OnRoutingChangedListener { routing ->
    if (running) {
      val route = when (routing.routedDevice?.type) {
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "earpiece"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
        AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_BLE_SPEAKER -> "bluetooth"
        else -> null
      }
      val event = mutableMapOf("id" to id, "type" to "route-changed")
      if (route != null) event["route"] = route
      emit("duplexEvent", event)
    }
  }

  @Volatile private var running = false
  @Volatile private var captureMuteVersion = 0
  @Volatile private var failure: Exception? = null
  private var ownsAudioMode = false
  private var usesLegacySco = false
  private var track: AudioTrack? = null
  private var recorder: AudioRecord? = null
  private var echoCanceler: AcousticEchoCanceler? = null
  private var noiseSuppressor: NoiseSuppressor? = null
  private var writer: Thread? = null
  private var reader: Thread? = null
  private var playbackGeneration = 0
  private var acceptedFrames = 0L
  private var writtenFrames = 0L
  private var playedFrames = 0L
  private var lastPlaybackHead = 0L

  init {
    require(id.isNotEmpty() && (mode == "duplex" || mode == "playback") && playbackSampleRate in 8000..48000) {
      "Invalid duplex audio options"
    }
  }

  fun start(route: String?) {
    if (duplex) {
      check(context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
        "Microphone permission required"
      }
      audioManager.mode = AudioManager.MODE_IN_COMMUNICATION
      ownsAudioMode = true
      route?.let(::setRoute)
    }

    val minimum = AudioTrack.getMinBufferSize(playbackSampleRate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
    check(minimum > 0) { "PCM playback is unavailable" }
    val output = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder()
        .setUsage(if (duplex) AudioAttributes.USAGE_VOICE_COMMUNICATION else AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build())
      .setAudioFormat(AudioFormat.Builder()
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
        .setSampleRate(playbackSampleRate)
        .build())
      .setTransferMode(AudioTrack.MODE_STREAM)
      .setBufferSizeInBytes(maxOf(minimum, playbackSampleRate * BYTES_PER_SAMPLE / 25))
      .apply {
        if (Build.VERSION.SDK_INT >= 26) setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
      }
      .build()
    track = output
    check(output.state == AudioTrack.STATE_INITIALIZED) { "PCM player initialization failed" }
    val input = if (duplex) startCapture() else null
    output.addOnRoutingChangedListener(routeListener, handler)
    output.play()
    running = true
    writer = launchWorker("CherryDuplexPlayback") { play(output) }
    if (input != null) reader = launchWorker("CherryDuplexCapture") { capture(input) }
  }

  @SuppressLint("MissingPermission") // start() checks RECORD_AUDIO before calling this.
  private fun startCapture(): AudioRecord {
    val minimum = AudioRecord.getMinBufferSize(CAPTURE_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    check(minimum > 0) { "PCM recording is unavailable" }
    val audio = AudioRecord(
      MediaRecorder.AudioSource.VOICE_COMMUNICATION, CAPTURE_SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, CAPTURE_FRAME_SAMPLES * BYTES_PER_SAMPLE * 2),
    )
    recorder = audio
    check(audio.state == AudioRecord.STATE_INITIALIZED) { "PCM recorder initialization failed" }
    if (AcousticEchoCanceler.isAvailable()) {
      echoCanceler = enableEffect { AcousticEchoCanceler.create(audio.audioSessionId) }
    }
    if (NoiseSuppressor.isAvailable()) {
      noiseSuppressor = enableEffect { NoiseSuppressor.create(audio.audioSessionId) }
    }
    audio.startRecording()
    check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING) { "Microphone did not start" }
    return audio
  }

  private fun <T : AudioEffect> enableEffect(create: () -> T?): T? {
    val effect = runCatching(create).onFailure { Log.w(TAG, "Audio effect creation failed", it) }.getOrNull()
      ?: return null
    if (runCatching { effect.setEnabled(true) }.getOrNull() == AudioEffect.SUCCESS) return effect
    Log.w(TAG, "Voice communication effect could not be enabled")
    effect.release()
    return null
  }

  fun writePlayback(generation: Int, pcmBase64: String) = synchronized(playbackLock) {
    if (!running || playbackGeneration != generation) return@synchronized
    checkHealthy()
    val bytes = Base64.decode(pcmBase64, Base64.NO_WRAP)
    require(bytes.size % BYTES_PER_SAMPLE == 0) { "Expected little-endian PCM16 audio" }
    if (bytes.isEmpty()) return@synchronized
    val nextFrames = acceptedFrames + bytes.size / BYTES_PER_SAMPLE
    check(nextFrames - updatePlayedFrames(requireNotNull(track)) <= playbackSampleRate * 30L &&
      queue.offer(PlaybackChunk(generation, bytes))) { "Duplex playback queue is full" }
    acceptedFrames = nextFrames
  }

  private fun play(output: AudioTrack) {
    while (running) {
      val chunk = queue.take()
      var offset = 0
      while (offset < chunk.bytes.size) {
        // Keep generation validation and a nonblocking write atomic with pause/flush.
        val count = synchronized(playbackLock) {
          if (!running || failure != null || chunk.generation != playbackGeneration) return@synchronized -1
          val written = output.write(chunk.bytes, offset, chunk.bytes.size - offset, AudioTrack.WRITE_NON_BLOCKING)
          check(written >= 0) { "PCM playback failed ($written)" }
          writtenFrames += written / BYTES_PER_SAMPLE
          written
        }
        if (count < 0) break
        if (count == 0) Thread.sleep(4)
        offset += count
      }
    }
  }

  private fun capture(input: AudioRecord) {
    val samples = ShortArray(CAPTURE_FRAME_SAMPLES)
    val bytes = ByteBuffer.allocate(CAPTURE_FRAME_SAMPLES * BYTES_PER_SAMPLE).order(ByteOrder.LITTLE_ENDIAN)
    var filled = 0
    var version = 0
    while (running && failure == null) {
      if (filled == 0) version = captureMuteVersion
      val count = input.read(samples, filled, samples.size - filled, AudioRecord.READ_BLOCKING)
      if (!running) return
      check(count >= 0) { "PCM capture failed ($count)" }
      if (version != captureMuteVersion || version % 2 != 0) {
        filled = 0
        continue
      }
      filled += count
      if (filled < samples.size) continue
      filled = 0
      bytes.clear()
      var power = 0.0
      for (sample in samples) {
        bytes.putShort(sample)
        val normalized = sample / 32768.0
        power += normalized * normalized
      }
      val pcmBase64 = Base64.encodeToString(bytes.array(), Base64.NO_WRAP)
      if (running && version == captureMuteVersion) {
        emit("duplexPcm", mapOf("id" to id, "pcmBase64" to pcmBase64, "level" to sqrt(power / samples.size)))
      }
    }
  }

  fun playbackProgress(generation: Int): Map<String, Double> = synchronized(playbackLock) {
    if (!running || generation != playbackGeneration) {
      return@synchronized mapOf("playedFrames" to 0.0, "pendingFrames" to 0.0)
    }
    checkHealthy()
    val played = updatePlayedFrames(requireNotNull(track))
    mapOf("playedFrames" to played.toDouble(), "pendingFrames" to (acceptedFrames - played).toDouble())
  }

  private fun updatePlayedFrames(output: AudioTrack): Long {
    val head = output.playbackHeadPosition.toLong() and PLAYBACK_HEAD_MASK
    playedFrames = minOf(writtenFrames, playedFrames + ((head - lastPlaybackHead) and PLAYBACK_HEAD_MASK))
    lastPlaybackHead = head
    return playedFrames
  }

  fun flushPlayback(): Int = synchronized(playbackLock) {
    val output = requireNotNull(track)
    checkHealthy()
    playbackGeneration += 1
    queue.clear()
    output.pause()
    output.flush()
    lastPlaybackHead = output.playbackHeadPosition.toLong() and PLAYBACK_HEAD_MASK
    acceptedFrames = 0L
    writtenFrames = 0L
    playedFrames = 0L
    output.play()
    playbackGeneration
  }

  fun setGain(gain: Float) = synchronized(playbackLock) {
    track?.let {
      check(it.setVolume(gain.coerceIn(0f, 1f)) == AudioTrack.SUCCESS) { "Could not set playback gain" }
    }
  }

  fun setMuted(muted: Boolean) {
    if ((captureMuteVersion % 2 != 0) != muted) captureMuteVersion += 1
  }

  @Suppress("DEPRECATION")
  fun setRoute(route: String) {
    if (!duplex) return
    val types = when (route) {
      "speaker" -> setOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
      "earpiece" -> setOf(AudioDeviceInfo.TYPE_BUILTIN_EARPIECE)
      "bluetooth" -> setOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)
      else -> throw IllegalArgumentException("Invalid audio route")
    }
    if (Build.VERSION.SDK_INT >= 31) {
      val device = audioManager.availableCommunicationDevices.firstOrNull { it.type in types }
      check(device != null && audioManager.setCommunicationDevice(device)) { "Audio route $route is unavailable" }
    } else {
      audioManager.isSpeakerphoneOn = route == "speaker"
      if (route == "bluetooth" && !usesLegacySco) {
        audioManager.startBluetoothSco()
        usesLegacySco = true
        audioManager.isBluetoothScoOn = true
      } else if (route != "bluetooth") {
        stopLegacySco()
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun stopLegacySco() {
    if (!usesLegacySco) return
    usesLegacySco = false
    audioManager.isBluetoothScoOn = false
    audioManager.stopBluetoothSco()
  }

  private fun checkHealthy() {
    failure?.let { throw IllegalStateException("Duplex audio worker failed", it) }
  }

  private fun launchWorker(name: String, work: () -> Unit): Thread = Thread({
    try {
      work()
    } catch (error: Exception) {
      val report = synchronized(playbackLock) {
        if (!running || failure != null) false else {
          failure = error
          queue.clear()
          true
        }
      }
      if (report) {
        Log.e(TAG, "$name failed", error)
        handler.post {
          if (running) emit("duplexEvent", mapOf("id" to id, "type" to "interrupted"))
        }
      }
    }
  }, name).apply { start() }

  @Suppress("DEPRECATION")
  fun stop() {
    synchronized(playbackLock) {
      running = false
      queue.clear()
      track?.let {
        it.removeOnRoutingChangedListener(routeListener)
        runCatching { it.pause() }.onFailure { error -> Log.w(TAG, "PCM player cleanup failed", error) }
      }
    }
    writer?.interrupt()
    runCatching { recorder?.stop() }.onFailure { Log.w(TAG, "PCM recorder cleanup failed", it) }
    writer?.join()
    reader?.join()
    echoCanceler?.release()
    noiseSuppressor?.release()
    recorder?.release()
    recorder = null
    synchronized(playbackLock) {
      track?.release()
      track = null
    }
    if (ownsAudioMode) {
      ownsAudioMode = false
      try {
        if (Build.VERSION.SDK_INT >= 31) {
          audioManager.clearCommunicationDevice()
        } else {
          stopLegacySco()
          audioManager.isSpeakerphoneOn = false
        }
      } finally {
        audioManager.mode = AudioManager.MODE_NORMAL
      }
    }
  }
}
