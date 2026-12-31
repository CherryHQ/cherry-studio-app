import CryptoKit
import Foundation
import JavaScriptCore

enum WorkspaceError: Error { case unavailable, invalid, interrupted, engine }

final class WorkspaceSession {
  typealias Fields = [String: Any]
  private let root: URL
  private let bundledRoot: URL
  private let pins: Fields
  private var files: [String: FileHandle] = [:]
  private var cursor: UInt64 = 0
  private var marker: URL?
  private var scratch: URL?
  private var idle: (host: String, context: JSContext)?
  // Late callbacks from a discarded realm must never reach the next job's handles.
  private weak var attached: JSContext?
  var canResume: Bool { idle != nil }

  init?() {
    guard #available(iOS 27.2, *),
          let channel = Bundle.main.object(forInfoDictionaryKey: "CherryWorkspaceRunner") as? String,
          let data = channel.data(using: .utf8),
          let info = try? JSONSerialization.jsonObject(with: data) as? Fields,
          let hosts = info["hosts"] as? [String], !hosts.isEmpty,
          info["bundle"] is Fields,
          let resources = Bundle.main.url(forResource: "CherryWorkspace", withExtension: "bundle"),
          let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    else { return nil }
    pins = info
    bundledRoot = resources.resolvingSymlinksInPath()
    root = support.resolvingSymlinksInPath().appendingPathComponent("workspace-runtime", isDirectory: true)
  }

  var configuration: Fields {
    var info = pins
    info.removeValue(forKey: "hosts")
    info["host"] = "ios-jsc"
    info["privateRoot"] = root.absoluteString
    info["bundledRoot"] = bundledRoot.absoluteString
    let version = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
    info["fingerprint"] = version + "/" + ProcessInfo.processInfo.operatingSystemVersionString
    return info
  }

  private func digest(_ value: Any?) throws -> String {
    guard let text = value as? String, text.utf8.count == 64,
          text.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
    else { throw WorkspaceError.invalid }
    return text
  }

  private func file(_ url: URL, writable: Bool = false) throws -> FileHandle {
    guard url.resolvingSymlinksInPath().standardizedFileURL.path == url.standardizedFileURL.path else {
      throw WorkspaceError.invalid
    }
    let descriptor = Darwin.open(url.path, (writable ? O_RDWR | O_CREAT : O_RDONLY) | O_NOFOLLOW | O_CLOEXEC, 0o600)
    guard descriptor >= 0 else { throw WorkspaceError.invalid }
    let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    var status = stat()
    guard fstat(descriptor, &status) == 0, (status.st_mode & S_IFMT) == S_IFREG, status.st_nlink == 1 else {
      throw WorkspaceError.invalid
    }
    return file
  }

  private func verify(_ asset: Fields, name: String?, directory: URL) throws {
    let hash = try digest(asset["sha256"])
    let object = try file(directory.appendingPathComponent(hash))
    // Expo can bridge JS numbers as Double. Reject booleans and lossy conversions.
    guard let bytes = asset["bytes"] as? NSNumber, CFGetTypeID(bytes) != CFBooleanGetTypeID(),
          let count = UInt64(exactly: bytes), count > 0, try object.seekToEnd() == count else {
      throw WorkspaceError.invalid
    }
    try object.seek(toOffset: 0)
    var sha = SHA256()
    while let data = try object.read(upToCount: 512 * 1024), !data.isEmpty {
      if Thread.current.isCancelled { throw WorkspaceError.interrupted }
      sha.update(data: data)
    }
    guard sha.finalize().map({ String(format: "%02x", $0) }).joined() == hash else {
      throw WorkspaceError.invalid
    }
    try object.seek(toOffset: 0)
    files[name ?? hash] = object
  }

