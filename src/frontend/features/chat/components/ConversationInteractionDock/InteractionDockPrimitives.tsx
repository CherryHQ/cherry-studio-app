/* oxlint-disable react/no-array-index-key -- Immutable blocks and key-value rows do not carry stable IDs. */
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import ChevronUpIcon from '@cherrystudio/app-icons/icons/chevron-up';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import {
  BackgroundPressExclusion,
  Button,
  Input,
  Surface,
  TactilePressable,
  Typography,
} from '@cherrystudio/ui/components';
import {
  KeyboardSpacer,
  KEYBOARD_CLEARANCE_GAP,
  SHEET_GEOMETRY,
  SHEET_SURFACE_STYLE,
  Inline,
  ContentStack,
} from '@cherrystudio/ui/layout';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import type { InteractionBlock, InteractionNotice } from '@/shared/contracts/interaction';

import { type PendingToolApproval, ToolApprovalContent } from '../ToolApprovalSheet';
import type { DockPreviewSummary } from './dockPresentation';

const TOP_CLEARANCE_OFFSET = 72;
const MIN_SHEET_HEIGHT = 240;

function formatDetailJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function DockCardSurface({
  avoidKeyboard = true,
  children,
  footer,
  footerBordered = false,
  header,
  onHeightChange,
  testID,
}: {
  avoidKeyboard?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
  footerBordered?: boolean;
  header?: ReactNode;
  onHeightChange?: (height: number) => void;
  testID?: string;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, KEYBOARD_CLEARANCE_GAP);
  const maxHeight = Math.max(MIN_SHEET_HEIGHT, windowHeight - insets.top - TOP_CLEARANCE_OFFSET);

  return (
    <BackgroundPressExclusion>
      <View className="w-full self-center shadow-md" style={{ maxWidth: SHEET_GEOMETRY.maxWidth }}>
        <View
          className="w-full overflow-hidden rounded-b-none border-x border-t border-border bg-popover"
          style={[SHEET_SURFACE_STYLE, { maxHeight }]}
          testID={testID}
        >
          <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
          <View
            className="min-h-0 shrink"
            onLayout={
              onHeightChange
                ? (event) => onHeightChange(event.nativeEvent.layout.height)
                : undefined
            }
          >
            {header ? <View className="shrink-0 px-5 pt-4 pb-3">{header}</View> : null}
            {children ? <View className="min-h-0 shrink">{children}</View> : null}
            {footer ? (
              <View
                className={`shrink-0 px-5 ${footerBordered ? 'border-t border-border pt-3' : 'pt-2'}`}
                style={{ paddingBottom: bottomInset }}
              >
                {footer}
              </View>
            ) : (
              <View className="shrink-0" style={{ height: bottomInset }} />
            )}
          </View>
          {avoidKeyboard ? (
            <KeyboardSpacer bottomInset={bottomInset} testID="interaction-dock-keyboard-spacer" />
          ) : null}
        </View>
      </View>
    </BackgroundPressExclusion>
  );
}

