import { defineDoc } from '@earendil-works/pi-durable';

/** Per-input failed tool groups. Keep the released document identity; legacy counters are unused. */
export const PiToolBudget = defineDoc<{
  inputId: number;
  failedGroups: string[];
  webFailureGroups?: string[];
  webFailureGroupsInputId?: number;
}>({
  kind: 'cherry.tool-budget',
  version: 1,
  scope: 'conversation',
  checkpointWhen: () => true,
  history: 'latest',
  fork: 'current',
  initial: () => ({ inputId: 0, failedGroups: [] }),
});
