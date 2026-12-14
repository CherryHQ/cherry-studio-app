import {
  DockedPanel,
  useDockedPanel,
  type PanelDock,
  FileBrowserRow,
  FilePlaceholder,
} from '@cherrystudio/ui/components';
import { fileBrowserMetrics } from '@cherrystudio/ui/layout';
import { useIsFocused } from 'expo-router';
import { use, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SharedValue } from 'react-native-reanimated';

import { useFocusedBackPress } from '@/frontend/appShell/navigation';
import {
  OpenRemoteSessionSheetContext,
  type RemoteSessionSheetTarget,
} from '@/frontend/appShell/navigation/chat';
import {
  LoadedFileEntryPreview,
  useOpenFileEntry,
  useResolvedFile,
} from '@/frontend/components/FileEntryPreview';
import {
  DESKTOP_TASK_PIP_STATUS_KEYS,
  type DesktopTaskPipViewModel,
  type MessageListItem,
  useDesktopTaskPipViews,
} from '@/frontend/components/Message';
import { queryKeys, useQuery } from '@/frontend/data';
import { cacheService } from '@/frontend/data/CacheService';
import { desktopTaskPipTargetKey } from '@/shared/utils/desktopTaskPipModel';

import {
  type ChatArtifactsRemoteSession,
  isRemoteDispatchActive,
  reconcileChatArtifactsDrawer,
} from './chatArtifactsDrawerModel';

const DOCK_CACHE_KEY = 'chat.artifacts_handle_dock';
function persistDock(dock: PanelDock) {
  cacheService.setPersist(DOCK_CACHE_KEY, dock);
}

type DrawerPositionProps = {
  bottomAccessoryHeight: SharedValue<number>;
  contentBottomInset: number;
  contentTopInset: number;
  dockLift?: SharedValue<number>;
  hasTurnDirectory: boolean;
  keyboardOffset: number;
};

export function ChatArtifactsDrawer({
  sessionId,
  messages,
  ...position
}: DrawerPositionProps & {
  sessionId: string;
  messages: readonly MessageListItem[];
}) {
  const { data } = useQuery('/agent-sessions/:sessionId/messages/resources', {
    params: { sessionId },
    queryKey: [...queryKeys.agentSessions.messages(sessionId), 'resources'],
  });
  const { remoteSessions, fileEntryIds } = useMemo(
    () => reconcileChatArtifactsDrawer(data, messages),
    [data, messages],
  );
  if (!remoteSessions.length && !fileEntryIds.length) return null;
  return (
    <ArtifactsHandle {...position} fileEntryIds={fileEntryIds} remoteSessions={remoteSessions} />
  );
}

function ArtifactsHandle({
  fileEntryIds,
  remoteSessions,
  ...position
}: DrawerPositionProps & { fileEntryIds: string[]; remoteSessions: ChatArtifactsRemoteSession[] }) {
  const { t } = useTranslation();
  const isFocused = useIsFocused();
  const views = useDesktopTaskPipViews(remoteSessions);
  // A recovered draft can now point to a session already present in the list.
  const sessionsByKey = new Map<string, DesktopTaskPipViewModel>();
  for (const view of views) {
    const key = desktopTaskPipTargetKey(view);
    if (key && !sessionsByKey.has(key)) sessionsByKey.set(key, view);
  }
  const sessions = [...sessionsByKey.values()];

  const [initialDock] = useState(() => cacheService.getPersist(DOCK_CACHE_KEY));
  const controller = useDockedPanel();
  useFocusedBackPress(controller.close, controller.isOpen);
  return (
    <DockedPanel
      {...position}
      idPrefix="chat-artifacts"
      active={isFocused && sessions.some((view) => isRemoteDispatchActive(view.state))}
      controller={controller}
      initialDock={initialDock}
      onDockChange={persistDock}
      handleHint={t('chat.artifactsDrawer.handleHint')}
      handleLabel={t('chat.artifactsDrawer.open')}
    >
      <DrawerSections fileEntryIds={fileEntryIds} onClose={controller.close} sessions={sessions} />
    </DockedPanel>
  );
}
function DrawerSections({
  fileEntryIds,
  onClose,
  sessions,
}: {
  fileEntryIds: readonly string[];
  onClose(): void;
  sessions: readonly DesktopTaskPipViewModel[];
}) {
  const { t, i18n } = useTranslation();
  const openSheet = use(OpenRemoteSessionSheetContext);
  const { openFileEntry } = useOpenFileEntry();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }),
    [locale],
  );

  return (
    <DockedPanel.Contents>
      {sessions.length > 0 ? (
        <DockedPanel.Section kind="tasks" title={t('chat.artifactsDrawer.remoteSection')}>
          {sessions.map((view) => (
            <RemoteSessionRow
              key={desktopTaskPipTargetKey(view)}
              view={view}
              onOpen={
                openSheet &&
                ((target) => {
                  onClose();
                  openSheet(target);
                })
              }
            />
          ))}
        </DockedPanel.Section>
      ) : null}
      {fileEntryIds.length > 0 ? (
        <DockedPanel.Section
          kind="files"
          divided={sessions.length > 0}
          title={t('chat.artifactsDrawer.artifactsSection')}
        >
          {fileEntryIds.map((fileEntryId) => (
            <ArtifactFileRow
              key={fileEntryId}
              fileEntryId={fileEntryId}
              dateFormatter={dateFormatter}
              onOpen={(file) => {
                onClose();
                openFileEntry(file);
              }}
            />
          ))}
        </DockedPanel.Section>
      ) : null}
    </DockedPanel.Contents>
  );
}

function RemoteSessionRow({
  view,
  onOpen,
}: {
  view: DesktopTaskPipViewModel;
  onOpen?: (target: RemoteSessionSheetTarget) => void;
}) {
  const { t } = useTranslation();
  const { state, connectionId, agentId, sessionId, draftId, operationId } = view;
  const target = connectionId
    ? sessionId
      ? { connectionId, agentId, sessionId }
      : draftId
        ? { connectionId, agentId, draftId, operationId }
        : undefined
    : undefined;
  const title = view.title ?? t('desktopDispatch.tool.dispatchTask');
  const status = t(DESKTOP_TASK_PIP_STATUS_KEYS[state]);
  return (
    <DockedPanel.Task
      title={title}
      status={status}
      state={
        state === 'running' || state === 'completed'
          ? state
          : isRemoteDispatchActive(state)
            ? 'active'
            : 'inactive'
      }
      onPress={target && onOpen ? () => onOpen(target) : undefined}
    />
  );
}
function ArtifactFileRow({
  fileEntryId,
  dateFormatter,
  onOpen,
}: {
  fileEntryId: string;
  dateFormatter: Intl.DateTimeFormat;
  onOpen(file: NonNullable<ReturnType<typeof useResolvedFile>['data']>): void;
}) {
  const { t } = useTranslation();
  const { data, entry: storedEntry, isLoading } = useResolvedFile(fileEntryId);
  const entry = data?.entry ?? storedEntry;
  if (isLoading) return <FilePlaceholder.Row />;
  if (!entry) return null;
  return (
    <FileBrowserRow
      description={
        data
          ? t('library.modifiedAt', { date: dateFormatter.format(entry.updatedAt) })
          : t('filePreview.unavailable')
      }
      disabled={!data}
      name={entry.filename}
      onPress={() => data && onOpen(data)}
      preview={
        <LoadedFileEntryPreview
          entry={entry}
          previewUri={undefined}
          size={fileBrowserMetrics.preview}
          uri={data?.uri}
          variant="icon"
        />
      }
      testID={`chat-artifact-file-${fileEntryId}`}
    />
  );
}
