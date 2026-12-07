import { useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import {
  formatSkillErrorToast,
  type SkillErrorSummary,
  toSkillErrorSummary,
} from '@/frontend/utils/skillFeedback';
import type { CherryinSkillLibraryDetail } from '@/shared/contracts/skillMarketplace';
import type { SkillCandidate } from '@/shared/data/types/skill';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';

export function useCherryinSkillInstall({
  id,
  queryKey,
  detail,
}: {
  id: string;
  queryKey: readonly ['skills', 'cherryin-detail', string];
  detail: CherryinSkillLibraryDetail | undefined;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? i18n.language;
  const router = useRouter();
  const { toast } = useToast();
  const skills = useBackendModule('skills');
  const queryClient = useQueryClient();
  const [members, setMembers] = useState<SkillCandidate[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, SkillErrorSummary>>({});
  const [operationError, setOperationError] = useState<SkillErrorSummary | null>(null);
  const {
    isRunning: busy,
    run: runSkillAction,
    activate,
    deactivate,
  } = useAsyncAction({ autoActivate: false });

  const installedByEntry = new Map(detail?.installed.map((item) => [item.entryPath, item.skillId]));
  function installedIdFor(candidate: SkillCandidate) {
    const entryPath = parseCherryinSkillUrl(candidate.source.url ?? '')?.entryPath;
    return entryPath ? installedByEntry.get(entryPath) : undefined;
  }

  const isCollection = Boolean(
    detail?.tags.includes('collection') ||
    detail?.installed.some((item) => item.entryPath !== 'SKILL.md') ||
    (members?.length ?? 0) > 1,
  );
  const selectedItems =
    members?.filter(
      (item) =>
        selected.has(item.candidateId) &&
        !installedIdFor(item) &&
        failures[item.candidateId]?.code !== 'package-invalid',
    ) ?? [];
  const canRecheck =
    selectedItems.length === 0 &&
    members?.some(
      (item) => failures[item.candidateId]?.code === 'package-invalid' && !installedIdFor(item),
    ) === true;

  function reportError(error: SkillErrorSummary) {
    setOperationError(error);
    toast.show({ label: formatSkillErrorToast(error, t, language), variant: 'danger' });
  }

  function resetMembers() {
    setMembers(null);
    setSelected(new Set());
    setFailures({});
  }

  async function install(items: SkillCandidate[], signal: AbortSignal) {
    const failed: Record<string, SkillErrorSummary> = {};
    const installed: string[] = [];
    for (const candidate of items) {
      if (signal.aborted) break;
      try {
        const skill = await skills.install({ candidateId: candidate.candidateId }, signal);
        installed.push(skill.id);
        const entryPath = parseCherryinSkillUrl(skill.sourceUrl ?? '')?.entryPath;
        if (entryPath) {
          // A commit can win the abort race. Discard any detail read started before it.
          await queryClient.cancelQueries({ queryKey, exact: true });
          queryClient.setQueryData<CherryinSkillLibraryDetail>(queryKey, (current) =>
            current
              ? {
                  ...current,
                  installed: [
                    ...current.installed.filter((entry) => entry.entryPath !== entryPath),
                    { skillId: skill.id, name: skill.name, entryPath },
                  ],
                }
              : current,
          );
        }
      } catch (error) {
        if (signal.aborted) break;
        failed[candidate.candidateId] = toSkillErrorSummary(error);
      }
    }
    void queryClient.invalidateQueries({ queryKey, exact: true });
    if (signal.aborted) return;

    const expired = Object.values(failed).find((error) => error.code === 'candidate-expired');
    if (expired) {
      resetMembers();
      reportError(expired);
      return;
    }

    const failedIds = Object.keys(failed);
    const failure = Object.values(failed)[0];
    setFailures((current) => {
      const next = { ...current };
      for (const item of items) delete next[item.candidateId];
      return { ...next, ...failed };
    });
    setSelected(new Set(failedIds.filter((id) => failed[id]?.code !== 'package-invalid')));

    if (items.length === 1 && failure) {
      reportError(failure);
    } else if (!isCollection) {
      toast.show({ label: t('skills.toast.installed'), variant: 'success' });
      router.replace({ pathname: '/skills/[skillId]', params: { skillId: installed[0]! } });
    } else {
      toast.show({
        label: t('skills.marketplace.installResult', {
          installed: installed.length,
          failed: failedIds.length,
        }),
        variant: failedIds.length > 0 ? 'danger' : 'success',
      });
    }
  }

  async function act() {
    const outcome = await runSkillAction(async ({ signal }) => {
      setOperationError(null);
      if (members && !canRecheck) {
        if (isCollection) {
          if (selectedItems.length) await install(selectedItems, signal);
        } else {
          await openOrInstall(members[0]!, signal);
        }
        return;
      }

      const resolved = await skills.resolve(cherryinSkillUrl(id), signal);
      signal.throwIfAborted();
      if (resolved.length === 0) {
        resetMembers();
        reportError({ code: 'package-invalid' });
        return;
      }

      setMembers(resolved);
      setSelected(new Set());
      setFailures({});
      if (!isCollection && resolved.length === 1) await openOrInstall(resolved[0]!, signal);
    });
    if (outcome.status === 'failed') {
      const error = toSkillErrorSummary(outcome.error);
      if (error.code === 'candidate-expired') resetMembers();
      reportError(error);
    }
  }

  async function openOrInstall(candidate: SkillCandidate, signal: AbortSignal) {
    const skillId = installedIdFor(candidate) ?? candidate.installedSkillId;
    if (skillId) {
      router.push({ pathname: '/skills/[skillId]', params: { skillId } });
    } else {
      await install([candidate], signal);
    }
  }

  function toggleSelected(candidateId: string) {
    setOperationError(null);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(candidateId)) next.delete(candidateId);
      else next.add(candidateId);
      return next;
    });
  }

  return {
    members,
    selected,
    selectedCount: selectedItems.length,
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
  };
}
