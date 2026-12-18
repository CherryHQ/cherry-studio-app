import {
  SSH_CODING_AGENT_ENGINE_IDS,
  type SshCodingAgentEngineId,
  type SshCodingAgentEngineSummary,
  type SshCodingAgentPermissionMode,
  type SshCodingAgentReasoningEffort,
  type SshCodingAgentSlashCommand,
} from '@/shared/contracts/sshCodingAgent';

import {
  escapePosixShellArg,
  validateCustomAcpArgv,
  validateSafeBinaryPath,
  validateSafeExternalSessionId,
} from './shellEscape';

export type EngineDescriptor = SshCodingAgentEngineSummary & {
  binaryCandidates: readonly string[];
  versionArgs: readonly string[];
  authEnvVars: readonly string[];
  authConfigPaths: readonly string[];
};

const COMMON_SLASH_COMMANDS: readonly SshCodingAgentSlashCommand[] = [
  {
    name: '/status',
    description: 'Inspect current session, model, and workspace status',
    supportsInSession: false,
  },
  {
    name: '/diff',
    description: 'Show pending file edits and repository diff',
    supportsInSession: false,
  },
  {
    name: '/compact',
    description: 'Summarize conversation history to free context window',
    supportsInSession: false,
  },
  {
    name: '/clear',
    description: 'Clear current conversation context',
    supportsInSession: false,
  },
  {
    name: '/plan',
    description: 'Switch into planning mode before editing files',
    supportsInSession: false,
  },
];

export const ENGINE_CATALOG: Readonly<Record<SshCodingAgentEngineId, EngineDescriptor>> = {
  'claude-code': {
    id: 'claude-code',
    displayName: 'Claude Code',
    defaultBinary: 'claude',
    binaryCandidates: ['claude'],
    versionArgs: ['--version'],
    authEnvVars: ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'],
    authConfigPaths: ['$HOME/.claude.json', '$HOME/.claude/.credentials.json'],
    authHint: 'Run `claude auth login` or set ANTHROPIC_API_KEY on the host.',
    installHint: 'npm install -g @anthropic-ai/claude-code',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high', 'max'],
      permissionModes: ['read-only', 'auto-edit', 'plan'],
      acpNative: false,
      resumeSession: true,
      steer: false,
      approvals: false,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/model',
          description: 'Switch active Claude model',
          argumentHint: '<model>',
          supportsInSession: false,
        },
        {
          name: '/review',
          description: 'Review current changes or pull request',
          supportsInSession: false,
        },
      ],
    },
  },
  codex: {
    id: 'codex',
    displayName: 'Codex',
    defaultBinary: 'codex',
    binaryCandidates: ['codex'],
    versionArgs: ['--version'],
    authEnvVars: ['OPENAI_API_KEY', 'CODEX_API_KEY'],
    authConfigPaths: ['$HOME/.codex/auth.json', '$HOME/.codex/config.toml'],
    authHint: 'Run `codex login` or set OPENAI_API_KEY on the host.',
    installHint: 'npm install -g @openai/codex',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high', 'max'],
      permissionModes: ['read-only', 'auto-edit'],
      acpNative: false,
      resumeSession: true,
      steer: false,
      approvals: false,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/review',
          description: 'Run code review on the working tree',
          supportsInSession: false,
        },
        {
          name: '/model',
          description: 'Select active OpenAI Codex model',
          argumentHint: '<model>',
          supportsInSession: false,
        },
      ],
    },
  },
  'gemini-cli': {
    id: 'gemini-cli',
    displayName: 'Gemini CLI',
    defaultBinary: 'gemini',
    binaryCandidates: ['gemini'],
    versionArgs: ['--version'],
    authEnvVars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    authConfigPaths: ['$HOME/.gemini/oauth_creds.json', '$HOME/.gemini/settings.json'],
    authHint: 'Run `gemini` once to authenticate or set GEMINI_API_KEY on the host.',
    installHint: 'npm install -g @google/gemini-cli',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: [],
      permissionModes: ['read-only', 'auto-edit', 'plan'],
      acpNative: false,
      resumeSession: true,
      steer: false,
      approvals: false,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/memory',
          description: 'Show or refresh GEMINI.md project memory',
          supportsInSession: false,
        },
      ],
    },
  },
  opencode: {
    id: 'opencode',
    displayName: 'OpenCode',
    defaultBinary: 'opencode',
    binaryCandidates: ['opencode'],
    versionArgs: ['--version'],
    authEnvVars: ['OPENCODE_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY'],
    authConfigPaths: [
      '$HOME/.local/share/opencode/auth.json',
      '$HOME/.config/opencode/opencode.json',
    ],
    authHint: 'Run `opencode auth login` or configure a provider key on the host.',
    installHint: 'curl -fsSL https://opencode.ai/install | bash',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: [],
      permissionModes: ['read-only', 'auto-edit'],
      acpNative: false,
      resumeSession: true,
      steer: false,
      approvals: false,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/init',
          description: 'Initialize repository agent instructions',
          supportsInSession: false,
        },
      ],
    },
  },
  'qwen-code': {
    id: 'qwen-code',
    displayName: 'Qwen Code',
    defaultBinary: 'qwen',
    binaryCandidates: ['qwen', 'qwen-code'],
    versionArgs: ['--version'],
    authEnvVars: ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY', 'QWEN_API_KEY'],
    authConfigPaths: ['$HOME/.qwen/oauth_creds.json', '$HOME/.qwen/settings.json'],
    authHint: 'Run `qwen` to sign in or set DASHSCOPE_API_KEY on the host.',
    installHint: 'npm install -g @qwen-code/qwen-code',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: [],
      permissionModes: ['read-only', 'auto-edit', 'plan'],
      acpNative: false,
      resumeSession: true,
      steer: false,
      approvals: false,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/help',
          description: 'List available Qwen Code commands',
          supportsInSession: false,
        },
      ],
    },
  },
  acp: {
    id: 'acp',
    displayName: 'Custom ACP Agent',
    defaultBinary: '',
    binaryCandidates: [],
    versionArgs: ['--version'],
    authEnvVars: [],
    authConfigPaths: [],
    authHint: 'Provide an executable ACP-compatible command installed on the SSH host.',
    installHint: 'Configure any Agent Client Protocol (ACP) stdio agent command.',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: [],
      permissionModes: ['ask'],
      acpNative: true,
      resumeSession: true,
      steer: false,
      approvals: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [],
    },
  },
};

