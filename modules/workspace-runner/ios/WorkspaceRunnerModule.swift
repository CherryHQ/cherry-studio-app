import Darwin
import ExpoModulesCore
import Foundation
import UIKit

public final class WorkspaceRunnerModule: Module {
  private let worker = WorkspaceWorker()
  private var memoryObserver: NSObjectProtocol?

  public func definition() -> ModuleDefinition {
    Name("WorkspaceRunner")
    Events("onWorkspaceRequest")
    Function("startGit") { (key: String, url: String, headers: [String: String], length: Double) -> Bool in
      self.worker.startGit(key, url, headers, length)
    }
    Function("reply") { (key: String, response: String) in
      self.worker.reply(key, response)
    }

    Function("configuration") { () -> [String: Any]? in
      WorkspaceSession()?.configuration
    }
    Function("memoryInfo") { () -> [String: Int] in
      var sample = ["availableMiB": Int(os_proc_available_memory()) >> 20]
      // Measure the full client separately from the headroom used for VM admission.
      var info = task_vm_info_data_t()
      let capacity = MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size
      var count = mach_msg_type_number_t(capacity)
      let status = withUnsafeMutablePointer(to: &info) { pointer in
        pointer.withMemoryRebound(to: integer_t.self, capacity: capacity) {
          task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
        }
      }
      if status == KERN_SUCCESS { sample["footprintMiB"] = Int(info.phys_footprint >> 20) }
      return sample
    }
    AsyncFunction("prepare") { (id: String, installation: [String: Any], promise: Promise) in
      self.worker.launch(id, "prepare", installation, nil, promise)
    }
    AsyncFunction("probe") { (id: String, installation: [String: Any], promise: Promise) in
      self.worker.launch(id, "probe", installation, nil, promise)
    }
    AsyncFunction("execute") { (id: String, installation: [String: Any], operation: [String: Any], promise: Promise) in
      self.worker.launch(id, "execute", installation, operation, promise) { [weak self] key, request in
        self?.sendEvent("onWorkspaceRequest", ["id": id, "key": key, "request": request])
      }
    }
    Function("cancel") { (id: String) in self.worker.cancel(id) }
    Function("releaseWorkspace") { self.worker.release() }
    OnCreate {
      self.memoryObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: nil
      ) { [weak self] _ in self?.worker.release(reason: "memory") }
    }
    OnDestroy {
      if let observer = self.memoryObserver { NotificationCenter.default.removeObserver(observer) }
      self.worker.release(dispose: true)
    }
  }
}

// JavaScriptCore schedules Wasm completions on its originating thread. Sleep on a
// condition between requests so idle sessions do not pump guest timers.
private final class WorkspaceWorker: @unchecked Sendable {
  private struct Request {
    let id: String
    let mode: String
    let installation: WorkspaceSession.Fields
    let operation: WorkspaceSession.Fields?
    let promise: Promise
    let send: ((String, String) -> Void)?
  }

  private let lock = NSCondition()
  private var thread: Thread?
  private var request: Request?
  private var cancelledBeforeStart: String?
  private var releaseWhenIdle = false
  private var lastRelease: String?
  private var disposed = false
  private var waitingKey: String?
  private var answer: String?
  private var waitingTransport: WorkspaceTransport?

