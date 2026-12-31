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
  private var imageOwner = ""
  private var verifiedImages: [String: ImageStamp] = [:]
  private var cursor: UInt64 = 0
  private var marker: URL?
  private var snapshot: WorkspaceSnapshot?
  private var sources: [String]?
  private var exchange: URL?
  private var compactImage: URL?
  private var currentFile: String?
  private var scratch: URL?
  private var idle: (host: String, context: JSContext, transport: WorkspaceTransport)?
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
    info["environmentVersion"] = 1
    info["projectProtocol"] = 3
    info["verifiesImages"] = true
    info["snapshotVersion"] = 1
    info["privateRoot"] = root.absoluteString
    info["bundledRoot"] = bundledRoot.absoluteString
    info["fingerprint"] = ProcessInfo.processInfo.operatingSystemVersionString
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
    guard descriptor >= 0 else {
      if errno == ENOENT { throw CocoaError(.fileReadNoSuchFile) }
      throw WorkspaceError.invalid
    }
    let file = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    var status = stat()
    guard fstat(descriptor, &status) == 0, (status.st_mode & S_IFMT) == S_IFREG, status.st_nlink == 1 else {
      throw WorkspaceError.invalid
    }
    return file
  }

  // Compare the open descriptor, including change time, before reusing a digest.
  // Only immutable images in this live session are eligible. Archives are single-use.
  private struct ImageStamp: Equatable {
    let identity: String
    let status: stat

    init(_ identity: String, _ file: FileHandle) throws {
      self.identity = identity
      var value = stat()
      guard fstat(file.fileDescriptor, &value) == 0 else { throw WorkspaceError.invalid }
      status = value
    }

    static func == (lhs: ImageStamp, rhs: ImageStamp) -> Bool {
      let a = lhs.status, b = rhs.status
      return lhs.identity == rhs.identity && a.st_dev == b.st_dev && a.st_ino == b.st_ino &&
        a.st_size == b.st_size && a.st_mtimespec.tv_sec == b.st_mtimespec.tv_sec &&
        a.st_mtimespec.tv_nsec == b.st_mtimespec.tv_nsec &&
        a.st_ctimespec.tv_sec == b.st_ctimespec.tv_sec &&
        a.st_ctimespec.tv_nsec == b.st_ctimespec.tv_nsec
    }
  }

  private func verify(_ asset: Fields, name: String?, directory: URL) throws {
    let hash = try digest(asset["sha256"])
    let object = try file(directory.appendingPathComponent(hash))
    // Expo can bridge JS numbers as Double. Reject booleans and lossy conversions.
    guard let bytes = asset["bytes"] as? NSNumber, CFGetTypeID(bytes) != CFBooleanGetTypeID(),
          let count = UInt64(exactly: bytes), count > 0, try object.seekToEnd() == count else {
      throw WorkspaceError.invalid
    }
    try verifyContents(object, hash: hash, name: name)
    files[name ?? hash] = object
  }

  private func verifyContents(_ object: FileHandle, hash: String, name: String?) throws {
    try object.seek(toOffset: 0)
    let before = try name.map { _ in try ImageStamp(imageOwner + hash, object) }
    if let name, let before, verifiedImages[name] == before { return }
    var sha = SHA256()
    while let data = try autoreleasepool(invoking: { try object.read(upToCount: 512 * 1024) }), !data.isEmpty {
      if Thread.current.isCancelled { throw WorkspaceError.interrupted }
      sha.update(data: data)
    }
    guard sha.finalize().map({ String(format: "%02x", $0) }).joined() == hash else {
      throw WorkspaceError.invalid
    }
    if let name, let before {
      guard try ImageStamp(imageOwner + hash, object) == before else { throw WorkspaceError.invalid }
      verifiedImages[name] = before
    }
    try object.seek(toOffset: 0)
  }

  private func projectFile(_ name: String) throws -> FileHandle {
    if currentFile == name, let cached = files[name] { return cached }
    if let currentFile { try files.removeValue(forKey: currentFile)?.close() }
    currentFile = nil
    guard let slot = Int(name.dropFirst(7)), slot >= 0 else { throw WorkspaceError.invalid }
    let url: URL
    let source = name.hasPrefix("source:")
    if source {
      guard let sources, sources.indices.contains(slot),
            let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
      else { throw WorkspaceError.invalid }
      let key = sources[slot]
      guard !key.utf8.contains(0),
            key.split(separator: "/", omittingEmptySubsequences: false).allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." })
      else { throw WorkspaceError.invalid }
      let base = documents.resolvingSymlinksInPath()
      url = base.appendingPathComponent(key, isDirectory: false)
      guard url.path.hasPrefix(base.path + "/"), url.deletingLastPathComponent().path.hasSuffix("/Data/Files"),
            url.lastPathComponent.range(of: #"^[a-fA-F0-9-]{36}(\.[^/]+)?$"#, options: .regularExpression) != nil
      else { throw WorkspaceError.invalid }
    } else if let compactImage {
      guard name == "staged:0" else { throw WorkspaceError.invalid }
      url = compactImage
      scratch = compactImage
    } else {
      guard name.hasPrefix("staged:"), let exchange else { throw WorkspaceError.invalid }
      url = exchange.appendingPathComponent(String(slot))
    }
    let handle = try file(url, writable: !source)
    files[name] = handle
    currentFile = name
    return handle
  }

  func run(_ mode: String, _ installation: Fields, _ operation: Fields?,
           exchangeRequest: (String, WorkspaceTransport) throws -> String) throws -> Any? {
    var operation = operation
    var retainContext = false
    defer {
      attached = nil
      if !retainContext {
        idle = nil
        verifiedImages.removeAll()
      }
      for file in files.values { try? file.close() }
      files.removeAll()
      sources = nil
      exchange = nil
      compactImage = nil
      currentFile = nil
      if let scratch { try? FileManager.default.removeItem(at: scratch) }
      scratch = nil
      marker = nil
      snapshot = nil
      cursor = 0
    }
    let scope = try digest(installation["scope"])
    let key = try digest(installation["key"])
    imageOwner = scope + key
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
      if published {
        try verifyContents(system, hash: digest(installation["systemDigest"]), name: "system")
      }
      files["system"] = system
    }
    var destination = image
    if mode == "execute" {
      let project = try digest(operation?["project"])
      let folder = directory.appendingPathComponent("projects").appendingPathComponent(project)
      destination = folder.appendingPathComponent("project.img")
      snapshot = WorkspaceSnapshot(folder: folder)
      if var mount = operation?["mount"] as? Fields {
        guard operation?["kind"] as? String == "run",
              let list = mount.removeValue(forKey: "sources") as? [String],
              let entries = mount["entries"] as? [Fields], entries.count == list.count
        else { throw WorkspaceError.invalid }
        sources = list
        operation?["mount"] = mount
        if mount["writable"] as? Bool == true {
          exchange = folder.appendingPathComponent("exchange")
        }
      }
      if operation?["compact"] as? Bool == true {
        if let mount = operation?["mount"] as? Fields, mount["detached"] as? Bool != true {
          throw WorkspaceError.invalid
        }
        compactImage = folder.appendingPathComponent("compact.img")
      }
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
    let kind = operation?["kind"] as? String
    let reuse = mode == "execute" && (kind == "run" || kind == "install" || kind == "snapshot")
    if reuse {
      // Expo's [String: Any] bridge delivers JavaScript numbers as Double.
      guard let version = operation?["environmentVersion"] as? NSNumber,
            CFGetTypeID(version) != CFBooleanGetTypeID(), Int(exactly: version) == 1
      else { throw WorkspaceError.invalid }
    }
    let request: Fields = ["mode": mode, "installation": installation, "operation": operation ?? [:],
                           "systemLength": systemLength, "projectLength": cursor, "reuse": reuse]
    // JavaScriptCore retains the bound callbacks when a warm kernel resumes.
    let transport = idle?.transport ?? WorkspaceTransport()
    defer { transport.close() }
    let js = try start(request, host: hash, reuse: reuse, transport: transport)
    let result = try waitForResult(js) { message in
      if message == "git-response" {
        guard let git = transport.git else { throw WorkspaceError.invalid }
        return try exchangeRequest(git.head(), transport)
      }
      return try exchangeRequest(message, transport)
    }
    if reuse, result["error"] as? String == "operation", let message = result["message"] as? String {
      return ["exitCode": NSNull(), "stdout": "", "stderr": message, "changes": [Fields]()] as Fields
    }
    guard !Thread.current.isCancelled, let length = result["length"] as? NSNumber,
          UInt64(exactly: length) == cursor else { throw WorkspaceError.interrupted }
    var value = result["result"]
    if sources != nil, !((value as? Fields)?["changes"] is [Fields]) { throw WorkspaceError.invalid }
    guard !reuse || result["environmentVersion"] as? Int == 1 else { throw WorkspaceError.invalid }
    try journal.synchronize()
    guard !Thread.current.isCancelled else { throw WorkspaceError.interrupted }
    if let marker, let output = value as? Fields, output["exitCode"] as? Int == 0 {
      let compact = output["compaction"] as? Fields
      let coupled = (operation?["mount"] as? Fields)?["deferCommit"] as? Bool == true
      let changed = (output["changes"] as? [Fields])?.isEmpty == false
      if (coupled && changed) || (compact != nil && (coupled || compactImage != nil)) {
        if let compact {
          guard let slot = compact["slot"] as? Int, let count = compact["length"] as? NSNumber,
                let size = UInt64(exactly: count), size < cursor else { throw WorkspaceError.invalid }
          let packed = try projectFile("staged:" + String(slot))
          guard try packed.seekToEnd() == size else { throw WorkspaceError.invalid }
          try packed.synchronize()
          scratch = nil // Publication now owns the completed image.
        }
        // Only the library transaction can publish a coupled checkpoint.
        var candidate = output
        candidate["pendingLength"] = cursor
        value = candidate
      } else {
        try Data(String(cursor).utf8).write(to: marker, options: .atomic)
        if kind == "snapshot" { snapshot?.publish() }
      }
      if reuse && result["reusable"] as? Bool == true {
        idle = (host: hash, context: js, transport: transport)
        retainContext = true
      }
    }
    return value is NSNull ? nil : value
  }

  private func start(_ request: Fields, host: String, reuse: Bool,
                     transport: WorkspaceTransport) throws -> JSContext {
    // A retained host can predate connections and silently run the command without one.
    func requireConnectionSupport(_ js: JSContext) throws {
      guard let mode = (request["operation"] as? Fields)?["connection"] as? String else { return }
      guard js.objectForKeyedSubscript("workspaceReply")?.isUndefined == false,
            mode != "git" || js.objectForKeyedSubscript("workspaceGitStream")?.toBool() == true
      else { throw WorkspaceError.unavailable }
    }
    if reuse, let cached = idle, cached.host == host {
      let js = cached.context
      attached = js
      try requireConnectionSupport(js)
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
      let handle = name.hasPrefix("source:") || name.hasPrefix("staged:")
        ? (try? self.projectFile(name)) : self.files[name]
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
    let resize: @convention(block) (Int, Double) -> Bool = { [weak self] slot, size in
      guard let self, !Thread.current.isCancelled, let count = UInt64(exactly: size),
            let context = JSContext.current()?.jsGlobalContextRef, context == self.attached?.jsGlobalContextRef,
            let target = try? self.projectFile("staged:" + String(slot)) else { return false }
      do { try target.truncate(atOffset: count); return true } catch { return false }
    }
    let stage: @convention(block) (Int, Double, JSValue) -> Bool = { [weak self] slot, offset, value in
      guard let self, !Thread.current.isCancelled, let position = Int64(exactly: offset), position >= 0,
            let context = JSContext.current()?.jsGlobalContextRef, context == self.attached?.jsGlobalContextRef,
            let target = try? self.projectFile("staged:" + String(slot)),
            let array = JSValueToObject(context, value.jsValueRef, nil) else { return false }
      let length = JSObjectGetArrayBufferByteLength(context, array, nil)
      guard length > 0, let bytes = JSObjectGetArrayBufferBytesPtr(context, array, nil) else { return false }
      return pwrite(target.fileDescriptor, bytes, length, position) == length
    }
    let sourceSize: @convention(block) (Int) -> Double = { [weak self] slot in
      guard let self, !Thread.current.isCancelled,
            let context = JSContext.current()?.jsGlobalContextRef, context == self.attached?.jsGlobalContextRef
      else { return -1 }
      // Workspace reads use pread, independent of this file position.
      do { return Double(try self.projectFile("source:" + String(slot)).seekToEnd()) }
      catch CocoaError.fileReadNoSuchFile { return -2 }
      catch { return -1 }
    }
    let info: @convention(block) () -> String = { [weak self] in
      guard let self, let snapshot = self.snapshot, let context = JSContext.current(),
            context.jsGlobalContextRef == self.attached?.jsGlobalContextRef else { return "" }
      return (try? snapshot.info(open: self.file)) ?? ""
    }
    let load: @convention(block) (JSValue, String) -> Bool = { [weak self] value, pages in
      guard let self, let snapshot = self.snapshot, let bytes = self.snapshotBuffer(value) else { return false }
      return (try? snapshot.load(bytes, pages: pages)) == true
    }
    let save: @convention(block) (String, JSValue, String) -> Bool = { [weak self] metadata, value, pages in
      guard let self, let snapshot = self.snapshot, let bytes = self.snapshotBuffer(value) else { return false }
      return (try? snapshot.save(metadata, bytes, pages: pages, open: self.file)) == true
    }
    let headroom: @convention(block) () -> Double = { Double(os_proc_available_memory()) }
    js.setObject(headroom, forKeyedSubscript: "workspaceSnapshotHeadroom" as NSString)
    js.setObject(info, forKeyedSubscript: "workspaceSnapshotInfo" as NSString)
    js.setObject(load, forKeyedSubscript: "workspaceLoadSnapshot" as NSString)
    js.setObject(save, forKeyedSubscript: "workspaceSaveSnapshot" as NSString)
    js.setObject(sourceSize, forKeyedSubscript: "workspaceSourceSize" as NSString)
    js.setObject(resize, forKeyedSubscript: "workspaceResize" as NSString)
    js.setObject(stage, forKeyedSubscript: "workspaceStage" as NSString)
    js.setObject(read, forKeyedSubscript: "workspaceRead" as NSString)
    js.setObject(write, forKeyedSubscript: "workspaceWrite" as NSString)
    if reuse { transport.bind(js) }
    js.evaluateScript(source)
    guard js.exception == nil, let start = js.objectForKeyedSubscript("workspaceStart"), !start.isUndefined
    else { throw WorkspaceError.engine }
    try requireConnectionSupport(js)
    start.call(withArguments: [request])
    guard js.exception == nil else { throw WorkspaceError.engine }
    return js
  }

  private func snapshotBuffer(_ value: JSValue) -> UnsafeMutableRawBufferPointer? {
    guard !Thread.current.isCancelled, let context = JSContext.current()?.jsGlobalContextRef,
          context == attached?.jsGlobalContextRef,
          let array = JSValueToObject(context, value.jsValueRef, nil) else { return nil }
    let count = JSObjectGetArrayBufferByteLength(context, array, nil)
    guard count > 0, let bytes = JSObjectGetArrayBufferBytesPtr(context, array, nil) else { return nil }
    return UnsafeMutableRawBufferPointer(start: bytes, count: count)
  }

  func collectIdle() {
    if let context = idle?.context { JSGarbageCollect(context.jsGlobalContextRef) }
  }

  private func waitForResult(_ js: JSContext, _ exchangeRequest: (String) throws -> String) throws -> Fields {
    guard let tick = js.objectForKeyedSubscript("workspaceTick"), !tick.isUndefined
    else { throw WorkspaceError.engine }
    var nextCollection: TimeInterval = 0
    while !Thread.current.isCancelled {
      let response = autoreleasepool { tick.call(withArguments: [])?.toString() }
      guard js.exception == nil, let response else { throw WorkspaceError.engine }
      if response.first == "@" {
        guard let reply = js.objectForKeyedSubscript("workspaceReply"), !reply.isUndefined else {
          throw WorkspaceError.engine
        }
        try autoreleasepool {
          let value = try exchangeRequest(String(response.dropFirst()))
          reply.call(withArguments: [value])
        }
        guard js.exception == nil else { throw WorkspaceError.engine }
        continue
      }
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
