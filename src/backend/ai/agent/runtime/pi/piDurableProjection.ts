import type { AssistantMessage, ToolResultMessage, Usage } from '@earendil-works/pi-ai';
import {
  ToolResultEntry,
  type EntryRecord,
  type JsonObject,
  type SubmissionRecord,
} from '@earendil-works/pi-durable';
import { CODEMODE_TOOL_NAME } from '@earendil-works/pi-durable/codemode';
import { TOOL_SEARCH_TOOL_NAME } from '@earendil-works/pi-durable/tool-search';
import { z } from 'zod';

import { McpAppReferenceSchema } from '@/shared/contracts/mcpApp';
import { McpModelContentSchema, McpResultSourceSchema } from '@/shared/contracts/mcpContent';
import { createTextPreview } from '@/shared/utils/textPreview';

import {
  DURABLE_IMAGE_TOOL_NAME,
  type RuntimeDurableSubmission,
  type RuntimeDurableToolBlueprint,
  type RuntimeDurableTurn,
  type RuntimeLane,
} from '../durableTypes';
import { RuntimeJsonValueSchema, RuntimeOptionsSchema } from '../runtimeSchemas';
import {
  createDeniedToolResult,
  createErrorToolResult,
  createInterruptedToolResult,
} from '../toolResults';
import type {
  RuntimeError,
  RuntimeJsonValue,
  RuntimeOutputPart,
  RuntimeTool,
  RuntimeToolInputPreview,
  RuntimeToolProgress,
  RuntimeUsage,
} from '../types';
import { PiCodemodeArtifactsEntry } from './piCodemodeFiles';
import { PiCodemodeMcpResultEntry } from './piCodemodeResults';
import { readPiCompactionFailure } from './piCompaction';
import { readPiTerminalError } from './piModelError';
import { applyPiReplyEdits, PI_REPLY_EDIT_KIND } from './piReplyEditing';
import { readPiWebResult } from './PiWebResponse';
import { PI_WEB_FAILURE_GROUP } from './piWebTools';

/** The JavaScript capability. Code Mode is its only executor and inherits its approval setting. */
export const PI_SCRIPT_CAPABILITY_NAME = 'run_js';

const ToolRefSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('builtin'), capabilityId: z.string().min(1) }),
  z.object({
    source: z.literal('mcp'),
    serverId: z.string().min(1),
    rawToolName: z.string().min(1),
  }),
]);

const piToolBlueprintShape = {
  ref: ToolRefSchema,
  providerName: z.string().min(1),
  displayName: z.string(),
  description: z.string(),
  inputSchema: RuntimeJsonValueSchema,
  outputSchema: RuntimeJsonValueSchema.optional(),
  inputPreview: z.object({ textField: z.string(), nameField: z.string().optional() }).optional(),
  executionSettingsKey: z.string().optional(),
  approval: z.enum(['auto', 'ask', 'deny']),
  effect: z.enum(['read', 'write']).optional(),
  failureGroup: z.string().optional(),
  autoApprovalEligible: z.boolean().optional(),
  deferred: z.boolean().optional(),
} satisfies {
  [Key in keyof RuntimeDurableToolBlueprint]-?: z.ZodType<RuntimeDurableToolBlueprint[Key]>;
};

export const PiToolBlueprintSchema = z.object(piToolBlueprintShape);

const WebToolRouteSchema = z.enum(['client', 'server', 'none']);

