import { Button } from '@cherrystudio/ui/components';
import { useTranslation } from 'react-i18next';

import {
  useComposerActions,
  useComposerIsSubmitting,
  useComposerMeta,
} from '@/frontend/components/Composer';
import { escapeMarkdown } from '@/shared/utils/documentExportMarkdown';

import type { inputState } from './inputState';

// insertText parses Markdown, and native serialization can remove escape slashes.
// Keep mention delimiters inert even after a draft is saved, reopened and sent.
function plainLabel(value: string) {
  return escapeMarkdown(
    value
      .replaceAll('[', '［')
      .replaceAll(']', '］')
      .replace(/:(?=\/\/)/g, '：')
      .replace(/&(?=#|\w+;)/g, '＆'),
  );
}

export function AddToDraft({
  invalid,
  title,
  inputs,
}: {
  invalid: boolean;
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
    if (!editor || isSubmitting || invalid) return;
    const rows = inputs.read().map(({ label, value, options }) => {
      const choices = options?.map(plainLabel);
      let display: string;
      if (typeof value === 'boolean')
        display = t(value ? 'chat.interactive.on' : 'chat.interactive.off');
      else if (Array.isArray(value))
        display = value.map((i) => choices?.[i]).join(', ') || t('chat.interactive.empty');
      else display = choices?.[value] ?? String(value);
      return `• ${plainLabel(label)} = ${display}`;
    });
    const text = [t('chat.interactive.continue', { title: plainLabel(title) }), ...rows].join('\n');
    // The editor owns selection, mentions and undo. Leave Send to the user.
    editor.focus();
    editor.insertText(`${draft ? '\n' : ''}${text}\n`);
  }
  return (
    <Button variant="tonal" disabled={submitting || invalid} onPress={insert}>
      {t('chat.interactive.add')}
    </Button>
  );
}
