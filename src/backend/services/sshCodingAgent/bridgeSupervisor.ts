import { toByteArray } from 'base64-js';

import type {
  SshCodingAgentEngineId,
  SshCodingAgentLifecycleState,
  SshCodingAgentPermissionMode,
  SshCodingAgentReasoningEffort,
  SshCodingAgentSessionSummary,
  SshCodingAgentSupervisorKind,
} from '@/shared/contracts/sshCodingAgent';

import { ACP_COORDINATOR } from './acpCoordinator';
import {
  buildEngineTurnShellCommand,
  isCodingAgentEngineId,
  validatePermissionMode,
} from './engineCatalog';
import { normalizeEngineLine, type NormalizedEnvelope } from './protocolAdapter';
import {
  escapePosixShellArg,
  extractSentinelSection,
  validateBridgeCursor,
  validateCustomAcpArgv,
  validatePosixWorkingDirectory,
  validateSafeSessionId,
} from './shellEscape';

export const BRIDGE_BEGIN_MARKER = '__CHERRY_CODING_AGENT_BRIDGE_BEGIN__';
export const BRIDGE_END_MARKER = '__CHERRY_CODING_AGENT_BRIDGE_END__';
export const BRIDGE_STATE_ROOT =
  '${XDG_STATE_HOME:-$HOME/.local/state}/cherry-coding-agent/sessions';

export const POLL_BYTES = 64 * 1024;

export type BridgePollResult = {
  sessionId: string;
  alive: boolean;
  supervisor: SshCodingAgentSupervisorKind | null;
  pid: number | null;
  state: SshCodingAgentLifecycleState;
  lastSeq: number;
  envelopes: readonly NormalizedEnvelope[];
  bytesRead: number;
  remainder: Uint8Array;
  totalBytes: number;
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
 * `status`) so detached turns and reconnect polling have a durable host-side anchor.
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
    permissionMode: validatePermissionMode(options.engineId, options.permissionMode),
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
    'umask 077',
    'command -v base64 >/dev/null',
    ...(customAcpArgv ? ['command -v python3 >/dev/null'] : []),
    'mkdir -p "$DIR"',
    'if command -v tmux >/dev/null 2>&1; then SUP=tmux; else SUP=nohup; fi',
    'printf "%s\\n" "$SUP" > "$DIR/supervisor"',
    'printf "idle\\n" > "$DIR/status"',
    `printf '%s\\n' ${escapePosixShellArg(metaPayload)} > "$DIR/meta.tmp"`,
    'mv "$DIR/meta.tmp" "$DIR/meta.json"',
    'if [ ! -f "$DIR/events.ndjson" ]; then',
    `  printf '%s\\n' ${escapePosixShellArg(startedEnvelope)} > "$DIR/events.ndjson"`,
    'fi',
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
  const launch = isAcp
    ? `python3 -I -u "$DIR/acp.py" "$DIR" ${escapedEngineInvocation} >> "$DIR/events.ndjson"`
    : `PROMPT=$(cat "$DIR/prompt.txt"; printf x)
PROMPT=\${PROMPT%x}
set -- ${escapedEngineInvocation}
GROUP=""
if command -v setsid >/dev/null 2>&1; then
  set -- setsid "$@"
  GROUP="-"
fi
"$@" </dev/null >> "$DIR/events.ndjson" &
CHILD=$!
printf '%s%s\\n' "$GROUP" "$CHILD" > "$RUN/target.tmp"
mv "$RUN/target.tmp" "$RUN/target"
wait "$CHILD"`;

  const runnerScript = `#!/bin/sh
DIR=${dir}
RUN="$DIR/run"
exec 2>> "$DIR/stderr.log"
echo $$ > "$RUN/pid"
printf 'running\\n' > "$DIR/status"
if cd ${escapePosixShellArg(workingDirectory)}; then
  ${launch}
  CODE=$?
else
  CODE=1
fi
# Keep the cancellation target until the whole process group has gone away.
if [ -f "$RUN/target" ]; then
  TARGET=$(cat "$RUN/target")
  while kill -0 "$TARGET" 2>/dev/null; do sleep 1; done
fi
if [ -n "$(tail -c 1 "$DIR/events.ndjson")" ]; then printf '\\n' >> "$DIR/events.ndjson"; fi
if [ -f "$RUN/cancel" ] || [ "$CODE" -eq 130 ] || [ "$CODE" -eq 143 ]; then
  EVENT='{"type":"turn.cancelled","turnId":"${turnId}"}'
  STATUS=idle
elif [ "$CODE" -eq 0 ]; then
  EVENT='{"type":"turn.completed","turnId":"${turnId}"}'
  STATUS=idle
else
  EVENT=$(printf '{"type":"error","message":"Remote agent exited with code %s","exitCode":%s,"recoverable":true}' "$CODE" "$CODE")
  STATUS=failed
fi
printf '{"timestamp":"%s","event":%s}\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$EVENT" >> "$DIR/events.ndjson"
printf '%s\\n' "$STATUS" > "$DIR/status"
rm -rf -- "$RUN"`;

  const command = [
    'set -e',
    'umask 077',
    `DIR=${dir}`,
    'test -f "$DIR/meta.json"',
    'mkdir "$DIR/run"',
    'trap \'rmdir "$DIR/run" 2>/dev/null || true\' EXIT',
    // A stale client must never launch with a more permissive cached mode.
    `grep -Fq ${escapePosixShellArg(`"permissionMode":${JSON.stringify(options.permissionMode)}`)} "$DIR/meta.json"`,
    'cat > "$DIR/prompt.txt"',
    ...(isAcp ? [`printf '%s\\n' ${escapePosixShellArg(ACP_COORDINATOR)} > "$DIR/acp.py"`] : []),
    `printf '%s\\n' ${escapePosixShellArg(runnerScript)} > "$DIR/run_turn.sh"`,
    `printf '%s\\n' ${escapePosixShellArg(turnStartedLine)} >> "$DIR/events.ndjson"`,
    'trap \'echo failed > "$DIR/status"; rmdir "$DIR/run" 2>/dev/null || true\' EXIT',
    'printf "starting\\n" > "$DIR/status"',
    'if command -v tmux >/dev/null 2>&1; then',
    `  tmux new-session -d -s ${escapePosixShellArg(tmuxName)} sh "$DIR/run_turn.sh"`,
    '  printf "tmux\\n" > "$DIR/supervisor"',
    'else',
    '  command -v nohup >/dev/null',
    '  nohup sh "$DIR/run_turn.sh" </dev/null >/dev/null 2>&1 &',
    '  printf "nohup\\n" > "$DIR/supervisor"',
    'fi',
    'trap - EXIT',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}`,
    'printf "DISPATCHED|1\\n"',
    `printf '%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`,
  ].join('\n');

  return { command, stdin: options.prompt };
}

