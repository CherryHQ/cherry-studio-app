import { Section } from '@cherrystudio/ui/components';

import { ModelPickerDrawer } from '@/frontend/components/ModelPicker';
import { useI18n } from '@/frontend/i18n';
import type { UniqueModelId } from '@/shared/data/types/model';

import type { useVideoPlanner } from '../../hooks/useVideoPlanner';

export function PlanningModel({
  planner: { item, open, provider, setOpen },
  onSelect,
}: {
  planner: ReturnType<typeof useVideoPlanner>;
  onSelect(model: UniqueModelId): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Section>
        <Section.Item
          label={provider}
          description={t('videoStudio.planningCost')}
          onPress={() => setOpen(true)}
          showChevron
        />
      </Section>
      {open ? (
        <ModelPickerDrawer
          open
          purpose="videoPlanning"
          selectedModelId={item?.modelId ?? null}
          onClose={() => setOpen(false)}
          onSelect={(selected) => {
            onSelect(selected.modelId);
            setOpen(false);
          }}
          title={t('modelPicker.title')}
        />
      ) : null}
    </>
  );
}
