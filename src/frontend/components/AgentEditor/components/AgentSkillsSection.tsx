import TrashIcon from '@cherrystudio/app-icons/icons/trash-2';
import {
  BottomSheet,
  Button,
  ContentState,
  Section,
  Typography,
} from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, ScrollView } from 'react-native';

import { EmptyIllustration } from '@/frontend/components/EmptyIllustration';
import { withPolicy } from '@/frontend/components/Policy';
import type { AgentSkillUpdate } from '@/shared/data/api/schemas/skills';
import type { SkillListItem } from '@/shared/data/types/skill';

type AgentSkillsSectionProps = {
  /** Keeps "Add in chat" from the Skill library on this Agent. */
  agentId?: string;
  skills: readonly SkillListItem[];
  /** Draft binding state keyed by Skill id; absent means unbound. */
  bindings: ReadonlyMap<string, boolean>;
  onChange: (updates: AgentSkillUpdate[]) => void;
  /** Lists only the bound Skills, without descriptions or the library link. */
  readOnly?: boolean;
};

/**
 * Only enabled bindings appear in the editor. Adding an installed Skill is a
 * separate choice; installation and updates remain in the Skill library.
 */
function SkillsSection({
  agentId,
  bindings,
  onChange,
  readOnly = false,
  skills,
}: AgentSkillsSectionProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [isAdding, setIsAdding] = useState(false);
  const enabledSkills = skills.filter((skill) => bindings.get(skill.id) === true);
  const availableSkills = skills.filter(
    (skill) => bindings.get(skill.id) !== true && skill.isEnabled && !skill.isPackageMissing,
  );
  const hasSkillOptions = availableSkills.length > 0;

  if (readOnly && enabledSkills.length === 0) return null;

  return (
    <>
      <Section
        footer={enabledSkills.length > 0 ? t('agent.skills.usageHint') : undefined}
        title={enabledSkills.length > 0 ? t('agent.skills.section') : undefined}
      >
        {enabledSkills.map((skill) => (
          <Section.Item
            description={
              readOnly ? undefined : (
                <ContentStack gap="detail">
                  <Typography.Description numberOfLines={2}>
                    {skill.description}
                  </Typography.Description>
                  {skill.isPackageMissing ? (
                    <Typography.Caption tone="warning">
                      {t('skills.packageMissing')}
                    </Typography.Caption>
                  ) : null}
                </ContentStack>
              )
            }
            key={skill.id}
            label={skill.name}
            locked={readOnly}
            trailing={
              readOnly ? undefined : (
                <Button
                  accessibilityLabel={t('agent.skills.removeAccessibilityLabel', {
                    name: skill.name,
                  })}
                  icon={<TrashIcon />}
                  onPress={() => onChange([{ isEnabled: null, skillId: skill.id }])}
                  size="xs"
                  variant="ghost"
                />
              )
            }
          />
        ))}
        {readOnly ? null : (
          <Section.Item
            label={t('agent.skills.add')}
            onPress={() => {
              Keyboard.dismiss();
              setIsAdding(true);
            }}
          />
        )}
      </Section>
      <BottomSheet
        footer={
          <Button
            onPress={() => {
              setIsAdding(false);
              router.push({ pathname: '/skills/library', params: { agentId } });
            }}
          >
            {t('agent.skills.manage')}
          </Button>
        }
        onClose={() => setIsAdding(false)}
        open={!readOnly && isAdding}
        size="medium"
        title={t('agent.skills.add')}
      >
        <ScrollView
          contentContainerClassName={hasSkillOptions ? 'pt-2' : 'grow justify-center px-6 py-8'}
          showsVerticalScrollIndicator={false}
        >
          {hasSkillOptions ? (
            <Section variant="plain">
              {availableSkills.map((skill) => (
                <Section.Item
                  description={
                    <Typography.Description ellipsizeMode="tail" numberOfLines={2}>
                      {skill.description}
                    </Typography.Description>
                  }
                  key={skill.id}
                  label={skill.name}
                  onPress={() => {
                    onChange([{ isEnabled: true, skillId: skill.id }]);
                    setIsAdding(false);
                  }}
                  showChevron={false}
                />
              ))}
            </Section>
          ) : (
            <ContentState.Empty
              icon={<EmptyIllustration scene="collection" size="panel" />}
              title={t('agent.skills.empty')}
            />
          )}
        </ScrollView>
      </BottomSheet>
    </>
  );
}

/** Only the read-only listing appears once the organization owns the bindings. */
export const AgentSkillsSection = withPolicy(SkillsSection, (policy, { readOnly }) =>
  readOnly || policy.canBind ? {} : null,
);
