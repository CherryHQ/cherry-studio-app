import * as z from 'zod';

import type {
  PhoneControlObservation,
  PhoneControlUiTreeNode,
} from '@/shared/contracts/phoneControl';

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

type PlanStep = z.infer<typeof step>;

function matches(node: PhoneControlUiTreeNode, label: string) {
  return [node.text, node.contentDescription, node.hintText, node.resourceId].some(
    (value) => value?.trim() === label,
  );
}

function resolvePhoneStep(next: PlanStep, screen: PhoneControlObservation) {
  const editor = next.type === 'fill' || next.type === 'search';
  const matchesLabel = screen.uiTree.filter(
    (node) =>
      matches(node, next.label) &&
      (!editor || node.editable) &&
      (next.type !== 'tap' || node.clickable || node.editable) &&
      (next.type === 'see' || node.enabled !== false),
  );
  if (!matchesLabel.length) return 'wait';
  if (next.type === 'see') return 'seen';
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

export class PhonePlan {
  private index = 0;
  private waitingSince?: number;
  private dismissedKeyboard = false;

  constructor(
    private readonly steps: PlanStep[],
    readonly packageName: string,
    readonly displayId: number,
  ) {}

  get finished() {
    return this.index === this.steps.length;
  }

  stillMatches(screen: PhoneControlObservation) {
    const step = this.steps[this.index - 1];
    return !!step && typeof resolvePhoneStep(step, screen) !== 'string';
  }

  next(screen: PhoneControlObservation) {
    if (screen.packageName !== this.packageName || screen.displayId !== this.displayId)
      return 'changed';
    while (this.index < this.steps.length) {
      const step = this.steps[this.index]!;
      const result = resolvePhoneStep(step, screen);
      if (result === 'wait') {
        if (step.type === 'tap' && screen.keyboardVisible && !this.dismissedKeyboard) {
          this.dismissedKeyboard = true;
          return 'dismissKeyboard';
        }
        this.waitingSince ??= Date.now();
        return Date.now() - this.waitingSince < 3000 ? 'wait' : 'missing';
      }
      this.waitingSince = undefined;
      this.dismissedKeyboard = false;
      this.index++;
      if (result !== 'seen') return result;
    }
    return 'done';
  }
}
