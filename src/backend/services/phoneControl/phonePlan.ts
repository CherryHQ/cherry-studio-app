import * as z from 'zod';

import type {
  PhoneControlActionRequest,
  PhoneControlObservation,
  PhoneControlUiTreeNode,
} from '@/shared/contracts/phoneControl';

import { isSaveDraft, resolvePhoneIntent, type Stage } from './phoneIntent';
import { actionTargets } from './phoneSafetyGuard';

const label = z.string().trim().min(1).max(240);
const step = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('tap'), label }),
  z.strictObject({ type: z.literal('fill'), label, text: z.string().min(1).max(16_384) }),
  z.strictObject({ type: z.literal('search'), label }),
  z.strictObject({ type: z.literal('see'), label }),
]);

export const phonePlanSchema = z.strictObject({
  type: z.literal('plan'),
  steps: z.array(step).min(1).max(30),
});

// The chat and the operator share one action vocabulary. Only the chat chooses
// a task boundary. A model replan cannot change it after a layout mismatch.
export const phoneOperationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('operate') }),
  phonePlanSchema,
  z.strictObject({
    type: z.literal('search'),
    query: z.string().trim().min(1).max(200),
    read: z.boolean().describe('Open and read the first result when requested.'),
  }),
  z.strictObject({
    type: z.literal('draft'),
    text: z
      .string()
      .min(1)
      .max(300)
      .refine((text) => !!text.trim()),
  }),
]);
export type PhonePlanInput = Exclude<z.infer<typeof phoneOperationSchema>, { type: 'operate' }>;

type PlanStep = z.infer<typeof step>;

export function hasEvidence(screen: PhoneControlObservation, label: string) {
  return screen.uiTree.some(
    (node) =>
      !node.editable &&
      !node.isShowingHintText &&
      (node.text?.trim() === label || node.contentDescription?.trim() === label),
  );
}

function matches(node: PhoneControlUiTreeNode, label: string) {
  return [node.text, node.contentDescription, node.hintText, node.resourceId].some(
    (value) => value?.trim() === label,
  );
}

function resolvePhoneStep(next: PlanStep, screen: PhoneControlObservation) {
  if (next.type === 'see') return hasEvidence(screen, next.label) ? 'seen' : 'wait';
  const editor = next.type === 'fill' || next.type === 'search';
  const matchesLabel = screen.uiTree.filter(
    (node) =>
      matches(node, next.label) &&
      (!editor || node.editable) &&
      (next.type !== 'tap' || node.clickable || node.editable) &&
      node.enabled !== false,
  );
  if (!matchesLabel.length) return 'wait';
  if (matchesLabel.length !== 1) return 'ambiguous';
  const node = matchesLabel[0]!;
  if (editor && !node.focused) return 'wait';
  if (next.type === 'search' && !node.searchAction) return 'unsupported';
  const action =
    next.type === 'tap'
      ? { type: 'tap_ref' as const, ref: node.ref ?? `@e${node.index + 1}` }
      : next.type === 'fill'
        ? { type: 'input_text' as const, text: next.text }
        : { type: 'press_key' as const, key: 'search' as const };
  return {
    type: 'action' as const,
    action,
    description: node.editable
      ? node.hintText?.trim() || (next.type === 'search' ? 'Search' : 'Edit')
      : next.label,
  };
}

// The original task still bounds any replacement steps after an interruption or a layout change.
export function allowsPlanAction(
  plan: PhonePlanInput,
  action: PhoneControlActionRequest,
  screen: PhoneControlObservation,
) {
  if (
    action.type === 'clear_text' ||
    (action.type === 'press_key' && (action.key === 'del' || action.key === 'forward_del'))
  )
    return false;
  if (action.type === 'input_text') {
    if (plan.type === 'plan')
      return plan.steps.some((step) => step.type === 'fill' && step.text === action.text);
    const fields = actionTargets(action, screen);
    const field = fields[0];
    if (fields.length !== 1 || !field || field.enabled === false) return false;
    return plan.type === 'search'
      ? action.text === plan.query
      : action.text === plan.text && (!field.text || !!field.isShowingHintText);
  }
  return plan.type !== 'draft' || !actionTargets(action, screen).some(isSaveDraft);
}

// A plan is scoped to the app and display it started on. Reading an action
// does not commit it: a second tree must still resolve to that same action.
export class PhonePlan {
  private index = 0;
  private stage: Stage = 'start';
  private scrolls = 0;
  private waitingSince?: number;
  private dismissedKeyboard = false;

  constructor(
    private readonly source: 'task' | 'operator',
    private readonly input: PhonePlanInput,
    private readonly packageName: string,
    private readonly displayId: number,
  ) {}

  private resolve(screen: PhoneControlObservation) {
    if (screen.packageName !== this.packageName || screen.displayId !== this.displayId)
      return 'changed';
    if (this.input.type !== 'plan')
      return resolvePhoneIntent(screen, this.input, this.stage, this.scrolls) ?? 'wait';
    const step = this.input.steps[this.index];
    return step ? resolvePhoneStep(step, screen) : 'done';
  }

  // A model can navigate an unfamiliar editor. Rejoin only after the original
  // task's exact text was dispatched successfully, never by replaying the write.
  acceptInput(action: PhoneControlActionRequest, screen: PhoneControlObservation) {
    if (
      action.type !== 'input_text' ||
      this.input.type === 'plan' ||
      screen.packageName !== this.packageName ||
      screen.displayId !== this.displayId
    )
      return false;
    this.stage = this.input.type === 'search' ? 'entered' : 'written';
    this.waitingSince = undefined;
    return true;
  }

  stillMatches(
    screen: PhoneControlObservation,
    expected: ReturnType<PhonePlan['next']> | undefined,
  ) {
    const step = this.resolve(screen);
    return (
      typeof step !== 'string' &&
      step.type === 'action' &&
      JSON.stringify(step) === JSON.stringify(expected)
    );
  }

  next(screen: PhoneControlObservation) {
    let step = this.resolve(screen);
    while (step === 'seen' && this.input.type === 'plan') {
      const seen = this.input.steps[this.index++]!;
      this.waitingSince = undefined;
      if (this.index === this.input.steps.length) {
        // A model-proposed sequence can be just one part of the original task.
        if (this.source === 'operator') return 'done';
        return { type: 'observed' as const, label: seen.label };
      }
      step = this.resolve(screen);
    }
    if (step === 'wait') {
      if (
        this.input.type === 'plan' &&
        this.input.steps[this.index]?.type === 'tap' &&
        screen.keyboardVisible &&
        !this.dismissedKeyboard
      ) {
        this.dismissedKeyboard = true;
        return 'dismissKeyboard';
      }
      this.waitingSince ??= Date.now();
      const timeout = this.stage === 'preview' || this.stage === 'results' ? 6000 : 3000;
      return Date.now() - this.waitingSince < timeout ? 'wait' : 'missing';
    }
    return step;
  }

  commit(step: Extract<ReturnType<PhonePlan['next']>, { type: 'action' }>) {
    this.dismissedKeyboard = false;
    this.waitingSince = undefined;
    if ('next' in step) {
      if (this.stage !== step.next) this.scrolls = 0;
      if (step.action.type === 'swipe') this.scrolls++;
      this.stage = step.next;
    } else this.index++;
  }
}
