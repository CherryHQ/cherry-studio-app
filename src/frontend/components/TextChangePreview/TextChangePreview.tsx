import { TextChange } from '@cherrystudio/ui/components';

import type { Translate } from '@/frontend/i18n';
export function TextChangePreview({
  change,
  t,
}: {
  change: { before: string; after?: string | null; reason: string };
  t: Translate;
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
