import ExpoModulesCore
import UIKit

/**
 * Zero-size bridge view that locates the primary vertical `UIScrollView` inside
 * its container and binds it to the enclosing `UIViewController` via UIKit's
 * official `setContentScrollView(_:for:)` and `UIScrollEdgeEffect` APIs.
 *
 * Explicitly skips `UITextView` (composer rich-text inputs) and horizontal-only
 * scroll views so composer input fields never hijack tab/nav bar edge effects or
 * scroll minimize behavior.
 */
public final class TabBarScrollBindingView: ExpoView {
  private weak var boundViewController: UIViewController?
  private weak var boundTabRootViewController: UIViewController?
  private weak var boundScrollView: UIScrollView?
  private var retryGeneration = 0

  var isBindingEnabled = true {
    didSet {
      guard isBindingEnabled != oldValue else { return }
      if isBindingEnabled {
        refreshBinding(allowDelayedRetry: true)
      } else {
        clearBinding()
      }
    }
  }

  var edgeEffectStyle = "soft" {
    didSet {
      guard edgeEffectStyle != oldValue else { return }
      if let scrollView = boundScrollView, isBindingEnabled {
        applyEdgeEffect(to: scrollView)
      }
    }
  }

  var bindingKey = "" {
    didSet {
      guard bindingKey != oldValue else { return }
      if isBindingEnabled {
        clearBinding()
        refreshBinding(allowDelayedRetry: true)
      }
    }
  }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    isHidden = true
    isAccessibilityElement = false
  }

  public override func didMoveToSuperview() {
    super.didMoveToSuperview()
    refreshBinding(allowDelayedRetry: true)
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      retryGeneration += 1
      clearBinding()
      return
    }
    refreshBinding(allowDelayedRetry: true)
  }

  private func refreshBinding(allowDelayedRetry: Bool) {
    guard isBindingEnabled, window != nil else { return }
    retryGeneration += 1
    if bindIfPossible() {
      return
    }
    guard allowDelayedRetry else { return }
    scheduleBindingRetry(delays: [0.1, 0.3, 0.7], index: 0, generation: retryGeneration)
  }

  private func scheduleBindingRetry(delays: [TimeInterval], index: Int, generation: Int) {
    guard index < delays.count else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + delays[index]) { [weak self] in
      guard let self,
            self.retryGeneration == generation,
            self.isBindingEnabled,
            self.window != nil else {
        return
      }
      if self.bindIfPossible() {
        return
      }
      self.scheduleBindingRetry(delays: delays, index: index + 1, generation: generation)
    }
  }

  @discardableResult
  private func bindIfPossible() -> Bool {
    guard let owningController = findEnclosingViewController() else { return false }
    let searchRoot = superview ?? owningController.view
    guard let rootView = searchRoot,
          let targetScrollView = findPrimaryVerticalScrollView(in: rootView) else {
      return false
    }

    let tabRootController = findTabRootViewController(from: owningController)

    if #available(iOS 15.0, *) {
      if owningController.contentScrollView(for: .bottom) !== targetScrollView {
        owningController.setContentScrollView(targetScrollView, for: .all)
      }
      if let tabRoot = tabRootController, tabRoot !== owningController,
         tabRoot.contentScrollView(for: .bottom) !== targetScrollView {
        tabRoot.setContentScrollView(targetScrollView, for: .all)
      }
    }
    applyEdgeEffect(to: targetScrollView)
    boundViewController = owningController
    boundTabRootViewController = tabRootController
    boundScrollView = targetScrollView
    return true
  }

  private func clearBinding() {
    retryGeneration += 1
    if #available(iOS 15.0, *), let scrollView = boundScrollView {
      if let controller = boundViewController,
         controller.contentScrollView(for: .bottom) === scrollView {
        controller.setContentScrollView(nil, for: .all)
      }
      if let tabRoot = boundTabRootViewController,
         tabRoot !== boundViewController,
         tabRoot.contentScrollView(for: .bottom) === scrollView {
        tabRoot.setContentScrollView(nil, for: .all)
      }
    }
    boundViewController = nil
    boundTabRootViewController = nil
    boundScrollView = nil
  }

  private func applyEdgeEffect(to scrollView: UIScrollView) {
    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      apply(style: edgeEffectStyle, to: scrollView.topEdgeEffect)
      apply(style: edgeEffectStyle, to: scrollView.bottomEdgeEffect)
    }
    #endif
  }

  #if compiler(>=6.2)
  @available(iOS 26.0, *)
  private func apply(style: String, to edgeEffect: UIScrollEdgeEffect) {
    switch style {
    case "hard":
      edgeEffect.isHidden = false
      edgeEffect.style = .hard
    case "hidden":
      edgeEffect.isHidden = true
      edgeEffect.style = .automatic
    case "automatic":
      edgeEffect.isHidden = false
      edgeEffect.style = .automatic
    default:
      edgeEffect.isHidden = false
      edgeEffect.style = .soft
    }
  }
  #endif

  private func findEnclosingViewController() -> UIViewController? {
    var responder: UIResponder? = self
    while let current = responder {
      if let viewController = current as? UIViewController {
        return viewController
      }
      responder = current.next
    }
    return nil
  }

  private func findTabRootViewController(from controller: UIViewController) -> UIViewController? {
    var current: UIViewController? = controller
    while let vc = current {
      if vc.parent is UITabBarController {
        return vc
      }
      current = vc.parent
    }
    return nil
  }

  private func findPrimaryVerticalScrollView(in root: UIView) -> UIScrollView? {
    var queue: [UIView] = [root]
    var index = 0
    var bestMatch: UIScrollView?
    var bestArea: CGFloat = 0

    while index < queue.count {
      let current = queue[index]
      index += 1

      if current === self || current.isHidden || current.alpha <= 0.01 {
        continue
      }

      if let scrollView = current as? UIScrollView, !(current is UITextView) {
        let width = scrollView.bounds.width
        let height = scrollView.bounds.height
        let isHorizontalOnly =
          scrollView.contentSize.width > width + 1 &&
          scrollView.contentSize.height <= height + 1 &&
          !scrollView.alwaysBounceVertical

        if scrollView.isScrollEnabled && !isHorizontalOnly {
          let area = width * height
          if area > bestArea {
            bestArea = area
            bestMatch = scrollView
          }
        }
      }

      for subview in current.subviews {
        queue.append(subview)
      }
    }

    return bestMatch
  }
}

