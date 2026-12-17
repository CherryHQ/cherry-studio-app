# SSH Remote Coding Agents

SSH Remote Coding Agents extend Cherry Studio Mobile's existing SSH infrastructure so developers can discover, connect to, and drive external CLI coding agents (**Claude Code**, **Codex**, **Gemini CLI**, **OpenCode**, **Qwen Code**, and custom **ACP** agents) running directly on any SSH-accessible machine without installing Cherry Studio Desktop there.

This capability builds strictly on top of existing SSH connection profiles, host-key trust, SecureStore credentials, and pooled libssh2 execution in [`SshRuntime`](../ssh.md). Following the repository's narrowed-owner architecture (matching `teamAgent`), it introduces no new workspace package under `packages/`, no root `package.json` / `tsconfig.json` / `jest.config.js` / `oxlint.config.mts` churn, no native module edits (`modules/ssh` is unchanged), no SQLite migration, and no changes to `packages/universal`.

## Layer Boundaries & Module Ownership

```mermaid
flowchart TD
  CONTRACTS["src/shared/contracts/sshCodingAgent.ts\nCredential-free contracts, enums, draft keys"]
  SSHRT["src/backend/services/ssh/SshRuntime.ts\nExisting SSH transport + host trust + SecureStore"]
  BGREPLY["src/backend/services/backgroundReply/BackgroundReplyRuntime.ts\nExisting Live Activity + completion/approval notifications"]
  PURE["src/backend/services/sshCodingAgent/\nshellEscape, engineCatalog, hostProbe, protocolAdapter, sessionReducer, bridgeSupervisor"]
  RUNTIME["src/backend/services/sshCodingAgent/SshCodingAgentRuntime.ts + backgroundTurnSync.ts\nPer-profile serialized SSH queue, probe cache, session supervisor, polling"]
  CONV["src/frontend/appShell/conversation/sshAgent/\nConversationSource, ConversationSnapshot projector, sidebar overlay, hooks"]
  NAV["src/frontend/appShell/navigation/chat/sshAgentChatRoute.ts\nRoute encoding + deep link navigation"]
  SSHUI["src/frontend/features/plugin/ssh/SshCodingAgentsSection.tsx\nHost detail Coding Agents section"]
  CHATUI["src/frontend/features/chat/sshAgent/\nSshAgentChatScreen + SshAgentComposer + SshAgentSessionSheet"]

  CONTRACTS --> PURE
  CONTRACTS --> RUNTIME
  PURE --> RUNTIME
  SSHRT --> RUNTIME
  BGREPLY --> RUNTIME
  CONTRACTS --> CONV
  CONV --> CHATUI
  CONV --> NAV
  SSHUI --> NAV
  CHATUI --> NAV
```

