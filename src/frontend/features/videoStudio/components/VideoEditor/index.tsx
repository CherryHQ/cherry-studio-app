import { Button, FormPage, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useState, type ReactNode } from 'react';

import { useSelectedModelItem } from '@/frontend/components/ModelPicker';
import { useI18n } from '@/frontend/i18n';
import type {
  BoardInput,
  BoardNode,
  BoardVideo,
  VideoRecipe,
} from '@/shared/data/types/videoBoard';
import { getVideoCapabilities, validateVideoRequest } from '@/shared/utils/videoCapabilities';

import { recipeRequest, textForDraft } from '../../utils/board';
import { PromptRefinement } from '../PromptRefinement';
import { RecipeInputs } from '../RecipeInputs';
import { RecipeSettings } from '../RecipeSettings';
import { ShotList } from '../ShotList';

export function VideoEditor({
  node,
  nodes,
  onEdit,
  onChoose,
  onReview,
  children,
}: {
  node: BoardVideo;
  nodes: BoardNode[];
  onEdit(recipe: VideoRecipe, group: symbol): void;
  onChoose(role: BoardInput['role']): void;
  onReview(): void;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [group] = useState(() => Symbol());
  const { recipe } = node;
  const { item, isLoading } = useSelectedModelItem({
    purpose: 'video',
    modelId: recipe.uniqueModelId,
  });
  const caps = item ? getVideoCapabilities(item.provider, item.model) : null;
  const request = recipeRequest(recipe, nodes);
  const issue = request ? validateVideoRequest(request, caps) : 'model';
  const onChange = (value: VideoRecipe) => onEdit(value, group);
  const text = textForDraft(recipe, nodes);
  return (
    <FormPage>
      <RecipeSettings recipe={recipe} item={item} caps={caps} onChange={onChange} />
      <ContentStack gap="compact">
        <Typography.Body emphasis="medium">{t('painting.focus.info.prompt')}</Typography.Body>
        {recipe.textId ? (
          <Section>
            <Section.Item
              label={text}
              description={t('videoStudio.disconnect')}
              onPress={() => onChange({ ...recipe, textId: undefined, prompt: text })}
            />
          </Section>
        ) : (
          <FormPage.TextArea
            accessibilityLabel={t('painting.focus.info.prompt')}
            placeholder={t('videoStudio.prompt')}
            value={text}
            onChangeText={(prompt) => onChange({ ...recipe, prompt })}
            testID="video-prompt"
          />
        )}
      </ContentStack>
      {!recipe.textId && text.trim() ? (
        <PromptRefinement text={text} onApply={(prompt) => onChange({ ...recipe, prompt })} />
      ) : null}
      <RecipeInputs recipe={recipe} caps={caps} onChange={onChange} onChoose={onChoose} />
      <ShotList recipe={recipe} onChange={onChange} />
      {issue && !isLoading ? (
        <FormPage.Error>{t(`videoStudio.issue.${issue}`)}</FormPage.Error>
      ) : null}
      {issue === 'options' ? (
        <Button
          variant="secondary"
          onPress={() =>
            onChange({
              ...recipe,
              ratio: undefined,
              resolution: undefined,
              duration:
                recipe.mode === 'multishot'
                  ? recipe.shots.reduce((n, s) => n + s.seconds, 0)
                  : undefined,
              generateAudio: undefined,
            })
          }
        >
          <Button.Label>{t('painting.settings.reset')}</Button.Label>
        </Button>
      ) : null}
      <Button disabled={!!issue || isLoading} testID="video-review-open" onPress={onReview}>
        <Button.Label>{t('videoStudio.review')}</Button.Label>
      </Button>
      {children}
    </FormPage>
  );
}
