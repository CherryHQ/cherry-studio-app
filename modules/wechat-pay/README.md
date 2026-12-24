# WeChat Pay

This local Android-only Expo module wraps Tencent's official WeChat OpenSDK (`com.tencent.mm.opensdk:wechat-sdk-android`) to check whether WeChat is installed and launch WeChat Mini Program pure entrust (`WXLaunchMiniProgram.Req`) using server-issued signing parameters.

Cloud owns quote pricing, order creation, entrust signing parameters, verification, and subscription entitlements. The module resolves immediately after launching WeChat and never relies on `WXLaunchMiniProgram.Resp` to determine signing or payment outcome.

The module emits no logs or telemetry containing `appId`, `pre_entrustweb_id`, `miniprogram_path`, or other signing secrets.
