import * as z from 'zod';

import {
  type DesktopDispatchApprovalInput,
  DesktopDispatchApprovalInputSchema,
} from '@/shared/data/types/desktopDispatchTool';
import { type CreateSkillInput, CreateSkillInputSchema } from '@/shared/data/types/skill';

import type { PendingToolApproval } from './types';

const browserApproval = z.object({
  site: z.string().min(1),
  input: z.object({ purpose: z.string().trim().min(1) }),
});

export type LibraryAuthorizeFileApprovalInput = {
  readonly name: string;
  readonly scope?: string;
  readonly revision?: number;
  readonly file_id?: string;
  readonly file_entry_id?: string;
};

export type LocalApprovalPresentation =
  | { kind: 'browser'; site: string; purpose: string }
  | { kind: 'desktopDispatch'; input: DesktopDispatchApprovalInput }
  | { kind: 'invalidDesktopDispatch' }
  | { kind: 'createSkill'; input: CreateSkillInput }
  | { kind: 'installSkill'; url: string }
  | { kind: 'libraryAuthorizeFile'; input: LibraryAuthorizeFileApprovalInput }
  | { kind: 'generic'; input: unknown };

/**
 * Single interpretation boundary for specialized local tool approval payloads,
 * shared by the dock summary, confirmation buttons, and expanded detail body.
 */
export function parseLocalApprovalPresentation(
  approval: Pick<PendingToolApproval, 'toolName' | 'input'>,
): LocalApprovalPresentation {
  if (approval.toolName === 'browser_open' || approval.toolName === 'browser_capture') {
    const parsed = browserApproval.safeParse(approval.input);
    if (parsed.success)
      return { kind: 'browser', site: parsed.data.site, purpose: parsed.data.input.purpose };
  }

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

  if (
    approval.toolName === 'library_authorize_file' &&
    typeof approval.input === 'object' &&
    approval.input !== null &&
    'name' in approval.input &&
    typeof approval.input.name === 'string' &&
    approval.input.name.trim().length > 0
  ) {
    const record = approval.input as Record<string, unknown>;
    return {
      kind: 'libraryAuthorizeFile',
      input: {
        name: record.name as string,
        ...(typeof record.scope === 'string' ? { scope: record.scope } : {}),
        ...(typeof record.revision === 'number' ? { revision: record.revision } : {}),
        ...(typeof record.file_id === 'string' ? { file_id: record.file_id } : {}),
        ...(typeof record.file_entry_id === 'string'
          ? { file_entry_id: record.file_entry_id }
          : {}),
      },
    };
  }

  return { kind: 'generic', input: approval.input };
}
