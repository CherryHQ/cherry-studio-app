import type { AgentProtocol } from '@/shared/contracts/agent';
import type { RemoteAgentModule } from '@/shared/contracts/remoteAgent';
import type { TeamAgentModule } from '@/shared/contracts/teamAgent';
import type { ApiClient } from '@/shared/data/api/types';

import type { ConversationSource, ConversationSourceRef } from './contracts';
import { ConversationReadError } from './conversationState';
import { createLocalConversationSource } from './local/createLocalConversationSource';
import type { ConversationReadMarks } from './local/localConversationPreview';
import { createRemoteConversationSource } from './remote/createRemoteConversationSource';
import { createTeamConversationSource } from './team/createTeamConversationSource';

/** The only source-kind dispatch. Construction never opens a desktop channel. */
export function createConversationSources(input: {
  agent: AgentProtocol;
  remoteAgent: RemoteAgentModule;
  teamAgent: TeamAgentModule;
  api: ApiClient;
  readMarks?: ConversationReadMarks;
  onSessionChanged(sessionId: string): void;
}) {
  const local = createLocalConversationSource(input);
  const remoteSources = new Map<string, { source: ConversationSource; users: number }>();
  const sourceListeners = new Set<() => void>();
  const notifySources = () => {
    for (const listener of sourceListeners) listener();
  };
  const lifetime = new AbortController();
  return {
    subscribe(listener: () => void) {
      sourceListeners.add(listener);
      return () => {
        sourceListeners.delete(listener);
      };
    },
    peek(ref: ConversationSourceRef): ConversationSource | undefined {
      if (lifetime.signal.aborted) return undefined;
      return ref.kind === 'local' ? local : undefined;
    },
    /**
     * Read-only lookup for an already-retained, non-retired desktop source (e.g. sidebar search
     * capability checks). Callers must not pass this into `ConversationSourceBoundary` as an
     * unretained substitute for `open()`.
     */
    peekOpenDesktop(connectionId: string): ConversationSource | undefined {
      if (lifetime.signal.aborted) return undefined;
      const entries = [...remoteSources.values()];
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const { source } = entries[index]!;
        if (source.ref.kind !== 'desktop' || source.ref.connectionId !== connectionId) continue;
        const { availability } = source.state.getSnapshot();
        if (availability.state === 'disabled' && availability.reason === 'retired') continue;
        return source;
      }
      return undefined;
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
      const remote = await input.remoteAgent.open(
        ref.connectionId,
        AbortSignal.any([signal, lifetime.signal]),
      );
      if (signal.aborted || lifetime.signal.aborted) {
        remote.dispose();
        throw new ConversationReadError({ code: 'cancelled', retry: 'none' });
      }
      let entry = remoteSources.get(remote.scope);
      let created = false;
      if (entry) remote.dispose();
      else {
        entry = { source: createRemoteConversationSource(ref.connectionId, remote), users: 0 };
        remoteSources.set(remote.scope, entry);
        created = true;
      }
      const retained = entry;
      retained.users++;
      if (created) notifySources();
      let released = false;
      return {
        source: retained.source,
        release: () => {
          if (released) return;
          released = true;
          if (--retained.users === 0) {
            remoteSources.delete(remote.scope);
            retained.source.dispose();
            notifySources();
          }
        },
      };
    },
    dispose() {
      lifetime.abort();
      local.dispose();
      for (const { source } of remoteSources.values()) source.dispose();
      remoteSources.clear();
      sourceListeners.clear();
    },
  };
}
