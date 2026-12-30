package expo.modules.voiceinput

import androidx.annotation.Keep

@Keep
private object SpeechNative {
  init { System.loadLibrary("cherryspeech") }

  @JvmStatic external fun openChibi(voice: ByteArray, yomi: ByteArray, words: ByteArray?): Long
  @JvmStatic external fun openKitten(model: ByteArray): Long
  @JvmStatic external fun synthesizeChibi(handle: Long, text: ByteArray, voice: ByteArray): ByteArray?
  @JvmStatic external fun synthesizeKitten(handle: Long, tokens: ByteArray, style: ByteArray): ByteArray?
  @JvmStatic external fun close(handle: Long)
}

/** Keep native pointers private. A teardown must never release a handle used by queued work. */
internal class OfflineSpeech {
  private var handle = 0L
  private var disposed = false

  @Synchronized fun openChibi(voice: String, yomi: String, words: String?) {
    check(!disposed && handle == 0L)
    handle = SpeechNative.openChibi(voice.toByteArray(), yomi.toByteArray(), words?.toByteArray())
    check(handle != 0L) { "Cannot open Chibi speech model" }
  }

  @Synchronized fun openKitten(model: String) {
    check(!disposed && handle == 0L)
    handle = SpeechNative.openKitten(model.toByteArray())
    check(handle != 0L) { "Cannot open Kitten speech model" }
  }

  @Synchronized fun synthesizeChibi(text: String, voice: String): ByteArray {
    check(handle != 0L)
    return checkNotNull(SpeechNative.synthesizeChibi(handle, text.toByteArray(), voice.toByteArray()))
  }

  @Synchronized fun synthesizeKitten(tokens: ByteArray, style: ByteArray): ByteArray {
    check(handle != 0L)
    return checkNotNull(SpeechNative.synthesizeKitten(handle, tokens, style))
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
