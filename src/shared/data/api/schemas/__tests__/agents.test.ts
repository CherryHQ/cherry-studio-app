import { CreateAgentSchema, ListAgentsQuerySchema, UpdateAgentSchema } from '../agents';

describe('agent api schemas', () => {
  test.each([CreateAgentSchema, UpdateAgentSchema])(
    'rejects retired per-Agent capability switches',
    (schema) => {
      expect(schema.safeParse({ name: 'Agent' }).success).toBe(true);
      for (const capability of [
        'health',
        'reminders',
        'agents',
        'fileLibrary',
        'calendar',
        'location',
        'image',
        'web',
      ]) {
        expect(
          schema.safeParse({ name: 'Agent', disabledCapabilities: [capability] }).success,
        ).toBe(false);
      }
    },
  );

  test.each([CreateAgentSchema, UpdateAgentSchema])('accepts only fixed Agent modes', (schema) => {
    for (const mode of ['standard', 'minimal', 'pure']) {
      expect(schema.safeParse({ name: 'Agent', mode }).success).toBe(true);
    }
    expect(schema.safeParse({ name: 'Agent', mode: 'custom' }).success).toBe(false);
  });

  test('an unrelated update does not reset the stored mode', () => {
    expect(UpdateAgentSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
  });

  test.each([CreateAgentSchema, UpdateAgentSchema])(
    'accepts device defaults as UUIDs, omissions, or explicit clears',
    (schema) => {
      const id = '00000000-0000-4000-8000-000000000001';
      for (const field of ['defaultSshProfileId', 'defaultWorkspaceFolderId']) {
        expect(schema.parse({ name: 'Agent', [field]: id })).toMatchObject({ [field]: id });
        expect(schema.parse({ name: 'Agent', [field]: null })).toMatchObject({ [field]: null });
        expect(schema.parse({ name: 'Agent' })).not.toHaveProperty(field);
        expect(schema.safeParse({ name: 'Agent', [field]: 'not-a-uuid' }).success).toBe(false);
      }
    },
  );

  test('fills agent list pagination defaults', () => {
    expect(ListAgentsQuerySchema.parse({})).toMatchObject({
      limit: 100,
      page: 1,
    });
  });

  test.each([CreateAgentSchema, UpdateAgentSchema])(
    'accepts a nullable model assignment',
    (schema) => {
      expect(schema.safeParse({ model: 'openai::gpt-4', name: 'Agent' }).success).toBe(true);
      expect(schema.safeParse({ model: null, name: 'Agent' }).success).toBe(true);
    },
  );

  test.each([CreateAgentSchema, UpdateAgentSchema])(
    'accepts only supported tool approval modes',
    (schema) => {
      expect(schema.safeParse({ name: 'Agent', toolApprovalMode: 'default' }).success).toBe(true);
      expect(schema.safeParse({ name: 'Agent', toolApprovalMode: 'auto' }).success).toBe(true);
      expect(schema.safeParse({ name: 'Agent', toolApprovalMode: 'full-access' }).success).toBe(
        false,
      );
    },
  );

  test.each([CreateAgentSchema, UpdateAgentSchema])(
    'rejects removed per-Agent inference settings',
    (schema) => {
      expect(
        schema.safeParse({
          name: 'Agent',
          settings: { maxOutputTokens: 2048, reasoningEffort: 'high', temperature: 0.5 },
        }).success,
      ).toBe(false);
    },
  );

  test.each([CreateAgentSchema, UpdateAgentSchema])(
    'rejects managed avatar references — the image workflow owns those writes',
    (schema) => {
      expect(schema.safeParse({ avatar: 'agent-avatar-file:x.webp', name: 'Agent' }).success).toBe(
        false,
      );
    },
  );

  test.each(['🍒', 'builtin:deepseek', '👨‍💼', '🧑🏽‍💻', '🏗️', '🧳'])(
    'accepts avatar %s only at creation',
    (avatar) => {
      expect(CreateAgentSchema.parse({ avatar, name: 'Agent' })).toMatchObject({ avatar });
      expect(UpdateAgentSchema.safeParse({ avatar }).success).toBe(false);
    },
  );

  test.each(['file:///avatar.webp', 'avatar.webp', '123', 'builtin:unknown'])(
    'rejects unsupported avatar %s at creation',
    (avatar) => {
      expect(CreateAgentSchema.safeParse({ avatar, name: 'Agent' }).success).toBe(false);
    },
  );
});
