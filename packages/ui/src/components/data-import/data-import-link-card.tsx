import CheckIcon from '@cherrystudio/app-icons/icons/check';
import CircleAlertIcon from '@cherrystudio/app-icons/icons/circle-alert';
import LinkIcon from '@cherrystudio/app-icons/icons/link';
import XIcon from '@cherrystudio/app-icons/icons/x';
import { Text, View } from 'react-native';

import { cn } from '../../utils';
import { Button } from '../button';
import { Input } from '../input';
import { Typography } from '../typography';

export type DataImportLinkStatus = 'idle' | 'valid' | 'invalid';

export type DataImportLinkCardProps = {
  label: string;
  value: string;
  placeholder?: string;
  status: DataImportLinkStatus;
  statusMessage?: string;
  disabled?: boolean;
  onChangeText: (text: string) => void;
  onSubmitEditing?: () => void;
  onClear?: () => void;
  clearLabel?: string;
  onPaste?: () => void;
  pasteLabel?: string;
  testID?: string;
};

/** Elevated URL input card with live link status styling, quick paste, and clear affordances. */
export function DataImportLinkCard({
  label,
  value,
  placeholder = 'https://…',
  status,
  statusMessage,
  disabled = false,
  onChangeText,
  onSubmitEditing,
  onClear,
  clearLabel,
  onPaste,
  pasteLabel,
  testID,
}: DataImportLinkCardProps) {
  const showClear = value.trim().length > 0 && !disabled && onClear && clearLabel;
  const showPaste = status === 'idle' && value.trim().length === 0 && onPaste && pasteLabel;

  return (
    <View
      className="gap-3 rounded-3xl border border-border-subtle border-continuous bg-card p-4"
      testID={testID}
    >
      <Typography.Compact emphasis="medium">{label}</Typography.Compact>

      <View
        className={cn(
          'flex-row items-center gap-2.5 rounded-2xl border border-continuous px-3.5 py-2.5',
          status === 'valid'
            ? 'border-success-border bg-success-subtle'
            : status === 'invalid'
              ? 'border-error-border bg-error-subtle'
              : 'border-border-subtle bg-secondary/50',
        )}
      >
        <LinkIcon
          accessible={false}
          className={cn(
            'size-4 shrink-0',
            status === 'valid'
              ? 'text-success'
              : status === 'invalid'
                ? 'text-error'
                : 'text-muted-foreground',
          )}
        />
        <Input
          accessibilityLabel={label}
          autoCapitalize="none"
          autoCorrect={false}
          className="min-w-0 flex-1 py-0 text-base text-foreground"
          disabled={disabled}
          keyboardType="url"
          onChangeText={onChangeText}
          onSubmitEditing={onSubmitEditing}
          placeholder={placeholder}
          returnKeyType="go"
          testID={testID ? `${testID}-input` : undefined}
          value={value}
          variant="bare"
        />
        {showClear ? (
          <Button
            accessibilityLabel={clearLabel}
            icon={<XIcon />}
            onPress={onClear}
            size="xs"
            testID={testID ? `${testID}-clear` : undefined}
            variant="ghost"
          />
        ) : null}
      </View>

      {showPaste ? (
        <View className="flex-row items-center">
          <Button
            disabled={disabled}
            onPress={onPaste}
            shape="pill"
            size="xs"
            testID={testID ? `${testID}-paste` : undefined}
            variant="secondary"
          >
            {pasteLabel}
          </Button>
        </View>
      ) : null}

      {status === 'valid' && statusMessage ? (
        <View className="flex-row items-center gap-2">
          <CheckIcon accessible={false} className="size-4 shrink-0 text-success" />
          <Text className="flex-1 text-xs leading-4.5 font-medium text-success">
            {statusMessage}
          </Text>
        </View>
      ) : null}

      {status === 'invalid' && statusMessage ? (
        <View className="flex-row items-start gap-2">
          <CircleAlertIcon accessible={false} className="mt-0.5 size-4 shrink-0 text-error" />
          <Text className="flex-1 text-xs leading-4.5 text-error">{statusMessage}</Text>
        </View>
      ) : null}
    </View>
  );
}