  func run(_ mode: String, _ installation: Fields, _ operation: Fields?) throws -> Any? {
    var retainContext = false
    defer {
      attached = nil
      if !retainContext { idle = nil }
      for file in files.values { try? file.close() }
      files.removeAll()
      if let scratch { try? FileManager.default.removeItem(at: scratch) }
      scratch = nil
      marker = nil
      cursor = 0
    }
    let scope = try digest(installation["scope"])
    let key = try digest(installation["key"])
    guard let host = installation["host"] as? Fields, let hash = host["sha256"] as? String,
          (pins["hosts"] as? [String])?.contains(hash) == true,
          let kernel = installation["kernel"] as? Fields, let rootfs = installation["rootfs"] as? Fields,
          let packages = installation["packages"] as? [Fields]
    else { throw WorkspaceError.invalid }
    var privateRoot = root
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try privateRoot.setResourceValues(values)
    let directory = root.appendingPathComponent(scope)
    let objects = directory.appendingPathComponent("objects")
    try verify(host, name: "host", directory: bundledRoot)
    try verify(kernel, name: "kernel", directory: bundledRoot)
    try verify(rootfs, name: "root", directory: bundledRoot)
    if mode == "prepare" || (mode == "execute" && operation?["kind"] as? String == "extend") {
      for asset in packages { try verify(asset, name: nil, directory: objects) }
    }
    let published = mode == "execute" || (mode == "probe" && installation["systemDigest"] != nil)
    let image = directory.appendingPathComponent("installations")
      .appendingPathComponent(key + (published ? "" : ".part"))
      .appendingPathComponent("system.img")
    var systemLength: UInt64 = 0
    if mode != "prepare" {
      let system = try file(image)
      systemLength = try system.seekToEnd()
      files["system"] = system
    }
    var destination = image
    if mode == "execute" {
      let project = try digest(operation?["project"])
      let folder = directory.appendingPathComponent("projects").appendingPathComponent(project)
      destination = folder.appendingPathComponent("project.img")
      let receipt = folder.appendingPathComponent("committed")
      marker = receipt
      if FileManager.default.fileExists(atPath: receipt.path) {
        let data = try file(receipt).read(upToCount: 32)
        guard let data, let text = String(data: data, encoding: .utf8), let length = UInt64(text), length > 0 else {
          throw WorkspaceError.invalid
        }
        cursor = length
      }
    } else if mode == "probe" {
      destination = image.deletingLastPathComponent().appendingPathComponent("probe.img")
      scratch = destination
    }
    let journal = try file(destination, writable: true)
    files["project"] = journal
    guard try journal.seekToEnd() >= cursor else { throw WorkspaceError.invalid }
    try journal.truncate(atOffset: cursor)
    try journal.seek(toOffset: cursor)
    let reuse = mode == "execute" && operation?["kind"] as? String == "run"
    let request: Fields = ["mode": mode, "installation": installation, "operation": operation ?? [:],
                           "systemLength": systemLength, "projectLength": cursor, "reuse": reuse]
    let transport = WorkspaceTransport()
    defer { transport.close() }
    let js = try start(request, host: hash, reuse: reuse, transport: transport)
    let result = try waitForResult(js)
    guard !Thread.current.isCancelled, let length = result["length"] as? NSNumber,
          UInt64(exactly: length) == cursor else { throw WorkspaceError.interrupted }
    let value = result["result"]
    try journal.synchronize()
    guard !Thread.current.isCancelled else { throw WorkspaceError.interrupted }
    if let marker, let output = value as? Fields, output["exitCode"] as? Int == 0 {
      try Data(String(cursor).utf8).write(to: marker, options: .atomic)
      if reuse && result["reusable"] as? Bool == true {
        idle = (host: hash, context: js)
        retainContext = true
      }
    }
    return value is NSNull ? nil : value
  }

