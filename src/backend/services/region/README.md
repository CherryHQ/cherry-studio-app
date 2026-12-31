# Network Region

`RegionService` owns shared egress region detection (`CN` or `GLOBAL`). Bootstrap's post-ready pass
warms the region off the first-paint path. Concurrent callers share one lookup; the first
successful result (`CN` or `GLOBAL`) is kept in memory for the remainder of the app session
without persistence or periodic re-probing. If cold-start detection fails (for example offline or a
transient server error), it returns `null` and retries on subsequent calls after a short 30-second
backoff until one lookup succeeds. The service's gate initialization only binds cancellation. Region
detection runs independently of the data-collection consent setting: an unanswered or declined
disclosure does not delay or disable the lookup, and changing that setting does not cancel detection
or reset the session region.

The region (`CN` or `GLOBAL`) comes from Config Service's `POST /v1/resolve`
(`CONFIG_SERVICE_ORIGIN`) through the Accounts Portal SDK's `resolveRegion`
(`resolveConfigServiceRegion`, shared with guest Cloud catalog discovery). The SDK sends the client,
platform, app version and the device's locale signals read through `expo-localization` (time zone,
Region setting, languages, script, currency and calendar). The request is anonymous, sends no
cookies, rejects redirects, times out after five seconds and reads at most 32 KiB. An answer without
a complete mobile registration for its region leaves the region unknown. When
`CONFIG_SERVICE_ORIGIN` is absent or invalid, or on unsupported platforms, no lookup is issued and
the region remains unknown.

No region, IP address or coordinates are persisted, and unknown (`null`) is never classified as a
detected CN region or pinned past failure backoff. Mobile has no application-owned proxy
configuration; once a region is detected, changing network or VPN mid-session takes effect on the
next cold start. Device settings never change the detected network region.

A detected CN selects domestic provider discovery and GitCode distribution; a detected GLOBAL
selects global provider discovery and GitHub distribution. This applies to
every distribution, including domestic-store builds: a detected overseas VPN exit permits
international discovery. `getProviderCatalogEdition` owns the common discovery/recommendation
policy. When detection is unavailable, provider discovery falls back to
the device region from `getLocales()[0]?.regionCode`: CN selects domestic entries and other regions
select global entries. If the device region is also missing, the domestic default remains. This
fallback never changes the detection result or its cache. Download mirrors and Jina retain their
domestic-first / CN fallback when the
region is unknown (`null`). `repositorySourceOrder` shares that GitCode/GitHub preference and
failure fallback order between provider-registry and Agent-template downloads.

Voice downloads use the same domestic preference when the region is unknown. SenseVoice uses
ModelScope in CN. For mili-tts and chibi-tts, CN tries HF-Mirror, then Sufy, then the original
Hugging Face URL on transfer failures. KittenTTS 2 Pico tries ModelScope, HF-Mirror and then
Hugging Face. GLOBAL uses Hugging Face directly for all three reading engines. The voice module
only resolves the region on download. All sources must match each pinned file’s size and SHA-256,
so switching regions leaves installed files usable offline.

CherryIN Skills always uses the global catalog, and App Store lookup uses the current StoreKit storefront. Neither uses the
network region. Installed store channels retain their platform-owned update mechanism. Region
policy never filters, mutates or disables saved provider/model/credential records. Application
disposal aborts and joins any lookup.

Provider discovery reuses the trusted bundled registry's upstream `availableInEditions` labels.
Edition filtering runs after the complete trusted catalog is available. Mobile applies its own
capability exclusions and recommended-provider subset. Mobile-only presets default to global
availability until explicitly admitted to the domestic catalog; Kimi Code is explicitly available
in both editions. The model metadata files are shared, not separate CN/global catalogs. Unsigned
remote updates remain restricted to model metadata, never provider definitions or their edition
labels. `ProviderCatalogRuntime` is also initialized without work in the gate, then bootstrap
refreshes metadata for already-installed presets after first paint. Recommended presets appear in
the regional catalog and are imported on demand. The persisted seed journal is independent of
region, so travelling does not add, remove, or reset installed providers.
