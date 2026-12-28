import { Profile, TactilePressable } from '@cherrystudio/ui/components';
import { Keyboard } from 'react-native';

import { useI18n } from '@/frontend/i18n';

import { AgentAvatar } from '../AgentAvatar';

type AgentAvatarButtonProps = {
  animated: boolean;
  avatar?: string | null;
  name: string;
  onPress: () => void;
  testID: string;
  uri?: string | null;
};

export function AgentAvatarButton({
  animated,
  avatar,
  name,
  onPress,
  testID,
  uri,
}: AgentAvatarButtonProps) {
  const { t } = useI18n();
  const label = t('agent.form.setAvatar');

  return (
    <TactilePressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}
      testID={testID}
    >
      <Profile.EditableAvatar>
        <AgentAvatar
          accessibilityLabel={label}
          animated={animated}
          avatar={avatar}
          name={name}
          uri={uri}
          variant="detail"
        />
      </Profile.EditableAvatar>
    </TactilePressable>
  );
}
