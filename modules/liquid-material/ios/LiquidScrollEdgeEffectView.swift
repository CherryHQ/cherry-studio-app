import ExpoModulesCore
import UIKit

/// Official iOS 26+ scroll-edge container using UIKit's `UIScrollEdgeElementContainerInteraction`
/// and `UIScrollEdgeEffect`.
///
/// Wraps custom floating edge controls (such as `SidebarHeader` or `ShareSheet` footer controls)
/// that sit over a scrolling `UIScrollView` outside a `UINavigationBar`. On iOS < 26, acts as a
/// transparent pass-through container with zero custom blur overlays.
public final class LiquidScrollEdgeEffectView: ExpoView {
  private var registeredId: String?
  private weak var targetScrollView: UIScrollView?
  // Stored as AnyObject so this class stays compatible with deployment target iOS 17.0.
  private var edgeInteractionStorage: AnyObject?

  var backdropId: String? {
    didSet {
      guard oldValue != backdropId else { return }
      if let oldId = registeredId {
        LiquidBackdropRegistry.shared.unregisterConsumer(self, id: oldId)
        registeredId = nil
      }
      if window != nil, let newId = backdropId, !newId.isEmpty {
        registeredId = newId
        LiquidBackdropRegistry.shared.registerConsumer(self, id: newId)
      }
    }
  }

  var edge: String = "top" {
    didSet {
      guard oldValue != edge else { return }
      applyInteraction()
    }
  }

  var effectStyle: String = "soft" {
    didSet {
      guard oldValue != effectStyle else { return }
      applyInteraction()
    }
  }

  var isEffectEnabled: Bool = true {
    didSet {
      guard oldValue != isEffectEnabled else { return }
      applyInteraction()
    }
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil {
      if let id = backdropId, !id.isEmpty {
        registeredId = id
        LiquidBackdropRegistry.shared.registerConsumer(self, id: id)
      } else if let siblingScrollView = findFallbackSiblingScrollView() {
        bindScrollView(siblingScrollView)
      }
    } else {
      if let oldId = registeredId {
        LiquidBackdropRegistry.shared.unregisterConsumer(self, id: oldId)
        registeredId = nil
      }
      detachInteraction()
      targetScrollView = nil
    }
  }

  /// Pass through touches on empty container areas (`pointerEvents="box-none"`),
  /// while keeping child controls interactive.
  public override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return hit === self ? nil : hit
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    if isEffectEnabled && window != nil && (targetScrollView == nil || targetScrollView?.window == nil) {
      if let id = registeredId {
        LiquidBackdropRegistry.shared.requestRescan(for: id)
      } else if let siblingScrollView = findFallbackSiblingScrollView() {
        bindScrollView(siblingScrollView)
      }
    }
  }

  internal func bindScrollView(_ scrollView: UIScrollView?) {
    targetScrollView = scrollView
    applyInteraction()
  }

  private func applyInteraction() {
    guard #available(iOS 26.0, *) else { return }

    guard isEffectEnabled, window != nil, let scrollView = targetScrollView else {
      detachInteraction()
      return
    }

    let interaction: UIScrollEdgeElementContainerInteraction
    if let existing = edgeInteractionStorage as? UIScrollEdgeElementContainerInteraction {
      interaction = existing
    } else {
      let created = UIScrollEdgeElementContainerInteraction()
      addInteraction(created)
      edgeInteractionStorage = created
      interaction = created
    }

    let isBottom = edge == "bottom"
    interaction.edge = isBottom ? .bottom : .top
    interaction.scrollView = scrollView

    let edgeEffect = isBottom ? scrollView.bottomEdgeEffect : scrollView.topEdgeEffect
    Self.applyEdgeEffect(edgeEffect, styleName: effectStyle, enabled: true)
  }

  private func detachInteraction() {
    guard #available(iOS 26.0, *) else { return }
    if let interaction = edgeInteractionStorage as? UIScrollEdgeElementContainerInteraction {
      interaction.scrollView = nil
      removeInteraction(interaction)
      edgeInteractionStorage = nil
    }
  }

  private func findFallbackSiblingScrollView() -> UIScrollView? {
    var parent = superview
    var hops = 0
    while let container = parent, hops < 4 {
      if let found = LiquidBackdropHostView.findPrimaryVerticalScrollView(in: container) {
        return found
      }
      parent = container.superview
      hops += 1
    }
    return nil
  }

  @available(iOS 26.0, *)
  internal static func applyEdgeEffect(
    _ edgeEffect: UIScrollEdgeEffect,
    styleName: String,
    enabled: Bool
  ) {
    if !enabled || styleName == "hidden" || styleName == "none" {
      edgeEffect.isHidden = true
      return
    }
    edgeEffect.isHidden = false
    switch styleName {
    case "hard":
      edgeEffect.style = .hard
    case "automatic":
      edgeEffect.style = .automatic
    default:
      edgeEffect.style = .soft
    }
  }
}
