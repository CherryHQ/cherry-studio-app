import {
  BRIDGE_MESSAGE_CHANNEL,
  BROWSER_START_PAGE_URL,
  formatBrowserHostname,
  isBrowserStartPageUrl,
  PUBLISH_CONFIRMATION_STATUS,
} from '@cherrystudio/agent-browser';

import { AgentBrowserRuntime } from '../AgentBrowserRuntime';

describe('AgentBrowserRuntime', () => {
  it('manages tabs, bookmarks, UA mode, and channel status cleanly', () => {
    const runtime = new AgentBrowserRuntime({ queueOptions: { sleep: async () => {} } });

    const initial = runtime.getSnapshot();
    expect(initial.tabs).toHaveLength(1);
    expect(isBrowserStartPageUrl(initial.tabs[0].sourceUri)).toBe(true);
    expect(initial.tabs[0].isLoading).toBe(false);
    expect(formatBrowserHostname('https://www.zhihu.com/hot')).toBe('zhihu.com');
    expect(formatBrowserHostname(BROWSER_START_PAGE_URL)).toBe('');
    expect(initial.bookmarks.some((b) => b.url.includes('creator.xiaohongshu.com'))).toBe(true);

    const newTab = runtime.openTab('mp.weixin.qq.com', { title: 'WeChat MP' });
    expect(newTab.url).toBe('https://mp.weixin.qq.com');
    expect(newTab.sourceUri).toBe('https://mp.weixin.qq.com');
    expect(newTab.navigationSequence).toBe(1);
    expect(runtime.getSnapshot().activeTabId).toBe(newTab.id);

    // Passive navigation updates observed url without mutating commanded sourceUri or sequence.
    runtime.updateTab(newTab.id, { url: 'https://mp.weixin.qq.com/s/article-1', canGoBack: true });
    const afterLinkClick = runtime.getSnapshot().tabs.find((t) => t.id === newTab.id)!;
    expect(afterLinkClick.url).toBe('https://mp.weixin.qq.com/s/article-1');
    expect(afterLinkClick.sourceUri).toBe('https://mp.weixin.qq.com');
    expect(afterLinkClick.navigationSequence).toBe(1);

    // Explicit navigateTab updates sourceUri and bumps navigationSequence.
    runtime.navigateTab(newTab.id, 'https://mp.weixin.qq.com/cgi-bin/home');
    const afterCommanded = runtime.getSnapshot().tabs.find((t) => t.id === newTab.id)!;
    expect(afterCommanded.sourceUri).toBe('https://mp.weixin.qq.com/cgi-bin/home');
    expect(afterCommanded.navigationSequence).toBe(2);

    // Toggling UA syncs sourceUri to current observed url so the active page reloads in the new UA.
    runtime.updateTab(newTab.id, { url: 'https://mp.weixin.qq.com/s/article-2' });
    runtime.setTabUaMode(newTab.id, 'desktop');
    const afterUaToggle = runtime.getSnapshot().tabs.find((t) => t.id === newTab.id)!;
    expect(afterUaToggle.uaMode).toBe('desktop');
    expect(afterUaToggle.sourceUri).toBe('https://mp.weixin.qq.com/s/article-2');

    const added = runtime.addBookmark({
      title: 'Docs',
      url: 'https://example.com/docs',
      category: 'custom',
    });
    expect(runtime.getSnapshot().bookmarks.some((b) => b.id === added.id)).toBe(true);
    runtime.removeBookmark(added.id);
    expect(runtime.getSnapshot().bookmarks.some((b) => b.id === added.id)).toBe(false);

    runtime.closeTab(newTab.id);
    expect(runtime.getSnapshot().tabs).toHaveLength(1);
    runtime.closeTab(runtime.getSnapshot().tabs[0].id);
    expect(runtime.getSnapshot().tabs[0].sourceUri).toBe(BROWSER_START_PAGE_URL);
    expect(runtime.getSnapshot().tabs[0].isLoading).toBe(false);
    runtime.dispose();
  });

  it('executes in-page commands via registered WebView bridge and triggers publish takeover gate', async () => {
    const runtime = new AgentBrowserRuntime({ queueOptions: { sleep: async () => {} } });
    const unregister = runtime.registerBridge('test-webview');

    const unsubscribe = runtime.subscribe(() => {
      const cmd = runtime.getSnapshot().pendingCommand;
      if (!cmd) return;
      runtime.resolveBridgeMessage(
        JSON.stringify({
          channel: BRIDGE_MESSAGE_CHANNEL,
          type: 'eval_result',
          requestId: cmd.requestId,
          ok: true,
          finalUrl: cmd.url,
          title: 'Xiaohongshu Creator',
          data: {
            editorTitle: 'Xiaohongshu Creator',
            filledFields: ['title', 'body', 'tags'],
            draftSaved: false,
            warnings: [],
            notes: 'Review draft and tap Publish manually.',
          },
        }),
      );
    });

    const result = await runtime.prepareSocialPublish({
      site: 'xiaohongshu',
      title: '旅行攻略',
      body: '真实体验分享',
      tags: ['旅行'],
    });

    expect(result.status).toBe(PUBLISH_CONFIRMATION_STATUS);
    expect(result.autoPublished).toBe(false);
    expect(result.requiresUserConfirmation).toBe(true);

    const takeover = runtime.getSnapshot().activeTakeover;
    expect(takeover).not.toBeNull();
    expect(takeover?.reason).toBe('publish_confirmation');
    expect(takeover?.siteId).toBe('xiaohongshu');
    expect(takeover?.url).toBe('https://creator.xiaohongshu.com/publish/publish');
    expect(takeover?.draftFillScript).toBeDefined();
    expect(takeover?.draftFillScript).toContain('旅行攻略');
    expect(takeover?.draftFillWaitMs).toBeGreaterThan(0);

    runtime.resolveTakeover(takeover!.id, 'completed');
    expect(runtime.getSnapshot().activeTakeover).toBeNull();

    unsubscribe();
    unregister();
    runtime.dispose();
  });

  it('raises takeover and updates channel state when login_required is returned', async () => {
    const runtime = new AgentBrowserRuntime({ queueOptions: { sleep: async () => {} } });
    const unregister = runtime.registerBridge('test-webview');
    const unsubscribe = runtime.subscribe(() => {
      const cmd = runtime.getSnapshot().pendingCommand;
      if (!cmd) return;
      runtime.resolveBridgeMessage(
        JSON.stringify({
          channel: BRIDGE_MESSAGE_CHANNEL,
          type: 'eval_result',
          requestId: cmd.requestId,
          ok: false,
          finalUrl: cmd.url,
          title: 'Login',
          errorCode: 'login_required',
          errorMessage: 'Sign in required.',
        }),
      );
    });

    await expect(runtime.searchSocial('xiaohongshu', { query: 'espresso' })).rejects.toThrow(
      'Sign in required.',
    );

    const snap = runtime.getSnapshot();
    expect(snap.activeTakeover?.reason).toBe('login_required');
    expect(snap.channels.find((c) => c.siteId === 'xiaohongshu')?.state).toBe('login_required');

    runtime.resolveTakeover(snap.activeTakeover!.id, 'completed');
    expect(runtime.getSnapshot().channels.find((c) => c.siteId === 'xiaohongshu')?.state).toBe(
      'signed_in',
    );

    unsubscribe();
    unregister();
    runtime.dispose();
  });

  it('clears per-domain session via WebView storage clear and optional native cookie callback', async () => {
    const onClearNativeCookies = jest.fn(async () => {});
    const runtime = new AgentBrowserRuntime({
      queueOptions: { sleep: async () => {} },
      onClearNativeCookies,
    });
    const unregister = runtime.registerBridge('test-webview');
    const unsubscribe = runtime.subscribe(() => {
      const cmd = runtime.getSnapshot().pendingCommand;
      if (!cmd || cmd.kind !== 'clear_storage') return;
      runtime.resolveBridgeMessage(
        JSON.stringify({
          channel: BRIDGE_MESSAGE_CHANNEL,
          type: 'storage_cleared',
          requestId: cmd.requestId,
          origin: 'https://xiaohongshu.com',
          ok: true,
        }),
      );
    });

    runtime.markChannelSignedIn('xiaohongshu', '@alice');
    expect(
      runtime.getSnapshot().channels.find((c) => c.siteId === 'xiaohongshu')?.accountLabel,
    ).toBe('@alice');
    await runtime.clearChannelSession('xiaohongshu');

    expect(onClearNativeCookies).toHaveBeenCalledWith('xiaohongshu.com');
    const cleared = runtime.getSnapshot().channels.find((c) => c.siteId === 'xiaohongshu');
    expect(cleared?.state).toBe('login_required');
    expect(cleared?.accountLabel).toBeUndefined();

    unsubscribe();
    unregister();
    runtime.dispose();
  });

  it('preserves per-command timeoutMs across queued commands even when an earlier command aborts', async () => {
    jest.useFakeTimers();
    try {
      const runtime = new AgentBrowserRuntime({ queueOptions: { sleep: async () => {} } });
      const unregister = runtime.registerBridge('test-webview');

      const controller = new AbortController();
      const first = runtime.extractReadablePage(
        'https://example.com/slow',
        { timeoutMs: 20_000 },
        controller.signal,
      );
      const second = runtime.extractReadablePage('https://example.com/fast', { timeoutMs: 500 });

      // Abort the first command; the queued second command must still use its own 500ms timeout.
      const firstAssertion = expect(first).rejects.toThrow('cancelled');
      const secondAssertion = expect(second).rejects.toMatchObject({ code: 'page_timeout' });

      controller.abort(new Error('cancelled'));
      await firstAssertion;

      jest.advanceTimersByTime(600);
      await secondAssertion;

      unregister();
      runtime.dispose();
    } finally {
      jest.useRealTimers();
    }
  });
});
