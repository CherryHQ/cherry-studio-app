import type { ReactNode } from 'react';

export type SwarmVisualStatus = 'active' | 'blocked' | 'completed' | 'stopped' | 'failed';
export type SwarmMemberVisualStatus = 'working' | 'waiting' | 'blocked' | 'done' | 'stopped';

export type SwarmAvatarStackItem = {
  readonly key: string;
  readonly render: (size: number) => ReactNode;
};

export type SwarmAvatarStackProps = {
  readonly items: readonly SwarmAvatarStackItem[];
  readonly maxVisible?: number;
  readonly size?: number;
  readonly testID?: string;
};

export type SwarmCapsuleProps = {
  readonly title: string;
  readonly status: SwarmVisualStatus;
  readonly countText?: string;
  readonly progressRatio: number;
  readonly attentionText?: string;
  readonly avatars: readonly SwarmAvatarStackItem[];
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly variant?: 'floating' | 'inline';
  readonly testID?: string;
};

export type SwarmDecisionBannerProps = {
  readonly memberLabel: string;
  readonly title: string;
  readonly queueLabel?: string;
  readonly openLabel: string;
  readonly renderAvatar: (size: number) => ReactNode;
  readonly onOpenSwarm: () => void;
  readonly testID?: string;
};

export type SwarmStageDecisionItem = {
  readonly id: string;
  readonly memberLabel: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly actionLabel?: string;
  readonly onPress?: () => void;
};

export type SwarmStageMemberItem = {
  readonly name: string;
  readonly roleLabel: string;
  readonly contextLabel: string;
  readonly modelLabel?: string;
  readonly status: SwarmMemberVisualStatus;
  readonly statusLabel: string;
  readonly progressRatio: number;
  readonly isSpotlight: boolean;
  readonly isSender: boolean;
  readonly isRecipient: boolean;
  readonly latestText?: string;
  readonly pendingLabel?: string;
  readonly stopAction?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly loading?: boolean;
    readonly onPress: () => void;
    readonly testID?: string;
  };
};

export type SwarmStageDelivery = {
  readonly fromMember: string;
  readonly toMembers: readonly string[];
  readonly fromLabel: string;
  readonly toLabel: string;
  readonly summary: string;
  readonly seqLabel: string;
};

export type SwarmStageHandoffItem = {
  readonly key: string;
  readonly seq: number;
  readonly seqLabel: string;
  readonly fromMember: string;
  readonly toMember?: string;
  readonly summary: string;
  readonly timestampLabel: string;
};

export type SwarmStagePlaybackProps = {
  readonly mode: 'live' | 'replay';
  readonly minSeq?: number;
  readonly atSeq: number;
  readonly maxSeq: number;
  readonly isPlaying: boolean;
  readonly playbackRate: 1 | 2;
  readonly densityBuckets: readonly number[];
  readonly milestoneLabel?: string;
  readonly onTogglePlay: () => void;
  readonly onCycleRate: () => void;
  readonly onJumpToLive: () => void;
  readonly onSeekRatio: (ratio: number) => void;
  readonly onSeekSeq: (seq: number) => void;
};

export type SwarmStageViewLabels = {
  readonly deliveryEmpty: string;
  readonly handoffs: string;
  readonly jumpToLive: string;
  readonly live: string;
  readonly pause: string;
  readonly play: string;
  readonly progress: string;
  readonly replay: string;
  readonly scrubberLabel: string;
  readonly waitingForYou: string;
};

export type SwarmStageViewProps = {
  /** Gates UI-thread Honeycomb playback animations so closed/hidden sheets consume 0 idle GPU/CPU. */
  readonly animate?: boolean;
  readonly clusterLabel: string;
  readonly delivery?: SwarmStageDelivery;
  readonly doneWorkers: number;
  readonly totalWorkers: number;
  readonly blockedWorkers?: number;
  readonly members: readonly SwarmStageMemberItem[];
  readonly recentHandoffs: readonly SwarmStageHandoffItem[];
  readonly pendingDecisions: readonly SwarmStageDecisionItem[];
  readonly playback: SwarmStagePlaybackProps;
  readonly selectedMemberName?: string;
  readonly onSelectMember: (memberName: string) => void;
  readonly renderAvatar: (
    memberName: string,
    options: { readonly isSpotlight: boolean; readonly size: number },
  ) => ReactNode;
  readonly labels: SwarmStageViewLabels;
  readonly testID?: string;
};

export type SwarmBoardSegment = {
  readonly kind: 'text' | 'mention';
  readonly offset: number;
  readonly text: string;
};

