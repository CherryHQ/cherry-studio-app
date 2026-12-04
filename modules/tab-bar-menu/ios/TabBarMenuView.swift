import ExpoModulesCore
import UIKit

/**
 * Zero-size bridge view mounted inside a tab screen that attaches a standard
 * `UIContextMenuInteraction` to the enclosing `UITabBarController`'s `UITabBar`.
 *
 * Non-customizable tabs return `nil` from `configurationForMenuAtLocation:` so short taps,
 * native tab selection, and the iOS 26 Liquid Glass swipe loupe remain untouched.
 */
public final class TabBarMenuView: ExpoView, UIContextMenuInteractionDelegate {
  private let onAction = EventDispatcher()

  private var itemsByScreenKey: [String: [TabBarMenuActionRecord]] = [:]
  private var interaction: UIContextMenuInteraction?
  private weak var attachedController: UITabBarController?
  private weak var attachedTabBar: UITabBar?
  private var previewAnchorView: UIView?

  var isMenuEnabled = true {
    didSet {
      guard isMenuEnabled != oldValue else { return }
      if isMenuEnabled {
        attachIfNeeded()
      } else {
        detachInteraction()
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
    attachIfNeeded()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil {
      detachInteraction()
      return
    }
    attachIfNeeded()
    if attachedTabBar == nil {
      DispatchQueue.main.async { [weak self] in
        self?.attachIfNeeded()
      }
    }
  }

  func updateItems(_ items: [TabBarMenuItemRecord]) {
    var next: [String: [TabBarMenuActionRecord]] = [:]
    for item in items where !item.screenKey.isEmpty && !item.actions.isEmpty {
      next[item.screenKey] = item.actions
    }
    itemsByScreenKey = next
    if isMenuEnabled {
      attachIfNeeded()
    }
  }

  private func attachIfNeeded() {
    guard isMenuEnabled, window != nil else { return }
    guard let controller = findEnclosingTabBarController() else { return }
    let tabBar = controller.tabBar
    if attachedTabBar === tabBar && attachedController === controller && interaction != nil {
      return
    }
    detachInteraction()

    let nextInteraction = UIContextMenuInteraction(delegate: self)
    tabBar.addInteraction(nextInteraction)
    interaction = nextInteraction
    attachedController = controller
    attachedTabBar = tabBar
  }

  private func detachInteraction() {
    if let interaction, let tabBar = attachedTabBar {
      tabBar.removeInteraction(interaction)
    }
    previewAnchorView?.removeFromSuperview()
    previewAnchorView = nil
    interaction = nil
    attachedTabBar = nil
    attachedController = nil
  }

  private func isTabBarHidden(for controller: UITabBarController) -> Bool {
    if #available(iOS 18.0, *) {
      return controller.isTabBarHidden || controller.tabBar.isHidden
    }
    return controller.tabBar.isHidden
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

  private func resolveOrderedScreenKeys(for controller: UITabBarController) -> [String] {
    if #available(iOS 18.0, *), !controller.tabs.isEmpty {
      return controller.tabs.map(\.identifier)
    }
    return (controller.tabBar.items ?? []).compactMap(\.accessibilityIdentifier).map { id in
      let prefix = "floating-nav-tab-"
      return id.hasPrefix(prefix) ? String(id.dropFirst(prefix.count)) : id
    }
  }

  private func hitTestTab(
    at location: CGPoint,
    in tabBar: UITabBar,
    controller: UITabBarController
  ) -> (screenKey: String, rect: CGRect)? {
    // Tier 1: iOS 18+ UITab conformance to UIPopoverPresentationControllerSourceItem.
    if #available(iOS 18.0, *), !controller.tabs.isEmpty {
      var foundValidRect = false
      for tab in controller.tabs {
        if let rect = tab.frame(in: tabBar), isUsableRect(rect) {
          foundValidRect = true
          if rect.insetBy(dx: -4, dy: -8).contains(location) {
            return (tab.identifier, rect)
          }
        }
      }
      if foundValidRect {
        return nil
      }
    }

    let orderedKeys = resolveOrderedScreenKeys(for: controller)
    guard !orderedKeys.isEmpty else { return nil }

    // Tier 2: UITabBarItem conformance to UIPopoverPresentationControllerSourceItem (iOS 17+).
    if let barItems = tabBar.items, barItems.count == orderedKeys.count {
      var foundValidRect = false
      for (index, item) in barItems.enumerated() {
        if let rect = item.frame(in: tabBar), isUsableRect(rect) {
          foundValidRect = true
          if rect.insetBy(dx: -4, dy: -8).contains(location) {
            return (orderedKeys[index], rect)
          }
        }
      }
      if foundValidRect {
        return nil
      }
    }

    // Tier 3: Geometric slot fallback inside the tab bar bounds.
    let bounds = tabBar.bounds
    guard bounds.width > 0, bounds.height > 0, bounds.contains(location) else { return nil }
    let count = orderedKeys.count
    let slotWidth = bounds.width / CGFloat(count)
    let rawIndex = min(max(Int(location.x / slotWidth), 0), count - 1)
    let isRTL = tabBar.effectiveUserInterfaceLayoutDirection == .rightToLeft
    let index = isRTL ? (count - 1 - rawIndex) : rawIndex
    let slotRect = CGRect(
      x: CGFloat(rawIndex) * slotWidth,
      y: 0,
      width: slotWidth,
      height: bounds.height
    )
    return (orderedKeys[index], slotRect)
  }

