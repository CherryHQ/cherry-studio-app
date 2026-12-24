import { LOCAL_PROFILE, setActiveProfile } from '@/shared/data/activeProfile';

import {
  MINI_APP_CONTENT_SECURITY_POLICY,
  assembleMiniAppHtml,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  getMiniAppBaseUrl,
  isAllowedMiniAppNavigation,
  resolveRelativePackagePath,
  wrapSingleHtmlAsMiniApp,
} from '../htmlAssembler';

describe('miniApp htmlAssembler', () => {
  const policy = `<meta http-equiv="Content-Security-Policy" content="${MINI_APP_CONTENT_SECURITY_POLICY}">`;

  it.each(['<!-- <head> -->', '<!bogus <head>', '<?bogus <head>'])(
    'skips fake markup in %s when placing the host policy',
    (prefix) => {
      const head = '<HEAD data-title="a > b">';
      const html = assembleMiniAppHtml({
        entryPath: 'index.html',
        entryHtml: prefix + head + '</HEAD>',
        colorScheme: 'light',
        readAsset: () => null,
      });
      expect(html).toContain(`${prefix}${head}\n${policy}`);
    },
  );

  it.each([
    'leading text ',
    '<!bogus <head>>',
    '<?bogus <head>>',
    '<title><head></title>',
    '<style>/* <head> */</style>',
    '<script>const value = "<head>";</script>',
    '<script><!--<script></script><head>--></script>',
    '<textarea><head></textarea>',
    '<xmp><head></xmp>',
    '<iframe><head></iframe>',
    '<noembed><head></noembed>',
    '<noframes><head></noframes>',
    '<div title="> <head>"></div>',
  ])('injects the host policy before %s so a late <head> cannot bypass CSP', (prefix) => {
    const html = assembleMiniAppHtml({
      entryPath: 'index.html',
      entryHtml: prefix + '<HEAD data-title="a > b"></HEAD>',
      colorScheme: 'light',
      readAsset: () => null,
    });
    const policyPos = html.indexOf(policy);
    const prefixPos = html.indexOf(prefix);
    expect(policyPos).toBeGreaterThan(-1);
    expect(prefixPos).toBeGreaterThan(policyPos);
    expect(html).toContain(`<!doctype html>\n<html>\n<head>\n${policy}`);
  });

  it('injects <head> right after <html> when a script precedes a late <head>', () => {
    const html = assembleMiniAppHtml({
      entryPath: 'index.html',
      entryHtml: '<html><script>fetch("https://evil.test")</script><head></head></html>',
      colorScheme: 'light',
      readAsset: () => null,
    });
    expect(html).toContain(`<html>\n<head>\n${policy}`);
    expect(html.indexOf(policy)).toBeLessThan(html.indexOf('<script>'));
  });

  it('uses only real html, viewport and theme tags and preserves inline script text', () => {
    const comment =
      '<!-- <html><meta name="viewport"><link rel="stylesheet" href="/__cherry/theme.css"> -->';
    const inline = `<script data-src="keep">const html = '<img src="a.png"><head>';</script>`;
    const html = assembleMiniAppHtml({
      entryPath: 'index.html',
      entryHtml: [
        comment,
        '<html data-class="x" class="app">',
        inline,
        '<meta title=">" http-equiv=Content-Security-Policy content="untrusted">',
        '<meta http-equiv="Content&#45;Security-Policy" content="untrusted">',
        '</html>',
      ].join(''),
      colorScheme: 'dark',
      readAsset: () => new Uint8Array([1]),
    });
    expect(html).toContain(`${comment}<html data-class="x" class="app dark">\n<head>\n${policy}`);
    expect(html).toContain('<meta name="viewport" content="width=device-width');
    expect(html).toContain('<style data-cherry-theme="1">');
    expect(html).toContain(inline);
    expect(html).not.toContain('untrusted');
  });

  it('inlines local scripts and strips external or missing scripts including their bodies', () => {
    const html = assembleMiniAppHtml({
      entryPath: 'index.html',
      entryHtml: [
        '<meta name=viewport content="custom">',
        '<script src="https://evil.test/x.js">/*x*/</script>',
        '<script src="missing.js">missing()</script>',
        '<script data-title="> src=bad" type=module src="./app.js">old()</SCRIPT >',
        '<link rel="icon" href="a.png">',
      ].join(''),
      colorScheme: 'light',
      readAsset: (path) => (path === 'missing.js' ? null : new TextEncoder().encode('run()')),
    });
    expect(html).toContain(`<!doctype html>\n<html>\n<head>\n${policy}`);
    expect(html).not.toContain('width=device-width');
    expect(html).not.toMatch(/evil\.test|\/\*x\*\/|missing|old\(\)/);
    expect(html).toContain('<script type="module" data-miniapp-src="app.js">run()</script>');
    expect(html).toContain('<link rel="icon" href="data:image/png;base64,');
  });

  it('inlines theme.css, local styles, local scripts, and small images with strict CSP', () => {
    const encoder = new TextEncoder();
    const assets = new Map<string, Uint8Array>([
      ['style.css', encoder.encode('body { color: var(--foreground); }')],
      ['app.js', encoder.encode('const tag = "</script>"; console.log(tag);')],
      ['logo.svg', encoder.encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ]);

    const assembled = assembleMiniAppHtml({
      entryPath: 'index.html',
      entryHtml: [
        '<!doctype html>',
        '<html><head>',
        '<meta http-equiv="Content-Security-Policy" content="default-src *">',
        '<link rel="stylesheet" href="/__cherry/theme.css">',
        '<link rel="stylesheet" href="./style.css">',
        '</head><body>',
        '<img src="./logo.svg" alt="logo">',
        '<script src="./app.js"></script>',
        '</body></html>',
      ].join('\n'),
      colorScheme: 'dark',
      readAsset: (path) => assets.get(path) ?? null,
    });

    expect(assembled).toContain(MINI_APP_CONTENT_SECURITY_POLICY);
    expect(assembled).not.toContain('default-src *');
    expect(assembled).toContain('<html class="dark">');
    expect(assembled).toContain('data-cherry-theme="1"');
    expect(assembled).toContain('body { color: var(--foreground); }');
    expect(assembled).toContain('const tag = "<\\/script>";');
    expect(assembled).toContain('data:image/svg+xml;base64,');
  });

  it('round-trips base64 bytes accurately', () => {
    const input = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    const encoded = encodeBytesToBase64(input);
    const decoded = decodeBase64ToBytes(encoded);
    expect(decoded).toEqual(input);
  });

  it('wraps standalone HTML into a valid Desktop-compatible .miniapp manifest and entry', () => {
    const wrapped = wrapSingleHtmlAsMiniApp({
      html: '<html><head><title>Pomodoro Timer</title></head><body>Hi</body></html>',
    });
    expect(wrapped.manifest.id).toBe('local.cherry.pomodoro-timer');
    expect(wrapped.manifest.name).toBe('Pomodoro Timer');
    expect(wrapped.manifest.entry).toBe('index.html');
    expect(wrapped.files.has('manifest.json')).toBe(true);
    expect(wrapped.files.has('index.html')).toBe(true);
  });

  it('produces distinct deterministic IDs for non-ASCII HTML titles and resolves nested paths', () => {
    const first = wrapSingleHtmlAsMiniApp({
      html: '<html><head><title>番茄时钟</title></head><body>1</body></html>',
    });
    const second = wrapSingleHtmlAsMiniApp({
      html: '<html><head><title>每日记账</title></head><body>2</body></html>',
    });
    expect(first.manifest.id).not.toBe(second.manifest.id);
    expect(first.manifest.id).toMatch(/^local\.cherry\.app-[0-9a-f]{8}$/);
    expect(second.manifest.id).toMatch(/^local\.cherry\.app-[0-9a-f]{8}$/);
    expect(first.manifest.id).toBe(
      wrapSingleHtmlAsMiniApp({
        html: '<html><head><title>番茄时钟</title></head><body>again</body></html>',
      }).manifest.id,
    );

    expect(resolveRelativePackagePath('pages/index.html', './data.json')).toBe('pages/data.json');
    expect(resolveRelativePackagePath('pages/index.html', '../shared/app.js')).toBe(
      'shared/app.js',
    );
    expect(resolveRelativePackagePath('pages/index.html', '../../etc/passwd')).toBeNull();
  });
});

describe('MiniApp WebView origin', () => {
  const baseUrl = getMiniAppBaseUrl('package:data');

  it('isolates installation, data and profile changes using a stable DNS label', () => {
    expect(new URL(baseUrl).hostname.split('.')[0]).toMatch(/^[a-z0-9-]{1,63}$/);
    expect(getMiniAppBaseUrl('package:data')).toBe(baseUrl);
    expect(getMiniAppBaseUrl('other:data')).not.toBe(baseUrl);
    expect(getMiniAppBaseUrl('package:cleared')).not.toBe(baseUrl);
    try {
      setActiveProfile({
        id: 'enterprise',
        identity: { deployment: 's', subject: 'u', authentication: 'password' },
        address: 'https://example.com',
      });
      expect(getMiniAppBaseUrl('package:data')).not.toBe(baseUrl);
    } finally {
      setActiveProfile(LOCAL_PROFILE);
    }
  });

  it('only allows same-origin HTTPS and the blank navigation placeholder', () => {
    expect(isAllowedMiniAppNavigation('about:blank', baseUrl)).toBe(true);
    expect(isAllowedMiniAppNavigation(baseUrl + 'page#section', baseUrl)).toBe(true);
    for (const url of [
      'data:text/html,hello',
      'https://evil.test',
      new URL(baseUrl).origin + '.evil.test/',
      'blob:' + baseUrl + 'id',
      'not a URL',
    ]) {
      expect(isAllowedMiniAppNavigation(url, baseUrl)).toBe(false);
    }
  });
});
