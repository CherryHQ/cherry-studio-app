import { SwarmAuditView } from './swarm-audit-view';
import { SwarmAvatarStack } from './swarm-avatar-stack';
import { SwarmBoardView } from './swarm-board-view';
import { SwarmCapsule } from './swarm-capsule';
import { SwarmDecisionBanner } from './swarm-decision-banner';
import { SwarmLaunchCard } from './swarm-launch-card';
import { SwarmStageView } from './swarm-stage-view';

export const Swarm = {
  AuditView: SwarmAuditView,
  AvatarStack: SwarmAvatarStack,
  BoardView: SwarmBoardView,
  Capsule: SwarmCapsule,
  DecisionBanner: SwarmDecisionBanner,
  LaunchCard: SwarmLaunchCard,
  StageView: SwarmStageView,
};

export type {
  SwarmAuditDecisionItem,
  SwarmAuditDeliverableItem,
  SwarmAuditMemberItem,
  SwarmAuditStat,
  SwarmAuditViewProps,
  SwarmAvatarStackItem,
  SwarmAvatarStackProps,
  SwarmBoardArtifactChip,
  SwarmBoardFilterOption,
  SwarmBoardMarkerBadge,
  SwarmBoardMentionTarget,
  SwarmBoardMetaLine,
  SwarmBoardPostItem,
  SwarmBoardSegment,
  SwarmBoardViewProps,
  SwarmCapsuleProps,
  SwarmDecisionBannerProps,
  SwarmLaunchCardProps,
  SwarmLaunchTemplateOption,
  SwarmLaunchWorkerPreview,
  SwarmMemberVisualStatus,
  SwarmStageDecisionItem,
  SwarmStageDelivery,
  SwarmStageMemberItem,
  SwarmStagePlaybackProps,
  SwarmStageViewLabels,
  SwarmStageViewProps,
  SwarmVisualStatus,
} from './swarm.types';
