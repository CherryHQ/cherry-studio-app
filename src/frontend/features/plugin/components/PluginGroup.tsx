import { Section } from '@cherrystudio/ui/components';
import type { ReactNode } from 'react';

/** Section container for a plugin module list. */
export function PluginGroup({ children, testID }: { children: ReactNode; testID?: string }) {
  return <Section testID={testID}>{children}</Section>;
}
