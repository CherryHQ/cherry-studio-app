# SSH Coding Agent Service

App-owned backend module for discovering, launching, and observing external CLI coding agents (**Claude Code**, **Codex**, **Gemini CLI**, **OpenCode**, **Qwen Code**, and custom **ACP** agents) over Cherry Mobile's existing SSH transport (`SshRuntime`).

## Ownership

- `shellEscape.ts`: Strict POSIX single-quote escaping, session ID allowlist validation, POSIX working-directory validation, argv tokenization/validation, and safe env assignments.
- `engineCatalog.ts`: Engine descriptors, capability catalog, permission-mode and reasoning-effort CLI flag mappers, and per-engine argv builders.
- `hostProbe.ts`: Sentinel-framed read-only host probe command builder and resilient parser.
- `protocolAdapter.ts`: Unified wire event normalizer (ACP JSON-RPC 2.0, Claude Code `stream-json`, Codex JSONL, Gemini CLI, OpenCode, Qwen Code), file diff extractor, control payload builders, and monotonic session projection reducer.
- `bridgeSupervisor.ts`: Remote `tmux`-or-`nohup` detached supervisor command generators, cursor-based poll command/parser, remote session listing, and graceful stop commands.
- `SshCodingAgentRuntime.ts`: Stateful runtime composing `SshRuntime.execute`, `SshProfileService`, and `BackgroundReplyRuntime`. Owns per-profile command serialization, revision-keyed probe caching, adaptive cursor polling, in-memory drafts, and status subscriptions.

See [SSH Remote Coding Agents](../../../../docs/references/remote-access/ssh-coding-agents.md) for the full architecture and security audit.