  private func isUsableRect(_ rect: CGRect) -> Bool {
    !rect.isNull && !rect.isInfinite && !rect.isEmpty && rect.width > 1 && rect.height > 1
  }

  private func positionPreviewAnchor(for tabRect: CGRect, in tabBar: UITabBar, controller: UITabBarController) -> UIView? {
    guard let hostView = controller.view, hostView.window != nil else { return nil }
    let converted = tabBar.convert(tabRect, to: hostView)
    guard isUsableRect(converted) else { return nil }

    let anchor: UIView
    if let existing = previewAnchorView, existing.superview === hostView {
      anchor = existing
    } else {
      previewAnchorView?.removeFromSuperview()
      let created = UIView(frame: converted)
      created.backgroundColor = .clear
      created.isUserInteractionEnabled = false
      created.isAccessibilityElement = false
      hostView.addSubview(created)
      previewAnchorView = created
      anchor = created
    }

    anchor.frame = converted
    return anchor
  }

  private func makeTargetedPreview() -> UITargetedPreview? {
    guard let anchor = previewAnchorView, anchor.window != nil else { return nil }
    let parameters = UIPreviewParameters()
    parameters.backgroundColor = .clear
    let radius = min(anchor.bounds.width, anchor.bounds.height) / 2
    parameters.visiblePath = UIBezierPath(roundedRect: anchor.bounds, cornerRadius: radius)
    parameters.shadowPath = UIBezierPath()
    return UITargetedPreview(view: anchor, parameters: parameters)
  }

  // MARK: - UIContextMenuInteractionDelegate

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard isMenuEnabled,
          let controller = attachedController,
          let tabBar = attachedTabBar,
          !isTabBarHidden(for: controller),
          let hit = hitTestTab(at: location, in: tabBar, controller: controller),
          let actions = itemsByScreenKey[hit.screenKey],
          !actions.isEmpty else {
      return nil
    }

    _ = positionPreviewAnchor(for: hit.rect, in: tabBar, controller: controller)

    return UIContextMenuConfiguration(
      identifier: hit.screenKey as NSString,
      previewProvider: nil,
      actionProvider: { [weak self] _ in
        let menuActions = actions.map { action in
          var attributes: UIMenuElement.Attributes = []
          if action.destructive {
            attributes.insert(.destructive)
          }
          return UIAction(
            title: action.title,
            identifier: UIAction.Identifier("\(hit.screenKey):\(action.id)"),
            attributes: attributes
          ) { [weak self] _ in
            self?.onAction([
              "actionId": action.id,
              "screenKey": hit.screenKey,
            ])
          }
        }
        return UIMenu(children: menuActions)
      }
    )
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    makeTargetedPreview()
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    dismissalPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    makeTargetedPreview()
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    let cleanup = { [weak self] in
      guard let self else { return }
      self.previewAnchorView?.removeFromSuperview()
      self.previewAnchorView = nil
    }
    if let animator {
      animator.addCompletion(cleanup)
    } else {
      cleanup()
    }
  }
}