private struct TabBarGeometryKey: Equatable {
  let width: Int
  let bottomInset: Int
}

private struct TabBarInlineStateSnapshot: Equatable {
  let minimized: Bool
  let orbLeadingExtent: Double
  let orbCenterFromBottom: Double
  let orbHeight: Double

  static let expanded = TabBarInlineStateSnapshot(
    minimized: false,
    orbLeadingExtent: 0,
    orbCenterFromBottom: 0,
    orbHeight: 0
  )

  func isApproximatelyEqual(to other: TabBarInlineStateSnapshot?, tolerance: Double) -> Bool {
    guard let other, minimized == other.minimized else { return false }
    return abs(orbLeadingExtent - other.orbLeadingExtent) <= tolerance &&
      abs(orbCenterFromBottom - other.orbCenterFromBottom) <= tolerance &&
      abs(orbHeight - other.orbHeight) <= tolerance
  }

  var payload: [String: Any] {
    [
      "minimized": minimized,
      "orbLeadingExtent": orbLeadingExtent,
      "orbCenterFromBottom": orbCenterFromBottom,
      "orbHeight": orbHeight,
    ]
  }
}

private final class TabBarGuideProbeView: UIView {
  var onLayout: (() -> Void)?

  override func layoutSubviews() {
    super.layoutSubviews()
    onLayout?()
  }
}

/**
 * Full-bounds passive overlay bridge view that observes the enclosing
 * `UITabBarController`'s `UITabBar` layout and official `UITab` / `contentLayoutGuide`
 * / `safeAreaInsets` geometry to report whether iOS 26 has minimized the tab bar to
 * its leading glass orb and where that orb sits relative to the container.
 */
public final class TabBarStateObserverView: ExpoView {
  private let onStateChange = EventDispatcher()

  private weak var observedController: UITabBarController?
  private weak var observedTabBar: UITabBar?
  private var tabBarObservations: [NSKeyValueObservation] = []
  private var observedViewIDs: Set<ObjectIdentifier> = []
  private var observerAttachGeneration = 0
  private var guideProbeView: TabBarGuideProbeView?
  private var guideProbeConstraints: [NSLayoutConstraint] = []
  private var lastEmittedState: TabBarInlineStateSnapshot?
  private var cachedOrbMetrics: TabBarInlineStateSnapshot?
  private var cachedGeometryKey: TabBarGeometryKey?
  private var hasVerifiedOrbForGeometry = false
  private var refinementGeneration = 0
  private var isEvaluationScheduled = false
  private var isEvaluating = false

