import * as intentLauncher from 'expo-intent-launcher';

import type {
  PhoneControlObservation,
  PhoneControlPendingConfirmation,
} from '@/shared/contracts/phoneControl';

import { PhoneControlDriver } from '../PhoneControlDriver';
import {
  PhoneDecisionFormatError,
  PhoneOperatorAgent,
  type PhoneOperatorDecider,
  type PhoneOperatorModel,
  type PreparePhoneOperatorDecider,
} from '../PhoneOperatorAgent';
import { TaskGate } from '../TaskGate';

const packageName = 'com.example.notes';
const provenance = { origin: 'ui', attendance: 'interactive' } as const;
const turnModel = { providerId: 'chat', modelId: 'turn' };
const preferredModel = { providerId: 'vision', modelId: 'preferred' };
const complete = { type: 'complete', summary: 'Verified the requested screen' } as const;
const tap = { type: 'tap', x: 50, y: 25 } as const;
const swipe = { type: 'swipe', from: { x: 50, y: 200 }, to: { x: 50, y: 50 } } as const;
const screenshot = 'aW1hZ2U=';

type Decision = Awaited<ReturnType<PhoneOperatorDecider>>;

function observe(
  text: string,
  includeScreenshot: boolean,
  capturedAt: number,
): PhoneControlObservation {
  return {
    packageName,
    appLabel: 'Notes',
    displayId: 0,
    width: 360,
    height: 640,
    capturedAt,
    screenshotBase64: includeScreenshot ? screenshot : undefined,
    uiTree: [
      {
        index: 0,
        text,
        bounds: { left: 0, top: 0, right: 100, bottom: 50 },
        center: { x: 50, y: 25 },
        clickable: true,
        editable: false,
        scrollable: false,
      },
    ],
  };
}

function observeList(text: string, includeScreenshot: boolean, capturedAt: number) {
  const screen = observe(text, includeScreenshot, capturedAt);
  screen.uiTree[0] = {
    ...screen.uiTree[0]!,
    bounds: { left: 0, top: 0, right: screen.width, bottom: screen.height },
    clickable: false,
    scrollable: true,
  };
  return screen;
}

function setup(
  taskOptions: Partial<
    Pick<
      Parameters<PhoneOperatorAgent['run']>[0],
      'ownPackageName' | 'targetApp' | 'getSurface' | 'request' | 'continuingOnDisplay'
    >
  > = {},
) {
  const decide = jest.fn<ReturnType<PhoneOperatorDecider>, Parameters<PhoneOperatorDecider>>();
  const driver = new PhoneControlDriver();
  let currentLabel = 'Open draft';
  let capturedAt = 0;
  const capture = jest
    .spyOn(driver, 'captureState')
    .mockImplementation(async (_displayId, includeScreenshot) =>
      observe(currentLabel, includeScreenshot, ++capturedAt),
    );
  jest.spyOn(driver, 'bringAppToForeground').mockResolvedValue(true);
  const perform = jest.spyOn(driver, 'performAction').mockResolvedValue({ ok: true });
  const onChange = jest.fn<void, Parameters<ConstructorParameters<typeof TaskGate>[0]>>();
  const gate = new TaskGate(onChange, provenance);
  const controller = new AbortController();
  const options: Parameters<PhoneOperatorAgent['run']>[0] = {
    request: { goal: 'Find the notes', model: turnModel, maxSteps: 12, provenance },
    apps: [{ packageName, label: 'Notes' }],
    isAppBlocked: () => false,
    isEnabled: () => true,
    gate,
    signal: controller.signal,
    getSurface: () => ({ mode: 'foreground_accessibility', displayId: 0 }),
    onObservation: jest.fn(),
    onAction: jest.fn(),
    onStep: jest.fn(),
    ...taskOptions,
  };
  const prepareDecision = jest.fn<
    ReturnType<PreparePhoneOperatorDecider>,
    Parameters<PreparePhoneOperatorDecider>
  >(async () => decide);
  const agent = new PhoneOperatorAgent(driver, prepareDecision);
  gate.start();

  return {
    driver,
    gate,
    onChange,
    decide,
    prepareDecision,
    capture,
    perform,
    setLabel: (label: string) => {
      currentLabel = label;
    },
    run: (visionModel?: PhoneOperatorModel) => agent.run({ ...options, visionModel }),
  };
}

const ownPackageName = 'com.cherrystudio.app';
const launchNotes = { type: 'launch_app', packageName } as const;

test.each([true, false])(
  'can launch an installed app from Cherry at step zero (protected: %s)',
  async (protectedWindow) => {
    const task = setup({ ownPackageName });
    Object.assign(task.decide, { acceptsImages: false });
    task.onChange.mockImplementation(({ status }) => {
      if (status === 'waiting_user') task.gate.stop();
    });
    task.capture.mockResolvedValueOnce({
      ...observe('Private Cherry content', true, 1),
      packageName: ownPackageName,
      ...(protectedWindow && { blockedReason: 'protected_app' }),
    });
    task.decide
      .mockResolvedValueOnce({ type: 'action', action: launchNotes, description: 'Open Notes' })
      .mockResolvedValue(complete);
    await expect(task.run()).resolves.toMatchObject({
      status: 'completed',
      steps: [{ action: 'launch_app' }],
    });
    const [input] = task.decide.mock.calls[0]!;
    expect(task.perform).toHaveBeenCalledWith(launchNotes, 0, undefined);
    expect(input.apps).toContainEqual({ packageName, label: 'Notes' });
    expect(input.observation).toMatchObject({ packageName: ownPackageName, uiTree: [] });
    expect(input.observation.screenshotBase64).toBeUndefined();
  },
);

test('opens Android Home without interacting with the protected Cherry window', async () => {
  const task = setup({ ownPackageName });
  const cherry = {
    ...observe('', false, 1),
    packageName: ownPackageName,
    blockedReason: 'protected_app' as const,
    uiTree: [],
  };
  task.capture.mockResolvedValueOnce(cherry).mockResolvedValueOnce(cherry);
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Tap Cherry' })
    .mockResolvedValueOnce({ type: 'action', action: { type: 'home' }, description: 'Go home' })
    .mockResolvedValue(complete);
  const remove = jest.fn();
  const subscribe = jest.spyOn(task.driver, 'addListener').mockReturnValue({ remove });
  const started = Promise.withResolvers<void>();
  const launch = jest.spyOn(intentLauncher, 'startActivityAsync').mockImplementationOnce(() => {
    started.resolve();
    return new Promise(() => {});
  });
  try {
    const result = task.run();
    await started.promise;
    expect(launch).toHaveBeenCalledWith('android.intent.action.MAIN', {
      category: 'android.intent.category.HOME',
      flags: 0x10000000,
    });
    expect(subscribe.mock.calls[0]?.[0]).toBe('onWindowStateEvent');
    const windowChanged = subscribe.mock.calls[0]![1] as (window: {
      displayId: number;
      packageName: string;
    }) => void;
    windowChanged({ displayId: 0, packageName: 'com.example.launcher' });
    await expect(result).resolves.toMatchObject({
      status: 'completed',
      steps: [{ action: 'home' }],
    });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(task.perform).not.toHaveBeenCalled();
  } finally {
    launch.mockRestore();
  }
});

test.each(['mid-task', 'another protected app'] as const)(
  'keeps app conflict takeover for %s',
  async (scenario) => {
    const task = setup({ ownPackageName });
    jest.spyOn(task.driver, 'launchApp').mockResolvedValue(true);
    task.onChange.mockImplementation(({ pauseReason, status }) => {
      if (status === 'waiting_user' && pauseReason === 'app_conflict') task.gate.stop();
    });
    if (scenario === 'mid-task') {
      task.capture.mockResolvedValueOnce(observeList('Notes', true, 1));
      task.decide.mockResolvedValueOnce({
        type: 'action',
        action: swipe,
        description: 'Scroll notes',
      });
    }
    task.capture.mockResolvedValueOnce({
      ...observe('', false, 2),
      packageName: scenario === 'another protected app' ? 'com.android.settings' : ownPackageName,
      blockedReason: 'protected_app',
      uiTree: [],
    });
    await expect(task.run()).resolves.toMatchObject({
      status: 'stopped',
      pauseReason: 'app_conflict',
    });
    expect(task.decide).toHaveBeenCalledTimes(scenario === 'mid-task' ? 1 : 0);
  },
);

