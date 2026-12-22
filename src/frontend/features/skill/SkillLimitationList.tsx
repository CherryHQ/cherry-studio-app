import { Typography } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import type { SkillLimitations } from '@/shared/data/types/skill';

/** States what the app does not provide for a package; it never judges whether the Skill is usable. */
export function SkillLimitationList({ limitations }: { limitations: SkillLimitations }) {
  const { t } = useTranslation();
  const { scripts, unavailableTools } = limitations;
  return (
    <>
      {scripts.length > 0 ? (
        <Typography.Description>
          {t('skills.limitation.scripts', { count: scripts.length })}
        </Typography.Description>
      ) : null}
      {unavailableTools.length > 0 ? (
        <Typography.Description selectable>
          {t('skills.limitation.tools', { tools: unavailableTools.join(', ') })}
        </Typography.Description>
      ) : null}
    </>
  );
}
