import ExpoModulesCore
import Foundation

/** One private handle per reading. Teardown is ordered after any queued synthesis. */
final class OfflineSpeech: @unchecked Sendable {
  let queue = DispatchQueue(label: "com.cherryai.voice.speech", qos: .userInitiated)
  private var handle: OpaquePointer?
  private var disposed = false

  private func failure(_ code: UnsafePointer<CChar>? = nil) -> Exception {
    let reason = code.map { String(cString: $0) } ?? "ERR_SPEECH_STATE"
    return Exception(name: "OfflineSpeech", description: "Offline speech failed", code: reason)
  }

  private func open(_ create: () -> CherrySpeechOpen) throws {
    guard !disposed, handle == nil else { throw failure() }
    let result = create()
    guard let opened = result.handle else { throw failure(result.error) }
    handle = opened
  }

  func openChibi(voice: String, yomi: String, words: String?) throws {
    try open {
      if let words { return cherry_open_chibi(voice, yomi, words) }
      return cherry_open_chibi(voice, yomi, nil)
    }
  }

  func openKitten(model: String) throws {
    try open { cherry_open_kitten(model) }
  }

  private func copyAudio(_ audio: CherrySpeechAudio) throws -> Data {
    guard let bytes = audio.bytes, audio.size > 0 else { throw failure(audio.error) }
    return Data(bytes: bytes, count: audio.size)
  }

  func synthesizeChibi(text: String, voice: String) throws -> Data {
    guard let handle else { throw failure() }
    return try copyAudio(cherry_chibi_wav(handle, text, voice))
  }

  func synthesizeKitten(tokens: Data, style: Data) throws -> Data {
    guard let handle else { throw failure() }
    let audio = tokens.withUnsafeBytes { (ids: UnsafeRawBufferPointer) in
      style.withUnsafeBytes { (row: UnsafeRawBufferPointer) in
        cherry_kitten_pcm(handle, ids.bindMemory(to: UInt8.self).baseAddress, ids.count,
                          row.bindMemory(to: UInt8.self).baseAddress, row.count)
      }
    }
    return try copyAudio(audio)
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
}
