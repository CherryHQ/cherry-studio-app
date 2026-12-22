import { PhoneDecisionFormatError } from '@/backend/services/phoneControl';
import type { PhoneControlObservation } from '@/shared/contracts/phoneControl';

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
const observation: PhoneControlObservation = {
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

function modelSession(answer: string) {
  const execute = jest.fn(async function* (
    _request: RuntimeExecutionRequest,
  ): AsyncIterable<RuntimeEvent> {
    yield {
      type: 'part.add',
      index: 0,
      part: { type: 'text', id: 'decision', text: answer, state: 'done' },
    };
    yield { type: 'completed' };
  });
  return { execute, cancel: jest.fn(), respondApproval: jest.fn(), close: jest.fn() };
}

async function decideFrom(answer: string) {
  const session = modelSession(answer);
  const { signal } = new AbortController();
  const decide = await createPhoneOperatorDecider({
    preflightModel: async () => visionPreflight,
    open: async () => session,
  })(turnModel, signal);
  return decide(
    {
      goal: 'Read a note',
      apps: [],
      observation,
      recentSteps: [],
      remainingActions: 1,
      isVerifying: false,
    },
    signal,
  );
}

test('reads the first decision from fenced prose and preserves literal text inside it', async () => {
  const decision = {
    type: 'action',
    action: { type: 'input_text', text: 'Use "}\\{" and <think>literal</think>' },
    description: 'Enter the note',
  };
  const answer = [
    'Next {step}:',
    '```json',
    JSON.stringify(decision),
    '```',
    JSON.stringify(complete),
  ].join('\n');
  await expect(decideFrom(answer)).resolves.toEqual(decision);
});

test.each([JSON.stringify([complete]), '<think>' + JSON.stringify(complete), '{"type":"capture"'])(
  'rejects an answer without a complete top-level decision: %s',
  async (answer) => {
    await expect(decideFrom(answer)).rejects.toThrow(PhoneDecisionFormatError);
  },
);

test('ignores decisions inside reasoning blocks, defaults omitted coordSpace to normalized, and strips extra keys', async () => {
  const action = { type: 'swipe', from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, durationMs: 200 };
  const decision = { type: 'action', action, description: 'Scroll notes' };
  const answer = JSON.stringify({
    ...decision,
    confidence: 0.9,
    action: { ...action, displayId: 99, from: { ...action.from, units: 'px' } },
  });
  await expect(
    decideFrom(`<think>\n${JSON.stringify(complete)}\n</think><think>{}</think>Next: ${answer}`),
  ).resolves.toEqual({
    ...decision,
    action: { ...action, coordSpace: 'normalized' },
  });

  const explicitDisplay = {
    type: 'action',
    action: { type: 'tap', x: 50, y: 25, coordSpace: 'display' },
    description: 'Tap exact pixel',
  };
  await expect(decideFrom(JSON.stringify(explicitDisplay))).resolves.toEqual(explicitDisplay);
});

test.each([
  { type: 'action', action: { type: 'open' }, description: 'Open notes' },
  { type: 'action', action: { type: 'tap', x: '5', y: 2 }, description: 'Tap' },
  { type: 'action', action: { type: 'tap', x: -1, y: 2 }, description: 'Tap' },
  { type: 'action', action: { type: 'wait', durationMs: 5001 }, description: 'Wait' },
  {
    type: 'action',
    action: { type: 'launch_app', packageName: 'com.example/Notes' },
    description: 'Open notes',
  },
  { type: 'action', action: { type: 'back' }, description: 'Back', sensitiveAction: 'unknown' },
  { type: 'takeover', reason: 'unsupported' },
])('still rejects an invalid first decision %j', async (decision) => {
  await expect(
    decideFrom(`Next: ${JSON.stringify(decision)}\n${JSON.stringify(complete)}`),
  ).rejects.toThrow(PhoneDecisionFormatError);
});

test.each(['image', 'text', 'unavailable', 'unset'] as const)(
  'uses the preferred vision model only if its preflight accepts images (%s)',
  async (capability) => {
    const session = modelSession(JSON.stringify(complete));
    const { execute } = session;
    const preflightModel = jest.fn(async (model: RuntimeModel) => {
      if (model === turnModel) return capability === 'unset' ? textPreflight : visionPreflight;
      if (capability === 'unavailable') throw new Error('Preferred model is no longer configured');
      return capability === 'text' ? textPreflight : visionPreflight;
    });
    const open = jest.fn(async () => session);
    const { signal } = new AbortController();
    const preparing = createPhoneOperatorDecider({ preflightModel, open })(
      turnModel,
      signal,
      capability === 'unset' ? undefined : preferredModel,
    );
    if (capability === 'text' || capability === 'unavailable') {
      await expect(preparing).rejects.toThrow(
        capability === 'text' ? 'vision_model_not_multimodal' : 'vision_model_unavailable',
      );
      expect(preflightModel.mock.calls).toEqual([[preferredModel]]);
      expect(open).not.toHaveBeenCalled();
      return;
    }
    const decide = await preparing;
    expect(decide.acceptsImages).toBe(capability !== 'unset');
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
    expect(preflightModel.mock.calls).toEqual([
      [capability === 'unset' ? turnModel : preferredModel],
    ]);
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

test('after a swipe the next isolated request sees the new screen and executed steps only', async () => {
  const swipe = {
    type: 'action',
    action: { type: 'swipe', from: { x: 500, y: 800 }, to: { x: 500, y: 250 }, durationMs: 300 },
    description: 'Scroll the feed',
  };
  const first = modelSession(JSON.stringify(swipe));
  const next = modelSession(JSON.stringify(complete));
  const { signal } = new AbortController();
  const decide = await createPhoneOperatorDecider({
    preflightModel: async () => textPreflight,
    open: jest.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(next),
  })(turnModel, signal);
  const context = { goal: 'Read the feed', apps: [], remainingActions: 12, isVerifying: false };
  await decide({ ...context, observation, recentSteps: [] }, signal);
  const recentSteps = [{ stepIndex: 1, action: 'swipe', timestamp: 2 }] as const;
  await decide(
    {
      ...context,
      observation: { ...observation, uiTree: [{ ...observation.uiTree[0]!, text: 'Next post' }] },
      recentSteps,
      remainingActions: 11,
      feedback: 'Check the screen after scrolling.',
    },
    signal,
  );
  const [request] = next.execute.mock.calls[0]!;
  expect(request).toMatchObject({
    history: [],
    tools: [],
    contextCheckpoint: null,
    limits: { modelCalls: 1, toolCalls: 0 },
  });
  const [input] = request.input;
  if (input?.type !== 'text') throw new Error('Missing screen context');
  expect(JSON.parse(input.text)).toMatchObject({
    recentSteps,
    remainingActions: 11,
    feedback: 'Check the screen after scrolling.',
    screen: { uiTree: [expect.objectContaining({ text: 'Next post' })] },
  });
  expect(input.text).not.toContain('Open draft');
});

test('preserves cancellation while checking the dedicated model without opening another provider', async () => {
  const controller = new AbortController();
  const preflightModel = jest.fn(() => new Promise<RuntimeModelPreflight>(() => {}));
  const open = jest.fn();
  const preparing = createPhoneOperatorDecider({ preflightModel, open })(
    turnModel,
    controller.signal,
    preferredModel,
  );
  controller.abort(new Error('Cancelled by user'));
  await expect(preparing).rejects.toThrow('Cancelled by user');
  expect(preflightModel.mock.calls).toEqual([[preferredModel]]);
  expect(open).not.toHaveBeenCalled();
});

test('an unsupported tool format returns control to the operator instead of retrying stale input', async () => {
  const session = modelSession(JSON.stringify(complete));
  session.execute.mockImplementationOnce(async function* () {
    yield {
      type: 'failed',
      error: {
        code: 'deepseek_dsml_parse_error',
        retryable: false,
        message:
          'DeepSeek returned an incomplete or unsupported tool call. Please retry the request.',
      },
    };
  });
  const { signal } = new AbortController();
  const decide = await createPhoneOperatorDecider({
    preflightModel: async () => textPreflight,
    open: async () => session,
  })(turnModel, signal);
  await expect(
    decide(
      {
        goal: 'Read',
        apps: [],
        observation,
        recentSteps: [],
        remainingActions: 1,
        isVerifying: false,
      },
      signal,
    ),
  ).rejects.toThrow(PhoneDecisionFormatError);
  expect(session.execute).toHaveBeenCalledTimes(1);
  expect(session.execute.mock.calls[0]?.[0]).toMatchObject({
    tools: [],
    options: { reasoningEffort: 'none' },
  });
});
