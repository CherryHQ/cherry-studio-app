import {
  SSH_CODING_AGENT_ENGINE_IDS,
  type SshCodingAgentAuthStatus,
  type SshCodingAgentEngineId,
  type SshCodingAgentGitRepoInfo,
  type SshCodingAgentHostProbeReport,
} from '@/shared/contracts/sshCodingAgent';

import { ENGINE_CATALOG, isCodingAgentEngineId } from './engineCatalog';
import { escapePosixShellArg, validatePosixWorkingDirectory } from './shellEscape';

export const HOST_PROBE_BEGIN_MARKER = '__CHERRY_CODING_AGENT_PROBE_BEGIN__';
export const HOST_PROBE_END_MARKER = '__CHERRY_CODING_AGENT_PROBE_END__';

const SAFE_BINARY_NAME_PATTERN = /^[A-Za-z0-9._/-]{1,256}$/;

export type HostProbeCommandOptions = {
  workingDirectory?: string;
  customAcpBinary?: string;
};

/**
 * Generates a read-only POSIX `sh` script that probes installed coding-agent CLIs,
 * versions, non-secret auth readiness booleans, supervisor tools (`tmux`/`nohup`),
 * and Git repository status inside the requested working directory.
 *
 * Security invariant: never reads, prints, or logs any credential values or secret files.
 */
export function buildHostProbeCommand(options: HostProbeCommandOptions = {}): string {
  const workingDirectory = validatePosixWorkingDirectory(options.workingDirectory ?? '.');
  const lines: string[] = [
    'set +e',
    `printf '%s\\n' ${escapePosixShellArg(HOST_PROBE_BEGIN_MARKER)}`,
    'printf "META|os|%s\\n" "$(uname -s 2>/dev/null || true)"',
    'printf "META|hostname|%s\\n" "$(hostname 2>/dev/null || true)"',
    'printf "META|shell|%s\\n" "${SHELL:-}"',
    'if command -v tmux >/dev/null 2>&1; then printf "META|tmux|1\\n"; else printf "META|tmux|0\\n"; fi',
    'if command -v nohup >/dev/null 2>&1; then printf "META|nohup|1\\n"; else printf "META|nohup|0\\n"; fi',
    `if cd -- ${escapePosixShellArg(workingDirectory)} 2>/dev/null; then`,
    '  printf "META|cwd|%s\\n" "$(pwd -P 2>/dev/null || pwd)"',
    '  if command -v git >/dev/null 2>&1 && git rev-parse --is-inside-work-tree >/dev/null 2>&1; then',
    '    printf "GIT|repo|1\\n"',
    '    printf "GIT|root|%s\\n" "$(git rev-parse --show-toplevel 2>/dev/null || true)"',
    '    printf "GIT|branch|%s\\n" "$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"',
    '    if [ -n "$(git status --porcelain 2>/dev/null | head -n 1)" ]; then printf "GIT|dirty|1\\n"; else printf "GIT|dirty|0\\n"; fi',
    '  else',
    '    printf "GIT|repo|0\\n"',
    '  fi',
    'else',
    `  printf "META|cwd|%s\\n" ${escapePosixShellArg(workingDirectory)}`,
    '  printf "GIT|repo|0\\n"',
    'fi',
  ];

  for (const engineId of SSH_CODING_AGENT_ENGINE_IDS) {
    if (engineId === 'acp') {
      const customBin = options.customAcpBinary?.trim();
      if (customBin && SAFE_BINARY_NAME_PATTERN.test(customBin) && !customBin.includes('..')) {
        lines.push(
          `BIN=$(command -v -- ${escapePosixShellArg(customBin)} 2>/dev/null || true)`,
          'if [ -n "$BIN" ]; then',
          '  printf "ENGINE|acp|installed|1\\n"',
          '  printf "ENGINE|acp|path|%s\\n" "$BIN"',
          '  VER=$("$BIN" --version 2>/dev/null | head -n 1 | tr "\\r\\n" "  ")',
          '  printf "ENGINE|acp|version|%s\\n" "$VER"',
          '  printf "ENGINE|acp|auth|unknown\\n"',
          'else',
          '  printf "ENGINE|acp|installed|0\\n"',
          'fi',
        );
      } else {
        lines.push('printf "ENGINE|acp|installed|0\\n"');
      }
      continue;
    }

    const descriptor = ENGINE_CATALOG[engineId];
    lines.push('BIN=""');
    for (const candidate of descriptor.binaryCandidates) {
      lines.push(
        `if [ -z "$BIN" ]; then BIN=$(command -v -- ${escapePosixShellArg(candidate)} 2>/dev/null || true); fi`,
      );
    }
    const versionFlags = descriptor.versionArgs.map(escapePosixShellArg).join(' ');
    const authChecks: string[] = [];
    for (const envVar of descriptor.authEnvVars) {
      if (/^[A-Z_][A-Z0-9_]*$/.test(envVar)) {
        authChecks.push(`[ -n "\${${envVar}:-}" ]`);
      }
    }
    for (const configPath of descriptor.authConfigPaths) {
      const expandedHome = configPath.startsWith('$HOME/')
        ? `"$HOME"/${escapePosixShellArg(configPath.slice('$HOME/'.length))}`
        : escapePosixShellArg(configPath);
      authChecks.push(`[ -s ${expandedHome} ]`);
    }
    const authCondition = authChecks.length > 0 ? authChecks.join(' || ') : 'false';

    lines.push(
      'if [ -n "$BIN" ]; then',
      `  printf "ENGINE|${engineId}|installed|1\\n"`,
      `  printf "ENGINE|${engineId}|path|%s\\n" "$BIN"`,
      `  VER=$("$BIN" ${versionFlags} 2>/dev/null | head -n 1 | tr "\\r\\n" "  ")`,
      `  printf "ENGINE|${engineId}|version|%s\\n" "$VER"`,
      `  if ${authCondition}; then printf "ENGINE|${engineId}|auth|authenticated\\n"; else printf "ENGINE|${engineId}|auth|needs-login\\n"; fi`,
      'else',
      `  printf "ENGINE|${engineId}|installed|0\\n"`,
      `  printf "ENGINE|${engineId}|auth|unknown\\n"`,
      'fi',
    );
  }

  lines.push(`printf '%s\\n' ${escapePosixShellArg(HOST_PROBE_END_MARKER)}`);
  return lines.join('\n');
}

