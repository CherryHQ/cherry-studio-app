export const CODEX_COMMAND_TOOL_NAME = 'commandExecution';

export function readCodexCommand(input: unknown): string | undefined {
  if (typeof input === 'string') return input;
  if (input && typeof input === 'object' && 'command' in input && typeof input.command === 'string')
    return input.command;
}
