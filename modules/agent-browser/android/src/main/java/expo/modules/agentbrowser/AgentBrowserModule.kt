package expo.modules.agentbrowser

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.*
import androidx.webkit.ProfileStore
import androidx.webkit.WebStorageCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

private const val PICK_DOCUMENT = 47152
private const val TEMPORARY = "cherry-task-"
private const val SAVED = "cherry-site-"

class BrowserSurface(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  fun present(page: WebView?) {
    removeAllViews()
    if (page == null) return
    (page.parent as? ViewGroup)?.removeView(page)
    addView(page, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }
}

private class Tab(val page: WebView, val profile: String, val site: Uri) : WebViewClient() {
  var failed = false
  var manual = false
    set(value) {
      field = value
      page.isFocusable = value
      page.isFocusableInTouchMode = value
      page.importantForAccessibility = if (value) View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
        else View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
      if (!value) page.clearFocus()
    }

  fun allows(url: Uri) = url.scheme == "https" && url.userInfo == null && url.host == site.host &&
    url.port == site.port

  override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
    request.url.scheme != "https" || (request.isForMainFrame && !allows(request.url))

  // shouldOverrideUrlLoading is not invoked for form POSTs.
  override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
    if (!request.isForMainFrame || allows(request.url)) return null
    return WebResourceResponse("text/plain", "UTF-8", null)
  }

  override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
    if (request.isForMainFrame) failed = true
  }

  override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
    failed = true
    (view.parent as? ViewGroup)?.removeView(view)
    return true
  }
}

class AgentBrowserModule : Module() {
  private val tabs = mutableMapOf<String, Tab>()
  private val encoder = Executors.newSingleThreadExecutor()
  private var picker: Pair<Tab, ValueCallback<Array<Uri>>>? = null
  private val retired by lazy {
    checkNotNull(appContext.reactContext).getSharedPreferences("cherry-browser-retired", Context.MODE_PRIVATE)
  }
  private var swept = false
  private var backgrounded = false

