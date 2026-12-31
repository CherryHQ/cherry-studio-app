import ChevronDownIcon from '@cherrystudio/app-icons/icons/chevron-down';
import ChevronRightIcon from '@cherrystudio/app-icons/icons/chevron-right';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Button } from '@ui/components/button';
import { Image } from '@ui/components/image';
import { Input } from '@ui/components/input';
import { Typography } from '@ui/components/typography';
import { Glyph } from '@ui/components/typography/glyph';
import { Inline } from '@ui/layout/content-stack';
import { layoutSpacing } from '@ui/layout/spacing';
import { useThemeColor } from '@ui/utils/use-theme-color';
import { type PropsWithChildren, type ReactNode, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

function Form({ children, actions }: PropsWithChildren<{ actions: ReactNode }>) {
  const { bottom } = useSafeAreaInsets();
  return (
    <>
      {/* The fields scroll inside the card, so a long template never cuts its edge. */}
      <View className="mx-4 shrink overflow-hidden rounded-3xl border border-border-subtle bg-card/85">
        <KeyboardAwareScrollView
          bottomOffset={layoutSpacing.keyboardClearance}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </KeyboardAwareScrollView>
      </View>
      <View className="mt-auto gap-3 px-4 pt-3" style={{ paddingBottom: Math.max(bottom, 16) }}>
        {actions}
      </View>
    </>
  );
}

function Row({
  children,
  isFirst,
  label,
}: {
  children: ReactNode;
  isFirst: boolean;
  label?: string;
}) {
  // Dividers start where the text does, like grouped settings rows.
  return (
    <View className="pl-4">
      <View
        className={
          isFirst
            ? 'min-h-12 flex-row items-center gap-3 py-3 pr-4'
            : 'min-h-12 flex-row items-center gap-3 border-border-subtle border-t py-3 pr-4'
        }
      >
        {label ? (
          <Text className="w-18 text-muted-foreground text-xs" numberOfLines={2}>
            {label}
          </Text>
        ) : null}
        {children}
      </View>
    </View>
  );
}

function Photo({
  onRemove,
  uri,
  label,
  removeLabel,
}: {
  onRemove: () => void;
  uri?: string;
  label: string;
  removeLabel: string;
}) {
  return (
    <Inline gap="item" size="fill">
      <Image
        accessibilityLabel={label}
        className="size-9 rounded-md bg-secondary"
        contentFit="cover"
        source={uri}
      />
      <Typography.Compact fit="fill" numberOfLines={1}>
        {label}
      </Typography.Compact>
      <Button
        accessibilityLabel={removeLabel}
        icon={<XIcon />}
        onPress={onRemove}
        size="xs"
        variant="ghost"
      />
    </Inline>
  );
}

function Field(props: {
  accessibilityLabel: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  testID?: string;
  value: string;
}) {
  const placeholderColor = useThemeColor('foreground-tertiary');
  return (
    <Input
      {...props}
      className="flex-1 py-0 text-foreground text-sm"
      multiline
      multilineMode="autoGrow"
      placeholderTextColor={placeholderColor}
      variant="bare"
    />
  );
}

function Preview({
  label,
  value,
  onChangeText,
  onReset,
  resetLabel,
  toggleTestID,
  resetTestID,
  inputTestID,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  onReset?: () => void;
  resetLabel: string;
  toggleTestID?: string;
  resetTestID?: string;
  inputTestID?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <View className="pl-4">
      <View className="border-border-subtle border-t py-3 pr-4">
        <Inline gap="item" justify="between">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            className="flex-1 flex-row items-center gap-1.5 py-0.5 active:opacity-70"
            onPress={() => setExpanded((current) => !current)}
            testID={toggleTestID}
          >
            <Typography.Caption>{label}</Typography.Caption>
            {expanded ? (
              <Glyph icon={ChevronDownIcon} size="caption" tone="muted" />
            ) : (
              <Glyph icon={ChevronRightIcon} size="caption" tone="muted" />
            )}
          </Pressable>
          {onReset ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={6}
              onPress={onReset}
              testID={resetTestID}
            >
              <Typography.Caption>{resetLabel}</Typography.Caption>
            </Pressable>
          ) : null}
        </Inline>
        {expanded ? (
          <Input
            accessibilityLabel={label}
            className="mt-2 py-0 text-foreground text-sm"
            multiline
            multilineMode="autoGrow"
            onChangeText={onChangeText}
            testID={inputTestID}
            value={value}
            variant="bare"
          />
        ) : null}
      </View>
    </View>
  );
}

function Choice({
  label,
  value,
  icon,
  onPress,
  testID,
}: {
  label: string;
  value?: string;
  icon?: ReactNode;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      className="min-h-10 min-w-0 flex-1 flex-row items-center gap-2 px-4 active:opacity-70"
      onPress={onPress}
      testID={testID}
    >
      {icon}
      <Text
        className={
          value !== undefined
            ? 'min-w-0 flex-1 text-foreground text-sm'
            : 'min-w-0 flex-1 text-muted-foreground text-sm'
        }
        numberOfLines={1}
      >
        {value ?? label}
      </Text>
      <Glyph icon={ChevronRightIcon} tone="muted" />
    </Pressable>
  );
}

export const GalleryForm = Object.assign(Form, { Row, Photo, Field, Preview, Choice });
