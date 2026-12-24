import type { SwarmVisualStatus } from '@cherrystudio/ui/components';

import type { Translate } from '@/frontend/i18n';
import type {
  SwarmContextMode,
  SwarmDecisionKind,
  SwarmDecisionStatus,
  SwarmMemberRole,
  SwarmMemberStatus,
  SwarmTemplateId,
} from '@/shared/swarm';

export function getSwarmStatusLabel(status: SwarmVisualStatus, t: Translate): string {
  switch (status) {
    case 'active':
      return t('chat.swarm.status.active');
    case 'blocked':
      return t('chat.swarm.status.blocked');
    case 'completed':
      return t('chat.swarm.status.completed');
    case 'stopped':
      return t('chat.swarm.status.stopped');
    case 'failed':
      return t('chat.swarm.status.failed');
  }
}

export function getSwarmMemberStatusLabel(status: SwarmMemberStatus, t: Translate): string {
  switch (status) {
    case 'working':
      return t('chat.swarm.memberStatus.working');
    case 'waiting':
      return t('chat.swarm.memberStatus.waiting');
    case 'blocked':
      return t('chat.swarm.memberStatus.blocked');
    case 'done':
      return t('chat.swarm.memberStatus.done');
    case 'stopped':
      return t('chat.swarm.memberStatus.stopped');
  }
}

export function getSwarmRoleLabel(role: SwarmMemberRole, t: Translate): string {
  return role === 'coordinator' ? t('chat.swarm.role.coordinator') : t('chat.swarm.role.worker');
}

export function getSwarmContextModeLabel(mode: SwarmContextMode, t: Translate): string {
  return mode === 'fork' ? t('chat.swarm.context.fork') : t('chat.swarm.context.fresh');
}

export function getSwarmDecisionKindLabel(kind: SwarmDecisionKind, t: Translate): string {
  return kind === 'question'
    ? t('chat.swarm.decision.kind.question')
    : t('chat.swarm.decision.kind.approval');
}

export function getSwarmDecisionStatusLabel(
  status: SwarmDecisionStatus,
  t: Translate,
): { readonly label: string; readonly tone: 'warning' | 'positive' | 'neutral' } {
  switch (status) {
    case 'pending':
      return { label: t('chat.swarm.decision.status.pending'), tone: 'warning' };
    case 'resolved':
      return { label: t('chat.swarm.decision.status.resolved'), tone: 'positive' };
    case 'cancelled':
      return { label: t('chat.swarm.decision.status.cancelled'), tone: 'neutral' };
  }
}

export function getSwarmTemplateCopy(templateId: SwarmTemplateId, t: Translate) {
  switch (templateId) {
    case 'deep-research-synthesis':
      return {
        title: t('chat.swarm.template.deepResearch.title'),
        description: t('chat.swarm.template.deepResearch.description'),
        badge: t('chat.swarm.template.deepResearch.badge'),
      };
    case 'red-blue-review':
      return {
        title: t('chat.swarm.template.redBlue.title'),
        description: t('chat.swarm.template.redBlue.description'),
        badge: t('chat.swarm.template.redBlue.badge'),
      };
    case 'parallel-blind-opinions':
      return {
        title: t('chat.swarm.template.blindOpinions.title'),
        description: t('chat.swarm.template.blindOpinions.description'),
        badge: t('chat.swarm.template.blindOpinions.badge'),
      };
  }
}

export function getSwarmRoleKeyLabel(roleLabelKey: string, t: Translate): string {
  switch (roleLabelKey) {
    case 'chat.swarm.role.researcher':
      return t('chat.swarm.role.researcher');
    case 'chat.swarm.role.synthesizer':
      return t('chat.swarm.role.synthesizer');
    case 'chat.swarm.role.builder':
      return t('chat.swarm.role.builder');
    case 'chat.swarm.role.reviewer':
      return t('chat.swarm.role.reviewer');
    case 'chat.swarm.role.analyst':
      return t('chat.swarm.role.analyst');
    default:
      return t('chat.swarm.role.worker');
  }
}

export function formatSwarmBoardTime(timestamp: number): string {
  const date = new Date(timestamp);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}
