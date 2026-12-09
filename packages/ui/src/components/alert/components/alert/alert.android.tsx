import { Dialog as HeroDialog } from 'heroui-native/dialog';
import { PortalHost } from 'heroui-native/portal';
import { View } from 'react-native';

import { Button } from '../../../button';
import { Input } from '../../../input';
import { useNavigationOverlay } from '../../../portal/overlay-navigation';
import { TextField } from '../../../text-field';
import type { AlertProps, DialogActionRole } from '../../alert.types';

const buttonVariants: Record<DialogActionRole, 'default' | 'destructive' | 'outline'> = {
  cancel: 'outline',
  default: 'default',
  destructive: 'destructive',
};

export function Alert({
  actions,
  description,
  input,
  isOpen,
  onOpenChange,
  portalHostName,
  testID,
  title,
}: AlertProps) {
  useNavigationOverlay(isOpen);
  return (
    <>
      <HeroDialog isOpen={isOpen} onOpenChange={onOpenChange} testID={testID}>
        <HeroDialog.Portal hostName={portalHostName} unstable_accessibilityContainerViewIsModal>
          <HeroDialog.Overlay isCloseOnPress={false} />
          <HeroDialog.Content className="w-full max-w-[480px] self-center" isSwipeable={false}>
            <View className="gap-3">
              <View className="gap-1.5">
                <HeroDialog.Title>{title}</HeroDialog.Title>
                {description ? (
                  <HeroDialog.Description>{description}</HeroDialog.Description>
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
            <View className="mt-5 flex-row justify-end gap-3">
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
                  size="sm"
                  variant={buttonVariants[action.role ?? 'default']}
                >
                  {action.label}
                </Button>
              ))}
            </View>
          </HeroDialog.Content>
        </HeroDialog.Portal>
      </HeroDialog>
      {portalHostName ? <PortalHost name={portalHostName} /> : null}
    </>
  );
}
