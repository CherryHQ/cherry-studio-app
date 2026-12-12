import {
  type ActionApprovalChoice,
  type ActionApprovalPolicy,
  type ActionApprovalSettings,
  type ActionRisk,
  type ActionRiskLevel,
  type ActionRunProvenance,
  decideActionApproval,
} from '@/shared/utils/actionRiskPolicy';

type ApprovalScope = Readonly<{ actionKind: string; scopeKey: string }>;

type ActionApproval = ActionApprovalPolicy & {
  grantedForTask: boolean;
  /** Records a task grant only after the caller has revalidated the approved target. */
  record(choice: ActionApprovalChoice): void;
};

/** One gate belongs to one task. Grants never outlive that task or its run policy. */
export class ActionApprovalGate {
  private readonly grants = new Map<string, { level: ActionRiskLevel; requiresAsk: boolean }>();

  constructor(
    private readonly provenance: ActionRunProvenance,
    private readonly settings: ActionApprovalSettings = {},
  ) {}

  evaluate(risk: ActionRisk, scope: ApprovalScope): ActionApproval {
    const policy = decideActionApproval(risk, this.provenance, this.settings);
    const key = JSON.stringify([scope.actionKind, scope.scopeKey]);
    const grant = this.grants.get(key);
    const requiresAsk = risk.requiresAsk === true;
    const grantedForTask =
      policy.allowTaskWide && grant?.level === risk.level && grant.requiresAsk === requiresAsk;
    return {
      ...policy,
      grantedForTask,
      decision: grantedForTask ? 'allow' : policy.decision,
      record: (choice) => {
        if (policy.allowTaskWide && choice === 'task')
          this.grants.set(key, { level: risk.level, requiresAsk });
      },
    };
  }

  clear() {
    this.grants.clear();
  }
}
