import { Badge, Button, ContentState, SessionHistory } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { Link, router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { type PropsWithChildren, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  ConversationReadError,
  useConversationAgents,
  useConversationSource,
  useConversationSourceState,
} from '@/frontend/appShell/conversation';
import {
  useRemoteTaskRuns,
  useRemoteTaskSessions,
  useRemoteTasks,
} from '@/frontend/appShell/conversation/remote';
import { RouteHeader } from '@/frontend/appShell/header';
import { ConversationStatus } from '@/frontend/components/ConversationStatus';
import { useAutoLoadNextPage } from '@/frontend/data/hooks';
import { getSingleRouteParam } from '@/frontend/utils/routeParams';
import type { RemoteTaskView } from '@/shared/contracts/remoteAgent';

import { RemoteTaskBoundary } from './RemoteTaskBoundary';
import {
  formatTaskSubtitle,
  formatTaskTimestamp,
  type TaskItemPresentation,
  taskRunPresentation,
  taskStatusBadge,
} from './taskRunSummary';
import { taskSchedule } from './taskSchedule';

type TaskRow = { taskId: string; kind: 'session' | 'run'; id: string };

function isUpgradeRequired(error: unknown) {
  return error instanceof ConversationReadError && error.failure.code === 'upgrade-required';
}

export function RemoteTaskListScreen() {
  const connectionId = getSingleRouteParam(useLocalSearchParams().connectionId);
  return (
    <RemoteTaskBoundary connectionId={connectionId}>
      <TaskList connectionId={connectionId!} />
    </RemoteTaskBoundary>
  );
}

function TaskList({ connectionId }: { connectionId: string }) {
  const focused = useIsFocused();
  const { t, i18n } = useTranslation();

  const { availability } = useConversationSourceState();
  const source = useConversationSource();
  const tasks = useRemoteTasks(focused);
  const [selected, setSelected] = useState<TaskRow>();
  const agents = useConversationAgents(focused);
  const missingAgent = tasks.items.some(
    (task) => !agents.items.some((agent) => agent.id === task.agentId),
  );
  useAutoLoadNextPage({
    needsMore: focused && missingAgent,
    hasNextPage: agents.hasNextPage,
    isFetching: agents.isFetchingNextPage,
    hasError: agents.isError,
    progress: agents.data,
    fetchNextPage: agents.fetchNextPage,
  });
  const language = i18n.resolvedLanguage ?? i18n.language;
  const dates = useMemo(
    () =>
      new Intl.DateTimeFormat(language, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [language],
  );
  return (
    <>
      <RouteHeader title={t('remoteTasks.title')} />
      <SessionHistory.Page>
        <ConversationStatus
          availability={availability}
          onRepair={() => router.push('/settings/device-connections')}
        />
        {tasks.isLoading ? (
          <StateRegion>
            <ContentState.Loading title={t('remoteTasks.loading')} />
          </StateRegion>
        ) : null}
        {tasks.isError && !tasks.data ? (
          <StateRegion>
            <ContentState.Error
              title={t('remoteTasks.loadFailed')}
              description={
                isUpgradeRequired(tasks.error) ? t('remoteTasks.upgradeRequired') : undefined
              }
              primaryAction={{
                children: t('common.retry'),
                onPress: () => void tasks.refetch(),
              }}
            />
          </StateRegion>
        ) : null}
        {tasks.isSuccess && !tasks.items.length && !tasks.hasNextPage ? (
          <StateRegion>
            <ContentState.Empty
              title={t('remoteTasks.emptyTitle')}
              description={t('remoteTasks.emptyDescription')}
            />
          </StateRegion>
        ) : null}
        <SessionHistory key={source.scope}>
          {tasks.items.map((task) => (
            <TaskGroup
              key={task.id}
              task={task}
              connectionId={connectionId}
              agentName={
                agents.items.find((agent) => agent.id === task.agentId)?.name ??
                t('remoteTasks.agent')
              }
              schedule={taskSchedule(task.trigger, language, t)}
              dates={dates}
              focused={focused}
              selected={selected?.taskId === task.id ? selected : undefined}
              onSelect={setSelected}
            />
          ))}
        </SessionHistory>
        {tasks.isError && tasks.data ? (
          <Button variant="ghost" onPress={() => void tasks.refetch()}>
            {t('common.retry')}
          </Button>
        ) : tasks.hasNextPage ? (
          <Button
            variant="ghost"
            loading={tasks.isFetchingNextPage}
            onPress={() => void tasks.fetchNextPage()}
          >
            {t('remoteTasks.loadMore')}
          </Button>
        ) : null}
      </SessionHistory.Page>
    </>
  );
}

function TaskGroup({
  task,
  connectionId,
  agentName,
  schedule,
  dates,
  focused,
  selected,
  onSelect,
}: {
  task: RemoteTaskView;
  connectionId: string;
  agentName: string;
  schedule: string;
  dates: Intl.DateTimeFormat;
  focused: boolean;
  selected?: TaskRow;
  onSelect(row: TaskRow): void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const enabled = expanded && focused;
  const sessions = useRemoteTaskSessions(task.id, enabled);
  const runQuery = useRemoteTaskRuns(task.id, enabled);
  const status = taskStatusBadge(task.status, t);
  const subtitle = formatTaskSubtitle(task, agentName, schedule, dates, t);

  function renderItem(
    kind: TaskRow['kind'],
    id: string,
    { badge, ...details }: TaskItemPresentation,
    resultSessionId?: string,
  ) {
    const sessionId = kind === 'session' ? id : resultSessionId;
    const item = {
      ...details,
      badge: badge && <Badge label={badge.label} tone={badge.tone} />,
      testID: `remote-task-${kind}-${id}`,
    };
    if (!sessionId) {
      return <SessionHistory.Item key={id} {...item} interactive={false} selected={false} />;
    }
    return (
      <Link
        key={id}
        asChild
        href={{
          pathname: '/scheduled-tasks/[connectionId]/[taskId]/[sessionId]',
          params: { connectionId, taskId: task.id, sessionId },
        }}
      >
        <SessionHistory.Item
          {...item}
          accessibilityHint={t('remoteTasks.openSession')}
          selected={selected?.kind === kind && selected.id === id}
          onPress={() => onSelect({ taskId: task.id, kind, id })}
        />
      </Link>
    );
  }

  function renderActivity() {
    const runs = isUpgradeRequired(runQuery.error) ? undefined : runQuery;
    if (sessions.isLoadingError && runs?.isLoadingError) {
      return (
        <SessionHistory.State>
          <ContentState.Error
            title={t('remoteTasks.loadActivityFailed')}
            primaryAction={{
              children: t('common.retry'),
              onPress: () => {
                void sessions.refetch();
                void runs.refetch();
              },
            }}
          />
        </SessionHistory.State>
      );
    }

    const shouldShowSessions = sessions.items.length > 0 || sessions.isLoadingError;
    const shouldShowRuns = runs && (runs.items.length > 0 || runs.isLoadingError);
    if (!shouldShowSessions && !shouldShowRuns) {
      if (!sessions.isError && (sessions.isLoading || runs?.isLoading)) {
        return (
          <SessionHistory.State>
            <ContentState.Loading title={t('remoteTasks.loadingActivity')} />
          </SessionHistory.State>
        );
      }
      if (
        sessions.isSuccess &&
        !sessions.hasNextPage &&
        (!runs || (runs.isSuccess && !runs.hasNextPage))
      ) {
        return <SessionHistory.State>{t('remoteTasks.noActivity')}</SessionHistory.State>;
      }
      return null;
    }

    return (
      <>
        {shouldShowSessions ? (
          <TaskSection
            query={sessions}
            title={t('remoteTasks.sections.conversations')}
            errorTitle={t('session.list.loadFailed')}
          >
            {sessions.items.map((session) =>
              renderItem('session', session.ref.sessionId, {
                title: session.title || t('session.list.untitled'),
                timestamp: formatTaskTimestamp(dates, session.updatedAt),
              }),
            )}
          </TaskSection>
        ) : null}
        {shouldShowRuns ? (
          <TaskSection
            query={runs}
            title={t('remoteTasks.sections.runs')}
            errorTitle={t('remoteTasks.loadRunsFailed')}
          >
            {runs.items.map((run) =>
              renderItem('run', run.id, taskRunPresentation(run, dates, t), run.resultSessionId),
            )}
          </TaskSection>
        ) : null}
      </>
    );
  }

  return (
    <SessionHistory.Group
      title={task.name || t('remoteTasks.untitled')}
      subtitle={subtitle}
      badge={status ? <Badge label={status.label} tone={status.tone} /> : undefined}
      expanded={expanded}
      onToggle={() => setExpanded((value) => !value)}
      testID={`remote-task-${task.id}`}
      toggleTestID={`remote-task-toggle-${task.id}`}
    >
      {expanded ? renderActivity() : null}
    </SessionHistory.Group>
  );
}

function TaskSection({
  query,
  title,
  errorTitle,
  children,
}: PropsWithChildren<{
  query: ReturnType<typeof useRemoteTaskSessions> | ReturnType<typeof useRemoteTaskRuns>;
  title: string;
  errorTitle: string;
}>) {
  const { t } = useTranslation();
  const retry = () => void query.refetch();
  return (
    <>
      <SessionHistory.SectionLabel>{title}</SessionHistory.SectionLabel>
      {children}
      {query.isLoadingError ? (
        <SessionHistory.State>
          <ContentState.Error
            title={errorTitle}
            primaryAction={{ children: t('common.retry'), onPress: retry }}
          />
        </SessionHistory.State>
      ) : query.isError ? (
        <Button variant="ghost" onPress={retry}>
          {t('common.retry')}
        </Button>
      ) : query.hasNextPage ? (
        <Button
          variant="ghost"
          loading={query.isFetchingNextPage}
          onPress={() => void query.fetchNextPage()}
        >
          {t('remoteTasks.loadMore')}
        </Button>
      ) : null}
    </>
  );
}
