import Compression
import CryptoKit
import Darwin
import Foundation

// A private cache inside the project's no-backup directory. Stream directly
// between the engine's buffer and the file, with no React Native payload.
final class WorkspaceSnapshot {
  private let target: URL
  private let pending: URL
  private var ready = false
  private var input: FileHandle?
  private var header = Data()

  init(folder: URL) {
    target = folder.appendingPathComponent("snapshot")
    pending = folder.appendingPathComponent("snapshot.part")
  }

  func info(open: (URL, Bool) throws -> FileHandle) throws -> String? {
    let handle = try open(target, false)
    guard let prefix = try handle.read(upToCount: 4), prefix.count == 4 else { return nil }
    let size = Int(prefix.withUnsafeBytes { $0.loadUnaligned(as: UInt32.self).littleEndian })
    guard size > 0, size <= 65536, let data = try handle.read(upToCount: size),
          data.count == size else { return nil }
    header = data
    input = handle
    return String(data: data, encoding: .utf8)
  }

  func load(_ bytes: UnsafeMutableRawBufferPointer) throws -> Bool {
    guard let input, let expected = try input.read(upToCount: 32), expected.count == 32 else { return false }
    let filter = try InputFilter<Data>(.decompress, using: .lz4) { try input.read(upToCount: $0) }
    var hash = SHA256()
    hash.update(data: header)
    let zero = Data(count: 16384)
    var offset = 0
    while offset < bytes.count {
      try autoreleasepool {
        guard !Thread.current.isCancelled,
              let data = try filter.readData(ofLength: min(256 * 1024, bytes.count - offset)),
              !data.isEmpty else { throw WorkspaceError.invalid }
        hash.update(data: data)
        // JS supplies a fresh zeroed buffer. Leave free guest pages uncommitted.
        data.withUnsafeBytes { (source: UnsafeRawBufferPointer) in
          zero.withUnsafeBytes { (zeros: UnsafeRawBufferPointer) in
            for start in stride(from: 0, to: source.count, by: zeros.count) {
              let size = min(zeros.count, source.count - start)
              let page = source.baseAddress!.advanced(by: start)
              if memcmp(page, zeros.baseAddress!, size) != 0 {
                bytes.baseAddress!.advanced(by: offset + start).copyMemory(from: page, byteCount: size)
              }
            }
          }
        }
        offset += data.count
      }
    }
    return Data(hash.finalize()) == expected
  }

  func save(_ metadata: String, _ bytes: UnsafeMutableRawBufferPointer,
            open: (URL, Bool) throws -> FileHandle) throws -> Bool {
    let data = Data(metadata.utf8)
    guard data.count <= 65536, let base = bytes.baseAddress else { return false }
    let handle = try open(pending, true)
    defer { try? handle.close() }
    try handle.truncate(atOffset: 0)
    var size = UInt32(data.count).littleEndian
    try handle.write(contentsOf: withUnsafeBytes(of: &size) { Data($0) })
    try handle.write(contentsOf: data)
    try handle.write(contentsOf: Data(count: 32))
    var hash = SHA256()
    hash.update(data: data)
    let filter = try OutputFilter(.compress, using: .lz4) { chunk in
      if let chunk { try handle.write(contentsOf: chunk) }
    }
    for offset in stride(from: 0, to: bytes.count, by: 256 * 1024) {
      guard !Thread.current.isCancelled else { throw WorkspaceError.interrupted }
      let chunk = Data(bytesNoCopy: base.advanced(by: offset), count: min(256 * 1024, bytes.count - offset),
                       deallocator: .none)
      hash.update(data: chunk)
      try filter.write(chunk)
    }
    try filter.finalize()
    try handle.seek(toOffset: UInt64(4 + data.count))
    try handle.write(contentsOf: Data(hash.finalize()))
    try handle.synchronize()
    ready = true
    return true
  }

  func publish() {
    if ready { _ = Darwin.rename(pending.path, target.path) }
  }

  deinit {
    try? input?.close()
    _ = Darwin.unlink(pending.path)
  }
}
