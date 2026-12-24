import type { ReactNode, Ref } from 'react';
import { Pressable, Text, View, type PressableProps, type ViewInstance } from 'react-native';

import { cn } from '../../utils';

type FileBrowserRowBodyProps = {
  children?: ReactNode;
  description?: string;
  name: string;
  preview: ReactNode;
};

export type FileBrowserRowProps = Pick<
  PressableProps,
  | 'accessibilityLabel'
  | 'accessibilityActions'
  | 'accessibilityRole'
  | 'accessibilityState'
  | 'collapsable'
  | 'delayLongPress'
  | 'disabled'
  | 'onLongPress'
  | 'onPress'
  | 'onAccessibilityAction'
  | 'testID'
> &
  FileBrowserRowBodyProps & {
    active?: boolean;
    ref?: Ref<ViewInstance>;
  };

/** Non-pressable file/folder row layout for callers whose outer surface owns touch handling. */
function FileBrowserRowBody({ children, description, name, preview }: FileBrowserRowBodyProps) {
  return (
    <View className="min-h-18 flex-row items-center gap-4 py-3">
      <View
        accessibilityElementsHidden
        className="size-10 items-center justify-center"
        importantForAccessibility="no-hide-descendants"
        pointerEvents="none"
      >
        {preview}
      </View>
      <View className="min-w-0 flex-1 gap-1">
        <Text className="text-base text-foreground" ellipsizeMode="middle" numberOfLines={1}>
          {name}
        </Text>
        {description ? (
          <Text className="text-sm text-muted-foreground" ellipsizeMode="middle" numberOfLines={1}>
            {description}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** File and folder rows share one name column; callers own previews, selection and opening. */
export function FileBrowserRow({
  accessibilityLabel,
  accessibilityRole = 'button',
  active,
  children,
  description,
  name,
  preview,
  ...props
}: FileBrowserRowProps) {
  return (
    <Pressable
      {...props}
      accessibilityLabel={accessibilityLabel ?? (description ? `${name}, ${description}` : name)}
      accessibilityRole={accessibilityRole}
      className={cn(
        'active:opacity-60',
        active && 'bg-secondary-active -mx-2 rounded-2xl border-continuous px-2',
      )}
    >
      <FileBrowserRowBody description={description} name={name} preview={preview}>
        {children}
      </FileBrowserRowBody>
    </Pressable>
  );
}

export type { FileListProps } from './file-lists';
export type { FileCollectionEntryProps } from './file-collection';
export type { FileChoiceProps } from './file-tree';
