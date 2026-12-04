# Desktop location and stable pairing

Pairing stores desktop identity, phone device ID and domain grants. Network locations do not
participate in the binding fingerprint or Agent scope. The location implementation is owned by
`DesktopConnectionManager`; Agent runtimes and configuration export continue using domain leases.

## Finding a desktop

- `DesktopEndpointResolver` combines explicit `ws://` / `wss://` addresses, automatically synced
  desktop addresses, and in-memory QR/DNS-SD hints. Explicit and synced addresses are persisted
  separately. Hostnames are retained for system DNS resolution, including over an existing VPN.
- `_cherry-remote._tcp` records carry `v=1` and the public desktop `identity` in TXT. SRV supplies
  the actual shared Gateway port. Matching TXT is a filter, never proof: Noise pins the desktop.
- Each desktop has at most eight configured routes, thirty-two synced routes, and thirty-two QR/discovery routes. The host
  accepts at most 128 service records. QR hints expire after five minutes; discoveries are locally
  revalidated after sixty seconds at most. Network changes discard automatic hints and successful
  route preferences, without deleting configuration or authorization.
- The phone skips scoped/link-local IPv6 discoveries because RN WebSocket cannot portably use the
  interface scope. Configured WSS uses normal system certificate validation. Direct routes use the
  fixed `/v1/remote/connect` path; credentials, arbitrary paths, queries and fragments are rejected.

QR v2 IP lists become WS endpoints using their shared port. QR v3 endpoints preserve each
hostname, port, and WS/WSS scheme through initial pairing, re-pairing, and temporary reconnect
hints. Multiple endpoints are tried in order; a failed WSS route is not rewritten to WS.
The QR parser and workflow validation consume the published protocol schema. QR endpoint
hints stay in memory until an authenticated desktop supplies a durable address snapshot.

## Relay routes

QR v4 accepts direct endpoints and/or `{ origin, targetId }` for Cherry Relay or a self-hosted Relay.
The origin must be HTTPS without credentials, path, query or fragment. The manager opens
`wss://<origin>/v1/relay`, then passes the admitted stream to the same `DesktopSession`.
Noise identity pinning, desktop approval and grants remain unchanged; Relay availability is
never authorization. Desktop host keys and one-time attach tickets are not stored on the phone.

The two official Cherry Relay origins require a short-lived grant from the signed-in account's
regional Cloud service. The phone puts the grant in the WebSocket subprotocol list and refreshes it
once after an HTTP 401. Network failures without an HTTP response retain the grant and use the
existing reconnect backoff, as do capacity and service failures. Sign-in, region and entitlement
errors appear in device settings. Startup and account restoration remain retryable; missing Cloud
service metadata is rediscovered before admission. A Cloud identity, region or readiness change
wakes connections blocked on admission, including when the change occurs during LAN discovery.
Manual disconnects and healthy sessions retain their existing lifetime. Self-hosted Relay uses
its existing handshake and direct connections can open before any Relay grant request.

A nullable `relay` column is added by migration `0021_desktop_connection_relay`, preserving existing
pairings and addresses. Initial approval atomically saves the QR target with the pairing.
Authenticated endpoint synchronization can refresh it under the existing binding/grant guard:
an absent field from an older desktop preserves it, while explicit null removes it.

With a saved Relay route, the first five seconds of the existing fifteen-second round are
available to direct candidates. No direct candidate, or exhausting that phase, attempts Relay
immediately instead of waiting for mDNS. Relay admission gets at most eight seconds and shares
the remaining round deadline with Noise/authentication. Only the existing manager owns retries,
foreground/background cancellation and leases. An authenticated revocation is terminal.

`modules/relay-socket` and `relaySocket.ts` provide bounded native send and bridge delivery.
A new native client is required; direct-only connections load neither the Relay package nor its
native adapter. See the [native transport contract](../../../modules/relay-socket/README.md).

## P2P over an authenticated Relay

