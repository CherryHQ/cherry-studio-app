import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseArgs } from 'node:util';

import { parseSync, Visitor } from 'oxc-parser';
import { parseAllDocuments } from 'yaml';

import {
  MORE_MODULE_IDS,
  WIDE_RAIL_DESTINATIONS,
} from '../src/frontend/appShell/navigationShell/dockTabs';
import { ThemeMode } from '../src/shared/data/preference/preferenceTypes';

export type MobilePlatform = 'ios' | 'android';
export type TargetKind = 'simulator' | 'physical';
export type ExecutionEngine = 'maestro' | 'agent-device';
export type VerificationStatus = 'pass' | 'fail' | 'inconclusive';

export interface FlowSafetyResult {
  safe: boolean;
  checkedFiles: string[];
  violations: { file: string; command: string }[];
}

export interface ResolvedMetroTarget {
  devClientUrl: string;
  rawUrl: string;
  appId: string;
  metroPort: number;
  projectRoot: string | null;
  resolveMs: number;
  prewarmMs?: number;
}

export interface AdbReversePlan {
  action: 'create' | 'reuse' | 'remove';
  deviceId: string;
  port: number;
  command: string;
  args: string[];
}

interface VerificationAttempt {
  engine?: ExecutionEngine;
  flow: string;
  log: string;
  status: VerificationStatus;
  durationMs: number | null;
  blocker: string | null;
}

export interface EvidenceReceipt {
  runId: string;
  scenario: string;
  status: VerificationStatus;
  baseline: 'first-run' | 'configured';
  platform: MobilePlatform | 'unknown';
  targetKind?: TargetKind;
  workspace: string;
  device: string | null;
  appId: string | null;
  artifactIdentity: string | null;
  metroPort: number | null;
  createdAt: string;
  expected: string[];
  observed: string[];
  blockers: string[];
  artifacts: string[];
  durationsMs: Record<string, number>;
  attempts?: VerificationAttempt[];
}

export interface FeatureMapIssue {
  file: string;
  kind:
    | 'missing-section'
    | 'missing-testid'
    | 'unsupported-action'
    | 'missing-flow'
    | 'missing-maestro-testid'
    | 'unindexed-page';
  detail: string;
}

export interface FeatureMapCheckResult {
  checkedPages: number;
  checkedTestIds: number;
  checkedFlows: number;
  checkedMaestroIds: number;
  issues: FeatureMapIssue[];
}

export interface CleanupStep {
  label: string;
  command: string;
  args: string[];
}

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
  nextStep?: string;
}

export const MIN_AGENT_DEVICE_VERSION = '0.21.27';
export const DEFAULT_RUN_TIMEOUT_MS = 180_000;
export const DEV_APP_IDS: Record<MobilePlatform, string> = {
  ios: 'com.cherryai.cherrystudio-app.dev',
  android: 'com.cherryai.cherrystudio_app.dev',
};

const RESIDENT_DEVICE_NAMES = new Set(['Cherry Test', 'Cherry_Test']);
const DESTRUCTIVE_MAESTRO_COMMANDS = new Set(['clearState', 'clearKeychain', 'uninstallApp']);
const DESTRUCTIVE_AGENT_DEVICE_COMMANDS = new Set([
  'reinstall',
  'uninstall',
  'shutdown',
  'settings',
]);
const EXPO_DISABLE_DEV_UI_PARAMS: readonly [string, string][] = [
  ['__expo_disable_onboarding', '1'],
  ['__expo_disable_fab', '1'],
  ['__expo_disable_auto_launch', '1'],
];
const REQUIRED_FEATURE_SECTIONS = [
  '## User Entry',
  '## Verification Driver',
  '## Observable Acceptance',
  '## Known Pitfalls',
] as const;

const ROOT = path.resolve(__dirname, '..');

