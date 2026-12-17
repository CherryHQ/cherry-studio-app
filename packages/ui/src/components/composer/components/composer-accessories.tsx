import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { PropsWithChildren, ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Inline } from '../../../layout/content-stack';
import { Button } from '../../button';
import { Surface } from '../../surface';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';

export function ComposerEditingBanner({
  actions,
  cancelLabel,
  cancelTestID,
  detail,
  onCancel,
  testID,
  title,
}: {
  actions?: ReactNode;
  cancelLabel: string;
  cancelTestID?: string;
  detail?: string;
  onCancel: () => void;
  testID?: string;
  title: string;
}) {
  const pill = (
    <View className="rounded-full shadow-sm">
      <Surface shape="pill" testID={testID}>
        <View className="flex-row items-center justify-between gap-2 rounded-full border border-border py-1.5 pr-1.5 pl-3.5">
          <Inline gap="snug" size="remaining">
            <Glyph icon={PencilIcon} size="caption" tone="muted" fixed />
            <Typography.Caption emphasis="medium" fit="compress" tone="default" numberOfLines={1}>
              {title}
            </Typography.Caption>
            {detail ? (
              <>
                <Typography.Caption accessibilityElementsHidden fit="fixed">
                  ·
                </Typography.Caption>
                <Typography.Caption fit="compress" numberOfLines={1}>
                  {detail}
                </Typography.Caption>
              </>
            ) : null}
          </Inline>
          <Button
            accessibilityLabel={cancelLabel}
            icon={<Glyph icon={XIcon} tone="muted" />}
            onPress={onCancel}
            shape="pill"
            size="xs"
            testID={cancelTestID}
            variant="ghost"
          />
        </View>
      </Surface>
    </View>
  );

  if (!actions) {
    return pill;
  }

  return (
    <View className="gap-2">
      {pill}
      <View className="flex-row flex-wrap items-center justify-end gap-2 px-1">{actions}</View>
    </View>
  );
}

export function ComposerNote({ label, action }: { label: string; action?: ReactNode }) {
  return (
    <View className="gap-2 px-1 pb-2">
      <Typography.Caption>{label}</Typography.Caption>
      {action ? <View className="self-start">{action}</View> : null}
    </View>
  );
}

export function ComposerActionDot({ tone, testID }: { tone: 'error' | 'active'; testID?: string }) {
  return (
    <View
      className={
        tone === 'error'
          ? 'absolute end-1.5 top-1.5 size-1.5 rounded-full bg-destructive'
          : 'absolute end-1.5 top-1.5 size-1.5 rounded-full bg-primary'
      }
      testID={testID}
    />
  );
}

function ComposerStackedIcon({ children, index }: PropsWithChildren<{ index: number }>) {
  return (
    <View className={index > 0 ? '-ml-1.5 rounded-full border border-card' : undefined}>
      {children}
    </View>
  );
}

export function ComposerEditorTrailing({
  children,
  layout,
}: PropsWithChildren<{ layout?: 'compact' | 'workspace' }>) {
  return (
    <View
      className={
        layout === 'workspace'
          ? 'ml-auto flex-row items-center gap-2'
          : 'ml-auto shrink-0 flex-row items-center gap-1.5'
      }
      pointerEvents="box-none"
    >
      {children}
    </View>
  );
}

/** Keep up to three leading icons. If an entry is unavailable, the next visible icon leads. */
export function ComposerIconStack<Id extends string>({
  ids,
  renderIcon,
}: {
  ids: readonly Id[];
  renderIcon: (id: Id, size: number) => ReactNode;
}) {
  const icons: ReactNode[] = [];
  for (const id of ids.slice(0, 3)) {
    const icon = renderIcon(id, 18);
    if (icon != null)
      icons.push(
        <ComposerStackedIcon index={icons.length} key={id}>
          {icon}
        </ComposerStackedIcon>,
      );
  }
  return <Inline align="stretch">{icons}</Inline>;
}

/** An independent clear action inside a pill. The parent already supplies press feedback. */
export function ComposerClear({
  accessibilityLabel,
  disabled = false,
  onPress,
  testID,
}: {
  accessibilityLabel: string;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      testID={testID}
    >
      <Glyph icon={XIcon} size="caption" tone="muted" />
    </Pressable>
  );
}