Direct connections and initial pairing use the route selected by the manager. On a later
Relay connection, a desktop advertising `connectionP2PVersion: 1` can exchange SDP and ICE
with the phone inside the authenticated Noise session. The phone tries P2P for up to three
seconds and leaves one second of the existing connection budget for cleanup.

An open DataChannel requires fresh pinned Noise and device authorization. The phone releases
the Relay stream only after the desktop confirms the switch. A connectivity failure before
commit preserves the authenticated Relay, including platform ICE rejection and desktop P2P
initialization failures. Failed upgrades abort pending DataChannel opening before disposing the
native peer. Identity and authorization failures or an unconfirmed commit end the connection round.

A native build must include `react-native-webrtc`. The default STUN URL is
`stun:stun.cloudflare.com:3478`. At build time, set `EXPO_PUBLIC_CHERRY_REMOTE_P2P_STUN`
to a replacement STUN URL or to an empty string to disable P2P. Each peer learns the addresses
offered by the other peer for direct connectivity.

Android registers the WebRTC native module lazily through `BaseReactPackage`, so package discovery
does not initialize the WebRTC peer factory or audio/video machinery. The P2P attempt loads the
JavaScript package and requests the native module when needed. See the
[native package patch](../../guides/development.md#webrtc-android-package-patch).

## Connection lifetime

Recovery is serial: one socket attempt per desktop, four seconds to open and six more for
Noise/hello/authentication, within a fifteen-second round. New hints wake a waiting round; they do
not preempt an ongoing handshake. Failed candidates rotate behind untried addresses across retries,
so the round budget cannot permanently starve a later route. A network change cancels an unfinished round and waits for its
cleanup before starting another. A healthy socket survives the notification.

An empty candidate set ends the round immediately when discovery is unavailable. Recovery then
waits for a QR hint, discovery event or foreground transition. Saved and synced routes continue
retrying even when discovery is unavailable. With discovery
available, a round still allows bounded browsing. A network change resets the previous path's
discovery-unavailable verdict so discovery can recover. Address failures remain visible during retries;
the chat and sidebar offer a link to the affected device's settings.

Foreground path monitoring is shared by the manager. Active recovery rounds share one native
browser. Successful recovery or the final release stops browsing. Releasing the final lease
cancels an unfinished attempt immediately; an established channel keeps the existing three-second
idle grace. Backgrounding cancels browsing and connection work; iOS `inactive` overlays such as
Control Center, system alerts and Face ID are not backgrounding. Returning to the foreground restarts
reconnect backoff. All pending tasks drain on stop.

`DesktopSession` receives one opened stream and owns Noise, hello, JSON-RPC, heartbeat and refresh.
Only an `UNAUTHENTICATED` reply to authentication from the pinned desktop retires the binding for
repair. Wrong peers, unavailable addresses and discovery failures leave grants and Agent state intact.
The current channel and lease scope are independent of candidate expiry.

## Connection failure feedback

Pairing and configuration errors retain each attempted address's WebSocket opening failure.
The socket adapter waits through React Native's `error` event for the following `close` reason,
with a microtask fallback when no close event follows. Opening timeouts remain distinct from
cancellation. Failed attempts do not change pairing, grants, candidate order or retry policy.

Settings show localized guidance for explicit HTTP rejection statuses exposed by OkHttp or
SocketRocket, including access denial and server/gateway failure. Other failures retain the network
hint, the available WebSocket close code, and a bounded native message. Code `1006` alone does not
identify DNS, TLS, routing or WebSocket support; no HTTP status or certificate verdict is inferred
from it. Multiple failed addresses keep separate details. This is failure feedback from the phone's
actual connection attempt, not a desktop-side reachability probe.

## Settings and migration

Device details group **Use desktop Agents** and **Sync provider configuration** below the device
status, showing only approved capabilities. A single **Scan to reconnect** action replaces separate
location-update and re-pairing actions. Address editing is not exposed in settings.

Scanning validates the QR payload and immediately opens the connection progress page. For an
existing connection, the desktop identity must match the stored binding before any connection
attempt. The phone authenticates its existing device ID first: valid authorization refreshes the
binding and automatically syncs addresses without claiming a new invitation. Only an explicit
`UNAUTHENTICATED` response requests pairing again; network failures leave the binding intact.

Version 2 invitations retain their IP list and shared port. Version 3 invitations carry full direct
endpoints, so domain names, IPv6, custom ports and `wss` survive both pairing and subsequent location
hints. These QR hints remain temporary; only authenticated address synchronization persists routes.

Initial or renewed pairing shows the desktop verification code and waits for approval before saving.
`DesktopSession` adopts authorization from the approved pairing response, so address synchronization
uses the already authenticated channel without a second authentication or connection.

Migration `0001_hot_cammi` replaces the legacy HTTP connection table with the final Noise pairing
schema, including `configured_endpoints` with an empty-array default. Legacy HTTP connections require
re-pairing; automatic discovery addresses are never persisted as user configuration.
Migration `0002_orange_thunderbolt_ross` adds `learned_endpoints` with an empty-array default while
preserving existing pairing, grants, and manual addresses. Existing paired devices populate this
field on their next successful authenticated connection; no new pairing is needed.

## Native module and release boundary

`modules/remote-discovery` wraps Apple NetService/Bonjour with NWPathMonitor and Android NsdManager
with ConnectivityManager. Android 34+ tracks service-info updates and unregisters callbacks; older
versions use serial one-shot resolution during each bounded browse. Older Android cannot cancel a
system resolution already in progress; generation checks discard its late result. The multicast
lock, browser, callback subscriptions and local queues are released when browsing stops. Apple
re-resolves while browsing and stops its service monitors on cancellation.

The existing zeroconf library was considered. Its [iOS implementation](https://github.com/balthazar/react-native-zeroconf/blob/master/ios/RNZeroconf/RNZeroconf.m)
indexes outstanding work by service name and drops the delegate after one resolution. It does not
provide the update and cancellation ownership needed here. The new module uses the system APIs,
not a second mDNS implementation. See [Android NSD](https://developer.android.com/reference/android/net/nsd/NsdManager)
and [Apple NetService](https://developer.apple.com/documentation/foundation/netservice).

A new native development/release client is required. An old client reports discovery unavailable;
explicit addresses and a fresh location QR remain usable. Discovery, migration, settings and
connection management must ship together. Native compilation and unit tests do not establish
real-device permission, VPN, Wi-Fi-change or suspend/resume acceptance. Keychain authorization on
the desktop is independent; this change never regenerates identities to avoid a prompt.

## Automatic address handoff

`connection.hello.connectionEndpointsVersion: 1` advertises the capability-scoped
`connection.endpoints` method. Pairing completion and each subsequent authenticated connection
query addresses automatically. The latter runs after the connection becomes ready, so address
sync does not delay Agent or configuration work. Pairing sync is bounded to four seconds and is
best effort. Older desktops skip this query and retain existing connection behavior.

Only addresses returned by the pinned, authenticated desktop are persisted. A response must match
the stored desktop identity and an existing domain grant. The data service checks that pairing and
grants still match inside the write transaction, respects cancellation, and replaces the bounded
synced list rather than accumulating stale routes. Manual addresses remain untouched. Re-pairing
clears synced routes before learning from the newly approved desktop.

Synced addresses are candidates, not a claim that every route works on the current network. They
survive network changes and app restarts; each future connection still authenticates the desktop.
A failed address query leaves previously saved routes and an otherwise healthy connection intact.
When the channel closes or its owner stops, pending sync is cancelled with the connection work.
QR and DNS-SD hints remain temporary and are never promoted directly into durable routes.

Advanced settings retain manual entry and **Save and verify** for diagnostics. That operation
opens a manager-owned channel against exactly the selected endpoint, authenticates the existing
pairing, and saves the manual route only after a successful capability-scoped query. It does not
fall back to a different address or claim that other networks have been tested.

This local integration uses the shared protocol and transport packages built from the
matching desktop worktree. Physical-device, light/dark UI, and real VPN
switching acceptance of this Mobile build remain pending.
