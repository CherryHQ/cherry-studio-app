export type PendingToolApproval = {
  approvalId: string;
  input: unknown;
  displayName: string;
  toolName?: string;
  canRemember?: boolean;
};

export type ToolApprovalRespondInput = {
  approvalId: string;
  approved: boolean;
  rememberForSession?: true;
};
