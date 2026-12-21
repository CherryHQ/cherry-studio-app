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
    View(NshMessageView.self) {
      Prop("messageId") { (view: NshMessageView, id: String) in
        view.messageId = id
      }
    }
  }
}

final class NshTranscriptView: ExpoView {
  private let onTranscript = EventDispatcher()
  private let onFailure = EventDispatcher()
  private var renderer: NshAppView?
  // Fabric owns the React children. NSH owns their physical slots, which can be recycled
  // independently and in a different order than the React tree.
  private let slots = NSHashTable<MessageSlot>.weakObjects()
  fileprivate var messages: [String: NshMessageView] = [:]

  override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    guard let child = childComponentView as? NshMessageView else { return fail() }
    messages[child.messageId] = child
    slots.allObjects.first { $0.messageId == child.messageId }?.attach(child)
  }

  override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    guard let child = childComponentView as? NshMessageView else { return }
    if messages[child.messageId] === child { messages.removeValue(forKey: child.messageId) }
    child.removeFromSuperview()
  }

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
    app.register(component: "cherry.message") { [weak self] context in
      let slot = MessageSlot(context: context, reader: self)
      self?.slots.add(slot)
      return slot
    }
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

// Yoga lays this view out with an unconstrained height. Never resize it to the slot's
// previous bounds or an expanding card would be stuck at its old height.
final class NshMessageView: ExpoView {
  var messageId = ""

  override func layoutSubviews() {
    super.layoutSubviews()
    (superview as? MessageSlot)?.measure(bounds.height)
  }
}

private final class MessageSlot: UIView, NshComponent {
  private let context: NshComponentContext
  private weak var reader: NshTranscriptView?
  private var measuredHeight: CGFloat = 0
  private(set) var messageId: String?
  var view: UIView { self }

  init(context: NshComponentContext, reader: NshTranscriptView?) {
    self.context = context
    self.reader = reader
    super.init(frame: .zero)
    clipsToBounds = true
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError() }

  func setProp(_ name: String, _ value: Any?) {
    guard name == "messageId" else { return }
    let id = value as? String
    guard id != messageId else { return }
    subviews.first?.removeFromSuperview()
    messageId = id
    measuredHeight = 0
    if let id, let child = reader?.messages[id] { attach(child) }
  }

  func attach(_ child: NshMessageView) {
    guard child.superview !== self else { return }
    addSubview(child)
    measure(child.bounds.height)
  }

  func measure(_ height: CGFloat) {
    guard let messageId, height > 0, measuredHeight != height else { return }
    measuredHeight = height
    context.emit("sizeChange", ["messageId": messageId, "height": height])
  }
}
