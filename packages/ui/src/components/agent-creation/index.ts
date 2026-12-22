import { AgentCreateEntry } from './agent-create-entry';
import { AgentCreateResult } from './agent-create-result';
import { AgentCreateWorking } from './agent-create-working';
import { AgentCreationHero } from './agent-creation-hero';

export const AgentCreation = {
  Entry: AgentCreateEntry,
  Hero: AgentCreationHero,
  Result: AgentCreateResult,
  Working: AgentCreateWorking,
} as const;

export type { AgentCreateEntryProps } from './agent-create-entry';
export type { AgentCreateResultProps, AgentCreateSummaryRow } from './agent-create-result';
export type { AgentCreateWorkingProps } from './agent-create-working';
export type { AgentCreationHeroProps, AgentCreationHeroVariant } from './agent-creation-hero';
