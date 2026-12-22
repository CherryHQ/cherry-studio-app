import { v4 as uuid } from 'uuid';
import * as z from 'zod';

import type {
  PhoneControlActionRequest,
  PhoneControlActionResult,
  PhoneControlAppInfo,
  PhoneControlObservation,
  PhoneControlTakeoverReason,
  PhoneControlTaskStep,
} from '@/shared/contracts/phoneControl';
import {
  type ActionApprovalChoice,
  type ActionRunProvenance,
  decideActionApproval,
} from '@/shared/utils/actionRiskPolicy';

import { phoneControlAppBlocked } from './phoneControlAppAccess';
import type { PhoneControlDriver, PhoneControlSurface } from './PhoneControlDriver';
import { confirmsInput } from './phoneIntent';
import {
  allowsPlanAction,
  hasEvidence,
  PhonePlan,
  type PhonePlanInput,
  phonePlanSchema,
} from './phonePlan';
import {
  actionTargets,
  classifyPhoneAction,
  detectPhoneTakeover,
  extractTransactionContext,
  findNodeByRef,
  hasMeaningfulUiTree,
  isShortSwipe,
  isSubmissionKey,
  targetsAt,
} from './phoneSafetyGuard';
import type { TaskGate } from './TaskGate';

const point = z.object({ x: z.number().min(0), y: z.number().min(0) });
const coordSpace = z.enum(['display', 'normalized']).optional();
const gestureDuration = z.number().int().min(1).max(5_000).optional();
const pressKeyEnum = z.enum([
  'back',
  'home',
  'enter',
  'search',
  'del',
  'forward_del',
  'tab',
  'escape',
  'dpad_up',
  'dpad_down',
  'dpad_left',
  'dpad_right',
  'dpad_center',
]);

const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tap'), ...point.shape, durationMs: gestureDuration, coordSpace }),
  z.object({
    type: z.literal('double_tap'),
    ...point.shape,
    durationMs: gestureDuration,
    coordSpace,
  }),
  z.object({
    type: z.literal('long_press'),
    ...point.shape,
    durationMs: gestureDuration,
    coordSpace,
  }),
  z.object({
    type: z.literal('tap_ref'),
    ref: z.string().regex(/^@?e[1-9]\d{0,3}$/i),
    refAction: z.enum(['click', 'long_click', 'scroll_forward', 'scroll_backward']).optional(),
  }),
  z.object({
    type: z.literal('swipe'),
    from: point,
    to: point,
    durationMs: gestureDuration,
    coordSpace,
  }),
  z.object({ type: z.literal('input_text'), text: z.string().max(16_384) }),
  z.object({ type: z.literal('clear_text') }),
  z.object({ type: z.literal('press_key'), key: pressKeyEnum }),
  z.object({
    type: z.literal('launch_app'),
    packageName: z
      .string()
      .max(255)
      .regex(/^(?:android|[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+)$/),
  }),
  z.object({ type: z.literal('wait'), durationMs: z.number().int().min(0).max(5_000) }),
  z.object({ type: z.literal('back') }),
  z.object({ type: z.literal('home') }),
  z.object({ type: z.literal('recents') }),
]);

export const phoneOperatorDecisionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('action'),
    action,
    description: z.string().trim().min(1).max(240),
    sensitiveAction: z.enum(['send', 'pay', 'order', 'delete', 'publish', 'other']).optional(),
  }),
  phonePlanSchema,
  z.object({ type: z.literal('capture') }),
  z.object({
    type: z.literal('takeover'),
    reason: z.enum(['login', 'captcha', 'payment', 'system_dialog', 'unknown']),
  }),
  z.object({
    type: z.literal('complete'),
    evidence: z.string().trim().min(1).max(240).optional(),
    summary: z.string().trim().min(1).max(2_000),
  }),
  z.object({ type: z.literal('error'), summary: z.string().trim().min(1).max(2_000) }),
]);

export type PhoneOperatorModel = { providerId: string; modelId: string };

export class PhoneDecisionFormatError extends Error {
  constructor() {
    super('Phone Control model returned an invalid decision.');
  }
}

export type PhoneControlTaskRequest = {
  goal: string;
  model: PhoneOperatorModel;
  conversationId?: string;
  targetPackageName?: string;
  appName?: string;
  plan?: PhonePlanInput;
  maxSteps: number;
  provenance: ActionRunProvenance;
};

export type PhoneControlTaskResult = {
  status: 'completed' | 'paused' | 'stopped' | 'error' | 'app_blocked' | 'action_denied';
  summary: string;
  steps: PhoneControlTaskStep[];
  pauseReason?: PhoneControlTakeoverReason;
  targetAppLabel?: string;
  targetPackageName?: string;
};

type DecisionInput = {
  goal: string;
  operation?: PhonePlanInput;
  targetApp?: PhoneControlAppInfo;
  apps: readonly PhoneControlAppInfo[];
  observation: PhoneControlObservation;
  recentSteps: readonly PhoneControlTaskStep[];
  remainingActions: number;
  isVerifying: boolean;
  feedback?: string;
};

export type PhoneOperatorDecider = {
  (input: DecisionInput, signal: AbortSignal): Promise<z.infer<typeof phoneOperatorDecisionSchema>>;
  readonly acceptsImages?: boolean;
};

