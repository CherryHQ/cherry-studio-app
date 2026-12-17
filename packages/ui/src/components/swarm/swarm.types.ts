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

export type SwarmOverviewStat = {
  readonly key: string;
  readonly label: string;
  readonly value: string;
};

export type SwarmOverviewDecisionItem = {
  readonly id: string;
  readonly memberLabel: string;
  readonly title: string;
  readonly kindLabel: string;
  readonly actionLabel?: string;
  readonly onPress?: () => void;
};

export type SwarmOverviewArtifactItem = {
  readonly id: string;
  readonly label: string;
  readonly producerLabel: string;
  readonly summary?: string;
};

export type SwarmOverviewPanelProps = {
  readonly goalLabel: string;
  readonly goal: string;
  readonly status: SwarmVisualStatus;
  readonly statusLabel: string;
  readonly progressRatio: number;
  readonly stats: readonly SwarmOverviewStat[];
  readonly summaryLabel?: string;
  readonly summary?: string;
  readonly decisionsLabel?: string;
  readonly decisions?: readonly SwarmOverviewDecisionItem[];
  readonly artifactsLabel?: string;
  readonly artifacts?: readonly SwarmOverviewArtifactItem[];
  readonly testID?: string;
};

export type SwarmRosterRowProps = {
  readonly divided?: boolean;
  readonly name: string;
  readonly roleLabel: string;
  readonly status: SwarmMemberVisualStatus;
  readonly statusLabel: string;
  readonly contextLabel: string;
  readonly modelLabel?: string;
  readonly brief: string;
  readonly statusNote?: string;
  readonly unreadLabel?: string;
  readonly pendingLabel?: string;
  readonly renderAvatar: (size: number) => ReactNode;
  readonly stopAction?: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly loading?: boolean;
    readonly onPress: () => void;
    readonly testID?: string;
  };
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

export type SwarmBoardPostProps = {
  readonly divided?: boolean;
  readonly seqLabel: string;
  readonly authorLabel: string;
  readonly timestampLabel: string;
  readonly segments: readonly SwarmBoardSegment[];
  readonly markers: readonly SwarmBoardMarkerBadge[];
  readonly artifacts?: readonly SwarmBoardArtifactChip[];
  readonly renderAvatar: (size: number) => ReactNode;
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
