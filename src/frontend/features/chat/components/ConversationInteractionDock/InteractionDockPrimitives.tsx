/* oxlint-disable react/no-array-index-key -- Immutable blocks and key-value rows do not carry stable IDs. */
import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronLeftIcon from '@cherrystudio/app-icons/icons/chevron-left';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import InfoIcon from '@cherrystudio/app-icons/icons/info';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import TriangleAlertIcon from '@cherrystudio/app-icons/icons/triangle-alert';
import {
  BackgroundPressExclusion,
  BottomSheet,
  Button,
  Input,
  Spinner,
} from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, View } from 'react-native';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import type { InteractionBlock, InteractionNotice } from '@/shared/contracts/interaction';

import { type PendingToolApproval, ToolApprovalContent } from '../ToolApprovalSheet';
import type { DockPreviewSummary } from './dockPresentation';

const CARD_SURFACE_STYLE = {
  borderCurve: 'continuous' as const,
  borderRadius: 26,
  gap: 13,
  paddingBottom: 15,
  paddingHorizontal: 18,
  paddingTop: 18,
};

const COMPACT_FIELD_CLASS =
  'min-h-9 border-0 bg-transparent px-0 py-1 text-sm shadow-none ios:shadow-none android:border-0 android:focus:border-0';

export function DockCardSurface({ children, testID }: { children: ReactNode; testID?: string }) {
  return (
    <BackgroundPressExclusion>
      <View
        className="overflow-hidden border border-border bg-popover shadow-md"
        style={CARD_SURFACE_STYLE}
        testID={testID}
      >
        {children}
      </View>
    </BackgroundPressExclusion>
  );
}

