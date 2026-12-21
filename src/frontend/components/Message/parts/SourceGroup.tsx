import { MessagePart, Citation } from '@cherrystudio/ui/components';
import { ContentStack } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CitationSource } from '@/frontend/utils/messageCitations';
import type { CherryMessagePart } from '@/shared/data/types/message';

import { resolveCitationWebSources } from './webSource';
import { WebSourceCard, WebSourceFavicon } from './WebSourceCard';

type SourceGroupProps = {
  citationNumberBySourceId: ReadonlyMap<string, number>;
  parts: readonly CherryMessagePart[];
  additionalSources?: readonly CitationSource[];
};

export function SourceGroup({
  citationNumberBySourceId,
  parts,
  additionalSources,
  onClose,
  focusNumber,
}: SourceGroupProps & { onClose?: () => void; focusNumber?: number }) {
  const { t } = useTranslation();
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

  if (sources.length === 0) {
    return null;
  }

  if (onClose) {
    const selected = sources.find((source) => source.citationNumber === focusNumber);
    return (
      <SourceDetail
        onClose={onClose}
        sources={
          selected ? [selected, ...sources.filter((source) => source !== selected)] : sources
        }
      />
    );
  }
  return (
    <>
      <Citation.Summary
        icons={sources.map((source) => (
          <WebSourceFavicon key={source.url} source={source} />
        ))}
        label={label}
        onPress={() => setIsOpen(true)}
      />
      {isOpen ? <SourceDetail sources={sources} onClose={() => setIsOpen(false)} /> : null}
    </>
  );
}

function SourceDetail({
  sources,
  onClose,
}: {
  sources: ReturnType<typeof resolveCitationWebSources>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <MessagePart.Detail
      onClose={onClose}
      title={t('chat.webSearch.detailTitle', { count: sources.length })}
      variant="source-list"
    >
      <ContentStack gap="item">
        {sources.map((source) => (
          <WebSourceCard key={source.url} source={source} />
        ))}
      </ContentStack>
    </MessagePart.Detail>
  );
}