export type ParseHostProbeOptions = {
  fallbackWorkingDirectory?: string;
  probedAt?: string;
};

type MutableProbedEngine = {
  engineId: SshCodingAgentEngineId;
  installed: boolean;
  binaryPath: string | null;
  version: string | null;
  authStatus: SshCodingAgentAuthStatus;
  authDetail: string | null;
};

function sanitizeVersion(raw: string): string | null {
  const cleaned = raw.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, 120);
}

function parseAuthStatus(raw: string): SshCodingAgentAuthStatus {
  if (raw === 'authenticated' || raw === 'needs-login' || raw === 'unknown') {
    return raw;
  }
  return 'unknown';
}

/**
 * Extracts and parses the sentinel-framed probe report from SSH stdout, ignoring
 * any login banners, shell profile output, or trailing noise outside markers.
 */
export function parseHostProbeOutput(
  stdout: string,
  options: ParseHostProbeOptions = {},
): SshCodingAgentHostProbeReport {
  const normalized = stdout.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const beginIndex = normalized.indexOf(HOST_PROBE_BEGIN_MARKER);
  const endIndex =
    beginIndex >= 0
      ? normalized.indexOf(HOST_PROBE_END_MARKER, beginIndex + HOST_PROBE_BEGIN_MARKER.length)
      : -1;

  const section =
    beginIndex >= 0
      ? normalized.slice(
          beginIndex + HOST_PROBE_BEGIN_MARKER.length,
          endIndex >= 0 ? endIndex : undefined,
        )
      : normalized;

  let workingDirectory = options.fallbackWorkingDirectory?.trim() || '.';
  let hostname: string | null = null;
  let os: string | null = null;
  let shell: string | null = null;
  let tmuxAvailable = false;
  let nohupAvailable = false;
  const git: SshCodingAgentGitRepoInfo = {
    isGitRepo: false,
    rootPath: null,
    branch: null,
    dirty: null,
  };

  const engineMap = new Map<SshCodingAgentEngineId, MutableProbedEngine>();
  for (const engineId of SSH_CODING_AGENT_ENGINE_IDS) {
    engineMap.set(engineId, {
      engineId,
      installed: false,
      binaryPath: null,
      version: null,
      authStatus: 'unknown',
      authDetail: null,
    });
  }

  for (const rawLine of section.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const firstSep = line.indexOf('|');
    if (firstSep <= 0) continue;
    const kind = line.slice(0, firstSep);
    const rest = line.slice(firstSep + 1);

    if (kind === 'META') {
      const sep = rest.indexOf('|');
      if (sep <= 0) continue;
      const key = rest.slice(0, sep);
      const value = rest.slice(sep + 1).trim();
      switch (key) {
        case 'cwd':
          if (value) workingDirectory = value;
          break;
        case 'hostname':
          hostname = value || null;
          break;
        case 'os':
          os = value || null;
          break;
        case 'shell':
          shell = value || null;
          break;
        case 'tmux':
          tmuxAvailable = value === '1';
          break;
        case 'nohup':
          nohupAvailable = value === '1';
          break;
        default:
          break;
      }
      continue;
    }

    if (kind === 'GIT') {
      const sep = rest.indexOf('|');
      if (sep <= 0) continue;
      const key = rest.slice(0, sep);
      const value = rest.slice(sep + 1).trim();
      switch (key) {
        case 'repo':
          git.isGitRepo = value === '1';
          break;
        case 'root':
          git.rootPath = value || null;
          break;
        case 'branch':
          git.branch = value || null;
          break;
        case 'dirty':
          git.dirty = value === '1' ? true : value === '0' ? false : null;
          break;
        default:
          break;
      }
      continue;
    }

    if (kind === 'ENGINE') {
      const secondSep = rest.indexOf('|');
      if (secondSep <= 0) continue;
      const rawEngineId = rest.slice(0, secondSep);
      if (!isCodingAgentEngineId(rawEngineId)) continue;
      const tail = rest.slice(secondSep + 1);
      const thirdSep = tail.indexOf('|');
      if (thirdSep <= 0) continue;
      const field = tail.slice(0, thirdSep);
      const value = tail.slice(thirdSep + 1).trim();
      const entry = engineMap.get(rawEngineId)!;
      switch (field) {
        case 'installed':
          entry.installed = value === '1';
          break;
        case 'path':
          entry.binaryPath = value || null;
          break;
        case 'version':
          entry.version = sanitizeVersion(value);
          break;
        case 'auth':
          entry.authStatus = parseAuthStatus(value);
          break;
        case 'authDetail':
          entry.authDetail = value || null;
          break;
        default:
          break;
      }
    }
  }

  return {
    probedAt: options.probedAt ?? new Date().toISOString(),
    workingDirectory,
    hostname,
    os,
    shell,
    tmuxAvailable,
    nohupAvailable,
    git: git.isGitRepo ? git : { isGitRepo: false, rootPath: null, branch: null, dirty: null },
    engines: SSH_CODING_AGENT_ENGINE_IDS.map((id) => engineMap.get(id)!),
  };
}
