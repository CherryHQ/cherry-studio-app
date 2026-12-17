import type {
  BackgroundReplyContent,
  BackgroundReplyPhase,
} from '@/shared/backgroundActivity/chatReply';
import type {
  AgentMessageView,
  AgentUserAnswers,
  AgentUserQuestions,
} from '@/shared/contracts/agent';

export type BackgroundReplyInteraction =
  | {
      kind: 'approval';
      id: string;
      title: string;
      /** Health sharing must be confirmed in the app, where its recipient is disclosed. */
      requiresApp?: boolean;
      respond(decision: 'approve' | 'deny'): Promise<void>;
    }
  | {
      kind: 'question';
      id: string;
      question: AgentUserQuestions;
      respond(answer: AgentUserAnswers): Promise<void>;
    };

// The feature contract lives in shared so the service and activity
// registration agree on props; these re-exports keep the service-local import
// surface stable.
export type {
  BackgroundReplyActivityProps,
  BackgroundReplyContent,
  BackgroundReplyPhase,
} from '@/shared/backgroundActivity/chatReply';

export type BackgroundReplyOutcome = Extract<
  BackgroundReplyPhase,
  'cancelled' | 'completed' | 'failed'
>;

export type BackgroundReplyMessage = Pick<AgentMessageView, 'parts'>;

export type BackgroundReplyUpdateOptions = {
  deferPreview?: boolean;
};

/**
 * Capability handle for one reply generation. Calls never throw, and handles
 * superseded by a newer generation become no-ops.
 */
export type BackgroundReplyTurn = {
  setInteraction(interaction: BackgroundReplyInteraction | undefined): void;
  updateContent(content: BackgroundReplyContent): void;
  awaitApproval: (
    message?: BackgroundReplyMessage,
    reason?: 'question',
    requestId?: string,
  ) => void;
  /** Shows terminal content immediately; resolves when final surface/notice delivery settles. */
  finish: (
    outcome: BackgroundReplyOutcome,
    options?: { waitFor?: Promise<unknown> },
  ) => void | Promise<void>;
  /** Removes the surface without terminal content or a notice; the work continues elsewhere. */
  retire: () => void;
  update: (message: BackgroundReplyMessage, options?: BackgroundReplyUpdateOptions) => void;
};

export type BackgroundReplyTurnInput = {
  connectionId?: string;
  sshProfileId?: string;
  agentId: string;
  agentName: string;
  sessionId: string;
  sessionTitle: string;
  onInterrupt?: (reason: Error) => void | Promise<void>;
};

export type BackgroundReplyLifecycle = {
  /** Opens preparation's surface. The returned callback cancels only an unadmitted preparation. */
  prepareSession: (sessionId: string) => () => void;
  clearSession: (sessionId: string) => void;
  startTurn: (input: BackgroundReplyTurnInput) => BackgroundReplyTurn;
  updateSessionTitle: (sessionId: string, title: string, connectionId?: string) => void;
};
