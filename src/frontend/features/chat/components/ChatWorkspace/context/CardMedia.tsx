import ExternalLinkIcon from '@cherrystudio/app-icons/icons/external-link';
import { AttachmentImage, Glyph, TactilePressable, Typography } from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import {
  fileEntryPreviewKind,
  useOpenFileEntry,
  useResolvedFile,
} from '@/frontend/components/FileEntryPreview';
import type { MessageListItem } from '@/frontend/components/Message';
import { collectCitationSources } from '@/frontend/utils/messageCitations';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';
import type { PhotoMarker } from '@/shared/data/types/generativeUI';
import { readCherryMeta } from '@/shared/data/types/uiParts';

export type HistoryStore = {
  read: () => readonly MessageListItem[];
  subscribe: (listener: () => void) => () => void;
};

type Reference = { history: HistoryStore; messageId: string };

// Resolve the ordinal before looking up any files. Missing metadata must not
// slide a different photograph into the slot of a missing attachment.
export function photoEntry(messages: readonly MessageListItem[], messageId: string, index: number) {
  const at = messages.findIndex((m) => m.id === messageId);
  const question = messages[at - 1];
  if (messages[at]?.role !== 'assistant' || question?.role !== 'user') return;
  let ordinal = 0;
  for (const part of question.data.parts ?? []) {
    if (part.type !== 'file' || !part.mediaType.toLowerCase().startsWith('image/')) continue;
    if (++ordinal === index) return readCherryMeta(part)?.fileEntryId;
  }
}

function CardPhoto({
  history,
  messageId,
  index,
  caption,
  marks,
}: Reference & {
  index: number;
  caption: string;
  marks: PhotoMarker[];
}) {
  const { t } = useTranslation();
  const id = useSyncExternalStore(history.subscribe, () =>
    photoEntry(history.read(), messageId, index),
  );
  const { data } = useResolvedFile(id);
  const { openFileEntry } = useOpenFileEntry();
  if (!data || fileEntryPreviewKind(data.entry) !== 'image') {
    return <Typography.Description>{caption}</Typography.Description>;
  }
  const annotations = marks.map(([x, y, text], i) => ({ id: i + 1, x, y, text }));
  return (
    <ContentStack gap="compact">
      <AttachmentImage
        key={data.uri}
        label={caption}
        failureLabel={t('documentExport.content.imageUnavailable')}
        uri={data.uri}
        inspection={{
          annotations,
          onOpen: () => openFileEntry(data),
        }}
      />
      <Typography.Description>{caption}</Typography.Description>
      {annotations.map(({ id, text }) => (
        <Typography.Caption key={id}>
          {id}. {text}
        </Typography.Caption>
      ))}
    </ContentStack>
  );
}

function CardSource({ history, messageId, id, note }: Reference & { id: string; note: string }) {
  const message = useSyncExternalStore(history.subscribe, () =>
    history.read().find((item) => item.id === messageId && item.role === 'assistant'),
  );
  const source =
    message &&
    collectCitationSources(message.data.parts ?? [], message.data.citationSources).get(id);
  const url = source?.url;
  return (
    <ContentStack gap="tight">
      <Typography.Description>{note}</Typography.Description>
      {url && /^https:\/\//i.test(url) ? (
        <TactilePressable
          accessibilityRole="link"
          accessibilityLabel={source?.title || url}
          onPress={() => void openExternalUrl(url)}
        >
          <Inline gap="snug">
            <Typography.Body emphasis="medium" fit="compress">
              {source?.title || url}
            </Typography.Body>
            <Glyph icon={ExternalLinkIcon} size="message" tone="muted" />
          </Inline>
        </TactilePressable>
      ) : source?.title ? (
        <Typography.Caption>{source.title}</Typography.Caption>
      ) : null}
    </ContentStack>
  );
}

export function cardMedia(history: HistoryStore, messageId: string) {
  return {
    photo: (index: number, caption: string, marks: PhotoMarker[]) => (
      <CardPhoto
        history={history}
        messageId={messageId}
        index={index}
        caption={caption}
        marks={marks}
      />
    ),
    source: (id: string, note: string) => (
      <CardSource history={history} messageId={messageId} id={id} note={note} />
    ),
  };
}
