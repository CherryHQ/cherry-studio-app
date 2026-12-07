import { Button, ContentState, Section, SelectionIndicator } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { useBackendModule } from '@/frontend/data';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import { isSkillsError, type SkillsErrorCode } from '@/shared/contracts/skills';
import {
  cherryinSkillUrl,
  marketplaceText,
  parseCherryinSkillUrl,
} from '@/shared/utils/cherryinSkills';

import { SkillPage } from '../SkillPage';
import { skillErrorTranslationKey } from './cherryinInstallPlan';
import { useCherryinSkillInstall } from './useCherryinSkillInstall';

const errorCode = (error: unknown): SkillsErrorCode =>
  isSkillsError(error) ? error.code : 'source-unreachable';

export function CherryinSkillScreen() {
  const params = useLocalSearchParams<{ marketplaceId?: string | string[] }>();
  const id = getSingleRouteParam(params.marketplaceId) ?? '';
  return <CherryinSkill key={id} id={id} />;
}

function CherryinSkill({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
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
    inspections,
    selected,
    selectedCount,
    failures,
    operationError,
    busy,
    isCollection,
    installedByEntry,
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

  if (!data)
    return (
      <SkillPage headerProps={{ title: t('skills.candidate.title') }}>
        {detail.isLoading ? (
          <ContentState.Loading title={t('skills.loading')} />
        ) : (
          <ContentState.Error
            title={t(skillErrorTranslationKey(errorCode(detail.error)))}
            primaryAction={{ children: t('common.retry'), onPress: () => void refetch() }}
          />
        )}
      </SkillPage>
    );

  const language = i18n.resolvedLanguage ?? i18n.language;
  const name = marketplaceText(data.name, language);
  const description = marketplaceText(data.description, language);
  const body = marketplaceText(data.longDescription, language);
  const singleInstalled =
    !isCollection && data.installed.length === 1 ? data.installed[0]!.skillId : null;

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
            {operationError ? (
              <Text accessibilityRole="alert" className="text-sm text-error">
                {t(operationError)}
              </Text>
            ) : null}
            <Button
              size="lg"
              loading={busy}
              disabled={
                !data.hasPackage ||
                (Boolean(inspections) && isCollection && selectedCount === 0) ||
                (inspections?.length === 1 && !inspections[0]?.package)
              }
              onPress={() => void act()}
            >
              {!data.hasPackage
                ? t('skills.marketplace.noPackage')
                : inspections && isCollection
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
                {(data.packageSize / 1024 / 1024).toLocaleString(language, {
                  maximumFractionDigits: 2,
                })}{' '}
                MiB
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
      {inspections ? (
        <Section title={t('skills.marketplace.contents')}>
          {inspections.slice(0, visibleMembers).map((item) => {
            const candidateId = item.candidate.candidateId;
            const entryPath = parseCherryinSkillUrl(item.candidate.source.url!)?.entryPath ?? '';
            const installedId = installedByEntry.get(entryPath);
            const disabled = busy || !item.package;
            return (
              <Section.Item
                key={candidateId}
                label={item.package?.name ?? item.candidate.name}
                accessibilityRole={installedId ? 'button' : 'checkbox'}
                showChevron={Boolean(installedId)}
                accessibilityState={
                  installedId ? undefined : { checked: selected.has(candidateId), disabled }
                }
                disabled={disabled}
                leading={
                  installedId ? undefined : (
                    <SelectionIndicator
                      control="checkbox"
                      selected={selected.has(candidateId)}
                      disabled={disabled}
                    />
                  )
                }
                onPress={() => {
                  if (installedId)
                    router.push({
                      pathname: '/skills/[skillId]',
                      params: { skillId: installedId },
                    });
                  else toggleSelected(candidateId);
                }}
                description={
                  <View className="gap-1">
                    <Text className="text-sm text-muted-foreground" numberOfLines={2}>
                      {item.package?.description ?? item.candidate.description}
                    </Text>
                    {installedId ? (
                      <Text className="text-sm text-muted-foreground">
                        {t('skills.candidate.openInstalled')}
                      </Text>
                    ) : null}
                    {item.issues.map((issue) => (
                      <Text key={`${issue.code}:${issue.subject}`} className="text-sm text-error">
                        {t(`skills.issue.${issue.code}`, { subject: issue.subject ?? '' })}
                      </Text>
                    ))}
                    {failures[candidateId] ? (
                      <Text className="text-sm text-error">
                        {t(skillErrorTranslationKey(failures[candidateId]))}
                      </Text>
                    ) : null}
                  </View>
                }
              />
            );
          })}
        </Section>
      ) : null}
      {inspections && visibleMembers < inspections.length ? (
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