const cherryWindow: PhoneControlObservation = {
  ...observe('', false, 1),
  packageName: ownPackageName,
  blockedReason: 'protected_app',
  uiTree: [],
};

test.each(['target appeared', 'still Cherry', 'keyguard', 'system_dialog', 'payment'] as const)(
  'waits only for Cherry during a foreground launch (%s)',
  async (scenario) => {
    const task = setup({ ownPackageName, targetApp: { packageName, label: 'Notes' } });
    jest.spyOn(task.driver, 'launchApp').mockResolvedValue(true);
    task.onChange.mockImplementation(({ status }) => {
      if (status === 'waiting_user') task.gate.stop();
    });
    task.decide.mockResolvedValue(complete);
    if (scenario === 'still Cherry') task.capture.mockResolvedValue(cherryWindow);
    else if (scenario === 'target appeared') task.capture.mockResolvedValueOnce(cherryWindow);
    else if (scenario === 'payment')
      task.capture.mockResolvedValueOnce(observe('Confirm payment', true, 1));
    else task.capture.mockResolvedValueOnce({ ...cherryWindow, blockedReason: scenario });

    jest.useFakeTimers();
    try {
      const result = task.run();
      await jest.advanceTimersByTimeAsync(1000);
      if (scenario === 'target appeared') {
        await expect(result).resolves.toMatchObject({ status: 'completed' });
        expect(task.capture).toHaveBeenCalledTimes(3);
        expect(task.decide.mock.calls[0]?.[0].observation.packageName).toBe(packageName);
      } else {
        await expect(result).resolves.toMatchObject({
          status: 'stopped',
          ...(scenario !== 'keyguard' && {
            pauseReason: scenario === 'still Cherry' ? 'app_conflict' : scenario,
          }),
        });
        expect(task.capture).toHaveBeenCalledTimes(scenario === 'still Cherry' ? 5 : 1);
        expect(task.decide).not.toHaveBeenCalled();
      }
    } finally {
      jest.useRealTimers();
    }
  },
);

test('refuses a text-only model on a screen with only an unnamed container', async () => {
  const task = setup();
  Object.assign(task.decide, { acceptsImages: false });
  const screen = observe('  ', true, 1);
  screen.uiTree[0] = { ...screen.uiTree[0]!, clickable: false, resourceId: 'android:id/content' };
  task.capture.mockResolvedValue(screen);
  task.decide.mockResolvedValue(complete);
  await expect(task.run()).resolves.toMatchObject({
    status: 'error',
    summary:
      'Selected model cannot inspect screens without UI text; select a vision-capable model.',
  });
  expect(task.decide).not.toHaveBeenCalled();
});

test.each([true, false])(
  'retries missing vision input before deciding (recovered: %s)',
  async (recovers) => {
    const task = setup({ getSurface: () => ({ mode: 'virtual_display', displayId: 8 }) });
    const blank = { ...observe('', false, 1), displayId: 8, uiTree: [], screenshotBase64: '' };
    const valid = { ...blank, screenshotBase64: screenshot };
    task.capture
      .mockResolvedValueOnce(blank)
      .mockResolvedValueOnce(blank)
      .mockResolvedValue(recovers ? valid : blank);
    jest.spyOn(task.driver, 'isSurfaceAvailable').mockResolvedValue(true);
    task.onChange.mockImplementation(({ status }) => {
      if (status === 'waiting_user') task.gate.stop();
    });
    task.decide.mockResolvedValue(complete);
    jest.useFakeTimers();
    try {
      const result = task.run();
      await jest.advanceTimersByTimeAsync(1000);
      await expect(result).resolves.toMatchObject(
        recovers ? { status: 'completed' } : { status: 'stopped', pauseReason: 'unknown' },
      );
      expect(task.capture.mock.calls).toEqual(Array.from({ length: 4 }, () => [8, true]));
      expect(task.decide.mock.calls.map(([input]) => input.observation.screenshotBase64)).toEqual(
        recovers ? [screenshot, screenshot] : [],
      );
      expect(task.perform).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  },
);

test('does not verify completion from a missing screenshot or a failed capture', async () => {
  const task = setup();
  task.decide.mockResolvedValue(complete);
  task.capture
    .mockResolvedValueOnce(observe('Saved', true, 1))
    .mockRejectedValueOnce(new Error('Capture failed'))
    .mockResolvedValue({ ...observe('', false, 2), uiTree: [] });
  task.onChange.mockImplementation(({ status }) => {
    if (status === 'waiting_user') task.gate.stop();
  });
  jest.useFakeTimers();
  try {
    const result = task.run();
    await jest.advanceTimersByTimeAsync(1000);
    await expect(result).resolves.toMatchObject({ status: 'stopped', pauseReason: 'unknown' });
    expect(task.capture).toHaveBeenCalledTimes(5);
    expect(task.decide).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['no_focused_input', 'input_unverified'])(
  'reports %s and reobserves the virtual display before another decision',
  async (message) => {
    const task = setup({ getSurface: () => ({ mode: 'virtual_display', displayId: 8 }) });
    jest.spyOn(task.driver, 'isSurfaceAvailable').mockResolvedValue(true);
    task.capture.mockImplementation(async (displayId, includeScreenshot) => ({
      ...observe('Notes', includeScreenshot, 1),
      displayId,
    }));
    task.perform.mockResolvedValueOnce({ ok: false, message });
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        action: { type: 'input_text', text: 'A new note' },
        description: 'Enter the note',
      })
      .mockResolvedValue(complete);
    const result = await task.run();
    expect(result.steps[0]?.detail).toContain(message);
    const next = task.decide.mock.calls[1]?.[0];
    expect(next?.feedback).toContain(message);
    if (message === 'no_focused_input')
      expect(next?.feedback).toContain('Tap the intended editable field');
    expect(next?.observation.screenshotBase64).toBe(screenshot);
    expect(task.perform).toHaveBeenCalledTimes(1);
  },
);

test('types with the helper and requests fresh pixels on every vision-only observation', async () => {
  const task = setup({ getSurface: () => ({ mode: 'virtual_display', displayId: 8 }) });
  let captureCount = 0;
  task.capture.mockImplementation(async (displayId, includeScreenshot) => {
    const screen = observe('Notes', includeScreenshot, ++captureCount);
    return {
      ...screen,
      displayId,
      uiTree: [],
      screenshotBase64: includeScreenshot ? 'image-' + captureCount : undefined,
    };
  });
  const action = { type: 'input_text', text: 'A new note' } as const;
  task.decide
    .mockResolvedValueOnce({ type: 'action', action, description: 'Enter the note' })
    .mockResolvedValue(complete);
  await expect(task.run()).resolves.toMatchObject({
    status: 'completed',
    steps: [{ action: 'input_text' }],
  });
  expect(task.perform).toHaveBeenCalledWith(action, 8, packageName);
  expect(task.capture.mock.calls).toEqual([
    [8, true],
    [8, false],
    [8, true],
    [8, true],
  ]);
  expect(task.decide.mock.calls.map(([input]) => input.observation.screenshotBase64)).toEqual([
    'image-1',
    'image-3',
    'image-4',
  ]);
});

test.each(['foreground_accessibility', 'virtual_display'] as const)(
  'uses the foreground tree for input preflight and lets native revalidate virtual focus (%s)',
  async (mode) => {
    const displayId = mode === 'virtual_display' ? 8 : 0;
    const task = setup({ getSurface: () => ({ mode, displayId }) });
    const screen = observe('Notes', true, 1);
    task.capture.mockResolvedValue({
      ...screen,
      displayId,
      uiTree: screen.uiTree,
    });
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        action: { type: 'input_text', text: 'Note' },
        description: 'Type',
      })
      .mockResolvedValue(complete);
    await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
    if (mode === 'virtual_display') {
      expect(task.perform).toHaveBeenCalledWith(
        { type: 'input_text', text: 'Note' },
        8,
        packageName,
      );
    } else {
      expect(task.decide.mock.calls[1]?.[0].feedback).toContain('Focus an editable field');
      expect(task.perform).not.toHaveBeenCalled();
    }
  },
);

