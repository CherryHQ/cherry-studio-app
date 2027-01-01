import ExpoModulesCore
import PDFKit
import Vision

internal class PdfExtractionCancelledException: Exception {
  override var code: String { "PDF_EXTRACTION_CANCELLED" }
  override var reason: String { "PDF extraction cancelled" }
}

internal struct RecognizedTextResult {
  let text: String
  let tables: [[[String]]]
}

private final class LockedResult<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var value: Result<T, Error>?

  func set(_ result: Result<T, Error>) {
    lock.lock()
    value = result
    lock.unlock()
  }

  func get() -> Result<T, Error>? {
    lock.lock()
    defer { lock.unlock() }
    return value
  }
}

private func resolvedScriptIdentifier(for language: Locale.Language) -> String? {
  if let script = language.script?.identifier { return script }
  return Locale.Language.Components(identifier: language.maximalIdentifier).script?.identifier
}

private func shouldAutoDetectLanguage(for languages: [String]) -> Bool {
  guard let first = languages.first, first.hasPrefix("zh") else { return true }
  // Preserve deterministic Chinese+Latin accuracy unless the device also prefers another script/language.
  return languages.contains { !$0.hasPrefix("zh") && !$0.hasPrefix("en") }
}

// The JS thread can cancel while the serial extraction queue is inside Vision.
internal final class PdfExtractionRequest {
  private let lock = NSLock()
  private var cancelled = false
  private var visionRequest: VNRequest?
  private var documentTask: Task<Void, Never>?

  func cancel() {
    lock.lock()
    cancelled = true
    let activeVision = visionRequest
    let activeDocument = documentTask
    lock.unlock()
    activeVision?.cancel()
    activeDocument?.cancel()
  }

  func checkCancellation() throws {
    lock.lock()
    defer { lock.unlock() }
    if cancelled { throw PdfExtractionCancelledException() }
  }

  func recognize(_ image: CGImage, languages: [String]) throws -> RecognizedTextResult {
    try checkCancellation()
    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      do {
        if let structured = try recognizeDocument(image, languages: languages),
           hasUsablePdfText(structured.text) {
          return structured
        }
      } catch is PdfExtractionCancelledException {
        throw PdfExtractionCancelledException()
      } catch {
        try checkCancellation()
        // Non-document photos or sparse labels can fall back to line-level text recognition.
      }
    }
    #endif
    let text = try recognizeTextLines(image, languages: languages)
    return RecognizedTextResult(text: text, tables: [])
  }

  private func recognizeTextLines(_ image: CGImage, languages: [String]) throws -> String {
    let recognition = VNRecognizeTextRequest()
    recognition.recognitionLevel = .accurate
    recognition.usesLanguageCorrection = true
    recognition.recognitionLanguages = languages
    // Vision reads with the first language's model only. Chinese models also read Latin text; any
    // other first model drops Chinese lines unless Vision may switch models per detected language.
    recognition.automaticallyDetectsLanguage = shouldAutoDetectLanguage(for: languages)
    lock.lock()
    if cancelled {
      lock.unlock()
      throw PdfExtractionCancelledException()
    }
    visionRequest = recognition
    lock.unlock()
    defer {
      lock.lock()
      visionRequest = nil
      lock.unlock()
    }
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([recognition])
    try checkCancellation()
    return (recognition.results ?? []).compactMap { $0.topCandidates(1).first?.string }
      .joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  #if compiler(>=6.2)
  @available(iOS 26.0, *)
  private func recognizeDocument(
    _ image: CGImage, languages: [String]
  ) throws -> RecognizedTextResult? {
    var request = RecognizeDocumentsRequest()
    request.barcodeDetectionOptions.enabled = false
    request.textRecognitionOptions.useLanguageCorrection = true
    request.textRecognitionOptions.recognitionLanguages = languages.map {
      Locale.Language(identifier: $0)
    }
    request.textRecognitionOptions.automaticallyDetectLanguage = shouldAutoDetectLanguage(
      for: languages
    )

    let configuredRequest = request
    let semaphore = DispatchSemaphore(value: 0)
    let box = LockedResult<[DocumentObservation]>()
    let task = Task(priority: .userInitiated) {
      defer { semaphore.signal() }
      do {
        try Task.checkCancellation()
        let observations = try await configuredRequest.perform(on: image)
        box.set(.success(observations))
      } catch {
        box.set(.failure(error))
      }
    }

    lock.lock()
    if cancelled {
      lock.unlock()
      task.cancel()
      semaphore.wait()
      throw PdfExtractionCancelledException()
    }
    documentTask = task
    lock.unlock()
    defer {
      lock.lock()
      documentTask = nil
      lock.unlock()
    }

    semaphore.wait()
    try checkCancellation()
    guard let settled = box.get() else { return nil }
    let observations: [DocumentObservation]
    switch settled {
    case .success(let value):
      observations = value
    case .failure(let error):
      if error is CancellationError { throw PdfExtractionCancelledException() }
      throw error
    }
    guard let document = observations.first?.document else { return nil }
    return formatDocumentContainer(document)
  }
  #endif
}