export type SwarmBoardMarkerBadge = {
  readonly key: string;
  readonly label: string;
  readonly tone: 'positive' | 'warning';
};

export type SwarmBoardArtifactChip = {
  readonly id: string;
  readonly label: string;
};

export type SwarmBoardFilterOption = {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly testID?: string;
};

export type SwarmBoardMentionTarget = {
  readonly name: string;
  readonly onPress: () => void;
};

export type SwarmBoardMetaLine = {
  readonly id: string;
  readonly text: string;
};

export type SwarmBoardPostItem = {
  readonly seq: number;
  readonly seqLabel: string;
  readonly authorLabel: string;
  readonly isUser?: boolean;
  readonly charCount: number;
  readonly expandLabel?: string;
  readonly timestampLabel: string;
  readonly segments: readonly SwarmBoardSegment[];
  readonly markers: readonly SwarmBoardMarkerBadge[];
  readonly artifacts?: readonly SwarmBoardArtifactChip[];
  readonly metaLines?: readonly SwarmBoardMetaLine[];
  readonly isExpanded: boolean;
  readonly onToggleExpand: () => void;
  readonly renderAvatar: (size: number) => ReactNode;
  readonly testID?: string;
};

export type SwarmBoardViewProps = {
  readonly collapseLabel: string;
  readonly detailsLabel: string;
  readonly emptyLabel: string;
  readonly filters: readonly SwarmBoardFilterOption[];
  readonly mentionTargets?: readonly SwarmBoardMentionTarget[];
  readonly pendingDecisions?: readonly SwarmStageDecisionItem[];
  readonly posts: readonly SwarmBoardPostItem[];
  readonly steerLabel?: string;
  readonly waitingLabel?: string;
  readonly testID?: string;
};

export type SwarmBoardDockProps = {
  readonly accessibilityLabel: string;
  readonly status: SwarmVisualStatus;
  readonly statusLabel: string;
  readonly doneWorkers: number;
  readonly totalWorkers: number;
  readonly blockedWorkers?: number;
  readonly onOpenAudit: () => void;
  readonly stopAction?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly loading?: boolean;
    readonly onPress: () => void;
    readonly testID?: string;
  };
  readonly testID?: string;
};

export type SwarmAuditMemberItem = {
  readonly name: string;
  readonly roleLabel: string;
  readonly status: SwarmMemberVisualStatus;
  readonly statusLabel: string;
  readonly statsText: string;
  readonly renderAvatar: (size: number) => ReactNode;
};

export type SwarmAuditDecisionItem = {
  readonly id: string;
  readonly memberLabel: string;
  readonly kindLabel: string;
  readonly statusLabel: string;
  readonly statusTone: 'warning' | 'positive' | 'neutral';
  readonly title: string;
  readonly actionLabel?: string;
  readonly onPress?: () => void;
};

export type SwarmAuditDeliverableItem = {
  readonly id: string;
  readonly seqLabel: string;
  readonly authorLabel: string;
  readonly title: string;
  readonly detail: string;
};

export type SwarmAuditViewProps = {
  readonly goalLabel: string;
  readonly goal: string;
  readonly status: SwarmVisualStatus;
  readonly statusLabel: string;
  readonly doneWorkers: number;
  readonly totalWorkers: number;
  readonly blockedWorkers?: number;
  readonly summaryLabel?: string;
  readonly summary?: string;
  readonly membersLabel: string;
  readonly memberSummaries: readonly SwarmAuditMemberItem[];
  readonly decisionsLabel: string;
  readonly decisionsEmptyLabel: string;
  readonly decisions: readonly SwarmAuditDecisionItem[];
  readonly deliverablesLabel: string;
  readonly deliverablesEmptyLabel: string;
  readonly deliverables: readonly SwarmAuditDeliverableItem[];
  readonly testID?: string;
};

export type SwarmLaunchTemplateOption = {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly badge: string;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly testID?: string;
};

export type SwarmLaunchWorkerPreview = {
  readonly name: string;
  readonly roleLabel: string;
  readonly contextLabel: string;
  readonly sliceTarget?: string;
  readonly renderAvatar: (size: number) => ReactNode;
};

export type SwarmLaunchCardProps = {
  readonly subtitle: string;
  readonly goalLabel: string;
  readonly goalPlaceholder: string;
  readonly goal: string;
  readonly onChangeGoal: (value: string) => void;
  readonly templatesLabel: string;
  readonly templates: readonly SwarmLaunchTemplateOption[];
  readonly rosterLabel: string;
  readonly workers: readonly SwarmLaunchWorkerPreview[];
  readonly testID?: string;
};
