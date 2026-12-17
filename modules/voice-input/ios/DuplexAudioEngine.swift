import AVFoundation
import os

enum DuplexAudioError: LocalizedError {
  case invalidOptions, busy, inactive, interrupted, microphonePermission, unavailable, invalidPcm, playbackQueueFull

  var errorDescription: String? {
    switch self {
    case .invalidOptions: return "Invalid duplex audio options"
    case .busy: return "Voice input is busy"
    case .inactive: return "Duplex audio session is inactive"
    case .interrupted: return "Duplex audio is interrupted"
    case .microphonePermission: return "Microphone permission required"
    case .unavailable: return "Native audio format is unavailable"
    case .invalidPcm: return "Expected little-endian PCM16 audio"
    case .playbackQueueFull: return "Duplex playback queue is full"
    }
  }
}

/** Graph and session changes run on the main queue. Playback progress is also read by JS. */
final class DuplexAudioEngine {
  private static let logger = Logger(subsystem: "VoiceInput", category: "DuplexAudio")

  private struct PlaybackProgress {
    var generation = 0
    var timeline = 0
    var scheduled = 0
    var played = 0
  }

  let id: String
  private let duplex: Bool
  private let playbackFormat: AVAudioFormat
  private let emit: (String, [String: Any]) -> Void
  private let session = AVAudioSession.sharedInstance()
  private let engine = AVAudioEngine()
  private let player = AVAudioPlayerNode()
  private let progress = OSAllocatedUnfairLock(initialState: PlaybackProgress())
  // An odd version means muted. A version change invalidates partial and queued capture frames.
  private let muteVersion = OSAllocatedUnfairLock(initialState: 0)
  private var tapFormat: AVAudioFormat?
  private var observers: [NSObjectProtocol] = []
  private var ownsSession = false
  private var running = false
  private var interrupted = false

  init(id: String, mode: String, playbackSampleRate: Int, emit: @escaping (String, [String: Any]) -> Void) throws {
    guard !id.isEmpty, mode == "playback" || mode == "duplex", (8000...48000).contains(playbackSampleRate),
      let format = AVAudioFormat(standardFormatWithSampleRate: Double(playbackSampleRate), channels: 1)
    else { throw DuplexAudioError.invalidOptions }
    self.id = id
    duplex = mode == "duplex"
    playbackFormat = format
    self.emit = emit
  }

  func start(route: String?) throws {
    if duplex {
      guard AVAudioApplication.shared.recordPermission == .granted else { throw DuplexAudioError.microphonePermission }
      try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
    } else {
      try session.setCategory(.playback, mode: .spokenAudio)
    }
    try session.setActive(true)
    ownsSession = true
    if let route { try setRoute(route) }
    if duplex {
      try engine.inputNode.setVoiceProcessingEnabled(true)
      engine.inputNode.isVoiceProcessingAGCEnabled = true
      try installCaptureTap()
    }
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: playbackFormat)
    try engine.start()
    player.play()
    running = true

