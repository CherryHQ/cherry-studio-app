import PDFKit
import UIKit

enum PdfOperations {
  struct Job: Decodable {
    struct Source: Decodable { let uri: URL; let pages: [Int]? }
    let operation: String
    let sources: [Source]
    let quality: Double
    let edge: Int
    let image: Int
  }
  enum Failure: Error { case invalid }

  static func run(_ input: String, _ output: String, check: () throws -> Void) throws {
    let job = try JSONDecoder().decode(Job.self, from: Data(input.utf8))
    guard let target = URL(string: output), target.isFileURL, (1...20).contains(job.sources.count),
          (256...4096).contains(job.edge), (0.1...1).contains(job.quality) else { throw Failure.invalid }
    let result = PDFDocument()
    var documents: [PDFDocument] = []
    for source in job.sources {
      try check()
      guard source.uri.isFileURL else { throw Failure.invalid }
      if job.operation == "images" {
        guard let data = CGImageSourceCreateWithURL(source.uri as CFURL, nil),
              let thumbnail = CGImageSourceCreateThumbnailAtIndex(data, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: job.edge
              ] as CFDictionary),
              let page = PDFPage(image: UIImage(cgImage: thumbnail)) else { throw Failure.invalid }
        result.insert(page, at: result.pageCount)
        continue
      }
      guard let document = PDFDocument(url: source.uri), !document.isEncrypted,
            document.pageCount > 0, source.pages != nil || document.pageCount <= 100 else { throw Failure.invalid }
      documents.append(document)
      for number in source.pages ?? Array(1...document.pageCount) {
        try check()
        try autoreleasepool {
          guard result.pageCount < 100, number > 0, number <= document.pageCount,
                let page = document.page(at: number - 1) else { throw Failure.invalid }
          switch job.operation {
          case "compose":
            guard let copy = page.copy() as? PDFPage else { throw Failure.invalid }
            result.insert(copy, at: result.pageCount)
          case "extract_image":
            let image = try embeddedImage(page, index: job.image)
            guard let bytes = image.pngData() else { throw Failure.invalid }
            try bytes.write(to: target)
          case "render", "compress":
            let bounds = page.bounds(for: .cropBox)
            guard bounds.width > 0, bounds.height > 0, bounds.width.isFinite, bounds.height.isFinite else {
              throw Failure.invalid
            }
            let scale = CGFloat(job.edge) / max(bounds.width, bounds.height)
            let size = CGSize(width: max(1, bounds.width * scale), height: max(1, bounds.height * scale))
            let raster = page.thumbnail(of: size, for: .cropBox)
            if job.operation == "render" {
              guard let bytes = raster.pngData() else { throw Failure.invalid }
              try bytes.write(to: target)
            } else {
              guard let bytes = raster.jpegData(compressionQuality: job.quality),
                    let image = UIImage(data: bytes), let compressed = PDFPage(image: image) else { throw Failure.invalid }
              result.insert(compressed, at: result.pageCount)
            }
          default: throw Failure.invalid
          }
        }
      }
    }
    try check()
    if job.operation == "extract_image" || job.operation == "render" { return }
    guard result.pageCount > 0, withExtendedLifetime(documents, { result.write(to: target) }) else {
      throw Failure.invalid
    }
  }

  // Direct page image resources, ordered by resource name. Do not mistake a rendered page for an image.
  private static func embeddedImage(_ page: PDFPage, index: Int) throws -> UIImage {
    guard let dictionary = page.pageRef?.dictionary else { throw Failure.invalid }
    var resources: CGPDFDictionaryRef?
    var objects: CGPDFDictionaryRef?
    guard CGPDFDictionaryGetDictionary(dictionary, "Resources", &resources), let resources,
          CGPDFDictionaryGetDictionary(resources, "XObject", &objects), let objects else { throw Failure.invalid }
    var names: [String] = []
    CGPDFDictionaryApplyBlock(objects, { key, object, _ in
      var stream: CGPDFStreamRef?
      var subtype: UnsafePointer<CChar>?
      if CGPDFObjectGetValue(object, .stream, &stream), let stream,
         let info = CGPDFStreamGetDictionary(stream), CGPDFDictionaryGetName(info, "Subtype", &subtype),
         let subtype, String(cString: subtype) == "Image" { names.append(String(cString: key)) }
      return true
    }, nil)
    var stream: CGPDFStreamRef?
    guard index > 0, index <= names.count,
          CGPDFDictionaryGetStream(objects, names.sorted()[index - 1], &stream), let stream,
          let info = CGPDFStreamGetDictionary(stream) else { throw Failure.invalid }
    var width = 0, height = 0, bits = 0
    guard CGPDFDictionaryGetInteger(info, "Width", &width), CGPDFDictionaryGetInteger(info, "Height", &height),
          width > 0, height > 0, width <= 16_000_000 / height else { throw Failure.invalid }
    var format = CGPDFDataFormat.raw
    guard let data = CGPDFStreamCopyData(stream, &format) else { throw Failure.invalid }
    if format != .raw, let image = UIImage(data: data as Data) { return image }
    guard format == .raw, CGPDFDictionaryGetInteger(info, "BitsPerComponent", &bits), bits == 8 else {
      throw Failure.invalid
    }
    var space: UnsafePointer<CChar>?
    let color: CGColorSpace
    if CGPDFDictionaryGetName(info, "ColorSpace", &space), let space {
      switch String(cString: space) {
      case "DeviceRGB": color = CGColorSpaceCreateDeviceRGB()
      case "DeviceGray": color = CGColorSpaceCreateDeviceGray()
      case "DeviceCMYK": color = CGColorSpaceCreateDeviceCMYK()
      default: throw Failure.invalid
      }
    } else {
      var array: CGPDFArrayRef?
      var profile: CGPDFStreamRef?
      guard CGPDFDictionaryGetArray(info, "ColorSpace", &array), let array,
            CGPDFArrayGetName(array, 0, &space), let space, String(cString: space) == "ICCBased",
            CGPDFArrayGetStream(array, 1, &profile), let profile,
            let icc = CGPDFStreamCopyData(profile, &format), let embedded = CGColorSpace(iccData: icc) else {
        throw Failure.invalid
      }
      color = embedded
    }
    let channels = color.numberOfComponents
    guard [1, 3, 4].contains(channels), CFDataGetLength(data) == width * height * channels,
          let provider = CGDataProvider(data: data),
          let image = CGImage(width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8 * channels,
            bytesPerRow: width * channels, space: color,
            bitmapInfo: [], provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent) else {
      throw Failure.invalid
    }
    return UIImage(cgImage: image)
  }
}
