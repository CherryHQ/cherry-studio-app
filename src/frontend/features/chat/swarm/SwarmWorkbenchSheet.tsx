import SendIcon from '@cherrystudio/app-icons/icons/send';
import {
  BottomSheet,
  Button,
  Glyph,
  Input,
  NoticeLine,
  SheetContent,
  Swarm,
  type SwarmBoardFilterOption,
  type SwarmBoardMentionTarget,
  type SwarmStageDecisionItem,
  type SwarmVisualStatus,
  Tabs,
  type TabsItem,
  useToast,
} from '@cherrystudio/ui/components';
import { ContentStack, Inline } from '@cherrystudio/ui/layout';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { AgentAvatar } from '@/frontend/components/Avatar';
import { ALL_MENTION_TARGET, type SwarmRun } from '@/shared/swarm';

import { useSwarmReplayController, useSwarmWorkbenchController } from './controller';
import {
  resolveSwarmAvatarConfig,
  resolveSwarmAvatarRenderMode,
  type SwarmCoordinatorIdentity,
} from './swarmAvatarPreset';
import type { SwarmWorkbenchTab } from './SwarmContext';
import {
  formatSwarmBoardTime,
  getSwarmContextModeLabel,
  getSwarmDecisionKindLabel,
  getSwarmDecisionStatusLabel,
  getSwarmMemberStatusLabel,
  getSwarmRoleLabel,
  getSwarmStatusLabel,
} from './swarmLabels';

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

