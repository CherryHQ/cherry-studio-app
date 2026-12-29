import * as z from 'zod';

import type {
  AgentMemoryEntry,
  CreateAgentMemoryEntryInput,
  UpdateAgentMemoryEntryInput,
} from '@/shared/contracts/agentMemory';
import { AGENT_MEMORY_LIMITS } from '@/shared/contracts/agentMemory';

import type { RuntimeJsonValue, RuntimeTool, RuntimeToolResult } from '../../runtime';
import { toRuntimeInputSchema, toolValidationError } from '../runtimeToolSchema';

export const AGENT_MEMORY_LIST_TOOL_NAME = 'agent_memory_list';
export const AGENT_MEMORY_READ_TOOL_NAME = 'agent_memory_read';
export const AGENT_MEMORY_WRITE_TOOL_NAME = 'agent_memory_write';
export const AGENT_MEMORY_DELETE_TOOL_NAME = 'agent_memory_delete';

export type AgentMemoryToolAccess = {
  listEntries(agentId: string): Promise<readonly AgentMemoryEntry[]>;
  getEntry(agentId: string, entryId: string): Promise<AgentMemoryEntry | null>;
  createEntry(agentId: string, input: CreateAgentMemoryEntryInput): Promise<AgentMemoryEntry>;
  updateEntry(
    agentId: string,
    entryId: string,
    input: UpdateAgentMemoryEntryInput,
  ): Promise<AgentMemoryEntry>;
  deleteEntry(agentId: string, entryId: string): Promise<{ deleted: boolean }>;
};

export type AgentMemoryToolContext = {
  agentId: string;
  sessionId?: string;
  sessionTitle?: string | null;
  resolveSessionTitle?: () => Promise<string | null>;
};

const listSchema = z.strictObject({
  query: z
    .string()
    .optional()
    .describe('Optional case-insensitive substring to filter memory entries.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .optional()
    .describe('Maximum number of entries to return (default 50).'),
});

const readSchema = z.strictObject({
  entry_id: z.string().min(1).describe('ID of the memory entry to read.'),
});

const writeSchema = z.strictObject({
  content: z
    .string()
    .min(1)
    .max(AGENT_MEMORY_LIMITS.maxEntryChars)
    .describe(
      'Concise, durable preference, decision, convention, or background fact to remember for this Agent only. Never include passwords, API keys, tokens, IDs, or health data unless explicitly requested by the user.',
    ),
  entry_id: z
    .string()
    .min(1)
    .optional()
    .describe('Optional ID of an existing memory entry to update instead of creating a new one.'),
});

const deleteSchema = z.strictObject({
  entry_id: z.string().min(1).describe('ID of the memory entry to delete permanently.'),
});

function toolResult(value: RuntimeJsonValue): RuntimeToolResult {
  return { value, artifacts: [] };
}

function serializeEntry(entry: AgentMemoryEntry): RuntimeJsonValue {
  const source: RuntimeJsonValue =
    entry.source.kind === 'session'
      ? {
          kind: 'session',
          sessionId: entry.source.sessionId,
          sessionTitle: entry.source.sessionTitle,
        }
      : { kind: 'manual' };
  return {
    id: entry.id,
    content: entry.content,
    source,
    createdAt: new Date(entry.createdAt).toISOString(),
    updatedAt: new Date(entry.updatedAt).toISOString(),
    sensitive: entry.sensitive,
  };
}

function buildMemoryTool<TSchema extends z.ZodType>(options: {
  name:
    | typeof AGENT_MEMORY_LIST_TOOL_NAME
    | typeof AGENT_MEMORY_READ_TOOL_NAME
    | typeof AGENT_MEMORY_WRITE_TOOL_NAME
    | typeof AGENT_MEMORY_DELETE_TOOL_NAME;
  description: string;
  schema: TSchema;
  approval: 'auto' | 'ask';
  effect: 'read' | 'write';
  autoApprovalEligible?: boolean;
  execute: (args: z.infer<TSchema>) => Promise<RuntimeToolResult>;
}): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: options.name },
    providerName: options.name,
    displayName: options.name,
    description: options.description,
    inputSchema: toRuntimeInputSchema(options.schema),
    approval: options.approval,
    effect: options.effect,
    ...(options.autoApprovalEligible === false ? { autoApprovalEligible: false } : {}),
    async execute(call) {
      const parsed = options.schema.safeParse(call.input);
      if (!parsed.success) {
        return toolResult({ status: 'error', message: toolValidationError(parsed.error) });
      }
      return options.execute(parsed.data);
    },
  };
}

