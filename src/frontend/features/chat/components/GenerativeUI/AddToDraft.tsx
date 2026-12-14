import { Button } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import {
  useComposerActions,
  useComposerIsSubmitting,
  useComposerMeta,
} from '@/frontend/components/Composer';

import type { inputState } from './inputState';

export function AddToDraft({
  title,
  inputs,
}: {
  title: string;
  inputs: ReturnType<typeof inputState>;
}) {
  const { t } = useTranslation();
  const { inputRef } = useComposerMeta();
  const { getState } = useComposerActions();
  const submitting = useComposerIsSubmitting();

  function insert() {
    const editor = inputRef.current;
    const { draft, isSubmitting } = getState();
    if (!editor || isSubmitting) return;
    const rows = inputs.read().map(({ label, value, options }) => {
      let display: string;
      if (typeof value === 'boolean')
        display = t(value ? 'chat.interactive.on' : 'chat.interactive.off');
      else if (Array.isArray(value))
        display = value.map((i) => options?.[i]).join(', ') || t('chat.interactive.empty');
      else display = options?.[value] ?? String(value);
      return `• ${label} = ${display}`;
    });
    const text = [t('chat.interactive.continue', { title }), ...rows].join('\n');
    // The editor owns selection, mentions and undo. Leave Send to the user.
    editor.focus();
    editor.insertText(`${draft ? '\n' : ''}${text}\n`);
  }
  return (
    <Button variant="tonal" disabled={submitting} onPress={insert}>
      {t('chat.interactive.add')}
    </Button>
  );
}
