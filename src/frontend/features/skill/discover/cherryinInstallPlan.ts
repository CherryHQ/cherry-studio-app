import type { SkillInspection } from '@/shared/contracts/skills';

export type CherryinInstallPlan =
  | { kind: 'feedback'; messageKey: string; variant: 'danger' }
  | { kind: 'install'; items: SkillInspection[] }
  | { kind: 'open'; skillId: string }
  | { kind: 'reveal_collection' };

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
