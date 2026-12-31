import { createUniqueModelId } from '@/shared/data/types/model';

import { createVideoPlanningModule } from '..';

function setup() {
  const ai = {
    generateText: jest
      .fn()
      .mockResolvedValue({ text: '  The train rounds the bend. ', finishReason: 'stop' }),
  };
  const models = { getById: jest.fn().mockResolvedValue({ isEnabled: true, capabilities: [] }) };
  const planner = createVideoPlanningModule({
    ai,
    models,
    getProvider: jest.fn().mockResolvedValue({ id: 'p', isEnabled: true }),
    cloud: { getState: jest.fn(), refresh: jest.fn() },
  });
  return { ai, planner, models };
}
const input = { modelId: createUniqueModelId('p', 'm'), language: 'en-US' as const, idea: 'Train' };
test('plans from explicit text alone, without tools, a board, previous turns or a submitted video', async () => {
  const { ai, planner } = setup();
  const { signal } = new AbortController();
  await expect(planner.plan(input, signal)).resolves.toBe('The train rounds the bend.');
  expect(ai.generateText).toHaveBeenCalledWith(
    {
      model: { providerId: 'p', modelId: 'm' },
      instructions: expect.stringContaining('en-US'),
      text: 'Train',
      options: { reasoningEffort: 'none' },
    },
    { signal },
  );
  const withFiles = { ...input, files: ['private'] };
  await expect(planner.plan(withFiles, signal)).rejects.toThrow();
  expect(ai.generateText).toHaveBeenCalledTimes(1);
});
test('never silently reroutes a disabled or cancelled request', async () => {
  const { ai, planner, models } = setup();
  models.getById.mockResolvedValueOnce({ isEnabled: false });
  const controller = new AbortController();
  await expect(planner.plan(input, controller.signal)).rejects.toThrow();
  controller.abort();
  await expect(planner.plan(input, controller.signal)).rejects.toThrow();
  expect(ai.generateText).not.toHaveBeenCalled();
});