| Layer / Owner | Path | Responsibility | Dependency Constraints |
| --- | --- | --- | --- |
| Shared contracts | `src/shared/contracts/sshCodingAgent.ts`, `src/shared/contracts/backend.ts`, `src/shared/contracts/diagnostics.ts`, `src/shared/backgroundActivity/taskLink.ts` | Credential-free types for `Backend.sshCodingAgent`, `'ssh-agent'` diagnostic execution source, and `ssh-agent-chat` background task links | Platform- and React-independent; zero RN/Expo imports |
| Pure protocol & bridge helpers | `src/backend/services/sshCodingAgent/{shellEscape,engineCatalog,hostProbe,protocolAdapter,sessionReducer,bridgeSupervisor}.ts` | Engine catalog, permission/reasoning mappings, POSIX shell escaping & untrusted-ID validation, read-only host probe builder/parser, ACP & CLI stream normalizers, monotonic event reducer, detached `tmux`/`nohup` bridge script builder/parser | Zero React/RN/Expo imports; zero `export *`; zero `.toSorted()` |
| App backend runtime | `src/backend/services/sshCodingAgent/{SshCodingAgentRuntime,backgroundTurnSync}.ts` | Composes `SshRuntime.execute` + `SshProfileService` + `BackgroundReplyRuntime`; owns per-profile serialized SSH queue, transient `busy` retry, revision-keyed probe cache, single-shot cold-open hydration, coalesced cursor polling, in-memory drafts, and status subscriptions | Never touches `modules/ssh`, SecureStore, or raw libssh2 directly; uses `linkAbortSignals`; no SQLite tables |
| Bootstrap assembly | `src/bootstrap/composition/createBackend.ts`, `src/bootstrap/runtime/createAppBootstrapRuntime.ts` | Lazily constructs `SshCodingAgentRuntime` via `deferModule` (`cherry-boundaries/typed-lazy-require`) and disposes it on runtime shutdown | Zero cold-start cost |
| Conversation source | `src/frontend/appShell/conversation/sshAgent/{createSshAgentConversationSource,sshAgentConversationView,useSshCodingAgent,SshAgentCatalogOverlay,index}.ts(x)` | Implements `ConversationSource` (`kind: 'ssh-agent'`), `ConversationSnapshot` projector (text, reasoning, read-only tool & file-diff cards, pending approvals/questions), StrictMode-safe hooks with foreground resync, and sidebar catalog overlay | Reuses `ConversationSourceBoundary`, `ConversationProvider`, and `createConversationSources` |
| Navigation & sidebar | `src/frontend/appShell/navigation/chat/{sshAgentChatRoute,conversationRoute,ChatSourceProvider,index}.ts(x)`, `src/frontend/appShell/backgroundActivity/{backgroundActivityNavigation,useBackgroundTaskNotifications/useVisibleBackgroundTask}.ts`, `src/frontend/appShell/sidebar/components/{Sidebar,SidebarConversationList,SidebarRecents}.tsx`, `src/app/(drawer)/(content)/(main)/(tabs)/(chat)/{_layout,ssh-agent}.tsx` | Exposes `/ssh-agent` chat route, deep-link routing, visible background task suppression, and sidebar SSH host coding agent entries & sessions alongside local/team sources | Route encoding stays inside `appShell/navigation/chat` |
| Product UI | `src/frontend/features/plugin/ssh/{SshCodingAgentsSection,SshProfileScreen}.tsx`, `src/frontend/features/chat/sshAgent/{SshAgentChatScreen,SshAgentComposer,SshAgentSessionSheet,index}.ts(x)`, `src/frontend/components/Message/parts/tools/ReadOnlyToolContent.tsx`, `src/frontend/features/chat/components/conversationToolTitle.ts` | SSH host detail **Coding Agents** section (scan engines, install/auth readiness, working directory, permission mode, custom ACP argv, start/resume), native chat workspace with steer/queue/cancel, permission/reasoning/slash controls, approval/question docks, and unified file-diff rendering | Strictly composes CherryUI primitives (`@cherrystudio/ui/components`, `@cherrystudio/ui/layout`); zero literal colors or numeric radius/weight; zero `useEffect`/raw timers in `src/frontend/features` or `src/app` |

## Supported Engine Adapters & ACP Mapping

All six engine descriptors live in `src/backend/services/sshCodingAgent/engineCatalog.ts` and normalize into one uniform event envelope (`NormalizedEnvelope` in `protocolAdapter.ts`) and monotonic projection (`SessionProjection` in `sessionReducer.ts`, re-exported from `protocolAdapter.ts`):