#if compiler(>=6.2)
@available(iOS 26.0, *)
private func normalizeCellText(_ raw: String) -> String {
  raw
    .components(separatedBy: .whitespacesAndNewlines)
    .filter { !$0.isEmpty }
    .joined(separator: " ")
}

@available(iOS 26.0, *)
private func extractTableRows(_ table: DocumentObservation.Container.Table) -> [[String]]? {
  let rawRows = table.rows
  guard rawRows.count >= 2, rawRows.count <= 500 else { return nil }
  let columnCount = max(table.columns.count, rawRows.map(\.count).max() ?? 0)
  guard columnCount >= 2, columnCount <= 64 else { return nil }
  var normalizedRows: [[String]] = []
  normalizedRows.reserveCapacity(rawRows.count)
  for row in rawRows {
    if row.count == columnCount {
      normalizedRows.append(row.map { normalizeCellText($0.content.text.transcript) })
    } else {
      var cells = Array(repeating: "", count: columnCount)
      for (index, cell) in row.enumerated() {
        let column = cell.columnRange.lowerBound
        let target = (0..<columnCount).contains(column) ? column : min(index, columnCount - 1)
        let text = normalizeCellText(cell.content.text.transcript)
        if cells[target].isEmpty {
          cells[target] = text
        } else if !text.isEmpty {
          cells[target] += " " + text
        }
      }
      normalizedRows.append(cells)
    }
  }
  let hasContent = normalizedRows.contains { row in row.contains { !$0.isEmpty } }
  return hasContent ? normalizedRows : nil
}

@available(iOS 26.0, *)
private func formatDocumentContainer(_ document: DocumentObservation.Container) -> RecognizedTextResult {
  var extractedTables: [[[String]]] = []
  var tableRects: [CGRect] = []
  var blocks: [(maxY: CGFloat, minX: CGFloat, text: String)] = []

  for table in document.tables {
    guard let rows = extractTableRows(table) else { continue }
    extractedTables.append(rows)
    let rect = table.boundingRegion.boundingBox.cgRect
    tableRects.append(rect)
    let rendered = rows.map { $0.joined(separator: " | ") }.joined(separator: "\n")
    blocks.append((maxY: rect.maxY, minX: rect.minX, text: rendered))
  }

  // Without tables, Vision's full document transcript preserves titles, lists, and paragraphs in order.
  if extractedTables.isEmpty {
    let text = document.text.transcript.trimmingCharacters(in: .whitespacesAndNewlines)
    return RecognizedTextResult(text: text, tables: [])
  }

  var coveredRects = tableRects
  func appendIfUncovered(_ text: String, rect: CGRect) {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    let center = CGPoint(x: rect.midX, y: rect.midY)
    if coveredRects.contains(where: { $0.contains(center) }) { return }
    coveredRects.append(rect)
    blocks.append((maxY: rect.maxY, minX: rect.minX, text: trimmed))
  }

  if let title = document.title {
    appendIfUncovered(title.transcript, rect: title.boundingRegion.boundingBox.cgRect)
  }
  for paragraph in document.paragraphs {
    appendIfUncovered(paragraph.transcript, rect: paragraph.boundingRegion.boundingBox.cgRect)
  }
  for list in document.lists {
    let rendered = list.items
      .map { item -> String in
        let marker = item.markerString.trimmingCharacters(in: .whitespacesAndNewlines)
        let body = item.itemString.trimmingCharacters(in: .whitespacesAndNewlines)
        if !body.isEmpty { return marker.isEmpty ? body : "\(marker) \(body)" }
        return item.content.text.transcript.trimmingCharacters(in: .whitespacesAndNewlines)
      }
      .filter { !$0.isEmpty }
      .joined(separator: "\n")
    appendIfUncovered(rendered, rect: list.boundingRegion.boundingBox.cgRect)
  }

  blocks.sort { lhs, rhs in
    if abs(lhs.maxY - rhs.maxY) > 0.015 { return lhs.maxY > rhs.maxY }
    return lhs.minX < rhs.minX
  }
  let formattedText = blocks.map(\.text).joined(separator: "\n\n")
  return RecognizedTextResult(text: formattedText, tables: extractedTables)
}
#endif

