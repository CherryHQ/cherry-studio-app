/* oxlint-disable react/no-array-index-key -- Immutable server details do not carry stable IDs. */
import { InteractionCard, Typography, NoticeLine } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import type { ReactNode } from 'react';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import { useI18n, type Translate } from '@/frontend/i18n';
import type { InteractionBlock, InteractionNotice } from '@/shared/contracts/interaction';

import { type PendingToolApproval, ToolApprovalContent } from '../../ToolApprovalContent';
import type { DockPreviewSummary } from '../dockPresentation';

function formatDetailJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function DockHeader({
  disableNext,
  disablePrevious,
  meta,
  onCollapse,
  onNext,
  onPrevious,
  showStepper = false,
  stepAccessibilityLabel,
  stepLabel,
  subtitle,
  title,
}: {
  disableNext?: boolean;
  disablePrevious?: boolean;
  meta?: string;
  onCollapse: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  showStepper?: boolean;
  stepAccessibilityLabel?: string;
  stepLabel?: string;
  subtitle?: string;
  title: string;
}) {
  const { t } = useI18n();

  return (
    <InteractionCard.Header
      meta={meta}
      subtitle={subtitle}
      title={title}
      collapse={{ label: t('chat.interaction.collapse'), onPress: onCollapse }}
      step={
        showStepper && onNext && onPrevious
          ? {
              label: stepLabel,
              accessibilityLabel: stepAccessibilityLabel,
              previous: {
                label: t('chat.question.previous'),
                disabled: disablePrevious,
                onPress: onPrevious,
              },
              next: { label: t('chat.question.next'), disabled: disableNext, onPress: onNext },
            }
          : undefined
      }
    />
  );
}
export function DockActionRow({ action, dismiss }: { action: ReactNode; dismiss: ReactNode }) {
  if (!action) return dismiss;
  return (
    <Inline gap="control">
      <ContentStack size="accessory">{dismiss}</ContentStack>
      <ContentStack size="remaining">{action}</ContentStack>
    </Inline>
  );
}

export function CollapsedInteractionBar({
  onExpand,
  title,
}: {
  onExpand: () => void;
  title: string;
}) {
  const { t } = useI18n();

  return (
    <InteractionCard.Collapsed
      label={t('chat.interaction.pendingBanner', { title })}
      expandLabel={t('chat.interaction.expand')}
      onExpand={onExpand}
    />
  );
}

export function DockPreviewStrip({
  accessibilityLabel,
  detail,
  detailKey,
  preview,
  testID,
}: {
  accessibilityLabel?: string;
  detail?: InteractionDetailPayload;
  detailKey?: string;
  preview: DockPreviewSummary;
  testID?: string;
}) {
  const { t } = useI18n();

  return (
    <InteractionCard.Preview
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      text={preview.text}
      format={preview.kind}
      detail={
        detail
          ? {
              key: detailKey,
              label: t('chat.interaction.viewDetails'),
              layout: detail.kind === 'blocks' ? 'inset' : 'separate',
              render: () => renderRequestDetails(detail, t),
            }
          : undefined
      }
    />
  );
}

function renderRequestDetails(detail: InteractionDetailPayload, t: Translate) {
  switch (detail.kind) {
    case 'blocks':
      return detail.blocks.map((block, index) => <DetailBlock key={index} block={block} />);
    case 'changes':
      return detail.changes.map((change, index) => (
        <TextChangePreview key={index} change={change} t={t} />
      ));
    case 'tool-approval':
      return <ToolApprovalContent approval={detail.approval} />;
  }
}

export function DockNoticeLine({ notice, testID }: { notice: InteractionNotice; testID?: string }) {
  return <NoticeLine text={notice.text} tone={notice.tone} testID={testID} />;
}

export type InteractionDetailPayload =
  | { kind: 'blocks'; blocks: readonly InteractionBlock[]; title: string }
  | {
      kind: 'changes';
      changes: readonly { after: string; before: string; reason: string }[];
      title: string;
    }
  | { approval: PendingToolApproval; kind: 'tool-approval'; title: string };

function DetailBlock({ block }: { block: InteractionBlock }) {
  let content: ReactNode;
  switch (block.kind) {
    case 'markdown':
      content = <MarkdownText markdown={block.text} />;
      break;
    case 'text':
      content = <Typography.Compact selectable>{block.text}</Typography.Compact>;
      break;
    case 'code':
    case 'json':
      content = (
        <Typography.Caption format="code" tone="default" selectable>
          {block.kind === 'code' ? block.text : formatDetailJson(block.value)}
        </Typography.Caption>
      );
      break;
    case 'kv':
      content = block.entries.map(({ label, value }, index) => (
        <InteractionCard.DetailValue key={index} divided={index > 0} label={label} value={value} />
      ));
      break;
  }

  return (
    <ContentStack gap="snug">
      {block.title ? (
        <Typography.Compact emphasis="medium">{block.title}</Typography.Compact>
      ) : null}
      {content}
    </ContentStack>
  );
}