export const PiConfigurationSchema = z
  .object({
    version: z.union([z.literal(1), z.literal(2)]),
    kind: z.enum(['language', 'image']).default('language'),
    model: z.object({ providerId: z.string().min(1), modelId: z.string().min(1) }),
    instructions: z.string(),
    initialInstructions: z
      .array(z.object({ key: z.string().min(1).max(256), text: z.string().min(1).max(128_000) }))
      .max(64)
      .default([]),
    options: RuntimeOptionsSchema,
    tools: z.array(PiToolBlueprintSchema),
    mcpNamespaces: z
      .array(
        z.object({
          serverId: z.string().min(1),
          name: z.string().min(1),
          description: z.string(),
          instructions: z.string().optional(),
        }),
      )
      .optional(),
    compaction: z.object({ enabled: z.boolean().optional() }).optional(),
    webTools: z
      .object({
        modelTools: z.enum(['preferred', 'fallback', 'disabled']).optional(),
        modelToolsPreferred: z.boolean().optional(),
        clientSearchAvailable: z.boolean(),
        clientFetchAvailable: z.boolean(),
      })
      .transform(({ modelTools, modelToolsPreferred, ...readiness }) => ({
        modelTools: modelTools ?? (modelToolsPreferred === false ? 'fallback' : 'preferred'),
        ...readiness,
      }))
      .optional(),
    /** Selected with the configuration, so queued, retried and recovered requests share one route. */
    webRoutes: z
      .object({
        search: WebToolRouteSchema,
        fetch: WebToolRouteSchema,
        nativeFailureGroup: z.string().optional(),
      })
      .optional(),
  })
  .transform(({ version, ...configuration }) => ({
    ...configuration,
    version: 2 as const,
    // Released v1 configurations included this Host-owned block before the language rules.
    // Replace only its first occurrence; an Agent's own instructions may quote the same text.
    instructions:
      version === 1 && configuration.instructions.startsWith('# Cherry Studio Mobile Runtime\n\n')
        ? configuration.instructions.replace(
            /\n\n## Current Date\n\nThe current local date is `\d{4}-\d{2}-\d{2}`\.(?=\n\n## Response Language\n)/,
            '',
          )
        : configuration.instructions,
  }));

const PiSubmissionSchema = z.object({
  kind: z.literal('cherry.input'),
  version: z.literal(1),
  requestId: z.string().min(1),
  turnId: z.string().min(1),
  userMessageId: z.string().min(1),
  assistantMessageId: z.string().min(1),
  createdAt: z.number().finite().nonnegative(),
  hasRetainedOutput: z.boolean().optional(),
  metadata: z.record(z.string(), RuntimeJsonValueSchema),
  tools: z.array(PiToolBlueprintSchema),
});
export type PiStoredSubmission = z.infer<typeof PiSubmissionSchema>;
export type PiStoredConfiguration = z.infer<typeof PiConfigurationSchema>;

const ErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
  origin: z.enum(['provider', 'runtime', 'host', 'tool']).optional(),
  name: z.string().optional(),
  context: z
    .object({
      statusCode: z.number().optional(),
      providerId: z.string().optional(),
      modelId: z.string().optional(),
      finishReason: z.string().optional(),
      responseBody: z.string().optional(),
    })
    .optional(),
});
const OutputSchema = z.object({
  mcpSource: McpResultSourceSchema.optional(),
  mcpApp: McpAppReferenceSchema.optional(),
  modelContent: McpModelContentSchema.optional(),
  value: RuntimeJsonValueSchema,
  modelValue: RuntimeJsonValueSchema.optional(),
  artifacts: z.array(
    z.object({
      ref: z.object({ kind: z.literal('managed-file'), fileEntryId: z.string() }),
      mediaType: z.string(),
      name: z.string(),
      kind: z.enum(['created', 'derived']),
    }),
  ),
  failure: z.object({ error: ErrorSchema, scope: z.enum(['call', 'tool']) }).optional(),
});
const ToolDetailsSchema = z.object({
  kind: z.literal('cherry.tool-result'),
  ref: ToolRefSchema,
  providerName: z.string(),
  displayName: z.string(),
  output: OutputSchema,
  failureGroup: z.string().optional(),
  webFailureGroup: z.string().optional(),
});
const MetaDetailsSchema = z.object({
  kind: z.literal('cherry.meta-tool-result'),
  providerName: z.string(),
  displayName: z.string(),
  output: OutputSchema,
});

export function piToolBlueprint(tool: RuntimeTool): z.infer<typeof PiToolBlueprintSchema> {
  return PiToolBlueprintSchema.parse(tool);
}

export function piSubmissionMetadata(
  input: RuntimeDurableSubmission,
  tools: readonly RuntimeTool[],
): JsonObject {
  return detachedJson(
    PiSubmissionSchema.parse({
      ...input,
      kind: 'cherry.input',
      version: 1,
      tools: tools.map(piToolBlueprint),
    }),
  );
}

