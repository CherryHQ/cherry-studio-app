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
  var noteId = function(path) {
    return (path.match(/^\\/(?:explore|discovery\\/item|search_result)\\/([a-zA-Z0-9_-]+)(?:\\/|$)/) || [])[1];
  };
  var requested = new URL(${JSON.stringify(url)});
  var currentId = noteId(location.pathname);
  var targetId = /(^|[.])xhslink[.]com$/.test(requested.hostname) ? currentId : noteId(requested.pathname);
  var entry = detailMap && (detailMap[targetId] || Object.values(detailMap).find(function(item) {
    return item && item.note && item.note.noteId === targetId;
  }));
  var note = entry && entry.note;
  if (!targetId || currentId !== targetId || !note || (note.noteId && String(note.noteId) !== targetId)) {
    return { __cherryGateError: 'script_error', message: 'Target note not found.' };
  }
  var title = __clean(note.title);
  var content = __clean(note.desc);
  var author = note.user ? { name: __clean(note.user.nickname), handle: __clean(note.user.userId) } : undefined;
  var tags = Array.isArray(note.tagList) ? note.tagList.map(function(t) { return __clean(t.name); }).filter(Boolean) : [];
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
    id: targetId,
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
        titleSelectors: ['input[placeholder*="填写标题"]', 'input.d-text', '.titleInput input'],
        bodySelectors: ['.ql-editor[contenteditable="true"]', '#post-textarea'],
        payload,
      }),
    };
  },
});
