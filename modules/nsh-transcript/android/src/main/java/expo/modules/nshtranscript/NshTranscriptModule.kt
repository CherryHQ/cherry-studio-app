package expo.modules.nshtranscript

import android.content.Context
import android.view.MotionEvent
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import com.facebook.react.uimanager.events.NativeGestureUtil
import com.longbridge.nsh.NshComponent
import com.longbridge.nsh.NshComponentContext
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
      // Expose only Fabric's logical children. The physical child is always the NSH reader.
      GroupView<NshTranscriptView> {
        AddChildView<NshMessageView> { parent, child, index -> parent.mount(child, index) }
        GetChildCount { it.messages.size }
        GetChildViewAt<NshMessageView> { parent, index -> parent.messages.getOrNull(index) }
        RemoveChildViewAt { parent, index -> parent.unmount(index) }
        RemoveChildView<NshMessageView> { parent, child ->
          parent.unmount(parent.messages.indexOf(child))
        }
      }
      OnViewDestroys { view: NshTranscriptView -> view.destroy() }
    }
    View(NshMessageView::class) {
      Prop("messageId") { view: NshMessageView, id: String -> view.messageId = id }
    }
  }
}

class NshTranscriptView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true
  private val onTranscript by EventDispatcher()
  private val onFailure by EventDispatcher()
  private var renderer: NshView? = null
  internal val messages = mutableListOf<NshMessageView>()
  private val slots = mutableSetOf<MessageSlot>()

  // Android cancels the physical child when the NSH scroller intercepts a drag. React's
  // root also tracks the press, so it must receive the same cancellation before release.
  private var cancelledMessageTouch = false
  private var handlingDrag = false

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    cancelledMessageTouch = false
    val handled = super.dispatchTouchEvent(event)
    when (event.actionMasked) {
      MotionEvent.ACTION_MOVE -> if (cancelledMessageTouch && !handlingDrag) {
        handlingDrag = true
        NativeGestureUtil.notifyNativeGestureStarted(this, event)
      }
      MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> if (handlingDrag) {
        handlingDrag = false
        NativeGestureUtil.notifyNativeGestureEnded(this, event)
      }
    }
    return handled
  }

  internal fun mount(child: NshMessageView, index: Int) {
    messages.add(index, child)
    slots.firstOrNull { it.messageId == child.messageId }?.attach(child)
  }

  internal fun unmount(index: Int) {
    if (index !in messages.indices) return
    val child = messages.removeAt(index)
    (child.parent as? MessageSlot)?.removeView(child)
  }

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
      app.registerComponent("cherry.message") { component ->
        MessageSlot(component).also { slots.add(it) }
      }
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
    slots.clear()
    messages.clear()
  }

  // NSH sizes the slot. Fabric independently measures and positions its child at (0, 0).
  internal inner class MessageSlot(private val component: NshComponentContext) :
    ViewGroup(component.context), NshComponent {
    var messageId: String? = null
      private set

    override fun view() = this

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
      if (event.actionMasked == MotionEvent.ACTION_CANCEL) cancelledMessageTouch = true
      return super.dispatchTouchEvent(event)
    }

    override fun setProp(name: String, value: Any?) {
      if (name != "messageId" || messageId == value) return
      removeAllViews()
      messageId = value as? String
      val child = messages.firstOrNull { it.messageId == messageId }
      if (child != null) attach(child)
    }

    fun attach(child: NshMessageView) {
      if (child.parent === this) return
      (child.parent as? MessageSlot)?.removeView(child)
      addView(child)
      reportSize(child)
    }

    fun reportSize(child: NshMessageView) {
      if (child.height <= 0) return
      val height = child.height / resources.displayMetrics.density
      component.emit("sizeChange", mapOf("messageId" to child.messageId, "height" to height))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

    override fun destroy() {
      slots.remove(this)
      removeAllViews()
    }
  }
}

class NshMessageView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  var messageId = ""

  override fun onMeasure(widthSpec: Int, heightSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthSpec), MeasureSpec.getSize(heightSpec))
  }

  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) = Unit

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    (parent as? NshTranscriptView.MessageSlot)?.reportSize(this)
  }
}
