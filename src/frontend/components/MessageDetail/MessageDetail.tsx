import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import {
  Button,
  CodeBlock,
  formatMessagePartValue,
  hasMessagePartValue,
  MessagePart,
  type MessagePartSectionProps,
  useToast,
  Glyph,
} from '@cherrystudio/ui/components';
import { haptics } from '@cherrystudio/ui/haptics';
import { normalizeFontSizeStep } from '@cherrystudio/ui/utils';
import * as Clipboard from 'expo-clipboard';
import { useTranslation } from 'react-i18next';

import { usePreference } from '@/frontend/data/hooks';

type MessageDetailSectionProps = Omit<MessagePartSectionProps, 'action'> & {
  copyText?: () => string;
  copyTestID?: string;
};

/** Application-owned clipboard and labels; CherryUI owns the section's presentation. */
export function MessageDetailSection({
  copyText,
  copyTestID,
  ...props
}: MessageDetailSectionProps) {
  const { t } = useTranslation();
  const copy = useCopyDetailText();

  return (
    <MessagePart.Section
      {...props}
      action={
        copyText ? (
          <Button
            accessibilityHint={props.title}
            accessibilityLabel={t('chat.tool.copyFullText')}
            icon={<Glyph icon={CopyIcon} size="inherit" tone="muted" />}
            onPress={() => void copy(copyText)}
            size="sm"
            testID={copyTestID}
            variant="ghost"
          />
        ) : undefined
      }
    />
  );
}

type MessageDetailTextProps = Pick<MessagePartSectionProps, 'title' | 'tone'> & {
  copyTestID?: string;
  copyValue?: string;
  copyText?: () => string;
  language?: string;
  /** Persisted and remote parts can omit error text despite their declared type. */
  value: string | undefined;
  variant?: 'body' | 'code';
};

export function MessageDetailText({
  copyValue,
  copyText,
  language,
  value,
  variant = 'body',
  ...props
}: MessageDetailTextProps) {
  if (!value) return null;
  const preview =
    value.length > MAX_MESSAGE_DETAIL_PREVIEW_LENGTH
      ? formatMessagePartValue(value, MAX_MESSAGE_DETAIL_PREVIEW_LENGTH - 64)
      : value;
  const fullText = copyText ?? (() => copyValue ?? value);

  if (variant === 'code') {
    return <MessageDetailCode {...props} copyText={fullText} language={language} value={preview} />;
  }

  return (
    <MessageDetailSection {...props} copyText={fullText}>
      <MessagePart.TextBody value={preview} />
    </MessageDetailSection>
  );
}

function MessageDetailCode({
  copyText,
  value,
  ...props
}: Omit<MessageDetailTextProps, 'value' | 'variant'> & { value: string }) {
  const [fontSizeStep] = usePreference('ui.font_size_step');
  const { t } = useTranslation();
  const copy = useCopyDetailText();

  return (
    <CodeBlock
      {...props}
      code={value}
      copyLabel={t('chat.tool.copyFullText')}
      fontSizeStep={normalizeFontSizeStep(fontSizeStep)}
      onCopy={() => copy(copyText ?? value)}
    />
  );
}

export function useCopyDetailText() {
  const { t } = useTranslation();
  const { toast } = useToast();

  return async (text: string | (() => string | Promise<string>)) => {
    try {
      const value = typeof text === 'function' ? await text() : text;
      await Clipboard.setStringAsync(value);
      haptics.success();
      toast.show({ label: t('chat.tool.copied'), variant: 'success' });
    } catch {
      haptics.error();
      toast.show({ label: t('chat.tool.copyFailed'), variant: 'danger' });
    }
  };
}

const MAX_MESSAGE_DETAIL_PREVIEW_LENGTH = 24_000;

/** Invocation arguments read as one formatted document; metadata keeps ValueSection's fact rows. */
export function MessageDetailValue({
  value,
  ...props
}: Pick<MessageDetailTextProps, 'title'> & { value: unknown }) {
  if (!hasMessagePartValue(value)) return null;
  return (
    <MessageDetailText
      {...props}
      copyText={() => formatMessagePartValue(value, Number.POSITIVE_INFINITY)}
      language="json"
      value={formatMessagePartValue(value, MAX_MESSAGE_DETAIL_PREVIEW_LENGTH - 64)}
      variant={typeof value === 'string' ? 'body' : 'code'}
    />
  );
}
