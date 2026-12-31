import CheckIcon from '@cherrystudio/app-icons/icons/check';
import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import CircleSlashIcon from '@cherrystudio/app-icons/icons/circle-slash';
import FolderIcon from '@cherrystudio/app-icons/icons/folder';
import FolderOpenIcon from '@cherrystudio/app-icons/icons/folder-open';
import UploadIcon from '@cherrystudio/app-icons/icons/upload';
import { SelectionIndicator } from '@ui/components/selection-indicator';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { ContentStack } from '@ui/layout/content-stack';
import { fileBrowserMetrics } from '@ui/layout/file-browser-metrics';
import { layoutSpacing } from '@ui/layout/spacing';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { TreeList } from '../file-lists';

type Action = { label: string; onPress: () => void; testID?: string };
type Expansion = Action & { expanded: boolean };

// The single-column workspace follows the parent name. Attachment rows need room for a checkbox.
function workspaceIndent(depth: number) {
  return layoutSpacing.sheetGutter + Math.min(depth, 4) * 36;
}
function attachmentIndent(depth: number) {
  return Math.min(depth, 3) * 24;
}

function Upload({
  action,
  disabled,
  heading,
}: {
  action: Action;
  disabled: boolean;
  heading: string;
}) {
  return (
    <View className="px-5">
      <TactilePressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        className="active:opacity-60 disabled:opacity-40"
        contentClassName="min-h-14 flex-row items-center gap-4 py-2"
        disabled={disabled}
        onPress={action.onPress}
        testID={action.testID}
      >
        <View className="size-10 items-center justify-center">
          <Glyph icon={UploadIcon} size="action" />
        </View>
        <Typography.Body fit="remaining">{action.label}</Typography.Body>
      </TactilePressable>
      <Text
        accessibilityRole="header"
        className="pt-4 pb-1 text-sm font-medium text-muted-foreground"
      >
        {heading}
      </Text>
    </View>
  );
}

function Folder({
  depth,
  name,
  toggle,
  children,
}: {
  depth: number;
  name: string;
  toggle: Expansion;
  children?: ReactNode;
}) {
  const { expanded } = toggle;
  return (
    <View>
      <View style={{ paddingLeft: attachmentIndent(depth) }}>
        <TactilePressable
          accessibilityLabel={toggle.label}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="active:opacity-60"
          contentClassName="min-h-18 flex-row items-center gap-4 py-3"
          onPress={toggle.onPress}
          testID={toggle.testID}
        >
          <View className="size-10 items-center justify-center">
            <Glyph icon={expanded ? FolderOpenIcon : FolderIcon} size="preview" tone="muted" />
          </View>
          <Typography.Body fit="remaining" ellipsizeMode="middle" numberOfLines={1}>
            {name}
          </Typography.Body>
          <View className="size-6 items-center justify-center">
            <Glyph
              icon={expanded ? ChevronDownIcon : ChevronRightIcon}
              size="control"
              tone="muted"
            />
          </View>
        </TactilePressable>
      </View>
      {expanded ? children : null}
    </View>
  );
}

function PreviewSlot({ children }: { children: ReactNode }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
    >
      {children}
    </View>
  );
}

export type FileChoiceProps = {
  depth: number;
  name: string;
  description: string;
  availability: 'enabled' | 'unavailable' | 'limit';
  selected: boolean;
  preview: ReactNode;
  recyclingKey: string;
  onPress: () => void;
  choiceTestID?: string;
};

function FileChoice({
  depth,
  name,
  description,
  availability,
  selected,
  preview,
  recyclingKey,
  onPress,
  choiceTestID,
}: FileChoiceProps) {
  const disabled = availability !== 'enabled';
  return (
    <View style={{ paddingLeft: attachmentIndent(depth) }}>
      <TactilePressable
        accessibilityLabel={`${name}, ${description}`}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: selected, disabled }}
        className={availability === 'limit' ? 'opacity-40 active:opacity-60' : 'active:opacity-60'}
        contentClassName="min-h-18 flex-row items-center gap-4 py-3"
        disabled={disabled}
        onPress={onPress}
        testID={choiceTestID}
      >
        <PreviewSlot>{preview}</PreviewSlot>
        <ContentStack gap="tight" size="remaining">
          <Typography.Body ellipsizeMode="middle" numberOfLines={1}>
            {name}
          </Typography.Body>
          <Typography.Description numberOfLines={1}>{description}</Typography.Description>
        </ContentStack>
        <SelectionIndicator disabled={disabled} recyclingKey={recyclingKey} selected={selected} />
      </TactilePressable>
    </View>
  );
}

