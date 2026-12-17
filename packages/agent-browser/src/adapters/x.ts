import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

export const xAdapter = createSiteAdapter({
  site: 'x',
  name: 'X (Twitter)',
  tier: 'p0',
  domains: ['x.com', 'twitter.com'],
  loginUrl: 'https://x.com/i/flow/login',
  creatorPortalUrl: 'https://x.com/compose/post',
  supportedCommands: ['search', 'read_post', 'trending', 'prepare_publish'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://x.com/search?q=${encodeURIComponent(query)}&src=typed_query&f=live`;
    return {
      site: 'x',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_400,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('[data-testid="loginButton"]');
  if (gate) return gate;
  var items = [];
  var tweets = document.querySelectorAll('article[data-testid="tweet"]');
  for (var i = 0; i < tweets.length && items.length < ${limit}; i++) {
    var el = tweets[i];
    var text = __clean((el.querySelector('[data-testid="tweetText"]') || {}).textContent);
    if (!text) continue;
    var link = el.querySelector('a[href*="/status/"]');
    var author = __clean((el.querySelector('[data-testid="User-Name"]') || {}).textContent);
    items.push({
      id: (link && link.getAttribute('href') || '').split('/').pop() || ('x-' + (i + 1)),
      url: link ? __absUrl(link.getAttribute('href')) : location.href,
      title: text.slice(0, 80),
      snippet: text.slice(0, 320),
      author: author
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'x',
      command: 'trending',
      targetUrl: 'https://x.com/explore/tabs/trending',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_400,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('[data-testid="loginButton"]');
  if (gate) return gate;
  var items = [];
  var cells = document.querySelectorAll('[data-testid="trend"], article[data-testid="tweet"]');
  for (var i = 0; i < cells.length && items.length < ${limit}; i++) {
    var text = __clean(cells[i].textContent);
    if (!text) continue;
    var link = cells[i].querySelector('a[href]');
    items.push({
      rank: items.length + 1,
      title: text.slice(0, 100),
      url: link ? __absUrl(link.getAttribute('href')) : location.href
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'x',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_400,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('[data-testid="loginButton"]');
  if (gate) return gate;
  var tweets = Array.from(document.querySelectorAll('article[data-testid="tweet"]'));
  var primary = tweets[0];
  var primaryText = __clean((primary && primary.querySelector('[data-testid="tweetText"]') || {}).textContent);
  var primaryAuthor = __clean((primary && primary.querySelector('[data-testid="User-Name"]') || {}).textContent);
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    for (var i = 1; i < tweets.length && comments.length < ${maxComments}; i++) {
      var replyText = __clean((tweets[i].querySelector('[data-testid="tweetText"]') || {}).textContent);
      if (!replyText) continue;
      comments.push({
        id: 'x-reply-' + i,
        author: __clean((tweets[i].querySelector('[data-testid="User-Name"]') || {}).textContent) || 'x-user',
        content: replyText
      });
    }
  }
  return {
    id: location.pathname.split('/').filter(Boolean).pop() || 'x-post',
    url: location.href,
    title: primaryText.slice(0, 80) || __clean(document.title),
    content: primaryText,
    author: primaryAuthor ? { name: primaryAuthor } : undefined,
    tags: [],
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'x',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || 'https://x.com/compose/post',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_400,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'X Post Composer',
        loginSelectors: '[data-testid="loginButton"], input[type="password"]',
        bodySelectors: [
          '[data-testid="tweetTextarea_0"][contenteditable="true"]',
          '[role="textbox"][contenteditable="true"]',
          'textarea',
        ],
        payload,
      }),
    };
  },
});
