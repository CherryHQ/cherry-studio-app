import AVFoundation
import Foundation

actor VideoComposer {
  private enum Fit: String, Decodable { case contain, cover }

  private struct Clip: Decodable {
    let uri: URL
    let inMs: Int64
    let outMs: Int64
    let muted: Bool
  }

  private struct Job: Decodable {
    let width: Int
    let height: Int
    let fit: Fit
    let clips: [Clip]
  }

  private enum Failure: Error { case invalid, busy, stopped, failed }

  private var current: String?
  private var cancelled = false
  private var session: AVAssetExportSession?

  func cancel(_ output: String? = nil) {
    guard let current, output == nil || output == current else { return }
    cancelled = true
    session?.cancelExport()
  }

  func compose(_ input: String, output: String) async throws {
    guard current == nil else { throw Failure.busy }
    current = output
    cancelled = false
    defer {
      session = nil
      current = nil
    }
    let manager = FileManager.default
    guard let url = URL(string: output), url.isFileURL, url.pathExtension == "mp4",
          let cache = manager.urls(for: .cachesDirectory, in: .userDomainMask).first,
          url.standardizedFileURL.resolvingSymlinksInPath().path.hasPrefix(cache.resolvingSymlinksInPath().path + "/"),
          !manager.fileExists(atPath: url.path) else { throw Failure.invalid }
    let job = try JSONDecoder().decode(Job.self, from: Data(input.utf8))
    guard !job.clips.isEmpty, (1...1920).contains(job.width), (1...1920).contains(job.height)
      else { throw Failure.invalid }

    let movie = AVMutableComposition()
    guard let video = movie.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
      else { throw Failure.failed }
    var audio: AVMutableCompositionTrack?
    let canvas = CGSize(width: job.width, height: job.height)
    var cursor = CMTime.zero
    var instructions = [AVMutableVideoCompositionInstruction]()
    for clip in job.clips {
      guard !cancelled else { throw Failure.stopped }
      guard clip.uri.isFileURL, clip.inMs >= 0, clip.outMs > clip.inMs else { throw Failure.invalid }
      let asset = AVURLAsset(url: clip.uri, options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
      guard let source = try await asset.loadTracks(withMediaType: .video).first else { throw Failure.invalid }
      let selection = CMTimeRange(start: CMTime(value: clip.inMs, timescale: 1000),
                                  end: CMTime(value: clip.outMs, timescale: 1000))
      let range = CMTimeRangeGetIntersection(selection, otherRange: try await source.load(.timeRange))
      guard range.isValid, !range.isEmpty else { throw Failure.invalid }
      try video.insertTimeRange(range, of: source, at: cursor)
      if !clip.muted, let sound = try await asset.loadTracks(withMediaType: .audio).first {
        let overlap = CMTimeRangeGetIntersection(range, otherRange: try await sound.load(.timeRange))
        if overlap.isValid, !overlap.isEmpty {
          if audio == nil {
            audio = movie.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
          }
          guard let audio else { throw Failure.failed }
          // Preserve the offset of the sound, including silence in earlier clips.
          try audio.insertTimeRange(overlap, of: sound, at: cursor + (overlap.start - range.start))
        }
      }
      let layer = AVMutableVideoCompositionLayerInstruction(assetTrack: video)
      let transform = try await placement(of: source, canvas: canvas, fit: job.fit)
      layer.setTransform(transform, at: cursor)
      let instruction = AVMutableVideoCompositionInstruction()
      instruction.timeRange = CMTimeRange(start: cursor, duration: range.duration)
      instruction.layerInstructions = [layer]
      instructions.append(instruction)
      cursor = cursor + range.duration
    }
    guard !cancelled else { throw Failure.stopped }
    let rendering = AVMutableVideoComposition()
    rendering.renderSize = canvas
    rendering.frameDuration = CMTime(value: 1, timescale: 30)
    rendering.instructions = instructions
    rendering.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
    rendering.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
    rendering.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2
    guard let exporter = AVAssetExportSession(asset: movie, presetName: AVAssetExportPresetHighestQuality),
          exporter.supportedFileTypes.contains(.mp4) else { throw Failure.failed }
    session = exporter
    exporter.videoComposition = rendering
    exporter.outputURL = url
    exporter.outputFileType = .mp4
    await withCheckedContinuation { (done: CheckedContinuation<Void, Never>) in
      exporter.exportAsynchronously { done.resume() }
    }
    guard !cancelled, exporter.status != .cancelled else { throw Failure.stopped }
    guard exporter.status == .completed else { throw Failure.failed }
  }

  private func placement(of track: AVAssetTrack, canvas: CGSize, fit: Fit) async throws -> CGAffineTransform {
    let (size, orientation) = try await track.load(.naturalSize, .preferredTransform)
    let bounds = CGRect(origin: .zero, size: size).applying(orientation).standardized
    guard bounds.width > 0, bounds.height > 0 else { throw Failure.invalid }
    let x = canvas.width / bounds.width
    let y = canvas.height / bounds.height
    let scale = fit == .cover ? max(x, y) : min(x, y)
    let dx = canvas.width / 2 - bounds.midX * scale
    let dy = canvas.height / 2 - bounds.midY * scale
    return orientation.concatenating(CGAffineTransform(scaleX: scale, y: scale))
      .concatenating(CGAffineTransform(translationX: dx, y: dy))
  }
}
