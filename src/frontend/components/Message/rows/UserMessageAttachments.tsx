import { BackgroundPressExclusion } from '@cherrystudio/ui/components';
import type { PropsWithChildren } from 'react';

/** Attached files sit above the user's bubble. */
export function UserMessageAttachments({ children }: PropsWithChildren) {
  return (
    <BackgroundPressExclusion className="w-full flex-row flex-wrap justify-end gap-2 self-end">
      {children}
    </BackgroundPressExclusion>
  );
}
