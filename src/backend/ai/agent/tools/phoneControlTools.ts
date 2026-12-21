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
  app_name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Exact installed app label. Resolved locally without listing apps.'),
  search_query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('For in-app search, supply the exact query without quotes.'),
  open_first_result: z
    .boolean()
    .optional()
    .describe('With search_query, open and read the first result when requested.'),
  draft_text: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .optional()
    .describe('Exact text for a new text-only draft up to final review. Never send or publish.'),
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
  userText?: string,
): RuntimeTool {
  const interactive =
    provenance.origin === 'ui' && provenance.attendance === 'interactive' && !!conversationId;
  return {
    ref: { source: 'builtin', capabilityId: 'phone_run_task' },
    providerName: 'phone_run_task',
    displayName: 'Run Android phone task',
    description:
      'Operate the phone only on explicit request. Call once with app_name or a known package_name, including in background mode. Use search_query with open_first_result for search and reading, or draft_text for composing up to final review. Report observed results. Do not retry a stopped or failed task automatically.',
    inputSchema: toRuntimeInputSchema(taskInput),
    approval: interactive ? 'auto' : 'ask',
    effect: 'write',
    autoApprovalEligible: false,
    async execute({ input, signal }) {
      const parsed = taskInput.safeParse(input);
      if (!parsed.success) return failure(z.prettifyError(parsed.error));
      try {
        signal.throwIfAborted();
        const { app_name, package_name, search_query, open_first_result, draft_text } = parsed.data;
        if ((search_query && draft_text) || (open_first_result && !search_query))
          return failure('Choose either a search or a draft.');
        const result = await phoneControl.runTask(
          {
            goal: parsed.data.goal,
            userText: interactive ? userText : undefined,
            targetPackageName: package_name,
            appName: app_name,
            intent: search_query
              ? { type: 'search', query: search_query, read: !!open_first_result }
              : draft_text
                ? { type: 'draft', text: draft_text }
                : undefined,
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
