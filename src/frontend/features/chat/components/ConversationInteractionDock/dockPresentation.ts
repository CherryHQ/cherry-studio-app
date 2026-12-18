import type { TFunction } from 'i18next';

import type {
  InteractionAction,
  InteractionBlock,
  InteractionField,
  InteractionForm,
} from '@/shared/contracts/interaction';
import { getBuiltInToolTitleKey } from '@/shared/data/types/builtInToolTitles';
import { DesktopDispatchApprovalInputSchema } from '@/shared/data/types/desktopDispatchTool';
import { CreateSkillInputSchema } from '@/shared/data/types/skill';
import { readableDesktopTargetName } from '@/shared/utils/desktopTaskPipModel';

import type { PendingToolApproval } from '../ToolApprovalContent';

export type DockPreviewSummary = {
  kind: 'code' | 'summary';
  text: string;
};

const COMPACT_SEGMENT_MAX_OPTIONS = 3;
const COMPACT_SEGMENT_MIN_OPTIONS = 2;
const COMPACT_SEGMENT_MAX_LABEL_LENGTH = 14;

/** Checks whether a form should render in the compact numbered question layout. */
export function isQuestionInteractionForm(form: InteractionForm): boolean {
  if (form.formType === 'question' || form.formType === 'native-question') return true;
  const fields = form.fields ?? [];
  return (
    form.presentation === 'stepper' &&
    fields.length > 0 &&
    fields.every((field) => field.kind === 'select')
  );
}

/** Identifies the collapsible reason text field attached to desktop approval forms. */
export function isApprovalReasonField(field: InteractionField): boolean {
  return field.id === 'reason' && field.kind === 'text';
}

/** Uses the inline guidance + dismiss footer when an approval exposes only a dismissible reason field. */
export function shouldUseInlineReasonRow(form: InteractionForm): boolean {
  if (isQuestionInteractionForm(form) || !form.dismissActionId) return false;
  if (!form.actions.some((action) => action.id === form.dismissActionId)) return false;
  const fields = form.fields ?? [];
  return fields.length === 1 && isApprovalReasonField(fields[0]);
}

/** Separates stacked decision pills from an inline footer dismiss action. */
export function partitionApprovalActions(
  form: InteractionForm,
  inlineReason: boolean,
): {
  dismissAction?: InteractionAction;
  stackActions: InteractionAction[];
} {
  if (!inlineReason || !form.dismissActionId) {
    return { stackActions: form.actions };
  }
  const dismissAction = form.actions.find((action) => action.id === form.dismissActionId);
  if (!dismissAction) {
    return { stackActions: form.actions };
  }
  return {
    dismissAction,
    stackActions: form.actions.filter((action) => action !== dismissAction),
  };
}

/** Uses an inline segmented bar for short single-choice fields without descriptions or custom text. */
export function isCompactSegmentedSelect(field: InteractionField): boolean {
  if (field.kind !== 'select' || field.multiple || field.customText) return false;
  if (
    field.options.length < COMPACT_SEGMENT_MIN_OPTIONS ||
    field.options.length > COMPACT_SEGMENT_MAX_OPTIONS
  )
    return false;
  return field.options.every(
    (option) =>
      !option.description && option.label.trim().length <= COMPACT_SEGMENT_MAX_LABEL_LENGTH,
  );
}

function firstNonEmptyLine(text: string): string {
  const line = text
    .split(/\r?\n/u)
    .map((part) => part.trim())
    .find(Boolean);
  return line ?? text.trim();
}

