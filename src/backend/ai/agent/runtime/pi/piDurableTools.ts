import type { Context } from '@earendil-works/chord/context';
import type { JsonValue } from '@earendil-works/chord/json';
import {
  defineExtension,
  defineTool,
  hook,
  section,
  ToolTask,
  type Extension,
  type HookApi,
  type JsonObject,
  type TaskId,
  type ToolExecutionApi,
  type ToolExecutionResult,
  type ToolHookCall,
  type ToolOutcome,
  type ToolPark,
  type ToolTaskInput,
  type Tx,
  LiveDoc,
} from '@earendil-works/pi-durable';
import { CODEMODE_TOOL_NAME } from '@earendil-works/pi-durable/codemode';
import { z } from 'zod';

import { normalizeAiError } from '@/backend/utils/normalizeAiError';
import { raceAbort } from '@/backend/utils/raceAbort';
import { builtInToolsWithPromptRole } from '@/shared/data/builtInTools/catalog';

import {
  DURABLE_QUESTION_TOOL_NAME,
  type RuntimeExecutionIdentity,
  type RuntimePendingQuestion,
  RuntimeToolDiscoveryError,
  RuntimeToolUnavailableError,
} from '../durableTypes';
import { RuntimeJsonValueSchema } from '../runtimeSchemas';
import {
  createCallErrorToolResult,
  createErrorToolResult,
  toModelToolResult,
} from '../toolResults';
import type { RuntimeJsonValue, RuntimeTool, RuntimeToolCall, RuntimeToolResult } from '../types';
import { isFailureGroupBlocked, isWebFailureGroup, WEB_FAILURE_GROUP } from '../webFailureGroup';
import { PiCodemodeFiles, retainPiCodemodeArtifacts } from './piCodemodeFiles';
import { piCodemodeFailureCode } from './piCodemodeOutput';
import { PiCodemodeMcpResultEntry } from './piCodemodeResults';
import { PI_SCRIPT_CAPABILITY_NAME } from './piDurableProjection';
import {
  approvedHistoryRange,
  hasCommittedTaskSignal,
  hasLiveTool,
  PiCodemodeDeadlineDoc,
  PiPendingApprovalsDoc,
  PiPendingQuestionsDoc,
  pruneStaleInteractions,
  requiresHistoryRange,
  ToolApprovalDecisionSchema,
  ToolApprovalSignal,
  UserQuestionAnswerSignal,
} from './piPendingInteractions';
import {
  hasToolInstructions,
  retainToolInstructions,
  toolInstructionsSection,
} from './piToolInstructions';
import { piToolModelContent } from './piToolModelContent';
import { createPiToolSearch } from './piToolSearch';

type PiDurableToolOptions = {
  name: string;
  tools: readonly RuntimeTool[];
  acceptsImages?: boolean;
  hasSessionApproval?(key: string): boolean;
  codemode?: Extension;
  /** Set false when the shared runtime Registry already installs Code Mode's deadline task once. */
  registerCodemodeTasks?: boolean;
  previousFailures?(
    api: Pick<HookApi, 'conversationId' | 'snapshot'>,
    context: Context,
  ): Promise<readonly string[]>;
  beforeCall?(call: ToolHookCall, api: HookApi, context: Context): Promise<string | undefined>;
  /** Resolve the current Pi run, including queued input and a reconstructed process generation. */
  resolve(
    tool: RuntimeTool,
    api: Pick<HookApi, 'conversationId' | 'snapshot'>,
    context: Context,
  ): Promise<{ tool: RuntimeTool; turnId: string }>;
  /** The Host admits verified artifacts to its resource ledger before the next tool round. */
  onResult?(
    tool: RuntimeTool,
    result: RuntimeToolResult,
    api: ToolExecutionApi,
    context: Context,
  ): void | Promise<void>;
  durableInteractions?: {
    identity(
      api: Pick<HookApi, 'conversationId' | 'snapshot'>,
      context: Context,
    ): Promise<RuntimeExecutionIdentity>;
    hasPendingHostQuestion?(identity: { turnId: string; requestId: string }): boolean;
    /** Pi's public HookApi exposes reads; the Harness provides writes for tool hooks. */
    commit(change: (tx: Tx) => Promise<void>, context: Context): Promise<void>;
  };
  /** In-process approval for callers without durable interactions. */
  approve?(
    tool: RuntimeTool,
    input: RuntimeJsonValue,
    call: ToolHookCall,
    api: HookApi,
    context: Context,
  ): Promise<boolean>;
};

const codemodeRulesSection = section(
  'cherry-codemode',
  () =>
    `Use store/load for small values across scripts (commits only on script success). For long source, cache each chunk in a short successful call before fallible work, e.g. store("office.script", (load("office.script") ?? "") + chunk); keep data separate and recreate only missing chunks after a reset. Pass cached scripts/JSON directly to tools.run_office_script or tools.create_workbook; run only complete scripts.
Use the file library only for requested deliverables; store value.fileEntryId if needed later and return the receipt. Confirmed artifacts survive script errors; inspect prior results before retrying uncertain writes and do not re-read just to confirm a save.
Read store:<key> via load(key) and print only needed slices. For managed-file:<id>, use read_file with the smallest range (follow its paging contract for full transfers); never retype saved content into arguments.`,
  { tag: false },
);

/** Stored as native ToolResultMessage.details so the UI can read structured results and artifacts. */
type PiToolDetails = {
  kind: 'cherry.tool-result';
  ref: RuntimeTool['ref'];
  providerName: string;
  displayName: string;
  output: RuntimeToolResult;
  failureGroup?: string;
};

const TOOL_SETTINGS_CHANGED_MESSAGE =
  'Tool settings changed since it was offered. Start a new turn to retry.';
const TOOL_DISCOVERY_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const;
const SCRIPT_TIMEOUT_SETTLE_GRACE_MS = 20;
/**
 * Built-in context loaders mutate system instructions and/or model tool offers (`control.addTools`)
 * and rely on top-level branch receipts for cross-turn restoration; browser tools share live turn
 * tabs and return screenshots directly to the model. Keep them model-only outside Code Mode.
 */
const MODEL_ONLY_BUILTIN_TOOLS = new Set([
  ...builtInToolsWithPromptRole('application'),
  'browser_open',
  'browser_use',
  'browser_capture',
  'load_workflow',
  'load_skill',
  'install_skill',
  'adapt_skill',
]);

function sessionScope(tool: RuntimeTool, input: RuntimeJsonValue) {
  if (tool.ref.source !== 'builtin' || tool.autoApprovalEligible === false) return undefined;
  const scope = tool.sessionApproval?.(input);
  return scope
    ? JSON.stringify([tool.ref.capabilityId, tool.executionSettingsKey, scope])
    : undefined;
}

/**
 * Adapt existing capabilities to Pi's task boundary. Side effects are unsafe to replay after intent.
 */
