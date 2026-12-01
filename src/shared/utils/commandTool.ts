const COMMAND_TOOL_NAMES = new Set(['bash', 'Bash', 'pwsh', 'commandExecution']);

export type ParsedCommandOutput = {
  isStructured: boolean;
  command?: string;
  exitCode?: number;
  outputText?: string;
  errorText?: string;
};

export function isCommandToolName(name: string): boolean {
  return COMMAND_TOOL_NAMES.has(name);
}

export function getCommandLanguage(toolName: string): 'bash' | 'powershell' {
  return toolName === 'pwsh' ? 'powershell' : 'bash';
}

export function readCommandInput(input: unknown): string | undefined {
  if (typeof input === 'string') return input;
  if (isRecord(input) && typeof input.command === 'string') return input.command;
  return undefined;
}

export function formatCommandPreview(command: string): string | undefined {
  const trimmed = command.trim();
  if (!trimmed) return undefined;
  const lineBreak = trimmed.search(/\r?\n/);
  return lineBreak === -1 ? trimmed : `${trimmed.slice(0, lineBreak).trimEnd()} …`;
}

export function readInlineCommandPreview(toolName: string, inputText: string): string | undefined {
  if (!isCommandToolName(toolName)) return undefined;
  try {
    const command = readCommandInput(JSON.parse(inputText));
    return command === undefined ? undefined : formatCommandPreview(command);
  } catch {
    return undefined;
  }
}

export function parseCommandOutput(output: unknown, failed?: boolean): ParsedCommandOutput {
  let raw = output;
  if (typeof output === 'string') {
    try {
      const parsed: unknown = JSON.parse(output);
      if (isStructuredCommandPayload(parsed)) raw = parsed;
    } catch {
      /* Preserve plain string output. */
    }
  }

  if (isStructuredCommandPayload(raw)) {
    const command = readCommandInput(raw);
    const exitCode = typeof raw.exitCode === 'number' ? raw.exitCode : undefined;
    const outputText =
      typeof raw.aggregatedOutput === 'string'
        ? raw.aggregatedOutput
        : typeof raw.stdout === 'string' || typeof raw.stderr === 'string'
          ? [
              typeof raw.stdout === 'string' ? raw.stdout : '',
              typeof raw.stderr === 'string' && raw.stderr ? `stderr:\n${raw.stderr}` : '',
            ]
              .filter(Boolean)
              .join('\n')
          : '';
    const errorText = readNonEmptyString(raw.error) ?? readNonEmptyString(raw.message);
    return { isStructured: true, command, exitCode, outputText, errorText };
  }

  return {
    isStructured: false,
    ...(!failed && typeof raw === 'string' ? { outputText: raw } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStructuredCommandPayload(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    (typeof value.exitCode === 'number' ||
      typeof value.aggregatedOutput === 'string' ||
      typeof value.stdout === 'string' ||
      typeof value.stderr === 'string' ||
      value.type === 'commandExecution')
  );
}

function readNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}
