import { SwarmAvatarStack } from './swarm-avatar-stack';
import { SwarmCapsule } from './swarm-capsule';
import { SwarmDecisionBanner } from './swarm-decision-banner';
import { SwarmLaunchCard } from './swarm-launch-card';
import { SwarmBoardPost, SwarmOverviewPanel, SwarmRosterRow } from './swarm-workbench-views';

export const Swarm = {
  AvatarStack: SwarmAvatarStack,
  Capsule: SwarmCapsule,
  DecisionBanner: SwarmDecisionBanner,
  OverviewPanel: SwarmOverviewPanel,
  RosterRow: SwarmRosterRow,
  BoardPost: SwarmBoardPost,
  LaunchCard: SwarmLaunchCard,
};

export type {
  SwarmAvatarStackItem,
  SwarmAvatarStackProps,
  SwarmBoardArtifactChip,
  SwarmBoardMarkerBadge,
  SwarmBoardPostProps,
  SwarmBoardSegment,
  SwarmCapsuleProps,
  SwarmDecisionBannerProps,
  SwarmLaunchCardProps,
  SwarmLaunchTemplateOption,
  SwarmLaunchWorkerPreview,
  SwarmMemberVisualStatus,
  SwarmOverviewArtifactItem,
  SwarmOverviewDecisionItem,
  SwarmOverviewPanelProps,
  SwarmOverviewStat,
  SwarmRosterRowProps,
  SwarmVisualStatus,
} from './swarm.types';
