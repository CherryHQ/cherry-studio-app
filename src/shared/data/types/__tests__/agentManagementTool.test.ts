import { AgentIdSchema } from '../agent';
import {
  AgentMutationToolResultSchema,
  AgentToolRecordSchema,
  AgentToolTargetSchema,
} from '../agentManagementTool';

const agent = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'Writer',
  mode: 'standard',
  model: 'provider::model',
  modelName: 'Model',
  toolApprovalMode: 'auto',
  updatedAt: '2026-09-22T00:00:00.000Z',
};

test('reads historical tool results without a mode as standard', () => {
  const { mode: _mode, ...historical } = agent;
  expect(AgentToolRecordSchema.parse(historical)).toEqual(agent);
});

test('reads released capability switches without rewriting historical tool results', () => {
  const historical = {
    ...agent,
    instructions: 'Historical instructions remain in the saved disclosure.',
    disabledCapabilities: [
      'agents',
      'calendar',
      'fileLibrary',
      'image',
      'location',
      'web',
      'health',
      'reminders',
    ],
  };
  const stored = JSON.stringify(historical);
  expect(AgentToolRecordSchema.parse(historical)).toEqual(agent);
  expect(JSON.stringify(historical)).toBe(stored);
});

test('renders saved-Agent receipts with identity documents without exposing them in card metadata', () => {
  const result = {
    status: 'updated',
    agent,
    soul: { key: 'soul', content: 'A private persona', version: 'soul-version', truncated: false },
    user: {
      key: 'user',
      content: 'Private user background',
      version: 'user-version',
      truncated: false,
    },
    contextRefreshed: false,
  };
  expect(AgentMutationToolResultSchema.parse(result)).toEqual({ status: 'updated', agent });
  expect(result.user.content).toBe('Private user background');
});

test('emits model and reads historical mutation results without rewriting their payloads', () => {
  expect(AgentToolRecordSchema.parse(JSON.parse(JSON.stringify(agent)))).toEqual(agent);
  const { model, ...fields } = agent;
  const historical = { status: 'created', agent: { ...fields, modelId: model } };
  const stored = JSON.stringify(historical);
  expect(AgentMutationToolResultSchema.parse(historical)).toEqual({ status: 'created', agent });
  expect(JSON.stringify(historical)).toBe(stored);
  expect(AgentToolRecordSchema.safeParse(historical.agent).success).toBe(false);
});

test('keeps a cleared model in current and historical mutation results', () => {
  const { model: _model, ...fields } = agent;
  for (const assignment of [{ model: null }, { modelId: null }]) {
    expect(
      AgentMutationToolResultSchema.parse({
        status: 'updated',
        agent: { ...fields, ...assignment },
      }),
    ).toEqual({ status: 'updated', agent: { ...fields, model: null } });
  }
});

test('accepts valid UUID v4, v5, and v7 agent ids and rejects non-UUID strings', () => {
  for (const validId of [
    '00000000-0000-4000-8000-000000000001',
    '77ccd98a-be02-527c-9a41-866f76604a76',
    '01950000-0000-7000-8000-000000000001',
  ]) {
    expect(AgentIdSchema.safeParse(validId).success).toBe(true);
    expect(AgentToolTargetSchema.safeParse(validId).success).toBe(true);
  }
  expect(AgentToolTargetSchema.safeParse('current').success).toBe(true);
  expect(AgentIdSchema.safeParse('not-a-uuid').success).toBe(false);
  expect(AgentToolTargetSchema.safeParse('not-a-uuid').success).toBe(false);
});
