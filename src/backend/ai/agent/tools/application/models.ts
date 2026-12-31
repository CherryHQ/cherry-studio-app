import * as z from 'zod';

import { CLOUD_PROVIDER_ID, cloudModelUnavailable } from '@/shared/contracts/cloud';
import { isEnterpriseProfile } from '@/shared/data/activeProfile';
import type { PaintingModelListItem } from '@/shared/data/api/schemas/models';
import type { Agent } from '@/shared/data/types/agent';
import { MODEL_CAPABILITY, isUniqueModelId, type UniqueModelId } from '@/shared/data/types/model';
import { supportsChatImageInput } from '@/shared/utils/modelCapabilities';
import {
  cloudUseForModel,
  getChatModelPurpose,
  selectableForPurpose,
} from '@/shared/utils/modelPurpose';

import {
  type ApplicationContext,
  appTool,
  ApplicationToolError,
  current,
  identifier,
  page,
} from './tool';

const purposeSchema = z.enum(['chat', 'default', 'translate', 'naming', 'painting']);
type Purpose = z.infer<typeof purposeSchema>;
const list = z.strictObject({
  purpose: purposeSchema.optional(),
  agent_id: identifier.optional(),
  query: identifier.optional(),
  provider_id: identifier.optional(),
  vision: z.boolean().optional(),
  tools: z.boolean().optional(),
  ...page,
});
const providers = z.strictObject({
  query: identifier.optional(),
  enabled: z.boolean().optional(),
  ...page,
});
function slicePage<T>(rows: T[], input: { cursor?: string; limit?: number }) {
  const index = Number(input.cursor ?? 0);
  if (!Number.isSafeInteger(index) || index < 0)
    throw new ApplicationToolError('invalid_cursor', 'Use the previous next_cursor.');
  const end = index + (input.limit ?? 10);
  return {
    items: rows.slice(index, end),
    total: rows.length,
    next_cursor: end < rows.length ? String(end) : null,
  };
}
function matches(text: string, query?: string) {
  const lower = text.toLowerCase();
  return (
    !query ||
    query
      .toLowerCase()
      .split(/\s+/)
      .every((term) => lower.includes(term))
  );
}

async function candidates(
  ctx: ApplicationContext,
  input: z.infer<typeof list>,
  agent?: Agent,
  id?: UniqueModelId,
) {
  const { services } = ctx;
  const purpose = input.purpose ?? 'chat';
  const selection = purpose === 'chat' && agent ? getChatModelPurpose(agent.mode) : purpose;
  const [models, enabled] = await Promise.all([
    services.models.list({ enabled: true, providerId: input.provider_id, id }),
    services.providers.list({ enabled: true }),
  ]);
  const names = new Map(
    enabled
      .filter(
        (p) => p.isEnabled && (purpose !== 'naming' || !p.authMethods?.includes('external-cli')),
      )
      .map((p) => [p.id, p.name]),
  );
  const ids = new Set(names.keys());
  const local = models.filter(
    (model) =>
      selectableForPurpose(model, ids, selection) &&
      (!agent?.allowedModelIds || agent.allowedModelIds.includes(model.id)) &&
      (!input.vision || supportsChatImageInput(model)) &&
      (!input.tools || model.capabilities.includes(MODEL_CAPABILITY.FUNCTION_CALL)) &&
      matches([model.name, model.id, names.get(model.providerId)].join(' '), input.query),
  );
  const supported: PaintingModelListItem[] =
    purpose === 'painting'
      ? await services.support.forPainting(local)
      : await services.support.filter(local);
  const cloud =
    local.some((model) => model.providerId === CLOUD_PROVIDER_ID) && !isEnterpriseProfile()
      ? services.cloud.getState()
      : undefined;
  const choices = new Map(supported.map((model) => [model.id, model]));
  return local.map((model) => {
    const option = choices.get(model.id);
    const reason = !option
      ? 'unsupported'
      : (option.paintingIssue ??
        (model.providerId === CLOUD_PROVIDER_ID
          ? cloud
            ? cloudModelUnavailable(
                cloud,
                model.modelId,
                cloudUseForModel(selection, model.modelId),
              )
            : 'unavailable'
          : undefined));
    return {
      id: model.id,
      name: model.name,
      provider: names.get(model.providerId) ?? model.providerId,
      selectable: !reason,
      reason: reason ?? null,
      vision: supportsChatImageInput(model),
      tools: model.capabilities.includes(MODEL_CAPABILITY.FUNCTION_CALL),
    };
  });
}

export async function requireModel(
  ctx: ApplicationContext,
  id: string,
  purpose: Purpose,
  agent?: Agent,
) {
  if (
    !isUniqueModelId(id) ||
    !(await candidates(ctx, { purpose }, agent, id)).some((row) => row.id === id && row.selectable)
  ) {
    throw new ApplicationToolError(
      'model_unavailable',
      'Choose an exact selectable provider::model ID from model_list for this purpose.',
    );
  }
  return id;
}

export function createModelTools(ctx: ApplicationContext) {
  return [
    appTool(
      'model_list',
      'Find installed Cherry models for a purpose, optionally requiring both vision and tools. Chat defaults to the current Agent. Only use selectable IDs; no connectivity test.',
      list,
      async (input) => {
        const agent =
          (input.purpose ?? 'chat') === 'chat'
            ? await ctx.services.agents.getById(current(input.agent_id, ctx.agentId))
            : undefined;
        const rows = await candidates(ctx, input, agent);
        const valid = rows.filter((row) => row.selectable);
        const result = slicePage(
          input.query ? [...valid, ...rows.filter((row) => !row.selectable)] : valid,
          input,
        );
        return {
          status: input.query && valid.length > 1 ? 'choose' : 'ok',
          ...result,
          selectable_count: valid.length,
          checked_at: new Date().toISOString(),
          connection_tested: false,
        };
      },
    ),
    appTool(
      'provider_list',
      'List local model providers and configuration issues. No secrets, URLs or connection test.',
      providers,
      async (input) => {
        const rows = await ctx.services.providers.list({ enabled: input.enabled });
        const result = slicePage(
          rows.filter((row) => matches(row.name + ' ' + row.id, input.query)),
          input,
        );
        const items = await Promise.all(
          result.items.map(async ({ id, name, isEnabled }) => {
            const status = await ctx.services.providerStatus(id).catch(() => null);
            return {
              id,
              name,
              enabled: isEnabled,
              configuration: status ? (status.issue ?? 'configured') : 'unknown',
              has_models: status?.hasModels ?? null,
            };
          }),
        );
        return { status: 'ok', ...result, items, connection_tested: false };
      },
    ),
  ];
}
