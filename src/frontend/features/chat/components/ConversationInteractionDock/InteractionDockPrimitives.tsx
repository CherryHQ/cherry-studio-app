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
  Spinner,
  Surface,
  VisualAttentionFrame,
} from '@cherrystudio/ui/components';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MarkdownText } from '@/frontend/components/MarkdownText';
import { TextChangePreview } from '@/frontend/components/TextChangePreview';
import type { InteractionBlock, InteractionNotice } from '@/shared/contracts/interaction';

import { type PendingToolApproval, ToolApprovalContent } from '../ToolApprovalSheet';
import type { DockPreviewSummary } from './dockPresentation';

const TOP_CLEARANCE_OFFSET = 72;
const TOP_CORNER_RADIUS = 32;
const KEYBOARD_GAP = 12;
const MAX_SHEET_WIDTH = 720;
const MIN_SHEET_HEIGHT = 240;

const SHEET_SURFACE_STYLE = {
  borderBottomLeftRadius: 0,
  borderBottomRightRadius: 0,
  borderCurve: 'continuous' as const,
  borderTopLeftRadius: TOP_CORNER_RADIUS,
  borderTopRightRadius: TOP_CORNER_RADIUS,
};

const COMPACT_FIELD_CLASS =
  'min-h-9 border-0 bg-transparent px-0 py-1 text-sm shadow-none ios:shadow-none android:border-0 android:focus:border-0';

function formatDetailJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

function keyboardLift(height: number, progress: number, bottomInset: number): number {
  'worklet';
  return Math.max(0, -height - progress * (bottomInset - KEYBOARD_GAP));
}

function DockKeyboardSpacer({ bottomInset }: { bottomInset: number }) {
  const { height, progress } = useReanimatedKeyboardAnimation();
  const animatedStyle = useAnimatedStyle(
    () => ({
      height: keyboardLift(height.get(), progress.get(), bottomInset),
    }),
    [bottomInset, height, progress],
  );

  return (
    <Animated.View
      className="shrink-0"
      style={animatedStyle}
      testID="interaction-dock-keyboard-spacer"
    />
  );
}

export function DockCardSurface({
  attentionVariant = 'approval',
  avoidKeyboard = true,
  children,
  footer,
  footerBordered = false,
  header,
  isSubmitting = false,
  onHeightChange,
  testID,
}: {
  attentionVariant?: 'approval' | 'question';
  avoidKeyboard?: boolean;
  children?: ReactNode;
  footer?: ReactNode;
  footerBordered?: boolean;
  header?: ReactNode;
  isSubmitting?: boolean;
  onHeightChange?: (height: number) => void;
  testID?: string;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, KEYBOARD_GAP);
  const maxHeight = Math.max(MIN_SHEET_HEIGHT, windowHeight - insets.top - TOP_CLEARANCE_OFFSET);

  return (
    <BackgroundPressExclusion>
      <View
        className="w-full self-center shadow-md"
        style={{ maxHeight, maxWidth: MAX_SHEET_WIDTH }}
      >
        <View className="min-h-0 w-full shrink">
          <VisualAttentionFrame
            attentionVariant={attentionVariant}
            isSubmitting={isSubmitting}
            testID="interaction-dock-attention-frame"
            topCornerRadius={TOP_CORNER_RADIUS}
          />
          <View
            className="min-h-0 w-full shrink overflow-hidden border-x border-t border-border bg-popover"
            style={SHEET_SURFACE_STYLE}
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
          </View>
        </View>
        {avoidKeyboard ? (
          <View className="w-full shrink-0 border-x border-border bg-popover">
            <View className="absolute inset-0 dark:bg-secondary" pointerEvents="none" />
            <DockKeyboardSpacer bottomInset={bottomInset} />
          </View>
        ) : null}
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
    <View className="shrink-0 flex-row items-start justify-between gap-2.5">
      <View className="min-h-7 min-w-0 flex-1 justify-center">
        <Text className="font-medium text-base text-foreground" numberOfLines={3}>
          {title}
        </Text>
      </View>
      {showStepper || meta || collapsible ? (
        <View className="shrink-0 flex-row items-center gap-0.5">
          {meta && !showStepper ? (
            <Text className="pr-1 text-muted-foreground text-xs tabular-nums" numberOfLines={1}>
              {meta}
            </Text>
          ) : null}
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
              {stepLabel ? (
                <Text
                  accessibilityLabel={stepAccessibilityLabel}
                  className="px-0.5 text-muted-foreground text-xs tabular-nums"
                  numberOfLines={1}
                >
                  {stepLabel}
                </Text>
              ) : null}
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
      <View className="relative">
        <VisualAttentionFrame
          attentionVariant="collapsed"
          testID="interaction-dock-collapsed-attention-frame"
          topCornerRadius={999}
        />
        <Surface className="border border-border bg-popover shadow-sm" shape="pill" tone="popover">
          <View
            className="flex-row items-center justify-between gap-2.5 py-1.5 pr-1.5 pl-3.5"
            testID="interaction-dock-collapsed"
          >
            <Text className="min-w-0 flex-1 font-medium text-foreground text-sm" numberOfLines={1}>
              {t('chat.interaction.pendingBanner', { title })}
            </Text>
            <View className="shrink-0">
              <Button onPress={onExpand} shape="pill" size="sm" testID="interaction-dock-expand">
                <Button.Label numberOfLines={1}>{t('chat.interaction.expand')}</Button.Label>
              </Button>
            </View>
          </View>
        </Surface>
      </View>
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
    <Pressable
      accessibilityHint={t('chat.interaction.viewDetails')}
      accessibilityLabel={accessibilityLabel ?? preview.text}
      accessibilityRole="button"
      accessibilityState={{ expanded }}
      className={`shrink-0 flex-row items-center justify-between gap-2.5 px-3 py-2.5 active:opacity-80 ${isBlocks ? '' : 'rounded-xl bg-code-block'}`}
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
    </Pressable>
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
        className="min-h-11 flex-row items-center justify-center gap-2 rounded-full border border-border-strong px-4 py-2 active:opacity-75 disabled:opacity-45"
        disabled={disabled || loading}
        onPress={onPress}
        testID={testID}
      >
        {loading ? (
          <Spinner accessibilityElementsHidden importantForAccessibility="no" size="sm" />
        ) : null}
        <Text
          className="min-w-0 shrink text-center font-medium text-base text-error"
          numberOfLines={2}
        >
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
        {loading ? (
          <Spinner accessibilityElementsHidden importantForAccessibility="no" size="sm" />
        ) : null}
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
      <Button.Label numberOfLines={1}>{label}</Button.Label>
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
      className={`flex-row items-center gap-3 py-2.5 active:opacity-75 ${index > 0 ? 'border-t border-border-subtle' : ''}`}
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

function DetailBlock({ block }: { block: InteractionBlock }) {
  let content: ReactNode;
  switch (block.kind) {
    case 'markdown':
      content = <MarkdownText markdown={block.text} />;
      break;
    case 'text':
      content = (
        <Text className="text-foreground text-sm" selectable>
          {block.text}
        </Text>
      );
      break;
    case 'code':
    case 'json':
      content = (
        <Text className="font-mono text-foreground text-xs" selectable>
          {block.kind === 'code' ? block.text : formatDetailJson(block.value)}
        </Text>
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