test('switches from tree observations to fresh screenshots when the virtual display loses its tree', async () => {
  const { task, confirmations } = setupReview(8);
  let captureCount = 0;
  task.capture.mockImplementation(async (displayId, includeScreenshot) => {
    const screen = observeList('Notes', includeScreenshot, ++captureCount);
    return { ...screen, displayId, uiTree: captureCount === 1 ? screen.uiTree : [] };
  });
  const scroll = { type: 'action', action: swipe, description: 'Scroll notes' } as const;
  task.decide
    .mockResolvedValueOnce(scroll)
    .mockResolvedValueOnce(scroll)
    .mockResolvedValue(complete);
  await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
  expect(confirmations).toMatchObject([{ riskLevel: 'unknown', allowTaskWide: false }]);
  expect(task.capture.mock.calls[3]).toEqual([8, true]);
  expect(
    task.decide.mock.calls.map(([{ observation }]) => [
      observation.capturedAt,
      observation.uiTree.length,
      observation.screenshotBase64,
    ]),
  ).toEqual([
    [1, 1, screenshot],
    [3, 0, screenshot],
    [5, 0, screenshot],
    [6, 0, screenshot],
  ]);
});

test('uses the tree between screenshots, refreshes after failure, and bounds decision memory', async () => {
  const task = setup();
  let captureCount = 0;
  let actions = 0;
  task.capture.mockImplementation(async (_id, includeScreenshot) =>
    observeList(
      actions === 10 ? 'Expected result' : 'Open draft',
      includeScreenshot,
      ++captureCount,
    ),
  );
  task.decide.mockImplementation(async (input) => {
    if (input.isVerifying) return { type: 'complete', summary: input.observation.uiTree[0]!.text! };
    if (actions === 10) {
      return { type: 'complete', summary: 'Unverified model claim' };
    }
    return { type: 'action', action: swipe, description: 'Scroll notes ' + ++actions };
  });
  task.perform
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ok: false, message: 'gesture_cancelled' });

  const result = await task.run();
  const inputs = task.decide.mock.calls.map(([input]) => input);
  expect(task.capture.mock.calls).toEqual([
    [0, true],
    [0, false],
    [0, true],
    ...Array.from({ length: 8 }, () => [0, false]),
    [0, true],
  ]);
  expect(inputs.slice(0, 3).map(({ observation }) => observation.screenshotBase64)).toEqual([
    screenshot,
    undefined,
    screenshot,
  ]);
  expect(inputs[1]?.observation.uiTree[0]?.text).toBe('Open draft');
  expect(inputs[2]?.feedback).toContain('gesture_cancelled');
  expect(inputs[10]?.isVerifying).toBe(false);
  expect(inputs[11]).toMatchObject({
    isVerifying: true,
    remainingActions: 2,
    observation: {
      capturedAt: 12,
      screenshotBase64: screenshot,
      uiTree: [{ text: 'Expected result' }],
    },
  });
  expect(inputs[11]?.recentSteps.map(({ stepIndex }) => stepIndex)).toEqual([
    3, 4, 5, 6, 7, 8, 9, 10,
  ]);
  expect(task.perform).toHaveBeenCalledTimes(10);
  expect(result).toMatchObject({ status: 'completed', summary: 'Expected result' });
  expect(result.steps).toHaveLength(10);
  expect(result.steps[1]?.detail).toBe('Action failed: gesture_cancelled');
  expect(task.gate.status).toBe('completed');
});

test.each(['manual', 'user_interrupt'] as const)(
  'discards an in-flight decision on %s and reobserves after resume',
  async (reason) => {
    const task = setup();
    const entered = Promise.withResolvers<AbortSignal>();
    const stale = Promise.withResolvers<Decision>();
    const waiting = Promise.withResolvers<void>();
    task.decide
      .mockImplementationOnce((_input, signal) => {
        entered.resolve(signal);
        return stale.promise;
      })
      .mockResolvedValue(complete);
    const waitForResume = task.gate.waitForResume.bind(task.gate);
    jest.spyOn(task.gate, 'waitForResume').mockImplementation((signal) => {
      if (task.gate.status === 'paused') waiting.resolve();
      return waitForResume(signal);
    });

    const result = task.run();
    const oldSignal = await entered.promise;
    const generation = task.gate.generation;
    task.gate.pause(reason);
    expect(oldSignal.aborted).toBe(true);
    expect(task.gate.generation).toBe(generation + 1);

    stale.resolve({ type: 'action', action: tap, description: 'Open the old draft' });
    await waiting.promise;
    expect(task.perform).not.toHaveBeenCalled();
    expect(task.capture).toHaveBeenCalledTimes(1);
    expect(task.decide).toHaveBeenCalledTimes(1);

    task.setLabel('Fresh draft');
    task.gate.resume();
    await expect(result).resolves.toMatchObject({ status: 'completed', steps: [] });
    const [freshInput, freshSignal] = task.decide.mock.calls[1]!;
    expect(freshInput.isVerifying).toBe(false);
    expect(freshInput.observation).toEqual(observe('Fresh draft', true, 2));
    expect(freshSignal).not.toBe(oldSignal);
    expect(task.perform).not.toHaveBeenCalled();
  },
);

test.each([true, false])(
  'waits for a decision before dispatching a sensitive target (approved: %s)',
  async (approved) => {
    const task = setup();
    const confirming = Promise.withResolvers<PhoneControlPendingConfirmation>();
    task.onChange.mockImplementation(({ pendingConfirmation }) => {
      if (pendingConfirmation) confirming.resolve(pendingConfirmation);
    });
    task.setLabel('Send message');
    task.decide
      .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Tap the primary button' })
      .mockResolvedValue(complete);
    const result = task.run();
    const confirmation = await confirming.promise;
    expect(confirmation).toMatchObject({
      actionKind: 'send',
      packageName,
      targetDescription: 'Send message',
    });
    expect(task.gate.status).toBe('confirming');
    expect(task.perform).not.toHaveBeenCalled();

    task.gate.respondToConfirmation(confirmation.id, approved);
    if (approved) {
      await expect(result).resolves.toMatchObject({
        status: 'completed',
        steps: [{ action: 'tap' }],
      });
      expect(task.perform).toHaveBeenCalledTimes(1);
      expect(task.perform).toHaveBeenCalledWith(
        {
          ...tap,
          confirmationToken: confirmation.id,
          expectedTargetBounds: { left: 0, top: 0, right: 100, bottom: 50 },
        },
        0,
        packageName,
      );
      expect(task.capture.mock.calls).toEqual([
        [0, true],
        [0, false], // Await the restored foreground package.
        [0, false], // Verify that the action still targets the approved control.
        [0, false],
        [0, true],
      ]);
    } else {
      await expect(result).resolves.toMatchObject({
        status: 'stopped',
        summary: 'The user declined the sensitive action.',
        steps: [],
      });
      expect(task.capture).toHaveBeenCalledTimes(1);
      expect(task.perform).not.toHaveBeenCalled();
    }
  },
);

function setupReview(displayId = 0) {
  const task = setup({
    getSurface: () => ({
      mode: displayId ? 'virtual_display' : 'foreground_accessibility',
      displayId,
    }),
  });
  const confirmations: PhoneControlPendingConfirmation[] = [];
  task.onChange.mockImplementation(({ status, pendingConfirmation }) => {
    if (pendingConfirmation) {
      confirmations.push(pendingConfirmation);
      task.gate.respondToConfirmation(pendingConfirmation.id, 'once');
    }
    if (status === 'waiting_user') task.gate.stop();
  });
  return { task, confirmations };
}

function observeRows(
  displayId: number,
  first: string,
  ...others: string[]
): PhoneControlObservation {
  const screen = observe(first, true, 1);
  return {
    ...screen,
    displayId,
    uiTree: [first, ...others].map((text, index) => ({
      ...screen.uiTree[0]!,
      index,
      text,
      bounds: { left: 0, top: index * 100, right: 100, bottom: index * 100 + 50 },
      center: { x: 50, y: index * 100 + 25 },
    })),
  };
}

const grid = '80'.repeat(256);
const changedCells = (start: number, count: number, value: string) =>
  grid.slice(0, start * 2) + value.repeat(count) + grid.slice((start + count) * 2);