export type PreparePhoneOperatorDecider = (
  model: PhoneOperatorModel,
  signal: AbortSignal,
  visionModel?: PhoneOperatorModel,
) => Promise<PhoneOperatorDecider>;

type OperatorTask = {
  request: PhoneControlTaskRequest;
  visionModel?: PhoneOperatorModel;
  targetApp?: PhoneControlAppInfo;
  continuingOnDisplay?: boolean;
  apps: readonly PhoneControlAppInfo[];
  isAppBlocked(packageName: string): boolean;
  ownPackageName?: string;
  isEnabled(): boolean;
  gate: TaskGate;
  signal: AbortSignal;
  getSurface(): PhoneControlSurface;
  isPreviewActive?(): boolean;
  onLaunchSettling?(until: number): void;
  onObservation(observation: PhoneControlObservation): void;
  onPhase?(phase: 'thinking' | 'searching' | 'running'): void;
  onAction(description: string): void;
  onStep(step: PhoneControlTaskStep): void;
};

const CAPTURE_RETRY_MS = 250;
const MAX_CAPTURE_ATTEMPTS = 4;
const MAX_STUCK_STREAK = 5;
const RESTRICTED_ACTION = 'Phone Control policy denied a restricted action for this run.';

/** Standard Android file/media pickers that target apps legitimately launch in-task. */
const ALLOWED_IN_TASK_PICKERS = new Set([
  'com.android.documentsui',
  'com.google.android.documentsui',
  'com.google.android.providers.media.module',
  'com.android.providers.media.module',
]);

