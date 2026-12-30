import Foundation

/** One private handle per reading. Teardown is ordered after any queued synthesis. */
final class OfflineSpeech: @unchecked Sendable {
  let queue = DispatchQueue(label: "com.cherryai.voice.speech", qos: .userInitiated)
  private var handle: OpaquePointer?
  private var disposed = false

  func openChibi(voice: String, yomi: String, words: String?) throws {
    guard !disposed, handle == nil else { throw SpeechError.unavailable }
    if let words {
      handle = cherry_open_chibi(voice, yomi, words)
    } else {
      handle = cherry_open_chibi(voice, yomi, nil)
    }
    guard handle != nil else { throw SpeechError.unavailable }
  }

  func openKitten(model: String) throws {
    guard !disposed, handle == nil else { throw SpeechError.unavailable }
    handle = cherry_open_kitten(model)
    guard handle != nil else { throw SpeechError.unavailable }
  }

  func synthesizeChibi(text: String, voice: String) throws -> Data {
    guard let handle else { throw SpeechError.unavailable }
    var size = 0
    guard let audio = cherry_chibi_wav(handle, text, voice, &size), size > 0 else {
      throw SpeechError.synthesis
    }
    return Data(bytes: audio, count: size)
  }

  func synthesizeKitten(tokens: Data, style: Data) throws -> Data {
    guard let handle else { throw SpeechError.unavailable }
    var size = 0
    let audio = tokens.withUnsafeBytes { (ids: UnsafeRawBufferPointer) in
      style.withUnsafeBytes { (row: UnsafeRawBufferPointer) in
        cherry_kitten_pcm(handle, ids.bindMemory(to: UInt8.self).baseAddress, ids.count,
                          row.bindMemory(to: UInt8.self).baseAddress, row.count, &size)
      }
    }
    guard let audio, size > 0 else { throw SpeechError.synthesis }
    return Data(bytes: audio, count: size)
  }

  func close() {
    if let handle { cherry_close_speech(handle) }
    handle = nil
  }

  func dispose() {
    queue.async {
      self.disposed = true
      self.close()
    }
  }

  private enum SpeechError: Error { case unavailable, synthesis }
}
