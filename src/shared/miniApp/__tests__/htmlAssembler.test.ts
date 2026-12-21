import {
  MINI_APP_CONTENT_SECURITY_POLICY,
  assembleMiniAppHtml,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  wrapSingleHtmlAsMiniApp,
} from '../htmlAssembler';

describe('miniApp htmlAssembler', () => {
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
});
