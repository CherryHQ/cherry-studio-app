import { useToast } from '@cherrystudio/ui/components';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { formatSkillErrorToast, toSkillErrorSummary } from '@/frontend/utils/skillFeedback';
import { isSkillsError, SkillsError, type SkillInspection } from '@/shared/contracts/skills';

export function useSkillCandidate(candidateId: string, url: string) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const router = useRouter();
  const { toast } = useToast();
  const skills = useBackendModule('skills');
  const [isInstalling, setIsInstalling] = useState(false);
  // Keep using the source URL if a refresh fails after the candidate has expired.
  const recheckId = useRef<string | null>(null);
  const inspection = useQuery({
    enabled: Boolean(candidateId || url),
    queryKey: ['skills', 'inspect', candidateId || url],
    queryFn: async ({ client, queryKey, signal }) => {
      const previous = client.getQueryData<SkillInspection>(queryKey)?.candidate;
      const id = previous?.candidateId ?? candidateId;
      const sourceUrl = previous?.source.url || url;
      if (id && recheckId.current !== id) {
        try {
          return await skills.inspect(id, signal);
        } catch (error) {
          signal.throwIfAborted();
          if (!sourceUrl || !isSkillsError(error) || error.code !== 'candidate-expired')
            throw error;
          recheckId.current = id;
        }
      }

      const candidates = await skills.resolve(sourceUrl, signal);
      signal.throwIfAborted();
      if (candidates.length !== 1) {
        throw new SkillsError(
          candidates.length === 0 ? 'not-found' : 'source-invalid',
          'The selected listing must resolve to exactly one Skill.',
        );
      }
      const checked = await skills.inspect(candidates[0]!.candidateId, signal);
      signal.throwIfAborted();
      recheckId.current = null;
      return checked;
    },
    retry: false,
    staleTime: 60_000,
  });

  async function recheck() {
    const candidate = inspection.data?.candidate;
    if (candidate && (candidate.source.url || url)) recheckId.current = candidate.candidateId;
    await inspection.refetch();
  }

  async function install() {
    const candidate = inspection.data?.candidate;
    if (!candidate) return;
    setIsInstalling(true);
    try {
      const skill = await skills.install({ candidateId: candidate.candidateId });
      toast.show({ label: t('skills.toast.installed'), variant: 'success' });
      router.replace({ pathname: '/skills/[skillId]', params: { skillId: skill.id } });
    } catch (error) {
      const summary = toSkillErrorSummary(error);
      toast.show({ label: formatSkillErrorToast(summary, t, language), variant: 'danger' });
      const { code } = summary;
      if (code === 'candidate-expired' || code === 'package-invalid') {
        await recheck();
      } else if (code === 'already-installed') {
        await inspection.refetch();
      }
    } finally {
      setIsInstalling(false);
    }
  }

  return { inspection, isInstalling, install, recheck };
}
