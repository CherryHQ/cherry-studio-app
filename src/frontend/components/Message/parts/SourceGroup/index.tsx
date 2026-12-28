import { MessagePart, Citation } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';

import { useI18n } from '@/frontend/i18n';
import type { CitationSource } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { resolveCitationWebSources } from '../webSource';
import { WebSourceCard, WebSourceFavicon } from '../WebSourceCard';

type SourceGroupProps = {
  citationNumberBySourceId: ReadonlyMap<string, number>;
  parts: readonly CherryMessagePart[];
  additionalSources?: readonly CitationSource[];
};

export function useSourceGroup({
  citationNumberBySourceId,
  parts,
  additionalSources,
}: SourceGroupProps) {
  const { t } = useI18n();
  const [isOpen, setIsOpen] = useState(false);
  const sources = useMemo(
    () =>
      resolveCitationWebSources(
        [
          ...parts,
          ...(additionalSources ?? []).flatMap((source): CherryMessagePart[] =>
            source.url
              ? [{ type: 'source-url', sourceId: source.id, url: source.url, title: source.title }]
              : [],
          ),
        ],
        citationNumberBySourceId,
      ),
    [citationNumberBySourceId, parts, additionalSources],
  );
  const label = t('chat.sources.count', { count: sources.length });

  const detail = isOpen ? (
    <MessagePart.Detail
      onClose={() => setIsOpen(false)}
      title={t('chat.webSearch.detailTitle', { count: sources.length })}
      variant="source-list"
    >
      <ContentStack gap="item">
        {sources.map((source) => (
          <WebSourceCard key={source.url} source={source} />
        ))}
      </ContentStack>
    </MessagePart.Detail>
  ) : null;
  return { sources, label, open: () => setIsOpen(true), detail };
}

export function SourceGroup(props: SourceGroupProps) {
  const { sources, label, open, detail } = useSourceGroup(props);
  if (!sources.length) return null;
  return (
    <>
      <Citation.Summary
        icons={sources.map((source) => (
          <WebSourceFavicon key={source.url} source={source} />
        ))}
        label={label}
        onPress={open}
      />
      {detail}
    </>
  );
}
