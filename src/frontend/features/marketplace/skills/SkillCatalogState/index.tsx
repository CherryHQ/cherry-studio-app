import { ContentState, EmptyIllustration } from '@cherrystudio/ui/components';

import { useI18n } from '@/frontend/i18n';
import { formatSkillError, type SkillFeedbackMessage } from '@/frontend/utils/skillFeedback';
import { isSkillsError } from '@/shared/contracts/skills';

/** Loading, failure, or empty state for one Skill catalog view. */
export function SkillCatalogState({
  error,
  hasQuery = false,
  isLoading,
  onRetry,
}: {
  error: unknown;
  hasQuery?: boolean;
  isLoading: boolean;
  onRetry: () => void;
}) {
  const { t, format } = useI18n();
  if (isLoading) return <ContentState.Loading title={t('skills.loading')} />;
  if (error) {
    const message: SkillFeedbackMessage = isSkillsError(error)
      ? formatSkillError(error, t, format)
      : { title: t('skills.error.search-unavailable') };
    return (
      <ContentState.Error
        description={message.description}
        primaryAction={{ children: t('common.retry'), onPress: onRetry }}
        title={message.title}
      />
    );
  }
  return (
    <ContentState.Empty
      icon={<EmptyIllustration scene={hasQuery ? 'search' : 'collection'} size="panel" />}
      title={t('skills.discover.empty')}
    />
  );
}
