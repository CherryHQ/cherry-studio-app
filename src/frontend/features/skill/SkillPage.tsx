import { cn } from '@cherrystudio/ui/utils';
import type { ReactNode } from 'react';

import { RouteHeader, type RouteHeaderProps } from '@/frontend/appShell/header';
import { FormPage } from '@/frontend/appShell/layout';

export function SkillPage({
  children,
  contentClassName,
  footer,
  headerProps,
  testID,
}: {
  children: ReactNode;
  contentClassName?: string;
  footer?: ReactNode;
  headerProps: RouteHeaderProps;
  testID?: string;
}) {
  return (
    <FormPage
      header={<RouteHeader {...headerProps} />}
      contentContainerClassName={cn('flex-grow gap-6 px-6 py-6', contentClassName)}
      footer={footer}
      scrollProps={{ contentInsetAdjustmentBehavior: 'never', testID }}
    >
      {children}
    </FormPage>
  );
}
