import ExpoModulesCore
import NativeShell
import UIKit

public final class NshTranscriptModule: Module {
  public func definition() -> ModuleDefinition {
    Name("NshTranscript")

    View(NshTranscriptView.self) {
      Events("onTranscript", "onFailure")
      Prop("packet") { (view: NshTranscriptView, packet: String) in
        view.receive(packet)
      }
    }
  }
}

final class NshTranscriptView: ExpoView {
  private let onTranscript = EventDispatcher()
  private let onFailure = EventDispatcher()
  private var renderer: NshAppView?

  func receive(_ packet: String) {
    if let renderer {
      renderer.send("patch", packet)
      return
    }

    guard let resources = Bundle.main.url(forResource: "CherryNshTranscript", withExtension: "bundle"),
          let url = Bundle(url: resources)?.url(forResource: "bundle", withExtension: "nshc") else {
      fail()
      return
    }

    let app = NshAppView(frame: bounds)
    app.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    clipsToBounds = true
    addSubview(app)
    renderer = app
    app.onError = { [weak self] _ in self?.fail() }
    app.handle("transcript") { [weak self] value, _ in
      if let event = value as? String { self?.onTranscript(["data": event]) }
    }

    do {
      try app.grantCapabilities(#"{"host":["transcript"]}"#)
      app.params = ["initial": packet]
      try app.loadBundle(at: url)
    } catch {
      fail()
    }
  }

  private func fail() {
    // The first prop can arrive before Fabric has attached the event emitter.
    DispatchQueue.main.async { [weak self] in self?.onFailure() }
  }
}
