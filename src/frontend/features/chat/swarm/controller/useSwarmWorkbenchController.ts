import { useCallback, useMemo, useState } from 'react';

import { useAsyncAction } from '@/frontend/hooks/useAsyncAction';
import {
  selectSwarmAuditReport,
  selectSwarmBoard,
  selectSwarmOverview,
  selectSwarmRoster,
  type SwarmAuditReport,
  type SwarmBoardFilter,
  type SwarmBoardItemProjection,
  type SwarmOverviewProjection,
  type SwarmRosterRowProjection,
  type SwarmRun,
} from '@/shared/swarm';

import type { SwarmWorkbenchTab } from '../SwarmContext';

export type SwarmBoardFilterMode = 'all' | 'done' | 'blocked' | `member:${string}`;

export type SwarmWorkbenchControllerInput = {
  readonly open: boolean;
  readonly swarm: SwarmRun;
  readonly activeTab: SwarmWorkbenchTab;
  readonly onChangeTab: (tab: SwarmWorkbenchTab) => void;
  readonly onPostMessage?: (swarmId: string, text: string) => Promise<SwarmRun | null>;
  readonly onStopMember: (
    swarmId: string,
    memberName: string,
    reason?: string,
  ) => Promise<SwarmRun | null>;
  readonly onStopSwarm: (swarmId: string, reason?: string) => Promise<SwarmRun | null>;
  readonly onPostFailed?: () => void;
};

export type SwarmWorkbenchError =
  | { readonly kind: 'stopSwarm' }
  | { readonly kind: 'stopMember'; readonly memberName: string };

export type SwarmWorkbenchController = {
  readonly activeTab: SwarmWorkbenchTab;
  readonly setActiveTab: (tab: SwarmWorkbenchTab) => void;
  readonly isLive: boolean;
  readonly overview: SwarmOverviewProjection;
  readonly roster: readonly SwarmRosterRowProjection[];
  readonly auditReport: SwarmAuditReport;
  readonly boardFilter: SwarmBoardFilterMode;
  readonly setBoardFilter: (next: SwarmBoardFilterMode) => void;
  readonly boardItems: readonly SwarmBoardItemProjection[];
  readonly boardDraft: string;
  readonly setBoardDraft: (value: string) => void;
  readonly insertMention: (memberName: string) => void;
  readonly expandedSeqs: ReadonlySet<number>;
  readonly toggleExpandedSeq: (seq: number) => void;
  readonly actionError?: SwarmWorkbenchError;
  readonly isStoppingSwarm: boolean;
  readonly isStoppingMember: boolean;
  readonly stoppingMemberName?: string;
  readonly isPosting: boolean;
  readonly handleStopSwarm: () => Promise<void>;
  readonly handleStopMember: (memberName: string) => Promise<void>;
  readonly handlePostBoardMessage: () => Promise<void>;
};

function toBoardFilter(mode: SwarmBoardFilterMode): SwarmBoardFilter | undefined {
  if (mode === 'all') return undefined;
  if (mode === 'done' || mode === 'blocked') return { marker: mode };
  return { author: mode.slice('member:'.length) };
}

/**
 * Pure headless workbench controller owning tab navigation, board filters, `@mention`
 * draft insertion, expandable audit metadata state, and async Stop/Post actions.
 */
export function useSwarmWorkbenchController({
  activeTab,
  onChangeTab,
  open,
  onPostFailed,
  onPostMessage,
  onStopMember,
  onStopSwarm,
  swarm,
}: SwarmWorkbenchControllerInput): SwarmWorkbenchController | null {
  const [trackedSwarmId, setTrackedSwarmId] = useState(swarm.id);
  const [boardFilter, setBoardFilter] = useState<SwarmBoardFilterMode>('all');
  const [boardDraft, setBoardDraft] = useState('');
  const [expandedSeqs, setExpandedSeqs] = useState<ReadonlySet<number>>(() => new Set());
  const [stoppingMemberName, setStoppingMemberName] = useState<string>();
  const [actionError, setActionError] = useState<SwarmWorkbenchError>();

  if (swarm.id !== trackedSwarmId) {
    setTrackedSwarmId(swarm.id);
    setBoardFilter('all');
    setBoardDraft('');
    setExpandedSeqs(new Set());
    setActionError(undefined);
  }

  const stopSwarmAction = useAsyncAction();
  const stopMemberAction = useAsyncAction();
  const postMessageAction = useAsyncAction();

  const isLive = swarm.status === 'active';
  const projections = useMemo(
    () =>
      open
        ? {
            overview: selectSwarmOverview(swarm),
            roster: selectSwarmRoster(swarm),
            auditReport: selectSwarmAuditReport(swarm),
          }
        : null,
    [open, swarm],
  );
  const boardItems = useMemo(
    () => (open ? selectSwarmBoard(swarm, toBoardFilter(boardFilter)) : []),
    [boardFilter, open, swarm],
  );

  const insertMention = useCallback((memberName: string) => {
    const token = `@${memberName}`;
    setBoardDraft((current) => {
      const trimmed = current.trimStart();
      if (trimmed.startsWith(`${token} `) || trimmed === token) return current;
      return current.trim() ? `${token} ${current.trimStart()}` : `${token} `;
    });
  }, []);

  const toggleExpandedSeq = useCallback((seq: number) => {
    setExpandedSeqs((current) => {
      const next = new Set(current);
      if (next.has(seq)) next.delete(seq);
      else next.add(seq);
      return next;
    });
  }, []);

  const handleStopSwarm = useCallback(async () => {
    setActionError(undefined);
    const result = await stopSwarmAction.run(() => onStopSwarm(swarm.id, 'Stopped by user'));
    if (result.status === 'failed' || (result.status === 'completed' && !result.value)) {
      setActionError({ kind: 'stopSwarm' });
    }
  }, [onStopSwarm, stopSwarmAction, swarm.id]);

  const handleStopMember = useCallback(
    async (memberName: string) => {
      setActionError(undefined);
      setStoppingMemberName(memberName);
      const result = await stopMemberAction.run(() =>
        onStopMember(swarm.id, memberName, 'Stopped by user'),
      );
      setStoppingMemberName(undefined);
      if (result.status === 'failed' || (result.status === 'completed' && !result.value)) {
        setActionError({ kind: 'stopMember', memberName });
      }
    },
    [onStopMember, stopMemberAction, swarm.id],
  );

  const handlePostBoardMessage = useCallback(async () => {
    const trimmed = boardDraft.trim();
    if (!trimmed || !onPostMessage || !isLive) return;
    setActionError(undefined);
    const result = await postMessageAction.run(() => onPostMessage(swarm.id, trimmed));
    if (result.status === 'completed' && result.value) {
      setBoardDraft('');
    } else if (result.status === 'failed' || (result.status === 'completed' && !result.value)) {
      onPostFailed?.();
    }
  }, [boardDraft, isLive, onPostFailed, onPostMessage, postMessageAction, swarm.id]);

  if (!projections) return null;
  return {
    activeTab,
    setActiveTab: onChangeTab,
    isLive,
    ...projections,
    boardFilter,
    setBoardFilter,
    boardItems,
    boardDraft,
    setBoardDraft,
    insertMention,
    expandedSeqs,
    toggleExpandedSeq,
    actionError,
    isStoppingSwarm: stopSwarmAction.isRunning,
    isStoppingMember: stopMemberAction.isRunning,
    stoppingMemberName,
    isPosting: postMessageAction.isRunning,
    handleStopSwarm,
    handleStopMember,
    handlePostBoardMessage,
  };
}
