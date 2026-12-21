import type { CherryIpState } from '@cherrystudio/cherry-avatar';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import type { Agent } from '@/shared/data/types/agent';

import type { HeaderToolbarAction } from '../../components/HeaderAction';

export type MainHeaderViewProps = {
  agent?: Pick<Agent, 'name'> &
    Partial<Pick<Agent, 'avatar' | 'avatarUri' | 'avatarMotionUri' | 'avatarMotionFrameStyle'>> & {
      emoji?: string;
      isCloud?: boolean;
    };
  agentActivity?: CherryIpState;
  blurTarget: RefObject<ViewInstance | null>;
  hidden?: boolean;
  selection?: { selectedCount: number; onExit(): void };
  onNewChat?: () => void;
  onAgentPress?: () => void;
  onAgentSwitch?: () => void;
  actions?: readonly HeaderToolbarAction[];
};
