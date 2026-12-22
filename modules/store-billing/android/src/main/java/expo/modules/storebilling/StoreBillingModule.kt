package expo.modules.storebilling

import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesUpdatedListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

private const val PENDING_PURCHASE_RECOVERY_DELAY_MS = 2_500L

class StoreBillingModule : Module() {
  @Volatile private var workerStarted = false
  private val workerThread by lazy {
    HandlerThread("StoreBilling").apply {
      start()
      workerStarted = true
    }
  }
  private val workerHandler by lazy { Handler(workerThread.looper) }
  private val mainHandler = Handler(Looper.getMainLooper())
  private var billingClient: BillingClient? = null
  private var connecting = false
  private var connectionAttempt = 0
  private var isObserving = false
  @Volatile private var destroyed = false
  private val connectionRequests = mutableListOf<ConnectionRequest>()
  private val productsById = mutableMapOf<String, ProductDetails>()
  @Volatile private var pendingPurchase: PendingPurchase? = null

  private class ConnectionRequest(
    val onReady: (BillingClient) -> Unit,
    val onError: (String) -> Unit
  )

  private class PendingPurchase(val productId: String, val promise: Promise) {
    @Volatile var launched = false
    var launch: Runnable? = null
    var recoveryCheck: Runnable? = null
  }

  private val purchasesUpdatedListener = PurchasesUpdatedListener { result, purchases ->
    workerHandler.post { handlePurchaseUpdate(result, purchases.orEmpty()) }
  }

  override fun definition() = ModuleDefinition {
    Name("StoreBilling")
    Constant("apiVersion") { 1 }
    Events("purchaseUpdate")

    AsyncFunction("getProducts") { items: List<Map<String, Any?>>, promise: Promise ->
      workerHandler.post {
        val productIds = items.mapNotNull { nonBlank(it["productId"]) }.distinct()
        if (productIds.isEmpty()) {
          promise.resolve(emptyList<Map<String, Any?>>())
          return@post
        }
        ensureConnected(onError = { reject(promise, it) }) { client ->
          queryProducts(client, productIds, onError = { reject(promise, it) }) { products ->
            val byId = products.associateBy { it.productId }
            promise.resolve(items.mapNotNull { item ->
              val productId = nonBlank(item["productId"]) ?: return@mapNotNull null
              val details = byId[productId] ?: return@mapNotNull null
              val offer = resolveOffer(details, nonBlank(item["basePlanId"])) ?: return@mapNotNull null
              val phase = offer.pricingPhases.pricingPhaseList.lastOrNull() ?: return@mapNotNull null
              buildMap<String, String> {
                put("productId", details.productId)
                put("basePlanId", offer.basePlanId)
                put("offerToken", offer.offerToken)
                put("displayPrice", phase.formattedPrice)
                put("currencyCode", phase.priceCurrencyCode)
                put("displayName", details.name)
                nonBlank(details.description)?.let { put("description", it) }
                nonBlank(phase.billingPeriod)?.let { put("billingPeriod", it) }
              }
            })
          }
        }
      }
    }

    AsyncFunction("purchase") { input: Map<String, Any?>, promise: Promise ->
      workerHandler.post {
        purchase(input, promise)
      }
    }

    AsyncFunction("getCurrentEntitlements") { promise: Promise ->
      workerHandler.post {
        ensureConnected(onError = { reject(promise, it) }) { client ->
          val params = QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS)
            .build()
          client.queryPurchasesAsync(params) { result, purchases ->
            workerHandler.post {
              when {
                destroyed -> reject(promise, "ERR_PLAY_UNAVAILABLE")
                result.responseCode != BillingResponseCode.OK ->
                  reject(promise, billingErrorCode(result.responseCode))
                else -> promise.resolve(purchases.flatMap(::entitlementRecords))
              }
            }
          }
        }
      }
    }

    // Cloud acknowledges Play purchases after granting the entitlement.
    AsyncFunction("finishTransaction") { _: String, promise: Promise ->
      workerHandler.post { promise.resolve(false) }
    }
    AsyncFunction("syncAppStore") { promise: Promise ->
      workerHandler.post { promise.resolve() }
    }

