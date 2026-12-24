package expo.modules.wechatpay

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.tencent.mm.opensdk.modelbiz.WXLaunchMiniProgram
import com.tencent.mm.opensdk.openapi.WXAPIFactory
import com.tencent.mm.opensdk.utils.ILog
import com.tencent.mm.opensdk.utils.Log as WxLog
import expo.modules.kotlin.Promise

private const val WECHAT_PACKAGE_NAME = "com.tencent.mm"

data class WechatMiniProgramRequest(
  val appId: String,
  val userName: String,
  val path: String,
  val miniprogramType: Int = 0
)

object WechatPayBridge {
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var sdkLogsSilenced = false

  private val noOpWxLog = object : ILog {
    override fun v(tag: String?, msg: String?) = Unit
    override fun d(tag: String?, msg: String?) = Unit
    override fun i(tag: String?, msg: String?) = Unit
    override fun w(tag: String?, msg: String?) = Unit
    override fun e(tag: String?, msg: String?) = Unit
  }

  private fun silenceSdkLogs() {
    if (sdkLogsSilenced) return
    synchronized(this) {
      if (sdkLogsSilenced) return
      // OpenSDK logs appId inside WXAPIFactory.createWXAPI() and registerApp().
      WxLog.setLogImpl(noOpWxLog)
      sdkLogsSilenced = true
    }
  }

  private fun isWechatPackageInstalled(context: Context): Boolean =
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.packageManager.getPackageInfo(
          WECHAT_PACKAGE_NAME,
          PackageManager.PackageInfoFlags.of(0)
        )
      } else {
        @Suppress("DEPRECATION")
        context.packageManager.getPackageInfo(WECHAT_PACKAGE_NAME, 0)
      }
      true
    } catch (_: PackageManager.NameNotFoundException) {
      false
    }

  fun isWechatInstalled(context: Context, appId: String?, promise: Promise) {
    val appContext = context.applicationContext
    mainHandler.post {
      try {
        if (appId.isNullOrBlank()) {
          promise.resolve(isWechatPackageInstalled(appContext))
          return@post
        }
        silenceSdkLogs()
        val api = WXAPIFactory.createWXAPI(appContext, appId, true)
        promise.resolve(api.isWXAppInstalled)
      } catch (_: Throwable) {
        promise.reject("ERR_WECHAT_UNAVAILABLE", "Could not check WeChat installation", null)
      }
    }
  }

  fun launchMiniProgram(context: Context, request: WechatMiniProgramRequest, promise: Promise) {
    val appContext = context.applicationContext
    mainHandler.post {
      try {
        silenceSdkLogs()
        val api = WXAPIFactory.createWXAPI(appContext, request.appId, true)
        if (!api.isWXAppInstalled) {
          promise.resolve(mapOf("status" to "not_installed"))
          return@post
        }

        api.registerApp(request.appId)
        val req = WXLaunchMiniProgram.Req().apply {
          userName = request.userName
          path = request.path
          miniprogramType = request.miniprogramType
        }
        // WeChat pure entrust does not rely on WXLaunchMiniProgram.Resp; resolve immediately
        // so returning to the app never strands the UI in a busy state.
        val sent = api.sendReq(req)
        promise.resolve(mapOf("status" to if (sent) "opened" else "failed"))
      } catch (_: Throwable) {
        promise.reject("ERR_WECHAT_UNAVAILABLE", "Could not launch WeChat Mini Program", null)
      }
    }
  }

}
