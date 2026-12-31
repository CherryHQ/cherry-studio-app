import type { Translate } from '@/frontend/i18n';
import type {
  InteractionAction,
  InteractionBlock,
  InteractionField,
  InteractionForm,
} from '@/shared/contracts/interaction';
import { getBuiltInToolTitleKey } from '@/shared/data/builtInTools/titles';
import { readableDesktopTargetName } from '@/shared/utils/desktopTaskPipModel';

import type { PendingToolApproval } from '../ToolApprovalContent';
import { parseLocalApprovalPresentation } from '../ToolApprovalContent/localApprovalPresentation';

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

export function formatToolApprovalTitle(approval: PendingToolApproval, t: Translate): string {
  if (approval.mcp) {
    const { serverName: server, binding } = approval.mcp;
    if (!binding) return t('chat.tool.approval.mcpCall', { server, tool: approval.displayName });
    if (binding.state === 'enabled') return t('chat.tool.approval.mcpEnable', { server });
    if (binding.state === 'disabled') return t('chat.tool.approval.mcpDisable', { server });
    return t('chat.tool.approval.mcpRemove', { server });
  }
  if (approval.toolName === 'agent_set_avatar') return t('agent.form.setAvatar');
  const titleKey = getBuiltInToolTitleKey(approval.toolName ?? '');
  return titleKey ? t(titleKey) : approval.displayName;
}

/** Summarizes a local tool approval payload into a compact 1–2 line dock preview. */
export function summarizeToolApproval(
  approval: PendingToolApproval,
  t: Translate,
): (DockPreviewSummary & { hasDetails: boolean; title: string }) | undefined {
  const title = formatToolApprovalTitle(approval, t);
  if (approval.mcp?.binding) {
    const { agentId } = approval.mcp.binding;
    return {
      kind: 'summary',
      text: agentId === 'current' ? t('chat.tool.approval.currentAgent') : agentId,
      hasDetails: true,
      title,
    };
  }

  const presentation = parseLocalApprovalPresentation(approval);
  switch (presentation.kind) {
    case 'browser':
      return {
        kind: 'summary',
        text: `${presentation.site} · ${presentation.purpose}`,
        hasDetails: true,
        title,
      };
    case 'desktopDispatch': {
      const connection =
        readableDesktopTargetName(
          presentation.input.connectionName,
          presentation.input.connectionId,
        ) ??
        t('desktopDispatch.approval.unverifiedTarget', { id: presentation.input.connectionId });
      const agent =
        readableDesktopTargetName(presentation.input.agentName, presentation.input.agentId) ??
        t('desktopDispatch.approval.unverifiedTarget', { id: presentation.input.agentId });
      return {
        kind: 'summary',
        text: `${connection} › ${agent} · ${presentation.input.title}`,
        hasDetails: true,
        title,
      };
    }
    case 'invalidDesktopDispatch':
      return undefined;
    case 'createSkill':
      return {
        kind: 'summary',
        text: presentation.input.description
          ? `${presentation.input.name} · ${presentation.input.description}`
          : presentation.input.name,
        hasDetails: true,
        title,
      };
    case 'installSkill':
      return {
        kind: 'code',
        text: presentation.url,
        hasDetails: true,
        title,
      };
    case 'libraryAuthorizeFile':
      return {
        kind: 'summary',
        text: `${presentation.input.name} · ${t('chat.builtinTool.library.authorizeScope')}`,
        hasDetails: true,
        title,
      };
    case 'generic':
      break;
  }

  if (approval.input === undefined || approval.input === null) {
    return undefined;
  }

  if (typeof approval.input === 'object') {
    const record = approval.input as Record<string, unknown>;
    if (!approval.mcp && approval.toolName === 'diagnose_issue') {
      return {
        kind: 'summary',
        text: t('chat.tool.approval.diagnose'),
        hasDetails: true,
        title,
      };
    }
    if (
      approval.toolName === 'run_workspace' &&
      Array.isArray(record.args) &&
      record.args.every((arg) => typeof arg === 'string')
    ) {
      const name = record.action === 'run' ? [] : [record.action, 'install'];
      const connection = record.connection;
      const target =
        connection && typeof connection === 'object' && 'name' in connection
          ? [
              record.destination,
              connection.name,
              'input' in connection ? connection.input : undefined,
            ]
              .filter((entry) => typeof entry === 'string')
              .join(' · ')
          : undefined;
      return {
        kind: 'code',
        title,
        hasDetails: true,
        text:
          (target ? target + '\n' : '') +
          [...name, ...record.args]
            .map((arg) =>
              typeof arg === 'string' && /^[a-zA-Z0-9_@./:+-]+$/.test(arg)
                ? arg
                : JSON.stringify(arg),
            )
            .join(' '),
      };
    }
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

export function workspaceApprovalName(approval: PendingToolApproval) {
  const input = approval.toolName === 'run_workspace' ? approval.input : null;
  return input &&
    typeof input === 'object' &&
    'projectName' in input &&
    typeof input.projectName === 'string'
    ? input.projectName
    : undefined;
}

/** Keep the target visible when the approval is collapsed to one line. */
export function formatCollapsedToolApprovalTitle(
  approval: PendingToolApproval,
  t: Translate,
): string {
  const title = formatToolApprovalTitle(approval, t);
  const project = workspaceApprovalName(approval);
  if (project) return `${project} · ${title}`;
  const presentation = parseLocalApprovalPresentation(approval);
  if (presentation.kind === 'browser') return `${presentation.site} · ${title}`;
  if (presentation.kind === 'libraryAuthorizeFile') {
    return `${presentation.input.name} · ${title}`;
  }
  return title;
}
