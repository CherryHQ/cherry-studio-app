import type { TextKey } from '@/frontend/i18n';
import { type AgentErrorView, AgentProtocolError } from '@/shared/contracts/agent';

export class ParallelSshSendError extends Error {
  override readonly name = 'ParallelSshSendError';
}

/**
 * Submission rejections the composer can explain. The protocol `message` is
 * diagnostic text for logs; the label always comes from the closed `code`.
 * Codes absent here fall through to shared composer feedback.
 */
const SEND_ERROR_LABEL_KEYS: Partial<Record<AgentErrorView['code'], TextKey>> = {
  AGENT_NOT_FOUND: 'chat.input.sendError.agentNotFound',
  AGENT_MODEL_NOT_CONFIGURED: 'chat.input.sendError.modelNotConfigured',
  ATTACHMENT_INVALID: 'chat.input.attachmentsRejected',
  ATTACHMENT_NO_TEXT: 'chat.input.attachmentNoText',
  ATTACHMENT_METADATA_MISMATCH: 'chat.input.attachmentUnavailable',
  ATTACHMENT_UNAVAILABLE: 'chat.input.attachmentUnavailable',
  CAPABILITY_UNSUPPORTED: 'chat.input.sendError.unsupported',
  EXECUTION_UNAVAILABLE: 'chat.input.sendError.executionUnavailable',
  INTERRUPTED: 'chat.errorPart.interrupted.message',
  SESSION_BUSY: 'chat.input.sendError.sessionBusy',
  SESSION_RECOVERY_FAILED: 'chat.runtime.sessionRecoveryFailed',
  MESSAGE_CONFLICT: 'chat.messageActions.editConflict',
  SESSION_NOT_FOUND: 'chat.input.sendError.sessionNotFound',
  TOOL_CALLING_UNSUPPORTED: 'chat.input.sendError.toolCallingUnsupported',
};

export function getSendErrorLabelKey(error: unknown): TextKey | undefined {
  if (error instanceof ParallelSshSendError) return 'chat.input.sendError.sshParallelUnsupported';
  if (!(error instanceof AgentProtocolError)) {
    return undefined;
  }
  return getSendErrorCodeLabelKey(error.view.code);
}

export function getSendErrorCodeLabelKey(code: string | undefined): TextKey | undefined {
  return code && Object.hasOwn(SEND_ERROR_LABEL_KEYS, code)
    ? SEND_ERROR_LABEL_KEYS[code as AgentErrorView['code']]
    : undefined;
}
