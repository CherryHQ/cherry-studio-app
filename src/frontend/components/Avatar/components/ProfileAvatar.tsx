import { IdentityAvatar, type IdentityAvatarProps } from '@cherrystudio/ui/components';

import { useAvatar } from '@/frontend/hooks/useAvatar';
export type ProfileAvatarEditIcon = NonNullable<IdentityAvatarProps['editIcon']>;
type ProfileAvatarImageProps = { accessibilityLabel: string; size: number };
export function ProfileAvatarImage(props: ProfileAvatarImageProps) {
  const source = useAvatar();
  return <IdentityAvatar {...props} source={source} />;
}
export function ProfileEditableAvatar({
  icon,
  ...props
}: ProfileAvatarImageProps & { icon: ProfileAvatarEditIcon }) {
  const source = useAvatar();
  return <IdentityAvatar {...props} editIcon={icon} source={source} />;
}