    OnStartObserving("purchaseUpdate") { workerHandler.post { isObserving = !destroyed } }
    OnStopObserving("purchaseUpdate") { workerHandler.post { isObserving = false } }
    OnActivityEntersForeground {
      if (workerStarted) workerHandler.post { schedulePendingPurchaseRecovery() }
    }
    OnActivityEntersBackground {
      if (workerStarted) workerHandler.post { cancelPendingPurchaseRecovery() }
    }
    OnDestroy {
      destroyed = true
      if (workerStarted) workerHandler.post {
        isObserving = false
        ++connectionAttempt
        pendingPurchase?.let { failPurchase(it, "ERR_PLAY_UNAVAILABLE") }
        settleConnection(null, "ERR_PLAY_UNAVAILABLE")
        val clientToClose = billingClient
        billingClient = null
        productsById.clear()
        if (clientToClose != null) closeClientOnMain(clientToClose)
        workerThread.quitSafely()
      }
    }
  }

  private fun closeClientOnMain(client: BillingClient) {
    // Serialize endConnection() with launchBillingFlow() on the main looper.
    mainHandler.post {
      try {
        client.endConnection()
      } catch (_: Exception) {
        // Ignore teardown errors from a disconnected or broken Play Billing service.
      }
    }
  }

  private fun ensureConnected(onError: (String) -> Unit, onReady: (BillingClient) -> Unit) {
    val context = appContext.reactContext
    if (destroyed || context == null) {
      onError("ERR_PLAY_UNAVAILABLE")
      return
    }
    val client = billingClient ?: BillingClient.newBuilder(context.applicationContext)
      .setListener(purchasesUpdatedListener)
      .enablePendingPurchases(
        PendingPurchasesParams.newBuilder()
          .enableOneTimeProducts()
          .enablePrepaidPlans()
          .build()
      )
      .build()
      .also { billingClient = it }
    if (client.isReady) {
      onReady(client)
      return
    }

    connectionRequests.add(ConnectionRequest(onReady, onError))
    if (connecting) return
    connecting = true
    val attempt = ++connectionAttempt
    try {
      client.startConnection(object : BillingClientStateListener {
        override fun onBillingSetupFinished(result: BillingResult) {
          workerHandler.post {
            if (destroyed || attempt != connectionAttempt || billingClient !== client) return@post
            if (result.responseCode == BillingResponseCode.OK && client.isReady) {
              settleConnection(client)
            } else {
              settleConnection(null, "ERR_PLAY_UNAVAILABLE")
            }
          }
        }

        override fun onBillingServiceDisconnected() {
          workerHandler.post {
            if (destroyed || attempt != connectionAttempt || billingClient !== client) return@post
            pendingPurchase?.let { failPurchase(it, "ERR_PLAY_UNAVAILABLE") }
            settleConnection(null, "ERR_PLAY_UNAVAILABLE")
          }
        }
      })
    } catch (_: Exception) {
      // BillingClient may already be wedged in CONNECTING; discard and close it so retries recreate a clean client.
      if (attempt == connectionAttempt && billingClient === client) {
        ++connectionAttempt
        billingClient = null
        productsById.clear()
      }
      closeClientOnMain(client)
      settleConnection(null, "ERR_PLAY_UNAVAILABLE")
    }
  }

  private fun settleConnection(client: BillingClient?, errorCode: String = "ERR_PLAY_UNAVAILABLE") {
    connecting = false
    val requests = connectionRequests.toList()
    connectionRequests.clear()
    requests.forEach { request ->
      if (client == null) request.onError(errorCode) else request.onReady(client)
    }
  }

  private fun queryProducts(
    client: BillingClient,
    productIds: List<String>,
    onError: (String) -> Unit,
    onResult: (List<ProductDetails>) -> Unit
  ) {
    val params = QueryProductDetailsParams.newBuilder()
      .setProductList(productIds.map { id ->
        QueryProductDetailsParams.Product.newBuilder()
          .setProductId(id)
          .setProductType(BillingClient.ProductType.SUBS)
          .build()
      })
      .build()
    client.queryProductDetailsAsync(params) { result, queryResult ->
      workerHandler.post {
        when {
          destroyed -> onError("ERR_PLAY_UNAVAILABLE")
          result.responseCode != BillingResponseCode.OK -> onError(billingErrorCode(result.responseCode))
          else -> {
            val products = queryResult.productDetailsList
            productIds.forEach { productsById.remove(it) }
            products.forEach { productsById[it.productId] = it }
            onResult(products)
          }
        }
      }
    }
  }

  private fun resolveOffer(
    details: ProductDetails,
    basePlanId: String?,
    offerToken: String? = null
  ): ProductDetails.SubscriptionOfferDetails? {
    val matches = details.subscriptionOfferDetails.orEmpty()
      .filter { basePlanId == null || it.basePlanId == basePlanId }
    if (offerToken != null) return matches.firstOrNull { it.offerToken == offerToken }
    return matches.firstOrNull { it.offerId == null } ?: matches.firstOrNull()
  }

  private fun purchase(input: Map<String, Any?>, promise: Promise) {
    val productId = nonBlank(input["productId"]) ?: return reject(promise, "ERR_PRODUCT_NOT_FOUND")
    val accountToken = nonBlank(input["accountToken"])
    if (accountToken == null || accountToken.length > 64) {
      return reject(promise, "ERR_INVALID_ACCOUNT_TOKEN")
    }
    if (pendingPurchase != null) return reject(promise, "ERR_PURCHASE_IN_PROGRESS")

    val basePlanId = nonBlank(input["basePlanId"])
    val offerToken = nonBlank(input["offerToken"])
    val pending = PendingPurchase(productId, promise)
    pendingPurchase = pending
    ensureConnected(onError = { failPurchase(pending, it) }) { client ->
      val cached = productsById[productId]
      if (cached != null) {
        launchPurchase(client, pending, cached, basePlanId, offerToken, accountToken)
      } else {
        queryProducts(client, listOf(productId), onError = { failPurchase(pending, it) }) { products ->
          val details = products.firstOrNull { it.productId == productId }
          if (details == null) failPurchase(pending, "ERR_PRODUCT_NOT_FOUND")
          else launchPurchase(client, pending, details, basePlanId, offerToken, accountToken)
        }
      }
    }
  }

  private fun launchPurchase(
    client: BillingClient,
    pending: PendingPurchase,
    details: ProductDetails,
    basePlanId: String?,
    offerToken: String?,
    accountToken: String
  ) {
    if (pendingPurchase !== pending) return
    val offer = resolveOffer(details, basePlanId, offerToken)
      ?: return failPurchase(pending, "ERR_OFFER_NOT_FOUND")
    val product = BillingFlowParams.ProductDetailsParams.newBuilder()
      .setProductDetails(details)
      .setOfferToken(offer.offerToken)
      .build()
    val params = BillingFlowParams.newBuilder()
      .setProductDetailsParamsList(listOf(product))
      .setObfuscatedAccountId(accountToken)
      .build()
    val launch = Runnable {
      if (destroyed || pendingPurchase !== pending) return@Runnable
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        workerHandler.post { failPurchase(pending, "ERR_NO_ACTIVITY") }
        return@Runnable
      }
      pending.launched = true
      val code = try {
        client.launchBillingFlow(activity, params).responseCode
      } catch (_: Exception) {
        workerHandler.post { failPurchase(pending, "ERR_PLAY_UNAVAILABLE") }
        return@Runnable
      }
      if (code != BillingResponseCode.OK) {
        workerHandler.post {
          if (clearPendingPurchase(pending)) settlePurchaseResponse(pending.promise, code)
        }
      }
    }
    pending.launch = launch
    mainHandler.post(launch)
  }

  private fun schedulePendingPurchaseRecovery() {
    val active = pendingPurchase?.takeIf { it.launched } ?: return
    cancelPendingPurchaseRecovery()
    val check = Runnable {
      active.recoveryCheck = null
      recoverStalePendingPurchase(active)
    }
    active.recoveryCheck = check
    workerHandler.postDelayed(check, PENDING_PURCHASE_RECOVERY_DELAY_MS)
  }

  private fun cancelPendingPurchaseRecovery() {
    val active = pendingPurchase ?: return
    active.recoveryCheck?.let { workerHandler.removeCallbacks(it) }
    active.recoveryCheck = null
  }

  private fun recoverStalePendingPurchase(active: PendingPurchase) {
    if (destroyed || pendingPurchase !== active || !active.launched) return
    ensureConnected(onError = { failPurchase(active, it) }) { client ->
      if (destroyed || pendingPurchase !== active) return@ensureConnected
      val params = QueryPurchasesParams.newBuilder()
        .setProductType(BillingClient.ProductType.SUBS)
        .build()
      client.queryPurchasesAsync(params) { result, purchases ->
        workerHandler.post {
          if (destroyed || pendingPurchase !== active) return@post
          if (result.responseCode != BillingResponseCode.OK) {
            failPurchase(active, billingErrorCode(result.responseCode))
            return@post
          }
          val matched = purchases.firstOrNull {
            active.productId in it.products &&
              (it.purchaseState == Purchase.PurchaseState.PURCHASED ||
                it.purchaseState == Purchase.PurchaseState.PENDING)
          }
          if (!clearPendingPurchase(active)) return@post
          active.promise.resolve(
            if (matched != null) purchaseResponseFor(active.productId, matched)
            else purchaseResult("cancelled")
          )
        }
      }
    }
  }

  private fun handlePurchaseUpdate(result: BillingResult, purchases: List<Purchase>) {
    if (destroyed) return
    val active = pendingPurchase?.takeIf { it.launched }
    val code = result.responseCode
    if (active == null) {
      if (code == BillingResponseCode.OK) purchases.forEach(::emitPurchase)
      return
    }
    if (code != BillingResponseCode.OK) {
      if (clearPendingPurchase(active)) settlePurchaseResponse(active.promise, code)
      return
    }

    val purchase = purchases.firstOrNull { active.productId in it.products }
    if (purchase == null && purchases.isNotEmpty()) {
      purchases.forEach(::emitPurchase)
      return
    }
    if (!clearPendingPurchase(active)) return
    active.promise.resolve(purchaseResponseFor(active.productId, purchase))
    purchases.filter { it !== purchase }.forEach(::emitPurchase)
  }

  private fun purchaseResponseFor(productId: String, purchase: Purchase?): Map<String, Any?> {
    if (purchase == null) {
      return purchaseResult("unverified") + ("productId" to productId)
    }
    return when (purchase.purchaseState) {
      Purchase.PurchaseState.PURCHASED -> purchaseResult("purchased") + mapOf(
        "productId" to productId,
        "purchaseReference" to purchase.purchaseToken
      )
      Purchase.PurchaseState.PENDING -> purchaseResult("pending") + ("productId" to productId)
      else -> purchaseResult("unverified") + ("productId" to productId)
    }
  }

  private fun emitPurchase(purchase: Purchase) {
    if (isObserving) {
      entitlementRecords(purchase).forEach { sendEvent("purchaseUpdate", it) }
    }
  }

  private fun entitlementRecords(purchase: Purchase): List<Map<String, Any?>> {
    val state = when (purchase.purchaseState) {
      Purchase.PurchaseState.PURCHASED -> "purchased"
      Purchase.PurchaseState.PENDING -> "pending"
      else -> return emptyList()
    }
    val obfuscatedId = nonBlank(purchase.accountIdentifiers?.obfuscatedAccountId)
    return purchase.products.map { productId ->
      buildMap {
        put("provider", "google_play")
        put("productId", productId)
        put("purchaseReference", purchase.purchaseToken)
        put("state", state)
        put("isUnfinished", state == "purchased" && !purchase.isAcknowledged)
        if (obfuscatedId != null) put("appAccountToken", obfuscatedId)
      }
    }
  }

  private fun settlePurchaseResponse(promise: Promise, code: Int) {
    when (code) {
      BillingResponseCode.USER_CANCELED -> promise.resolve(purchaseResult("cancelled"))
      BillingResponseCode.ITEM_ALREADY_OWNED -> reject(promise, "ERR_ITEM_ALREADY_OWNED")
      else -> reject(promise, billingErrorCode(code))
    }
  }

  private fun clearPendingPurchase(pending: PendingPurchase): Boolean {
    if (pendingPurchase !== pending) return false
    pending.launch?.let { mainHandler.removeCallbacks(it) }
    pending.recoveryCheck?.let { workerHandler.removeCallbacks(it) }
    pending.recoveryCheck = null
    pendingPurchase = null
    return true
  }

  private fun failPurchase(pending: PendingPurchase, code: String) {
    if (!clearPendingPurchase(pending)) return
    reject(pending.promise, code)
  }

  private fun purchaseResult(status: String) = mapOf("status" to status, "provider" to "google_play")
  private fun billingErrorCode(code: Int) = "ERR_PLAY_BILLING_$code"
  private fun reject(promise: Promise, code: String) = promise.reject(code, "Google Play billing request failed", null)
  private fun nonBlank(value: Any?) = (value as? String)?.takeIf { it.isNotBlank() }
}