export function createPiDurableToolExtension(options: PiDurableToolOptions): Extension {
  const catalog = new Map(options.tools.map((tool) => [tool.providerName, tool]));
  const scriptCapability = catalog.get(PI_SCRIPT_CAPABILITY_NAME);
  const codemode =
    scriptCapability && scriptCapability.approval !== 'deny' ? options.codemode : undefined;
  const interactions = options.durableInteractions;
  // A handoff belongs to one admitted, uninterrupted invocation only.
  const handoffs = new Map<
    string,
    { tool: RuntimeTool; turnId: string; settingsKey?: string; approval: RuntimeTool['approval'] }
  >();
  const admittedInProcess = new Map<string, RuntimeToolCall['approvedRange']>();
  const discoveryRetries = new Map<number, number>();
  const failedGroups = new Set<string>();
  let failedTurnId: string | undefined;
  let restoringFailures: Promise<void> = Promise.resolve();

  /** Recheck live grants both before admission and immediately before execution. */
  function resolveCallApproval(tool: RuntimeTool, input: RuntimeJsonValue, turnId: string) {
    const access =
      tool.ref.source === 'builtin' ? tool.checkTurnAccess?.(input, turnId) : undefined;
    if (access && access !== 'granted') return access;
    if (tool.approval === 'ask' && (access !== 'granted' || tool.autoApprovalEligible === false)) {
      const scope = sessionScope(tool, input);
      if (!scope || !options.hasSessionApproval?.(scope)) return 'ask';
    }
    return tool.requiresApproval?.(input) ? 'ask' : 'auto';
  }

  // The turn already stores each plugin's identity. Recheck only the one this call uses,
  // keeping the workspace key stable for ordinary commands and approval recovery.
  function connectionSettingsChanged(connection: RuntimeTool | undefined): boolean {
    if (!connection) return false;
    const offered = catalog.get(connection.providerName);
    return (
      !offered ||
      !sameCapability(offered, connection) ||
      offered.executionSettingsKey !== connection.executionSettingsKey ||
      offered.approval !== connection.approval
    );
  }

  function isApprovedDecision(value: unknown, live: RuntimeTool): boolean {
    const parsed = ToolApprovalDecisionSchema.safeParse(value);
    return (
      parsed.success &&
      parsed.data.decision === 'approve' &&
      parsed.data.executionSettingsKey === live.executionSettingsKey
    );
  }

  async function resolveForExecution(
    template: RuntimeTool,
    api: ToolExecutionApi,
    context: Context,
  ) {
    const key = toolApprovalId(api, api.callId);
    const binding = handoffs.get(key);
    handoffs.delete(key);
    if (!binding || binding.turnId !== failedTurnId) return resolve(template, api, context);
    if (
      binding.settingsKey !== binding.tool.executionSettingsKey ||
      binding.approval !== binding.tool.approval
    )
      throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
    return checkBinding(template, binding);
  }

  async function resolve(
    template: RuntimeTool,
    api: Pick<HookApi, 'conversationId' | 'snapshot'>,
    context: Context,
    resolveOptions?: { allowSettingsDrift?: boolean },
  ) {
    const binding = await options.resolve(template, api, context);
    const checked = checkBinding(template, binding, resolveOptions?.allowSettingsDrift);
    if (failedTurnId !== binding.turnId) {
      failedGroups.clear();
      failedTurnId = binding.turnId;
      restoringFailures = (async () => {
        for (const group of (await options.previousFailures?.(api, context)) ?? [])
          failedGroups.add(group);
      })();
    }
    await restoringFailures;
    return checked;
  }

  function checkBinding(
    template: RuntimeTool,
    binding: { tool: RuntimeTool; turnId: string },
    allowSettingsDrift = false,
  ) {
    if (
      !binding.turnId ||
      binding.tool.providerName !== template.providerName ||
      !sameCapability(binding.tool, template)
    )
      throw new RuntimeToolUnavailableError('A durable tool resolved to a different capability.');
    const settingsDrifted =
      (template.executionSettingsKey !== undefined &&
        binding.tool.executionSettingsKey !== template.executionSettingsKey) ||
      binding.tool.approval !== template.approval ||
      (isWebFailureGroup(template.failureGroup) &&
        template.failureGroup !== WEB_FAILURE_GROUP &&
        binding.tool.failureGroup !== template.failureGroup);
    if (settingsDrifted && !allowSettingsDrift) throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
    return { ...binding, settingsDrifted };
  }

  async function scheduleDiscoveryRetry(
    api: Pick<HookApi, 'now' | 'snapshot' | 'taskId'>,
    parentTaskId: TaskId | undefined,
    context: Context,
  ): Promise<{ retryAt: number } | { timedOut: true }> {
    const deadlineDoc =
      parentTaskId !== undefined
        ? await api.snapshot(PiCodemodeDeadlineDoc, parentTaskId, context)
        : undefined;
    const deadline = deadlineDoc?.deadline;
    if (deadline !== undefined && api.now() >= deadline) {
      return { timedOut: true };
    }
    const taskKey = Number(api.taskId);
    const retryAttempt = (discoveryRetries.get(taskKey) ?? 0) + 1;
    discoveryRetries.set(taskKey, retryAttempt);
    const delay =
      TOOL_DISCOVERY_RETRY_DELAYS_MS[
        Math.min(retryAttempt - 1, TOOL_DISCOVERY_RETRY_DELAYS_MS.length - 1)
      ]!;
    const retryAt =
      deadline !== undefined ? Math.min(deadline, api.now() + delay) : api.now() + delay;
    return { retryAt };
  }

  async function execute(
    template: RuntimeTool,
    input: RuntimeJsonValue,
    api: ToolExecutionApi,
    context: Context,
  ): Promise<ToolExecutionResult | ToolPark> {
    const approvalId = toolApprovalId(api, api.callId);
    let approvedRange = admittedInProcess.get(approvalId);
    try {
      let tool: RuntimeTool;
      let turnId: string;
      try {
        ({ tool, turnId } = await resolveForExecution(template, api, context));
      } catch (error) {
        if (error instanceof RuntimeToolDiscoveryError && interactions) {
          const received = await api.readSignal(ToolApprovalSignal, api.callId, context);
          const parsedDecision =
            received?.kind === 'value'
              ? ToolApprovalDecisionSchema.safeParse(received.value)
              : undefined;
          if (parsedDecision?.success && parsedDecision.data.decision === 'approve') {
            if (
              template.executionSettingsKey !== undefined &&
              parsedDecision.data.executionSettingsKey !== template.executionSettingsKey
            ) {
              throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE, { cause: error });
            }
            const task = await api.getTask(api.taskId, context);
            const taskInput = task?.input as ToolTaskInput | undefined;
            const parentTaskId = taskInput?.kind === 'nested' ? taskInput.parent : undefined;
            const retry = await scheduleDiscoveryRetry(api, parentTaskId, context);
            if ('timedOut' in retry) {
              throw new Error('Script timed out before this tool call could run.', {
                cause: error,
              });
            }
            return { kind: 'sleep', until: retry.retryAt };
          }
        }
        throw error;
      }
      discoveryRetries.delete(Number(api.taskId));
      const signal = requireSignal(context);
      signal.throwIfAborted();
      // Recheck explicit denial, approval, and group failure at invocation too; siblings can fail meanwhile.
      if (tool.approval === 'deny') throw new Error('This tool is disabled.');
      const connection = tool.connectionTarget?.(input);
      if (connectionSettingsChanged(connection)) throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
      const approval = resolveCallApproval(tool, input, turnId);
      if (typeof approval === 'object') throw new Error(approval.block);
      if (approval === 'ask') {
        if (interactions) {
          const received = await api.readSignal(ToolApprovalSignal, api.callId, context);
          signal.throwIfAborted();
          if (received?.kind !== 'value') throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
          const decision = ToolApprovalDecisionSchema.parse(received.value);
          if (decision.decision !== 'approve') throw new Error('The user denied this tool call.');
          if (decision.executionSettingsKey !== tool.executionSettingsKey)
            throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
          approvedRange = decision.approvedRange;
        } else if (!admittedInProcess.has(approvalId)) {
          throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
        }
        if (!approvedRange && requiresHistoryRange(tool.ref, input))
          throw new Error(TOOL_SETTINGS_CHANGED_MESSAGE);
      }
      if (
        isFailureGroupBlocked(tool.failureGroup, failedGroups) ||
        isFailureGroupBlocked(connection?.failureGroup, failedGroups) ||
        isFailureGroupBlocked(template.failureGroup, failedGroups)
      )
        throw new Error('This tool group stopped after an earlier failure.');
      return resultWithDetails(
        tool,
        await runResolvedTool(tool, input, turnId, api, context, { approvedRange }),
      );
    } finally {
      admittedInProcess.delete(approvalId);
    }
  }

  async function runResolvedTool(
    tool: RuntimeTool,
    input: RuntimeJsonValue,
    turnId: string,
    api: ToolExecutionApi,
    context: Context,
    { answer, approvedRange }: Pick<RuntimeToolCall, 'answer' | 'approvedRange'> = {},
  ): Promise<RuntimeToolResult> {
    const signal = requireSignal(context);
    signal.throwIfAborted();
    const task = await api.getTask(api.taskId, context);
    const taskInput = task?.input as ToolTaskInput | undefined;
    const deadlineDoc =
      taskInput?.kind === 'nested'
        ? await api.snapshot(PiCodemodeDeadlineDoc, taskInput.parent, context)
        : undefined;
    const deadline = deadlineDoc?.deadline;
    signal.throwIfAborted();
    const remaining = deadline !== undefined ? deadline - api.now() : undefined;
    if (remaining !== undefined && remaining <= 0) {
      throw new Error('Script timed out before this tool call could run.');
    }
    let deadlineController: AbortController | undefined;
    let forceTimeoutController: AbortController | undefined;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;
    let onParentAbort: (() => void) | undefined;
    if (deadline !== undefined) {
      const timeoutError = Object.assign(
        new Error(
          tool.effect !== 'read'
            ? 'Script timed out while this tool call was running. The outcome could not be confirmed; check before retrying.'
            : 'Script timed out while this tool call was running.',
        ),
        { code: 'script_timeout', retryable: tool.effect === 'read' },
      );
      deadlineController = new AbortController();
      forceTimeoutController = new AbortController();
      onParentAbort = () => {
        deadlineController?.abort(signal.reason);
        forceTimeoutController?.abort(signal.reason);
      };
      if (signal.aborted) onParentAbort();
      else signal.addEventListener('abort', onParentAbort, { once: true });
      if (
        !deadlineController.signal.aborted &&
        remaining !== undefined &&
        remaining <= 0x7fffffff
      ) {
        deadlineTimer = setTimeout(() => {
          deadlineController?.abort(timeoutError);
          // Let signal-aware tools (such as MCP adapters) classify whether a write was sent
          // before forcing settlement for tools that ignore AbortSignal.
          graceTimer = setTimeout(() => {
            forceTimeoutController?.abort(timeoutError);
          }, SCRIPT_TIMEOUT_SETTLE_GRACE_MS);
        }, remaining);
      }
    }
    const executionSignal = deadlineController?.signal ?? signal;
    const raceSignal = forceTimeoutController?.signal ?? signal;
    const cleanupGuards = () => {
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      if (onParentAbort !== undefined) signal.removeEventListener('abort', onParentAbort);
    };
    try {
      let result: RuntimeToolResult;
      try {
        result = await raceAbort(
          tool.execute({
            input,
            ...(approvedRange ? { approvedRange } : {}),
            signal: executionSignal,
            toolCallId: api.callId,
            turnId,
            ...(answer !== undefined ? { answer } : {}),
          }),
          raceSignal,
        );
        // Do not discard an already-completed tool result if only the script deadline elapsed.
        signal.throwIfAborted();
      } finally {
        cleanupGuards();
      }
      // Only trusted application callbacks can contribute system instructions or tool promotions. MCP payloads cannot.
      const {
        instructions,
        instructionsFailureValue,
        addTools,
        modelValue,
        modelImages,
        ...output
      } = result;
      // Callbacks cross into durable JSON here; reject invalid payloads before native persistence.
      let stored = RuntimeJsonValueSchema.parse(
        JSON.parse(
          JSON.stringify({
            ...output,
            ...(tool.ref.source === 'builtin' && modelValue !== undefined ? { modelValue } : {}),
          }),
        ),
      ) as RuntimeToolResult;
      const effectiveFailureGroup =
        stored.failure?.scope === 'tool'
          ? (stored.failure.failureGroup ?? tool.failureGroup)
          : undefined;
      if (effectiveFailureGroup) failedGroups.add(effectiveFailureGroup);
      if (instructions && !stored.failure && tool.ref.source === 'builtin') {
        try {
          await retainToolInstructions(instructions, api, context);
        } catch (error) {
          signal.throwIfAborted();
          if (instructionsFailureValue === undefined) throw error;
          const fallback = RuntimeJsonValueSchema.parse(instructionsFailureValue);
          stored = { ...stored, value: fallback, modelValue: fallback };
        }
      }
      await options.onResult?.(tool, stored, api, context);
      if (stored.artifacts.length || tool.ref.source === 'mcp') {
        if (taskInput?.kind === 'nested') {
          if (tool.ref.source === 'mcp') {
            const ref = tool.ref;
            await api.commit(
              (tx) =>
                tx.appendEntry(PiCodemodeMcpResultEntry, api.conversationId, {
                  data: {
                    parentCallId: taskInput.parentCallId,
                    callId: api.callId,
                    ref,
                    providerName: tool.providerName,
                    displayName: tool.displayName,
                    input: RuntimeJsonValueSchema.parse(taskInput.call.arguments),
                    output: RuntimeJsonValueSchema.parse(stored),
                  },
                }),
              context,
            );
          }
          await retainPiCodemodeArtifacts(
            api,
            taskInput.parent,
            taskInput.parentCallId,
            stored.artifacts,
            context,
          );
        }
      }
      // Only offer deferred built-ins still allowed by this turn's catalog.
      const promotedTools =
        tool.ref.source === 'builtin' && !stored.failure && addTools?.length
          ? [...new Set(addTools)].filter((name) => {
              const target = catalog.get(name);
              return (
                target?.ref.source === 'builtin' &&
                target.ref.capabilityId === name &&
                target.approval !== 'deny' &&
                target.deferred
              );
            })
          : undefined;
      return {
        ...stored,
        ...(modelImages && (tool.ref.source === 'builtin' || options.acceptsImages !== false)
          ? { modelImages }
          : {}),
        ...(promotedTools?.length ? { addTools: promotedTools } : {}),
      };
    } catch (error) {
      signal.throwIfAborted();
      const failure = { ...normalizeAiError(error), origin: 'tool' as const };
      return {
        ...createErrorToolResult(failure),
        failure: { error: failure, scope: 'call' },
      };
    }
  }

  async function executeQuestion(
    template: RuntimeTool,
    args: unknown,
    api: ToolExecutionApi,
    context: Context,
    durable: NonNullable<PiDurableToolOptions['durableInteractions']>,
  ): Promise<ToolExecutionResult | ToolPark> {
    const parsedInput = RuntimeJsonValueSchema.parse(args);
    const key = api.callId;
    const task = await api.getTask(api.taskId, context);
    const taskInput = task?.input as ToolTaskInput | undefined;
    const codemodeParentId = taskInput?.kind === 'nested' ? taskInput.parent : undefined;
    const deadlineDoc =
      codemodeParentId !== undefined
        ? await api.snapshot(PiCodemodeDeadlineDoc, codemodeParentId, context)
        : undefined;
    const deadline = deadlineDoc?.deadline;
    if (deadline !== undefined && api.now() >= deadline) {
      const existing = await api.snapshot(PiPendingQuestionsDoc, api.conversationId, context);
      if (existing?.items[key]?.taskId === Number(api.taskId)) await clearQuestion(api, context);
      throw new Error('Script timed out before the question was answered.');
    }
    const completeAnswer = async (value: unknown): Promise<ToolExecutionResult | ToolPark> => {
      const parsedAnswer = RuntimeJsonValueSchema.parse(value);
      const existing = await api.snapshot(PiPendingQuestionsDoc, api.conversationId, context);
      if (existing?.items[key]?.taskId === Number(api.taskId)) await clearQuestion(api, context);
      let tool: RuntimeTool;
      let turnId: string;
      try {
        ({ tool, turnId } = await resolve(template, api, context));
      } catch (error) {
        if (error instanceof RuntimeToolDiscoveryError) {
          const retry = await scheduleDiscoveryRetry(api, codemodeParentId, context);
          if ('timedOut' in retry) {
            throw new Error('Script timed out before the question was answered.', { cause: error });
          }
          return {
            kind: 'sleep',
            ...(api.checkpoint !== undefined ? { checkpoint: api.checkpoint } : {}),
            until: retry.retryAt,
          };
        }
        throw error;
      }
      if (tool.approval === 'deny') throw new Error('This tool is disabled.');
      const output = await runResolvedTool(tool, parsedInput, turnId, api, context, {
        answer: parsedAnswer,
      });
      return resultWithDetails(tool, output);
    };
    const received = await api.readSignal(UserQuestionAnswerSignal, key, context);
    if (received?.kind === 'value') return completeAnswer(received.value);

    const { tool } = await resolve(template, api, context);
    if (tool.approval === 'deny') throw new Error('This tool is disabled.');
    const question = (
      tool.parseQuestion ? tool.parseQuestion(parsedInput) : parsedInput
    ) as RuntimePendingQuestion['question'];
    const { turnId, requestId } = await durable.identity(api, context);
    const outcome = await api.commit<'parked' | 'answered' | 'conflict' | 'timed_out'>(
      async (tx) => {
        const task = await tx.task(api.taskId);
        const pending = await tx.doc(PiPendingQuestionsDoc, api.conversationId);
        const live = await tx.doc(LiveDoc, api.conversationId);
        if (deadline !== undefined && api.now() >= deadline) {
          if (pending.items[key]?.taskId === Number(api.taskId)) delete pending.items[key];
          return 'timed_out';
        }
        pruneStaleInteractions(pending.items, live);
        if (hasCommittedTaskSignal(task, UserQuestionAnswerSignal.name, key)) {
          if (pending.items[key]?.taskId === Number(api.taskId)) delete pending.items[key];
          return 'answered';
        }
        if (
          Object.values(pending.items).some(
            (item) => item.toolCallId !== key && hasLiveTool(live, item.toolCallId, item.taskId),
          )
        )
          return 'conflict';
        if (durable.hasPendingHostQuestion?.({ turnId, requestId })) return 'conflict';
        const previous = pending.items[key];
        pending.items[key] = {
          taskId: Number(api.taskId),
          key,
          toolCallId: key,
          turnId,
          requestId,
          question,
          requestedAt: previous?.taskId === Number(api.taskId) ? previous.requestedAt : api.now(),
        };
        return 'parked';
      },
      context,
    );
    if (outcome === 'timed_out') {
      throw new Error('Script timed out before the question was answered.');
    }
    if (outcome === 'answered') {
      const latest = await api.readSignal(UserQuestionAnswerSignal, key, context);
      if (latest?.kind === 'value') return completeAnswer(latest.value);
      if (latest?.kind === 'expired')
        throw new Error('Script timed out before the question was answered.');
      throw new Error('The question response could not be read.');
    }
    if (outcome !== 'parked')
      return resultWithDetails(
        template,
        createCallErrorToolResult({
          code: 'question_already_pending',
          message: 'Wait for the current question before asking another.',
          origin: 'tool',
          retryable: false,
        }),
      );
    return {
      kind: 'sleep',
      checkpoint: { question },
      signals: [UserQuestionAnswerSignal.key(key)],
      ...(deadline !== undefined ? { until: deadline } : {}),
    };
  }

  const tools = options.tools
    .filter((tool) => tool.approval !== 'deny' && tool !== scriptCapability)
    .map((tool) => {
      const durableQuestion =
        interactions &&
        tool.ref.source === 'builtin' &&
        tool.ref.capabilityId === DURABLE_QUESTION_TOOL_NAME;
      const modelOnly =
        tool.ref.source === 'builtin' && MODEL_ONLY_BUILTIN_TOOLS.has(tool.ref.capabilityId);
      const sequential =
        tool.ref.source === 'builtin' && tool.ref.capabilityId.startsWith('browser_');
      return defineTool({
        name: tool.providerName,
        description: tool.description,
        parameters: toolParameters(tool),
        ...(modelOnly ? { callers: ['model'] as const } : {}),
        ...(sequential ? { executionMode: 'sequential' as const } : {}),
        structuredOutputSchema: {
          type: 'object',
          properties: {
            value: tool.ref.source === 'builtin' ? (tool.outputSchema ?? {}) : {},
            artifacts: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  ref: {
                    type: 'object',
                    properties: {
                      kind: { const: 'managed-file' },
                      fileEntryId: { type: 'string' },
                    },
                    required: ['kind', 'fileEntryId'],
                  },
                  mediaType: { type: 'string' },
                  name: { type: 'string' },
                  kind: { enum: ['created', 'derived'] },
                },
                required: ['ref', 'mediaType', 'name', 'kind'],
              },
            },
          },
          required: ['value', 'artifacts'],
        },
        ...((tool.deferred ?? tool.ref.source === 'mcp') ? { deferred: true as const } : {}),
        replay: durableQuestion ? 'safe' : 'unsafe',
        subject: (args: unknown, outcome?: ToolOutcome) => extractPiToolSubject(args, outcome),
        async execute(args: unknown, api: ToolExecutionApi, context: Context) {
          if (durableQuestion && interactions)
            return executeQuestion(tool, args, api, context, interactions);
          return execute(tool, RuntimeJsonValueSchema.parse(args), api, context);
        },
        ...(durableQuestion
          ? {
              cancel: (_args: unknown, api: ToolExecutionApi, context: Context) =>
                clearQuestion(api, context),
            }
          : {}),
      });
    });

  return defineExtension({
    name: options.name,
    ...(options.registerCodemodeTasks !== false && codemode?.tasks?.length
      ? { tasks: [...codemode.tasks] }
      : {}),
    tools: [
      ...tools,
      ...(codemode?.tools ?? []).map((tool) => ({
        ...tool,
        ...(scriptCapability?.deferred && tool.name === CODEMODE_TOOL_NAME
          ? { deferred: true as const }
          : {}),
        async execute(args: unknown, api: ToolExecutionApi, context: Context) {
          const { tool: current, turnId } = await resolveForExecution(
            scriptCapability!,
            api,
            context,
          );
          if (current.approval === 'deny') throw new Error('JavaScript execution is disabled.');
          // The capability's execute is the Host's boundary for tool diagnostics; it sees the
          // script's outcome while Pi keeps the upstream result.
          const signal = requireSignal(context);
          let capturedDeadline = false;
          const wrappedApi: ToolExecutionApi = {
            ...api,
            commit: (async (change, commitContext, commitOptions) => {
              if (capturedDeadline) return api.commit(change, commitContext, commitOptions);
              let sawStartedDeadline = false;
              const committed = await api.commit(
                async (tx) => {
                  // Run upstream's change first so disarmDeadline (tx.signal) precedes any doc write.
                  const outcome = await change(tx);
                  if (
                    typeof outcome === 'object' &&
                    outcome !== null &&
                    'kind' in outcome &&
                    outcome.kind === 'started' &&
                    'start' in outcome &&
                    typeof outcome.start === 'object' &&
                    outcome.start !== null &&
                    'deadline' in outcome.start &&
                    typeof outcome.start.deadline === 'number'
                  ) {
                    const deadlineDoc = await tx.doc(PiCodemodeDeadlineDoc, api.taskId);
                    if (deadlineDoc.deadline !== outcome.start.deadline) {
                      deadlineDoc.deadline = outcome.start.deadline;
                    }
                    sawStartedDeadline = true;
                  }
                  return outcome;
                },
                commitContext,
                commitOptions,
              );
              if (sawStartedDeadline) capturedDeadline = true;
              return committed;
            }) as ToolExecutionApi['commit'],
          };

          let result: ToolExecutionResult | ToolPark | undefined;
          await current.execute({
            input: RuntimeJsonValueSchema.parse(args),
            signal,
            toolCallId: api.callId,
            turnId,
            run: async () => {
              const outcome = await tool.execute(args, wrappedApi, context);
              result = outcome;
              if (outcome.kind !== undefined) return { value: { status: 'parked' }, artifacts: [] };
              const value: RuntimeJsonValue = outcome.isError
                ? { status: 'error', code: piCodemodeFailureCode(outcome) }
                : { status: 'ok' };
              return { value, artifacts: [] };
            },
          });
          if (!result) throw new Error('The JavaScript capability did not run its script.');
          return result;
        },
      })),
      ...(tools.some((tool) => tool.deferred) || (codemode && scriptCapability?.deferred)
        ? [createPiToolSearch()]
        : []),
    ],
    sections: [
      ...(options.tools.some((tool) => tool.ref.source === 'builtin' && tool.approval !== 'deny')
        ? [toolInstructionsSection]
        : []),
      ...(codemode
        ? [...(codemode.sections ?? []), codemodeRulesSection].map<typeof codemodeRulesSection>(
            (part) => ({
              ...part,
              render(input, context) {
                return input.agent.tools.some((tool) => tool.name === CODEMODE_TOOL_NAME)
                  ? part.render(input, context)
                  : undefined;
              },
            }),
          )
        : []),
    ],
    hooks: [
      ...(codemode?.hooks ?? []),
      hook(ToolTask, {
        async beforeTool(call, api, context) {
          const key = call.id;
          const id = toolApprovalId(api, key);
          handoffs.delete(id);
          const blocked = await options.beforeCall?.(call, api, context);
          if (blocked) return { block: blocked };
          const template =
            call.name === CODEMODE_TOOL_NAME && codemode
              ? scriptCapability
              : catalog.get(call.name);
          // Upstream discovery and Code Mode have no application-side effect to approve.
          if (!template) return;
          const clearPendingItem = async () => {
            if (!interactions) return;
            const existing = await api.snapshot(PiPendingApprovalsDoc, api.conversationId, context);
            if (existing?.items[id]?.taskId !== Number(api.taskId)) return;
            await interactions.commit(async (tx) => {
              const pending = await tx.doc(PiPendingApprovalsDoc, api.conversationId);
              if (pending.items[id]?.taskId === Number(api.taskId)) delete pending.items[id];
            }, context);
          };
          let target: RuntimeTool;
          let resolvedTurnId: string;
          let templateSettingsDrifted = false;
          try {
            ({
              tool: target,
              turnId: resolvedTurnId,
              settingsDrifted: templateSettingsDrifted,
            } = await resolve(template, api, context, { allowSettingsDrift: true }));
          } catch (error) {
            if (error instanceof RuntimeToolUnavailableError) {
              await clearPendingItem();
              return { block: error.message };
            }
            if (error instanceof RuntimeToolDiscoveryError && interactions) {
              const [existingPending, received, deadlineDoc] = await Promise.all([
                api.snapshot(PiPendingApprovalsDoc, api.conversationId, context),
                api.readSignal(ToolApprovalSignal, key, context),
                call.parent !== undefined
                  ? api.snapshot(PiCodemodeDeadlineDoc, call.parent.taskId, context)
                  : Promise.resolve(undefined),
              ]);
              const deadline = deadlineDoc?.deadline;
              const pendingItem =
                existingPending && Object.hasOwn(existingPending.items, id)
                  ? existingPending.items[id]
                  : undefined;
              const hasParkedPendingApproval = pendingItem?.taskId === Number(api.taskId);
              if (
                (deadline !== undefined && api.now() >= deadline) ||
                received?.kind === 'expired'
              ) {
                await clearPendingItem();
                return { block: 'Script timed out before this tool call could run.' };
              }
              if (received?.kind === 'value') {
                const decision = ToolApprovalDecisionSchema.parse(received.value);
                await clearPendingItem();
                if (decision.decision !== 'approve') {
                  return { block: 'The user denied this tool call.' };
                }
                if (
                  template.executionSettingsKey !== undefined &&
                  decision.executionSettingsKey !== template.executionSettingsKey
                ) {
                  return {
                    block:
                      'Tool settings changed since approval was granted. Start a new turn to retry.',
                  };
                }
                const retry = await scheduleDiscoveryRetry(api, call.parent?.taskId, context);
                if ('timedOut' in retry) {
                  return { block: 'Script timed out before this tool call could run.' };
                }
                return {
                  sleep: {
                    until: retry.retryAt,
                  },
                };
              }
              if (hasParkedPendingApproval) {
                return {
                  sleep: {
                    signals: [ToolApprovalSignal.key(key)],
                    ...(deadline !== undefined ? { until: deadline } : {}),
                  },
                };
              }
            }
            throw error;
          }
          const admit = () => {
            // Questions can park in execute. A remote input policy can be replaced independently.
            if (
              target.providerName === DURABLE_QUESTION_TOOL_NAME ||
              (target.ref.source === 'mcp' && target.requiresApproval)
            )
              return;
            handoffs.set(id, {
              tool: target,
              turnId: resolvedTurnId,
              settingsKey: target.executionSettingsKey,
              approval: target.approval,
            });
          };
          if (target.approval === 'deny') {
            await clearPendingItem();
            return { block: 'This tool is disabled.' };
          }
          const input = RuntimeJsonValueSchema.parse(call.arguments);
          const connection = target.connectionTarget?.(input);
          if (templateSettingsDrifted || connectionSettingsChanged(connection)) {
            await clearPendingItem();
            if (interactions) {
              const received = await api.readSignal(ToolApprovalSignal, key, context);
              if (received?.kind === 'value') {
                const decision = ToolApprovalDecisionSchema.parse(received.value);
                if (decision.decision !== 'approve') {
                  return { block: 'The user denied this tool call.' };
                }
              }
            }
            return { block: TOOL_SETTINGS_CHANGED_MESSAGE };
          }
          if (
            isFailureGroupBlocked(connection?.failureGroup, failedGroups) ||
            isFailureGroupBlocked(target.failureGroup, failedGroups) ||
            isFailureGroupBlocked(template.failureGroup, failedGroups)
          )
            return { block: 'This tool group stopped after an earlier failure.' };
          const instructions = target.requiredInstructions ?? connection?.requiredInstructions;
          if (instructions && !(await hasToolInstructions(instructions.key, api, context)))
            return { block: instructions.refusal };
          const approval = resolveCallApproval(target, input, resolvedTurnId);
          if (typeof approval === 'object') {
            await clearPendingItem();
            return approval;
          }
          const requiresApproval = approval === 'ask';

          if (interactions) {
            const deadlineDoc =
              call.parent !== undefined
                ? await api.snapshot(PiCodemodeDeadlineDoc, call.parent.taskId, context)
                : undefined;
            const deadline = deadlineDoc?.deadline;
            if (deadline !== undefined && api.now() >= deadline) {
              await clearPendingItem();
              return { block: 'Script timed out before this tool call could run.' };
            }

            const received = await api.readSignal(ToolApprovalSignal, key, context);
            if (!requiresApproval) {
              await clearPendingItem();
              if (received?.kind === 'value') {
                const decision = ToolApprovalDecisionSchema.parse(received.value);
                if (decision.decision !== 'approve') {
                  return { block: 'The user denied this tool call.' };
                }
              }
              if (!received) admit();
              return;
            }
            if (received?.kind === 'value') {
              await clearPendingItem();
              if (!isApprovedDecision(received.value, target)) {
                const decision = ToolApprovalDecisionSchema.parse(received.value);
                if (decision.decision !== 'approve') {
                  return { block: 'The user denied this tool call.' };
                }
                return {
                  block:
                    'Tool settings changed since approval was granted. Start a new turn to retry.',
                };
              }
              return;
            }
            const { turnId, requestId } = await interactions.identity(api, context);
            // Read the application preview outside the runtime transaction. The original
            // arguments stay on the task and are conditionally revalidated at execution.
            const approvalPreview = await target.prepareApproval?.(input);
            if (approvalPreview === null) {
              await clearPendingItem();
              return {
                block:
                  'Unable to verify the requested target or expected values. Inspect current state before proposing changes.',
              };
            }
            let alreadyResponded = false;
            let timedOutInCommit = false;
            await interactions.commit(async (tx) => {
              alreadyResponded = false;
              timedOutInCommit = false;
              const task = await tx.task(api.taskId);
              const pending = await tx.doc(PiPendingApprovalsDoc, api.conversationId);
              const live = await tx.doc(LiveDoc, api.conversationId);
              if (deadline !== undefined && api.now() >= deadline) {
                if (pending.items[id]?.taskId === Number(api.taskId)) {
                  delete pending.items[id];
                }
                timedOutInCommit = true;
                return;
              }
              const previous = Object.hasOwn(pending.items, id) ? pending.items[id] : undefined;
              pruneStaleInteractions(pending.items, live);
              if (hasCommittedTaskSignal(task, ToolApprovalSignal.name, key)) {
                delete pending.items[id];
                alreadyResponded = true;
                return;
              }
              const scope = sessionScope(target, input);
              pending.items[id] = {
                ...(scope ? { sessionApprovalKey: scope } : {}),
                taskId: Number(api.taskId),
                key,
                toolCallId: call.id,
                turnId,
                requestId,
                toolRef: target.ref,
                providerName: target.providerName,
                displayName: target.displayName,
                ...(target.executionSettingsKey !== undefined
                  ? { executionSettingsKey: target.executionSettingsKey }
                  : {}),
                input:
                  previous?.taskId === Number(api.taskId) &&
                  previous.executionSettingsKey === target.executionSettingsKey &&
                  approvedHistoryRange(target.ref, previous.input)
                    ? previous.input
                    : (approvalPreview ?? target.approvalInput?.(input) ?? input),
                requestedAt: previous?.requestedAt ?? api.now(),
              };
            }, context);
            if (timedOutInCommit) {
              return { block: 'Script timed out before this tool call could run.' };
            }
            if (alreadyResponded) {
              const latest = await api.readSignal(ToolApprovalSignal, key, context);
              if (latest?.kind === 'value') {
                const decision = ToolApprovalDecisionSchema.parse(latest.value);
                if (decision.decision !== 'approve') {
                  return { block: 'The user denied this tool call.' };
                }
                if (!isApprovedDecision(latest.value, target)) {
                  return {
                    block:
                      'Tool settings changed since approval was granted. Start a new turn to retry.',
                  };
                }
                return;
              }
              if (latest?.kind === 'expired')
                return { block: 'Script timed out before this tool call could run.' };
              return { block: TOOL_SETTINGS_CHANGED_MESSAGE };
            }
            return {
              sleep: {
                signals: [ToolApprovalSignal.key(key)],
                ...(deadline !== undefined ? { until: deadline } : {}),
              },
            };
          }
          if (!requiresApproval) {
            admit();
            return;
          }
          const preview = await target.prepareApproval?.(input);
          if (preview === null)
            return { block: 'Unable to verify this action. Inspect current state first.' };
          if (
            !(await options.approve?.(
              target,
              preview ?? target.approvalInput?.(input) ?? input,
              call,
              api,
              context,
            ))
          )
            return { block: 'The user denied this tool call.' };
          admittedInProcess.set(id, approvedHistoryRange(target.ref, preview ?? input));
        },
        async afterTool(call, result, api, context) {
          handoffs.delete(toolApprovalId(api, call.id));
          admittedInProcess.delete(toolApprovalId(api, call.id));
          discoveryRetries.delete(Number(api.taskId));
          if (interactions) {
            const id = toolApprovalId(api, call.id);
            const [approvals, questions] = await Promise.all([
              api.snapshot(PiPendingApprovalsDoc, api.conversationId, context),
              api.snapshot(PiPendingQuestionsDoc, api.conversationId, context),
            ]);
            const hasApproval = approvals?.items[id] !== undefined;
            const hasQuestion = questions?.items[call.id]?.taskId === api.taskId;
            if (hasApproval || hasQuestion)
              await interactions.commit(async (tx) => {
                if (hasApproval) {
                  const pending = await tx.doc(PiPendingApprovalsDoc, api.conversationId);
                  delete pending.items[id];
                }
                if (hasQuestion) await removeQuestion(tx, api, call.id);
              }, context);
          }
          // The supported hook covers schema and parse failures before they reach scripts or
          // the next model request. Pi retains ownership of validation and its recovery rules.
          if (result.diagnostics?.some((item) => item.code === 'invalid_arguments')) {
            return {
              ...result,
              diagnostics: result.diagnostics.map((item) =>
                item.code === 'invalid_arguments'
                  ? { ...item, message: boundedValidationMessage(item.message) }
                  : item,
              ),
            };
          }
          if (call.name !== CODEMODE_TOOL_NAME || !codemode) return;
          // Harness failures may never have executed the script. Confirmed artifacts have their
          // own transcript receipts, so preserve the original diagnostics and failure details.
          if (result.diagnostics?.some((diagnostic) => diagnostic.severity === 'error')) return;
          const files = await api.snapshot(PiCodemodeFiles, api.taskId, context);
          // Upstream lists each call under its provider name; an MCP alias needs its display name.
          const details = z
            .looseObject({
              calls: z
                .array(
                  z.looseObject({
                    id: z.number().optional(),
                    name: z.string(),
                    status: z.string().optional(),
                  }),
                )
                .optional(),
            })
            .safeParse(result.details);
          const outputBlocks = result.output ?? [];
          const text = outputBlocks
            .flatMap((block) => (block.type === 'text' ? [block.text] : []))
            .join('\n');
          const value = RuntimeJsonValueSchema.parse({
            output: text,
            details: details.success
              ? {
                  ...details.data,
                  ...(details.data.calls
                    ? {
                        calls: details.data.calls.map((item) => {
                          const called = catalog.get(item.name);
                          return called?.ref.source === 'mcp'
                            ? { ...item, title: called.displayName }
                            : item;
                        }),
                      }
                    : {}),
                }
              : (result.details ?? null),
          });
          const output: RuntimeToolResult = {
            value,
            modelValue: text,
            artifacts: files?.artifacts ?? [],
          };
          return {
            ...result,
            // Pi sends only output blocks to the model. Put committed receipts before bounded script logs.
            output: output.artifacts.length
              ? [
                  { type: 'text', text: JSON.stringify({ artifacts: output.artifacts }) },
                  ...outputBlocks,
                ]
              : result.output,
            details: JSON.parse(
              JSON.stringify({
                kind: 'cherry.tool-result',
                ref: scriptCapability!.ref,
                providerName: CODEMODE_TOOL_NAME,
                displayName: scriptCapability!.displayName,
                output,
              }),
            ),
          };
        },
      }),
    ],
  });
}

