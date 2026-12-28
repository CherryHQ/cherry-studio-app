import { IdentityAvatar } from '@cherrystudio/ui/components';

import { useAvatar } from '@/frontend/hooks/useAvatar';

type ProfileAvatarImageProps = { accessibilityLabel: string; size: number };

export function ProfileAvatarImage(props: ProfileAvatarImageProps) {
  const source = useAvatar();
  return <IdentityAvatar {...props} source={source} />;
}
