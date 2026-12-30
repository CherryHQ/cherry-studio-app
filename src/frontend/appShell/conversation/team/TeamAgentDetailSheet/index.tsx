import {
  BottomSheet,
  ContentState,
  Section,
  Typography,
  Profile,
} from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { CloudMark } from '@/frontend/components/CloudMark';
import { useI18n } from '@/frontend/i18n';
import type { TeamAgent, TeamAgentModule } from '@/shared/contracts/teamAgent';

import { AgentCapabilitySections } from '../../AgentCapabilitySections';
import { useTeamAgentDetail, useTeamAgentPortrait } from '../useTeamAgentResources';

const STATUS_LABELS = {
  preparing: 'teamAgent.statusPreparing',
  stopped: 'teamAgent.statusStopped',
  failed: 'teamAgent.statusFailed',
} as const;

export function TeamAgentDetailSheet({
  module,
  agent,
  onClose,
}: {
  module: TeamAgentModule;
  agent: TeamAgent;
  onClose(): void;
}) {
  const { t } = useI18n();
  const { detail, error, retry } = useTeamAgentDetail(module, agent.id);
  const portrait = useTeamAgentPortrait(module, agent.id, agent.portraitKey, agent.avatarUri);
  const avatarUri = agent.avatarUri ?? portrait;
  const groupLabel =
    agent.groupName && agent.groupName !== agent.name ? agent.groupName : undefined;
  const statusLabel =
    !agent.canCreateSession && agent.status && agent.status !== 'ready'
      ? t(STATUS_LABELS[agent.status])
      : undefined;
  const description = agent.description?.trim() || undefined;
  const hasDetails = Boolean(detail && (detail.model || detail.skills.length || detail.mcp.length));

  return (
    <BottomSheet
      open
      onClose={onClose}
      presentation="overlay"
      size="content"
      title={t('teamAgent.details')}
    >
      <Profile.Details>
        <Profile.Header>
          <AgentAvatar
            name={agent.name}
            size={Profile.avatarSize}
            uri={avatarUri}
            variant="detail"
          />
          <Profile.Identity>
            <Profile.Title mark={<CloudMark />}>{agent.name}</Profile.Title>
            <Profile.Subtitle group={groupLabel} status={statusLabel} description={description} />
          </Profile.Identity>
        </Profile.Header>
        {detail ? (
          hasDetails ? (
            <>
              {detail.model ? (
                <Section>
                  <Section.Item
                    label={t('agent.form.model')}
                    trailing={
                      <Typography.Body align="right" numberOfLines={2} selectable>
                        {detail.model}
                      </Typography.Body>
                    }
                  />
                </Section>
              ) : null}
              <AgentCapabilitySections
                skills={detail.skills.map((skill) => ({
                  key: skill.name,
                  name: skill.name,
                  description: skill.description,
                  enabled: !skill.disabled,
                }))}
                mcps={detail.mcp.map((server) => ({
                  key: server.name,
                  name: server.name,
                  enabled: server.enabled,
                }))}
              />
              <Profile.Note>{t('teamAgent.memoryNotice')}</Profile.Note>
            </>
          ) : (
            <>
              <StateRegion spacing="group">
                <ContentState.Empty title={t('teamAgent.noDetails')} />
              </StateRegion>
              <Profile.Note centered>{t('teamAgent.memoryNotice')}</Profile.Note>
            </>
          )
        ) : error ? (
          <StateRegion spacing="group">
            <ContentState.Error
              title={t('teamAgent.unavailable')}
              primaryAction={{
                children: t('common.retry'),
                onPress: retry,
              }}
            />
          </StateRegion>
        ) : (
          <StateRegion spacing="status">
            <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
          </StateRegion>
        )}
      </Profile.Details>
    </BottomSheet>
  );
}
