import { v4 as uuid } from 'uuid';
import * as z from 'zod';

import type {
  PhoneControlActionRequest,
  PhoneControlAppInfo,
  PhoneControlTakeoverReason,
  PhoneControlTaskStep,
} from '@/shared/contracts/phoneControl';

import type {
  PhoneControlDriver,
  PhoneControlObservation,
  PhoneControlSurface,
} from './PhoneControlDriver';
import { actionTargets, classifyPhoneAction, detectPhoneTakeover } from './PhoneSafetyGuard';
import type { TaskGate } from './TaskGate';

const point = z.strictObject({ x: z.number().min(0), y: z.number().min(0) });
const gestureDuration = z.number().int().min(1).max(5_000).optional();
const action = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('tap'), ...point.shape, durationMs: gestureDuration }),
  z.strictObject({ type: z.literal('long_press'), ...point.shape, durationMs: gestureDuration }),
  z.strictObject({ type: z.literal('swipe'), from: point, to: point, durationMs: gestureDuration }),
  z.strictObject({ type: z.literal('input_text'), text: z.string().max(16_384) }),
  z.strictObject({ type: z.literal('launch_app'), packageName: z.string().min(1).max(255) }),
  z.strictObject({ type: z.literal('wait'), durationMs: z.number().int().min(0).max(5_000) }),
  z.strictObject({ type: z.literal('back') }),
  z.strictObject({ type: z.literal('home') }),
  z.strictObject({ type: z.literal('recents') }),
]);

export const phoneOperatorDecisionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('action'),
    action,
    description: z.string().trim().min(1).max(240),
    sensitiveAction: z.enum(['send', 'pay', 'order', 'delete', 'publish', 'other']).optional(),
  }),
  z.strictObject({ type: z.literal('capture') }),
  z.strictObject({
    type: z.literal('takeover'),
    reason: z.enum(['login', 'captcha', 'payment', 'system_dialog', 'unknown']),
  }),
  z.strictObject({ type: z.literal('complete'), summary: z.string().trim().min(1).max(2_000) }),
  z.strictObject({ type: z.literal('error'), summary: z.string().trim().min(1).max(2_000) }),
]);

export type PhoneOperatorModel = { providerId: string; modelId: string };

export type PhoneControlTaskRequest = {
  goal: string;
  model: PhoneOperatorModel;
  conversationId?: string;
  targetPackageName?: string;
  maxSteps: number;
};

export type PhoneControlTaskResult = {
  status: 'completed' | 'paused' | 'stopped' | 'error';
  summary: string;
  steps: PhoneControlTaskStep[];
  pauseReason?: PhoneControlTakeoverReason;
  targetAppLabel?: string;
  targetPackageName?: string;
};

type DecisionInput = {
  goal: string;
  targetApp?: PhoneControlAppInfo;
  apps: readonly PhoneControlAppInfo[];
  observation: PhoneControlObservation;
  recentSteps: readonly PhoneControlTaskStep[];
  remainingActions: number;
  isVerifying: boolean;
  feedback?: string;
};

export type PhoneOperatorDecider = (
  input: DecisionInput,
  signal: AbortSignal,
) => Promise<z.infer<typeof phoneOperatorDecisionSchema>>;

export type PreparePhoneOperatorDecider = (
  model: PhoneOperatorModel,
  signal: AbortSignal,
  visionModel?: PhoneOperatorModel,
) => Promise<PhoneOperatorDecider>;

type OperatorTask = {
  request: PhoneControlTaskRequest;
  visionModel?: PhoneOperatorModel;
  targetApp?: PhoneControlAppInfo;
  apps: readonly PhoneControlAppInfo[];
  confirmSensitiveActions: boolean;
  ownPackageName?: string;
  isEnabled(): boolean;
  gate: TaskGate;
  signal: AbortSignal;
  getSurface(): PhoneControlSurface;
  onSurface(surface: PhoneControlSurface): void;
  onObservation(observation: PhoneControlObservation): void;
  onAction(description: string): void;
  onStep(step: PhoneControlTaskStep): void;
};

const CAPTURE_RETRY_MS = 250;
const MAX_CAPTURE_ATTEMPTS = 4;

export class PhoneOperatorAgent {
  constructor(
    private readonly driver: PhoneControlDriver,
    private readonly prepareDecision: PreparePhoneOperatorDecider,
  ) {}

