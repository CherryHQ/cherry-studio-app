import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import XIcon from '@cherrystudio/app-icons/icons/x';
import type { PropsWithChildren, ReactNode } from 'react';
import { View } from 'react-native';

import { Inline } from '../../../layout/content-stack';
import { Button } from '../../button';
import { Surface } from '../../surface';
import { Typography } from '../../typography';
import { Glyph } from '../../typography/glyph';

export function ComposerEditingBanner({
  cancelLabel,
  cancelTestID,
  detail,
  onCancel,
  testID,
  title,
}: {
  cancelLabel: string;
  cancelTestID?: string;
  detail?: string;
  onCancel: () => void;
  testID?: string;
  title: string;
}) {
  return (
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

export function ComposerStackedIcon({ children, index }: PropsWithChildren<{ index: number }>) {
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
