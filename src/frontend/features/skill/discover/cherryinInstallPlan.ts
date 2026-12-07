import type { SkillInspection, SkillsErrorCode } from '@/shared/contracts/skills';

const SKILL_ERROR_KEYS = {
  'admission-unsupported': 'skills.error.admission-unsupported',
  'already-installed': 'skills.error.already-installed',
  'candidate-expired': 'skills.error.candidate-expired',
  'content-changed': 'skills.error.package-invalid',
  'not-found': 'skills.error.not-found',
  'package-invalid': 'skills.error.package-invalid',
  'package-too-large': 'skills.error.package-too-large',
  'search-unavailable': 'skills.error.search-unavailable',
  'source-invalid': 'skills.error.source-invalid',
  'source-unreachable': 'skills.error.source-unreachable',
  'storage-unavailable': 'skills.error.source-unreachable',
} as const satisfies Record<SkillsErrorCode, string>;

export type SkillErrorTranslationKey = (typeof SKILL_ERROR_KEYS)[SkillsErrorCode];

export type CherryinPlanFeedbackKey =
  | 'skills.marketplace.noInstallablePackage'
  | 'skills.candidate.invalidPackage'
  | 'skills.marketplace.selectSkillToInstall';

export type CherryinFeedbackKey = SkillErrorTranslationKey | CherryinPlanFeedbackKey;

export function skillErrorTranslationKey(code: SkillsErrorCode): SkillErrorTranslationKey {
  return SKILL_ERROR_KEYS[code];
}

export type CherryinInstallPlan =
  | { kind: 'feedback'; messageKey: CherryinPlanFeedbackKey; variant: 'danger' }
  | { kind: 'install'; items: SkillInspection[] }
  | { kind: 'open'; skillId: string }
  | { kind: 'reveal_collection' };

export type CherryinInstallOutcome =
  | {
      kind: 'expired';
      errorKey: 'skills.error.candidate-expired';
      toast: { labelKey: 'skills.error.candidate-expired'; variant: 'danger' };
    }
  | {
      kind: 'opened_single';
      skillId: string;
      toast: { labelKey: 'skills.toast.installed'; variant: 'success' };
    }
  | {
      kind: 'single_failed';
      errorKey: SkillErrorTranslationKey;
      failedIds: string[];
      toast: { labelKey: SkillErrorTranslationKey; variant: 'danger' };
    }
  | {
      kind: 'batch_result';
      failedIds: string[];
      toast: {
        labelKey: 'skills.marketplace.installResult';
        params: { installed: number; failed: number };
        variant: 'danger' | 'success';
      };
    };

/**
 * Decides the observable outcome when the user triggers the primary action on a
 * CherryIN Skill page so tapping Install never silently dead-ends.
 */
export function planCherryinSkillAction({
  checked,
  hadInspections,
  isCollection,
  isInstalled,
  selected,
}: {
  checked: readonly SkillInspection[];
  hadInspections: boolean;
  isCollection: boolean;
  isInstalled: (item: SkillInspection) => string | undefined;
  selected: ReadonlySet<string>;
}): CherryinInstallPlan {
  if (checked.length === 0) {
    return {
      kind: 'feedback',
      messageKey: 'skills.marketplace.noInstallablePackage',
      variant: 'danger',
    };
  }

  if (checked.length === 1 && !isCollection) {
    const item = checked[0]!;
    const installedId = isInstalled(item);
    if (installedId) {
      return { kind: 'open', skillId: installedId };
    }
    if (item.package) {
      return { kind: 'install', items: [item] };
    }
    return {
      kind: 'feedback',
      messageKey: 'skills.candidate.invalidPackage',
      variant: 'danger',
    };
  }

  if (!hadInspections) {
    const hasUsableEntry = checked.some(
      (item) => Boolean(item.package) || Boolean(isInstalled(item)),
    );
    if (!hasUsableEntry) {
      return {
        kind: 'feedback',
        messageKey: 'skills.candidate.invalidPackage',
        variant: 'danger',
      };
    }
    return { kind: 'reveal_collection' };
  }

  const installable = checked.filter(
    (item) => selected.has(item.candidate.candidateId) && item.package && !isInstalled(item),
  );
  if (installable.length === 0) {
    return {
      kind: 'feedback',
      messageKey: 'skills.marketplace.selectSkillToInstall',
      variant: 'danger',
    };
  }

  return { kind: 'install', items: installable };
}

/**
 * Summarizes the result of a CherryIN Skill installation batch so candidate
 * expiry and single-item failures always surface concrete, actionable feedback.
 */
export function summarizeCherryinInstallOutcome({
  itemsCount,
  installedSkillIds,
  failures,
  isCollection,
}: {
  itemsCount: number;
  installedSkillIds: readonly string[];
  failures: Readonly<Record<string, SkillsErrorCode>>;
  isCollection: boolean;
}): CherryinInstallOutcome {
  const failedIds = Object.keys(failures);
  const failedCodes = Object.values(failures);

  if (failedCodes.includes('candidate-expired')) {
    return {
      kind: 'expired',
      errorKey: 'skills.error.candidate-expired',
      toast: { labelKey: 'skills.error.candidate-expired', variant: 'danger' },
    };
  }

  if (itemsCount === 1 && installedSkillIds.length === 1 && !isCollection) {
    return {
      kind: 'opened_single',
      skillId: installedSkillIds[0]!,
      toast: { labelKey: 'skills.toast.installed', variant: 'success' },
    };
  }

  if (itemsCount === 1 && installedSkillIds.length === 0 && failedIds.length === 1) {
    const errorKey = skillErrorTranslationKey(failures[failedIds[0]!]!);
    return {
      kind: 'single_failed',
      errorKey,
      failedIds,
      toast: { labelKey: errorKey, variant: 'danger' },
    };
  }

  return {
    kind: 'batch_result',
    failedIds,
    toast: {
      labelKey: 'skills.marketplace.installResult',
      params: { installed: installedSkillIds.length, failed: failedIds.length },
      variant: failedIds.length > 0 ? 'danger' : 'success',
    },
  };
}