test.each([
  ['blinking cursor', { screenshotBase64: 'changed', visualGrid: changedCells(2, 1, '92') }, true],
  ['popup beside target', { visualGrid: changedCells(19, 1, '93') }, false],
  ['38 cells outside target', { visualGrid: changedCells(100, 38, '95') }, true],
  ['reordered content', { visualGrid: changedCells(100, 39, '95') }, false],
  ['global delta of 20', { visualGrid: changedCells(32, 224, '94') }, true],
  ['identical legacy screenshot', { visualGrid: undefined }, true],
  ['changed legacy screenshot', { visualGrid: undefined, screenshotBase64: 'changed' }, false],
  ['malformed grid', { visualGrid: '80', screenshotBase64: 'changed' }, false],
  ['missing screenshot', { screenshotBase64: undefined }, false],
  ['other activity', { activityName: 'Other' }, false],
  ['other package', { packageName: 'com.example.other' }, false],
  ['other display', { displayId: 0 }, false],
  ['password', { hasPasswordField: true }, false],
  ['system dialog', { blockedReason: 'system_dialog' }, false],
] as const)(
  'binds a vision-only approval to its window (%s)',
  async (_scenario, change, allowed) => {
    const { task, confirmations } = setupReview(8);
    const screen = {
      ...observe('', true, 1),
      displayId: 8,
      activityName: 'Notes',
      uiTree: [],
      visualGrid: grid,
    };
    task.capture
      .mockResolvedValueOnce(screen)
      .mockResolvedValueOnce({ ...screen, ...change })
      .mockResolvedValue(screen);
    task.decide
      .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Tap the icon' })
      .mockResolvedValue(complete);
    await task.run();
    expect(task.capture.mock.calls[1]).toEqual([8, true]);
    expect(confirmations).toMatchObject([
      {
        screenshotBase64: screenshot,
        targetPoint: { x: 50, y: 25, displayWidth: 360, displayHeight: 640 },
      },
    ]);
    if (allowed) {
      expect(task.perform).toHaveBeenCalledWith(
        { ...tap, confirmationToken: confirmations[0]!.id, expectedActivityName: 'Notes' },
        8,
        packageName,
      );
    } else expect(task.perform).not.toHaveBeenCalled();
  },
);

test('rejects a changed screenshot when the approved frame had no grid or meaningful label', async () => {
  const { task, confirmations } = setupReview(8);
  const screen = observeRows(8, '');
  screen.uiTree[0]!.clickable = false;
  screen.uiTree[0]!.resourceId = 'app:id/content';
  task.capture.mockResolvedValueOnce(screen).mockResolvedValue({
    ...screen,
    screenshotBase64: 'changed',
    visualGrid: grid,
  });
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Tap icon' })
    .mockResolvedValue(complete);
  await task.run();
  expect(confirmations).toHaveLength(1);
  expect(task.capture.mock.calls[1]).toEqual([8, true]);
  expect(task.perform).not.toHaveBeenCalled();
});

test('re-evaluates a generic button if checkout appears between decision and dispatch', async () => {
  const { task, confirmations } = setupReview(8);
  task.capture
    .mockResolvedValueOnce(observeRows(8, 'Continue'))
    .mockResolvedValue(observeRows(8, 'Continue', '$29'));
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Continue' })
    .mockResolvedValue(complete);
  await task.run();
  expect(task.decide.mock.calls[1]?.[0].feedback).toContain('target changed');
  expect(confirmations).toHaveLength(0);
  expect(task.perform).not.toHaveBeenCalled();
});

test('rechecks the destination patch of an approved vision-only swipe', async () => {
  const { task, confirmations } = setupReview(8);
  const screen = { ...observeRows(8, ''), uiTree: [], visualGrid: grid };
  task.capture.mockResolvedValueOnce(screen).mockResolvedValue({
    ...screen,
    visualGrid: changedCells(18, 1, '00'),
    screenshotBase64: 'changed',
  });
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: swipe, description: 'Scroll' })
    .mockResolvedValue(complete);
  await task.run();
  expect(confirmations).toMatchObject([
    {
      riskLevel: 'unknown',
      targetPoint: { ...swipe.from, displayWidth: screen.width, displayHeight: screen.height },
      targetEndPoint: swipe.to,
    },
  ]);
  expect(task.capture.mock.calls[1]).toEqual([8, true]);
  expect(task.perform).not.toHaveBeenCalled();
});

test.each([
  [0, undefined, 'tap'],
  [32, 499, 'tap'],
  [32, 500, 'long_press'],
] as const)(
  'reviews a %i px swipe lasting %s ms as a %s at its origin',
  async (distance, durationMs, type) => {
    const { task, confirmations } = setupReview();
    task.setLabel('Send message');
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        action: {
          type: 'swipe',
          from: { x: 50, y: 25 },
          to: { x: 50 + distance, y: 25 },
          durationMs,
        },
        description: 'Move slightly',
      })
      .mockResolvedValue(complete);

    await expect(task.run()).resolves.toMatchObject({
      status: 'completed',
      steps: [{ action: type }],
    });
    expect(confirmations).toMatchObject([{ actionKind: 'send', riskLevel: 'external' }]);
    expect(confirmations[0]?.targetEndPoint).toBeUndefined();
    expect(task.perform).toHaveBeenCalledWith(
      {
        type,
        x: 50,
        y: 25,
        ...(durationMs && { durationMs }),
        confirmationToken: confirmations[0]!.id,
        expectedTargetBounds: { left: 0, top: 0, right: 100, bottom: 50 },
      },
      0,
      packageName,
    );
  },
);

test.each([
  [40, 'tap'],
  [8, 'swipe'],
] as const)(
  'uses a device touch slop of %i and reviews a neutral same-button swipe as %s',
  async (touchSlopPx, type) => {
    const { task, confirmations } = setupReview(8);
    const screen = { ...observeRows(8, 'Continue'), touchSlopPx };
    task.capture.mockResolvedValue(screen);
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        description: 'Move',
        action: { type: 'swipe', from: { x: 50, y: 25 }, to: { x: 90, y: 25 } },
      })
      .mockResolvedValue(complete);
    await task.run();
    expect(confirmations).toMatchObject([{ riskLevel: 'unknown', allowTaskWide: false }]);
    expect(task.capture.mock.calls[1]).toEqual([8, false]);
    expect(task.perform).toHaveBeenCalledWith(
      expect.objectContaining({ type, confirmationToken: confirmations[0]!.id }),
      8,
      packageName,
    );
  },
);

const drag = { type: 'swipe', from: { x: 50, y: 25 }, to: { x: 50, y: 125 } } as const;

test.each([
  ['Note', 'Delete', true],
  ['Another note', 'Delete', false],
  ['Note', 'Publish', false],
] as const)(
  'rechecks both approved swipe endpoints before dragging %s to %s',
  async (source, destination, unchanged) => {
    const { task, confirmations } = setupReview(8);
    task.capture
      .mockResolvedValueOnce(observeRows(8, 'Note', 'Delete'))
      .mockResolvedValue(observeRows(8, source, destination));
    task.decide
      .mockResolvedValueOnce({ type: 'action', action: drag, description: 'Move note' })
      .mockResolvedValue(complete);

    await task.run();
    expect(confirmations).toMatchObject([{ actionKind: 'delete', riskLevel: 'irreversible' }]);
    if (unchanged) {
      expect(task.perform).toHaveBeenCalledWith(
        expect.objectContaining({
          ...drag,
          confirmationToken: confirmations[0]!.id,
          expectedTargetBounds: { left: 0, top: 0, right: 100, bottom: 50 },
          expectedSwipeEndBounds: { left: 0, top: 100, right: 100, bottom: 150 },
        }),
        8,
        packageName,
      );
    } else expect(task.perform).not.toHaveBeenCalled();
  },
);

test.each([0, 8])(
  'requires takeover without an observed payment amount on display %i',
  async (displayId) => {
    const { task, confirmations } = setupReview(displayId);
    const screen = observeRows(displayId, 'Pay', 'Recipient: Alice');
    if (displayId) screen.uiTree = [];
    task.capture.mockResolvedValue(screen);
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        action: tap,
        description: 'Pay $20 to Alice',
        sensitiveAction: 'pay',
      })
      .mockResolvedValue(complete);

    await expect(task.run()).resolves.toMatchObject({ pauseReason: 'payment', steps: [] });
    expect(confirmations).toHaveLength(0);
    expect(task.perform).not.toHaveBeenCalled();
  },
);

