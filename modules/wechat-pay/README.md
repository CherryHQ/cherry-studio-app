# WeChat Pay

This local Android-only Expo module wraps Tencent's official WeChat OpenSDK (`com.tencent.mm.opensdk:wechat-sdk-android`) to check whether WeChat is installed and launch native WeChat Pay (`PayReq`) using server-signed order parameters.

Cloud owns quote pricing, order creation, parameter signing, payment verification, and subscription entitlements. A client-side SDK `ok` result only signals that the app should confirm the order status with Cloud; it never grants access by itself.

The module emits no logs or telemetry containing `appId`, `partnerId`, `prepayId`, `nonceStr`, `sign`, or other payment secrets.
