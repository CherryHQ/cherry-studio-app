# SSH Remote Coding Agents

SSH Remote Coding Agents extend Cherry Studio Mobile's existing SSH infrastructure so developers can discover, connect to, and drive external CLI coding agents (**Claude Code**, **Codex**, **Gemini CLI**, **OpenCode**, **Qwen Code**, and custom **ACP** agents) running directly on any SSH-accessible machine without installing Cherry Studio Desktop there.

This capability builds strictly on top of existing SSH connection profiles, host-key trust, SecureStore credentials, and pooled libssh2 execution in [`SshRuntime`](../ssh.md). Following the repository's narrowed-owner architecture (matching `teamAgent`), it introduces no new workspace package under `packages/`, no root `package.json` / `tsconfig.json` / `jest.config.js` / `oxlint.config.mts` churn, no native module edits (`modules/ssh` is unchanged), no SQLite migration, and no changes to `packages/universal`.

## Layer Boundaries & Module Ownership

```mermaid
flowchart TD
  CONTRACTS["src/shared/contracts/sshCodingAgent.ts\nCredential-free contracts, enums, draft keys"]
  SSHRT["src/backend/services/ssh/SshRuntime.ts\nExisting SSH transport + host trust + SecureStore"]
  BGREPLY["src/backend/services/backgroundReply/BackgroundReplyRuntime.ts\nExisting Live Activity + completion/approval notifications"]
  PURE["src/backend/services/sshCodingAgent/\nshellEscape, engineCatalog, hostProbe, protocolAdapter, sessionReducer, bridgeSupervisor, acpCoordinator"]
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
| Pure protocol & bridge helpers | `src/backend/services/sshCodingAgent/{shellEscape,engineCatalog,hostProbe,protocolAdapter,sessionReducer,bridgeSupervisor,acpCoordinator}.ts` | Engine catalog, permission/reasoning mappings, POSIX shell escaping & untrusted-ID validation, read-only host probe builder/parser, ACP & CLI stream normalizers, monotonic event reducer, detached `tmux`/`nohup` bridge script builder/parser | Zero React/RN/Expo imports; zero `export *`; zero `.toSorted()` |
| App backend runtime | `src/backend/services/sshCodingAgent/{SshCodingAgentRuntime,backgroundTurnSync}.ts` | Composes `SshRuntime.execute` + `SshProfileService` + `BackgroundReplyRuntime`; owns per-profile serialized SSH queue, transient `busy` retry, revision-keyed probe cache, single-shot cold-open hydration, coalesced cursor polling, in-memory drafts, and status subscriptions | Never touches `modules/ssh`, SecureStore, or raw libssh2 directly; uses `linkAbortSignals`; no SQLite tables |
| Bootstrap assembly | `src/bootstrap/composition/createBackend.ts`, `src/bootstrap/runtime/createAppBootstrapRuntime.ts` | Lazily constructs `SshCodingAgentRuntime` via `deferModule` (`cherry-boundaries/typed-lazy-require`) and disposes it on runtime shutdown | Zero cold-start cost |
| Conversation source | `src/frontend/appShell/conversation/sshAgent/{createSshAgentConversationSource,sshAgentConversationView,useSshCodingAgent,SshAgentCatalogOverlay,index}.ts(x)` | Implements `ConversationSource` (`kind: 'ssh-agent'`), `ConversationSnapshot` projector (text, reasoning, read-only tool & file-diff cards, pending ACP approvals), StrictMode-safe hooks with foreground resync, and sidebar catalog overlay | Reuses `ConversationSourceBoundary`, `ConversationProvider`, and `createConversationSources` |
| Navigation & sidebar | `src/frontend/appShell/navigation/chat/{sshAgentChatRoute,conversationRoute,ChatSourceProvider,index}.ts(x)`, `src/frontend/appShell/backgroundActivity/{backgroundActivityNavigation,useBackgroundTaskNotifications/useVisibleBackgroundTask}.ts`, `src/frontend/appShell/sidebar/components/{Sidebar,SidebarConversationList,SidebarRecents}.tsx`, `src/app/(drawer)/(content)/(main)/(tabs)/(chat)/{_layout,ssh-agent}.tsx` | Exposes `/ssh-agent` chat route, deep-link routing, visible background task suppression, and sidebar SSH host coding agent entries & sessions alongside local/team sources | Route encoding stays inside `appShell/navigation/chat` |
| Product UI | `src/frontend/features/plugin/ssh/{SshCodingAgentsSection,SshProfileScreen}.tsx`, `src/frontend/features/chat/sshAgent/{SshAgentChatScreen,SshAgentComposer,SshAgentSessionSheet,index}.ts(x)`, `src/frontend/components/Message/parts/tools/ReadOnlyToolContent.tsx`, `src/frontend/features/chat/components/conversationToolTitle.ts` | SSH host detail **Coding Agents** section (scan engines, install/auth readiness, working directory, permission mode, custom ACP argv, start/resume), native chat workspace with queue/cancel, permission/reasoning/slash controls, ACP approval dock, and unified file-diff rendering | Strictly composes CherryUI primitives (`@cherrystudio/ui/components`, `@cherrystudio/ui/layout`); zero literal colors or numeric radius/weight; zero `useEffect`/raw timers in `src/frontend/features` or `src/app` |

## Supported Engine Adapters & ACP Mapping

All six engine descriptors live in `src/backend/services/sshCodingAgent/engineCatalog.ts` and normalize into one uniform event envelope (`NormalizedEnvelope` in `protocolAdapter.ts`) and monotonic projection (`SessionProjection` in `sessionReducer.ts`, re-exported from `protocolAdapter.ts`):

The five CLI adapters run one process per turn. They default to read-only and reject unsupported presets before dispatch. Their controls queue the next prompt locally or cancel the active process. The remote tool and project configuration still apply.

| Engine | Output | Available permission modes | Effort |
| --- | --- | --- | --- |
| Claude Code | `claude -p --output-format stream-json` | Read-only uses plan mode with Edit, Write and Bash disabled. Auto-edit selects `acceptEdits`. Plan selects `plan`. | `--effort` |
| Codex | `codex exec --json` | Read-only and auto-edit select `--sandbox read-only` and `--sandbox workspace-write` with `approval_policy="never"` before any `resume` subcommand. | `-c model_reasoning_effort=…` |
| Gemini CLI | `gemini -p --output-format stream-json` | Read-only and plan select `plan`. Auto-edit selects `auto_edit`. | — |
| OpenCode | `opencode run --format json` | `OPENCODE_PERMISSION` limits tools to reading and searching. Auto-edit additionally allows `edit`. The adapter reads `part.text`, `part.state` and `sessionID`. | — |
| Qwen Code | `qwen -p --output-format stream-json` | Read-only and plan select `plan`. Auto-edit selects `auto-edit`. | — |
| Custom ACP | User-supplied stdio command with Python 3 on the host | Ask handles the agent's permission requests. The agent controls which operations require permission. | — |

### Normalized Protocol Events & Capabilities

- **Streaming text & reasoning**: `text.delta` and `reasoning.delta` accumulate monotonically into the active assistant turn.
- **Tool calls & file diff cards**: `tool.start`, `tool.update`, `tool.result`, and `file.diff` attach structured `SshCodingAgentFileDiff` objects (`path`, `kind`, `oldPath`, `unifiedDiff`, `additions`, `deletions`) projected as `toolName: 'file_diff'` and rendered in `ReadOnlyToolContent` via CherryUI `MessageDetailText` (`variant="code"`, `language="diff"`). Non-diff remote tools are isolated under `toolName: 'ssh_agent_tool'` so remote tool names never trigger local mobile file/MCP/command executors.
- **Pending interactions**. Only custom ACP sessions expose single-use permission decisions. The coordinator maps the decision to the offered `allow_once` or `reject_once` option, cancels unsupported choices and flushes a response with the original request ID. The UI clears pending requests on replay of `interaction.resolved` or a terminal event.
- **Slash commands**. The composer inserts commands into an idle draft. During execution follow-ups join the in-memory queue. Live steering and question responses are unavailable.
- **Replay**. A single line may carry several events, including Claude content blocks or an OpenCode session ID alongside its message. They share one sequence number.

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
├── prompt.txt       # full prompt transferred via SSH stdin
├── acp.py           # custom ACP only, coordinates JSON-RPC over stdio
├── run_turn.sh      # detached shell runner
├── status           # starting | running | idle | failed | stopped
├── supervisor       # tmux | nohup
└── run/             # active runner PID, child/group target and pending decision
```

