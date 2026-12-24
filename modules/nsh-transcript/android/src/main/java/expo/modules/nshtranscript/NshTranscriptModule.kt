package expo.modules.nshtranscript

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import com.longbridge.nsh.NshView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.sharedobjects.SharedObject
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class NshTranscriptModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NshTranscript")

    Class(TranscriptSession::class) {
      Constructor { TranscriptSession() }
    }

    View(NshTranscriptView::class) {
      Events("onTranscript", "onFailure")
      Prop("session") { view: NshTranscriptView, session: TranscriptSession -> view.session = session }
      Prop("packet") { view: NshTranscriptView, packet: String -> view.packet = packet }
      OnViewDidUpdateProps { view: NshTranscriptView -> view.flush() }
      OnViewDestroys { view: NshTranscriptView -> view.detachReader() }
    }
  }
}

class NshTranscriptView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  internal val onTranscript by EventDispatcher()
  internal val onFailure by EventDispatcher()
  internal var session: TranscriptSession? = null
  internal var packet: String? = null
  private var attached = false

  internal fun flush() {
    val session = session ?: return
    val packet = packet ?: return
    this.packet = null
    if (attached && session.reader !== this) return
    attached = true
    session.receive(packet, this)
  }

  internal fun detachReader() {
    session?.detach(this)
    session = null
  }
}

class TranscriptSession : SharedObject() {
  override val releasesAfterPendingViewUpdates = true
  internal var reader: NshTranscriptView? = null
    private set
  private var renderer: NshView? = null

  internal fun detach(view: NshTranscriptView) {
    if (reader !== view) return
    reader = null
    renderer?.let { view.removeView(it) }
  }

  internal fun receive(packet: String, view: NshTranscriptView) {
    try {
      val switching = reader !== view
      if (switching) {
        reader?.let { detach(it) }
        reader = view
      }
      renderer?.let {
        if (switching) view.addView(it, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        if (!it.send(if (switching) "window" else "patch", packet)) fail()
        return
      }
      val app = NshView(view.context)
      renderer = app
      view.addView(app, ViewGroup.LayoutParams(MATCH_PARENT, MATCH_PARENT))
      app.setErrorListener { fail() }
      app.handle("transcript") { value, _ ->
        if (value is String) reader?.onTranscript?.invoke(mapOf("data" to value))
      }
      if (!app.setGrantedCapabilities("""{"host":["transcript"]}""") ||
          !app.setParams(mapOf("initial" to packet)) ||
          !app.loadAssetBundle("cherry-nsh")) {
        fail()
      }
    } catch (_: LinkageError) {
      // An installed ABI may lack the NSH runtime.
      fail()
    } catch (_: Exception) {
      fail()
    }
  }

  private fun fail() {
    val view = reader ?: return
    view.post { if (reader === view) view.onFailure(emptyMap()) }
  }

  override fun sharedObjectDidRelease() {
    Handler(Looper.getMainLooper()).post {
      reader?.let { detach(it) }
      renderer?.destroy()
      renderer = null
    }
  }
}
