import type { PhoneControlScreenSnapshot } from '@/shared/contracts/phoneControl';

import type {
  RuntimeEvent,
  RuntimeExecutionRequest,
  RuntimeModel,
  RuntimeModelPreflight,
} from '../../runtime';
import { createPhoneOperatorDecider } from '../createPhoneOperatorDecider';

const turnModel = { providerId: 'chat', modelId: 'turn' };
const preferredModel = { providerId: 'vision', modelId: 'preferred' };
const complete = { type: 'complete', summary: 'Verified the requested screen' } as const;
const screenshot = 'aW1hZ2U=';
const observation: PhoneControlScreenSnapshot = {
  packageName: 'com.example.notes',
  displayId: 0,
  width: 360,
  height: 640,
  capturedAt: 1,
  screenshotBase64: screenshot,
  uiTree: [
    {
      index: 0,
      text: 'Open draft',
      bounds: { left: 0, top: 0, right: 100, bottom: 50 },
      center: { x: 50, y: 25 },
      clickable: true,
      editable: false,
      scrollable: false,
    },
  ],
};

const visionPreflight: RuntimeModelPreflight = {
  contextWindow: 8_000,
  maxInputTokens: 6_000,
  maxOutputTokens: 2_000,
  inputModalities: ['text', 'image'],
  supportsTools: false,
};
const textPreflight: RuntimeModelPreflight = { ...visionPreflight, inputModalities: ['text'] };

test.each(['image', 'text', 'unavailable', 'unset'] as const)(
  'uses the preferred vision model only if its preflight accepts images (%s)',
  async (capability) => {
    const execute = jest.fn(async function* (
      _request: RuntimeExecutionRequest,
    ): AsyncIterable<RuntimeEvent> {
      yield {
        type: 'part.add',
        index: 0,
        part: { type: 'text', id: 'decision', text: JSON.stringify(complete), state: 'done' },
      };
      yield { type: 'completed' };
    });
    const session = { execute, cancel: jest.fn(), respondApproval: jest.fn(), close: jest.fn() };
    const preflightModel = jest.fn(async (model: RuntimeModel) => {
      if (model === turnModel) return capability === 'unset' ? textPreflight : visionPreflight;
      if (capability === 'unavailable') throw new Error('Preferred model is no longer configured');
      return capability === 'text' ? textPreflight : visionPreflight;
    });
    const open = jest.fn(async () => session);
    const { signal } = new AbortController();
    const decide = await createPhoneOperatorDecider({ preflightModel, open })(
      turnModel,
      signal,
      capability === 'unset' ? undefined : preferredModel,
    );
    for (const isVerifying of [false, true]) {
      await expect(
        decide(
          {
            goal: 'Read a note',
            apps: [],
            observation,
            recentSteps: [],
            remainingActions: 12,
            isVerifying,
          },
          signal,
        ),
      ).resolves.toEqual(complete);
    }
    expect(preflightModel.mock.calls).toEqual(
      capability === 'unset'
        ? [[turnModel]]
        : capability === 'image'
          ? [[preferredModel]]
          : [[preferredModel], [turnModel]],
    );
    expect(execute).toHaveBeenCalledTimes(2);
    for (const [index, [{ model, input, history }]] of execute.mock.calls.entries()) {
      const image = capability !== 'unset';
      expect(model).toBe(capability === 'image' ? preferredModel : turnModel);
      expect(history).toEqual([]);
      const [context, ...attachments] = input;
      expect(context?.type).toBe('text');
      if (context?.type !== 'text') throw new Error('Missing model context');
      expect(context.text).not.toContain(screenshot);
      expect(JSON.parse(context.text)).toMatchObject({
        isVerifying: index === 1,
        screen: { uiTree: [expect.objectContaining({ text: 'Open draft' })] },
        screenshotProvided: image,
      });
      expect(attachments).toEqual(
        image
          ? [{ type: 'file', mediaType: 'image/jpeg', uri: 'data:image/jpeg;base64,' + screenshot }]
          : [],
      );
    }
    expect(open).toHaveBeenCalledTimes(2);
    expect(session.close).toHaveBeenCalledTimes(2);
  },
);
