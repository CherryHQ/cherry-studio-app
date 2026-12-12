import { z } from 'zod';

import { UniqueModelIdSchema } from '@/shared/data/types/model';

export const SubagentCommandSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('start'),
    description: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(32_000),
    fork: z.boolean().default(false),
    background: z.boolean().default(false),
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
  key: z.string(),
  userId: z.uuid(),
  answerId: z.uuid(),
  prompt: z.string(),
  background: z.boolean(),
  state: z.enum(['queued', 'running', 'stopping', 'stopped', 'completed', 'failed', 'interrupted']),
  createdAt: z.number(),
  endedAt: z.number().optional(),
  error: z.string().optional(),
  stopKey: z.string().optional(),
  // Allocated before admission, so recovery can recognize an already delivered report.
  delivery: z.object({ userId: z.uuid(), answerId: z.uuid(), sent: z.boolean() }).optional(),
});
export type SubagentRun = z.infer<typeof SubagentRunSchema>;

export const SubagentTaskSchema = z.object({
  id: z.uuid(),
  parentId: z.string(),
  originId: z.string(),
  callId: z.string(),
  createdAt: z.number(),
  description: z.string(),
  fork: z.boolean(),
  modelId: UniqueModelIdSchema,
  maxTurns: z.number().int().positive(),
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
export interface SubagentProtocol {
  list(parentId: string): Promise<SubagentSummary[]>;
  get(id: string): Promise<SubagentTask | null>;
  control(
    parentId: string,
    command: Exclude<SubagentCommand, { action: 'start' | 'list' }>,
  ): Promise<void>;
  subscribe(listener: () => void): () => void;
}
