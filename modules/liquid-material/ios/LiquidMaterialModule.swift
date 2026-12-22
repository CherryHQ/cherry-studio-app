import ExpoModulesCore
import UIKit

public final class LiquidMaterialModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LiquidMaterial")

    Constants {
      return [
        "supportsNativeScrollEdgeEffects": Self.isNativeScrollEdgeEffectAvailable(),
        "supportsAndroidGpuMaterial": false,
        "supportsAndroidAgsl": false,
      ]
    }

    Function("requestBackdropRescan") { (backdropId: String) in
      DispatchQueue.main.async {
        LiquidBackdropRegistry.shared.requestRescan(for: backdropId)
      }
    }

    View(LiquidBackdropHostView.self) {
      Prop("backdropId") { (view: LiquidBackdropHostView, value: String?) in
        view.backdropId = value
      }
      Prop("navigationBarTopEdge") { (view: LiquidBackdropHostView, value: String?) in
        view.navigationBarTopEdge = value
      }
      Prop("enabled") { (view: LiquidBackdropHostView, value: Bool?) in
        view.isHostEnabled = value ?? true
      }
    }

    View(LiquidScrollEdgeEffectView.self) {
      Prop("backdropId") { (view: LiquidScrollEdgeEffectView, value: String?) in
        view.backdropId = value
      }
      Prop("edge") { (view: LiquidScrollEdgeEffectView, value: String?) in
        view.edge = value ?? "top"
      }
      Prop("effectStyle") { (view: LiquidScrollEdgeEffectView, value: String?) in
        view.effectStyle = value ?? "soft"
      }
      Prop("enabled") { (view: LiquidScrollEdgeEffectView, value: Bool?) in
        view.isEffectEnabled = value ?? true
      }
    }
  }

  private static func isNativeScrollEdgeEffectAvailable() -> Bool {
    #if compiler(>=6.2)
      if #available(iOS 26.0, *) {
        if #available(iOS 27.0, *), buildSDKMajorVersion() >= 27 {
          return true
        }
        if let infoPlist = Bundle.main.infoDictionary,
           let requiresCompatibility = infoPlist["UIDesignRequiresCompatibility"] as? Bool {
          return !requiresCompatibility
        }
        return true
      }
    #endif
    return false
  }

  private static func buildSDKMajorVersion() -> Int {
    guard let platformVersion = Bundle.main.infoDictionary?["DTPlatformVersion"] as? String,
          let major = Int(platformVersion.prefix { $0.isNumber }) else {
      return 0
    }
    return major
  }
}