export function readPiSubmission(value: JsonObject | undefined): PiStoredSubmission {
  return PiSubmissionSchema.parse(value);
}

export function serializePiConfiguration(configuration: PiStoredConfiguration): JsonObject {
  const web = configuration.webTools;
  // An embedded v2 reader requires the boolean to resume work after an OTA fallback.
  // The saved routes still decide which tools that unfinished request can use.
  return detachedJson({
    ...configuration,
    ...(web && { webTools: { ...web, modelToolsPreferred: web.modelTools === 'preferred' } }),
  });
}

export function detachedJson(value: unknown): JsonObject {
  return RuntimeJsonValueSchema.parse(JSON.parse(JSON.stringify(value))) as JsonObject;
}

export function failedPiToolGroups(entries: readonly EntryRecord[]): string[] {
  const groups = new Set<string>();
  for (const entry of entries)
    for (const message of entry.model ?? []) {
      if (message.role === 'assistant') {
        const web = readPiWebResult(message);
        if (web?.failed) groups.add(web.failureGroup ?? PI_WEB_FAILURE_GROUP);
      }
      if (message.role !== 'toolResult') continue;
      const details = ToolDetailsSchema.safeParse(message.details);
      if (details.success && details.data.output.failure?.scope === 'tool') {
        const group = details.data.webFailureGroup ?? details.data.failureGroup;
        if (group) groups.add(group);
      }
    }
  return [...groups];
}

/** Native tokens include cached input in total input; keep the existing analytics convention. */
export function piDurableUsage(usage: Usage): RuntimeUsage {
  const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  return {
    inputTokens,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens || inputTokens + usage.output,
    noCacheTokens: usage.input,
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
    ...(usage.reasoning !== undefined ? { reasoningTokens: usage.reasoning } : {}),
  };
}

const ContinuationUsageSchema = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  totalTokens: z.number(),
  noCacheTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  reasoningTokens: z.number().optional(),
});
const CONTINUATION_USAGE_DIAGNOSTIC = 'cherry.continuation-usage';

/** Pi budgets context from the last request, while Cherry counts every billed continuation. */
export function withPiContinuationUsage(
  message: AssistantMessage,
  lastUsage: Usage,
): AssistantMessage {
  return {
    ...message,
    usage: lastUsage,
    diagnostics: [
      ...(message.diagnostics ?? []),
      {
        type: CONTINUATION_USAGE_DIAGNOSTIC,
        timestamp: Date.now(),
        details: piDurableUsage(message.usage) as JsonObject,
      },
    ],
  };
}

function responseUsage(message: AssistantMessage, measured: RuntimeUsage): RuntimeUsage {
  const details = message.diagnostics?.find(
    ({ type }) => type === CONTINUATION_USAGE_DIAGNOSTIC,
  )?.details;
  const total = ContinuationUsageSchema.safeParse(details);
  return total.success ? total.data : measured;
}

/** Bound previews of growing tool inputs; completed results settle into the Cherry transcript. */
function toolInputPreview(
  fields: { textField: string; nameField?: string },
  input: unknown,
): RuntimeToolInputPreview | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const values = input as Record<string, unknown>;
  const text = values[fields.textField];
  if (typeof text !== 'string') return undefined;
  const name = fields.nameField ? values[fields.nameField] : undefined;
  return {
    ...createTextPreview(text),
    ...(typeof name === 'string' ? { name: name.slice(0, 255) } : {}),
  };
}

function hasLegacyRetainedParts(retainedParts: unknown): boolean {
  if (!Array.isArray(retainedParts)) return false;
  return retainedParts.some((part) => {
    if (typeof part !== 'object' || part === null || Array.isArray(part)) return false;
    const record = part as Record<string, unknown>;
    if (record.type === 'text' || record.type === 'reasoning') {
      return typeof record.text === 'string' && Boolean(record.text.trim());
    }
    return (
      typeof record.type === 'string' && record.type !== 'data-error' && record.type !== 'error'
    );
  });
}

