import {
  type NshTranscriptAction,
  type NshTranscriptRow,
  useToast,
} from '@cherrystudio/ui/components';
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard } from 'react-native';

import { useOpenFileEntry } from '@/frontend/components/FileEntryPreview';
import { type MessageListItem, useMessageSelectionAction } from '@/frontend/components/Message';
import { isToolMessagePart } from '@/frontend/components/Message/body';
import type { useSubagents } from '@/frontend/components/Subagent';
import { useApiClient, useBackendModule } from '@/frontend/data';
import { useCommittedCallback } from '@/frontend/hooks/useCommittedCallback';
import { openExternalUrl } from '@/frontend/utils/openExternalUrl';

import { useAssistantMessageActions } from '../context/AssistantMessageActionsProvider';
import { managedTranscriptFile } from '../utils/nshRows';

export type ReaderPanel =
  | { kind: 'details'; id: string }
  | { kind: 'step'; id: string; index: number }
  | { kind: 'sources'; id: string; focusNumber?: number };

/** Read the latest confirmed message when pressed. Resolve file IDs from message parts in Cherry. */
export function useNshMessageActions(
  messages: readonly MessageListItem[],
  rows: readonly NshTranscriptRow[],
  subagents: ReturnType<typeof useSubagents>,
) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const actions = useAssistantMessageActions();
  const selection = useMessageSelectionAction();
  const { openFileEntry } = useOpenFileEntry();
  const api = useApiClient();
  const files = useBackendModule('file');
  const fileRequest = useRef<AbortController | undefined>(undefined);
  const [panel, setPanel] = useState<ReaderPanel>();
  const index = panel ? messages.findIndex((message) => message.id === panel.id) : -1;
  const selected = rows[index]?.meta?.inline ? undefined : messages[index];
  if (panel && !selected) setPanel(undefined);
  useLayoutEffect(() => () => fileRequest.current?.abort(), []);

  const currentFile = useCommittedCallback((id: string, partIndex: number) =>
    managedTranscriptFile(messages.find((message) => message.id === id)?.data.parts?.[partIndex]),
  );
  const openFile = useCommittedCallback(async (id: string, partIndex: number) => {
    const entryId = currentFile(id, partIndex);
    if (!entryId) {
      toast.show({ label: t('filePreview.unavailable'), variant: 'danger' });
      return;
    }
    const controller = new AbortController();
    fileRequest.current = controller;
    try {
      const entry = await api.get(`/files/entries/${entryId}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      const uri = entry?.id === entryId && (await files.getUri(entryId));
      if (controller.signal.aborted || currentFile(id, partIndex) !== entryId) return;
      if (entry && uri) openFileEntry({ entry, uri });
      else toast.show({ label: t('filePreview.unavailable'), variant: 'danger' });
    } catch {
      if (!controller.signal.aborted && currentFile(id, partIndex) === entryId)
        toast.show({ label: t('filePreview.openFailed'), variant: 'danger' });
    } finally {
      if (fileRequest.current === controller) fileRequest.current = undefined;
    }
  });

  const onAction = useCommittedCallback((event: NshTranscriptAction) => {
    const { id, kind } = event;
    const position = messages.findIndex((message) => message.id === id);
    const message = messages[position];
    const row = rows[position];
    if (!message || !row || row.id !== id || row.meta?.inline) return;
    fileRequest.current?.abort();
    const parts = message.data.parts ?? [];
    const copy = (text: string) => {
      if (text) void actions.copyAssistantMessage({ messageId: id, text, notifySuccess: true });
    };

    switch (kind) {
      case 'code':
        if (message.role === 'assistant' && row.text.includes(event.value)) copy(event.value);
        return;
      case 'quote':
        if (message.role === 'assistant' && row.text)
          selection?.onPress({ messageId: id, text: event.value });
        return;
      case 'link': {
        const citation = /^#cherry-source-(\d+)$/.exec(event.value);
        if (citation && row.meta?.sources && row.text.includes(event.value)) {
          Keyboard.dismiss();
          setPanel({ kind: 'sources', id, focusNumber: Number(citation[1]) });
          return;
        }
        const url = event.value;
        if (/^https?:\/\//i.test(url) && row.text.includes(url)) {
          void openExternalUrl(url);
        }
        return;
      }
      case 'step': {
        if (!row.meta?.process?.some((step) => step.index === event.index)) return;
        const part = parts[event.index];
        if (part && isToolMessagePart(part)) {
          const task = subagents.tasks.find(
            (task) => task.originId === id && task.callId === part.toolCallId,
          );
          if (task && subagents.open) {
            subagents.open(task);
            return;
          }
        }
        break;
      }
      case 'file':
        if (row.meta?.files?.some((file) => file.index === event.index))
          void openFile(id, event.index);
        return;
      case 'sources':
        if (!row.meta?.sources) return;
        break;
      case 'details':
        if (!row.details) return;
        break;
    }
    Keyboard.dismiss();
    setPanel(kind === 'step' ? { kind, id, index: event.index } : { kind, id });
  });

  return {
    quoteLabel: selection?.label,
    onAction,
    panel,
    selected,
    selectedRow: rows[index],
    close: () => setPanel(undefined),
  };
}