export function DockHeader({
  collapsible = true,
  disableNext,
  disablePrevious,
  meta,
  onCollapse,
  onNext,
  onPrevious,
  showStepper = false,
  stepAccessibilityLabel,
  stepLabel,
  title,
}: {
  collapsible?: boolean;
  disableNext?: boolean;
  disablePrevious?: boolean;
  meta?: string;
  onCollapse?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  showStepper?: boolean;
  stepAccessibilityLabel?: string;
  stepLabel?: string;
  title: string;
}) {
  const { t } = useTranslation();

  return (
    <Inline align="start" gap="control" justify="between" size="fixed">
      <View className="min-h-7 min-w-0 flex-1 justify-center">
        <Typography.Body emphasis="medium" numberOfLines={3}>
          {title}
        </Typography.Body>
      </View>
      {showStepper || meta || collapsible ? (
        <Inline gap="detail" size="fixed">
          {meta && !showStepper ? (
            <Text className="pr-1 text-muted-foreground text-xs tabular-nums" numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
          {showStepper ? (
            <>
              <TactilePressable
                accessibilityLabel={t('chat.question.previous')}
                accessibilityRole="button"
                accessibilityState={{ disabled: Boolean(disablePrevious) }}
                className="size-7 items-center justify-center rounded-full active:bg-secondary disabled:opacity-25"
                disabled={disablePrevious}
                hitSlop={6}
                onPress={onPrevious}
                testID="interaction-dock-step-prev"
              >
                <ChevronLeftIcon className="size-4 text-foreground-tertiary" />
              </TactilePressable>
              {stepLabel ? (
                <Text
                  accessibilityLabel={stepAccessibilityLabel}
                  className="px-0.5 text-muted-foreground text-xs tabular-nums"
                  numberOfLines={1}
                >
                  {stepLabel}
                </Text>
              ) : null}
              <TactilePressable
                accessibilityLabel={t('chat.question.next')}
                accessibilityRole="button"
                accessibilityState={{ disabled: Boolean(disableNext) }}
                className="size-7 items-center justify-center rounded-full active:bg-secondary disabled:opacity-25"
                disabled={disableNext}
                hitSlop={6}
                onPress={onNext}
                testID="interaction-dock-step-next"
              >
                <ChevronRightIcon className="size-4 text-foreground-tertiary" />
              </TactilePressable>
            </>
          ) : null}
          {collapsible && onCollapse ? (
            <TactilePressable
              accessibilityLabel={t('chat.interaction.collapse')}
              accessibilityRole="button"
              className="size-7 items-center justify-center rounded-full active:bg-secondary"
              hitSlop={6}
              onPress={onCollapse}
              testID="interaction-dock-collapse"
            >
              <ChevronDownIcon className="size-4 text-foreground-tertiary" />
            </TactilePressable>
          ) : null}
        </Inline>
      ) : null}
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
  const { t } = useTranslation();

  return (
    <BackgroundPressExclusion>
      <Surface className="border border-border bg-popover shadow-sm" shape="pill" tone="popover">
        <View
          className="flex-row items-center justify-between gap-2.5 py-1.5 pr-1.5 pl-3.5"
          testID="interaction-dock-collapsed"
        >
          <Typography.Compact emphasis="medium" fit="remaining" numberOfLines={1}>
            {t('chat.interaction.pendingBanner', { title })}
          </Typography.Compact>
          <ContentStack size="fixed">
            <Button onPress={onExpand} shape="pill" size="sm" testID="interaction-dock-expand">
              <Button.Label numberOfLines={1}>{t('chat.interaction.expand')}</Button.Label>
            </Button>
          </ContentStack>
        </View>
      </Surface>
    </BackgroundPressExclusion>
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
  const { t } = useTranslation();
  const [expandState, setExpandState] = useState<{ expanded: boolean; key?: string }>({
    expanded: false,
    key: detailKey,
  });
  const expanded = Boolean(detail) && expandState.key === detailKey && expandState.expanded;
  const isCode = preview.kind === 'code';

  if (!detail) {
    return (
      <View
        accessibilityLabel={accessibilityLabel ?? preview.text}
        accessibilityRole="text"
        className="shrink-0 flex-row items-center justify-between gap-2.5 rounded-xl bg-code-block px-3 py-2.5"
        testID={testID}
      >
        <Text
          className={
            isCode
              ? 'min-w-0 flex-1 font-mono text-foreground text-xs'
              : 'min-w-0 flex-1 text-foreground text-xs'
          }
          numberOfLines={isCode ? 2 : 1}
        >
          {preview.text}
        </Text>
      </View>
    );
  }

  const isBlocks = detail.kind === 'blocks';
  const toggleButton = (
    <TactilePressable
      accessibilityHint={t('chat.interaction.viewDetails')}
      accessibilityLabel={accessibilityLabel ?? preview.text}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      contentClassName="flex-row items-center justify-between gap-2.5 px-3 py-2.5"
      className={`shrink-0 active:opacity-80 ${isBlocks ? '' : 'rounded-xl bg-code-block'}`}
      onPress={() =>
        setExpandState((current) => ({
          expanded: !(current.key === detailKey && current.expanded),
          key: detailKey,
        }))
      }
      testID={testID}
    >
      <Text
        className={
          expanded
            ? 'min-w-0 flex-1 font-medium text-muted-foreground text-xs'
            : isCode
              ? 'min-w-0 flex-1 font-mono text-foreground text-xs'
              : 'min-w-0 flex-1 text-foreground text-xs'
        }
        numberOfLines={expanded ? 1 : isCode ? 2 : 1}
      >
        {expanded ? t('chat.interaction.viewDetails') : preview.text}
      </Text>
      {expanded ? (
        <ChevronUpIcon className="size-3.5 shrink-0 text-foreground-tertiary" />
      ) : (
        <ChevronDownIcon className="size-3.5 shrink-0 text-foreground-tertiary" />
      )}
    </TactilePressable>
  );

  return (
    <View className={isBlocks ? 'min-h-0 shrink rounded-xl bg-code-block' : 'min-h-0 shrink gap-2'}>
      {toggleButton}
      {expanded ? (
        <ScrollView
          className="min-h-0 max-h-56 shrink"
          contentContainerClassName={isBlocks ? 'gap-3 px-3 pb-3' : 'gap-3 pt-1'}
          nestedScrollEnabled
          showsVerticalScrollIndicator
          testID="interaction-dock-inline-detail"
        >
          {detail.kind === 'blocks' ? (
            detail.blocks.map((block, index) => <DetailBlock key={index} block={block} />)
          ) : detail.kind === 'changes' ? (
            detail.changes.map((change, index) => (
              <TextChangePreview key={index} change={change} t={t} />
            ))
          ) : (
            <ToolApprovalContent approval={detail.approval} />
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

const noticeIconColor = {
  danger: 'text-error',
  info: 'text-muted-foreground',
  warning: 'text-warning',
} as const;

export function DockNoticeLine({ notice, testID }: { notice: InteractionNotice; testID?: string }) {
  const Icon = notice.tone === 'info' ? InfoIcon : TriangleAlertIcon;

  return (
    <Inline align="start" gap="snug" testID={testID}>
      <Icon className={`mt-0.5 size-3.5 shrink-0 ${noticeIconColor[notice.tone]}`} />
      <Typography.Caption
        accessibilityRole={notice.tone === 'info' ? undefined : 'alert'}
        fit="remaining"
        selectable
      >
        {notice.text}
      </Typography.Caption>
    </Inline>
  );
}

export function DockActionPill({
  accessibilityHint,
  disabled,
  label,
  loading = false,
  onPress,
  testID,
  tone,
}: {
  accessibilityHint?: string;
  disabled: boolean;
  label: string;
  loading?: boolean;
  onPress: () => void;
  testID?: string;
  tone: 'destructive' | 'primary' | 'secondary';
}) {
  return (
    <Button
      accessibilityHint={accessibilityHint}
      accessibilityLabel={label}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
      shape="pill"
      testID={testID}
      variant={
        tone === 'destructive' ? 'destructive-outline' : tone === 'primary' ? 'default' : 'outline'
      }
    >
      <Button.Label numberOfLines={2}>{label}</Button.Label>
    </Button>
  );
}

export function DockCompactPill({
  disabled,
  label,
  loading = false,
  onPress,
  testID,
  variant,
}: {
  disabled: boolean;
  label: string;
  loading?: boolean;
  onPress: () => void;
  testID?: string;
  variant: 'default' | 'destructive' | 'outline' | 'quiet';
}) {
  return (
    <Button
      key={variant}
      accessibilityLabel={label}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
      shape="pill"
      size={variant === 'quiet' ? 'xs' : 'sm'}
      testID={testID}
      variant={
        variant === 'destructive' ? 'destructive-outline' : variant === 'quiet' ? 'ghost' : variant
      }
    >
      {variant === 'quiet' ? (
        <Text className="py-0.5 font-medium text-muted-foreground text-sm" numberOfLines={1}>
          {label}
        </Text>
      ) : (
        <Button.Label numberOfLines={1}>{label}</Button.Label>
      )}
    </Button>
  );
}

export function InlineGuidanceRow({
  accessibilityLabel,
  children,
  disabled,
  maxLength,
  onChangeText,
  onSubmitEditing,
  placeholder,
  returnKeyType = 'done',
  testID,
  value,
}: {
  accessibilityLabel: string;
  children: ReactNode;
  disabled: boolean;
  maxLength?: number;
  onChangeText: (value: string) => void;
  onSubmitEditing?: () => void;
  placeholder: string;
  returnKeyType?: 'done' | 'next' | 'send';
  testID?: string;
  value: string;
}) {
  return (
    <View className="shrink-0 flex-row items-center gap-2.5 pt-0.5">
      <Inline gap="compact" size="remaining">
        <PencilIcon className="size-4 shrink-0 text-foreground-tertiary" />
        <ContentStack size="remaining">
          <Input
            accessibilityLabel={accessibilityLabel}
            className="min-h-9 px-0 py-1 text-foreground text-sm rtl:text-right"
            variant="bare"
            disabled={disabled}
            maxLength={maxLength}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmitEditing}
            placeholder={placeholder}
            returnKeyType={returnKeyType}
            testID={testID}
            value={value}
          />
        </ContentStack>
      </Inline>
      <Inline gap="snug" size="fixed">
        {children}
      </Inline>
    </View>
  );
}

export function NumberedOptionRow({
  description,
  disabled,
  index,
  label,
  multiple = false,
  onPress,
  selected,
  testID,
}: {
  description?: string;
  disabled: boolean;
  index: number;
  label: string;
  multiple?: boolean;
  onPress: () => void;
  selected: boolean;
  testID?: string;
}) {
  return (
    <TactilePressable
      accessibilityHint={description}
      accessibilityLabel={label}
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected, disabled }}
      contentClassName="flex-row items-center gap-3 py-2.5"
      className={`active:opacity-75 ${index > 0 ? 'border-t border-border-subtle' : ''}`}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <View
        className={`size-6 shrink-0 items-center justify-center ${multiple ? 'rounded-md' : 'rounded-full'} ${selected ? 'bg-foreground' : 'bg-secondary'}`}
      >
        <Text
          className={`font-medium text-xs tabular-nums ${selected ? 'text-background' : 'text-muted-foreground'}`}
        >
          {index + 1}
        </Text>
      </View>
      <ContentStack gap="detail" size="remaining">
        <Text className={`text-sm ${selected ? 'font-medium text-foreground' : 'text-foreground'}`}>
          {label}
        </Text>
        {description ? <Typography.Caption>{description}</Typography.Caption> : null}
      </ContentStack>
      {selected ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
    </TactilePressable>
  );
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
        <View
          key={index}
          className={`flex-row items-start justify-between gap-3 py-2 ${index > 0 ? 'border-t border-border-subtle' : ''}`}
        >
          <Text className="max-w-[45%] shrink text-muted-foreground text-xs" numberOfLines={2}>
            {label}
          </Text>
          <Typography.Caption align="right" fit="remaining" format="code" tone="default" selectable>
            {value}
          </Typography.Caption>
        </View>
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
