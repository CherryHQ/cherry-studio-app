import {
  Swarm,
  type SwarmAvatarStackItem,
  type SwarmVisualStatus,
} from '@cherrystudio/ui/components';
import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { selectSwarmCapsule } from '@/shared/swarm';

import { resolveSwarmAvatarConfig, resolveSwarmAvatarRenderMode } from './swarmAvatarPreset';
import { useSwarm } from './SwarmContext';
import { getSwarmStatusLabel } from './swarmLabels';

/**
 * Compact inline progress capsule rendered directly above the chat composer whenever
 * the current conversation has a live or recently completed Agent Swarm.
 */
export const SwarmCapsuleCard = memo(function SwarmCapsuleCard() {
  const { t } = useTranslation();
  const { coordinator, openWorkbench, primarySwarm } = useSwarm();

  const capsule = useMemo(
    () => (primarySwarm ? selectSwarmCapsule(primarySwarm) : undefined),
    [primarySwarm],
  );

  const avatars = useMemo<readonly SwarmAvatarStackItem[]>(() => {
    if (!primarySwarm) return [];
    return primarySwarm.members.map((member) => {
      const avatarConfig = resolveSwarmAvatarConfig(member.name, coordinator, member.status);
      const renderMode = resolveSwarmAvatarRenderMode({
        placement: 'capsule',
        status: member.status,
      });
      return {
        key: member.name,
        render: (size) => (
          <AgentAvatar
            animated={renderMode.animated}
            avatar={avatarConfig.avatar}
            cherryState={renderMode.cherryState}
            name={avatarConfig.name}
            size={size}
            uri={avatarConfig.uri}
          />
        ),
      };
    });
  }, [coordinator, primarySwarm]);

  if (!primarySwarm || !capsule) return null;

  const visualStatus: SwarmVisualStatus =
    capsule.status === 'active' && capsule.pendingDecisionCount > 0 ? 'blocked' : capsule.status;
  const statusLabel = getSwarmStatusLabel(visualStatus, t);
  const summaryText =
    capsule.totalWorkers === 0
      ? t('chat.swarm.capsule.preparing')
      : capsule.status === 'completed'
        ? t('chat.swarm.capsule.completedSummary', {
            done: capsule.doneCount,
            total: capsule.totalWorkers,
          })
        : t('chat.swarm.capsule.progressSummary', {
            working: capsule.workingCount,
            done: capsule.doneCount,
            total: capsule.totalWorkers,
          });

  const attentionText = capsule.leadingDecision
    ? capsule.pendingDecisionCount > 1
      ? t('chat.swarm.capsule.waitingMultiple', {
          member: capsule.leadingDecision.memberName,
          count: capsule.pendingDecisionCount,
        })
      : t('chat.swarm.capsule.waitingSingle', {
          member: capsule.leadingDecision.memberName,
        })
    : undefined;

  const countText =
    capsule.totalWorkers > 0 ? `${capsule.doneCount}/${capsule.totalWorkers}` : undefined;

  const accessibilityLabel = `${t('chat.swarm.capsule.accessibilityLabel', {
    title: capsule.title,
    status: statusLabel,
  })}, ${summaryText}`;

  return (
    <Swarm.Capsule
      accessibilityLabel={accessibilityLabel}
      attentionText={attentionText}
      avatars={avatars}
      countText={countText}
      onPress={() => openWorkbench({ swarmId: capsule.swarmId, tab: 'stage' })}
      progressRatio={capsule.progressRatio}
      status={visualStatus}
      testID="chat-swarm-capsule"
      title={capsule.title}
    />
  );
});