export function parseSemver(raw: string): [number, number, number] | null {
  const match = raw.match(/(\d+)\.(\d+)\.(\d+)/u);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isVersionAtLeast(actual: string, minimum: string): boolean {
  const a = parseSemver(actual);
  const b = parseSemver(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return true;
    if (a[i] < b[i]) return false;
  }
  return true;
}

/** Strips credential-like tokens before writing receipts or PR evidence snippets. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/gu, '[REDACTED_API_KEY]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/giu, '$1[REDACTED_TOKEN]')
    .replace(
      /((?:api[_-]?key|token|secret|password)\s*[=:]\s*['"]?)([^'"\s&]{6,})/giu,
      '$1[REDACTED]',
    );
}

export function getWorkspaceSessionName(workspace: string, platform: MobilePlatform): string {
  return platform === 'android' ? `${workspace}-android` : workspace;
}

export function getTempDeviceName(workspace: string, platform: MobilePlatform): string {
  return platform === 'ios' ? `Cherry Temp (${workspace})` : `Cherry_Temp_${workspace}`;
}

export function assertSafeDeviceTarget(deviceName: string): void {
  const trimmed = deviceName.trim();
  if (!trimmed) {
    throw new Error('Device target must be non-empty.');
  }
  if (RESIDENT_DEVICE_NAMES.has(trimmed)) {
    throw new Error(
      `Refusing destructive action against resident test device "${trimmed}". Only workspace temporary devices may be deleted.`,
    );
  }
}

export function buildMaestroCommand(options: {
  flowPath: string;
  platform: MobilePlatform;
  deviceId: string;
  devClientUrl: string;
}): { command: string; args: string[]; appId: string } {
  const deviceId = options.deviceId.trim();
  const devClientUrl = options.devClientUrl.trim();
  if (!deviceId) {
    throw new Error('Explicit --device <UDID|serial> is required; never guess the first device.');
  }
  if (!devClientUrl) {
    throw new Error(
      'Explicit --dev-client-url <url> from this workspace Metro process is required.',
    );
  }
  const appId = DEV_APP_IDS[options.platform];
  return {
    command: 'maestro',
    args: [
      '--device',
      deviceId,
      'test',
      '-e',
      `APP_ID=${appId}`,
      '-e',
      `DEV_CLIENT_URL=${devClientUrl}`,
      options.flowPath,
    ],
    appId,
  };
}

export function inspectMaestroFlowSafety(targetPath: string): FlowSafetyResult {
  const resolved = path.resolve(targetPath);
  const checkedFiles: string[] = [];
  const violations: { file: string; command: string }[] = [];
  const visited = new Set<string>();

  const scanSteps = (steps: unknown, currentFile: string) => {
    if (!Array.isArray(steps)) return;
    for (const step of steps) {
      if (typeof step === 'string') {
        const cmd = step.trim();
        if (DESTRUCTIVE_MAESTRO_COMMANDS.has(cmd)) {
          violations.push({ file: currentFile, command: cmd });
        }
        continue;
      }
      if (!step || typeof step !== 'object' || Array.isArray(step)) continue;
      for (const [key, value] of Object.entries(step as Record<string, unknown>)) {
        if (DESTRUCTIVE_MAESTRO_COMMANDS.has(key)) {
          violations.push({ file: currentFile, command: key });
          continue;
        }
        if (key === 'launchApp' && value && typeof value === 'object') {
          const opts = value as Record<string, unknown>;
          if (opts.clearState === true) {
            violations.push({ file: currentFile, command: 'launchApp.clearState' });
          }
          if (opts.clearKeychain === true) {
            violations.push({ file: currentFile, command: 'launchApp.clearKeychain' });
          }
          continue;
        }
        if (key === 'runFlow') {
          if (typeof value === 'string' && value.trim()) {
            scanFile(path.resolve(path.dirname(currentFile), value.trim()));
          } else if (value && typeof value === 'object') {
            const flowObj = value as Record<string, unknown>;
            if (typeof flowObj.file === 'string' && flowObj.file.trim()) {
              scanFile(path.resolve(path.dirname(currentFile), flowObj.file.trim()));
            }
            if (Array.isArray(flowObj.commands)) {
              scanSteps(flowObj.commands, currentFile);
            }
          }
          continue;
        }
        if (
          value &&
          typeof value === 'object' &&
          Array.isArray((value as { commands?: unknown }).commands)
        ) {
          scanSteps((value as { commands: unknown[] }).commands, currentFile);
        }
      }
    }
  };

  const scanFile = (filePath: string) => {
    const abs = path.resolve(filePath);
    if (visited.has(abs)) return;
    visited.add(abs);
    if (!fs.existsSync(abs)) {
      violations.push({ file: abs, command: 'missing-subflow' });
      return;
    }
    checkedFiles.push(abs);
    const content = fs.readFileSync(abs, 'utf8');
    if (!content.trim()) return;
    try {
      const docs = parseAllDocuments(content);
      for (const doc of docs) {
        if (doc.errors.length > 0) {
          violations.push({ file: abs, command: 'invalid-yaml' });
          return;
        }
        scanSteps(doc.toJS(), abs);
      }
    } catch {
      violations.push({ file: abs, command: 'invalid-yaml' });
    }
  };

  if (fs.statSync(resolved).isDirectory()) {
    const configPath = path.join(resolved, 'config.yaml');
    if (fs.existsSync(configPath)) {
      try {
        const docs = parseAllDocuments(fs.readFileSync(configPath, 'utf8'));
        const cfg = docs[0]?.toJS() as { flows?: unknown } | undefined;
        if (!cfg || !Array.isArray(cfg.flows)) {
          violations.push({ file: configPath, command: 'invalid-config' });
        } else {
          for (const entry of cfg.flows) {
            if (typeof entry !== 'string' || !entry.trim()) continue;
            if (/[*?[\]{}]/u.test(entry)) {
              violations.push({ file: configPath, command: `unexpanded-glob:${entry}` });
              continue;
            }
            scanFile(path.resolve(resolved, entry));
          }
        }
      } catch {
        violations.push({ file: configPath, command: 'invalid-config' });
      }
    } else {
      for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
        if (entry.isFile() && /\.ya?ml$/u.test(entry.name) && !entry.name.startsWith('_')) {
          scanFile(path.join(resolved, entry.name));
        }
      }
    }
  } else {
    scanFile(resolved);
  }

  return { safe: violations.length === 0, checkedFiles, violations };
}

export function inspectAgentDeviceBatchSafety(stepsFilePath: string): FlowSafetyResult {
  const abs = path.resolve(stepsFilePath);
  const violations: { file: string; command: string }[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(abs, 'utf8')) as unknown;
  } catch {
    return {
      safe: false,
      checkedFiles: [abs],
      violations: [{ file: abs, command: 'invalid-json' }],
    };
  }
  if (!Array.isArray(raw)) {
    return {
      safe: false,
      checkedFiles: [abs],
      violations: [{ file: abs, command: 'invalid-batch' }],
    };
  }
  for (const step of raw) {
    if (
      !step ||
      typeof step !== 'object' ||
      typeof (step as { command?: unknown }).command !== 'string'
    ) {
      violations.push({ file: abs, command: 'invalid-step' });
      continue;
    }
    const cmd = (step as { command: string }).command.trim().toLowerCase();
    const input = (step as { input?: unknown }).input;
    if (DESTRUCTIVE_AGENT_DEVICE_COMMANDS.has(cmd)) {
      violations.push({ file: abs, command: cmd });
    } else if (
      cmd === 'close' &&
      input &&
      typeof input === 'object' &&
      (input as { shutdown?: unknown }).shutdown === true
    ) {
      violations.push({ file: abs, command: 'close.shutdown' });
    }
  }
  return { safe: violations.length === 0, checkedFiles: [abs], violations };
}

function summarizeAgentDeviceLog(stdout: string, stderr: string): string {
  const trimmed = stdout.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        success?: boolean;
        data?: {
          results?: { step?: number; command?: string; ok?: boolean; durationMs?: number }[];
        };
        error?: {
          code?: string;
          message?: string;
          details?: { step?: number; command?: string; reason?: string };
        };
      };
      const summary = {
        success: parsed.success === true,
        ...(Array.isArray(parsed.data?.results)
          ? {
              steps: parsed.data.results.map((r) => ({
                step: r.step,
                command: r.command,
                ok: r.ok,
                durationMs: r.durationMs,
              })),
            }
          : {}),
        ...(parsed.error
          ? {
              error: {
                code: parsed.error.code,
                message: parsed.error.message ? redactSecrets(parsed.error.message) : undefined,
                step: parsed.error.details?.step,
                command: parsed.error.details?.command,
                reason: parsed.error.details?.reason,
              },
            }
          : {}),
      };
      return `${JSON.stringify(summary, null, 2)}\n${stderr ? `--- STDERR ---\n${redactSecrets(stderr)}\n` : ''}`;
    } catch {
      // Fall through to redacted text if output is non-JSON.
    }
  }
  return `${redactSecrets(stdout)}\n${stderr ? `--- STDERR ---\n${redactSecrets(stderr)}\n` : ''}`;
}

function materializeBatchFile(resolvedFlow: string): {
  filePath: string;
  cleanup: () => void;
  runToken?: string;
} {
  const raw = fs.readFileSync(resolvedFlow, 'utf8');
  if (!raw.includes('{{RUN_TOKEN}}')) {
    return { filePath: resolvedFlow, cleanup: () => {} };
  }
  const runToken = `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 5)}`;
  const tmpFile = path.join(os.tmpdir(), `cherry-batch-${process.pid}-${runToken}.json`);
  fs.writeFileSync(tmpFile, raw.replaceAll('{{RUN_TOKEN}}', runToken), 'utf8');
  return {
    filePath: tmpFile,
    runToken,
    cleanup: () => fs.rmSync(tmpFile, { force: true }),
  };
}

export function parseAdbReverseMappings(output: string): Map<number, string> {
  const mappings = new Map<number, string>();
  for (const line of output.split(/\r?\n/u)) {
    const match = line.match(/\btcp:(\d+)\s+(\S+)/u);
    if (match) {
      mappings.set(Number(match[1]), match[2]);
    }
  }
  return mappings;
}

export function planAdbReverse(options: {
  deviceId: string;
  port: number;
  remove?: boolean;
  existingOutput?: string;
}): AdbReversePlan {
  const deviceId = options.deviceId.trim();
  if (!deviceId) {
    throw new Error('Explicit --device <serial> is required for adb-reverse.');
  }
  if (!Number.isInteger(options.port) || options.port <= 0 || options.port > 65535) {
    throw new Error(`Invalid --port value "${options.port}".`);
  }
  const spec = `tcp:${options.port}`;
  if (options.remove) {
    return {
      action: 'remove',
      deviceId,
      port: options.port,
      command: 'adb',
      args: ['-s', deviceId, 'reverse', '--remove', spec],
    };
  }
  const existing = parseAdbReverseMappings(options.existingOutput ?? '');
  const mappedTarget = existing.get(options.port);
  if (mappedTarget !== undefined) {
    if (mappedTarget === spec) {
      return {
        action: 'reuse',
        deviceId,
        port: options.port,
        command: 'adb',
        args: ['-s', deviceId, 'reverse', spec, spec],
      };
    }
    throw new Error(
      `Refusing to overwrite existing adb reverse on "${deviceId}": ${spec} is already mapped to "${mappedTarget}".`,
    );
  }
  return {
    action: 'create',
    deviceId,
    port: options.port,
    command: 'adb',
    args: ['-s', deviceId, 'reverse', '--no-rebind', spec, spec],
  };
}

export function resolveMetroDevClientUrl(options: {
  metroPort: number;
  platform: MobilePlatform;
  rootDir?: string;
  hostOverride?: string;
  disableExpoUi?: boolean;
  prewarm?: boolean;
}): ResolvedMetroTarget {
  const { metroPort, platform } = options;
  if (!Number.isInteger(metroPort) || metroPort <= 0 || metroPort > 65535) {
    throw new Error(`Invalid --metro-port "${metroPort}".`);
  }
  const expectedRoot = path.resolve(options.rootDir ?? ROOT);
  const resolveStart = Date.now();

  const statusRes = spawnSync(
    'curl',
    ['-fsS', '-D', '-', '--max-time', '5', `http://127.0.0.1:${metroPort}/status`],
    { encoding: 'utf8', timeout: 8_000 },
  );
  if (statusRes.status !== 0) {
    throw new Error(
      `Metro server on port ${metroPort} is unreachable (${(statusRes.stderr || statusRes.error?.message || 'connection failed').trim()}).`,
    );
  }
  const statusOutput = statusRes.stdout ?? '';
  if (!statusOutput.includes('packager-status:running')) {
    throw new Error(`Metro server on port ${metroPort} is not reporting packager-status:running.`);
  }
  const rootHeaderMatch = statusOutput.match(/^X-React-Native-Project-Root:\s*(.+)$/imu);
  if (!rootHeaderMatch) {
    throw new Error(
      `Metro on port ${metroPort} did not return X-React-Native-Project-Root; refusing unverified server.`,
    );
  }
  const rawRoot = rootHeaderMatch[1].trim();
  let projectRoot: string;
  try {
    projectRoot = decodeURI(rawRoot);
  } catch {
    projectRoot = rawRoot;
  }
  if (path.resolve(projectRoot) !== expectedRoot) {
    throw new Error(
      `Metro on port ${metroPort} belongs to "${projectRoot}", not current workspace "${expectedRoot}".`,
    );
  }

  const openRes = spawnSync(
    'curl',
    [
      '-fsS',
      '--max-time',
      '5',
      `http://127.0.0.1:${metroPort}/_expo/open?platform=${platform}&runtime=custom`,
    ],
    { encoding: 'utf8', timeout: 8_000 },
  );
  if (openRes.status !== 0) {
    throw new Error(
      `Failed to query Expo SDK /_expo/open on port ${metroPort} (${(openRes.stderr || openRes.error?.message || 'request failed').trim()}).`,
    );
  }
  const openJson = JSON.parse((openRes.stdout ?? '').trim()) as {
    url?: string;
    appId?: string;
  };
  if (typeof openJson.url !== 'string' || !openJson.url.trim()) {
    throw new Error(`Expo /_expo/open on port ${metroPort} did not return a launch URL.`);
  }
  const expectedAppId = DEV_APP_IDS[platform];
  if (openJson.appId && openJson.appId !== expectedAppId) {
    throw new Error(
      `Expo /_expo/open appId "${openJson.appId}" does not match expected "${expectedAppId}".`,
    );
  }

  const launchUrl = new URL(openJson.url);
  if (options.hostOverride?.trim()) {
    const rawBundleParam =
      launchUrl.searchParams.get('__expo_url') ?? launchUrl.searchParams.get('url');
    if (rawBundleParam) {
      const rewritten = new URL(rawBundleParam);
      rewritten.hostname = options.hostOverride.trim();
      const rewrittenStr =
        rewritten.pathname === '/' && !rewritten.search && !rewritten.hash
          ? rewritten.origin
          : rewritten.toString();
      const paramKey = launchUrl.searchParams.has('__expo_url') ? '__expo_url' : 'url';
      launchUrl.searchParams.set(paramKey, rewrittenStr);
    }
  }
  if (options.disableExpoUi !== false) {
    for (const [key, value] of EXPO_DISABLE_DEV_UI_PARAMS) {
      launchUrl.searchParams.set(key, value);
    }
  }
  const resolveMs = Date.now() - resolveStart;

  let prewarmMs: number | undefined;
  if (options.prewarm) {
    const prewarmStart = Date.now();
    const bundleRes = spawnSync(
      'curl',
      [
        '-sS',
        '-o',
        '/dev/null',
        '-w',
        '%{http_code}',
        '--max-time',
        '120',
        `http://127.0.0.1:${metroPort}/index.bundle?platform=${platform}&dev=true&hot=false`,
      ],
      { encoding: 'utf8', timeout: 125_000 },
    );
    const httpCode = (bundleRes.stdout ?? '').trim();
    if (bundleRes.status !== 0 || httpCode !== '200') {
      throw new Error(
        `Metro bundle prewarm failed on port ${metroPort} for ${platform} (HTTP ${httpCode || 'error'}). Check Metro logs or restart with pnpm dev:clear.`,
      );
    }
    prewarmMs = Date.now() - prewarmStart;
  }

  return {
    devClientUrl: launchUrl.toString(),
    rawUrl: openJson.url,
    appId: openJson.appId ?? expectedAppId,
    metroPort,
    projectRoot,
    resolveMs,
    ...(prewarmMs !== undefined ? { prewarmMs } : {}),
  };
}

export function buildAgentDeviceBatchCommand(options: {
  stepsFilePath: string;
  platform: MobilePlatform;
  deviceId: string;
  workspace: string;
  stateDir: string;
}): { command: string; args: string[]; appId: string } {
  const deviceId = options.deviceId.trim();
  if (!deviceId) {
    throw new Error('Explicit --device <UDID|serial> is required; never guess the first device.');
  }
  const session = getWorkspaceSessionName(options.workspace, options.platform);
  const idFlag = options.platform === 'ios' ? '--udid' : '--serial';
  return {
    command: 'agent-device',
    args: [
      'batch',
      '--steps-file',
      options.stepsFilePath,
      '--on-error',
      'stop',
      '--state-dir',
      options.stateDir,
      '--session',
      session,
      '--platform',
      options.platform,
      idFlag,
      deviceId,
      '--json',
    ],
    appId: DEV_APP_IDS[options.platform],
  };
}

export function buildCleanupPlan(options: {
  platform: MobilePlatform;
  workspace: string;
  stateDir: string;
  deleteTempDevice: boolean;
  targetKind?: TargetKind;
  deviceId?: string;
  reversePort?: number;
}): CleanupStep[] {
  const workspace = options.workspace.trim();
  if (!workspace) {
    throw new Error(
      'Workspace name is required for cleanup (--workspace or CONDUCTOR_WORKSPACE_NAME).',
    );
  }
  const targetKind: TargetKind = options.targetKind ?? 'simulator';
  const session = getWorkspaceSessionName(workspace, options.platform);

  if (targetKind === 'physical') {
    if (options.deleteTempDevice) {
      throw new Error('Refusing --delete-temp-device against a physical device.');
    }
    const steps: CleanupStep[] = [
      {
        label: `Close agent-device physical session "${session}" (without shutdown)`,
        command: 'agent-device',
        args: [
          'close',
          '--state-dir',
          options.stateDir,
          '--session',
          session,
          '--platform',
          options.platform,
        ],
      },
    ];
    if (options.platform === 'android' && options.deviceId?.trim() && options.reversePort) {
      const reversePlan = planAdbReverse({
        deviceId: options.deviceId.trim(),
        port: options.reversePort,
        remove: true,
      });
      steps.push({
        label: `Remove scoped adb reverse tcp:${reversePlan.port} on "${reversePlan.deviceId}"`,
        command: reversePlan.command,
        args: reversePlan.args,
      });
    }
    return steps;
  }

  const steps: CleanupStep[] = [
    {
      label: `Close agent-device session "${session}"`,
      command: 'agent-device',
      args: [
        'close',
        '--state-dir',
        options.stateDir,
        '--session',
        session,
        '--platform',
        options.platform,
        '--shutdown',
      ],
    },
  ];

  if (options.deleteTempDevice) {
    const tempDevice = getTempDeviceName(workspace, options.platform);
    assertSafeDeviceTarget(tempDevice);
    if (options.platform === 'ios') {
      steps.push({
        label: `Delete temporary iOS simulator "${tempDevice}"`,
        command: 'xcrun',
        args: ['simctl', 'delete', tempDevice],
      });
    } else {
      steps.push({
        label: `Delete temporary Android AVD "${tempDevice}"`,
        command: 'avdmanager',
        args: ['delete', 'avd', '-n', tempDevice],
      });
    }
  }

  return steps;
}

export function initEvidenceRun(options: {
  rootDir: string;
  scenario: string;
  platform: MobilePlatform | 'unknown';
  targetKind?: TargetKind;
  baseline: 'first-run' | 'configured';
  workspace: string;
  device: string | null;
  metroPort: number | null;
  runId?: string;
}): { dir: string; receiptPath: string; markdownPath: string; receipt: EvidenceReceipt } {
  const timestamp = new Date().toISOString().replace(/[:.]/gu, '-');
  const slug = options.scenario
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-|-$/gu, '');
  const runId = options.runId ?? `${timestamp}-${slug || 'scenario'}`;
  const dir = path.join(options.rootDir, '.context', 'agent-self-testing', runId);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.mkdirSync(dir);

  const receipt: EvidenceReceipt = {
    runId,
    scenario: options.scenario,
    status: 'inconclusive',
    baseline: options.baseline,
    platform: options.platform,
    ...(options.targetKind ? { targetKind: options.targetKind } : {}),
    workspace: options.workspace,
    device: options.device,
    appId: options.platform === 'unknown' ? null : DEV_APP_IDS[options.platform],
    artifactIdentity: null,
    metroPort: options.metroPort,
    createdAt: new Date().toISOString(),
    expected: [],
    observed: [],
    blockers: [],
    artifacts: [],
    durationsMs: {},
    attempts: [],
  };

  const { receiptPath, markdownPath } = saveEvidence(dir, receipt);
  return { dir, receiptPath, markdownPath, receipt };
}

function evidenceStatus(receipt: EvidenceReceipt): VerificationStatus {
  if (!receipt.attempts?.length) return receipt.status;
  const latest = new Map<string, VerificationStatus>();
  for (const { flow, status } of receipt.attempts) latest.set(flow, status);
  const statuses = [...latest.values()];
  if (statuses.includes('fail')) return 'fail';
  return statuses.every((status) => status === 'pass') ? 'pass' : 'inconclusive';
}

function saveEvidence(dir: string, receipt: EvidenceReceipt) {
  receipt.status = evidenceStatus(receipt);
  const receiptPath = path.join(dir, 'receipt.json');
  const markdownPath = path.join(dir, 'evidence.md');
  const temporary = path.join(dir, `.receipt-${process.pid}.tmp`);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    fs.renameSync(temporary, receiptPath);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
  fs.writeFileSync(markdownPath, renderEvidenceMarkdown(receipt), 'utf8');
  return { receiptPath, markdownPath };
}

export function renderEvidenceMarkdown(receipt: EvidenceReceipt): string {
  const targetLabel = receipt.targetKind ? ` | Target: \`${receipt.targetKind}\`` : '';
  const lines = [
    `### Verification Evidence: ${receipt.scenario}`,
    '',
    `- Status: **${receipt.status}**`,
    `- Baseline: \`${receipt.baseline}\` | Platform: \`${receipt.platform}\`${targetLabel} | Workspace: \`${receipt.workspace}\``,
    `- Device: \`${receipt.device ?? 'unassigned'}\` | App: \`${receipt.appId ?? 'n/a'}\` | Metro port: \`${receipt.metroPort ?? 'n/a'}\``,
  ];

  if (receipt.expected.length > 0) {
    lines.push('- Expected:');
    for (const item of receipt.expected) lines.push(`  - ${redactSecrets(item)}`);
  }
  if (receipt.observed.length > 0) {
    lines.push('- Observed:');
    for (const item of receipt.observed) lines.push(`  - ${redactSecrets(item)}`);
  }
  if (receipt.attempts?.length) {
    const hasAgentDevice = receipt.attempts.some((a) => a.engine === 'agent-device');
    lines.push(
      hasAgentDevice
        ? '- Verification attempts (latest result per flow counts):'
        : '- Maestro attempts (latest result per flow counts):',
    );
    for (const attempt of receipt.attempts) {
      const prefix = attempt.engine === 'agent-device' ? '[agent-device] ' : '';
      const duration = attempt.durationMs === null ? '' : ` (${attempt.durationMs}ms)`;
      const reason = attempt.blocker ? ` — ${redactSecrets(attempt.blocker)}` : '';
      lines.push(
        `  - ${prefix}\`${redactSecrets(attempt.flow)}\` ${attempt.status}${duration} — \`${attempt.log}\`${reason}`,
      );
    }
  }
  if (receipt.blockers.length > 0) {
    lines.push('- Blockers / omissions:');
    for (const item of receipt.blockers) lines.push(`  - ${redactSecrets(item)}`);
  }
  if (receipt.artifacts.length > 0) {
    lines.push('- Artifacts:');
    for (const item of receipt.artifacts) lines.push(`  - \`${item}\``);
  }
  const durationEntries = Object.entries(receipt.durationsMs);
  if (durationEntries.length > 0) {
    lines.push(`- Durations: ${durationEntries.map(([key, ms]) => `${key}=${ms}ms`).join(', ')}`);
  }

  return `${lines.join('\n')}\n`;
}

const testIdOptions = new Map<string, readonly string[]>([
  ['theme-preview-', Object.values(ThemeMode)],
  ['more-module-card-', MORE_MODULE_IDS],
  ['wide-rail-tab-', WIDE_RAIL_DESTINATIONS],
]);

function collectSourceTestIds(rootDir: string) {
  const ids = new Set<string>();
  const controls = new Map<string, string>();
  const instances = new Map<string, string[]>();
  const children: { owner: string; suffix: string; action?: string }[] = [];

  function collectControls(filename: string, source: string) {
    if (!filename.endsWith('.tsx') || !/\btestID\s*=/u.test(source)) return;
    const owners: string[] = [];
    new Visitor({
      FunctionDeclaration(node) {
        owners.push(node.id?.name ?? '');
      },
      'FunctionDeclaration:exit'() {
        owners.pop();
      },
      JSXOpeningElement(node) {
        const attrs = node.attributes.filter((attr) => attr.type === 'JSXAttribute');
        const value = attrs.find((attr) => attr.name.name === 'testID')?.value;
        if (!value) return;
        const tag = source.slice(node.name.start, node.name.end);
        const hasHandler = (name: string) =>
          attrs.some((attr) => {
            if (attr.name.name !== name || attr.value?.type !== 'JSXExpressionContainer')
              return false;
            const handler = attr.value.expression;
            return (
              handler.type !== 'Literal' &&
              !(handler.type === 'Identifier' && handler.name === 'undefined')
            );
          });
        const action = hasHandler('onPress')
          ? 'tap'
          : ['Input', 'TextInput', 'SearchField', 'SearchRow', 'FormPage.TextArea'].includes(tag) &&
              hasHandler('onChangeText')
            ? 'fill'
            : undefined;
        const id = value.type === 'JSXExpressionContainer' ? value.expression : value;
        if (id.type === 'Literal' && typeof id.value === 'string') {
          if (action) controls.set(id.value, action);
          const names = instances.get(tag) ?? [];
          names.push(id.value);
          instances.set(tag, names);
          return;
        }
        // A child like `${testID}-input` belongs only to callers of its named component.
        const owner = owners.at(-1);
        if (!owner || id.type !== 'TemplateLiteral' || id.expressions.length !== 1) return;
        const [base] = id.expressions;
        const suffix = id.quasis[1].value.cooked;
        if (
          base.type === 'Identifier' &&
          base.name === 'testID' &&
          !id.quasis[0].value.raw &&
          suffix
        )
          children.push({ owner, suffix, action });
      },
    }).visit(parseSync(filename, source).program);
  }

  const roots = [
    path.join(rootDir, 'src', 'frontend'),
    path.join(rootDir, 'packages', 'ui', 'src'),
  ];

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(ts|tsx)$/u.test(entry.name) && !/\.test\.(ts|tsx)$/u.test(entry.name)) {
        const content = fs.readFileSync(fullPath, 'utf8');
        collectControls(fullPath, content);
        const addToken = (raw: string) => {
          const [prefix, expression] = raw.split('${', 2);
          if (!prefix) return;
          const options = expression === undefined ? undefined : testIdOptions.get(prefix);
          if (options) {
            for (const value of options) ids.add(prefix + value);
          } else {
            ids.add(prefix);
          }
        };
        for (const match of content.matchAll(
          /\b(?:[a-z][A-Za-z0-9]*TestID|testID)\s*(?:=|:)\s*(?:\{\s*)?['"`]([A-Za-z0-9_.:/${}-]+)['"`]/gu,
        )) {
          addToken(match[1]);
        }
        // Also extract string literals inside JSX expressions such as `testID={cond ? 'a' : 'b'}`.
        for (const exprMatch of content.matchAll(
          /\b(?:[a-z][A-Za-z0-9]*TestID|testID)\s*=\s*\{([^}\n]+)\}/gu,
        )) {
          for (const literalMatch of exprMatch[1].matchAll(/['"`]([A-Za-z0-9_.:/${}-]+)['"`]/gu)) {
            addToken(literalMatch[1]);
          }
        }
      }
    }
  };

  for (const dir of roots) walk(dir);
  for (const { owner, suffix, action } of children) {
    for (const prefix of instances.get(owner) ?? []) {
      ids.add(prefix + suffix);
      if (action) controls.set(prefix + suffix, action);
    }
  }
  return { ids, controls };
}

export function checkFeatureMap(
  rootDir: string,
  featureDirRelative = path.join('docs', 'features'),
): FeatureMapCheckResult {
  const featureDir = path.join(rootDir, featureDirRelative);
  if (!fs.existsSync(featureDir)) {
    return {
      checkedPages: 0,
      checkedTestIds: 0,
      checkedFlows: 0,
      checkedMaestroIds: 0,
      issues: [
        {
          file: featureDirRelative,
          kind: 'missing-section',
          detail: `Feature map directory "${featureDirRelative}" does not exist.`,
        },
      ],
    };
  }

  const indexPath = path.join(featureDir, 'README.md');
  const indexContent = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, 'utf8') : '';
  const { ids: sourceTestIds, controls } = collectSourceTestIds(rootDir);
  const hasSourceTestId = (testId: string) =>
    sourceTestIds.has(testId) ||
    [...sourceTestIds].some((prefix) => prefix.endsWith('-') && testId.startsWith(prefix));
  const entries = fs
    .readdirSync(featureDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
    .map((entry) => entry.name)
    .sort();

  const issues: FeatureMapIssue[] = [];
  let checkedTestIds = 0;
  let checkedFlows = 0;
  let checkedMaestroIds = 0;

  if (!fs.existsSync(indexPath)) {
    issues.push({
      file: path.join(featureDirRelative, 'README.md'),
      kind: 'missing-section',
      detail: 'Feature map index README.md is missing.',
    });
  }

  for (const name of entries) {
    const relFile = path.join(featureDirRelative, name);
    const content = fs.readFileSync(path.join(featureDir, name), 'utf8');

    if (
      indexContent &&
      !indexContent.includes(`./${name}`) &&
      !indexContent.includes(`(${name})`)
    ) {
      issues.push({
        file: relFile,
        kind: 'unindexed-page',
        detail: `Feature page "${name}" is not linked from ${path.join(featureDirRelative, 'README.md')}.`,
      });
    }

    for (const heading of REQUIRED_FEATURE_SECTIONS) {
      if (!content.includes(heading)) {
        issues.push({
          file: relFile,
          kind: 'missing-section',
          detail: `Missing required heading "${heading}".`,
        });
      }
    }

    for (const [, action, testId] of content.matchAll(
      /`(?:([a-zA-Z]+)\s+)?testID:([A-Za-z0-9_.:-]+)`/gu,
    )) {
      checkedTestIds += 1;
      if (!hasSourceTestId(testId)) {
        issues.push({
          file: relFile,
          kind: 'missing-testid',
          detail: `Referenced testID "${testId}" was not found in src/frontend/ or packages/ui/src/.`,
        });
      } else if (action && controls.get(testId) !== action) {
        issues.push({
          file: relFile,
          kind: 'unsupported-action',
          detail: `Cannot verify "${action}" for testID "${testId}". Check the control and its handler.`,
        });
      }
    }

    for (const match of content.matchAll(
      /`(\.maestro\/(?:flows\/[A-Za-z0-9._-]+\.yaml|batches\/[A-Za-z0-9._-]+\.json))`/gu,
    )) {
      const flowRel = match[1];
      checkedFlows += 1;
      if (!fs.existsSync(path.join(rootDir, flowRel))) {
        issues.push({
          file: relFile,
          kind: 'missing-flow',
          detail: `Referenced verification flow "${flowRel}" does not exist.`,
        });
      }
    }
  }

  // Also guard every selector id inside .maestro/flows/*.yaml and .maestro/batches/*.json
  // against source testIDs so regression scripts cannot silently drift from UI changes.
  const maestroFlowsDir = path.join(rootDir, '.maestro', 'flows');
  if (fs.existsSync(maestroFlowsDir)) {
    const flowFiles = fs
      .readdirSync(maestroFlowsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.yaml'))
      .map((entry) => entry.name)
      .sort();
    for (const flowFile of flowFiles) {
      const relFlow = path.join('.maestro', 'flows', flowFile);
      const flowContent = fs.readFileSync(path.join(maestroFlowsDir, flowFile), 'utf8');
      for (const match of flowContent.matchAll(
        /^\s*-?\s*id:\s*['"]?([A-Za-z0-9_.:-]+)['"]?\s*$/gmu,
      )) {
        const selectorId = match[1];
        checkedMaestroIds += 1;
        if (!hasSourceTestId(selectorId)) {
          issues.push({
            file: relFlow,
            kind: 'missing-maestro-testid',
            detail: `Maestro selector id "${selectorId}" was not found in src/frontend/ or packages/ui/src/.`,
          });
        }
      }
    }
  }

  const batchDir = path.join(rootDir, '.maestro', 'batches');
  if (fs.existsSync(batchDir)) {
    const batchFiles = fs
      .readdirSync(batchDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort();
    for (const batchFile of batchFiles) {
      const relBatch = path.join('.maestro', 'batches', batchFile);
      const steps = JSON.parse(fs.readFileSync(path.join(batchDir, batchFile), 'utf8')) as {
        input?: { selector?: string; absent?: string; target?: { selector?: string } };
      }[];
      for (const step of Array.isArray(steps) ? steps : []) {
        const selectors = [step.input?.selector, step.input?.absent, step.input?.target?.selector];
        for (const rawSelector of selectors) {
          if (typeof rawSelector !== 'string') continue;
          for (const match of rawSelector.matchAll(/\bid="([A-Za-z0-9_.:-]+)"/gu)) {
            const selectorId = match[1];
            checkedMaestroIds += 1;
            if (!hasSourceTestId(selectorId)) {
              issues.push({
                file: relBatch,
                kind: 'missing-maestro-testid',
                detail: `Batch selector id "${selectorId}" was not found in src/frontend/ or packages/ui/src/.`,
              });
            }
          }
        }
      }
    }
  }

  return {
    checkedPages: entries.length,
    checkedTestIds,
    checkedFlows,
    checkedMaestroIds,
    issues,
  };
}

function probeCommand(command: string, args: string[], timeout = 5_000) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  return {
    ok: result.status === 0,
    output,
    errorCode: (result.error as NodeJS.ErrnoException | undefined)?.code,
  };
}

function runDoctor(
  platform: MobilePlatform | null,
  env: NodeJS.ProcessEnv,
  options: {
    engine?: ExecutionEngine | null;
    targetKind?: TargetKind;
    fingerprint?: string | null;
  } = {},
): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const engine = options.engine ?? null;
  const targetKind: TargetKind = options.targetKind ?? 'simulator';

  if (!engine || engine === 'agent-device') {
    const agentDevice = probeCommand('agent-device', ['--version']);
    const agentDeviceOk =
      agentDevice.ok && isVersionAtLeast(agentDevice.output, MIN_AGENT_DEVICE_VERSION);
    checks.push({
      name: 'agent-device',
      ok: agentDeviceOk,
      detail: agentDevice.ok
        ? `installed (${agentDevice.output.split('\n')[0]})`
        : 'not found on PATH',
      ...(agentDeviceOk
        ? {}
        : { nextStep: `Install or upgrade agent-device >= ${MIN_AGENT_DEVICE_VERSION}.` }),
    });
  }

  if (!engine || engine === 'maestro') {
    // Starting the JVM can take longer than probing the native host tools.
    const maestro = probeCommand('maestro', ['--version'], 15_000);
    const maestroMissing = maestro.errorCode === 'ENOENT';
    const maestroFailure = maestroMissing
      ? 'not found on PATH'
      : maestro.errorCode === 'ETIMEDOUT'
        ? 'version check timed out'
        : 'version check failed';
    checks.push({
      name: 'maestro',
      ok: maestro.ok,
      detail: maestro.ok ? `installed (${maestro.output.split('\n')[0]})` : maestroFailure,
      ...(maestro.ok
        ? {}
        : {
            nextStep: maestroMissing
              ? 'Install Maestro CLI to run .maestro/flows.'
              : 'Run maestro --version to diagnose the startup failure.',
          }),
    });
  }

  if (!platform || platform === 'ios') {
    if (targetKind === 'physical') {
      const devicectl = probeCommand('xcrun', ['devicectl', 'help']);
      checks.push({
        name: 'ios-devicectl',
        ok: devicectl.ok,
        detail: devicectl.ok ? 'xcrun devicectl available' : 'xcrun devicectl unavailable',
        ...(devicectl.ok
          ? {}
          : { nextStep: 'Install Xcode 15+ command line tools for physical iOS management.' }),
      });
    } else {
      const simctl = probeCommand('xcrun', ['simctl', 'help']);
      checks.push({
        name: 'ios-simctl',
        ok: simctl.ok,
        detail: simctl.ok ? 'xcrun simctl available' : 'xcrun simctl unavailable',
        ...(simctl.ok ? {} : { nextStep: 'Install Xcode command line tools for iOS Simulator.' }),
      });
    }
  }

  if (!platform || platform === 'android') {
    const adb = probeCommand('adb', ['version']);
    checks.push({
      name: 'android-adb',
      ok: adb.ok,
      detail: adb.ok ? adb.output.split('\n')[0] : 'adb not found on PATH',
      ...(adb.ok ? {} : { nextStep: 'Install Android platform-tools and add adb to PATH.' }),
    });
  }

  const stateDir = env.AGENT_DEVICE_STATE_DIR ?? path.join(ROOT, '.context', 'agent-device');
  checks.push({
    name: 'agent-device-state-dir',
    ok: stateDir.startsWith(ROOT),
    detail: stateDir,
    ...(stateDir.startsWith(ROOT)
      ? {}
      : {
          nextStep: `export AGENT_DEVICE_STATE_DIR="${path.join(ROOT, '.context', 'agent-device')}"`,
        }),
  });

  const conductorPort = env.CONDUCTOR_PORT ? Number(env.CONDUCTOR_PORT) : null;
  checks.push({
    name: 'conductor-port',
    ok: conductorPort !== null && Number.isInteger(conductorPort) && conductorPort > 0,
    detail: conductorPort ? `${conductorPort}..${conductorPort + 9}` : 'CONDUCTOR_PORT unset',
    ...(conductorPort
      ? {}
      : {
          nextStep:
            'In Conductor workspaces, use CONDUCTOR_PORT for Metro instead of fixed ports 8081/8084.',
        }),
  });

  const devClientsDir = env.CONDUCTOR_ROOT_PATH
    ? path.join(env.CONDUCTOR_ROOT_PATH, '.local', 'dev-clients')
    : null;
  const artifactPattern =
    platform === 'ios'
      ? targetKind === 'physical'
        ? /\.ipa$/u
        : /^ios-.*\.tar\.gz$/u
      : platform === 'android'
        ? /^android-.*\.apk$/u
        : /\.(tar\.gz|apk|ipa)$/u;
  const cachedClients =
    devClientsDir && fs.existsSync(devClientsDir)
      ? fs.readdirSync(devClientsDir).filter((file) => artifactPattern.test(file))
      : [];
  const fingerprint = options.fingerprint?.trim() || null;
  const expectedNames = fingerprint
    ? new Set(
        platform === 'ios'
          ? targetKind === 'physical'
            ? [`ios-device-${fingerprint}.ipa`, `ios-${fingerprint}.ipa`]
            : [`ios-${fingerprint}.tar.gz`]
          : platform === 'android'
            ? [`android-${fingerprint}.apk`]
            : [
                `ios-${fingerprint}.tar.gz`,
                `ios-device-${fingerprint}.ipa`,
                `ios-${fingerprint}.ipa`,
                `android-${fingerprint}.apk`,
              ],
      )
    : null;
  const matchedClients = expectedNames
    ? cachedClients.filter((file) => expectedNames.has(file))
    : cachedClients;
  const cacheOk = matchedClients.length > 0;
  checks.push({
    name: 'dev-client-cache',
    ok: cacheOk,
    detail: devClientsDir
      ? fingerprint
        ? `${devClientsDir} (${matchedClients.length} artifact(s) matching ${fingerprint})`
        : `${devClientsDir} (${cachedClients.length} artifact(s))`
      : 'CONDUCTOR_ROOT_PATH unset',
    ...(cacheOk
      ? {}
      : {
          nextStep: fingerprint
            ? `Build or reuse a ${platform ?? 'target'} dev client matching fingerprint ${fingerprint}.`
            : 'Build or reuse a fingerprint-matched dev client per docs/guides/parallel-device-testing.md.',
        }),
  });

  return checks;
}

function printOutput(json: boolean, payload: unknown, lines: string[]): void {
  if (json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    for (const line of lines) console.log(line);
  }
}

function printUsage(): void {
  console.log(
    [
      'Usage: pnpm verify:device <subcommand> [options]',
      '',
      'Subcommands:',
      '  doctor      [--platform ios|android] [--engine maestro|agent-device] [--target-kind simulator|physical] [--fingerprint <hash>] [--strict] [--json]',
      '  resolve-url --platform ios|android --metro-port <port> [--host <ip|127.0.0.1>] [--prewarm] [--json]',
      '  adb-reverse --device <serial> --port <port> [--remove] [--dry-run] [--json]',
      '  evidence    init --scenario <name> [--platform ios|android] [--target-kind simulator|physical] [--device <id>] [--baseline first-run|configured] [--json]',
      '  evidence    summary --dir <path> [--json]',
      '  run         --flow <path> --platform ios|android --device <id> [--dev-client-url <url> | --metro-port <port>] [--engine maestro|agent-device] [--target-kind simulator|physical] [--allow-clear-data] [--host <host>] [--prewarm] [--timeout-ms <ms>] [--evidence-dir <dir>] [--dry-run] [--json]',
      '  cleanup     --platform ios|android [--target-kind simulator|physical] [--device <id>] [--reverse-port <port>] [--workspace <name>] [--delete-temp-device] [--dry-run] [--json]',
      '  check-map   [--dir docs/features] [--json]',
    ].join('\n'),
  );
}

function openRunEvidence(
  dir: string,
  target: Pick<EvidenceReceipt, 'workspace' | 'device' | 'platform' | 'appId' | 'metroPort'> & {
    targetKind?: TargetKind;
  },
) {
  const receiptPath = path.join(dir, 'receipt.json');
  if (!fs.existsSync(receiptPath)) {
    throw new Error('Expected --evidence-dir to contain a receipt.json created by evidence init.');
  }
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as EvidenceReceipt;
  if (
    receipt.workspace !== target.workspace ||
    (receipt.platform !== 'unknown' && receipt.platform !== target.platform) ||
    (receipt.targetKind && target.targetKind && receipt.targetKind !== target.targetKind) ||
    (receipt.device !== null && receipt.device !== target.device) ||
    (receipt.appId !== null && receipt.appId !== target.appId) ||
    (receipt.metroPort !== null &&
      target.metroPort !== null &&
      receipt.metroPort !== target.metroPort)
  ) {
    throw new Error(
      'Evidence receipt identity does not match the requested workspace and device run.',
    );
  }
  if (!Array.isArray(receipt.attempts)) {
    throw new Error(
      'This receipt has no attempt history. Keep it for summary and run evidence init again.',
    );
  }
  if (receipt.attempts.at(-1)?.durationMs === null) {
    throw new Error(
      'The previous attempt is unfinished. Wait for it or use evidence init for a new run.',
    );
  }
  return {
    ...receipt,
    ...target,
    metroPort: target.metroPort ?? receipt.metroPort,
    ...(target.targetKind ? { targetKind: target.targetKind } : {}),
    attempts: receipt.attempts,
  };
}

function beginAttempt(
  dir: string,
  receipt: ReturnType<typeof openRunEvidence>,
  resolvedFlow: string,
  engine: ExecutionEngine,
) {
  const label = engine === 'agent-device' ? 'agent-device' : 'maestro';
  const attempt: VerificationAttempt = {
    ...(engine === 'agent-device' ? { engine } : {}),
    flow: path.relative(ROOT, resolvedFlow) || '.',
    log: `${label}-${receipt.attempts.length + 1}.log`,
    status: 'inconclusive',
    durationMs: null,
    blocker: `${engine === 'agent-device' ? 'agent-device' : 'Maestro'} has not returned a result.`,
  };
  const logPath = path.join(dir, attempt.log);
  // Reserve the attempt before launch so concurrent writers cannot overwrite the same evidence.
  fs.writeFileSync(logPath, '', { flag: 'wx' });
  receipt.attempts.push(attempt);
  saveEvidence(dir, receipt);
  return { dir, receipt, attempt, logPath };
}

function parsePort(raw: string, flagName: string): number {
  const port = Number(raw);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid ${flagName} "${raw}". Expected an integer port between 1 and 65535.`);
  }
  return port;
}

export function runCli(argv: string[], env: NodeJS.ProcessEnv = process.env): number {
  const { positionals, values: flags } = parseArgs({
    args: argv,
    strict: true,
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      json: { type: 'boolean' },
      strict: { type: 'boolean' },
      prewarm: { type: 'boolean' },
      remove: { type: 'boolean' },
      'allow-clear-data': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      'delete-temp-device': { type: 'boolean' },
      platform: { type: 'string' },
      engine: { type: 'string' },
      'target-kind': { type: 'string' },
      fingerprint: { type: 'string' },
      device: { type: 'string' },
      workspace: { type: 'string' },
      scenario: { type: 'string' },
      baseline: { type: 'string' },
      dir: { type: 'string' },
      flow: { type: 'string' },
      host: { type: 'string' },
      port: { type: 'string' },
      'metro-port': { type: 'string' },
      'reverse-port': { type: 'string' },
      'timeout-ms': { type: 'string' },
      'dev-client-url': { type: 'string' },
      'evidence-dir': { type: 'string' },
    },
  });
  const [subcommand, subAction] = positionals;
  const json = flags.json ?? false;
  const platform = flags.platform === 'ios' || flags.platform === 'android' ? flags.platform : null;
  if (flags.platform !== undefined && platform === null) {
    throw new Error(`Invalid --platform "${flags.platform}". Expected "ios" or "android".`);
  }
  const engineFlag = flags.engine;
  if (engineFlag !== undefined && engineFlag !== 'maestro' && engineFlag !== 'agent-device') {
    throw new Error(`Invalid --engine "${engineFlag}". Expected "maestro" or "agent-device".`);
  }
  const targetKindFlag = flags['target-kind'];
  if (
    targetKindFlag !== undefined &&
    targetKindFlag !== 'simulator' &&
    targetKindFlag !== 'physical'
  ) {
    throw new Error(
      `Invalid --target-kind "${targetKindFlag}". Expected "simulator" or "physical".`,
    );
  }
  const targetKind: TargetKind = targetKindFlag ?? 'simulator';
  const dryRun = flags['dry-run'];
  const currentWorkspace = env.CONDUCTOR_WORKSPACE_NAME?.trim() || path.basename(ROOT);

  if (!subcommand || flags.help) {
    printUsage();
    return 0;
  }
  if (positionals.length > (subcommand === 'evidence' ? 2 : 1)) {
    throw new Error('Unexpected positional argument. Run with --help for usage.');
  }
  if (dryRun && subcommand !== 'run' && subcommand !== 'cleanup' && subcommand !== 'adb-reverse') {
    throw new Error('--dry-run only applies to run, cleanup, and adb-reverse.');
  }

  if (subcommand === 'doctor') {
    const checks = runDoctor(platform, env, {
      engine: engineFlag ?? null,
      targetKind,
      fingerprint: flags.fingerprint ?? null,
    });
    const allOk = checks.every((c) => c.ok);
    printOutput(
      json,
      { ok: allOk, checks },
      checks.map(
        (c) =>
          `${c.ok ? 'OK  ' : 'MISS'} ${c.name}: ${c.detail}${c.nextStep ? ` -> ${c.nextStep}` : ''}`,
      ),
    );
    return flags.strict && !allOk ? 1 : 0;
  }

  if (subcommand === 'resolve-url') {
    if (!platform) {
      console.error('Required: --platform ios|android --metro-port <port>.');
      return 1;
    }
    const metroPortRaw = flags['metro-port'] ?? env.CONDUCTOR_PORT;
    const metroPort = metroPortRaw ? Number(metroPortRaw) : NaN;
    const resolved = resolveMetroDevClientUrl({
      metroPort,
      platform,
      rootDir: ROOT,
      hostOverride: flags.host,
      disableExpoUi: true,
      prewarm: flags.prewarm === true,
    });
    printOutput(json, resolved, [
      `Resolved ${platform} dev-client URL (${resolved.resolveMs}ms): ${resolved.devClientUrl}`,
      ...(resolved.prewarmMs !== undefined ? [`Bundle prewarm: ${resolved.prewarmMs}ms`] : []),
    ]);
    return 0;
  }

  if (subcommand === 'adb-reverse') {
    const deviceId = flags.device?.trim() ?? '';
    if (!deviceId) {
      throw new Error('Explicit --device <serial> is required for adb-reverse.');
    }
    const portRaw = flags.port ?? flags['metro-port'] ?? env.CONDUCTOR_PORT;
    if (!portRaw) {
      throw new Error('Explicit --port <port> (or CONDUCTOR_PORT) is required for adb-reverse.');
    }
    const port = parsePort(portRaw, '--port');
    const remove = flags.remove === true;
    let existingOutput = '';
    if (!remove && !dryRun) {
      const listRes = spawnSync('adb', ['-s', deviceId, 'reverse', '--list'], {
        encoding: 'utf8',
        timeout: 5_000,
      });
      if (listRes.status !== 0) {
        throw new Error(
          `Failed to inspect adb reverse mappings on "${deviceId}": ${(listRes.stderr || listRes.stdout || 'adb error').trim()}`,
        );
      }
      existingOutput = listRes.stdout ?? '';
    }
    const plan = planAdbReverse({ deviceId, port, remove, existingOutput });
    if (dryRun || plan.action === 'reuse') {
      printOutput(json, { dryRun: dryRun ?? false, owned: false, ...plan }, [
        plan.action === 'reuse'
          ? `Reused existing adb reverse tcp:${plan.port} on ${plan.deviceId} (do not remove on cleanup)`
          : `[dry-run] ${plan.command} ${plan.args.join(' ')}`,
      ]);
      return 0;
    }
    const res = spawnSync(plan.command, plan.args, { encoding: 'utf8', timeout: 5_000 });
    const ok = res.status === 0;
    const output = redactSecrets(`${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim());
    printOutput(json, { ok, owned: ok && plan.action === 'create', ...plan, output }, [
      `${ok ? 'OK  ' : 'FAIL'} ${plan.action} adb reverse tcp:${plan.port} on ${plan.deviceId}${output ? `: ${output}` : ''}`,
    ]);
    return ok ? 0 : 1;
  }

  if (subcommand === 'check-map') {
    const dir = flags.dir ?? path.join('docs', 'features');
    const result = checkFeatureMap(ROOT, dir);
    const ok = result.issues.length === 0;
    printOutput(
      json,
      { ok, ...result },
      ok
        ? [
            `Feature map check passed (${result.checkedPages} pages, ${result.checkedTestIds} testIDs, ${result.checkedFlows} Maestro flows, ${result.checkedMaestroIds} Maestro selectors).`,
          ]
        : [
            `Feature map check failed with ${result.issues.length} issue(s):`,
            ...result.issues.map((issue) => `  - [${issue.kind}] ${issue.file}: ${issue.detail}`),
          ],
    );
    return ok ? 0 : 1;
  }

  if (subcommand === 'evidence') {
    if (subAction === 'init') {
      const scenario = flags.scenario;
      if (!scenario) {
        console.error('Missing required --scenario <name>.');
        return 1;
      }
      const baseline = flags.baseline === 'configured' ? 'configured' : 'first-run';
      const workspace = flags.workspace?.trim() ?? currentWorkspace;
      const device = flags.device ?? null;
      const metroPort = flags['metro-port']
        ? parsePort(flags['metro-port'], '--metro-port')
        : env.CONDUCTOR_PORT
          ? parsePort(env.CONDUCTOR_PORT, 'CONDUCTOR_PORT')
          : null;
      const created = initEvidenceRun({
        rootDir: ROOT,
        scenario,
        platform: platform ?? 'unknown',
        ...(targetKindFlag ? { targetKind: targetKindFlag } : {}),
        baseline,
        workspace,
        device,
        metroPort,
      });
      printOutput(json, created, [
        `Initialized evidence bundle: ${path.relative(ROOT, created.dir)}`,
        `  receipt:  ${path.relative(ROOT, created.receiptPath)}`,
        `  markdown: ${path.relative(ROOT, created.markdownPath)}`,
      ]);
      return 0;
    }

    if (subAction === 'summary') {
      const dir = flags.dir ? path.resolve(ROOT, flags.dir) : '';
      const receiptPath = path.join(dir, 'receipt.json');
      if (!dir || !fs.existsSync(receiptPath)) {
        console.error('Missing valid --dir <evidence-dir> containing receipt.json.');
        return 1;
      }
      const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as EvidenceReceipt;
      receipt.status = evidenceStatus(receipt);
      const markdown = renderEvidenceMarkdown(receipt);
      fs.writeFileSync(path.join(dir, 'evidence.md'), markdown, 'utf8');
      printOutput(json, { receipt, markdown }, [markdown.trimEnd()]);
      return 0;
    }

    console.error('Expected `evidence init` or `evidence summary`.');
    return 1;
  }

  if (subcommand === 'run') {
    const flowPath = flags.flow;
    const deviceId = flags.device?.trim() ?? '';
    const engine: ExecutionEngine = engineFlag ?? 'maestro';
    const allowClearData = flags['allow-clear-data'] === true;
    const stateDir = env.AGENT_DEVICE_STATE_DIR ?? path.join(ROOT, '.context', 'agent-device');

    if (!flowPath || !platform) {
      console.error(
        'Required: --flow <path> --platform ios|android --device <id> (--dev-client-url <url> | --metro-port <port>).',
      );
      return 1;
    }
    if (flags.dir !== undefined) throw new Error('Use --evidence-dir with run.');
    if (flags['dev-client-url'] !== undefined && flags['metro-port'] !== undefined) {
      throw new Error('Pass either --dev-client-url or --metro-port, not both.');
    }
    const resolvedFlow = path.resolve(ROOT, flowPath);
    if (!fs.existsSync(resolvedFlow)) {
      console.error(`Flow file not found: ${flowPath}`);
      return 1;
    }

    // Inherit targetKind from an existing receipt when omitted so physical receipts cannot be downgraded.
    let evidenceDir: string | null = null;
    let effectiveTargetKind: TargetKind = targetKind;
    if (flags['evidence-dir'] !== undefined) {
      if (!flags['evidence-dir'].trim()) {
        throw new Error('Expected a directory after --evidence-dir.');
      }
      evidenceDir = path.resolve(ROOT, flags['evidence-dir']);
      const receiptPath = path.join(evidenceDir, 'receipt.json');
      if (!fs.existsSync(receiptPath)) {
        throw new Error(
          'Expected --evidence-dir to contain a receipt.json created by evidence init.',
        );
      }
      const existingReceipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as EvidenceReceipt;
      if (existingReceipt.targetKind && !targetKindFlag) {
        effectiveTargetKind = existingReceipt.targetKind;
      }
    }

    if (effectiveTargetKind === 'physical') {
      if (!deviceId) {
        throw new Error('Explicit --device <UDID|serial> is required for physical device runs.');
      }
      if (allowClearData) {
        throw new Error('Refusing --allow-clear-data on a physical device.');
      }
      if (engine === 'maestro' && platform === 'ios') {
        throw new Error(
          'Maestro CLI does not officially support local iOS physical devices. Use --engine agent-device for physical iOS targets.',
        );
      }
    }

    // Preserve existing state by default on all targets; destructive flows require explicit
    // --allow-clear-data on a non-resident simulator.
    const safety =
      engine === 'maestro'
        ? inspectMaestroFlowSafety(resolvedFlow)
        : inspectAgentDeviceBatchSafety(resolvedFlow);
    if (!safety.safe) {
      const detail = safety.violations
        .map((v) => `${path.relative(ROOT, v.file)} (${v.command})`)
        .join(', ');
      if (!allowClearData || effectiveTargetKind === 'physical') {
        throw new Error(
          `Refusing destructive ${engine} flow on "${deviceId || 'target'}": ${detail}. Preserve existing state by default, or pass --allow-clear-data on a disposable simulator.`,
        );
      }
      assertSafeDeviceTarget(deviceId);
    }

    let devClientUrl = flags['dev-client-url']?.trim() ?? '';
    let resolvedMetro: ResolvedMetroTarget | null = null;
    const metroPortFlag = flags['metro-port']
      ? parsePort(flags['metro-port'], '--metro-port')
      : null;
    const effectiveHost =
      flags.host ??
      (platform === 'ios' && effectiveTargetKind === 'simulator' ? '127.0.0.1' : undefined);
    const shouldPrewarm = flags.prewarm === true && !dryRun;
    if (!devClientUrl && metroPortFlag !== null && engine === 'maestro') {
      resolvedMetro = resolveMetroDevClientUrl({
        metroPort: metroPortFlag,
        platform,
        rootDir: ROOT,
        hostOverride: effectiveHost,
        disableExpoUi: true,
        prewarm: shouldPrewarm,
      });
      devClientUrl = resolvedMetro.devClientUrl;
    } else if (shouldPrewarm && metroPortFlag !== null) {
      resolvedMetro = resolveMetroDevClientUrl({
        metroPort: metroPortFlag,
        platform,
        rootDir: ROOT,
        hostOverride: effectiveHost,
        disableExpoUi: true,
        prewarm: true,
      });
    }

    const timeoutMs = flags['timeout-ms']
      ? Number(flags['timeout-ms'])
      : engine === 'agent-device'
        ? 95_000
        : DEFAULT_RUN_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new Error(`Invalid --timeout-ms "${flags['timeout-ms']}".`);
    }

    const batchMaterialized =
      engine === 'agent-device' && !dryRun
        ? materializeBatchFile(resolvedFlow)
        : { filePath: resolvedFlow, cleanup: () => {} };

    try {
      const built =
        engine === 'maestro'
          ? buildMaestroCommand({
              flowPath: resolvedFlow,
              platform,
              deviceId,
              devClientUrl,
            })
          : buildAgentDeviceBatchCommand({
              stepsFilePath: batchMaterialized.filePath,
              platform,
              deviceId,
              workspace: currentWorkspace,
              stateDir,
            });

      let evidence: ReturnType<typeof beginAttempt> | undefined;
      if (evidenceDir !== null) {
        let portNum: number | null = resolvedMetro?.metroPort ?? null;
        if (portNum === null && devClientUrl) {
          const launchUrl = new URL(devClientUrl);
          const bundleUrl =
            launchUrl.searchParams.get('__expo_url') ?? launchUrl.searchParams.get('url');
          const { port } = bundleUrl ? new URL(bundleUrl) : launchUrl;
          portNum = port ? Number(port) : null;
        }
        const receipt = openRunEvidence(evidenceDir, {
          workspace: currentWorkspace,
          device: deviceId,
          platform,
          ...(targetKindFlag ? { targetKind: targetKindFlag } : {}),
          appId: built.appId,
          metroPort: portNum,
        });
        if (!dryRun) {
          if (resolvedMetro) {
            receipt.durationsMs.metroResolveMs = resolvedMetro.resolveMs;
            if (resolvedMetro.prewarmMs !== undefined) {
              receipt.durationsMs.metroPrewarmMs = resolvedMetro.prewarmMs;
            }
          }
          evidence = beginAttempt(evidenceDir, receipt, resolvedFlow, engine);
        }
      }

      if (dryRun) {
        printOutput(json, { dryRun: true, engine, targetKind: effectiveTargetKind, ...built }, [
          `[dry-run] ${built.command} ${built.args.join(' ')}`,
        ]);
        return 0;
      }

      const startedAt = Date.now();
      const execution = spawnSync(built.command, built.args, {
        encoding: 'utf8',
        timeout: timeoutMs,
      });
      const durationMs = Date.now() - startedAt;
      const errorCode = (execution.error as NodeJS.ErrnoException | undefined)?.code;
      const engineName = engine === 'agent-device' ? 'agent-device' : 'Maestro';
      const blocker =
        errorCode === 'ENOENT'
          ? `${built.command} CLI not found on PATH`
          : errorCode === 'ETIMEDOUT'
            ? `${engineName} timed out after ${timeoutMs}ms`
            : execution.error || execution.status === null
              ? `${engineName} did not complete (${errorCode ?? execution.signal ?? 'unknown cause'})`
              : null;
      const status: VerificationStatus = blocker
        ? 'inconclusive'
        : execution.status === 0
          ? 'pass'
          : 'fail';

      const payload = {
        engine,
        targetKind: effectiveTargetKind,
        status,
        durationMs,
        exitCode: execution.status,
        blocker,
        ...(batchMaterialized.runToken ? { runToken: batchMaterialized.runToken } : {}),
        ...(resolvedMetro
          ? {
              metroResolveMs: resolvedMetro.resolveMs,
              ...(resolvedMetro.prewarmMs !== undefined
                ? { metroPrewarmMs: resolvedMetro.prewarmMs }
                : {}),
            }
          : {}),
        stdout: redactSecrets(execution.stdout ?? ''),
        stderr: redactSecrets(execution.stderr ?? ''),
      };

      if (evidence) {
        const persistedLog =
          engine === 'agent-device'
            ? summarizeAgentDeviceLog(execution.stdout ?? '', execution.stderr ?? '')
            : `${payload.stdout}\n${payload.stderr ? `--- STDERR ---\n${payload.stderr}\n` : ''}`;
        fs.writeFileSync(evidence.logPath, persistedLog, 'utf8');
        Object.assign(evidence.attempt, { status, durationMs, blocker });
        evidence.receipt.durationsMs.lastRunMs = durationMs;
        const totalExecMs = evidence.receipt.attempts.reduce(
          (sum, item) => sum + (item.durationMs ?? 0),
          0,
        );
        evidence.receipt.durationsMs.totalExecMs = totalExecMs;
        saveEvidence(evidence.dir, evidence.receipt);
      }

      printOutput(json, { ...payload, evidenceStatus: evidence?.receipt.status }, [
        `${engineName} ${path.basename(flowPath)}: ${status} (${durationMs}ms)`,
        ...(payload.blocker ? [`Blocker: ${payload.blocker}`] : []),
        ...(evidence ? [`Evidence status: ${evidence.receipt.status}`] : []),
      ]);
      return status === 'pass' ? 0 : 1;
    } finally {
      batchMaterialized.cleanup();
    }
  }

  if (subcommand === 'cleanup') {
    if (!platform) {
      console.error('Required: --platform ios|android.');
      return 1;
    }
    if (flags.workspace !== undefined && flags.workspace !== currentWorkspace) {
      throw new Error(`Cleanup can only target the current workspace (${currentWorkspace}).`);
    }
    const stateDir = env.AGENT_DEVICE_STATE_DIR ?? path.join(ROOT, '.context', 'agent-device');
    const deleteTempDevice = flags['delete-temp-device'] === true;
    const reversePort = flags['reverse-port']
      ? parsePort(flags['reverse-port'], '--reverse-port')
      : undefined;

    const steps = buildCleanupPlan({
      platform,
      workspace: currentWorkspace,
      stateDir,
      deleteTempDevice,
      targetKind,
      deviceId: flags.device,
      reversePort,
    });
    if (dryRun) {
      printOutput(json, { dryRun: true, targetKind, steps }, [
        ...steps.map((step) => `[dry-run] ${step.label}: ${step.command} ${step.args.join(' ')}`),
      ]);
      return 0;
    }

    const results: { label: string; ok: boolean; output: string }[] = [];
    for (const step of steps) {
      const res = spawnSync(step.command, step.args, { encoding: 'utf8' });
      const ok = res.status === 0;
      results.push({
        label: step.label,
        ok,
        output: redactSecrets(`${res.stdout ?? ''}\n${res.stderr ?? ''}`.trim()),
      });
      if (!ok) break;
    }
    const allOk = results.every((r) => r.ok);
    printOutput(
      json,
      { ok: allOk, targetKind, results },
      results.map((r) => `${r.ok ? 'OK  ' : 'FAIL'} ${r.label}${r.output ? `: ${r.output}` : ''}`),
    );
    return allOk ? 0 : 1;
  }

  console.error(`Unknown subcommand "${subcommand}".`);
  printUsage();
  return 1;
}

if (require.main === module) {
  try {
    process.exitCode = runCli(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
