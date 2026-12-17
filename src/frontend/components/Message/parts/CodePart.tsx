import { Button, type MarkdownBlockRenderer } from '@cherrystudio/ui/components';
import { Inline } from '@cherrystudio/ui/layout';
import { createCodeBlockMarkdown } from '@cherrystudio/ui/markdown';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SaveMiniAppSheet } from '@/frontend/components/MiniAppBadge';
import type { CherryMessagePart } from '@/shared/data/types/message';
import { extractHtmlTitle } from '@/shared/miniApps';

import { PartMarkdown } from './PartMarkdown';

type CodePartProps = {
  isStreaming: boolean;
  part: Extract<CherryMessagePart, { type: 'data-code' }>;
};

function SaveHtmlAction({ html }: { html: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Inline gap="compact">
        <Button
          variant="secondary"
          size="sm"
          onPress={() => setOpen(true)}
          testID="chat-save-mini-app"
        >
          {t('miniApps.save.action')}
        </Button>
      </Inline>
      {open ? (
        <SaveMiniAppSheet
          open
          html={html}
          defaultName={extractHtmlTitle(html) ?? t('miniApps.history.actorApp')}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

const renderHtml: MarkdownBlockRenderer = ({ fallback, source, isStreaming }) => (
  <>
    {fallback}
    {!isStreaming && source.trim() ? <SaveHtmlAction html={source} /> : null}
  </>
);

export const htmlCodeBlocks = { html: renderHtml, htm: renderHtml, xhtml: renderHtml };

export function CodePart({ isStreaming, part }: CodePartProps) {
  const { content, language } = part.data;
  const showSave =
    !isStreaming &&
    content.trim() &&
    Object.hasOwn(htmlCodeBlocks, language?.trim().toLowerCase() ?? '');
  return (
    <>
      <PartMarkdown
        isStreaming={isStreaming}
        markdown={createCodeBlockMarkdown(content, language)}
      />
      {showSave ? <SaveHtmlAction html={content} /> : null}
    </>
  );
}
