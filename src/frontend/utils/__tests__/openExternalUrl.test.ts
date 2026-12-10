import { Linking, Platform } from 'react-native';

import {
  openAlipayAppUrl,
  openAuthBrowserSession,
  openExternalUrl,
  openInAppBrowser,
  openSystemBrowserUrl,
} from '../openExternalUrl';

jest.mock('expo-web-browser', () => ({
  dismissBrowser: jest.fn(),
  openAuthSessionAsync: jest.fn(),
  openBrowserAsync: jest.fn(),
  WebBrowserPresentationStyle: { PAGE_SHEET: 'pageSheet' },
  WebBrowserResultType: {
    CANCEL: 'cancel',
    DISMISS: 'dismiss',
    OPENED: 'opened',
    LOCKED: 'locked',
  },
}));

jest.mock('react-native', () => {
  return {
    Linking: {
      canOpenURL: jest.fn(),
      openURL: jest.fn(),
    },
    Platform: {
      OS: 'ios',
      select: jest.fn((options) => options.ios ?? options.default),
    },
  };
});

const {
  dismissBrowser: dismissBrowserMock,
  openAuthSessionAsync: openAuthSessionAsyncMock,
  openBrowserAsync: openBrowserAsyncMock,
} = jest.requireMock('expo-web-browser') as Record<string, jest.Mock>;
const openURLMock = Linking.openURL as jest.Mock;

const defaultOptions = {
  createTask: false,
  showInRecents: false,
  showTitle: true,
  presentationStyle: 'pageSheet',
  dismissButtonStyle: 'close',
};

async function flushMicrotasks(turns = 6) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

describe('openSystemBrowserUrl', () => {
  beforeEach(() => jest.resetAllMocks());

  it.each(['ios', 'android'])(
    'opens the original HTTPS checkout string on %s',
    async (platform) => {
      (Platform as { OS: string }).OS = platform;
      const url = 'HTTPS://Pay.example.com:443/start?app_checkout=a%2fb+b&x=1&x=2#original';

      await expect(openSystemBrowserUrl(`  ${url}  `)).resolves.toBeUndefined();

      expect(openURLMock).toHaveBeenCalledWith(url);
      expect(openBrowserAsyncMock).not.toHaveBeenCalled();
      expect(openAuthSessionAsyncMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    '  ',
    'broken',
    'https://',
    '//pay.example.com',
    'http://pay.example.com',
    'alipay://checkout',
  ])('rejects invalid or non-HTTPS target %s', async (url) => {
    await expect(openSystemBrowserUrl(url)).rejects.toThrow('Expected a valid HTTPS URL');
    expect(openURLMock).not.toHaveBeenCalled();
    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
  });

  it('propagates a system browser launch failure', async () => {
    const error = new Error('Browser unavailable');
    openURLMock.mockRejectedValueOnce(error);

    await expect(openSystemBrowserUrl('https://pay.example.com')).rejects.toBe(error);
    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
  });
});

describe('openAlipayAppUrl', () => {
  const canOpen = jest.mocked(Linking.canOpenURL);
  beforeEach(() => jest.resetAllMocks());

  test('checks and launches the trimmed original URI without serializing it', async () => {
    const url = 'Alipays://Pay/route?a=%2f+b&x=1&x=2#original';
    canOpen.mockResolvedValue(true);
    await expect(openAlipayAppUrl(`  ${url}  `)).resolves.toBe('opened');
    expect(canOpen).toHaveBeenCalledWith(url);
    expect(openURLMock).toHaveBeenCalledWith(url);
    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
  });

  test.each([
    '',
    'broken',
    'https://qr.example/pay',
    'http://qr.example/pay',
    'alipay://pay',
    'intent://pay',
  ])('rejects unexpected input %s before consulting native linking', async (url) => {
    await expect(openAlipayAppUrl(url)).rejects.toThrow('Expected an alipays: URL');
    expect(canOpen).not.toHaveBeenCalled();
    expect(openURLMock).not.toHaveBeenCalled();
    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
  });

  test('reports missing package visibility or installation without launching', async () => {
    canOpen.mockResolvedValue(false);
    await expect(openAlipayAppUrl('alipays://pay')).resolves.toBe('unavailable');
    expect(openURLMock).not.toHaveBeenCalled();
  });

  test('reports native launch and capability check failures', async () => {
    canOpen.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('check failed'));
    openURLMock.mockRejectedValueOnce(new Error('launch failed'));
    await expect(openAlipayAppUrl('alipays://pay')).rejects.toThrow('launch failed');
    await expect(openAlipayAppUrl('alipays://pay')).rejects.toThrow('check failed');
    expect(openURLMock).toHaveBeenCalledTimes(1);
  });
});

