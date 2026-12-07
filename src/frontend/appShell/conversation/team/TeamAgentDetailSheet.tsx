import { BottomSheet, Chip, ContentState, Section } from '@cherrystudio/ui/components';
import { cn } from '@cherrystudio/ui/utils';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { CloudMark } from '@/frontend/components/CloudMark';
import type { TeamAgent, TeamAgentModule } from '@/shared/contracts/teamAgent';

import { useTeamAgentDetail, useTeamAgentPortrait } from './useTeamAgentResources';

const DETAIL_AVATAR_SIZE = 96;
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
  const { t } = useTranslation();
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
      <View className="gap-6 px-4 pt-3 pb-4">
        <View className="items-center gap-4 pb-2">
          <AgentAvatar fallback="bot" name={agent.name} size={DETAIL_AVATAR_SIZE} uri={avatarUri} />
          <View className="items-center gap-1.5 self-stretch">
            <View className="max-w-full flex-row items-center gap-1.5 px-2">
              <Text
                accessibilityRole="header"
                className="shrink text-center font-semibold text-2xl text-foreground"
              >
                {agent.name}
              </Text>
              <CloudMark />
            </View>
            {groupLabel || statusLabel ? (
              <View className="flex-row flex-wrap items-center justify-center gap-1.5 px-2">
                {groupLabel ? (
                  <Text className="text-center text-sm text-muted-foreground">{groupLabel}</Text>
                ) : null}
                {statusLabel ? (
                  <Chip.Tag className="px-2.5 py-0.5">
                    <Chip.Label className="text-xs text-muted-foreground">{statusLabel}</Chip.Label>
                  </Chip.Tag>
                ) : null}
              </View>
            ) : null}
            {description ? (
              <Text className="px-2 text-center text-sm text-muted-foreground">{description}</Text>
            ) : null}
          </View>
        </View>
        {detail ? (
          hasDetails ? (
            <>
              {detail.model ? (
                <Section>
                  <Section.Item
                    label={t('agent.form.model')}
                    trailing={
                      <Text
                        className="text-right text-base text-foreground"
                        numberOfLines={2}
                        selectable
                      >
                        {detail.model}
                      </Text>
                    }
                  />
                </Section>
              ) : null}
              {detail.skills.length ? (
                <Section title={t('skills.title')}>
                  {detail.skills.map((skill) => {
                    const skillDescription = skill.description.trim();
                    return (
                      <Section.Item
                        key={skill.name}
                        label={skill.name}
                        description={skillDescription || undefined}
                        trailing={
                          <Text
                            className={cn(
                              'text-right text-sm',
                              skill.disabled ? 'text-muted-foreground' : 'text-foreground',
                            )}
                          >
                            {t(skill.disabled ? 'teamAgent.disabled' : 'teamAgent.enabled')}
                          </Text>
                        }
                      />
                    );
                  })}
                </Section>
              ) : null}
              {detail.mcp.length ? (
                <Section title="MCP">
                  {detail.mcp.map((server) => (
                    <Section.Item
                      key={server.name}
                      label={server.name}
                      trailing={
                        <Text
                          className={cn(
                            'text-right text-sm',
                            server.enabled ? 'text-foreground' : 'text-muted-foreground',
                          )}
                        >
                          {t(server.enabled ? 'teamAgent.enabled' : 'teamAgent.disabled')}
                        </Text>
                      }
                    />
                  ))}
                </Section>
              ) : null}
              <Text className="px-3 text-xs text-muted-foreground">
                {t('teamAgent.memoryNotice')}
              </Text>
            </>
          ) : (
            <>
              <View className="py-4">
                <ContentState.Empty title={t('teamAgent.noDetails')} />
              </View>
              <Text className="px-3 text-center text-xs text-muted-foreground">
                {t('teamAgent.memoryNotice')}
              </Text>
            </>
          )
        ) : error ? (
          <View className="py-4">
            <ContentState.Error
              title={t('teamAgent.unavailable')}
              primaryAction={{
                children: t('common.retry'),
                onPress: retry,
              }}
            />
          </View>
        ) : (
          <View className="min-h-24 items-center justify-center">
            <ContentState.Loading accessibilityLabel={t('remoteAgent.loading')} />
          </View>
        )}
      </View>
    </BottomSheet>
  );
}