function waitForCapture() {
  return new Promise<void>((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
}

function scaleNormalizedCoord(value: number, displayExtent: number): number {
  if (displayExtent <= 1) return 0;
  const clamped = Math.max(0, Math.min(999, value));
  return Math.round((clamped / 999) * (displayExtent - 1));
}

function resolveActionCoordinates(
  raw: PhoneControlActionRequest,
  screen: PhoneControlObservation,
): PhoneControlActionRequest {
  if (raw.type === 'tap' || raw.type === 'double_tap' || raw.type === 'long_press') {
    if (raw.coordSpace !== 'normalized') return raw;
    const { coordSpace: _cs, ...rest } = raw;
    return {
      ...rest,
      x: scaleNormalizedCoord(raw.x, screen.width),
      y: scaleNormalizedCoord(raw.y, screen.height),
    };
  }
  if (raw.type === 'swipe' && raw.coordSpace === 'normalized') {
    const { coordSpace: _cs, ...rest } = raw;
    return {
      ...rest,
      from: {
        x: scaleNormalizedCoord(raw.from.x, screen.width),
        y: scaleNormalizedCoord(raw.from.y, screen.height),
      },
      to: {
        x: scaleNormalizedCoord(raw.to.x, screen.width),
        y: scaleNormalizedCoord(raw.to.y, screen.height),
      },
    };
  }
  return raw;
}

function normalizeGesture(
  raw: PhoneControlActionRequest,
  screen: PhoneControlObservation,
): PhoneControlActionRequest {
  const scaled = resolveActionCoordinates(raw, screen);
  if (scaled.type !== 'swipe' || !isShortSwipe(scaled, screen)) return scaled;
  const { from, durationMs } = scaled;
  return {
    type: durationMs && durationMs >= 500 ? 'long_press' : 'tap',
    x: from.x,
    y: from.y,
    ...(durationMs ? { durationMs } : {}),
  };
}

function screenSignature(screen: PhoneControlObservation): string {
  const treeKey = screen.uiTree
    .slice(0, 24)
    .map((n) => `${n.text ?? n.contentDescription ?? ''}@${n.bounds.left},${n.bounds.top}`)
    .join('|');
  return `${screen.packageName ?? ''}:${screen.activityName ?? ''}:${screen.visualGrid ?? treeKey}`;
}

export function isInitialCherryWindow(
  surface: PhoneControlSurface,
  stepCount: number,
  targetPackageName: string | undefined,
  ownPackageName: string | undefined,
  packageName: string | undefined,
) {
  return (
    surface.mode === 'foreground_accessibility' &&
    stepCount === 0 &&
    !targetPackageName &&
    !!ownPackageName &&
    packageName === ownPackageName
  );
}

export class PhoneOperatorAgent {
  constructor(
    private readonly driver: PhoneControlDriver,
    private readonly prepareDecision: PreparePhoneOperatorDecider,
  ) {}

  async run(task: OperatorTask): Promise<PhoneControlTaskResult> {
    const { request, gate, signal, targetApp, apps } = task;
    const steps: PhoneControlTaskStep[] = [];
    const mayReviewPayment =
      decideActionApproval({ level: 'irreversible', payment: true }, request.provenance)
        .decision === 'ask';
    let observedApp: PhoneControlAppInfo | undefined;
    const finish = (
      status: PhoneControlTaskResult['status'],
      summary: string,
    ): PhoneControlTaskResult => {
      const app = targetApp ?? observedApp;
      return {
        status,
        summary,
        steps,
        ...(gate.pauseReason ? { pauseReason: gate.pauseReason } : {}),
        ...(app ? { targetAppLabel: app.label, targetPackageName: app.packageName } : {}),
      };
    };
    const blocked = (packageName: string): PhoneControlTaskResult => {
      gate.blockApp(packageName);
      return { ...phoneControlAppBlocked(packageName), steps };
    };
    const record = (action: PhoneControlActionRequest, detail: string, failed = false) => {
      const step = {
        stepIndex: steps.length + 1,
        action: action.type,
        detail,
        ...(failed && { failed }),
        timestamp: Date.now(),
      };
      steps.push(step);
      task.onStep(step);
    };

    try {
      let taskPlan =
        request.plan &&
        targetApp &&
        new PhonePlan('task', request.plan, targetApp.packageName, task.getSurface().displayId);
      let queued = taskPlan;
      let formatFailures = 0;
      let decide: PhoneOperatorDecider | undefined;
      let pendingLaunch = task.continuingOnDisplay ? undefined : targetApp;
      let launchSettlesAt = 0;
      const markLaunch = () => {
        launchSettlesAt = Date.now() + MAX_CAPTURE_ATTEMPTS * CAPTURE_RETRY_MS;
        task.onLaunchSettling?.(launchSettlesAt);
      };
      let attempts = 0;
      let captureFailures = 0;
      // A meaningful accessibility tree is sufficient for the first decision, too.
      let wantsScreenshot: boolean | 'auto' = 'auto';
      let lastScreenSig = '';
      let lastActionKey = '';
      let prevActionKey = '';
      let lastActionType: PhoneControlActionRequest['type'] | null = null;
      let stuckStreak = 0;
      const retryCapture = async () => {
        wantsScreenshot = true;
        if (++captureFailures >= MAX_CAPTURE_ATTEMPTS) {
          gate.pause('unknown', 'screen_unavailable');
        } else {
          await waitForCapture();
        }
      };
      let isVerifying = false;
      let feedback: string | undefined;
      let previousGeneration = gate.generation;
      let planInterruptions = gate.interruptionCount;
      let completion:
        | {
            summary: string;
            evidence: string;
            packageName: string;
            activityName?: string;
            signature: string;
          }
        | undefined;

      const decisionBudget = request.maxSteps * 2 + 6;
      while (attempts < decisionBudget) {
        await gate.waitForResume(signal);
        const generation = gate.generation;
        const observationSignal = gate.observationSignal;
        const surface = task.getSurface();
        if (previousGeneration !== generation) {
          if (planInterruptions !== gate.interruptionCount) {
            queued = undefined;
            taskPlan = undefined;
            planInterruptions = gate.interruptionCount;
            formatFailures = 0;
          }
          completion = undefined;
          wantsScreenshot = queued ? false : 'auto';
          isVerifying = false;
          captureFailures = 0;
          stuckStreak = 0;
          previousGeneration = generation;
        }

        if (!task.isEnabled()) {
          gate.stop();
          return finish('stopped', 'Phone Control task stopped.');
        }
        // Check the selected model before opening an app for a model-led task.
        // A retained display is observed first, even if the model is unavailable.
        if (pendingLaunch && !queued && !decide) {
          decide = await this.prepareDecision(request.model, signal, task.visionModel);
          if (!gate.isCurrent(generation)) continue;
        }
        if (pendingLaunch) {
          const app = pendingLaunch;
          task.onAction(app.label);
          if (!gate.isCurrent(generation)) continue;
          if (task.isAppBlocked(app.packageName)) return blocked(app.packageName);
          pendingLaunch = undefined;
          markLaunch();
          const launched = await this.driver
            .launchApp(app.packageName, surface.displayId)
            .catch(() => false);
          record(
            { type: 'launch_app', packageName: app.packageName },
            launched ? `Opened ${app.label}` : `Could not open ${app.label}`,
            !launched,
          );
          if (!launched) {
            if (await this.recoverSurface(task, surface, generation)) continue;
            if (!gate.isCurrent(generation)) continue;
            if (surface.mode === 'virtual_display') {
              gate.pause('app_conflict', 'virtual_display_conflict');
              continue;
            }
            return finish('error', `Could not open ${app.label}.`);
          }
          markLaunch();
        }

        if (!gate.isCurrent(generation)) continue;
        // Native PhoneControlPreviewView renders virtual display directly; only ask for JPEG when the model needs it.
        const previewNeedsJpeg =
          surface.mode === 'foreground_accessibility' && task.isPreviewActive?.();
        const captured: PhoneControlObservation | null = await (
          !queued && wantsScreenshot === 'auto' && !previewNeedsJpeg
            ? this.driver.captureForDecision(surface.displayId)
            : this.driver.captureState(
                surface.displayId,
                (!queued && !!wantsScreenshot) || !!previewNeedsJpeg,
              )
        ).catch(() => null);
        if (!gate.isCurrent(generation)) continue;
        const startingOnCherry = isInitialCherryWindow(
          surface,
          steps.length,
          targetApp?.packageName,
          task.ownPackageName,
          captured?.packageName,
        );
        const screen: PhoneControlObservation | null =
          startingOnCherry && captured
            ? { ...captured, uiTree: [], screenshotBase64: undefined, visualGrid: undefined }
            : captured;
        if (screen?.displayId === surface.displayId) {
          if (screen.packageName && task.isAppBlocked(screen.packageName))
            return blocked(screen.packageName);
          if (screen.blockedReason === 'keyguard') {
            gate.stop();
            return finish('stopped', 'The phone was locked.');
          }
          const takeover = detectPhoneTakeover(screen);
          if (takeover === 'payment' && !mayReviewPayment)
            return finish('action_denied', RESTRICTED_ACTION);
          const pauseReason =
            takeover ??
            (screen.packageName && screen.packageName === task.ownPackageName
              ? 'app_conflict'
              : null);
          if (
            pauseReason === 'app_conflict' &&
            surface.mode === 'foreground_accessibility' &&
            screen.packageName &&
            screen.packageName === task.ownPackageName &&
            Date.now() < launchSettlesAt
          ) {
            await waitForCapture();
            continue;
          }
          if (pauseReason && !(startingOnCherry && pauseReason === 'app_conflict')) {
            gate.pause(pauseReason);
            continue;
          }
        }
        if (!screen?.packageName || screen.displayId !== surface.displayId) {
          if (await this.recoverSurface(task, surface, generation)) continue;
          if (gate.isCurrent(generation)) await retryCapture();
          continue;
        }
        if (
          targetApp &&
          screen.packageName !== targetApp.packageName &&
          !ALLOWED_IN_TASK_PICKERS.has(screen.packageName)
        ) {
          if (Date.now() < launchSettlesAt) {
            await waitForCapture();
            continue;
          }
          gate.pause('app_conflict', 'return_to_app');
          continue;
        }
        const availableApps = targetApp
          ? []
          : apps.filter((app) => !task.isAppBlocked(app.packageName));
        const choosingApp = startingOnCherry && availableApps.length > 0 && !isVerifying;
        const needsPixels: boolean = !hasMeaningfulUiTree(screen.uiTree);
        task.onObservation(screen);
        if (!gate.isCurrent(generation)) continue;
        if (!startingOnCherry) {
          observedApp = {
            packageName: screen.packageName,
            label: screen.appLabel ?? screen.packageName,
          };
        }
        if (completion) {
          const expected = completion;
          completion = undefined;
          if (
            expected.packageName === screen.packageName &&
            expected.activityName === screen.activityName &&
            expected.signature === transactionFields(screen) &&
            hasEvidence(screen, expected.evidence)
          ) {
            gate.complete();
            return finish('completed', expected.summary);
          }
          isVerifying = false;
          feedback = 'The result changed. Check the new observation before completing.';
        }
        let plan: PhonePlan | undefined = queued;
        queued = undefined;
        let local: ReturnType<PhonePlan['next']> | undefined = plan?.next(screen);
        const pending =
          local === 'missing' && plan === taskPlan && request.plan?.type !== 'plan'
            ? plan
            : undefined;
        if (local === 'done' || local === 'missing') {
          feedback =
            local === 'done'
              ? 'Plan finished. Evaluate the actual result.'
              : 'Plan stopped (missing). Inspect the current screen. Do not repeat completed actions.';
          plan = undefined;
          local = undefined;
        }
        if (!plan) {
          // Even after the single format retry, a pending local step can finish
          // on this observation. Never ask for a third decision for that step.
          if (formatFailures >= 2) throw new PhoneDecisionFormatError();
          decide ??= await this.prepareDecision(request.model, signal, task.visionModel);
          if (!gate.isCurrent(generation)) continue;
          if (!choosingApp && needsPixels) {
            if (decide.acceptsImages === false)
              return finish(
                'error',
                'Selected model cannot inspect screens without UI text; select a vision-capable model.',
              );
            if (!screen.screenshotBase64?.trim()) {
              if (wantsScreenshot) await retryCapture();
              else wantsScreenshot = true;
              continue;
            }
          }
        }
        captureFailures = 0;
        const currentSig = screenSignature(screen);
        const repeatedNonScroll =
          !plan &&
          Boolean(lastActionKey) &&
          lastActionKey === prevActionKey &&
          lastActionType !== 'swipe' &&
          lastActionType !== 'wait';
        if (lastScreenSig && currentSig === lastScreenSig && repeatedNonScroll) {
          stuckStreak++;
          if (stuckStreak >= MAX_STUCK_STREAK) {
            return finish(
              'error',
              'The screen stopped changing after repeated actions. Please check the app state.',
            );
          }
          if (stuckStreak >= 3) {
            wantsScreenshot = true;
            feedback =
              'Warning: The screen did not change after repeating the previous action. Try a different control (@eN), scroll, or press back.';
          }
        } else {
          stuckStreak = 0;
        }
        lastScreenSig = currentSig;

        let decision: Awaited<ReturnType<PhoneOperatorDecider>> | undefined;
        let dismissKeyboard = false;
        if (!plan && decide) {
          attempts++;
          task.onPhase?.('thinking');
          try {
            decision = await decide(
              {
                goal: request.goal,
                ...(request.plan && { operation: request.plan }),
                targetApp,
                apps: availableApps,
                observation:
                  wantsScreenshot || needsPixels
                    ? screen
                    : { ...screen, screenshotBase64: undefined, visualGrid: undefined },
                recentSteps: steps.slice(-8),
                remainingActions: request.maxSteps - steps.length,
                isVerifying,
                feedback: formatFailures
                  ? 'Invalid decision. Return only a single valid JSON decision for this fresh observation. Do not repeat completed actions.'
                  : feedback,
              },
              observationSignal,
            );
          } catch (error) {
            if (!gate.isCurrent(generation)) continue;
            if (error instanceof PhoneDecisionFormatError && (!formatFailures || pending)) {
              // The page may have finished loading during inference. Give the
              // uncommitted step first chance on the new observation.
              queued = pending;
              formatFailures++;
              continue;
            }
            throw error;
          }
          if (!gate.isCurrent(generation)) continue;
          formatFailures = 0;
          if (task.isAppBlocked(screen.packageName)) return blocked(screen.packageName);

          if (decision.type === 'plan') {
            if (choosingApp || decision.steps.length > request.maxSteps - steps.length) {
              feedback = 'Choose the app first and stay within remainingActions.';
              continue;
            }
            plan = new PhonePlan('operator', decision, screen.packageName, screen.displayId);
            planInterruptions = gate.interruptionCount;
          }
        }
        if (plan) {
          local ??= plan.next(screen);
          if (local === 'wait') {
            task.onPhase?.('searching');
            queued = plan;
            wantsScreenshot = false;
            await waitForCapture();
            continue;
          }
          if (typeof local !== 'string') {
            if (local.type === 'complete') {
              gate.complete();
              return finish('completed', local.summary);
            }
            if (local.type === 'observed') {
              decision = {
                type: 'complete',
                evidence: local.label,
                summary: JSON.stringify({ observed: local.label }),
              };
            } else decision = local;
            attempts++;
          } else if (local === 'dismissKeyboard') {
            dismissKeyboard = true;
            decision = { type: 'action', action: { type: 'back' }, description: 'Hide keyboard' };
          } else {
            feedback = `Plan stopped (${local}). Inspect the current screen. Do not repeat completed actions.`;
            wantsScreenshot = 'auto';
            continue;
          }
        }
        if (!decision || decision.type === 'plan') continue;
        if (decision.type === 'takeover') {
          if (decision.reason === 'payment' && !mayReviewPayment)
            return finish('action_denied', RESTRICTED_ACTION);
          gate.pause(decision.reason);
          continue;
        }
        if (decision.type === 'error') return finish('error', decision.summary);
        if (
          choosingApp &&
          (decision.type !== 'action' ||
            (decision.action.type !== 'launch_app' && decision.action.type !== 'home'))
        ) {
          feedback = 'Choose an installed app with launch_app or use home to leave Cherry.';
          continue;
        }
        if (decision.type === 'complete') {
          if (isVerifying) {
            gate.complete();
            return finish('completed', decision.summary);
          }
          const evidence: string | undefined = decision.evidence;
          if (evidence && !needsPixels && hasEvidence(screen, evidence) && !steps.at(-1)?.failed) {
            completion = {
              summary: decision.summary,
              evidence,
              packageName: screen.packageName,
              activityName: screen.activityName,
              signature: transactionFields(screen),
            };
          }
          wantsScreenshot = !completion;
          isVerifying = true;
          feedback =
            'Verify the requested result against this fresh observation before completing.';
          continue;
        }
        if (decision.type === 'capture') {
          wantsScreenshot = true;
          feedback = screen.screenshotBase64
            ? 'A screenshot was already supplied. Use the next observation or report what you cannot verify.'
            : 'Use the screenshot if available. Some Android windows block screenshots.';
          continue;
        }
        if (steps.length >= request.maxSteps) {
          return finish(
            'error',
            'Phone Control reached its action limit before verifying the result.',
          );
        }

        const resolvedDecisionAction = resolveActionCoordinates(decision.action, screen);
        const proposed = normalizeGesture(decision.action, screen);
        if (proposed.type === 'tap_ref' && !findNodeByRef(proposed.ref, screen)) {
          wantsScreenshot = true;
          feedback = `Element ${proposed.ref} is not present in the current uiTree. Choose a valid ref or normalized coordinates.`;
          continue;
        }
        if (proposed.type === 'launch_app' && task.isAppBlocked(proposed.packageName))
          return blocked(proposed.packageName);
        if (
          proposed.type === 'input_text' &&
          surface.mode === 'foreground_accessibility' &&
          !screen.uiTree.some((node) => node.editable && node.focused)
        ) {
          wantsScreenshot = true;
          feedback = 'Focus an editable field visible in the accessibility tree before typing.';
          continue;
        }
        if (
          (proposed.type === 'launch_app' &&
            !apps.some((app) => app.packageName === proposed.packageName)) ||
          (targetApp &&
            (proposed.type === 'home' ||
              proposed.type === 'recents' ||
              (proposed.type === 'launch_app' && proposed.packageName !== targetApp.packageName)))
        ) {
          feedback = 'That action is outside the installed apps or the requested target app.';
          continue;
        }
        const risk = classifyPhoneAction(
          resolvedDecisionAction,
          screen,
          decision.description,
          decision.sensitiveAction,
        );
        if (isSubmissionKey(proposed) && !actionTargets(proposed, screen).length) {
          feedback =
            'No focused editor for submission. Inspect the screen and use a visible button.';
          wantsScreenshot = true;
          continue;
        }
        if (
          request.plan &&
          ((risk.level !== 'change' && risk.level !== 'read') ||
            (request.plan.type !== 'plan' &&
              proposed.type === 'input_text' &&
              steps.some((step) => step.action === 'input_text' && !step.failed)) ||
            !allowsPlanAction(request.plan, resolvedDecisionAction, screen))
        )
          return finish('action_denied', 'Could not verify a safe navigation target.');
        if (plan && risk.level !== 'change' && risk.level !== 'read') {
          feedback =
            'A plan encountered a sensitive or uncertain action. Reconsider it as a single action.';
          wantsScreenshot = true;
          continue;
        }
        const actionKind = risk.sensitive.kind ?? 'other';
        const approval = gate.approval.evaluate(risk, {
          actionKind,
          scopeKey: actionScopeKey(proposed, screen),
        });
        if (approval.decision === 'deny') return finish('action_denied', RESTRICTED_ACTION);
        const txBefore = risk.transactionContext;
        if (risk.payment && !txBefore?.amounts.length) {
          gate.pause('payment');
          continue;
        }
        let choice: ActionApprovalChoice | undefined;
        let confirmationToken = approval.grantedForTask ? uuid() : undefined;
        const verifyPixels =
          (approval.decision === 'ask' || approval.grantedForTask) &&
          needsVisualTargetCheck(proposed, screen);
        if (approval.decision === 'ask') {
          if (!screen.screenshotBase64?.trim() && verifyPixels) {
            wantsScreenshot = true;
            feedback = 'Check the target on the fresh screen before requesting confirmation.';
            continue;
          }
          let preview = screen;
          if (!screen.screenshotBase64?.trim() && wantsScreenshot !== true) {
            const fresh = await this.driver.captureState(surface.displayId, true);
            if (!gate.isCurrent(generation)) continue;
            if (
              !fresh ||
              !isSameActionTarget(proposed, screen, fresh) ||
              detectPhoneTakeover(fresh) ||
              task.isAppBlocked(screen.packageName) ||
              transactionFields(screen) !== transactionFields(fresh)
            ) {
              wantsScreenshot = true;
              continue;
            }
            preview = fresh;
          }
          const id = uuid();
          let returnedToTarget = surface.mode === 'virtual_display';
          const targetPackageName = screen.packageName;
          choice = await gate.requestConfirmation(
            {
              id,
              actionKind,
              riskLevel: risk.level,
              isPayment: risk.payment,
              allowTaskWide: approval.allowTaskWide,
              title: 'Confirm Android phone action',
              summary: decision.description,
              packageName: screen.packageName,
              appLabel: screen.appLabel,
              targetDescription: risk.sensitive.summary ?? undefined,
              ...confirmationPreview(proposed, preview),
              ...(txBefore && {
                transactionContext: txBefore,
                transactionSummary: txBefore.summary,
              }),
              createdAt: Date.now(),
            },
            signal,
            surface.mode === 'foreground_accessibility'
              ? async () => {
                  if (task.isAppBlocked(targetPackageName)) {
                    gate.blockApp(targetPackageName);
                    return;
                  }
                  const foreground = await this.driver.restoreForeground(
                    targetPackageName,
                    observationSignal,
                    task.isAppBlocked,
                  );
                  if (observationSignal.aborted || !foreground) return;
                  if (foreground.packageName && task.isAppBlocked(foreground.packageName)) {
                    gate.blockApp(foreground.packageName);
                  } else if (foreground.blockedReason === 'keyguard') {
                    gate.stop();
                  } else if (foreground.blockedReason) {
                    gate.pause(detectPhoneTakeover(foreground) ?? 'app_conflict');
                  } else {
                    returnedToTarget = true;
                  }
                }
              : undefined,
          );
          if (!gate.isCurrent(generation)) continue;
          if (choice === 'deny') {
            const keepDisplay = surface.mode === 'virtual_display' && !risk.payment;
            if (!keepDisplay) gate.stop();
            return finish(
              keepDisplay ? 'action_denied' : 'stopped',
              'The user declined the sensitive action.',
            );
          }
          if (!returnedToTarget) {
            gate.pause('app_conflict', 'return_to_app');
            continue;
          }
          confirmationToken = id;
        }
        // Preserve tree-only pre-dispatch verification for pointer/input actions to prevent
        // clickjacking races (e.g. a checkout dialog appearing between decision and dispatch).
        const needsTargetCheck =
          Boolean(confirmationToken) ||
          Boolean(plan && !dismissKeyboard) ||
          proposed.type === 'tap' ||
          proposed.type === 'double_tap' ||
          proposed.type === 'tap_ref' ||
          proposed.type === 'long_press' ||
          (proposed.type === 'swipe' && risk.level !== 'change') ||
          proposed.type === 'input_text' ||
          proposed.type === 'clear_text' ||
          isSubmissionKey(proposed);
        if (needsTargetCheck) {
          const current = await this.driver.captureState(surface.displayId, verifyPixels);
          if (!gate.isCurrent(generation)) continue;
          if (current?.packageName && task.isAppBlocked(current.packageName))
            return blocked(current.packageName);
          if (current?.blockedReason === 'keyguard') {
            gate.stop();
            return finish('stopped', 'The phone was locked.');
          }
          const reason = current && detectPhoneTakeover(current);
          if (reason) {
            if (reason === 'payment' && !mayReviewPayment)
              return finish('action_denied', RESTRICTED_ACTION);
            gate.pause(reason);
            continue;
          }
          if (txBefore) {
            const txAfter =
              current?.displayId === surface.displayId ? extractTransactionContext(current) : null;
            if (
              !current ||
              !txAfter?.amounts.length ||
              txAfter.summary !== txBefore.summary ||
              transactionFields(current) !== transactionFields(screen)
            ) {
              gate.pause('payment');
              continue;
            }
          }
          const currentRisk =
            current &&
            classifyPhoneAction(
              resolvedDecisionAction,
              current,
              decision.description,
              decision.sensitiveAction,
            );
          if (
            !current ||
            !isSameActionTarget(proposed, screen, current) ||
            (plan && !dismissKeyboard && !plan.stillMatches(current, local)) ||
            (verifyPixels && !isSameVisualTarget(proposed, screen, current)) ||
            (!risk.payment && currentRisk?.payment) ||
            (risk.level === 'change' && currentRisk?.level !== 'change')
          ) {
            wantsScreenshot = true;
            isVerifying = false;
            feedback = 'The Android action target changed. Re-evaluate it on the fresh screen.';
            continue;
          }
        }

        task.onPhase?.('running');
        task.onAction(decision.description);
        if (!gate.isCurrent(generation)) continue;
        if (!task.isEnabled()) {
          gate.stop();
          return finish('stopped', 'Phone Control task stopped.');
        }
        if (task.isAppBlocked(screen.packageName)) return blocked(screen.packageName);
        if (proposed.type === 'launch_app' && task.isAppBlocked(proposed.packageName))
          return blocked(proposed.packageName);
        if (choice === 'task') approval.record(choice);
        const dispatch: PhoneControlActionRequest = confirmationToken
          ? {
              ...proposed,
              confirmationToken,
              ...(screen.activityName && { expectedActivityName: screen.activityName }),
              ...approvedBounds(proposed, screen),
            }
          : proposed;
        if (dismissKeyboard) dispatch.requireKeyboardVisible = true;
        if (isSubmissionKey(proposed) && !confirmationToken) {
          dispatch.requireSearchAction = true;
        }
        prevActionKey = lastActionKey;
        lastActionKey = JSON.stringify(proposed);
        lastActionType = proposed.type;
        if (proposed.type === 'launch_app') markLaunch();
        const dispatchResult: Promise<PhoneControlActionResult> =
          startingOnCherry && proposed.type === 'home'
            ? this.driver.openHomeFromCherry(screen.packageName, signal)
            : this.driver.performAction(
                dispatch,
                surface.displayId,
                startingOnCherry ? undefined : screen.packageName,
              );
        let result: PhoneControlActionResult = await dispatchResult.catch(() => ({
          ok: false,
          message: 'native_action_failed',
        }));
        if (
          proposed.type === 'input_text' &&
          result.message === 'input_unverified' &&
          screen.uiTree.some((n) => n.focused && n.editable) &&
          gate.isCurrent(generation)
        ) {
          const fresh = await this.driver.captureState(surface.displayId, false).catch(() => null);
          if (gate.isCurrent(generation) && confirmsInput(screen, fresh, proposed.text))
            result = { ok: true };
        }
        record(
          proposed,
          result.ok ? decision.description : `Action failed: ${result.message ?? 'unknown'}`,
          !result.ok,
        );
        if (request.plan && !result.ok && result.message !== 'app_conflict')
          return finish(
            'error',
            `Could not verify ${decision.description} (${result.message ?? 'action failed'}).`,
          );
        if (proposed.type === 'launch_app' && result.ok) markLaunch();
        formatFailures = 0;
        if (result.ok && planInterruptions === gate.interruptionCount) {
          if (plan !== taskPlan && taskPlan?.acceptInput(proposed, screen)) {
            queued = taskPlan;
          } else if (plan) {
            if (local && typeof local !== 'string' && local.type === 'action') plan.commit(local);
            queued = plan;
          }
        }
        wantsScreenshot = !queued && (needsPixels || !result.ok);
        isVerifying = false;
        feedback = result.ok
          ? 'The action was dispatched. Check the screen to determine what happened.'
          : result.message === 'no_focused_input'
            ? 'Android reported no_focused_input. Tap the intended editable field before typing again.'
            : `Android reported ${result.message ?? 'an action failure'}. Inspect the screen before retrying.`;
        if (!result.ok && gate.isCurrent(generation)) {
          if (result.message === 'app_conflict') gate.pause('app_conflict');
          else await this.recoverSurface(task, surface, generation);
        }
      }
      return finish(
        'error',
        'Phone Control reached its decision limit before verifying the result.',
      );
    } catch (error) {
      if (gate.pauseReason === 'confirmation_timeout')
        return finish('stopped', 'confirmation_timeout');
      if (gate.appBlocked) return { ...phoneControlAppBlocked(gate.appBlocked), steps };
      if (signal.aborted || gate.status === 'stopped')
        return finish('stopped', 'Phone Control task stopped.');
      return finish('error', error instanceof Error ? error.message : 'Phone Control task failed.');
    }
  }

  private async recoverSurface(
    task: OperatorTask,
    surface: PhoneControlSurface,
    generation: number,
  ) {
    if (surface.mode !== 'virtual_display') return false;
    if (await this.driver.isSurfaceAvailable(surface).catch(() => false)) return false;
    if (!task.gate.isCurrent(generation)) return false;
    await this.driver.destroyVirtualDisplay().catch(() => undefined);
    if (task.gate.isCurrent(generation)) {
      task.gate.pause('shell_disconnected');
    }
    return true;
  }
}

function transactionFields(screen: PhoneControlObservation) {
  return screen.uiTree
    .filter(
      ({ text, contentDescription, checked }) =>
        text || contentDescription || checked !== undefined,
    )
    .map(({ text, contentDescription, resourceId, bounds, checked }) =>
      JSON.stringify([
        resourceId,
        bounds.left,
        bounds.top,
        bounds.right,
        bounds.bottom,
        text,
        contentDescription,
        checked,
      ]),
    )
    .sort()
    .join('\n');
}

function approvedBounds(action: PhoneControlActionRequest, screen: PhoneControlObservation) {
  const start =
    action.type === 'swipe' ? targetsAt(action.from, screen) : actionTargets(action, screen);
  const end = action.type === 'swipe' ? targetsAt(action.to, screen) : [];
  return {
    ...(start[0] && { expectedTargetBounds: start[0].bounds }),
    ...(end[0] && { expectedSwipeEndBounds: end[0].bounds }),
  };
}

function isSameActionTarget(
  action: PhoneControlActionRequest,
  original: PhoneControlObservation,
  current: PhoneControlObservation,
) {
  if (
    current.blockedReason ||
    current.hasPasswordField ||
    original.displayId !== current.displayId ||
    original.packageName !== current.packageName ||
    (original.activityName ?? null) !== (current.activityName ?? null) ||
    original.width !== current.width ||
    original.height !== current.height
  )
    return false;
  const before = actionTargets(action, original).map(
    ({ index: _index, ref: _ref, ...node }) => node,
  );
  const after = actionTargets(action, current).map(({ index: _index, ref: _ref, ...node }) => node);
  return JSON.stringify(before) === JSON.stringify(after);
}

function needsVisualTargetCheck(
  action: PhoneControlActionRequest,
  screen: PhoneControlObservation,
) {
  if (action.type === 'swipe') {
    return [action.from, action.to].some((point) => !hasMeaningfulUiTree(targetsAt(point, screen)));
  }
  return !hasMeaningfulUiTree(actionTargets(action, screen));
}

const GRID_SIZE = 16;
const VISUAL_GRID = /^[0-9a-f]{512}$/;

function isSameVisualTarget(
  action: PhoneControlActionRequest,
  original: PhoneControlObservation,
  current: PhoneControlObservation,
) {
  if (!original.screenshotBase64?.trim() || !current.screenshotBase64?.trim()) return false;
  const { visualGrid: before, width, height } = original;
  const after = current.visualGrid;
  const points =
    action.type === 'swipe'
      ? [action.from, action.to]
      : action.type === 'tap' || action.type === 'double_tap' || action.type === 'long_press'
        ? [action]
        : action.type === 'tap_ref'
          ? (() => {
              const target = findNodeByRef(action.ref, original);
              return target ? [target.center] : [];
            })()
          : [];
  if (
    !points.length ||
    !before ||
    !after ||
    !VISUAL_GRID.test(before) ||
    !VISUAL_GRID.test(after)
  ) {
    return original.screenshotBase64 === current.screenshotBase64;
  }
  if (points.some(({ x, y }) => x < 0 || x >= width || y < 0 || y >= height)) return false;
  const cells = points.map(({ x, y }) => ({
    column: Math.floor((x * GRID_SIZE) / width),
    row: Math.floor((y * GRID_SIZE) / height),
  }));
  let stable = 0;
  for (let i = 0; i < GRID_SIZE * GRID_SIZE; i++) {
    const offset = i * 2;
    const delta = Math.abs(
      Number.parseInt(before.slice(offset, offset + 2), 16) -
        Number.parseInt(after.slice(offset, offset + 2), 16),
    );
    if (delta <= 20) stable++;
    if (
      delta > 18 &&
      cells.some(
        ({ column, row }) =>
          Math.abs(column - (i % GRID_SIZE)) <= 1 && Math.abs(row - Math.floor(i / GRID_SIZE)) <= 1,
      )
    )
      return false;
  }
  return stable >= 0.85 * GRID_SIZE * GRID_SIZE;
}

function actionScopeKey(action: PhoneControlActionRequest, screen: PhoneControlObservation) {
  const targets = actionTargets(action, screen).map(
    ({ resourceId, text, contentDescription, bounds }) => [
      resourceId,
      text,
      contentDescription,
      bounds,
    ],
  );
  return JSON.stringify([screen.packageName, screen.activityName, action.type, targets]);
}

function confirmationPreview(action: PhoneControlActionRequest, screen: PhoneControlObservation) {
  if (!screen.screenshotBase64) return {};
  const point =
    action.type === 'tap' || action.type === 'double_tap' || action.type === 'long_press'
      ? action
      : action.type === 'swipe'
        ? action.from
        : actionTargets(action, screen)[0]?.center;
  return {
    screenshotBase64: screen.screenshotBase64,
    ...(point &&
      screen.width > 0 &&
      screen.height > 0 && {
        ...(action.type === 'swipe' && { targetEndPoint: action.to }),
        targetPoint: {
          x: point.x,
          y: point.y,
          displayWidth: screen.width,
          displayHeight: screen.height,
        },
      }),
  };
}
