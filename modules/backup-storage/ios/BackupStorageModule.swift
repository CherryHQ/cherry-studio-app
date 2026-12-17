import Darwin
import ExpoModulesCore
import Foundation

private let backupProcessId = UUID().uuidString.lowercased()
private let controlLock = NSLock()
// Expo's default AsyncFunction queue is one serial queue shared by every module.
private let storageQueue = DispatchQueue(label: "expo.modules.BackupStorage", qos: .userInitiated)

public class BackupStorageModule: Module {
  public func definition() -> ModuleDefinition {
    Name("BackupStorage")
    Function("processId") { backupProcessId }
    Function("unlinkCacheFile") { (components: [String]) throws -> Double? in
      try self.unlinkCacheFile(components)
    }
    Function("readControl") { (documentUri: String) throws -> String? in
      controlLock.lock()
      defer { controlLock.unlock() }
      let file = try self.controlFile(documentUri)
      guard FileManager.default.fileExists(atPath: file.path) else { return nil }
      let data = try Data(contentsOf: file)
      guard data.count <= 16384, let value = String(data: data, encoding: .utf8) else {
        throw self.failure("Invalid storage control record")
      }
      return value
    }
    Function("writeControl") { (documentUri: String, value: String) throws in
      controlLock.lock()
      defer { controlLock.unlock() }
      guard let bytes = value.data(using: .utf8), bytes.count <= 16384 else {
        throw self.failure("Invalid storage control record")
      }
      let file = try self.controlFile(documentUri)
      let parent = file.deletingLastPathComponent()
      try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
      let temporary = parent.appendingPathComponent("state.tmp")
      try bytes.write(to: temporary, options: .completeFileProtectionUntilFirstUserAuthentication)
      try self.flush(temporary)
      guard rename(temporary.path, file.path) == 0 else {
        throw self.failure("Could not replace storage control record")
      }
      try self.flush(parent)
      try self.flush(parent.deletingLastPathComponent())
    }
    AsyncFunction("sealDirectory") { (uri: String) throws in
      let root = try self.privateFile(uri)
      try self.seal(root)
      try self.flush(root.deletingLastPathComponent())
    }.runOnQueue(storageQueue)
  }

  private func unlinkCacheFile(_ components: [String]) throws -> Double? {
    guard let root = appContext?.config.cacheDirectory, let name = components.last,
      components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." &&
        !$0.contains("/") && !$0.contains("\\") && !$0.contains("\0") })
    else { throw failure("Invalid cache path") }

    // Pin each parent and refuse links, even when a cache writer replaces a directory.
    let flags = O_RDONLY | O_DIRECTORY | O_NOFOLLOW
    var parent = open(root.path, flags)
    guard parent >= 0 else { throw failure("Cannot open cache directory") }
    defer { close(parent) }
    for component in components.dropLast() {
      let next = openat(parent, component, flags)
      guard next >= 0 else {
        if errno == ENOENT { return nil }
        throw failure("Cannot open cache subdirectory")
      }
      close(parent)
      parent = next
    }

    var info = stat()
    guard fstatat(parent, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
      if errno == ENOENT { return nil }
      throw failure("Cannot inspect cache file")
    }
    guard info.st_mode & S_IFMT == S_IFREG else { throw failure("Expected a regular cache file") }
    guard unlinkat(parent, name, 0) == 0 else {
      if errno == ENOENT { return nil }
      throw failure("Cannot unlink cache file")
    }
    return Double(info.st_size)
  }

  private func controlFile(_ documentUri: String) throws -> URL {
    try privateFile(documentUri).appendingPathComponent("storage-control/state.json")
  }

  private func privateFile(_ uri: String) throws -> URL {
    guard let file = URL(string: uri), file.isFileURL else {
      throw failure("Expected a private file URL")
    }
    let resolved = file.standardizedFileURL.resolvingSymlinksInPath()
    let home = URL(fileURLWithPath: NSHomeDirectory()).resolvingSymlinksInPath().path + "/"
    guard resolved.path.hasPrefix(home) else {
      throw failure("Path is outside private storage or contains a symlink")
    }
    return resolved
  }

  private func seal(_ file: URL) throws {
    let values = try file.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isRegularFileKey])
    guard values.isSymbolicLink != true else { throw failure("Symlinks are not supported") }
    if values.isDirectory == true {
      for child in try FileManager.default.contentsOfDirectory(at: file, includingPropertiesForKeys: nil) {
        try seal(child)
      }
    } else if values.isRegularFile != true {
      throw failure("Unsupported storage entry")
    }
    try flush(file)
  }

  private func flush(_ file: URL) throws {
    let descriptor = open(file.path, O_RDONLY)
    guard descriptor >= 0 else { throw failure("Could not open storage for synchronization") }
    defer { close(descriptor) }
    guard fsync(descriptor) == 0 else { throw failure("Could not synchronize storage") }
  }

  private func failure(_ message: String) -> NSError {
    NSError(domain: "BackupStorage", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}