function summarizeBlock(block: InteractionBlock): DockPreviewSummary | undefined {
  switch (block.kind) {
    case 'code': {
      const trimmed = block.text.trim();
      return trimmed ? { kind: 'code', text: trimmed } : undefined;
    }
    case 'kv': {
      const parts = block.entries
        .map((entry) => `${entry.label}: ${entry.value}`)
        .filter((part) => part.trim().length > 2);
      if (!parts.length) return block.title ? { kind: 'summary', text: block.title } : undefined;
      return {
        kind: 'summary',
        text: block.title ? `${block.title} · ${parts[0]}` : parts.join(' · '),
      };
    }
    case 'text':
    case 'markdown': {
      const cleaned = firstNonEmptyLine(block.text).replace(/^#{1,6}\s+/u, '');
      const text = cleaned || block.title || '';
      return text ? { kind: 'summary', text } : undefined;
    }
    case 'json': {
      const text = block.title ?? JSON.stringify(block.value);
      return text ? { kind: 'summary', text } : undefined;
    }
  }
}

/** Extracts a single compact preview strip from desktop content blocks; full details expand inline inside the dock card. */
export function extractDockPreview(form: InteractionForm): DockPreviewSummary | undefined {
  const blocks = form.blocks;
  if (!blocks?.length) return undefined;
  const codeBlock = blocks.find((block) => block.kind === 'code');
  if (codeBlock) {
    const codePreview = summarizeBlock(codeBlock);
    if (codePreview) return codePreview;
  }
  for (const block of blocks) {
    const summary = summarizeBlock(block);
    if (summary) return summary;
  }
  return undefined;
}

/** Summarizes a local tool approval payload into a compact 1–2 line dock preview. */
export function summarizeToolApproval(
  approval: PendingToolApproval,
  t: TFunction,
): (DockPreviewSummary & { hasDetails: boolean; title: string }) | undefined {
  const titleKey = getBuiltInToolTitleKey(approval.toolName ?? '');
  const title = titleKey ? t(titleKey) : approval.displayName;

  if (approval.toolName === 'desktop_dispatch_task') {
    const parsed = DesktopDispatchApprovalInputSchema.safeParse(approval.input);
    if (!parsed.success) return undefined;
    const connection =
      readableDesktopTargetName(parsed.data.connectionName, parsed.data.connectionId) ??
      t('desktopDispatch.approval.unverifiedTarget', { id: parsed.data.connectionId });
    const agent =
      readableDesktopTargetName(parsed.data.agentName, parsed.data.agentId) ??
      t('desktopDispatch.approval.unverifiedTarget', { id: parsed.data.agentId });
    const destination = `${connection} › ${agent}`;
    return {
      kind: 'summary',
      text: `${destination} · ${parsed.data.title}`,
      hasDetails: true,
      title,
    };
  }

  if (approval.toolName === 'create_skill') {
    const parsed = CreateSkillInputSchema.safeParse(approval.input);
    if (parsed.success) {
      return {
        kind: 'summary',
        text: parsed.data.description
          ? `${parsed.data.name} · ${parsed.data.description}`
          : parsed.data.name,
        hasDetails: true,
        title,
      };
    }
  }

  if (
    approval.toolName === 'install_skill' &&
    typeof approval.input === 'object' &&
    approval.input !== null &&
    'url' in approval.input &&
    typeof approval.input.url === 'string'
  ) {
    return {
      kind: 'code',
      text: approval.input.url,
      hasDetails: true,
      title,
    };
  }

  if (approval.input === undefined || approval.input === null) {
    return undefined;
  }

  if (typeof approval.input === 'object') {
    const record = approval.input as Record<string, unknown>;
    if (typeof record.command === 'string' && record.command.trim()) {
      return {
        kind: 'code',
        text: record.command.trim(),
        hasDetails: true,
        title,
      };
    }
    const keys = Object.keys(record);
    if (!keys.length) return undefined;
    const summary = keys
      .slice(0, 3)
      .map((key) => {
        const val = record[key];
        const formatted =
          typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
            ? String(val)
            : JSON.stringify(val);
        return `${key}: ${formatted}`;
      })
      .join(' · ');
    return {
      kind: 'summary',
      text: summary,
      hasDetails: true,
      title,
    };
  }

  const text = String(approval.input).trim();
  if (!text) return undefined;
  return {
    kind: 'summary',
    text,
    hasDetails: true,
    title,
  };
}
