import MinusIcon from '@cherrystudio/app-icons/icons/minus';
import { Button, Section, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';

import { useResolvedFile } from '@/frontend/components/FileEntryPreview';
import { useI18n } from '@/frontend/i18n';
import { inputKind, type BoardInput, type VideoRecipe } from '@/shared/data/types/videoBoard';
import type { VideoCapabilities } from '@/shared/utils/videoCapabilities';

import { assetKind } from '../../utils/assets';
import { type InputSlot, moveReference, swapFrames } from '../../utils/board';
import { inputSlots } from '../../utils/recipe';
import { OrderButtons } from '../OrderButtons';

function Slot({
  input,
  order,
  onRemove,
  compatible,
  onChoose,
}: {
  input: BoardInput;
  order?: { index: number; count: number; onMove(to: number): void };
  compatible: boolean;
  onRemove(): void;
  onChoose(): void;
}) {
  const { t, format } = useI18n();
  const { data, isLoading } = useResolvedFile(input.fileId);
  const valid = !!data && assetKind(data.entry.mediaType) === inputKind(input.role);
  const role = t(`videoStudio.role.${input.role}`);
  const title = order ? [role, format.number(order.index + 1)].join(' ') : role;
  return (
    <Inline gap="tight">
      <ContentStack size="remaining">
        <Section.Item
          label={title}
          onPress={onChoose}
          disabled={!compatible}
          trailing={
            compatible ? <Section.Value>{t('videoStudio.replace')}</Section.Value> : undefined
          }
          leading={
            valid && inputKind(input.role) === 'image' ? (
              <Section.LeadingImage source={{ uri: data.uri }} />
            ) : undefined
          }
          description={
            <Typography.Compact
              numberOfLines={2}
              tone={compatible && (isLoading || valid) ? 'muted' : 'error'}
            >
              {isLoading
                ? t('fileViewer.loading')
                : valid
                  ? data.entry.filename
                  : t('filePreview.unavailable')}
            </Typography.Compact>
          }
        />
        {order && order.count > 1 ? (
          <Inline gap="tight">
            <OrderButtons title={title} {...order} />
          </Inline>
        ) : null}
      </ContentStack>
      <Button
        accessibilityLabel={[t('common.remove'), title].join(' ')}
        onPress={onRemove}
        icon={<MinusIcon />}
        variant="ghost"
      />
    </Inline>
  );
}

export function RecipeInputs({
  recipe,
  caps,
  onChange,
  onChoose,
}: {
  recipe: VideoRecipe;
  caps: VideoCapabilities | null;
  onChange(recipe: VideoRecipe): void;
  onChoose(slot: InputSlot): void;
}) {
  const { t } = useI18n();
  const slots = inputSlots(recipe, caps);
  if (!slots.length && !recipe.inputs.length) return null;
  const has = (role: BoardInput['role']) => recipe.inputs.some((input) => input.role === role);
  const images = recipe.inputs.filter((input) => input.role === 'referenceImage');
  function orderFor(input: BoardInput) {
    if (input.role !== 'referenceImage') return;
    const index = images.indexOf(input);
    return {
      index,
      count: images.length,
      onMove: (to: number) => onChange(moveReference(recipe, index, to)),
    };
  }
  return (
    <Section title={t('videoStudio.input')}>
      {recipe.inputs.map((input, index) => (
        <Slot
          key={`${input.role}-${input.fileId}`}
          input={input}
          compatible={slots.includes(input.role)}
          order={orderFor(input)}
          onChoose={() => onChoose({ role: input.role, replaceFileId: input.fileId })}
          onRemove={() =>
            onChange({ ...recipe, inputs: recipe.inputs.filter((_, i) => i !== index) })
          }
        />
      ))}
      {slots
        .filter((role) =>
          role === 'referenceImage'
            ? images.length < (caps?.maxReferenceImages ?? Infinity)
            : !has(role),
        )
        .map((role) => (
          <Section.Item
            key={role}
            label={t(`videoStudio.role.${role}`)}
            trailing={<Section.Value>{t('common.add')}</Section.Value>}
            onPress={() => onChoose({ role })}
            testID={`video-slot-${role}`}
          />
        ))}
      {has('firstFrame') && has('lastFrame') ? (
        <Section.Item label={t('videoStudio.swap')} onPress={() => onChange(swapFrames(recipe))} />
      ) : null}
    </Section>
  );
}