test.each([
  ['Place order', 'order'],
  ['确定', 'pay'],
] as const)('shows the observed transaction before dispatching %s', async (label, actionKind) => {
  const { task, confirmations } = setupReview();
  task.capture.mockResolvedValue(observeRows(0, label, '$19.90', 'Merchant: Alice', 'Order #123'));
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Continue' })
    .mockResolvedValue(complete);

  await expect(task.run()).resolves.toMatchObject({
    status: 'completed',
    steps: [{ action: 'tap' }],
  });
  expect(confirmations).toMatchObject([
    {
      actionKind,
      isPayment: true,
      allowTaskWide: false,
      transactionContext: {
        amounts: ['$19.90'],
        details: ['Merchant: Alice', 'Order #123'],
      },
    },
  ]);
  const confirmation = confirmations[0]!;
  for (const value of ['$19.90', 'Alice', '123'])
    expect(confirmation.transactionSummary).toContain(value);
  expect(task.perform).toHaveBeenCalledTimes(1);
  expect(task.perform).toHaveBeenCalledWith(
    expect.objectContaining({ ...tap, confirmationToken: confirmation.id }),
    0,
    packageName,
  );
});

test.each([
  ['amount', 0, 0, '$19.99', 'Alice', '123'],
  ['currency', 8, 8, '€19.90', 'Alice', '123'],
  ['recipient', 0, 0, '$19.90', 'Bob', '123'],
  ['order', 8, 8, '$19.90', 'Alice', '124'],
  ['missing amount', 8, 8, '', 'Alice', '123'],
  ['display', 0, 8, '$19.90', 'Alice', '123'],
] as const)(
  'discards payment approval if the %s changes despite an unchanged button',
  async (_change, displayId, currentDisplay, amount, recipient, order) => {
    const { task, confirmations } = setupReview(displayId);
    const before = observeRows(
      displayId,
      'Pay',
      'Slide',
      '$19.90',
      'Recipient: Alice',
      'Order #123',
    );
    const after = observeRows(
      currentDisplay,
      'Pay',
      'Slide',
      amount,
      'Recipient: ' + recipient,
      'Order #' + order,
    );
    task.capture.mockResolvedValueOnce(before);
    // The foreground handoff sees the original order. Only the final read reveals the change.
    if (!displayId) task.capture.mockResolvedValueOnce(before);
    task.capture.mockResolvedValueOnce(after).mockResolvedValue(before);
    task.decide
      .mockResolvedValueOnce({
        type: 'action',
        action: displayId ? drag : tap,
        description: 'Continue',
      })
      .mockResolvedValue(complete);

    await expect(task.run()).resolves.toMatchObject({ pauseReason: 'payment', steps: [] });
    expect(confirmations).toMatchObject([{ actionKind: 'pay', isPayment: true }]);
    expect(task.perform).not.toHaveBeenCalled();
  },
);

test('rejects swapped total and discount fields even when the set of amounts is unchanged', async () => {
  const { task, confirmations } = setupReview(8);
  const checkout = (total: string, discount: string) => {
    const screen = observeRows(8, 'Pay', total, discount);
    screen.uiTree[1]!.resourceId = 'app:id/total';
    screen.uiTree[2]!.resourceId = 'app:id/discount';
    return screen;
  };
  task.capture
    .mockResolvedValueOnce(checkout('$1', '$99'))
    .mockResolvedValue(checkout('$99', '$1'));
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Continue' })
    .mockResolvedValue(complete);

  await expect(task.run()).resolves.toMatchObject({ pauseReason: 'payment', steps: [] });
  expect(confirmations).toHaveLength(1);
  expect(task.perform).not.toHaveBeenCalled();
});

test('reobserves without tapping when the approved target changes before dispatch', async () => {
  const task = setup();
  const confirming = Promise.withResolvers<PhoneControlPendingConfirmation>();
  task.onChange.mockImplementation(({ pendingConfirmation }) => {
    if (pendingConfirmation) confirming.resolve(pendingConfirmation);
  });
  task.setLabel('Send message');
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Send the note' })
    .mockResolvedValueOnce({ type: 'error', summary: 'The button is no longer visible' });

  const result = task.run();
  const confirmation = await confirming.promise;
  task.setLabel('Delete message');
  task.gate.respondToConfirmation(confirmation.id, true);

  await expect(result).resolves.toMatchObject({ status: 'error', steps: [] });
  const [next] = task.decide.mock.calls[1]!;
  expect(next.feedback).toContain('target changed');
  expect(next.observation.uiTree[0]?.text).toBe('Delete message');
  expect(next.observation.screenshotBase64).toBe(screenshot);
  expect(task.perform).not.toHaveBeenCalled();
});

test.each([preferredModel, undefined])(
  'forwards the optional vision preference to the decision adapter: %j',
  async (visionModel) => {
    const task = setup();
    task.decide.mockResolvedValue(complete);
    await expect(task.run(visionModel)).resolves.toMatchObject({ status: 'completed' });
    expect(task.prepareDecision).toHaveBeenCalledWith(
      turnModel,
      expect.any(AbortSignal),
      visionModel,
    );
  },
);

test('discards approval when Android cannot restore the foreground target', async () => {
  const task = setup();
  task.setLabel('Send message');
  jest.spyOn(task.driver, 'restoreForeground').mockResolvedValue(null);
  const confirming = Promise.withResolvers<PhoneControlPendingConfirmation>();
  const paused = Promise.withResolvers<void>();
  task.onChange.mockImplementation(({ pendingConfirmation, pauseReason }) => {
    if (pendingConfirmation) confirming.resolve(pendingConfirmation);
    if (pauseReason === 'app_conflict') paused.resolve();
  });
  task.decide.mockResolvedValueOnce({ type: 'action', action: tap, description: 'Send' });
  const result = task.run();
  task.gate.respondToConfirmation((await confirming.promise).id, true);
  await paused.promise;
  expect(task.perform).not.toHaveBeenCalled();
  expect(task.capture).toHaveBeenCalledTimes(1);
  task.gate.stop();
  await expect(result).resolves.toMatchObject({ status: 'stopped' });
});

test('reuses task approval for the same observed control and asks again when it changes', async () => {
  const task = setup();
  const action = { type: 'action', action: tap, description: 'Tap the button' } as const;
  const approvals: PhoneControlPendingConfirmation[] = [];
  task.onChange.mockImplementation(({ pendingConfirmation }) => {
    if (!pendingConfirmation) return;
    approvals.push(pendingConfirmation);
    task.gate.respondToConfirmation(pendingConfirmation.id, 'task');
  });
  task.setLabel('Send message');
  task.decide
    .mockResolvedValueOnce(action)
    .mockResolvedValueOnce(action)
    .mockImplementationOnce(async (input) => {
      // Obtain a fresh snapshot of a different control before acting on it.
      expect(input.observation.uiTree[0]?.text).toBe('Send message');
      task.setLabel('Send attachment');
      return { type: 'capture' };
    })
    .mockResolvedValueOnce(action)
    .mockResolvedValue(complete);

  await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
  expect(task.perform).toHaveBeenCalledTimes(3);
  expect(approvals.map(({ targetDescription }) => targetDescription)).toEqual([
    'Send message',
    'Send attachment',
  ]);
  expect(task.perform.mock.calls[1]?.[0].confirmationToken).not.toBe(approvals[0]?.id);
});

test('resolves normalized 0..999 coordinates and supports tap_ref, double_tap, clear_text, and press_key', async () => {
  const task = setup();
  const baseScreen = observe('Open draft', true, 1);
  baseScreen.uiTree[0]!.ref = '@e1';
  Object.assign(baseScreen.uiTree[0]!, { editable: true, focused: true, searchAction: true });
  task.capture.mockResolvedValue(baseScreen);
  task.decide
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'tap', x: 139, y: 39, coordSpace: 'normalized' },
      description: 'Tap normalized button',
    })
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'tap_ref', ref: '@e1', refAction: 'click' },
      description: 'Click @e1',
    })
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'double_tap', x: 50, y: 25 },
      description: 'Double tap button',
    })
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'clear_text' },
      description: 'Clear input',
    })
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'press_key', key: 'enter' },
      description: 'Submit search',
    })
    .mockResolvedValue(complete);

  await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
  expect(task.perform).toHaveBeenNthCalledWith(1, { type: 'tap', x: 50, y: 25 }, 0, packageName);
  expect(task.perform).toHaveBeenNthCalledWith(
    2,
    { type: 'tap_ref', ref: '@e1', refAction: 'click' },
    0,
    packageName,
  );
  expect(task.perform).toHaveBeenNthCalledWith(
    3,
    { type: 'double_tap', x: 50, y: 25 },
    0,
    packageName,
  );
  expect(task.perform).toHaveBeenNthCalledWith(4, { type: 'clear_text' }, 0, packageName);
  expect(task.perform).toHaveBeenNthCalledWith(
    5,
    { type: 'press_key', key: 'enter', requireSearchAction: true },
    0,
    packageName,
  );
});