1. **Detached supervision**. The runner uses `tmux` or `nohup` and waits for the actual agent. Cancellation targets its process group when available or the child PID otherwise. Stop and delete require confirmed exit after bounded TERM and KILL attempts.
2. **Byte-bounded reconnect**. Each page reads at most 64 KiB from the event log. The remote `base64` command preserves split UTF-8 sequences during transfer. A truncated SSH response retries at the same offset with a smaller window. Only complete lines advance the replay cursor. The first page fixes the snapshot size.
3. **Coalesced polling & monotonic reducer**: `SshCodingAgentRuntime` coalesces concurrent `refresh()` calls onto a single `inFlightPoll` promise, and `applyNormalizedEnvelope` enforces strictly increasing `seq > projection.lastSeq`, making retries and foreground reconnects (triggered via `AppState` `'active'` listener in `useSshAgentConversation`) idempotent without duplicate text chunks or duplicate tool cards.
4. **Crash detection**. If the recorded `status` remains `running` after the runner process exits, `parseBridgePollOutput` reports `failed`.
5. **ACP sessions**. The coordinator waits for `initialize` before `session/new`, saves the returned `sessionId` atomically and uses it for `session/prompt`. Subsequent turns require `loadSession` support and wait for `session/load`, discarding duplicate history updates.
6. **Settings**. While idle, the bridge verifies the prior permission mode and replaces `meta.json` atomically. The runtime publishes confirmed changes and refuses to launch with stale permissions.
7. **Background activity notifications**: While a session turn is active, `SshCodingAgentRuntime` drives `BackgroundReplyRuntime` (`startTurn`, `update`, `awaitApproval`, `finish`, `retire`) using deep links of the form `<scheme>://ssh-agent?profileId=...&sessionId=...`, reusing native iOS Live Activities, Android foreground task notices, and completion/approval banners.

