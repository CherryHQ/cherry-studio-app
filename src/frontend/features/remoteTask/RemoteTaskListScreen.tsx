import { Badge, Button, ContentState, SessionHistory } from '@cherrystudio/ui/components';
import { StateRegion } from '@cherrystudio/ui/layout';
import { Link, router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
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
  taskRunPresentation,
  taskStatusBadge,
} from './taskRunSummary';
import { taskSchedule } from './taskSchedule';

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
  const [selected, setSelected] = useState<{ taskId: string; sessionId: string }>();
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
  const unsupported =
    tasks.error instanceof ConversationReadError && tasks.error.failure.code === 'upgrade-required';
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
              description={unsupported ? t('remoteTasks.upgradeRequired') : undefined}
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
              selectedSession={selected?.taskId === task.id ? selected.sessionId : undefined}
              onSelect={(sessionId) => setSelected({ taskId: task.id, sessionId })}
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
  selectedSession,
  onSelect,
}: {
  task: RemoteTaskView;
  connectionId: string;
  agentName: string;
  schedule: string;
  dates: Intl.DateTimeFormat;
  focused: boolean;
  selectedSession?: string;
  onSelect(sessionId: string): void;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const enabled = expanded && focused;
  const sessions = useRemoteTaskSessions(task.id, enabled);
  const runs = useRemoteTaskRuns(task.id, enabled);
  const status = taskStatusBadge(task.status, t);
  const subtitle = formatTaskSubtitle(task, agentName, schedule, dates, t);

  const runsUnsupported =
    runs.error instanceof ConversationReadError && runs.error.failure.code === 'upgrade-required';
  const hasSessions = sessions.items.length > 0;
  const hasRuns = runs.items.length > 0;
  const hasRunsError = runs.isError && !runs.data && !runsUnsupported;
  const isCombinedError = sessions.isError && !sessions.data && hasRunsError;
  const isInitialLoading =
    !hasSessions &&
    !hasRuns &&
    !sessions.isError &&
    !hasRunsError &&
    (sessions.isLoading || runs.isLoading);
  const isEmpty =
    sessions.isSuccess &&
    (runs.isSuccess || runsUnsupported) &&
    !hasSessions &&
    !hasRuns &&
    !sessions.hasNextPage &&
    (runsUnsupported || !runs.hasNextPage);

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
      {expanded ? (
        <>
          {isInitialLoading ? (
            <SessionHistory.State>
              <ContentState.Loading title={t('remoteTasks.loadingActivity')} />
            </SessionHistory.State>
          ) : null}
          {isCombinedError ? (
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
          ) : null}
          {isEmpty ? (
            <SessionHistory.State>{t('remoteTasks.noActivity')}</SessionHistory.State>
          ) : null}

          {!isCombinedError && (hasSessions || (sessions.isError && !sessions.data)) ? (
            <>
              <SessionHistory.SectionLabel>
                {t('remoteTasks.sections.conversations')}
              </SessionHistory.SectionLabel>
              {sessions.isError && !sessions.data ? (
                <SessionHistory.State>
                  <ContentState.Error
                    title={t('session.list.loadFailed')}
                    primaryAction={{
                      children: t('common.retry'),
                      onPress: () => void sessions.refetch(),
                    }}
                  />
                </SessionHistory.State>
              ) : null}
              {sessions.items.map((session) => (
                <Link
                  key={session.ref.sessionId}
                  asChild
                  href={{
                    pathname: '/scheduled-tasks/[connectionId]/[taskId]/[sessionId]',
                    params: { connectionId, taskId: task.id, sessionId: session.ref.sessionId },
                  }}
                >
                  <SessionHistory.Item
                    title={session.title || t('session.list.untitled')}
                    timestamp={formatTaskTimestamp(dates, session.updatedAt)}
                    accessibilityHint={t('remoteTasks.openSession')}
                    selected={selectedSession === session.ref.sessionId}
                    onPress={() => onSelect(session.ref.sessionId)}
                    testID={`remote-task-session-${session.ref.sessionId}`}
                  />
                </Link>
              ))}
              {sessions.isError && sessions.data ? (
                <Button variant="ghost" onPress={() => void sessions.refetch()}>
                  {t('common.retry')}
                </Button>
              ) : sessions.hasNextPage ? (
                <Button
                  variant="ghost"
                  loading={sessions.isFetchingNextPage}
                  onPress={() => void sessions.fetchNextPage()}
                >
                  {t('remoteTasks.loadMore')}
                </Button>
              ) : null}
            </>
          ) : null}

          {!isCombinedError && !runsUnsupported && (hasRuns || hasRunsError) ? (
            <>
              <SessionHistory.SectionLabel>
                {t('remoteTasks.sections.runs')}
              </SessionHistory.SectionLabel>
              {hasRunsError ? (
                <SessionHistory.State>
                  <ContentState.Error
                    title={t('remoteTasks.loadRunsFailed')}
                    primaryAction={{
                      children: t('common.retry'),
                      onPress: () => void runs.refetch(),
                    }}
                  />
                </SessionHistory.State>
              ) : null}
              {runs.items.map((run) => {
                const view = taskRunPresentation(run, dates, t);
                const badge = <Badge label={view.badgeLabel} tone={view.badgeTone} />;
                return run.resultSessionId ? (
                  <Link
                    key={run.id}
                    asChild
                    href={{
                      pathname: '/scheduled-tasks/[connectionId]/[taskId]/[sessionId]',
                      params: { connectionId, taskId: task.id, sessionId: run.resultSessionId },
                    }}
                  >
                    <SessionHistory.Item
                      title={view.title}
                      description={view.description}
                      badge={badge}
                      timestamp={view.timestamp}
                      accessibilityHint={t('remoteTasks.openSession')}
                      selected={selectedSession === run.resultSessionId}
                      onPress={() => onSelect(run.resultSessionId!)}
                      testID={`remote-task-run-${run.id}`}
                    />
                  </Link>
                ) : (
                  <SessionHistory.Item
                    key={run.id}
                    interactive={false}
                    selected={false}
                    title={view.title}
                    description={view.description}
                    badge={badge}
                    timestamp={view.timestamp}
                    testID={`remote-task-run-${run.id}`}
                  />
                );
              })}
              {runs.isError && runs.data ? (
                <Button variant="ghost" onPress={() => void runs.refetch()}>
                  {t('common.retry')}
                </Button>
              ) : runs.hasNextPage ? (
                <Button
                  variant="ghost"
                  loading={runs.isFetchingNextPage}
                  onPress={() => void runs.fetchNextPage()}
                >
                  {t('remoteTasks.loadMore')}
                </Button>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </SessionHistory.Group>
  );
}
