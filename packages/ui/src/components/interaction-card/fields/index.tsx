import CheckIcon from '@cherrystudio/app-icons/icons/check';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';
import { Input } from '@ui/components/input';
import type { InputTextProps } from '@ui/components/input/input.types';
import { CardMathText } from '@ui/components/markdown-text/components/math-text';
import { TactilePressable } from '@ui/components/tactile-pressable';
import { Typography } from '@ui/components/typography';
import { ContentStack, Inline } from '@ui/layout/content-stack';
import { createContext, type ReactNode, use, useCallback, useRef } from 'react';
import { ScrollView, type ScrollViewInstance, Text, View } from 'react-native';

const FORM_INPUT_CLASS =
  'min-h-10 rounded-xl border border-border-subtle bg-code-block px-3 py-2 text-sm shadow-none ios:shadow-none android:border-border-subtle android:focus:border-border';

const FieldFocus = createContext<((id: string, focused: boolean) => void) | null>(null);
const FieldId = createContext<string | null>(null);

export function CardInput({
  onFocus,
  onBlur,
  ...props
}: Omit<InputTextProps, 'className' | 'style' | 'variant'>) {
  const setFocused = use(FieldFocus);
  const id = use(FieldId);
  return (
    <Input
      {...props}
      className={FORM_INPUT_CLASS}
      onFocus={(event) => {
        if (id !== null) setFocused?.(id, true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        if (id !== null) setFocused?.(id, false);
        onBlur?.(event);
      }}
    />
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
  children?: ReactNode;
  disabled: boolean;
  maxLength?: number;
  onChangeText: (value: string) => void;
  onSubmitEditing?: () => void;
  placeholder: string;
  returnKeyType?: 'done' | 'next' | 'send';
  testID?: string;
  value: string;
}) {
  const field = (
    <>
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
    </>
  );
  if (!children) return <View className="min-w-0 flex-row items-center gap-2 pt-0.5">{field}</View>;
  return (
    <View className="shrink-0 flex-row items-center gap-2.5 pt-0.5">
      <Inline gap="compact" size="remaining">
        {field}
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
      <View className="min-w-0 grow shrink gap-0.5">
        <CardMathText
          fallback={
            <Text
              className={`text-sm ${selected ? 'font-medium text-foreground' : 'text-foreground'}`}
            >
              {label}
            </Text>
          }
          interactive={false}
          role={selected ? 'compactMedium' : 'compact'}
          text={label}
        />
        {description ? (
          <CardMathText
            fallback={<Typography.Caption>{description}</Typography.Caption>}
            interactive={false}
            role="caption"
            text={description}
          />
        ) : null}
      </View>
      {selected ? <CheckIcon className="size-4 shrink-0 text-foreground" /> : null}
    </TactilePressable>
  );
}

type FormProps = {
  fields: readonly { id: string; content: ReactNode }[];
  header?: ReactNode;
  footer?: ReactNode;
};

export function CardForm({ fields, header, footer }: FormProps) {
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const fieldsOffsetRef = useRef(0);
  const fieldOffsetsRef = useRef(new Map<string, number>());
  const focusedFieldRef = useRef<string | null>(null);

  const scrollToField = useCallback((fieldId: string) => {
    const fieldY = fieldOffsetsRef.current.get(fieldId);
    if (fieldY === undefined) return;
    scrollViewRef.current?.scrollTo({
      animated: true,
      y: Math.max(0, fieldsOffsetRef.current + fieldY - 12),
    });
  }, []);

  const setFocused = useCallback(
    (id: string, focused: boolean) => {
      if (focused) {
        focusedFieldRef.current = id;
        scrollToField(id);
      } else if (focusedFieldRef.current === id) focusedFieldRef.current = null;
    },
    [scrollToField],
  );

  return (
    <ScrollView
      ref={scrollViewRef}
      className="min-h-0 shrink"
      contentContainerClassName="gap-3 px-5 pb-4"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      onLayout={() => {
        if (focusedFieldRef.current) scrollToField(focusedFieldRef.current);
      }}
      showsVerticalScrollIndicator={false}
    >
      {header}
      <ContentStack
        gap="group"
        onLayout={(event) => {
          fieldsOffsetRef.current = event.nativeEvent.layout.y;
        }}
      >
        <FieldFocus value={setFocused}>
          {fields.map((field) => (
            <View
              key={field.id}
              onLayout={(event) => {
                fieldOffsetsRef.current.set(field.id, event.nativeEvent.layout.y);
              }}
            >
              <FieldId value={field.id}>{field.content}</FieldId>
            </View>
          ))}
        </FieldFocus>
      </ContentStack>
      {footer}
    </ScrollView>
  );
}

export function ControlField({
  control,
  label,
  description,
  error,
  children,
  testID,
}: {
  control: 'segments' | 'switch';
  label: string;
  description?: string;
  error?: string;
  children: ReactNode;
  testID?: string;
}) {
  return (
    <View className={control === 'segments' ? 'gap-1.5 py-1' : 'gap-1 py-1'} testID={testID}>
      <Inline gap="item" justify="between">
        <ContentStack gap="detail" size="remaining">
          <CardMathText
            fallback={<Typography.Compact emphasis="medium">{label}</Typography.Compact>}
            role="compactMedium"
            text={label}
          />
          {description ? (
            <CardMathText
              fallback={<Typography.Caption>{description}</Typography.Caption>}
              role="caption"
              text={description}
            />
          ) : null}
        </ContentStack>
        {children}
      </Inline>
      {error ? (
        <Typography.Caption accessibilityRole="alert" align="right" tone="error">
          {error}
        </Typography.Caption>
      ) : null}
    </View>
  );
}

export function CardNote({
  children,
  selectable = false,
}: {
  children: string;
  selectable?: boolean;
}) {
  return (
    <CardMathText
      fallback={<Typography.Caption selectable={selectable}>{children}</Typography.Caption>}
      role="caption"
      selectable={selectable}
      text={children}
    />
  );
}

export function CardFieldLabel({ children }: { children: string }) {
  return (
    <CardMathText
      fallback={<Typography.Compact emphasis="medium">{children}</Typography.Compact>}
      role="compactMedium"
      text={children}
    />
  );
}
