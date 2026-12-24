# CherryAI entry

Provider settings display the full server model directory. Chat and default model pickers display
offers compatible with their requested use. Each surface resolves actions against the current account.
The catalog's `is_free` flag drives the Free badge and filter. Locked rows display an amber lock
tag naming whether the model requires sign-in, a subscription, or AMD authorization / the next
AMD setup step (AMD rows show AMD authorization even before sign-in). Guest models with anonymous access use signed
inference. A sign-in-required tap opens the existing login route and can resume the tapped model
on return. A missing plan entitlement requests the subscription page with the model and source.
Models requiring activation expose an action only when the directory supplies an entry endpoint.
The profile-scoped login intent binds the original tap to its model and destination.
It is consumed once before resuming the action, including an answer on an existing message.

`useCloudModelActivation` uses the AMD account status to choose between registration, linking,
verification and usage. Other providers use the generic activation action. The app requests a fresh
browser entry on confirmation. These surfaces
derive read-only model identities from the current Cloud catalog with `toCloudModelPreview`.
The UI-free `cloud/nativeIntent` entry recognizes the existing provider return link. A cold link
opens chat. `CloudAmdReturnBridge` handles warm links after navigation is ready and keeps a visible
chat mounted. A browser opened by the app also requests a refresh when the user returns manually.
The bridge reads the current account through Cloud, which owns the status and model catalog.

`cloud/cloudSubscriptionSummary` and `cloud/subscriptionSheetStore` are UI-free entry points
for classifying chat failures and requesting the subscription flow. `CloudSubscriptionSheetHost`
derives the H5 subscription URL from `${apiOrigin}/app/subscription` (or the dev override), starts
system Cloud sign-in in place from `/subscription`, keeps H5 mounted after checkout to show its
completion state (`justSubscribed` and `adoptedModelName`), owns the storefront product cache, and
checks payment returns after the page closes. Android cold-start callbacks recover `/subscription`
via `subscriptionReturn`. The `/subscription` route displays the host's active request and closes
it when the user leaves.
