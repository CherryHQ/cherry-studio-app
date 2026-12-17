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
  acpArgs?: readonly string[];
  authEnvVars: readonly string[];
  authConfigPaths: readonly string[];
};

const COMMON_SLASH_COMMANDS: readonly SshCodingAgentSlashCommand[] = [
  {
    name: '/status',
    description: 'Inspect current session, model, and workspace status',
    supportsInSession: true,
  },
  {
    name: '/diff',
    description: 'Show pending file edits and repository diff',
    supportsInSession: true,
  },
  {
    name: '/compact',
    description: 'Summarize conversation history to free context window',
    supportsInSession: true,
  },
  {
    name: '/clear',
    description: 'Clear current conversation context',
    supportsInSession: true,
  },
  {
    name: '/plan',
    description: 'Switch into planning mode before editing files',
    supportsInSession: true,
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
      permissionModes: ['ask', 'auto-edit', 'plan', 'read-only'],
      acpNative: false,
      resumeSession: true,
      steer: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/model',
          description: 'Switch active Claude model',
          argumentHint: '<model>',
          supportsInSession: true,
        },
        {
          name: '/review',
          description: 'Review current changes or pull request',
          supportsInSession: true,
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
      permissionModes: ['ask', 'auto-edit', 'plan', 'read-only'],
      acpNative: false,
      resumeSession: true,
      steer: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/review',
          description: 'Run code review on the working tree',
          supportsInSession: true,
        },
        {
          name: '/model',
          description: 'Select active OpenAI Codex model',
          argumentHint: '<model>',
          supportsInSession: true,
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
    acpArgs: ['--experimental-acp'],
    authEnvVars: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    authConfigPaths: ['$HOME/.gemini/oauth_creds.json', '$HOME/.gemini/settings.json'],
    authHint: 'Run `gemini` once to authenticate or set GEMINI_API_KEY on the host.',
    installHint: 'npm install -g @google/gemini-cli',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high'],
      permissionModes: ['ask', 'auto-edit', 'plan', 'read-only'],
      acpNative: true,
      resumeSession: true,
      steer: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/memory',
          description: 'Show or refresh GEMINI.md project memory',
          supportsInSession: true,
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
    acpArgs: ['acp'],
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
      reasoningEfforts: ['low', 'medium', 'high'],
      permissionModes: ['ask', 'auto-edit', 'plan', 'read-only'],
      acpNative: true,
      resumeSession: true,
      steer: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/init',
          description: 'Initialize repository agent instructions',
          supportsInSession: true,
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
    acpArgs: ['--experimental-acp'],
    authEnvVars: ['DASHSCOPE_API_KEY', 'OPENAI_API_KEY', 'QWEN_API_KEY'],
    authConfigPaths: ['$HOME/.qwen/oauth_creds.json', '$HOME/.qwen/settings.json'],
    authHint: 'Run `qwen` to sign in or set DASHSCOPE_API_KEY on the host.',
    installHint: 'npm install -g @qwen-code/qwen-code',
    capabilities: {
      streaming: true,
      reasoning: true,
      reasoningEfforts: ['low', 'medium', 'high'],
      permissionModes: ['ask', 'auto-edit', 'plan', 'read-only'],
      acpNative: true,
      resumeSession: true,
      steer: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: [
        ...COMMON_SLASH_COMMANDS,
        {
          name: '/help',
          description: 'List available Qwen Code commands',
          supportsInSession: true,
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
      reasoningEfforts: ['low', 'medium', 'high', 'max'],
      permissionModes: ['ask', 'auto-edit', 'plan', 'read-only'],
      acpNative: true,
      resumeSession: true,
      steer: true,
      queue: true,
      cancel: true,
      fileDiffs: true,
      slashCommands: COMMON_SLASH_COMMANDS,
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

/** Maps Cherry Mobile's normalized permission mode onto each engine's native CLI flags. */
export function mapPermissionModeToEngineFlags(
  engineId: SshCodingAgentEngineId,
  mode: SshCodingAgentPermissionMode,
): readonly string[] {
  switch (engineId) {
    case 'claude-code':
      switch (mode) {
        case 'ask':
          return ['--permission-mode', 'default'];
        case 'auto-edit':
          return ['--permission-mode', 'acceptEdits'];
        case 'plan':
          return ['--permission-mode', 'plan'];
        case 'read-only':
          return ['--permission-mode', 'plan', '--disallowedTools', 'Edit,Write,Bash'];
      }
    case 'codex':
      switch (mode) {
        case 'ask':
          return ['--ask-for-approval', 'on-request'];
        case 'auto-edit':
          return ['--ask-for-approval', 'on-failure', '--sandbox', 'workspace-write'];
        case 'plan':
          return ['--ask-for-approval', 'untrusted', '--sandbox', 'read-only'];
        case 'read-only':
          return ['--ask-for-approval', 'never', '--sandbox', 'read-only'];
      }
    case 'gemini-cli':
      switch (mode) {
        case 'ask':
          return ['--approval-mode', 'default'];
        case 'auto-edit':
          return ['--approval-mode', 'auto_edit'];
        case 'plan':
        case 'read-only':
          return ['--approval-mode', 'plan'];
      }
    case 'opencode':
      return ['--permission', mode];
    case 'qwen-code':
      switch (mode) {
        case 'ask':
          return ['--approval-mode', 'default'];
        case 'auto-edit':
          return ['--approval-mode', 'auto-edit'];
        case 'plan':
        case 'read-only':
          return ['--approval-mode', 'plan'];
      }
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
  const safeExternalSessionId = externalSessionId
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
        ...(safeExternalSessionId ? ['resume', safeExternalSessionId] : []),
        '--json',
        ...permissionFlags,
        ...effortFlags,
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
    case 'opencode':
      return [
        resolveBinary(),
        'run',
        '--format',
        'json',
        ...(safeExternalSessionId ? ['--session', safeExternalSessionId] : []),
        ...permissionFlags,
        '--',
        PROMPT_SLOT_SENTINEL,
      ];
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
