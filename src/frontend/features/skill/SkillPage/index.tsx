import type { ReactNode } from 'react';

import { RouteHeader, type RouteHeaderProps } from '@/frontend/appShell/header';
import { FormPage } from '@/frontend/appShell/layout';

export function SkillPage({
  children,
  footer,
  headerProps,
  testID,
}: {
  children: ReactNode;
  footer?: ReactNode;
  headerProps: RouteHeaderProps;
  testID?: string;
}) {
  return (
    <FormPage header={<RouteHeader {...headerProps} />} footer={footer} testID={testID}>
      {children}
    </FormPage>
  );
}