internal func pdfOcrSupportedLanguages() throws -> [String] {
  let probe = VNRecognizeTextRequest()
  probe.recognitionLevel = .accurate
  return try probe.supportedRecognitionLanguages()
}

internal func pdfOcrCapabilities(for appLanguage: String?) -> [String: Any] {
  let supported = (try? pdfOcrSupportedLanguages()) ?? []
  var scripts: [String] = []
  for id in supported {
    if let script = resolvedScriptIdentifier(for: Locale.Language(identifier: id)),
       !scripts.contains(script) {
      scripts.append(script)
    }
  }
  scripts.sort()
  let supportsLanguage = ((try? pdfOcrLanguages(for: appLanguage)) ?? nil) != nil
  let supportsDocumentStructure: Bool
  #if compiler(>=6.2)
  if #available(iOS 26.0, *) {
    supportsDocumentStructure = true
  } else {
    supportsDocumentStructure = false
  }
  #else
  supportsDocumentStructure = false
  #endif
  return [
    "available": !supported.isEmpty,
    "engine": "apple-vision",
    "supportedScripts": scripts,
    "supportedLanguages": supported,
    "supportsLanguage": supportsLanguage,
    "supportsDocumentStructure": supportsDocumentStructure,
    "supportsAutoLanguageDetection": true
  ]
}

/// Vision languages for the resolved app language, plus device preferred languages and the
/// Chinese/Latin coverage shared with Android. Nil disables OCR: an unsupported script yields
/// plausible garbage, not an error.
internal func pdfOcrLanguages(
  for appLanguage: String?, preferredLanguages: [String] = Locale.preferredLanguages
) throws -> [String]? {
  let supported = try pdfOcrSupportedLanguages()
  func matchSupported(_ identifier: String) -> String? {
    let target = Locale.Language(identifier: identifier)
    let targetScript = resolvedScriptIdentifier(for: target)
    return supported.first {
      let candidate = Locale.Language(identifier: $0)
      return candidate.languageCode == target.languageCode
        && resolvedScriptIdentifier(for: candidate) == targetScript
    }
  }
  let resolvedTag = appLanguage ?? "zh-Hans"
  let app = Locale.Language(identifier: resolvedTag)
  let primary = matchSupported(resolvedTag)
  let script = resolvedScriptIdentifier(for: app)
  guard primary != nil || script == "Latn" else { return nil }
  var deviceExtras: [String] = []
  for preferred in preferredLanguages {
    guard deviceExtras.count < 2 else { break }
    if let matched = matchSupported(preferred), matched != primary, !deviceExtras.contains(matched) {
      deviceExtras.append(matched)
    }
  }
  let shared = script == "Hant" ? ["en-US", "zh-Hant", "zh-Hans"] : ["en-US", "zh-Hans", "zh-Hant"]
  var languages: [String] = []
  for id in [primary].compactMap({ $0 }) + deviceExtras + shared
    where supported.contains(id) && !languages.contains(id) {
    languages.append(id)
  }
  return languages
}

