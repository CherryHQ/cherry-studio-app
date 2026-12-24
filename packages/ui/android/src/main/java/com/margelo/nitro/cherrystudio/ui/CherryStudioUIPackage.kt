package com.margelo.nitro.cherrystudio.ui

import com.facebook.react.BaseReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.module.model.ReactModuleInfo
import com.facebook.react.module.model.ReactModuleInfoProvider
import com.facebook.react.uimanager.ViewManager

class CherryStudioUIPackage : BaseReactPackage() {
    override fun getModule(name: String, reactContext: ReactApplicationContext): NativeModule? =
        if (name == CherryMessageSelection.NAME) CherryMessageSelection(reactContext) else null

    override fun getReactModuleInfoProvider(): ReactModuleInfoProvider =
        ReactModuleInfoProvider {
            val name = CherryMessageSelection.NAME
            mapOf(name to ReactModuleInfo(
                name, CherryMessageSelection::class.java.name,
                canOverrideExistingModule = false, needsEagerInit = false,
                isCxxModule = false, isTurboModule = false,
            ))
        }

    override fun createViewManagers(
        reactContext: ReactApplicationContext,
    ): List<ViewManager<*, *>> = listOf(CherryMenuViewManager(), CherryBackgroundPressViewManager())

    companion object {
        init {
            CherryStudioUIOnLoad.initializeNative()
        }
    }
}