  private func start(_ request: Fields, host: String, reuse: Bool,
                     transport: WorkspaceTransport) throws -> JSContext {
    if reuse, let cached = idle, cached.host == host {
      let js = cached.context
      attached = js
      guard let resume = js.objectForKeyedSubscript("workspaceResume"),
            let accepted = resume.call(withArguments: [request]), js.exception == nil,
            accepted.isBoolean else { throw WorkspaceError.engine }
      if accepted.toBool() { return js }
    }
    idle = nil
    guard let bytes = try files["host"]?.readToEnd(), let source = String(data: bytes, encoding: .utf8) else {
      throw WorkspaceError.invalid
    }
    guard let js = JSContext() else { throw WorkspaceError.engine }
    attached = js
    let read: @convention(block) (String, Double, Int) -> JSValue? = { [weak self] name, position, count in
      guard let self, !Thread.current.isCancelled, let context = JSContext.current(),
            context.jsGlobalContextRef == self.attached?.jsGlobalContextRef,
            let offset = Int64(exactly: position), offset >= 0, count >= 0 else { return nil }
      let entropy = name == "entropy"
      let handle = files[name]
      var length = count
      if length == 0, name == "kernel", let file = handle, let end = try? file.seekToEnd() {
        length = Int(clamping: end)
      }
      guard length > 0, length <= (entropy ? 65536 : 32 * 1024 * 1024), let buffer = malloc(length) else { return nil }
      if entropy { arc4random_buf(buffer, length) }
      else if let file = handle, pread(file.fileDescriptor, buffer, length, offset) == length {}
      else { free(buffer); return nil }
      let array = JSObjectMakeArrayBufferWithBytesNoCopy(context.jsGlobalContextRef, buffer, length,
        { bytes, _ in free(bytes) }, nil, nil)
      guard let array else { return nil }
      return JSValue(jsValueRef: array, in: context)
    }
    let write: @convention(block) (Double, JSValue) -> Bool = { [weak self] position, value in
      guard let self, !Thread.current.isCancelled, UInt64(exactly: position) == self.cursor,
            let context = JSContext.current()?.jsGlobalContextRef, context == self.attached?.jsGlobalContextRef,
            let journal = self.files["project"],
            let array = JSValueToObject(context, value.jsValueRef, nil) else { return false }
      let length = JSObjectGetArrayBufferByteLength(context, array, nil)
      guard length > 0, let bytes = JSObjectGetArrayBufferBytesPtr(context, array, nil),
            pwrite(journal.fileDescriptor, bytes, length, Int64(self.cursor)) == length else { return false }
      cursor += UInt64(length)
      return true
    }
    js.setObject(read, forKeyedSubscript: "workspaceRead" as NSString)
    js.setObject(write, forKeyedSubscript: "workspaceWrite" as NSString)
    if request["mode"] as? String == "execute",
       (request["operation"] as? Fields)?["kind"] as? String == "install" {
      transport.bind(js)
    }
    js.evaluateScript(source)
    guard js.exception == nil, let start = js.objectForKeyedSubscript("workspaceStart"), !start.isUndefined
    else { throw WorkspaceError.engine }
    start.call(withArguments: [request])
    guard js.exception == nil else { throw WorkspaceError.engine }
    return js
  }

  private func waitForResult(_ js: JSContext) throws -> Fields {
    guard let tick = js.objectForKeyedSubscript("workspaceTick"), !tick.isUndefined
    else { throw WorkspaceError.engine }
    var nextCollection: TimeInterval = 0
    while !Thread.current.isCancelled {
      let response = autoreleasepool { tick.call(withArguments: [])?.toString() }
      guard js.exception == nil, let response else { throw WorkspaceError.engine }
      if !response.isEmpty {
        guard let data = response.data(using: .utf8), let result = try JSONSerialization.jsonObject(with: data) as? Fields else {
          throw WorkspaceError.engine
        }
        return result
      }
      // JavaScriptCore schedules asynchronous Wasm completions on the owning run loop.
      autoreleasepool {
        let now = ProcessInfo.processInfo.systemUptime
        if now >= nextCollection {
          JSGarbageCollect(js.jsGlobalContextRef)
          nextCollection = now + 0.25
        }
        if CFRunLoopRunInMode(.defaultMode, 0.001, true) == .finished {
          Thread.sleep(forTimeInterval: 0.001)
        }
      }
    }
    throw WorkspaceError.interrupted
  }
}