internal func hasUsablePdfText(_ text: String) -> Bool {
  !text.contains("\u{FFFD}") && text.unicodeScalars.contains {
    !CharacterSet.whitespacesAndNewlines.contains($0) && !CharacterSet.controlCharacters.contains($0)
  }
}

internal struct PdfPageRecognition {
  let text: String
  var unrecognized = false
  var tables: [[[String]]] = []
}

internal func recognizePdfPage(
  _ page: PDFPage, request: PdfExtractionRequest, languages: [String]
) throws -> PdfPageRecognition {
  try request.checkCancellation()
  guard let source = page.pageRef else { throw FailedToLoadDocumentException() }
  let bounds = source.getBoxRect(.cropBox)
  let rotation = ((Int(source.rotationAngle) % 360) + 360) % 360
  let rotated = rotation % 180 == 90
  let width = rotated ? bounds.height : bounds.width
  let height = rotated ? bounds.width : bounds.height
  guard width.isFinite, height.isFinite, width > 0, height > 0 else {
    throw FailedToLoadDocumentException()
  }
  // At most 4M pixels / 16 MB for the rendered page, independent of source dimensions.
  let scale = min(3, min(2560 / max(width, height), sqrt(4_000_000 / (width * height))))
  let pixelWidth = max(1, Int(width * scale))
  let pixelHeight = max(1, Int(height * scale))
  guard let context = CGContext(
    data: nil, width: pixelWidth, height: pixelHeight, bitsPerComponent: 8,
    bytesPerRow: pixelWidth * 4, space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue
  ) else { throw FailedToLoadDocumentException() }
  // White is the document paper, not application chrome.
  context.setFillColor(gray: 1, alpha: 1)
  context.fill(CGRect(x: 0, y: 0, width: pixelWidth, height: pixelHeight))
  // CGPDFPage.getDrawingTransform never scales up, so map the crop box and clockwise /Rotate here.
  let quarterTurn: CGAffineTransform
  switch rotation {
  case 90: quarterTurn = CGAffineTransform(a: 0, b: -1, c: 1, d: 0, tx: 0, ty: bounds.width)
  case 180: quarterTurn = CGAffineTransform(a: -1, b: 0, c: 0, d: -1, tx: bounds.width, ty: bounds.height)
  case 270: quarterTurn = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: bounds.height, ty: 0)
  default: quarterTurn = .identity
  }
  context.concatenate(
    CGAffineTransform(translationX: -bounds.minX, y: -bounds.minY)
      .concatenating(quarterTurn)
      .concatenating(CGAffineTransform(
        scaleX: CGFloat(pixelWidth) / width, y: CGFloat(pixelHeight) / height
      ))
  )
  context.clip(to: bounds)
  context.drawPDFPage(source)
  try request.checkCancellation()

  guard let data = context.data else { throw FailedToLoadDocumentException() }
  let pixels = data.assumingMemoryBound(to: UInt8.self)
  var ink = 0
  for offset in stride(from: 0, to: pixelWidth * pixelHeight * 4, by: 4) {
    if min(pixels[offset], min(pixels[offset + 1], pixels[offset + 2])) < 240 {
      ink += 1
      if ink >= 32 { break }
    }
  }
  // Blank pages are legitimate and must not make mixed documents fail.
  if ink < 32 { return PdfPageRecognition(text: "") }
  guard let image = context.makeImage() else { throw FailedToLoadDocumentException() }
  let recognized = try request.recognize(image, languages: languages)
  // Successful recognition with no text may be a photograph, cover or scan noise.
  return hasUsablePdfText(recognized.text)
    ? PdfPageRecognition(text: recognized.text, tables: recognized.tables)
    : PdfPageRecognition(text: "", unrecognized: true)
}