export function DockHeader({
  collapsible = true,
  disableNext,
  disablePrevious,
  onCollapse,
  onNext,
  onPrevious,
  showStepper = false,
  subtitle,
  title,
}: {
  collapsible?: boolean;
  disableNext?: boolean;
  disablePrevious?: boolean;
  onCollapse?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  showStepper?: boolean;
  subtitle?: string;
  title: string;
}) {
  const { t } = useTranslation();

  return (
    <View className="flex-row items-start justify-between gap-2.5">
      <View className="min-w-0 flex-1 gap-0.5">
        {subtitle ? (
          <Text className="text-muted-foreground text-xs" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
        <Text className="font-medium text-base text-foreground">{title}</Text>
      </View>
      {showStepper || collapsible ? (
        <View className="flex-row items-center gap-0.5">
          {showStepper ? (
            <>
              <Pressable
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
              </Pressable>
              <Pressable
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
              </Pressable>
            </>
          ) : null}
          {collapsible && onCollapse ? (
            <Pressable
              accessibilityLabel={t('chat.interaction.collapse')}
              accessibilityRole="button"
              className="size-7 items-center justify-center rounded-full active:bg-secondary"
              hitSlop={6}
              onPress={onCollapse}
              testID="interaction-dock-collapse"
            >
              <ChevronDownIcon className="size-4 text-foreground-tertiary" />
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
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
      <View
        className="flex-row items-center justify-between gap-2.5 rounded-full border border-border bg-popover py-1.5 pr-1.5 pl-3.5 shadow-sm"
        testID="interaction-dock-collapsed"
      >
        <Text className="min-w-0 flex-1 font-medium text-foreground text-sm" numberOfLines={1}>
          {t('chat.interaction.pendingBanner', { title })}
        </Text>
        <Button onPress={onExpand} shape="pill" size="sm" testID="interaction-dock-expand">
          <Button.Label>{t('chat.interaction.expand')}</Button.Label>
        </Button>
      </View>
    </BackgroundPressExclusion>
  );
}

export function DockPreviewStrip({
  accessibilityLabel,
  onPress,
  preview,
  testID,
}: {
  accessibilityLabel?: string;
  onPress?: () => void;
  preview: DockPreviewSummary;
  testID?: string;
}) {
  const { t } = useTranslation();
  const isCode = preview.kind === 'code';

  return (
    <Pressable
      accessibilityHint={onPress ? t('chat.interaction.viewDetails') : undefined}
      accessibilityLabel={accessibilityLabel ?? preview.text}
      accessibilityRole={onPress ? 'button' : 'text'}
      className="flex-row items-center justify-between gap-2.5 rounded-xl bg-code-block px-3 py-2.5 active:opacity-80"
      disabled={!onPress}
      onPress={onPress}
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
      {onPress ? <ChevronRightIcon className="size-3.5 shrink-0 text-foreground-tertiary" /> : null}
    </Pressable>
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
    <View className="flex-row items-start gap-1.5" testID={testID}>
      <Icon className={`mt-0.5 size-3.5 shrink-0 ${noticeIconColor[notice.tone]}`} />
      <Text
        accessibilityRole={notice.tone === 'info' ? undefined : 'alert'}
        className="min-w-0 flex-1 text-muted-foreground text-xs"
        selectable
      >
        {notice.text}
      </Text>
    </View>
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
  if (tone === 'destructive') {
    return (
      <Pressable
        accessibilityHint={accessibilityHint}
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ busy: loading, disabled: disabled || loading }}
        className="min-h-11 flex-row items-center justify-center gap-2 rounded-full border border-border-strong px-4 active:opacity-75 disabled:opacity-45"
        disabled={disabled || loading}
        onPress={onPress}
        testID={testID}
      >
        {loading ? <Spinner size="sm" /> : null}
        <Text className="font-medium text-base text-error" numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    );
  }

  return (
    <Button
      accessibilityHint={accessibilityHint}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
      shape="pill"
      testID={testID}
      variant={tone === 'primary' ? 'default' : 'outline'}
    >
      <Button.Label>{label}</Button.Label>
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
  if (variant === 'destructive') {
    return (
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ busy: loading, disabled: disabled || loading }}
        className="min-h-9 shrink-0 flex-row items-center justify-center gap-1.5 rounded-full border border-border-strong px-4 active:opacity-75 disabled:opacity-45"
        disabled={disabled || loading}
        onPress={onPress}
        testID={testID}
      >
        {loading ? <Spinner size="sm" /> : null}
        <Text className="font-medium text-error text-sm" numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    );
  }

  if (variant === 'quiet') {
    return (
      <Pressable
        accessibilityLabel={label}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className="min-h-9 shrink-0 items-center justify-center px-2 active:opacity-65 disabled:opacity-40"
        disabled={disabled}
        onPress={onPress}
        testID={testID}
      >
        <Text className="font-medium text-muted-foreground text-sm" numberOfLines={1}>
          {label}
        </Text>
      </Pressable>
    );
  }

  return (
    <Button
      key={variant}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
      shape="pill"
      size="sm"
      testID={testID}
      variant={variant}
    >
      <Button.Label>{label}</Button.Label>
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
    <View className="flex-row items-center gap-2.5 pt-0.5">
      <View className="min-w-0 flex-1 flex-row items-center gap-2">
        <PencilIcon className="size-4 shrink-0 text-foreground-tertiary" />
        <View className="min-w-0 flex-1">
          <Input
            accessibilityLabel={accessibilityLabel}
            className={COMPACT_FIELD_CLASS}
            disabled={disabled}
            maxLength={maxLength}
            onChangeText={onChangeText}
            onSubmitEditing={onSubmitEditing}
            placeholder={placeholder}
            returnKeyType={returnKeyType}
            testID={testID}
            value={value}
          />
        </View>
      </View>
      <View className="shrink-0 flex-row items-center gap-1.5">{children}</View>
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
    <Pressable
      accessibilityHint={description}
      accessibilityLabel={label}
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: selected, disabled }}
      className={`flex-row items-center gap-3 px-1.5 py-2.5 active:opacity-75 ${index > 0 && !selected ? 'border-t border-border-subtle' : ''} ${selected ? 'rounded-xl bg-secondary' : ''}`}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <View
        className={`size-6 shrink-0 items-center justify-center rounded-full ${selected ? 'bg-foreground' : 'bg-secondary'}`}
      >
        <Text
          className={`font-medium text-xs tabular-nums ${selected ? 'text-background' : 'text-muted-foreground'}`}
        >
          {index + 1}
        </Text>
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className={`text-sm ${selected ? 'font-medium text-foreground' : 'text-foreground'}`}>
          {label}
        </Text>
        {description ? <Text className="text-muted-foreground text-xs">{description}</Text> : null}
      </View>
      {selected ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
    </Pressable>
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

export function InteractionDetailSheet({
  detail,
  onClose,
  open,
}: {
  detail?: InteractionDetailPayload;
  onClose: () => void;
  open: boolean;
}) {
  const { t } = useTranslation();
  if (!detail) return null;

  return (
    <BottomSheet dismissible onClose={onClose} open={open} size="large" title={detail.title}>
      <ScrollView
        className="min-h-0 flex-1"
        contentContainerClassName="gap-4 px-5 pt-2 pb-6"
        showsVerticalScrollIndicator={false}
      >
        {detail.kind === 'blocks' ? (
          detail.blocks.map((block, index) => <DetailBlock key={index} block={block} />)
        ) : detail.kind === 'changes' ? (
          detail.changes.map((change) => (
            <TextChangePreview key={change.before} change={change} t={t} />
          ))
        ) : (
          <ToolApprovalContent approval={detail.approval} />
        )}
      </ScrollView>
    </BottomSheet>
  );
}

function DetailBlock({ block }: { block: InteractionBlock }) {
  let content: ReactNode;
  switch (block.kind) {
    case 'markdown':
      content = <MarkdownText markdown={block.text} />;
      break;
    case 'text':
      content = (
        <Text className="text-base text-foreground" selectable>
          {block.text}
        </Text>
      );
      break;
    case 'code':
    case 'json':
      content = (
        <Text className="rounded-xl bg-code-block p-3 font-mono text-foreground text-xs" selectable>
          {block.kind === 'code' ? block.text : JSON.stringify(block.value, null, 2)}
        </Text>
      );
      break;
    case 'kv':
      content = block.entries.map(({ label, value }, index) => (
        <View
          key={index}
          className={`flex-row items-start justify-between gap-3 py-2 ${index > 0 ? 'border-t border-border-subtle' : ''}`}
        >
          <Text className="text-muted-foreground text-xs">{label}</Text>
          <Text className="min-w-0 flex-1 text-right font-mono text-foreground text-xs" selectable>
            {value}
          </Text>
        </View>
      ));
      break;
  }

  return (
    <View className="gap-1.5">
      {block.title ? (
        <Text className="font-medium text-foreground text-sm">{block.title}</Text>
      ) : null}
      {content}
    </View>
  );
}
