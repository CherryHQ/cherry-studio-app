import ExpoModulesCore
import UIKit

/// Observe the current scene from a window-filling sibling of the navigation stack.
/// UIKit owns the bar region. React Native continues to render the glass and handle touches.
public final class SystemBarLayoutView: ExpoView {
  private let onBarLayout = EventDispatcher()
  private var guide: UILayoutGuide?
  private var edge: NSDirectionalRectEdge = []
  private let marker = UIView()
  private var constraintsForBar: [NSLayoutConstraint] = []
  private struct Region: Equatable {
    let side: String
    let offset, top, width, bottom: CGFloat
  }
  private var lastRegion: Region?

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    marker.translatesAutoresizingMaskIntoConstraints = false
    marker.isHidden = true
    addSubview(marker)
    if #available(iOS 27.1, *) {
      registerForTraitChanges(UITraitCollection.systemTraitsAffectingVerticalBarEdge) {
        (view: SystemBarLayoutView, _: UITraitCollection) in
        view.updateGuide()
      }
    }
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil else { return }
    if #available(iOS 27.1, *) { updateGuide() }
  }

  @available(iOS 27.1, *)
  private func updateGuide() {
    let next: NSDirectionalRectEdge
    switch traitCollection.verticalBarEdge {
    case .leading: next = .leading
    case .trailing: next = .trailing
    default: next = []
    }
    if next != edge {
      NSLayoutConstraint.deactivate(constraintsForBar)
      constraintsForBar = []
      edge = next
      if next.isEmpty {
        guide = nil
      } else if #available(iOS 27.2, *) {
        guide = layoutGuide(for: .bar(onEdge: next))
      } else {
        // iOS 27.1 requires the custom bar to specify its own extent.
        guide = layoutGuide(for: .bar(onEdge: next, extent: 64))
      }
      if let guide {
        constraintsForBar = [
          marker.leftAnchor.constraint(equalTo: guide.leftAnchor),
          marker.topAnchor.constraint(equalTo: guide.topAnchor),
          marker.widthAnchor.constraint(equalTo: guide.widthAnchor),
          marker.heightAnchor.constraint(equalTo: guide.heightAnchor),
        ]
        NSLayoutConstraint.activate(constraintsForBar)
      }
    }
    setNeedsLayout()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    guard window != nil, !bounds.isEmpty else { return }
    let frame = guide?.layoutFrame ?? .zero
    guard guide == nil || !frame.isEmpty else { return }
    // Report physical coordinates so gestures and the capsule share one reference frame.
    let side = guide == nil ? "none" : (frame.midX < bounds.midX ? "left" : "right")
    let region = Region(
      side: side, offset: side == "right" ? bounds.maxX - frame.maxX : frame.minX,
      top: frame.minY, width: frame.width, bottom: guide == nil ? 0 : bounds.maxY - frame.maxY
    )
    guard region != lastRegion else { return }
    lastRegion = region
    onBarLayout([
      "side": side, "offset": region.offset, "width": region.width,
      "top": region.top, "bottom": region.bottom,
    ])
  }
}
