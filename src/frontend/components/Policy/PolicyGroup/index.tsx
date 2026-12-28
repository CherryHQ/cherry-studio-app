import { LockedGroup } from '@cherrystudio/ui/components';
import type { ComponentProps, ReactNode } from 'react';

import { withPolicy } from '../withPolicy';

function Group({
  children,
  layout,
  managed,
  testID,
}: {
  children: ReactNode;
  /** Spacing for free-form content inside the group; user-owned content keeps its own layout. */
  layout?: ComponentProps<typeof LockedGroup>['layout'];
  managed?: boolean;
  testID?: string;
}) {
  return managed ? (
    <LockedGroup layout={layout} testID={testID}>
      {children}
    </LockedGroup>
  ) : (
    children
  );
}

/**
 * The content an organization owns, enclosed in one locked group: its switches, selections, inputs
 * and editing rows render locked. User-owned content renders unchanged.
 */
export const PolicyGroup = withPolicy(Group, (policy) => ({ managed: policy.managed }));
