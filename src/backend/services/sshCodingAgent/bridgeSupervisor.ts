import type {
  SshCodingAgentEngineId,
  SshCodingAgentLifecycleState,
  SshCodingAgentPermissionMode,
  SshCodingAgentReasoningEffort,
  SshCodingAgentSessionSummary,
  SshCodingAgentSupervisorKind,
} from '@/shared/contracts/sshCodingAgent';

import { buildEngineTurnShellCommand, isCodingAgentEngineId } from './engineCatalog';
import {
  normalizeEngineLine,
  type ClientControlPayload,
  type NormalizedEnvelope,
} from './protocolAdapter';
import {
  escapePosixShellArg,
  validateBridgeCursor,
  validateCustomAcpArgv,
  validatePosixWorkingDirectory,
  validateSafeSessionId,
} from './shellEscape';

export const BRIDGE_BEGIN_MARKER = '__CHERRY_CODING_AGENT_BRIDGE_BEGIN__';
export const BRIDGE_END_MARKER = '__CHERRY_CODING_AGENT_BRIDGE_END__';
export const BRIDGE_STATE_ROOT =
  '${XDG_STATE_HOME:-$HOME/.local/state}/cherry-coding-agent/sessions';

const MAX_POLL_LINES = 500;
const DEFAULT_POLL_LINES = 200;

export type BridgePollResult = {
  sessionId: string;
  alive: boolean;
  supervisor: SshCodingAgentSupervisorKind | null;
  pid: number | null;
  state: SshCodingAgentLifecycleState;
  lastSeq: number;
  envelopes: readonly NormalizedEnvelope[];
  truncated: boolean;
};

export type RemoteBridgeSessionMeta = Omit<SshCodingAgentSessionSummary, 'profileId'> & {
  customAcpArgv?: readonly string[];
};

function sessionDirExpr(safeSessionId: string): string {
  return `"${BRIDGE_STATE_ROOT}/${safeSessionId}"`;
}

function tmuxSessionName(safeSessionId: string): string {
  return `cherry_ca_${safeSessionId}`;
}

export type BridgeStartSessionOptions = {
  sessionId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  title?: string;
  customAcpArgv?: readonly string[];
  createdAt?: string;
};

/**
 * Initializes the remote session directory and metadata (`meta.json`, `events.ndjson`,
 * `inbox.ndjson`, `status`) so detached turns and reconnect polling have a durable host-side anchor.
 */
