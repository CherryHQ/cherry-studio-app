import { Button, ContentState, Section, SelectionIndicator } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import {
  formatByteSize,
  formatSkillError,
  toSkillErrorSummary,
} from '@/frontend/utils/skillFeedback';
import { cherryinSkillUrl, marketplaceText } from '@/shared/utils/cherryinSkills';

import { SkillPage } from '../SkillPage';
import { useCherryinSkillInstall } from './useCherryinSkillInstall';

export function CherryinSkillScreen() {
  const params = useLocalSearchParams<{ marketplaceId?: string | string[] }>();
  const id = getSingleRouteParam(params.marketplaceId) ?? '';
  return <CherryinSkill key={id} id={id} />;
}

function CherryinSkill({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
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
    const message = formatSkillError(toSkillErrorSummary(detail.error), t, language);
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
  const operationMessage = operationError ? formatSkillError(operationError, t, language) : null;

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
              <View accessibilityRole="alert" accessibilityLiveRegion="polite" className="gap-0.5">
                <Text className="text-sm font-medium text-error">{operationMessage.title}</Text>
                {operationMessage.description ? (
                  <Text className="text-xs text-muted-foreground">
                    {operationMessage.description}
                  </Text>
                ) : null}
              </View>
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
      <Text className="text-base text-foreground" selectable>
        {description}
      </Text>
      <Section title={t('skills.detail.about')}>
        <Section.Item
          label={t('skills.detail.author')}
          trailing={<Text className="text-sm text-muted-foreground">{data.author}</Text>}
        />
        <Section.Item
          label={t('skills.detail.version')}
          trailing={<Text className="text-sm text-muted-foreground">{data.version}</Text>}
        />
        {data.packageSize === null ? null : (
          <Section.Item
            label={t('skills.marketplace.packageSize')}
            trailing={
              <Text className="text-sm text-muted-foreground">
                {formatByteSize(data.packageSize, language)}
              </Text>
            }
          />
        )}
        <Section.Item label="CherryIN" onPress={() => void openExternalUrl(cherryinSkillUrl(id))} />
      </Section>
      {body && body !== description ? (
        <Text className="text-sm text-foreground" selectable>
          {body}
        </Text>
      ) : null}
      {members && isCollection ? (
        <Section title={t('skills.marketplace.contents')}>
          {members.slice(0, visibleMembers).map((item) => {
            const { candidateId } = item;
            const installedId = installedIdFor(item);
            const failure = installedId ? undefined : failures[candidateId];
            const message = failure ? formatSkillError(failure, t, language) : null;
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
                showChevron={Boolean(installedId)}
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
                  <View className="gap-1">
                    <Text className="text-sm text-muted-foreground" numberOfLines={2}>
                      {item.description}
                    </Text>
                    {installedId ? (
                      <Text className="text-sm text-muted-foreground">
                        {t('skills.candidate.openInstalled')}
                      </Text>
                    ) : null}
                    {message ? (
                      <View className="gap-0.5">
                        <Text className="text-xs font-medium text-error">{message.title}</Text>
                        {message.description ? (
                          <Text className="text-xs text-muted-foreground">
                            {message.description}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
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