## Security, Command-Injection & Auth Boundaries

1. **Strict POSIX shell escaping & zero heredoc breakout (`shellEscape.ts`, `bridgeSupervisor.ts`)**:
   - Every dynamic path, flag, JSON record, or generated script passes through `escapePosixShellArg` (NUL-byte rejection + single-quote wrapping `'...'` with internal `'` replaced by `'\''`).
   - `buildBridgeDispatchTurnCommand` contains **zero heredocs**: `run_turn.sh` is written via `printf '%s\n' '<escaped>'`, and raw user prompt text is never embedded in `run_turn.sh`. Instead, user prompts flow over `SshCommandInput.stdin` into `prompt.txt` and are loaded via `PROMPT=$(cat "$DIR/prompt.txt"; printf x); PROMPT=${PROMPT%x}` and passed as double-quoted `"$PROMPT"` (zero word splitting, zero globbing, zero command substitution), preceded by `--` on positional-prompt CLIs (`codex`, `opencode`) so leading-dash prompts are never parsed as CLI options. The persisted `turn.started` preview is bounded to 4,096 characters so even worst-case single-quote escaping stays well under `SshCommandSchema`'s 32 KiB limit while the full verbatim prompt transfers via `stdin`.
   - Session IDs and turn IDs are validated against `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/` before constructing any filesystem path or tmux target (eliminating `..` path traversal, whitespace, `$()`, backticks, `;`, `|`, and redirections).
   - Untrusted remote `externalSessionId` values and probed `binaryPath` values are validated by `validateSafeExternalSessionId` and `validateSafeBinaryPath` (rejecting leading `-` flag injection, whitespace, NUL bytes, and newlines) before passing them to subsequent CLI invocations.
   - Working directories must be `.` or an absolute POSIX path (`/...`) free of NUL bytes and CR/LF newlines.
   - Custom ACP commands are tokenized safely without shell evaluation (`tokenizeCommandArgv` + `validateCustomAcpArgv`, max 32 arguments) and individually single-quote escaped.
   - An ACP decision arrives via stdin and is published for a single pending token. The SSH command waits for an acknowledgement from the coordinator.
2. **Read-only auth probing (zero secret exfiltration)**:
   - `buildHostProbeCommand` inspects only boolean existence of standard environment variables (`[ -n "${ANTHROPIC_API_KEY:-}" ]`, etc.) and non-empty config file presence (`[ -s "$HOME"/'...' ]`). Config files alone leave auth status unknown. It **never** reads, prints, logs, or transmits API keys, OAuth tokens, SSH private keys, or credential files.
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
- [x] All `sshCodingAgent.*` user-visible strings are translated into all 13 locale catalogs in `src/frontend/i18n/locales/*.json` (flat, sorted, matching placeholders, zero `[to be translated]` placeholders).
- [x] Jest unit tests cover shell escaping & injection defense, host probe building & parsing, ACP + 5 CLI engine normalization & permission/effort mappings, detached bridge dispatch/reconnect/crash recovery, `SshCodingAgentRuntime` orchestration, and `ConversationSnapshot` projection (`src/backend/services/sshCodingAgent/__tests__/*.test.ts` and `src/frontend/appShell/conversation/sshAgent/__tests__/sshAgentConversationView.test.ts`).