/** Publish one decision and wait for the coordinator to flush it to the ACP process. */
export function buildBridgeSendControlCommand(input: {
  sessionId: string;
  interactionId: string;
  decision: 'approve' | 'deny';
}): { command: string; stdin: string } {
  const dir = sessionDirExpr(validateSafeSessionId(input.sessionId));
  if (!/^[a-f0-9]{32}$/.test(input.interactionId)) throw new Error('Invalid ACP request token');
  return {
    command: `set -e
umask 077
DIR=${dir}
TOKEN=${input.interactionId}
RUN="$DIR/run"
test "$(cat "$RUN/pending")" = "$TOKEN"
TMP="$DIR/response.$$"
trap 'rm -f "$TMP"' EXIT
cat > "$TMP"
ln "$TMP" "$RUN/$TOKEN"
for n in 1 2 3 4 5; do
  sleep 1
  if [ -f "$DIR/ack-$TOKEN" ]; then
    rm -f "$DIR/ack-$TOKEN"
    printf 'CONTROL_ACCEPTED|%s\\n' "$TOKEN"
    exit 0
  fi
done
rm -f "$RUN/$TOKEN"
exit 1`,
    stdin: JSON.stringify({ decision: input.decision }),
  };
}

/** Keep all metadata, including the engine session id and original argv, on the remote host. */
export function buildBridgeUpdateSettingsCommand(input: {
  sessionId: string;
  permissionMode: SshCodingAgentPermissionMode;
  patch:
    | { permissionMode: SshCodingAgentPermissionMode }
    | { reasoningEffort: SshCodingAgentReasoningEffort };
}): string {
  const dir = sessionDirExpr(validateSafeSessionId(input.sessionId));
  const field = 'permissionMode' in input.patch ? 'permissionMode' : 'reasoningEffort';
  const value =
    'permissionMode' in input.patch ? input.patch.permissionMode : input.patch.reasoningEffort;
  // meta.json is a single compact JSON object written by this bridge. Only these enum
  // fields and updatedAt change. An escaped string inside a title cannot match a field.
  const update = `s/,"${field}":"[a-z-]*"//;s/,"updatedAt":"[^"]*"/,"${field}":"${value}","updatedAt":"${new Date().toISOString()}"/`;
  return `set -e
umask 077
DIR=${dir}
mkdir "$DIR/run"
TMP="$DIR/meta.$$"
trap 'rm -f "$TMP"; rmdir "$DIR/run"' EXIT
grep -Fq ${escapePosixShellArg(`"permissionMode":${JSON.stringify(input.permissionMode)}`)} "$DIR/meta.json"
sed ${escapePosixShellArg(update)} "$DIR/meta.json" > "$TMP"
grep -Fq ${escapePosixShellArg(`"${field}":"${value}"`)} "$TMP"
mv "$TMP" "$DIR/meta.json"`;
}

