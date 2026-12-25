import { ContentStack } from '@cherrystudio/ui/layout';
import { type PropsWithChildren } from 'react';

import { StartupCoverVisibleProvider, StartupReadinessProvider } from '../StartupReadinessContext';
import { useStartupLifecycle } from '../useStartupLifecycle';

type StartupCoordinatorProps = PropsWithChildren<{
  bootstrapReady: boolean;
}>;

export function StartupCoordinator({ bootstrapReady, children }: StartupCoordinatorProps) {
  const lifecycle = useStartupLifecycle(bootstrapReady);

  return (
    <StartupReadinessProvider reportContentReady={lifecycle.reportContentReady}>
      <ContentStack
        accessibilityElementsHidden={lifecycle.coverVisible}
        importantForAccessibility={lifecycle.coverVisible ? 'no-hide-descendants' : 'auto'}
        pointerEvents={lifecycle.coverVisible ? 'none' : 'auto'}
        size="fill"
      >
        <StartupCoverVisibleProvider visible={lifecycle.coverVisible}>
          {children}
        </StartupCoverVisibleProvider>
      </ContentStack>
    </StartupReadinessProvider>
  );
}
