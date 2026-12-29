import type { Agent } from '@/shared/data/types/agent';

import { buildAgentDto, createAgentFormState } from '../agentForm';

const baseForm = createAgentFormState();

describe('createAgentFormState', () => {
  it('hydrates only the editable agent definition fields', () => {
    const state = createAgentFormState({
      avatar: 'agent-avatar-file:a.b.webp',
      avatarUri: 'file:///documents/agent-avatars/a.b.webp',
      disabledCapabilities: ['reminders'],
      instructions: 'sys',
      mode: 'minimal',
      model: 'openai::gpt-5',
      name: 'Researcher',
      toolApprovalMode: 'default',
    } as unknown as Agent);

    // Seeded from the resolved uri, not the stored reference: the draft is
    // compared against this to decide whether a file write is needed, and it is
    // also what the form renders.
    expect(state).toEqual({
      avatar: 'agent-avatar-file:a.b.webp',
      avatarUri: 'file:///documents/agent-avatars/a.b.webp',
      defaultSshProfileId: null,
      defaultWorkspaceFolderId: null,
      instructions: 'sys',
      memoryEnabled: true,
      mode: 'minimal',
      model: 'openai::gpt-5',
      name: 'Researcher',
      toolApprovalMode: 'default',
    });
  });

  it('starts a new agent with no avatar draft and standard mode', () => {
    expect(createAgentFormState()).toMatchObject({
      avatar: null,
      avatarUri: null,
      memoryEnabled: true,
      mode: 'standard',
      toolApprovalMode: 'auto',
    });
  });

  it('copies template text once without importing model, mode or tool approval settings', () => {
    const template = {
      name: 'Product Manager',
      prompt: 'Keep this exact text.\r\n\r\n## Instructions',
    };
    const form = createAgentFormState(undefined, template);
    expect(form).toEqual({
      ...baseForm,
      instructions: template.prompt,
      name: template.name,
    });
    form.name = 'My agent';
    form.instructions = 'My instructions';
    expect(template.name).toBe('Product Manager');
    expect(template.prompt).toBe('Keep this exact text.\r\n\r\n## Instructions');
  });

  it('never replaces saved Agent content with a template', () => {
    const agent = { name: 'Saved', instructions: 'Saved instructions' } as Agent;
    expect(
      createAgentFormState(agent, { name: 'Template', prompt: 'Template instructions' }),
    ).toMatchObject({ name: 'Saved', instructions: 'Saved instructions' });
  });
});

describe('buildAgentDto', () => {
  it('seeds and saves the selected profile for a standard Agent', () => {
    const defaultSshProfileId = '00000000-0000-4000-8000-000000000001';
    const form = createAgentFormState({ defaultSshProfileId, name: 'Operations' } as Agent);
    expect(buildAgentDto(form)).toMatchObject({ ok: true, value: { defaultSshProfileId } });
    expect(buildAgentDto({ ...form, mode: 'minimal' })).toEqual(
      buildAgentDto({ ...form, mode: 'minimal', defaultSshProfileId: null }),
    );
  });
  it('keeps the workspace selection in minimal mode and only submits it in standard mode', () => {
    const defaultWorkspaceFolderId = '00000000-0000-7000-8000-000000000001';
    const form = createAgentFormState({
      defaultWorkspaceFolderId,
      mode: 'minimal',
      name: 'Writer',
    } as Agent);
    expect(form.defaultWorkspaceFolderId).toBe(defaultWorkspaceFolderId);
    expect(buildAgentDto(form)).toEqual(buildAgentDto({ ...form, defaultWorkspaceFolderId: null }));
    expect(buildAgentDto({ ...form, mode: 'standard' })).toMatchObject({
      ok: true,
      value: { defaultWorkspaceFolderId },
    });
  });

  it('requires a non-blank name', () => {
    expect(buildAgentDto({ ...baseForm, name: '  ' })).toEqual({
      errorKey: 'agent.form.nameRequired',
      ok: false,
    });
  });

  it('omits model when creation delegates default-model resolution to the backend', () => {
    const dto = buildAgentDto(
      { ...baseForm, model: 'openai::gpt-5', name: 'A' },
      { inheritDefaultModel: true },
    );

    if (!dto.ok) {
      throw new Error('expected ok');
    }

    expect(dto.value).not.toHaveProperty('model');
  });

  it('builds only the editable agent definition fields', () => {
    const dto = buildAgentDto({
      ...baseForm,
      // Present in the draft but never in the DTO: the create/update schemas are
      // strict, so leaking it would make the request fail outright.
      avatarUri: 'file:///picker/avatar.jpg',
      instructions: 'system prompt',
      model: 'openai::gpt-5',
      name: '  Researcher  ',
    });

    if (!dto.ok) {
      throw new Error('expected ok');
    }

    expect(dto.value).toEqual({
      defaultWorkspaceFolderId: null,
      instructions: 'system prompt',
      mode: 'standard',
      model: 'openai::gpt-5',
      name: 'Researcher',
      toolApprovalMode: 'auto',
    });
  });

  it('keeps the approval preference when saving minimal mode', () => {
    const result = buildAgentDto({
      ...baseForm,
      name: 'Chat',
      mode: 'minimal',
      toolApprovalMode: 'default',
    });
    expect(result).toMatchObject({
      ok: true,
      value: { mode: 'minimal', toolApprovalMode: 'default' },
    });
  });

  it('keeps custom instructions and omits workspace and SSH defaults in pure mode', () => {
    const result = buildAgentDto({
      ...baseForm,
      defaultSshProfileId: '00000000-0000-4000-8000-000000000001',
      defaultWorkspaceFolderId: '00000000-0000-7000-8000-000000000001',
      instructions: 'Plain custom prompt',
      mode: 'pure',
      name: 'Pure Chat',
      toolApprovalMode: 'default',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        instructions: 'Plain custom prompt',
        mode: 'pure',
        model: null,
        name: 'Pure Chat',
        toolApprovalMode: 'default',
      },
    });
  });

  it('includes memoryEnabled when toggled off', () => {
    const result = buildAgentDto({
      ...baseForm,
      memoryEnabled: false,
      name: 'Quiet Agent',
    });
    expect(result).toMatchObject({
      ok: true,
      value: { memoryEnabled: false, name: 'Quiet Agent' },
    });
  });

  it('keeps a draft emoji through manual creation until a photo supersedes it', () => {
    const form = createAgentFormState(undefined, undefined, { avatar: '👩🏽‍💻', name: 'Developer' });
    expect(buildAgentDto(form)).toMatchObject({ ok: true, value: { avatar: '👩🏽‍💻' } });
    const result = buildAgentDto({ ...form, avatarUri: 'file:///photo.png' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).not.toHaveProperty('avatar');
  });

  it('includes a selected Cherry IP preset in the create DTO and excludes managed file refs', () => {
    const withPreset = buildAgentDto({
      ...baseForm,
      avatar: 'cherry-ip:whale:cobalt',
      name: 'Splash',
    });
    expect(withPreset).toMatchObject({
      ok: true,
      value: { avatar: 'cherry-ip:whale:cobalt', name: 'Splash' },
    });

    const withManagedFile = buildAgentDto({
      ...baseForm,
      avatar: 'agent-avatar-file:abc.webp',
      name: 'Custom',
    });
    expect(withManagedFile.ok).toBe(true);
    if (withManagedFile.ok) {
      expect(withManagedFile.value).not.toHaveProperty('avatar');
    }
  });
});
