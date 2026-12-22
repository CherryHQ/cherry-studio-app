import { useId } from 'react';
import { Text, View } from 'react-native';

import { Button, type ButtonVariant } from '../../../button';
import { ModalOverlay } from '../../../dialog/modal-overlay';
import { Input } from '../../../input';
import { useNavigationOverlay } from '../../../portal/overlay-navigation';
import { TextField } from '../../../text-field';
import type { AlertProps, DialogActionRole } from '../../alert.types';

const buttonVariants: Record<DialogActionRole, ButtonVariant> = {
  cancel: 'secondary',
  default: 'default',
  destructive: 'destructive',
};

export function Alert({
  actions,
  description,
  input,
  isOpen,
  onOpenChange,
  testID,
  title,
}: AlertProps) {
  const id = useId();
  useNavigationOverlay(isOpen);

  return (
    <ModalOverlay
      contentClassName="max-w-120"
      name={`alert-${id}`}
      onOpenChange={onOpenChange}
      open={isOpen}
      testID={testID}
    >
      <View className="p-6">
        <View className="gap-3">
          <View className="gap-1.5">
            <Text accessibilityRole="header" className="font-semibold text-foreground text-lg">
              {title}
            </Text>
            {description ? (
              <Text className="text-sm text-muted-foreground">{description}</Text>
            ) : null}
          </View>
          {input ? (
            <TextField>
              <Input
                accessibilityLabel={input.accessibilityLabel}
                autoFocus={input.autoFocus}
                maxLength={input.maxLength}
                onChangeText={input.onChangeText}
                placeholder={input.placeholder}
                value={input.value}
              />
            </TextField>
          ) : null}
        </View>
        <View className="mt-5 flex-row flex-wrap justify-end gap-2.5">
          {actions.map((action) => (
            <Button
              key={`${action.role ?? 'default'}-${action.label}`}
              onPress={() => {
                try {
                  action.onPress?.();
                } finally {
                  onOpenChange(false);
                }
              }}
              shape="pill"
              size="sm"
              touchTarget="control"
              variant={buttonVariants[action.role ?? 'default']}
            >
              {action.label}
            </Button>
          ))}
        </View>
      </View>
    </ModalOverlay>
  );
}
