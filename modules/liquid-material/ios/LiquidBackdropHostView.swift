import ExpoModulesCore
import UIKit

/// Weak registry connecting a `LiquidBackdropHostView` to sibling `LiquidScrollEdgeEffectView`
/// overlays by a stable React `backdropId`, avoiding Fabric view-tag lookup races.
internal final class LiquidBackdropRegistry {
  static let shared = LiquidBackdropRegistry()

  private final class WeakHost {
    weak var host: LiquidBackdropHostView?
    init(_ host: LiquidBackdropHostView) { self.host = host }
  }

  private final class WeakConsumer {
    weak var view: LiquidScrollEdgeEffectView?
    init(_ view: LiquidScrollEdgeEffectView) { self.view = view }
  }

  private var hosts: [String: WeakHost] = [:]
  private var consumers: [String: [WeakConsumer]] = [:]

  func registerHost(_ host: LiquidBackdropHostView, id: String) {
    hosts[id] = WeakHost(host)
    notifyConsumers(for: id, scrollView: host.resolvedScrollView)
  }

  func unregisterHost(_ host: LiquidBackdropHostView, id: String) {
    if hosts[id]?.host === host {
      hosts.removeValue(forKey: id)
      notifyConsumers(for: id, scrollView: nil)
    }
  }

  func updateScrollView(_ scrollView: UIScrollView?, for id: String) {
    notifyConsumers(for: id, scrollView: scrollView)
  }

  func registerConsumer(_ consumer: LiquidScrollEdgeEffectView, id: String) {
    var list = (consumers[id] ?? []).filter { $0.view != nil && $0.view !== consumer }
    list.append(WeakConsumer(consumer))
    consumers[id] = list
    if let host = hosts[id]?.host {
      if let scrollView = host.resolvedScrollView, scrollView.window != nil {
        consumer.bindScrollView(scrollView)
      } else {
        consumer.bindScrollView(nil)
        host.scheduleScrollViewScan()
      }
    } else {
      consumer.bindScrollView(nil)
    }
  }

  func unregisterConsumer(_ consumer: LiquidScrollEdgeEffectView, id: String) {
    guard var list = consumers[id] else { return }
    list.removeAll { $0.view == nil || $0.view === consumer }
    if list.isEmpty {
      consumers.removeValue(forKey: id)
    } else {
      consumers[id] = list
    }
  }

  func hasConsumers(for id: String) -> Bool {
    guard var list = consumers[id] else { return false }
    list = list.filter { $0.view != nil }
    if list.isEmpty {
      consumers.removeValue(forKey: id)
      return false
    }
    consumers[id] = list
    return true
  }

  func scrollView(for id: String) -> UIScrollView? {
    hosts[id]?.host?.resolvedScrollView
  }

  func requestRescan(for id: String) {
    hosts[id]?.host?.scheduleScrollViewScan()
  }

  private func notifyConsumers(for id: String, scrollView: UIScrollView?) {
    guard var list = consumers[id] else { return }
    list = list.filter { $0.view != nil }
    consumers[id] = list.isEmpty ? nil : list
    for entry in list {
      entry.view?.bindScrollView(scrollView)
    }
  }
}

/// Container around scrollable content on iOS.
///
/// Locates the primary vertical `UIScrollView` in its subtree (including deeply nested
/// `LegendList` / `ScrollView` hierarchies that `react-native-screens` misses) and:
/// 1. Registers it by `backdropId` so sibling `LiquidScrollEdgeEffectView` containers can attach
///    UIKit's official `UIScrollEdgeElementContainerInteraction` on iOS 26+.
/// 2. Optionally binds it to the hosting `UIViewController` via `setContentScrollView(_:for:.top)`
///    with `UIScrollEdgeEffect` so transparent native navigation bars render Apple's native
///    progressive variable blur directly.
public final class LiquidBackdropHostView: ExpoView {
  private var registeredId: String?
  private var scanScheduled = false
  private var retryScheduled = false
  private weak var boundController: UIViewController?
  internal private(set) weak var resolvedScrollView: UIScrollView?

  var backdropId: String? {
    didSet {
      guard oldValue != backdropId else { return }
      if let oldId = registeredId {
        LiquidBackdropRegistry.shared.unregisterHost(self, id: oldId)
        registeredId = nil
      }
      if window != nil, let newId = backdropId, !newId.isEmpty {
        registeredId = newId
        LiquidBackdropRegistry.shared.registerHost(self, id: newId)
      }
      scheduleScrollViewScan()
    }
  }

  /// `"soft"`, `"hard"`, `"automatic"`, or `"none"`/`nil`.
  var navigationBarTopEdge: String? {
    didSet {
      guard oldValue != navigationBarTopEdge else { return }
      scheduleScrollViewScan()
    }
  }

  var isHostEnabled: Bool = true {
    didSet {
      guard oldValue != isHostEnabled else { return }
      scheduleScrollViewScan()
    }
  }