const SUBJECT_ARG_KEYS = [
  'path',
  'file_path',
  'filePath',
  'file_entry_id',
  'fileEntryId',
  'filename',
  'fileName',
  'url',
  'query',
  'title',
  'name',
  'skill',
  'command',
  'workbook_id',
  'document_id',
] as const;
const MAX_SUBJECT_VALUE_CHARS = 180;
const MAX_SUBJECT_JSON_CHARS = 1024;
const MAX_SUBJECT_DISPLAY_CHARS = 255;

function truncateUtf16Safe(value: string, maxUnits: number): string {
  if (value.length <= maxUnits) return value;
  let end = Math.max(0, maxUnits);
  if (end > 0) {
    const code = value.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return value.slice(0, end);
}

function fitSubjectToJsonLimit(subject: JsonObject): JsonObject {
  if (JSON.stringify(subject).length <= MAX_SUBJECT_JSON_CHARS) return subject;
  const keys = Object.keys(subject);
  if (keys.length > 1) {
    const firstKey = keys[0]!;
    const narrowed: JsonObject = { [firstKey]: subject[firstKey] };
    if (JSON.stringify(narrowed).length <= MAX_SUBJECT_JSON_CHARS) return narrowed;
    subject = narrowed;
  }
  const key = Object.keys(subject)[0];
  if (key === undefined) return {};
  const raw = subject[key];
  if (typeof raw !== 'string') return {};
  let low = 0;
  let high = raw.length;
  let best = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = truncateUtf16Safe(raw, mid);
    if (JSON.stringify({ [key]: candidate }).length <= MAX_SUBJECT_JSON_CHARS) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best ? { [key]: best } : {};
}

export function extractPiToolSubject(args: unknown, outcome?: ToolOutcome): JsonObject {
  const subject: JsonObject = {};
  if (args !== null && typeof args === 'object' && !Array.isArray(args)) {
    const record = args as Record<string, unknown>;
    let count = 0;
    for (const key of SUBJECT_ARG_KEYS) {
      const value = record[key];
      if (typeof value !== 'string') continue;
      const trimmed = value.trim();
      if (!trimmed) continue;
      subject[key] = truncateUtf16Safe(trimmed, MAX_SUBJECT_VALUE_CHARS);
      if (++count >= 2) break;
    }
  }
  if (
    Object.keys(subject).length === 0 &&
    outcome?.structuredOutput !== null &&
    typeof outcome?.structuredOutput === 'object' &&
    !Array.isArray(outcome.structuredOutput)
  ) {
    const artifacts = (outcome.structuredOutput as Record<string, unknown>).artifacts;
    if (Array.isArray(artifacts) && artifacts.length > 0) {
      const first = artifacts[0];
      if (first !== null && typeof first === 'object' && !Array.isArray(first)) {
        const entry = first as Record<string, unknown>;
        const ref =
          entry.ref !== null && typeof entry.ref === 'object' && !Array.isArray(entry.ref)
            ? (entry.ref as Record<string, unknown>)
            : undefined;
        const label =
          typeof entry.name === 'string' && entry.name.trim()
            ? entry.name.trim()
            : typeof ref?.fileEntryId === 'string' && ref.fileEntryId.trim()
              ? ref.fileEntryId.trim()
              : undefined;
        if (label) subject.artifact = truncateUtf16Safe(label, MAX_SUBJECT_VALUE_CHARS);
      }
    }
  }
  return fitSubjectToJsonLimit(subject);
}

export function formatPiToolSubject(subject: unknown): string | undefined {
  if (subject === null || typeof subject !== 'object' || Array.isArray(subject)) return undefined;
  const record = subject as Record<string, unknown>;
  for (const key of [...SUBJECT_ARG_KEYS, 'artifact']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return truncateUtf16Safe(value.trim(), MAX_SUBJECT_DISPLAY_CHARS);
    }
  }
  for (const value of Object.values(record)) {
    if (typeof value === 'string' && value.trim()) {
      return truncateUtf16Safe(value.trim(), MAX_SUBJECT_DISPLAY_CHARS);
    }
  }
  return undefined;
}

