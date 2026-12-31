# Shared Building Blocks

This reference indexes capabilities that already have one owner. Before writing a helper, parser,
transport adapter, store, or component for one of these needs, use the listed owner or extend it.
A second implementation needs a reason stated in its PR. When a capability gains a shared owner or
moves, update this index in the same change.

[Code Organization](./code-organization.md) decides where new code lives; this page answers whether
it already exists. For a user action that crosses layers, start with
[Request Routing](./architecture-overview.md#request-routing).

## Backend And Shared

| Need | Owner |
| --- | --- |
| Pure within-array reordering | `reorderLocally` in `src/shared/utils/reorder.ts`; the frontend `data/utils/reorder.ts` entry re-exports it alongside query-cache ordering helpers |
| Parse JSON with an explicit success or error result | `safeParseJson` in `src/shared/utils/safeParseJson.ts`; callers own schema validation and domain errors |
| Dual-slot atomic JSON disk snapshots | `readDualSlotSnapshot` and `writeDualSlotSnapshot` in `src/backend/utils/dualSlotSnapshot.ts`, shared by Agent template and Skill marketplace catalog snapshots |
| Installed-package updates | `appUpdate` in `src/backend/services/appUpdate`; app-shell `appUpdate` owns the update dialog, cold-start offer and entry state |
| Numeric release version parsing and comparison | `src/shared/utils/releaseVersion.ts` (`parseReleaseVersion`, `compareReleaseVersions`, `tryParseReleaseVersion`), re-exported by `src/backend/services/appUpdate/releaseVersion.ts` |
| Egress region for provider discovery, recommendations and distribution | `RegionService` in `src/backend/services/region`; Config Service `POST /v1/resolve` lookup independent of data-collection consent, session-pinned once detected (with backoff retries after cold-start failures), and explicit unknown-region result |
| Provider discovery and catalog edition | `getProviderCatalogEdition` in `src/backend/services/providers/providerCatalogEdition.ts`; all distributions prefer detected egress region, then device region, retaining the domestic default only when both are unavailable. Recommended presets are catalog entries and are imported on demand. |
| Non-streaming HTTP requests | [`createHttpClient`](../../src/backend/services/http/README.md) from `@/backend/services/http`. See [native response owners](../../src/backend/services/http/README.md#native-response-owners) for exceptions. |
| Remote file downloads | `downloadFile` in `src/backend/services/download`; bounded native transfer, progress and cancellation; mandatory SHA-256 for APK/models and explicit caller validation for private archives |
| Fetch-shaped adapter for a protocol SDK | [`createFetchBridge`](../../src/backend/services/http/createFetchBridge.ts) from `@/backend/services/http` for bounded GET/POST text responses |
| Single-call text, chat checks, model discovery and image generation | [AI entry points](../../src/backend/ai/README.md) and [shared Provider connection facts](./ai/provider-serving-boundaries.md) |
| Remote web-search provider protocols and metadata | `@cherrystudio/web-search`; mobile transport and policy adapters in `src/backend/services/webSearch` |
| Identifying outbound headers | `defaultAppHeaders` in `src/backend/utils/defaultAppHeaders.ts` |
| Combining abort signals | `linkAbortSignals` in `src/backend/utils/linkAbortSignals.ts` |
| Cancelling a caller's wait without cancelling shared work | `raceAbort` in `src/backend/utils/raceAbort.ts` |
| Cancellable FIFO concurrency limit | `createConcurrencySlots` in `src/backend/utils/concurrencySlots.ts` |
| Cooperative event-loop yield in chunked loops | `yieldToRuntime` in `src/shared/utils/yieldToRuntime.ts` |
| System authorization prompts, including health record selection | `devicePermissions.request` in `src/backend/services/permissions`, which serializes every system prompt; a new native authorization becomes another method on `DevicePermissions` that holds that queue until the native operation settles |
| OAuth `state`, PKCE S256, native callback URL | `randomOauthValue`, `createPkceChallenge`, `nativeCallbackUrl` in `src/backend/utils/oauth.ts` |
| Built-in browser plugin authorization and grant renewal | `BrowserPluginAuthorizationRuntime` in `src/backend/services/builtInMcp/authorization` |
| Built-in authorization attempt and renewal cancellation | `createPluginAuthorizationLifetime` in `src/backend/services/builtInMcp/authorization/pluginAuthorization.ts`; each provider owns its pending state and grant cleanup |
| Official cloud sign-in, its region and the region's product addresses | Accounts Portal SDK `createCherryAccount`, composed in `bootstrap/profile/installationAccount` and exposed through `AccountRuntime` |
| Remote MCP edits from settings and Agent tools | `createMcpServerMutations` in `src/backend/services/mcp/mcpServerMutations.ts` coordinates persistence and connection cleanup. OAuth and edits use `publishMcpServerChange` with `mcpServerPaths` from `src/shared/data/api/mcpServerPaths.ts`. |
| OAuth discovery, registration, code exchange, refresh | MCP SDK functions over `createFetchBridge`, as in `src/backend/services/mcp/index.ts` |
| Google Cloud service-account signing and token exchange | `VertexAuthClient` in `src/backend/services/providers/vertex`, shared by model discovery and the pi-durable model resolver |
| Vertex service-account field validation | `VertexAuthFieldsSchema` in `src/shared/utils/vertexAuth.ts`, shared by provider settings and backend configuration checks |
| Non-cryptographic identifiers, journal versions and cache keys | [`fnv1a32` and `fnv1a32HexOfJson`](../../src/shared/utils/fnv1a.ts) preserve existing UTF-16 and JSON fingerprints, including [watermark settings for file exports](../../src/frontend/appShell/fileExport/shareFile.ts) |
| SHA-256 of bytes or text | `sha256Hex`, `sha256HexOfText` in `src/shared/utils/sha256.ts`; `sha256HexChunks` incrementally hashes package bytes while yielding to the runtime |
| Model and request failure reasons | `classifyAiFailureReason` in `src/shared/utils/aiFailure.ts` |
| Provider failure facts | `normalizeAiError` in `src/backend/utils/normalizeAiError.ts`; `piModelError.ts` adapts Pi terminal messages for turn projection and diagnostics |
| One-shot text generation and language usage outside a conversation | `createWorkflowLanguage` in `src/backend/ai/createWorkflowLanguage.ts` binds the runtime lazily. Use its text generator for workflow calls and its usage callbacks for model checks and diagnostics. |
| AI invocation usage attribution and credential snapshot | `AiUsageCaptureContext` in the shared AI usage-record types |
| Provider diagnostic metadata for traces and feedback | `src/shared/utils/providerDiagnostics.ts` projects bounded protocol fields, message roles and Cherry Cloud request IDs |
| Inline bytes of MCP content blocks | `readMcpBinaryBlock` in `src/shared/contracts/mcpContent.ts` |
| Whether an Agent binding enables a whole MCP server | `enablesMcpServer` in `src/shared/utils/agentMcpBinding.ts` |
| Audio media-type classification, import-time type inference, and transcription source limits | `src/shared/utils/audioFileTypes.ts` |
| Image media types, extensions and bounded-header identification | `src/shared/utils/imageFileTypes.ts` |
| Importing a file into managed storage, including one-time image normalization | `importManagedFile` in `src/backend/services/file/importFile/index.ts`, used by `fileContent.createInternalEntry` and system share import |
| AI file implicit metadata | `src/backend/services/file` metadata capability for actual AI producers; shared fields in [`src/shared/data/types/aiContent/index.ts`](../../src/shared/data/types/aiContent/index.ts), Markdown/HTML carriers and reading projection in `shared/utils/aiContentText.ts`; programmatic sharing/rendering does not add declarations |
| Reading and writing ZIP archives | `readZipDirectory`, `extractZipEntries` in `src/backend/utils/zipReader.ts`; `writeZipFile` in `src/backend/utils/zipWriter.ts` |
| Built-in tool display titles | `BUILT_IN_TOOL_TITLE_KEYS`, `getBuiltInToolTitleKey` in `src/shared/data/builtInTools/titles.ts`, read by the transcript and background activity |
| Image request deadline for an Agent turn | `withImageGenerationDeadline` in `src/backend/ai/agent/host/agentImageGeneration.ts` |
| Recorded AI invocation speed | `getAiUsageRecordTokensPerSecond` in `src/shared/utils/aiUsage.ts`, shared by usage pagination and record presentation |
| Model families and selection purposes | [modelPurpose.ts](../../src/shared/utils/modelPurpose.ts) maps each operation to a model family and cloud use. MiniApp slot writes validate the supplied IDs before saving. Execution rechecks the resolved model and provider, including inherited defaults. A disabled provider is eligible only for its own explicit connection test. Cloud Auto uses the entitlement for the requested operation. |
| Effective chat image input resolution (read-time, never mutating stored capabilities) | `supportsChatImageInput` in `src/shared/utils/modelCapabilities.ts` |
| Provider connection facts for language and image serving, and credential-free service addresses | `resolveProviderConnection` and `resolveProviderServiceUrl` in `src/backend/ai/provider/providerConnection.ts`; service URLs reuse the serving path's Vertex project/location resolver without materializing credentials |
| Development-only offline model provider (opt in with `EXPO_PUBLIC_DEV_MOCK_PROVIDER=1`) | [`isDevMockProviderEnabled`](../../src/shared/utils/devMockProvider.ts) gates [`createDevMockFetch`](../../src/backend/ai/provider/devMockProviderFetch.ts) for deterministic replies. At startup, [`syncDevMockProvider`](../../src/backend/data/db/seeding/seeders/devMockProviderSeed.ts) enables the model without replacing a real default or disables it while preserving transcript metadata. |
| Whether a Provider is ready to use, and why not | `getProviderConfigurationIssue` in `src/backend/services/providers/providerConfiguration.ts` |
| Whether a Provider may send requests without a key | `resolveAuthOptional` in `src/shared/utils/providerAuth.ts` |
| Provider API key selection and rotation | `ProviderService.resolveApiKey` and `getRotatedApiKey` in `src/backend/data/services/provider/index.ts` |
| DeepSeek application service connections and finite requests | `src/backend/services/providers/deepseekConnection.ts` and `deepseekHttp.ts`; file/voice/search owners reuse the DeepSeek model Provider's current credentials and address; feature settings belong to their existing pages; see [DeepSeek Services](./deepseek-services.md) |
| PDF text extraction and on-device PDF/image OCR | `modules/pdf-text-extractor`; `src/backend/services/file/textExtraction/index.ts` shares extraction and derived disk results across [`document/index.ts`](../../src/backend/services/file/readers/document/index.ts) and [`image/index.ts`](../../src/backend/services/file/readers/image/index.ts) readers; `FileModule.observeFileOcr` reports one file's recognition progress |
| App language and its fallback | `APP_LANGUAGES`, `resolveAppLanguage` in `src/shared/utils/languages.ts` |
| Remote Agent template catalogs and saved content | `useAgentTemplateCatalog` in `src/frontend/data/agentTemplates`; `Backend.agentTemplates` owns region routing, tolerant field reads and disk snapshots; [source policy](../../src/backend/services/agentTemplates/README.md) |
| Bundled Skill names and offline files | [Cherry Mobile Skills](../../packages/mobile-skills/README.md) owns the catalog and package contents. `src/backend/services/skills` validates and installs them in the active library. |
| Text translation | The translation module in `src/backend/services/translation` |
| Dictation, reading aloud, offline audio-file transcription, and voice engine choice | `Backend.voice`, implemented in `src/backend/services/voice`; see [Voice Input And Speech](./voice.md) |
| Task-owned iOS continued processing, finite execution and audio fallback | `DurableAgentHost` and `JobRuntime` own execution leases; `KeepAliveCoordinator` carries real progress to `IosBackgroundExecutionSource`, which stops shared protection when the final lease releases; SystemIntegration owns `ContinuedProcessing` and consented `BackgroundAudio`; voice declares speech/capture uses through its existing `audioSession` adapter |
| Joining dictated utterances without spaces in Chinese or Japanese | `appendUtterance` in `src/shared/utils/dictationText.ts` |
| Quoted answer snapshots and inline positions on a user message | `src/shared/contracts/agent/messageQuote.ts`; the model's blockquotes in `runtimeUserText` and `formatMessageQuote`, `src/backend/ai/agent/host/turnRuntimeInput.ts` |
| Message translation source text | `messageTranslationText` in `src/shared/utils/messageTranslation.ts` |
| Initial conversation title from the first user message | [`buildFirstUserMessageTitle`](../../src/backend/ai/agent/host/conversationTitle.ts) normalizes whitespace and truncates without splitting a surrogate pair |
| Search terms for [full-text queries](../../src/backend/data/services/utils/ftsSearch.ts) and [highlighting](../../src/frontend/utils/searchHighlight.ts) | [`splitKeywordsToTerms`](../../src/shared/utils/keywordSearch.ts) keeps quoted phrases together |
| Session message search roles | [`ContentSearchService`](../../src/backend/data/services/contentSearch/index.ts) matches only user and assistant text. [`SESSION_MESSAGE_SEARCH_ROLES`](../../src/shared/data/api/schemas/search/index.ts) defines valid roles for the returned field. |
| Editable assistant reply prose | `editableReplyParts` and `applyReplyEdits` in `src/shared/utils/assistantReply.ts`; every non-empty text part is editable, reasoning and tool receipts are not |
| Safe Markdown code fences | `createCodeBlockMarkdown` from `@cherrystudio/ui/markdown` |
| Markdown prose to plain text, code kept literal | `stripMarkdownFormatting` in `src/shared/utils/markdownFormatting.ts`, shared by search indexing and quote excerpts |
| Markdown to readable speech | `speakableText` in `src/shared/utils/speechText.ts`, shared by chat and the voice runtime. It skips block code, images, web addresses and supported math delimiters while keeping link labels and inline code. |
| Status-only reasoning display data | `projectAgentMessageDisplay` in `src/shared/utils/agentMessageDisplay.ts`; list reasoning carries no text, while tool inputs, outputs and execution/recovery records remain complete |
| On-demand reasoning reads | `AgentProtocol.readReasoning`; the host reads the current Pi watch frame or saved transcript, isolating unrelated invalid saved parts with the existing display reader; expanded previews use `MessagePart.TextBody`, and tapping the viewport opens the message-owned full-text sheet |
| Private Agent working materials | Upstream `CodemodeStoreDoc` via Code Mode `store/load`; successful preparation calls precede execution/checking, never library files or backups |
| Managed-file and library reader media/pagination instructions | `buildFileReadInstructions` in `src/backend/ai/agent/tools/file/read/index.ts`; each deferred reader includes the complete rules for its parser and model image support |
| Isolated JavaScript execution | `createJsSandbox` in `src/backend/services/jsSandbox` |
| SSH commands, remote files, authentication and pooled native connections | `SshRuntime` in `src/backend/services/ssh` and `modules/ssh`; `sshFileStorage` owns bounded transfer staging and exact-byte library imports |
| Durable SSH connection configuration | `SshProfileService` in `src/backend/data/services`, with a dedicated MMKV store and a validated portable backup snapshot; credentials remain in SecureStore |
| Generating, checking, inventorying and patching bounded DOCX/XLSX/PPTX files | `src/backend/services/office`; the Agent tools own source/image authorization, source hashes and file publication |
| Community subscription, quota and Cloud inference admission | `CloudRuntime` in `src/backend/services/cloud`; `Backend.cloud` and `useCloud` expose non-secret account state |
| Cloud application HMAC signing | `modules/cloud-signing` owns the native credential; `cloudClientSignatureHeaders` in `src/backend/services/cloud` signs the validated inference request text |
| Long-lived service lifecycle | `BaseService` in `src/backend/core/lifecycle/BaseService.ts` |
| Desktop scheduled-task metadata, conversation membership and association caching | `RemoteTaskCatalog` in `src/backend/services/remoteAgent`, exposed through the existing Agent source's read-only `tasks` capability |
| Recoverable library file deletion, retention, and permanent removal | [File Trash](./data/trash.md), owned by `TrashRuntime` and `TrashService` |
| Categorized local storage breakdown and lease-safe cache cleanup | `Backend.storage` (`createStorageModule`) in `src/backend/services/storage`; see [Local Storage Management](./data/storage-management.md) |
| Durable background jobs | [Job Runtime](./job-runtime.md) |
| Logging | `loggerService` in `src/shared/core/logger` |
| Diagnostic event identity and versions | `src/backend/utils/diagnosticContext.ts`; bootstrap supplies an in-memory reader, logs and traces capture it before persistence |
| Diagnostic temporary files | `src/backend/utils/diagnosticTemporaryFiles.ts`; bundles and trace snapshots share a runtime-owned cache parent, startup reclaims previous runs |
| Transient application checks and AI self-check workflow | `Backend.diagnostics.createSession` in `src/backend/services/diagnostics`; owns incident binding, freshness, fact reads, cancellation, and the declared Agent deadline |
| Internal diagnostic Agent definition and execution | [Internal Diagnostic Agent](../../src/backend/ai/agent/diagnostics/README.md); `createDiagnosticAgent` binds runtime and usage delivery, while its JSON resource owns prompts, tool descriptions, and policy |
| Bounded diagnostic identifiers | `diagnosticIdentifier` in `src/shared/utils/diagnosticIdentifier.ts`, shared by trace export and feedback context |
| Startup stage timing and milestones | `src/shared/core/logger/startupDiagnostics.ts`, exported through the diagnostic log allowlist |

Installed libraries cover these primitives: `@noble/hashes` (hashing in JavaScript), `expo-crypto`
(random bytes and native digests), `fflate` (ZIP and deflate), and `yaml`.

## Frontend

| Need | Owner |
| --- | --- |
| Screen-level inline search and shared sheet/embedded search rows | `InlineSearch` (prefers native iOS `Stack.SearchBar` on narrow native screens, falling back on wide windows, inline panes, embedded mode, and Android) and `SearchRow` (`@/frontend/components/InlineSearch/SearchRow` over CherryUI `Picker.Search` + `SearchField`) in `src/frontend/components/InlineSearch` |
| Choosing a model or displaying the current selection | From [ModelPicker](../../src/frontend/components/ModelPicker/README.md), pass the same `purpose` to `ModelPickerDrawer`, `useSelectedModelItem` for one row and `useModelPickerData` for a catalog. Use `getChatModelPurpose(mode)` for chat and `purpose="miniApp"` for MiniApp slots. The `chat` variant controls presentation. |
| Work progress and resource limits | CherryUI `ProgressBar`, `ProgressTrack`, `CapacityMeter`, and `StorageBreakdownBar`. Supply confirmed progress, severity, or categorized sizes and localized labels. |
| Generative UI | CherryUI `CardContent` composes inline layouts, inputs, actions, charts and cited media. Bind the validated model data, localized labels and callbacks in the renderer. |
| Short lists within a message or page | CherryUI `ContentList` owns numbering, bullets and optional expansion. Use `ContentList.Item` for a title, supporting text, leading visual, value and trailing actions. |
| Standalone result with an optional change | CherryUI `Analytics.Metric`. The caller formats the amount and change and chooses the status according to their meaning. |
| Category comparisons and rankings | CherryUI `BarChart` owns shared scales, grouping, stacks and legends. Pass ranked rows in display order to `RankingBarChart`. |
| Rich comparisons | CherryUI `Analytics.Table` owns responsive layout, local sorting and filtering. Pass raw sort values, formatted text, optional badge tones and the action belonging to each row. |
| Activity and recovery | CherryUI `ActivityDot`, `PlaybackWaveform`, `NoticeLine` and `RecoveryNotice`. Keep retry commands and data sources in the feature. |
| Cherry empty-state artwork | CherryUI `EmptyIllustration` (`@cherrystudio/ui/components`). The caller confirms the empty state and passes the artwork to CherryUI `ContentState.Empty`. |
| Provider selection | `ProviderPickerDrawer` in `src/frontend/components/ProviderPicker`; caller-owned candidates/search, matching model-picker sheet and row visuals |
| Single-choice icon grid sheet | CherryUI `IconPickerBottomSheet` (`@cherrystudio/ui/components`); caller supplies icon items/sections and icon renderers, while the sheet owns responsive grid columns, search, and dismissal |
| Embedded emoji selection | [EmojiPicker](../../src/frontend/components/EmojiPicker/README.md) supplies offline search and recent selections to CherryUI `EmojiGrid`. The host controls the value, dismissal and persistence. |
| Sharing files, saving images or preparing a file to open | [useFileActions](../../src/frontend/appShell/sharing/useFileActions.ts) from `@/frontend/appShell/sharing` exposes `share`, `saveToPhotos` and `exportFile`. Sharing owns the ordered selection and export lifetime. Library callers pass `allowConversion: false` to preserve the original bytes. |
| Clipboard reads and writes | [useClipboard](../../src/frontend/hooks/useClipboard.ts) returns the write action. Pass success or failure labels when the action should show feedback. Import `readClipboard` from the same file for reads. |
| Confirming removal of a provider, model or library entry | [useConfirmRemoval](../../src/frontend/hooks/useConfirmRemoval.ts) exposes `confirmRemoval` and prevents overlapping writes. The feature checks protection rules and handles errors and rollback inside `onConfirm`. |
| Previewing, installing or updating a MiniApp | [useMiniAppInstaller](../../src/frontend/hooks/miniApps/useMiniAppInstaller.ts) accepts a file, URL or HTML via `inspect`. Bind `sheetProps` to the review sheet so confirmation uses the reviewed source. Use `update` for an existing app. |
| Running work while a page is visible | [usePageVisibility](../../src/frontend/hooks/usePageVisibility.ts) exposes `isVisible` when the route is focused and the app is active. Use `isFocused` for route focus alone. |
| Reacting to app foreground and background events outside a page | [observeAppLifecycle](../../src/frontend/utils/appLifecycle.ts) returns a subscription with `remove`. The same module exposes `getAppState()` for a snapshot and `waitForAppActive(signal)` for a cancellable wait. |
| Local whole-conversation Markdown data export | `useExportConversation` in `appShell/sharing`, over `ConversationCatalog.readTranscript`; `frontend/utils/chatExportCitations` adapts saved parts to shared citation semantics in `frontend/utils/messageCitations` |
| Readable assistant answer body and confirmed citations | `selectAssistantBodyTextParts` from `Message/body` uses the renderer's generated-image de-duplication and body partition. `stripMessageCitations` in `frontend/utils/messageCitations` removes confirmed marks from the speech projection using the whole message's sources. |
| Small ordered preview stacks | CherryUI `CardStack`; caller-owned content, index and translated controls |
| Bounded local text reading | `readFileText` in `src/frontend/utils/readFileText.ts`, shared by file viewing and authored HTML conversion |
| Product UI components | CherryUI in `packages/ui`; see [UI Components](./ui-components.md) |
| Public CherryUI exports, import paths, and guardrails | [UI Capabilities](./ui-capabilities.md) |
| Standard actions and custom press targets | `Button` and `TactilePressable` from `@cherrystudio/ui/components` own press feedback. The caller owns the action and accessibility semantics. |
| Sidebar drawer actions | `Drawer.Button` from `@cherrystudio/ui/components` coordinates taps with drawer drags and owns pressed and disabled feedback. |
| Virtualized lists and grids | Choose the owning CherryUI family, such as `DirectoryList`, `FileCollection`, `TranscriptList` or `Gallery`. Their package implementations select the native list or grid. |
| Display images and their types | `Image`, `ImageProps`, and `ImageSource` from `@cherrystudio/ui/components`. See [import guards](./ui-capabilities.md#enforcement) for decoding and canvas use. |
| Surfaces, glass, blur, and gradients | `@cherrystudio/ui/materials` owns `Surface`, `ProgressiveBlur` (`Scope`, `Target`, `EdgeContainer`, `useProgressiveBlurRescan` backed by `modules/liquid-material` — official iOS 26 `UIScrollEdgeEffect` / `UIScrollEdgeElementContainerInteraction` + Android GPU `RenderNode`/AGSL), `ScrollShadow`, `BlurBackdrop` with `BlurTargetView`, and `EdgeScrim` |
| Page gutters, card padding, and numeric list insets | `PageContainer`, `CardContainer`, and `layoutSpacing` from `@cherrystudio/ui/layout`. The container owns external spacing. |
| Content width limits | Use `PageContainer` with a named `maxWidth`, or `ReadingFrame` for a constrained route. CherryUI owns `layoutWidths` and `CONTENT_WIDTH_CLASSES`. |
| Scrolling forms with keyboard avoidance and optional fixed actions | `FormPage` in `src/frontend/appShell/layout` supplies the header height to CherryUI `KeyboardForm`. Use `ScrollPage` for an ordinary scrolling page or `PageAction` for a standalone fixed action. |
| Layout of related content | `ContentStack` and `Inline` from `@cherrystudio/ui/layout`. Choose a named gap or use a pattern that owns its internal spacing. |
| Body text, descriptions, captions, and section titles | `Typography` from `@cherrystudio/ui/components` |
| Sheet width and top corners | `SHEET_GEOMETRY` and `SHEET_SURFACE_STYLE` from `@cherrystudio/ui/layout` |
| Keyboard clearance for sheets and docks | `computeKeyboardLift` and `KEYBOARD_CLEARANCE_GAP` from `@cherrystudio/ui/layout`. Use `KeyboardSpacer` from the same entry point for in-flow clearance. The container supplies its existing bottom inset. |
| Compact conversation dock | CherryUI `NavigationDock.ReadingProvider` coordinates collapse and expansion. The field, reading button and task avatars share `dockMetrics.DOCK_HORIZONTAL_INSET` in [dock metrics](../../packages/ui/src/layout/dock-metrics.ts). |
| Size, spacing and corner guardrails | [UI enforcement](./ui-capabilities.md#enforcement) explains size and corner exceptions. [Oxlint](../../scripts/oxlint/cherryUiConfig.mts) defines the scope of each rule. |
| Shared motion tokens and presets | `@cherrystudio/ui/motion` exports `fadeEnter`, `fadeFastEnter`, `fadeExit`, and `rowLayoutTransition` individually. See [Motion](./ui-capabilities.md#motion) for timing and spring tokens. |
| Conditional content and active indicators | `Presence` for mount and unmount and `useBreathingOpacity` for active progress, both from `@cherrystudio/ui/motion` |
| Live motion preferences | `useLiveReducedMotion` and `useAmbientMotion` from `@cherrystudio/ui/motion-preferences` track system changes. Product imports of Reanimated's `useReducedMotion` are blocked. |
| Image zoom and translation bounds | CherryUI `ZoomableImage` and `AnnotatedImage` own clipping, gesture priority, resets and image-space hit testing. Features supply host insets and handle edits. |
| Before-and-after text previews | `TextChangePreview` in `src/frontend/components/TextChangePreview` supplies localized question and skill labels to CherryUI `TextChange` |
| Semantic hardware-tiered haptic feedback | `@cherrystudio/ui/haptics` in `packages/ui/src/haptics.ts` (`haptics`, `triggerHaptic`, `setHapticsEnabled`, `cancelHaptics`, `getHapticsHardwareTier`); pure policy/rhythm engine in `packages/ui/src/haptics/`, optional Android motor probe in `modules/system-integration/haptics.ts`, and preference/conversation observers in `src/frontend/appShell/haptics`; see [Haptics System](./haptics-system.md) |
| File/folder row presentation and path navigation | CherryUI `FileBrowserRow` and `Breadcrumbs`, shared by library folders and SSH files; callers own local or remote identities and file operations |
| Preserving reading position before expanding message content or switching answers | `useMessageListDisclosureToggle` from `@cherrystudio/ui/layout` |
| Controlled calendar range selection | CherryUI `DateRangePicker`; caller-owned drafts, presets and calendar-day boundaries |
| Inline within-group drag reordering & long-press menu | CherryUI `Sortable` (`Sortable.Root`, `Sortable.Group`, `Sortable.Item`, `Sortable.Chrome`, `Sortable.Exclusion`); paired with `useReorder` (`src/frontend/data/hooks/useReorder.ts`) and `computeMinimalMoves` (`src/frontend/data/utils/reorder.ts`) for persistent collections |
| Window size classes and the docked-sidebar rule | `useWindowClass` and `useCanDockSidebar` from `@cherrystudio/ui/layout` |
| Where a foldable display divides a layout | `FoldRegionProvider`, `WindowFoldRegion`, and their hooks in `@cherrystudio/ui/layout`, over `react-native-reserved-regions` |
| Header actions in the iOS native toolbar | `HeaderToolbarAction.nativeIcon` (a template image of the existing glyph) and `renderHeaderToolbarItem` in `src/frontend/appShell/header` |
| Android back for a layer inside a route | `useFocusedBackPress` in `src/frontend/appShell/navigation`, held only while the route is focused |
| Unified route transitions, Reduce Motion degradation, and native stack appearance | `useStackAppearance` and semantic `routeOptions` helpers in `@cherrystudio/ui/layout`; package-internal `route-transitions.ts` maps all 7 `RouteTransitionRole` presets and Oxlint `cherry-navigation/*` blocks raw transition/gesture options |
| Inline pane headers/toolbars and Files Master-Detail layout | `PaneChromeProvider` in `src/frontend/appShell/layout`; `LibraryMasterDetailHost` and `useLibraryMasterDetail` in `src/frontend/appShell/pane` |
| Mermaid diagrams in Markdown | `MermaidBlock`, `MermaidSvgView`, and the shared hidden renderer in `src/frontend/components/MermaidDiagram`; the offline page is `packages/mermaid-webview` |
| Readable message detail content and full-text copy | `MessageDetail` in `src/frontend/components/MessageDetail`, composing CherryUI `MessagePart.TextBody` and the full-source `CodeBlock` |
| Message and individual-call usage details | `AiUsageDetail` in `src/frontend/components/AiUsageDetail`; callers own measurement/query semantics, and `src/frontend/utils/aiUsage` owns precise cost formatting |
| Bounded plain-text reader blocks | `splitTextBlocks` from `@cherrystudio/ui/utils`, shared by message details and the file reader |
| Anchored informational text | `InfoPopover` for a measured trigger, `AnchoredInfoPopover` for caller-measured text ranges, from `@cherrystudio/ui/components` |
| Decoupled in-app feature guides and cross-version upgrade tours | CherryUI `FeatureGuideOverlay` and `GuideTarget`, pure headless engine in `src/shared/featureGuide`, and app-shell adapter in `src/frontend/appShell/featureGuide`; see [Feature Guide System](./feature-guide-design.md) |
| Backend module access | `useBackendModule` in `src/frontend/data/BackendProvider/index.tsx` |
| Team draft after late confirmation | [`stripRestoredTeamDraft`](../../src/shared/contracts/teamAgent/index.ts) removes the confirmed input from a recovered draft. The backend owns the in-memory draft. The composer applies the same rule only if it has not received the update. |
| Server-owned Team Agent sessions | `Backend.teamAgent`, `appShell/conversation/team` and the shared chat workspace; inject protocol/identity differences through backend Team adapters; see [Team Agent](./team-agent.md) |
| Live audio-file transcription progress by file or tool call | `useAudioTranscriptionActivity` from `src/frontend/hooks/file`, over the current `VoiceModule` activity |
| SSH authentication questions | App-shell `ssh/SshAuthenticationDialog`, observing the runtime queue through `useSshAuthentication`; answers bypass Agent and transcript state |
| Account sign-in fields, submission and failure feedback | `AccountSignInFields`, `useAccountSignInForm` and `useAccountErrorReporter` in `frontend/appShell/account`; entries own continuation and navigation |
| Account entry and callback continuation | `accountSignInHref` in `frontend/appShell/account`; the current profile's persistent UI cache retains its internal return target, and login/callback dismiss to it |
| Validating an internal return href | `readInternalHref` in `frontend/utils/internalHref.ts`; shared by account entry and provider setup, rejecting external URLs, fragments and path traversal |
| Signing in to a model provider | [ProviderAccountSection](../../src/frontend/components/ProviderConfiguration/components/ProviderAccountSection/index.tsx) handles interactive and browser sign-in. Keep it mounted across credential changes and share the busy state for both preset and saved providers. The configuration panel captures first setup at sign-in and requests [useProviderAutoSync](../../src/frontend/features/settings/provider/detail/hooks/useProviderAutoSync.ts) only after account confirmation. |
| Creating or editing providers and models | [useCatalogMutations.ts](../../src/frontend/data/providers/useCatalogMutations.ts) exports `useCreateProvider`, `useUpdateProvider`, `useAddModels`, `useUpdateModel` and `useRemoveModels`. Use [useDeleteProvider](../../src/frontend/data/providers/useDeleteProvider.ts) for provider deletion. Committed changes drive query refresh. |
| Importing a preset, enabling a provider or reconciling models | [useCatalogActions.ts](../../src/frontend/data/providers/useCatalogActions.ts) exposes `useProviderActions` for import and enable, and `useModelActions` for reconciliation. Await the action before reading the updated catalog. |
| Desktop provider preview, selection and import | `frontend/hooks/useDesktopProviderSync`, over the existing desktop connection actions; entries own presentation, feedback and navigation |
| Preferences | `usePreference` in `src/frontend/data/hooks/usePreference.ts` |
| Device permission actions and status presentation | [useDeviceAccess](../../src/frontend/hooks/devicePermission/useDeviceAccess.ts) checks the current state and applies the request policy. [useDevicePermissionStatuses](../../src/frontend/hooks/useDevicePermissionStatuses.ts) reads status lists. The backend serializes native prompts. |
| Temporary local-file previews without library records | `src/frontend/appShell/filePreview`, handing cache leases to the existing files viewer through opaque navigation identities |
| Persistent UI cache | `cacheService` in `src/frontend/data/CacheService.ts`, keys in `src/shared/data/cache/cacheSchemas.ts` |
| Key-value storage contract for both cache owners | `CacheStorage` and `adaptCacheStorage` in `src/shared/data/cache/cacheStorage.ts`; each cache chooses its own profile-scoped store |
| Feedback entry and context handoff | `useFeedbackActions`, `useFeedbackSource` and safe failure projection in `src/frontend/appShell/feedback`; settings owns the form |
| Target-language menus for text translation | `useTranslationLanguageMenu` in `src/frontend/hooks/useTranslationLanguageMenu.ts`, rendered by CherryUI `ActionMenu` |
| List selection state and controls | `src/frontend/components/Selection`, with `SelectionIndicator` from CherryUI and `common.selection.*` copy; management pages use `RouteHeader.selection` for the count and single exit |
| Opening external links and in-app browsers | `openExternalUrl`, `openInAppBrowser` (with `AbortSignal`-scoped dismissal), and `openAuthBrowserSession` in `src/frontend/utils/openExternalUrl.ts` |
| Cherry legal, privacy policy, and subscription benefit links | `CHERRY_LEGAL_LINKS`, `resolveLegalSite`, and `getLegalLinkUrl` in `src/frontend/utils/legalLinks.ts` |
| Compact counts | `formatCompactNumber` in `src/frontend/utils/compactNumber.ts` |
| Library folder browsing, creation, and selection for moves | `FileFolderPicker` and `useCreateFileFolder` in `src/frontend/components/FileFolderPicker`; `FileFolderBreadcrumbs` owns the shared path navigation |
| Workspace folder tree sheet for selecting/unlinking a workspace folder with inline file previews | `FileWorkspaceFolderSheet` in `src/frontend/components/FileFolderPicker` (shared by chat's `FileWorkspaceSheet` and `AgentEditor`) |
| Optional conversation workspace association, including unsent drafts | `useFileWorkspace` in `src/frontend/hooks/file`; chat owns `FileWorkspaceSheet`, reusing `FileWorkspaceFolderSheet` and `FileEntryPreview` |
| Logical folder, file lineage, and workspace metadata | `FileLibraryService` and `fileLibraryRows` in `src/backend/data/services` |
| Editing an Agent from management or the chat header | `AgentEditor` in `src/frontend/components/AgentEditor`; one auto-saving form with page and sheet presentations |
| Read-only Agent capability sections (skills, MCP servers, knowledge bases) | `AgentCapabilitySections` in `src/frontend/appShell/conversation/AgentCapabilitySections`, shared by `RemoteAgentDetailSheet` and `TeamAgentDetailSheet` |
| Remote desktop Agent details and control editing sheet | `RemoteAgentDetailSheet` in `src/frontend/appShell/conversation/remote/RemoteAgentDetailSheet`, shared by the remote chat header and Agents screen |
| External (remote desktop / Team) Agent directory list | `ExternalAgentDirectoryList` in `src/frontend/features/agents/ExternalAgentDirectoryList`, shared by `RemoteAgentListSection` and `TeamAgentListSection` |
| Queued follow-up message preview sheet | `QueuedInputPreviewSheet` and `QueuedInputPreviewSheetFrame` in `src/frontend/features/chat/components/ChatInput/components/QueuedInputPreviewSheet`, shared by local and remote chat input queues |
| Choosing a new or existing conversation for an incoming share | `ConversationDestinationList` from `src/frontend/appShell/sidebar`, reusing the sidebar Agent groups; `systemEntry` owns the share handoff |
| Choosing the Agent that receives a file or reference handed over from outside chat | `AgentMenu` in `src/frontend/components/AgentMenu`, rendered by CherryUI `ActionMenu` |
| Agent choice sheets for local chat, desktop chat and SSH handoff | `AgentPickerSheet` in `src/frontend/components/AgentPicker`; callers own source catalogs, candidate filtering and navigation |
| Composer attachment drafts from managed files | `createReadyAttachmentDraft` in `src/frontend/components/Composer/utils/composerAttachments.ts` |
| Adding resolved MCP text and binary content to a draft | `addMcpContentToDraft` in `src/frontend/components/McpContent` |
| Theme-aware MCP brand icon | `useMcpIcon` in `src/frontend/hooks/mcp/useMcpIcon.ts` |
| Applying what the user may change (organization-owned resources, profile capabilities) to UI: locked groups, locked controls and the organization mark | `PolicyScope`, `PolicyGroup`, `withPolicy` and the gates in `src/frontend/components/Policy`, over CherryUI `LockedGroup` and the components' `locked` variants |
| Frontend debounced actions | `createDebouncedAction` in `src/frontend/utils/scheduling.ts` |
| Scheduled publications and streaming text intervals | `createScheduledFlush` and `getStreamingTextIntervalMs` in `src/shared/utils/scheduling.ts` |
| Continuous frame work for direct manipulation inside CherryUI | `createFrameLoop` in `packages/ui/src/utils/frame-loop.ts` |
| Page-level debounced values, transient UI feedback, elapsed clocks, and next-frame scheduling | `useDebouncedValue` and `useElapsedTime` in `src/frontend/hooks/` and `useTransientValue` / `feedbackDuration` / `useNextFrame` / `useAfterNextFrame` from `@cherrystudio/ui/utils`; Oxlint forbids raw `setTimeout`, `setInterval`, `requestAnimationFrame`, and direct React `useEffect` in production modules under `src/app` and `src/frontend/features` |
| Abortable single-flight (`drop`) or latest-wins (`replace`) async actions with run-token fencing | `createAsyncActionMachine` in `src/frontend/utils/asyncAction.ts` and `useAsyncAction` in `src/frontend/hooks/useAsyncAction.ts` |
