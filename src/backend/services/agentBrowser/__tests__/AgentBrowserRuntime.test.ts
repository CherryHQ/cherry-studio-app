import { BRIDGE_MESSAGE_CHANNEL, PUBLISH_CONFIRMATION_STATUS } from '@cherrystudio/agent-browser';

import { AgentBrowserRuntime } from '../AgentBrowserRuntime';

describe('AgentBrowserRuntime', () => {
  it('manages tabs, bookmarks, UA mode, and channel status cleanly', () => {
    const runtime = new AgentBrowserRuntime({ queueOptions: { sleep: async () => {} } });

    const initial = runtime.getSnapshot();
    expect(initial.tabs).toHaveLength(1);
    expect(initial.bookmarks.some((b) => b.url.includes('creator.xiaohongshu.com'))).toBe(true);

    const newTab = runtime.openTab('mp.weixin.qq.com', { title: 'WeChat MP' });
    expect(newTab.url).toBe('https://mp.weixin.qq.com');
    expect(runtime.getSnapshot().activeTabId).toBe(newTab.id);

    runtime.setTabUaMode(newTab.id, 'desktop');
    expect(runtime.getSnapshot().tabs.find((t) => t.id === newTab.id)?.uaMode).toBe('desktop');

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

    runtime.markChannelSignedIn('xiaohongshu');
    await runtime.clearChannelSession('xiaohongshu');

    expect(onClearNativeCookies).toHaveBeenCalledWith('xiaohongshu.com');
    expect(runtime.getSnapshot().channels.find((c) => c.siteId === 'xiaohongshu')?.state).toBe(
      'login_required',
    );

    unsubscribe();
    unregister();
    runtime.dispose();
  });
});
