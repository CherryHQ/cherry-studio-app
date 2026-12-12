import ExpoModulesCore
import Foundation
import StoreKit
import UIKit

public final class StoreBillingModule: Module {
  private let coordinator = StoreKitCoordinator()
  private let observation = AsyncStream<Bool>.makeStream(bufferingPolicy: .bufferingNewest(1))
  @MainActor private var isPresentingManage = false

  public func definition() -> ModuleDefinition {
    Name("StoreBilling")
    Constant("apiVersion") { 1 }
    Events("purchaseUpdate")

    AsyncFunction("getProducts") { (items: [[String: Any]], promise: Promise) -> Void in
      let productIds = items.compactMap { nonBlank($0["productId"]) }
      Task { [coordinator] in
        do {
          let byId = try await coordinator.getProducts(productIds)
          promise.resolve(productIds.compactMap { id -> [String: String]? in
            guard let product = byId[id] else { return nil }
            var item: [String: String] = [
              "productId": product.id,
              "displayPrice": product.displayPrice,
              "currencyCode": product.priceFormatStyle.currencyCode,
              "displayName": product.displayName,
            ]
            if let description = nonBlank(product.description) {
              item["description"] = description
            }
            if let billingPeriod = isoBillingPeriod(product.subscription?.subscriptionPeriod) {
              item["billingPeriod"] = billingPeriod
            }
            return item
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
          guard let product = try await coordinator.product(for: productId) else {
            promise.reject("ERR_PRODUCT_NOT_FOUND", "App Store product not found")
            return
          }
          let options: Set<Product.PurchaseOption> = [.appAccountToken(accountToken)]
          let result: Product.PurchaseResult
          if #available(iOS 18.2, *), let scene = await activeWindowScene() {
            result = try await product.purchase(confirmIn: scene, options: options)
          } else {
            result = try await product.purchase(options: options)
          }
          switch result {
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
        } catch StoreKitError.userCancelled {
          promise.resolve(["status": "cancelled", "provider": "app_store"])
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

    AsyncFunction("showManageSubscriptions") { (promise: Promise) -> Void in
      Task { @MainActor in
        guard !self.isPresentingManage else {
          promise.reject("ERR_PURCHASE_IN_PROGRESS", "App Store subscription management is already open")
          return
        }
        guard let scene = activeWindowScene() else {
          promise.reject("ERR_APP_STORE_UNAVAILABLE", "No active window scene for App Store management")
          return
        }
        self.isPresentingManage = true
        defer { self.isPresentingManage = false }
        do {
          try await AppStore.showManageSubscriptions(in: scene)
          promise.resolve()
        } catch {
          promise.reject("ERR_APP_STORE_UNAVAILABLE", "Could not open App Store subscription management")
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

private func isoBillingPeriod(_ period: Product.SubscriptionPeriod?) -> String? {
  guard let period else { return nil }
  switch period.unit {
  case .day: return "P\(period.value)D"
  case .week: return "P\(period.value)W"
  case .month: return "P\(period.value)M"
  case .year: return "P\(period.value)Y"
  @unknown default: return nil
  }
}

@MainActor
private func activeWindowScene() -> UIWindowScene? {
  let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
  return scenes.first(where: { $0.activationState == .foregroundActive })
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
  private var productsById: [String: Product] = [:]
  private var updatesTask: Task<Void, Never>?
  private var unfinishedTransactions: [String: Transaction] = [:]
  private var finishingTransactions: Set<String> = []

  func getProducts(_ productIds: [String]) async throws -> [String: Product] {
    let products = try await Product.products(for: Set(productIds))
    let byId = Dictionary(uniqueKeysWithValues: products.map { ($0.id, $0) })
    for id in productIds {
      productsById[id] = byId[id]
    }
    return byId
  }

  func product(for productId: String) async throws -> Product? {
    if let product = productsById[productId] {
      return product
    }
    return try await Product.products(for: [productId]).first
  }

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
