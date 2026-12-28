import type { Context } from '@earendil-works/chord/context';
import {
  defineDoc,
  type HookApi,
  section,
  type ToolExecutionApi,
} from '@earendil-works/pi-durable';
import { z } from 'zod';

import type { RuntimePromptSection } from '../durableTypes';
import type { RuntimeToolResult } from '../types';

/** Shared cap covering active Skills plus built-in/plugin workflow instruction sections. */
export const MAX_TOOL_INSTRUCTION_SECTIONS = 128;

const instructionsSchema = z.strictObject({
  key: z.string().min(1).max(256),
  text: z.string().min(1).max(128_000),
});

/** Current execution only; the Host rebuilds applicable instructions for the next configuration. */
export const ToolInstructions = defineDoc<{ sections: RuntimePromptSection[] }>({
  kind: 'cherry.tool-instructions',
  version: 1,
  scope: 'conversation',
  checkpointWhen: () => true,
  history: 'latest',
  fork: 'initial',
  initial: () => ({ sections: [] }),
});

/** Native sections render committed state before every request, including after compaction/reopen. */
export const toolInstructionsSection = section(
  'cherry-tool-instructions',
  async (input, context) => {
    const document = await input.read.snapshot(ToolInstructions, input.conversationId, context);
    if (!document?.sections.length) return undefined;
    const offered = new Set(input.agent.tools.map(({ name }) => name));
    return (
      document.sections
        .filter(({ whenOffered }) => !whenOffered || whenOffered.some((name) => offered.has(name)))
        .map(({ text }) => text)
        .join('\n\n') || undefined
    );
  },
  { tag: false },
);

export async function retainToolInstructions(
  instructions: NonNullable<RuntimeToolResult['instructions']>,
  api: ToolExecutionApi,
  context: Context,
): Promise<void> {
  const parsed = instructionsSchema.parse(instructions);
  await api.commit(async (tx) => {
    const document = await tx.doc(ToolInstructions, api.conversationId);
    const sections = document.sections.filter(({ key }) => key !== parsed.key);
    sections.push(parsed);
    // Bounded independently of the compactable tool result, including concurrent tool loads.
    if (
      sections.length > MAX_TOOL_INSTRUCTION_SECTIONS ||
      sections.reduce((size, entry) => size + entry.text.length, 0) > 128_000
    )
      throw new Error('The retained tool instruction budget is full.');
    document.sections = sections;
  }, context);
}

export async function hasToolInstructions(
  key: string,
  api: HookApi,
  context: Context,
): Promise<boolean> {
  const document = await api.snapshot(ToolInstructions, api.conversationId, context);
  return document?.sections.some((section) => section.key === key) ?? false;
}
