import { buildDraftFillScript, createSiteAdapter, IN_PAGE_ADAPTER_HELPERS } from './shared';

export const bilibiliAdapter = createSiteAdapter({
  site: 'bilibili',
  name: 'Bilibili',
  tier: 'p0',
  domains: ['bilibili.com', 'b23.tv'],
  loginUrl: 'https://passport.bilibili.com/login',
  creatorPortalUrl: 'https://member.bilibili.com/platform/home',
  draftEditorUrls: ['https://t.bilibili.com/'],
  supportedCommands: ['search', 'read_post', 'trending', 'prepare_publish'],
  buildSearch({ query, limit = 15 }) {
    const targetUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(query)}`;
    return {
      site: 'bilibili',
      command: 'search',
      targetUrl,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate('.bili-mini-login-wrapper');
  if (gate) return gate;
  var items = [];
  var cards = document.querySelectorAll('.bili-video-card, .video-item');
  for (var i = 0; i < cards.length && items.length < ${limit}; i++) {
    var el = cards[i];
    var link = el.querySelector('a[href*="/video/"]');
    if (!link) continue;
    var title = __clean((el.querySelector('.bili-video-card__info--tit, h3') || link).textContent);
    if (!title) continue;
    items.push({
      id: (link.getAttribute('href') || '').match(/BV[0-9A-Za-z]+/)?.[0] || ('bili-' + (i + 1)),
      url: __absUrl(link.getAttribute('href')),
      title: title,
      snippet: __clean((el.querySelector('.bili-video-card__info--bottom') || {}).textContent),
      author: __clean((el.querySelector('.bili-video-card__info--author') || {}).textContent),
      metrics: { views: __num((el.querySelector('.bili-video-card__stats--item') || {}).textContent) }
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildTrending({ limit = 20 }) {
    return {
      site: 'bilibili',
      command: 'trending',
      targetUrl: 'https://www.bilibili.com/v/popular/all',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_000,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var items = [];
  var cards = document.querySelectorAll('.video-card, .rank-item');
  for (var i = 0; i < cards.length && items.length < ${limit}; i++) {
    var el = cards[i];
    var link = el.querySelector('a[href*="/video/"]');
    if (!link) continue;
    var title = __clean((el.querySelector('.video-name, .title') || link).textContent);
    if (!title) continue;
    items.push({
      rank: i + 1,
      title: title,
      url: __absUrl(link.getAttribute('href')),
      heat: __clean((el.querySelector('.play-text, .detail-state') || {}).textContent),
      snippet: __clean((el.querySelector('.up-name__text') || {}).textContent)
    });
  }
  return { url: location.href, items: items };
`,
    };
  },
  buildReadPost({ url, includeComments = true, maxComments = 20 }) {
    return {
      site: 'bilibili',
      command: 'read_post',
      targetUrl: url,
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      script: `${IN_PAGE_ADAPTER_HELPERS}
  var gate = __detectGate();
  if (gate) return gate;
  var state = window.__INITIAL_STATE__ || {};
  var videoData = state.videoData || {};
  var bvid = videoData.bvid || (location.pathname.match(/BV[0-9A-Za-z]+/) || [''])[0] || 'bilibili-video';
  var title = __clean(videoData.title || (document.querySelector('h1.video-title, h1') || {}).textContent || document.title);
  var desc = __clean(videoData.desc || (document.querySelector('.desc-info-text, .basic-desc-info') || {}).textContent);
  var author = videoData.owner ? { name: __clean(videoData.owner.name), handle: String(videoData.owner.mid || '') } : { name: __clean((document.querySelector('.up-name') || {}).textContent) };
  var transcript = '';
  try {
    var cid = videoData.cid;
    if (bvid && cid) {
      var playerResp = await fetch('https://api.bilibili.com/x/player/wbi/v2?bvid=' + encodeURIComponent(bvid) + '&cid=' + encodeURIComponent(cid), { credentials: 'include', redirect: 'error' });
      if (playerResp.ok) {
        var playerJson = await playerResp.json();
        var subList = playerJson && playerJson.data && playerJson.data.subtitle && playerJson.data.subtitle.subtitles;
        if (Array.isArray(subList) && subList.length > 0 && subList[0].subtitle_url) {
          var subUrl = String(subList[0].subtitle_url);
          if (subUrl.startsWith('//')) subUrl = 'https:' + subUrl;
          var subtitle = new URL(subUrl);
          if (subtitle.protocol !== 'https:' || subtitle.username || subtitle.password ||
              !/(^|[.])(bilibili|hdslb|bilivideo)[.]com$/.test(subtitle.hostname)) throw new Error('Invalid subtitle URL');
          var subResp = await fetch(subtitle.href, { redirect: 'error' });
          if (subResp.ok) {
            var subJson = await subResp.json();
            if (Array.isArray(subJson.body)) {
              transcript = subJson.body.map(function(line) { return __clean(line.content); }).filter(Boolean).join(' ').slice(0, 12000);
            }
          }
        }
      }
    }
  } catch (_e) {}
  var comments = [];
  if (${includeComments ? 'true' : 'false'}) {
    var cNodes = document.querySelectorAll('.reply-item .reply-content, .sub-reply-info');
    for (var i = 0; i < cNodes.length && comments.length < ${maxComments}; i++) {
      var text = __clean(cNodes[i].textContent);
      if (!text) continue;
      comments.push({ id: 'bili-c-' + (i + 1), author: 'bilibili-user', content: text });
    }
  }
  var stat = videoData.stat || {};
  return {
    id: bvid,
    url: location.href,
    title: title,
    content: transcript ? (desc + '\\n\\n[Subtitles]\\n' + transcript).trim() : desc,
    transcript: transcript || undefined,
    author: author,
    tags: Array.isArray(state.tags) ? state.tags.map(function(t) { return __clean(t.tag_name); }).filter(Boolean) : [],
    mediaUrls: videoData.pic ? [String(videoData.pic)] : [],
    metrics: {
      views: __num(stat.view),
      likes: __num(stat.like),
      comments: __num(stat.reply),
      shares: __num(stat.share),
      collects: __num(stat.favorite)
    },
    comments: comments
  };
`,
    };
  },
  buildPreparePublish(payload) {
    return {
      site: 'bilibili',
      command: 'prepare_publish',
      targetUrl: payload.targetUrl || 'https://t.bilibili.com/',
      userAgentMode: 'desktop',
      waitAfterLoadMs: 1_200,
      requiresVisibleSurface: true,
      script: buildDraftFillScript({
        siteLabel: 'Bilibili Dynamic Draft',
        loginSelectors: '.bili-mini-login-wrapper, input[type="password"]',
        titleSelectors: ['.bili-dyn-publishing__title input', 'input[placeholder*="标题"]'],
        bodySelectors: ['.bili-rich-textarea__inner[contenteditable="true"]'],
        payload,
      }),
    };
  },
});
