import { GuideTarget, type GuideTargetMeasure } from '@cherrystudio/ui/components';
import { type ReactNode, use, useCallback } from 'react';

import type { GuideTargetId } from '@/shared/featureGuide';

import { FeatureGuideContext } from '../FeatureGuideContext';

export type FeatureGuideTargetProps = {
  children: ReactNode;
  enabled?: boolean;
  fill?: boolean;
  targetId: GuideTargetId;
};

/**
 * Registers an existing UI control as an anchor for feature guides without altering layout
 * or triggering provider re-renders. Safe to render outside `FeatureGuideProvider`.
 */
export function FeatureGuideTarget({
  children,
  enabled = true,
  fill = false,
  targetId,
}: FeatureGuideTargetProps) {
  const context = use(FeatureGuideContext);

  const onRegister = useCallback(
    (measure: GuideTargetMeasure) => {
      if (!context || !enabled) return () => {};
      return context.registry.register(targetId, { measure });
    },
    [context, enabled, targetId],
  );

  if (!context || !enabled) return <>{children}</>;

  return (
    <GuideTarget fill={fill} onRegister={onRegister}>
      {children}
    </GuideTarget>
  );
}
