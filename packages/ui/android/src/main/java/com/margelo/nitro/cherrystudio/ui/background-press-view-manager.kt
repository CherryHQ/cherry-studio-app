package com.margelo.nitro.cherrystudio.ui

import android.widget.FrameLayout
import com.facebook.react.uimanager.ReactStylesDiffMap
import com.facebook.react.uimanager.StateWrapper
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.ViewGroupManager
import com.margelo.nitro.R.id.associated_hybrid_view_tag
import com.margelo.nitro.cherrystudio.ui.views.HybridCherryBackgroundPressViewStateUpdater

class CherryBackgroundPressViewManager : ViewGroupManager<FrameLayout>() {
    private class HybridViewHolder(
        val hybridView: HybridCherryBackgroundPressView,
        var lastState: StateWrapper? = null,
    )

    override fun getName(): String = "CherryBackgroundPressView"

    override fun createViewInstance(reactContext: ThemedReactContext): FrameLayout {
        val hybrid = HybridCherryBackgroundPressView(reactContext)
        return (hybrid.view as FrameLayout).also { it.setTag(associated_hybrid_view_tag, HybridViewHolder(hybrid)) }
    }

    override fun updateState(view: FrameLayout, props: ReactStylesDiffMap, stateWrapper: StateWrapper): Any? {
        val holder = view.getTag(associated_hybrid_view_tag) as? HybridViewHolder
            ?: error("Couldn't find HybridCherryBackgroundPressView for $view")
        val hybrid = holder.hybridView
        val oldState = holder.lastState
        hybrid.beforeUpdate()
        HybridCherryBackgroundPressViewStateUpdater.updateViewProps(hybrid, stateWrapper, oldState)
        hybrid.afterUpdate()
        holder.lastState = stateWrapper
        return super.updateState(view, props, stateWrapper)
    }

    override fun needsCustomLayoutForChildren(): Boolean = false

    override fun onDropViewInstance(view: FrameLayout) {
        val holder = view.getTag(associated_hybrid_view_tag) as? HybridViewHolder
        holder?.lastState = null
        holder?.hybridView?.onDropView()
        super.onDropViewInstance(view)
    }
}