function toolApprovalId(api: Pick<HookApi, 'taskId'>, callId: string) {
  return `pi:${api.taskId}:${callId}`;
}

async function removeQuestion(
  tx: Tx,
  api: Pick<HookApi, 'conversationId' | 'taskId'>,
  callId: string,
) {
  const pending = await tx.doc(PiPendingQuestionsDoc, api.conversationId);
  if (pending.items[callId]?.taskId === api.taskId) delete pending.items[callId];
}

function clearQuestion(api: ToolExecutionApi, context: Context) {
  return api.commit((tx) => removeQuestion(tx, api, api.callId), context);
}

function boundedValidationMessage(message: string): string {
  // Upstream appends the complete input after this separator. Do not retain it in feedback.
  const diagnostic = message.split('\n\nReceived arguments:', 1)[0];
  const lines = diagnostic.split('\n');
  const issues = lines.filter((line) => line.startsWith('  - '));
  return (
    issues.length > 5
      ? [
          ...lines.filter((line) => !line.startsWith('  - ')),
          ...issues.slice(0, 5),
          `${issues.length - 5} more validation errors omitted.`,
        ].join('\n')
      : diagnostic
  ).slice(0, 2000);
}

function requireSignal(context: Context): AbortSignal {
  if (!context.abortSignal) throw new Error('A durable tool requires cancellation ownership.');
  return context.abortSignal;
}

