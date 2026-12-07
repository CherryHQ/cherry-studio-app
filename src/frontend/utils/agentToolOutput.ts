import type { ToolMessagePart } from '@/frontend/components/Message';
import { AgentToolResultSchema } from '@/shared/contracts/agent';

export function readToolResult(output: unknown) {
  const parsed = AgentToolResultSchema.safeParse(output);
  return parsed.success ? parsed.data : undefined;
}

/** Shared tool renderers consume the capability value, not the Runtime envelope. */
export function unwrapToolOutput(output: unknown, result: ReturnType<typeof readToolResult>) {
  return result ? result.value : output;
}

export function hydrateDeferredToolPart(
  part: ToolMessagePart,
  rawOutput: unknown,
): ToolMessagePart {
  if (part.state !== 'output-available' && part.state !== 'output-error') return part;
  const result = readToolResult(rawOutput);
  const resolvedPart = {
    ...part,
    ...(result?.mcpSource ? { mcpSource: result.mcpSource } : {}),
    ...(result?.mcpApp ? { mcpApp: result.mcpApp } : {}),
    deferredToolResult: undefined,
  };
  // The mobile detail also carries a receipt for the SDK's output-error state.
  return Object.assign(resolvedPart, { output: unwrapToolOutput(rawOutput, result) });
}
