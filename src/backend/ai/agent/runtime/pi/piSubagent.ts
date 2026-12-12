import type { Context } from '@earendil-works/chord/context';
import type {
  ToolExecutionApi,
  ToolExecutionResult,
  ToolRegistration,
} from '@earendil-works/pi-durable';
import { z } from 'zod';

import {
  SubagentCommandSchema,
  type SubagentCommand,
  type SubagentSummary,
} from '@/shared/contracts/agent';

import type { RuntimeArtifact } from '../types';

type Execute = (
  command: SubagentCommand,
  api: ToolExecutionApi,
  context: Context,
) => Promise<{ result: SubagentSummary | SubagentSummary[]; artifacts: RuntimeArtifact[] }>;

const [start, message, stop, retry, list] = SubagentCommandSchema.options;
const tools = {
  start: [
    start.omit({ action: true }),
    'subagent',
    'Delegate a substantial independent task. Use parallel calls for independent work, or when asked. Give a short description in the user’s language and a complete prompt including expected result. Wait by default. Set background=true to continue now and receive a report automatically. Set fork=true to include the current history with the parent model. Otherwise the task starts fresh and model may name an enabled model. Do not delegate trivial requests or overlapping writes.',
  ],
  list: [
    list.omit({ action: true }),
    'list_subagents',
    'List tasks in this conversation and their latest status and reports. Do not poll for background results.',
  ],
  message: [
    message.omit({ action: true }),
    'message_subagent',
    'Add instructions to a running task or continue a finished task in the same context. The report arrives automatically.',
  ],
  stop: [stop.omit({ action: true }), 'stop_subagent', 'Stop one active or queued task by id.'],
  retry: [
    retry.omit({ action: true }),
    'retry_subagent',
    'Retry a failed or interrupted task by id. The report arrives automatically.',
  ],
} as const;

function receipt(task: SubagentSummary) {
  const last = task.runs.at(-1)!;
  return {
    id: task.id,
    description: task.description,
    model: task.modelId,
    state: task.waiting ?? last.state,
    background: last.background,
    totalTokens: task.totalTokens,
    ...(last.error ? { error: last.error } : {}),
    ...(task.report && last.state === 'completed' ? { report: task.report } : {}),
    files: task.files.map((file) => ({
      fileEntryId: file.fileEntryId,
      name: file.filename ?? file.fileEntryId,
    })),
  };
}

export function createPiSubagentTools(execute: Execute): ToolRegistration[] {
  return Object.entries(tools).map(([action, [schema, name, description]]): ToolRegistration => {
    const { $schema: _dialect, ...parameters } = z.toJSONSchema(schema, { io: 'input' });
    return {
      name,
      description,
      parameters,
      callers: ['model'],
      executionMode: 'parallel',
      replay: 'safe',
      async execute(args, api, context): Promise<ToolExecutionResult> {
        const command = SubagentCommandSchema.parse({ ...schema.parse(args), action });
        const { result, artifacts } = await execute(command, api, context);
        const value = Array.isArray(result) ? result.map(receipt) : receipt(result);
        return {
          output: [{ type: 'text', text: JSON.stringify(value) }],
          details: {
            kind: 'cherry.meta-tool-result',
            providerName: name,
            displayName: name,
            output: { value, artifacts },
          },
        };
      },
    };
  });
}
