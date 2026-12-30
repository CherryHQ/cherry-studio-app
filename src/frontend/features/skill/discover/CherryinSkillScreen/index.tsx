import {
  Button,
  ContentState,
  Section,
  SelectionIndicator,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { SkillMark } from '@/frontend/components/SkillMark';
import { useBackendModule } from '@/frontend/data';
import { useI18n } from '@/frontend/i18n';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import {
  formatByteSize,
  formatSkillError,
  toSkillErrorSummary,
} from '@/frontend/utils/skillFeedback';
import { cherryinSkillUrl, marketplaceText } from '@/shared/utils/cherryinSkills';

import { SkillPage } from '../../SkillPage';
import { useCherryinSkillInstall } from '../useCherryinSkillInstall';

export function CherryinSkillScreen() {
  const params = useLocalSearchParams<{ marketplaceId?: string | string[] }>();
  const id = getSingleRouteParam(params.marketplaceId) ?? '';
  return <CherryinSkill key={id} id={id} />;
}

function CherryinSkill({ id }: { id: string }) {
  const { t, locale, format } = useI18n();
  const language = locale;
  const router = useRouter();
  const skills = useBackendModule('skills');
  const [visibleMembers, setVisibleMembers] = useState(20);
  const queryKey = ['skills', 'cherryin-detail', id] as const;
  const detail = useQuery({
    queryKey,
    queryFn: ({ signal }) => skills.getCherryin(id, signal),
    enabled: Boolean(id),
    retry: false,
    staleTime: 60_000,
  });
  const data = detail.data;
  const {
    members,
    selected,
    selectedCount,
    failures,
    operationError,
    busy,
    isCollection,
    canRecheck,
    installedIdFor,
    act,
    toggleSelected,
    activate,
    deactivate,
  } = useCherryinSkillInstall({
    id,
    queryKey,
    detail: data,
  });
  const refetch = detail.refetch;
  useFocusEffect(
    useCallback(() => {
      activate();
      if (id) void refetch();
      return () => deactivate({ release: 'settled' });
    }, [activate, deactivate, id, refetch]),
  );

  if (!data) {
    const message = formatSkillError(toSkillErrorSummary(detail.error), t, format);
    return (
      <SkillPage headerProps={{ title: t('skills.candidate.title') }}>
        {detail.isLoading ? (
          <ContentState.Loading title={t('skills.loading')} />
        ) : (
          <ContentState.Error
            title={message.title}
            description={message.description}
            primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
          />
        )}
      </SkillPage>
    );
  }

  const name = marketplaceText(data.name, language);
  const description = marketplaceText(data.description, language);
  const body = marketplaceText(data.longDescription, language);
  const singleInstalled =
    !isCollection && data.installed.length === 1 ? data.installed[0]!.skillId : null;
  const operationMessage = operationError ? formatSkillError(operationError, t, format) : null;

  return (
    <SkillPage
      headerProps={{ title: name }}
      footer={
        singleInstalled ? (
          <Button
            size="lg"
            onPress={() =>
              router.push({ pathname: '/skills/[skillId]', params: { skillId: singleInstalled } })
            }
          >
            {t('skills.candidate.openInstalled')}
          </Button>
        ) : (
          <>
            {operationMessage ? (
              <ContentStack accessibilityRole="alert" accessibilityLiveRegion="polite" gap="detail">
                <Typography.Compact emphasis="medium" tone="error">
                  {operationMessage.title}
                </Typography.Compact>
                {operationMessage.description ? (
                  <Typography.Caption>{operationMessage.description}</Typography.Caption>
                ) : null}
              </ContentStack>
            ) : null}
            <Button
              size="lg"
              loading={busy}
              disabled={
                !data.hasPackage ||
                (Boolean(members) && isCollection && selectedCount === 0 && !canRecheck)
              }
              onPress={() => void act()}
            >
              {!data.hasPackage
                ? t('skills.marketplace.noPackage')
                : canRecheck || operationError
                  ? t('common.retry')
                  : members && isCollection
                    ? t('skills.marketplace.installSelected', { total: selectedCount })
                    : isCollection
                      ? t('skills.marketplace.viewCollection')
                      : t('skills.candidate.install')}
            </Button>
          </>
        )
      }
    >
      <ContentStack gap="group">
        <Inline gap="group">
          <SkillMark
            domain={data.domain}
            githubRepoUrl={data.githubRepoUrl}
            icon={data.icon}
            size="large"
            sourceUrl={data.sourceUrl}
          />
          <ContentStack gap="tight" size="remaining">
            <Typography.SectionTitle accessibilityRole="header" selectable>
              {name}
            </Typography.SectionTitle>
            {data.author ? <Typography.Description>{data.author}</Typography.Description> : null}
          </ContentStack>
        </Inline>
        <Typography.Body selectable>{description}</Typography.Body>
      </ContentStack>
      <Section title={t('skills.detail.about')}>
        <Section.Item
          label={t('skills.detail.author')}
          trailing={<Typography.Description>{data.author}</Typography.Description>}
        />
        <Section.Item
          label={t('skills.detail.version')}
          trailing={<Typography.Description>{data.version}</Typography.Description>}
        />
        {data.packageSize === null ? null : (
          <Section.Item
            label={t('skills.marketplace.packageSize')}
            trailing={
              <Typography.Description>
                {formatByteSize(data.packageSize, format)}
              </Typography.Description>
            }
          />
        )}
        <Section.Item label="CherryIN" onPress={() => void openExternalUrl(cherryinSkillUrl(id))} />
      </Section>
      {body && body !== description ? (
        <Typography.Compact selectable>{body}</Typography.Compact>
      ) : null}
      {members && isCollection ? (
        <Section title={t('skills.marketplace.contents')}>
          {members.slice(0, visibleMembers).map((item) => {
            const { candidateId } = item;
            const installedId = installedIdFor(item);
            const failure = installedId ? undefined : failures[candidateId];
            const message = failure ? formatSkillError(failure, t, format) : null;
            const rejected = failure?.code === 'package-invalid';
            return (
              <Section.Item
                key={candidateId}
                label={item.name}
                accessibilityLabel={
                  message && !rejected
                    ? [item.name, message.title, message.description].filter(Boolean).join('\n')
                    : undefined
                }
                accessibilityRole={rejected ? undefined : installedId ? 'button' : 'checkbox'}
                accessibilityState={
                  installedId
                    ? undefined
                    : { checked: selected.has(candidateId), disabled: busy || rejected }
                }
                disabled={busy && !rejected}
                leading={
                  installedId ? undefined : (
                    <SelectionIndicator
                      control="checkbox"
                      selected={selected.has(candidateId)}
                      disabled={busy || rejected}
                    />
                  )
                }
                onPress={
                  rejected
                    ? undefined
                    : () => {
                        if (installedId)
                          router.push({
                            pathname: '/skills/[skillId]',
                            params: { skillId: installedId },
                          });
                        else toggleSelected(candidateId);
                      }
                }
                description={
                  <ContentStack gap="tight">
                    <Typography.Description numberOfLines={2}>
                      {item.description}
                    </Typography.Description>
                    {installedId ? (
                      <Typography.Description>
                        {t('skills.candidate.openInstalled')}
                      </Typography.Description>
                    ) : null}
                    {message ? (
                      <ContentStack gap="detail">
                        <Typography.Caption emphasis="medium" tone="error">
                          {message.title}
                        </Typography.Caption>
                        {message.description ? (
                          <Typography.Caption>{message.description}</Typography.Caption>
                        ) : null}
                      </ContentStack>
                    ) : null}
                  </ContentStack>
                }
              />
            );
          })}
        </Section>
      ) : null}
      {members && visibleMembers < members.length ? (
        <Button variant="ghost" onPress={() => setVisibleMembers((value) => value + 20)}>
          {t('skills.loadMore')}
        </Button>
      ) : null}
      {data.installed.length > 0 && !singleInstalled ? (
        <Section title={t('skills.library')}>
          {data.installed.map((item) => (
            <Section.Item
              key={item.skillId}
              label={item.name}
              onPress={() =>
                router.push({ pathname: '/skills/[skillId]', params: { skillId: item.skillId } })
              }
            />
          ))}
        </Section>
      ) : null}
    </SkillPage>
  );
}
