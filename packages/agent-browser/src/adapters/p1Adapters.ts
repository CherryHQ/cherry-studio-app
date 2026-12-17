import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

/** WeChat Official Account (mp.weixin.qq.com) article reader + creator draft helper. */
export const wechatMpAdapter = createSiteAdapter({
  site: 'wechat-mp',
  name: 'WeChat MP',
  tier: 'p1',
  domains: ['mp.weixin.qq.com'],
  loginUrl: 'https://mp.weixin.qq.com/',
  creatorPortalUrl: 'https://mp.weixin.qq.com/',
  supportedCommands: ['read_post', 'prepare_publish'],
  buildReadPost({ url }) {
    return {
      site: 'wechat-mp',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'mobile',
      waitAfterLoadMs: 800,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.weui-msg__title');
  if (gate) return gate;
  var title = __clean((document.querySelector('#activity-name, h1.rich_media_title') || {}).textContent || document.title);
  var author = __clean((document.querySelector('#js_name, .rich_media_meta_nickname') || {}).textContent);
  var publishedAt = __clean((document.querySelector('#publish_time') || {}).textContent);
  var content = __clean((document.querySelector('#js_content, .rich_media_content') || document.body).innerText).slice(0, 24000);
  var mediaUrls = Array.from(document.querySelectorAll('#js_content img')).map(function(img) {
    return String(img.getAttribute('data-src') || img.getAttribute('src') || '');
  }).filter(function(u) { return /^https?:\\/\\//.test(u); }).slice(0, 20);
  return {
    id: location.pathname.split('/').filter(Boolean).pop() || 'wechat-article',
    url: location.href,
    title: title,
    content: content,
    author: author ? { name: author } : undefined,
    publishedAt: publishedAt || undefined,
    tags: [],
    mediaUrls: mediaUrls,
    comments: []
  };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'wechat-mp',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || 'https://mp.weixin.qq.com/',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_400,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'WeChat MP Draft Editor',
        loginSelectors: '.login__type__container, .login_frame, input[type="password"]',
        titleSelectors: ['#title', 'textarea#title', 'input[placeholder*="标题"]'],
        bodySelectors: [
          '.ProseMirror[contenteditable="true"]',
          '#edui1_iframeholder [contenteditable="true"]',
          '[contenteditable="true"]',
        ],
        payload,
      }),
    };
  },
});

