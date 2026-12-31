import Darwin
import Foundation
import JavaScriptCore
import Network

// A connection belongs to a single foreground command. The guest supplies TLS.
// Waits block only the engine thread. Receive at most one chunk ahead of guest consumption.
private final class WorkspaceSocket {
  private let connection: NWConnection
  private let lock = NSLock()
  private var input: Data?
  private var reading = false
  private var eof = false
  private var ready = false

  init(_ address: IPv4Address, port: NWEndpoint.Port) {
    connection = NWConnection(host: .ipv4(address), port: port, using: .tcp)
  }

  private func wait(_ semaphore: DispatchSemaphore) -> Bool {
    let deadline = DispatchTime.now() + 15
    while !Thread.current.isCancelled && DispatchTime.now() < deadline {
      if semaphore.wait(timeout: .now() + .milliseconds(100)) == .success { return true }
    }
    close()
    return false
  }

  func open() -> Bool {
    let event = DispatchSemaphore(value: 0)
    connection.stateUpdateHandler = { [weak self] state in
      guard let self else { return }
      switch state {
      case .ready, .failed, .cancelled:
        self.lock.lock()
        if case .ready = state { self.ready = true }
        else { self.eof = true }
        self.lock.unlock()
        event.signal()
      default: break
      }
    }
    connection.start(queue: DispatchQueue.global(qos: .utility))
    guard wait(event) else { return false }
    lock.lock()
    defer { lock.unlock() }
    return ready && !eof
  }

  func receive() -> Data? {
    lock.lock()
    defer { lock.unlock() }
    // Re-arm while returning this chunk, without waiting for another guest poll.
    let available = input
    input = nil
    if eof { return available }
    if !reading {
      reading = true
      connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { [weak self] data, _, complete, error in
        guard let self else { return }
        self.lock.lock()
        self.reading = false
        self.input = data
        self.eof = self.eof || complete || error != nil
        self.lock.unlock()
      }
    }
    return available ?? Data()
  }

  func send(_ bytes: Data) -> Bool {
    let done = DispatchSemaphore(value: 0)
    connection.send(content: bytes, completion: .contentProcessed { [weak self] error in
      if error != nil, let self {
        self.lock.lock()
        self.eof = true
        self.lock.unlock()
      }
      done.signal()
    })
    guard wait(done) else { return false }
    lock.lock()
    defer { lock.unlock() }
    return !eof
  }

  func end() { connection.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .idempotent) }
  func close() { connection.cancel() }
}

final class WorkspaceTransport {
  var git: WorkspaceGit?
  private var sockets: [Int: WorkspaceSocket] = [:]
  private var sequence = 0

  func close() {
    git?.close()
    git = nil
    for socket in sockets.values { socket.close() }
    sockets.removeAll()
  }

  func bind(_ js: JSContext) {
    let lookup: @convention(block) (String) -> String = { host in
      guard !Thread.current.isCancelled else { return "" }
      var hints = addrinfo()
      hints.ai_family = AF_INET
      hints.ai_socktype = SOCK_STREAM
      var result: UnsafeMutablePointer<addrinfo>?
      guard getaddrinfo(host, nil, &hints, &result) == 0, let first = result else { return "" }
      defer { freeaddrinfo(first) }
      var addresses: [String] = []
      var cursor = result
      while let entry = cursor?.pointee {
        var text = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
        if getnameinfo(entry.ai_addr, entry.ai_addrlen, &text, socklen_t(INET_ADDRSTRLEN), nil, 0, NI_NUMERICHOST) == 0 {
          addresses.append(String(cString: text))
        }
        cursor = entry.ai_next
      }
      return addresses.joined(separator: ",")
    }
    let open: @convention(block) (String, Int) -> Int = { [self] host, number in
      guard !Thread.current.isCancelled, let address = IPv4Address(host), number > 0,
            let raw = UInt16(exactly: number), let port = NWEndpoint.Port(rawValue: raw) else { return 0 }
      let socket = WorkspaceSocket(address, port: port)
      guard socket.open() else { socket.close(); return 0 }
      sequence += 1
      sockets[sequence] = socket
      return sequence
    }
    let send: @convention(block) (Int, JSValue) -> Bool = { [self] id, value in
      guard let context = JSContext.current()?.jsGlobalContextRef,
            let array = JSValueToObject(context, value.jsValueRef, nil) else { return false }
      let length = JSObjectGetArrayBufferByteLength(context, array, nil)
      guard let bytes = JSObjectGetArrayBufferBytesPtr(context, array, nil) else { return false }
      let data = Data(bytes: bytes, count: length)
      return (id == -1 ? git?.send(data) : sockets[id]?.send(data)) ?? false
    }
    let receive: @convention(block) (Int) -> JSValue? = { [self] id in
      guard let data = id == -1 ? git?.receive() : sockets[id]?.receive(), let context = JSContext.current(),
            let bytes = malloc(max(data.count, 1)) else { return nil }
      data.copyBytes(to: bytes.assumingMemoryBound(to: UInt8.self), count: data.count)
      let array = JSObjectMakeArrayBufferWithBytesNoCopy(context.jsGlobalContextRef, bytes, data.count,
        { buffer, _ in free(buffer) }, nil, nil)
      guard let array else { return nil }
      return JSValue(jsValueRef: array, in: context)
    }
    let end: @convention(block) (Int) -> Void = { [self] id in sockets[id]?.end() }
    let closeSocket: @convention(block) (Int) -> Void = { [self] id in
      if id == -1 {
        git?.close()
        git = nil
      } else { sockets.removeValue(forKey: id)?.close() }
    }
    js.setObject(lookup, forKeyedSubscript: "workspaceLookup" as NSString)
    js.setObject(open, forKeyedSubscript: "workspaceOpen" as NSString)
    js.setObject(send, forKeyedSubscript: "workspaceSend" as NSString)
    js.setObject(receive, forKeyedSubscript: "workspaceReceive" as NSString)
    js.setObject(end, forKeyedSubscript: "workspaceEnd" as NSString)
    js.setObject(closeSocket, forKeyedSubscript: "workspaceClose" as NSString)
  }
}
