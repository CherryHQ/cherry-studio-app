import {
  OptionPickerBottomSheet,
  Section,
  useAlert,
  type OptionPickerValue,
} from '@cherrystudio/ui/components';
import { useRef, useState } from 'react';

import { useOpenProviderSetup } from '@/frontend/appShell/navigation';
import { destinations } from '@/frontend/appShell/navigation/destinations';
import { ModelPickerDrawer, type ModelPickerModelItem } from '@/frontend/components/ModelPicker';
import { useI18n } from '@/frontend/i18n';
import type { UniqueModelId } from '@/shared/data/types/model';
import { VideoModeSchema } from '@/shared/data/types/video';
import type { VideoRecipe } from '@/shared/data/types/videoBoard';
import {
  getVideoCapabilities,
  videoOptionsForMode,
  type VideoCapabilities,
} from '@/shared/utils/videoCapabilities';

import {
  changeMode,
  compatibleOptions,
  describeOptions,
  recipeOptions,
  seconds,
  type RecipeOptions,
} from '../../utils/recipe';

function Choice<T extends OptionPickerValue>({
  title,
  values,
  value,
  label,
  onSelect,
  optional,
}: {
  title: string;
  values: readonly T[];
  value: T | undefined;
  label?: (v: T) => string;
  onSelect: (value: T | undefined) => void;
  optional?: boolean;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const display = (v: T | '') =>
    v === '' ? t('painting.settings.option.default') : label ? label(v as T) : String(v);
  if (!values.length && value === undefined) return null;
  const options = [...(optional ? ['' as const] : []), ...values].map((v) => ({
    value: v,
    label: display(v),
  }));
  return (
    <>
      <Section.Item
        label={title}
        trailing={<Section.Value>{display(value ?? '')}</Section.Value>}
        onPress={() => setOpen(true)}
        showChevron
      />
      {open ? (
        <OptionPickerBottomSheet<T | ''>
          open
          title={title}
          size="compact"
          options={options}
          selectedValue={value ?? ''}
          onClose={() => setOpen(false)}
          onValueChange={(next) => onSelect(next === '' ? undefined : (next as T))}
        />
      ) : null}
    </>
  );
}

export function RecipeSettings({
  recipe,
  item,
  caps,
  onChange,
}: {
  recipe: VideoRecipe;
  item?: ModelPickerModelItem;
  caps: VideoCapabilities | null;
  onChange: (next: VideoRecipe) => void;
}) {
  const { t, format } = useI18n();
  const { alert } = useAlert();
  const [open, setOpen] = useState(false);
  const setup = useOpenProviderSetup(destinations.videoStudio().pathname);
  const previous = useRef(new Map<UniqueModelId, RecipeOptions>());
  const options = caps ? videoOptionsForMode(caps, recipe.mode) : undefined;
  function select(next: ModelPickerModelItem) {
    setOpen(false);
    const nextCaps = getVideoCapabilities(next.provider, next.model);
    if (!nextCaps || next.modelId === recipe.uniqueModelId) return;
    const restored = previous.current.get(next.modelId) ?? recipeOptions(recipe);
    const compatible = compatibleOptions(restored, recipe.mode, nextCaps);
    const apply = () => {
      if (recipe.uniqueModelId) previous.current.set(recipe.uniqueModelId, recipeOptions(recipe));
      onChange({ ...recipe, ...compatible, uniqueModelId: next.modelId });
    };
    if (
      !recipe.uniqueModelId &&
      describeOptions(t, format, compatible) === describeOptions(t, format, recipe)
    )
      return apply();
    alert.confirm({
      title: t('videoStudio.changeModel'),
      confirmLabel: t('common.ok'),
      description: [
        [
          item?.provider.name,
          item?.model.name ?? recipe.uniqueModelId,
          describeOptions(t, format, recipe),
        ]
          .filter(Boolean)
          .join(' · '),
        '→ ' +
          [next.provider.name, next.model.name, describeOptions(t, format, compatible)].join(' · '),
        nextCaps.modes.map((mode) => t(`videoStudio.mode.${mode}`)).join(' / '),
        t('videoStudio.changeHint'),
      ].join('\n'),
      onConfirm: apply,
    });
  }

  return (
    <>
      <Section>
        <Section.Item
          label={item?.model.name ?? recipe.uniqueModelId ?? t('modelPicker.title')}
          description={item?.provider.name ?? t('videoStudio.issue.model')}
          onPress={() => setOpen(true)}
          testID="video-model"
          showChevron
        />
        <Choice
          title={t('painting.focus.info.mode')}
          values={caps?.modes ?? VideoModeSchema.options}
          value={recipe.mode}
          label={(mode) => t(`videoStudio.mode.${mode}`)}
          onSelect={(mode) => {
            if (mode) onChange(changeMode(recipe, mode));
          }}
        />
        <Choice
          optional
          title={t('painting.settings.param.aspectRatio')}
          values={options?.ratios ?? []}
          value={recipe.ratio}
          onSelect={(ratio) => onChange({ ...recipe, ratio })}
        />
        <Choice
          optional
          title={t('videoStudio.duration')}
          values={options?.durations ?? []}
          value={recipe.duration}
          label={(v) => seconds(format, v)}
          onSelect={(duration) => onChange({ ...recipe, duration })}
        />
        <Choice
          optional
          title={t('painting.settings.param.resolution')}
          values={options?.resolutions ?? []}
          value={recipe.resolution}
          onSelect={(resolution) => onChange({ ...recipe, resolution })}
        />
        <Choice
          optional
          title={t('videoStudio.sound')}
          values={options?.generateAudio ? (['on', 'off'] as const) : []}
          value={
            recipe.generateAudio === undefined ? undefined : recipe.generateAudio ? 'on' : 'off'
          }
          label={(v) => t(v === 'on' ? 'chat.interactive.on' : 'chat.interactive.off')}
          onSelect={(v) =>
            onChange({ ...recipe, generateAudio: v === undefined ? undefined : v === 'on' })
          }
        />
      </Section>
      <ModelPickerDrawer
        open={open}
        purpose="video"
        selectedModelId={recipe.uniqueModelId ?? null}
        title={t('settings.provider.models.classification.videoGeneration')}
        emptyText={t('videoStudio.issue.model')}
        onClose={() => setOpen(false)}
        onSelect={select}
        onAddProvider={() => {
          setOpen(false);
          setup();
        }}
      />
    </>
  );
}
