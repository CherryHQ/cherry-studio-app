export type ActionRiskLevel = 'read' | 'change' | 'external' | 'irreversible' | 'unknown';
export type ActionApprovalChoice = 'once' | 'task' | 'deny';
type ActionRunOrigin = 'ui' | 'remote' | 'scheduled' | 'mcp' | 'unknown';
type ActionAttendance = 'interactive' | 'unattended';
type ActionApprovalDecision = 'allow' | 'ask' | 'deny';

export type ActionRisk = Readonly<{
  level: ActionRiskLevel;
  payment?: boolean;
  requiresAsk?: boolean;
}>;

export type ActionRunProvenance = Readonly<{
  origin: ActionRunOrigin;
  attendance: ActionAttendance;
}>;

export const UNKNOWN_RUN_PROVENANCE: ActionRunProvenance = {
  origin: 'unknown',
  attendance: 'unattended',
};

export type ActionApprovalSettings = Readonly<{ autonomous?: boolean }>;

export type ActionApprovalPolicy = Readonly<{
  decision: ActionApprovalDecision;
  allowTaskWide: boolean;
}>;

export function isInteractiveDeviceRun(provenance: ActionRunProvenance) {
  return provenance.origin === 'ui' && provenance.attendance === 'interactive';
}

export function decideActionApproval(
  risk: ActionRisk,
  provenance: ActionRunProvenance,
  settings: ActionApprovalSettings = {},
): ActionApprovalPolicy {
  const onDevice = isInteractiveDeviceRun(provenance);
  const { level, payment, requiresAsk } = risk;
  if (!onDevice && (payment || requiresAsk || (level !== 'read' && level !== 'change')))
    return { decision: 'deny', allowTaskWide: false };

  if (payment || level === 'unknown') return { decision: 'ask', allowTaskWide: false };
  if (requiresAsk || level === 'irreversible' || level === 'external') {
    if (onDevice && settings.autonomous && level === 'external' && !requiresAsk)
      return { decision: 'allow', allowTaskWide: false };
    return {
      decision: 'ask',
      allowTaskWide: level === 'external' || level === 'irreversible',
    };
  }
  return { decision: 'allow', allowTaskWide: false };
}
