import type { AgentProtocol } from '@/shared/contracts/agent';
import type { RemoteAgentModule } from '@/shared/contracts/remoteAgent';
import type { SshCodingAgentModule } from '@/shared/contracts/sshCodingAgent';
import type { TeamAgentModule } from '@/shared/contracts/teamAgent';
import type { ApiClient } from '@/shared/data/api/types';

import type { ConversationSource, ConversationSourceRef } from './contracts';
import { ConversationReadError } from './conversationState';
import { createLocalConversationSource } from './local/createLocalConversationSource';
import type { ConversationReadMarks } from './local/localConversationPreview';
import { createRemoteConversationSource } from './remote/createRemoteConversationSource';
import { createSshAgentConversationSource } from './sshAgent/createSshAgentConversationSource';
import { createTeamConversationSource } from './team/createTeamConversationSource';

/** The only source-kind dispatch. Construction never opens a desktop channel. */
export function createConversationSources(input: {
  agent: AgentProtocol;
  remoteAgent: RemoteAgentModule;
  teamAgent: TeamAgentModule;
  sshCodingAgent?: SshCodingAgentModule;
  api: ApiClient;
  readMarks?: ConversationReadMarks;
  onSessionChanged(sessionId: string): void;
}) {
  const local = createLocalConversationSource(input);
  const remoteSources = new Map<string, { source: ConversationSource; users: number }>();
  const lifetime = new AbortController();
  return {
    peek(ref: ConversationSourceRef): ConversationSource | undefined {
      return ref.kind === 'local' && !lifetime.signal.aborted ? local : undefined;
    },
    async open(ref: ConversationSourceRef, signal: AbortSignal) {
      signal.throwIfAborted();
      if (lifetime.signal.aborted)
        throw new ConversationReadError({ code: 'retired', retry: 'none' });
      if (ref.kind === 'local') return { source: local, release() {} };
      if (ref.kind === 'team') {
        const source = createTeamConversationSource(ref.bindingId, input.teamAgent);
        return { source, release: () => source.dispose() };
      }
      if (ref.kind === 'ssh-agent') {
        if (!input.sshCodingAgent)
          throw new ConversationReadError({ code: 'unsupported', retry: 'none' });
        const source = createSshAgentConversationSource(ref.profileId, input.sshCodingAgent);
        return { source, release: () => source.dispose() };
      }
      const remote = await input.remoteAgent.open(
        ref.connectionId,
        AbortSignal.any([signal, lifetime.signal]),
      );
      if (signal.aborted || lifetime.signal.aborted) {
        remote.dispose();
        throw new ConversationReadError({ code: 'cancelled', retry: 'none' });
      }
      let entry = remoteSources.get(remote.scope);
      if (entry) remote.dispose();
      else {
        entry = { source: createRemoteConversationSource(ref.connectionId, remote), users: 0 };
        remoteSources.set(remote.scope, entry);
      }
      const retained = entry;
      retained.users++;
      let released = false;
      return {
        source: retained.source,
        release: () => {
          if (released) return;
          released = true;
          if (--retained.users === 0) {
            remoteSources.delete(remote.scope);
            retained.source.dispose();
          }
        },
      };
    },
    dispose() {
      lifetime.abort();
      local.dispose();
      for (const { source } of remoteSources.values()) source.dispose();
      remoteSources.clear();
    },
  };
}
