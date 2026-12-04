import { ContextMenu } from '@cherrystudio/ui/components';
import { Link } from 'expo-router';

import type { ContextMenuLinkProps } from './ContextMenuLink.types';

export function ContextMenuLink({ children, href, items, onPress, replace }: ContextMenuLinkProps) {
  return (
    <ContextMenu items={items}>
      {/* Native Link previews flatten the trigger's accessibility node on iOS. */}
      <Link asChild href={href} onPress={onPress} replace={replace}>
        {children}
      </Link>
    </ContextMenu>
  );
}