export function buildBridgeInitSessionCommand(options: BridgeStartSessionOptions): string {
  const sessionId = validateSafeSessionId(options.sessionId);
  const workingDirectory = validatePosixWorkingDirectory(options.workingDirectory);
  const customAcpArgv =
    options.engineId === 'acp' ? validateCustomAcpArgv(options.customAcpArgv ?? []) : undefined;
  const createdAt = options.createdAt ?? new Date().toISOString();
  const dir = sessionDirExpr(sessionId);

  const metaPayload = JSON.stringify({
    sessionId,
    engineId: options.engineId,
    workingDirectory,
    permissionMode: options.permissionMode,
    ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(customAcpArgv ? { customAcpArgv } : {}),
    ...(options.title ? { title: options.title } : {}),
    createdAt,
    updatedAt: createdAt,
  });

  const startedEnvelope = JSON.stringify({
    seq: 1,
    timestamp: createdAt,
    event: {
      type: 'session.started',
      sessionId,
      engineId: options.engineId,
      workingDirectory,
    },
  });

  return [
    'set -e',
    `DIR=${dir}`,
    'mkdir -p "$DIR"',
    'if command -v tmux >/dev/null 2>&1; then SUP=tmux; else SUP=nohup; fi',
    'printf "%s\\n" "$SUP" > "$DIR/supervisor"',
    'printf "idle\\n" > "$DIR/status"',
    `printf '%s\\n' ${escapePosixShellArg(metaPayload)} > "$DIR/meta.json"`,
    'if [ ! -f "$DIR/events.ndjson" ]; then',
    `  printf '%s\\n' ${escapePosixShellArg(startedEnvelope)} > "$DIR/events.ndjson"`,
    'fi',
    'touch "$DIR/inbox.ndjson"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'printf "SUPERVISOR|%s\\n" "$SUP"',
    `printf "SESSION|%s\\n" ${escapePosixShellArg(sessionId)}`,
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');
}

export type BridgeDispatchTurnOptions = {
  sessionId: string;
  turnId: string;
  engineId: SshCodingAgentEngineId;
  workingDirectory: string;
  prompt: string;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  externalSessionId?: string;
  binaryPath?: string;
  customAcpArgv?: readonly string[];
  timestamp?: string;
};

/**
 * Generates a detached `tmux`-or-`nohup` command that launches one supervised coding-agent
 * turn on the remote host, appending sequenced NDJSON events into `events.ndjson`.
 *
 * Security invariant: user prompt text is transferred strictly via `stdin` (never embedded
 * inside `run_turn.sh` or any shell heredoc) and passed to CLI engines through a double-quoted
 * POSIX variable expansion (`"$PROMPT"`), preventing shell injection and heredoc breakout.
 */
export function buildBridgeDispatchTurnCommand(options: BridgeDispatchTurnOptions): {
  command: string;
  stdin: string;
} {
  if (options.prompt.includes('\0')) {
    throw new Error('Prompt must not contain NUL bytes');
  }
  const sessionId = validateSafeSessionId(options.sessionId);
  const turnId = validateSafeSessionId(options.turnId);
  const workingDirectory = validatePosixWorkingDirectory(options.workingDirectory);
  const timestamp = options.timestamp ?? new Date().toISOString();
  const dir = sessionDirExpr(sessionId);
  const tmuxName = tmuxSessionName(sessionId);

  const escapedEngineInvocation = buildEngineTurnShellCommand({
    engineId: options.engineId,
    permissionMode: options.permissionMode,
    reasoningEffort: options.reasoningEffort,
    externalSessionId: options.externalSessionId,
    binaryPath: options.binaryPath,
    customAcpArgv: options.customAcpArgv,
  });

  const persistedPrompt =
    options.prompt.length > 4_096 ? `${options.prompt.slice(0, 4_096)}…` : options.prompt;
  const turnStartedLine = JSON.stringify({
    timestamp,
    event: {
      type: 'turn.started',
      turnId,
      userPrompt: persistedPrompt,
    },
  });

  const isAcp = options.engineId === 'acp';
  const stdinPayload = isAcp
    ? [
        JSON.stringify({
          jsonrpc: '2.0',
          id: `${turnId}:init`,
          method: 'initialize',
          params: { protocolVersion: 1 },
        }),
        JSON.stringify({
          jsonrpc: '2.0',
          id: `${turnId}:session`,
          method: options.externalSessionId ? 'session/load' : 'session/new',
          params: {
            cwd: workingDirectory,
            ...(options.externalSessionId ? { sessionId: options.externalSessionId } : {}),
            mode: options.permissionMode,
          },
        }),
        JSON.stringify({
          jsonrpc: '2.0',
          id: `${turnId}:prompt`,
          method: 'session/prompt',
          params: {
            sessionId: options.externalSessionId ?? sessionId,
            prompt: [{ type: 'text', text: options.prompt }],
          },
        }),
      ].join('\n') + '\n'
    : options.prompt;

  const runnerScript = [
    '#!/bin/sh',
    'set +e',
    `DIR=${dir}`,
    'echo $$ > "$DIR/pid"',
    'printf "running\\n" > "$DIR/status"',
    `cd -- ${escapePosixShellArg(workingDirectory)} || { printf "failed\\n" > "$DIR/status"; exit 1; }`,
    ...(isAcp
      ? [
          `${escapedEngineInvocation} < "$DIR/acp_turn.ndjson" >> "$DIR/events.ndjson" 2>> "$DIR/stderr.log"`,
        ]
      : [
          'PROMPT=$(cat "$DIR/prompt.txt"; printf x)',
          'PROMPT=${PROMPT%x}',
          `${escapedEngineInvocation} >> "$DIR/events.ndjson" 2>> "$DIR/stderr.log"`,
        ]),
    'EXIT_CODE=$?',
    'if [ "$EXIT_CODE" -eq 0 ]; then',
    '  printf "idle\\n" > "$DIR/status"',
    `  printf '{"timestamp":"%s","event":{"type":"turn.completed","turnId":%s}}\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" ${escapePosixShellArg(JSON.stringify(turnId))} >> "$DIR/events.ndjson"`,
    'elif [ "$EXIT_CODE" -eq 130 ] || [ "$EXIT_CODE" -eq 143 ]; then',
    '  printf "idle\\n" > "$DIR/status"',
    `  printf '{"timestamp":"%s","event":{"type":"turn.cancelled","turnId":%s}}\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" ${escapePosixShellArg(JSON.stringify(turnId))} >> "$DIR/events.ndjson"`,
    'else',
    '  printf "failed\\n" > "$DIR/status"',
    `  printf '{"timestamp":"%s","event":{"type":"error","message":"Remote agent exited with code %s","recoverable":true}}\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$EXIT_CODE" >> "$DIR/events.ndjson"`,
    'fi',
    'rm -f "$DIR/pid"',
  ].join('\n');

  const stdinTargetFile = isAcp ? '"$DIR/acp_turn.ndjson"' : '"$DIR/prompt.txt"';
  const command = [
    'set -e',
    `DIR=${dir}`,
    'mkdir -p "$DIR"',
    `cat > ${stdinTargetFile}`,
    `printf '%s\\n' ${escapePosixShellArg(turnStartedLine)} >> "$DIR/events.ndjson"`,
    `printf '%s\\n' ${escapePosixShellArg(runnerScript)} > "$DIR/run_turn.sh"`,
    'chmod 700 "$DIR/run_turn.sh"',
    'if command -v tmux >/dev/null 2>&1; then',
    `  tmux kill-session -t ${escapePosixShellArg(tmuxName)} >/dev/null 2>&1 || true`,
    `  tmux new-session -d -s ${escapePosixShellArg(tmuxName)} "sh \\"$DIR/run_turn.sh\\""`,
    '  printf "tmux\\n" > "$DIR/supervisor"',
    'else',
    '  nohup sh "$DIR/run_turn.sh" </dev/null >/dev/null 2>&1 &',
    '  printf "nohup\\n" > "$DIR/supervisor"',
    'fi',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'printf "DISPATCHED|1\\n"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');

  return {
    command,
    stdin: stdinPayload,
  };
}

/**
 * Appends a structured client control payload (steer, queue, approval/question response,
 * permission mode update, slash command) to `inbox.ndjson` via `stdin` without shell expansion.
 */
export function buildBridgeSendControlCommand(input: {
  sessionId: string;
  payload: ClientControlPayload;
}): { command: string; stdin: string } {
  const sessionId = validateSafeSessionId(input.sessionId);
  const dir = sessionDirExpr(sessionId);
  const serialized = JSON.stringify({
    ...input.payload,
    sentAt: new Date().toISOString(),
  });
  const command = [
    'set -e',
    `DIR=${dir}`,
    'mkdir -p "$DIR"',
    'cat >> "$DIR/inbox.ndjson"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'printf "CONTROL_ACCEPTED|1\\n"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');

  return {
    command,
    stdin: `${serialized}\n`,
  };
}

export type BridgePollCommandOptions = {
  sessionId: string;
  afterSeq: number;
  maxLines?: number;
};

/**
 * Reads new lines from `events.ndjson` strictly after `afterSeq` (1-based line cursor)
 * along with supervisor liveness and current status. Safe to call repeatedly after mobile reconnect.
 */
export function buildBridgePollCommand(options: BridgePollCommandOptions): string {
  const sessionId = validateSafeSessionId(options.sessionId);
  const afterSeq = validateBridgeCursor(options.afterSeq);
  const rawMax = options.maxLines ?? DEFAULT_POLL_LINES;
  const maxLines = Math.max(1, Math.min(MAX_POLL_LINES, Math.floor(rawMax)));
  const startLine = afterSeq + 1;
  const endLine = afterSeq + maxLines;
  const dir = sessionDirExpr(sessionId);
  const tmuxName = tmuxSessionName(sessionId);

  return [
    'set +e',
    `DIR=${dir}`,
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    `printf "SESSION|%s\\n" ${escapePosixShellArg(sessionId)}`,
    'if [ ! -d "$DIR" ]; then',
    '  printf "STATUS|stopped\\n"',
    '  printf "ALIVE|0\\n"',
    '  printf "TOTAL|0\\n"',
    `  printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
    '  exit 0',
    'fi',
    'SUP=$(cat "$DIR/supervisor" 2>/dev/null | head -n 1)',
    'STATUS=$(cat "$DIR/status" 2>/dev/null | head -n 1)',
    'PID=$(cat "$DIR/pid" 2>/dev/null | head -n 1)',
    'ALIVE=0',
    'if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then ALIVE=1; fi',
    `if [ "$ALIVE" -eq 0 ] && [ "$SUP" = "tmux" ] && command -v tmux >/dev/null 2>&1 && tmux has-session -t ${escapePosixShellArg(tmuxName)} 2>/dev/null; then ALIVE=1; fi`,
    'TOTAL=0',
    'if [ -f "$DIR/events.ndjson" ]; then TOTAL=$(wc -l < "$DIR/events.ndjson" | tr -d " "); fi',
    'printf "SUPERVISOR|%s\\n" "${SUP:-nohup}"',
    'printf "STATUS|%s\\n" "${STATUS:-idle}"',
    'printf "PID|%s\\n" "${PID:-}"',
    'printf "ALIVE|%s\\n" "$ALIVE"',
    'printf "TOTAL|%s\\n" "${TOTAL:-0}"',
    `if [ -f "$DIR/events.ndjson" ] && [ "${startLine}" -le "$TOTAL" ]; then`,
    `  sed -n '${startLine},${endLine}p' "$DIR/events.ndjson" | awk -v start=${startLine} '{ printf "EVENT|%d|%s\\n", start + NR - 1, $0 }'`,
    'fi',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');
}

function parseSessionState(raw: string): SshCodingAgentLifecycleState {
  switch (raw) {
    case 'starting':
    case 'running':
    case 'awaiting-approval':
    case 'awaiting-input':
    case 'idle':
    case 'completed':
    case 'failed':
    case 'stopped':
      return raw;
    default:
      return 'idle';
  }
}

function parseSupervisor(raw: string): SshCodingAgentSupervisorKind | null {
  if (raw === 'tmux' || raw === 'nohup') return raw;
  return null;
}

/**
 * Parses sentinel-framed output from `buildBridgePollCommand`, reconstructing monotonic
 * `NormalizedEnvelope[]` and reconciling crashed supervisors (`running` while `alive === false`).
 */
export function parseBridgePollOutput(
  stdout: string,
  options: {
    sessionId: string;
    engineId: SshCodingAgentEngineId;
    afterSeq: number;
  },
): BridgePollResult {
  const normalized = stdout.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const beginIndex = normalized.indexOf(BRIDGE_BEGIN_MARKER);
  const endIndex =
    beginIndex >= 0
      ? normalized.indexOf(BRIDGE_END_MARKER, beginIndex + BRIDGE_BEGIN_MARKER.length)
      : -1;
  const section =
    beginIndex >= 0
      ? normalized.slice(
          beginIndex + BRIDGE_BEGIN_MARKER.length,
          endIndex >= 0 ? endIndex : undefined,
        )
      : normalized;

  let supervisor: SshCodingAgentSupervisorKind | null = null;
  let status: SshCodingAgentLifecycleState = 'idle';
  let pid: number | null = null;
  let alive = false;
  let totalLines = options.afterSeq;
  const envelopes: NormalizedEnvelope[] = [];
  let maxSeq = options.afterSeq;

  for (const rawLine of section.split('\n')) {
    if (!rawLine) continue;
    const firstSep = rawLine.indexOf('|');
    if (firstSep <= 0) continue;
    const kind = rawLine.slice(0, firstSep);
    const rest = rawLine.slice(firstSep + 1);

    switch (kind) {
      case 'SUPERVISOR':
        supervisor = parseSupervisor(rest.trim());
        break;
      case 'STATUS':
        status = parseSessionState(rest.trim());
        break;
      case 'PID': {
        const parsedPid = Number.parseInt(rest.trim(), 10);
        pid = Number.isSafeInteger(parsedPid) && parsedPid > 0 ? parsedPid : null;
        break;
      }
      case 'ALIVE':
        alive = rest.trim() === '1';
        break;
      case 'TOTAL': {
        const parsedTotal = Number.parseInt(rest.trim(), 10);
        if (Number.isSafeInteger(parsedTotal) && parsedTotal >= 0) totalLines = parsedTotal;
        break;
      }
      case 'EVENT': {
        const secondSep = rest.indexOf('|');
        if (secondSep <= 0) continue;
        const seqNum = Number.parseInt(rest.slice(0, secondSep), 10);
        const payload = rest.slice(secondSep + 1);
        const lineSeq = Number.isSafeInteger(seqNum) && seqNum > 0 ? seqNum : maxSeq + 1;
        const envelope = normalizeEngineLine(options.engineId, payload, lineSeq);
        if (envelope) {
          // The 1-based line number in events.ndjson is the authoritative replay cursor.
          envelopes.push({ ...envelope, seq: lineSeq });
        }
        if (lineSeq > maxSeq) maxSeq = lineSeq;
        break;
      }
      default:
        break;
    }
  }

  const reconciledState: SshCodingAgentLifecycleState =
    status === 'running' && !alive ? 'failed' : status;

  return {
    sessionId: options.sessionId,
    alive,
    supervisor,
    pid,
    state: reconciledState,
    lastSeq: Math.max(maxSeq, options.afterSeq),
    envelopes,
    truncated: totalLines > Math.max(maxSeq, options.afterSeq),
  };
}

/** Lists existing supervised sessions on the remote host. */
export function buildBridgeListSessionsCommand(): string {
  return [
    'set +e',
    `ROOT="${BRIDGE_STATE_ROOT}"`,
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'if [ -d "$ROOT" ]; then',
    '  for d in "$ROOT"/*; do',
    '    [ -d "$d" ] || continue',
    '    [ -f "$d/meta.json" ] || continue',
    '    META=$(tr "\\r\\n" "  " < "$d/meta.json")',
    '    STATUS=$(cat "$d/status" 2>/dev/null | head -n 1)',
    '    SUP=$(cat "$d/supervisor" 2>/dev/null | head -n 1)',
    '    LINES=0',
    '    if [ -f "$d/events.ndjson" ]; then LINES=$(wc -l < "$d/events.ndjson" | tr -d " "); fi',
    '    printf "ROW|%s|%s|%s|%s\\n" "${STATUS:-idle}" "${SUP:-nohup}" "${LINES:-0}" "$META"',
    '  done',
    'fi',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');
}

/** Parses remote sessions returned by `buildBridgeListSessionsCommand`. */
export function parseBridgeListSessionsOutput(stdout: string): RemoteBridgeSessionMeta[] {
  const normalized = stdout.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const beginIndex = normalized.indexOf(BRIDGE_BEGIN_MARKER);
  const endIndex =
    beginIndex >= 0
      ? normalized.indexOf(BRIDGE_END_MARKER, beginIndex + BRIDGE_BEGIN_MARKER.length)
      : -1;
  const section =
    beginIndex >= 0
      ? normalized.slice(
          beginIndex + BRIDGE_BEGIN_MARKER.length,
          endIndex >= 0 ? endIndex : undefined,
        )
      : normalized;

  const sessions: RemoteBridgeSessionMeta[] = [];
  for (const rawLine of section.split('\n')) {
    if (!rawLine.startsWith('ROW|')) continue;
    const parts = rawLine.split('|');
    if (parts.length < 5) continue;
    const status = parseSessionState(parts[1].trim());
    const supervisor = parseSupervisor(parts[2].trim()) ?? 'nohup';
    const lastSeq = Number.parseInt(parts[3].trim(), 10);
    const metaJson = parts.slice(4).join('|').trim();
    try {
      const parsed = JSON.parse(metaJson) as Record<string, unknown>;
      const sessionId = typeof parsed.sessionId === 'string' ? parsed.sessionId : '';
      const rawEngineId = typeof parsed.engineId === 'string' ? parsed.engineId : '';
      const workingDirectory =
        typeof parsed.workingDirectory === 'string' ? parsed.workingDirectory : '.';
      if (!sessionId || !isCodingAgentEngineId(rawEngineId)) continue;
      validateSafeSessionId(sessionId);
      const rawMode = parsed.permissionMode;
      const permissionMode: SshCodingAgentPermissionMode =
        rawMode === 'ask' ||
        rawMode === 'auto-edit' ||
        rawMode === 'plan' ||
        rawMode === 'read-only'
          ? rawMode
          : 'ask';
      const rawEffort = parsed.reasoningEffort;
      const reasoningEffort: SshCodingAgentReasoningEffort | undefined =
        rawEffort === 'low' || rawEffort === 'medium' || rawEffort === 'high' || rawEffort === 'max'
          ? rawEffort
          : undefined;
      const customAcpArgv =
        Array.isArray(parsed.customAcpArgv) &&
        parsed.customAcpArgv.every((entry): entry is string => typeof entry === 'string')
          ? parsed.customAcpArgv
          : undefined;
      const nowIso = new Date().toISOString();
      sessions.push({
        sessionId,
        engineId: rawEngineId,
        workingDirectory,
        supervisor,
        state: status,
        permissionMode,
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(customAcpArgv ? { customAcpArgv } : {}),
        ...(typeof parsed.title === 'string' && parsed.title.trim()
          ? { title: parsed.title.trim() }
          : {}),
        ...(typeof parsed.externalSessionId === 'string'
          ? { externalSessionId: parsed.externalSessionId }
          : {}),
        lastSeq: Number.isSafeInteger(lastSeq) && lastSeq >= 0 ? lastSeq : 0,
        createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : nowIso,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : nowIso,
      });
    } catch {
      // Ignore malformed remote metadata entries without failing the entire listing.
    }
  }

  return [...sessions].sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

/** Sends a graceful interrupt (`SIGINT`) or forced termination (`SIGTERM` + `tmux kill-session`). */
export function buildBridgeStopCommand(options: { sessionId: string; force?: boolean }): string {
  const sessionId = validateSafeSessionId(options.sessionId);
  const dir = sessionDirExpr(sessionId);
  const tmuxName = tmuxSessionName(sessionId);
  const signal = options.force ? 'TERM' : 'INT';

  return [
    'set +e',
    `DIR=${dir}`,
    'if [ -f "$DIR/pid" ]; then',
    '  PID=$(cat "$DIR/pid" 2>/dev/null | head -n 1)',
    `  if [ -n "$PID" ]; then kill -${signal} "$PID" 2>/dev/null || true; fi`,
    'fi',
    options.force
      ? `if command -v tmux >/dev/null 2>&1; then tmux kill-session -t ${escapePosixShellArg(tmuxName)} 2>/dev/null || true; fi`
      : `if command -v tmux >/dev/null 2>&1 && tmux has-session -t ${escapePosixShellArg(tmuxName)} 2>/dev/null; then tmux send-keys -t ${escapePosixShellArg(tmuxName)} C-c 2>/dev/null || true; fi`,
    options.force
      ? 'if [ -d "$DIR" ]; then printf "stopped\\n" > "$DIR/status"; rm -f "$DIR/pid"; fi'
      : 'if [ -d "$DIR" ]; then printf "idle\\n" > "$DIR/status"; fi',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'printf "STOPPED|1\\n"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');
}

/** Terminates any running supervisor and permanently deletes the remote session state directory. */
export function buildBridgeDeleteSessionCommand(options: { sessionId: string }): string {
  const sessionId = validateSafeSessionId(options.sessionId);
  const dir = sessionDirExpr(sessionId);
  const tmuxName = tmuxSessionName(sessionId);

  return [
    'set +e',
    `DIR=${dir}`,
    'if [ -f "$DIR/pid" ]; then',
    '  PID=$(cat "$DIR/pid" 2>/dev/null | head -n 1)',
    '  if [ -n "$PID" ]; then kill -TERM "$PID" 2>/dev/null || true; fi',
    'fi',
    `if command -v tmux >/dev/null 2>&1; then tmux kill-session -t ${escapePosixShellArg(tmuxName)} 2>/dev/null || true; fi`,
    'if [ -d "$DIR" ]; then rm -rf -- "$DIR"; fi',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'printf "DELETED|1\\n"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');
}