export function buildBridgePollCommand(options: {
  sessionId: string;
  offset: number;
  maxBytes?: number;
}): string {
  const dir = sessionDirExpr(validateSafeSessionId(options.sessionId));
  const offset = validateBridgeCursor(options.offset);
  const bytes = Math.max(
    1,
    Math.min(POLL_BYTES, validateBridgeCursor(options.maxBytes ?? POLL_BYTES)),
  );
  // Base64 keeps the SSH text transport from decoding a partial UTF-8 codepoint.
  return `set -e
DIR=${dir}
LOG="$DIR/events.ndjson"
printf '%s\\n' ${escapePosixShellArg(BRIDGE_BEGIN_MARKER)}
STATUS=$(cat "$DIR/status")
PID=$(cat "$DIR/run/pid" 2>/dev/null || true)
ALIVE=0
if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then ALIVE=1; fi
printf 'SUPERVISOR|%s\\n' "$(cat "$DIR/supervisor")"
if [ "$STATUS" = running ] && [ "$ALIVE" = 0 ]; then STATUS=$(cat "$DIR/status"); fi
printf 'STATUS|%s\\n' "$STATUS"
printf 'PID|%s\\nALIVE|%s\\n' "$PID" "$ALIVE"
TOTAL=$(wc -c < "$LOG")
COUNT=$((TOTAL - ${offset}))
if [ "$COUNT" -gt ${bytes} ]; then COUNT=${bytes}; fi
printf 'BYTES|%s\\nDATA|' "$TOTAL"
if [ "$COUNT" -gt 0 ]; then tail -c +${offset + 1} "$LOG" | head -c "$COUNT" | base64 | tr -d '\\r\\n'; fi
printf '\\n%s\\n' ${escapePosixShellArg(BRIDGE_END_MARKER)}`;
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

/** Only newline-terminated bytes count toward the durable replay cursor. */
export function parseBridgePollOutput(
  stdout: string,
  options: {
    sessionId: string;
    engineId: SshCodingAgentEngineId;
    afterSeq: number;
    offset: number;
    remainder?: Uint8Array;
    maxBytes?: number;
  },
): BridgePollResult {
  const section = extractSentinelSection(stdout, BRIDGE_BEGIN_MARKER, BRIDGE_END_MARKER);
  const fields = new Map(
    section
      .trim()
      .split('\n')
      .map((line) => {
        const sep = line.indexOf('|');
        return [line.slice(0, sep), line.slice(sep + 1).trim()] as const;
      }),
  );
  const status = fields.get('STATUS');
  const data = fields.get('DATA');
  const total = Number(fields.get('BYTES'));
  if (
    !stdout.includes(BRIDGE_BEGIN_MARKER) ||
    !stdout.includes(BRIDGE_END_MARKER) ||
    !status ||
    data === undefined ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(data) ||
    !Number.isSafeInteger(total) ||
    total < options.offset
  ) {
    throw new Error('Incomplete SSH event page');
  }
  const page = toByteArray(data);
  if (page.length !== Math.min(total - options.offset, options.maxBytes ?? POLL_BYTES)) {
    throw new Error('Unexpected SSH event page length');
  }
  const previous = options.remainder ?? new Uint8Array();
  const bytes = new Uint8Array(previous.length + page.length);
  bytes.set(previous);
  bytes.set(page, previous.length);
  const end = bytes.lastIndexOf(10) + 1;
  const envelopes: NormalizedEnvelope[] = [];
  let lastSeq = options.afterSeq;
  if (end) {
    const lines = new TextDecoder('utf-8', { fatal: true })
      .decode(bytes.subarray(0, end - 1))
      .split('\n');
    for (const line of lines) {
      lastSeq++;
      const envelope = normalizeEngineLine(options.engineId, line, lastSeq);
      if (envelope) envelopes.push({ ...envelope, seq: lastSeq });
    }
  }
  const pid = Number(fields.get('PID'));
  const alive = fields.get('ALIVE') === '1';
  return {
    sessionId: options.sessionId,
    supervisor: parseSupervisor(fields.get('SUPERVISOR') ?? ''),
    pid: Number.isSafeInteger(pid) && pid > 0 ? pid : null,
    alive,
    state: status === 'running' && !alive ? 'failed' : parseSessionState(status),
    lastSeq,
    envelopes,
    bytesRead: page.length,
    remainder: bytes.slice(end),
    totalBytes: total,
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
  const section = extractSentinelSection(stdout, BRIDGE_BEGIN_MARKER, BRIDGE_END_MARKER);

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
      const permissionMode: SshCodingAgentPermissionMode | undefined =
        rawMode === 'ask' ||
        rawMode === 'auto-edit' ||
        rawMode === 'plan' ||
        rawMode === 'read-only'
          ? rawMode
          : undefined;
      if (!permissionMode) continue;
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

/** The runner owns reaping and final event publication. Never signal the wrapper itself. */
export function buildBridgeStopCommand(options: { sessionId: string; force?: boolean }): string {
  const dir = sessionDirExpr(validateSafeSessionId(options.sessionId));
  return `set -e
DIR=${dir}
RUN="$DIR/run"
if [ -d "$RUN" ]; then
  for n in 1 2 3 4 5; do
    if [ ! -d "$RUN" ] || [ -s "$RUN/target" ]; then break; fi
    sleep 1
  done
  if [ -d "$RUN" ]; then
    PID=$(cat "$RUN/pid")
    case "$PID" in ''|0*|1|*[!0-9]*) exit 1 ;; esac
    kill -0 "$PID" 2>/dev/null || exit 1
    TARGET=$(cat "$RUN/target")
    ID=\${TARGET#-}
    case "$ID" in ''|0*|1|*[!0-9]*) exit 1 ;; esac
    touch "$RUN/cancel"
    if kill -0 "$TARGET" 2>/dev/null; then
      kill -TERM "$TARGET" 2>/dev/null || ! kill -0 "$TARGET" 2>/dev/null
      for n in 1 2 3; do
        if ! kill -0 "$TARGET" 2>/dev/null; then break; fi
        sleep 1
      done
      if kill -0 "$TARGET" 2>/dev/null; then
        kill -KILL "$TARGET" 2>/dev/null || ! kill -0 "$TARGET" 2>/dev/null
      fi
    fi
    for n in 1 2 3 4 5; do
      if [ ! -d "$RUN" ] && ! kill -0 "$TARGET" 2>/dev/null; then break; fi
      sleep 1
    done
    if kill -0 "$TARGET" 2>/dev/null || [ -d "$RUN" ]; then exit 1; fi
  fi
elif [ -d "$DIR" ]; then
  case "$(cat "$DIR/status")" in idle|completed|stopped|failed) ;; *) exit 1 ;; esac
fi
if [ -d "$DIR" ]; then printf '%s\\n' ${options.force ? 'stopped' : 'idle'} > "$DIR/status"; fi
printf 'STOPPED|1\\n'`;
}

export function buildBridgeDeleteSessionCommand(options: { sessionId: string }): string {
  return `${buildBridgeStopCommand({ ...options, force: true })}
rm -rf -- "$DIR"
printf 'DELETED|1\\n'`;
}
