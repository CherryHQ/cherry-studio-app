import { Button, ContentState } from '@cherrystudio/ui/components';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { getSingleRouteParam } from '@/frontend/utils/routeParams';

import { SkillDocumentPage } from './SkillDocumentPage';
import { skillErrorCode } from './skillErrorCode';
import { SkillLimitationList } from './SkillLimitationList';
import { SkillPage } from './SkillPage';
import { useSkillCandidate } from './useSkillCandidate';

export function SkillCandidateScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const params = useLocalSearchParams<{
    candidateId?: string | string[];
    url?: string | string[];
    name?: string | string[];
    description?: string | string[];
  }>();
  const candidateId = getSingleRouteParam(params.candidateId) ?? '';
  const url = getSingleRouteParam(params.url) ?? '';
  const name = getSingleRouteParam(params.name);
  const description = getSingleRouteParam(params.description);
  const { inspection, isInstalling, install, recheck } = useSkillCandidate(candidateId, url);
  const refetch = inspection.refetch;
  useFocusEffect(
    useCallback(() => {
      if (candidateId || url) void refetch();
    }, [candidateId, refetch, url]),
  );

  if (inspection.isLoading) {
    return (
      <SkillPage headerProps={{ title: name ?? t('skills.candidate.title') }}>
        {description ? <Text className="text-base text-foreground">{description}</Text> : null}
        <ContentState.Loading layout="row" title={t('skills.loading')} />
      </SkillPage>
    );
  }
  if (inspection.isError || !inspection.data) {
    return (
      <SkillPage headerProps={{ title: name ?? t('skills.candidate.title') }}>
        <ContentState.Error
          primaryAction={{ children: t('common.retry'), onPress: () => void inspection.refetch() }}
          title={t(`skills.error.${skillErrorCode(inspection.error)}`)}
        />
      </SkillPage>
    );
  }
  const { candidate, issues, limitations, package: pkg } = inspection.data;
  const headerProps = { title: pkg?.name ?? candidate.name };
  const installAction = candidate.installedSkillId ? (
    <Button
      onPress={() =>
        router.replace({
          pathname: '/skills/[skillId]',
          params: { skillId: candidate.installedSkillId! },
        })
      }
      size="lg"
      variant="secondary"
    >
      {t('skills.candidate.openInstalled')}
    </Button>
  ) : pkg ? (
    <Button
      disabled={isInstalling || inspection.isFetching}
      onPress={() => void install()}
      size="lg"
    >
      {isInstalling ? t('skills.candidate.installing') : t('skills.candidate.install')}
    </Button>
  ) : (
    <Button loading={inspection.isFetching} onPress={() => void recheck()} size="lg">
      {t('common.retry')}
    </Button>
  );

  if (pkg) {
    return (
      <SkillDocumentPage
        contentHash={pkg.contentHash}
        description={pkg.description}
        footer={installAction}
        headerProps={headerProps}
        instructions={pkg.instructions}
      >
        {limitations ? <SkillLimitationList limitations={limitations} /> : null}
      </SkillDocumentPage>
    );
  }

  return (
    <SkillPage footer={installAction} headerProps={headerProps}>
      <View className="gap-3">
        <Text className="text-base text-foreground">{candidate.description}</Text>
        <Text className="text-sm text-error">{t('skills.candidate.invalidPackage')}</Text>
        {issues.map((issue) => (
          <Text
            className="text-sm text-muted-foreground"
            key={`${issue.code}:${issue.subject ?? ''}`}
          >
            {t(`skills.issue.${issue.code}`, { subject: issue.subject ?? '' })}
          </Text>
        ))}
      </View>
    </SkillPage>
  );
}
