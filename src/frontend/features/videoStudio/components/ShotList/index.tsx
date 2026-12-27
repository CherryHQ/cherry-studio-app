import ArrowDownIcon from '@cherrystudio/app-icons/icons/arrow-down';
import ArrowUpIcon from '@cherrystudio/app-icons/icons/arrow-up';
import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import PlusIcon from '@cherrystudio/app-icons/icons/plus';
import { Button, Input, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { v7 as uuid } from 'uuid';

import { useI18n } from '@/frontend/i18n';
import type { VideoRecipe } from '@/shared/data/types/videoBoard';

import { seconds } from '../../utils/recipe';

export function ShotList({
  recipe,
  onChange,
}: {
  recipe: VideoRecipe;
  onChange: (value: VideoRecipe) => void;
}) {
  const { t, format } = useI18n();
  const shots = recipe.shots;
  function update(next: VideoRecipe['shots']) {
    onChange({
      ...recipe,
      shots: next,
      duration: next.length ? next.reduce((n, item) => n + item.seconds, 0) : undefined,
    });
  }
  function move(from: number, to: number) {
    const next = shots.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    update(next);
  }
  if (recipe.mode !== 'multishot')
    return shots.length ? (
      <Button variant="secondary" onPress={() => onChange({ ...recipe, shots: [] })}>
        <Button.Label>{t('videoStudio.removeShots')}</Button.Label>
      </Button>
    ) : null;
  return (
    <ContentStack gap="group">
      <Typography.Description>{t('videoStudio.shotHint')}</Typography.Description>
      {shots.map((shot, index) => {
        const title = `${t('videoStudio.shot')} ${index + 1}`;
        const patch = (fields: Partial<typeof shot>) =>
          update(shots.map((item, i) => (i === index ? { ...item, ...fields } : item)));
        return (
          <ContentStack gap="compact" key={shot.id}>
            <Inline justify="between" gap="tight" wrap>
              <Typography.Body emphasis="medium">{title}</Typography.Body>
              <Inline gap="tight">
                <Button
                  icon={<ArrowUpIcon />}
                  size="sm"
                  variant="ghost"
                  disabled={!index}
                  accessibilityLabel={t('common.moveUp', { name: title })}
                  onPress={() => move(index, index - 1)}
                />
                <Button
                  icon={<ArrowDownIcon />}
                  size="sm"
                  variant="ghost"
                  disabled={index === shots.length - 1}
                  accessibilityLabel={t('common.moveDown', { name: title })}
                  onPress={() => move(index, index + 1)}
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onPress={() => update(shots.filter((_, i) => i !== index))}
                >
                  <Button.Label>{t('common.remove')}</Button.Label>
                </Button>
              </Inline>
            </Inline>
            <Input
              multiline
              multilineMode="autoGrow"
              accessibilityLabel={title}
              value={shot.prompt}
              onChangeText={(prompt) => patch({ prompt })}
            />
            <Inline gap="compact">
              <Button
                icon={<MinusIcon />}
                size="sm"
                variant="secondary"
                disabled={shot.seconds <= 1}
                accessibilityLabel={t('videoStudio.shorten')}
                onPress={() => patch({ seconds: shot.seconds - 1 })}
              />
              <Typography.Compact>{seconds(format, shot.seconds)}</Typography.Compact>
              <Button
                icon={<PlusIcon />}
                size="sm"
                variant="secondary"
                accessibilityLabel={t('videoStudio.lengthen')}
                onPress={() => patch({ seconds: shot.seconds + 1 })}
              />
            </Inline>
          </ContentStack>
        );
      })}
      <Button
        variant="secondary"
        onPress={() => update([...shots, { id: uuid(), prompt: '', seconds: 1 }])}
      >
        <Button.Label>{t('videoStudio.addShot')}</Button.Label>
      </Button>
    </ContentStack>
  );
}