type ToolPart = Extract<RuntimeOutputPart, { type: 'tool' }>;
type ToolCall = Extract<AssistantMessage['content'][number], { type: 'toolCall' }>;

// Keep only facts derived from committed messages here. Tool status, approval, and merged
// reasoning depend on the current observation and are assembled into fresh parts below.
const committedAssistants = new WeakMap<AssistantMessage, ReturnType<typeof prepareAssistant>>();
const committedInputs = new WeakMap<ToolCall, Map<unknown, RuntimeJsonValue>>();
const committedResults = new WeakMap<
  EntryRecord,
  WeakMap<ToolResultMessage, ReturnType<typeof prepareToolResult>>
>();
const committedMcpOutputs = new WeakMap<EntryRecord, z.infer<typeof OutputSchema>>();

function prepareAssistant(message: AssistantMessage) {
  const measured = piDurableUsage(message.usage);
  const terminalError = readPiTerminalError(message);
  const web = readPiWebResult(message);
  const blocks: (
    | { type: 'text'; index: number; text: string }
    | { type: 'thinking'; index: number; text: string; hasText: boolean }
    | { type: 'toolCall'; index: number; call: ToolCall }
  )[] = [];
  message.content.forEach((block, index) => {
    if (index === web?.replayIndex) return;
    if (block.type === 'text') {
      const text = web?.texts.find((item) => item.contentIndex === index)?.text ?? block.text;
      const previous = blocks.at(-1);
      // Anthropic splits one answer at every citation; the fragments are a single paragraph flow.
      if (message.api === 'anthropic-messages' && previous?.type === 'text') previous.text += text;
      else blocks.push({ type: 'text', index, text });
    } else if (block.type === 'thinking') {
      blocks.push({
        type: 'thinking',
        index,
        text: block.thinking,
        hasText: Boolean(block.thinking.trim()),
      });
    } else {
      blocks.push({ type: 'toolCall', index, call: block });
    }
  });
  return {
    blocks,
    terminalError,
    web,
    measured,
    billed: responseUsage(message, measured),
  };
}

function committedAssistant(message: AssistantMessage) {
  let prepared = committedAssistants.get(message);
  if (!prepared) {
    prepared = prepareAssistant(message);
    committedAssistants.set(message, prepared);
  }
  return prepared;
}

function committedInput(block: ToolCall, args: unknown) {
  let inputs = committedInputs.get(block);
  if (!inputs) {
    inputs = new Map();
    committedInputs.set(block, inputs);
  }
  if (inputs.has(args)) return inputs.get(args)!;
  const input = RuntimeJsonValueSchema.parse(args);
  inputs.set(args, input);
  return input;
}

function prepareToolResult(entry: EntryRecord, message: ToolResultMessage) {
  const details = ToolDetailsSchema.safeParse(message.details);
  const meta = details.success ? undefined : MetaDetailsSchema.safeParse(message.details);
  const binding = details.success ? details.data : undefined;
  const output = binding?.output ?? (meta?.success ? meta.data.output : undefined);
  const diagnostics = ToolResultEntry.is(entry) ? entry.data.diagnostics : [];
  const diagnostic = diagnostics.find((item) => item.severity === 'error');
  // A failed script or other result without a diagnostic gives its reason in its own text.
  const text = message.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n');
  const reason =
    diagnostic?.message ??
    (message.isError && text ? createTextPreview(text).text : 'The tool did not complete.');
  let searchValue: RuntimeJsonValue | undefined;
  return {
    binding,
    output,
    diagnostic,
    reason,
    fallbackValue(providerName: string) {
      if (providerName !== TOOL_SEARCH_TOOL_NAME || message.details === undefined) return text;
      if (searchValue === undefined) searchValue = RuntimeJsonValueSchema.parse(message.details);
      return searchValue;
    },
  };
}

function committedToolResult(entry: EntryRecord, message: ToolResultMessage) {
  let results = committedResults.get(entry);
  if (!results) {
    results = new WeakMap();
    committedResults.set(entry, results);
  }
  let result = results.get(message);
  if (!result) {
    result = prepareToolResult(entry, message);
    results.set(message, result);
  }
  return result;
}