  var isObservingEnabled = true {
    didSet {
      guard isObservingEnabled != oldValue else { return }
      if isObservingEnabled {
        refreshObservation()
      } else {
        detachObservers()
        emitState(.expanded)
      }
    }
  }

  var outerBottomInset: CGFloat = 0 {
    didSet {
      guard abs(outerBottomInset - oldValue) > 0.25 else { return }
      if isObservingEnabled {
        evaluateTabBarState()
      }
    }
  }

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    backgroundColor = .clear
    isOpaque = false
    isUserInteractionEnabled = false
    isAccessibilityElement = false
    // Must stay non-hidden so UIKit dispatches safeAreaInsetsDidChange and layoutSubviews.
    isHidden = false
  }

  public override func didMoveToSuperview() {
    super.didMoveToSuperview()
    refreshObservation()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      detachObservers()
      emitState(.expanded)
      return
    }
    refreshObservation()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    scheduleCoalescedEvaluation()
  }

  public override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    if let controller = observedController ?? findEnclosingTabBarController() {
      syncObservers(controller: controller, tabBar: controller.tabBar)
    }
    evaluateTabBarState()
  }

  private func refreshObservation() {
    guard isObservingEnabled, window != nil else { return }
    guard let controller = findEnclosingTabBarController() else {
      detachObservers()
      emitState(.expanded)
      return
    }
    syncObservers(controller: controller, tabBar: controller.tabBar)
    evaluateTabBarState()
  }

  private func detachObservers() {
    observerAttachGeneration += 1
    tabBarObservations.forEach { $0.invalidate() }
    tabBarObservations.removeAll()
    observedViewIDs.removeAll()
    NSLayoutConstraint.deactivate(guideProbeConstraints)
    guideProbeConstraints.removeAll()
    guideProbeView?.removeFromSuperview()
    guideProbeView = nil
    refinementGeneration += 1
    isEvaluationScheduled = false
    observedController = nil
    observedTabBar = nil
  }

  private func makeCoalescedNotifyHandler() -> @Sendable () -> Void {
    { [weak self] in
      if Thread.isMainThread {
        MainActor.assumeIsolated {
          self?.scheduleCoalescedEvaluation()
        }
      } else {
        DispatchQueue.main.async { [weak self] in
          self?.scheduleCoalescedEvaluation()
        }
      }
    }
  }

  private func syncObservers(controller: UITabBarController, tabBar: UITabBar) {
    if observedController === controller && observedTabBar === tabBar {
      return
    }

    detachObservers()
    observedController = controller
    observedTabBar = tabBar

    #if compiler(>=6.2)
    if #available(iOS 26.0, *), let controllerView = controller.view, isDescendant(of: controllerView) {
      let probe = TabBarGuideProbeView()
      probe.isUserInteractionEnabled = false
      probe.isAccessibilityElement = false
      probe.backgroundColor = .clear
      probe.translatesAutoresizingMaskIntoConstraints = false
      probe.onLayout = { [weak self] in
        self?.scheduleCoalescedEvaluation()
      }
      addSubview(probe)
      let bottomConstraint = probe.bottomAnchor.constraint(
        equalTo: controller.contentLayoutGuide.bottomAnchor
      )
      bottomConstraint.priority = .defaultHigh
      let constraints = [
        probe.topAnchor.constraint(equalTo: topAnchor),
        probe.leadingAnchor.constraint(equalTo: leadingAnchor),
        probe.widthAnchor.constraint(equalToConstant: 1),
        bottomConstraint,
      ]
      NSLayoutConstraint.activate(constraints)
      guideProbeView = probe
      guideProbeConstraints = constraints
    }
    #endif

    let notify = makeCoalescedNotifyHandler()
    tabBarObservations.append(tabBar.observe(\.bounds, options: [.new]) { _, _ in notify() })
    tabBarObservations.append(tabBar.observe(\.frame, options: [.new]) { _, _ in notify() })
    tabBarObservations.append(tabBar.observe(\.isHidden, options: [.new]) { _, _ in notify() })
    attachShallowSubviewObservers(in: tabBar, notify: notify)

    if observedViewIDs.count < 2 {
      let attachGeneration = observerAttachGeneration
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self, weak tabBar] in
        guard let self,
              let tabBar,
              self.observerAttachGeneration == attachGeneration,
              self.observedTabBar === tabBar,
              self.isObservingEnabled,
              self.window != nil else {
          return
        }
        self.attachShallowSubviewObservers(in: tabBar)
      }
    }
  }

  private func attachShallowSubviewObservers(
    in tabBar: UITabBar,
    notify: (@Sendable () -> Void)? = nil
  ) {
    guard observedViewIDs.count < 24 else { return }
    let notifyHandler = notify ?? makeCoalescedNotifyHandler()
    let entries = collectShallowTabBarSubviewsWithDepth(in: tabBar, maxDepth: 3, limit: 24)
    for (view, depth) in entries {
      guard observedViewIDs.count < 24 else { break }
      let viewID = ObjectIdentifier(view)
      guard observedViewIDs.insert(viewID).inserted else { continue }
      tabBarObservations.append(view.observe(\.frame, options: [.new]) { _, _ in notifyHandler() })
      tabBarObservations.append(view.observe(\.isHidden, options: [.new]) { _, _ in notifyHandler() })
      if depth <= 2 {
        tabBarObservations.append(view.observe(\.alpha, options: [.new]) { _, _ in notifyHandler() })
      }
    }
  }

  private func scheduleCoalescedEvaluation() {
    guard !isEvaluationScheduled, isObservingEnabled, window != nil else { return }
    isEvaluationScheduled = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.isEvaluationScheduled = false
      self.handleTabBarGeometryDidChange()
    }
  }

  private func handleTabBarGeometryDidChange() {
    guard !isEvaluating, isObservingEnabled, window != nil else { return }
    isEvaluating = true
    defer { isEvaluating = false }

    if let controller = observedController ?? findEnclosingTabBarController() {
      syncObservers(controller: controller, tabBar: controller.tabBar)
    }
    evaluateTabBarState()
  }

  private func evaluateTabBarState() {
    guard isObservingEnabled,
          window != nil,
          bounds.width > 1,
          bounds.height > 1,
          let controller = findEnclosingTabBarController() else {
      refinementGeneration += 1
      emitState(.expanded)
      return
    }

    let tabBar = controller.tabBar
    if isTabBarHidden(for: controller, tabBar: tabBar) {
      refinementGeneration += 1
      emitState(.expanded)
      return
    }

    let containerWidth = bounds.width
    let containerHeight = bounds.height
    let isRTL = effectiveUserInterfaceLayoutDirection == .rightToLeft

    let geometryKey = TabBarGeometryKey(
      width: Int(containerWidth.rounded()),
      bottomInset: Int(outerBottomInset.rounded())
    )
    if geometryKey != cachedGeometryKey {
      cachedGeometryKey = geometryKey
      cachedOrbMetrics = nil
      hasVerifiedOrbForGeometry = false
    }

    let (isMinimized, selectedTabRect) = inspectMinimizeSignal(
      controller: controller,
      containerWidth: containerWidth,
      containerHeight: containerHeight
    )

    if lastEmittedState?.minimized != isMinimized && observedViewIDs.count < 24 {
      attachShallowSubviewObservers(in: tabBar)
    }

    guard isMinimized else {
      refinementGeneration += 1
      emitState(.expanded)
      return
    }

    if let selectedRect = selectedTabRect,
       isCompactLeadingOrbRect(selectedRect, containerWidth: containerWidth, isRTL: isRTL) {
      let snapshot = makeSnapshot(
        from: selectedRect,
        containerWidth: containerWidth,
        containerHeight: containerHeight,
        isRTL: isRTL
      )
      cachedOrbMetrics = snapshot
      hasVerifiedOrbForGeometry = true
      refinementGeneration += 1
      emitState(snapshot)
      return
    }

    if let cached = cachedOrbMetrics {
      emitState(cached)
      if !hasVerifiedOrbForGeometry {
        refinementGeneration += 1
        scheduleOrbRefinement(delays: [0.25], index: 0, generation: refinementGeneration)
      }
      return
    }

    if let exactRect = findCompactLeadingOrbRect(
      in: tabBar,
      containerWidth: containerWidth,
      containerHeight: containerHeight,
      isRTL: isRTL
    ) {
      let snapshot = makeSnapshot(
        from: exactRect,
        containerWidth: containerWidth,
        containerHeight: containerHeight,
        isRTL: isRTL
      )
      cachedOrbMetrics = snapshot
      hasVerifiedOrbForGeometry = true
      refinementGeneration += 1
      emitState(snapshot)
      return
    }

    let canonicalFallback = TabBarInlineStateSnapshot(
      minimized: true,
      orbLeadingExtent: 83,
      orbCenterFromBottom: roundHalfPoint(outerBottomInset + 18),
      orbHeight: 62
    )
    cachedOrbMetrics = canonicalFallback
    hasVerifiedOrbForGeometry = false
    refinementGeneration += 1
    emitState(canonicalFallback)
    scheduleOrbRefinement(delays: [0.18, 0.36], index: 0, generation: refinementGeneration)
  }

  private func inspectMinimizeSignal(
    controller: UITabBarController,
    containerWidth: CGFloat,
    containerHeight: CGFloat
  ) -> (isMinimized: Bool, selectedTabRect: CGRect?) {
    let extraBottomInset = safeAreaInsets.bottom - outerBottomInset
    let guideBottomInset = resolveContentGuideBottomInset(
      controller: controller,
      containerHeight: containerHeight
    )

    var tabsUnionRect = CGRect.null
    var selectedTabRect: CGRect?
    if #available(iOS 18.0, *), !controller.tabs.isEmpty {
      for tab in controller.tabs {
        if let rect = tab.frame(in: self), isUsableRect(rect) {
          tabsUnionRect = tabsUnionRect.union(rect)
          if controller.selectedTab === tab {
            selectedTabRect = rect
          }
        }
      }
    }

    let isMinimized =
      (!tabsUnionRect.isNull && tabsUnionRect.width <= containerWidth * 0.42) ||
      extraBottomInset < 44 ||
      guideBottomInset < 44
    return (isMinimized, selectedTabRect)
  }

  private func findCompactLeadingOrbRect(
    in tabBar: UITabBar,
    containerWidth: CGFloat,
    containerHeight: CGFloat,
    isRTL: Bool
  ) -> CGRect? {
    var hasWideExpandedPill = false
    var bestOrbRect: CGRect?
    var bestOrbArea: CGFloat = 0

    let entries = collectShallowTabBarSubviewsWithDepth(
      in: tabBar,
      maxDepth: 3,
      limit: 24,
      visibleOnly: true
    )
    for (view, _) in entries {
      let rect = view.convert(view.bounds, to: self)
      guard isUsableRect(rect),
            rect.maxY <= containerHeight + 2,
            rect.minY >= containerHeight - 130 else {
        continue
      }

      if rect.width > containerWidth * 0.45 &&
         rect.width < containerWidth - 4 &&
         rect.height >= 40 &&
         rect.height <= 92 {
        hasWideExpandedPill = true
        continue
      }

      if isCompactLeadingOrbRect(rect, containerWidth: containerWidth, isRTL: isRTL) {
        let area = rect.width * rect.height
        if area > bestOrbArea {
          bestOrbArea = area
          bestOrbRect = rect
        }
      }
    }

    return hasWideExpandedPill ? nil : bestOrbRect
  }

  private func makeSnapshot(
    from orbRect: CGRect,
    containerWidth: CGFloat,
    containerHeight: CGFloat,
    isRTL: Bool
  ) -> TabBarInlineStateSnapshot {
    let rawLeadingExtent = isRTL ? (containerWidth - orbRect.minX) : orbRect.maxX
    let rawCenterFromBottom = containerHeight - orbRect.midY
    return TabBarInlineStateSnapshot(
      minimized: true,
      orbLeadingExtent: roundHalfPoint(rawLeadingExtent),
      orbCenterFromBottom: roundHalfPoint(rawCenterFromBottom),
      orbHeight: roundHalfPoint(orbRect.height)
    )
  }

  private func scheduleOrbRefinement(delays: [TimeInterval], index: Int, generation: Int) {
    guard index < delays.count else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + delays[index]) { [weak self] in
      guard let self,
            self.refinementGeneration == generation,
            self.isObservingEnabled,
            self.window != nil,
            self.bounds.width > 1,
            self.bounds.height > 1,
            let controller = self.findEnclosingTabBarController() else {
        return
      }

      let tabBar = controller.tabBar
      guard !self.isTabBarHidden(for: controller, tabBar: tabBar) else { return }

      let containerWidth = self.bounds.width
      let containerHeight = self.bounds.height
      let isRTL = self.effectiveUserInterfaceLayoutDirection == .rightToLeft
      let (isMinimized, selectedTabRect) = self.inspectMinimizeSignal(
        controller: controller,
        containerWidth: containerWidth,
        containerHeight: containerHeight
      )
      guard isMinimized else { return }

      let resolvedRect: CGRect?
      if let selectedRect = selectedTabRect,
         self.isCompactLeadingOrbRect(selectedRect, containerWidth: containerWidth, isRTL: isRTL) {
        resolvedRect = selectedRect
      } else {
        resolvedRect = self.findCompactLeadingOrbRect(
          in: tabBar,
          containerWidth: containerWidth,
          containerHeight: containerHeight,
          isRTL: isRTL
        )
      }

      if let orbRect = resolvedRect {
        let exactSnapshot = self.makeSnapshot(
          from: orbRect,
          containerWidth: containerWidth,
          containerHeight: containerHeight,
          isRTL: isRTL
        )
        self.cachedOrbMetrics = exactSnapshot
        self.hasVerifiedOrbForGeometry = true
        if !exactSnapshot.isApproximatelyEqual(to: self.lastEmittedState, tolerance: 0.5) {
          self.emitState(exactSnapshot)
        }
        return
      }

      self.scheduleOrbRefinement(delays: delays, index: index + 1, generation: generation)
    }
  }

  private func emitState(_ snapshot: TabBarInlineStateSnapshot) {
    guard snapshot != lastEmittedState else { return }
    lastEmittedState = snapshot
    onStateChange(snapshot.payload)
  }

  private func isTabBarHidden(for controller: UITabBarController, tabBar: UITabBar) -> Bool {
    if #available(iOS 18.0, *) {
      if controller.isTabBarHidden {
        return true
      }
    }
    return tabBar.isHidden || tabBar.alpha < 0.01
  }

  private func resolveContentGuideBottomInset(
    controller: UITabBarController,
    containerHeight: CGFloat
  ) -> CGFloat {
    #if compiler(>=6.2)
    if #available(iOS 26.0, *), let rootView = controller.view {
      let frameInSelf = rootView.convert(controller.contentLayoutGuide.layoutFrame, to: self)
      if isUsableRect(frameInSelf) {
        return containerHeight - frameInSelf.maxY - outerBottomInset
      }
    }
    #endif
    return safeAreaInsets.bottom - outerBottomInset
  }

  private func isCompactLeadingOrbRect(
    _ rect: CGRect,
    containerWidth: CGFloat,
    isRTL: Bool
  ) -> Bool {
    guard rect.width >= 44, rect.width <= 96, rect.height >= 44, rect.height <= 88 else {
      return false
    }
    let aspect = rect.width / rect.height
    guard aspect >= 0.7, aspect <= 1.4 else {
      return false
    }
    let leadingGap = isRTL ? (containerWidth - rect.maxX) : rect.minX
    return leadingGap >= -4 && leadingGap <= 48
  }

  private func roundHalfPoint(_ value: CGFloat) -> Double {
    Double((value * 2).rounded() / 2)
  }

  private func isUsableRect(_ rect: CGRect) -> Bool {
    !rect.isNull && !rect.isInfinite && !rect.isEmpty && rect.width > 1 && rect.height > 1
  }

  private func collectShallowTabBarSubviewsWithDepth(
    in tabBar: UITabBar,
    maxDepth: Int,
    limit: Int,
    visibleOnly: Bool = false
  ) -> [(view: UIView, depth: Int)] {
    var result: [(view: UIView, depth: Int)] = []
    var queue: [(view: UIView, depth: Int)] = tabBar.subviews.map { ($0, 1) }
    var index = 0

    while index < queue.count && result.count < limit {
      let (view, depth) = queue[index]
      index += 1
      if visibleOnly && (view.isHidden || view.alpha <= 0.05) {
        continue
      }
      result.append((view, depth))

      if depth < maxDepth {
        for child in view.subviews {
          queue.append((child, depth + 1))
        }
      }
    }

    return result
  }

  private func findEnclosingTabBarController() -> UITabBarController? {
    var responder: UIResponder? = self
    while let current = responder {
      if let tabBarController = current as? UITabBarController {
        return tabBarController
      }
      if let viewController = current as? UIViewController,
         let tabBarController = viewController.tabBarController {
        return tabBarController
      }
      responder = current.next
    }
    return nil
  }
}
