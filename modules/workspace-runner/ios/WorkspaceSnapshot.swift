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

  // Empty maps are contiguous SDK encodings. Never touch the holes in a
  // sparse snapshot, including when loading into a new zero-filled buffer.
  private func forEachChunk(_ bytes: UnsafeMutableRawBufferPointer, pages: String,
                            _ transfer: (UnsafeMutableRawBufferPointer) throws -> Void) throws {
    let size = 65536
    let map = Array(pages.utf8)
    guard map.isEmpty || map.count * size == bytes.count else { throw WorkspaceError.invalid }
    for start in stride(from: 0, to: bytes.count, by: size) {
      guard !Thread.current.isCancelled else { throw WorkspaceError.interrupted }
      if !map.isEmpty && map[start / size] == UInt8(ascii: "0") { continue }
      try autoreleasepool {
        try transfer(UnsafeMutableRawBufferPointer(rebasing: bytes[start..<min(start + size, bytes.count)]))
      }
    }
  }

  func load(_ bytes: UnsafeMutableRawBufferPointer, pages: String) throws -> Bool {
    guard let input, let expected = try input.read(upToCount: 32), expected.count == 32 else { return false }
    let filter = try InputFilter<Data>(.decompress, using: .lz4) { try input.read(upToCount: $0) }
    var hash = SHA256()
    hash.update(data: header)
    try forEachChunk(bytes, pages: pages) { chunk in
      var offset = 0
      while offset < chunk.count {
        guard let data = try filter.readData(ofLength: chunk.count - offset),
              !data.isEmpty else { throw WorkspaceError.invalid }
        hash.update(data: data)
        data.copyBytes(to: UnsafeMutableRawBufferPointer(rebasing: chunk[offset...]))
        offset += data.count
      }
    }
    return Data(hash.finalize()) == expected
  }

  func save(_ metadata: String, _ bytes: UnsafeMutableRawBufferPointer, pages: String,
            open: (URL, Bool) throws -> FileHandle) throws -> Bool {
    let data = Data(metadata.utf8)
    guard data.count <= 65536 else { return false }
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
    try forEachChunk(bytes, pages: pages) { part in
      guard let base = part.baseAddress else { throw WorkspaceError.invalid }
      let chunk = Data(bytesNoCopy: base, count: part.count, deallocator: .none)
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
