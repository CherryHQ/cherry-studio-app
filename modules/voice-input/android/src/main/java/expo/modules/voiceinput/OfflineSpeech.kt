package expo.modules.voiceinput

import androidx.annotation.Keep
import expo.modules.kotlin.exception.CodedException

// JNI constructs this exception with a fixed code. Never forward engine messages or input.
@Keep
private class SpeechException(code: String) : CodedException(code, "Offline speech failed", null)

@Keep
private object SpeechNative {
  init { System.loadLibrary("cherryspeech") }

  @JvmStatic external fun openChibi(voice: ByteArray, yomi: ByteArray, words: ByteArray?): Long
  @JvmStatic external fun openKitten(model: ByteArray): Long
  @JvmStatic external fun synthesizeChibi(handle: Long, text: ByteArray, voice: ByteArray): ByteArray
  @JvmStatic external fun synthesizeKitten(handle: Long, tokens: ByteArray, style: ByteArray): ByteArray
  @JvmStatic external fun close(handle: Long)
}

/** Keep native pointers private. A teardown must never release a handle used by queued work. */
internal class OfflineSpeech {
  private var handle = 0L
  private var disposed = false

  @Synchronized private fun open(create: () -> Long) {
    check(!disposed && handle == 0L)
    handle = try {
      create()
    } catch (_: LinkageError) {
      throw SpeechException("ERR_SPEECH_RUNTIME")
    }
    check(handle != 0L)
  }

  fun openChibi(voice: String, yomi: String, words: String?) = open {
    SpeechNative.openChibi(voice.toByteArray(), yomi.toByteArray(), words?.toByteArray())
  }

  fun openKitten(model: String) = open { SpeechNative.openKitten(model.toByteArray()) }

  @Synchronized fun synthesizeChibi(text: String, voice: String): ByteArray {
    check(handle != 0L)
    return SpeechNative.synthesizeChibi(handle, text.toByteArray(), voice.toByteArray())
  }

  @Synchronized fun synthesizeKitten(tokens: ByteArray, style: ByteArray): ByteArray {
    check(handle != 0L)
    return SpeechNative.synthesizeKitten(handle, tokens, style)
  }

  @Synchronized fun close() {
    if (handle != 0L) SpeechNative.close(handle)
    handle = 0L
  }

  @Synchronized fun dispose() {
    disposed = true
    close()
  }
}