export function isCodingAgentEngineId(value: string): value is SshCodingAgentEngineId {
  return Object.prototype.hasOwnProperty.call(ENGINE_CATALOG, value);
}

export function getEngineDescriptor(engineId: SshCodingAgentEngineId): EngineDescriptor {
  return ENGINE_CATALOG[engineId];
}

export function listEngineSummaries(): readonly SshCodingAgentEngineSummary[] {
  return SSH_CODING_AGENT_ENGINE_IDS.map((id) => {
    const entry = ENGINE_CATALOG[id];
    return {
      id: entry.id,
      displayName: entry.displayName,
      defaultBinary: entry.defaultBinary,
      authHint: entry.authHint,
      installHint: entry.installHint,
      capabilities: entry.capabilities,
    };
  });
}

export function validatePermissionMode(
  engineId: SshCodingAgentEngineId,
  mode: SshCodingAgentPermissionMode,
): SshCodingAgentPermissionMode {
  if (!getEngineDescriptor(engineId).capabilities.permissionModes.includes(mode)) {
    throw new Error('Unsupported permission mode');
  }
  return mode;
}

/** Only advertise modes that can be applied by the selected transport. */
export function mapPermissionModeToEngineFlags(
  engineId: SshCodingAgentEngineId,
  mode: SshCodingAgentPermissionMode,
): readonly string[] {
  validatePermissionMode(engineId, mode);
  switch (engineId) {
    case 'claude-code':
      if (mode === 'read-only')
        return ['--permission-mode', 'plan', '--disallowedTools', 'Edit,Write,Bash'];
      return ['--permission-mode', mode === 'auto-edit' ? 'acceptEdits' : 'plan'];
    case 'codex':
      return [
        '--sandbox',
        mode === 'auto-edit' ? 'workspace-write' : 'read-only',
        '-c',
        'approval_policy="never"',
      ];
    case 'gemini-cli':
      return ['--approval-mode', mode === 'auto-edit' ? 'auto_edit' : 'plan'];
    case 'qwen-code':
      return ['--approval-mode', mode === 'auto-edit' ? 'auto-edit' : 'plan'];
    case 'opencode':
    case 'acp':
      return [];
  }
}

/** Maps Cherry Mobile's normalized reasoning effort onto engine-specific CLI flags. */
export function mapReasoningEffortToEngineFlags(
  engineId: SshCodingAgentEngineId,
  effort: SshCodingAgentReasoningEffort | undefined,
): readonly string[] {
  if (!effort) return [];
  switch (engineId) {
    case 'claude-code':
      return ['--effort', effort];
    case 'codex':
      return ['-c', `model_reasoning_effort=${effort === 'max' ? 'xhigh' : effort}`];
    case 'gemini-cli':
    case 'opencode':
    case 'qwen-code':
    case 'acp':
      return [];
  }
}

