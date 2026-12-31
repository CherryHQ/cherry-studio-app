import type { AlertProps, DialogActionRole } from '@ui/components/alert/alert.types';
import { Button, type ButtonVariant } from '@ui/components/button';
import { ModalOverlay } from '@ui/components/dialog/modal-overlay';
import { Input } from '@ui/components/input';
import { useNavigationOverlay } from '@ui/components/portal/overlay-navigation';
import { TextField } from '@ui/components/text-field';
import { useId } from 'react';
import { ScrollView, Text, View } from 'react-native';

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
      <View className="shrink p-6">
        <ScrollView
          className="shrink grow-0"
          contentContainerClassName="gap-3"
          keyboardShouldPersistTaps="handled"
        >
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
        </ScrollView>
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
