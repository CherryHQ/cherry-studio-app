import ToolCaseIcon from '@cherrystudio/app-icons/icons/tool-case';
import { Button } from '@cherrystudio/ui/components';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View, type ViewInstance } from 'react-native';

import { useComposerMeta, useComposerState } from '@/frontend/components/Composer';
import { useSkillsApi } from '@/frontend/hooks/skill';
import type { SkillListItem } from '@/shared/data/types/skill';

import { createMentionLabel } from '../utils/mentionLabels';
import { createSkillMentionUrl, readSkillMentions } from '../utils/skillMentions';
import { ComposerPickerSheet, PickerOptionRow } from './ComposerPickerSheet';

/** Selects an installed Skill into the mounted composer without changing its Agent binding. */
export function ChatInputSkillSheet({
  agentId,
  onAdd,
  onClose,
  onClosed,
  onSelect,
  open,
  returnFocusRef,
}: {
  agentId?: string;
  onAdd(): void;
  onClose(): void;
  onClosed?: () => void;
  onSelect(): boolean;
  open: boolean;
  returnFocusRef?: RefObject<ViewInstance | null>;
}) {
  const { t } = useTranslation();
  const { inputRef } = useComposerMeta();
  const { draft } = useComposerState();
  const selected = readSkillMentions(draft).skills;
  // Follow installations while the picker is open.
  const { skills, error, isLoading, refetch, hasNext, loadNext, isLoadingMore } = useSkillsApi(
    { agentId, scope: 'composer' },
    { enabled: Boolean(agentId) },
  );

  function select(skill: SkillListItem, isSelected: boolean) {
    if (!open || (!isSelected && selected.length >= 8) || !onSelect()) return;
    if (!isSelected) {
      inputRef.current?.insertLink(createMentionLabel(skill.name), createSkillMentionUrl(skill.id));
      inputRef.current?.insertText(' ');
    }
  }

  return (
    <ComposerPickerSheet
      footer={
        <Button onPress={onAdd} testID="chat-skill-add">
          {t('skills.composer.add')}
        </Button>
      }
      onClosed={onClosed}
      onClose={onClose}
      open={open}
      returnFocusRef={returnFocusRef}
      testID="chat-skill-sheet"
      title={t('skills.title')}
    >
      {isLoading || error || skills.length === 0 ? (
        <View className="gap-2 px-3 py-2">
          <Text className="text-sm text-muted-foreground">
            {t(
              isLoading ? 'skills.loading' : error ? 'skills.loadFailed' : 'skills.composer.empty',
            )}
          </Text>
          {error ? (
            <Button onPress={() => void refetch()} size="sm" variant="ghost">
              {t('common.retry')}
            </Button>
          ) : null}
        </View>
      ) : (
        skills.map((skill, index) => {
          const isSelected = selected.some((item) => item.id === skill.id);
          return (
            <PickerOptionRow
              key={skill.id}
              index={index}
              accessibilityLabel={skill.name}
              accessibilityState={{
                disabled: !isSelected && selected.length >= 8,
                selected: isSelected,
              }}
              icon={<ToolCaseIcon className="size-5 text-foreground" />}
              numberOfLines={2}
              onPress={() => select(skill, isSelected)}
              testID={`chat-skill-${skill.id}`}
            />
          );
        })
      )}
      {hasNext ? (
        <Button disabled={isLoadingMore} onPress={() => void loadNext()} size="sm" variant="ghost">
          {t('skills.loadMore')}
        </Button>
      ) : null}
    </ComposerPickerSheet>
  );
}