export const redditAdapter = createSiteAdapter({
  site: 'reddit',
  name: 'Reddit',
  tier: 'p1',
  domains: ['reddit.com', 'old.reddit.com', 'redd.it'],
  loginUrl: 'https://www.reddit.com/login/',
  supportedCommands: ['search', 'read_post', 'trending'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://www.reddit.com/search/?q=${encodeURIComponent(query)}&sort=relevance`;
    return {
      site: 'reddit',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('search-telemetry-tracker a[href*="/comments/"], a[data-testid="post-title"], .search-result-link');
  var seen = {};
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var link = nodes[i];
    var url = __absUrl(link.getAttribute('href'));
    if (seen[url]) continue;
    var title = __clean(link.textContent);
    if (!title) continue;
    seen[url] = true;
    items.push({ id: url.split('/comments/')[1]?.split('/')[0] || ('reddit-' + (i + 1)), url: url, title: title, snippet: title });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'reddit',
      command: 'trending',
      targetUrl: 'https://www.reddit.com/r/popular/',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var posts = document.querySelectorAll('shreddit-post, .thing');
  for (var i = 0; i < posts.length && items.length < ${limit}; i++) {
    var el = posts[i];
    var title = __clean(el.getAttribute('post-title') || (el.querySelector('a[slot="title"], a.title') || {}).textContent);
    if (!title) continue;
    var href = el.getAttribute('permalink') || (el.querySelector('a[href*="/comments/"]') || {}).getAttribute?.('href') || location.href;
    items.push({ rank: items.length + 1, title: title, url: __absUrl(href), heat: __clean(el.getAttribute('score') || '') });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 25 }) {
    return {
      site: 'reddit',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var postEl = document.querySelector('shreddit-post');
  var title = __clean((postEl && postEl.getAttribute('post-title')) || (document.querySelector('h1') || {}).textContent || document.title);
  var body = __clean((document.querySelector('[slot="text-body"], [data-test-id="post-content"], .expando .usertext-body') || {}).textContent);
  var author = __clean((postEl && postEl.getAttribute('author')) || (document.querySelector('a[href*="/user/"]') || {}).textContent);
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var cNodes = document.querySelectorAll('shreddit-comment, .comment .usertext-body');
    for (var i = 0; i < cNodes.length && comments.length < ${maxComments}; i++) {
      var cEl = cNodes[i];
      var text = __clean((cEl.querySelector('[slot="comment"], .md') || cEl).textContent);
      if (!text) continue;
      comments.push({
        id: 'reddit-c-' + (i + 1),
        author: __clean(cEl.getAttribute('author') || 'redditor'),
        content: text.slice(0, 1200)
      });
    }
  }
  return {
    id: (postEl && postEl.getAttribute('id')) || location.pathname.split('/').filter(Boolean).pop() || 'reddit-post',
    url: location.href,
    title: title,
    content: body || title,
    author: author ? { name: author } : undefined,
    tags: [],
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
});

export const v2exAdapter = createSiteAdapter({
  site: 'v2ex',
  name: 'V2EX',
  tier: 'p1',
  domains: ['v2ex.com'],
  loginUrl: 'https://www.v2ex.com/signin',
  supportedCommands: ['search', 'read_post', 'trending'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://www.v2ex.com/?tab=hot&q=${encodeURIComponent(query)}`;
    return {
      site: 'v2ex',
      command: 'search',
      targetUrl,
      userAgentMode: 'mobile',
      waitAfterLoadMs: 800,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var needle = ${JSON.stringify(query.toLowerCase())};
  var items = [];
  var links = document.querySelectorAll('.item_title a[href*="/t/"]');
  for (var i = 0; i < links.length && items.length < ${limit}; i++) {
    var a = links[i];
    var title = __clean(a.textContent);
    if (!title) continue;
    if (needle && title.toLowerCase().indexOf(needle) === -1 && items.length >= 5) continue;
    items.push({ id: (a.getAttribute('href') || '').replace(/[^0-9]/g, '') || ('v2ex-' + (i + 1)), url: __absUrl(a.getAttribute('href')), title: title, snippet: title });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'v2ex',
      command: 'trending',
      targetUrl: 'https://www.v2ex.com/?tab=hot',
      userAgentMode: 'mobile',
      waitAfterLoadMs: 800,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var links = document.querySelectorAll('.item_title a[href*="/t/"]');
  for (var i = 0; i < links.length && items.length < ${limit}; i++) {
    var a = links[i];
    var title = __clean(a.textContent);
    if (!title) continue;
    items.push({ rank: items.length + 1, title: title, url: __absUrl(a.getAttribute('href')) });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 30 }) {
    return {
      site: 'v2ex',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'mobile',
      waitAfterLoadMs: 800,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var title = __clean((document.querySelector('.header h1, h1') || {}).textContent || document.title);
  var body = __clean((document.querySelector('.topic_content, .markdown_body') || {}).textContent);
  var author = __clean((document.querySelector('.header small a[href*="/member/"]') || {}).textContent);
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var rows = document.querySelectorAll('#Main .cell[id^="r_"]');
    for (var i = 0; i < rows.length && comments.length < ${maxComments}; i++) {
      var row = rows[i];
      var text = __clean((row.querySelector('.reply_content') || {}).textContent);
      if (!text) continue;
      comments.push({
        id: row.id || ('v2ex-r-' + (i + 1)),
        author: __clean((row.querySelector('strong a') || {}).textContent) || 'member',
        content: text
      });
    }
  }
  return {
    id: location.pathname.replace(/[^0-9]/g, '') || 'v2ex-topic',
    url: location.href,
    title: title,
    content: body,
    author: author ? { name: author } : undefined,
    tags: [],
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
});

export const doubanAdapter = createSiteAdapter({
  site: 'douban',
  name: 'Douban',
  tier: 'p1',
  domains: ['douban.com'],
  loginUrl: 'https://accounts.douban.com/passport/login',
  supportedCommands: ['search', 'read_post', 'trending'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://www.douban.com/search?q=${encodeURIComponent(query)}`;
    return {
      site: 'douban',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('.result-list .result');
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var el = nodes[i];
    var link = el.querySelector('.title a[href]');
    if (!link) continue;
    var title = __clean(link.textContent);
    if (!title) continue;
    items.push({
      id: 'douban-' + (i + 1),
      url: __absUrl(link.getAttribute('href')),
      title: title,
      snippet: __clean((el.querySelector('p') || {}).textContent).slice(0, 280)
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'douban',
      command: 'trending',
      targetUrl: 'https://www.douban.com/group/explore',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('.channel-item h3 a[href], .title a[href*="/topic/"]');
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var link = nodes[i];
    var title = __clean(link.textContent);
    if (!title) continue;
    items.push({ rank: items.length + 1, title: title, url: __absUrl(link.getAttribute('href')) });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'douban',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var title = __clean((document.querySelector('h1, .topic-content h1') || {}).textContent || document.title);
  var body = __clean((document.querySelector('.topic-richtext, .review-content, .note, #link-report') || {}).textContent).slice(0, 18000);
  var author = __clean((document.querySelector('.from a, .main-hd a') || {}).textContent);
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var nodes = document.querySelectorAll('#comments .comment-item, .reply-doc');
    for (var i = 0; i < nodes.length && comments.length < ${maxComments}; i++) {
      var text = __clean((nodes[i].querySelector('p, .reply-content') || nodes[i]).textContent);
      if (!text) continue;
      comments.push({
        id: 'douban-c-' + (i + 1),
        author: __clean((nodes[i].querySelector('h4 a, .comment-info a') || {}).textContent) || 'douban-user',
        content: text
      });
    }
  }
  return {
    id: location.pathname.split('/').filter(Boolean).pop() || 'douban-item',
    url: location.href,
    title: title,
    content: body,
    author: author ? { name: author } : undefined,
    tags: [],
    mediaUrls: [],
    comments: comments
  };
`,
    };
  },
});

export const youtubeAdapter = createSiteAdapter({
  site: 'youtube',
  name: 'YouTube',
  tier: 'p1',
  domains: ['youtube.com', 'youtu.be', 'm.youtube.com'],
  loginUrl: 'https://accounts.google.com/',
  creatorPortalUrl: 'https://studio.youtube.com/',
  supportedCommands: ['search', 'read_post', 'trending'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    return {
      site: 'youtube',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('ytd-video-renderer a#video-title');
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var link = nodes[i];
    var title = __clean(link.textContent);
    if (!title) continue;
    var url = __absUrl(link.getAttribute('href'));
    items.push({ id: (url.match(/[?&]v=([^&]+)/) || [])[1] || ('yt-' + (i + 1)), url: url, title: title, snippet: title });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'youtube',
      command: 'trending',
      targetUrl: 'https://www.youtube.com/feed/trending',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var nodes = document.querySelectorAll('ytd-video-renderer a#video-title');
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var link = nodes[i];
    var title = __clean(link.textContent);
    if (!title) continue;
    items.push({ rank: items.length + 1, title: title, url: __absUrl(link.getAttribute('href')) });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url }) {
    return {
      site: 'youtube',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_400,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var player = window.ytInitialPlayerResponse || {};
  var details = player.videoDetails || {};
  var title = __clean(details.title || (document.querySelector('h1.ytd-watch-metadata, h1') || {}).textContent || document.title);
  var description = __clean(details.shortDescription || '');
  var author = __clean(details.author || '');
  var transcript = '';
  try {
    var tracks = player.captions && player.captions.playerCaptionsTracklistRenderer && player.captions.playerCaptionsTracklistRenderer.captionTracks;
    if (Array.isArray(tracks) && tracks.length > 0 && tracks[0].baseUrl) {
      var capUrl = String(tracks[0].baseUrl);
      if (capUrl.indexOf('fmt=') === -1) capUrl += '&fmt=json3';
      var resp = await fetch(capUrl);
      if (resp.ok) {
        var json = await resp.json();
        if (Array.isArray(json.events)) {
          transcript = json.events.map(function(ev) {
            return Array.isArray(ev.segs) ? ev.segs.map(function(s) { return s.utf8 || ''; }).join('') : '';
          }).join(' ').replace(/\\s+/g, ' ').trim().slice(0, 16000);
        }
      }
    }
  } catch (_e) {}
  return {
    id: details.videoId || (location.search.match(/[?&]v=([^&]+)/) || [])[1] || 'youtube-video',
    url: location.href,
    title: title,
    content: transcript ? (description + '\\n\\n[Transcript]\\n' + transcript).trim() : description,
    transcript: transcript || undefined,
    author: author ? { name: author } : undefined,
    tags: Array.isArray(details.keywords) ? details.keywords.slice(0, 15) : [],
    mediaUrls: [],
    metrics: { views: __num(details.viewCount) },
    comments: []
  };
`,
    };
  },
});

export const P1_SITE_ADAPTERS = [
  wechatMpAdapter,
  redditAdapter,
  v2exAdapter,
  doubanAdapter,
  youtubeAdapter,
] as const;
