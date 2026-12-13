import { Button, ContentState, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import {
  formatSkillError,
  formatSkillIssue,
  toSkillErrorSummary,
} from '@/frontend/utils/skillFeedback';

import { SkillDocumentPage } from './SkillDocumentPage';
import { SkillLimitationList } from './SkillLimitationList';
import { SkillPage } from './SkillPage';
import { useSkillCandidate } from './useSkillCandidate';

export function SkillCandidateScreen() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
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
        {description ? <Typography.Body>{description}</Typography.Body> : null}
        <ContentState.Loading layout="row" title={t('skills.loading')} />
      </SkillPage>
    );
  }
  if (inspection.isError || !inspection.data) {
    const message = formatSkillError(toSkillErrorSummary(inspection.error), t, language);
    return (
      <SkillPage headerProps={{ title: name ?? t('skills.candidate.title') }}>
        <ContentState.Error
          description={message.description}
          primaryAction={{ children: t('common.retry'), onPress: () => void inspection.refetch() }}
          title={message.title}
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
      <Typography.Body selectable>{candidate.description}</Typography.Body>
      <ContentStack gap="item">
        <Typography.Body accessibilityRole="header" emphasis="strong" tone="error">
          {t('skills.candidate.invalidPackage')}
        </Typography.Body>
        {issues.map((issue) => {
          const message = formatSkillIssue(issue, t, language);
          return (
            <View
              className="gap-0.5 border-t border-border-subtle pt-3"
              key={`${issue.code}:${issue.subject ?? ''}`}
            >
              <Typography.Compact emphasis="medium">{message.title}</Typography.Compact>
              {message.subject ? (
                <Typography.Caption format="code" selectable>
                  {message.subject}
                </Typography.Caption>
              ) : null}
              {message.description ? (
                <Typography.Caption>{message.description}</Typography.Caption>
              ) : null}
            </View>
          );
        })}
      </ContentStack>
    </SkillPage>
  );
}
