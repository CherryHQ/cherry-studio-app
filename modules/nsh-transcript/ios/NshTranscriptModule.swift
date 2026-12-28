import ExpoModulesCore
import NativeShell
import UIKit

public final class NshTranscriptModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NshTranscript")

    Class(TranscriptSession.self) {
      Constructor { TranscriptSession() }
    }

    View(NshTranscriptView.self) {
      Events("onTranscript", "onFailure")
      Prop("session") { (view: NshTranscriptView, session: TranscriptSession) in view.session = session }
      Prop("packet") { (view: NshTranscriptView, packet: String) in view.packet = packet }
      OnViewDidUpdateProps { (view: NshTranscriptView) in view.flush() }
    }
  }
}

final class NshTranscriptView: ExpoView {
  fileprivate let onTranscript = EventDispatcher()
  fileprivate let onFailure = EventDispatcher()
  fileprivate var session: TranscriptSession?
  fileprivate var packet: String?
  private var attached = false

  func flush() {
    guard let session, let packet else { return }
    self.packet = nil
    if attached && session.reader !== self { return }
    clipsToBounds = true
    attached = true
    session.receive(packet, from: self)
  }
}

// The page owns the renderer. Only its current React host can send updates or receive events.
final class TranscriptSession: SharedObject, @unchecked Sendable {
  @MainActor fileprivate weak var reader: NshTranscriptView?
  @MainActor private var renderer: NshAppView?

  override func sharedObjectDidRelease() {
    DispatchQueue.main.async { [self] in
      reader = nil
      renderer?.removeFromSuperview()
      renderer = nil
    }
  }

  @MainActor func receive(_ packet: String, from view: NshTranscriptView) {
    let switching = reader !== view
    reader = view
    if let renderer {
      if switching {
        renderer.removeFromSuperview()
        renderer.frame = view.bounds
        view.addSubview(renderer)
      }
      renderer.send(switching ? "window" : "patch", packet)
      return
    }

    guard let resources = Bundle.main.url(forResource: "CherryNshTranscript", withExtension: "bundle"),
          let url = Bundle(url: resources)?.url(forResource: "bundle", withExtension: "nshc") else {
      fail()
      return
    }

    let app = NshAppView(frame: view.bounds)
    app.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(app)
    renderer = app
    app.onError = { [weak self] _ in self?.fail() }
    app.handle("transcript") { [weak self] value, _ in
      if let event = value as? String { self?.reader?.onTranscript(["data": event]) }
    }

    do {
      try app.grantCapabilities(#"{"host":["transcript"]}"#)
      app.params = ["initial": packet]
      try app.loadBundle(at: url)
    } catch {
      fail()
    }
  }

  @MainActor private func fail() {
    // The first prop can arrive before Fabric has attached the event emitter.
    DispatchQueue.main.async { [weak reader] in reader?.onFailure() }
  }
}
