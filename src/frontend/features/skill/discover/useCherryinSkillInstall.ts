import { useToast } from '@cherrystudio/ui/components';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useBackendModule } from '@/frontend/data';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import type { CherryinSkillLibraryDetail } from '@/shared/contracts/skillMarketplace';
import {
  isSkillsError,
  type SkillInspection,
  type SkillsErrorCode,
} from '@/shared/contracts/skills';
import { cherryinSkillUrl, parseCherryinSkillUrl } from '@/shared/utils/cherryinSkills';
import { yieldToRuntime } from '@/shared/utils/yieldToRuntime';

import {
  type CherryinFeedbackKey,
  planCherryinSkillAction,
  skillErrorTranslationKey,
  summarizeCherryinInstallOutcome,
} from './cherryinInstallPlan';

const errorCode = (error: unknown): SkillsErrorCode =>
  isSkillsError(error) ? error.code : 'source-unreachable';

export function useCherryinSkillInstall({
  id,
  queryKey,
  detail,
  autoActivate = false,
}: {
  id: string;
  queryKey: readonly ['skills', 'cherryin-detail', string];
  detail: CherryinSkillLibraryDetail | undefined;
  autoActivate?: boolean;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { toast } = useToast();
  const skills = useBackendModule('skills');
  const queryClient = useQueryClient();
  const [inspections, setInspections] = useState<SkillInspection[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [failures, setFailures] = useState<Record<string, SkillsErrorCode>>({});
  const [operationError, setOperationError] = useState<CherryinFeedbackKey | null>(null);
  const {
    isRunning: busy,
    run: runSkillAction,
    activate,
    deactivate,
  } = useAsyncAction({
    autoActivate,
  });

  const isCollection = Boolean(
    detail?.tags.includes('collection') ||
    detail?.installed.some((item) => item.entryPath !== 'SKILL.md') ||
    (inspections?.length ?? 0) > 1,
  );
  const installedByEntry = new Map(detail?.installed.map((item) => [item.entryPath, item.skillId]));
  const isInstalled = (item: SkillInspection) =>
    installedByEntry.get(parseCherryinSkillUrl(item.candidate.source.url ?? '')?.entryPath ?? '');

  async function prepare(signal: AbortSignal): Promise<SkillInspection[]> {
    const candidates = await skills.resolve(cherryinSkillUrl(id), signal);
    const checked: SkillInspection[] = [];
    for (const candidate of candidates) {
      checked.push(await skills.inspect(candidate.candidateId, signal));
      await yieldToRuntime();
    }
    signal.throwIfAborted();
    setInspections(checked.length > 0 ? checked : null);
    return checked;
  }

  async function install(items: SkillInspection[], signal: AbortSignal) {
    const failed: Record<string, SkillsErrorCode> = {};
    const installed = new Map<string, string>();
    for (const item of items) {
      if (signal.aborted) break;
      try {
        const skill = await skills.install({ candidateId: item.candidate.candidateId }, signal);
        installed.set(item.candidate.candidateId, skill.id);
        setSelected((current) => {
          if (!current.has(item.candidate.candidateId)) return current;
          const next = new Set(current);
          next.delete(item.candidate.candidateId);
          return next;
        });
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
        failed[item.candidate.candidateId] = errorCode(error);
      }
    }
    void queryClient.invalidateQueries({ queryKey, exact: true });
    if (signal.aborted) return;
    setFailures(failed);

    const outcome = summarizeCherryinInstallOutcome({
      itemsCount: items.length,
      installedSkillIds: [...installed.values()],
      failures: failed,
      isCollection,
    });
    switch (outcome.kind) {
      case 'expired':
        setOperationError(outcome.errorKey);
        setInspections(null);
        setSelected(new Set());
        toast.show({ label: t(outcome.toast.labelKey), variant: outcome.toast.variant });
        return;
      case 'opened_single':
        setSelected(new Set());
        toast.show({ label: t(outcome.toast.labelKey), variant: outcome.toast.variant });
        router.replace({
          pathname: '/skills/[skillId]',
          params: { skillId: outcome.skillId },
        });
        return;
      case 'single_failed':
        setSelected(new Set(outcome.failedIds));
        setOperationError(outcome.errorKey);
        toast.show({ label: t(outcome.toast.labelKey), variant: outcome.toast.variant });
        return;
      case 'batch_result':
        setSelected(new Set(outcome.failedIds));
        toast.show({
          label: t(outcome.toast.labelKey, outcome.toast.params),
          variant: outcome.toast.variant,
        });
        return;
    }
  }

  async function act() {
    const outcome = await runSkillAction(async ({ signal }) => {
      setOperationError(null);
      const hadInspections = inspections !== null;
      const checked = inspections ?? (await prepare(signal));
      signal.throwIfAborted();
      const plan = planCherryinSkillAction({
        checked,
        hadInspections,
        isCollection,
        isInstalled,
        selected,
      });
      switch (plan.kind) {
        case 'open':
          router.push({ pathname: '/skills/[skillId]', params: { skillId: plan.skillId } });
          return;
        case 'install':
          await install(plan.items, signal);
          return;
        case 'feedback':
          setOperationError(plan.messageKey);
          toast.show({ label: t(plan.messageKey), variant: plan.variant });
          return;
        case 'reveal_collection':
          return;
      }
    });
    if (outcome.status === 'failed') {
      const code = errorCode(outcome.error);
      const errorKey = skillErrorTranslationKey(code);
      setOperationError(errorKey);
      toast.show({ label: t(errorKey), variant: 'danger' });
      if (code === 'candidate-expired') {
        setInspections(null);
        setSelected(new Set());
      }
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

  const selectedCount =
    inspections?.filter(
      (item) => selected.has(item.candidate.candidateId) && item.package && !isInstalled(item),
    ).length ?? 0;

  return {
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
  };
}
