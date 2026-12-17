import { getSingleRouteParam } from '@/frontend/utils/routeParams';

export type SshAgentChatTarget = {
  profileId?: string;
  engineId?: string;
  sessionId?: string;
};

export type SshAgentChatRouteParams = { [Key in keyof SshAgentChatTarget]?: string | string[] };

export function parseSshAgentChatRoute(params: SshAgentChatRouteParams): SshAgentChatTarget {
  return {
    profileId: getSingleRouteParam(params.profileId),
    engineId: getSingleRouteParam(params.engineId),
    sessionId: getSingleRouteParam(params.sessionId),
  };
}

export const sshAgentChatHref = (target: SshAgentChatTarget) => ({
  pathname: '/ssh-agent' as const,
  params: target,
});