  override fun definition() = ModuleDefinition {
    Name("AgentBrowser")

    OnActivityEntersForeground { backgrounded = false }
    OnActivityEntersBackground { backgrounded = true }

    View(BrowserSurface::class) {
      Prop("tabId") { view: BrowserSurface, id: String -> view.present(tabs[id]?.page) }
    }

    AsyncFunction("open") { id: String, address: String, profile: String, remember: Boolean ->
      check(WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) &&
        WebViewFeature.isFeatureSupported(WebViewFeature.DELETE_BROWSING_DATA)) { "Isolated browsing unavailable" }
      val manager = ProfileStore.getInstance()
      if (!swept) {
        // A killed process can leave an unreferenced profile on disk.
        val names = manager.allProfileNames.filter { it.startsWith(TEMPORARY) } + retired.all.keys
        for (old in names) {
          try {
            manager.deleteProfile(old)
            retired.edit().remove(old).apply()
          } catch (_: IllegalStateException) {
            // A JS reload may still share this process with a retiring profile.
          }
        }
        swept = true
      }
      val uri = Uri.parse(address)
      require(uri.scheme == "https" && uri.host != null && uri.userInfo == null && id !in tabs)
      val name = (if (remember) SAVED else TEMPORARY) + profile
      check(!retired.contains(name))
      val activity = checkNotNull(appContext.currentActivity)
      val page = WebView(activity)
      WebViewCompat.setProfile(page, name)
      val tab = Tab(page, name, uri)
      tabs[id] = tab
      tab.manual = false
      page.settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        mediaPlaybackRequiresUserGesture = true
        setGeolocationEnabled(false)
      }
      page.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
      page.webViewClient = tab
      page.webChromeClient = object : WebChromeClient() {
        override fun onJsAlert(view: WebView, url: String, message: String, result: JsResult): Boolean {
          result.cancel()
          return true
        }
        override fun onJsConfirm(view: WebView, url: String, message: String, result: JsResult) =
          onJsAlert(view, url, message, result)
        override fun onJsBeforeUnload(view: WebView, url: String, message: String, result: JsResult) =
          onJsAlert(view, url, message, result)
        override fun onJsPrompt(view: WebView, url: String, message: String, value: String?, result: JsPromptResult) =
          onJsAlert(view, url, message, result)
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
          if (!tab.manual || picker != null || !page.isShown) return false
          val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
          picker = tab to callback
          try {
            activity.startActivityForResult(intent, PICK_DOCUMENT)
          } catch (_: android.content.ActivityNotFoundException) {
            picker = null
            callback.onReceiveValue(null)
          }
          return true
        }
      }
      val metrics = activity.resources.displayMetrics
      page.layout(0, 0, metrics.widthPixels, metrics.heightPixels)
      page.loadUrl(address)
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, (code, result, intent) ->
      if (code != PICK_DOCUMENT) return@OnActivityResult
      val (tab, callback) = picker ?: return@OnActivityResult
      picker = null
      val file = intent?.data?.takeIf { result == Activity.RESULT_OK && it.scheme == "content" && tab.manual }
      callback.onReceiveValue(file?.let { arrayOf(it) })
    }

    AsyncFunction("manual") { id: String, enabled: Boolean ->
      tabs[id]?.manual = enabled
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("evaluate") { id: String, script: String, promise: Promise ->
      val tab = available(id)
      if (tab.page.progress < 100 || tab.page.url == null) {
        promise.resolve("{\"loading\":true}")
      } else {
        check(tab.allows(Uri.parse(tab.page.url)))
        tab.page.evaluateJavascript(script) { result ->
          if (tabs[id] === tab && !tab.manual) promise.resolve(result)
          else promise.reject("INTERRUPTED", "Read a fresh page before continuing", null)
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("capture") { id: String, promise: Promise ->
      val page = available(id).page
      check(page.progress == 100 && page.width > 0 && page.height > 0)
      val scale = minOf(1f, 960f / page.width, 1920f / page.height)
      val image = Bitmap.createBitmap((page.width * scale).toInt(), (page.height * scale).toInt(), Bitmap.Config.ARGB_8888)
      page.draw(Canvas(image).apply { scale(scale, scale) })
      encoder.execute {
        try {
          val stream = ByteArrayOutputStream()
          image.compress(Bitmap.CompressFormat.JPEG, 72, stream)
          promise.resolve(Base64.encodeToString(stream.toByteArray(), Base64.NO_WRAP))
        } finally {
          image.recycle()
        }
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("close") { id: String, promise: Promise -> close(id) { promise.resolve(null) } }.runOnQueue(Queues.MAIN)
    AsyncFunction("forget") { profile: String, promise: Promise ->
      val name = SAVED + profile
      check(tabs.values.none { it.profile == name })
      purge(name) { promise.resolve(null) }
    }.runOnQueue(Queues.MAIN)

    OnDestroy {
      Handler(Looper.getMainLooper()).post {
        tabs.keys.toList().forEach { close(it) {} }
        encoder.shutdown()
      }
    }
  }

  private fun available(id: String): Tab {
    val tab = checkNotNull(tabs[id])
    check(!tab.manual && !tab.failed && !backgrounded && appContext.currentActivity != null)
    tab.page.url?.let { check(tab.allows(Uri.parse(it))) }
    return tab
  }

  private fun close(id: String, done: () -> Unit) {
    val tab = tabs.remove(id) ?: return done()
    if (picker?.first === tab) {
      picker?.second?.onReceiveValue(null)
      picker = null
    }
    (tab.page.parent as? ViewGroup)?.removeView(tab.page)
    tab.page.destroy()
    if (tab.profile.startsWith(TEMPORARY) && tabs.values.none { it.profile == tab.profile }) {
      purge(tab.profile, done)
    } else {
      done()
    }
  }

  // Some WebView releases pin a profile until process exit even after destroy().
  // Erase the isolated store now. Reclaim its name next launch without ever reusing it.
  private fun purge(name: String, done: () -> Unit) {
    val manager = ProfileStore.getInstance()
    if (name.startsWith(SAVED)) retired.edit().putBoolean(name, true).apply()
    try {
      manager.deleteProfile(name)
      retired.edit().remove(name).apply()
    } catch (_: IllegalStateException) {
      val store = checkNotNull(manager.getProfile(name)).webStorage
      WebStorageCompat.deleteBrowsingData(store) { done() }
      return
    }
    done()
  }
}
