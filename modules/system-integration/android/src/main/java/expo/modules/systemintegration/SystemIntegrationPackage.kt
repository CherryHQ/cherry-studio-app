package expo.modules.systemintegration

import android.app.Activity
import android.content.Context
import com.facebook.react.ReactActivity
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

class SystemIntegrationPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(object : ReactActivityLifecycleListener {
      override fun onContentChanged(activity: Activity) {
        // React assigns new view IDs on remount. Saving the old tree can overflow the
        // activity stop transaction. Leave the activity's own saved state intact.
        (activity as? ReactActivity)?.reactDelegate?.reactRootView?.setSaveFromParentEnabled(false)
      }
    })
}
