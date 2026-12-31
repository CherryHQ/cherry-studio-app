import {
  AppStatePolicy,
  BaseService,
  DependsOn,
  Injectable,
  Phase,
  ServicePhase,
} from '@/backend/core/lifecycle';
import type { BackgroundReplyLifecycle } from '@/backend/services/backgroundReply';
import type { AgentSkillWorkflow } from '@/backend/services/skills';
import type { AgentEvent, AgentProtocol } from '@/shared/contracts/agent';
import { loggerService } from '@/shared/core/logger/LoggerService';

import type { AgentRuntime } from '../runtime';
import type { AgentSessionStore } from '../sessionStore/AgentSessionStore';
import type { MobileAgentHostPorts } from './agentHostTypes';
import { DurableAgentHost } from './DurableAgentHost';

export type { MobileAgentHostNaming, MobileAgentHostPorts } from './agentHostTypes';

const logger = loggerService.withContext('MobileAgentHost');

/** App lifetime and composition over business intents. The only production loop belongs to Pi. */
@Injectable('MobileAgentHost')
@ServicePhase(Phase.PostReady)
@DependsOn(['AgentSessionStore', 'AgentHostDependencies', 'BackgroundReplyRuntime', 'AgentRuntime'])
@AppStatePolicy('continue')
export class MobileAgentHost extends BaseService implements AgentProtocol {
  private readonly host: DurableAgentHost;

  constructor(
    store: AgentSessionStore,
    ports: MobileAgentHostPorts,
    background: BackgroundReplyLifecycle,
    runtime: AgentRuntime,
  ) {
    super();
    if (!runtime.conversations) throw new Error('The local Agent requires a persistent runtime.');
    this.host = new DurableAgentHost(store, ports, background, runtime.conversations);
  }

  protected override async onInit(signal?: AbortSignal) {
    await this.host.initialize(signal);
    signal?.throwIfAborted();
    this.registerAppStateListener((state) => {
      if (state === 'active')
        void this.host
          .resumeSuspended()
          .catch((error: unknown) =>
            logger.error('Failed to resume durable Agent work', error as Error),
          );
    });
  }

  protected override async onStop() {
    await this.host.close();
  }

  /** Bootstrap supplies the same workflow used by the library UI before accepting turns. */
  configureSkills(workflow: AgentSkillWorkflow): void {
    this.host.configureSkills(workflow);
  }

  hasPendingStorageWork() {
    return this.host.hasPendingStorageWork();
  }

  quiesce() {
    return this.host.quiesce();
  }

  withQuiescedAgent<T>(
    agentId: string,
    operation: () => Promise<{ result: T; trashedSessionIds: readonly string[] }>,
  ): Promise<T> {
    return this.host.withQuiescedAgent(agentId, operation);
  }

  /** Stops spending provider credentials now, as a refused enterprise session requires. */
  interrupt(reason: Error) {
    return this.host.suspend(reason);
  }

  isAccepting = () => this.host.isAccepting();
  subscribeAccepting = (listener: () => void) => this.host.subscribeAccepting(listener);
  getWorkingStorageSize = () => this.host.getWorkingStorageSize();
  clearWorkingStorage = () => this.host.clearWorkingStorage();
  readReasoning: AgentProtocol['readReasoning'] = (input) => this.host.readReasoning(input);
  readToolOutput: AgentProtocol['readToolOutput'] = (input) => this.host.readToolOutput(input);
  get subagents() {
    return this.host.subagents;
  }

  getSessionStatus = (sessionId: string) => this.host.getSessionStatus(sessionId);
  subscribeSessionStatus = (sessionId: string, listener: () => void) =>
    this.host.subscribeSessionStatus(sessionId, listener);
  getSessionStatusIds = () => this.host.getSessionStatusIds();
  subscribeSessionStatuses = (listener: () => void) => this.host.subscribeSessionStatuses(listener);
  startSession: AgentProtocol['startSession'] = (input) => this.host.startSession(input);
  submitMessage: AgentProtocol['submitMessage'] = (input) => this.host.submitMessage(input);
  forkSession: AgentProtocol['forkSession'] = (input) => this.host.forkSession(input);
  retryMessage: AgentProtocol['retryMessage'] = (input) => this.host.retryMessage(input);
  compactContext: AgentProtocol['compactContext'] = (input) => this.host.compactContext(input);
  editUserMessage: AgentProtocol['editUserMessage'] = (input) => this.host.editUserMessage(input);
  editMessage: AgentProtocol['editMessage'] = (input) => this.host.editMessage(input);
  selectMessage: AgentProtocol['selectMessage'] = (input) => this.host.selectMessage(input);
  deleteTurn: AgentProtocol['deleteTurn'] = (input) => this.host.deleteTurn(input);
  renameSessionsForTool: DurableAgentHost['renameSessionsForTool'] = (...args) =>
    this.host.renameSessionsForTool(...args);
  trashSessionForTool: DurableAgentHost['trashSessionForTool'] = (...args) =>
    this.host.trashSessionForTool(...args);

  deleteSession: AgentProtocol['deleteSession'] = (input) => this.host.deleteSession(input);
  renameSession: AgentProtocol['renameSession'] = (input) => this.host.renameSession(input);
  cancelTurn: AgentProtocol['cancelTurn'] = (input) => this.host.cancelTurn(input);
  cancelQueuedInput: AgentProtocol['cancelQueuedInput'] = (input) =>
    this.host.cancelQueuedInput(input);
  steerQueuedInput: AgentProtocol['steerQueuedInput'] = (input) =>
    this.host.steerQueuedInput(input);
  cancelSubmission: AgentProtocol['cancelSubmission'] = (input) =>
    this.host.cancelSubmission(input);
  pendingServiceApproval: DurableAgentHost['pendingServiceApproval'] = (...args) =>
    this.host.pendingServiceApproval(...args);
  respondApproval: AgentProtocol['respondApproval'] = (input) => this.host.respondApproval(input);
  respondQuestion: AgentProtocol['respondQuestion'] = (input) => this.host.respondQuestion(input);
  observeSession = (sessionId: string, listener: (event: AgentEvent) => void) =>
    this.host.observeSession(sessionId, listener);
}
