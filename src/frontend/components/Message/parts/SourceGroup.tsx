import {
  BackgroundPressExclusion,
  MessagePart,
  TactilePressable,
  Typography,
} from '@cherrystudio/ui/components';
import { Inline, ContentStack } from '@cherrystudio/ui/layout';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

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
}: SourceGroupProps) {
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

  return (
    <>
      <BackgroundPressExclusion className="-mx-2 self-start">
        <TactilePressable
          accessibilityLabel={label}
          accessibilityRole="button"
          className="rounded-lg active:bg-secondary-active"
          contentClassName="min-h-11 flex-row items-center gap-2 px-2"
          onPress={() => setIsOpen(true)}
        >
          <Inline>
            {sources.slice(0, 3).map((source, index) => (
              <View
                key={source.url}
                style={{ marginLeft: index === 0 ? 0 : -4, zIndex: 3 - index }}
              >
                <WebSourceFavicon source={source} />
              </View>
            ))}
          </Inline>
          <Typography.Compact emphasis="medium" tone="subtle">
            {label}
          </Typography.Compact>
        </TactilePressable>
      </BackgroundPressExclusion>
      {isOpen ? (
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
      ) : null}
    </>
  );
}
