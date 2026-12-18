import { TextSelectionSheet } from '@cherrystudio/ui/components';
import { normalizeFontSizeStep } from '@cherrystudio/ui/utils';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';

type MessageTextSelectionSheetProps = {
  onClose: () => void;
  onClosed?: () => void;
  onCopy: (text: string) => void;
  onQuote?: (text: string) => void;
  open: boolean;
  text: string;
};

/**
 * Dedicated message text selection sheet that restores clean cross-paragraph native text
 * selection outside the chat transcript scroll and drawer swipe gestures.
 */
export function MessageTextSelectionSheet({
  onClose,
  onClosed,
  onCopy,
  onQuote,
  open,
  text,
}: MessageTextSelectionSheetProps) {
  const { t } = useTranslation();
  const [fontSizeStep] = usePreference('ui.font_size_step');

  const labels = useMemo(
    () => ({
      close: t('common.close'),
      copy: t('chat.textSelection.copyAll'),
      copySelection: t('chat.textSelection.copySelection'),
      hint: t('chat.textSelection.hint'),
      quote: t('chat.textSelection.quoteAll'),
      quoteSelection: t('chat.textSelection.quoteSelection'),
      selectedHint: (count: number) => t('chat.textSelection.selectedCount', { count }),
      title: t('chat.textSelection.title'),
    }),
    [t],
  );

  return (
    <TextSelectionSheet
      fontSizeStep={normalizeFontSizeStep(fontSizeStep)}
      labels={labels}
      onClose={onClose}
      onClosed={onClosed}
      onCopy={onCopy}
      onQuote={onQuote}
      open={open}
      testID="message-text-selection-sheet"
      text={text}
    />
  );
}