/**
 * Razor-thin binding shell connecting headless Swarm controllers
 * (`useSwarmWorkbenchController` + `useSwarmReplayController`) to the 3 swappable
 * presentational views (`Swarm.StageView`, `Swarm.BoardView`, `Swarm.AuditView`).
 */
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

  const handlePostFailed = useCallback(() => {
    toast.show({ label: t('chat.swarm.board.postFailed'), variant: 'danger' });
  }, [t, toast]);

  const workbench = useSwarmWorkbenchController({
    swarm,
    activeTab,
    onChangeTab,
    onPostMessage,
    onStopMember,
    onStopSwarm,
    onPostFailed: handlePostFailed,
  });
  const replay = useSwarmReplayController(swarm, { active: open && activeTab === 'stage' });

  const memberByName = useMemo(
    () => new Map(swarm.members.map((member) => [member.name, member])),
    [swarm.members],
  );
  const rosterByName = useMemo(
    () => new Map(workbench.roster.map((row) => [row.member.name, row])),
    [workbench.roster],
  );

  const tabs = useMemo<readonly TabsItem<SwarmWorkbenchTab>[]>(
    () => [
      { value: 'stage', label: t('chat.swarm.tabs.stage'), testID: 'swarm-tab-stage' },
      {
        value: 'board',
        label: t('chat.swarm.tabs.board', { count: workbench.overview.totalMessages }),
        testID: 'swarm-tab-board',
      },
      { value: 'audit', label: t('chat.swarm.tabs.audit'), testID: 'swarm-tab-audit' },
    ],
    [t, workbench.overview.totalMessages],
  );

  const renderStageAvatar = useCallback(
    (memberName: string, options: { readonly isSpotlight: boolean; readonly size: number }) => {
      const snapshotMember = replay.snapshot.members.find((m) => m.name === memberName);
      const status = snapshotMember?.status ?? memberByName.get(memberName)?.status;
      const avatarConfig = resolveSwarmAvatarConfig(memberName, coordinator, status);
      const mode = resolveSwarmAvatarRenderMode({
        placement: 'stage',
        isSpotlight: open && activeTab === 'stage' && options.isSpotlight,
        status,
      });
      return (
        <AgentAvatar
          animated={mode.animated}
          avatar={avatarConfig.avatar}
          cherryState={mode.cherryState}
          name={avatarConfig.name}
          size={options.size}
          uri={avatarConfig.uri}
        />
      );
    },
    [activeTab, coordinator, memberByName, open, replay.snapshot.members],
  );

  const renderStaticAvatar = useCallback(
    (memberName: string, placement: 'board' | 'audit', size: number) => {
      const status = memberByName.get(memberName)?.status;
      const avatarConfig = resolveSwarmAvatarConfig(memberName, coordinator, status);
      const mode = resolveSwarmAvatarRenderMode({ placement, status });
      return (
        <AgentAvatar
          animated={mode.animated}
          avatar={avatarConfig.avatar}
          cherryState={mode.cherryState}
          name={avatarConfig.name}
          size={size}
          uri={avatarConfig.uri}
        />
      );
    },
    [coordinator, memberByName],
  );

  const stageDecisions = useMemo<readonly SwarmStageDecisionItem[]>(
    () =>
      replay.snapshot.pendingDecisions.map((decision) => ({
        id: decision.id,
        memberLabel: `@${decision.memberName}`,
        title: decision.title,
        kindLabel: getSwarmDecisionKindLabel(decision.kind, t),
        actionLabel: replay.snapshot.mode === 'live' ? t('chat.swarm.decision.respond') : undefined,
        onPress: replay.snapshot.mode === 'live' ? onClose : undefined,
      })),
    [onClose, replay.snapshot.mode, replay.snapshot.pendingDecisions, t],
  );

  const boardDecisions = useMemo<readonly SwarmStageDecisionItem[]>(
    () =>
      workbench.overview.pendingDecisions.map((decision) => ({
        id: decision.id,
        memberLabel: `@${decision.memberName}`,
        title: decision.title,
        kindLabel: getSwarmDecisionKindLabel(decision.kind, t),
        actionLabel: t('chat.swarm.decision.respond'),
        onPress: onClose,
      })),
    [onClose, t, workbench.overview.pendingDecisions],
  );

  const stageMembers = useMemo(
    () =>
      replay.snapshot.members.map((member) => {
        const rosterRow = rosterByName.get(member.name);
        const rawMember = memberByName.get(member.name);
        const isStoppingThis =
          workbench.isStoppingMember && workbench.stoppingMemberName === member.name;
        const canStop = replay.snapshot.mode === 'live' && Boolean(rosterRow?.canStop);
        return {
          name: member.name,
          roleLabel: getSwarmRoleLabel(member.role, t),
          contextLabel: getSwarmContextModeLabel(rawMember?.contextMode ?? 'fresh', t),
          modelLabel: rawMember?.modelId,
          status: member.status,
          statusLabel: getSwarmMemberStatusLabel(member.status, t),
          progressRatio: member.progressRatio,
          isSpotlight: member.isSpotlight,
          isSender: member.isSender,
          isRecipient: member.isRecipient,
          latestText: member.latestText ?? rawMember?.statusNote ?? rawMember?.brief,
          pendingLabel:
            rosterRow && rosterRow.pendingDecisionCount > 0 && replay.snapshot.mode === 'live'
              ? t('chat.swarm.roster.pendingDecisions', { count: rosterRow.pendingDecisionCount })
              : undefined,
          stopAction: canStop
            ? {
                label: isStoppingThis
                  ? t('chat.swarm.actions.stopping')
                  : t('chat.swarm.actions.stopWorker'),
                disabled: workbench.isStoppingMember,
                loading: isStoppingThis,
                onPress: () => void workbench.handleStopMember(member.name),
                testID: `swarm-stop-worker-${member.name}`,
              }
            : undefined,
        };
      }),
    [memberByName, replay.snapshot.members, replay.snapshot.mode, rosterByName, t, workbench],
  );

  const boardFilters = useMemo<readonly SwarmBoardFilterOption[]>(() => {
    const base: SwarmBoardFilterOption[] = [
      {
        id: 'all',
        label: t('chat.swarm.board.filterAll'),
        selected: workbench.boardFilter === 'all',
        onSelect: () => workbench.setBoardFilter('all'),
        testID: 'swarm-board-filter-all',
      },
      {
        id: 'done',
        label: t('chat.swarm.board.filterDone'),
        selected: workbench.boardFilter === 'done',
        onSelect: () => workbench.setBoardFilter(workbench.boardFilter === 'done' ? 'all' : 'done'),
        testID: 'swarm-board-filter-done',
      },
      {
        id: 'blocked',
        label: t('chat.swarm.board.filterBlocked'),
        selected: workbench.boardFilter === 'blocked',
        onSelect: () =>
          workbench.setBoardFilter(workbench.boardFilter === 'blocked' ? 'all' : 'blocked'),
        testID: 'swarm-board-filter-blocked',
      },
    ];
    return base;
  }, [t, workbench]);

  const mentionTargets = useMemo<readonly SwarmBoardMentionTarget[]>(() => {
    if (!workbench.isLive) return [];
    const targets = [
      ALL_MENTION_TARGET,
      ...swarm.members
        .filter((member) => member.role === 'worker' && member.status !== 'stopped')
        .map((member) => member.name),
    ];
    return targets.map((name) => ({
      name,
      onPress: () => workbench.insertMention(name),
    }));
  }, [swarm.members, workbench]);

  const actionErrorText = workbench.actionError
    ? workbench.actionError.kind === 'stopSwarm'
      ? t('chat.swarm.actions.stopFailed')
      : t('chat.swarm.actions.stopMemberFailed', { member: workbench.actionError.memberName })
    : undefined;

  const auditVisualStatus: SwarmVisualStatus =
    workbench.overview.status === 'active' && workbench.overview.pendingDecisions.length > 0
      ? 'blocked'
      : workbench.overview.status;

  const footer =
    activeTab === 'board' && workbench.isLive ? (
      <ContentStack gap="compact">
        {actionErrorText ? <NoticeLine text={actionErrorText} tone="danger" /> : null}
        <Inline gap="compact">
          <ContentStack size="remaining">
            <Input
              accessibilityLabel={t('chat.swarm.board.inputLabel')}
              disabled={workbench.isPosting}
              onChangeText={workbench.setBoardDraft}
              onSubmitEditing={() => void workbench.handlePostBoardMessage()}
              placeholder={t('chat.swarm.board.inputPlaceholder')}
              returnKeyType="send"
              testID="swarm-board-input"
              value={workbench.boardDraft}
            />
          </ContentStack>
          <Button
            accessibilityLabel={t('chat.swarm.board.send')}
            disabled={!workbench.boardDraft.trim() || workbench.isPosting}
            loading={workbench.isPosting}
            onPress={() => void workbench.handlePostBoardMessage()}
            size="sm"
            testID="swarm-board-send"
          >
            <Glyph fixed icon={SendIcon} size="control" tone="inverse" />
          </Button>
        </Inline>
      </ContentStack>
    ) : workbench.isLive ? (
      <ContentStack gap="compact">
        {actionErrorText ? <NoticeLine text={actionErrorText} tone="danger" /> : null}
        <Button
          disabled={workbench.isStoppingSwarm}
          loading={workbench.isStoppingSwarm}
          onPress={() => void workbench.handleStopSwarm()}
          testID="swarm-stop-all"
          variant="destructive"
        >
          {workbench.isStoppingSwarm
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
          onValueChange={workbench.setActiveTab}
          testID="swarm-workbench-tabs"
          value={workbench.activeTab}
          variant="segmented"
        />
      </SheetContent.Fields>

      <SheetContent layout="details">
        {activeTab === 'stage' ? (
          <Swarm.StageView
            delivery={
              replay.snapshot.activeDelivery
                ? {
                    fromLabel: `@${replay.snapshot.activeDelivery.from}`,
                    toLabel: replay.snapshot.activeDelivery.to.map((m) => `@${m}`).join(', '),
                    summary: replay.snapshot.activeDelivery.summary,
                    seqLabel: `#${replay.snapshot.activeDelivery.seq}`,
                  }
                : undefined
            }
            labels={{
              deliveryEmpty: t('chat.swarm.stage.deliveryEmpty'),
              jumpToLive: t('chat.swarm.stage.jumpToLive'),
              live: t('chat.swarm.stage.live'),
              pause: t('chat.swarm.stage.pause'),
              play: t('chat.swarm.stage.play'),
              replay: t('chat.swarm.stage.replay'),
              scrubberLabel: t('chat.swarm.stage.scrubberLabel'),
              waitingForYou: t('chat.swarm.overview.waitingForYou'),
            }}
            members={stageMembers}
            onSelectMember={replay.selectMember}
            pendingDecisions={stageDecisions}
            playback={{
              mode: replay.snapshot.mode,
              atSeq: replay.snapshot.atSeq,
              maxSeq: replay.snapshot.maxSeq,
              isPlaying: replay.isPlaying,
              playbackRate: replay.playbackRate,
              densityBuckets: replay.timeline.densityBuckets,
              milestoneLabel: replay.snapshot.activeEvent?.summary,
              onTogglePlay: replay.togglePlay,
              onCycleRate: replay.cyclePlaybackRate,
              onJumpToLive: replay.jumpToLive,
              onSeekRatio: replay.seekRatio,
            }}
            renderAvatar={renderStageAvatar}
            selectedMemberName={replay.selectedMemberName}
            testID="swarm-stage-view"
          />
        ) : null}

        {activeTab === 'board' ? (
          <Swarm.BoardView
            detailsLabel={t('chat.swarm.board.details')}
            emptyLabel={t('chat.swarm.board.empty')}
            filters={boardFilters}
            mentionTargets={mentionTargets}
            pendingDecisions={boardDecisions}
            posts={workbench.boardItems.map((item) => {
              const recipientList = item.message.isBroadcast
                ? `@${ALL_MENTION_TARGET}`
                : item.message.mentions.map((name) => `@${name}`).join(', ');
              const metaLines = [
                ...(recipientList
                  ? [
                      {
                        id: 'recipients',
                        text: t('chat.swarm.board.recipients', { targets: recipientList }),
                      },
                    ]
                  : []),
                ...item.message.artifacts.map((artifact) => ({
                  id: `artifact:${artifact.id}`,
                  text: artifact.summary
                    ? `${artifact.label} — ${artifact.summary}`
                    : artifact.label,
                })),
              ];
              return {
                seq: item.message.seq,
                seqLabel: `#${item.message.seq}`,
                authorLabel: item.message.author,
                timestampLabel: formatSwarmBoardTime(item.message.createdAt),
                segments: item.segments,
                markers: [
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
                ],
                artifacts: item.message.artifacts.map((artifact) => ({
                  id: artifact.id,
                  label: artifact.label,
                })),
                metaLines,
                isExpanded: workbench.expandedSeqs.has(item.message.seq),
                onToggleExpand: () => workbench.toggleExpandedSeq(item.message.seq),
                renderAvatar: (size) => renderStaticAvatar(item.message.author, 'board', size),
                testID: `swarm-board-post-${item.message.seq}`,
              };
            })}
            steerLabel={t('chat.swarm.board.steerLabel')}
            testID="swarm-board-panel"
            waitingLabel={t('chat.swarm.overview.waitingForYou')}
          />
        ) : null}

        {activeTab === 'audit' ? (
          <Swarm.AuditView
            decisions={workbench.auditReport.decisions.map((decision) => {
              const statusCopy = getSwarmDecisionStatusLabel(decision.status, t);
              return {
                id: decision.id,
                memberLabel: `@${decision.memberName}`,
                kindLabel: getSwarmDecisionKindLabel(decision.kind, t),
                statusLabel: statusCopy.label,
                statusTone: statusCopy.tone,
                title: decision.title,
                actionLabel:
                  decision.status === 'pending' ? t('chat.swarm.decision.respond') : undefined,
                onPress: decision.status === 'pending' ? onClose : undefined,
              };
            })}
            decisionsEmptyLabel={t('chat.swarm.audit.decisionsEmpty')}
            decisionsLabel={t('chat.swarm.audit.decisions')}
            deliverables={workbench.auditReport.deliverables.map((item, pos) => ({
              id: `${item.seq}:${item.author}:${pos}`,
              seqLabel: `#${item.seq}`,
              authorLabel: `@${item.author}`,
              title: item.title,
              detail: item.detail,
            }))}
            deliverablesEmptyLabel={t('chat.swarm.audit.deliverablesEmpty')}
            deliverablesLabel={t('chat.swarm.audit.deliverables')}
            goal={workbench.auditReport.goal}
            goalLabel={t('chat.swarm.overview.goal')}
            membersLabel={t('chat.swarm.audit.members')}
            memberSummaries={workbench.auditReport.memberSummaries.map((member) => ({
              name: member.name,
              roleLabel: getSwarmRoleLabel(member.role, t),
              status: member.status,
              statusLabel: getSwarmMemberStatusLabel(member.status, t),
              statsText: t('chat.swarm.audit.memberStats', {
                messages: member.messageCount,
                done: member.doneCount,
              }),
              renderAvatar: (size) => renderStaticAvatar(member.name, 'audit', size),
            }))}
            progressRatio={workbench.overview.progressRatio}
            stats={[
              {
                key: 'workers',
                label: t('chat.swarm.overview.statWorkers'),
                value: `${workbench.overview.completedWorkers}/${workbench.overview.totalWorkers}`,
              },
              {
                key: 'messages',
                label: t('chat.swarm.overview.statMessages'),
                value: String(workbench.auditReport.totalMessages),
              },
              {
                key: 'decisions',
                label: t('chat.swarm.audit.statDecisions'),
                value: String(workbench.auditReport.decisions.length),
              },
            ]}
            status={auditVisualStatus}
            statusLabel={getSwarmStatusLabel(auditVisualStatus, t)}
            summary={workbench.overview.summary}
            summaryLabel={t('chat.swarm.overview.summary')}
            testID="swarm-audit-view"
          />
        ) : null}
      </SheetContent>
    </BottomSheet>
  );
}
