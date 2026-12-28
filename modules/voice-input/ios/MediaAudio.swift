import AVFoundation

/** Use the asset reader for both audio and video containers, including non-zero trim offsets. */
enum MediaAudio {
  enum Failure: Error { case invalid }
  static func decode(uri: String, start: Double, duration: Double) async throws -> [String: Any] {
    guard let url = URL(string: uri), url.isFileURL, start.isFinite, start >= 0,
          duration.isFinite, duration > 0, duration <= 30 else { throw Failure.invalid }
    let asset = AVURLAsset(url: url)
    guard let track = try await asset.loadTracks(withMediaType: .audio).first else { throw Failure.invalid }
    let total = try await track.load(.timeRange).end.seconds
    guard total.isFinite, total > start else { throw Failure.invalid }
    let end = min(total, start + duration)
    let reader = try AVAssetReader(asset: asset)
    reader.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 16000),
                                  end: CMTime(seconds: end, preferredTimescale: 16000))
    let settings: [String: Any] = [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 16000, AVNumberOfChannelsKey: 1,
      AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false
    ]
    let output = AVAssetReaderAudioMixOutput(audioTracks: [track], audioSettings: settings)
    guard reader.canAdd(output) else { throw Failure.invalid }
    reader.add(output)
    guard reader.startReading() else { throw Failure.invalid }
    defer { reader.cancelReading() }
    let target = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).wav")
    var written = false
    defer { if !written { try? FileManager.default.removeItem(at: target) } }
    let file = try AVAudioFile(forWriting: target, settings: settings, commonFormat: .pcmFormatInt16, interleaved: true)
    while let sample = output.copyNextSampleBuffer() {
      try Task.checkCancellation()
      let frames = CMSampleBufferGetNumSamples(sample)
      guard frames > 0, frames <= 480000,
            let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(frames)),
            let pcm = buffer.int16ChannelData?[0], let data = CMSampleBufferGetDataBuffer(sample),
            CMBlockBufferGetDataLength(data) == frames * 2,
            CMBlockBufferCopyDataBytes(data, atOffset: 0, dataLength: frames * 2, destination: pcm) == noErr else {
        throw Failure.invalid
      }
      buffer.frameLength = buffer.frameCapacity
      try file.write(from: buffer)
    }
    guard reader.status == .completed, file.length > 0 else { throw Failure.invalid }
    written = true
    return ["uri": target.absoluteString, "totalSeconds": total, "endSeconds": end]
  }
}
