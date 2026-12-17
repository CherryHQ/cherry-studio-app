import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

export const weiboAdapter = createSiteAdapter({
  site: 'weibo',
  name: 'Weibo',
  tier: 'p0',
  domains: ['weibo.com', 'm.weibo.cn', 's.weibo.com'],
  loginUrl: 'https://weibo.com/newlogin',
  creatorPortalUrl: 'https://weibo.com/',
  supportedCommands: ['search', 'read_post', 'trending', 'prepare_publish'],
  buildTrending({ limit = 20 }) {
    return {
      site: 'weibo',
      command: 'trending',
      targetUrl: 'https://s.weibo.com/top/summary',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.login_box, .LoginCard');
  if (gate) return gate;
  var items = [];
  var rows = document.querySelectorAll('#pl_top_realtimehot table tbody tr');
  for (var i = 0; i < rows.length && items.length < ${limit}; i++) {
    var row = rows[i];
    var link = row.querySelector('td.td-02 a');
    if (!link) continue;
    var title = __clean(link.textContent);
    if (!title) continue;
    var heat = __clean((row.querySelector('td.td-02 span') || {}).textContent);
    items.push({ rank: items.length + 1, title: title, url: __absUrl(link.getAttribute('href')), heat: heat });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://s.weibo.com/weibo?q=${encodeURIComponent(query)}`;
    return {
      site: 'weibo',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.login_box, .LoginCard');
  if (gate) return gate;
  var items = [];
  var cards = document.querySelectorAll('.card-wrap[mid], .card');
  for (var i = 0; i < cards.length && items.length < ${limit}; i++) {
    var el = cards[i];
    var content = __clean((el.querySelector('p.txt[node-type="feed_list_content_full"], p.txt') || {}).textContent);
    if (!content) continue;
    var link = el.querySelector('.from a[href]');
    var author = __clean((el.querySelector('a.name') || {}).textContent);
    items.push({
      id: el.getAttribute('mid') || ('weibo-' + (i + 1)),
      url: link ? __absUrl(link.getAttribute('href')) : location.href,
      title: content.slice(0, 72),
      snippet: content.slice(0, 320),
      author: author
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'weibo',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.login_box, .LoginCard');
  if (gate) return gate;
  var content = __clean((document.querySelector('[class*="detail_wbtext"], .weibo-text, article') || {}).textContent);
  var author = __clean((document.querySelector('[class*="head_name"], .m-text-box h3') || {}).textContent);
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var cNodes = document.querySelectorAll('[class*="list_con"], .comment-item');
    for (var i = 0; i < cNodes.length && comments.length < ${maxComments}; i++) {
      var text = __clean(cNodes[i].textContent);
      if (!text) continue;
      comments.push({ id: 'wb-c-' + (i + 1), author: 'weibo-user', content: text });
    }
  }
  return {
    id: location.pathname.split('/').filter(Boolean).pop() || 'weibo-post',
    url: location.href,
    title: content.slice(0, 80) || __clean(document.title),
    content: content,
    author: author ? { name: author } : undefined,
    tags: [],
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'weibo',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || 'https://weibo.com/',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_500,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'Weibo Composer',
        loginSelectors: '.login_box, .LoginCard, input[type="password"]',
        bodySelectors: [
          'textarea[placeholder*="新鲜事"]',
          'textarea.Form_input_2gtXx',
          'textarea',
          '[contenteditable="true"]',
        ],
        payload,
      }),
    };
  },
});