  private var needsScrollViewBinding: Bool {
    if let mode = navigationBarTopEdge, mode != "none" {
      return true
    }
    if let id = registeredId, LiquidBackdropRegistry.shared.hasConsumers(for: id) {
      return true
    }
    return false
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      if let id = backdropId, !id.isEmpty {
        registeredId = id
        LiquidBackdropRegistry.shared.registerHost(self, id: id)
      }
      if needsScrollViewBinding {
        scheduleScrollViewScan()
      }
    } else {
      if let oldId = registeredId {
        LiquidBackdropRegistry.shared.unregisterHost(self, id: oldId)
        registeredId = nil
      }
      resolvedScrollView = nil
      boundController = nil
    }
  }

  public override func didAddSubview(_ subview: UIView) {
    super.didAddSubview(subview)
    if needsScrollViewBinding {
      scheduleScrollViewScan()
    }
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if needsScrollViewBinding && (resolvedScrollView == nil || resolvedScrollView?.window == nil) {
      scheduleScrollViewScan()
    }
  }

  public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    if isHostEnabled && window != nil && needsScrollViewBinding && (resolvedScrollView == nil || resolvedScrollView?.window == nil) {
      refreshScrollViewBinding()
    }
    return super.hitTest(point, with: event)
  }

  internal func scheduleScrollViewScan() {
    guard !scanScheduled else { return }
    scanScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.scanScheduled = false
      self.refreshScrollViewBinding()
    }
  }

  private func scheduleDeferredRetryIfNeeded() {
    guard !retryScheduled, window != nil, isHostEnabled, needsScrollViewBinding, resolvedScrollView == nil else { return }
    retryScheduled = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
      guard let self else { return }
      self.retryScheduled = false
      if self.needsScrollViewBinding && (self.resolvedScrollView == nil || self.resolvedScrollView?.window == nil) {
        self.refreshScrollViewBinding()
      }
    }
  }

  private func refreshScrollViewBinding() {
    guard window != nil, isHostEnabled, needsScrollViewBinding else {
      clearNavigationBarBinding()
      resolvedScrollView = nil
      if let id = registeredId {
        LiquidBackdropRegistry.shared.updateScrollView(nil, for: id)
      }
      return
    }

    let found = Self.findPrimaryVerticalScrollView(in: self)
    let didChange = found !== resolvedScrollView
    resolvedScrollView = found

    if let id = registeredId, didChange {
      LiquidBackdropRegistry.shared.updateScrollView(found, for: id)
    }

    applyNavigationBarTopEdge(to: found)

    if found == nil {
      scheduleDeferredRetryIfNeeded()
    }
  }

  private func applyNavigationBarTopEdge(to scrollView: UIScrollView?) {
    guard let mode = navigationBarTopEdge, mode != "none" else {
      clearNavigationBarBinding()
      return
    }
    guard let scrollView else { return }

    if let vc = nearestViewController() {
      vc.setContentScrollView(scrollView, for: .top)
      boundController = vc
    }

    if #available(iOS 26.0, *) {
      LiquidScrollEdgeEffectView.applyEdgeEffect(scrollView.topEdgeEffect, styleName: mode, enabled: true)
    }
  }

  private func clearNavigationBarBinding() {
    if let vc = boundController {
      vc.setContentScrollView(nil, for: .top)
      boundController = nil
    }
  }

  private func nearestViewController() -> UIViewController? {
    var responder: UIResponder? = next
    while let current = responder {
      if let vc = current as? UIViewController {
        return vc
      }
      responder = current.next
    }
    return nil
  }

  /// Breadth-first scan preferring the largest visible vertically scrollable `UIScrollView`.
  internal static func findPrimaryVerticalScrollView(in root: UIView) -> UIScrollView? {
    var queue: [UIView] = root.subviews
    var index = 0
    var bestScrollView: UIScrollView?
    var bestArea: CGFloat = -1

    while index < queue.count {
      let current = queue[index]
      index += 1

      if current.isHidden || current.alpha < 0.01 {
        continue
      }

      if let scrollView = current as? UIScrollView {
        if isLikelyVerticalScrollView(scrollView) {
          let area = scrollView.bounds.width * scrollView.bounds.height
          if area > bestArea {
            bestArea = area
            bestScrollView = scrollView
          }
        }
      }

      if !current.subviews.isEmpty {
        queue.append(contentsOf: current.subviews)
      }
    }

    return bestScrollView
  }

  private static func isLikelyVerticalScrollView(_ scrollView: UIScrollView) -> Bool {
    if scrollView.isPagingEnabled {
      return false
    }
    if scrollView.alwaysBounceHorizontal && !scrollView.alwaysBounceVertical {
      return false
    }
    let horizontalOnly =
      scrollView.contentSize.width > scrollView.bounds.width + 1 &&
      scrollView.contentSize.height <= scrollView.bounds.height + 1 &&
      !scrollView.alwaysBounceVertical
    return !horizontalOnly
  }
}