export type BuildEngineTurnArgvOptions = {
  engineId: SshCodingAgentEngineId;
  prompt: string;
  permissionMode: SshCodingAgentPermissionMode;
  reasoningEffort?: SshCodingAgentReasoningEffort;
  externalSessionId?: string;
  binaryPath?: string;
  customAcpArgv?: readonly string[];
};

const PROMPT_SLOT_SENTINEL = Symbol('PROMPT_SLOT');

function buildEngineTurnParts(
  options: Omit<BuildEngineTurnArgvOptions, 'prompt'>,
): readonly (string | typeof PROMPT_SLOT_SENTINEL)[] {
  const {
    engineId,
    permissionMode,
    reasoningEffort,
    externalSessionId,
    binaryPath,
    customAcpArgv,
  } = options;
  const descriptor = ENGINE_CATALOG[engineId];
  const permissionFlags = mapPermissionModeToEngineFlags(engineId, permissionMode);
  const effortFlags = mapReasoningEffortToEngineFlags(engineId, reasoningEffort);
  const safeExternalSessionId =
    engineId !== 'acp' && externalSessionId
      ? validateSafeExternalSessionId(externalSessionId)
      : undefined;
  const resolveBinary = () =>
    binaryPath?.trim() ? validateSafeBinaryPath(binaryPath) : descriptor.defaultBinary;

  switch (engineId) {
    case 'claude-code':
      return [
        resolveBinary(),
        '-p',
        PROMPT_SLOT_SENTINEL,
        '--output-format',
        'stream-json',
        '--verbose',
        ...(safeExternalSessionId ? ['--resume', safeExternalSessionId] : []),
        ...permissionFlags,
        ...effortFlags,
      ];
    case 'codex':
      return [
        resolveBinary(),
        'exec',
        '--json',
        ...permissionFlags,
        ...effortFlags,
        ...(safeExternalSessionId ? ['resume', safeExternalSessionId] : []),
        '--',
        PROMPT_SLOT_SENTINEL,
      ];
    case 'gemini-cli':
      return [
        resolveBinary(),
        '-p',
        PROMPT_SLOT_SENTINEL,
        '--output-format',
        'stream-json',
        ...(safeExternalSessionId ? ['--resume', safeExternalSessionId] : []),
        ...permissionFlags,
      ];
    case 'opencode': {
      const permission = JSON.stringify({
        '*': 'deny',
        bash: 'deny',
        task: 'deny',
        external_directory: 'deny',
        read: { '*': 'allow', '*.env': 'deny', '*.env.*': 'deny', '*.env.example': 'allow' },
        glob: 'allow',
        grep: 'allow',
        list: 'allow',
        edit: permissionMode === 'auto-edit' ? 'allow' : 'deny',
      });
      return [
        'env',
        `OPENCODE_PERMISSION=${permission}`,
        resolveBinary(),
        'run',
        '--format',
        'json',
        ...(safeExternalSessionId ? ['--session', safeExternalSessionId] : []),
        '--',
        PROMPT_SLOT_SENTINEL,
      ];
    }
    case 'qwen-code':
      return [
        resolveBinary(),
        '-p',
        PROMPT_SLOT_SENTINEL,
        '--output-format',
        'stream-json',
        ...(safeExternalSessionId ? ['--resume', safeExternalSessionId] : []),
        ...permissionFlags,
      ];
    case 'acp':
      return validateCustomAcpArgv(customAcpArgv ?? []);
  }
}

/**
 * Builds an argv vector for one supervised non-interactive turn or ACP bridge invocation.
 * Every element is kept separate so callers escape each argument without shell expansion.
 */
export function buildEngineTurnArgv(options: BuildEngineTurnArgvOptions): readonly string[] {
  return buildEngineTurnParts(options).map((part) =>
    part === PROMPT_SLOT_SENTINEL ? options.prompt : part,
  );
}

/**
 * Builds a POSIX shell command fragment that reads the turn prompt from a double-quoted
 * `$PROMPT` shell variable (populated from stdin) while single-quote-escaping every fixed token.
 */
export function buildEngineTurnShellCommand(
  options: Omit<BuildEngineTurnArgvOptions, 'prompt'>,
): string {
  return buildEngineTurnParts(options)
    .map((part) => (part === PROMPT_SLOT_SENTINEL ? '"$PROMPT"' : escapePosixShellArg(part)))
    .join(' ');
}
