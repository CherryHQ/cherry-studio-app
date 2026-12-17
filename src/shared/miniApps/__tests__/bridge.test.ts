import {
  buildMiniAppCsp,
  createMiniAppDataChangedScript,
  createMiniAppHtml,
  createMiniAppReceiveScript,
  createMiniAppThemeSyncScript,
  extractHtmlTitle,
  MINI_APP_BRIDGE_CHANNEL,
  miniAppOrigin,
  MINI_APP_MAX_BRIDGE_MESSAGE_BYTES,
  miniAppNavigationAction,
  parseMiniAppBridgeMessage,
  type MiniAppThemePayload,
} from '../index';

const THEME: MiniAppThemePayload = {
  colorScheme: 'dark',
  tokens: {
    background: '#0a0a0a',
    backgroundSubtle: '#111111',
    foreground: '#fafafa',
    mutedForeground: '#a1a1aa',
    card: '#141414',
    cardForeground: '#fafafa',
    secondary: '#1f1f23',
    secondaryForeground: '#fafafa',
    primary: '#4ade80',
    primaryForeground: '#052e16',
    border: '#27272a',
    borderSubtle: '#1c1c20',
    destructive: '#ef4444',
    success: '#22c55e',
    warning: '#f59e0b',
    info: '#3b82f6',
    radius: '8px',
  },
};

