export type ParsedSwarmCommand = {
  readonly goal: string;
};

const SWARM_COMMAND_RE = /^\/swarm(?:\s+([\s\S]*))?$/i;

/**
 * Recognizes `/swarm` or `/swarm <goal>` entered in the standard chat composer.
 * Does not match prefixes like `/swarming` or `/swarm-foo`.
 */
export function parseSwarmSlashCommand(text: string): ParsedSwarmCommand | undefined {
  const trimmed = text.trim();
  const match = SWARM_COMMAND_RE.exec(trimmed);
  if (!match) return undefined;
  return {
    goal: (match[1] ?? '').trim(),
  };
}