  func startGit(_ key: String, _ url: String, _ headers: [String: String], _ length: Double) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    guard !disposed, waitingKey == key, answer == nil, request?.operation?["connection"] as? String == "git",
          let transport = waitingTransport, transport.git == nil, thread?.isCancelled == false else { return false }
    transport.git = WorkspaceGit(url: url, headers: headers, length: length)
    return transport.git != nil
  }

  func reply(_ key: String, _ value: String) {
    lock.lock()
    defer { lock.unlock() }
    guard key == waitingKey, answer == nil else { return }
    answer = value
    lock.signal()
  }

  private func exchange(_ job: Request, _ message: String, _ transport: WorkspaceTransport) throws -> String {
    guard let send = job.send, job.operation?["connection"] != nil else { throw WorkspaceError.invalid }
    let key = UUID().uuidString
    lock.lock()
    waitingKey = key
    waitingTransport = transport
    lock.unlock()
    send(key, message)
    lock.lock()
    defer {
      waitingKey = nil
      waitingTransport = nil
      answer = nil
      lock.unlock()
    }
    // Bound the wait if the JavaScript listener disappears during a plugin request.
    let deadline = Date(timeIntervalSinceNow: 660)
    while answer == nil && !Thread.current.isCancelled {
      guard lock.wait(until: deadline) else { throw WorkspaceError.unavailable }
    }
    guard let value = answer, !Thread.current.isCancelled else { throw WorkspaceError.interrupted }
    return value
  }

  func cancel(_ id: String) {
    lock.lock()
    defer { lock.unlock() }
    if request?.id == id {
      thread?.cancel()
      lock.signal()
    } else { cancelledBeforeStart = id }
  }

  func release(dispose: Bool = false, reason: String = "explicit") {
    lock.lock()
    defer { lock.unlock() }
    if dispose {
      disposed = true
      thread?.cancel()
    }
    if thread != nil {
      if releaseWhenIdle && reason == "memory" { return }
      releaseWhenIdle = true
      lastRelease = reason
      lock.signal()
    }
  }

  func launch(_ id: String, _ mode: String, _ installation: WorkspaceSession.Fields,
              _ operation: WorkspaceSession.Fields?, _ promise: Promise,
              send: ((String, String) -> Void)? = nil) {
    lock.lock()
    guard request == nil, !disposed, cancelledBeforeStart != id else {
      lock.unlock()
      promise.reject("ERR_WORKSPACE_UNAVAILABLE", "Workspace operation unavailable")
      return
    }
    cancelledBeforeStart = nil
    request = Request(
      id: id, mode: mode, installation: installation, operation: operation, promise: promise, send: send)
    if thread == nil {
      let worker = Thread { self.serve() }
      worker.name = "WorkspaceRunner"
      worker.qualityOfService = .userInitiated
      worker.stackSize = 8 << 20
      thread = worker
      worker.start()
    }
    lock.signal()
    lock.unlock()
  }

  private func serve() {
    var session: WorkspaceSession?
    var checkpointDeadline: Date?
    while true {
      lock.lock()
      while request == nil && !releaseWhenIdle {
        if let deadline = checkpointDeadline {
          if !lock.wait(until: deadline) { break }
        } else {
          lock.wait()
        }
      }
      guard let job = request else {
        releaseWhenIdle = false
        thread = nil
        lock.unlock()
        return
      }
      // Only the backend's post-publication checkpoint can use the outgoing
      // realm. A new command, another warning or an explicit release wins.
      let checkpoint = checkpointDeadline != nil && job.operation?["kind"] as? String == "snapshot"
        && !(job.operation?["manager"] is String)
      let discard = releaseWhenIdle || (checkpointDeadline != nil && !checkpoint)
      checkpointDeadline = nil
      let restart = lastRelease ?? (session?.canResume == true ? "checkpoint" : nil)
      lastRelease = nil
      lock.unlock()

      // A release may race the next dispatch. Never resume the previous realm then.
      if discard { session = nil }
      let result = autoreleasepool {
        Result { () throws -> Any? in
          if session == nil { session = WorkspaceSession() }
          guard !Thread.current.isCancelled, let session else { throw WorkspaceError.unavailable }
          let value = try session.run(job.mode, job.installation, job.operation) {
            try self.exchange(job, $0, $1)
          }
          if let restart, var output = value as? WorkspaceSession.Fields,
             var lifecycle = output["lifecycle"] as? WorkspaceSession.Fields,
             lifecycle["kernel"] as? String != "resumed" {
            lifecycle["restart"] = restart
            output["lifecycle"] = lifecycle
            return output
          }
          return value
        }
      }
      lock.lock()
      request = nil
      let reusable = !Thread.current.isCancelled && session?.canResume == true
      if checkpoint && !releaseWhenIdle {
        releaseWhenIdle = true
        lastRelease = "memory"
      }
      // A transient warning during a long install can be gone by commit. Give
      // the existing 1.5 s idle task one window to seal its new disk cursor,
      // never start work from the warning handler or hold up the user result.
      if reusable, releaseWhenIdle, lastRelease == "memory", !checkpoint,
         case .success(let value) = result, let output = value as? WorkspaceSession.Fields,
         let lifecycle = output["lifecycle"] as? WorkspaceSession.Fields,
         lifecycle["needsSnapshot"] as? Bool == true,
         os_proc_available_memory() >= 384 * 1024 * 1024 {
        checkpointDeadline = Date(timeIntervalSinceNow: 3)
      }
      let keep = reusable && (!releaseWhenIdle || checkpointDeadline != nil)
      releaseWhenIdle = false
      if !keep { thread = nil }
      lock.unlock()
      switch result {
      case .success(let value): job.promise.resolve(value)
      case .failure: job.promise.reject("ERR_WORKSPACE_OPERATION", "Workspace operation failed")
      }
      if !keep { return }
      session?.collectIdle()
    }
  }
}
