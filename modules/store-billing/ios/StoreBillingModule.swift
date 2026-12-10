import ExpoModulesCore
import Foundation
import StoreKit

public final class StoreBillingModule: Module {
  private let coordinator = StoreKitCoordinator()
  private let observation = AsyncStream<Bool>.makeStream(bufferingPolicy: .bufferingNewest(1))

  public func definition() -> ModuleDefinition {
    Name("StoreBilling")
    Constant("apiVersion") { 1 }
    Events("purchaseUpdate")

    AsyncFunction("getProducts") { (items: [[String: Any]], promise: Promise) -> Void in
      let productIds = items.compactMap { nonBlank($0["productId"]) }
      Task {
        do {
          let products = try await Product.products(for: Set(productIds))
          let byId = Dictionary(uniqueKeysWithValues: products.map { ($0.id, $0) })
          promise.resolve(productIds.compactMap { id -> [String: String]? in
            guard let product = byId[id] else { return nil }
            return [
              "productId": product.id,
              "displayPrice": product.displayPrice,
              "currencyCode": product.priceFormatStyle.currencyCode,
              "displayName": product.displayName,
            ]
          })
        } catch {
          promise.reject("ERR_APP_STORE_UNAVAILABLE", "Could not load App Store products")
        }
      }
    }

    AsyncFunction("purchase") { (input: [String: Any], promise: Promise) -> Void in
      guard let productId = nonBlank(input["productId"]) else {
        promise.reject("ERR_PRODUCT_NOT_FOUND", "Missing App Store product")
        return
      }
      guard let value = nonBlank(input["accountToken"]), let accountToken = UUID(uuidString: value) else {
        promise.reject("ERR_INVALID_ACCOUNT_TOKEN", "Invalid App Store account association")
        return
      }
      Task { [coordinator] in
        do {
          guard let product = try await Product.products(for: [productId]).first else {
            promise.reject("ERR_PRODUCT_NOT_FOUND", "App Store product not found")
            return
          }
          switch try await product.purchase(options: [.appAccountToken(accountToken)]) {
          case .success(.verified(let transaction)):
            await coordinator.remember(transaction)
            promise.resolve([
              "status": "purchased",
              "provider": "app_store",
              "productId": transaction.productID,
              "purchaseReference": String(transaction.id),
            ])
          case .success(.unverified(let transaction, _)):
            promise.resolve(["status": "unverified", "provider": "app_store", "productId": transaction.productID])
          case .pending:
            promise.resolve(["status": "pending", "provider": "app_store", "productId": productId])
          case .userCancelled:
            promise.resolve(["status": "cancelled", "provider": "app_store"])
          @unknown default:
            promise.resolve(["status": "pending", "provider": "app_store", "productId": productId])
          }
        } catch {
          promise.reject("ERR_APP_STORE_PURCHASE", "Could not complete App Store purchase")
        }
      }
    }

    AsyncFunction("finishTransaction") { (transactionId: String, promise: Promise) -> Void in
      Task { [coordinator] in
        promise.resolve(await coordinator.finish(transactionId))
      }
    }

    AsyncFunction("getCurrentEntitlements") { (promise: Promise) -> Void in
      Task { [coordinator] in
        let records = await coordinator.currentEntitlements()
        promise.resolve(records.map(\.payload))
      }
    }

    AsyncFunction("syncAppStore") { (promise: Promise) -> Void in
      Task {
        do {
          try await AppStore.sync()
          promise.resolve()
        } catch {
          promise.reject("ERR_APP_STORE_SYNC", "Could not sync App Store purchases")
        }
      }
    }

    OnCreate {
      let (stream, _) = self.observation
      let emit: @MainActor @Sendable (StoreEntitlement) -> Void = { [weak self] record in
        guard !Task.isCancelled else { return }
        self?.sendEvent("purchaseUpdate", record.payload)
      }
      Task { [coordinator] in
        await coordinator.observe(stream, emit: emit)
      }
    }
    OnStartObserving("purchaseUpdate") { self.observation.continuation.yield(true) }
    OnStopObserving("purchaseUpdate") { self.observation.continuation.yield(false) }
    OnDestroy { self.observation.continuation.finish() }
  }
}

private func nonBlank(_ value: Any?) -> String? {
  guard let value = value as? String, !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  else { return nil }
  return value
}

private struct StoreEntitlement: Sendable {
  let transaction: Transaction
  let isUnfinished: Bool
  var state = "purchased"

  var payload: [String: Any] {
    var fields: [String: Any] = [
      "provider": "app_store",
      "productId": transaction.productID,
      "purchaseReference": String(transaction.id),
      "state": state,
      "isUnfinished": isUnfinished,
    ]
    if state == "purchased", let token = transaction.appAccountToken {
      fields["appAccountToken"] = token.uuidString.lowercased()
    }
    return fields
  }
}

private actor StoreKitCoordinator {
  private var updatesTask: Task<Void, Never>?
  private var unfinishedTransactions: [String: Transaction] = [:]
  private var finishingTransactions: Set<String> = []

  func remember(_ transaction: Transaction) {
    let id = String(transaction.id)
    if !finishingTransactions.contains(id) {
      unfinishedTransactions[id] = transaction
    }
  }

  func finish(_ id: String) async -> Bool {
    guard finishingTransactions.insert(id).inserted else { return false }
    defer { finishingTransactions.remove(id) }
    if let transaction = unfinishedTransactions.removeValue(forKey: id) {
      await transaction.finish()
      return true
    }
    for await result in Transaction.unfinished {
      if case .verified(let transaction) = result, String(transaction.id) == id {
        await transaction.finish()
        return true
      }
    }
    return false
  }

  func currentEntitlements() async -> [StoreEntitlement] {
    var records: [StoreEntitlement] = []
    var seen: Set<UInt64> = []
    for await result in Transaction.unfinished {
      guard case .verified(let transaction) = result, seen.insert(transaction.id).inserted else { continue }
      remember(transaction)
      records.append(StoreEntitlement(transaction: transaction, isUnfinished: true))
    }
    for await result in Transaction.currentEntitlements {
      guard case .verified(let transaction) = result, seen.insert(transaction.id).inserted else { continue }
      records.append(StoreEntitlement(transaction: transaction, isUnfinished: false))
    }
    return records
  }

  func observe(
    _ states: AsyncStream<Bool>,
    emit: @escaping @MainActor @Sendable (StoreEntitlement) -> Void
  ) async {
    // Consume listener transitions in order, including rapid remove/re-add on account changes.
    for await isObserving in states {
      if isObserving {
        startUpdates(emit: emit)
      } else {
        stopUpdates()
      }
    }
    stopUpdates()
  }

  private func startUpdates(emit: @escaping @MainActor @Sendable (StoreEntitlement) -> Void) {
    guard updatesTask == nil else { return }
    updatesTask = Task {
      for await result in Transaction.updates {
        guard !Task.isCancelled else { return }
        switch result {
        case .verified(let transaction):
          remember(transaction)
          await emit(StoreEntitlement(transaction: transaction, isUnfinished: true))
        case .unverified(let transaction, _):
          await emit(StoreEntitlement(transaction: transaction, isUnfinished: false, state: "unverified"))
        }
      }
    }
  }

  private func stopUpdates() {
    updatesTask?.cancel()
    updatesTask = nil
  }
}
