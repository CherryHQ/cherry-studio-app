import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

export const zhihuAdapter = createSiteAdapter({
  site: 'zhihu',
  name: 'Zhihu',
  tier: 'p0',
  domains: ['zhihu.com'],
  loginUrl: 'https://www.zhihu.com/signin',
  creatorPortalUrl: 'https://www.zhihu.com/pin',
  supportedCommands: ['search', 'read_post', 'trending', 'prepare_publish'],
  buildTrending({ limit = 20 }) {
    return {
      site: 'zhihu',
      command: 'trending',
      targetUrl: 'https://www.zhihu.com/hot',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.SignFlow-submitButton, .Login-content');
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('.HotItem, section[data-za-detail-view-path-module="HotListItem"]');
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var el = nodes[i];
    var link = el.querySelector('a[href*="/question/"], a[href]');
    var title = __clean((el.querySelector('.HotItem-title, h2') || link || {}).textContent);
    if (!title) continue;
    items.push({
      rank: i + 1,
      title: title,
      url: link ? __absUrl(link.getAttribute('href')) : location.href,
      heat: __clean((el.querySelector('.HotItem-metrics') || {}).textContent),
      snippet: __clean((el.querySelector('.HotItem-excerpt') || {}).textContent)
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://www.zhihu.com/search?type=content&q=${encodeURIComponent(query)}`;
    return {
      site: 'zhihu',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.SignFlow-submitButton');
  if (gate) return gate;
  var items = [];
  var cards = document.querySelectorAll('.SearchResult-Card, .ContentItem');
  for (var i = 0; i < cards.length && items.length < ${limit}; i++) {
    var el = cards[i];
    var link = el.querySelector('h2 a[href], a[href*="/question/"], a[href*="zhuanlan.zhihu.com/p/"]');
    var title = __clean((el.querySelector('h2, .ContentItem-title') || link || {}).textContent);
    if (!title) continue;
    var url = link ? __absUrl(link.getAttribute('href')) : location.href;
    items.push({
      id: 'zhihu-' + (i + 1),
      url: url,
      title: title,
      snippet: __clean((el.querySelector('.RichText, .CopyrightRichText-richText') || {}).textContent).slice(0, 320),
      author: __clean((el.querySelector('.AuthorInfo-name') || {}).textContent)
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'zhihu',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.SignFlow-submitButton');
  if (gate) return gate;
  var title = __clean((document.querySelector('h1.QuestionHeader-title, h1.Post-Title, h1') || {}).textContent || document.title);
  var questionDetail = __clean((document.querySelector('.QuestionRichText') || {}).textContent);
  var answers = Array.from(document.querySelectorAll('.AnswerItem, .Post-RichTextContainer')).slice(0, 5);
  var blocks = [];
  if (questionDetail) blocks.push(questionDetail);
  for (var i = 0; i < answers.length; i++) {
    var aEl = answers[i];
    var author = __clean((aEl.querySelector('.AuthorInfo-name') || {}).textContent);
    var body = __clean((aEl.querySelector('.RichContent-inner, .RichText') || aEl).textContent);
    if (body) blocks.push((author ? author + ': ' : '') + body);
  }
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var cNodes = document.querySelectorAll('.CommentContent, [class*="CommentItem"]');
    for (var j = 0; j < cNodes.length && comments.length < ${maxComments}; j++) {
      var text = __clean(cNodes[j].textContent);
      if (!text) continue;
      comments.push({ id: 'zhihu-c-' + (j + 1), author: 'zhihu-user', content: text });
    }
  }
  return {
    id: location.pathname.split('/').filter(Boolean).pop() || 'zhihu-item',
    url: location.href,
    title: title,
    content: blocks.join('\\n\\n').slice(0, 20000),
    author: { name: __clean((document.querySelector('.AuthorInfo-name') || {}).textContent) },
    tags: Array.from(document.querySelectorAll('.QuestionHeader-topics .TopicLink, .Tag-content')).map(function(t) { return __clean(t.textContent); }).filter(Boolean),
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'zhihu',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || 'https://www.zhihu.com/pin',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'Zhihu Pin Draft',
        loginSelectors: '.SignFlow-submitButton, input[type="password"]',
        titleSelectors: ['textarea[placeholder*="标题"]', 'input[placeholder*="标题"]'],
        bodySelectors: [
          '.public-DraftEditor-content[contenteditable="true"]',
          '[contenteditable="true"][role="textbox"]',
          'textarea',
        ],
        payload,
      }),
    };
  },
});
