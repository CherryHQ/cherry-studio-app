import SendIcon from '@cherrystudio/app-icons/icons/send';
import {
  BottomSheet,
  Button,
  Chip,
  ContentState,
  Glyph,
  Input,
  NoticeLine,
  SheetContent,
  Swarm,
  type SwarmVisualStatus,
  Tabs,
  type TabsItem,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import {
  selectSwarmBoard,
  selectSwarmOverview,
  selectSwarmRoster,
  type SwarmBoardMarker,
  type SwarmRun,
} from '@/shared/swarm';

import { resolveSwarmAvatarConfig, type SwarmCoordinatorIdentity } from './swarmAvatarPreset';
import type { SwarmWorkbenchTab } from './SwarmContext';
import {
  formatSwarmBoardTime,
  getSwarmContextModeLabel,
  getSwarmDecisionKindLabel,
  getSwarmMemberStatusLabel,
  getSwarmRoleLabel,
  getSwarmStatusLabel,
} from './swarmLabels';

type BoardFilterMode = 'all' | 'done' | 'blocked';

export type SwarmWorkbenchSheetProps = {
  readonly activeTab: SwarmWorkbenchTab;
  readonly coordinator: SwarmCoordinatorIdentity;
  readonly onChangeTab: (tab: SwarmWorkbenchTab) => void;
  readonly onClose: () => void;
  readonly onPostMessage: (swarmId: string, text: string) => Promise<SwarmRun | null>;
  readonly onStopMember: (
    swarmId: string,
    memberName: string,
    reason?: string,
  ) => Promise<SwarmRun | null>;
  readonly onStopSwarm: (swarmId: string, reason?: string) => Promise<SwarmRun | null>;
  readonly open: boolean;
  readonly swarm: SwarmRun;
};

export function SwarmWorkbenchSheet({
  activeTab,
  coordinator,
  onChangeTab,
  onClose,
  onPostMessage,
  onStopMember,
  onStopSwarm,
  open,
  swarm,
}: SwarmWorkbenchSheetProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [boardFilter, setBoardFilter] = useState<BoardFilterMode>('all');
  const [boardDraft, setBoardDraft] = useState('');
  const [stoppingMemberName, setStoppingMemberName] = useState<string>();
  const [actionError, setActionError] = useState<string>();

  const stopSwarmAction = useAsyncAction();
  const stopMemberAction = useAsyncAction();
  const postMessageAction = useAsyncAction();

  const isLive = swarm.status === 'active';

  const overview = useMemo(() => selectSwarmOverview(swarm), [swarm]);
  const overviewVisualStatus: SwarmVisualStatus =
    overview.status === 'active' && overview.pendingDecisions.length > 0
      ? 'blocked'
      : overview.status;
  const roster = useMemo(() => selectSwarmRoster(swarm), [swarm]);
  const markerFilter: SwarmBoardMarker | undefined =
    boardFilter === 'all' ? undefined : boardFilter;
  const boardItems = useMemo(
    () => selectSwarmBoard(swarm, markerFilter ? { marker: markerFilter } : undefined),
    [markerFilter, swarm],
  );

  const memberStatusByName = useMemo(
    () => new Map(swarm.members.map((member) => [member.name, member.status])),
    [swarm.members],
  );

  const tabs = useMemo<readonly TabsItem<SwarmWorkbenchTab>[]>(
    () => [
      { value: 'overview', label: t('chat.swarm.tabs.overview'), testID: 'swarm-tab-overview' },
      {
        value: 'roster',
        label: t('chat.swarm.tabs.roster', { count: swarm.members.length }),
        testID: 'swarm-tab-roster',
      },
      {
        value: 'board',
        label: t('chat.swarm.tabs.board', { count: overview.totalMessages }),
        testID: 'swarm-tab-board',
      },
    ],
    [overview.totalMessages, swarm.members.length, t],
  );

  const handleStopSwarm = useCallback(async () => {
    setActionError(undefined);
    const result = await stopSwarmAction.run(() => onStopSwarm(swarm.id, 'Stopped by user'));
    if (result.status === 'failed') {
      setActionError(t('chat.swarm.actions.stopFailed'));
    }
  }, [onStopSwarm, stopSwarmAction, swarm.id, t]);

  const handleStopMember = useCallback(
    async (memberName: string) => {
      setActionError(undefined);
      setStoppingMemberName(memberName);
      const result = await stopMemberAction.run(() =>
        onStopMember(swarm.id, memberName, 'Stopped by user'),
      );
      setStoppingMemberName(undefined);
      if (result.status === 'failed') {
        setActionError(t('chat.swarm.actions.stopMemberFailed', { member: memberName }));
      }
    },
    [onStopMember, stopMemberAction, swarm.id, t],
  );

  const handlePostBoardMessage = useCallback(async () => {
    const trimmed = boardDraft.trim();
    if (!trimmed) return;
    setActionError(undefined);
    const result = await postMessageAction.run(() => onPostMessage(swarm.id, trimmed));
    if (result.status === 'completed') {
      setBoardDraft('');
    } else if (result.status === 'failed') {
      toast.show({ label: t('chat.swarm.board.postFailed'), variant: 'danger' });
    }
  }, [boardDraft, onPostMessage, postMessageAction, swarm.id, t, toast]);

  const footer =
    activeTab === 'board' && isLive ? (
      <ContentStack gap="compact">
        {actionError ? <NoticeLine text={actionError} tone="danger" /> : null}
        <Inline gap="compact">
          <ContentStack size="remaining">
            <Input
              accessibilityLabel={t('chat.swarm.board.inputLabel')}
              disabled={postMessageAction.isRunning}
              onChangeText={setBoardDraft}
              onSubmitEditing={() => void handlePostBoardMessage()}
              placeholder={t('chat.swarm.board.inputPlaceholder')}
              returnKeyType="send"
              testID="swarm-board-input"
              value={boardDraft}
            />
          </ContentStack>
          <Button
            accessibilityLabel={t('chat.swarm.board.send')}
            disabled={!boardDraft.trim() || postMessageAction.isRunning}
            loading={postMessageAction.isRunning}
            onPress={() => void handlePostBoardMessage()}
            size="sm"
            testID="swarm-board-send"
          >
            <Glyph fixed icon={SendIcon} size="control" tone="inverse" />
          </Button>
        </Inline>
      </ContentStack>
    ) : isLive ? (
      <ContentStack gap="compact">
        {actionError ? <NoticeLine text={actionError} tone="danger" /> : null}
        <Button
          disabled={stopSwarmAction.isRunning}
          loading={stopSwarmAction.isRunning}
          onPress={() => void handleStopSwarm()}
          testID="swarm-stop-all"
          variant="destructive"
        >
          {stopSwarmAction.isRunning
            ? t('chat.swarm.actions.stopping')
            : t('chat.swarm.actions.stopSwarm')}
        </Button>
      </ContentStack>
    ) : undefined;

  return (
    <BottomSheet
      avoidKeyboard={activeTab === 'board'}
      closeAction={{ accessibilityLabel: t('common.close') }}
      footer={footer}
      onClose={onClose}
      open={open}
      sizes={['medium', 'large']}
      testID="swarm-workbench-sheet"
      title={swarm.title}
    >
      <SheetContent.Fields layout="editor">
        <Tabs
          accessibilityLabel={t('chat.swarm.workbench.tabsLabel')}
          items={tabs}
          onValueChange={onChangeTab}
          testID="swarm-workbench-tabs"
          value={activeTab}
          variant="segmented"
        />
      </SheetContent.Fields>

      <SheetContent layout="details">
        {activeTab === 'overview' ? (
          <Swarm.OverviewPanel
            artifacts={overview.artifacts.map((artifact) => ({
              id: artifact.id,
              label: artifact.label,
              producerLabel: `@${artifact.producedBy}`,
              summary: artifact.summary,
            }))}
            artifactsLabel={t('chat.swarm.overview.artifacts')}
            decisions={overview.pendingDecisions.map((decision) => ({
              id: decision.id,
              memberLabel: `@${decision.memberName}`,
              title: decision.title,
              kindLabel: getSwarmDecisionKindLabel(decision.kind, t),
              actionLabel: t('chat.swarm.decision.respond'),
              onPress: onClose,
            }))}
            decisionsLabel={t('chat.swarm.overview.waitingForYou')}
            goal={overview.goal}
            goalLabel={t('chat.swarm.overview.goal')}
            progressRatio={overview.progressRatio}
            stats={[
              {
                key: 'workers',
                label: t('chat.swarm.overview.statWorkers'),
                value: `${overview.completedWorkers}/${overview.totalWorkers}`,
              },
              {
                key: 'active',
                label: t('chat.swarm.overview.statActive'),
                value: String(overview.activeWorkers),
              },
              {
                key: 'messages',
                label: t('chat.swarm.overview.statMessages'),
                value: String(overview.totalMessages),
              },
            ]}
            status={overviewVisualStatus}
            statusLabel={getSwarmStatusLabel(overviewVisualStatus, t)}
            summary={overview.summary}
            summaryLabel={t('chat.swarm.overview.summary')}
            testID="swarm-overview-panel"
          />
        ) : null}

        {activeTab === 'roster' ? (
          <ContentStack testID="swarm-roster-list">
            {roster.map((row, index) => {
              const avatarConfig = resolveSwarmAvatarConfig(
                row.member.name,
                coordinator,
                row.member.status,
              );
              const isStoppingThis =
                stopMemberAction.isRunning && stoppingMemberName === row.member.name;
              return (
                <Swarm.RosterRow
                  brief={row.member.brief}
                  contextLabel={getSwarmContextModeLabel(row.member.contextMode, t)}
                  divided={index > 0}
                  key={row.member.name}
                  modelLabel={row.member.modelId}
                  name={row.member.name}
                  pendingLabel={
                    row.pendingDecisionCount > 0
                      ? t('chat.swarm.roster.pendingDecisions', {
                          count: row.pendingDecisionCount,
                        })
                      : undefined
                  }
                  renderAvatar={(size) => (
                    <AgentAvatar
                      animated={false}
                      avatar={avatarConfig.avatar}
                      cherryState={avatarConfig.cherryState}
                      name={avatarConfig.name}
                      size={size}
                      uri={avatarConfig.uri}
                    />
                  )}
                  roleLabel={getSwarmRoleLabel(row.member.role, t)}
                  status={row.member.status}
                  statusLabel={getSwarmMemberStatusLabel(row.member.status, t)}
                  statusNote={row.member.statusNote}
                  stopAction={
                    row.canStop
                      ? {
                          label: isStoppingThis
                            ? t('chat.swarm.actions.stopping')
                            : t('chat.swarm.actions.stopWorker'),
                          disabled: stopMemberAction.isRunning,
                          loading: isStoppingThis,
                          onPress: () => void handleStopMember(row.member.name),
                          testID: `swarm-stop-worker-${row.member.name}`,
                        }
                      : undefined
                  }
                  testID={`swarm-roster-row-${row.member.name}`}
                  unreadLabel={
                    row.unreadCount > 0
                      ? t('chat.swarm.roster.unread', { count: row.unreadCount })
                      : undefined
                  }
                />
              );
            })}
          </ContentStack>
        ) : null}

        {activeTab === 'board' ? (
          <ContentStack gap="compact" testID="swarm-board-panel">
            <Inline gap="compact" wrap>
              <Chip.Selectable
                onSelectedChange={() => setBoardFilter('all')}
                selected={boardFilter === 'all'}
                testID="swarm-board-filter-all"
              >
                {t('chat.swarm.board.filterAll')}
              </Chip.Selectable>
              <Chip.Selectable
                onSelectedChange={() =>
                  setBoardFilter((current) => (current === 'done' ? 'all' : 'done'))
                }
                selected={boardFilter === 'done'}
                testID="swarm-board-filter-done"
              >
                {t('chat.swarm.board.filterDone')}
              </Chip.Selectable>
              <Chip.Selectable
                onSelectedChange={() =>
                  setBoardFilter((current) => (current === 'blocked' ? 'all' : 'blocked'))
                }
                selected={boardFilter === 'blocked'}
                testID="swarm-board-filter-blocked"
              >
                {t('chat.swarm.board.filterBlocked')}
              </Chip.Selectable>
            </Inline>

            {boardItems.length === 0 ? (
              <ContentState.Empty title={t('chat.swarm.board.empty')} />
            ) : (
              <ContentStack>
                {boardItems.map((item, index) => {
                  const avatarConfig = resolveSwarmAvatarConfig(
                    item.message.author,
                    coordinator,
                    memberStatusByName.get(item.message.author),
                  );
                  const markers = [
                    ...(item.hasDoneMarker
                      ? [
                          {
                            key: 'done',
                            label: t('chat.swarm.board.markerDone'),
                            tone: 'positive' as const,
                          },
                        ]
                      : []),
                    ...(item.hasBlockedMarker
                      ? [
                          {
                            key: 'blocked',
                            label: t('chat.swarm.board.markerBlocked'),
                            tone: 'warning' as const,
                          },
                        ]
                      : []),
                  ];
                  return (
                    <Swarm.BoardPost
                      artifacts={item.message.artifacts.map((artifact) => ({
                        id: artifact.id,
                        label: artifact.label,
                      }))}
                      authorLabel={item.message.author}
                      divided={index > 0}
                      key={item.message.seq}
                      markers={markers}
                      renderAvatar={(size) => (
                        <AgentAvatar
                          animated={false}
                          avatar={avatarConfig.avatar}
                          cherryState={avatarConfig.cherryState}
                          name={avatarConfig.name}
                          size={size}
                          uri={avatarConfig.uri}
                        />
                      )}
                      segments={item.segments}
                      seqLabel={`#${item.message.seq}`}
                      testID={`swarm-board-post-${item.message.seq}`}
                      timestampLabel={formatSwarmBoardTime(item.message.createdAt)}
                    />
                  );
                })}
              </ContentStack>
            )}
          </ContentStack>
        ) : null}
      </SheetContent>
    </BottomSheet>
  );
}
