package expo.modules.wechatpay

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.tencent.mm.opensdk.constants.ConstantsAPI
import com.tencent.mm.opensdk.modelbase.BaseReq
import com.tencent.mm.opensdk.modelbase.BaseResp
import com.tencent.mm.opensdk.modelbiz.WXLaunchMiniProgram
import com.tencent.mm.opensdk.modelpay.PayReq
import com.tencent.mm.opensdk.openapi.IWXAPIEventHandler
import com.tencent.mm.opensdk.openapi.WXAPIFactory
import com.tencent.mm.opensdk.utils.ILog
import com.tencent.mm.opensdk.utils.Log as WxLog
import expo.modules.kotlin.Promise

private const val FOREGROUND_RECOVERY_DELAY_MS = 2_500L
private const val WECHAT_PACKAGE_NAME = "com.tencent.mm"

data class WechatPayRequest(
  val appId: String,
  val partnerId: String,
  val prepayId: String,
  val packageValue: String,
  val nonceStr: String,
  val timeStamp: String,
  val sign: String
)

data class WechatMiniProgramRequest(
  val appId: String,
  val userName: String,
  val path: String,
  val miniprogramType: Int = 0
)

object WechatPayBridge {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var pendingPay: PendingPay? = null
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

  private class PendingPay(val appId: String, val promise: Promise) {
    var launched = false
    var recoveryCheck: Runnable? = null
  }

  private val eventHandler = object : IWXAPIEventHandler {
    override fun onReq(req: BaseReq?) = Unit

    override fun onResp(resp: BaseResp?) {
      if (resp == null || resp.type != ConstantsAPI.COMMAND_PAY_BY_WX) return
      val active = pendingPay ?: return
      if (!clearPendingPay(active)) return
      val payload = when (resp.errCode) {
        BaseResp.ErrCode.ERR_OK -> mapOf("status" to "ok")
        BaseResp.ErrCode.ERR_USER_CANCEL -> mapOf("status" to "cancelled")
        else -> mapOf("status" to "failed", "errCode" to resp.errCode)
      }
      active.promise.resolve(payload)
    }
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

  fun startPay(context: Context, request: WechatPayRequest, promise: Promise) {
    val appContext = context.applicationContext
    mainHandler.post {
      if (pendingPay != null) {
        promise.reject("ERR_WECHAT_PAY_IN_PROGRESS", "WeChat Pay request already in progress", null)
        return@post
      }

      try {
        silenceSdkLogs()
        val api = WXAPIFactory.createWXAPI(appContext, request.appId, true)
        if (!api.isWXAppInstalled) {
          promise.resolve(mapOf("status" to "not_installed"))
          return@post
        }

        api.registerApp(request.appId)
        val payReq = PayReq().apply {
          appId = request.appId
          partnerId = request.partnerId
          prepayId = request.prepayId
          packageValue = request.packageValue
          nonceStr = request.nonceStr
          timeStamp = request.timeStamp
          sign = request.sign
        }

        val pending = PendingPay(request.appId, promise)
        pendingPay = pending
        val sent = api.sendReq(payReq)
        if (!sent) {
          if (clearPendingPay(pending)) {
            promise.resolve(mapOf("status" to "failed"))
          }
          return@post
        }
        pending.launched = true
      } catch (_: Throwable) {
        pendingPay?.let { active ->
          if (active.promise === promise && clearPendingPay(active)) {
            promise.reject("ERR_WECHAT_UNAVAILABLE", "Could not start WeChat Pay", null)
          }
        } ?: promise.reject("ERR_WECHAT_UNAVAILABLE", "Could not start WeChat Pay", null)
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

  fun handleEntryIntent(activity: Activity, intent: Intent?) {
    val appContext = activity.applicationContext
    val action = Runnable {
      val activeAppId = pendingPay?.appId ?: return@Runnable
      if (intent == null) return@Runnable
      try {
        silenceSdkLogs()
        val api = WXAPIFactory.createWXAPI(appContext, activeAppId, true)
        api.handleIntent(intent, eventHandler)
      } catch (_: Throwable) {
        val active = pendingPay ?: return@Runnable
        if (clearPendingPay(active)) {
          active.promise.resolve(mapOf("status" to "failed"))
        }
      }
    }
    if (Looper.myLooper() == Looper.getMainLooper()) {
      action.run()
    } else {
      mainHandler.post(action)
    }
  }

  fun scheduleForegroundRecovery() {
    mainHandler.post {
      val active = pendingPay?.takeIf { it.launched } ?: return@post
      cancelRecoveryRunnable(active)
      val check = Runnable {
        active.recoveryCheck = null
        if (clearPendingPay(active)) {
          active.promise.resolve(mapOf("status" to "returned_without_callback"))
        }
      }
      active.recoveryCheck = check
      mainHandler.postDelayed(check, FOREGROUND_RECOVERY_DELAY_MS)
    }
  }

  fun cancelForegroundRecovery() {
    mainHandler.post {
      val active = pendingPay ?: return@post
      cancelRecoveryRunnable(active)
    }
  }

  fun destroy() {
    mainHandler.post {
      val active = pendingPay ?: return@post
      if (clearPendingPay(active)) {
        active.promise.reject("ERR_WECHAT_UNAVAILABLE", "WeChat Pay module destroyed", null)
      }
    }
  }

  private fun cancelRecoveryRunnable(pending: PendingPay) {
    pending.recoveryCheck?.let { mainHandler.removeCallbacks(it) }
    pending.recoveryCheck = null
  }

  private fun clearPendingPay(pending: PendingPay): Boolean {
    if (pendingPay !== pending) return false
    cancelRecoveryRunnable(pending)
    pendingPay = null
    return true
  }
}
