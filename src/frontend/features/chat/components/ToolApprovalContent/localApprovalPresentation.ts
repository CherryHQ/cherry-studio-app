import {
  type DesktopDispatchApprovalInput,
  DesktopDispatchApprovalInputSchema,
} from '@/shared/data/types/desktopDispatchTool';
import { type CreateSkillInput, CreateSkillInputSchema } from '@/shared/data/types/skill';

import type { PendingToolApproval } from './ToolApprovalContent';

export type LocalApprovalPresentation =
  | { kind: 'desktopDispatch'; input: DesktopDispatchApprovalInput }
  | { kind: 'invalidDesktopDispatch' }
  | { kind: 'createSkill'; input: CreateSkillInput }
  | { kind: 'installSkill'; url: string }
  | { kind: 'generic'; input: unknown };

/**
 * Single interpretation boundary for specialized local tool approval payloads,
 * shared by the dock summary, confirmation buttons, and expanded detail body.
 */
export function parseLocalApprovalPresentation(
  approval: Pick<PendingToolApproval, 'toolName' | 'input'>,
): LocalApprovalPresentation {
  if (approval.toolName === 'desktop_dispatch_task') {
    const parsed = DesktopDispatchApprovalInputSchema.safeParse(approval.input);
    return parsed.success
      ? { kind: 'desktopDispatch', input: parsed.data }
      : { kind: 'invalidDesktopDispatch' };
  }

  if (approval.toolName === 'create_skill') {
    const parsed = CreateSkillInputSchema.safeParse(approval.input);
    if (parsed.success) {
      return { kind: 'createSkill', input: parsed.data };
    }
  }

  if (
    approval.toolName === 'install_skill' &&
    typeof approval.input === 'object' &&
    approval.input !== null &&
    'url' in approval.input &&
    typeof approval.input.url === 'string'
  ) {
    return { kind: 'installSkill', url: approval.input.url };
  }

  return { kind: 'generic', input: approval.input };
}
