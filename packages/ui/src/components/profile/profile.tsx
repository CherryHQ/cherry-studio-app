import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';

import { cn } from '../../utils/cn';
import { Chip } from '../chip';
import { Image, type ImageProps } from '../image';
import { Input, type InputProps } from '../input';
import { Typography } from '../typography';
import { Glyph } from '../typography/glyph';
import { Editor } from './profile-editor';

const headerLayouts = {
  centered: 'items-center gap-4 pb-2',
  portrait: 'items-center gap-3 pt-4',
  inline: 'flex-row items-center gap-4 px-1',
  editableRow: 'flex-row items-end gap-4 px-1',
};
type Children = { children: ReactNode };
function Header({
  layout = 'centered',
  children,
}: Children & { layout?: keyof typeof headerLayouts }) {
  return <View className={headerLayouts[layout]}>{children}</View>;
}

function Title({ children, mark }: { children: string; mark?: ReactNode }) {
  return (
    <View className="max-w-full flex-row items-center gap-1.5 px-2">
      <Typography.SectionTitle accessibilityRole="header" align="center" fit="shrink">
        {children}
      </Typography.SectionTitle>
      {mark}
    </View>
  );
}

function Subtitle({
  group,
  status,
  description,
}: {
  group?: string;
  status?: string;
  description?: string;
}) {
  return (
    <>
      {group || status ? (
        <View className="flex-row flex-wrap items-center justify-center gap-1.5 px-2">
          {group ? <Typography.Description align="center">{group}</Typography.Description> : null}
          {status ? (
            <Chip.Tag className="px-2.5 py-0.5">
              <Chip.Label className="text-xs text-muted-foreground">{status}</Chip.Label>
            </Chip.Tag>
          ) : null}
        </View>
      ) : null}
      {description ? (
        <Text className="px-2 text-center text-sm text-muted-foreground">{description}</Text>
      ) : null}
    </>
  );
}

function Identity({ children, editing }: Children & { editing?: boolean }) {
  return (
    <View
      className={editing ? 'items-center gap-1 self-stretch' : 'items-center gap-1.5 self-stretch'}
    >
      {children}
    </View>
  );
}

function EditableAvatar({ children, compact }: Children & { compact?: boolean }) {
  return (
    <View>
      {children}
      <View
        className={cn(
          'absolute items-center justify-center rounded-full border border-border bg-card',
          compact ? '-right-1 -bottom-1 size-6' : 'right-0 bottom-0 size-7',
        )}
      >
        <Glyph icon={CameraIcon} size={compact ? 'caption' : 'inline'} tone="muted" />
      </View>
    </View>
  );
}

type NameProps = Pick<
  InputProps,
  | 'accessibilityLabel'
  | 'onBlur'
  | 'onChangeText'
  | 'onSubmitEditing'
  | 'placeholder'
  | 'ref'
  | 'returnKeyLabel'
  | 'value'
> & {
  invalid?: boolean;
  prominent?: boolean;
};

function Name({ invalid, prominent, ...props }: NameProps) {
  return (
    <Input
      {...props}
      autoCorrect={false}
      className={cn(
        'min-w-40 max-w-full border-b px-2 pb-1.5 text-center font-semibold text-foreground',
        prominent ? 'text-2xl' : 'text-xl',
        invalid ? 'border-error' : 'border-border-strong',
      )}
      returnKeyType="done"
      variant="bare"
    />
  );
}

function Rename({
  accessibilityHint,
  children,
  disabled,
  onPress,
  placeholder,
  testID,
}: {
  accessibilityHint: string;
  children: string;
  disabled?: boolean;
  onPress: () => void;
  placeholder?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityHint={accessibilityHint}
      accessibilityRole="button"
      className="min-w-0 shrink border-border-strong border-b pr-6 pb-1.5 active:opacity-70"
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <Text
        className={
          placeholder ? 'text-xl text-muted-foreground' : 'text-xl font-semibold text-foreground'
        }
        numberOfLines={1}
      >
        {children}
      </Text>
    </Pressable>
  );
}

function Details({ children }: Children) {
  return <View className="gap-6 px-4 pt-3 pb-4">{children}</View>;
}
function Note({ children, centered }: { children: string; centered?: boolean }) {
  return (
    <Text className={cn('px-3 text-xs text-muted-foreground', centered && 'text-center')}>
      {children}
    </Text>
  );
}
function Tile({ source }: Pick<ImageProps, 'source'>) {
  return (
    <View className="size-12 items-center justify-center overflow-hidden rounded-2xl border border-border bg-secondary">
      <Image accessibilityIgnoresInvertColors className="size-12" source={source} />
    </View>
  );
}

export const Profile = {
  Header,
  Title,
  Subtitle,
  Identity,
  EditableAvatar,
  Name,
  Rename,
  Editor,
  Details,
  Note,
  Tile,
  avatarSize: 96,
  compactAvatarSize: 56,
} as const;
