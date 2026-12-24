import {
  AnchoredInfoPopover,
  type InfoPopoverAnchor,
  MessageMenu,
  Typography,
  InlineMention,
} from '@cherrystudio/ui/components';
import { useProductColorScheme } from '@cherrystudio/ui/utils';
import { use, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import pluginInlineIcons from '@/assets/plugins/inline-icons.json';
import skillInlineIcon from '@/assets/skills/inline-icon.json';
import type { ResolvedCitationText } from '@/frontend/utils/messageCitations';
import { getPluginInlineIcon } from '@/frontend/utils/pluginIcons';
import { type MentionSegment, splitToolMentions } from '@/frontend/utils/toolMentions';
import type { MessageQuote } from '@/shared/contracts/agent';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { readCherryMeta } from '@/shared/data/types/uiParts';

import { MessageBlockContext } from './MessageBlockContext';
import type { MessagePartRenderMode } from './MessageParts';
import { PartMarkdown } from './PartMarkdown';
import { splitTextReferences } from './textReferences';

type TextPartProps = {
  isStreaming: boolean;
  answerKey?: string;
  /** Offers the host's selection action on this text; absent outside a message body. */
  messageId?: string;
  part: Extract<CherryMessagePart, { type: 'text' }>;
  renderMode?: MessagePartRenderMode;
  resolvedText?: ResolvedCitationText;
};

function renderMentionSegments(segments: readonly MentionSegment[]) {
  const occurrenceById = new Map<string, number>();

  return segments.map((segment) => {
    if (!segment.id) {
      return segment.text;
    }

    const occurrence = occurrenceById.get(segment.id) ?? 0;
    occurrenceById.set(segment.id, occurrence + 1);

    return <InlineMention key={`${segment.id}-${occurrence}`}>{segment.text}</InlineMention>;
  });
}

/**
 * Plain text with its tool mentions picked out in the link color, showing the
 * name the sender saw rather than the link syntax carrying it. Nested `Text`
 * rather than a markdown renderer: the mention is the only thing to style, and
 * reaching for a renderer would start parsing everything else the user typed
 * along with it.
 */
function PlainTextWithMentions({
  text,
  references,
  quotes,
  quoteAuthorName,
}: {
  text: string;
  references?: unknown[];
  quotes?: unknown[];
  quoteAuthorName?: string;
}) {
  const { t } = useTranslation();
  const segments = splitTextReferences(text, references, quotes);
  const [preview, setPreview] = useState<{ anchor: InfoPopoverAnchor; text: string }>();

  const theme = useProductColorScheme();
  const visibleText = () =>
    text.includes('](tool://')
      ? splitToolMentions(text)
          .map((mention) => mention.text)
          .join('')
      : text;

  return (
    <>
      <MessageMenu.Text plainText={visibleText}>
        {(selectable) => (
          <Typography.Body accessibilityLabel={text} selectable={selectable}>
            {segments.map((segment) => {
              if (!segment.reference) return renderMentionSegments(splitToolMentions(segment.text));
              if (segment.reference.type === 'quote')
                return (
                  <InlineQuoteReference
                    key={segment.reference.offset}
                    quote={segment.reference.quote}
                    onOpen={(anchor, quoteText) => setPreview({ anchor, text: quoteText })}
                  />
                );
              if (segment.reference.type === 'ssh')
                return <InlineMention key={segment.reference.offset}>{segment.text}</InlineMention>;
              const icon =
                segment.reference.type === 'plugin'
                  ? getPluginInlineIcon(segment.reference.pluginId, theme)
                  : segment.reference.type === 'selection'
                    ? { base64: pluginInlineIcons['file-text'], tint: true }
                    : { base64: skillInlineIcon['tool-case'], tint: true };
              return (
                <InlineMention icon={icon} key={segment.reference.offset}>
                  {segment.text}
                </InlineMention>
              );
            })}
          </Typography.Body>
        )}
      </MessageMenu.Text>
      <AnchoredInfoPopover
        anchor={preview?.anchor}
        text={preview?.text ?? ''}
        caption={quoteAuthorName ?? t('chat.quote.assistant')}
        onClose={() => setPreview(undefined)}
      />
    </>
  );
}

function InlineQuoteReference({
  quote,
  onOpen,
}: {
  quote: MessageQuote;
  onOpen: (anchor: InfoPopoverAnchor, text: string) => void;
}) {
  return (
    <Typography.Span
      tone="link"
      accessibilityRole="button"
      accessibilityLabel={quote.text}
      // Nested Text has no layout box; anchor to the native press instead.
      onPress={({ nativeEvent: { pageX, pageY } }) =>
        onOpen({ pageX, pageY, width: 0, height: 0 }, quote.text)
      }
    >
      {quote.reference?.label}
    </Typography.Span>
  );
}

export function TextPart({
  answerKey,
  isStreaming,
  messageId,
  part,
  renderMode = 'markdown',
  resolvedText,
}: TextPartProps) {
  const getBlocks = use(MessageBlockContext);
  const blocks = useMemo(
    () => (messageId && answerKey && getBlocks ? getBlocks(messageId, answerKey) : undefined),
    [getBlocks, answerKey, messageId],
  );
  if (renderMode === 'plainText') {
    const text = resolvedText?.plainText ?? part.text;
    const meta = readCherryMeta(part);
    // Every legacy tool mention contains this delimiter, even when its label is empty.
    if (!meta?.references?.length && !meta?.quotes?.length && !text.includes('](tool://')) {
      return (
        <MessageMenu.Text plainText={text}>
          {(selectable) => (
            <Typography.Body accessibilityLabel={text} selectable={selectable}>
              {text}
            </Typography.Body>
          )}
        </MessageMenu.Text>
      );
    }

    return (
      <PlainTextWithMentions
        text={text}
        references={meta?.references}
        quotes={meta?.quotes}
        quoteAuthorName={meta?.quoteAuthor?.name}
      />
    );
  }

  return (
    <MessageMenu.Text>
      {(selectable, selecting) => (
        <PartMarkdown
          blocks={blocks}
          selecting={selecting}
          isStreaming={isStreaming}
          markdown={resolvedText?.markdown ?? part.text}
          messageId={messageId}
          selectable={selectable}
        />
      )}
    </MessageMenu.Text>
  );
}