test('warns and aborts when repeating the same non-scroll action yields no screen change', async () => {
  const task = setup();
  task.capture.mockResolvedValue(observe('Open draft', true, 1));
  task.decide.mockResolvedValue({
    type: 'action',
    action: tap,
    description: 'Tap unchanging button',
  });

  await expect(task.run()).resolves.toMatchObject({
    status: 'error',
    summary: 'The screen stopped changing after repeated actions. Please check the app state.',
  });
  expect(task.decide.mock.calls.some(([input]) => input.feedback?.includes('did not change'))).toBe(
    true,
  );
});

test.each([true, false])(
  'uses the same guarded actions for planned and single-step searches (planned: %s)',
  async (planned) => {
    const task = setup();
    jest
      .spyOn(task.driver, 'captureForDecision')
      .mockImplementation((id) => task.driver.captureState(id, false));
    task.capture.mockImplementation(async (_id, include) => {
      const n = task.perform.mock.calls.length;
      const screen = observe(n === 3 ? 'Results' : n === 2 ? 'coffee' : 'Search', include, n);
      if (n === 1 || n === 2) {
        Object.assign(screen.uiTree[0]!, {
          index: 4,
          editable: true,
          focused: true,
          hintText: 'Search',
          searchAction: true,
        });
      }
      return screen;
    });
    task.perform.mockImplementation(async () => {
      task.gate.invalidateObservation();
      return { ok: true };
    });
    if (planned) {
      task.decide
        .mockResolvedValueOnce({
          type: 'plan',
          steps: [
            { type: 'tap', label: 'Search' },
            { type: 'fill', label: 'Search', text: 'coffee' },
            { type: 'search', label: 'Search' },
            { type: 'see', label: 'Results' },
          ],
        })
        .mockResolvedValue({ ...complete, evidence: 'Results' });
    } else {
      task.decide
        .mockResolvedValueOnce({
          type: 'action',
          action: { type: 'tap_ref', ref: '@e1' },
          description: 'Search',
        })
        .mockResolvedValueOnce({
          type: 'action',
          action: { type: 'input_text', text: 'coffee' },
          description: 'Enter query',
        })
        .mockResolvedValueOnce({
          type: 'action',
          action: { type: 'press_key', key: 'search' },
          description: 'Search',
        })
        .mockResolvedValue(complete);
    }
    await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
    expect(task.decide).toHaveBeenCalledTimes(planned ? 2 : 5);
    expect(task.perform.mock.calls.map(([action]) => action)).toEqual([
      { type: 'tap_ref', ref: '@e1' },
      { type: 'input_text', text: 'coffee' },
      { type: 'press_key', key: 'search', requireSearchAction: true },
    ]);
    expect(task.capture.mock.calls.filter(([, pixels]) => pixels)).toHaveLength(planned ? 0 : 1);
  },
);

test('waits for a page locally and only hides a keyboard that is still visible', async () => {
  const task = setup();
  let reads = 0;
  task.capture.mockImplementation(async (_id, include) => {
    const n = task.perform.mock.calls.length;
    const text = n === 0 ? 'Editing' : n === 2 ? 'Finished' : ++reads > 1 ? 'Next page' : 'Loading';
    return { ...observe(text, include, n), keyboardVisible: n === 0 };
  });
  task.decide
    .mockResolvedValueOnce({ type: 'plan', steps: [{ type: 'tap', label: 'Next page' }] })
    .mockResolvedValue({ ...complete, evidence: 'Finished' });
  jest.useFakeTimers();
  try {
    const done = task.run();
    await jest.advanceTimersByTimeAsync(500);
    await expect(done).resolves.toMatchObject({ status: 'completed' });
    expect(task.decide).toHaveBeenCalledTimes(2);
    expect(task.perform.mock.calls.map(([action]) => action)).toEqual([
      { type: 'back', requireKeyboardVisible: true },
      { type: 'tap_ref', ref: '@e1' },
    ]);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['duplicate', 'send', 'changed', 'unverified input', 'takeover'])(
  'discards the rest of a plan on %s without replaying the first action',
  async (scenario) => {
    const task = setup();
    const label = scenario === 'send' ? 'Send' : 'Open draft';
    task.capture.mockImplementation(async (_id, include) => {
      if (!task.perform.mock.calls.length) {
        const screen = observe('Search', include, 1);
        Object.assign(screen.uiTree[0]!, { editable: true, focused: true });
        return screen;
      }
      if (scenario === 'duplicate') return observeRows(0, label, label);
      const screen = observe(label, include, 2);
      if (scenario === 'changed') screen.packageName = 'com.example.other';
      return screen;
    });
    task.perform.mockImplementation(async () => {
      if (scenario === 'takeover') {
        task.gate.pause('manual');
        task.gate.resume();
      }
      return { ok: scenario !== 'unverified input' };
    });
    task.decide
      .mockResolvedValueOnce({
        type: 'plan',
        steps: [
          { type: 'fill', label: 'Search', text: 'coffee' },
          { type: 'tap', label },
        ],
      })
      .mockResolvedValue({ type: 'error', summary: 'Replan' });
    await expect(task.run()).resolves.toMatchObject({ status: 'error', summary: 'Replan' });
    expect(task.perform).toHaveBeenCalledTimes(1);
    expect(task.decide).toHaveBeenCalledTimes(2);
  },
);

test('does not certify an outdated success label from the preceding observation', async () => {
  const task = setup();
  task.decide
    .mockImplementationOnce(async () => {
      task.setLabel('Try again');
      return { ...complete, evidence: 'Open draft' };
    })
    .mockResolvedValue({ type: 'error', summary: 'The result changed' });
  await expect(task.run()).resolves.toMatchObject({ status: 'error' });
  expect(task.decide.mock.calls[1]?.[0].isVerifying).toBe(false);
});

test('a submit key without native search metadata requires user confirmation', async () => {
  const { task, confirmations } = setupReview();
  const screen = observe('Draft', true, 1);
  Object.assign(screen.uiTree[0]!, { editable: true, focused: true });
  task.capture.mockResolvedValue(screen);
  task.decide
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'press_key', key: 'enter' },
      description: 'Search',
    })
    .mockResolvedValue(complete);
  await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
  expect(confirmations).toMatchObject([{ riskLevel: 'unknown', allowTaskWide: false }]);
  expect(task.perform.mock.calls[0]?.[0].confirmationToken).toBe(confirmations[0]?.id);
});

const xhs = { packageName: 'com.xingin.xhs', label: '小红书' };
type Entry = Partial<PhoneControlObservation['uiTree'][number]>;
function page(activityName: string, ...entries: Entry[]): PhoneControlObservation {
  const screen = observe('', false, 1);
  return {
    ...screen,
    packageName: xhs.packageName,
    activityName,
    uiTree: entries.map((entry, index) => ({ ...screen.uiTree[0]!, index, ...entry })),
  };
}
const homePage = 'com.xingin.xhs.index.v2.IndexActivityV2';
const searchPage = 'com.xingin.alioth.search.GlobalSearchActivity';
const editPage = 'com.xingin.capa.lib.ttiv3.edit.CapaPortraitEditV2Activity';
const editor = { editable: true, focused: true };
function localTask(
  plan: NonNullable<Parameters<PhoneOperatorAgent['run']>[0]['request']['plan']>,
  screens: PhoneControlObservation[],
) {
  const task = setup({
    targetApp: xhs,
    continuingOnDisplay: true,
    request: { goal: 'Use Xiaohongshu', model: turnModel, maxSteps: 12, provenance, plan },
  });
  task.capture.mockImplementation(async () => screens[task.perform.mock.calls.length]!);
  task.onChange.mockImplementation(({ status }) => {
    if (status === 'confirming') task.gate.stop();
  });
  return task;
}

