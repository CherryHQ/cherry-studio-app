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
    'Use search with read=true even when asked to extract facts from the first result. Use draft for exact new text through preview and final review. Use plan for known safe steps ending in see. Reserve operate for tasks outside these operations.',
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

// A generic call can still use a local plan when the current turn supplies one
// unambiguous literal. Never source the text from the model, history or a screen.
function explicitPhoneOperation(request: string, app: string, goal: string) {
  const match = /^([^"“”「」]+)(?:"([^"]+)"|“([^”]+)”|「([^」]+)」)([^"“”「」]*)$/u.exec(
    request.trim(),
  );
  if (!match) return;
  const [, prefix, straight, curly, corner, suffix] = match;
  const literal = straight ?? curly ?? corner;
  if (!prefix || !suffix || !literal?.trim() || !goal.includes(literal)) return;

  const [opening, command, extra] = prefix.toLowerCase().split(app.toLowerCase());
  if (extra !== undefined || !command || opening === undefined) return;
  if (
    !/^(?:(?:请|請)?(?:用手机|用手機)?(?:打开|打開|在)?|(?:please )?(?:open|in))$/.test(
      opening.trim(),
    )
  )
    return;

  const verb = command.replace(/^[\s,，。]+|[：:\s]+$/g, '');
  const after = suffix.replace(/^[\s,，。]+/, '');
  if (
    /^(?:搜索|搜尋|查找|(?:and )?search(?: for)?)$/.test(verb) &&
    /^(?:(?:打开|打開|阅读|閱讀|读|看)第[一1](?:篇|条|條|个|個)|(?:and )?(?:open|read) (?:the )?first result\b)/i.test(
      after,
    )
  )
    return { type: 'search' as const, query: literal, read: true };

  const newText =
    /^(?:新建|写|寫)(?:一篇|一条)?(?:纯文字|文字)?(?:笔记|筆記|帖子|动态)[，,。\s]*(?:原文|正文|内容)(?:是|为|為)?$/;
  const newPost = /^(?:and )?(?:draft|write)(?: a new| a)? (?:note|post)(?: with text)?$/;
  const stopAtReview =
    /^(?:and )?stop (?:at (?:the )?(?:final )?review|before publishing)\b|^[^。！？不别勿停]*(?:发布|發佈|发笔记|发表)(?:前|的页面)(?:就)?停/i;
  if ((newText.test(verb) || newPost.test(verb)) && stopAtReview.test(after))
    return { type: 'draft' as const, text: literal };
}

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
  currentUserText?: string,
): RuntimeTool {
  const interactive = !!conversationId && isInteractiveDeviceRun(provenance);
  return {
    ref: { source: 'builtin', capabilityId: 'phone_run_task' },
    providerName: 'phone_run_task',
    displayName: 'Run Android phone task',
    description:
      'Operate the phone only on explicit request. One call covers the whole task. Supply app_name or a known package_name, including in background mode. Never retry a stopped or failed task automatically.',
    inputSchema: toRuntimeInputSchema(taskInput),
    approval: 'auto',
    requiresApproval: () => !interactive,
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
        const inferred =
          operation.type === 'operate' && interactive && currentUserText && app_name
            ? explicitPhoneOperation(currentUserText, app_name, goal)
            : undefined;
        const plan = inferred ? phoneOperationSchema.safeParse(inferred).data : operation;
        const result = await phoneControl.runTask(
          {
            goal,
            targetPackageName: package_name,
            appName: app_name,
            plan: plan?.type === 'operate' ? undefined : plan,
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
