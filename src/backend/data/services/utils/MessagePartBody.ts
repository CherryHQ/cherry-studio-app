import {
  AgentMessagePartSchema,
  AgentToolResultSchema,
  DeferredToolOutputSummarySchema,
  isDeferredToolOutput,
  type AgentMessagePart,
  type DeferredToolOutput,
} from '@/shared/contracts/agent';

export const DEFER_TOOL_OUTPUT_BYTES = 32 * 1024;
const EXEMPT_TOOL_NAMES = new Set([
  'load_skill',
  'adapt_skill',
  'load_workflow',
  'desktop_dispatch_task',
  'agent_create',
  'agent_update',
  'ask_user_question',
  'write_file',
  'edit_file',
  'transcribe_audio',
  'web_search',
  'web_fetch',
  'builtin_web_search',
  'builtin_web_search_preview',
]);

const PREVIEW_LENGTH = 512;

export function needsInlineToolOutput(part: unknown): boolean {
  const fields = record(part);
  const name = record(fields.toolRef).capabilityId ?? fields.toolName;
  return typeof name === 'string' && EXEMPT_TOOL_NAMES.has(name);
}

function isToolSearchName(value: unknown) {
  return typeof value === 'string' && value.trim().length > 0;
}

function toolPresentationFields(name: unknown, value: Record<string, unknown>) {
  if (name === 'codemode') return { hasScriptOutput: typeof value.output === 'string' };
  if (
    (name === 'read_file' || name === 'run_js' || name === 'run_office_script') &&
    value.status === 'error'
  )
    return { hasErrorMessage: typeof value.message === 'string' };
  if (name !== 'tool_search') return {};
  const count = Array.isArray(value.loaded)
    ? value.loaded.filter(isToolSearchName).length
    : Array.isArray(value.matchedNamespaces)
      ? value.matchedNamespaces.reduce<number>((total, group) => {
          const { namespace, tools } = record(group);
          return (
            total +
            (typeof namespace === 'string' && Array.isArray(tools)
              ? tools.filter((tool) => isToolSearchName(record(tool).name)).length
              : 0)
          );
        }, 0)
      : 0;
  return { toolSearchResultCount: count };
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function oversizedToolOutput(part: AgentMessagePart) {
  if (
    part.type !== 'dynamic-tool' ||
    (part.state !== 'output-available' && part.state !== 'error') ||
    part.output == null ||
    isDeferredToolOutput(part.output) ||
    needsInlineToolOutput(part)
  )
    return;

  const payload = JSON.stringify(part.output);
  const byteLength = new TextEncoder().encode(payload).length;
  if (byteLength > DEFER_TOOL_OUTPUT_BYTES) return { payload, byteLength };
}

export function extractToolOutputForStorage(
  sessionId: string,
  messageId: string,
  partId: string,
  part: AgentMessagePart,
): { storedPart: AgentMessagePart; offloadedOutputPayload: string | null } {
  const oversized = oversizedToolOutput(part);
  if (!oversized || part.type !== 'dynamic-tool')
    return { storedPart: part, offloadedOutputPayload: null };
  const { payload, byteLength } = oversized;
  const output = record(part.output);
  const value = record(output.value);
  const error = record(value.error);
  const summary = {
    ...Object.fromEntries(
      Object.entries(DeferredToolOutputSummarySchema.shape).flatMap(([key, schema]) => {
        // Copied answers group delegated attempts by task. Other tools' IDs stay offloaded.
        if (
          key === 'id' &&
          (part.toolRef.source !== 'meta' ||
            !['subagent', 'message_subagent', 'retry_subagent'].includes(part.toolRef.name))
        )
          return [];
        const field =
          key === 'error'
            ? (error.message ?? value.error ?? output.error)
            : (value[key] ?? output[key]);
        const compact = typeof field === 'string' ? field.slice(0, PREVIEW_LENGTH) : field;
        return compact !== undefined && schema.safeParse(compact).success ? [[key, compact]] : [];
      }),
    ),
    ...toolPresentationFields(part.toolName, value),
  };
  const excerpt = [output.value, value.output, value.stdout, value.text, error.message, value.error]
    .find((field): field is string => typeof field === 'string' && field.length > 0)
    ?.slice(0, PREVIEW_LENGTH);
  const fields = AgentToolResultSchema.pick({
    artifacts: true,
    mcpSource: true,
    mcpApp: true,
  }).safeParse({
    artifacts: output.artifacts,
    ...('mcpSource' in output ? { mcpSource: output.mcpSource } : {}),
    ...('mcpApp' in output ? { mcpApp: output.mcpApp } : {}),
  });
  const projected: DeferredToolOutput = {
    $deferredToolResult: {
      sessionId,
      messageId,
      toolCallId: part.toolCallId,
      partId,
      byteLength,
      ...(excerpt === undefined ? {} : { excerpt }),
    },
    ...(fields.success ? fields.data : { artifacts: [] }),
    ...(Object.keys(summary).length > 0
      ? { summary: DeferredToolOutputSummarySchema.parse(summary) }
      : {}),
  };
  return { storedPart: { ...part, output: projected }, offloadedOutputPayload: payload };
}

type PartIdentity = { sessionId: string; messageId: string; id: string; seq: number };
type StoredPart = PartIdentity & {
  type: AgentMessagePart['type'];
  storedPayload: string;
  offloadedOutputPayload: string | null;
};

export type AgentSessionPartInvariantReason =
  | 'invalid_stored_payload'
  | 'inline_oversized_output'
  | 'deferred_output_nested'
  | 'invalid_part_identity'
  | 'invalid_deferred_ownership'
  | 'invalid_json_payload'
  | 'invalid_part_sequence'
  | 'message_session_mismatch'
  | 'invalid_storage_ids'
  | 'part_id_collision'
  | 'missing_deferred_output'
  | 'incremental_seq_overlap';

export class AgentSessionPartInvariantError extends Error {
  override name = 'AgentSessionPartInvariantError';
  readonly reason?: AgentSessionPartInvariantReason;

  constructor(message?: string, reasonOrOptions?: AgentSessionPartInvariantReason | ErrorOptions) {
    if (typeof reasonOrOptions === 'string') {
      super(message);
      this.reason = reasonOrOptions;
    } else {
      super(message, reasonOrOptions);
    }
  }
}

/** The two payloads describe one part. A deferred projection can reference output already in SQLite. */
export class MessagePartBody {
  private constructor(
    readonly id: string,
    readonly seq: number,
    readonly type: AgentMessagePart['type'],
    readonly storedPayload: string,
    readonly offloadedOutputPayload: string | null,
    readonly toolCallId: string | null,
  ) {}

  static fromPart(identity: PartIdentity, part: AgentMessagePart): MessagePartBody {
    const { storedPart, offloadedOutputPayload } = extractToolOutputForStorage(
      identity.sessionId,
      identity.messageId,
      identity.id,
      part,
    );
    return MessagePartBody.create(
      {
        ...identity,
        type: part.type,
        storedPayload: JSON.stringify(storedPart),
        offloadedOutputPayload,
      },
      storedPart,
    );
  }

  static fromStoredRow(row: StoredPart): MessagePartBody {
    const parsed = AgentMessagePartSchema.safeParse(parsePayload(row.storedPayload, row.id));
    if (!parsed.success || parsed.data.type !== row.type) {
      throw new AgentSessionPartInvariantError(
        `Invalid stored payload for part ${row.id}.`,
        'invalid_stored_payload',
      );
    }
    if (oversizedToolOutput(parsed.data)) {
      throw new AgentSessionPartInvariantError(
        `Oversized output is stored inline for part ${row.id}.`,
        'inline_oversized_output',
      );
    }
    if (
      row.offloadedOutputPayload !== null &&
      isDeferredToolOutput(parsePayload(row.offloadedOutputPayload, row.id))
    ) {
      throw new AgentSessionPartInvariantError(
        `Offloaded output is itself deferred for part ${row.id}.`,
        'deferred_output_nested',
      );
    }
    return MessagePartBody.create(row, parsed.data);
  }

  private static create(row: StoredPart, part: AgentMessagePart): MessagePartBody {
    const { id, seq, type, storedPayload, offloadedOutputPayload } = row;
    if (!id || !part.id || !Number.isInteger(seq) || seq < 0) {
      throw new AgentSessionPartInvariantError(
        `Invalid ID or sequence for part ${id}.`,
        'invalid_part_identity',
      );
    }
    const toolCallId = part.type === 'dynamic-tool' ? part.toolCallId : null;
    const output = part.type === 'dynamic-tool' ? part.output : undefined;
    const ref = isDeferredToolOutput(output) ? output.$deferredToolResult : undefined;
    if (
      ref
        ? ref.sessionId !== row.sessionId ||
          ref.messageId !== row.messageId ||
          ref.partId !== id ||
          ref.toolCallId !== toolCallId
        : offloadedOutputPayload !== null || '$deferredToolResult' in record(output)
    ) {
      throw new AgentSessionPartInvariantError(
        `Invalid deferred output ownership for part ${id}.`,
        'invalid_deferred_ownership',
      );
    }
    return new MessagePartBody(id, seq, type, storedPayload, offloadedOutputPayload, toolCallId);
  }
}

function parsePayload(payload: string, id: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    throw new AgentSessionPartInvariantError(
      `Invalid JSON payload for part ${id}.`,
      'invalid_json_payload',
    );
  }
}