test('a completed operator sequence obtains fresh pixels when its last tap opens a canvas', async () => {
  const task = setup();
  task.capture.mockImplementation(async (_, pixels) =>
    !task.perform.mock.calls.length
      ? observe('Chart', pixels, 1)
      : { ...observe('', pixels, 2), uiTree: [] },
  );
  task.decide
    .mockResolvedValueOnce({ type: 'plan', steps: [{ type: 'tap', label: 'Chart' }] })
    .mockResolvedValue({ type: 'error', summary: 'No data' });
  await expect(task.run()).resolves.toMatchObject({ status: 'error', summary: 'No data' });
  expect(task.decide.mock.calls[1]?.[0].observation.screenshotBase64).toBe(screenshot);
  expect(task.perform).toHaveBeenCalledTimes(1);
});

test('a supplied plan validates its final label without an operator call', async () => {
  const task = localTask(
    {
      type: 'plan',
      steps: [
        { type: 'tap', label: 'Details' },
        { type: 'see', label: 'Train schedule' },
      ],
    },
    [page('List', { text: 'Details' }), page('Trip', { text: 'Train schedule' })],
  );
  await expect(task.run()).resolves.toMatchObject({
    status: 'completed',
    summary: JSON.stringify({ observed: 'Train schedule' }),
  });
  expect(task.prepareDecision).not.toHaveBeenCalled();
  expect(task.perform).toHaveBeenCalledTimes(1);
});

