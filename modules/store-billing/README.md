# Store Billing

This local Expo module queries localized subscription products, opens the platform purchase
sheet, and reports purchased or pending transactions. Cloud owns plan-to-product mappings,
purchase verification, and access to subscription benefits.

On iOS, StoreKit 2 presents purchases via `purchase` and returns verified transaction IDs as
decimal strings. `showManageSubscriptions` opens Apple's subscription management sheet.
App Shell calls `finishTransaction` only after Cloud successfully handles the transaction and
returns a status other than pending. Unfinished transactions remain available for recovery.
App Shell calls `syncAppStore` only on an explicit Restore action.
[StoreKit sync documentation](https://developer.apple.com/documentation/storekit/appstore/sync())

Both stores include their own `description` and ISO-8601 `billingPeriod` in `getProducts`
when available.

On Android, the module connects to BillingClient on demand and reports Play purchase tokens.
Cloud acknowledges eligible purchases after granting the entitlement. The client never
acknowledges or consumes a Play purchase.
[Google Play Billing integration](https://developer.android.com/google/play/billing/integrate)

The module makes no logs or telemetry containing account tokens, purchase tokens, transaction
IDs, or other secrets. It returns those values only through the native billing contract for
the purchase and verification flow.
