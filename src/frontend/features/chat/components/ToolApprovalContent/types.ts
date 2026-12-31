import type { ConversationInteraction } from '@/frontend/appShell/conversation';

export type PendingToolApproval = {
  approvalId: string;
  input: unknown;
  displayName: string;
  mcp?: ConversationInteraction['localMcp'] & { serverName: string };
  toolName?: string;
  canRemember?: boolean;
};

export type ToolApprovalRespondInput = {
  approvalId: string;
  approved: boolean;
  rememberForSession?: true;
};
