package com.margelo.nitro.cherrystudio.ui

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.TextView
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.UIManagerHelper
import java.text.BreakIterator

internal class CherryMessageSelection(context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
    companion object {
        const val NAME = "CherryMessageSelection"
    }

    private var selection: Selection? = null

    override fun getName() = NAME

    @ReactMethod
    fun select(tags: ReadableArray, x: Double, y: Double, promise: Promise) {
        reactApplicationContext.runOnUiQueueThread {
            selection?.finish()
            val density = reactApplicationContext.resources.displayMetrics.density
            val hit = TextHit((x * density).toFloat(), (y * density).toFloat())
            for (index in 0 until tags.size()) {
                val tag = tags.getInt(index)
                val manager = UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, tag)
                manager?.resolveView(tag)?.let(hit::visit)
            }
            val text = hit.selectWord()
            if (text == null) {
                promise.resolve(null)
            } else {
                selection = Selection(tags.getInt(0), text, promise)
            }
        }
    }

    @ReactMethod
    fun dismiss(tag: Double) {
        reactApplicationContext.runOnUiQueueThread {
            selection?.takeIf { it.owner == tag.toInt() }?.finish()
        }
    }

    override fun invalidate() {
        reactApplicationContext.runOnUiQueueThread { selection?.finish() }
        super.invalidate()
    }

    // Watch the native selection, without replacing the renderer's ActionMode.Callback.
    private inner class Selection(val owner: Int, val text: TextView, val promise: Promise) :
        ViewTreeObserver.OnPreDrawListener, View.OnAttachStateChangeListener {
        init {
            text.addOnAttachStateChangeListener(this)
            text.viewTreeObserver.addOnPreDrawListener(this)
        }

        override fun onPreDraw(): Boolean {
            if (!text.hasSelection() || !text.isFocused) finish()
            return true
        }

        override fun onViewAttachedToWindow(view: View) = Unit
        override fun onViewDetachedFromWindow(view: View) = finish()

        fun finish() {
            if (selection !== this) return
            selection = null
            text.removeOnAttachStateChangeListener(this)
            if (text.viewTreeObserver.isAlive) text.viewTreeObserver.removeOnPreDrawListener(this)
            if (text.isFocused) text.clearFocus()
            promise.resolve(null)
        }
    }

    private class TextHit(val x: Float, val y: Float) {
        private val location = IntArray(2)
        private var nearest: TextView? = null
        private var distance = Float.MAX_VALUE

        fun visit(view: View) {
            if (distance == 0f || !view.isShown || view.alpha == 0f) return
            if (view is ViewGroup) {
                for (index in 0 until view.childCount) visit(view.getChildAt(index))
            } else if (view is TextView && view.isTextSelectable && view.text.isNotEmpty()) {
                view.getLocationInWindow(location)
                val dx = maxOf(0f, location[0] - x, x - location[0] - view.width)
                val dy = maxOf(0f, location[1] - y, y - location[1] - view.height)
                val d = dx * dx + dy * dy
                if (d < distance) {
                    distance = d
                    nearest = view
                }
            }
        }

        fun selectWord(): TextView? {
            val text = nearest ?: return null
            text.getLocationInWindow(location)
            val offset = text.getOffsetForPosition(x - location[0], y - location[1])
                .coerceIn(0, text.length() - 1)
            val words = BreakIterator.getWordInstance(text.textLocale)
            words.setText(text.text.toString())
            val end = words.following(offset)
            val start = words.previous()
            if (start < 0 || end <= start) return null
            // TextView starts its own floating action mode for this action. No
            // simulated taps, so selecting a URL cannot also navigate to it.
            val args = Bundle().apply {
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, start)
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, end)
            }
            return text.takeIf {
                it.performAccessibilityAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, args)
            }
        }
    }
}
