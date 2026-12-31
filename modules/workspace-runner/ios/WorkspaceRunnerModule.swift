import ExpoModulesCore
import Foundation

public final class WorkspaceRunnerModule: Module {
  private let lock = NSLock()
  private var active: (id: String, thread: Thread)?
  private var cancelledBeforeStart: String?
  private var disposed = false

  public func definition() -> ModuleDefinition {
    Name("WorkspaceRunner")

    Function("configuration") { () -> [String: Any]? in
      WorkspaceSession()?.configuration
    }
    AsyncFunction("prepare") { (id: String, installation: [String: Any], promise: Promise) in
      self.launch(id, "prepare", installation, nil, promise)
    }
    AsyncFunction("probe") { (id: String, installation: [String: Any], promise: Promise) in
      self.launch(id, "probe", installation, nil, promise)
    }
    AsyncFunction("execute") { (id: String, installation: [String: Any], operation: [String: Any], promise: Promise) in
      self.launch(id, "execute", installation, operation, promise)
    }
    Function("cancel") { (id: String) in
      self.lock.lock()
      defer { self.lock.unlock() }
      if self.active?.id == id { self.active?.thread.cancel() }
      else { self.cancelledBeforeStart = id }
    }
    OnDestroy {
      self.lock.lock()
      self.disposed = true
      self.active?.thread.cancel()
      self.lock.unlock()
    }
  }

  // The backend serializes operations. A synchronous cancel may beat the Expo async dispatch.
  private func launch(_ id: String, _ mode: String, _ installation: [String: Any],
                      _ operation: [String: Any]?, _ promise: Promise) {
    lock.lock()
    guard active == nil, !disposed, cancelledBeforeStart != id else {
      lock.unlock()
      promise.reject("ERR_WORKSPACE_UNAVAILABLE", "Workspace operation unavailable")
      return
    }
    cancelledBeforeStart = nil
    let thread = Thread {
      let result = Result {
        guard !Thread.current.isCancelled, let session = WorkspaceSession() else { throw WorkspaceError.unavailable }
        return try session.run(mode, installation, operation)
      }
      self.lock.lock()
      self.active = nil
      self.lock.unlock()
      switch result {
      case .success(let value): promise.resolve(value)
      case .failure: promise.reject("ERR_WORKSPACE_OPERATION", "Workspace operation failed")
      }
    }
    thread.name = "WorkspaceRunner"
    thread.qualityOfService = .userInitiated
    thread.stackSize = 8 << 20
    active = (id, thread)
    thread.start()
    lock.unlock()
  }
}
