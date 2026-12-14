import { z } from 'zod';

import { UniqueModelIdSchema } from '@/shared/data/types/model';

import { AgentMessageViewSchema } from './views';

export const SubagentCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('start'),
    description: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(32_000),
    fork: z.boolean().default(false),
    model: z.string().trim().min(1).optional(),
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
  createdAt: z.number(),
  endedAt: z.number().optional(),
  error: z.string().optional(),
  stopKey: z.string().optional(),
});
export type SubagentRun = z.infer<typeof SubagentRunSchema>;

export function isActiveSubagentRun(run: Pick<SubagentRun, 'state'>) {
  return run.state === 'running' || run.state === 'queued' || run.state === 'stopping';
}

export const SubagentTaskSchema = z.object({
  id: z.uuid(),
  parentId: z.string(),
  originId: z.string(),
  callId: z.string(),
  createdAt: z.number(),
  description: z.string(),
  fork: z.boolean(),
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
