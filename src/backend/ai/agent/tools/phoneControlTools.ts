import * as z from 'zod';

import { phoneOperationSchema, type PhoneControlToolPort } from '@/backend/services/phoneControl';
import { type ActionRunProvenance, isInteractiveDeviceRun } from '@/shared/utils/actionRiskPolicy';

import { raceAbort, type RuntimeModel, type RuntimeTool, type RuntimeToolResult } from '../runtime';
import { toolValidationError, toRuntimeInputSchema } from './runtimeToolSchema';

const listInput = z.strictObject({});
const taskInput = z.strictObject({
  goal: z
    .string()
    .trim()
    .min(1)
    .max(4_000)
    .describe('The user-authorized objective and constraints.'),
  app_name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Exact installed app label. Resolved locally without listing apps.'),
  operation: phoneOperationSchema.describe(
    'search with read=true for the first result, draft for exact text up to review, plan for known non-sensitive steps ending in see, or operate for other goals.',
  ),
  package_name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Known Android packageName instead of app_name. Both work in background mode.'),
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
      if (!parsed.success) return failure(toolValidationError(parsed.error));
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
      'Operate the phone only on explicit request. One call covers the whole task. Supply app_name or a known package_name, including in background mode. Never retry a stopped or failed task automatically.',
    inputSchema: toRuntimeInputSchema(taskInput),
    approval: 'auto',
    requiresApproval: () => !conversationId || !isInteractiveDeviceRun(provenance),
    effect: 'write',
    autoApprovalEligible: false,
    async execute({ input, signal }) {
      const parsed = taskInput.safeParse(input);
      if (!parsed.success) return failure(toolValidationError(parsed.error));
      try {
        signal.throwIfAborted();
        const { goal, app_name, package_name, operation, max_steps = 12 } = parsed.data;
        if (operation.type !== 'operate' && !app_name && !package_name)
          return failure('Choose an app for a local plan.');
        if (
          operation.type === 'plan' &&
          (operation.steps.at(-1)?.type !== 'see' || operation.steps.length > max_steps)
        )
          return failure('Provide a plan within max_steps ending with a visible result (see).');
        const result = await phoneControl.runTask(
          {
            goal,
            targetPackageName: package_name,
            appName: app_name,
            plan: operation.type === 'operate' ? undefined : operation,
            maxSteps: max_steps,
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
