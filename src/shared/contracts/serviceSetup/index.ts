import * as z from 'zod';

import type { PluginCatalogEntry } from '../../data/types/plugin';
import type { McpOAuthAttempt } from '../mcp';
import type { ProviderAccountCapabilities } from '../providerAccounts';

// Only public selection data may cross the tool, approval and restart boundaries.
export const ServiceChoiceSchema = z
  .strictObject({
    kind: z.enum(['provider', 'plugin', 'mcp']),
    target: z.string().trim().min(1).optional(),
    model_id: z.string().trim().min(1).optional(),
  })
  .refine((value) => !value.model_id || (value.kind === 'provider' && !!value.target));
export type ServiceChoice = z.infer<typeof ServiceChoiceSchema>;

export const ServicePlanSchema = z.strictObject({
  sessionId: z.string().min(1),
  profileId: z.string().min(1),
  kind: z.enum(['provider', 'plugin', 'mcp']),
  target: z.string().min(1),
  modelId: z.string().optional(),
  destination: z.string(),
  name: z.string(),
  revision: z.string().optional(),
});
export type ServicePlan = z.infer<typeof ServicePlanSchema>;
export type ServiceApproval = { approvalId: string; plan: ServicePlan };

export type ServiceStep =
  | { type: 'ready' }
  | { type: 'model-unavailable'; reason: 'disabled' | 'missing' }
  | {
      type: 'provider';
      signIn: boolean;
      capabilities: ProviderAccountCapabilities;
      key: boolean;
      keyUrl?: string;
      authorized: boolean;
      localCatalog?: boolean;
    }
  | { type: 'plugin'; entry: PluginCatalogEntry }
  | { type: 'enable-plugin'; entry: PluginCatalogEntry; serverId: string; revision: string }
  | { type: 'mcp'; canAuthorize: boolean; renewal?: 'oauth' | 'headers' };

// Native callers only. No credential-bearing operation is exported to the Agent.
export interface ServiceSetupModule {
  inspect(approval: ServiceApproval): Promise<ServiceStep>;
  prepareSignIn(approval: ServiceApproval, signal: AbortSignal): Promise<{ id: string }>;
  configureProvider(
    approval: ServiceApproval,
    signal: AbortSignal,
    key?: string,
  ): Promise<void | 'model-unavailable'>;
  connectMcp(
    approval: ServiceApproval,
    signal: AbortSignal,
    credential?: { type: 'bearer' | 'headers'; value: string },
  ): Promise<void>;
  enablePlugin(approval: ServiceApproval, signal: AbortSignal): Promise<void>;
  beginMcpLogin(approval: ServiceApproval, signal: AbortSignal): Promise<McpOAuthAttempt>;
}
