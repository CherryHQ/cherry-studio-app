package com.margelo.nitro.cherrystudio.ui

import android.graphics.Path
import android.graphics.RectF
import android.os.Bundle
import android.text.TextUtils
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.TextView
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.WritableArray
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.UIManagerHelper
import java.text.BreakIterator

internal class CherryMessageSelection(context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {
    companion object {
        const val NAME = "CherryMessageSelection"
    }

    private var selection: Selection? = null

    override fun getName() = NAME

    // Read the existing glyph layout once. Never focus the view or replace its selection.
    @ReactMethod
    fun locate(tag: Double, passage: String, start: Double, length: Double, promise: Promise) {
        reactApplicationContext.runOnUiQueueThread {
            val id = tag.toInt()
            val manager = UIManagerHelper.getUIManagerForReactTag(reactApplicationContext, id)
            val row = try {
                manager?.resolveView(id)
            } catch (_: IllegalViewOperationException) {
                // The list can unmount the requested row before the UI thread runs.
                null
            }
            if (row == null || !row.isAttachedToWindow || start < 0 || length <= 0 ||
                start + length > passage.length) {
                promise.resolve(null)
                return@runOnUiQueueThread
            }
            val hit = PassageHit(passage, start.toInt(), length.toInt())
            promise.resolve(if (hit.visit(row)) hit.rects(row) else null)
        }
    }

    private class PassageHit(
        private val passage: String,
        private val start: Int,
        private val length: Int,
    ) {
        private val keyword = passage.substring(start, start + length)
        private var needsContext = false
        private var found: TextView? = null
        private var offset = 0

        fun visit(view: View): Boolean {
            if (view.visibility != View.VISIBLE || view.alpha == 0f) return true
            if (view is ViewGroup) {
                for (index in 0 until view.childCount) if (!visit(view.getChildAt(index))) return false
            } else if (view is TextView && !view.onCheckIsTextEditor()) {
                return visitText(view)
            }
            return true
        }

        // Snippets flatten Markdown breaks. Only require the sentence when the keyword repeats.
        private fun visitText(view: TextView): Boolean {
            val text = view.text
            var from = 0
            if (!needsContext) {
                var index = TextUtils.indexOf(text, keyword)
                if (index < 0) return true
                val first = found
                if (first == null) {
                    found = view
                    offset = index
                    index = TextUtils.indexOf(text, keyword, index + 1)
                    if (index < 0) return true
                }
                if (keyword.length == passage.length) return false
                // Check only the first hit's immediate context, then continue from the second hit.
                needsContext = true
                val firstText = first?.text ?: text
                val base = offset - start
                if (base < 0 || base + passage.length > firstText.length ||
                    !TextUtils.regionMatches(firstText, base, passage, 0, passage.length)) {
                    found = null
                }
                from = maxOf(0, index - start)
            }
            val index = TextUtils.indexOf(text, passage, from)
            if (index < 0) return true
            if (found != null || TextUtils.indexOf(text, passage, index + 1) >= 0) return false
            found = view
            offset = index + start
            return true
        }

        fun rects(row: View): WritableArray? {
            val text = found ?: return null
            val layout = text.layout ?: return null
            val from = offset
            val end = from + length
            if (end > layout.text.length) return null
            val origin = IntArray(2)
            val point = IntArray(2)
            row.getLocationInWindow(origin)
            text.getLocationInWindow(point)
            val dx = point[0] - origin[0] + text.totalPaddingLeft - text.scrollX
            val dy = point[1] - origin[1] + text.totalPaddingTop - text.scrollY
            val density = row.resources.displayMetrics.density.toDouble()
            val path = Path()
            val rect = RectF()
            val rects = Arguments.createArray()
            for (line in layout.getLineForOffset(from)..layout.getLineForOffset(end - 1)) {
                layout.getSelectionPath(maxOf(from, layout.getLineStart(line)), minOf(end, layout.getLineEnd(line)), path)
                path.computeBounds(rect, true)
                rect.offset(dx.toFloat(), dy.toFloat())
                if (rect.isEmpty || rect.left < 0 || rect.top < 0 || rect.right > row.width || rect.bottom > row.height) continue
                rects.pushMap(Arguments.createMap().apply {
                    putDouble("left", rect.left / density)
                    putDouble("top", rect.top / density)
                    putDouble("width", rect.width() / density)
                    putDouble("height", rect.height() / density)
                })
            }
            return rects
        }
    }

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