export function projectPiTurn(options: {
  lane: RuntimeLane;
  record: SubmissionRecord;
  metadata: JsonObject | undefined;
  /** Pre-validated submission metadata owned by the caller to avoid repeated schema parsing. */
  stored?: PiStoredSubmission;
  entries: readonly EntryRecord[];
  partial?: AssistantMessage;
  partialId?: string;
  active?: boolean;
  continued?: boolean;
  /** Active observations carry reasoning status; explicit detail reads retain the full text. */
  fullReasoning?: boolean;
  inherited?: boolean;
  toolStates?: ReadonlyMap<string, 'running' | 'input-available' | 'interrupted'>;
  approvalIds?: ReadonlyMap<string, string>;
  nestedTools?: ReadonlyMap<
    string,
    { parentCallId: string } & Omit<RuntimeToolProgress['calls'][number], 'id'>
  >;
}): RuntimeDurableTurn {
  const stored = options.stored ?? readPiSubmission(options.metadata);
  const { record } = options;
  const entries = applyPiReplyEdits(options.entries);
  const parts: RuntimeOutputPart[] = [];
  const toolsByCall = new Map<string, ToolPart>();
  const usage: RuntimeUsage = {};
  let error: RuntimeError | null = null;
  let updatedAt = stored.createdAt;
  let contextTokens: number | undefined;
  let startedAt: number | undefined;
  let endedAt: number | undefined;
  const toolTimes: NonNullable<RuntimeDurableTurn['timing']>['tools'][number][] = [];

  function appendThinking(id: string, text: string, hasText: boolean, state: 'streaming' | 'done') {
    const statusOnly = options.active && !options.fullReasoning;
    const previous = parts.at(-1);
    // Adjacent summaries remain one phase, including across provider retries.
    // Keep a growing phase visible even before its first readable summary arrives.
    if (previous?.type === 'reasoning') {
      if (statusOnly) previous.hasText = previous.hasText || hasText;
      else if (hasText) previous.text = `${previous.text}\n\n${text}`;
      previous.state = state;
    } else if (hasText || state === 'streaming') {
      parts.push({
        id,
        type: 'reasoning',
        text: statusOnly ? '' : text,
        ...(statusOnly ? { hasText } : {}),
        state,
      });
    }
  }

  function appendToolCall(id: string, call: ToolCall, streaming: boolean) {
    const binding = stored.tools.find(
      (tool) =>
        tool.providerName ===
        (call.name === CODEMODE_TOOL_NAME ? PI_SCRIPT_CAPABILITY_NAME : call.name),
    );
    const target =
      call.name === 'tool_call' && typeof call.arguments.name === 'string'
        ? stored.tools.find(
            (tool) => tool.ref.source === 'mcp' && tool.providerName === call.arguments.name,
          )
        : binding;
    const args =
      target && call.name === 'tool_call' ? (call.arguments.params ?? null) : call.arguments;
    // A growing file body streams as a bounded preview instead of its full partial input.
    const inputPreview =
      streaming && target?.inputPreview ? toolInputPreview(target.inputPreview, args) : undefined;
    const approvalId = !streaming && options.active ? options.approvalIds?.get(call.id) : undefined;
    const part: ToolPart = {
      id,
      type: 'tool',
      toolCallId: call.id,
      toolRef: target?.ref ?? { source: 'meta', name: call.name },
      // Code Mode keeps its own name so the transcript tells it from stored run_js results.
      providerName:
        call.name === CODEMODE_TOOL_NAME ? call.name : (target?.providerName ?? call.name),
      displayName: target?.displayName ?? call.name,
      state: streaming
        ? 'input-streaming'
        : approvalId
          ? 'awaiting-approval'
          : (options.toolStates?.get(call.id) ?? 'input-available'),
      ...(approvalId ? { approvalId } : {}),
      ...(inputPreview
        ? { inputPreview }
        : { input: streaming ? RuntimeJsonValueSchema.parse(args) : committedInput(call, args) }),
    };
    parts.push(part);
    toolsByCall.set(call.id, part);
    if (options.active && options.nestedTools) {
      const calls: RuntimeToolProgress['calls'] = [...options.nestedTools].flatMap(
        ([callId, nested]) => {
          if (nested.parentCallId !== call.id) return [];
          const tool = stored.tools.find((item) => item.providerName === nested.name);
          return [
            {
              id: callId,
              name: nested.name,
              // The client translates built-in names; an MCP alias needs its display name.
              ...(tool?.ref.source === 'mcp' ? { title: tool.displayName } : {}),
              args: nested.args,
              status: nested.status,
            },
          ];
        },
      );
      if (calls.length) part.progress = { calls };
    }
    if (part.state === 'interrupted')
      part.output = createInterruptedToolResult('The tool ended without a confirmed result.');
  }

  function assistant(message: AssistantMessage, prefix: string, streaming: boolean) {
    updatedAt = Math.max(updatedAt, message.timestamp);
    // A response's timestamp is its request start; its duration ends it.
    startedAt = Math.min(startedAt ?? message.timestamp, message.timestamp);
    endedAt = Math.max(endedAt ?? 0, message.timestamp + (message.durationMs ?? 0));
    const prepared = streaming ? undefined : committedAssistant(message);
    const terminalError = prepared ? prepared.terminalError : readPiTerminalError(message);
    const web = prepared ? prepared.web : readPiWebResult(message);
    if (prepared) {
      const { measured, billed } = prepared;
      if ((measured.inputTokens ?? 0) > 0) contextTokens = measured.inputTokens;
      for (const key of Object.keys(billed) as (keyof RuntimeUsage)[])
        usage[key] = (usage[key] ?? 0) + (billed[key] ?? 0);
    }
    // A later provider attempt owns the final outcome, including recovery after an error.
    error = terminalError ?? null;
    if (terminalError) {
      const imageTool =
        message.api === 'cherry-image'
          ? parts.findLast(
              (part) => part.type === 'tool' && part.providerName === DURABLE_IMAGE_TOOL_NAME,
            )
          : undefined;
      // The image scheduling message carries no new provider response. Its tool receipt owns
      // the failure shown by the Host, including explicit-user-retry eligibility.
      error = (imageTool?.type === 'tool' ? imageTool.error : undefined) ?? terminalError;
    }
    if (prepared) {
      for (const block of prepared.blocks) {
        const id = `${prefix}:block:${block.index}`;
        if (block.type === 'text') {
          parts.push({ id, type: 'text', text: block.text, state: 'done' });
        } else if (block.type === 'thinking') {
          appendThinking(id, block.text, block.hasText, 'done');
        } else {
          appendToolCall(id, block.call, false);
        }
      }
    } else {
      // Anthropic splits one answer at every citation; the fragments are a single paragraph flow.
      const mergeText = message.api === 'anthropic-messages';
      let answer: Extract<RuntimeOutputPart, { text: string }> | undefined;
      message.content.forEach((block, index) => {
        if (index === web?.replayIndex) return;
        const id = `${prefix}:block:${index}`;
        if (block.type === 'text') {
          const text = web?.texts.find((item) => item.contentIndex === index)?.text ?? block.text;
          if (answer) answer.text += text;
          else {
            const part = { id, type: 'text', text, state: 'streaming' } as const;
            parts.push(part);
            if (mergeText) answer = part;
          }
          return;
        }
        answer = undefined;
        if (block.type === 'thinking') {
          const state = index === message.content.length - 1 ? 'streaming' : 'done';
          appendThinking(id, block.thinking, Boolean(block.thinking.trim()), state);
        } else {
          appendToolCall(id, block, true);
        }
      });
    }
    if (!web) return;
    for (const source of web.sources)
      parts.push({ id: `${prefix}:source:${source.sourceId}`, type: 'source-url', ...source });
    if (web.suggestions)
      parts.push({
        id: `${prefix}:search-suggestions`,
        type: 'data-search-suggestions',
        data: { html: web.suggestions },
      });
    if (web.failed)
      parts.push({
        id: `${prefix}:web-error`,
        type: 'error',
        error: {
          code: 'web_lookup_failed',
          message: 'The provider could not complete a web lookup.',
          retryable: false,
          origin: 'tool',
        },
      });
  }

  function toolResult(entry: EntryRecord, message: ToolResultMessage) {
    const part = toolsByCall.get(message.toolCallId);
    if (!part) return;
    updatedAt = Math.max(updatedAt, message.timestamp);
    endedAt = Math.max(endedAt ?? 0, message.timestamp);
    if (message.durationMs !== undefined)
      toolTimes.push({
        toolCallId: message.toolCallId,
        toolName: part.providerName,
        startedAt: message.timestamp - message.durationMs,
        completedAt: message.timestamp,
      });
    delete part.progress;
    const { binding, output, diagnostic, reason, fallbackValue } = committedToolResult(
      entry,
      message,
    );
    if (binding)
      Object.assign(part, {
        toolRef: binding.ref,
        providerName: binding.providerName,
        displayName: binding.displayName,
      });
    if (diagnostic?.code === 'interrupted' || diagnostic?.code === 'aborted') {
      part.state = 'interrupted';
      part.output = createInterruptedToolResult(reason);
    } else if (diagnostic?.code === 'blocked') {
      part.state = 'denied';
      part.output = createDeniedToolResult(reason);
    } else if (message.isError || output?.failure) {
      const failure = output?.failure?.error ?? {
        code: diagnostic?.code ?? 'tool_execution_error',
        message: reason,
        retryable: false,
        origin: 'tool' as const,
      };
      part.state = 'error';
      part.error = failure;
      // A result that failed without the application's failure envelope, such as a failed
      // script, still carries display details; the error contract admits only the error.
      part.output = output?.failure ? output : createErrorToolResult(failure);
    } else {
      part.state = 'output-available';
      part.output = output ?? {
        value: fallbackValue(part.providerName),
        artifacts: [],
      };
    }
    for (const artifact of part.output.artifacts)
      parts.push({
        id: `pi:${entry.id}:artifact:${artifact.ref.fileEntryId}`,
        type: 'file',
        ref: artifact.ref,
        mediaType: artifact.mediaType,
        name: artifact.name,
        purpose: 'artifact',
      });
  }

  for (const entry of entries) {
    if (
      PiCodemodeMcpResultEntry.is(entry) &&
      toolsByCall.has(entry.data.parentCallId) &&
      !toolsByCall.has(entry.data.callId)
    ) {
      let output = committedMcpOutputs.get(entry);
      if (!output) {
        output = OutputSchema.parse(entry.data.output);
        committedMcpOutputs.set(entry, output);
      }
      const part: ToolPart = {
        id: `pi:${entry.id}:mcp-result`,
        type: 'tool',
        toolCallId: entry.data.callId,
        ...(entry.data.parentCallId.length > 0
          ? { parentToolCallId: entry.data.parentCallId }
          : {}),
        toolRef: entry.data.ref,
        providerName: entry.data.providerName,
        displayName: entry.data.displayName,
        input: entry.data.input,
        output,
        state: output.failure ? 'error' : 'output-available',
        ...(output.failure ? { error: output.failure.error } : {}),
      };
      parts.push(part);
      toolsByCall.set(part.toolCallId, part);
    }
    for (const message of entry.model ?? []) {
      if (message.role === 'assistant') assistant(message, `pi:${entry.id}`, false);
      else if (message.role === 'toolResult') toolResult(entry, message);
    }
  }
  if (options.partial)
    assistant(options.partial, options.partialId ?? `pi:live:${record.id}`, true);
  // These verified receipts survive parent cancellation and task-document retirement. Keep the
  // interrupted tool-result contract intact while retaining its confirmed file attachments.
  const files = new Map(
    parts.flatMap((part) => (part.type === 'file' ? [[part.ref.fileEntryId, part] as const] : [])),
  );
  for (const entry of entries) {
    if (!PiCodemodeArtifactsEntry.is(entry) || !toolsByCall.has(entry.data.callId)) continue;
    for (const artifact of entry.data.artifacts) {
      const existing = files.get(artifact.ref.fileEntryId);
      if (existing) {
        existing.name = artifact.name;
        existing.mediaType = artifact.mediaType;
      } else {
        const part = {
          id: `pi:${entry.id}:artifact:${artifact.ref.fileEntryId}`,
          type: 'file' as const,
          ref: artifact.ref,
          mediaType: artifact.mediaType,
          name: artifact.name,
          purpose: 'artifact' as const,
        };
        files.set(artifact.ref.fileEntryId, part);
        parts.push(part);
      }
    }
  }
  const answerVisible =
    record.type === 'input' &&
    record.status === 'done' &&
    entries.some((entry) => entry.id === record.answer);
  const hasAssistant =
    parts.length > 0 ||
    options.active === true ||
    options.continued === true ||
    answerVisible ||
    (!options.inherited && (record.status === 'unanswered' || record.status === 'queued'));
  let status: RuntimeDurableTurn['status'];
  if (options.continued) status = error ? 'failed' : 'completed';
  else if (options.active) status = 'running';
  else if (options.inherited && !answerVisible) {
    status = hasAssistant ? 'interrupted' : 'completed';
    error = null;
  } else if (record.status === 'queued') status = 'queued';
  else if (answerVisible) {
    status = error ? 'failed' : 'completed';
  } else if (record.status === 'unanswered') {
    status =
      record.reason === 'aborted'
        ? 'cancelled'
        : /interrupt|orphan/.test(record.reason)
          ? 'interrupted'
          : 'failed';
    const compactionFailure =
      record.reason === 'model_error' ? readPiCompactionFailure(record.detail) : undefined;
    error = compactionFailure ??
      error ?? {
        code: record.reason,
        message:
          typeof record.detail === 'string'
            ? record.detail
            : 'The Agent run ended without an answer.',
        retryable: status !== 'cancelled',
        origin: 'runtime',
      };
  } else status = hasAssistant ? 'interrupted' : 'completed';
  // Validate completed turns that own an actual model answer; coalesced placeholders and retained retry prefixes stay valid.
  const hasRetainedOutput =
    stored.hasRetainedOutput ?? hasLegacyRetainedParts(stored.metadata.retainedParts);
  if (
    status === 'completed' &&
    answerVisible &&
    !hasRetainedOutput &&
    !parts.some((part) =>
      part.type === 'text' || part.type === 'reasoning'
        ? Boolean(part.text.trim() || part.hasText)
        : part.type !== 'error',
    )
  ) {
    status = 'failed';
    error = {
      code: 'invalid_response',
      message: 'The model returned an invalid response with no content.',
      retryable: true,
      origin: 'provider',
    };
  }
  // Recovery can read a terminal input whose last tool never produced a result entry. Persist a
  // terminal pair, never a tool that appears to keep running in the Cherry transcript forever.
  if (status !== 'running' && status !== 'queued')
    for (const part of parts) {
      if (part.type !== 'tool') continue;
      delete part.progress;
      if (!part.output) {
        part.state = 'interrupted';
        part.output = createInterruptedToolResult(
          error?.message ?? 'The tool ended without a confirmed result.',
        );
      }
    }
  return {
    identity: { ...options.lane, turnId: stored.turnId, requestId: stored.requestId },
    userMessageId: stored.userMessageId,
    assistantMessageId: stored.assistantMessageId,
    inputBoundary: record.entry !== undefined ? `pi:${record.entry}` : null,
    answerBoundary:
      options.continued && entries.length
        ? `pi:${entries.at(-1)!.id}`
        : answerVisible && record.type === 'input' && record.status === 'done'
          ? `pi:${entries.findLast((entry) => entry.kind === PI_REPLY_EDIT_KIND)?.id ?? record.answer}`
          : null,
    metadata: stored.metadata,
    status,
    parts,
    usage: Object.keys(usage).length ? usage : null,
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    error,
    createdAt: stored.createdAt,
    updatedAt,
    ...(startedAt !== undefined
      ? {
          timing: {
            startedAt,
            ...(status !== 'running' && status !== 'queued' && endedAt !== undefined
              ? { completedAt: Math.max(startedAt, endedAt) }
              : {}),
            tools: toolTimes,
          },
        }
      : {}),
    hasAssistant,
  };
}