/** The name selects the location. Expanding it never changes selection. */
function Location({
  depth,
  disabled,
  select,
  selected,
  toggle,
}: {
  depth: number;
  disabled: boolean;
  select: Action;
  selected: boolean;
  toggle?: Expansion;
}) {
  return (
    <View className="flex-row items-center pr-2" style={{ paddingLeft: workspaceIndent(depth) }}>
      <Pressable
        accessibilityLabel={select.label}
        accessibilityRole="radio"
        accessibilityState={{ checked: selected, disabled }}
        className="min-h-14 min-w-0 flex-1 flex-row items-center gap-3 py-2 active:opacity-60 disabled:opacity-40"
        disabled={disabled}
        onPress={select.onPress}
        testID={select.testID}
      >
        <Glyph icon={toggle ? FolderIcon : CircleSlashIcon} size="action" tone="muted" />
        <Typography.Body fit="remaining" ellipsizeMode="middle" numberOfLines={1}>
          {select.label}
        </Typography.Body>
        {selected && toggle ? <Glyph icon={CheckIcon} size="control" /> : null}
      </Pressable>
      {toggle ? (
        <Pressable
          accessibilityLabel={toggle.label}
          accessibilityRole="button"
          accessibilityState={{ expanded: toggle.expanded }}
          className="size-11 items-center justify-center rounded-lg active:bg-secondary"
          onPress={toggle.onPress}
          testID={toggle.testID}
        >
          <Glyph icon={toggle.expanded ? ChevronDownIcon : ChevronRightIcon} tone="muted" />
        </Pressable>
      ) : (
        <View className="w-11 items-center">
          {selected ? <Glyph icon={CheckIcon} size="control" /> : null}
        </View>
      )}
    </View>
  );
}

function Contents({
  children,
  depth,
  testID,
}: {
  children: ReactNode;
  depth: number;
  testID?: string;
}) {
  return (
    <View className="pr-5" style={{ paddingLeft: workspaceIndent(depth) }} testID={testID}>
      {children}
    </View>
  );
}

function Preview({
  action,
  disabled,
  name,
  preview,
}: {
  action?: Action;
  disabled: boolean;
  name: string;
  preview: ReactNode;
}) {
  const content = (
    <>
      <PreviewSlot>{preview}</PreviewSlot>
      <Typography.Body fit="remaining" ellipsizeMode="middle" numberOfLines={1}>
        {name}
      </Typography.Body>
    </>
  );
  return action ? (
    <Pressable
      accessibilityLabel={action.label}
      accessibilityRole="button"
      className="min-h-14 flex-row items-center gap-3 py-2 active:opacity-60 disabled:opacity-40"
      disabled={disabled}
      onPress={action.onPress}
      testID={action.testID}
    >
      {content}
    </Pressable>
  ) : (
    <View className="min-h-14 flex-row items-center gap-3 py-2">{content}</View>
  );
}

const feedback = {
  attachments: 'flex-1 justify-center px-5 pb-8',
  destination: 'px-6 py-8',
  footer: 'py-4',
  inline: 'py-2',
};

function Feedback({
  children,
  placement,
}: {
  children: ReactNode;
  placement: keyof typeof feedback;
}) {
  return <View className={feedback[placement]}>{children}</View>;
}

function FolderFooter({ children, depth }: { children: ReactNode; depth: number }) {
  return (
    <View
      style={{
        paddingLeft:
          attachmentIndent(depth) + fileBrowserMetrics.preview + layoutSpacing.pageGutter,
      }}
    >
      {children}
    </View>
  );
}

function Notice({
  children,
  tone,
  action,
}: {
  children: ReactNode;
  tone?: 'warning';
  action?: ReactNode;
}) {
  if (action)
    return (
      <View className="flex-row items-center gap-2 px-5 pb-2">
        <Typography.Description fit="remaining">{children}</Typography.Description>
        {action}
      </View>
    );
  return (
    <Text
      className={
        tone === 'warning'
          ? 'px-5 pb-2 text-sm text-warning'
          : 'px-5 pb-2 text-sm text-muted-foreground'
      }
    >
      {children}
    </Text>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <Text className="py-3 text-sm text-muted-foreground">{children}</Text>;
}

export const FileTree = {
  List: TreeList,
  Upload,
  Folder,
  FileChoice,
  Location,
  Contents,
  Preview,
  Feedback,
  FolderFooter,
  Notice,
  Empty,
};
