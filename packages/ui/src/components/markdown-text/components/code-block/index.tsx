import CopyIcon from '@cherrystudio/app-icons/icons/copy';
import { Button } from '@ui/components/button';
import { MessagePartSection } from '@ui/components/message-part/components/message-part-sections';
import type { MessagePartSectionProps } from '@ui/components/message-part/message-part.types';
import { createCodeBlockMarkdown } from '@ui/markdown';
import type { TypographySizeStep } from '@ui/utils/typography-scale';
import { Platform, ScrollView } from 'react-native';

import { MarkdownContent } from '../markdown-text';

export type CodeBlockProps = Pick<MessagePartSectionProps, 'title' | 'tone'> & {
  code: string;
  copyLabel: string;
  copyTestID?: string;
  fontSizeStep: TypographySizeStep;
  language?: string;
  onCopy: (code: string) => void;
};

/** One source for scrolling and copying; CommonMark highlighting without a duplicate header. */
export function CodeBlock({
  code,
  copyLabel,
  copyTestID,
  fontSizeStep,
  language,
  onCopy,
  title,
  tone,
}: CodeBlockProps) {
  return (
    <MessagePartSection
      title={title}
      tone={tone}
      action={
        <Button
          accessibilityHint={title}
          accessibilityLabel={copyLabel}
          icon={<CopyIcon className="text-muted-foreground" />}
          onPress={() => onCopy(code)}
          size="sm"
          testID={copyTestID}
          variant="ghost"
        />
      }
    >
      <ScrollView
        className="max-h-48 rounded-xl bg-code-block"
        // Android CommonMark CodeBlockSpan uses LeadingMarginSpan (start edge only);
        // add the matching 14pt trailing inset so wrapping and padding match iOS.
        contentContainerClassName={Platform.OS === 'android' ? 'pe-3.5' : undefined}
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        <MarkdownContent
          enableBlockContextMenu={false}
          flavor="commonmark"
          fontSizeStep={fontSizeStep}
          markdown={createCodeBlockMarkdown(code, language)}
          onLinkPress={ignoreLink}
          selectable={false}
        />
      </ScrollView>
    </MessagePartSection>
  );
}

// A fenced source has no navigable links.
function ignoreLink() {}
