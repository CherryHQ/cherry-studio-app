import AVFoundation
import UIKit

enum MediaRenderer {
  struct Rect: Decodable {
    let x, y, width, height: CGFloat
    func pixels(_ size: CGSize) throws -> CGRect {
      guard x >= 0, y >= 0, width > 0, height > 0, x + width <= 1, y + height <= 1 else { throw Failure.invalid }
      return CGRect(x: x * size.width, y: y * size.height, width: width * size.width, height: height * size.height).integral
    }
  }
  struct Job: Decodable {
    let sources: [URL]
    let format: String
    let edge: Int
    let quality: CGFloat
    let crop: Rect?
    let masks: [Rect]
    let watermark: String?
    let horizontal: Bool
    let seconds: Double?
  }
  enum Failure: Error { case invalid }

  static func videoInfo(_ uri: String) async throws -> [String: Double] {
    guard let source = URL(string: uri), source.isFileURL else { throw Failure.invalid }
    let asset = AVURLAsset(url: source)
    guard try await asset.load(.isPlayable),
          let track = try await asset.loadTracks(withMediaType: .video).first else { throw Failure.invalid }
    let duration = try await asset.load(.duration)
    let (size, transform) = try await track.load(.naturalSize, .preferredTransform)
    let audioTracks = try await asset.loadTracks(withMediaType: .audio)
    let displaySize = size.applying(transform)
    return ["width": Double(abs(displaySize.width)), "height": Double(abs(displaySize.height)),
            "duration": duration.seconds, "hasAudio": audioTracks.isEmpty ? 0 : 1]
  }

  private static func load(_ source: URL, _ job: Job) async throws -> UIImage {
    guard source.isFileURL else { throw Failure.invalid }
    if let seconds = job.seconds {
      let asset = AVURLAsset(url: source)
      guard seconds >= 0, seconds < (try await asset.load(.duration)).seconds else { throw Failure.invalid }
      let generator = AVAssetImageGenerator(asset: asset)
      generator.appliesPreferredTrackTransform = true
      generator.maximumSize = CGSize(width: job.edge, height: job.edge)
      generator.requestedTimeToleranceBefore = CMTime(value: 1, timescale: 30)
      generator.requestedTimeToleranceAfter = CMTime(value: 1, timescale: 15)
      return UIImage(cgImage: try await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600)).image)
    }
    guard let data = CGImageSourceCreateWithURL(source as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(data, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: job.edge
          ] as CFDictionary) else { throw Failure.invalid }
    return UIImage(cgImage: image)
  }

  static func render(_ input: String, output: String) async throws {
    let job = try JSONDecoder().decode(Job.self, from: Data(input.utf8))
    guard let url = URL(string: output), url.isFileURL, (1...12).contains(job.sources.count),
          (16...4096).contains(job.edge), (0.1...1).contains(job.quality) else { throw Failure.invalid }
    var images: [UIImage] = []
    var width: CGFloat = 0, height: CGFloat = 0
    for source in job.sources {
      var image = try await load(source, job)
      if let crop = job.crop {
        guard let part = image.cgImage?.cropping(to: try crop.pixels(image.size)) else { throw Failure.invalid }
        image = UIImage(cgImage: part)
      }
      width = job.horizontal ? width + image.size.width : max(width, image.size.width)
      height = job.horizontal ? max(height, image.size.height) : height + image.size.height
      guard width * height <= 16_000_000, max(width, height) <= 16384 else { throw Failure.invalid }
      images.append(image)
    }
    let size = CGSize(width: width, height: height)
    let rects = try job.masks.map { try $0.pixels(size) }
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = job.format == "jpg"
    let result = UIGraphicsImageRenderer(size: size, format: format).image { renderer in
      if format.opaque {
        UIColor.white.setFill()
        renderer.fill(CGRect(origin: .zero, size: size))
      }
      var point = CGPoint.zero
      for image in images {
        image.draw(at: point)
        if job.horizontal { point.x += image.size.width } else { point.y += image.size.height }
      }
      UIColor.black.setFill()
      rects.forEach { renderer.fill($0) }
      if let text = job.watermark {
        let font = UIFont.boldSystemFont(ofSize: max(8, min(36, width / CGFloat(max(4, text.count + 2)))))
        (text as NSString).draw(at: CGPoint(x: 4, y: max(0, height - font.lineHeight - 4)),
            withAttributes: [.font: font, .foregroundColor: UIColor.white, .backgroundColor: UIColor.black])
      }
    }
    guard let data = job.format == "jpg" ? result.jpegData(compressionQuality: job.quality) : result.pngData() else {
      throw Failure.invalid
    }
    try data.write(to: url)
  }
}
