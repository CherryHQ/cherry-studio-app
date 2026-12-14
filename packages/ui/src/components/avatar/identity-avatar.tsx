import CameraIcon from '@cherrystudio/app-icons/icons/camera';
import PencilIcon from '@cherrystudio/app-icons/icons/pencil';

import { useThemeColor } from '../../utils/use-theme-color';
import type { AvatarImageProps } from './avatar.types';
import { Avatar } from './components/avatar';

export type IdentityAvatarProps = {
  accessibilityLabel: string;
  size?: number;
  testID?: string;
  source?: AvatarImageProps['source'];
  recyclingKey?: AvatarImageProps['recyclingKey'];
  cachePolicy?: AvatarImageProps['cachePolicy'];
  initial?: string;
  emoji?: string;
  editIcon?: 'pencil' | 'camera';
};

export function IdentityAvatar({
  accessibilityLabel,
  source,
  emoji,
  initial,
  size = 40,
  testID,
  recyclingKey,
  cachePolicy = 'memory-disk',
  editIcon,
}: IdentityAvatarProps) {
  const badgeSize = Math.round(size * 0.32);
  return (
    <Avatar accessibilityLabel={accessibilityLabel} size={size} testID={testID}>
      {source ? (
        <Avatar.Image
          accessibilityIgnoresInvertColors
          cachePolicy={cachePolicy}
          contentFit="cover"
          recyclingKey={recyclingKey}
          source={source}
        />
      ) : (
        <Avatar.Fallback
          textProps={{ style: { fontSize: Math.round(size * (emoji ? 0.58 : 0.42)) } }}
        >
          {emoji ?? initial ?? ''}
        </Avatar.Fallback>
      )}
      {editIcon ? (
        <Avatar.Badge
          className="right-0 bottom-0 border border-border bg-card"
          placement="bottom-end"
          style={{
            borderRadius: badgeSize / 2,
            height: badgeSize,
            width: badgeSize,
          }}
        >
          <EditGlyph icon={editIcon} size={Math.round(badgeSize * 0.5)} />
        </Avatar.Badge>
      ) : null}
    </Avatar>
  );
}

function EditGlyph({
  icon,
  size,
}: {
  icon: NonNullable<IdentityAvatarProps['editIcon']>;
  size: number;
}) {
  const Icon = icon === 'camera' ? CameraIcon : PencilIcon;
  const color = useThemeColor('foreground');
  return <Icon color={color} size={size} />;
}
