import ExpoModulesCore
import WebKit

// The module retains the page across presentation changes. Mounting a view
// must never reload a form or transfer input ownership to the website.
private final class BrowserSurface: ExpoView {
  func present(_ page: WKWebView?) {
    subviews.forEach { $0.removeFromSuperview() }
    guard let page else { return }
    page.removeFromSuperview()
    page.frame = bounds
    page.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(page)
  }
}

private final class BrowserTab: NSObject, WKNavigationDelegate, WKUIDelegate {
  let page: WKWebView
  let profile: String
  let site: URL
  var failed = false
  var manual = false {
    didSet {
      page.isUserInteractionEnabled = manual
      page.accessibilityElementsHidden = !manual
      if !manual { page.endEditing(true) }
    }
  }

  init(_ site: URL, profile: String, store: WKWebsiteDataStore) {
    self.site = site
    self.profile = profile
    let config = WKWebViewConfiguration()
    config.websiteDataStore = store
    config.mediaTypesRequiringUserActionForPlayback = .all
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    page = WKWebView(frame: UIScreen.main.bounds, configuration: config)
    super.init()
    page.navigationDelegate = self
    page.uiDelegate = self
    page.isUserInteractionEnabled = false
    page.accessibilityElementsHidden = true
    page.allowsLinkPreview = false
    page.load(URLRequest(url: site))
  }

  func allows(_ url: URL?) -> Bool {
    guard let url else { return false }
    return url.scheme == "https" && url.host == site.host && (url.port ?? 443) == (site.port ?? 443)
      && url.user == nil && url.password == nil
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
               decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    let allowed = action.targetFrame != nil && (action.targetFrame?.isMainFrame == false || allows(action.request.url))
    decisionHandler(allowed && !action.shouldPerformDownload ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
               decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    decisionHandler(response.canShowMIMEType && (!response.isForMainFrame || allows(response.response.url)) ? .allow : .cancel)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code != NSURLErrorCancelled { failed = true }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed = true }

  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
               initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
               decisionHandler: @escaping (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  func close() {
    manual = false
    page.stopLoading()
    page.removeFromSuperview()
    page.navigationDelegate = nil
    page.uiDelegate = nil
  }
}

public final class AgentBrowserModule: Module {
  private var tabs: [String: BrowserTab] = [:]

  public func definition() -> ModuleDefinition {
    Name("AgentBrowser")

    View(BrowserSurface.self) {
      Prop("tabId") { (view: BrowserSurface, id: String) in
        view.present(self.tabs[id]?.page)
      }
    }

    AsyncFunction("open") { (id: String, address: String, profile: String, remember: Bool) in
      guard let url = URL(string: address), url.scheme == "https", url.host != nil,
            url.user == nil, url.password == nil, let uuid = UUID(uuidString: profile),
            self.tabs[id] == nil else { throw BrowserError.invalid }
      let store = self.tabs.values.first { $0.profile == profile }?.page.configuration.websiteDataStore
        ?? (remember ? WKWebsiteDataStore(forIdentifier: uuid) : .nonPersistent())
      self.tabs[id] = BrowserTab(url, profile: profile, store: store)
    }.runOnQueue(.main)

    AsyncFunction("manual") { (id: String, enabled: Bool) in
      self.tabs[id]?.manual = enabled
    }.runOnQueue(.main)

    AsyncFunction("evaluate") { (id: String, script: String, promise: Promise) in
      guard let tab = self.tabs[id], !tab.manual, !tab.failed,
            UIApplication.shared.applicationState == .active else {
        return promise.reject("UNAVAILABLE", "Page unavailable")
      }
      if tab.page.isLoading || tab.page.url == nil { return promise.resolve("{\"loading\":true}") }
      guard tab.allows(tab.page.url) else { return promise.reject("SITE", "Site changed") }
      tab.page.evaluateJavaScript(script, in: nil, in: .defaultClient) { result in
        guard self.tabs[id] === tab, !tab.manual, case .success(let object) = result,
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.fragmentsAllowed]) else {
          return promise.reject("INTERRUPTED", "Read a fresh page before continuing")
        }
        promise.resolve(String(decoding: data, as: UTF8.self))
      }
    }.runOnQueue(.main)

    AsyncFunction("capture") { (id: String, promise: Promise) in
      guard let tab = self.tabs[id], tab.allows(tab.page.url), !tab.manual, !tab.failed,
            !tab.page.isLoading, UIApplication.shared.applicationState == .active else {
        return promise.reject("UNAVAILABLE", "Page unavailable")
      }
      let config = WKSnapshotConfiguration()
      config.snapshotWidth = NSNumber(value: 960 / UIScreen.main.scale)
      tab.page.takeSnapshot(with: config) { image, _ in
        guard self.tabs[id] === tab, !tab.manual, let image else {
          return promise.reject("INTERRUPTED", "Capture interrupted")
        }
        DispatchQueue.global(qos: .userInitiated).async {
          promise.resolve(image.jpegData(compressionQuality: 0.72)?.base64EncodedString())
        }
      }
    }.runOnQueue(.main)

    AsyncFunction("close") { (id: String) in
      self.tabs.removeValue(forKey: id)?.close()
    }.runOnQueue(.main)

    AsyncFunction("forget") { (profile: String, promise: Promise) in
      guard let uuid = UUID(uuidString: profile), !self.tabs.values.contains(where: { $0.profile == profile }) else {
        return promise.reject("BUSY", "Close the browser first")
      }
      WKWebsiteDataStore.remove(forIdentifier: uuid) { error in
        if let error { promise.reject(error) } else { promise.resolve() }
      }
    }.runOnQueue(.main)

    OnDestroy {
      DispatchQueue.main.async {
        self.tabs.values.forEach { $0.close() }
        self.tabs.removeAll()
      }
    }
  }
}

private enum BrowserError: Error { case invalid }
