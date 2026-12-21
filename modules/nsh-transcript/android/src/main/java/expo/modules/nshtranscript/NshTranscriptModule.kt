package expo.modules.nshtranscript

import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import com.longbridge.nsh.NshView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class NshTranscriptModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NshTranscript")

    View(NshTranscriptView::class) {
      Events("onTranscript", "onFailure")
      Prop("packet") { view: NshTranscriptView, packet: String -> view.receive(packet) }
      OnViewDestroys { view: NshTranscriptView -> view.destroy() }
    }
  }
}

class NshTranscriptView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onTranscript by EventDispatcher()
  private val onFailure by EventDispatcher()
  private var renderer: NshView? = null

  fun receive(packet: String) {
    try {
      renderer?.let {
        if (!it.send("patch", packet)) fail()
        return
      }
      val app = NshView(context)
      renderer = app
      addView(app, LayoutParams(MATCH_PARENT, MATCH_PARENT))
      app.setErrorListener { fail() }
      app.handle("transcript") { value, _ ->
        if (value is String) onTranscript(mapOf("data" to value))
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
    post { onFailure(emptyMap()) }
  }

  // Native-stack detaches screens temporarily. Only an actual drop ends this view's engine.
  fun destroy() {
    renderer?.destroy()
    renderer = null
  }
}
