import { Swarm } from '@cherrystudio/ui/components';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { findSwarmDecisionForSession } from '@/frontend/hooks/swarm';

import { resolveSwarmAvatarConfig, resolveSwarmAvatarRenderMode } from './swarmAvatarPreset';
import { useSwarm } from './SwarmContext';

/**
 * Attributes a pending approval or question inside the centralized interaction dock
 * to the exact Swarm worker that requested it, with a one-tap shortcut into the Workbench.
 */
export const SwarmDecisionBannerOverlay = memo(function SwarmDecisionBannerOverlay({
  workerSessionId,
  requestId,
}: {
  readonly requestId?: string;
  readonly workerSessionId?: string;
}) {
  const { t } = useTranslation();
  const { coordinator, openWorkbench, swarms } = useSwarm();

  const match = useMemo(
    () => findSwarmDecisionForSession(swarms, workerSessionId, requestId),
    [swarms, workerSessionId, requestId],
  );

  if (!match) return null;

  const avatarConfig = resolveSwarmAvatarConfig(
    match.member.name,
    coordinator,
    match.member.status,
  );
  const renderMode = resolveSwarmAvatarRenderMode({
    placement: 'dock',
    status: match.member.status,
  });
  const title = match.decision?.title || t('chat.swarm.decision.waitingPrompt');
  const queueLabel =
    match.queueCount > 1
      ? t('chat.swarm.decision.queueCount', { count: match.queueCount })
      : undefined;

  return (
    <Swarm.DecisionBanner
      memberLabel={`@${match.member.name}`}
      onOpenSwarm={() => openWorkbench({ swarmId: match.swarm.id, tab: 'stage' })}
      openLabel={t('chat.swarm.decision.openWorkbench')}
      queueLabel={queueLabel}
      renderAvatar={(size) => (
        <AgentAvatar
          animated={renderMode.animated}
          avatar={avatarConfig.avatar}
          cherryState={renderMode.cherryState}
          name={avatarConfig.name}
          size={size}
          uri={avatarConfig.uri}
        />
      )}
      testID="swarm-decision-banner"
      title={title}
    />
  );
});
