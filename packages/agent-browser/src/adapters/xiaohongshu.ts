import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

const XHS_CREATOR_PUBLISH_URL = 'https://creator.xiaohongshu.com/publish/publish';

export const xiaohongshuAdapter = createSiteAdapter({
  site: 'xiaohongshu',
  name: 'Xiaohongshu',
  tier: 'p0',
  domains: ['xiaohongshu.com', 'xhslink.com'],
  loginUrl: 'https://www.xiaohongshu.com/explore',
  creatorPortalUrl: XHS_CREATOR_PUBLISH_URL,
  supportedCommands: ['search', 'read_post', 'trending', 'prepare_publish'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(query)}&source=web_search_result_notes`;
    return {
      site: 'xiaohongshu',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.login-modal, .login-container');
  if (gate) return gate;
  var items = [];
  var state = window.__INITIAL_STATE__;
  var feeds = state && state.search && state.search.feeds && state.search.feeds._rawValue;
  if (Array.isArray(feeds)) {
    for (var i = 0; i < feeds.length && items.length < ${limit}; i++) {
      var entry = feeds[i];
      var card = entry && entry.noteCard;
      if (!card) continue;
      var noteId = String(entry.id || '');
      items.push({
        id: noteId || ('xhs-' + i),
        url: noteId ? 'https://www.xiaohongshu.com/explore/' + noteId : location.href,
        title: __clean(card.displayTitle || card.title || ''),
        snippet: __clean(card.displayTitle || ''),
        author: __clean(card.user && (card.user.nickname || card.user.nickName)),
        metrics: { likes: __num(card.interactInfo && card.interactInfo.likedCount) }
      });
    }
  }
  if (items.length === 0) {
    var nodes = document.querySelectorAll('section.note-item, a[href*="/explore/"], a[href*="/discovery/item/"]');
    var seen = {};
    for (var j = 0; j < nodes.length && items.length < ${limit}; j++) {
      var el = nodes[j];
      var link = el.tagName === 'A' ? el : el.querySelector('a[href*="/explore/"], a[href*="/discovery/item/"]');
      if (!link) continue;
      var url = __absUrl(link.getAttribute('href'));
      if (seen[url]) continue;
      seen[url] = true;
      var title = __clean((el.querySelector('.title, span') || link).textContent);
      if (!title) continue;
      var author = __clean((el.querySelector('.author, .name') || {}).textContent);
      var likes = __num((el.querySelector('.like-wrapper .count, .count') || {}).textContent);
      items.push({ id: url.split('/').pop() || ('xhs-' + j), url: url, title: title, snippet: title, author: author, metrics: likes !== undefined ? { likes: likes } : undefined });
    }
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'xiaohongshu',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.login-modal, .login-container');
  if (gate) return gate;
  var state = window.__INITIAL_STATE__;
  var detailMap = state && state.note && state.note.noteDetailMap;
  var note = null;
  if (detailMap && typeof detailMap === 'object') {
    var keys = Object.keys(detailMap);
    if (keys.length > 0 && detailMap[keys[0]] && detailMap[keys[0]].note) {
      note = detailMap[keys[0]].note;
    }
  }
  var title = note ? __clean(note.title) : __clean((document.querySelector('#detail-title, .title, h1') || {}).textContent || document.title);
  var content = note ? __clean(note.desc) : __clean((document.querySelector('#detail-desc, .desc, .note-text') || {}).textContent);
  var author = note && note.user ? { name: __clean(note.user.nickname), handle: __clean(note.user.userId) } : { name: __clean((document.querySelector('.author-wrapper .username, .username') || {}).textContent) };
  var tags = note && Array.isArray(note.tagList) ? note.tagList.map(function(t) { return __clean(t.name); }).filter(Boolean) : Array.from(document.querySelectorAll('a.tag, #hash-tag')).map(function(el) { return __clean(el.textContent).replace(/^#/, ''); }).filter(Boolean);
  var mediaUrls = note && Array.isArray(note.imageList) ? note.imageList.map(function(img) { return String(img.urlDefault || img.url || ''); }).filter(Boolean) : [];
  var metrics = note && note.interactInfo ? {
    likes: __num(note.interactInfo.likedCount),
    collects: __num(note.interactInfo.collectedCount),
    comments: __num(note.interactInfo.commentCount),
    shares: __num(note.interactInfo.shareCount)
  } : undefined;
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var commentNodes = document.querySelectorAll('.comment-item, .parent-comment');
    for (var i = 0; i < commentNodes.length && comments.length < ${maxComments}; i++) {
      var cEl = commentNodes[i];
      var cText = __clean((cEl.querySelector('.content, .note-text') || {}).textContent);
      if (!cText) continue;
      comments.push({
        id: 'xhs-c-' + (i + 1),
        author: __clean((cEl.querySelector('.author, .name') || {}).textContent) || 'user',
        content: cText,
        likes: __num((cEl.querySelector('.like .count, .like-wrapper .count') || {}).textContent)
      });
    }
  }
  return {
    id: (note && note.noteId) || location.pathname.split('/').filter(Boolean).pop() || 'xhs-note',
    url: location.href,
    title: title,
    content: content,
    author: author,
    tags: tags,
    mediaUrls: mediaUrls,
    metrics: metrics,
    comments: comments
  };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'xiaohongshu',
      command: 'trending',
      targetUrl: 'https://www.xiaohongshu.com/explore',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.login-modal, .login-container');
  if (gate) return gate;
  var nodes = document.querySelectorAll('section.note-item, a[href*="/explore/"]');
  var items = [];
  var seen = {};
  for (var i = 0; i < nodes.length && items.length < ${limit}; i++) {
    var el = nodes[i];
    var link = el.tagName === 'A' ? el : el.querySelector('a[href*="/explore/"]');
    if (!link) continue;
    var url = __absUrl(link.getAttribute('href'));
    if (seen[url]) continue;
    seen[url] = true;
    var title = __clean((el.querySelector('.title, span') || link).textContent);
    if (!title) continue;
    items.push({ rank: items.length + 1, title: title, url: url, heat: __clean((el.querySelector('.count') || {}).textContent) });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'xiaohongshu',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || XHS_CREATOR_PUBLISH_URL,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_500,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'Xiaohongshu Creator',
        loginSelectors: '.login-box, .login-container, input[type="password"]',
        titleSelectors: [
          'input[placeholder*="填写标题"]',
          'input.d-text',
          '.titleInput input',
          'input[maxlength="20"]',
        ],
        bodySelectors: [
          '.ql-editor[contenteditable="true"]',
          '#post-textarea',
          '[contenteditable="true"][role="textbox"]',
          'textarea',
        ],
        payload,
      }),
    };
  },
});
