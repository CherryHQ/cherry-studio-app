import * as z from 'zod';

import type { PhoneControlToolPort } from '@/backend/services/phoneControl';
import type { ActionRunProvenance } from '@/shared/utils/actionRiskPolicy';

import { raceAbort, type RuntimeModel, type RuntimeTool, type RuntimeToolResult } from '../runtime';
import { toRuntimeInputSchema } from './runtimeToolSchema';

const listInput = z.strictObject({});
const taskInput = z.strictObject({
  goal: z
    .string()
    .trim()
    .min(1)
    .max(4_000)
    .describe('The user-authorized objective and constraints.'),
  package_name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe(
      'Exact packageName returned by phone_list_apps. Supply it whenever known. Required in background mode.',
    ),
  max_steps: z
    .number()
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe('Maximum Android actions. Defaults to 12.'),
});

export function createPhoneListAppsTool(phoneControl: PhoneControlToolPort): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: 'phone_list_apps' },
    providerName: 'phone_list_apps',
    displayName: 'List Android apps',
    description:
      'List launchable Android apps with their labels and package names for Phone Control.',
    inputSchema: toRuntimeInputSchema(listInput),
    approval: 'auto',
    effect: 'read',
    autoApprovalEligible: true,
    async execute({ input, signal }) {
      const parsed = listInput.safeParse(input);
      if (!parsed.success) return failure(z.prettifyError(parsed.error));
      try {
        signal.throwIfAborted();
        const apps = await raceAbort(phoneControl.listApps(), signal);
        return { value: { status: 'ok', apps: apps.map((app) => ({ ...app })) }, artifacts: [] };
      } catch (error) {
        signal.throwIfAborted();
        return failure(error);
      }
    },
  };
}

export function createPhoneRunTaskTool(
  phoneControl: PhoneControlToolPort,
  model: RuntimeModel,
  conversationId: string | undefined,
  provenance: ActionRunProvenance,
): RuntimeTool {
  return {
    ref: { source: 'builtin', capabilityId: 'phone_run_task' },
    providerName: 'phone_run_task',
    displayName: 'Run Android phone task',
    description:
      'Operate Android apps for one explicit user-requested goal. Resolve the app with phone_list_apps and supply its packageName as package_name whenever known, always in background mode. Supports screen read-back, user takeover and sensitive-action confirmation. Returns observed progress and the final task status.',
    inputSchema: toRuntimeInputSchema(taskInput),
    approval: 'ask',
    effect: 'write',
    autoApprovalEligible: false,
    async execute({ input, signal }) {
      const parsed = taskInput.safeParse(input);
      if (!parsed.success) return failure(z.prettifyError(parsed.error));
      try {
        signal.throwIfAborted();
        const result = await phoneControl.runTask(
          {
            goal: parsed.data.goal,
            targetPackageName: parsed.data.package_name,
            maxSteps: parsed.data.max_steps ?? 12,
            conversationId,
            model,
            provenance,
          },
          signal,
        );
        signal.throwIfAborted();
        return {
          value: { ...result, steps: result.steps.map((step) => ({ ...step })) },
          artifacts: [],
        };
      } catch (error) {
        signal.throwIfAborted();
        return failure(error);
      }
    },
  };
}

function failure(error: unknown): RuntimeToolResult {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Android Phone Control failed.';
  return { value: { status: 'error', message }, artifacts: [] };
}
