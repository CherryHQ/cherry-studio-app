import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

export const jikeAdapter = createSiteAdapter({
  site: 'jike',
  name: 'Jike',
  tier: 'p0',
  domains: ['okjike.com', 'web.okjike.com', 'm.okjike.com'],
  loginUrl: 'https://web.okjike.com/',
  creatorPortalUrl: 'https://web.okjike.com/',
  supportedCommands: ['search', 'read_post', 'trending', 'prepare_publish'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://web.okjike.com/search?keywords=${encodeURIComponent(query)}`;
    return {
      site: 'jike',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_100,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('[class*="LoginModal"], [class*="qrcode"]');
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('article, [class*="MessageCard"], a[href*="/originalPost/"]');
  var seen = {};
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var el = nodes[i];
    var link = el.tagName === 'A' ? el : el.querySelector('a[href*="/originalPost/"]');
    var url = link ? __absUrl(link.getAttribute('href')) : location.href;
    if (seen[url]) continue;
    var text = __clean(el.textContent);
    if (!text) continue;
    seen[url] = true;
    items.push({ id: url.split('/').pop() || ('jike-' + (i + 1)), url: url, title: text.slice(0, 72), snippet: text.slice(0, 320) });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'jike',
      command: 'trending',
      targetUrl: 'https://web.okjike.com/recommend',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_100,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('[class*="LoginModal"]');
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('article, [class*="MessageCard"]');
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var el = nodes[i];
    var link = el.querySelector('a[href*="/originalPost/"]');
    var text = __clean(el.textContent);
    if (!text) continue;
    items.push({
      rank: items.length + 1,
      title: text.slice(0, 90),
      url: link ? __absUrl(link.getAttribute('href')) : location.href,
      snippet: text.slice(0, 220)
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'jike',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_100,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('[class*="LoginModal"]');
  if (gate) return gate;
  var main = document.querySelector('article, main');
  var content = __clean(main ? main.innerText : '').slice(0, 12000);
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var cNodes = document.querySelectorAll('[class*="CommentItem"]');
    for (var i = 0; i < cNodes.length && comments.length < ${maxComments}; i++) {
      var text = __clean(cNodes[i].textContent);
      if (!text) continue;
      comments.push({ id: 'jike-c-' + (i + 1), author: 'jike-user', content: text });
    }
  }
  return {
    id: location.pathname.split('/').filter(Boolean).pop() || 'jike-post',
    url: location.href,
    title: content.slice(0, 80) || __clean(document.title),
    content: content,
    tags: [],
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'jike',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || 'https://web.okjike.com/',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'Jike Composer',
        loginSelectors: '[class*="LoginModal"], input[type="password"]',
        bodySelectors: [
          'textarea[placeholder*="分享"]',
          '[contenteditable="true"][data-placeholder*="分享"]',
        ],
        payload,
      }),
    };
  },
});
