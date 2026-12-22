import { z } from 'zod';

import { FileEntryIdSchema } from '@/shared/data/types/file';
import { UniqueModelIdSchema } from '@/shared/data/types/model';

import { AgentMessageViewSchema } from './views';

export const SUBAGENT_MAX_SHARED_FILES = 16;
export const SUBAGENT_MAX_PRIMED_TOOLS = 8;

export const SubagentCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('start'),
    description: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(32_000),
    fork: z.boolean().default(false),
    read_only: z.boolean().default(false),
    model: z.string().trim().min(1).optional(),
    file_entry_ids: z.array(FileEntryIdSchema).max(SUBAGENT_MAX_SHARED_FILES).optional(),
    tools: z.array(z.string().trim().min(1).max(128)).max(SUBAGENT_MAX_PRIMED_TOOLS).optional(),
  }),
  z.strictObject({
    action: z.literal('message'),
    id: z.uuid(),
    message: z.string().trim().min(1).max(32_000),
  }),
  z.strictObject({ action: z.literal('stop'), id: z.uuid() }),
  z.strictObject({ action: z.literal('retry'), id: z.uuid() }),
  z.strictObject({ action: z.literal('list') }),
]);
export type SubagentCommand = z.infer<typeof SubagentCommandSchema>;

export const SubagentRunSchema = z.object({
  originId: z.string(),
  callId: z.string(),
  workspaceFolderId: z.string().nullable().default(null),
  userId: z.uuid(),
  answerId: z.uuid(),
  /** Projected from the private answer. Absent until its reservation commits. */
  answerStatus: AgentMessageViewSchema.shape.status.optional(),
  prompt: z.string(),
  state: z.enum(['queued', 'running', 'stopping', 'stopped', 'completed', 'failed', 'interrupted']),
  error: z.string().optional(),
});
export type SubagentRun = z.infer<typeof SubagentRunSchema>;

export function isActiveSubagentRun(run: Pick<SubagentRun, 'state'>) {
  return run.state === 'running' || run.state === 'queued' || run.state === 'stopping';
}

export const SubagentDelegationSchema = z.strictObject({
  fork: z.boolean(),
  readOnly: z.boolean(),
  fileEntryIds: z.array(FileEntryIdSchema).default([]),
  primedTools: z.array(z.string().min(1)).default([]),
  inheritedFileEntryIds: z.array(FileEntryIdSchema).default([]),
  inheritedSkillIds: z.array(z.string().min(1)).default([]),
  inheritedWorkflowIds: z.array(z.string().min(1)).default([]),
});
export type SubagentDelegation = z.infer<typeof SubagentDelegationSchema>;

export const SubagentTaskSchema = z.object({
  id: z.uuid(),
  parentId: z.string(),
  originId: z.string(),
  callId: z.string(),
  description: z.string(),
  fork: z.boolean(),
  readOnly: z.boolean().default(false),
  fileEntryIds: z.array(FileEntryIdSchema).default([]),
  primedTools: z.array(z.string()).default([]),
  inheritedFileEntryIds: z.array(FileEntryIdSchema).default([]),
  inheritedSkillIds: z.array(z.string()).default([]),
  inheritedWorkflowIds: z.array(z.string()).default([]),
  modelId: UniqueModelIdSchema,
  runs: z.array(SubagentRunSchema).min(1),
});
export type SubagentTask = z.infer<typeof SubagentTaskSchema>;
export type SubagentSummary = SubagentTask & {
  waiting?: 'awaiting-approval' | 'awaiting-input';
  totalTokens: number;
  costs: { currency: string; amount: number }[];
  unpriced: boolean;
  report?: string;
  files: { fileEntryId: string; mediaType: string; filename?: string }[];
};
// The transcript only needs a live status and a durable address for opening a particular result.
export type SubagentActivity = Pick<SubagentRun, 'originId' | 'callId' | 'answerId' | 'state'> & {
  id: string;
  hasAnswer: boolean;
  description: string;
};
export interface SubagentProtocol {
  activity(parentId: string): Promise<SubagentActivity[]>;
  /** Stop only the attempt open in the detail sheet, even if this task has since been retried. */
  stopTask(parentId: string, taskId: string, answerId: string): Promise<void>;
  subscribe(listener: (parentId: string) => void): () => void;
}