describe('Mini App WebView bridge and sandbox security', () => {
  test('injects strict offline CSP, runtime network lockdown, and window.cherryApp ahead of authored scripts', () => {
    const csp = buildMiniAppCsp();
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("frame-src 'none'");

    const wrapped = createMiniAppHtml({
      app: { id: 'app-1', name: 'Habit Grid', version: 2 },
      html: '<!doctype html><html><head><title>Habit Grid</title><script>window.authored=true;</script></head><body><main>Hi</main></body></html>',
      nonce: 'nonce-123',
      theme: THEME,
    });

    const cspIndex = wrapped.indexOf('Content-Security-Policy');
    const bridgeIndex = wrapped.indexOf('__cherryMiniAppInstalled');
    const authoredIndex = wrapped.indexOf('window.authored=true');
    expect(cspIndex).toBeGreaterThan(-1);
    expect(bridgeIndex).toBeGreaterThan(cspIndex);
    expect(authoredIndex).toBeGreaterThan(bridgeIndex);
    expect(wrapped).toContain('viewport');
    expect(wrapped).toContain("defineLocked(window,'fetch'");
    expect(wrapped).toContain("defineLocked(window,'XMLHttpRequest'");
    expect(wrapped).toContain("defineLocked(window,'WebSocket'");
    expect(wrapped).toContain("defineLocked(window,'cherryApp'");
  });

  test('skips HTML comments and injects CSP + bridge ahead of pre-head scripts or quoted attributes', () => {
    const commented = createMiniAppHtml({
      app: { id: 'app-1', name: 'Commented', version: 1 },
      html: '<!-- fake <head> and <meta name="viewport"> --><html><head data-x=">"><script>window.authored=1;</script></head><body>ok</body></html>',
      nonce: 'nonce-1',
      theme: THEME,
    });
    const commentEnd = commented.indexOf('-->');
    const cspIdx = commented.indexOf('Content-Security-Policy');
    const bridgeIdx = commented.indexOf('__cherryMiniAppInstalled');
    const authoredIdx = commented.indexOf('window.authored=1');
    expect(cspIdx).toBeGreaterThan(commentEnd);
    expect(bridgeIdx).toBeGreaterThan(cspIdx);
    expect(authoredIdx).toBeGreaterThan(bridgeIdx);
    expect(commented.indexOf('viewport-fit=cover')).toBeGreaterThan(commentEnd);

    const earlyScript = createMiniAppHtml({
      app: { id: 'app-1', name: 'Early Script', version: 1 },
      html: '<script>window.early=true;</script><html><head></head><body>hi</body></html>',
      nonce: 'nonce-2',
      theme: THEME,
    });
    const earlyCsp = earlyScript.indexOf('Content-Security-Policy');
    const earlyBridge = earlyScript.indexOf('__cherryMiniAppInstalled');
    const earlyAuthored = earlyScript.indexOf('window.early=true');
    expect(earlyCsp).toBeGreaterThan(-1);
    expect(earlyBridge).toBeGreaterThan(earlyCsp);
    expect(earlyAuthored).toBeGreaterThan(earlyBridge);

    // Raw-text tags (<style>, <title>, <textarea>, etc.) containing a fake <head> must never trap CSP/bootstrap.
    const styleTrapped = createMiniAppHtml({
      app: { id: 'app-1', name: 'Style Trap', version: 1 },
      html: '<!doctype html><style>/* <head> */</style><script>window.afterStyle=true;</script>',
      nonce: 'nonce-3',
      theme: THEME,
    });
    const styleStart = styleTrapped.indexOf('<style>');
    const styleCsp = styleTrapped.indexOf('Content-Security-Policy');
    const styleBridge = styleTrapped.indexOf('__cherryMiniAppInstalled');
    expect(styleCsp).toBeGreaterThan(-1);
    expect(styleBridge).toBeGreaterThan(styleCsp);
    expect(styleStart).toBeGreaterThan(styleBridge);

    // Declarations containing quoted <head> must be skipped cleanly before the real <head>.
    const declQuoted = createMiniAppHtml({
      app: { id: 'app-1', name: 'Decl Quoted', version: 1 },
      html: '<!doctype html "a<head>b"><html><head><script>window.ok=1;</script></head><body>ok</body></html>',
      nonce: 'nonce-4',
      theme: THEME,
    });
    const declEnd = declQuoted.indexOf('"a<head>b">') + '"a<head>b">'.length;
    expect(declQuoted.indexOf('Content-Security-Policy')).toBeGreaterThan(declEnd);
    expect(declQuoted.indexOf('window.ok=1')).toBeGreaterThan(
      declQuoted.indexOf('__cherryMiniAppInstalled'),
    );
  });

  test('separates profiles and apps while keeping the same origin across reloads', () => {
    const origin = miniAppOrigin('local', 'app-1');
    expect(miniAppOrigin('local', 'app-1')).toBe(origin);
    expect(miniAppOrigin('local', 'APP-1')).not.toBe(origin);
    const other = miniAppOrigin('enterprise', 'app-1');
    expect(other).not.toBe(origin);
    expect(miniAppNavigationAction(other, origin)).toBe('block');
  });

  test('blocks all external navigation and subframe navigation', () => {
    const origin = miniAppOrigin('local', 'app-1');
    expect(miniAppNavigationAction('about:blank', origin, true)).toBe('allow');
    expect(miniAppNavigationAction(`${origin}/`, origin, true)).toBe('allow');
    expect(miniAppNavigationAction(`${origin}/#section`, origin, true)).toBe('allow');
    expect(miniAppNavigationAction('https://example.com', origin, true)).toBe('block');
    expect(miniAppNavigationAction('javascript:alert(1)', origin, true)).toBe('block');
    expect(miniAppNavigationAction('file:///etc/passwd', origin, true)).toBe('block');
    expect(miniAppNavigationAction(`${origin}/`, origin, false)).toBe('block');
  });

  test('authenticates bridge messages by exact nonce and method allowlist', () => {
    const valid = JSON.stringify({
      channel: MINI_APP_BRIDGE_CHANNEL,
      nonce: 'expected-nonce',
      id: 'req-1',
      method: 'kv.set',
      params: { key: 'theme', value: 'compact' },
    });
    expect(parseMiniAppBridgeMessage(valid, 'expected-nonce')).toEqual({
      id: 'req-1',
      method: 'kv.set',
      params: { key: 'theme', value: 'compact' },
    });

    expect(parseMiniAppBridgeMessage(valid, 'wrong-nonce')).toBeNull();
    expect(
      parseMiniAppBridgeMessage(
        JSON.stringify({
          channel: MINI_APP_BRIDGE_CHANNEL,
          nonce: 'expected-nonce',
          id: 'req-2',
          method: 'exec.shell',
          params: {},
        }),
        'expected-nonce',
      ),
    ).toBeNull();
  });

  test('escapes script closing tags in native-to-WebView receive/sync scripts', () => {
    const receive = createMiniAppReceiveScript({
      id: 'req-1',
      ok: true,
      result: { text: '</script><script>evil()</script>' },
    });
    expect(receive).not.toContain('</script>');
    expect(receive).toContain('\\u003c/script\\u003e');

    const themeSync = createMiniAppThemeSyncScript(THEME);
    expect(themeSync).toContain('__cherryMiniAppSyncTheme');

    const dataSync = createMiniAppDataChangedScript({
      appId: 'app-1',
      actor: 'agent',
      kind: 'mutated',
      mutationId: 'm-1',
      summary: 'Added item',
    });
    expect(dataSync).toContain('__cherryMiniAppDataChanged');
  });

  test('bounds the final response after script escaping', () => {
    const script = createMiniAppReceiveScript({
      id: 'req-1',
      ok: true,
      result: '<'.repeat(MINI_APP_MAX_BRIDGE_MESSAGE_BYTES / 2),
    });
    expect(script).toContain('quota_exceeded');
    expect(script).toContain('req-1');
    expect(script.length).toBeLessThan(MINI_APP_MAX_BRIDGE_MESSAGE_BYTES);
  });

  test('extracts decoded HTML titles safely', () => {
    expect(extractHtmlTitle('<html><head><title>  Tea &amp; Focus  </title></head></html>')).toBe(
      'Tea & Focus',
    );
    expect(extractHtmlTitle('<html><body>No title</body></html>')).toBeNull();
  });
});
