import { TextChange } from '@cherrystudio/ui/components';
import type { TFunction } from 'i18next';
export function TextChangePreview({
  change,
  t,
}: {
  change: { before: string; after?: string | null; reason: string };
  t: TFunction;
}) {
  return (
    <TextChange
      {...change}
      beforeLabel={t('chat.question.before')}
      afterLabel={t('chat.question.after')}
      removedLabel={t('chat.question.removed')}
    />
  );
}
