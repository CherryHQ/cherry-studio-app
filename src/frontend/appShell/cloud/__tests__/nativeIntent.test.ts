import { cloudAmdReturn, redirectCloudAmdSystemPath } from '../nativeIntent';

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { scheme: 'cherrystudio-dev' } },
}));

const path = 'cherrystudio-dev://navigate/settings/provider';

afterEach(() => {
  cloudAmdReturn.consume();
  cloudAmdReturn.consumeManualReturn();
  cloudAmdReturn.consumeBrowserOpen();
});

test('opens chat and stages a refresh when the AMD link starts the app', () => {
  expect(redirectCloudAmdSystemPath({ path, initial: true })).toBe('/');
  expect(cloudAmdReturn.consume()).toBe(true);
  expect(cloudAmdReturn.consume()).toBe(false);
});

test('hands a warm AMD link to the app shell without replacing the current route', () => {
  const onReturn = jest.fn();
  const unsubscribe = cloudAmdReturn.subscribe(onReturn);
  expect(redirectCloudAmdSystemPath({ path, initial: false })).toBeNull();
  unsubscribe();
  expect(onReturn).toHaveBeenCalledTimes(1);
  expect(cloudAmdReturn.getSnapshot()).toBe(true);
});

test('leaves unrelated links to the rest of the native router', () => {
  expect(
    redirectCloudAmdSystemPath({ path: 'cherrystudio-dev://uu-remote/callback', initial: true }),
  ).toBeUndefined();
  expect(cloudAmdReturn.getSnapshot()).toBe(false);
});

test('a manual browser return remembers the activating account exactly once', () => {
  cloudAmdReturn.markBrowserOpened({ accountId: 'cloud-user', activating: true });
  expect(cloudAmdReturn.consumeBrowserOpen()).toEqual({
    accountId: 'cloud-user',
    activating: true,
  });
  expect(cloudAmdReturn.consumeBrowserOpen()).toBeUndefined();
  expect(cloudAmdReturn.getSnapshot()).toBe(false);
});

test('stages and consumes a manual browser close once while a browser visit is open', () => {
  const onChange = jest.fn();
  const unsubscribe = cloudAmdReturn.subscribe(onChange);

  cloudAmdReturn.markBrowserClosed(999);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(false);
  expect(onChange).not.toHaveBeenCalled();

  const { visitId } = cloudAmdReturn.markBrowserOpened({
    accountId: 'cloud-user',
    activating: true,
  });
  cloudAmdReturn.markBrowserClosed(visitId);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(true);
  expect(cloudAmdReturn.consumeManualReturn()).toBe(true);
  expect(cloudAmdReturn.consumeManualReturn()).toBe(false);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(false);

  unsubscribe();
});

test('ignores manual close and clears staged manual return when a deep link arrives', () => {
  const { visitId, signal } = cloudAmdReturn.markBrowserOpened({
    accountId: 'cloud-user',
    activating: true,
  });
  expect(signal.aborted).toBe(false);

  cloudAmdReturn.markBrowserClosed(visitId);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(true);

  expect(redirectCloudAmdSystemPath({ path: 'cherrystudio-dev://other', initial: false })).toBe(
    undefined,
  );
  expect(signal.aborted).toBe(false);

  expect(redirectCloudAmdSystemPath({ path, initial: false })).toBeNull();
  expect(signal.aborted).toBe(true);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(false);
  expect(cloudAmdReturn.getSnapshot()).toBe(true);

  cloudAmdReturn.markBrowserClosed(visitId);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(false);
});

test('isolates visitId ownership across overlapping browser opens', () => {
  const first = cloudAmdReturn.markBrowserOpened({ accountId: 'account-a', activating: true });
  cloudAmdReturn.markBrowserClosed(first.visitId);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(true);

  const second = cloudAmdReturn.markBrowserOpened({ accountId: 'account-b', activating: false });
  expect(first.signal.aborted).toBe(true);
  expect(second.signal.aborted).toBe(false);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(false);

  expect(cloudAmdReturn.consumeBrowserOpen(first.visitId)).toBeUndefined();
  cloudAmdReturn.markBrowserClosed(first.visitId);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(false);

  cloudAmdReturn.markBrowserClosed(second.visitId);
  expect(cloudAmdReturn.getManualReturnSnapshot()).toBe(true);
  expect(cloudAmdReturn.consumeBrowserOpen()).toEqual({
    accountId: 'account-b',
    activating: false,
  });
});