    observe(AVAudioSession.interruptionNotification, object: session) { engine, notification in
      engine.handleInterruption(notification)
    }
    observe(AVAudioSession.routeChangeNotification, object: session) { engine, _ in
      engine.emitLifecycle("route-changed", route: engine.currentRoute())
    }
    observe(.AVAudioEngineConfigurationChange, object: engine) { engine, _ in
      guard !engine.interrupted, !engine.engine.isRunning else { return }
      engine.discardPlayback(resetGeneration: false)
      engine.resume()
    }
  }

  func writePlayback(generation: Int, pcmBase64: String) throws {
    guard progress.withLock({ $0.generation == generation }) else { return }
    guard !interrupted, engine.isRunning else { throw DuplexAudioError.interrupted }
    guard let pcm = Data(base64Encoded: pcmBase64), pcm.count.isMultiple(of: 2) else {
      throw DuplexAudioError.invalidPcm
    }
    let frameCount = pcm.count / 2
    let sampleRate = Int(playbackFormat.sampleRate)
    guard progress.withLock({ $0.scheduled - $0.played + frameCount <= sampleRate * 30 }) else {
      throw DuplexAudioError.playbackQueueFull
    }
    // Completion accounting stays within one block of audible playback, even for large writes.
    let blockSize = sampleRate / 25
    try pcm.withUnsafeBytes { bytes in
      for offset in stride(from: 0, to: frameCount, by: blockSize) {
        let count = min(blockSize, frameCount - offset)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: playbackFormat, frameCapacity: AVAudioFrameCount(count)),
          let output = buffer.floatChannelData?[0] else { throw DuplexAudioError.unavailable }
        buffer.frameLength = AVAudioFrameCount(count)
        for index in 0..<count {
          let sample = bytes.loadUnaligned(fromByteOffset: (offset + index) * 2, as: Int16.self)
          output[index] = Float(Int16(littleEndian: sample)) / 32768
        }
        let timeline = progress.withLock { state in
          state.scheduled += count
          return state.timeline
        }
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [progress] callback in
          guard callback == .dataPlayedBack else { return }
          progress.withLock { state in
            if state.timeline == timeline { state.played += count }
          }
        }
      }
    }
  }

  func playbackProgress(generation: Int) -> [String: Int] {
    progress.withLock { state in
      guard state.generation == generation else { return ["playedFrames": 0, "pendingFrames": 0] }
      return ["playedFrames": state.played, "pendingFrames": state.scheduled - state.played]
    }
  }

  func flushPlayback() -> Int {
    discardPlayback(resetGeneration: true)
    if engine.isRunning && !interrupted { player.play() }
    return progress.withLock { $0.generation }
  }

  private func discardPlayback(resetGeneration: Bool) {
    progress.withLock { state in
      state.timeline += 1
      if resetGeneration {
        state.generation += 1
        state.played = 0
      }
      state.scheduled = state.played
    }
    player.stop()
    player.reset()
  }

  func setGain(_ gain: Double) {
    player.volume = Float(min(1, max(0, gain)))
  }

  func setMuted(_ muted: Bool) {
    muteVersion.withLock { version in
      if version.isMultiple(of: 2) == muted { version += 1 }
    }
  }

  func setRoute(_ route: String) throws {
    guard duplex else { return }
    switch route {
    case "speaker": try session.overrideOutputAudioPort(.speaker)
    case "earpiece", "bluetooth": try session.overrideOutputAudioPort(.none)
    default: throw DuplexAudioError.invalidOptions
    }
  }

  func stop() {
    running = false
    observers.forEach(NotificationCenter.default.removeObserver)
    observers.removeAll()
    if player.engine != nil { discardPlayback(resetGeneration: true) }
    engine.stop()
    if tapFormat != nil {
      engine.inputNode.removeTap(onBus: 0)
      tapFormat = nil
    }
    if ownsSession {
      ownsSession = false
      do { try session.setActive(false, options: .notifyOthersOnDeactivation) }
      catch { Self.logger.warning("Audio session cleanup failed: \(error)") }
    }
  }

  private func installCaptureTap() throws {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    if tapFormat == format { return }
    if tapFormat != nil {
      input.removeTap(onBus: 0)
      tapFormat = nil
    }
    let capture = try DuplexPcmCapture(inputFormat: format)
    input.installTap(onBus: 0, bufferSize: AVAudioFrameCount(format.sampleRate / 25), format: nil) { [weak self] buffer, _ in
      guard let self else { return }
      let version = self.muteVersion.withLock { $0 }
      capture.consume(buffer, muteVersion: version) { pcmBase64, level in
        DispatchQueue.main.async { [weak self] in
          guard let self, self.running, !self.interrupted, self.muteVersion.withLock({ $0 == version }) else { return }
          self.emit("duplexPcm", ["id": self.id, "pcmBase64": pcmBase64, "level": level])
        }
      }
    }
    tapFormat = format
  }

  private func observe(_ name: Notification.Name, object: AnyObject, handle: @escaping (DuplexAudioEngine, Notification) -> Void) {
    observers.append(NotificationCenter.default.addObserver(forName: name, object: object, queue: nil) { [weak self] notification in
      DispatchQueue.main.async { [weak self] in
        guard let self, self.running else { return }
        handle(self, notification)
      }
    })
  }

  private func handleInterruption(_ notification: Notification) {
    guard let rawType = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
      let type = AVAudioSession.InterruptionType(rawValue: rawType) else { return }
    switch type {
    case .began:
      interrupted = true
      discardPlayback(resetGeneration: false)
      engine.pause()
      emitLifecycle("interrupted")
    case .ended:
      guard interrupted else { return }
      resume()
    @unknown default: break
    }
  }

  private func resume() {
    do {
      try session.setActive(true)
      if duplex { try installCaptureTap() }
      try engine.start()
      player.play()
      if interrupted {
        interrupted = false
        emitLifecycle("resumed")
      }
    } catch {
      if !interrupted { emitLifecycle("interrupted") }
      interrupted = true
      Self.logger.error("Duplex audio could not resume: \(error)")
    }
  }

  private func currentRoute() -> String? {
    switch session.currentRoute.outputs.first?.portType {
    case .builtInSpeaker: return "speaker"
    case .builtInReceiver: return "earpiece"
    case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE: return "bluetooth"
    default: return nil
    }
  }

  private func emitLifecycle(_ type: String, route: String? = nil) {
    var event = ["id": id, "type": type]
    if let route { event["route"] = route }
    emit("duplexEvent", event)
  }
}