function resultWithDetails(tool: RuntimeTool, output: RuntimeToolResult): ToolExecutionResult {
  const { modelImages, addTools, failure, ...stored } = output;
  const effectiveFailureGroup =
    failure?.scope === 'tool' ? (failure.failureGroup ?? tool.failureGroup) : undefined;
  const storedGroup = effectiveFailureGroup ?? tool.failureGroup;
  const storedOutput = {
    ...stored,
    ...(failure ? { failure: { error: failure.error, scope: failure.scope } } : {}),
  };
  const details: PiToolDetails = {
    kind: 'cherry.tool-result',
    ref: tool.ref,
    providerName: tool.providerName,
    displayName: tool.displayName,
    output: storedOutput,
    ...(storedGroup
      ? isWebFailureGroup(storedGroup)
        ? { failureGroup: WEB_FAILURE_GROUP, webFailureGroup: storedGroup }
        : { failureGroup: storedGroup }
      : {}),
  };
  return {
    output:
      tool.ref.source === 'mcp'
        ? piToolModelContent(output, true)
        : [
            { type: 'text', text: JSON.stringify(toModelToolResult(storedOutput)) },
            ...(modelImages ?? []).map((item) => ({
              type: 'image' as const,
              data: item.data,
              mimeType: item.mediaType,
            })),
          ],
    // Error values may have a different shape from a capability's success schema.
    ...(!output.failure
      ? {
          structuredOutput: {
            // Scripts can print or forward this value to a model. Use the same bounded channel
            // as direct calls; the durable details keep UI metadata and managed media intact.
            value:
              tool.ref.source === 'mcp'
                ? RuntimeJsonValueSchema.parse({ content: piToolModelContent(output, true, false) })
                : toModelToolResult(storedOutput).value,
            artifacts: output.artifacts,
          },
        }
      : {}),
    isError: output.failure !== undefined,
    // A failed nested call omits its value, so Code Mode reports its error diagnostics instead.
    ...(output.failure
      ? {
          diagnostics: [
            {
              severity: 'error' as const,
              code: output.failure.error.code,
              message: output.failure.error.message,
            },
          ],
        }
      : {}),
    ...(tool.ref.source === 'builtin' && !output.failure && addTools?.length
      ? { control: { addTools: [...addTools] } }
      : {}),
    details: JSON.parse(JSON.stringify(details)) as JsonValue,
  };
}

const toolParameterSchema = z.record(z.string(), RuntimeJsonValueSchema);

function toolParameters(tool: RuntimeTool) {
  const parameters = toolParameterSchema.parse(tool.inputSchema);
  // Some compatible endpoints require properties even for a parameterless MCP tool.
  return parameters.type === 'object' &&
    parameters.$ref === undefined &&
    !Object.hasOwn(parameters, 'properties')
    ? { ...parameters, properties: {} }
    : parameters;
}

function sameCapability(left: RuntimeTool, right: RuntimeTool): boolean {
  if (left.ref.source === 'builtin')
    return right.ref.source === 'builtin' && left.ref.capabilityId === right.ref.capabilityId;
  return (
    right.ref.source === 'mcp' &&
    left.ref.serverId === right.ref.serverId &&
    left.ref.rawToolName === right.ref.rawToolName
  );
}
