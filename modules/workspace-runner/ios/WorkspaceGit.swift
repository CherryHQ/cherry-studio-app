import Foundation

// One request, one bound upload pipe and one outstanding download block. Only the
// workspace thread and the session's private delegate queue ever wait for each other.
final class WorkspaceGit: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let condition = NSCondition()
  private var input: InputStream?
  private var output: OutputStream?
  private var session: URLSession?
  private var response: HTTPURLResponse?
  private var block: Data?
  private var failure: Int?
  private var done = false

  init?(url: String, headers: [String: String], length: Double) {
    guard let target = URL(string: url), target.scheme == "https", target.host == "github.com",
          target.port == nil, let count = Int64(exactly: length) else { return nil }
    super.init()
    var request = URLRequest(url: target)
    request.allHTTPHeaderFields = headers
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieStorage = nil
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForRequest = 120
    let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
    self.session = session
    if headers["Content-Type"] != nil {
      request.httpMethod = "POST"
      if count >= 0 { request.setValue(String(count), forHTTPHeaderField: "Content-Length") }
      Stream.getBoundStreams(withBufferSize: 65536, inputStream: &input, outputStream: &output)
      output?.open()
      session.uploadTask(withStreamedRequest: request).resume()
    } else {
      session.dataTask(with: request).resume()
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask,
                  needNewBodyStream completionHandler: @escaping (InputStream?) -> Void) {
    // Hand out the pipe exactly once. Never replay a push.
    let stream = input
    input = nil
    completionHandler(stream)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    condition.lock()
    self.response = response as? HTTPURLResponse
    condition.broadcast()
    condition.unlock()
    completionHandler(.allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard !data.isEmpty else { return }
    condition.lock()
    defer { condition.unlock() }
    while block != nil && !done { condition.wait() }
    guard !done else { return }
    block = data
    condition.broadcast()
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    condition.lock()
    if let error { failure = (error as? URLError)?.code == .timedOut ? -1 : 0 }
    done = true
    condition.broadcast()
    condition.unlock()
  }

  func send(_ bytes: Data) -> Bool {
    guard let output else { return false }
    return bytes.withUnsafeBytes { raw in
      guard let base = raw.bindMemory(to: UInt8.self).baseAddress else { return false }
      var offset = 0
      var deadline = ProcessInfo.processInfo.systemUptime + 120
      while offset < bytes.count {
        if Thread.current.isCancelled { return false }
        if !output.hasSpaceAvailable {
          condition.lock()
          let stopped = done || response != nil
          if ProcessInfo.processInfo.systemUptime >= deadline { failure = -1 }
          let failed = failure != nil
          condition.unlock()
          if stopped || failed { return false }
          Thread.sleep(forTimeInterval: 0.001)
          continue
        }
        let n = output.write(base.advanced(by: offset), maxLength: bytes.count - offset)
        if n <= 0 {
          condition.lock()
          if failure == nil { failure = 0 }
          condition.unlock()
          return false
        }
        offset += n
        deadline = ProcessInfo.processInfo.systemUptime + 120
      }
      return true
    }
  }

  func head() throws -> String {
    output?.close()
    output = nil
    condition.lock()
    defer { condition.unlock() }
    while response == nil && failure == nil && !done && !Thread.current.isCancelled {
      _ = condition.wait(until: Date(timeIntervalSinceNow: 0.1))
    }
    let status = failure ?? response?.statusCode ?? 0
    let type = response?.value(forHTTPHeaderField: "Content-Type") ?? ""
    let data = try JSONSerialization.data(withJSONObject: ["status": status, "type": type])
    return String(decoding: data, as: UTF8.self)
  }

  // nil signals a clean EOF. An empty block asks the host to abort and report the failure.
  func receive() -> Data? {
    condition.lock()
    defer { condition.unlock() }
    while block == nil && !done && !Thread.current.isCancelled {
      _ = condition.wait(until: Date(timeIntervalSinceNow: 0.1))
    }
    guard let bytes = block else { return failure == nil && done ? nil : Data() }
    let count = min(bytes.count, 65536)
    block = bytes.count == count ? nil : bytes.dropFirst(count)
    condition.broadcast()
    return bytes.prefix(count)
  }

  func close() {
    condition.lock()
    done = true
    block = nil
    condition.broadcast()
    condition.unlock()
    output?.close()
    session?.invalidateAndCancel()
    session = nil
  }
}
