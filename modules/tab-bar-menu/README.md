# Tab Bar Menu

Local iOS-only Expo module that attaches a native `UIContextMenuInteraction` to the enclosing
`UITabBarController`'s `UITabBar`.

## Design

- `TabBarMenuAnchorView` renders a zero-size non-interactive native view inside a tab screen and
  walks the UIKit responder chain to locate the enclosing `UITabBarController`.
- Long-pressing a configured tab slot presents a native UIKit `UIMenu` anchored to that tab's
  `frameInView(_:)` rect without lifting the full tab bar or interfering with short taps and the
  system iOS 26 Liquid Glass swipe loupe.
- Non-configured tabs (`chat`, `more`, or non-customizable tabs) return `nil` from
  `configurationForMenuAtLocation:` so UIKit handles them with default behavior.
- Selecting an action emits `{ screenKey, actionId }` back to JavaScript; mutating the tab list
  triggers `UITabBarController.setTabs(_:animated:)` for native collapse/reorder animation.
- Exports `null` tolerantly on non-iOS platforms or older development clients without this pod.