test.each(['ambiguous', 'user takeover', 'input text', 'stale result'])(
  'a chat plan requires fresh visible evidence after %s and never replays a tap',
  async (scenario) => {
    const list = page('List', { text: 'Details' });
    const detail = page('Details', { text: 'Schedule', editable: scenario === 'input text' });
    const task = localTask(
      {
        type: 'plan',
        steps: [
          { type: 'tap', label: 'Details' },
          { type: 'see', label: 'Schedule' },
        ],
      },
      [list, detail],
    );
    if (scenario === 'ambiguous') list.uiTree.push({ ...list.uiTree[0]!, index: 1 });
    if (scenario === 'user takeover')
      task.perform.mockImplementationOnce(async () => {
        task.gate.pause('manual');
        task.gate.resume();
        return { ok: true };
      });
    if (scenario === 'stale result') {
      task.capture
        .mockResolvedValueOnce(list)
        .mockResolvedValueOnce(list)
        .mockResolvedValueOnce(detail)
        .mockResolvedValue(page('Details', { text: 'Unavailable' }));
    }
    task.decide.mockResolvedValue({ type: 'error', summary: 'Recheck' });
    jest.useFakeTimers();
    try {
      const result = task.run();
      await jest.advanceTimersByTimeAsync(4000);
      await expect(result).resolves.toMatchObject({ status: 'error', summary: 'Recheck' });
      expect(task.perform).toHaveBeenCalledTimes(scenario === 'ambiguous' ? 0 : 1);
      expect(task.decide).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  },
);

test.each(['Publish', 'Pay', 'Delete'])('a chat plan cannot dispatch %s', async (label) => {
  const task = localTask(
    {
      type: 'plan',
      steps: [
        { type: 'tap', label },
        { type: 'see', label: 'Done' },
      ],
    },
    [page('Details', { text: label })],
  );
  await expect(task.run()).resolves.toMatchObject({ status: 'action_denied' });
  expect(task.perform).not.toHaveBeenCalled();
  expect(task.prepareDecision).not.toHaveBeenCalled();
});

test.each([
  { label: 'Save draft', action: { type: 'tap_ref', ref: '@e1' } },
  { label: 'Publish', action: { type: 'tap_ref', ref: '@e1' } },
  { label: 'Replace', action: { type: 'input_text', text: 'new text' } },
  { label: 'Rewrite', action: { type: 'input_text', text: 'other text' } },
  { label: 'Clear', action: { type: 'clear_text' } },
] as const)(
  'a replacement decision cannot use $label to expand a draft request',
  async ({ label, action }) => {
    const task = localTask({ type: 'draft', text: 'new text' }, [
      page('Home', { text: 'New note' }),
      page(
        'Compose',
        { text: label },
        { ...editor, text: label === 'Replace' ? 'Existing work' : '' },
      ),
    ]);
    task.perform.mockImplementationOnce(async () => {
      task.gate.pause('manual');
      task.gate.resume();
      return { ok: true };
    });
    task.decide.mockResolvedValue({ type: 'action', description: label, action });
    await expect(task.run()).resolves.toMatchObject({ status: 'action_denied' });
    expect(task.perform).toHaveBeenCalledTimes(1);
    expect(task.decide).toHaveBeenCalledTimes(1);
  },
);

test('searches and reads note evidence without model decisions, approvals or screenshots', async () => {
  const query = 'parks';
  const task = localTask({ type: 'search', query, read: true }, [
    page(homePage, { contentDescription: '搜索' }),
    page(searchPage, { ...editor, text: '搜索, ' }, { text: '搜索' }),
    page(searchPage, { ...editor, text: '搜索, ' + query }, { text: '搜索' }),
    page(
      searchPage,
      { text: query },
      { text: '综合' },
      {
        className: 'android.widget.FrameLayout',
        bounds: { left: 10, right: 178, top: 150, bottom: 550 },
      },
      {
        className: 'android.widget.TextView',
        text: 'A day outside',
        clickable: false,
        bounds: { left: 16, right: 170, top: 430, bottom: 490 },
      },
    ),
    page(
      'com.xingin.matrix.notedetail.NoteDetailActivity',
      { resourceId: 'nickNameTV', text: 'Jane' },
      ...['A day outside', 'Take the bus'].map((text) => ({
        text,
        className: 'android.widget.TextView',
        bounds: { left: 12, right: 350, top: 240, bottom: 330 },
      })),
    ),
  ]);
  task.perform
    .mockResolvedValueOnce({ ok: true })
    .mockResolvedValueOnce({ ok: false, message: 'input_unverified' });
  await expect(task.run()).resolves.toMatchObject({
    status: 'completed',
    summary: expect.stringContaining('Take the bus'),
  });
  expect(task.prepareDecision).not.toHaveBeenCalled();
  expect(task.capture.mock.calls.every(([, pixels]) => !pixels)).toBe(true);
  expect(task.perform.mock.calls.map(([a]) => a.type)).toEqual([
    'tap_ref',
    'input_text',
    'tap_ref',
    'tap_ref',
  ]);
});

test('draft stops on verified final review and never selects a publish or save control', async () => {
  const tabs = ['首页', '市集', '发布', '消息，1条未读', '我'].map((contentDescription, i) => ({
    contentDescription,
    center: { x: i * 70 + 35, y: 600 },
    bounds: { left: 70 * i, right: 70 * (i + 1), top: 575, bottom: 625 },
  }));
  const task = localTask({ type: 'draft', text: 'A walk' }, [
    page('Article', { contentDescription: '评论框' }, { contentDescription: '点赞 89' }),
    page('Results', { text: '搜索' }, { text: '返回' }),
    page('Search history', { text: '搜索' }, { ...editor, searchAction: true }),
    page(homePage, ...tabs),
    page(homePage, { text: '取消' }, { text: '从相册选择' }, { text: '写文字' }),
    page(editPage, { text: '写长文' }, { text: '写想法' }, { text: '说点什么或提个问题...' }),
    page(editPage, { text: '写想法' }, editor),
    page(editPage, { text: '写想法' }, { ...editor, text: 'A walk' }, { text: '下一步' }),
    page(
      'com.xingin.capa.lib.ttiv3.preview.CapaPictureReviewV3Activity',
      { text: '预览', clickable: false },
      { text: '下一步', contentDescription: '确认' },
    ),
    page(
      'com.xingin.capa.post.platform.activity.CapaPostNotePlatformActivity',
      { text: '存草稿' },
      { text: '发笔记' },
    ),
  ]);
  await expect(task.run()).resolves.toMatchObject({
    status: 'completed',
    summary: expect.stringContaining('final review'),
  });
  expect(task.prepareDecision).not.toHaveBeenCalled();
  expect(task.perform.mock.calls.map(([a]) => (a.type === 'tap_ref' ? a.ref : a.type))).toEqual([
    'back',
    '@e2',
    'back',
    '@e3',
    '@e3',
    '@e3',
    'input_text',
    '@e3',
    '@e2',
  ]);
});

test.each([
  { text: 'Search, parks and lakes' },
  { text: 'Search, parks', isShowingHintText: true },
  { text: 'parks', resourceId: 'other' },
  { text: 'parks', focused: false },
])('an uncertain write never causes another paste or a model retry: %j', async (after) => {
  const task = localTask({ type: 'search', query: 'parks', read: true }, [
    page(searchPage, { ...editor, searchAction: true }),
    page(searchPage, { ...editor, searchAction: true, ...after }),
  ]);
  task.perform.mockResolvedValueOnce({ ok: false, message: 'input_unverified' });
  await expect(task.run()).resolves.toMatchObject({
    status: 'error',
    summary: expect.stringContaining('input_unverified'),
  });
  expect(task.perform).toHaveBeenCalledTimes(1);
  expect(task.prepareDecision).not.toHaveBeenCalled();
});

test.each([
  ['ready', 'completed'],
  ['ready during retry', 'completed'],
  ['still loading', 'error'],
  ['takeover', 'error'],
  ['ambiguous', 'error'],
  ['sensitive', 'action_denied'],
  ['repeat input', 'action_denied'],
] as const)(
  'rechecks a late draft preview after a malformed decision: %s',
  async (scenario, status) => {
    const text = 'Morning walk';
    const screens = [
      page('Home', { text: 'New note' }),
      page('Editor', editor),
      page('Editor', { ...editor, text }, { text: 'Next' }),
      page('Loading', { text: 'Preparing' }),
      page('Review', { text: 'Save draft' }, { text: 'Publish' }),
    ];
    const task = localTask({ type: 'draft', text }, screens);
    if (scenario === 'ready during retry' || scenario === 'still loading')
      task.decide.mockRejectedValueOnce(new PhoneDecisionFormatError());
    task.decide
      .mockImplementationOnce(async () => {
        if (scenario === 'still loading') throw new PhoneDecisionFormatError();
        screens[3] = page(
          'Preview',
          { text: 'Preview', clickable: false },
          { text: 'Next', contentDescription: scenario === 'sensitive' ? 'Publish' : undefined },
          ...(scenario === 'ambiguous' ? [{ text: 'Next' }] : []),
        );
        if (scenario === 'takeover') {
          task.gate.pause('manual');
          task.gate.resume();
        }
        if (scenario === 'repeat input')
          screens[3] = page('Other', { ...editor, hintText: 'Title' });
        throw new PhoneDecisionFormatError();
      })
      .mockResolvedValueOnce(
        scenario === 'repeat input'
          ? { type: 'action', action: { type: 'input_text', text }, description: 'Retype' }
          : { type: 'error', summary: 'Cannot verify a safe step' },
      );
    jest.useFakeTimers();
    try {
      const result = task.run();
      await jest.advanceTimersByTimeAsync(7000);
      await expect(result).resolves.toMatchObject({ status });
      expect(task.decide).toHaveBeenCalledTimes(
        scenario === 'ready' || scenario === 'sensitive' ? 1 : 2,
      );
      expect(task.perform.mock.calls.map(([a]) => (a.type === 'tap_ref' ? a.ref : a.type))).toEqual(
        ['@e1', 'input_text', '@e2', ...(status === 'completed' ? ['@e2'] : [])],
      );
    } finally {
      jest.useRealTimers();
    }
  },
);

test('a search changed during pre-dispatch verification cannot use the earlier description', async () => {
  const task = setup();
  const results = page(
    'Search',
    { text: '搜索' },
    {
      ...editor,
      text: '树木',
      searchAction: true,
      bounds: { left: 104, top: 0, right: 356, bottom: 50 },
    },
  );
  const changed = {
    ...results,
    uiTree: results.uiTree.map((node) => (node.editable ? { ...node, text: '其他' } : node)),
  };
  task.capture.mockResolvedValueOnce(results).mockResolvedValue(changed);
  task.decide
    .mockResolvedValueOnce({
      type: 'action',
      action: { type: 'tap_ref', ref: '@e1' },
      description: '提交“树木”搜索',
    })
    .mockResolvedValueOnce({ type: 'error', summary: 'Query changed' });
  await expect(task.run()).resolves.toMatchObject({ status: 'error', summary: 'Query changed' });
  expect(task.perform).not.toHaveBeenCalled();
  expect(task.decide.mock.calls[1]?.[0].feedback).toContain('target changed');
});

test('an operator-assisted write hands the verified editor back to the same draft plan', async () => {
  const text = 'Morning walk';
  const task = localTask({ type: 'draft', text }, [
    page('Custom writer', { ...editor, hintText: 'Write here' }),
    page('Custom writer', { ...editor, text }, { text: 'Preview' }),
    page('Review', { text: 'Save draft' }, { text: 'Publish' }),
  ]);
  task.decide
    .mockResolvedValueOnce({
      type: 'action',
      description: 'Type draft',
      action: { type: 'input_text', text },
    })
    .mockRejectedValue(new Error('unnecessary decision'));
  jest.useFakeTimers();
  try {
    const result = task.run();
    await jest.advanceTimersByTimeAsync(4000);
    await expect(result).resolves.toMatchObject({ status: 'completed' });
    expect(task.decide).toHaveBeenCalledTimes(1);
    expect(task.perform.mock.calls.map(([a]) => a.type)).toEqual(['input_text', 'tap_ref']);
  } finally {
    jest.useRealTimers();
  }
});

test('a malformed decision gets one fresh observation and never repeats the preceding action', async () => {
  const task = setup();
  task.decide
    .mockResolvedValueOnce({ type: 'action', action: tap, description: 'Open' })
    .mockRejectedValue(new PhoneDecisionFormatError());
  await expect(task.run()).resolves.toMatchObject({
    status: 'error',
    summary: expect.stringContaining('invalid decision'),
  });
  expect(task.perform).toHaveBeenCalledTimes(1);
  expect(task.decide).toHaveBeenCalledTimes(3);
  const [, first, retry] = task.decide.mock.calls;
  expect(retry![0].observation.capturedAt).toBeGreaterThan(first![0].observation.capturedAt);
  expect(retry![0].feedback).toContain('JSON');
});

test('drafting in an app with a single editor does not require a tab bar or a preview wizard', async () => {
  const app = { packageName: 'com.example.journal', label: 'Journal' };
  const text = 'Morning walk';
  const task = setup({
    targetApp: app,
    continuingOnDisplay: true,
    request: {
      goal: 'Prepare a note',
      plan: { type: 'draft', text },
      model: turnModel,
      maxSteps: 4,
      provenance,
    },
  });
  const screens = [
    page('Library', { text: 'New note' }),
    page('Editor', editor),
    page('Editor', { ...editor, text }, { text: 'Publish' }),
  ];
  task.capture.mockImplementation(async () => ({
    ...screens[task.perform.mock.calls.length]!,
    packageName: app.packageName,
  }));
  await expect(task.run()).resolves.toMatchObject({ status: 'completed' });
  expect(task.perform.mock.calls.map(([action]) => action.type)).toEqual(['tap_ref', 'input_text']);
  expect(task.prepareDecision).not.toHaveBeenCalled();
});

test('another app can search via its native editor action and read a single-column list', async () => {
  const app = { packageName: 'com.example.library', label: 'Library' };
  const request = {
    goal: 'Find books',
    model: turnModel,
    maxSteps: 6,
    provenance,
    plan: { type: 'search' as const, query: 'trees', read: false },
  };
  const task = setup({ targetApp: app, continuingOnDisplay: true, request });
  const screens = [
    page('Library', { ...editor, searchAction: true }),
    page('Library', { ...editor, text: 'trees', searchAction: true }),
    page(
      'Library',
      { text: 'trees' },
      { bounds: { left: 0, right: 360, top: 140, bottom: 214 } },
      {
        clickable: false,
        text: 'Trees of Asia',
        bounds: { left: 8, right: 310, top: 152, bottom: 195 },
      },
    ),
  ];
  task.capture.mockImplementation(async () => ({
    ...screens[task.perform.mock.calls.length]!,
    packageName: app.packageName,
  }));
  await expect(task.run()).resolves.toMatchObject({
    status: 'completed',
    summary: expect.stringContaining('Trees of Asia'),
  });
  expect(task.prepareDecision).not.toHaveBeenCalled();
  expect(task.perform.mock.calls[1]![0]).toMatchObject({
    type: 'press_key',
    key: 'search',
    requireSearchAction: true,
  });
});