/** Owned by the input tap. Resampler output is assembled into fixed 40 ms frames. */
private final class DuplexPcmCapture {
  private static let logger = Logger(subsystem: "VoiceInput", category: "DuplexPcmCapture")
  private let converter: AVAudioConverter
  private let format: AVAudioFormat
  private var converted: AVAudioPCMBuffer?
  private var frame = [Int16](repeating: 0, count: 640)
  private var filled = 0
  private var version = 0

  init(inputFormat: AVAudioFormat) throws {
    guard inputFormat.sampleRate > 0, inputFormat.channelCount > 0,
      let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: inputFormat, to: format) else { throw DuplexAudioError.unavailable }
    self.format = format
    self.converter = converter
    converter.primeMethod = .none
  }

  func consume(_ input: AVAudioPCMBuffer, muteVersion: Int, emit: (String, Double) -> Void) {
    if version != muteVersion {
      version = muteVersion
      filled = 0
      converter.reset()
    }
    guard version.isMultiple(of: 2) else { return }

    let capacity = AVAudioFrameCount(ceil(Double(input.frameLength) * 16000 / input.format.sampleRate)) + 32
    if (converted?.frameCapacity ?? 0) < capacity {
      converted = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity)
    }
    guard let converted else { return }
    var supplied = false
    var error: NSError?
    let status = converter.convert(to: converted, error: &error) { _, inputStatus in
      inputStatus.pointee = supplied ? .noDataNow : .haveData
      if supplied { return nil }
      supplied = true
      return input
    }
    if status == .error {
      Self.logger.error("Microphone PCM conversion failed: \(String(describing: error))")
      return
    }
    guard let samples = converted.int16ChannelData?[0] else { return }
    for index in 0..<Int(converted.frameLength) {
      frame[filled] = samples[index].littleEndian
      filled += 1
      if filled == frame.count {
        let power = frame.reduce(0.0) { total, sample in
          let value = Double(Int16(littleEndian: sample)) / 32768
          return total + value * value
        }
        emit(frame.withUnsafeBytes { Data($0).base64EncodedString() }, sqrt(power / Double(filled)))
        filled = 0
      }
    }
  }
}