/**
 * Per-Agent private memory tools. `agentId`, `sessionId`, `sessionTitle`, and timestamps
 * are always bound by the Host and never accepted from model arguments.
 */
export function createAgentMemoryTools(
  store: AgentMemoryToolAccess,
  context: AgentMemoryToolContext,
): RuntimeTool[] {
  return [
    buildMemoryTool({
      name: AGENT_MEMORY_LIST_TOOL_NAME,
      description:
        'List private long-term memory entries belonging only to this Agent. Separate from the current conversation compaction summary.',
      schema: listSchema,
      approval: 'auto',
      effect: 'read',
      async execute(args) {
        const all = await store.listEntries(context.agentId);
        const normalizedQuery = args.query?.trim().toLowerCase();
        const filtered = normalizedQuery
          ? all.filter((entry) => entry.content.toLowerCase().includes(normalizedQuery))
          : all;
        const limit = args.limit ?? 50;
        const entries = filtered.slice(0, limit).map(serializeEntry);
        return toolResult({
          total: filtered.length,
          count: entries.length,
          entries,
        });
      },
    }),
    buildMemoryTool({
      name: AGENT_MEMORY_READ_TOOL_NAME,
      description: 'Read one private long-term memory entry by ID for this Agent only.',
      schema: readSchema,
      approval: 'auto',
      effect: 'read',
      async execute(args) {
        const entry = await store.getEntry(context.agentId, args.entry_id);
        if (!entry) {
          return toolResult({ found: false, entryId: args.entry_id, entry: null });
        }
        return toolResult({ found: true, entry: serializeEntry(entry) });
      },
    }),
    buildMemoryTool({
      name: AGENT_MEMORY_WRITE_TOOL_NAME,
      description:
        'Save or update a durable preference, convention, decision, or recurring fact in this Agent private long-term memory (shared across sessions of this Agent only). Always asks the user for explicit approval before writing. Never propose saving sensitive secrets, passwords, API keys, tokens, bank cards, national IDs, or medical information unless the user explicitly asks you to.',
      schema: writeSchema,
      approval: 'ask',
      autoApprovalEligible: false,
      effect: 'write',
      async execute(args) {
        if (args.entry_id) {
          const entry = await store.updateEntry(context.agentId, args.entry_id, {
            content: args.content,
          });
          return toolResult({
            status: 'saved',
            action: 'updated',
            sensitive: entry.sensitive,
            entry: serializeEntry(entry),
          });
        }
        const resolvedTitle = context.resolveSessionTitle
          ? await context.resolveSessionTitle().catch(() => context.sessionTitle ?? null)
          : (context.sessionTitle ?? null);
        const entry = await store.createEntry(context.agentId, {
          content: args.content,
          source: context.sessionId
            ? {
                kind: 'session',
                sessionId: context.sessionId,
                sessionTitle: resolvedTitle?.trim() || null,
              }
            : { kind: 'manual' },
        });
        return toolResult({
          status: 'saved',
          action: 'created',
          sensitive: entry.sensitive,
          entry: serializeEntry(entry),
        });
      },
    }),
    buildMemoryTool({
      name: AGENT_MEMORY_DELETE_TOOL_NAME,
      description:
        'Delete a private long-term memory entry belonging to this Agent. Always asks the user for explicit approval before deleting.',
      schema: deleteSchema,
      approval: 'ask',
      autoApprovalEligible: false,
      effect: 'write',
      async execute(args) {
        const result = await store.deleteEntry(context.agentId, args.entry_id);
        return toolResult({
          status: result.deleted ? 'deleted' : 'not_found',
          entryId: args.entry_id,
        });
      },
    }),
  ];
}