  async run(task: OperatorTask): Promise<PhoneControlTaskResult> {
    const { request, gate, signal, targetApp, apps } = task;
    const steps: PhoneControlTaskStep[] = [];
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
    const record = (action: PhoneControlActionRequest, detail: string) => {
      const step = {
        stepIndex: steps.length + 1,
        action: action.type,
        detail,
        timestamp: Date.now(),
      };
      steps.push(step);
      task.onStep(step);
    };

    try {
      const decide = await this.prepareDecision(request.model, signal, task.visionModel);
      let pendingLaunch = targetApp;
      let launchSettlesAt = 0;
      let attempts = 0;
      let captureFailures = 0;
      let wantsScreenshot = true;
      let isVerifying = false;
      let feedback: string | undefined;
      let previousGeneration = gate.generation;

      // Read-backs, screenshot requests and rejected actions also consume the decision budget.
      const decisionBudget = request.maxSteps * 2 + 6;
      while (attempts < decisionBudget) {
        await gate.waitForResume(signal);
        const generation = gate.generation;
        const observationSignal = gate.observationSignal;
        const surface = task.getSurface();
        if (previousGeneration !== generation) {
          wantsScreenshot = true;
          isVerifying = false;
          captureFailures = 0;
          previousGeneration = generation;
        }

        if (!task.isEnabled()) {
          gate.stop();
          return finish('stopped', 'Phone Control task stopped.');
        }
        if (pendingLaunch) {
          const app = pendingLaunch;
          task.onAction(`Open ${app.label}`);
          if (!gate.isCurrent(generation)) continue;
          pendingLaunch = undefined;
          const launched = await this.driver.launchApp(app.packageName, surface.displayId);
          record(
            { type: 'launch_app', packageName: app.packageName },
            launched ? `Opened ${app.label}` : `Could not open ${app.label}`,
          );
          if (!launched) {
            if (await this.recoverSurface(task, surface, generation)) continue;
            if (!gate.isCurrent(generation)) continue;
            if (surface.mode === 'virtual_display') {
              gate.pause('app_conflict', `Could not open ${app.label} on the virtual display.`);
              continue;
            }
            return finish('error', `Could not open ${app.label}.`);
          }
          launchSettlesAt = Date.now() + MAX_CAPTURE_ATTEMPTS * CAPTURE_RETRY_MS;
        }

        if (!gate.isCurrent(generation)) continue;
        const screen = await this.driver.captureState(surface.displayId, wantsScreenshot);
        if (!gate.isCurrent(generation)) continue;
        if (screen?.displayId === surface.displayId) {
          if (screen.blockedReason === 'keyguard') {
            gate.stop();
            return finish('stopped', 'The phone was locked.');
          }
          const takeover = detectPhoneTakeover(screen);
          if (takeover || (screen.packageName && screen.packageName === task.ownPackageName)) {
            gate.pause(takeover ?? 'app_conflict');
            continue;
          }
        }
        if (!screen?.packageName || screen.displayId !== surface.displayId) {
          if (await this.recoverSurface(task, surface, generation)) continue;
          if (!gate.isCurrent(generation)) continue;
          if (++captureFailures >= MAX_CAPTURE_ATTEMPTS) {
            gate.pause('unknown', 'Open an accessible app on the selected display, then resume.');
          } else {
            await new Promise<void>((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
          }
          continue;
        }
        captureFailures = 0;
        if (targetApp && screen.packageName !== targetApp.packageName) {
          if (Date.now() < launchSettlesAt) {
            await new Promise<void>((resolve) => setTimeout(resolve, CAPTURE_RETRY_MS));
            continue;
          }
          gate.pause('app_conflict', `Return to ${targetApp.label}, then resume.`);
          continue;
        }
        observedApp = {
          packageName: screen.packageName,
          label: screen.appLabel ?? screen.packageName,
        };
        if (
          !wantsScreenshot &&
          !screen.uiTree.some(({ text, contentDescription, resourceId }) =>
            Boolean(text || contentDescription || resourceId),
          )
        ) {
          wantsScreenshot = true;
          continue;
        }
        task.onObservation(screen);
        if (!gate.isCurrent(generation)) continue;

        attempts++;
        let decision: Awaited<ReturnType<PhoneOperatorDecider>>;
        try {
          decision = await decide(
            {
              goal: request.goal,
              targetApp,
              apps: targetApp ? [] : apps,
              observation: screen,
              recentSteps: steps.slice(-8),
              remainingActions: request.maxSteps - steps.length,
              isVerifying,
              feedback,
            },
            observationSignal,
          );
        } catch (error) {
          if (!gate.isCurrent(generation)) continue;
          throw error;
        }
        if (!gate.isCurrent(generation)) continue;

        if (decision.type === 'takeover') {
          gate.pause(decision.reason);
          continue;
        }
        if (decision.type === 'error') return finish('error', decision.summary);
        if (decision.type === 'complete') {
          if (isVerifying) {
            gate.complete();
            return finish('completed', decision.summary);
          }
          wantsScreenshot = true;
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

        const proposed = decision.action;
        if (
          proposed.type === 'input_text' &&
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
          proposed,
          screen,
          decision.description,
          decision.sensitiveAction,
        );
        const needsTargetCheck =
          proposed.type === 'tap' ||
          proposed.type === 'long_press' ||
          proposed.type === 'input_text';
        const confirmationKind = task.confirmSensitiveActions ? risk.sensitive.kind : null;
        const checkImage = Boolean(confirmationKind && !hasLabeledTarget(proposed, screen));
        let confirmationToken: string | undefined;
        if (confirmationKind) {
          if (checkImage && !screen.screenshotBase64) {
            wantsScreenshot = true;
            feedback = 'An unlabeled control needs a screenshot before confirmation.';
            continue;
          }
          const id = uuid();
          let returnedToTarget = surface.mode === 'virtual_display';
          const targetPackageName = screen.packageName;
          const approved = await gate.requestConfirmation(
            {
              id,
              actionKind: confirmationKind,
              title: 'Confirm Android phone action',
              summary: decision.description,
              packageName: screen.packageName,
              appLabel: screen.appLabel,
              targetDescription: risk.sensitive.summary ?? undefined,
              createdAt: Date.now(),
            },
            signal,
            surface.mode === 'foreground_accessibility'
              ? async () => {
                  const foreground = await this.driver.restoreForeground(
                    targetPackageName,
                    observationSignal,
                  );
                  if (observationSignal.aborted || !foreground) return;
                  if (foreground.blockedReason === 'keyguard') {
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
          if (!approved) {
            gate.stop();
            return finish('stopped', 'The user declined the sensitive action.');
          }
          if (!returnedToTarget) {
            gate.pause(
              'app_conflict',
              'Return to the target app and resume to review the action again.',
            );
            continue;
          }
          confirmationToken = id;
        }
        if (needsTargetCheck) {
          const current = await this.driver.captureState(surface.displayId, checkImage);
          if (!gate.isCurrent(generation)) continue;
          if (current?.blockedReason === 'keyguard') {
            gate.stop();
            return finish('stopped', 'The phone was locked.');
          }
          const reason = current && detectPhoneTakeover(current);
          if (reason) {
            gate.pause(reason);
            continue;
          }
          if (!current || !isSameActionTarget(proposed, screen, current, checkImage)) {
            wantsScreenshot = true;
            isVerifying = false;
            feedback = 'The Android action target changed. Re-evaluate it on the fresh screen.';
            continue;
          }
        }

        task.onAction(decision.description);
        if (!gate.isCurrent(generation)) continue;
        if (!task.isEnabled()) {
          gate.stop();
          return finish('stopped', 'Phone Control task stopped.');
        }
        const targetBounds = confirmationToken
          ? actionTargets(proposed, screen)[0]?.bounds
          : undefined;
        const dispatch = confirmationToken
          ? {
              ...proposed,
              confirmationToken,
              ...(screen.activityName && { expectedActivityName: screen.activityName }),
              ...(targetBounds && { expectedTargetBounds: targetBounds }),
            }
          : proposed;
        const result = await this.driver
          .performAction(dispatch, surface.displayId, screen.packageName)
          .catch(() => ({ ok: false, message: 'native_action_failed' }));
        record(
          proposed,
          result.ok ? decision.description : `Action failed: ${result.message ?? 'unknown'}`,
        );
        wantsScreenshot = !result.ok;
        isVerifying = false;
        feedback = result.ok
          ? 'The action was dispatched. Check the screen to determine what happened.'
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
    task.gate.pause(
      'shell_disconnected',
      'The virtual display was lost. Open the app on the phone to resume.',
    );
    await this.driver.destroyVirtualDisplay().catch(() => undefined);
    task.onSurface({ mode: 'foreground_accessibility', displayId: 0 });
    return true;
  }
}

function isSameActionTarget(
  action: PhoneControlActionRequest,
  original: PhoneControlObservation,
  current: PhoneControlObservation,
  checkImage: boolean,
) {
  if (
    original.displayId !== current.displayId ||
    original.packageName !== current.packageName ||
    original.activityName !== current.activityName ||
    original.width !== current.width ||
    original.height !== current.height
  )
    return false;
  const before = actionTargets(action, original).map(({ index: _index, ...node }) => node);
  const after = actionTargets(action, current).map(({ index: _index, ...node }) => node);
  return (
    JSON.stringify(before) === JSON.stringify(after) &&
    (!checkImage ||
      (Boolean(original.screenshotBase64) &&
        original.screenshotBase64 === current.screenshotBase64))
  );
}

function hasLabeledTarget(action: PhoneControlActionRequest, screen: PhoneControlObservation) {
  return actionTargets(action, screen).some(
    (node) => node.text || node.contentDescription || node.resourceId,
  );
}
