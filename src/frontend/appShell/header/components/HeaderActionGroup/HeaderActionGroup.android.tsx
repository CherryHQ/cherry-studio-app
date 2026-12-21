import { Toolbar } from '@cherrystudio/ui/components';

import type { HeaderActionGroupProps } from './HeaderActionGroup';

export function HeaderActionGroup({ actions, tone }: HeaderActionGroupProps) {
  return <Toolbar.Group actions={actions} tone={tone} />;
}