describe('openExternalUrl', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    (Platform as { OS: string }).OS = 'ios';
    (Platform.select as jest.Mock).mockImplementation((options) => options.ios ?? options.default);
  });

  it.each(['https://example.com', 'http://example.com', 'HTTPS://example.com'])(
    'opens web URL %s with Expo WebBrowser first',
    async (url) => {
      openBrowserAsyncMock.mockResolvedValue({ type: 'opened' });

      await openExternalUrl(` ${url} `);

      expect(openBrowserAsyncMock).toHaveBeenCalledWith(url, defaultOptions);
      expect(openURLMock).not.toHaveBeenCalled();
    },
  );

  it('falls back to Linking when Expo WebBrowser fails', async () => {
    openBrowserAsyncMock.mockRejectedValue(new Error('unavailable'));
    openURLMock.mockResolvedValue(true);

    await openExternalUrl('https://example.com');

    expect(openBrowserAsyncMock).toHaveBeenCalledWith('https://example.com', defaultOptions);
    expect(openURLMock).toHaveBeenCalledWith('https://example.com');
  });

  it.each([
    'https://apps.apple.com/app/id1642306791',
    'https://apps.apple.com.cn/cn/app/id1642306791',
    'https://itunes.apple.com/app/id1642306791',
    'https://play.google.com/store/apps/details?id=com.example.app',
    'HTTPS://APPS.APPLE.COM/us/app/id1642306791',
  ])('opens store URL %s directly through Linking without an in-app browser', async (url) => {
    openURLMock.mockResolvedValue(true);

    await openExternalUrl(url);

    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
    expect(openURLMock).toHaveBeenCalledWith(url);
  });

  it('keeps lookalike store subdomains inside the in-app browser', async () => {
    openBrowserAsyncMock.mockResolvedValue({ type: 'opened' });

    await openExternalUrl('https://apps.apple.com.example.com/');

    expect(openBrowserAsyncMock).toHaveBeenCalledWith(
      'https://apps.apple.com.example.com/',
      defaultOptions,
    );
    expect(openURLMock).not.toHaveBeenCalled();
  });

  it.each(['mailto:user@example.com', 'tel:+123456789', 'sms:+123456789', 'geo:0,0'])(
    'opens supported external scheme %s without a browser',
    async (url) => {
      openURLMock.mockResolvedValue(true);

      await openExternalUrl(url);

      expect(openBrowserAsyncMock).not.toHaveBeenCalled();
      expect(openURLMock).toHaveBeenCalledWith(url);
    },
  );

  it('ignores an unavailable external application', async () => {
    openURLMock.mockRejectedValue(new Error('No application available'));

    await expect(openExternalUrl('mailto:user@example.com')).resolves.toBeUndefined();

    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
  });

  it.each([
    '   ',
    'not a URL',
    '/local/document.pdf',
    'https://',
    'file:///storage/emulated/0/document.pdf',
    ' FILE:///storage/emulated/0/document.pdf ',
    'content://documents/document/123',
    'data:text/html,hello',
    'javascript:alert(1)',
    'blob:https://example.com/document',
    'intent://document#Intent;scheme=file;end',
    'custom-app://document',
  ])('does not send unsupported URL %s to native openers', async (url) => {
    await openExternalUrl(url);

    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
    expect(openURLMock).not.toHaveBeenCalled();
  });

  it('ignores a web URL when both openers fail', async () => {
    openBrowserAsyncMock.mockRejectedValue(new Error('Browser unavailable'));
    openURLMock.mockRejectedValue(new Error('No application available'));

    await expect(openExternalUrl('https://example.com')).resolves.toBeUndefined();
  });

  it('merges caller options without forwarding internal control options', async () => {
    openBrowserAsyncMock.mockResolvedValue({ type: 'opened' });
    const controller = new AbortController();

    await openInAppBrowser('https://example.com', {
      showTitle: false,
      dismissButtonStyle: 'done',
      signal: controller.signal,
      fallbackToSystemBrowser: true,
    });

    expect(openBrowserAsyncMock).toHaveBeenCalledWith('https://example.com', {
      ...defaultOptions,
      showTitle: false,
      dismissButtonStyle: 'done',
    });
  });

  it('passes shared options and overrides in openAuthBrowserSession', async () => {
    openAuthSessionAsyncMock.mockResolvedValue({ type: 'cancel' });

    await openAuthBrowserSession('https://auth.example.com', 'cherrystudio://auth/callback', {
      preferEphemeralSession: true,
    });

    expect(openAuthSessionAsyncMock).toHaveBeenCalledWith(
      'https://auth.example.com',
      'cherrystudio://auth/callback',
      {
        ...defaultOptions,
        preferEphemeralSession: true,
      },
    );
  });

  it('returns undefined without opening when signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      openInAppBrowser('https://example.com', { signal: controller.signal }),
    ).resolves.toBeUndefined();

    expect(openBrowserAsyncMock).not.toHaveBeenCalled();
    expect(dismissBrowserMock).not.toHaveBeenCalled();
  });

  it('dismisses the in-app browser when signal aborts on iOS and swallows errors', async () => {
    let resolveFirst!: (value: { type: string }) => void;
    openBrowserAsyncMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    dismissBrowserMock.mockRejectedValueOnce(new Error('not presented'));

    const controller = new AbortController();
    const pending = openInAppBrowser('https://example.com', { signal: controller.signal });

    controller.abort();
    await Promise.resolve();
    expect(dismissBrowserMock).toHaveBeenCalledTimes(1);

    resolveFirst({ type: 'dismiss' });
    await expect(pending).resolves.toEqual({ type: 'dismiss' });
  });

  it('does not call dismissBrowser when signal aborts on Android', async () => {
    (Platform as { OS: string }).OS = 'android';
    let resolveBrowser!: (value: { type: string }) => void;
    openBrowserAsyncMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveBrowser = resolve;
        }),
    );

    const controller = new AbortController();
    const pending = openInAppBrowser('https://example.com', { signal: controller.signal });

    controller.abort();
    await Promise.resolve();
    expect(dismissBrowserMock).not.toHaveBeenCalled();

    resolveBrowser({ type: 'opened' });
    await pending;
  });

  it('returns locked without stealing active session ownership on concurrent iOS opens', async () => {
    let resolveFirst!: (value: { type: string }) => void;
    openBrowserAsyncMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    dismissBrowserMock.mockResolvedValue(undefined);

    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstPending = openInAppBrowser('https://first.example.com', {
      signal: firstController.signal,
    });
    const secondResult = await openInAppBrowser('https://second.example.com', {
      signal: secondController.signal,
    });

    expect(secondResult).toEqual({ type: 'locked' });
    expect(openBrowserAsyncMock).toHaveBeenCalledTimes(1);

    secondController.abort();
    await Promise.resolve();
    expect(dismissBrowserMock).not.toHaveBeenCalled();

    firstController.abort();
    await Promise.resolve();
    expect(dismissBrowserMock).toHaveBeenCalledTimes(1);

    resolveFirst({ type: 'dismiss' });
    await expect(firstPending).resolves.toEqual({ type: 'dismiss' });
  });

  it('waits for pending iOS dismissal before reopening and ignores stale cleanup', async () => {
    let resolveFirst!: (value: { type: string }) => void;
    let resolveSecond!: (value: { type: string }) => void;
    let resolveDismiss!: () => void;
    openBrowserAsyncMock
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          }),
      );
    dismissBrowserMock
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveDismiss = resolve;
          }),
      )
      .mockResolvedValueOnce(undefined);

    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstPending = openInAppBrowser('https://first.example.com', {
      signal: firstController.signal,
    });

    firstController.abort();
    await Promise.resolve();
    expect(dismissBrowserMock).toHaveBeenCalledTimes(1);

    const secondPending = openInAppBrowser('https://second.example.com', {
      signal: secondController.signal,
    });
    await Promise.resolve();
    expect(openBrowserAsyncMock).toHaveBeenCalledTimes(1);

    resolveDismiss();
    await flushMicrotasks();
    expect(openBrowserAsyncMock).toHaveBeenCalledTimes(2);
    expect(openBrowserAsyncMock).toHaveBeenLastCalledWith(
      'https://second.example.com',
      defaultOptions,
    );

    // Late resolution of the first session must not clear the second session's ownership.
    resolveFirst({ type: 'dismiss' });
    await expect(firstPending).resolves.toEqual({ type: 'dismiss' });

    secondController.abort();
    await flushMicrotasks();
    expect(dismissBrowserMock).toHaveBeenCalledTimes(2);

    resolveSecond({ type: 'dismiss' });
    await expect(secondPending).resolves.toEqual({ type: 'dismiss' });
  });

  it('returns undefined when aborted while waiting on a pending iOS dismissal', async () => {
    let resolveFirst!: (value: { type: string }) => void;
    let resolveDismiss!: () => void;
    openBrowserAsyncMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    dismissBrowserMock.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveDismiss = resolve;
        }),
    );

    const firstController = new AbortController();
    const secondController = new AbortController();
    const firstPending = openInAppBrowser('https://first.example.com', {
      signal: firstController.signal,
    });

    firstController.abort();
    await flushMicrotasks();

    const secondPending = openInAppBrowser('https://second.example.com', {
      signal: secondController.signal,
    });
    secondController.abort();
    resolveDismiss();
    await flushMicrotasks();

    await expect(secondPending).resolves.toBeUndefined();
    expect(openBrowserAsyncMock).toHaveBeenCalledTimes(1);

    resolveFirst({ type: 'dismiss' });
    await firstPending;
  });

  it('clears iOS session ownership before fallbackToSystemBrowser opens Linking', async () => {
    let resolveLinking!: (value: boolean) => void;
    openBrowserAsyncMock.mockRejectedValueOnce(new Error('unavailable'));
    openURLMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLinking = resolve;
        }),
    );

    const controller = new AbortController();
    const pending = openInAppBrowser('https://example.com', {
      signal: controller.signal,
      fallbackToSystemBrowser: true,
    });

    await flushMicrotasks();
    expect(openURLMock).toHaveBeenCalledWith('https://example.com');

    controller.abort();
    await flushMicrotasks();
    expect(dismissBrowserMock).not.toHaveBeenCalled();

    resolveLinking(true);
    await expect(pending).resolves.toBeUndefined();
  });

  it('falls back to Linking in openInAppBrowser only when requested', async () => {
    openBrowserAsyncMock.mockRejectedValueOnce(new Error('unavailable'));
    openURLMock.mockResolvedValueOnce(true);

    await expect(
      openInAppBrowser('https://example.com', { fallbackToSystemBrowser: true }),
    ).resolves.toBeUndefined();
    expect(openURLMock).toHaveBeenCalledWith('https://example.com');

    openBrowserAsyncMock.mockRejectedValueOnce(new Error('unavailable'));
    await expect(openInAppBrowser('https://example.com')).rejects.toThrow('unavailable');
    expect(openURLMock).toHaveBeenCalledTimes(1);
  });
});
