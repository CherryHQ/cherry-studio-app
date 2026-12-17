// All navigation reaches our policy instead of the WebView opening unknown schemes.
export const HTML_ORIGIN_WHITELIST = ['*'];

export const HTML_MOBILE_VIEWPORT_SCRIPT = `
  if (!document.querySelector('meta[name="viewport"]')) {
    var viewport = document.createElement('meta');
    viewport.name = 'viewport';
    viewport.content = 'width=device-width, initial-scale=1';
    document.head.appendChild(viewport);
  }
  true;
`;

export function htmlNavigationAction(
  url: string,
  isTopFrame = true,
): 'allow' | 'block' | 'external' {
  if (url === 'about:blank' || url.startsWith('about:blank#')) return 'allow';
  try {
    const { protocol } = new URL(url);
    if (isTopFrame && (protocol === 'http:' || protocol === 'https:')) return 'external';
  } catch {
    // Malformed and relative destinations do not leave the viewer.
  }
  return 'block';
}
