import { useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { CherryinSkillLibraryDetail } from '@/shared/contracts/skillMarketplace';
import type { SkillInspection } from '@/shared/contracts/skills';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import { type SkillErrorCode, skillErrorCode } from '../skillErrorCode';

export function useCherryinSkillInstall({
  id,
  queryKey,
  detail,
}: {
  id: string;
  queryKey: readonly ['skills', 'cherryin-detail', string];
  detail: CherryinSkillLibraryDetail | undefined;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const skills = useBackendModule('skills');
  const queryClient = useQueryClient();
  const [inspections, setInspections] = useState<SkillInspection[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, SkillErrorCode>>({});
  const [operationError, setOperationError] = useState<SkillErrorCode | null>(null);
  const {
    isRunning: busy,
    run: runSkillAction,
    activate,
    deactivate,
  } = useAsyncAction({ autoActivate: false });

  const installedByEntry = new Map(detail?.installed.map((item) => [item.entryPath, item.skillId]));
  function installedIdFor(item: SkillInspection) {
    const entryPath = parseCherryinSkillUrl(item.candidate.source.url ?? '')?.entryPath;
    return entryPath ? installedByEntry.get(entryPath) : undefined;
  }

  const isCollection = Boolean(
    detail?.tags.includes('collection') ||
    detail?.installed.some((item) => item.entryPath !== 'SKILL.md') ||
    (inspections?.length ?? 0) > 1,
  );
  const installable = inspections?.filter((item) => item.package && !installedIdFor(item)) ?? [];
  const selectedItems = installable.filter((item) => selected.has(item.candidate.candidateId));
  const canRecheck =
    installable.length === 0 &&
    inspections?.some((item) => !item.package && !installedIdFor(item)) === true;

  function reportError(code: SkillErrorCode) {
    setOperationError(code);
    toast.show({ label: t(`skills.error.${code}`), variant: 'danger' });
  }

  function resetInspections() {
    setInspections(null);
    setSelected(new Set());
    setFailures({});
  }

  async function prepare(signal: AbortSignal) {
    const candidates = await skills.resolve(cherryinSkillUrl(id), signal);
    const checked: SkillInspection[] = [];
    for (const candidate of candidates) {
      checked.push(await skills.inspect(candidate.candidateId, signal));
      await yieldToRuntime();
    }
    signal.throwIfAborted();
    setInspections(checked);
    return checked;
  }

  async function install(items: SkillInspection[], signal: AbortSignal) {
    const failed: Record<string, SkillErrorCode> = {};
    const installed: string[] = [];
    for (const { candidate } of items) {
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
        failed[candidate.candidateId] = skillErrorCode(error);
      }
    }
    void queryClient.invalidateQueries({ queryKey, exact: true });
    if (signal.aborted) return;

    const failedIds = Object.keys(failed);
    if (Object.values(failed).includes('candidate-expired')) {
      resetInspections();
      reportError('candidate-expired');
      return;
    }
    const failure = failed[failedIds[0]!];
    if (!isCollection) {
      if (failure) {
        if (failure === 'package-invalid') setInspections(null);
        reportError(failure);
      } else {
        toast.show({ label: t('skills.toast.installed'), variant: 'success' });
        router.replace({ pathname: '/skills/[skillId]', params: { skillId: installed[0]! } });
      }
      return;
    }

    setFailures(failed);
    setSelected(new Set(failedIds));
    if (items.length === 1 && failure) {
      toast.show({ label: t(`skills.error.${failure}`), variant: 'danger' });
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
      const checked = !inspections || canRecheck ? await prepare(signal) : inspections;
      if (isCollection || checked.length > 1) {
        if (checked === inspections) {
          await install(selectedItems, signal);
        } else if (!checked.some((item) => item.package || installedIdFor(item))) {
          reportError('package-invalid');
        }
        return;
      }

      const item = checked[0]!;
      const skillId = installedIdFor(item) ?? item.candidate.installedSkillId;
      if (skillId) {
        router.push({ pathname: '/skills/[skillId]', params: { skillId } });
      } else if (item.package) {
        await install([item], signal);
      } else {
        reportError('package-invalid');
      }
    });
    if (outcome.status === 'failed') {
      const code = skillErrorCode(outcome.error);
      if (code === 'candidate-expired') resetInspections();
      reportError(code);
    }
  }

  function toggleSelected(candidateId: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(candidateId)) next.delete(candidateId);
      else next.add(candidateId);
      return next;
    });
  }

  return {
    inspections,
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
