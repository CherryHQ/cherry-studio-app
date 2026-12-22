import { CLOUD_PROVIDER_ID, CloudModelSchema, type CloudState } from '@/shared/contracts/cloud';

import { createAgentAutoConfigureModule } from '../createAgentAutoConfigureModule';

const validJsonReply = JSON.stringify({
  description: 'A focused Rust coding assistant.',
  instructions: '# Rust Guide\nHelp write safe Rust code.',
  mode: 'standard',
  toolApprovalMode: 'auto',
  mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
  skillIds: ['22222222-2222-4222-8222-222222222222'],
});

const catalogs = {
  mcpServers: [{ id: '11111111-1111-4111-8111-111111111111', name: 'GitHub' }],
  skills: [{ id: '22222222-2222-4222-8222-222222222222', name: 'rust-coach' }],
};

function setup(
  options: {
    defaultModel?: string | null;
    modelExists?: boolean;
    timeoutMs?: number;
  } = {},
) {
  const { defaultModel = 'provider::default-text', modelExists = true, timeoutMs } = options;
  const release = jest.fn();
  const screenAwake = { acquire: jest.fn(() => ({ release })) };
  const ai = {
    generateText: jest.fn().mockResolvedValue({ finishReason: 'stop', text: validJsonReply }),
  };
  const preference = {
    get: jest.fn(async () => defaultModel),
  };
  const models = {
    getById: jest.fn(async () => (modelExists ? ({ id: defaultModel } as never) : null)),
  };
  const cloud = {
    getState: jest.fn<CloudState, []>(),
    refresh: jest.fn(async () => undefined),
  };

  const module = createAgentAutoConfigureModule({
    ai,
    cloud,
    preference,
    models,
    screenAwake,
    timeoutMs,
  });

  return { ai, cloud, models, module, preference, release, screenAwake };
}

describe('createAgentAutoConfigureModule', () => {
  it('uses global agent.default_model_id, streams progress, and returns generated draft', async () => {
    const { ai, module, release, screenAwake } = setup();
    const progressEvents: string[] = [];

    ai.generateText.mockImplementationOnce(async (_req, opts) => {
      opts.onText?.('{"description":"Helper","instructions":"Step 1');
      opts.onText?.(validJsonReply);
      return { finishReason: 'stop', text: validJsonReply };
    });

    const result = await module.generate(
      { name: 'Rustacean', purpose: 'Help with Rust', catalogs },
      {
        onProgress: (p) => progressEvents.push(p.prompt),
      },
    );

    expect(ai.generateText).toHaveBeenCalledWith(
      expect.objectContaining({
        model: { providerId: 'provider', modelId: 'default-text' },
      }),
      expect.any(Object),
    );
    expect(progressEvents).toEqual(['Step 1', '# Rust Guide\nHelp write safe Rust code.']);
    expect(result).toEqual({
      status: 'generated',
      draft: {
        description: 'A focused Rust coding assistant.',
        instructions: '# Rust Guide\nHelp write safe Rust code.',
        mode: 'standard',
        toolApprovalMode: 'auto',
        mcpServerIds: ['11111111-1111-4111-8111-111111111111'],
        skillIds: ['22222222-2222-4222-8222-222222222222'],
      },
    });
    expect(screenAwake.acquire).toHaveBeenCalledWith('agent-auto-configure');
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('returns silent fallback when global default model is missing or cloud-unavailable', async () => {
    const missing = setup({ defaultModel: null });
    await expect(missing.module.generate({ name: 'Helper', catalogs })).resolves.toEqual({
      status: 'fallback',
      reason: 'model-unavailable',
    });

    const cloudUnavailable = setup({ defaultModel: `${CLOUD_PROVIDER_ID}::paid` });
    cloudUnavailable.cloud.getState.mockReturnValue({
      phase: 'signed_out',
      guestCatalog: 'ready',
      account: null,
      plans: null,
      isRefreshing: false,
      models: [CloudModelSchema.parse({ id: 'paid', available_features: ['chat'] })],
    });
    await expect(cloudUnavailable.module.generate({ name: 'Helper', catalogs })).resolves.toEqual({
      status: 'fallback',
      reason: 'model-unavailable',
    });
  });

  it('returns silent fallback when provider fails or output is invalid', async () => {
    const failing = setup();
    failing.ai.generateText.mockRejectedValueOnce(new Error('network error'));
    await expect(failing.module.generate({ name: 'Helper', catalogs })).resolves.toEqual({
      status: 'fallback',
      reason: 'failed',
    });
    expect(failing.release).toHaveBeenCalledTimes(1);

    const invalid = setup();
    invalid.ai.generateText.mockResolvedValueOnce({ finishReason: 'stop', text: 'bad output' });
    await expect(invalid.module.generate({ name: 'Helper', catalogs })).resolves.toEqual({
      status: 'fallback',
      reason: 'invalid-output',
    });
  });

  it('returns timeout fallback and releases screenAwake when generation exceeds timeoutMs', async () => {
    const { ai, module, release } = setup({ timeoutMs: 20 });
    ai.generateText.mockImplementationOnce(
      (_req, opts) =>
        new Promise((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    await expect(module.generate({ name: 'Slow Agent', catalogs })).resolves.toEqual({
      status: 'fallback',
      reason: 'timeout',
    });
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rejects rather than falling back when caller aborts explicitly', async () => {
    const { ai, module, release, screenAwake } = setup();
    const controller = new AbortController();
    let resolveStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    ai.generateText.mockImplementationOnce(
      (_req, opts) =>
        new Promise((_resolve, reject) => {
          resolveStarted();
          opts.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );

    const pending = module.generate({ name: 'Cancelled', catalogs }, { signal: controller.signal });
    await started;
    controller.abort(new Error('cancelled-by-user'));

    await expect(pending).rejects.toThrow();
    expect(screenAwake.acquire).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