| Engine ID | Default Binary | Wire Stream Normalization | Permission Mode Mapping (`ask` / `auto-edit` / `plan` / `read-only`) | Reasoning Effort Mapping | Native ACP |
| --- | --- | --- | --- | --- | --- |
| `claude-code` | `claude` | Claude `stream-json` (`system`, `assistant`, `content_block_delta` text/thinking, `tool_use`, `tool_result`, `control_request`, `result`) | `--permission-mode default` / `acceptEdits` / `plan` / `plan --disallowedTools Edit,Write,Bash` | `--effort low\|medium\|high\|max` | Via bridge adapter |
| `codex` | `codex` | Codex `--json` JSONL (`thread.started`, `turn.started`, `item.*` for `agent_message`, `reasoning`, `command_execution`, `file_change`, `turn.completed`, `turn.failed`) | `--ask-for-approval on-request` / `on-failure --sandbox workspace-write` / `untrusted --sandbox read-only` / `never --sandbox read-only` | `-c model_reasoning_effort=low\|medium\|high\|xhigh` | Via bridge adapter |
| `gemini-cli` | `gemini` | Gemini `--output-format stream-json` (`init`, `message`, `thought`, `tool_use`, `tool_result`, `result`) | `--approval-mode default` / `auto_edit` / `plan` / `plan` | Normalized hint (`low\|medium\|high`) | `--experimental-acp` / stream-json |
| `opencode` | `opencode` | OpenCode JSON stream (`text`, `reasoning`, `tool_use`, `patch`/`file_diff`, `permission`, `step_finish`) + ACP | `--permission ask` / `auto-edit` / `plan` / `read-only` | Normalized hint (`low\|medium\|high`) | `opencode acp` |
| `qwen-code` | `qwen` | Qwen `--output-format stream-json` (`init`, `message`, `thought`, `tool_use`, `tool_result`, `result`) + ACP | `--approval-mode default` / `auto-edit` / `plan` / `plan` | Normalized hint (`low\|medium\|high`) | `qwen --experimental-acp` |
| `acp` | User-specified argv | Direct ACP JSON-RPC 2.0 (`session/update`: `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `available_commands_update`, `session/request_permission`) | ACP `session/new` / `session/load` mode (`ask`, `auto-edit`, `plan`, `read-only`) + control inbox | Normalized ACP hint | Native ACP |

### Normalized Protocol Events & Capabilities

- **Streaming text & reasoning**: `text.delta` and `reasoning.delta` accumulate monotonically into the active assistant turn.
- **Tool calls & file diff cards**: `tool.start`, `tool.update`, `tool.result`, and `file.diff` attach structured `SshCodingAgentFileDiff` objects (`path`, `kind`, `oldPath`, `unifiedDiff`, `additions`, `deletions`) projected as `toolName: 'file_diff'` and rendered in `ReadOnlyToolContent` via CherryUI `MessageDetailText` (`variant="code"`, `language="diff"`). Non-diff remote tools are isolated under `toolName: 'ssh_agent_tool'` so remote tool names never trigger local mobile file/MCP/command executors.
- **Pending interactions**: `interaction.request` (`approval` or `question`) and `interaction.resolved` project directly into `ConversationSnapshot.interactions`, reusing `ConversationInteractionHost`'s native approval and question docks. Local optimistic resolution removes the pending interaction without advancing `lastSeq`, preserving exact remote line-cursor alignment.
- **Slash command catalog**: Engine defaults plus runtime `slash.catalog` (`available_commands_update`) expose slash commands (`/status`, `/diff`, `/compact`, `/clear`, `/plan`, `/model`, `/review`, `/memory`, `/init`, `/help`) in `SshAgentComposer`.
- **Turn control**: `send` (dispatches a supervised turn), `steer` (appends in-flight guidance or slash command control payload to `inbox.ndjson`), `queue` (appends queued prompt to `inbox.ndjson` and drains sequentially when the active turn returns to `idle`), `cancel` (appends cancel envelope and sends `SIGINT` / `tmux send-keys C-c`), and `deleteSession` (terminates any running supervisor, removes `"$DIR"`, retires the local handle, and prunes cached host sessions). Multi-block Claude `assistant` events normalize into a single `batch` envelope preserving all sibling `thinking`, `text`, and `tool_use` blocks under one 1-based line cursor.

## Transport Reuse of `SshRuntime`

- `SshCodingAgentRuntime` receives an injected `SshCodingAgentTransport` interface satisfied directly by the lazy `Backend['ssh']` port backed by `SshRuntime.execute(reference, input, signal, onOutput)` and `SshProfileService.list()`.
- **Zero duplicated SSH infrastructure**:
  - Host fingerprint pinning and changed-key blocking remain solely in `SshRuntime`.
  - Passwords, private keys, and passphrases stay device-only in SecureStore inside `SshRuntime`.
  - Interactive authentication challenges (`keyboard-interactive` / 2FA) continue surfacing through `SshAuthenticationDialog` without entering agent transcripts.
  - Native libssh2 connection pooling and `KeepAliveCoordinator` leases are inherited automatically.
- **Per-profile serialization**: Because `SshRuntime` admits one native operation per `profileId` (throwing `SshError('busy')` on concurrent execution against the same host), `SshCodingAgentRuntime` serializes control, probe, and poll commands per `profileId` through an internal queue, uses `linkAbortSignals` for scoped cancellation without listener leaks, and retries once after a short backoff if an unrelated SSH operation momentarily holds the host.
- **Revision invalidation**: Every cached probe report records `profile.revision`. Any profile edit, host-key rotation, disablement, or deletion automatically invalidates cached probes and retires active conversations for that profile.

## Remote Daemon & Reconnect Recovery

Mobile apps suspend aggressively when backgrounded. Rather than holding a fragile long-lived interactive SSH PTY, `src/backend/services/sshCodingAgent/bridgeSupervisor.ts` generates a deterministic, POSIX `sh`-compatible remote session supervisor:

```text
${XDG_STATE_HOME:-$HOME/.local/state}/cherry-coding-agent/sessions/<sessionId>/
├── meta.json        # engineId, workingDirectory, permissionMode, reasoningEffort, title, createdAt
├── events.ndjson    # append-only sequenced NDJSON stream (1-based line number = authoritative cursor seq)
├── inbox.ndjson     # append-only structured client control payloads (steer, queue, interaction_response, mode)
├── prompt.txt       # raw prompt payload transferred via stdin for CLI engines (never shell-expanded)
├── acp_turn.ndjson  # JSON-RPC 2.0 stdin messages for custom ACP agents
├── run_turn.sh      # single-quote-written POSIX runner script (chmod 700, zero heredoc)
├── status           # starting | running | awaiting-approval | awaiting-input | idle | completed | failed | stopped
├── supervisor       # tmux | nohup
└── pid              # detached supervisor process PID
```

1. **Detached supervision**: On launch, the generated POSIX shell script checks `command -v tmux`. When `tmux` is available, it runs `tmux new-session -d -s cherry_ca_<sessionId> ...`; otherwise it falls back cleanly to `nohup sh "$DIR/run_turn.sh" </dev/null >/dev/null 2>&1 &`. Both modes survive SSH channel drops and mobile backgrounding.
2. **Cursor-based reconnect**: Each poll invokes `buildBridgePollCommand({ sessionId, afterSeq, maxLines })`, reading `events.ndjson` from `afterSeq + 1` up to `maxLines`, checking `kill -0` PID liveness (or `tmux has-session`), and returning sentinel-framed output (`__CHERRY_CODING_AGENT_BRIDGE_BEGIN__` / `__CHERRY_CODING_AGENT_BRIDGE_END__`). `parseBridgePollOutput` stamps each parsed envelope with the authoritative 1-based line number from `events.ndjson` so an unrelated `seq` field inside remote agent JSON cannot jump the cursor forward.
3. **Coalesced polling & monotonic reducer**: `SshCodingAgentRuntime` coalesces concurrent `refresh()` calls onto a single `inFlightPoll` promise, and `applyNormalizedEnvelope` enforces strictly increasing `seq > projection.lastSeq`, making retries and foreground reconnects (triggered via `AppState` `'active'` listener in `useSshAgentConversation`) idempotent without duplicate text chunks or duplicate tool cards.
4. **Crash detection**: If the recorded `status` is `running` while the supervisor PID and `tmux` session are no longer alive, `parseBridgePollOutput` reconciles state to `failed` so the UI never hangs indefinitely.
5. **Background activity notifications**: While a session turn is active, `SshCodingAgentRuntime` drives `BackgroundReplyRuntime` (`startTurn`, `update`, `awaitApproval`, `finish`, `retire`) using deep links of the form `<scheme>://ssh-agent?profileId=...&sessionId=...`, reusing native iOS Live Activities, Android foreground task notices, and completion/approval banners.

## Security, Command-Injection & Auth Boundaries

1. **Strict POSIX shell escaping & zero heredoc breakout (`shellEscape.ts`, `bridgeSupervisor.ts`)**:
   - Every dynamic path, flag, JSON record, or generated script passes through `escapePosixShellArg` (NUL-byte rejection + single-quote wrapping `'...'` with internal `'` replaced by `'\''`).
   - `buildBridgeDispatchTurnCommand` contains **zero heredocs**: `run_turn.sh` is written via `printf '%s\n' '<escaped>'`, and raw user prompt text is never embedded in `run_turn.sh`. Instead, user prompts flow over `SshCommandInput.stdin` into `prompt.txt` (or JSON-RPC `acp_turn.ndjson` for ACP) and are loaded via `PROMPT=$(cat "$DIR/prompt.txt"; printf x); PROMPT=${PROMPT%x}` and passed as double-quoted `"$PROMPT"` (zero word splitting, zero globbing, zero command substitution), preceded by `--` on positional-prompt CLIs (`codex`, `opencode`) so leading-dash prompts are never parsed as CLI options. The persisted `turn.started` preview is bounded to 4,096 characters so even worst-case single-quote escaping stays well under `SshCommandSchema`'s 32 KiB limit while the full verbatim prompt transfers via `stdin`.
   - Session IDs and turn IDs are validated against `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/` before constructing any filesystem path or tmux target (eliminating `..` path traversal, whitespace, `$()`, backticks, `;`, `|`, and redirections).
   - Untrusted remote `externalSessionId` values and probed `binaryPath` values are validated by `validateSafeExternalSessionId` and `validateSafeBinaryPath` (rejecting leading `-` flag injection, whitespace, NUL bytes, and newlines) before passing them to subsequent CLI invocations.
   - Working directories must be `.` or an absolute POSIX path (`/...`) free of NUL bytes and CR/LF newlines.
   - Custom ACP commands are tokenized safely without shell evaluation (`tokenizeCommandArgv` + `validateCustomAcpArgv`, max 32 arguments) and individually single-quote escaped.
   - Control payloads (`steer`, `queue`, `interaction_response`, `set_permission_mode`, `set_reasoning_effort`, `slash_command`, `cancel`) are written strictly via `stdin` (`cat >> "$DIR/inbox.ndjson"`).
2. **Read-only auth probing (zero secret exfiltration)**:
   - `buildHostProbeCommand` inspects only boolean existence of standard environment variables (`[ -n "${ANTHROPIC_API_KEY:-}" ]`, etc.) and non-empty config file presence (`[ -s "$HOME"/'...' ]`). It **never** reads, prints, logs, or transmits API keys, OAuth tokens, SSH private keys, or credential files.
3. **Host trust, user initiation & read-only transcript isolation**:
   - Probing and launching coding agents require an enabled SSH profile with a user-verified host fingerprint (`profile.fingerprint !== null`).
   - Coding agent turns are explicitly user-initiated from the SSH host detail screen or SSH agent chat screen (never auto-launched by local LLM tool calls).
   - Remote output is treated as untrusted display data; remote tool calls project strictly under `ssh_agent_tool` or read-only `file_diff` and never trigger local mobile file, MCP, or agent execution.

## Audit Checklist

- [x] Narrowed module ownership under `src/shared/contracts/sshCodingAgent.ts`, `src/backend/services/sshCodingAgent/`, and `src/frontend/appShell/conversation/sshAgent/`; zero new `packages/*` directories and zero root `package.json` / `tsconfig.json` / `jest.config.js` / `oxlint.config.mts` modifications.
- [x] `packages/universal` and `modules/ssh` are completely untouched.
- [x] Pure modules under `src/backend/services/sshCodingAgent/` have zero React/RN/Expo imports, explicit named exports only (no `export *`), and zero Hermes-incompatible `.toSorted()` or `AbortSignal.any()`.
- [x] `SshCodingAgentRuntime` composes `SshRuntime.execute` and `SshProfileService` without duplicating transport, host-trust verification, or SecureStore credentials.
- [x] All shell command builders validate IDs/paths/cursors/untrusted session IDs, single-quote-escape every parameter, avoid heredocs completely, and transfer user prompts and control payloads strictly via `stdin`.
- [x] Conversation source (`src/frontend/appShell/conversation/sshAgent/`) aligns with `local` / `remote` / `team` boundaries and projects into native `ChatWorkspace`, `ConversationInteractionHost`, read-only `ReadOnlyToolContent` diff cards, sidebar entries, and `BackgroundReplyRuntime`.
- [x] All UI uses CherryUI primitives and semantic tokens with zero literal hex/rgb colors, zero numeric `borderRadius`/`fontWeight`, and zero `useEffect`/raw timers in `src/frontend/features` or `src/app`.
- [x] All 58 `sshCodingAgent.*` user-visible strings are translated into all 13 locale catalogs in `src/frontend/i18n/locales/*.json` (flat, sorted, matching placeholders, zero `[to be translated]` placeholders).
- [x] Jest unit tests cover shell escaping & injection defense, host probe building & parsing, ACP + 5 CLI engine normalization & permission/effort mappings, detached bridge dispatch/reconnect/crash recovery, `SshCodingAgentRuntime` orchestration, and `ConversationSnapshot` projection (`src/backend/services/sshCodingAgent/__tests__/*.test.ts` and `src/frontend/appShell/conversation/sshAgent/__tests__/sshAgentConversationView.test.ts`).

## Verification & Intentionally Skipped Checks

Per the active task's strict authorization guardrails:

- **Executed static checks**: `npx oxlint` on all changed and added source and test files (0 warnings, 0 errors), `npx oxfmt --check` on all changed/added TS/TSX/JSON files, `git diff --check`, and a read-only Node static audit of all 13 locale JSON catalogs, literal colors, and forbidden-path boundaries.
- **Intentionally skipped checks (unauthorized in this session)**:
  - `pnpm test` / `jest` (including the 6 newly authored unit test files)
  - `pnpm typecheck`
  - `pnpm check:changed` / `pnpm i18n:check` / `pnpm design:check` / `pnpm ui:check-boundaries`
  - `pnpm install` / `pnpm rebuild`
  - iOS / Android native builds and simulator/device acceptance runs
  - `git push` / `gh pr create`
