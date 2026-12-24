package expo.modules.wechatpay

import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class WechatPayModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WechatPay")
    Constant("apiVersion") { 1 }

    AsyncFunction("isWechatInstalled") { appId: String?, promise: Promise ->
      val normalizedAppId = nonBlank(appId)
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_WECHAT_UNAVAILABLE", "WeChat Pay context unavailable", null)
        return@AsyncFunction
      }
      WechatPayBridge.isWechatInstalled(context, normalizedAppId, promise)
    }

    AsyncFunction("launchMiniProgram") { input: Map<String, Any?>, promise: Promise ->
      val appId = nonBlank(input["appId"])
      val userName = nonBlank(input["userName"])
      val path = nonBlank(input["path"])
      val rawType = input["miniprogramType"]
      val miniprogramType = when (rawType) {
        null -> 0
        is Number -> rawType.toInt()
        else -> -1
      }

      if (appId == null || userName == null || path == null || miniprogramType !in 0..2) {
        promise.reject("ERR_INVALID_WECHAT_PARAMS", "Invalid WeChat Mini Program parameters", null)
        return@AsyncFunction
      }

      val context = appContext.reactContext
      if (context == null) {
        promise.reject("ERR_WECHAT_UNAVAILABLE", "WeChat Pay context unavailable", null)
        return@AsyncFunction
      }

      WechatPayBridge.launchMiniProgram(
        context,
        WechatMiniProgramRequest(
          appId = appId,
          userName = userName,
          path = path,
          miniprogramType = miniprogramType
        ),
        promise
      )
    }

  }

  private fun nonBlank(value: Any?): String? =
    (value as? String)?.trim()?.takeIf { it.isNotEmpty() }
}
